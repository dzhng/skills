// Node's module resolution, as bundlers extend it, for one importing file: a
// specifier is looked up through the nearest tsconfig's `paths` and `baseUrl`,
// then as a relative or absolute path with extensions and index files, as a
// package's `imports`, or in `node_modules` through a package's `exports` and
// main fields. The answer is the real path of the file it names.
//
// Only the configuration the TypeScript frontend resolves with is written:
// no aliases, no browser field, no roots, no restrictions, no Yarn PnP.
// What is outside it throws `Unsupported`, so the import names nothing.

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isDir, isFile, ioErrorText } from '../../../util/io.ts';
import { asciiLower, utf8Len } from '../../../util/text.ts';
import { ancestors, comparePaths, components, extension, fileName, joinPath, parentOf, stripPrefix } from '../../../workspace/path.ts';
import { ResolveError, Unsupported } from './error.ts';
import {
  asObject,
  exportsFields,
  importsFields,
  type JsonObject,
  mainFields,
  packageDirectory,
  type PackageJson,
  packageName,
  parsePackageJson,
} from './package-json.ts';
import {
  addExtension,
  insideNodeModules,
  isNodeModules,
  normalizeRelative,
  normalizeWith,
  parseSpecifier,
  replaceExtension,
  type Specifier,
} from './paths.ts';
import {
  buildTsconfig,
  claimsOwnershipOf,
  directory,
  extendTsconfig,
  parseTsconfig,
  resolveBaseUrl,
  resolvePathAlias,
  resolveTsconfigSolution,
  type TsConfig,
} from './tsconfig.ts';

/** The resolution's settings. */
type Options = {
  /** Each file resolves through the tsconfig that owns it. */
  tsconfig: boolean;
  extensions: string[];
  /** An extension, and what a specifier written with it is tried as. */
  extensionAlias: [string, string[]][];
  conditionNames: string[];
  mainFields: string[];
  mainFiles: string[];
  /** `node_modules`, then the absolute directories of `NODE_PATH`. */
  modules: string[];
};

/** The absolute directories of `NODE_PATH`, read once. */
const NODE_PATH = (process.env.NODE_PATH ?? '').split(':').filter((path) => path.startsWith('/'));

/** How the TypeScript frontend resolves. */
const OPTIONS: Options = {
  tsconfig: true,
  extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json'],
  extensionAlias: [
    ['.js', ['.ts', '.tsx', '.js']],
    ['.mjs', ['.mts', '.mjs']],
    ['.cjs', ['.cts', '.cjs']],
  ],
  conditionNames: ['types', 'import', 'require', 'node', 'default'],
  mainFields: ['types', 'module', 'main'],
  mainFiles: ['index'],
  modules: ['node_modules', ...NODE_PATH],
};

/** How a tsconfig's `extends` names a package's config. */
const EXTENDS_OPTIONS: Options = {
  tsconfig: false,
  extensions: ['.json'],
  extensionAlias: [],
  conditionNames: ['node', 'import'],
  mainFields: ['main'],
  mainFiles: ['tsconfig'],
  modules: ['node_modules', ...NODE_PATH],
};

/** What one resolution carries along. */
type Ctx = {
  fullySpecified: boolean;
  query: string | undefined;
  fragment: string | undefined;
  depth: number;
};

function newCtx(): Ctx {
  return { fullySpecified: false, query: undefined, fragment: undefined, depth: 0 };
}

function withQueryFragment(ctx: Ctx, parsed: Specifier): void {
  if (parsed.query !== undefined) ctx.query = parsed.query;
  if (parsed.fragment !== undefined) ctx.fragment = parsed.fragment;
}

/** What the resolutions of one run share: the files read and the tsconfigs
 * built. */
class Cache {
  readonly packageJsons = new Map<string, PackageJson | undefined>();
  /** Each tsconfig as parsed and extended, by the path it was asked for. */
  readonly tsconfigsRaw = new Map<string, TsConfig>();
  /** Each root tsconfig, built. */
  readonly tsconfigsBuilt = new Map<string, TsConfig>();
  /** The tsconfig of each directory, `undefined` for none. */
  readonly directoryTsconfigs = new Map<string, TsConfig | undefined>();
  /** The tsconfig that owns each file. */
  readonly fileTsconfigs = new Map<string, TsConfig | undefined>();
}

/** Resolves `specifier`, written in the file at the absolute `fromAbs`, to the
 * real path of the file it names; `undefined` when it names none, or a case
 * the resolver does not implement. */
export type Resolve = (fromAbs: string, specifier: string) => string | undefined;

export function createResolver(): Resolve {
  const resolver = new Resolver(OPTIONS, new Cache());
  return (fromAbs, specifier) => {
    try {
      return resolver.resolveFile(fromAbs, specifier);
    } catch (error) {
      if (error instanceof ResolveError || error instanceof Unsupported) return undefined;
      throw error;
    }
  };
}

class Resolver {
  private readonly options: Options;
  private readonly cache: Cache;
  private extendsResolver: Resolver | undefined;

  constructor(options: Options, cache: Cache) {
    this.options = options;
    this.cache = cache;
  }

  resolveFile(path: string, specifier: string): string {
    const dir = parentOf(path);
    if (dir === undefined) throw new ResolveError('io', `${path} has no parent`);
    const tsconfig = this.findTsconfig(path);
    return this.resolveImpl(dir, specifier, tsconfig, newCtx());
  }

  private resolveImpl(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    ctx.fullySpecified = false;
    const found = this.require(path, specifier, tsconfig, ctx);
    const real = canonicalize(found);
    this.findPackageJsonForAPackage(found);
    return real;
  }

  /** The `package.json` of the package `path` is in; only read for its
   * errors. */
  private findPackageJsonForAPackage(path: string): void {
    if (!insideNodeModules(path)) {
      this.findPackageJson(path);
      return;
    }
    let at: string | undefined = path;
    if (!isDir(at)) at = parentOf(at) ?? at;
    while (at !== undefined) {
      if (isNodeModules(at)) break;
      const parent = parentOf(at);
      if (parent !== undefined && isNodeModules(parent) && (fileName(at)?.startsWith('@') ?? false)) break;
      this.getPackageJson(at);
      at = parent;
    }
  }

  /** require(X) from module at path Y. */
  private require(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    ctx.depth += 1;
    if (ctx.depth > 64) throw new ResolveError('recursion', specifier);
    const [parsed, asPath] = this.loadParse(path, specifier, tsconfig, ctx);
    if (asPath !== undefined) return asPath;
    return this.requireWithoutParse(path, parsed.path, tsconfig, ctx);
  }

  /** A `#` may start a fragment or belong to the path: with no query, the
   * whole specifier is tried as a path first. */
  private loadParse(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): [Specifier, string | undefined] {
    const parsed = parseSpecifier(specifier);
    withQueryFragment(ctx, parsed);
    if (ctx.fragment !== undefined && ctx.query === undefined) {
      const fragment = ctx.fragment;
      ctx.fragment = undefined;
      try {
        return [parsed, this.requireWithoutParse(path, `${parsed.path}${fragment}`, tsconfig, ctx)];
      } catch (error) {
        if (!(error instanceof ResolveError)) throw error;
      }
      ctx.fragment = fragment;
    }
    return [parsed, undefined];
  }

  private requireWithoutParse(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    const mapped = this.resolveTsconfigCompilerOptions(path, specifier, tsconfig, ctx);
    if (mapped !== undefined) return mapped;
    if (specifier.startsWith('file://')) throw new Unsupported(`a file URL: ${specifier}`);
    const head = components(specifier)[0];
    if (head?.kind === 'root') return this.requireAbsolute(specifier, tsconfig, ctx);
    if (head?.kind === 'current' || head?.kind === 'parent') return this.requireRelative(path, specifier, tsconfig, ctx);
    if (head?.kind === 'normal' && specifier.startsWith('#')) return this.requireHash(path, specifier, tsconfig, ctx);
    return this.loadPackageSelfOrNodeModules(path, specifier, tsconfig, ctx);
  }

  private requireAbsolute(specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    const path = specifier.replace(/\/+$/, '');
    const found = this.loadAsFileOrDirectory(path, specifier, tsconfig, ctx);
    if (found !== undefined) return found;
    throw new ResolveError('notFound', specifier);
  }

  private requireRelative(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    // Only `.` itself resolves to the directory alone.
    const found = this.loadAsFileOrDirectory(normalizeWith(path, specifier), specifier === '.' ? './' : specifier, tsconfig, ctx);
    if (found !== undefined) return found;
    throw new ResolveError('notFound', specifier);
  }

  private requireHash(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    const found = this.loadPackageImports(path, specifier, tsconfig, ctx);
    if (found !== undefined) return found;
    throw new ResolveError('notFound', specifier);
  }

  loadPackageSelfOrNodeModules(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    const [name, subpath] = parsePackageSpecifier(specifier);
    if (subpath === '') ctx.fullySpecified = false;
    const self = this.loadPackageSelf(path, specifier, tsconfig, ctx);
    if (self !== undefined) return self;
    const found = this.loadNodeModules(path, specifier, name, subpath, tsconfig, ctx);
    if (found !== undefined) return found;
    // A relative specifier written like `jest-runner-../../..`, which only
    // `require` takes.
    if (specifier.includes('/../..') || specifier.includes('../../')) {
      let normalized = normalizeRelative(specifier);
      if (specifier.endsWith('/')) normalized += '/';
      const [normalizedName, normalizedSubpath] = parsePackageSpecifier(normalized);
      if (normalizedName === '..') {
        const climbed = this.loadNodeModules(path, normalized, normalizedName, normalizedSubpath, tsconfig, ctx);
        if (climbed !== undefined) return climbed;
      }
    }
    throw new ResolveError('notFound', specifier);
  }

  private loadPackageImports(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    const pkg = this.findPackageJson(path);
    if (pkg === undefined) return undefined;
    const found = this.packageImportsResolve(specifier, pkg, tsconfig, ctx);
    return found === undefined ? undefined : this.resolveEsmMatch(specifier, found, tsconfig, ctx);
  }

  private loadAsFile(path: string, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    const aliased = this.loadExtensionAlias(path, ctx);
    if (aliased !== undefined) return aliased;
    // No extension is empty, so a path is tried as written first.
    if (isFile(path)) return path;
    if (!ctx.fullySpecified) {
      for (const ext of this.options.extensions) {
        const candidate = addExtension(path, ext);
        if (isFile(candidate)) return candidate;
      }
    }
    return undefined;
  }

  private loadAsDirectory(path: string, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    const pkg = this.getPackageJson(path);
    if (pkg !== undefined) {
      for (const written of mainFields(pkg, this.options.mainFields)) {
        const field = written === '' || components(written)[0]?.kind === 'root' ? `./${written}` : written;
        const main = normalizeWith(path, field);
        const found = this.loadAsFile(main, tsconfig, ctx) ?? this.loadIndex(main, ctx);
        if (found !== undefined) return found;
      }
    }
    return this.loadIndex(path, ctx);
  }

  private loadAsFileOrDirectory(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    if (!specifier.endsWith('/')) {
      const found = this.loadAsFile(path, tsconfig, ctx);
      if (found !== undefined) return found;
    }
    if (isDir(path)) return this.loadAsDirectory(path, tsconfig, ctx);
    return undefined;
  }

  private loadIndex(path: string, ctx: Ctx): string | undefined {
    if (ctx.fullySpecified) return undefined;
    for (const mainFile of this.options.mainFiles) {
      for (const ext of this.options.extensions) {
        const candidate = `${path}/${mainFile}${ext}`;
        if (isFile(candidate)) return candidate;
      }
    }
    return undefined;
  }

  private loadNodeModules(
    path: string,
    specifier: string,
    name: string,
    subpath: string,
    tsconfig: TsConfig | undefined,
    ctx: Ctx,
  ): string | undefined {
    for (const moduleName of this.options.modules) {
      for (const at of ancestors(path)) {
        if (!isDir(at)) continue;
        const modules = moduleDirectory(at, moduleName);
        if (modules === undefined) continue;
        if (name !== '') {
          const pkg = normalizeWith(modules, name);
          if (isDir(pkg)) {
            const exported = this.loadPackageExports(specifier, subpath, pkg, tsconfig, ctx);
            if (exported !== undefined) return exported;
          } else {
            // A file directly in `node_modules` is not looked inside.
            if (subpath !== '') continue;
            const scope = parentOf(pkg);
            if (name.startsWith('@') && scope !== undefined && !isDir(scope)) continue;
          }
        }
        const candidate = normalizeWith(modules, specifier);
        if (specifier !== name && !specifier.endsWith('/')) {
          const found = this.loadAsFile(candidate, tsconfig, ctx);
          if (found !== undefined) return found;
        }
        if (isDir(candidate)) {
          const found = this.loadAsDirectory(candidate, tsconfig, ctx);
          if (found !== undefined) return found;
        } else {
          const found = this.loadAsFile(candidate, tsconfig, ctx);
          if (found !== undefined) return found;
        }
      }
    }
    return undefined;
  }

  private loadPackageExports(specifier: string, subpath: string, path: string, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    const pkg = this.getPackageJson(path);
    if (pkg === undefined) return undefined;
    const dotted = dotSubpath(subpath);
    for (const exports of exportsFields(pkg)) {
      const found = this.packageExportsResolve(path, dotted, exports, tsconfig, ctx);
      if (found !== undefined) return this.resolveEsmMatch(specifier, found, tsconfig, ctx);
    }
    return undefined;
  }

  /** A package importing itself by its own name, through its `exports`. */
  private loadPackageSelf(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    const pkg = this.findPackageJson(path);
    if (pkg === undefined) return undefined;
    const name = packageName(pkg);
    const subpath = name === undefined ? undefined : stripPackageName(specifier, name);
    if (subpath !== undefined) {
      const packageUrl = parentOf(pkg.path)!;
      const dotted = dotSubpath(subpath);
      for (const exports of exportsFields(pkg)) {
        const found = this.packageExportsResolve(packageUrl, dotted, exports, tsconfig, ctx);
        if (found !== undefined) return this.resolveEsmMatch(specifier, found, tsconfig, ctx);
      }
    }
    return undefined;
  }

  /** An `exports` or `imports` match, which may name a file or, not to the
   * letter of ESM, a directory. */
  private resolveEsmMatch(specifier: string, path: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    const found = this.loadAsFileOrDirectory(path, '', tsconfig, ctx);
    if (found !== undefined) return found;
    throw new ResolveError('notFound', specifier);
  }

  /** `./ring.js` tried as `./ring.ts`, `./ring.tsx`, then `./ring.js`. */
  private loadExtensionAlias(path: string, ctx: Ctx): string | undefined {
    if (this.options.extensionAlias.length === 0) return undefined;
    const ext = extension(path);
    if (ext === undefined) return undefined;
    const alias = this.options.extensionAlias.find(([written]) => written.replace(/^\.+/, '') === ext);
    if (alias === undefined) return undefined;
    if (fileName(path) === undefined) return undefined;
    ctx.fullySpecified = true;
    for (const tried of alias[1]) {
      const candidate = replaceExtension(path, tried);
      if (isFile(candidate)) {
        ctx.fullySpecified = false;
        return candidate;
      }
    }
    // A module directory named like a file, such as `ipaddr.js`.
    if (!isFile(path)) {
      ctx.fullySpecified = false;
      return undefined;
    }
    throw new ResolveError('extensionAlias', path);
  }

  /** PACKAGE_RESOLVE(packageSpecifier, parentURL). */
  private packageResolve(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string {
    const [name, subpath] = parsePackageSpecifier(specifier);
    const dotted = dotSubpath(subpath);
    for (const moduleName of this.options.modules) {
      for (const at of ancestors(path)) {
        const modules = moduleDirectory(at, moduleName);
        if (modules === undefined) continue;
        const pkgDir = normalizeWith(modules, name);
        if (!isDir(pkgDir)) continue;
        const pkg = this.getPackageJson(pkgDir);
        if (pkg !== undefined) {
          for (const exports of exportsFields(pkg)) {
            const found = this.packageExportsResolve(pkgDir, dotted, exports, tsconfig, ctx);
            if (found !== undefined) return found;
          }
          // `subpath` is empty or starts with `/`, so never `.`.
          if (subpath === '.') {
            for (const main of mainFields(pkg, this.options.mainFields)) {
              const candidate = normalizeWith(pkgDir, main);
              if (isFile(candidate)) return candidate;
            }
          }
        }
        ctx.fullySpecified = false;
        return this.require(pkgDir, dotted, tsconfig, ctx);
      }
    }
    throw new ResolveError('notFound', specifier);
  }

  /** PACKAGE_EXPORTS_RESOLVE(packageURL, subpath, exports, conditions). */
  private packageExportsResolve(packageUrl: string, subpath: string, exports: unknown, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    const map = asObject(exports);
    if (map !== undefined) {
      let hasDot = false;
      let withoutDot = false;
      for (const key of Object.keys(map)) {
        const dotted = key.startsWith('.') || key.startsWith('#');
        hasDot ||= dotted;
        withoutDot ||= !dotted;
        if (hasDot && withoutDot) throw new ResolveError('invalidPackageConfig', joinPath(packageUrl, 'package.json'));
      }
    }
    if (subpath === '.') {
      let mainExport: unknown;
      if (typeof exports === 'string' || Array.isArray(exports)) {
        mainExport = exports;
      } else if (map !== undefined) {
        if (Object.hasOwn(map, '.')) mainExport = map['.'];
        else if (!Object.keys(map).some((key) => key.startsWith('./') || key.startsWith('#'))) mainExport = exports;
      }
      if (mainExport !== undefined) {
        const found = this.packageTargetResolve(packageUrl, '.', mainExport, undefined, false, tsconfig, ctx);
        if (found !== undefined) return found;
      }
    }
    if (map !== undefined) {
      const found = this.packageImportsExportsResolve(subpath, map, packageUrl, false, tsconfig, ctx);
      if (found !== undefined) return found;
    }
    throw new ResolveError('packagePathNotExported', `${subpath} in ${packageUrl}`);
  }

  /** PACKAGE_IMPORTS_RESOLVE(specifier, parentURL, conditions). */
  private packageImportsResolve(specifier: string, pkg: PackageJson, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    let hasImports = false;
    for (const imports of importsFields(pkg)) {
      if (!hasImports) {
        hasImports = true;
        if (specifier === '#') throw new ResolveError('invalidModuleSpecifier', specifier);
      }
      const found = this.packageImportsExportsResolve(specifier, imports, packageDirectory(pkg), true, tsconfig, ctx);
      if (found !== undefined) return found;
    }
    if (hasImports) throw new ResolveError('packageImportNotDefined', specifier);
    return undefined;
  }

  /** PACKAGE_IMPORTS_EXPORTS_RESOLVE(matchKey, matchObj, packageURL, isImports,
   * conditions). */
  private packageImportsExportsResolve(
    matchKey: string,
    matchObj: JsonObject,
    packageUrl: string,
    isImports: boolean,
    tsconfig: TsConfig | undefined,
    ctx: Ctx,
  ): string | undefined {
    if (matchKey.endsWith('/')) return undefined;
    if (!matchKey.includes('*') && Object.hasOwn(matchObj, matchKey)) {
      return this.packageTargetResolve(packageUrl, matchKey, matchObj[matchKey], undefined, isImports, tsconfig, ctx);
    }
    let bestTarget: unknown;
    let bestMatch = '';
    let bestKey = '';
    let found = false;
    for (const [expansionKey, target] of Object.entries(matchObj)) {
      if (!(expansionKey.startsWith('./') || expansionKey.startsWith('#'))) continue;
      const star = expansionKey.indexOf('*');
      if (star >= 0) {
        const patternBase = expansionKey.slice(0, star);
        const patternTrailer = expansionKey.slice(star + 1);
        if (
          matchKey.startsWith(patternBase) &&
          !patternTrailer.includes('*') &&
          (patternTrailer === '' || (utf8Len(matchKey) >= utf8Len(expansionKey) && matchKey.endsWith(patternTrailer))) &&
          patternKeyCompare(bestKey, expansionKey) > 0
        ) {
          bestTarget = target;
          bestMatch = matchKey.slice(patternBase.length, matchKey.length - patternTrailer.length);
          bestKey = expansionKey;
          found = true;
        }
      } else if (expansionKey.endsWith('/') && matchKey.startsWith(expansionKey) && patternKeyCompare(bestKey, expansionKey) > 0) {
        bestTarget = target;
        bestMatch = matchKey.slice(expansionKey.length);
        bestKey = expansionKey;
        found = true;
      }
    }
    if (found) return this.packageTargetResolve(packageUrl, bestKey, bestTarget, bestMatch, isImports, tsconfig, ctx);
    return undefined;
  }

  /** PACKAGE_TARGET_RESOLVE(packageURL, target, patternMatch, isImports,
   * conditions). */
  private packageTargetResolve(
    packageUrl: string,
    targetKey: string,
    target: unknown,
    patternMatch: string | undefined,
    isImports: boolean,
    tsconfig: TsConfig | undefined,
    ctx: Ctx,
  ): string | undefined {
    if (typeof target === 'string') {
      // A target may carry a query or a fragment: `./foo.js?query#fragment`.
      const parsed = parseSpecifier(target);
      withQueryFragment(ctx, parsed);
      const written = parsed.path;
      if (!written.startsWith('./')) {
        if (!isImports || written.startsWith('../') || written.startsWith('/')) {
          throw new ResolveError('invalidPackageTarget', `${written} for ${targetKey}`);
        }
        return this.packageResolve(packageUrl, normalizeStringTarget(targetKey, written, patternMatch, packageUrl), tsconfig, ctx);
      }
      const resolved = normalizeStringTarget(targetKey, written, patternMatch, packageUrl);
      if (isInvalidExportsTarget(resolved)) throw new ResolveError('invalidPackageTarget', `${resolved} for ${targetKey}`);
      return normalizeWith(packageUrl, resolved);
    }
    const map = asObject(target);
    if (map !== undefined) {
      for (const [key, value] of Object.entries(map)) {
        if (key === 'default' || this.options.conditionNames.includes(key)) {
          const found = this.packageTargetResolve(packageUrl, targetKey, value, patternMatch, isImports, tsconfig, ctx);
          if (found !== undefined) return found;
        }
      }
      return undefined;
    }
    if (Array.isArray(target)) {
      if (target.length === 0) throw new ResolveError('packagePathNotExported', `${patternMatch ?? '.'} in ${packageUrl}`);
      for (let i = 0; i < target.length; i++) {
        let found: string | undefined;
        try {
          found = this.packageTargetResolve(packageUrl, targetKey, target[i], patternMatch, isImports, tsconfig, ctx);
        } catch (error) {
          // The last target's failure is the array's, unless it found
          // nothing; any other target's falls through to the next.
          if (!(error instanceof ResolveError)) throw error;
          if (i + 1 === target.length && error.kind !== 'notFound') throw error;
          continue;
        }
        if (found !== undefined) return found;
      }
    }
    return undefined;
  }

  /** `compilerOptions.paths`, then `rootDirs` for a relative specifier or
   * `baseUrl` for any other. */
  private resolveTsconfigCompilerOptions(path: string, specifier: string, tsconfig: TsConfig | undefined, ctx: Ctx): string | undefined {
    if (insideNodeModules(path)) return undefined;
    if (tsconfig === undefined || !this.options.tsconfig) return undefined;
    for (const mapped of resolvePathAlias(tsconfig, specifier)) {
      const found = this.loadAsFileOrDirectory(mapped, '.', tsconfig, ctx);
      if (found !== undefined) return found;
    }
    if (specifier.startsWith('.')) return this.loadTsconfigRootDirs(path, specifier, tsconfig, ctx);
    const base = resolveBaseUrl(tsconfig, specifier);
    return base === undefined ? undefined : this.loadAsFileOrDirectory(base, '.', tsconfig, ctx);
  }

  private loadTsconfigRootDirs(path: string, specifier: string, tsconfig: TsConfig, ctx: Ctx): string | undefined {
    const rootDirs = tsconfig.compilerOptions.rootDirs;
    if (rootDirs === undefined) return undefined;
    const containing = isDir(path) ? path : (parentOf(path) ?? path);
    const candidate = normalizeWith(containing, specifier);
    let matched: string | undefined;
    for (const rootDir of rootDirs) {
      if (stripPrefix(candidate, rootDir) !== undefined && (matched === undefined || utf8Len(matched) < utf8Len(rootDir))) matched = rootDir;
    }
    if (matched === undefined) return undefined;
    const found = this.loadAsFileOrDirectory(candidate, '.', tsconfig, ctx);
    if (found !== undefined) return found;
    const suffix = stripPrefix(candidate, matched);
    if (suffix === undefined) return undefined;
    for (const rootDir of rootDirs) {
      if (comparePaths(rootDir, matched) === 0) continue;
      const other = this.loadAsFileOrDirectory(normalizeWith(rootDir, suffix), '.', tsconfig, ctx);
      if (other !== undefined) return other;
    }
    return undefined;
  }

  /** The nearest `package.json` at or above `path`. Throws a `json` error for
   * one that does not parse. */
  private findPackageJson(path: string): PackageJson | undefined {
    let at = path;
    while (!isDir(at)) {
      const parent = parentOf(at);
      if (parent === undefined) break;
      at = parent;
    }
    return this.findPackageJsonIn(at);
  }

  private findPackageJsonIn(dir: string): PackageJson | undefined {
    if (this.cache.packageJsons.has(dir)) return this.cache.packageJsons.get(dir);
    const path = joinPath(dir, 'package.json');
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(path);
    } catch {
      const parent = parentOf(dir);
      const found = parent === undefined ? undefined : this.findPackageJsonIn(parent);
      this.cache.packageJsons.set(dir, found);
      return found;
    }
    const pkg = parsePackageJson(path, joinPath(canonicalize(dir), 'package.json'), bytes);
    this.cache.packageJsons.set(dir, pkg);
    return pkg;
  }

  /** The `package.json` directly in `path`. */
  private getPackageJson(path: string): PackageJson | undefined {
    const pkg = this.findPackageJson(path);
    return pkg !== undefined && parentOf(pkg.path) === path ? pkg : undefined;
  }

  /** The tsconfig that owns the file at `path`: the referenced project that
   * includes it, if one does. */
  private findTsconfig(path: string): TsConfig | undefined {
    const file = parseSpecifier(path).path;
    if (insideNodeModules(file) || !file.startsWith('/')) return undefined;
    if (this.cache.fileTsconfigs.has(file)) return this.cache.fileTsconfigs.get(file);
    const owner = this.findTsconfigAuto(file);
    const found = owner === undefined ? undefined : resolveTsconfigSolution(owner, file);
    this.cache.fileTsconfigs.set(file, found);
    return found;
  }

  /** The nearest `tsconfig.json` above `path` that owns it. A file no
   * tsconfig owns resolves with none. */
  private findTsconfigAuto(path: string): TsConfig | undefined {
    for (const at of ancestors(path)) {
      let tsconfig: TsConfig | undefined;
      if (this.cache.directoryTsconfigs.has(at)) {
        tsconfig = this.cache.directoryTsconfigs.get(at);
      } else {
        const configPath = joinPath(at, 'tsconfig.json');
        if (isFile(configPath)) {
          try {
            tsconfig = this.loadTsconfig(true, configPath, []);
          } catch (error) {
            // An unreadable tsconfig is passed over.
            if (!(error instanceof ResolveError && error.kind === 'tsconfigLoadFailed' && error.ioSource)) throw error;
          }
        }
        this.cache.directoryTsconfigs.set(at, tsconfig);
      }
      if (tsconfig !== undefined && claimsOwnershipOf(tsconfig, path)) return tsconfig;
    }
    // No tsconfig owns the file: it resolves with no `paths` and no
    // `baseUrl`, as an inferred project does.
    return undefined;
  }

  /** The tsconfig at `path`, with what it extends and, for a root one, the
   * configs it references; built when it is a root one. `extended` holds the
   * configs extending it, to catch a cycle. */
  private loadTsconfig(root: boolean, path: string, extended: string[]): TsConfig {
    return this.getTsconfig(root, path, (tsconfig) => {
      if (extended.includes(tsconfig.path)) {
        throw new ResolveError('tsconfigCircularExtend', [...extended, tsconfig.path].join(' -> '));
      }
      const paths = tsconfig.extends.map((specifier) => this.extendedTsconfigPath(directory(tsconfig), tsconfig, specifier));
      if (paths.length > 0) {
        extended.push(tsconfig.path);
        try {
          // The last base is taken first, so a later one wins.
          for (const base of paths.reverse()) extendTsconfig(tsconfig, this.loadTsconfig(false, base, extended));
        } finally {
          extended.pop();
        }
      }
      // An extended config's references are not its own.
      if (!root) tsconfig.references = [];
      for (const reference of tsconfig.references) {
        const referencePath = normalizeWith(directory(tsconfig), reference);
        const referenced = this.getTsconfig(true, referencePath, (found) => {
          if (comparePaths(found.path, tsconfig.path) === 0) throw new ResolveError('tsconfigSelfReference', found.path);
          this.extendWithBases(found, extended);
        });
        tsconfig.referencesResolved.push(referenced);
      }
    });
  }

  /** `tsconfig` takes what it extends, with no check for a cycle through
   * itself. */
  private extendWithBases(tsconfig: TsConfig, extended: string[]): void {
    const paths = tsconfig.extends.map((specifier) => this.extendedTsconfigPath(directory(tsconfig), tsconfig, specifier));
    for (const base of paths.reverse()) extendTsconfig(tsconfig, this.loadTsconfig(false, base, extended));
  }

  /** The tsconfig at `path`, a directory holding one, or the path with
   * `.json` added; `extend` gives it what it takes from others. A root one is
   * built. Each is read once per path it is asked for by. */
  private getTsconfig(root: boolean, path: string, extend: (tsconfig: TsConfig) => void): TsConfig {
    if (root) {
      const built = this.cache.tsconfigsBuilt.get(path);
      if (built !== undefined) return built;
    } else {
      const raw = this.cache.tsconfigsRaw.get(path);
      if (raw !== undefined) return raw;
    }
    let stat;
    try {
      stat = statSync(path, { throwIfNoEntry: false });
    } catch {
      stat = undefined;
    }
    const configPath = stat?.isFile() ? path : stat?.isDirectory() ? joinPath(path, 'tsconfig.json') : `${path}.json`;
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(configPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ResolveError('tsconfigNotFound', path);
      throw new ResolveError('tsconfigLoadFailed', `${configPath}: ${ioErrorText(error)}`, true);
    }
    let canonicalPath: string;
    try {
      canonicalPath = canonicalize(configPath);
    } catch {
      canonicalPath = configPath;
    }
    let tsconfig: TsConfig;
    try {
      tsconfig = parseTsconfig(configPath, canonicalPath, text);
    } catch (error) {
      if (!(error instanceof ResolveError)) throw error;
      throw new ResolveError('tsconfigLoadFailed', error.message);
    }
    extend(tsconfig);
    this.cache.tsconfigsRaw.set(path, tsconfig);
    if (!root) return tsconfig;
    const built = buildTsconfig(tsconfig);
    this.cache.tsconfigsBuilt.set(path, built);
    return built;
  }

  private extendedTsconfigPath(dir: string, tsconfig: TsConfig, specifier: string): string {
    if (specifier === '') throw new ResolveError('specifier', specifier);
    if (specifier.startsWith('/')) return specifier;
    if (specifier.startsWith('.')) return normalizeWith(directory(tsconfig), specifier);
    if (specifier.startsWith('#')) throw new Unsupported(`a tsconfig extending a subpath import: ${specifier}`);
    this.extendsResolver ??= new Resolver(EXTENDS_OPTIONS, this.cache);
    try {
      return this.extendsResolver.loadPackageSelfOrNodeModules(dir, specifier, undefined, newCtx());
    } catch (error) {
      if (error instanceof ResolveError && error.kind === 'notFound') throw new ResolveError('tsconfigNotFound', specifier);
      throw error;
    }
  }
}

/** The directory `moduleName` names from `path`: `node_modules` in it, a
 * directory of `NODE_PATH`, or `path` itself when it is named so. */
function moduleDirectory(path: string, moduleName: string): string | undefined {
  if (moduleName !== 'node_modules') {
    const last = components(path).at(-1);
    if (last?.kind === 'normal' && last.text === moduleName) return path;
  }
  const modules = joinPath(path, moduleName);
  return isDir(modules) ? modules : undefined;
}

function canonicalize(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    throw new ResolveError('io', `${path}: ${ioErrorText(error)}`);
  }
}

/** A bare specifier's package name, `@scope/name` or `name`, and the rest,
 * empty or starting with `/`. */
function parsePackageSpecifier(specifier: string): [string, string] {
  let separator = specifier.indexOf('/');
  if (specifier.startsWith('@') && separator >= 0) separator = specifier.indexOf('/', separator + 1);
  return separator < 0 ? [specifier, ''] : [specifier.slice(0, separator), specifier.slice(separator)];
}

function dotSubpath(subpath: string): string {
  if (subpath === '') return '.';
  return subpath.startsWith('.') ? subpath : `.${subpath}`;
}

/** PATTERN_KEY_COMPARE(keyA, keyB): above zero when `b` is the more specific
 * key. */
function patternKeyCompare(a: string, b: string): number {
  if (a === '') return 1;
  const aStar = a.indexOf('*');
  const bStar = b.indexOf('*');
  const baseLengthA = aStar < 0 ? utf8Len(a) : utf8Len(a.slice(0, aStar)) + 1;
  const baseLengthB = bStar < 0 ? utf8Len(b) : utf8Len(b.slice(0, bStar)) + 1;
  if (baseLengthA > baseLengthB) return -1;
  if (baseLengthB > baseLengthA) return 1;
  if (aStar < 0) return 1;
  if (bStar < 0) return -1;
  if (utf8Len(a) > utf8Len(b)) return -1;
  if (utf8Len(b) > utf8Len(a)) return 1;
  return 0;
}

function stripPackageName(specifier: string, name: string): string | undefined {
  if (!specifier.startsWith(name)) return undefined;
  const tail = specifier.slice(name.length);
  return tail === '' || tail.startsWith('/') || tail.startsWith('\\') ? tail : undefined;
}

/** An `exports` target with its pattern match put in: in place of each `*`,
 * or after a target that is a folder. */
function normalizeStringTarget(targetKey: string, target: string, patternMatch: string | undefined, packageUrl: string): string {
  if (patternMatch === undefined) return target;
  if (!targetKey.includes('*') && !target.includes('*')) {
    if (targetKey.endsWith('/') && target.endsWith('/')) return `${target}${patternMatch}`;
    throw new ResolveError('invalidPackageConfigDirectory', joinPath(packageUrl, 'package.json'));
  }
  return target.split('*').join(patternMatch);
}

/** A target with a `..`, a `.` past its start, or a `node_modules` in it. */
function isInvalidExportsTarget(path: string): boolean {
  return components(path).some(
    (part, index) =>
      part.kind === 'parent' || (part.kind === 'current' && index > 0) || (part.kind === 'normal' && asciiLower(part.text) === 'node_modules'),
  );
}

