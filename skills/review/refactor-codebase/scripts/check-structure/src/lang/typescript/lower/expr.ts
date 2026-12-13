// TypeScript code, lowered to the kinds in the IR. A name asks for a symbol
// when called, passed to a call, returned or constructed. For a member's base
// only a namespace import asks, since an ordinary name there is a value. The
// member itself always asks.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import {
  type IrNode,
  type IrType,
  namedNode,
  type NodeKind,
  newNode,
  nodeName,
  ungroup,
  withChildren,
} from '../../../ir/model.ts';
import { ASK } from '../../../lower/lowered.ts';
import type { SourceText } from '../../../parse/grammars.ts';
import { same, text } from '../../../parse/node.ts';
import { isAlphanumeric, rustTrim } from '../../../util/text.ts';
import { Scopes } from './scope.ts';
import { children, line, propertyName } from './syntax.ts';
import { applied, isType, TypeReader } from './types.ts';

/** Where an identifier is written. */
export type Role =
  /** Called, passed to a call, returned or made: it asks what it names. */
  | 'asked'
  /** What a member is read from: it asks when it names an imported module. */
  | 'base'
  /** Anywhere else: it asks nothing. */
  | 'plain';

export function nodeAt(kind: NodeKind, at: number, name: string, parts: IrNode[]): IrNode {
  return withChildren(namedNode(kind, at, name), parts);
}

/** Lowers the expressions `source` writes, deciding which identifiers ask
 * what they name; statements, patterns and classes are the subclass's. */
export abstract class ExprLowerer extends TypeReader {
  readonly scopes: Scopes;
  /** The names `import * as ns` binds. */
  readonly namespaces = new Set<string>();
  /** The decl each node that is a def is, by its node's id. */
  readonly defs = new Map<number, number>();

  constructor(source: SourceText) {
    super(source);
    this.scopes = new Scopes(source);
  }

  /** A block of statements. */
  abstract block(node: Node): IrNode;
  /** The decorators on `node`. */
  abstract decorators(node: Node): IrNode[];
  /** A binding pattern; `value` is what it defaults to. */
  protected abstract lowerPattern(node: Node, value: IrNode | undefined): IrNode;
  /** A class, as a declaration or an expression. */
  protected abstract lowerClass(node: Node): IrNode;

  /** A function written in place: a `let` for each parameter, then its body;
   * what it returns and its generic bounds are its type. */
  protected closure(node: Node): IrNode {
    const at = line(node);
    const parts: IrNode[] = [];
    const parameter = node.childForFieldName('parameter');
    if (parameter !== null) parts.push(namedNode('let', line(parameter), text(this.source, parameter)));
    const parameters = node.childForFieldName('parameters');
    if (parameters !== null) {
      for (const each of children(parameters)) {
        const pattern = each.childForFieldName('pattern') ?? each.childForFieldName('name');
        if (pattern === null) continue;
        const valueNode = each.childForFieldName('value');
        const fallback = valueNode === null ? undefined : this.expr(valueNode, 'plain');
        const lowered = this.lowerPattern(pattern, fallback);
        parts.push(...this.decorators(each));
        const written = each.childForFieldName('type');
        lowered.ty = written === null ? undefined : this.ty(written);
        parts.push(lowered);
      }
    }
    const body = node.childForFieldName('body');
    if (body !== null) parts.push(body.type === 'statement_block' ? this.block(body) : this.expr(body, 'plain'));
    const written: IrType[] = [];
    const returned = node.childForFieldName('return_type');
    if (returned !== null) written.push(this.ty(returned));
    const generics = node.childForFieldName('type_parameters');
    if (generics !== null) written.push(...this.genericBounds(generics));
    const made = withChildren(newNode('closure', at), parts);
    if (written.length > 0) made.ty = applied('=>', at, written);
    return made;
  }

  /** An identifier: a local, or a name that asks what it names when its `role`
   * says so. */
  private identifier(node: Node, role: Role): IrNode {
    const at = line(node);
    const name = text(this.source, node);
    if (this.scopes.isLocal(node)) return namedNode('local', at, name);
    const lowered = namedNode('name', at, name);
    const asks = role === 'asked' || (role === 'base' && this.namespaces.has(name));
    if (asks) {
      lowered.symbol = ASK;
      if (role === 'base') lowered.qualifier = 'namespace';
    }
    return lowered;
  }

  /** An expression. An identifier asks as `role` says. */
  expr(node: Node, role: Role): IrNode {
    const at = line(node);
    const kind = node.type;
    switch (kind) {
      case 'identifier':
        return this.identifier(node, role);
      case 'parenthesized_expression':
        return ungroup(
          at,
          children(node).map((value) => this.expr(value, 'plain')),
        );
      case 'shorthand_property_identifier':
        return this.identifier(node, 'plain');
      case 'this':
        return namedNode('local', at, 'this');
      case 'super':
      case 'import':
        return namedNode('other', at, kind);
      case 'property_identifier':
      case 'private_property_identifier':
        return namedNode('name', at, text(this.source, node));
      case 'number':
      case 'string':
      case 'true':
      case 'false':
      case 'null':
      case 'undefined':
      case 'regex':
        return namedNode('lit', at, text(this.source, node));
      case 'template_string': {
        const fields = children(node)
          .filter((child) => child.type === 'template_substitution')
          .flatMap(children)
          .map((field) => this.expr(field, 'plain'));
        return fields.length === 0 ? namedNode('lit', at, text(this.source, node)) : nodeAt('lit', at, 'str', fields);
      }
      case 'member_expression':
        return this.memberField(node, true);
      case 'subscript_expression': {
        const parts: IrNode[] = [];
        const object = node.childForFieldName('object');
        if (object !== null) parts.push(this.expr(object, 'plain'));
        const index = node.childForFieldName('index');
        if (index !== null) parts.push(this.expr(index, 'plain'));
        return withChildren(newNode('index', at), parts);
      }
      case 'call_expression': {
        const parts: IrNode[] = [];
        const function_ = node.childForFieldName('function');
        if (function_ !== null) {
          const callee: Role =
            function_.type === 'identifier' && ['require', 'import'].includes(text(this.source, function_)) ? 'plain' : 'asked';
          parts.push(this.expr(function_, callee));
        }
        const args = node.childForFieldName('arguments');
        if (args !== null) parts.push(...this.lowerArguments(args));
        const call = withChildren(newNode('call', at), parts);
        call.ty = this.typeArguments(node);
        return call;
      }
      case 'new_expression': {
        const parts: IrNode[] = [];
        const made = node.childForFieldName('constructor');
        if (made !== null) parts.push(nodeAt('other', at, 'new', [this.constructed(made)]));
        const args = node.childForFieldName('arguments');
        if (args !== null) parts.push(...this.lowerArguments(args));
        const call = withChildren(newNode('call', at), parts);
        call.ty = this.typeArguments(node);
        return call;
      }
      case 'assignment_expression': {
        const parts: IrNode[] = [];
        const left = node.childForFieldName('left');
        if (left !== null) parts.push(this.target(left));
        const right = node.childForFieldName('right');
        if (right !== null) parts.push(this.expr(right, 'plain'));
        return withChildren(newNode('assign', at), parts);
      }
      case 'augmented_assignment_expression': {
        const parts: IrNode[] = [];
        const left = node.childForFieldName('left');
        if (left !== null) parts.push(this.expr(left, 'plain'));
        const operatorNode = node.childForFieldName('operator');
        const operator = operatorNode === null ? '=' : text(this.source, operatorNode);
        const right = node.childForFieldName('right');
        const value = right === null ? undefined : this.expr(right, 'plain');
        parts.push(nodeAt('op', at, operator, value === undefined ? [] : [value]));
        return withChildren(newNode('assign', at), parts);
      }
      case 'binary_expression': {
        const operatorNode = node.childForFieldName('operator');
        const operator = operatorNode === null ? '' : text(this.source, operatorNode);
        const parts = ['left', 'right']
          .map((field) => node.childForFieldName(field))
          .filter((part): part is Node => part !== null)
          .map((part) => this.expr(part, 'plain'));
        return nodeAt('op', at, operator, parts);
      }
      case 'unary_expression':
      case 'update_expression': {
        const operatorNode = node.childForFieldName('operator');
        const operator = operatorNode === null ? '' : text(this.source, operatorNode);
        const argument = node.childForFieldName('argument');
        const parts = argument === null ? [] : [this.expr(argument, 'plain')];
        switch (operator) {
          case 'typeof':
          case 'void':
            return nodeAt('other', at, operator, parts);
          case 'delete': {
            const removal = nodeAt('assign', at, operator, parts);
            // The expression gives back whether the removal succeeded.
            return nodeAt('op', at, operator, [removal]);
          }
          case '++':
          case '--':
            return withChildren(newNode('assign', at), [...parts, namedNode('op', at, operator)]);
          default:
            return nodeAt('op', at, operator, parts);
        }
      }
      case 'ternary_expression': {
        const parts = ['condition', 'consequence', 'alternative']
          .map((field) => node.childForFieldName(field))
          .filter((part): part is Node => part !== null)
          .map((part) => this.expr(part, 'plain'));
        return withChildren(newNode('branch', at), parts);
      }
      case 'arrow_function':
      case 'function_expression':
      case 'generator_function':
      case 'function':
        return this.closure(node);
      case 'class':
        return this.lowerClass(node);
      case 'object':
        return nodeAt(
          'other',
          at,
          'object',
          children(node).map((each) => this.entry(each)),
        );
      case 'pair':
        return this.entry(node);
      default:
        return this.wrapper(node);
    }
  }

  /** The places a destructuring assignment writes, with its keys and defaults. */
  protected target(node: Node): IrNode {
    const at = line(node);
    switch (node.type) {
      case 'array_pattern':
      case 'object_pattern':
      case 'rest_pattern':
        return withChildren(
          newNode('group', at),
          children(node).map((part) => this.target(part)),
        );
      case 'pair_pattern':
      case 'assignment_pattern':
      case 'object_assignment_pattern': {
        const parts: IrNode[] = [];
        for (const child of children(node)) {
          if (['key', 'right'].some((field) => same(node.childForFieldName(field), child))) {
            const value = this.expr(child, 'plain');
            parts.push(withChildren(newNode('other', value.line), [value]));
          } else parts.push(this.target(child));
        }
        return withChildren(newNode('group', at), parts);
      }
      case 'shorthand_property_identifier_pattern':
        return this.identifier(node, 'plain');
      default:
        return this.expr(node, 'plain');
    }
  }

  /** An expression that holds others under a name of its syntax. */
  private wrapper(node: Node): IrNode {
    const at = line(node);
    const kind = node.type;
    const name = wrapperName(kind);
    const parts: IrNode[] = [];
    const written: IrType[] = [];
    for (const child of children(node)) {
      const inner = child.type;
      if (inner === 'type_arguments') written.push(...this.types(child));
      else if (isType(inner)) written.push(this.ty(child));
      else if (inner === 'jsx_text' || inner === 'html_character_reference') {
        // Text in markup is no code.
      } else if (inner === 'statement_block') parts.push(this.block(child));
      else if (kind === 'sequence_expression') {
        const flat = this.expr(child, 'plain');
        if (flat.kind === 'other' && nodeName(flat) === ',') parts.push(...flat.children);
        else parts.push(flat);
      } else parts.push(this.expr(child, 'plain'));
    }
    const lowered = nodeAt(wrapperKind(kind), at, name, parts);
    if (written.length > 0) {
      lowered.ty = written.length === 1 && name !== '<>' && name !== '<T>' ? written[0] : applied('<>', at, written);
    }
    return lowered;
  }

  /** An entry of an object: an `other` named `:` of its key and value. */
  private entry(node: Node): IrNode {
    const at = line(node);
    switch (node.type) {
      case 'pair': {
        const parts: IrNode[] = [];
        const key = node.childForFieldName('key');
        if (key !== null) {
          parts.push(
            key.type === 'computed_property_name'
              ? nodeAt(
                  'other',
                  line(key),
                  '[]',
                  children(key).map((inner) => this.expr(inner, 'plain')),
                )
              : namedNode('lit', line(key), propertyName(this.source, key)),
          );
        }
        const value = node.childForFieldName('value');
        if (value !== null) parts.push(this.expr(value, 'plain'));
        return nodeAt('other', at, ':', parts);
      }
      case 'method_definition': {
        const name = node.childForFieldName('name');
        const key = name === null ? '' : propertyName(this.source, name);
        return nodeAt('other', at, ':', [namedNode('lit', at, key), this.closure(node)]);
      }
      default:
        return this.expr(node, 'plain');
    }
  }

  /** A call's arguments: an identifier among them asks what it names. */
  private lowerArguments(node: Node): IrNode[] {
    if (node.type !== 'arguments') return [this.expr(node, 'plain')];
    return children(node).map((argument) => this.expr(argument, 'asked'));
  }

  /** What `new` makes: a `name` of its path when it is a dotted path, and
   * otherwise the code written, its outermost member asking nothing. */
  private constructed(node: Node): IrNode {
    const at = line(node);
    const written = text(this.source, node);
    const dotted =
      written !== '' &&
      written.split('.').every((part) => {
        const trimmed = rustTrim(part);
        return trimmed !== '' && Array.from(trimmed).every(isNameChar);
      });
    if (node.type === 'identifier') return this.identifier(node, 'asked');
    if (dotted && (node.type === 'member_expression' || node.type === 'nested_identifier')) {
      const name = namedNode('name', at, written.split('.').map(rustTrim).join('.'));
      name.symbol = ASK;
      return name;
    }
    if (node.type === 'member_expression') return this.memberField(node, false);
    return this.expr(node, 'plain');
  }

  /** A member: a `field` of its name, holding what it is read from. */
  private memberField(node: Node, asks: boolean): IrNode {
    const property = node.childForFieldName('property');
    const field = namedNode('field', line(node), property === null ? '' : propertyName(this.source, property));
    if (asks) field.symbol = ASK;
    const object = node.childForFieldName('object');
    if (object !== null) field.children.push(this.expr(object, 'base'));
    return field;
  }
}

/** The name an expression that holds others is written under, by its syntax. */
function wrapperName(kind: string): string {
  switch (kind) {
    case 'sequence_expression':
      return ',';
    case 'array':
      return 'array';
    case 'spread_element':
      return '...';
    case 'await_expression':
      return 'await';
    case 'yield_expression':
      return 'yield';
    case 'non_null_expression':
      return '!';
    case 'as_expression':
      return 'as';
    case 'satisfies_expression':
      return 'satisfies';
    case 'type_assertion':
      return '<T>';
    case 'instantiation_expression':
      return '<>';
    default:
      return kind;
  }
}

function wrapperKind(kind: string): NodeKind {
  switch (kind) {
    case 'await_expression':
      return 'await';
    case 'spread_element':
      return 'spread';
    case 'yield_expression':
      return 'op';
    case 'non_null_expression':
    case 'as_expression':
    case 'satisfies_expression':
    case 'type_assertion':
      return 'view';
    default:
      return 'other';
  }
}

function isNameChar(c: string): boolean {
  return isAlphanumeric(c) || c === '_' || c === '$';
}
