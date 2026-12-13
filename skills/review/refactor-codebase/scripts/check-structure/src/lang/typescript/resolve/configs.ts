// The configuration files resolution reads, found and cached for one run:
// the nearest `package.json`, and the tsconfig that owns a file, with what it
// extends and the projects it references.

import { readFileSync, statSync } from 'node:fs';
import { decodeUtf8, ioErrorMessage, isDir, isFile } from '../../../util/io.ts';
import { ancestors, comparePaths, joinPath, parentOf } from '../../../util/path.ts';
import { ResolveError, Unsupported } from './error.ts';
import { type PackageJson, parsePackageJson } from './package-json.ts';
import { canonicalize, insideNodeModules, normalizeWith, parseSpecifier } from './paths.ts';
import {
  buildTsconfig,
  claimsOwnershipOf,
  directory,
  extendTsconfig,
  parseTsconfig,
  resolveTsconfigSolution,
  type TsConfig,
} from './tsconfig.ts';

/** Resolves a package specifier a tsconfig `extends`, from `dir`. */
export type ResolvePackage = (dir: string, specifier: string) => string;

/** What the resolutions of one run share: the files read and the tsconfigs
 * built. */
export class Configs {
  private readonly packageJsons = new Map<string, PackageJson | undefined>();
  /** Each tsconfig as parsed and extended, by the path it was asked for. */
  private readonly tsconfigsRaw = new Map<string, TsConfig>();
  /** Each root tsconfig, built. */
  private readonly tsconfigsBuilt = new Map<string, TsConfig>();
  /** The tsconfig of each directory, `undefined` for none. */
  private readonly directoryTsconfigs = new Map<string, TsConfig | undefined>();
  /** The tsconfig that owns each file. */
  private readonly fileTsconfigs = new Map<string, TsConfig | undefined>();
  private readonly resolvePackage: ResolvePackage;

  constructor(resolvePackage: ResolvePackage) {
    this.resolvePackage = resolvePackage;
  }

  /** The nearest `package.json` at or above `path`. Throws a `json` error for
   * one that does not parse. */
  findPackageJson(path: string): PackageJson | undefined {
    let at = path;
    while (!isDir(at)) {
      const parent = parentOf(at);
      if (parent === undefined) break;
      at = parent;
    }
    return this.findPackageJsonIn(at);
  }

  private findPackageJsonIn(dir: string): PackageJson | undefined {
    if (this.packageJsons.has(dir)) return this.packageJsons.get(dir);
    const path = joinPath(dir, 'package.json');
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(path);
    } catch {
      const parent = parentOf(dir);
      const found = parent === undefined ? undefined : this.findPackageJsonIn(parent);
      this.packageJsons.set(dir, found);
      return found;
    }
    const pkg = parsePackageJson(path, joinPath(canonicalize(dir), 'package.json'), bytes);
    this.packageJsons.set(dir, pkg);
    return pkg;
  }

  /** The `package.json` directly in `path`. */
  getPackageJson(path: string): PackageJson | undefined {
    const pkg = this.findPackageJson(path);
    return pkg !== undefined && parentOf(pkg.path) === path ? pkg : undefined;
  }

  /** The tsconfig that owns the file at `path`: the referenced project that
   * includes it, if one does. */
  findTsconfig(path: string): TsConfig | undefined {
    const file = parseSpecifier(path).path;
    if (insideNodeModules(file) || !file.startsWith('/')) return undefined;
    if (this.fileTsconfigs.has(file)) return this.fileTsconfigs.get(file);
    const owner = this.findTsconfigAuto(file);
    const found = owner === undefined ? undefined : resolveTsconfigSolution(owner, file);
    this.fileTsconfigs.set(file, found);
    return found;
  }

  /** The nearest `tsconfig.json` above `path` that owns it. A file no
   * tsconfig owns resolves with none. */
  private findTsconfigAuto(path: string): TsConfig | undefined {
    for (const at of ancestors(path)) {
      let tsconfig: TsConfig | undefined;
      if (this.directoryTsconfigs.has(at)) {
        tsconfig = this.directoryTsconfigs.get(at);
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
        this.directoryTsconfigs.set(at, tsconfig);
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
      const built = this.tsconfigsBuilt.get(path);
      if (built !== undefined) return built;
    } else {
      const raw = this.tsconfigsRaw.get(path);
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
      text = decodeUtf8(readFileSync(configPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ResolveError('tsconfigNotFound', path);
      throw new ResolveError('tsconfigLoadFailed', `${configPath}: ${ioErrorMessage(error)}`, true);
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
    this.tsconfigsRaw.set(path, tsconfig);
    if (!root) return tsconfig;
    const built = buildTsconfig(tsconfig);
    this.tsconfigsBuilt.set(path, built);
    return built;
  }

  private extendedTsconfigPath(dir: string, tsconfig: TsConfig, specifier: string): string {
    if (specifier === '') throw new ResolveError('specifier', specifier);
    if (specifier.startsWith('/')) return specifier;
    if (specifier.startsWith('.')) return normalizeWith(directory(tsconfig), specifier);
    if (specifier.startsWith('#')) throw new Unsupported(`a tsconfig extending a subpath import: ${specifier}`);
    try {
      return this.resolvePackage(dir, specifier);
    } catch (error) {
      if (error instanceof ResolveError && error.kind === 'notFound') throw new ResolveError('tsconfigNotFound', specifier);
      throw error;
    }
  }
}
