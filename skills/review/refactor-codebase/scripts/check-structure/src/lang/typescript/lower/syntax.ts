// What TypeScript's lowering reads of a tree: a node's code children, the
// nodes of some kinds under it, its text and line, and the names a property
// and a string write.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import type { SourceText } from '../../../parse/grammars.ts';

/** The named children of `node` that are code, comments left out. */
export function children(node: Node): Node[] {
  return node.namedChildren.filter((child): child is Node => child !== null && child.type !== 'comment' && child.type !== 'hash_bang_line');
}

/** Every node under `node` of one of `kinds`, in the order they are written. */
export function allOf(node: Node, kinds: readonly string[]): Node[] {
  const found: Node[] = [];
  const stack = [node];
  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    if (kinds.includes(current.type)) found.push(current);
    stack.push(...children(current).reverse());
  }
  return found;
}

/** Whether `node` has a token of `kind` among its children. */
export function hasToken(node: Node, kind: string): boolean {
  return node.children.some((child) => child !== null && child.type === kind);
}

/** Whether two nodes are the same node. */
export function same(a: Node | null, b: Node | null): boolean {
  return a !== null && b !== null && a.id === b.id;
}

export function text(source: SourceText, node: Node): string {
  return source.slice(node.startIndex, node.endIndex);
}

export function line(node: Node): number {
  return node.startPosition.row + 1;
}

/** A property's name: a string's value, a computed name's text inside its
 * brackets, or the text written. */
export function propertyName(source: SourceText, node: Node): string {
  switch (node.type) {
    case 'string':
      return stringValue(source, node);
    case 'computed_property_name':
      return trimMatches(text(source, node), '[]');
    default:
      return text(source, node);
  }
}

export function stringValue(source: SourceText, node: Node): string {
  const value = children(node)
    .filter((child) => child.type === 'string_fragment')
    .map((child) => text(source, child))
    .join('');
  return value === '' ? trimMatches(trimMatches(text(source, node), '"'), "'") : value;
}

/** `str::trim_matches` of the characters in `chars`. */
function trimMatches(value: string, chars: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && chars.includes(value[start]!)) start++;
  while (end > start && chars.includes(value[end - 1]!)) end--;
  return value.slice(start, end);
}
