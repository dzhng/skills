// TypeScript code, lowered to the kinds in the IR. A name asks for a symbol
// when called, passed to a call, returned or constructed. For a member's base
// only a namespace import asks, since an ordinary name there is a value. The
// member itself always asks.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import {
  binding,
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
type Role =
  /** Called, passed to a call, returned or made: it asks what it names. */
  | 'asked'
  /** What a member is read from: it asks when it names an imported module. */
  | 'base'
  /** Anywhere else: it asks nothing. */
  | 'plain';

function nodeAt(kind: NodeKind, at: number, name: string, parts: IrNode[]): IrNode {
  return withChildren(namedNode(kind, at, name), parts);
}

/** Lowers the code `source` writes: which identifiers are locals, the names
 * `import * as ns` binds, and the nodes that are defs decide what it asks. */
export class CodeLowerer extends TypeReader {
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
  block(node: Node): IrNode {
    const parts: IrNode[] = [];
    for (const statement of children(node)) this.lowerStatement(statement, parts);
    return withChildren(newNode('block', line(node)), parts);
  }

  /** One statement, as one node: a block when it is more than one. */
  private single(node: Node): IrNode {
    if (node.type === 'statement_block') return this.block(node);
    const parts: IrNode[] = [];
    this.lowerStatement(node, parts);
    return parts.length === 1 ? parts[0]! : withChildren(newNode('block', line(node)), parts);
  }

  /** A statement, added to `out`; nothing for a declaration that is a def. */
  lowerStatement(node: Node, out: IrNode[]): void {
    if (this.defs.has(node.id)) return;
    const at = line(node);
    const kind = node.type;
    let lowered: IrNode;
    switch (kind) {
      case 'expression_statement':
        for (const part of children(node)) {
          if (part.type === 'internal_module') this.lowerStatement(part, out);
          else out.push(this.expr(part, 'plain'));
        }
        return;
      case 'lexical_declaration':
      case 'variable_declaration':
        for (const declarator of children(node)) {
          if (declarator.type === 'variable_declarator') out.push(this.lowerDeclarator(declarator));
        }
        return;
      case 'export_statement': {
        const decorators = children(node)
          .filter((child) => child.type === 'decorator')
          .flatMap(children)
          .map((decorator) => this.expr(decorator, 'plain'));
        if (decorators.length > 0) out.push(nodeAt('other', at, '@', decorators));
        const declaration = node.childForFieldName('declaration');
        if (declaration !== null) this.lowerStatement(declaration, out);
        else {
          const value = node.childForFieldName('value');
          if (value !== null && !this.defs.has(value.id)) out.push(nodeAt('other', at, 'export', [this.expr(value, 'plain')]));
        }
        return;
      }
      case 'ambient_declaration':
        for (const part of children(node)) {
          if (part.type === 'statement_block') {
            for (const statement of children(part)) this.lowerStatement(statement, out);
          } else this.lowerStatement(part, out);
        }
        return;
      case 'import_statement':
        lowered = nodeAt('other', at, 'import', []);
        break;
      case 'empty_statement':
        lowered = nodeAt('other', at, ';', []);
        break;
      case 'statement_block':
        lowered = this.block(node);
        break;
      case 'function_declaration':
      case 'generator_function_declaration': {
        const made = this.closure(node);
        const name = node.childForFieldName('name');
        lowered = nodeAt('let', at, name === null ? '' : text(this.source, name), [made]);
        break;
      }
      case 'class_declaration':
      case 'abstract_class_declaration':
        lowered = this.lowerClass(node);
        break;
      case 'interface_declaration':
      case 'type_alias_declaration':
      case 'function_signature': {
        const name = kind === 'interface_declaration' ? 'interface' : kind === 'type_alias_declaration' ? 'type' : 'function';
        lowered = namedNode('other', at, name);
        lowered.ty = applied(name, at, this.declaredTypes(node));
        break;
      }
      case 'enum_declaration': {
        const body = node.childForFieldName('body');
        lowered = nodeAt('other', at, 'enum', body === null ? [] : this.enumValues(body));
        break;
      }
      case 'internal_module':
      case 'module': {
        const parts: IrNode[] = [];
        const body = node.childForFieldName('body');
        if (body !== null) {
          for (const statement of children(body)) this.lowerStatement(statement, parts);
        }
        lowered = nodeAt('other', at, 'namespace', parts);
        break;
      }
      case 'return_statement':
        lowered = withChildren(
          newNode('return', at),
          children(node).map((value) => this.expr(value, 'asked')),
        );
        break;
      case 'if_statement': {
        const parts: IrNode[] = [];
        const condition = node.childForFieldName('condition');
        if (condition !== null) parts.push(this.expr(condition, 'plain'));
        const consequence = node.childForFieldName('consequence');
        if (consequence !== null) parts.push(this.single(consequence));
        const alternative = node.childForFieldName('alternative');
        if (alternative !== null) {
          for (const part of children(alternative)) parts.push(this.single(part));
        }
        lowered = withChildren(newNode('branch', at), parts);
        break;
      }
      case 'switch_statement': {
        const parts: IrNode[] = [];
        const value = node.childForFieldName('value');
        if (value !== null) parts.push(this.expr(value, 'plain'));
        const body = node.childForFieldName('body');
        if (body !== null) {
          for (const case_ of children(body)) {
            const inner: IrNode[] = [];
            const caseValue = case_.childForFieldName('value');
            if (caseValue !== null) inner.push(this.expr(caseValue, 'plain'));
            for (const statement of children(case_)) {
              if (same(case_.childForFieldName('value'), statement)) continue;
              this.lowerStatement(statement, inner);
            }
            const name = case_.type === 'switch_default' ? 'default' : 'case';
            parts.push(nodeAt('other', line(case_), name, inner));
          }
        }
        lowered = withChildren(newNode('branch', at), parts);
        break;
      }
      case 'for_statement': {
        const parts: IrNode[] = [];
        for (const field of ['initializer', 'condition', 'increment']) {
          for (const part of node.childrenForFieldName(field)) {
            if (part !== null) parts.push(this.single(part));
          }
        }
        const body = node.childForFieldName('body');
        if (body !== null) parts.push(this.single(body));
        lowered = withChildren(newNode('loop', at), parts);
        break;
      }
      case 'for_in_statement': {
        const parts: IrNode[] = [];
        const right = node.childForFieldName('right');
        if (right !== null) parts.push(this.expr(right, 'plain'));
        const left = node.childForFieldName('left');
        if (left !== null) {
          if (node.childForFieldName('kind') !== null) parts.push(this.lowerPattern(left, undefined));
          else parts.push(withChildren(newNode('assign', line(left)), [this.target(left)]));
        }
        const body = node.childForFieldName('body');
        if (body !== null) parts.push(this.single(body));
        lowered = withChildren(newNode('loop', at), parts);
        break;
      }
      case 'while_statement': {
        const parts: IrNode[] = [];
        const condition = node.childForFieldName('condition');
        if (condition !== null) parts.push(this.expr(condition, 'plain'));
        const body = node.childForFieldName('body');
        if (body !== null) parts.push(this.single(body));
        lowered = withChildren(newNode('loop', at), parts);
        break;
      }
      case 'do_statement': {
        const parts: IrNode[] = [];
        const body = node.childForFieldName('body');
        if (body !== null) parts.push(this.single(body));
        const condition = node.childForFieldName('condition');
        if (condition !== null) parts.push(this.expr(condition, 'plain'));
        lowered = withChildren(newNode('loop', at), parts);
        break;
      }
      case 'try_statement': {
        const parts: IrNode[] = [];
        for (const part of children(node)) {
          switch (part.type) {
            case 'statement_block':
              parts.push(this.block(part));
              break;
            case 'catch_clause': {
              const inner: IrNode[] = [];
              const parameter = part.childForFieldName('parameter');
              if (parameter !== null) {
                const bound = this.lowerPattern(parameter, undefined);
                const written = part.childForFieldName('type');
                bound.ty = written === null ? undefined : this.ty(written);
                inner.push(bound);
              }
              const body = part.childForFieldName('body');
              if (body !== null) inner.push(this.block(body));
              parts.push(nodeAt('other', line(part), 'catch', inner));
              break;
            }
            case 'finally_clause':
              parts.push(
                nodeAt(
                  'other',
                  line(part),
                  'finally',
                  children(part).map((inner) => this.single(inner)),
                ),
              );
              break;
          }
        }
        lowered = nodeAt('op', at, 'try', parts);
        break;
      }
      case 'throw_statement':
      case 'labeled_statement':
      case 'with_statement': {
        const name = kind === 'throw_statement' ? 'throw' : kind === 'labeled_statement' ? 'label' : 'with';
        const parts: IrNode[] = [];
        for (const part of children(node)) {
          if (part.type === 'statement_identifier') continue;
          if (kind === 'throw_statement' || part.type === 'parenthesized_expression') parts.push(this.expr(part, 'plain'));
          else parts.push(this.single(part));
        }
        lowered = nodeAt(name === 'throw' || name === 'with' ? 'op' : 'other', at, name, parts);
        break;
      }
      case 'break_statement':
      case 'continue_statement':
      case 'debugger_statement':
        lowered = nodeAt('other', at, kind.slice(0, -'_statement'.length), []);
        break;
      default:
        lowered = this.expr(node, 'plain');
    }
    out.push(lowered);
  }

  /** One declarator of a `const`, `let` or `var`: a `let` of its name, or an
   * `other` named `let` of its value and the names its pattern binds. One that
   * names a function the module declares holds its type alone. */
  private lowerDeclarator(node: Node): IrNode {
    const valueNode = node.childForFieldName('value');
    const declaredFunction = valueNode !== null && this.defs.has(valueNode.id);
    const value = valueNode === null || declaredFunction ? undefined : this.expr(valueNode, 'plain');
    const name = node.childForFieldName('name');
    const lowered = name === null ? namedNode('other', line(node), 'let') : this.lowerPattern(name, value);
    const written = node.childForFieldName('type');
    if (written !== null) lowered.ty = this.ty(written);
    return lowered;
  }

  /** The names a pattern binds, given `value`: a `let` of a name, or an `other`
   * named `let` of the value and a `let` for each name, with a default's value
   * under its name. */
  private lowerPattern(node: Node, value: IrNode | undefined): IrNode {
    const at = line(node);
    if (node.type === 'identifier') return nodeAt('let', at, text(this.source, node), value === undefined ? [] : [value]);
    const pattern: IrNode[] = [];
    this.bound(node, pattern);
    return binding(at, pattern, value === undefined ? [] : [value]);
  }

  /** A `let` for each name a pattern binds. */
  private bound(node: Node, out: IrNode[]): void {
    const at = line(node);
    switch (node.type) {
      case 'identifier':
      case 'shorthand_property_identifier_pattern':
        out.push(namedNode('let', at, text(this.source, node)));
        break;
      case 'pair_pattern': {
        const value = node.childForFieldName('value');
        if (value !== null) this.bound(value, out);
        break;
      }
      case 'object_assignment_pattern':
      case 'assignment_pattern': {
        const right = node.childForFieldName('right');
        const fallback = right === null ? undefined : this.expr(right, 'plain');
        const left = node.childForFieldName('left');
        if (left !== null) {
          const names: IrNode[] = [];
          this.bound(left, names);
          if (fallback !== undefined && names.length === 1) names[0]!.children.push(fallback);
          out.push(...names);
        }
        break;
      }
      case 'object_pattern':
      case 'array_pattern':
      case 'rest_pattern':
        for (const child of children(node)) this.bound(child, out);
        break;
      default:
        out.push(this.expr(node, 'plain'));
    }
  }

  /** The types a declaration in code writes, but its name and its generic
   * parameters' names. */
  private declaredTypes(node: Node): IrType[] {
    const name = node.childForFieldName('name');
    const found: IrType[] = [];
    for (const child of children(node)) {
      if (same(child, name)) continue;
      if (child.type === 'type_parameters') found.push(...this.genericBounds(child));
      else if (child.type === 'formal_parameters') {
        for (const parameter of children(child)) {
          const written = parameter.childForFieldName('type');
          if (written !== null) found.push(this.ty(written));
        }
      } else if (isType(child.type)) found.push(this.ty(child));
      else found.push(...this.innerTypes(child));
    }
    return found;
  }

  /** A class written in code: an `other` named `class` of its heritage, its
   * fields as `assign`s, its methods as `let`s of closures, and the rest of its
   * body. */
  private lowerClass(node: Node): IrNode {
    const at = line(node);
    const parts: IrNode[] = [];
    const bounds: IrType[] = [];
    parts.push(...this.decorators(node));
    for (const child of children(node)) {
      if (child.type === 'class_heritage') this.heritage(child, bounds, parts);
    }
    const generics = node.childForFieldName('type_parameters');
    if (generics !== null) bounds.push(...this.genericBounds(generics));
    const body = node.childForFieldName('body');
    if (body !== null) {
      for (const member of children(body)) {
        if (!this.defs.has(member.id)) parts.push(this.lowerMember(member));
      }
    }
    const lowered = nodeAt('other', at, 'class', parts);
    if (bounds.length > 0) lowered.ty = applied('class', at, bounds);
    return lowered;
  }

  /** A member of a class's body that is no def of its own. */
  private lowerMember(node: Node): IrNode {
    const at = line(node);
    switch (node.type) {
      case 'decorator':
        return nodeAt(
          'other',
          at,
          '@',
          children(node).map((decorator) => this.expr(decorator, 'plain')),
        );
      case 'public_field_definition': {
        const name = node.childForFieldName('name');
        const parts = [namedNode('name', at, name === null ? '' : propertyName(this.source, name))];
        parts.push(...this.decorators(node));
        const value = node.childForFieldName('value');
        if (value !== null) parts.push(this.expr(value, 'plain'));
        const assign = withChildren(newNode('assign', at), parts);
        const written = node.childForFieldName('type');
        assign.ty = written === null ? undefined : this.ty(written);
        return assign;
      }
      case 'method_definition': {
        const name = node.childForFieldName('name');
        const key = name === null ? '' : propertyName(this.source, name);
        return nodeAt('let', at, key, [this.closure(node)]);
      }
      case 'class_static_block':
        return nodeAt(
          'other',
          at,
          'static',
          children(node).map((inner) => this.single(inner)),
        );
      default: {
        const other = namedNode('other', at, node.type);
        const found = this.declaredTypes(node);
        if (found.length > 0) other.ty = applied(node.type, at, found);
        return other;
      }
    }
  }

  /** The decorators written on `node` itself. */
  decorators(node: Node): IrNode[] {
    const found: IrNode[] = [];
    for (const child of children(node)) {
      if (child.type === 'decorator') found.push(...children(child).map((decorator) => this.expr(decorator, 'plain')));
    }
    return found;
  }

  /** What a class extends, as code, and the interfaces it implements, as
   * bounds. */
  heritage(node: Node, bounds: IrType[], parts: IrNode[]): void {
    for (const clause of children(node)) {
      switch (clause.type) {
        case 'implements_clause':
          bounds.push(...this.types(clause));
          break;
        case 'extends_clause': {
          const values = clause
            .childrenForFieldName('value')
            .filter((value): value is Node => value !== null)
            .map((value) => this.expr(value, 'plain'));
          const extends_ = withChildren(namedNode('other', line(clause), 'extends'), values);
          extends_.ty = this.typeArguments(clause);
          parts.push(extends_);
          break;
        }
      }
    }
  }

  /** The code of a class's body that is no def: decorators of its members,
   * static blocks, index signatures. */
  classBody(body: Node, parts: IrNode[]): void {
    for (const member of children(body)) {
      if (this.defs.has(member.id)) continue;
      parts.push(this.lowerMember(member));
    }
  }

  /** An enum's values, each an `assign` of its member. */
  enumValues(body: Node): IrNode[] {
    const values: IrNode[] = [];
    for (const member of children(body)) {
      if (member.type !== 'enum_assignment') continue;
      const name = member.childForFieldName('name');
      const value = member.childForFieldName('value');
      if (name === null || value === null) continue;
      const at = line(member);
      const assigned = namedNode('name', at, propertyName(this.source, name));
      values.push(withChildren(newNode('assign', at), [assigned, this.expr(value, 'plain')]));
    }
    return values;
  }

  /** A function written in place: a `let` for each parameter, then its body;
   * what it returns and its generic bounds are its type. */
  private closure(node: Node): IrNode {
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
  private target(node: Node): IrNode {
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
