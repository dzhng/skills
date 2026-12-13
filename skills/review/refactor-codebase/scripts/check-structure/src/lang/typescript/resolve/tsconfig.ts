// A `tsconfig.json` as resolution reads it: which files it owns (`files`,
// `include`, `exclude`), and how its `paths` and `baseUrl` map a specifier.
// A config is parsed alone, then takes what it extends, then is built: its
// paths made absolute and `${configDir}` put in.

import { comparePaths, extension, joinPath, parentOf, stripPrefix } from '../../../workspace/path.ts';
import { utf8Len } from '../../../util/text.ts';
import { ResolveError, Unsupported } from './error.ts';
import { globMatch } from './glob.ts';
import { isAsciiWhitespace, stripComments } from './jsonc.ts';
import { asObject, get, type JsonObject, replaceBomWithWhitespace } from './package-json.ts';
import { normalizeWith } from './paths.ts';

/** The template `${configDir}` stands for the config's own directory in. */
const TEMPLATE_VARIABLE = '${configDir}';

type PathTarget = { kind: 'static'; path: string } | { kind: 'wildcard'; prefix: string; suffix: string };
type PathPattern = { prefix: string; suffix: string; prefixLen: number; targets: PathTarget[] };

export type CompilerOptions = {
  baseUrl: string | undefined;
  /** In the order the file writes them. */
  paths: [string, string[]][] | undefined;
  /** The wildcard `paths`, longest prefix first. */
  compiledPaths: PathPattern[] | undefined;
  /** What `paths` are relative to. */
  pathsBase: string;
  rootDirs: string[] | undefined;
  allowJs: boolean | undefined;
};

export type TsConfig = {
  /** Where it was found, `tsconfig.json` included. */
  path: string;
  files: string[] | undefined;
  include: string[] | undefined;
  exclude: string[] | undefined;
  extends: string[];
  compilerOptions: CompilerOptions;
  /** The `path` of each project reference, as written. */
  references: string[];
  /** The referenced configs, loaded. */
  referencesResolved: TsConfig[];
};

export function directory(tsconfig: TsConfig): string {
  return parentOf(tsconfig.path)!;
}

/** Parses a tsconfig found at `path`; `canonicalPath` is it with its symlinks
 * followed, which `baseUrl` and `paths` are anchored at. Throws a `json`
 * error. */
export function parseTsconfig(path: string, canonicalPath: string, text: string): TsConfig {
  const json = replaceBomWithWhitespace(new TextEncoder().encode(text));
  stripComments(json);
  const raw = json.every(isAsciiWhitespace) ? {} : parseJson(path, new TextDecoder().decode(json));
  const tsconfig = readTsconfig(path, raw);
  const canonicalDirectory = parentOf(canonicalPath)!;
  const options = tsconfig.compilerOptions;
  const baseUrl = options.baseUrl;
  options.pathsBase =
    baseUrl === undefined ? canonicalDirectory : baseUrl.startsWith(TEMPLATE_VARIABLE) ? baseUrl : normalizeWith(canonicalDirectory, baseUrl);
  options.rootDirs = options.rootDirs?.map((rootDir) =>
    rootDir.startsWith(TEMPLATE_VARIABLE) ? rootDir : normalizeWith(canonicalDirectory, rootDir),
  );
  return tsconfig;
}

function parseJson(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ResolveError('json', `${path}: ${(error as Error).message}`);
  }
}

const BOOLEAN_OPTIONS = [
  'experimentalDecorators',
  'emitDecoratorMetadata',
  'strict',
  'strictNullChecks',
  'useDefineForClassFields',
  'rewriteRelativeImportExtensions',
  'verbatimModuleSyntax',
  'preserveValueImports',
  'allowJs',
  'resolveJsonModule',
  'checkJs',
];

const STRING_OPTIONS = [
  'baseUrl',
  'jsx',
  'jsxFactory',
  'jsxFragmentFactory',
  'jsxImportSource',
  'importsNotUsedAsValues',
  'target',
  'module',
  'outDir',
  'declarationDir',
];

/** The fields resolution reads, each checked against the type the file must
 * give it: a field of the wrong type fails the whole config. */
function readTsconfig(path: string, raw: unknown): TsConfig {
  const fail = (what: string): never => {
    throw new ResolveError('json', `${path}: invalid type for \`${what}\``);
  };
  const object = asObject(raw);
  if (object === undefined) {
    // An array is read as its fields in order, which is not written here.
    if (Array.isArray(raw)) throw new Unsupported(`${path}: a tsconfig written as an array`);
    return fail('tsconfig');
  }
  const optionalStrings = (value: unknown, what: string): string[] | undefined => {
    if (value === undefined || value === null) return undefined;
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return fail(what);
    return value as string[];
  };
  const files = optionalStrings(get(object, 'files'), 'files');
  const include = optionalStrings(get(object, 'include'), 'include');
  const exclude = optionalStrings(get(object, 'exclude'), 'exclude');
  const extendsField = get(object, 'extends');
  let extendsList: string[] = [];
  if (typeof extendsField === 'string') extendsList = [extendsField];
  else if (extendsField !== undefined && extendsField !== null) extendsList = optionalStrings(extendsField, 'extends') ?? [];
  const referencesField = get(object, 'references');
  const references: string[] = [];
  if (referencesField !== undefined) {
    if (!Array.isArray(referencesField)) return fail('references');
    for (const reference of referencesField) {
      const entry = asObject(reference);
      const referencePath = entry === undefined ? undefined : get(entry, 'path');
      if (typeof referencePath !== 'string') return fail('references');
      references.push(referencePath);
    }
  }
  const optionsField = get(object, 'compilerOptions');
  let options: JsonObject = {};
  if (optionsField !== undefined) {
    options = asObject(optionsField) ?? fail('compilerOptions');
  }
  const option = (name: string) => {
    const value = get(options, name);
    return value === null ? undefined : value;
  };
  for (const name of BOOLEAN_OPTIONS) if (option(name) !== undefined && typeof option(name) !== 'boolean') fail(name);
  for (const name of STRING_OPTIONS) if (option(name) !== undefined && typeof option(name) !== 'string') fail(name);
  const rootDirs = optionalStrings(option('rootDirs'), 'rootDirs');
  let paths: [string, string[]][] | undefined;
  const pathsField = option('paths');
  if (pathsField !== undefined) {
    const map = asObject(pathsField) ?? fail('paths');
    paths = Object.entries(map).map(([key, value]) => [key, optionalStrings(value ?? 0, 'paths') ?? []]);
  }
  return {
    path,
    files,
    include,
    exclude,
    extends: extendsList,
    compilerOptions: {
      baseUrl: option('baseUrl') as string | undefined,
      paths,
      compiledPaths: undefined,
      pathsBase: '',
      rootDirs,
      allowJs: option('allowJs') as boolean | undefined,
    },
    references,
    referencesResolved: [],
  };
}

/** `tsconfig` takes from `base`, which it extends, each setting it does not
 * set itself. */
export function extendTsconfig(tsconfig: TsConfig, base: TsConfig): void {
  tsconfig.files ??= base.files;
  tsconfig.include ??= base.include;
  tsconfig.exclude ??= base.exclude;
  const options = tsconfig.compilerOptions;
  const from = base.compilerOptions;
  if (options.baseUrl === undefined) {
    options.baseUrl = from.baseUrl;
    if (from.baseUrl !== undefined) options.pathsBase = from.pathsBase;
  }
  if (options.paths === undefined) {
    if (options.baseUrl === undefined && from.baseUrl === undefined) options.pathsBase = from.pathsBase;
    options.paths = from.paths;
  }
  options.allowJs ??= from.allowJs;
  options.rootDirs ??= from.rootDirs;
}

/** A root config made ready to resolve with: its globs, `baseUrl`,
 * `rootDirs` and `paths` absolute, and `${configDir}` put in. */
export function buildTsconfig(tsconfig: TsConfig): TsConfig {
  const configDir = directory(tsconfig);
  const adjust = (path: string) => {
    const stripped = stripTemplate(path);
    return stripped === undefined ? normalizeWith(configDir, path) : joinPath(configDir, stripped);
  };
  const substitute = (path: string) => {
    const stripped = stripTemplate(path);
    return stripped === undefined ? path : joinPath(configDir, stripped);
  };
  const from = tsconfig.compilerOptions;
  const pathsBase = substitute(from.pathsBase);
  const paths = from.paths?.map(([key, targets]): [string, string[]] => [
    key,
    targets.map((target) => {
      const stripped = stripTemplate(target);
      return stripped === undefined ? normalizeWith(pathsBase, target) : joinPath(configDir, stripped);
    }),
  ]);
  return {
    ...tsconfig,
    files: tsconfig.files?.map(adjust),
    include: tsconfig.include?.map(adjust),
    exclude: tsconfig.exclude?.map(adjust),
    compilerOptions: {
      ...from,
      baseUrl: from.baseUrl === undefined ? undefined : adjust(from.baseUrl),
      pathsBase,
      rootDirs: from.rootDirs?.map(substitute),
      paths,
      compiledPaths: paths === undefined ? undefined : compilePaths(paths),
    },
  };
}

/** What follows `${configDir}`, its leading `/`s dropped, or `undefined`
 * when `path` does not start with it. */
function stripTemplate(path: string): string | undefined {
  return path.startsWith(TEMPLATE_VARIABLE) ? path.slice(TEMPLATE_VARIABLE.length).replace(/^\/+/, '') : undefined;
}

function compilePaths(paths: readonly [string, string[]][]): PathPattern[] {
  const patterns: PathPattern[] = [];
  for (const [key, targets] of paths) {
    const star = key.indexOf('*');
    if (star < 0) continue;
    const pattern: PathPattern = {
      prefix: key.slice(0, star),
      suffix: key.slice(star + 1),
      prefixLen: utf8Len(key.slice(0, star)),
      targets: targets.map((path) => {
        const at = path.indexOf('*');
        return at < 0 ? { kind: 'static', path } : { kind: 'wildcard', prefix: path.slice(0, at), suffix: path.slice(at + 1) };
      }),
    };
    // Longer prefixes first; equal ones keep the file's order.
    const index = patterns.findIndex((existing) => existing.prefixLen < pattern.prefixLen);
    patterns.splice(index < 0 ? patterns.length : index, 0, pattern);
  }
  return patterns;
}

/** Where `paths` maps `specifier`: its exact key, else the first wildcard
 * key that matches. A relative specifier is never mapped. */
export function resolvePathAlias(tsconfig: TsConfig, specifier: string): string[] {
  if (specifier.startsWith('.')) return [];
  const options = tsconfig.compilerOptions;
  if (options.paths === undefined) return [];
  const exact = options.paths.find(([key]) => key === specifier);
  if (exact !== undefined) return exact[1];
  for (const pattern of options.compiledPaths ?? []) {
    if (
      !specifier.startsWith(pattern.prefix) ||
      !specifier.endsWith(pattern.suffix) ||
      specifier.length < pattern.prefix.length + pattern.suffix.length
    ) {
      continue;
    }
    const wildcard = specifier.slice(pattern.prefix.length, specifier.length - pattern.suffix.length);
    return pattern.targets.map((target) => (target.kind === 'static' ? target.path : `${target.prefix}${wildcard}${target.suffix}`));
  }
  return [];
}

export function resolveBaseUrl(tsconfig: TsConfig, specifier: string): string | undefined {
  const options = tsconfig.compilerOptions;
  return options.baseUrl === undefined ? undefined : normalizeWith(options.pathsBase, specifier);
}

/** The referenced config that includes `path`, else `tsconfig` itself. */
export function resolveTsconfigSolution(tsconfig: TsConfig, path: string): TsConfig {
  return tsconfig.referencesResolved.find((referenced) => isFileIncluded(referenced, path)) ?? tsconfig;
}

/** Whether the config owns `path`: through a project it references, or
 * itself, unless it is a solution-style config, which owns no file. */
export function claimsOwnershipOf(tsconfig: TsConfig, path: string): boolean {
  if (tsconfig.referencesResolved.some((referenced) => isFileIncluded(referenced, path))) return true;
  // An omitted `include` means every file; only explicit empty lists own none.
  const isSolutionStyle =
    tsconfig.referencesResolved.length > 0 && tsconfig.files?.length === 0 && tsconfig.include?.length === 0;
  if (isSolutionStyle) return false;
  return isFileIncluded(tsconfig, path);
}

/** Whether the config itself owns `path`, through `files`, or `include` less
 * `exclude`. */
function isFileIncluded(tsconfig: TsConfig, path: string): boolean {
  if (tsconfig.files?.some((file) => comparePaths(file, path) === 0)) return true;
  if (isExtensionlessOrUncompiledJs(tsconfig, path)) return false;
  let included: boolean;
  if (tsconfig.include === undefined) {
    included = tsconfig.files === undefined && stripPrefix(path, directory(tsconfig)) !== undefined && isExtensionAllowed(tsconfig, path);
  } else {
    included = matchesAny(tsconfig, path, tsconfig.include);
  }
  return included && (tsconfig.exclude === undefined || !matchesAny(tsconfig, path, tsconfig.exclude));
}

function matchesAny(tsconfig: TsConfig, path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => isGlobMatch(tsconfig, pattern, path));
}

function isGlobMatch(tsconfig: TsConfig, written: string, path: string): boolean {
  if (written === path) return true;
  // A directory pattern stands for everything below it.
  const afterLastSlash = written.slice(written.lastIndexOf('/') + 1);
  const needsImplicitGlob = !/[.*?]/.test(afterLastSlash);
  const pattern = needsImplicitGlob ? `${written}${written.endsWith('/') ? '**/*' : '/**/*'}` : written;
  // A pattern that ends in `*` matches any file, so only the configured
  // TS/JS extensions.
  if (pattern.endsWith('*') && !isExtensionAllowed(tsconfig, path)) return false;
  return globMatch(pattern, path);
}

const TS_EXTENSIONS = ['ts', 'tsx', 'mts', 'cts'];
const JS_EXTENSIONS = ['js', 'jsx', 'mjs', 'cjs'];

function isExtensionAllowed(tsconfig: TsConfig, path: string): boolean {
  const ext = extension(path);
  if (ext === undefined) return false;
  return TS_EXTENSIONS.includes(ext) || (tsconfig.compilerOptions.allowJs === true && JS_EXTENSIONS.includes(ext));
}

/** Whether `path` has no extension, or is JavaScript the config does not
 * compile. */
function isExtensionlessOrUncompiledJs(tsconfig: TsConfig, path: string): boolean {
  const ext = extension(path);
  return ext === undefined || (tsconfig.compilerOptions.allowJs !== true && JS_EXTENSIONS.includes(ext));
}
