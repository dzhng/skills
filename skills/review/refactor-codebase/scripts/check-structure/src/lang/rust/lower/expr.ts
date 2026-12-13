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

import type { Node, Tree } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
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
import { type Parsers, SourceText } from '../../../parse/grammars.ts';
import { allChildren, hasChild, namedChildren, same } from '../../../parse/node.ts';
import { attributesOf, built, type CfgContext, ofAttrs } from '../cfg.ts';
import { defKind, inUseDeclaration, pathHandledElsewhere, typeArguments, typeNameIsDefinition } from './syntax.ts';
import { TypeReader } from './types.ts';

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

/** Lowers the code written in the text being read, with what `#[cfg(..)]`
 * leaves in the build. An item written in a block is a def of its own, which
 * a subclass lowers. */
export abstract class CodeLowerer extends TypeReader {
  readonly context: CfgContext;
  readonly parsers: Parsers;
  /** What the def being lowered calls its locals: its parameters, and every
   * name a pattern in it binds, wherever in it. */
  locals = new Set<string>();
  /** Reading a macro's arguments: nothing there is an item or an import. */
  inMacro = false;
  /** Lowering a value for a binding, not for the body: nothing found is kept
   * but the node. */
  dry = false;

  constructor(source: SourceText, context: CfgContext, parsers: Parsers) {
    super(source);
    this.context = context;
    this.parsers = parsers;
  }

  /** An inline module written in a block. */
  abstract module(node: Node): void;

  /** A `use` written in a block. */
  abstract import(node: Node): void;

  /** The def an item written in a block writes. */
  abstract decl(node: Node, parent: number | undefined): number | undefined;

  /** Whether `#[cfg(..)]` on `node` leaves it in the build. */
  built(node: Node): boolean {
    return built(ofAttrs(attributesOf(node, this.source), this.context));
  }

  /** The named children of `node` that are code: comments and attributes left
   * out, and so is what `#[cfg(..)]` leaves out of the build. */
  children(node: Node): Node[] {
    return namedChildren(node).filter(
      (child) =>
        child.type !== 'line_comment' &&
        child.type !== 'block_comment' &&
        child.type !== 'attribute_item' &&
        (this.inMacro || this.built(child)),
    );
  }

  /** `text` parsed on its own, for a macro's arguments. */
  private parse(text: string): Tree {
    return this.parsers.parse('rust', new SourceText(text));
  }

  /** `node`, as code. */
  expr(node: Node): IrNode {
    const line = this.line(node);
    const named = (kind: NodeKind, name: string) => namedNode(kind, line, name);
    switch (node.type) {
      case 'identifier':
        return this.identifier(node);
      case 'self':
        return named('local', 'self');
      case 'super':
      case 'crate':
      case 'metavariable':
        return named('name', this.text(node));
      case 'scoped_identifier':
      case 'generic_function':
        return this.pathName(node, !pathHandledElsewhere(node));
      case 'scoped_type_identifier_in_expression_position':
        return this.pathName(node, false);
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
        return this.typeNode(node);
      case 'integer_literal':
      case 'float_literal':
      case 'string_literal':
      case 'raw_string_literal':
      case 'char_literal':
      case 'boolean_literal':
        return named('lit', this.text(node));
      case 'field_expression':
        return this.field(node);
      case 'call_expression':
        return this.call(node);
      case 'struct_expression':
        return this.structExpression(node);
      case 'assignment_expression':
        return withChildren(newNode('assign', line), this.fieldsOf(node, ['left', 'right']));
      case 'compound_assignment_expr': {
        const left = this.fieldsOf(node, ['left']);
        const right = this.fieldsOf(node, ['right']);
        const op = withChildren(named('op', this.operator(node)), right);
        return withChildren(newNode('assign', line), [...left, op]);
      }
      case 'binary_expression': {
        const parts = this.fieldsOf(node, ['left', 'right']);
        return withChildren(named('op', this.operator(node)), parts);
      }
      case 'unary_expression': {
        const op = this.operator(node);
        const parts = this.partsOf(node);
        return withChildren(named(op === '*' ? 'deref' : 'op', op), parts);
      }
      case 'reference_expression': {
        const mutable = hasChild(node, 'mutable_specifier');
        const value = this.fieldsOf(node, ['value']);
        return withChildren(named('ref', mutable ? '&mut' : '&'), value);
      }
      case 'index_expression': {
        // A macro's arguments can read as one with other than two parts.
        const parts = this.partsOf(node);
        return withChildren(newNode(parts.length === 2 ? 'index' : 'other', line), parts);
      }
      case 'parenthesized_expression':
        return ungroup(line, this.partsOf(node));
      case 'tuple_expression':
      case 'unit_expression':
        return withChildren(named('other', 'tuple'), this.partsOf(node));
      case 'array_expression':
        return withChildren(named('other', 'array'), this.partsOf(node));
      case 'type_cast_expression': {
        const parts = this.fieldsOf(node, ['value']);
        const cast = node.childForFieldName('type');
        if (cast !== null) parts.push(this.typeNode(cast));
        return withChildren(named('other', 'as'), parts);
      }
      case 'range_expression': {
        const op = this.operator(node);
        return withChildren(named('other', op), this.partsOf(node));
      }
      case 'try_expression':
        return withChildren(named('propagate', '?'), this.partsOf(node));
      case 'await_expression':
        return withChildren(named('await', '.await'), this.partsOf(node));
      case 'block':
      case 'unsafe_block':
        return this.block(node);
      case 'expression_statement':
      case 'else_clause': {
        const inner = this.children(node)[0];
        return inner === undefined ? named('other', node.type) : this.expr(inner);
      }
      case 'if_expression': {
        const parts = this.fieldsOf(node, ['condition', 'consequence']);
        const alternative = node.childForFieldName('alternative');
        if (alternative !== null) parts.push(this.expr(alternative));
        return withChildren(newNode('branch', line), parts);
      }
      case 'let_condition': {
        const value = this.fieldsOf(node, ['value']);
        const patternNode = node.childForFieldName('pattern');
        const pattern = patternNode === null ? [] : this.patternParts(patternNode);
        return bindingNode(line, pattern, value);
      }
      case 'let_chain':
        return withChildren(named('other', '&&'), this.partsOf(node));
      case 'match_expression': {
        const parts = this.fieldsOf(node, ['value']);
        const arms = node.childForFieldName('body');
        if (arms !== null) for (const one of this.children(arms)) parts.push(this.arm(one));
        return withChildren(newNode('branch', line), parts);
      }
      case 'while_expression':
        return withChildren(newNode('loop', line), this.fieldsOf(node, ['condition', 'body']));
      case 'loop_expression':
        return withChildren(newNode('loop', line), this.fieldsOf(node, ['body']));
      case 'for_expression': {
        const parts = this.fieldsOf(node, ['value']);
        const pattern = node.childForFieldName('pattern');
        if (pattern !== null) parts.push(this.binding(pattern, undefined, [], line));
        parts.push(...this.fieldsOf(node, ['body']));
        return withChildren(newNode('loop', line), parts);
      }
      case 'closure_expression':
        return this.closure(node);
      case 'return_expression':
        return withChildren(newNode('return', line), this.partsOf(node));
      case 'macro_invocation':
        return this.macroCall(node);
      case 'let_declaration':
        return this.letDeclaration(node);
      case 'label':
      case 'lifetime':
        return named('other', this.text(node));
      default:
        return withChildren(named('other', node.type), this.partsOf(node));
    }
  }

  /** Each named part of `node` that is code, as code. */
  private partsOf(node: Node): IrNode[] {
    return this
      .children(node)
      .filter((child) => child.type !== 'label' && child.type !== 'lifetime')
      .map((child) => this.expr(child));
  }

  /** The parts of `node` in the fields named, those it has. */
  private fieldsOf(node: Node, fields: readonly string[]): IrNode[] {
    const parts: IrNode[] = [];
    for (const name of fields) {
      const child = node.childForFieldName(name);
      if (child !== null) parts.push(this.expr(child));
    }
    return parts;
  }

  /** The operator `node` is written with: its field, or its first token that is
   * no part of it. */
  private operator(node: Node): string {
    const op = node.childForFieldName('operator');
    if (op !== null) return this.text(op);
    const token = allChildren(node).find((child) => !child.isNamed);
    return token === undefined ? '' : this.text(token);
  }

  /** An identifier read as code: a local when the def binds its name, and
   * otherwise a `name`, which asks to be bound where Rust reads it as a value. */
  private identifier(node: Node): IrNode {
    const name = this.text(node);
    const line = this.line(node);
    if (this.locals.has(name)) return namedNode('local', line, name);
    const found = namedNode('name', line, name);
    if (identifierIsUse(node)) found.symbol = ASK;
    return found;
  }

  /** `value.field`, asking for the member it names. */
  private field(node: Node): IrNode {
    const member = node.childForFieldName('field');
    const found = namedNode('field', this.line(node), member === null ? '' : this.text(member));
    found.symbol = ASK;
    found.children = this.fieldsOf(node, ['value']);
    return found;
  }

  private call(node: Node): IrNode {
    const line = this.line(node);
    const function_ = node.childForFieldName('function');
    const parts = [function_ === null ? namedNode('other', line, 'callee') : this.callee(function_)];
    const args = node.childForFieldName('arguments');
    if (args !== null) parts.push(...this.partsOf(args));
    return withChildren(newNode('call', line), parts);
  }

  /** What a call calls: a method's `field`, or a path's `name`, each asking for
   * what it names. */
  private callee(function_: Node): IrNode {
    switch (function_.type) {
      case 'field_expression':
        return this.field(function_);
      case 'identifier':
        // A parameter or a local that is called is still a local.
        if (this.locals.has(this.text(function_))) return this.identifier(function_);
        return this.pathName(function_, true);
      case 'scoped_identifier':
      case 'scoped_type_identifier_in_expression_position':
        return this.pathName(function_, true);
      case 'generic_function': {
        const method = function_.childForFieldName('function');
        if (method !== null && method.type === 'field_expression') {
          const parts = [this.field(method), ...this.pathTypes(function_)];
          return withChildren(namedNode('other', this.line(function_), '::<>'), parts);
        }
        return this.pathName(function_, true);
      }
      default:
        return this.expr(function_);
    }
  }

  /** `Path { field: value, ..rest }`: a `new` asking for the type, an `init`
   * asking for each field. */
  private structExpression(node: Node): IrNode {
    const line = this.line(node);
    const name = node.childForFieldName('name');
    if (name === null) return withChildren(namedNode('other', line, 'struct_expression'), this.partsOf(node));
    const path = this.exprPath(name);
    const made = namedNode('new', this.line(name), path.join('::'));
    if (path.length > 0) made.symbol = ASK;
    // A path written with `::` is named a second time, as a type.
    if (name.type === 'scoped_type_identifier') made.children.push(this.pathName(name, !inUseDeclaration(name)));
    else made.children.push(...this.pathTypes(name));
    const body = node.childForFieldName('body');
    if (body !== null) {
      for (const initializer of this.children(body)) {
        let fieldNode: Node | null;
        let value: Node | null;
        if (initializer.type === 'field_initializer') {
          fieldNode = initializer.childForFieldName('field');
          value = initializer.childForFieldName('value');
        } else if (initializer.type === 'shorthand_field_initializer') {
          fieldNode = initializer.namedChild(0);
          value = fieldNode;
        } else {
          const rest = this.partsOf(initializer);
          made.children.push(withChildren(namedNode('other', this.line(initializer), '..'), rest));
          continue;
        }
        if (fieldNode === null) continue;
        const init = namedNode('init', this.line(fieldNode), this.text(fieldNode));
        init.symbol = ASK;
        if (value !== null) init.children.push(this.expr(value));
        made.children.push(init);
      }
    }
    return made;
  }

  /** A block's statements, in order. An item written in it is a def of its own
   * and a `use` an import of its module; each leaves an `other`. */
  private block(node: Node): IrNode {
    const line = this.line(node);
    const parts: IrNode[] = [];
    for (const child of this.children(node)) {
      const kind = child.type;
      const item = defKind(kind) !== undefined || kind === 'mod_item' || kind === 'use_declaration';
      if (item && !this.inMacro) {
        if (!this.dry) {
          if (kind === 'mod_item') this.module(child);
          else if (kind === 'use_declaration') this.import(child);
          else this.decl(child, undefined);
        }
        parts.push(namedNode('other', this.line(child), kind));
      } else {
        parts.push(this.expr(child));
      }
    }
    return withChildren(newNode('block', line), parts);
  }

  private letDeclaration(node: Node): IrNode {
    const line = this.line(node);
    const typeNode = node.childForFieldName('type');
    const declared = typeNode === null ? undefined : this.ty(typeNode);
    const value = this.fieldsOf(node, ['value']);
    const patternNode = node.childForFieldName('pattern');
    const parts = patternNode === null ? [] : this.patternParts(patternNode);
    const otherwise = this.fieldsOf(node, ['alternative']);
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
  private binding(pattern: Node, declared: IrType | undefined, value: IrNode[], line: number): IrNode {
    const parts = this.patternParts(pattern);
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
  private patternParts(node: Node): IrNode[] {
    const line = this.line(node);
    switch (node.type) {
      case 'identifier':
        return [namedNode('let', line, this.text(node))];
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
        return this.children(node).flatMap((child) => this.patternPart(child));
      case 'captured_pattern':
        return this.children(node).flatMap((child) => this.patternParts(child));
      case 'tuple_struct_pattern':
      case 'struct_pattern': {
        const typeNode = node.childForFieldName('type');
        const parts = typeNode === null ? [] : [this.expr(typeNode)];
        for (const child of this.children(node)) {
          if (!same(child, typeNode)) parts.push(...this.patternPart(child));
        }
        return parts;
      }
      case 'remaining_field_pattern':
        return [];
      case 'shorthand_field_identifier':
        return [namedNode('let', line, this.text(node))];
      default:
        return [this.expr(node)];
    }
  }

  /** A part of a pattern: a name a field pattern gives its field is no
   * binding. */
  private patternPart(node: Node): IrNode[] {
    if (node.type === 'field_identifier' || node.type === 'mutable_specifier') return [];
    return this.patternParts(node);
  }

  private arm(node: Node): IrNode {
    const line = this.line(node);
    if (node.type !== 'match_arm') return this.expr(node);
    const parts: IrNode[] = [];
    const pattern = node.childForFieldName('pattern');
    if (pattern !== null) {
      if (pattern.type === 'match_pattern') {
        const condition = pattern.childForFieldName('condition');
        for (const child of this.children(pattern)) {
          if (same(child, condition)) parts.push(this.expr(child));
          else parts.push(...this.patternParts(child));
        }
      } else {
        parts.push(...this.patternParts(pattern));
      }
    }
    parts.push(...this.fieldsOf(node, ['value']));
    return withChildren(namedNode('other', line, 'arm'), parts);
  }

  private closure(node: Node): IrNode {
    const line = this.line(node);
    const parts: IrNode[] = [];
    const parameters = node.childForFieldName('parameters');
    if (parameters !== null) {
      for (const parameter of this.children(parameters)) {
        const at = this.line(parameter);
        if (parameter.type === 'parameter') {
          const typeNode = parameter.childForFieldName('type');
          const declared = typeNode === null ? undefined : this.ty(typeNode);
          const pattern = parameter.childForFieldName('pattern');
          parts.push(pattern === null ? namedNode('other', at, 'let') : this.binding(pattern, declared, [], at));
        } else {
          parts.push(this.binding(parameter, undefined, [], at));
        }
      }
    }
    parts.push(...this.fieldsOf(node, ['body']));
    return withChildren(newNode('closure', line), parts);
  }

  /** A macro's call: an `op` named with its `!`, or an `other` for `vec!`,
   * holding what its arguments are when read as code. */
  private macroCall(node: Node): IrNode {
    const line = this.line(node);
    const macro = node.childForFieldName('macro');
    const path = macro === null ? '' : this.text(macro);
    const last = path.split('::').at(-1) ?? '';
    const args = this.macroArguments(node);
    return withChildren(namedNode(last === 'vec' ? 'other' : 'op', line, `${path}!`), args);
  }

  /** A macro's arguments, parsed on their own at the place they are written: a
   * token tree is a list of expressions when it parses as one. */
  private macroArguments(node: Node): IrNode[] {
    const args = namedChildren(node).find((child) => child.type === 'token_tree');
    if (args === undefined) return [];
    const start = this.offset + args.startIndex;
    const text = this.source.slice(start, this.offset + args.endIndex);
    const tree = this.parse(text);
    const saved = [this.offset, this.lineOffset, this.inMacro] as const;
    this.offset = start;
    this.lineOffset += args.startPosition.row;
    this.inMacro = true;
    try {
      return this.partsOf(tree.rootNode);
    } finally {
      [this.offset, this.lineOffset, this.inMacro] = saved;
      tree.delete();
    }
  }

  /** A type written in code, as a `name` with what it is applied to. */
  private typeNode(node: Node): IrNode {
    const line = this.line(node);
    const other = (name: string, children: IrNode[]) => withChildren(namedNode('other', line, name), children);
    switch (node.type) {
      case 'type_identifier': {
        const name = namedNode('name', line, this.text(node));
        if (!typeNameIsDefinition(node)) name.symbol = ASK;
        return name;
      }
      case 'primitive_type':
      case 'metavariable':
        return namedNode('name', line, this.text(node));
      case 'never_type':
        return namedNode('name', line, '!');
      case 'scoped_type_identifier':
        return this.pathName(node, !inUseDeclaration(node));
      case 'scoped_identifier':
      case 'generic_function':
        return this.pathName(node, !pathHandledElsewhere(node));
      case 'generic_type':
      case 'generic_type_with_turbofish': {
        const inner = node.childForFieldName('type');
        const name = inner === null ? other(node.type, []) : this.typeNode(inner);
        const args = node.childForFieldName('type_arguments');
        if (args !== null) name.children.push(...typeArguments(args).map((argument) => this.typeNode(argument)));
        return name;
      }
      case 'reference_type': {
        const mutable = hasChild(node, 'mutable_specifier');
        const inner = node.childForFieldName('type');
        return other(mutable ? '&mut' : '&', inner === null ? [] : [this.typeNode(inner)]);
      }
      case 'bracketed_type':
      case 'parenthesized_type': {
        const inner = namedChildren(node)[0];
        return inner === undefined ? other(node.type, []) : this.typeNode(inner);
      }
      case 'array_type': {
        const children: IrNode[] = [];
        const element = node.childForFieldName('element');
        if (element !== null) children.push(this.typeNode(element));
        const length = node.childForFieldName('length');
        if (length !== null) children.push(this.expr(length));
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
          children.map((child) => this.typeNode(child)),
        );
      }
    }
  }

  /** A path written in code, as a `name`: asking for a symbol when `asks`, with
   * the types written inside the path as its children. */
  pathName(node: Node, asks: boolean): IrNode {
    const path = this.exprPath(node);
    const name = namedNode('name', this.line(node), path.join('::'));
    if (asks && path.length > 0) name.symbol = ASK;
    name.children = this.pathTypes(node);
    return name;
  }

  /** The types written inside a path: `Task` in `Vec::<Task>::new`, `Queue` and
   * `Iterator` in `<Queue as Iterator>::next`. */
  private pathTypes(node: Node): IrNode[] {
    switch (node.type) {
      case 'scoped_identifier':
      case 'scoped_type_identifier':
      case 'scoped_type_identifier_in_expression_position': {
        const path = node.childForFieldName('path');
        return path === null ? [] : this.pathTypes(path);
      }
      case 'generic_function': {
        const function_ = node.childForFieldName('function');
        const types = function_ === null ? [] : this.pathTypes(function_);
        const args = node.childForFieldName('type_arguments');
        if (args !== null) types.push(...typeArguments(args).map((argument) => this.typeNode(argument)));
        return types;
      }
      case 'generic_type':
      case 'generic_type_with_turbofish':
        return [this.typeNode(node)];
      case 'bracketed_type': {
        const inner = namedChildren(node)[0];
        if (inner === undefined) return [];
        if (inner.type === 'qualified_type') {
          return [inner.childForFieldName('type'), inner.childForFieldName('alias')]
            .filter((part): part is Node => part !== null)
            .map((part) => this.typeNode(part));
        }
        return [this.typeNode(inner)];
      }
      default:
        return [];
    }
  }
}
