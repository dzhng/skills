// What binding knows of a workspace while it binds: every def in one table,
// the names each module declares, exports and imports, and what each type
// has and holds. Each pass of binding fills in a part of it.

import type { DefKind } from '../ir/model.ts';
import type { Scope } from '../lower/lowered.ts';
import type { Language } from '../model/language.ts';
import { type NodeId, Tree } from '../model/tree.ts';
import type { WorkspaceLayout } from '../workspace/layout.ts';

/** A def of the workspace: a package, a module, or a declaration of a file. */
export interface Entry {
  /** How its module writes it: `RunQueue`, `RunQueue::items`. */
  name: string;
  /** The module it is written in. */
  owner: NodeId;
  /** The module it is, for a package or a module. */
  module: NodeId | undefined;
  kind: DefKind;
  /** What it is written for: a type, for its fields, variants and methods. */
  parent: number | undefined;
  /** The file and the declaration of it, for a declaration. */
  decl: [number, number] | undefined;
  symbol: string;
}

export function isModule(entry: Entry): boolean {
  return entry.kind === 'package' || entry.kind === 'module';
}

export interface FileCtx {
  module: NodeId;
  language: Language;
  test: boolean;
  /** A benchmark's, which times what it runs as its work. */
  bench: boolean;
  /** Its place among the layout's files. */
  discovered: number | undefined;
  scopes: Map<Scope, NodeId>;
  /** The entry of each of its declarations. */
  decls: number[];
}

/** What a path segment names before it is turned into a def. */
export type Target = { kind: 'module'; node: NodeId } | { kind: 'entry'; entry: number };

export type Names = Map<string, number>;

export class Binder {
  readonly layout: WorkspaceLayout;
  tree = new Tree();
  readonly files: FileCtx[] = [];
  readonly entries: Entry[] = [];
  /** The entry of every package and module. */
  readonly moduleEntries = new Map<NodeId, number>();
  /** Every def declared directly in a module, exported or not. */
  readonly moduleDecls = new Map<NodeId, Names>();
  /** The exported defs of every module, before imports are followed. */
  readonly localExports = new Map<NodeId, Names>();
  /** The exported defs of every module, re-exports followed. */
  moduleExports = new Map<NodeId, Names>();
  moduleDefault = new Map<NodeId, number>();
  /** Names a module imports, by the name its code uses for them. */
  readonly moduleImports = new Map<NodeId, Names>();
  /** Modules imported whole, by the name code uses for them. */
  readonly moduleNamespaces = new Map<NodeId, Map<string, NodeId>>();
  /** Modules whose exports a glob import puts in a module's scope. */
  readonly moduleGlobs = new Map<NodeId, NodeId[]>();
  readonly typeFields = new Map<number, Names>();
  readonly typeVariants = new Map<number, Names>();
  /** Methods and associated items of a type, by name. */
  readonly typeMethods = new Map<number, Names>();
  /** The workspace type a field holds. */
  readonly fieldTypes = new Map<number, number>();
  /** What a type alias (`type A = B`) stands for. */
  readonly typeAliases = new Map<number, number>();
  /** `Self` for what is written in an `impl` block. */
  readonly selfTypes = new Map<number, number>();
  /** The workspace type a function returns. */
  readonly returnTypes = new Map<number, number>();
  /** What each element of the tuple a function returns is. */
  readonly returnTupleTypes = new Map<number, (number | undefined)[]>();
  readonly packageNames: Map<string, NodeId>;
  /** Every symbol of the workspace. */
  readonly symbols = new Set<string>();

  constructor(layout: WorkspaceLayout) {
    this.packageNames = layout.packageNames;
    this.layout = layout;
  }
}

/** The module `scope` of file `file` is. */
export function scopeOf(binder: Binder, file: number, scope: Scope): NodeId {
  const context = binder.files[file]!;
  return context.scopes.get(scope) ?? context.module;
}

/** The value of `key` in `map`, an empty one put there if there is none. */
export function orDefault<K, V>(map: Map<K, V>, key: K, empty: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = empty();
    map.set(key, value);
  }
  return value;
}

/** The names `map` holds for `key`, none put there if it holds nothing. */
export function namesOf<K>(map: Map<K, Names>, key: K): Names {
  return orDefault(map, key, () => new Map());
}
