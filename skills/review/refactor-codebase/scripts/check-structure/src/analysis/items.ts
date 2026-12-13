// The hierarchy, the files and the items, from the defs: one item for each
// def, in the IR's order, and one tree node for each package and module, by
// `in`.

import type { IrDef, IrWorkspace } from '../ir/model.ts';
import { parseLanguage } from '../model/language.ts';
import { type NodeId, Tree } from '../model/tree.ts';
import { holdsNothing } from './lang/lang.ts';
import { emptyProgram, type File, type FileId, type Item, type ItemId, type ItemKind, type Program } from './program.ts';

/** How the IR's symbols and paths are found among what is built of them. */
export class Index {
  /** By `ItemId`: the def each item is. */
  readonly defs: IrDef[];
  readonly items = new Map<string, ItemId>();
  readonly files = new Map<string, FileId>();
  /** The tree node of each package and module, by symbol. */
  readonly modules: Map<string, NodeId>;

  constructor(defs: IrDef[], modules: Map<string, NodeId>) {
    this.defs = defs;
    this.modules = modules;
  }

  /** The item `symbol` names, when it is a def of the workspace. */
  item(symbol: string | undefined): ItemId | undefined {
    return symbol === undefined ? undefined : this.items.get(symbol);
  }

  def(item: ItemId): IrDef {
    return this.defs[item]!;
  }
}

/** The program with its tree, files and items, and how to find them. */
export function build(workspace: IrWorkspace): [Program, Index] {
  const tree = new Tree();
  const index = new Index(workspace.defs, modules(workspace, tree));
  const root = tree.root();
  const files: File[] = workspace.files.map((file, at) => {
    index.files.set(file.path, at);
    return {
      path: file.path,
      module: index.modules.get(file.module) ?? root,
      test: file.test,
      lines: file.lines,
    };
  });
  workspace.defs.forEach((def, at) => index.items.set(def.symbol, at));
  const items = workspace.defs.map((def) => item(def, index, tree));
  const program = emptyProgram(tree);
  program.files = files;
  program.items = items;
  return [program, index];
}

/** A node of `tree` for each package and module def, each under the one it is
 * in, in their order. */
function modules(workspace: IrWorkspace, tree: Tree): Map<string, NodeId> {
  const nodes = new Map<string, NodeId>();
  let pending = workspace.defs.filter((def) => def.kind === 'package' || def.kind === 'module');
  // A producer writes a module after the one it is in; one that does not
  // waits for it, and one in a module that is nowhere is at the root.
  while (pending.length > 0) {
    const before = pending.length;
    const waiting: IrDef[] = [];
    for (const def of pending) {
      let parent: NodeId;
      if (def.inside === undefined) parent = tree.root();
      else {
        const node = nodes.get(def.inside);
        if (node === undefined) {
          waiting.push(def);
          continue;
        }
        parent = node;
      }
      nodes.set(def.symbol, addModule(tree, parent, def));
    }
    if (waiting.length === before) {
      for (const def of waiting.splice(0)) nodes.set(def.symbol, addModule(tree, tree.root(), def));
    }
    pending = waiting;
  }
  return nodes;
}

function addModule(tree: Tree, parent: NodeId, def: IrDef): NodeId {
  const kind = def.kind === 'package' ? 'package' : 'module';
  const language = def.language === undefined ? undefined : parseLanguage(def.language);
  const node = tree.childWithLang(parent, kind, def.name, language);
  tree.node(node).test ||= def.test;
  return node;
}

function item(def: IrDef, index: Index, tree: Tree): Item {
  const module = index.modules.get(def.symbol);
  const owner =
    module !== undefined
      ? (tree.parent(module) ?? tree.root())
      : ((def.inside === undefined ? undefined : index.modules.get(def.inside)) ?? tree.root());
  const kind: ItemKind = def.kind === 'package' ? 'module' : def.kind;
  const language = tree.node(owner).language;
  return {
    name: def.name,
    owner,
    module,
    file: def.file !== undefined && module === undefined ? index.files.get(def.file) : undefined,
    kind,
    parent: index.item(def.of),
    traitImpl: def.implements !== undefined,
    takesSelf: def.params[0]?.receiver ?? false,
    holdsNothing: kind === 'field' && def.ty !== undefined && holdsNothing(language, def.ty),
    mayEscape: false,
  };
}
