// Small programs for the graph's and the lints' tests, built item by item.

import { emptyProgram, type ItemId, type ItemKind, type Program } from '../../src/analysis/program.ts';
import { type NodeId, Tree } from '../../src/model/tree.ts';

/** A program of one crate, `p`, with one file for each module. */
export class Sample {
  readonly program: Program;

  constructor() {
    const tree = new Tree();
    tree.child(tree.root(), 'package', 'p');
    this.program = emptyProgram(tree);
  }

  /** The module at `path` below the crate, `""` for the crate itself. */
  module(path: string): NodeId {
    const tree = this.program.tree;
    let node = tree.child(tree.root(), 'package', 'p');
    for (const name of path.split('::').filter((name) => name !== '')) node = tree.child(node, 'module', name);
    if (!this.program.files.some((file) => file.module === node)) {
      this.program.files.push({ path: `src/${path.replaceAll('::', '/')}.rs`, module: node, test: false, lines: 1 });
    }
    return node;
  }

  /** A file of `module`'s at `path`, of `lines` lines. */
  file(module: NodeId, path: string, lines: number): void {
    this.program.files.push({ path, module, test: false, lines });
  }

  item(owner: NodeId, name: string, kind: ItemKind): ItemId {
    const file = this.program.files.findIndex((file) => file.module === owner);
    this.program.items.push({
      name,
      owner,
      module: undefined,
      file: file < 0 ? undefined : file,
      kind,
      parent: undefined,
      traitImpl: false,
      takesSelf: false,
      holdsNothing: false,
      mayEscape: false,
    });
    return this.program.items.length - 1;
  }

  /** An item of `parent`'s, written in `owner`. */
  member(parent: ItemId, owner: NodeId, name: string, kind: ItemKind): ItemId {
    const id = this.item(owner, name, kind);
    this.program.items[id]!.parent = parent;
    return id;
  }

  /** A reference to `item` in `holder`'s code, on a line of its own. */
  refer(holder: ItemId, item: ItemId): void {
    const from = this.program.items[holder]!.owner;
    const file = this.program.files.findIndex((file) => file.module === from);
    if (file < 0) throw new Error('a module of the sample’s');
    this.program.references.push({
      file,
      line: this.program.references.length + 1,
      from,
      holder,
      item,
      copies: false,
      test: false,
    });
  }

  /** The same, where the code only takes a copy of `item`'s value. */
  read(holder: ItemId, item: ItemId): void {
    this.refer(holder, item);
    this.program.references[this.program.references.length - 1]!.copies = true;
  }
}
