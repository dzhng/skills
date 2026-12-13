// What every lowering reads of a syntax tree's node, whatever its language:
// its children, whether it has a token, whether two nodes are one, and its
// text.

import type { Node } from '../../vendor/web-tree-sitter/tree-sitter.js';
import type { SourceText } from './grammars.ts';

/** Every named child of `node`. */
export function namedChildren(node: Node): Node[] {
  return node.namedChildren.filter((child): child is Node => child !== null);
}

/** Every child of `node`, named or not. */
export function allChildren(node: Node): Node[] {
  return node.children.filter((child): child is Node => child !== null);
}

/** Whether `node` has a child of `kind`, named or not. */
export function hasChild(node: Node, kind: string): boolean {
  return allChildren(node).some((child) => child.type === kind);
}

/** Whether two nodes are the same node of one tree. */
export function same(a: Node | null | undefined, b: Node | null | undefined): boolean {
  return a != null && b != null && a.equals(b);
}

/** The text of `node`, read at its own place in `source`. */
export function text(source: SourceText, node: Node): string {
  return source.slice(node.startIndex, node.endIndex);
}
