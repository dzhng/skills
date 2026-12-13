// What a member is reached through.

import { type IrDef, type IrNode, nodeName } from '../../ir/model.ts';
import { firstChar, isUppercase } from '../../util/text.ts';

/** The value a member is reached through. */
export type Receiver =
  | { kind: 'selfValue' }
  | { kind: 'local'; name: string }
  | { kind: 'path' }
  /** Fields in order from the base out. */
  | { kind: 'fieldChain'; base: Receiver; fields: IrNode[] }
  | { kind: 'callResult' }
  | { kind: 'unknown' };

export function receiverName(def: IrDef): string | undefined {
  const first = def.params[0];
  return first !== undefined && first.receiver ? first.name : undefined;
}

/** The fields of a chain from its base out, and the base itself. */
export function chain(node: IrNode): [IrNode, IrNode[]] | undefined {
  const fields: IrNode[] = [];
  let at = node;
  while (at.kind === 'field') {
    fields.push(at);
    const base = at.children[0];
    if (base === undefined) return undefined;
    at = base;
  }
  fields.reverse();
  return [at, fields];
}

/** What a node is, taking off operations that give access through it. */
export function receiver(def: IrDef | undefined, node: IrNode): Receiver {
  switch (node.kind) {
    case 'local':
      if (def !== undefined && receiverName(def) === nodeName(node)) return { kind: 'selfValue' };
      return { kind: 'local', name: nodeName(node) };
    case 'name':
      return isPath(node) ? { kind: 'path' } : { kind: 'local', name: nodeName(node) };
    case 'call':
      return { kind: 'callResult' };
    case 'field': {
      const found = chain(node);
      if (found === undefined) return { kind: 'unknown' };
      const [base, fields] = found;
      const of = receiver(def, base);
      return of.kind === 'unknown' ? of : { kind: 'fieldChain', base: of, fields };
    }
    case 'address':
    case 'ref':
    case 'deref':
    case 'propagate':
    case 'await':
    case 'view': {
      const value = node.children[0];
      return value === undefined ? { kind: 'unknown' } : receiver(def, value);
    }
    default:
      return { kind: 'unknown' };
  }
}

/** A qualified or resolved name can name a type or namespace. A bare
 * capitalized name is also treated as a possible type. */
export function isPath(node: IrNode): boolean {
  const first = firstChar(nodeName(node));
  return node.symbol !== undefined || nodeName(node).includes('::') || (first !== undefined && isUppercase(first));
}
