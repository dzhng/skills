// Types and paths. A type in a signature or on a `let` is an `IrType`; one
// written in code, as a cast's or a turbofish's, is a `name` node with the
// types it is applied to as its children. A path is the name it is written as,
// with the types written inside it (`Vec::<Task>::new`, `<Queue as
// Iterator>::next`) as its children.
//
// What Rust builds types with is written with a name and no symbol: `&`,
// `&mut`, `*const`, `*mut`, `[]`, `()`, `fn`, `impl`, `dyn`, `+` for a sum of
// bounds, `as` for a qualified type, `!`, and `for` for a bound over
// lifetimes. A lifetime is an argument named as written: `'a`.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import { type IrType, formed, newType } from '../../../ir/model.ts';
import { ASK } from '../../../lower/lowered.ts';
import type { SourceText } from '../../../parse/grammars.ts';
import { hasChild, namedChildren, same } from '../../../parse/node.ts';
import { rustTrim } from '../../../util/text.ts';

/** The syntax of a type. */
function isType(kind: string): boolean {
  switch (kind) {
    case 'type_identifier':
    case 'primitive_type':
    case 'scoped_type_identifier':
    case 'generic_type':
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
    case 'higher_ranked_trait_bound':
      return true;
    default:
      return false;
  }
}

/** The first named child of `node` that is not a comment. */
function first(node: Node): Node | undefined {
  return namedChildren(node).find((child) => !child.type.includes('comment'));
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

/** Reads the types and paths written in the text being read: a file, or a
 * macro's arguments in it. */
export class TypeReader {
  readonly source: SourceText;
  /** Offset and rows of the text being read: a macro's arguments. */
  offset = 0;
  lineOffset = 0;

  constructor(source: SourceText) {
    this.source = source;
  }

  /** The text of `node`, in the text being read. */
  text(node: Node): string {
    return this.source.slice(this.offset + node.startIndex, this.offset + node.endIndex);
  }

  line(node: Node): number {
    return node.startPosition.row + 1 + this.lineOffset;
  }

  /** A type as written in a signature, on a field or on a `let`. */
  ty(node: Node): IrType {
    const line = this.line(node);
    const named = (name: string) => newType(name, line);
    switch (node.type) {
      case 'type_identifier': {
        const written = named(this.text(node));
        if (!typeNameIsDefinition(node)) written.symbol = ASK;
        return written;
      }
      case 'primitive_type':
      case 'identifier':
      case 'metavariable':
        return named(this.text(node));
      case 'lifetime':
        return formed(named(this.text(node)), 'lifetime');
      case 'scoped_type_identifier':
      case 'scoped_identifier': {
        const written = named(this.exprPath(node).join('::'));
        const asks = node.type === 'scoped_type_identifier' ? !inUseDeclaration(node) : !pathHandledElsewhere(node);
        if (asks) written.symbol = ASK;
        const path = node.childForFieldName('path');
        written.args = path === null ? [] : this.pathTypeArgs(path);
        return written;
      }
      case 'generic_type':
      case 'generic_type_with_turbofish': {
        const inner = node.childForFieldName('type') ?? node.childForFieldName('function');
        const written = inner === null ? named('') : this.ty(inner);
        const args = node.childForFieldName('type_arguments');
        if (args !== null) written.args.push(...typeArguments(args).map((argument) => this.ty(argument)));
        return written;
      }
      case 'reference_type': {
        const mutable = hasChild(node, 'mutable_specifier');
        const written = formed(named(mutable ? '&mut' : '&'), mutable ? 'mutable_reference' : 'reference');
        written.args = namedChildren(node)
          .filter((child) => child.type === 'lifetime')
          .map((child) => this.ty(child));
        const inner = node.childForFieldName('type');
        if (inner !== null) written.args.push(this.ty(inner));
        return written;
      }
      case 'pointer_type': {
        const mutable = hasChild(node, 'mutable_specifier');
        const written = formed(named(mutable ? '*mut' : '*const'), 'pointer');
        const inner = node.childForFieldName('type');
        if (inner !== null) written.args.push(this.ty(inner));
        return written;
      }
      case 'array_type': {
        const written = formed(named('[]'), node.childForFieldName('length') !== null ? 'array' : 'slice');
        const element = node.childForFieldName('element') ?? first(node);
        if (element !== null && element !== undefined) written.args.push(this.ty(element));
        return written;
      }
      case 'tuple_type':
      case 'unit_type':
      case 'parameters': {
        const written = formed(named('()'), 'tuple');
        for (const child of namedChildren(node)) {
          if (child.type === 'line_comment' || child.type === 'block_comment' || child.type === 'attribute_item') continue;
          const inner = child.type === 'parameter' ? (child.childForFieldName('type') ?? child) : child;
          written.args.push(this.ty(inner));
        }
        return written;
      }
      case 'never_type':
        return named('!');
      case 'function_type': {
        const written = named('fn');
        for (const child of namedChildren(node)) {
          if (child.type === 'parameters' || isType(child.type)) written.args.push(this.ty(child));
        }
        return written;
      }
      case 'abstract_type':
      case 'dynamic_type': {
        const written = named(node.type === 'abstract_type' ? 'impl' : 'dyn');
        const inner = node.childForFieldName('trait');
        if (inner !== null) written.args.push(this.ty(inner));
        return written;
      }
      case 'bounded_type': {
        const written = named('+');
        written.args = namedChildren(node)
          .filter((child) => !child.type.includes('comment'))
          .map((child) => this.ty(child));
        return written;
      }
      case 'qualified_type': {
        const written = named('as');
        const inner = node.childForFieldName('type');
        if (inner !== null) written.args.push(this.ty(inner));
        const alias = node.childForFieldName('alias');
        if (alias !== null) written.args.push(this.ty(alias));
        return written;
      }
      case 'higher_ranked_trait_bound': {
        const written = named('for');
        const inner = node.childForFieldName('type');
        if (inner !== null) written.args.push(this.ty(inner));
        return written;
      }
      case 'bracketed_type':
      case 'parenthesized_type': {
        const inner = first(node);
        return inner === undefined ? named(node.type) : this.ty(inner);
      }
      default: {
        const written = named(rustTrim(this.text(node)));
        written.args = this.typesIn(node);
        return written;
      }
    }
  }

  /** The types written in `node`, outermost first, in the order they are
   * written: a def's generic parameters, bounds and `where` clause. */
  private typesIn(node: Node): IrType[] {
    const types: IrType[] = [];
    for (const child of namedChildren(node)) {
      const kind = child.type;
      if (kind === 'lifetime' || kind === 'line_comment' || kind === 'block_comment') continue;
      if (isType(kind)) types.push(this.ty(child));
      else types.push(...this.typesIn(child));
    }
    return types;
  }

  /** The types a def's generic parameters, bounds and `where` clause write. */
  bounds(node: Node): IrType[] {
    const found: IrType[] = [];
    for (const child of namedChildren(node)) {
      if (child.type === 'type_parameters' || child.type === 'where_clause' || child.type === 'trait_bounds') {
        found.push(...this.typesIn(child));
      }
    }
    return found;
  }

  /** The types written inside the path of a scoped type, as its arguments. */
  private pathTypeArgs(path: Node): IrType[] {
    switch (path.type) {
      case 'scoped_identifier':
      case 'scoped_type_identifier': {
        const inner = path.childForFieldName('path');
        return inner === null ? [] : this.pathTypeArgs(inner);
      }
      case 'generic_type':
      case 'generic_type_with_turbofish':
        return [this.ty(path)];
      case 'bracketed_type': {
        const inner = namedChildren(path)[0];
        if (inner === undefined) return [];
        if (inner.type === 'qualified_type') {
          return [inner.childForFieldName('type'), inner.childForFieldName('alias')]
            .filter((part): part is Node => part !== null)
            .map((part) => this.ty(part));
        }
        return [this.ty(inner)];
      }
      default:
        return [];
    }
  }

  /** `a::b::C` as its segments; what is no path, as its text. */
  exprPath(node: Node): string[] {
    switch (node.type) {
      case 'identifier':
      case 'type_identifier':
      case 'primitive_type':
      case 'self':
      case 'super':
      case 'crate':
      case 'metavariable':
        return [this.text(node)];
      case 'scoped_identifier':
      case 'scoped_type_identifier':
      case 'scoped_type_identifier_in_expression_position': {
        const inner = node.childForFieldName('path');
        const path = inner === null ? [] : this.exprPath(inner);
        const name = node.childForFieldName('name');
        if (name !== null) path.push(this.text(name));
        return path;
      }
      case 'generic_function': {
        const inner = node.childForFieldName('function');
        return inner === null ? [] : this.exprPath(inner);
      }
      case 'generic_type':
      case 'generic_type_with_turbofish': {
        const inner = node.childForFieldName('type');
        return inner === null ? [] : this.exprPath(inner);
      }
      case 'qualified_type': {
        const alias = node.childForFieldName('alias');
        return alias === null ? [] : this.exprPath(alias);
      }
      case 'bracketed_type':
      case 'parenthesized_expression': {
        const inner = namedChildren(node)[0];
        return inner === undefined ? [] : this.exprPath(inner);
      }
      default: {
        const text = rustTrim(this.text(node));
        return text === '' ? [] : [text];
      }
    }
  }
}
