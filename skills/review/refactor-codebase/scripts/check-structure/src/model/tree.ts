// The hierarchy of a workspace: its packages, each inside the package whose
// directory holds it, and their modules.

import { type Language, separator } from './language.ts';

/** A node of the hierarchy: the workspace, its packages, each inside the
 * package whose directory holds it, and their modules. A package's node is its
 * crate's root module. A directory that is not a package is not a level. */
export type NodeId = number;

export type NodeKind = 'workspace' | 'package' | 'module';

export interface Node {
  name: string;
  kind: NodeKind;
  parent: NodeId | undefined;
  depth: number;
  /** Test code, and so is everything inside it (`Tree.isTest`). */
  test: boolean;
  /** The language it and its modules are written in. The workspace has none of
   * its own. */
  language: Language | undefined;
}

export class Tree {
  private readonly nodes: Node[];
  private readonly children = new Map<string, NodeId>();

  /** A tree with only the workspace. */
  constructor() {
    this.nodes = [{ name: '', kind: 'workspace', parent: undefined, depth: 0, test: false, language: undefined }];
  }

  root(): NodeId {
    return 0;
  }

  /** A copy whose nodes change apart from this tree's. */
  clone(): Tree {
    const copy = new Tree();
    copy.nodes.length = 0;
    for (const node of this.nodes) copy.nodes.push({ ...node });
    for (const [key, id] of this.children) copy.children.set(key, id);
    return copy;
  }

  /** The child of `parent` with this kind and name, made if it is new, in
   * `parent`'s language. */
  child(parent: NodeId, kind: NodeKind, name: string): NodeId {
    return this.childWithLang(parent, kind, name, this.nodes[parent]!.language);
  }

  /** The same, in a language of its own: a package a frontend reads, and every
   * module inside it. */
  childWithLang(parent: NodeId, kind: NodeKind, name: string, language: Language | undefined): NodeId {
    const key = childKey(parent, kind, name);
    const existing = this.children.get(key);
    if (existing !== undefined) return existing;
    const id = this.nodes.length;
    if (id > 0xffff_ffff) throw new Error('fewer than 2^32 modules');
    const parentNode = this.nodes[parent]!;
    this.nodes.push({
      name,
      kind,
      parent,
      depth: parentNode.depth + 1,
      test: false,
      language: language ?? parentNode.language,
    });
    this.children.set(key, id);
    return id;
  }

  node(id: NodeId): Node {
    return this.nodes[id]!;
  }

  /** Every node, each after its parent. */
  ids(): NodeId[] {
    return this.nodes.map((_, index) => index);
  }

  parent(id: NodeId): NodeId | undefined {
    return this.node(id).parent;
  }

  /** `id`, then its parent, up to the root. */
  *ancestors(id: NodeId): Generator<NodeId> {
    for (let at: NodeId | undefined = id; at !== undefined; at = this.parent(at)) yield at;
  }

  commonAncestor(a: NodeId, b: NodeId): NodeId {
    while (this.node(a).depth > this.node(b).depth) a = this.parent(a)!;
    while (this.node(b).depth > this.node(a).depth) b = this.parent(b)!;
    while (a !== b) {
      a = this.parent(a)!;
      b = this.parent(b)!;
    }
    return a;
  }

  isWithin(id: NodeId, ancestor: NodeId): boolean {
    for (const a of this.ancestors(id)) if (a === ancestor) return true;
    return false;
  }

  /** The package `id` is in: itself, or its closest package ancestor. */
  packageOf(id: NodeId): NodeId | undefined {
    for (const a of this.ancestors(id)) if (this.node(a).kind === 'package') return a;
    return undefined;
  }

  isTest(id: NodeId): boolean {
    for (const a of this.ancestors(id)) if (this.node(a).test) return true;
    return false;
  }

  /** The direct child of `parent` with this name, whatever its kind. */
  findChildByName(parent: NodeId, name: string): NodeId | undefined {
    for (const kind of ['module', 'package'] as const) {
      const id = this.children.get(childKey(parent, kind, name));
      if (id !== undefined) return id;
    }
    return undefined;
  }

  /** `my_crate::kinds::epoll` for a Rust module, `app/src/queue` for a
   * TypeScript one, `.` for the workspace. */
  display(id: NodeId): string {
    const node = this.node(id);
    switch (node.kind) {
      case 'package':
        return node.name;
      case 'module': {
        const parent = this.parent(id)!;
        const between = node.language === undefined ? '::' : separator(node.language);
        return `${this.display(parent)}${between}${node.name}`;
      }
      case 'workspace':
        return '.';
    }
  }
}

function childKey(parent: NodeId, kind: NodeKind, name: string): string {
  return JSON.stringify([parent, kind, name]);
}
