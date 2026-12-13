// What Rust's lowering reads of a node's syntax alone: the kind of def an item
// writes.

import type { DefKind } from '../../../ir/model.ts';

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
