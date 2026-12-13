// What discovery finds of a workspace: its packages and modules, and the files
// of each, which every frontend adds its language's part to.

import type { Import, Lowered } from '../lower/lowered.ts';
import type { Language } from '../model/language.ts';
import { type NodeId, Tree } from '../model/tree.ts';
import type { Configuration } from './configuration.ts';

export interface DiscoveredFile {
  /** Absolute path on disk. */
  absPath: string;
  /** Workspace-relative `/`-separated path. */
  relPath: string;
  /** Owning module in `WorkspaceLayout.tree`. */
  moduleId: NodeId;
  /** Owning package in `WorkspaceLayout.tree`. */
  packageId: NodeId;
  language: Language;
  isTest: boolean;
}

export class WorkspaceLayout {
  /** The workspace root every `relPath` is relative to. */
  readonly root: string;
  readonly tree = new Tree();
  readonly files: DiscoveredFile[] = [];
  /** By workspace-relative path, the module a file belongs to. */
  readonly fileToModule = new Map<string, NodeId>();
  /** Map from package name (and crate-normalized snake_case name for Rust) to
   * package `NodeId`. */
  readonly packageNames = new Map<string, NodeId>();
  /** The files of benchmark targets, by workspace-relative path: test code
   * whose work is to time what it runs. */
  readonly benchmarks = new Set<string>();

  constructor(root: string) {
    this.root = root;
  }
}

/** What a language's import statement names in the workspace: a module, and
 * optionally a specific exported item inside it. */
export type ResolvedImport = {
  module: NodeId;
  /** If set, imports this named symbol from `module` (e.g. `Foo`). If not and
   * the import is a namespace one, binds `module` itself. */
  itemName: string | undefined;
  /** True when the import names a default-exported item. */
  isDefault: boolean;
  /** True when wildcard glob import (`use a::*`, `export * from './a'`). */
  isGlob: boolean;
};

/** A language's frontend: it finds the language's part of a workspace, lowers
 * its files and says what their imports name. */
export interface Frontend {
  language(): Language;
  /** Check if `root` contains a project of this language. */
  detect(root: string): boolean;
  /** Populate packages, module hierarchy, and discovered source files into
   * `layout`. Throws an `Error` whose message is the tool's. */
  discover(root: string, configuration: Configuration, layout: WorkspaceLayout): void;
  /** A file lowered to the IR. */
  lowerFile(file: DiscoveredFile, source: string, configuration: Configuration): Lowered;
  /** What a lowered `import`, written in `fromModule` inside `fromFile`, names
   * in the workspace. */
  bindImport(layout: WorkspaceLayout, fromFile: DiscoveredFile, fromModule: NodeId, import_: Import): ResolvedImport | undefined;
}
