// TypeScript statements and declarations, lowered to the kinds in the IR.
// A declaration that is a def is lowered as one elsewhere and left out here.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import { binding, type IrNode, type IrType, namedNode, newNode, withChildren } from '../../../ir/model.ts';
import { same, text } from '../../../parse/node.ts';
import { children, line, propertyName } from './syntax.ts';
import { applied, isType } from './types.ts';
import { ExprLowerer, nodeAt } from './expr.ts';

/** Lowers the statements and declarations `source` writes, with each
 * expression in them lowered as `ExprLowerer` does. */
export class CodeLowerer extends ExprLowerer {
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
  protected lowerPattern(node: Node, value: IrNode | undefined): IrNode {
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
  protected lowerClass(node: Node): IrNode {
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
}
