// TypeScript's lowering: one file's syntax to the defs it writes, each with its
// IR, its imports, and what each function binds its locals to, with no name
// bound.
//
// A declaration is a def when it is written in the program, in an `export`, in
// a `declare`, or directly in the body of a namespace: a class, an interface, a
// type alias, an enum, a namespace, a function, and each name a `const`, `let`
// or `var` binds, a function when its value is one. A class's fields, methods
// and the parameters its constructor makes fields are defs of the class, and
// an enum's members are its variants. Register declarations and
// default-exported classes before looking up their members' owners.
// Default-exported functions follow the member passes.
//
// A `const` initializer belongs to the module or namespace body because that
// is where it runs. The definition carries the type. A function bound by a
// declaration leaves its written type at the binding too.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import { type DefKind, type IrNode, type IrType, newDef, newNode, type Param, withChildren } from '../../../ir/model.ts';
import { type Binding, type Lowered, newLowered, unasked } from '../../../lower/lowered.ts';
import { type Parsers, SourceText } from '../../../parse/grammars.ts';
import { hasChild, text } from '../../../parse/node.ts';
import { lineCount } from '../../../util/text.ts';
import type { DiscoveredFile } from '../../../workspace/layout.ts';
import { CodeLowerer } from './statement.ts';
import { lowerImports } from './imports.ts';
import { isFunction } from './scope.ts';
import { allOf, children, line, propertyName } from './syntax.ts';
import { applied } from './types.ts';

/** What a declaration that is a def may be. */
const DECLARATIONS = [
  'class_declaration',
  'abstract_class_declaration',
  'interface_declaration',
  'type_alias_declaration',
  'enum_declaration',
  'internal_module',
  'module',
  'function_declaration',
  'generator_function_declaration',
  'lexical_declaration',
  'variable_declaration',
];

/** What makes a function's value in a `const`. */
const FUNCTION_VALUES = ['arrow_function', 'function_expression', 'generator_function'];

/** What a class's members are written in. */
const CLASSES = ['class_declaration', 'abstract_class_declaration', 'class'];

/** `file`, whose text is `source`, lowered; `tsx` when it is read as TSX. */
export function lower(file: DiscoveredFile, source: string, tsx: boolean, parsers: Parsers): Lowered {
  const lowered = newLowered(file.relPath, file.moduleId, 'typescript', file.isTest, lineCount(source));
  const text = new SourceText(source);
  const tree = parsers.parse(tsx ? 'tsx' : 'typescript', text);
  try {
    const lowerer = new Lowerer(text, lowered);
    lowerer.file(tree.rootNode);
    return lowerer.out;
  } finally {
    tree.delete();
  }
}

/** Whether a declaration is a def: written in the program, an `export`, a
 * `declare`, or directly in a namespace's body. */
function isDeclaration(node: Node): boolean {
  const parent = node.parent;
  if (parent === null) return false;
  switch (parent.type) {
    case 'program':
    case 'ambient_declaration':
      return true;
    case 'export_statement':
      return parent.childForFieldName('declaration')?.id === node.id;
    case 'statement_block': {
      const owner = parent.parent;
      return owner !== null && (owner.type === 'internal_module' || owner.type === 'module');
    }
    default:
      return false;
  }
}

/** Whether `node` is written in an `export`, through a `declare`, and whether
 * as its default. */
function exportFlags(node: Node): [boolean, boolean] {
  for (let current = node; ; ) {
    const parent = current.parent;
    if (parent === null) return [false, false];
    switch (parent.type) {
      case 'ambient_declaration':
        current = parent;
        break;
      case 'export_statement':
        return [true, hasChild(parent, 'default')];
      default:
        return [false, false];
    }
  }
}

/** `constructor(private items: Item[])`: a parameter that is a field. */
function isParameterField(node: Node): boolean {
  return hasChild(node, 'accessibility_modifier') || hasChild(node, 'readonly');
}

/** What a decl holds, gathered before it is written in. */
interface Contents {
  ty: IrType | undefined;
  params: Param[];
  bounds: IrType[];
  annotations: IrNode[];
  body: IrNode | undefined;
  bindings: Binding[];
}

function noContents(): Contents {
  return { ty: undefined, params: [], bounds: [], annotations: [], body: undefined, bindings: [] };
}

class Lowerer extends CodeLowerer {
  /** The node each decl is made from. */
  private readonly nodes: Node[] = [];
  /** Classes and enums, by the bytes they span: what a member is written in. */
  private readonly parents: [[number, number], number][] = [];
  readonly out: Lowered;

  constructor(source: SourceText, out: Lowered) {
    super(source);
    this.out = out;
  }

  file(root: Node): void {
    for (const node of allOf(root, ['namespace_import'])) {
      const alias = children(node)[0];
      if (alias !== undefined) this.namespaces.add(text(this.source, alias));
    }
    this.declarations(root);
    lowerImports(this.source, root, this.out);
    for (let index = 0; index < this.out.decls.length; index++) {
      const contents = this.contents(index);
      const decl = this.out.decls[index]!;
      decl.def.ty = contents.ty;
      decl.def.params = contents.params;
      decl.def.bounds = contents.bounds;
      decl.def.annotations = contents.annotations;
      decl.def.body = contents.body;
      decl.bindings = contents.bindings;
    }
    const parts: IrNode[] = [];
    for (const statement of children(root)) this.lowerStatement(statement, parts);
    this.out.bodies.push(['file', withChildren(newNode('block', 1), parts)]);
  }

  private push(name: string, kind: DefKind, node: Node, parent: number | undefined): number {
    const def = newDef('', kind, name);
    def.file = this.out.path;
    def.line = line(node);
    def.test = this.out.test;
    if (kind === 'type' && CLASSES.includes(node.type)) def.instances = 'object';
    this.out.decls.push({
      scope: 'file',
      parent,
      name,
      defaultExport: false,
      packageVisible: false,
      traitImpl: false,
      def,
      bindings: [],
      supertypes: [],
    });
    this.nodes.push(node);
    const index = this.out.decls.length - 1;
    this.defs.set(node.id, index);
    return index;
  }

  private setExport(index: number, [exported, default_]: [boolean, boolean]): void {
    const decl = this.out.decls[index]!;
    decl.def.exported = exported;
    decl.defaultExport = default_;
  }

  /** The class or enum a member spanning `node`'s bytes is written in. */
  private parentOf(node: Node): number | undefined {
    let found: [[number, number], number] | undefined;
    for (const each of this.parents) {
      const [[start, end]] = each;
      if (!(start <= node.startIndex && node.endIndex <= end)) continue;
      if (found === undefined || end - start < found[0][1] - found[0][0]) found = each;
    }
    return found?.[1];
  }

  // ------------------------------------------------------------ declarations

  private declarations(root: Node): void {
    for (const node of allOf(root, DECLARATIONS)) {
      if (!isDeclaration(node)) continue;
      switch (node.type) {
        case 'class_declaration':
        case 'abstract_class_declaration':
        case 'enum_declaration':
          this.container(node, true);
          break;
        case 'interface_declaration':
        case 'type_alias_declaration':
        case 'internal_module':
        case 'module':
          this.container(node, false);
          break;
        case 'function_declaration':
        case 'generator_function_declaration':
          this.function(node, false);
          break;
        default:
          this.variables(node);
      }
    }
    for (const node of allOf(root, ['export_statement'])) {
      const value = node.childForFieldName('value');
      if (value !== null && value.type === 'class') this.defaultClass(value);
    }
    for (const node of allOf(root, ['enum_body'])) {
      for (const member of children(node)) this.enumMember(member);
    }
    const bodies = allOf(root, ['class_body']).filter((body) => {
      const owner = body.parent;
      return owner !== null && CLASSES.includes(owner.type);
    });
    for (const body of bodies) {
      for (const member of children(body)) {
        if (member.type === 'public_field_definition') this.field(member);
      }
    }
    for (const node of allOf(root, ['required_parameter', 'optional_parameter'])) {
      if (isParameterField(node)) this.parameterField(node);
    }
    for (const body of bodies) {
      for (const member of children(body)) {
        if (member.type === 'method_definition' || member.type === 'method_signature' || member.type === 'abstract_method_signature') this.method(member);
      }
    }
    for (const node of allOf(root, ['export_statement'])) {
      const value = node.childForFieldName('value');
      if (value !== null && FUNCTION_VALUES.includes(value.type)) this.function(value, true);
    }
  }

  /** A class, an enum, an interface, a type alias or a namespace. */
  private container(node: Node, holdsMembers: boolean): void {
    const nameNode = node.childForFieldName('name');
    if (nameNode === null) return;
    const index = this.push(propertyName(this.source, nameNode), 'type', node, undefined);
    this.setExport(index, exportFlags(node));
    if (holdsMembers) this.parents.push([[node.startIndex, node.endIndex], index]);
  }

  /** `export default class { .. }`. */
  private defaultClass(node: Node): void {
    const nameNode = node.childForFieldName('name');
    const written = nameNode === null ? '' : propertyName(this.source, nameNode);
    const index = this.push(written === '' ? 'default' : written, 'type', node, undefined);
    this.setExport(index, [true, true]);
    this.parents.push([[node.startIndex, node.endIndex], index]);
  }

  private enumMember(node: Node): void {
    const parent = this.parentOf(node);
    if (parent === undefined) return;
    const name = node.type === 'enum_assignment' ? node.childForFieldName('name') : node.type === 'property_identifier' ? node : null;
    if (name !== null) this.push(propertyName(this.source, name), 'variant', node, parent);
  }

  private field(node: Node): void {
    const parent = this.parentOf(node);
    if (parent === undefined) return;
    const name = node.childForFieldName('name');
    if (name === null) return;
    this.push(propertyName(this.source, name), 'field', node, parent);
  }

  /** `constructor(private items: Item[])`: a field of the class. */
  private parameterField(node: Node): void {
    const parent = this.parentOf(node);
    if (parent === undefined) return;
    const pattern = node.childForFieldName('pattern');
    if (pattern === null || pattern.type !== 'identifier') return;
    this.push(text(this.source, pattern), 'field', node, parent);
  }

  private method(node: Node): void {
    const parent = this.parentOf(node);
    if (parent === undefined) return;
    const name = node.childForFieldName('name');
    if (name === null) return;
    this.push(propertyName(this.source, name), 'function', node, parent);
  }

  /** A function declared, or default-exported when `default_`. */
  private function(node: Node, default_: boolean): void {
    let name: string;
    if (default_) name = 'default';
    else {
      const nameNode = node.childForFieldName('name');
      name = nameNode === null ? '' : propertyName(this.source, nameNode);
    }
    if (name === '') return;
    const [exported, exportedDefault] = exportFlags(node);
    const index = this.push(name, 'function', node, undefined);
    this.setExport(index, [exported || default_, exportedDefault || default_]);
  }

  /** The names a `const`, `let` or `var` binds: a function for each whose
   * value is one, a constant for each other. */
  private variables(node: Node): void {
    const flags = exportFlags(node);
    for (const declarator of children(node)) {
      if (declarator.type !== 'variable_declarator') continue;
      const name = declarator.childForFieldName('name');
      if (name === null) continue;
      const value = declarator.childForFieldName('value');
      if (value !== null) {
        if (this.isRequire(value)) continue;
        if (FUNCTION_VALUES.includes(value.type)) {
          if (name.type === 'identifier') {
            const index = this.push(text(this.source, name), 'function', value, undefined);
            this.setExport(index, flags);
          }
          continue;
        }
      }
      for (const bound of this.bindingNames(name)) {
        const index = this.push(bound, 'constant', declarator, undefined);
        this.setExport(index, flags);
      }
      // A constant's value is code where it is written.
      this.defs.delete(declarator.id);
    }
  }

  /** Names for top-level declarations. Use an object property's key for the
   * definition so the declaration can be found by its written key. Scope
   * collection records the local name the pattern binds. */
  private bindingNames(node: Node): string[] {
    switch (node.type) {
      case 'identifier':
        return [text(this.source, node)];
      case 'object_pattern':
        return children(node).flatMap((child) => {
          switch (child.type) {
            case 'shorthand_property_identifier_pattern':
              return [text(this.source, child)];
            case 'pair_pattern': {
              const key = child.childForFieldName('key');
              return key === null ? [] : [propertyName(this.source, key)];
            }
            case 'object_assignment_pattern': {
              const left = child.childForFieldName('left');
              return left === null ? [] : [text(this.source, left)];
            }
            default:
              return [];
          }
        });
      case 'array_pattern':
        return children(node)
          .filter((child) => child.type === 'identifier')
          .map((child) => text(this.source, child));
      default:
        return [];
    }
  }

  /** `require('./m')`. */
  private isRequire(value: Node): boolean {
    if (value.type !== 'call_expression') return false;
    const function_ = value.childForFieldName('function');
    if (function_ === null || function_.type !== 'identifier' || text(this.source, function_) !== 'require') return false;
    const args = value.childForFieldName('arguments');
    return args !== null && children(args)[0]?.type === 'string';
  }

  // ---------------------------------------------------------------- contents

  /** What decl `index` holds: its types, parameters, annotations and body. */
  private contents(index: number): Contents {
    const node = this.nodes[index]!;
    switch (this.out.decls[index]!.def.kind) {
      case 'function':
        return this.functionContents(index, node);
      case 'field': {
        const written = node.childForFieldName('type');
        const annotations = this.decorators(node);
        const value = node.childForFieldName('value');
        return {
          ...noContents(),
          ty: written === null ? undefined : this.ty(written),
          annotations,
          body: value === null ? undefined : this.expr(value, 'plain'),
        };
      }
      case 'constant': {
        const written = node.childForFieldName('type');
        return { ...noContents(), ty: written === null ? undefined : unasked(this.ty(written)) };
      }
      case 'type':
        return this.typeContents(node);
      default:
        return noContents();
    }
  }

  /** A class's, an interface's, an enum's, a type alias's or a namespace's
   * contents. */
  private typeContents(node: Node): Contents {
    const contents = noContents();
    const generics = node.childForFieldName('type_parameters');
    if (generics !== null) contents.bounds = this.genericBounds(generics);
    const at = line(node);
    const parts: IrNode[] = [];
    switch (node.type) {
      case 'class_declaration':
      case 'abstract_class_declaration':
      case 'class': {
        contents.annotations = this.decorators(node);
        for (const child of children(node)) {
          if (child.type === 'class_heritage') this.heritage(child, contents.bounds, parts);
        }
        const body = node.childForFieldName('body');
        if (body !== null) this.classBody(body, parts);
        break;
      }
      case 'interface_declaration': {
        for (const child of children(node)) {
          if (child.type === 'extends_type_clause') contents.bounds.push(...this.types(child));
        }
        const body = node.childForFieldName('body');
        if (body !== null) contents.ty = applied('{}', line(body), this.types(body));
        break;
      }
      case 'type_alias_declaration': {
        const value = node.childForFieldName('value');
        contents.ty = value === null ? undefined : this.ty(value);
        break;
      }
      case 'enum_declaration': {
        const body = node.childForFieldName('body');
        if (body !== null) parts.push(...this.enumValues(body));
        break;
      }
      default: {
        const body = node.childForFieldName('body');
        if (body !== null) {
          for (const statement of children(body)) this.lowerStatement(statement, parts);
        }
      }
    }
    contents.body = withChildren(newNode('block', at), parts);
    return contents;
  }

  /** A function's, a method's or a default export's contents. */
  private functionContents(index: number, node: Node): Contents {
    const contents = noContents();
    const method = this.out.decls[index]!.parent !== undefined;
    if (method && !hasChild(node, 'static')) {
      contents.params.push({ name: 'this', ty: undefined, receiver: true, passing: 'object', default: undefined });
    }
    const [params, written] = this.parameters(node);
    contents.params.push(...params);
    contents.annotations.push(...written);
    const returned = node.childForFieldName('return_type');
    contents.ty = returned === null ? undefined : this.ty(returned);
    const generics = node.childForFieldName('type_parameters');
    if (generics !== null) contents.bounds = this.genericBounds(generics);
    const body = node.childForFieldName('body');
    if (body !== null) {
      contents.body = body.type === 'statement_block' ? this.block(body) : this.expr(body, 'plain');
      contents.bindings = this.bindings(body);
    }
    return contents;
  }

  /** A function's parameters, each with its type and default, and the
   * decorators written on them. A parameter its constructor makes a field
   * leaves its type and default to the field. */
  private parameters(node: Node): [Param[], IrNode[]] {
    const params: Param[] = [];
    const written: IrNode[] = [];
    const single = node.childForFieldName('parameter');
    if (single !== null) params.push({ name: text(this.source, single), ty: undefined, receiver: false, passing: undefined, default: undefined });
    const parameters = node.childForFieldName('parameters');
    if (parameters === null) return [params, written];
    for (const parameter of children(parameters)) {
      if (parameter.type !== 'required_parameter' && parameter.type !== 'optional_parameter') continue;
      const pattern = parameter.childForFieldName('pattern') ?? parameter.childForFieldName('name');
      if (pattern === null) continue;
      let name: string;
      if (pattern.type === 'rest_pattern') {
        const inner = children(pattern)[0];
        name = inner === undefined ? '' : text(this.source, inner);
      } else name = text(this.source, pattern);
      const field = this.defs.has(parameter.id);
      const typeNode = parameter.childForFieldName('type');
      let type = typeNode === null ? undefined : this.ty(typeNode);
      let fallback: IrNode | undefined;
      if (field) type = type === undefined ? undefined : unasked(type);
      else {
        written.push(...this.decorators(parameter));
        const value = parameter.childForFieldName('value');
        fallback = value === null ? undefined : this.expr(value, 'plain');
      }
      params.push({ name, ty: type, receiver: false, passing: undefined, default: fallback });
    }
    return [params, written];
  }

  /** What a function binds its locals to: every declarator of a name in its
   * body outside the functions written in it, in the order written, with its
   * type and its value. */
  private bindings(body: Node): Binding[] {
    const declarators: Node[] = [];
    const stack = [body];
    for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
      if (current.type === 'variable_declarator') declarators.push(current);
      if (current.id !== body.id && isFunction(current.type)) continue;
      stack.push(...children(current).reverse());
    }
    const bindings: Binding[] = [];
    for (const declarator of declarators) {
      const name = declarator.childForFieldName('name');
      if (name === null || name.type !== 'identifier') continue;
      const typeNode = declarator.childForFieldName('type');
      const declared = typeNode === null ? undefined : unasked(this.ty(typeNode));
      const value = declarator.childForFieldName('value');
      bindings.push({
        name: text(this.source, name),
        declared,
        init: value === null ? undefined : { kind: 'value', value: this.expr(value, 'plain') },
      });
    }
    return bindings;
  }
}
