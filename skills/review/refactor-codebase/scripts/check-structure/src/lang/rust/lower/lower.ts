// Rust's lowering: one file's syntax to the defs it writes, each with its IR,
// and its inline modules, its imports, and what each def binds its locals to,
// with no name bound.
//
// The file is walked once, from its items down. Each item is a def; what is
// written in it and in no item inside it is its body. Which nodes ask to be
// bound follows how Rust names a def: every path, type, field and struct
// literal written where code, a type or a pattern goes, and an identifier read
// as a value that no parameter or pattern of the def it is in binds.
//
// A macro's arguments are read as code when they parse as such, at the lines
// they are written on. What `#[cfg(..)]` leaves out of the build is left out
// here.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import {
  type IrNode,
  type IrType,
  type Param,
  type Passing,
  formed,
  namedNode,
  newDef,
  newNode,
  newType,
  withChildren,
} from '../../../ir/model.ts';
import { ASK, type Decl, type ImportKind, type Lowered, newLowered, type Scope, unasked } from '../../../lower/lowered.ts';
import { type Parsers, SourceText } from '../../../parse/grammars.ts';
import { allChildren, namedChildren } from '../../../parse/node.ts';
import { lineCount, rustTrim } from '../../../util/text.ts';
import type { Configuration } from '../../../workspace/configuration.ts';
import type { DiscoveredFile } from '../../../workspace/layout.ts';
import { attributesOf, built, CfgContext, featuresForFile, innerAttributesOf, marksTest, ofAttrs, parseAttr } from '../cfg.ts';
import { isTestModule } from '../discovery.ts';
import { LocalReader } from './locals.ts';
import { defKind } from './syntax.ts';

/** `file`, whose text is `source`, lowered. */
export function lower(file: DiscoveredFile, source: string, configuration: Configuration, parsers: Parsers): Lowered {
  const features = featuresForFile(file.absPath, configuration);
  const lowered = newLowered(file.relPath, file.moduleId, 'rust', file.isTest, lineCount(source));
  const text = new SourceText(source);
  const lowerer = new Lowerer(text, new CfgContext(configuration, features), lowered, parsers);
  const tree = parsers.parse('rust', text);
  try {
    lowerer.file(tree.rootNode);
  } finally {
    tree.delete();
  }
  return lowerer.out;
}

/** Where the code being lowered is written. */
type At = {
  scope: Scope;
  /** It is test code. */
  test: boolean;
};

class Lowerer extends LocalReader {
  readonly out: Lowered;
  at: At = { scope: 'file', test: false };

  constructor(source: SourceText, context: CfgContext, out: Lowered, parsers: Parsers) {
    super(source, context, parsers);
    this.out = out;
  }

  /** Whether `node` is test code by its own attributes or, for a module, its
   * name. */
  markedTest(node: Node, name: string | undefined): boolean {
    const attributes = attributesOf(node, this.source);
    return (name !== undefined && isTestModule(name)) || marksTest(attributes, this.context);
  }

  file(root: Node): void {
    const inner = innerAttributesOf(root, this.source);
    if (!built(ofAttrs(inner, this.context))) return;
    if (marksTest(inner, this.context)) {
      this.out.test = true;
      this.at.test = true;
    }
    const body: IrNode[] = [];
    this.items(root, undefined, body);
    if (body.length > 0) this.out.bodies.push(['file', withChildren(newNode('block', 1), body)]);
  }

  /** The items of a file, a module, a block of declarations or a trait, each a
   * def under `parent`, and what is written among them outside any into
   * `body`. */
  items(list: Node, parent: number | undefined, body: IrNode[]): void {
    for (const child of this.children(list)) {
      const kind = child.type;
      if (kind === 'mod_item') this.module(child);
      else if (kind === 'use_declaration') this.import(child);
      else if (kind === 'foreign_mod_item') {
        const inner = child.childForFieldName('body');
        if (inner !== null) this.items(inner, undefined, body);
      } else if (
        kind === 'extern_crate_declaration' ||
        kind === 'macro_definition' ||
        kind === 'inner_attribute_item' ||
        kind === 'empty_statement'
      ) {
        // Nothing of these is a def or code.
      } else if (defKind(kind) !== undefined) {
        this.decl(child, parent);
      } else {
        body.push(this.expr(child));
      }
    }
  }

  /** An inline module and what is written in it. `mod foo;` is discovered
   * from the files instead. */
  module(node: Node): void {
    const list = node.childForFieldName('body');
    const nameNode = node.childForFieldName('name');
    if (list === null || nameNode === null) return;
    const inner = innerAttributesOf(list, this.source);
    if (!built(ofAttrs(inner, this.context))) return;
    const name = this.text(nameNode);
    const test = this.at.test || this.markedTest(node, name) || marksTest(inner, this.context);
    const index = this.out.inlineModules.length;
    this.out.inlineModules.push({ parent: this.at.scope, name, test, line: this.line(node) });
    const saved = this.at;
    this.at = { scope: index, test };
    const body: IrNode[] = [];
    this.items(list, undefined, body);
    this.at = saved;
    if (body.length > 0) this.out.bodies.push([index, withChildren(newNode('block', this.line(list)), body)]);
  }

  /** The def `node` writes, under `parent`: its index among the file's. */
  decl(node: Node, parent: number | undefined): number | undefined {
    const kind = defKind(node.type);
    if (kind === undefined) return undefined;
    const nameNode = node.childForFieldName('name');
    let name: string;
    if (nameNode !== null) name = this.text(nameNode);
    else if (kind === 'impl') name = '';
    else return undefined;
    const test = this.at.test || this.markedTest(node, undefined);
    const def = newDef('', kind, name);
    def.file = this.out.path;
    def.line = this.line(node);
    def.test = test;
    def.exported = kind === 'variant' || hasVisibility(node);
    def.annotations = this.annotations(node);
    const index = this.out.decls.length;
    this.out.decls.push(newDecl(this.at.scope, parent, name, def));
    const saved = this.at;
    this.at = { ...this.at, test };
    // An `impl` block holds no code of its own: what its header names is named
    // by the code around it.
    let savedLocals: Set<string> | undefined;
    if (kind !== 'impl') {
      const [locals, bindings] = this.scanLocals(node);
      this.out.decls[index]!.bindings = bindings;
      savedLocals = this.locals;
      this.locals = locals;
    }
    this.fill(node, index, parent);
    if (savedLocals !== undefined) this.locals = savedLocals;
    this.at = saved;
    return index;
  }

  /** What each kind of def says beyond its name. */
  private fill(node: Node, index: number, parent: number | undefined): void {
    this.out.decls[index]!.def.bounds = this.bounds(node);
    switch (node.type) {
      case 'function_item':
      case 'function_signature_item': {
        const params = this.params(node);
        const returnType = node.childForFieldName('return_type');
        const returned = returnType === null ? undefined : this.ty(returnType);
        const bodyNode = node.childForFieldName('body');
        const body = bodyNode === null ? undefined : this.expr(bodyNode);
        const decl = this.out.decls[index]!;
        decl.def.params = params;
        decl.def.ty = returned;
        decl.def.body = body;
        this.implementsOf(index, parent);
        break;
      }
      case 'struct_item':
      case 'union_item': {
        const body = node.childForFieldName('body');
        if (body !== null) this.fields(body, index);
        break;
      }
      case 'enum_item': {
        const list = node.childForFieldName('body');
        if (list !== null) {
          for (const variant of this.children(list)) {
            if (variant.type === 'enum_variant') this.decl(variant, index);
          }
        }
        break;
      }
      case 'enum_variant': {
        const body = node.childForFieldName('body');
        if (body !== null) this.fields(body, index);
        const valueNode = node.childForFieldName('value');
        const value = valueNode === null ? undefined : this.expr(valueNode);
        this.out.decls[index]!.def.body = value;
        break;
      }
      case 'trait_item':
        this.declarations(node, index);
        break;
      case 'impl_item': {
        const typeNode = node.childForFieldName('type');
        const target = typeNode === null ? undefined : this.ty(typeNode);
        const traitNode = node.childForFieldName('trait');
        const implemented = traitNode === null ? undefined : this.ty(traitNode);
        const decl = this.out.decls[index]!;
        decl.traitImpl = implemented !== undefined;
        decl.def.ty = target;
        decl.def.implements = implemented;
        this.declarations(node, index);
        break;
      }
      case 'type_item':
      case 'associated_type':
      case 'const_item':
      case 'static_item':
      case 'field_declaration': {
        const typeNode = node.childForFieldName('type');
        const written = typeNode === null ? undefined : this.ty(typeNode);
        const valueNode = node.childForFieldName('value');
        const value = valueNode === null ? undefined : this.expr(valueNode);
        const decl = this.out.decls[index]!;
        decl.def.ty = written;
        decl.def.body = value;
        this.implementsOf(index, parent);
        break;
      }
    }
  }

  /** A def of an `impl` block of a trait is written to satisfy the trait. Its
   * own copy names nothing: the block's names it once. */
  private implementsOf(index: number, parent: number | undefined): void {
    if (parent === undefined) return;
    const block = this.out.decls[parent]!;
    if (!block.traitImpl) return;
    const implemented = block.def.implements === undefined ? undefined : unasked(structuredClone(block.def.implements));
    const decl = this.out.decls[index]!;
    decl.traitImpl = true;
    decl.def.implements = implemented;
  }

  /** The items of a trait or an `impl` block, and what is written among them
   * outside any, as the def's body. */
  private declarations(node: Node, index: number): void {
    const list = node.childForFieldName('body');
    if (list === null) return;
    const body: IrNode[] = [];
    this.items(list, index, body);
    if (body.length > 0) this.out.decls[index]!.def.body = withChildren(newNode('block', this.line(list)), body);
  }

  /** The fields of a struct, a union or a variant. */
  private fields(body: Node, owner: number): void {
    if (body.type === 'field_declaration_list') {
      for (const field of this.children(body)) {
        if (field.type === 'field_declaration') this.decl(field, owner);
      }
    } else if (body.type === 'ordered_field_declaration_list') {
      this.tupleFields(body, owner);
    }
  }

  /** The fields of a tuple struct or variant: the types of an ordered list,
   * each named by its place, with visibility between them. */
  private tupleFields(list: Node, owner: number): void {
    let index = 0;
    let exported = false;
    for (const child of namedChildren(list)) {
      const kind = child.type;
      if (kind === 'attribute_item' || kind === 'line_comment' || kind === 'block_comment') continue;
      if (kind === 'visibility_modifier') {
        exported = true;
        continue;
      }
      const def = newDef('', 'field', String(index));
      def.file = this.out.path;
      def.line = this.line(child);
      def.test = this.at.test;
      def.exported = exported;
      def.ty = this.ty(child);
      this.out.decls.push(newDecl(this.at.scope, owner, String(index), def));
      index += 1;
      exported = false;
    }
  }

  /** A function's parameters, its receiver first. */
  private params(node: Node): Param[] {
    const parameters = node.childForFieldName('parameters');
    if (parameters === null) return [];
    const params: Param[] = [];
    for (const child of namedChildren(parameters)) {
      if (child.type === 'self_parameter') {
        const self = this.selfType(child);
        params.push({ name: 'self', ty: self, receiver: true, passing: selfPassing(self), default: undefined });
      } else if (child.type === 'parameter') {
        const pattern = child.childForFieldName('pattern');
        const name = pattern === null ? '' : this.patternName(pattern);
        const typeNode = child.childForFieldName('type');
        const written = typeNode === null ? undefined : this.ty(typeNode);
        params.push({
          name,
          ty: written,
          receiver: name === 'self',
          passing: name === 'self' ? selfPassing(written) : undefined,
          default: undefined,
        });
      }
    }
    return params;
  }

  /** `&self` as `&Self`, `&'a mut self` as `&mut 'a Self`, `self` as `Self`. */
  private selfType(node: Node): IrType {
    const line = this.line(node);
    const children = allChildren(node);
    const reference = children.some((child) => child.type === '&');
    const mutable = children.some((child) => child.type === 'mutable_specifier');
    const self = newType('Self', line);
    if (!reference) return self;
    const written = formed(newType(mutable ? '&mut' : '&', line), mutable ? 'mutable_reference' : 'reference');
    for (const lifetime of children.filter((child) => child.type === 'lifetime')) {
      written.args.push(formed(newType(this.text(lifetime), line), 'lifetime'));
    }
    written.args.push(self);
    return written;
  }

  /** The attributes written on `node`, each a node: `#[tokio::test]` is a
   * `name`, `#[serde(rename = "id")]` a `call` of its path with each of its
   * arguments as written. A visibility with a path is one too. */
  private annotations(node: Node): IrNode[] {
    const annotations: IrNode[] = [];
    for (let current = node.previousNamedSibling; current !== null; current = current.previousNamedSibling) {
      const kind = current.type;
      if (kind === 'attribute_item') {
        const attribute = current.namedChild(0);
        if (attribute !== null) annotations.push(this.attribute(attribute));
      } else if (kind !== 'line_comment' && kind !== 'block_comment') {
        break;
      }
    }
    annotations.reverse();
    const visibility = namedChildren(node).find((child) => child.type === 'visibility_modifier');
    if (visibility !== undefined) {
      const paths = namedChildren(visibility)
        .filter((child) => child.type === 'scoped_identifier')
        .map((path) => this.pathName(path, true));
      if (paths.length > 0) annotations.push(withChildren(namedNode('other', this.line(visibility), 'pub'), paths));
    }
    return annotations;
  }

  private attribute(attribute: Node): IrNode {
    const line = this.line(attribute);
    const path = attribute.namedChild(0);
    const callee = namedNode('name', line, path === null ? '' : this.text(path));
    if (path !== null && path.type === 'scoped_identifier') callee.symbol = ASK;
    const parsed = parseAttr(this.text(attribute));
    if (parsed === undefined) return callee;
    if (parsed.args !== undefined) {
      const args = parsed.args
        .split(',')
        .map(rustTrim)
        .filter((argument) => argument !== '')
        .map((argument) => namedNode('other', line, argument));
      return withChildren(newNode('call', line), [callee, ...args]);
    }
    if (parsed.value !== undefined) {
      return withChildren(namedNode('other', line, '='), [callee, namedNode('lit', line, parsed.value)]);
    }
    return callee;
  }

  // ---------------------------------------------------------------- imports

  import(node: Node): void {
    if (this.dry || this.inMacro) return;
    const argument = node.childForFieldName('argument');
    if (argument === null) return;
    this.flattenUse(argument, [], hasVisibility(node));
  }

  private flattenUse(clause: Node, prefix: string[], reexport: boolean): void {
    switch (clause.type) {
      case 'use_list':
        for (const child of namedChildren(clause)) this.flattenUse(child, [...prefix], reexport);
        break;
      case 'scoped_use_list': {
        const path = prefix;
        const node = clause.childForFieldName('path');
        if (node !== null) path.push(...this.exprPath(node));
        const list = clause.childForFieldName('list');
        if (list !== null) this.flattenUse(list, path, reexport);
        break;
      }
      case 'use_as_clause': {
        const node = clause.childForFieldName('path');
        const aliasNode = clause.childForFieldName('alias');
        if (node === null || aliasNode === null) return;
        const path = [...prefix, ...this.exprPath(node)];
        const alias = this.text(aliasNode);
        const leaf = path.at(-1) ?? '';
        let kind: ImportKind;
        if (leaf === 'self') {
          path.pop();
          kind = { kind: 'namespace', alias };
        } else {
          kind = { kind: 'named', name: leaf, alias };
        }
        this.pushImport(path, kind, reexport);
        break;
      }
      case 'use_wildcard': {
        const path = prefix;
        const node = clause.namedChild(0);
        if (node !== null) path.push(...this.exprPath(node));
        this.pushImport(path, { kind: 'glob' }, reexport);
        break;
      }
      case 'identifier':
      case 'self':
      case 'super':
      case 'crate':
      case 'scoped_identifier':
      case 'scoped_type_identifier': {
        const path = [...prefix, ...this.exprPath(clause)];
        const leaf = path.at(-1) ?? '';
        let alias: string;
        if (leaf === 'self') {
          path.pop();
          alias = path.at(-1) ?? '';
        } else {
          alias = leaf;
        }
        this.pushImport(path, { kind: 'namespace', alias }, reexport);
        break;
      }
    }
  }

  private pushImport(path: string[], kind: ImportKind, reexport: boolean): void {
    if (path.length === 0) return;
    this.out.imports.push({ scope: this.at.scope, path, specifier: undefined, kind, reexport });
  }
}

function newDecl(scope: Scope, parent: number | undefined, name: string, def: Decl['def']): Decl {
  return {
    scope,
    parent,
    name,
    defaultExport: false,
    packageVisible: false,
    traitImpl: false,
    def,
    bindings: [],
    supertypes: [],
  };
}

/** Whether `node` is written with a visibility: `pub`, `pub(crate)`. */
function hasVisibility(node: Node): boolean {
  return namedChildren(node).some((child) => child.type === 'visibility_modifier');
}

function selfPassing(written: IrType | undefined): Passing {
  switch (written?.form) {
    case 'reference':
      return 'shared_borrow';
    case 'mutable_reference':
      return 'mutable_borrow';
    default:
      return 'owned';
  }
}
