// Types, as written. A name or a dotted path is a type of that name, and asks
// what it names; `X<A, B>` is `X` applied to `A` and `B`. What TypeScript
// builds types with is a type named by its syntax, applied to its parts: `|`
// and `&` to their members, `[]` to an array's element (or, for `T[K]`, to `T`
// and `K`), `()` to a tuple's elements, `readonly`, `?`, `...` and `keyof` to
// what they apply to, `typeof` to what it queries, named by its text and
// applied to the type arguments it is given, `fn` and `new` to the parameters
// as one `()` and what is returned, `{}` to the types of an object type's
// members, `?:` to a conditional type's four parts, `infer` to what it binds,
// `is` to a predicate's type. A predefined type, a literal and `this` are
// named by their text and ask nothing. Anything else is named by its text and
// applied to the types written in it.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import { formed, type IrNode, type IrType, namedNode, newType, shared, withChildren } from '../../../ir/model.ts';
import { ASK } from '../../../lower/lowered.ts';
import type { SourceText } from '../../../parse/grammars.ts';
import { text } from '../../../parse/node.ts';
import { rustTrim } from '../../../util/text.ts';
import { children, line } from './syntax.ts';

/** Kinds that hold a type and say nothing else of it. */
const ANNOTATIONS = [
  'type_annotation',
  'type_predicate_annotation',
  'asserts_annotation',
  'opting_type_annotation',
  'omitting_type_annotation',
  'adding_type_annotation',
];

/** What a type written as `kind` is named, when it is named by its syntax and
 * applied to its parts in order. */
function built(kind: string): string | undefined {
  switch (kind) {
    case 'union_type':
      return '|';
    case 'intersection_type':
      return '&';
    case 'readonly_type':
      return 'readonly';
    case 'rest_type':
      return '...';
    case 'index_type_query':
      return 'keyof';
    case 'conditional_type':
      return '?:';
    case 'infer_type':
      return 'infer';
    case 'type_predicate':
      return 'is';
    case 'asserts':
      return 'asserts';
    default:
      return undefined;
  }
}

/** Reads the types `source` writes. */
export class TypeReader {
  readonly source: SourceText;

  constructor(source: SourceText) {
    this.source = source;
  }

  /** The type `node` writes, an annotation's or a type's own. */
  ty(node: Node): IrType {
    const at = line(node);
    const kind = node.type;
    if (ANNOTATIONS.includes(kind)) {
      const inner = children(node)[0];
      return inner === undefined ? newType(text(this.source, node), at) : this.ty(inner);
    }
    switch (kind) {
      case 'type_identifier':
      case 'nested_type_identifier': {
        const written = newType(dotted(text(this.source, node)), at);
        written.symbol = ASK;
        return written;
      }
      case 'generic_type': {
        const name = node.childForFieldName('name');
        const written = name === null ? newType(text(this.source, node), at) : this.ty(name);
        const args = node.childForFieldName('type_arguments');
        if (args !== null) written.args = this.types(args);
        return written;
      }
      case 'parenthesized_type': {
        const inner = children(node)[0];
        return inner === undefined ? newType('()', at) : this.ty(inner);
      }
      case 'array_type':
        return shared(formed(applied('[]', at, this.types(node)), 'array'), 'object');
      case 'union_type':
      case 'intersection_type': {
        const name = built(kind) ?? '';
        const members: IrType[] = [];
        for (const member of this.types(node)) {
          if (member.name === name && member.symbol === undefined) members.push(...member.args);
          else members.push(member);
        }
        return formed(applied(name, at, members), kind === 'union_type' ? 'union' : 'intersection');
      }
      case 'type_query': {
        const args = children(node).map((query) => {
          const named = query.type === 'instantiation_expression' ? (query.childForFieldName('function') ?? query) : query;
          return applied(text(this.source, named), line(query), this.innerTypes(query));
        });
        const written = applied('typeof', at, args);
        const first = children(node)[0];
        written.query = first === undefined ? undefined : this.typeQuery(first);
        return written;
      }
      case 'function_type':
      case 'constructor_type': {
        const args = [this.parameterTypes(node)];
        const returned = node.childForFieldName('return_type');
        if (returned !== null) args.push(this.ty(returned));
        const generics = node.childForFieldName('type_parameters');
        if (generics !== null) args.push(...this.genericBounds(generics));
        return applied(kind === 'function_type' ? 'fn' : 'new', at, args);
      }
      case 'method_signature':
      case 'call_signature':
      case 'construct_signature': {
        const args = [this.parameterTypes(node)];
        const returned = node.childForFieldName('return_type');
        if (returned !== null) args.push(this.ty(returned));
        const generics = node.childForFieldName('type_parameters');
        if (generics !== null) args.push(...this.genericBounds(generics));
        return applied('fn', at, args);
      }
      case 'property_signature': {
        const written = node.childForFieldName('type');
        return written === null ? newType(text(this.source, node), at) : this.ty(written);
      }
      case 'predefined_type':
      case 'literal_type':
      case 'this_type':
      case 'this':
      case 'identifier':
        return newType(text(this.source, node), at);
      case 'tuple_type':
        return shared(formed(applied('()', at, this.types(node)), 'tuple'), 'object');
      case 'optional_type':
        return formed(applied('?', at, this.types(node)), 'optional');
      case 'lookup_type':
        return formed(applied('[]', at, this.types(node)), 'projection');
      case 'object_type':
        return shared(applied('{}', at, this.types(node)), 'object');
      default: {
        const name = built(kind);
        return name === undefined ? applied(text(this.source, node), at, this.innerTypes(node)) : applied(name, at, this.types(node));
      }
    }
  }

  /** The entity a type query reads, including each member in its path. */
  private typeQuery(node: Node): IrNode | undefined {
    const at = line(node);
    switch (node.type) {
      case 'identifier':
        return namedNode('name', at, text(this.source, node));
      case 'this':
        return namedNode('local', at, text(this.source, node));
      case 'member_expression': {
        const parts = children(node);
        if (parts.length !== 2) return undefined;
        const object = this.typeQuery(parts[0]!);
        if (object === undefined) return undefined;
        return withChildren(namedNode('field', at, text(this.source, parts[1]!)), [object]);
      }
      case 'instantiation_expression': {
        const function_ = node.childForFieldName('function');
        return function_ === null ? undefined : this.typeQuery(function_);
      }
      default:
        return undefined;
    }
  }

  /** The types written as the named children of `node`. */
  types(node: Node): IrType[] {
    return children(node)
      .filter((child) => isType(child.type))
      .map((child) => this.ty(child));
  }

  /** Every type written in `node`, the outermost of each. */
  innerTypes(node: Node): IrType[] {
    const found: IrType[] = [];
    for (const child of children(node)) {
      if (isType(child.type)) found.push(this.ty(child));
      else found.push(...this.innerTypes(child));
    }
    return found;
  }

  /** A signature's parameters, as one `()` of their types. */
  private parameterTypes(node: Node): IrType {
    const parameters = node.childForFieldName('parameters');
    const args =
      parameters === null
        ? []
        : children(parameters).flatMap((parameter) => {
            const written = parameter.childForFieldName('type');
            return written === null ? [] : [this.ty(written)];
          });
    return applied('()', line(node), args);
  }

  /** The types a list of generic parameters names: each one's constraint and
   * default. */
  genericBounds(node: Node): IrType[] {
    const bounds: IrType[] = [];
    for (const parameter of children(node)) {
      for (const field of ['constraint', 'value']) {
        const part = parameter.childForFieldName(field);
        if (part !== null) bounds.push(...this.innerTypes(part));
      }
    }
    return bounds;
  }

  /** The type arguments of a call, as one type named `<>`. */
  typeArguments(node: Node): IrType | undefined {
    const args = node.childForFieldName('type_arguments');
    return args === null ? undefined : applied('<>', line(args), this.types(args));
  }
}

const TYPES = new Set([
  'type_identifier',
  'nested_type_identifier',
  'generic_type',
  'parenthesized_type',
  'array_type',
  'type_query',
  'function_type',
  'constructor_type',
  'predefined_type',
  'literal_type',
  'this_type',
  'template_literal_type',
  'existential_type',
  'flow_maybe_type',
  'property_signature',
  'method_signature',
  'call_signature',
  'construct_signature',
  'index_signature',
  'mapped_type_clause',
]);

/** Whether a node of `kind` is a type. */
export function isType(kind: string): boolean {
  return ANNOTATIONS.includes(kind) || built(kind) !== undefined || TYPES.has(kind);
}

/** A path written with whatever spacing, as `a.B`. */
function dotted(written: string): string {
  return written
    .split('.')
    .map(rustTrim)
    .filter((part) => part !== '')
    .join('.');
}

export function applied(name: string, at: number, args: IrType[]): IrType {
  const written = newType(name, at);
  written.args = args;
  return written;
}
