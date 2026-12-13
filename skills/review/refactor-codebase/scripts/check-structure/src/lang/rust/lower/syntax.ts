// What Rust's lowering reads of a node's syntax alone: the kind of def an item
// writes, and where a type or path sits among the syntax around it.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import type { DefKind } from '../../../ir/model.ts';
import { namedChildren, same } from '../../../parse/node.ts';

/** The kind of def an item of this syntax is. */
export function defKind(kind: string): DefKind | undefined {
  switch (kind) {
    case 'struct_item':
    case 'union_item':
    case 'enum_item':
    case 'trait_item':
    case 'type_item':
    case 'associated_type':
      return 'type';
    case 'impl_item':
      return 'impl';
    case 'function_item':
    case 'function_signature_item':
      return 'function';
    case 'const_item':
    case 'static_item':
      return 'constant';
    case 'enum_variant':
      return 'variant';
    case 'field_declaration':
      return 'field';
    default:
      return undefined;
  }
}

/** The types a list of type arguments applies, in order: what a binding such
 * as `Item = T` binds, and no lifetime or constant. */
export function typeArguments(node: Node): Node[] {
  const out: Node[] = [];
  for (const child of namedChildren(node)) {
    switch (child.type) {
      case 'lifetime':
      case 'block':
      case 'integer_literal':
      case 'string_literal':
      case 'line_comment':
      case 'block_comment':
        break;
      case 'type_binding': {
        const bound = child.childForFieldName('type');
        if (bound !== null) out.push(bound);
        break;
      }
      default:
        out.push(child);
    }
  }
  return out;
}

/** A type name the syntax around it declares, rather than names. */
export function typeNameIsDefinition(node: Node): boolean {
  const parent = node.parent;
  if (parent === null) return false;
  switch (parent.type) {
    case 'struct_item':
    case 'union_item':
    case 'enum_item':
    case 'trait_item':
    case 'type_item':
    case 'associated_type':
    case 'use_declaration':
    case 'scoped_type_identifier':
    case 'struct_expression':
      return true;
    case 'type_binding':
      return same(parent.childForFieldName('name'), node);
    default:
      return false;
  }
}

export function inUseDeclaration(node: Node): boolean {
  for (let current = node.parent; current !== null; current = current.parent) {
    if (current.type === 'use_declaration') return true;
  }
  return false;
}

/** A path that is part of a larger one, or whose call or literal names it on
 * its own. */
export function pathHandledElsewhere(node: Node): boolean {
  const parent = node.parent;
  if (parent === null) return false;
  switch (parent.type) {
    case 'call_expression':
      return same(parent.childForFieldName('function'), node);
    case 'macro_invocation':
    case 'generic_function':
    case 'scoped_identifier':
    case 'scoped_type_identifier':
      return true;
    case 'struct_expression':
      return same(parent.childForFieldName('name'), node);
    default:
      return inUseDeclaration(node);
  }
}
