// The locals of a def: the names its parameters and patterns bind, wherever in
// it, and what gives each its value, in the order they are written. Binding
// reads the values to work out the types of the locals, and so what a method
// called on one names; the names say which identifiers in the def are its own
// rather than names a reader looks up.
//
// A pattern binds a name with a value only where its shape says which part of
// the value the name takes: a name alone, a name in `Some(..)` or `Ok(..)`, a
// variant's payload, an element of what a call returns.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import type { IrNode, IrType } from '../../../ir/model.ts';
import type { Binding, Init } from '../../../lower/lowered.ts';
import { expr } from './expr.ts';
import { defKind, type Lowerer, namedChildren, same } from './lower.ts';
import { exprPath, ty } from './types.ts';

/** Standard collection, `Option`, `Result` and iterator methods whose closure
 * of one parameter receives what their receiver holds. */
const CLOSURE_COMBINATORS = new Set([
  'all',
  'and_then',
  'any',
  'filter',
  'filter_map',
  'find',
  'find_map',
  'flat_map',
  'for_each',
  'inspect',
  'is_ok_and',
  'is_some_and',
  'map',
  'map_or',
  'map_or_else',
  'position',
  'retain',
  'retain_mut',
]);

/** A pattern that is a name and no more. */
function isName(kind: string): boolean {
  return kind === 'identifier' || kind === 'mut_pattern' || kind === 'ref_pattern' || kind === 'reference_pattern';
}

type Found = { names: Set<string>; bindings: Binding[] };

/** The names `holder`'s parameters and patterns bind, and its bindings. */
export function scanLocals(l: Lowerer, holder: Node): [Set<string>, Binding[]] {
  const found: Found = { names: new Set(), bindings: [] };
  const parameters = holder.childForFieldName('parameters');
  if (parameters !== null) {
    for (const parameter of namedChildren(parameters)) {
      if (parameter.type !== 'parameter') continue;
      const pattern = parameter.childForFieldName('pattern');
      const name = pattern === null ? '' : l.patternName(pattern);
      if (name !== 'self') found.names.add(name);
    }
  }
  const dry = l.dry;
  l.dry = true;
  scan(l, holder, true, found);
  l.dry = dry;
  return [found.names, found.bindings];
}

function scan(l: Lowerer, node: Node, root: boolean, found: Found): void {
  if (!root && defKind(node.type) !== undefined && node.type !== 'impl_item') return;
  switch (node.type) {
    case 'let_declaration': {
      const pattern = node.childForFieldName('pattern');
      if (pattern !== null) {
        const typeNode = node.childForFieldName('type');
        const declared = typeNode === null ? undefined : ty(l, typeNode);
        bind(l, pattern, declared, node.childForFieldName('value'), found);
      }
      break;
    }
    case 'let_condition':
    case 'for_expression': {
      const pattern = node.childForFieldName('pattern');
      if (pattern !== null) bind(l, pattern, undefined, node.childForFieldName('value'), found);
      break;
    }
    case 'match_arm': {
      const pattern = node.childForFieldName('pattern');
      if (pattern !== null) {
        const expression = node.parent?.parent ?? null;
        const value = expression !== null && expression.type === 'match_expression' ? expression.childForFieldName('value') : null;
        for (const child of namedChildren(pattern)) {
          if (['tuple_struct_pattern', 'or_pattern', 'mut_pattern', 'ref_pattern'].includes(child.type)) {
            bind(l, child, undefined, value, found);
          }
        }
      }
      break;
    }
    case 'closure_parameters':
      closureParameters(l, node, found);
      break;
  }
  for (const child of l.children(node)) scan(l, child, false, found);
}

function closureParameters(l: Lowerer, node: Node, found: Found): void {
  const receiver = combinatorReceiver(l, node);
  const children = namedChildren(node);
  const single = children.length === 1;
  for (const child of children) {
    if (child.type === 'parameter') {
      const pattern = child.childForFieldName('pattern');
      if (pattern === null) continue;
      const typeNode = child.childForFieldName('type');
      const declared = typeNode === null ? undefined : ty(l, typeNode);
      const value = declared === undefined && single ? receiver : null;
      bind(l, pattern, declared, value, found);
    } else if (single) {
      bind(l, child, undefined, receiver, found);
    }
  }
}

/** When `parameters` are a closure's passed straight to a combinator
 * (`v.retain_mut(|x| ..)`), what the combinator is called on (`v`). */
function combinatorReceiver(l: Lowerer, parameters: Node): Node | null {
  const closure = parameters.parent;
  if (closure === null || closure.type !== 'closure_expression') return null;
  const args = closure.parent;
  if (args === null || args.type !== 'arguments') return null;
  const call = args.parent;
  if (call === null || call.type !== 'call_expression') return null;
  const function_ = call.childForFieldName('function');
  if (function_ === null || function_.type !== 'field_expression') return null;
  const method = function_.childForFieldName('field');
  if (method === null) return null;
  return CLOSURE_COMBINATORS.has(l.text(method)) ? function_.childForFieldName('value') : null;
}

function value(l: Lowerer, node: Node | null): IrNode | undefined {
  return node === null ? undefined : expr(l, node);
}

function bind(l: Lowerer, pattern: Node, declared: IrType | undefined, valueNode: Node | null, found: Found): void {
  const kind = pattern.type;
  if (isName(kind)) {
    const names = patternNames(l, pattern);
    for (const name of names) found.names.add(name);
    if (names.length === 1) {
      const evaluated = value(l, valueNode);
      const init: Init | undefined = evaluated === undefined ? undefined : { kind: 'value', value: evaluated };
      if (declared !== undefined || init !== undefined) found.bindings.push({ name: names[0]!, declared, init });
    }
    return;
  }
  switch (kind) {
    case 'tuple_struct_pattern': {
      const typeNode = pattern.childForFieldName('type') ?? pattern.namedChild(0);
      if (typeNode === null) return;
      const path = exprPath(l, typeNode);
      const parts = namedChildren(pattern).filter((child) => !same(child, typeNode));
      const last = path.at(-1);
      const wraps = last === 'Some' || last === 'Ok';
      parts.forEach((part, index) => {
        const names = patternNames(l, part);
        for (const name of names) found.names.add(name);
        if (names.length !== 1 || !isName(part.type)) return;
        let init: Init | undefined;
        if (wraps && index === 0) {
          const evaluated = value(l, valueNode);
          init = evaluated === undefined ? undefined : { kind: 'value', value: evaluated };
        } else if (path.length > 0) {
          init = { kind: 'variantPayload', path: [...path], index };
        }
        if (init !== undefined) found.bindings.push({ name: names[0]!, declared: undefined, init });
      });
      return;
    }
    case 'tuple_pattern': {
      const elements = namedChildren(pattern);
      const call = value(l, valueNode);
      elements.forEach((element, index) => {
        const names = patternNames(l, element);
        for (const name of names) found.names.add(name);
        if (names.length === 1 && call !== undefined && isName(element.type)) {
          found.bindings.push({
            name: names[0]!,
            declared: undefined,
            init: { kind: 'tupleElement', call: structuredClone(call), index },
          });
        }
      });
      return;
    }
    case 'or_pattern':
      for (const branch of namedChildren(pattern)) bind(l, branch, undefined, valueNode, found);
      return;
    default:
      for (const name of patternNames(l, pattern)) found.names.add(name);
  }
}

/** The names a pattern binds directly: those under `mut`, `ref`, `&` and `@`,
 * and none inside a struct, a tuple or a variant. */
function patternNames(l: Lowerer, pattern: Node): string[] {
  const names: string[] = [];
  const stack = [pattern];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    switch (node.type) {
      case 'identifier':
      case 'metavariable':
        names.push(l.text(node));
        break;
      case 'mut_pattern':
      case 'ref_pattern':
      case 'captured_pattern':
      case 'reference_pattern':
        stack.push(...namedChildren(node));
        break;
    }
  }
  return names;
}
