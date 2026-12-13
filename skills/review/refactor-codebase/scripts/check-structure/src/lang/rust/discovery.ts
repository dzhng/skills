// Cargo workspace and Rust module tree discovery, read directly from
// `Cargo.toml` manifests and source files with TOML and tree-sitter.
//
// A package's crate roots (`lib.rs`, bins, the build script, integration
// tests) are the package's modules; each `mod foo;` they declare in turn
// becomes a module of its own, resolved with Rust's file layout rules,
// `#[path]`, and `#[cfg(..)]`.

import { readdirSync, realpathSync } from 'node:fs';
import type { Node } from '../../../vendor/web-tree-sitter/tree-sitter.js';
import type { NodeId } from '../../model/tree.ts';
import { type Parsers, SourceText } from '../../parse/grammars.ts';
import { isDir, isFile, readToString } from '../../util/io.ts';
import type { Configuration } from '../../workspace/configuration.ts';
import { hasWildcard, matchesAnyExclude, wildcardMatch } from '../../workspace/glob.ts';
import type { WorkspaceLayout } from '../../workspace/layout.ts';
import {
  comparePaths,
  extension,
  fileName,
  fileStem,
  joinPath,
  parentOf,
  slashPath,
  stripPrefix,
} from '../../workspace/path.ts';
import { asArray, asStr, parseToml, strings, type TomlTable, type TomlValue, tomlGet } from '../../workspace/toml.ts';
import {
  attributesOf,
  built,
  CfgContext,
  enabledFeatures,
  impliesTestAttrs,
  innerAttributesOf,
  ofAttrs,
  pathOf,
} from './cfg.ts';

/** Discover the Rust packages, modules, and files below `root`. */
export function discover(root: string, configuration: Configuration, layout: WorkspaceLayout, parsers: Parsers): void {
  const rootManifest = readManifest(root);
  const directories: string[] = [];
  const hasPackage = tomlGet(rootManifest, 'package') !== undefined;
  if (hasPackage) directories.push(root);
  const workspace = tomlGet(rootManifest, 'workspace');
  if (workspace !== undefined) {
    const members = strings(tomlGet(workspace, 'members'));
    const excludes = strings(tomlGet(workspace, 'exclude')).map((pattern) => pattern.replace(/\/+$/, ''));
    for (const pattern of members) {
      if (matchesAnyExclude(pattern, excludes)) continue;
      directories.push(...memberDirectories(root, pattern, excludes));
    }
  }
  if (directories.length === 0) {
    // A virtual workspace whose members matched nothing holds no code.
    if (workspace !== undefined) return;
    throw new Error(`\`${joinPath(root, 'Cargo.toml')}\` has neither [package] nor [workspace]`);
  }
  const seenDirectories = new Set<string>();
  for (const directory of directories) {
    // Paths are equal as `Path`s are: by their components.
    const key = slashPath(directory);
    if (seenDirectories.has(key)) continue;
    seenDirectories.add(key);
    const manifest = comparePaths(directory, root) === 0 ? rootManifest : readManifest(directory);
    const spec = packageSpec(directory, manifest);
    if (spec === undefined) continue;
    packageModules(layout, root, spec, configuration, parsers);
  }
}

function readManifest(directory: string): TomlTable {
  const path = joinPath(directory, 'Cargo.toml');
  let text: string;
  try {
    text = readToString(path);
  } catch (error) {
    throw new Error(`cannot read \`${path}\`: ${(error as Error).message}`);
  }
  try {
    return parseToml(text);
  } catch (error) {
    throw new Error(`invalid \`${path}\`: ${(error as Error).message}`);
  }
}

/** One Cargo package: its manifest, its roots, and where it lives. */
type PackageSpec = {
  /** The name `[package].name` writes. */
  name: string;
  /** The name code calls the package's library: `[lib].name` or the
   * normalized package name. */
  crateName: string;
  manifest: TomlValue;
  roots: Root[];
};

/** What a target is built for. A file that is the root of two targets is the
 * first's of them. In order: `normal`, `test`, then `bench`, test code whose
 * work is to time what it runs. */
type Target = 'normal' | 'test' | 'bench';

const TARGET_ORDER: Record<Target, number> = { normal: 0, test: 1, bench: 2 };

/** One file a target compiles as a crate root. */
type Root = { path: string; target: Target };

function packageSpec(directory: string, manifest: TomlValue): PackageSpec | undefined {
  const name = asStr(tomlGet(tomlGet(manifest, 'package'), 'name'));
  if (name === undefined) return undefined;
  const lib = tomlGet(manifest, 'lib');
  const libName = asStr(tomlGet(lib, 'name'));
  const crateName = libName !== undefined && libName !== '' ? libName : name.replaceAll('-', '_');
  const roots: Root[] = [];
  const add = (path: string, target: Target) => addRoot(roots, path, target);
  // Library root.
  const libPath = asStr(tomlGet(lib, 'path'));
  if (libPath !== undefined) {
    add(joinPath(directory, libPath), 'normal');
  } else {
    const fallback = joinPath(directory, 'src/lib.rs');
    if (lib !== undefined || isFile(fallback)) add(fallback, 'normal');
  }
  // Bins: those the manifest names, then the ones cargo finds beside them.
  const bins = asArray(tomlGet(manifest, 'bin'));
  if (bins !== undefined) {
    for (const bin of bins) {
      const binName: string = asStr(tomlGet(bin, 'name')) ?? name;
      const binPath = asStr(tomlGet(bin, 'path'));
      if (binPath !== undefined) {
        add(joinPath(directory, binPath), 'normal');
      } else {
        if (binName === name && isFile(joinPath(directory, 'src/main.rs'))) {
          add(joinPath(directory, 'src/main.rs'), 'normal');
        }
        for (const candidate of [
          joinPath(directory, `src/bin/${binName}.rs`),
          joinPath(directory, `src/bin/${binName}/main.rs`),
        ]) {
          if (isFile(candidate)) add(candidate, 'normal');
        }
      }
    }
  }
  const main = joinPath(directory, 'src/main.rs');
  if (isFile(main)) add(main, 'normal');
  for (const candidate of binFiles(joinPath(directory, 'src/bin'))) add(candidate, 'normal');
  // The build script, whose `#[path]` modules are part of the package too.
  const build = tomlGet(tomlGet(manifest, 'package'), 'build');
  if (build === false) {
    // No build script.
  } else if (typeof build === 'string') {
    add(joinPath(directory, build), 'normal');
  } else {
    const script = joinPath(directory, 'build.rs');
    if (isFile(script)) add(script, 'normal');
  }
  // Examples, named by the manifest or found in `examples/`.
  for (const example of asArray(tomlGet(manifest, 'example')) ?? []) {
    const path = asStr(tomlGet(example, 'path'));
    if (path !== undefined) add(joinPath(directory, path), 'normal');
  }
  for (const candidate of binFiles(joinPath(directory, 'examples'))) add(candidate, 'normal');
  // Integration tests and benches, named by the manifest or found in `tests/`
  // and `benches/`.
  for (const [section, folder, kind] of [
    ['test', 'tests', 'test'],
    ['bench', 'benches', 'bench'],
  ] as const) {
    for (const target of asArray(tomlGet(manifest, section)) ?? []) {
      const path = asStr(tomlGet(target, 'path'));
      if (path !== undefined) add(joinPath(directory, path), kind);
    }
    for (const candidate of binFiles(joinPath(directory, folder))) add(candidate, kind);
  }
  return { name, crateName, manifest, roots };
}

function addRoot(roots: Root[], path: string, target: Target): void {
  if (!isFile(path)) return;
  const existing = roots.find((root) => comparePaths(root.path, path) === 0);
  if (existing !== undefined) {
    if (TARGET_ORDER[target] < TARGET_ORDER[existing.target]) existing.target = target;
    return;
  }
  roots.push({ path, target });
}

/** The paths of a directory's entries, unsorted; none when it cannot be read. */
function entryPaths(directory: string): string[] {
  try {
    return readdirSync(directory).map((name) => joinPath(directory, name));
  } catch {
    return [];
  }
}

/** The subdirectories of `directory`, by the entry's own type: a symlink to a
 * directory is none. */
function childDirectories(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => joinPath(directory, entry.name));
  } catch {
    return [];
  }
}

/** `dir/*.rs` and `dir/*\/main.rs`, sorted. */
function binFiles(directory: string): string[] {
  const files: string[] = [];
  const entries = entryPaths(directory).sort(comparePaths);
  for (const entry of entries) {
    if (isFile(entry) && extension(entry) === 'rs') {
      files.push(entry);
    } else if (isDir(entry)) {
      const main = joinPath(entry, 'main.rs');
      if (isFile(main)) files.push(main);
    }
  }
  return files;
}

/** Workspace members `pattern` names, resolved without cargo. */
function memberDirectories(root: string, written: string, excludes: readonly string[]): string[] {
  const pattern = written.replace(/\/+$/, '');
  if (!hasWildcard(pattern)) {
    const directory = joinPath(root, pattern);
    const relative = slashPath(pattern);
    if (matchesAnyExclude(relative, excludes) || !isFile(joinPath(directory, 'Cargo.toml'))) return [];
    return [directory];
  }
  const directories: string[] = [];
  expandGlob(root, pattern, directories);
  return directories.filter((directory) => {
    const relative = categoryMatches(root, directory);
    return relative !== undefined && !matchesAnyExclude(relative, excludes);
  });
}

function categoryMatches(root: string, directory: string): string | undefined {
  const relative = stripPrefix(directory, root);
  return relative === undefined ? undefined : slashPath(relative);
}

/** Expand a workspace member glob such as `crates/*` or `tools/**`. */
function expandGlob(root: string, pattern: string, out: string[]): void {
  const parts = pattern.split('/').filter((part) => part !== '');
  let current = [root];
  for (const component of parts) {
    let next: string[] = [];
    if (component === '**') {
      for (const base of current) collectDirectories(base, next);
    } else if (hasWildcard(component)) {
      for (const base of current) next.push(...matchingDirectories(base, component));
    } else {
      for (const base of current) {
        const candidate = joinPath(base, component);
        if (isDir(candidate)) next.push(candidate);
      }
    }
    next.sort(comparePaths);
    next = next.filter((path, index) => index === 0 || comparePaths(path, next[index - 1]!) !== 0);
    current = next;
    if (current.length === 0) return;
  }
  out.push(...current.filter((directory) => isFile(joinPath(directory, 'Cargo.toml'))));
}

function collectDirectories(base: string, out: string[]): void {
  out.push(base);
  const children = childDirectories(base).sort(comparePaths);
  for (const child of children) {
    const name = fileName(child);
    const hidden = name !== undefined && name.startsWith('.');
    if (hidden || name === 'target') continue;
    collectDirectories(child, out);
  }
}

function matchingDirectories(base: string, pattern: string): string[] {
  return childDirectories(base)
    .filter((path) => {
      const name = fileName(path);
      return name !== undefined && wildcardMatch(pattern, name);
    })
    .sort(comparePaths);
}

/** Register one package's modules and files. */
function packageModules(
  layout: WorkspaceLayout,
  root: string,
  spec: PackageSpec,
  configuration: Configuration,
  parsers: Parsers,
): void {
  const top = layout.tree.root();
  const pkg = layout.tree.childWithLang(top, 'package', spec.crateName, 'rust');
  layout.packageNames.set(spec.name, pkg);
  layout.packageNames.set(spec.crateName, pkg);
  const features = enabledFeatures(spec.manifest, configuration);
  const context = new CfgContext(configuration, features);
  const walker = new Walker(layout, root, pkg, context, parsers);
  for (const target of spec.roots) {
    const walked = walker.layout.files.length;
    walker.walkRoot(target);
    if (target.target === 'bench') {
      for (const file of walker.layout.files.slice(walked)) walker.layout.benchmarks.add(file.relPath);
    }
  }
  walker.finish();
}

type BuildFlags = { normal: boolean; test: boolean };

class Walker {
  readonly layout: WorkspaceLayout;
  private readonly root: string;
  private readonly pkg: NodeId;
  private readonly context: CfgContext;
  private readonly flags = new Map<NodeId, BuildFlags>();
  private readonly seen = new Set<string>();
  private readonly parsers: Parsers;

  constructor(layout: WorkspaceLayout, root: string, pkg: NodeId, context: CfgContext, parsers: Parsers) {
    this.layout = layout;
    this.root = root;
    this.pkg = pkg;
    this.context = context;
    this.parsers = parsers;
  }

  walkRoot(target: Root): void {
    const base = parentOf(target.path) ?? this.root;
    const scope = moduleDirectory(target.path, true);
    this.walkFile(target.path, this.pkg, scope, base, target.target !== 'normal');
  }

  private walkFile(path: string, module: NodeId, scope: string, base: string, inTest: boolean): void {
    const relative = this.relative(path);
    if (relative === undefined) return;
    let canonical: string;
    try {
      canonical = realpathSync(path);
    } catch {
      canonical = path;
    }
    if (this.seen.has(canonical)) return;
    this.seen.add(canonical);
    let source: SourceText;
    try {
      source = new SourceText(readToString(path));
    } catch {
      return;
    }
    const tree = this.parsers.parse('rust', source);
    try {
      const innerAttrs = innerAttributesOf(tree.rootNode, source);
      const innerCfg = ofAttrs(innerAttrs, this.context);
      if (!built(innerCfg)) return;
      const testContext = inTest || impliesTestAttrs(innerAttrs);
      this.layout.fileToModule.set(relative, module);
      this.layout.files.push({
        absPath: path,
        relPath: relative,
        moduleId: module,
        packageId: this.pkg,
        language: 'rust',
        isTest: testContext,
      });
      this.walkScope(tree.rootNode, module, scope, base, testContext, source);
    } finally {
      tree.delete();
    }
  }

  private walkScope(node: Node, module: NodeId, directory: string, base: string, testContext: boolean, source: SourceText): void {
    for (const child of node.namedChildren) {
      if (child === null || child.type !== 'mod_item') continue;
      const attributes = attributesOf(child, source);
      const cfg = ofAttrs(attributes, this.context);
      if (!built(cfg)) continue;
      const nameNode = child.childForFieldName('name');
      if (nameNode === null) continue;
      const name = source.slice(nameNode.startIndex, nameNode.endIndex);
      const onlyForTests = impliesTestAttrs(attributes);
      const builtNormal = built(cfg) && !onlyForTests && !testContext;
      const builtTest = cfg.test;
      const body = child.childForFieldName('body');
      if (body !== null) {
        const innerAttrs = innerAttributesOf(body, source);
        const innerCfg = ofAttrs(innerAttrs, this.context);
        if (!built(innerCfg)) continue;
        const innerTest = onlyForTests || impliesTestAttrs(innerAttrs);
        const innerNormal = built(cfg) && !innerTest && !testContext;
        const innerBuiltTest = cfg.test && innerCfg.test;
        const inner = this.layout.tree.child(module, 'module', name);
        this.record(inner, innerNormal, innerBuiltTest);
        this.walkScope(body, inner, joinPath(directory, name), joinPath(base, name), testContext || innerTest, source);
      } else {
        const written = pathOf(attributes, this.context);
        const candidate =
          written !== undefined
            ? joinPath(base, written)
            : [joinPath(directory, `${name}.rs`), joinPath(joinPath(directory, name), 'mod.rs')].find(isFile);
        if (candidate === undefined || !isFile(candidate)) continue;
        const inner = this.layout.tree.child(module, 'module', name);
        this.record(inner, builtNormal, builtTest);
        const scope = moduleDirectory(candidate, false);
        const fileBase = parentOf(candidate) ?? base;
        this.walkFile(candidate, inner, scope, fileBase, testContext);
      }
    }
  }

  private record(module: NodeId, normal: boolean, test: boolean): void {
    let flags = this.flags.get(module);
    if (flags === undefined) {
      flags = { normal: false, test: false };
      this.flags.set(module, flags);
    }
    flags.normal ||= normal;
    flags.test ||= test;
  }

  finish(): void {
    for (const [id, flags] of this.flags) {
      const node = this.layout.tree.node(id);
      if (node.kind !== 'module') continue;
      node.test = isTestModule(node.name) || (flags.test && !flags.normal);
    }
    for (const file of this.layout.files) {
      if (file.packageId === this.pkg) file.isTest ||= this.layout.tree.isTest(file.moduleId);
    }
  }

  private relative(path: string): string | undefined {
    const relative = stripPrefix(path, this.root);
    return relative === undefined ? undefined : slashPath(relative);
  }
}

/** The directory whose `foo.rs` and `foo/mod.rs` a `mod foo;` in `file`
 * names. */
export function moduleDirectory(file: string, isRoot: boolean): string {
  const parent = parentOf(file) ?? '';
  const name = fileName(file) ?? '';
  if (isRoot || name === 'mod.rs' || name === 'lib.rs' || name === 'main.rs') return parent;
  return joinPath(parent, fileStem(file) ?? '');
}

/** Names that mark test code even without `#[cfg(test)]`. */
export function isTestModule(name: string): boolean {
  return name === 'tests' || name === 'test' || name.endsWith('_tests') || name.startsWith('test_');
}
