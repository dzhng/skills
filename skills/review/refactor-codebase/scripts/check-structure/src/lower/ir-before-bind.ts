// TEMPORARY: the IR of a workspace as lowering leaves it, before binding: its
// files with their bodies, its package and module defs placed as binding
// places them, and each lowered def with its bare name and no symbol. It
// exists so discovery and lowering can be checked against the oracle before
// binding is ported; once `bind` emits the IR, this module is deleted.

import { type DefKind, type IrDef, type IrNode, type IrWorkspace, newDef, newFile, newNode, withChildren } from '../ir/model.ts';
import { isTestModule } from '../lang/rust/discovery.ts';
import type { NodeId, Tree } from '../model/tree.ts';
import { TOOL } from '../name.ts';
import type { WorkspaceLayout } from '../workspace/layout.ts';
import type { Lowered, Scope } from './lowered.ts';

/** The IR of `layout` and its lowered `files`, before binding. */
export function irBeforeBind(layout: WorkspaceLayout, files: readonly Lowered[]): IrWorkspace {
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

  const placed = new Map<NodeId, { file: string; line: number; bodies: IrNode[] }>();
  const ir: IrWorkspace = { version: 0, producer: TOOL, files: [], defs: [] };
  files.forEach((file, index) => {
    const context = contexts[index]!;
    const scopeOf = (scope: Scope) => context.scopes.get(scope) ?? context.module;
    let body: IrNode | undefined;
    for (const [scope, node] of file.bodies) {
      if (scope === 'file') {
        body = node;
        continue;
      }
      const module = scopeOf(scope);
      const place = placed.get(module) ?? { file: file.path, line: node.line, bodies: [] };
      place.bodies.push(node);
      placed.set(module, place);
    }
    file.inlineModules.forEach((inline, at) => {
      const module = scopeOf(at);
      const place = placed.get(module) ?? { file: file.path, line: inline.line, bodies: [] };
      place.line = inline.line;
      placed.set(module, place);
    });
    const out = newFile(file.path, file.lines, moduleSymbol(context.module));
    out.test = context.test;
    out.bench = context.bench;
    out.body = body;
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
      def.body =
        place.bodies.length <= 1 ? place.bodies[0] : withChildren(newNode('block', place.line), place.bodies);
    }
    ir.defs.push(def);
  }
  // Each lowered def, as lowering writes it: the name bare and nothing bound.
  for (const file of files) for (const decl of file.decls) ir.defs.push(decl.def);
  return ir;
}

/** Put a file's inline modules under their parents. One whose parent is
 * missing goes under the file's module. */
function addInlineModules(tree: Tree, file: Lowered, module: NodeId, scopes: Map<Scope, NodeId>): void {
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
