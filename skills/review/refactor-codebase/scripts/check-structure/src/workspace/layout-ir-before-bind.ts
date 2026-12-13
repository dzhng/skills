// TEMPORARY: the IR of a workspace's layout alone, its files and its package
// and module defs, written as binding writes them. It exists so discovery can
// be checked against the oracle before binding is ported; once `bind` emits the
// whole IR, this module is deleted.

import { readFileSync } from 'node:fs';
import type { Node } from '../../vendor/web-tree-sitter/tree-sitter.js';
import { type IrDef, type IrWorkspace, newDef, newFile, type DefKind } from '../ir/model.ts';
import type { NodeId, Tree } from '../model/tree.ts';
import type { Parsers } from '../parse/grammars.ts';
import { decodeLossy, lineCount } from '../util/text.ts';
import { TOOL } from '../name.ts';
import {
  attributesOf,
  built,
  CfgContext,
  featuresForFile,
  innerAttributesOf,
  marksTest,
  ofAttrs,
} from '../lang/rust/cfg.ts';
import { isTestModule } from '../lang/rust/discovery.ts';
import type { Configuration } from './configuration.ts';
import type { DiscoveredFile, WorkspaceLayout } from './layout.ts';

/** Which module of a file something is written in: `'file'`, the file's own,
 * or the index of one of its inline modules. */
export type Scope = 'file' | number;

export type InlineModule = { parent: Scope; name: string; test: boolean; line: number };

/** What of a lowered file the layout needs. */
export type LayoutOfFile = {
  path: string;
  module: NodeId;
  test: boolean;
  lines: number;
  inlineModules: InlineModule[];
};

/** Each discovered file's layout, read from its source. */
export function layoutOfFiles(layout: WorkspaceLayout, configuration: Configuration, parsers: Parsers): LayoutOfFile[] {
  return layout.files.map((file) => {
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(file.absPath);
    } catch {
      bytes = new Uint8Array();
    }
    return inlineModulesOf(file, decodeLossy(bytes), configuration, parsers);
  });
}

/** The modules a Rust file writes inline, as its lowering finds them. */
function inlineModulesOf(file: DiscoveredFile, source: string, configuration: Configuration, parsers: Parsers): LayoutOfFile {
  const out: LayoutOfFile = { path: file.relPath, module: file.moduleId, test: file.isTest, lines: lineCount(source), inlineModules: [] };
  const context = new CfgContext(configuration, featuresForFile(file.absPath, configuration));
  const tree = parsers.parse('rust', source);
  const line = (node: Node) => node.startPosition.row + 1;
  const children = (node: Node) =>
    node.namedChildren.filter(
      (child): child is Node =>
        child !== null &&
        !['line_comment', 'block_comment', 'attribute_item'].includes(child.type) &&
        built(ofAttrs(attributesOf(child, source), context)),
    );
  const marked = (node: Node, name: string | undefined) =>
    (name !== undefined && isTestModule(name)) || marksTest(attributesOf(node, source), context);
  type At = { scope: Scope; test: boolean };
  const items = (list: Node, at: At): void => {
    for (const child of children(list)) {
      const kind = child.type;
      if (kind === 'mod_item') module(child, at);
      else if (kind === 'foreign_mod_item') {
        const body = child.childForFieldName('body');
        if (body !== null) items(body, at);
      } else if (isDefKind(kind)) decl(child, at);
      else if (!['use_declaration', 'extern_crate_declaration', 'macro_definition', 'inner_attribute_item', 'empty_statement'].includes(kind)) {
        expr(child, at);
      }
    }
  };
  const module = (node: Node, at: At): void => {
    const list = node.childForFieldName('body');
    const nameNode = node.childForFieldName('name');
    if (list === null || nameNode === null) return;
    const inner = innerAttributesOf(list, source);
    if (!built(ofAttrs(inner, context))) return;
    const name = nameNode.text;
    const test = at.test || marked(node, name) || marksTest(inner, context);
    const index = out.inlineModules.length;
    out.inlineModules.push({ parent: at.scope, name, test, line: line(node) });
    items(list, { scope: index, test });
  };
  const decl = (node: Node, at: At): void => {
    if (node.childForFieldName('name') === null && node.type !== 'impl_item') return;
    const inner = { scope: at.scope, test: at.test || marked(node, undefined) };
    for (const child of children(node)) {
      if (child.type === 'declaration_list' || child.type === 'enum_variant_list') items(child, inner);
      else expr(child, inner);
    }
  };
  const expr = (node: Node, at: At): void => {
    if (node.type === 'macro_invocation') return;
    for (const child of children(node)) {
      if (node.type === 'block' || node.type === 'unsafe_block') {
        if (child.type === 'mod_item') {
          module(child, at);
          continue;
        }
        if (isDefKind(child.type)) {
          decl(child, at);
          continue;
        }
      }
      expr(child, at);
    }
  };
  try {
    const root = tree.rootNode;
    const inner = innerAttributesOf(root, source);
    if (!built(ofAttrs(inner, context))) return out;
    if (marksTest(inner, context)) out.test = true;
    items(root, { scope: 'file', test: out.test });
  } finally {
    tree.delete();
  }
  return out;
}

const DEF_KINDS = new Set([
  'struct_item',
  'union_item',
  'enum_item',
  'trait_item',
  'type_item',
  'associated_type',
  'impl_item',
  'function_item',
  'function_signature_item',
  'const_item',
  'static_item',
  'enum_variant',
  'field_declaration',
]);

function isDefKind(kind: string): boolean {
  return DEF_KINDS.has(kind);
}

/** The IR binding writes of `layout`'s files and its packages and modules. */
export function layoutIrBeforeBind(layout: WorkspaceLayout, files: readonly LayoutOfFile[]): IrWorkspace {
  const tree = layout.tree;
  const discovered = new Map(layout.files.map((file, index) => [file.relPath, index]));
  const contexts = files.map((file) => {
    const found = discovered.get(file.path);
    const entry = found === undefined ? undefined : layout.files[found]!;
    const module = entry?.moduleId ?? file.module;
    const test = entry === undefined ? file.test : entry.isTest || file.test;
    const scopes = new Map<Scope, NodeId>([['file', module]]);
    addInlineModules(tree, file, module, scopes);
    return { module, test, bench: layout.benchmarks.has(file.path), scopes };
  });
  // A module all of whose files are test code is test code.
  const allTest = new Map<NodeId, boolean>();
  for (const context of contexts) allTest.set(context.module, (allTest.get(context.module) ?? true) && context.test);
  for (const [module, test] of allTest) if (test && tree.node(module).kind === 'module') tree.node(module).test = true;

  const symbols = new Set<string>();
  const moduleSymbols = new Map<NodeId, string>();
  for (const id of tree.ids()) {
    if (id === tree.root()) continue;
    const symbol = tree.display(id);
    let unique = symbol;
    for (let count = 2; symbols.has(unique); count++) unique = `${symbol}#${count}`;
    symbols.add(unique);
    moduleSymbols.set(id, unique);
  }
  const moduleSymbol = (id: NodeId) => moduleSymbols.get(id) ?? tree.display(id);

  const placed = new Map<NodeId, { file: string; line: number }>();
  const ir: IrWorkspace = { version: 0, producer: TOOL, files: [], defs: [] };
  files.forEach((file, index) => {
    const context = contexts[index]!;
    file.inlineModules.forEach((_, at) => {
      const module = context.scopes.get(at)!;
      const place = placed.get(module) ?? { file: file.path, line: 0 };
      place.line = file.inlineModules[at]!.line;
      placed.set(module, place);
    });
    const out = newFile(file.path, file.lines, moduleSymbol(context.module));
    out.test = context.test;
    out.bench = context.bench;
    ir.files.push(out);
  });
  for (const id of tree.ids()) {
    if (id === tree.root()) continue;
    const node = tree.node(id);
    const kind: DefKind = node.kind === 'package' ? 'package' : 'module';
    const def: IrDef = newDef(moduleSymbol(id), kind, node.name);
    const owner = node.parent ?? tree.root();
    def.inside = owner === tree.root() ? undefined : moduleSymbol(owner);
    def.test = node.test;
    if (kind === 'package') def.language = node.language;
    const place = placed.get(id);
    if (place !== undefined) {
      def.file = place.file;
      def.line = place.line;
    }
    ir.defs.push(def);
  }
  return ir;
}

/** Put a file's inline modules under their parents. One whose parent is
 * missing goes under the file's module. */
function addInlineModules(tree: Tree, file: LayoutOfFile, module: NodeId, scopes: Map<Scope, NodeId>): void {
  let pending = file.inlineModules.map((_, index) => index);
  for (;;) {
    const remaining: number[] = [];
    let progressed = false;
    for (const index of pending) {
      const inline = file.inlineModules[index]!;
      const parent = scopes.get(inline.parent);
      if (parent === undefined) {
        remaining.push(index);
        continue;
      }
      progressed = true;
      scopes.set(index, addInline(tree, parent, inline.name, inline.test || file.test));
    }
    if (remaining.length === 0) break;
    if (!progressed) {
      for (const index of remaining) {
        const inline = file.inlineModules[index]!;
        scopes.set(index, addInline(tree, module, inline.name, inline.test || file.test));
      }
      break;
    }
    pending = remaining;
  }
}

/** A child module of `parent`, test code when it is new and `test` says so or
 * its name does. */
function addInline(tree: Tree, parent: NodeId, name: string, test: boolean): NodeId {
  const existed = tree.findChildByName(parent, name) !== undefined;
  const node = tree.child(parent, 'module', name);
  if (!existed && (test || isTestModule(name))) tree.node(node).test = true;
  return node;
}
