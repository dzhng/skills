// Multi-package TypeScript/JavaScript workspace discovery.

import type { NodeId } from '../../model/tree.ts';
import { compareBytes } from '../../util/order.ts';
import { isFile, readToString } from '../../util/io.ts';
import { rustTrim } from '../../util/text.ts';
import { matchesAnyExclude, matchesAnyGlob } from '../../workspace/glob.ts';
import type { WorkspaceLayout } from '../../workspace/layout.ts';
import { fileName, joinPath, relativePath } from '../../workspace/path.ts';
import { pnpmPatterns, trimEndSlashes, trimStartDotSlashes } from '../../workspace/pnpm.ts';
import { walk, type WalkEntry } from '../../workspace/walk.ts';
import { isSourceFile } from './source.ts';

/** Directories never descended into, whatever `.gitignore` says. */
const SKIP_DIRECTORIES = ['node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', 'coverage', '.git'];

/** A discovered package: its display name and its directory. */
type PackageDir = { name: string; dir: string };

/** Discover every package and source file under `root`, filling `layout`.
 * Throws an `Error` whose message is the tool's. */
export function discover(root: string, layout: WorkspaceLayout): void {
  for (const pkg of packages(root)) addPackage(root, pkg, layout);
}

/** The workspace's packages, in a deterministic order. */
function packages(root: string): PackageDir[] {
  const rootPackage = readPackageJson(root);
  const [includes, excludes] = workspacePatterns(rootPackage);
  const [pnpmIncludes, pnpmExcludes] = pnpmPatterns(root);
  const included = sortedUnique([...includes, ...pnpmIncludes]);
  const excluded = sortedUnique([...excludes, ...pnpmExcludes]);
  if (included.length === 0) return [{ name: packageName(rootPackage, root), dir: root }];
  const found: PackageDir[] = [];
  for (const relative of expandPatterns(root, included, excluded)) {
    const dir = joinPath(root, relative);
    found.push({ name: packageName(readPackageJson(dir), dir), dir });
  }
  if (found.length === 0) found.push({ name: packageName(rootPackage, root), dir: root });
  return found;
}

function sortedUnique(values: string[]): string[] {
  return [...values].sort(compareBytes).filter((value, i, all) => i === 0 || all[i - 1] !== value);
}

/** `serde_json::Value::get`: a field of an object, `undefined` for anything
 * else. */
function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}

function packageName(pkg: unknown, dir: string): string {
  const name = field(pkg, 'name');
  if (typeof name === 'string' && name !== '') return name;
  const directory = fileName(dir);
  if (directory !== undefined && directory !== '') return directory;
  return 'root';
}

function readPackageJson(dir: string): unknown {
  const path = joinPath(dir, 'package.json');
  if (!isFile(path)) return undefined;
  let text: string;
  try {
    text = readToString(path);
  } catch (error) {
    throw new Error(`cannot read \`${path}\`: ${(error as Error).message}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`invalid \`${path}\`: ${(error as Error).message}`);
  }
}

/** npm, yarn, and pnpm workspace patterns `[includes, excludes]` from a root
 * `package.json`. */
function workspacePatterns(rootPackage: unknown): [string[], string[]] {
  const workspaces = field(rootPackage, 'workspaces');
  if (workspaces === undefined) return [[], []];
  let entries: unknown[];
  if (Array.isArray(workspaces)) {
    entries = workspaces;
  } else if (typeof workspaces === 'object' && workspaces !== null) {
    const listed = field(workspaces, 'packages');
    if (!Array.isArray(listed)) return [[], []];
    entries = listed;
  } else {
    return [[], []];
  }
  const includes: string[] = [];
  const excludes: string[] = [];
  for (const raw of entries) {
    if (typeof raw !== 'string') continue;
    const pattern = trimEndSlashes(rustTrim(raw));
    if (pattern.startsWith('!')) {
      const negated = trimEndSlashes(trimStartDotSlashes(pattern.slice(1)));
      if (negated !== '') excludes.push(negated);
    } else {
      const included = trimStartDotSlashes(pattern);
      if (included !== '') includes.push(included);
    }
  }
  return [includes, excludes];
}

const keepEntry = (entry: WalkEntry) => !(entry.isDir && isSkippedDirectory(entry.path));

/** Directories matching the workspace globs (and not excluded) that hold a
 * `package.json`. */
function expandPatterns(root: string, includes: readonly string[], excludes: readonly string[]): string[] {
  let bounded = true;
  let depth = 0;
  for (const pattern of includes) {
    bounded &&= !pattern.includes('**');
    depth = Math.max(depth, pattern.split('/').length);
  }
  const found: string[] = [];
  for (const entry of walk(root, { ...(bounded && { maxDepth: depth }), filterEntry: keepEntry })) {
    if (!entry.isDir) continue;
    const relative = relativePath(root, entry.path);
    if (relative === '' || !matchesAnyGlob(relative, includes) || matchesAnyExclude(relative, excludes)) continue;
    if (!isFile(joinPath(entry.path, 'package.json'))) continue;
    found.push(relative);
  }
  return sortedUnique(found);
}

function addPackage(root: string, pkg: PackageDir, layout: WorkspaceLayout): void {
  const packageId = layout.tree.childWithLang(layout.tree.root(), 'package', pkg.name, 'typescript');
  if (!layout.packageNames.has(pkg.name)) layout.packageNames.set(pkg.name, packageId);
  addFiles(root, pkg, packageId, layout);
}

type SourceFile = { absolute: string; relative: string; insidePackage: string };

function addFiles(root: string, pkg: PackageDir, packageId: NodeId, layout: WorkspaceLayout): void {
  const sources: SourceFile[] = [];
  for (const entry of walk(pkg.dir, { filterEntry: keepEntry })) {
    if (!entry.isFile) continue;
    if (!isSourceFile(fileName(entry.path) ?? '')) continue;
    sources.push({
      absolute: entry.path,
      relative: relativePath(root, entry.path),
      insidePackage: relativePath(pkg.dir, entry.path),
    });
  }
  sources.sort((a, b) => compareBytes(a.relative, b.relative));
  for (const source of sources) {
    const directories = source.insidePackage.split('/');
    const file = directories.pop()!;
    let parent = packageId;
    directories.forEach((directory, depth) => {
      parent = layout.tree.child(parent, 'module', directory);
      if (isTestDirectory(directory, depth)) layout.tree.node(parent).test = true;
    });
    const isTest = isTestPath(directories, file);
    const moduleId = isBarrel(file) ? parent : layout.tree.child(parent, 'module', fileStem(file));
    if (isTest) layout.tree.node(moduleId).test = true;
    layout.files.push({
      absPath: source.absolute,
      relPath: source.relative,
      moduleId,
      packageId,
      language: 'typescript',
      isTest,
    });
    layout.fileToModule.set(source.relative, moduleId);
  }
}

/** `index.{ts,tsx,js,jsx,mts,cts,mjs,cjs}` belongs to its directory, like
 * Rust's `mod.rs`. */
function isBarrel(file: string): boolean {
  return fileStem(file) === 'index';
}

function fileStem(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot < 0 ? file : file.slice(0, dot);
}

function isTestDirectory(name: string, depth: number): boolean {
  return name === '__tests__' || name === '__mocks__' || (depth === 0 && (name === 'test' || name === 'tests'));
}

function isTestPath(directories: readonly string[], file: string): boolean {
  return (
    file.includes('.test.') ||
    file.includes('.spec.') ||
    directories.some((name, depth) => isTestDirectory(name, depth))
  );
}

function isSkippedDirectory(path: string): boolean {
  const name = fileName(path);
  return name !== undefined && SKIP_DIRECTORIES.includes(name);
}
