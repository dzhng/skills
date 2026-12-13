// Binding: every file's lowering, made into the workspace's IR. The defs of
// all files are entered in one table; imports and re-exports are followed to
// the defs they name; each `impl` block is placed under its type; and each node
// and type a lowering asks about gets the symbol of what it names, or none
// when nothing answers.
//
// What a name stands for is looked up as the language reads it: through the
// module it is written in, what that module declares and imports, and, for a
// method or a field, the type of what it is reached through. That type comes
// from the function's parameters and locals, each typed by what it is declared
// as or bound to. Only what this finds is written: a name it cannot place
// keeps no symbol.

import type { IrWorkspace } from '../ir/model.ts';
import type { Lowered, Scope } from '../lower/lowered.ts';
import type { NodeId, Tree } from '../model/tree.ts';
import type { Frontend, WorkspaceLayout } from '../workspace/layout.ts';
import { Binder, namesOf, scopeOf } from './binder.ts';
import { bindFile, emit, nameSymbols } from './emit.ts';
import { resolveImports } from './scope.ts';
import { bindTypes, writtenIn } from './types.ts';

/** The IR of the workspace `layout` discovered, whose files are `files`. */
export function bind(layout: WorkspaceLayout, files: Lowered[], frontends: readonly Frontend[]): IrWorkspace {
  const binder = new Binder(layout);
  addFiles(binder, files);
  markTestOnlyModules(binder);
  addModules(binder);
  addDeclarations(binder, files);
  resolveImports(binder, files, frontends);
  bindTypes(binder, files);
  nameSymbols(binder, files);
  files.forEach((file, index) => bindFile(binder, index, file));
  return emit(binder, files);
}

/** Register every file and its inline modules, and take the tree they make. */
function addFiles(binder: Binder, files: readonly Lowered[]): void {
  const { layout } = binder;
  const discovered = new Map(layout.files.map((file, index) => [file.relPath, index]));
  for (const file of files) {
    const found = discovered.get(file.path);
    const entry = found === undefined ? undefined : layout.files[found]!;
    const module = entry?.moduleId ?? file.module;
    const test = entry === undefined ? file.test : entry.isTest || file.test;
    const scopes = new Map<Scope, NodeId>([['file', module]]);
    addInlineModules(layout.tree, file, module, scopes);
    binder.files.push({
      module,
      language: file.language,
      test,
      bench: layout.benchmarks.has(file.path),
      discovered: found,
      scopes,
      decls: [],
    });
  }
  // Names are looked up in the tree the inline modules are part of.
  binder.tree = layout.tree.clone();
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

/** A module all of whose files are test code is test code. */
function markTestOnlyModules(binder: Binder): void {
  const modules = new Map<NodeId, boolean>();
  for (const context of binder.files) modules.set(context.module, (modules.get(context.module) ?? true) && context.test);
  for (const [module, allTest] of modules) {
    if (allTest && binder.tree.node(module).kind === 'module') binder.tree.node(module).test = true;
  }
}

/** An entry for each package and module, in the tree's order, each declared in
 * the module above it. */
function addModules(binder: Binder): void {
  const { tree } = binder;
  const root = tree.root();
  for (const id of tree.ids()) {
    if (id === root) continue;
    const node = tree.node(id);
    if (node.kind === 'workspace') continue;
    const entry = binder.entries.length;
    binder.entries.push({
      name: node.name,
      owner: node.parent ?? root,
      module: id,
      kind: node.kind,
      parent: undefined,
      decl: undefined,
      symbol: '',
    });
    binder.moduleEntries.set(id, entry);
  }
  for (const [module, entry] of binder.moduleEntries) {
    const parent = tree.parent(module);
    if (parent === undefined) continue;
    const name = tree.node(module).name;
    for (const names of [namesOf(binder.moduleDecls, parent), namesOf(binder.localExports, parent)]) {
      if (!names.has(name)) names.set(name, entry);
    }
  }
}

/** An entry for each declaration of every file, and the names each module
 * declares and exports. */
function addDeclarations(binder: Binder, files: readonly Lowered[]): void {
  files.forEach((file, index) => {
    const module = binder.files[index]!.module;
    file.decls.forEach((decl, at) => {
      const owner = scopeOf(binder, index, decl.scope);
      const entry = binder.entries.length;
      // An `impl` block is named by the type it is for.
      const name =
        decl.def.kind === 'impl'
          ? ((decl.def.ty === undefined ? undefined : writtenIn(binder, index, decl.def.ty))?.path.at(-1) ?? '')
          : decl.name;
      binder.entries.push({ name, owner, module: undefined, kind: decl.def.kind, parent: undefined, decl: [index, at], symbol: '' });
      binder.files[index]!.decls.push(entry);
      if (decl.def.kind === 'module' || decl.def.kind === 'impl' || decl.parent !== undefined) return;
      namesOf(binder.moduleDecls, owner).set(decl.name, entry);
      if (decl.def.exported) namesOf(binder.localExports, owner).set(decl.name, entry);
      if (decl.defaultExport) binder.moduleDefault.set(owner, entry);
    });
    for (const [local, exported] of file.exportAliases) {
      const entry = binder.moduleDecls.get(module)?.get(local);
      if (entry !== undefined) namesOf(binder.localExports, module).set(exported, entry);
    }
  });
  binder.moduleExports = new Map([...binder.localExports].map(([module, names]) => [module, new Map(names)]));
}

/** A child module of `parent`, test code when it is new and `test` says so or
 * its name does. */
function addInline(tree: Tree, parent: NodeId, name: string, test: boolean): NodeId {
  const existed = tree.findChildByName(parent, name) !== undefined;
  const node = tree.child(parent, 'module', name);
  if (!existed && (test || isTestModule(name))) tree.node(node).test = true;
  return node;
}

function isTestModule(name: string): boolean {
  return name === 'tests' || name === 'test' || name.endsWith('_tests') || name.startsWith('test_');
}
