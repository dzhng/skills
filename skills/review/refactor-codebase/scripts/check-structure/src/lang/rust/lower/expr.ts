// Code, as nodes. Rust's syntax lowers as the IR says, and as this:
//
// - `self` is a `local`; a path is a `name` written with `::`.
// - `*x` is a `deref` named `*`, `x?` a `propagate` named `?`, `x.await` an
//   `await` named `.await`; `!x` and `-x` are `op`s of one part.
// - A macro is an `op` named with its `!`, holding its arguments where they
//   parse as code; `vec!` only builds a value and is an `other`.
// - `x.m::<T>()` calls an `other` named `::<>`, holding the `field` and the
//   types.
// - A `let` whose pattern is more than a name, `if let`, and a pattern of a
//   `for` or a closure, are a `bind`: the value, if any, then a group of a
//   `let` for each name the pattern binds and a `name` for each path it names.
//   A match arm is an `other` named `arm`: its pattern's parts, its guard, its
//   value.
// - An item or a `use` written in a block is its own def or import, and an
//   `other` named by its syntax in the block.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import {
  binding as bindingNode,
  type IrNode,
  type IrType,
  type NodeKind,
  namedNode,
  newNode,
  ungroup,
  withChildren,
} from '../../../ir/model.ts';
import { ASK } from '../../../lower/lowered.ts';
import { defKind, type Lowerer, namedChildren, allChildren, same } from './lower.ts';
import { exprPath, hasChild, inUseDeclaration, pathHandledElsewhere, ty, typeArguments, typeNameIsDefinition } from './types.ts';

/** `node`, as code. */
export function expr(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  const named = (kind: NodeKind, name: string) => namedNode(kind, line, name);
  switch (node.type) {
    case 'identifier':
      return identifier(l, node);
    case 'self':
      return named('local', 'self');
    case 'super':
    case 'crate':
    case 'metavariable':
      return named('name', l.text(node));
    case 'scoped_identifier':
    case 'generic_function':
      return pathName(l, node, !pathHandledElsewhere(node));
    case 'scoped_type_identifier_in_expression_position':
      return pathName(l, node, false);
    case 'type_identifier':
    case 'primitive_type':
    case 'scoped_type_identifier':
    case 'generic_type':
    case 'generic_type_with_turbofish':
    case 'reference_type':
    case 'pointer_type':
    case 'array_type':
    case 'tuple_type':
    case 'unit_type':
    case 'never_type':
    case 'function_type':
    case 'abstract_type':
    case 'dynamic_type':
    case 'bounded_type':
    case 'qualified_type':
    case 'bracketed_type':
      return typeNode(l, node);
    case 'integer_literal':
    case 'float_literal':
    case 'string_literal':
    case 'raw_string_literal':
    case 'char_literal':
    case 'boolean_literal':
      return named('lit', l.text(node));
    case 'field_expression':
      return field(l, node);
    case 'call_expression':
      return call(l, node);
    case 'struct_expression':
      return structExpression(l, node);
    case 'assignment_expression':
      return withChildren(newNode('assign', line), fieldsOf(l, node, ['left', 'right']));
    case 'compound_assignment_expr': {
      const left = fieldsOf(l, node, ['left']);
      const right = fieldsOf(l, node, ['right']);
      const op = withChildren(named('op', operator(l, node)), right);
      return withChildren(newNode('assign', line), [...left, op]);
    }
    case 'binary_expression': {
      const parts = fieldsOf(l, node, ['left', 'right']);
      return withChildren(named('op', operator(l, node)), parts);
    }
    case 'unary_expression': {
      const op = operator(l, node);
      const parts = partsOf(l, node);
      return withChildren(named(op === '*' ? 'deref' : 'op', op), parts);
    }
    case 'reference_expression': {
      const mutable = hasChild(node, 'mutable_specifier');
      const value = fieldsOf(l, node, ['value']);
      return withChildren(named('ref', mutable ? '&mut' : '&'), value);
    }
    case 'index_expression': {
      // A macro's arguments can read as one with other than two parts.
      const parts = partsOf(l, node);
      return withChildren(newNode(parts.length === 2 ? 'index' : 'other', line), parts);
    }
    case 'parenthesized_expression':
      return ungroup(line, partsOf(l, node));
    case 'tuple_expression':
    case 'unit_expression':
      return withChildren(named('other', 'tuple'), partsOf(l, node));
    case 'array_expression':
      return withChildren(named('other', 'array'), partsOf(l, node));
    case 'type_cast_expression': {
      const parts = fieldsOf(l, node, ['value']);
      const cast = node.childForFieldName('type');
      if (cast !== null) parts.push(typeNode(l, cast));
      return withChildren(named('other', 'as'), parts);
    }
    case 'range_expression': {
      const op = operator(l, node);
      return withChildren(named('other', op), partsOf(l, node));
    }
    case 'try_expression':
      return withChildren(named('propagate', '?'), partsOf(l, node));
    case 'await_expression':
      return withChildren(named('await', '.await'), partsOf(l, node));
    case 'block':
    case 'unsafe_block':
      return block(l, node);
    case 'expression_statement':
    case 'else_clause': {
      const inner = l.children(node)[0];
      return inner === undefined ? named('other', node.type) : expr(l, inner);
    }
    case 'if_expression': {
      const parts = fieldsOf(l, node, ['condition', 'consequence']);
      const alternative = node.childForFieldName('alternative');
      if (alternative !== null) parts.push(expr(l, alternative));
      return withChildren(newNode('branch', line), parts);
    }
    case 'let_condition': {
      const value = fieldsOf(l, node, ['value']);
      const patternNode = node.childForFieldName('pattern');
      const pattern = patternNode === null ? [] : patternParts(l, patternNode);
      return bindingNode(line, pattern, value);
    }
    case 'let_chain':
      return withChildren(named('other', '&&'), partsOf(l, node));
    case 'match_expression': {
      const parts = fieldsOf(l, node, ['value']);
      const arms = node.childForFieldName('body');
      if (arms !== null) for (const one of l.children(arms)) parts.push(arm(l, one));
      return withChildren(newNode('branch', line), parts);
    }
    case 'while_expression':
      return withChildren(newNode('loop', line), fieldsOf(l, node, ['condition', 'body']));
    case 'loop_expression':
      return withChildren(newNode('loop', line), fieldsOf(l, node, ['body']));
    case 'for_expression': {
      const parts = fieldsOf(l, node, ['value']);
      const pattern = node.childForFieldName('pattern');
      if (pattern !== null) parts.push(binding(l, pattern, undefined, [], line));
      parts.push(...fieldsOf(l, node, ['body']));
      return withChildren(newNode('loop', line), parts);
    }
    case 'closure_expression':
      return closure(l, node);
    case 'return_expression':
      return withChildren(newNode('return', line), partsOf(l, node));
    case 'macro_invocation':
      return macroCall(l, node);
    case 'let_declaration':
      return letDeclaration(l, node);
    case 'label':
    case 'lifetime':
      return named('other', l.text(node));
    default:
      return withChildren(named('other', node.type), partsOf(l, node));
  }
}

/** Each named part of `node` that is code, as code. */
function partsOf(l: Lowerer, node: Node): IrNode[] {
  return l
    .children(node)
    .filter((child) => child.type !== 'label' && child.type !== 'lifetime')
    .map((child) => expr(l, child));
}

/** The parts of `node` in the fields named, those it has. */
function fieldsOf(l: Lowerer, node: Node, fields: readonly string[]): IrNode[] {
  const parts: IrNode[] = [];
  for (const name of fields) {
    const child = node.childForFieldName(name);
    if (child !== null) parts.push(expr(l, child));
  }
  return parts;
}

/** The operator `node` is written with: its field, or its first token that is
 * no part of it. */
function operator(l: Lowerer, node: Node): string {
  const op = node.childForFieldName('operator');
  if (op !== null) return l.text(op);
  const token = allChildren(node).find((child) => !child.isNamed);
  return token === undefined ? '' : l.text(token);
}

/** An identifier read as code: a local when the def binds its name, and
 * otherwise a `name`, which asks to be bound where Rust reads it as a value. */
function identifier(l: Lowerer, node: Node): IrNode {
  const name = l.text(node);
  const line = l.line(node);
  if (l.locals.has(name)) return namedNode('local', line, name);
  const found = namedNode('name', line, name);
  if (identifierIsUse(node)) found.symbol = ASK;
  return found;
}

/** Whether an identifier is read where an expression goes, rather than named
 * by syntax that declares it or reads it otherwise. */
function identifierIsUse(node: Node): boolean {
  const parent = node.parent;
  if (parent === null) return false;
  switch (parent.type) {
    case 'let_declaration':
    case 'for_expression':
    case 'let_condition':
      return !same(parent.childForFieldName('pattern'), node);
    case 'field_expression':
    case 'arguments':
    case 'block':
    case 'binary_expression':
    case 'unary_expression':
    case 'reference_expression':
    case 'assignment_expression':
    case 'compound_assignment_expr':
    case 'index_expression':
    case 'array_expression':
    case 'tuple_expression':
    case 'if_expression':
    case 'match_expression':
    case 'while_expression':
    case 'loop_expression':
    case 'return_expression':
    case 'break_expression':
    case 'expression_statement':
    case 'try_expression':
    case 'await_expression':
    case 'type_cast_expression':
    case 'range_expression':
    case 'field_initializer':
    case 'unsafe_block':
    case 'struct_expression':
    case 'parenthesized_expression':
      return true;
    default:
      return false;
  }
}

/** `value.field`, asking for the member it names. */
function field(l: Lowerer, node: Node): IrNode {
  const member = node.childForFieldName('field');
  const found = namedNode('field', l.line(node), member === null ? '' : l.text(member));
  found.symbol = ASK;
  found.children = fieldsOf(l, node, ['value']);
  return found;
}

function call(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  const function_ = node.childForFieldName('function');
  const parts = [function_ === null ? namedNode('other', line, 'callee') : callee(l, function_)];
  const args = node.childForFieldName('arguments');
  if (args !== null) parts.push(...partsOf(l, args));
  return withChildren(newNode('call', line), parts);
}

/** What a call calls: a method's `field`, or a path's `name`, each asking for
 * what it names. */
function callee(l: Lowerer, function_: Node): IrNode {
  switch (function_.type) {
    case 'field_expression':
      return field(l, function_);
    case 'identifier':
      // A parameter or a local that is called is still a local.
      if (l.locals.has(l.text(function_))) return identifier(l, function_);
      return pathName(l, function_, true);
    case 'scoped_identifier':
    case 'scoped_type_identifier_in_expression_position':
      return pathName(l, function_, true);
    case 'generic_function': {
      const method = function_.childForFieldName('function');
      if (method !== null && method.type === 'field_expression') {
        const parts = [field(l, method), ...pathTypes(l, function_)];
        return withChildren(namedNode('other', l.line(function_), '::<>'), parts);
      }
      return pathName(l, function_, true);
    }
    default:
      return expr(l, function_);
  }
}

/** `Path { field: value, ..rest }`: a `new` asking for the type, an `init`
 * asking for each field. */
function structExpression(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  const name = node.childForFieldName('name');
  if (name === null) return withChildren(namedNode('other', line, 'struct_expression'), partsOf(l, node));
  const path = exprPath(l, name);
  const made = namedNode('new', l.line(name), path.join('::'));
  if (path.length > 0) made.symbol = ASK;
  // A path written with `::` is named a second time, as a type.
  if (name.type === 'scoped_type_identifier') made.children.push(pathName(l, name, !inUseDeclaration(name)));
  else made.children.push(...pathTypes(l, name));
  const body = node.childForFieldName('body');
  if (body !== null) {
    for (const initializer of l.children(body)) {
      let fieldNode: Node | null;
      let value: Node | null;
      if (initializer.type === 'field_initializer') {
        fieldNode = initializer.childForFieldName('field');
        value = initializer.childForFieldName('value');
      } else if (initializer.type === 'shorthand_field_initializer') {
        fieldNode = initializer.namedChild(0);
        value = fieldNode;
      } else {
        const rest = partsOf(l, initializer);
        made.children.push(withChildren(namedNode('other', l.line(initializer), '..'), rest));
        continue;
      }
      if (fieldNode === null) continue;
      const init = namedNode('init', l.line(fieldNode), l.text(fieldNode));
      init.symbol = ASK;
      if (value !== null) init.children.push(expr(l, value));
      made.children.push(init);
    }
  }
  return made;
}

/** A block's statements, in order. An item written in it is a def of its own
 * and a `use` an import of its module; each leaves an `other`. */
export function block(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  const parts: IrNode[] = [];
  for (const child of l.children(node)) {
    const kind = child.type;
    const item = defKind(kind) !== undefined || kind === 'mod_item' || kind === 'use_declaration';
    if (item && !l.inMacro) {
      if (!l.dry) {
        if (kind === 'mod_item') l.module(child);
        else if (kind === 'use_declaration') l.import(child);
        else l.decl(child, undefined);
      }
      parts.push(namedNode('other', l.line(child), kind));
    } else {
      parts.push(expr(l, child));
    }
  }
  return withChildren(newNode('block', line), parts);
}

function letDeclaration(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  const typeNode = node.childForFieldName('type');
  const declared = typeNode === null ? undefined : ty(l, typeNode);
  const value = fieldsOf(l, node, ['value']);
  const patternNode = node.childForFieldName('pattern');
  const parts = patternNode === null ? [] : patternParts(l, patternNode);
  const otherwise = fieldsOf(l, node, ['alternative']);
  const single = parts.length === 1 ? parts[0]! : undefined;
  if (single !== undefined && single.kind === 'let' && otherwise.length === 0) {
    const bound = withChildren(namedNode('let', line, single.name ?? ''), value);
    bound.ty = declared;
    return bound;
  }
  let bound = bindingNode(line, parts, value);
  if (otherwise.length > 0) bound = withChildren(newNode('branch', line), [bound, ...otherwise]);
  bound.ty = declared;
  return bound;
}

/** What a pattern binds, as one `let` when it binds a name and is no more, and
 * as a `bind` of its parts otherwise. */
function binding(l: Lowerer, pattern: Node, declared: IrType | undefined, value: IrNode[], line: number): IrNode {
  const parts = patternParts(l, pattern);
  const single = parts.length === 1 ? parts[0]! : undefined;
  if (single !== undefined && single.kind === 'let') {
    const bound = withChildren(namedNode('let', line, single.name ?? ''), value);
    bound.ty = declared;
    return bound;
  }
  const bound = bindingNode(line, parts, value);
  bound.ty = declared;
  return bound;
}

/** The parts of a pattern, in order: a `let` for each name it binds, a `name`
 * for each path it names, and what else it holds as code. */
function patternParts(l: Lowerer, node: Node): IrNode[] {
  const line = l.line(node);
  switch (node.type) {
    case 'identifier':
      return [namedNode('let', line, l.text(node))];
    case '_':
      return [];
    case 'mut_pattern':
    case 'ref_pattern':
    case 'reference_pattern':
    case 'tuple_pattern':
    case 'slice_pattern':
    case 'or_pattern':
    case 'match_pattern':
    case 'field_pattern':
      return l.children(node).flatMap((child) => patternPart(l, child));
    case 'captured_pattern':
      return l.children(node).flatMap((child) => patternParts(l, child));
    case 'tuple_struct_pattern':
    case 'struct_pattern': {
      const typeNode = node.childForFieldName('type');
      const parts = typeNode === null ? [] : [expr(l, typeNode)];
      for (const child of l.children(node)) {
        if (!same(child, typeNode)) parts.push(...patternPart(l, child));
      }
      return parts;
    }
    case 'remaining_field_pattern':
      return [];
    case 'shorthand_field_identifier':
      return [namedNode('let', line, l.text(node))];
    default:
      return [expr(l, node)];
  }
}

/** A part of a pattern: a name a field pattern gives its field is no
 * binding. */
function patternPart(l: Lowerer, node: Node): IrNode[] {
  if (node.type === 'field_identifier' || node.type === 'mutable_specifier') return [];
  return patternParts(l, node);
}

function arm(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  if (node.type !== 'match_arm') return expr(l, node);
  const parts: IrNode[] = [];
  const pattern = node.childForFieldName('pattern');
  if (pattern !== null) {
    if (pattern.type === 'match_pattern') {
      const condition = pattern.childForFieldName('condition');
      for (const child of l.children(pattern)) {
        if (same(child, condition)) parts.push(expr(l, child));
        else parts.push(...patternParts(l, child));
      }
    } else {
      parts.push(...patternParts(l, pattern));
    }
  }
  parts.push(...fieldsOf(l, node, ['value']));
  return withChildren(namedNode('other', line, 'arm'), parts);
}

function closure(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  const parts: IrNode[] = [];
  const parameters = node.childForFieldName('parameters');
  if (parameters !== null) {
    for (const parameter of l.children(parameters)) {
      const at = l.line(parameter);
      if (parameter.type === 'parameter') {
        const typeNode = parameter.childForFieldName('type');
        const declared = typeNode === null ? undefined : ty(l, typeNode);
        const pattern = parameter.childForFieldName('pattern');
        parts.push(pattern === null ? namedNode('other', at, 'let') : binding(l, pattern, declared, [], at));
      } else {
        parts.push(binding(l, parameter, undefined, [], at));
      }
    }
  }
  parts.push(...fieldsOf(l, node, ['body']));
  return withChildren(newNode('closure', line), parts);
}

/** A macro's call: an `op` named with its `!`, or an `other` for `vec!`,
 * holding what its arguments are when read as code. */
function macroCall(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  const macro = node.childForFieldName('macro');
  const path = macro === null ? '' : l.text(macro);
  const last = path.split('::').at(-1) ?? '';
  const args = macroArguments(l, node);
  return withChildren(namedNode(last === 'vec' ? 'other' : 'op', line, `${path}!`), args);
}

/** A macro's arguments, parsed on their own at the place they are written: a
 * token tree is a list of expressions when it parses as one. */
function macroArguments(l: Lowerer, node: Node): IrNode[] {
  const args = namedChildren(node).find((child) => child.type === 'token_tree');
  if (args === undefined) return [];
  const start = l.offset + args.startIndex;
  const text = l.source.slice(start, l.offset + args.endIndex);
  const tree = l.parse(text);
  const saved = [l.offset, l.lineOffset, l.inMacro] as const;
  l.offset = start;
  l.lineOffset += args.startPosition.row;
  l.inMacro = true;
  try {
    return partsOf(l, tree.rootNode);
  } finally {
    [l.offset, l.lineOffset, l.inMacro] = saved;
    tree.delete();
  }
}

/** A type written in code, as a `name` with what it is applied to. */
export function typeNode(l: Lowerer, node: Node): IrNode {
  const line = l.line(node);
  const other = (name: string, children: IrNode[]) => withChildren(namedNode('other', line, name), children);
  switch (node.type) {
    case 'type_identifier': {
      const name = namedNode('name', line, l.text(node));
      if (!typeNameIsDefinition(node)) name.symbol = ASK;
      return name;
    }
    case 'primitive_type':
    case 'metavariable':
      return namedNode('name', line, l.text(node));
    case 'never_type':
      return namedNode('name', line, '!');
    case 'scoped_type_identifier':
      return pathName(l, node, !inUseDeclaration(node));
    case 'scoped_identifier':
    case 'generic_function':
      return pathName(l, node, !pathHandledElsewhere(node));
    case 'generic_type':
    case 'generic_type_with_turbofish': {
      const inner = node.childForFieldName('type');
      const name = inner === null ? other(node.type, []) : typeNode(l, inner);
      const args = node.childForFieldName('type_arguments');
      if (args !== null) name.children.push(...typeArguments(args).map((argument) => typeNode(l, argument)));
      return name;
    }
    case 'reference_type': {
      const mutable = hasChild(node, 'mutable_specifier');
      const inner = node.childForFieldName('type');
      return other(mutable ? '&mut' : '&', inner === null ? [] : [typeNode(l, inner)]);
    }
    case 'bracketed_type':
    case 'parenthesized_type': {
      const inner = namedChildren(node)[0];
      return inner === undefined ? other(node.type, []) : typeNode(l, inner);
    }
    case 'array_type': {
      const children: IrNode[] = [];
      const element = node.childForFieldName('element');
      if (element !== null) children.push(typeNode(l, element));
      const length = node.childForFieldName('length');
      if (length !== null) children.push(expr(l, length));
      return other('[]', children);
    }
    default: {
      let name: string;
      switch (node.type) {
        case 'pointer_type':
          name = hasChild(node, 'mutable_specifier') ? '*mut' : '*const';
          break;
        case 'tuple_type':
        case 'unit_type':
          name = '()';
          break;
        case 'function_type':
          name = 'fn';
          break;
        case 'abstract_type':
          name = 'impl';
          break;
        case 'dynamic_type':
          name = 'dyn';
          break;
        case 'bounded_type':
          name = '+';
          break;
        case 'qualified_type':
          name = 'as';
          break;
        case 'higher_ranked_trait_bound':
          name = 'for';
          break;
        default:
          name = node.type;
      }
      const children = namedChildren(node).filter(
        (child) => !['lifetime', 'mutable_specifier', 'line_comment', 'block_comment'].includes(child.type),
      );
      return other(
        name,
        children.map((child) => typeNode(l, child)),
      );
    }
  }
}

/** A path written in code, as a `name`: asking for a symbol when `asks`, with
 * the types written inside the path as its children. */
export function pathName(l: Lowerer, node: Node, asks: boolean): IrNode {
  const path = exprPath(l, node);
  const name = namedNode('name', l.line(node), path.join('::'));
  if (asks && path.length > 0) name.symbol = ASK;
  name.children = pathTypes(l, node);
  return name;
}

/** The types written inside a path: `Task` in `Vec::<Task>::new`, `Queue` and
 * `Iterator` in `<Queue as Iterator>::next`. */
export function pathTypes(l: Lowerer, node: Node): IrNode[] {
  switch (node.type) {
    case 'scoped_identifier':
    case 'scoped_type_identifier':
    case 'scoped_type_identifier_in_expression_position': {
      const path = node.childForFieldName('path');
      return path === null ? [] : pathTypes(l, path);
    }
    case 'generic_function': {
      const function_ = node.childForFieldName('function');
      const types = function_ === null ? [] : pathTypes(l, function_);
      const args = node.childForFieldName('type_arguments');
      if (args !== null) types.push(...typeArguments(args).map((argument) => typeNode(l, argument)));
      return types;
    }
    case 'generic_type':
    case 'generic_type_with_turbofish':
      return [typeNode(l, node)];
    case 'bracketed_type': {
      const inner = namedChildren(node)[0];
      if (inner === undefined) return [];
      if (inner.type === 'qualified_type') {
        return [inner.childForFieldName('type'), inner.childForFieldName('alias')]
          .filter((part): part is Node => part !== null)
          .map((part) => typeNode(l, part));
      }
      return [typeNode(l, inner)];
    }
    default:
      return [];
  }
}
