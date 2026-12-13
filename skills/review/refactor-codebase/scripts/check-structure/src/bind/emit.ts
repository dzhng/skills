// The last pass: a symbol for every def, the symbol of what each node and type
// that asks names, and the workspace's IR.
//
// A def's symbol is its module's path and its name there, so it reads as what
// it is: `check_structure::lint::Finding::message`. A name no def of the
// workspace answers is written as the path its file imports it by, when that
// is a path at all, so a reader can match what lies outside the workspace,
// such as the clock: `std::thread::sleep`.

import {
  type IrDef,
  type IrFile,
  type IrNode,
  type IrType,
  type IrWorkspace,
  newDef,
  newFile,
  newNode,
  nodeName,
  type Symbol,
  VERSION,
  withChildren,
} from '../ir/model.ts';
import { ASK, asks, type Import, type InlineModule, type Lowered, type Scope } from '../lower/lowered.ts';
import type { Language } from '../model/language.ts';
import type { NodeId } from '../model/tree.ts';
import { TOOL } from '../name.ts';
import { type Binder, scopeOf } from './binder.ts';
import { type Env, localEnv, memberRef, pathRef, Reader, type Recv } from './env.ts';
import { writtenIn } from './types.ts';

/** Where the code being bound is written. */
interface Site {
  module: NodeId;
  env: Env;
  scope: Scope;
  reader: Reader;
  imports: readonly Import[];
  inlineModules: readonly InlineModule[];
}

/** A symbol for every def: modules first, then each file's declarations in
 * order, each made unique by a `#2`, `#3` when it would not be. */
export function nameSymbols(binder: Binder, files: readonly Lowered[]): void {
  binder.entries.forEach((entry, at) => {
    const symbol = symbolFor(binder, at, files);
    let unique = symbol;
    let count = 1;
    while (binder.symbols.has(unique)) {
      count++;
      unique = `${symbol}#${count}`;
    }
    binder.symbols.add(unique);
    entry.symbol = unique;
  });
}

function symbolFor(binder: Binder, entry: number, files: readonly Lowered[]): string {
  const found = binder.entries[entry]!;
  if (found.module !== undefined) return binder.tree.display(found.module);
  const module = moduleSymbol(binder, found.owner);
  if (found.decl === undefined) return `${module}::${found.name}`;
  const [file, at] = found.decl;
  const decl = files[file]!.decls[at]!;
  if (decl.def.kind === 'impl') {
    const ty = writtenText(binder, file, decl.def.ty);
    const trait = writtenText(binder, file, decl.def.implements);
    return trait !== undefined ? `${module}::impl ${trait} for ${ty ?? ''}` : `${module}::impl ${ty ?? ''}`;
  }
  const writtenInto = decl.parent === undefined ? undefined : binder.files[file]!.decls[decl.parent]!;
  if (writtenInto !== undefined) {
    const parent = binder.entries[writtenInto]!;
    // A field of a variant is named under it: `Kind::Ready::0`.
    if (parent.kind === 'variant') return `${parent.symbol}::${decl.name}`;
    // What an `impl` block for no type of the workspace holds is named under
    // the block.
    if (parent.kind === 'impl' && found.parent === undefined) return `${parent.symbol}::${decl.name}`;
  }
  return `${module}::${found.name}`;
}

/** The last segment a declared type is written with. */
function writtenText(binder: Binder, file: number, ty: IrType | undefined): string | undefined {
  return ty === undefined ? undefined : writtenIn(binder, file, ty)?.path.at(-1);
}

/** The symbol of a package or a module; `.` for the workspace. */
function moduleSymbol(binder: Binder, module: NodeId): string {
  const entry = binder.moduleEntries.get(module);
  return entry === undefined ? binder.tree.display(module) : binder.entries[entry]!.symbol;
}

/** The symbol of every node and type in file `index` that asks for one. */
export function bindFile(binder: Binder, index: number, file: Lowered): void {
  const { language, imports, inlineModules, decls, bodies } = file;
  const reader = new Reader(language, imports);
  const envs = decls.map((decl, at) =>
    decl.def.kind === 'impl' ? (new Map() as Env) : localEnv(binder, index, decl, binder.files[index]!.decls[at]!, reader),
  );
  decls.forEach((decl, at) => {
    const site: Site = { module: scopeOf(binder, index, decl.scope), env: envs[at]!, scope: decl.scope, reader, imports, inlineModules };
    const def = decl.def;
    const types: IrType[] = [];
    if (def.ty !== undefined) types.push(def.ty);
    if (def.implements !== undefined) types.push(def.implements);
    for (const param of def.params) if (param.ty !== undefined) types.push(param.ty);
    types.push(...def.bounds);
    for (const ty of types) bindType(binder, site, ty);
    const nodes: IrNode[] = [...def.annotations];
    for (const param of def.params) if (param.default !== undefined) nodes.push(param.default);
    if (def.body !== undefined) nodes.push(def.body);
    for (const node of nodes) bindNode(binder, site, node, false, undefined);
  });
  const empty: Env = new Map();
  for (const [scope, body] of bodies) {
    const site: Site = { module: scopeOf(binder, index, scope), env: empty, scope, reader, imports, inlineModules };
    bindNode(binder, site, body, false, undefined);
  }
}

function bindType(binder: Binder, site: Site, ty: IrType): void {
  if (asks(ty.symbol)) ty.symbol = pathSymbol(binder, site, site.reader.segments(ty.name));
  switch (ty.symbol) {
    case 'std::option::Option':
    case 'core::option::Option':
    case 'typing.Optional':
      ty.form = 'optional';
      break;
    case 'typing.Union':
      ty.form = 'union';
      break;
    case 'typing.Tuple':
      ty.form = 'tuple';
      break;
  }
  for (const arg of ty.args) bindType(binder, site, arg);
}

/** Bind `node` and what is inside it. `callee`: it is what a call calls;
 * `made`: the name of the struct literal it is a field of. */
function bindNode(binder: Binder, site: Site, node: IrNode, callee: boolean, made: string | undefined): void {
  if (asks(node.symbol)) {
    const { module, env, reader } = site;
    const symbolOf = (entry: number | undefined) => (entry === undefined ? undefined : binder.entries[entry]!.symbol);
    switch (node.kind) {
      case 'field': {
        const child = node.children[0];
        const value = child === undefined ? undefined : reader.receiver(child);
        const found = symbolOf(value === undefined ? undefined : memberRef(binder, module, env, value, nodeName(node), callee));
        if (found !== undefined) {
          node.symbol = found;
        } else if (reader.language !== 'rust') {
          // TypeScript writes a module's or external type's member as a field
          // of its name.
          const path = fieldPath(node);
          node.symbol = path === undefined ? undefined : external(binder, site, path);
        } else {
          node.symbol = undefined;
        }
        break;
      }
      case 'init': {
        const value: Recv = { kind: 'path', segments: reader.segments(made ?? '') };
        node.symbol = symbolOf(memberRef(binder, module, env, value, nodeName(node), false));
        break;
      }
      default:
        node.symbol = pathSymbol(binder, site, reader.segments(nodeName(node)));
    }
  }
  if (node.ty !== undefined) bindType(binder, site, node.ty);
  const { kind, name } = node;
  node.children.forEach((child, at) => {
    bindNode(binder, site, child, kind === 'call' && at === 0, kind === 'new' ? name : undefined);
  });
}

/** The symbol of the def a path names, or the path it stands for outside the
 * workspace. */
function pathSymbol(binder: Binder, site: Site, path: string[]): Symbol | undefined {
  const entry = pathRef(binder, site.module, site.env, path);
  return entry !== undefined ? binder.entries[entry]!.symbol : external(binder, site, path);
}

const RELATIVE = ['crate', 'self', 'super'];

/** The path outside the workspace that `path` names: its first segment read
 * through the imports of the module it is written in and those around it, or,
 * in Rust, the path as written when it has more than one segment. TypeScript
 * writes the specifier imported from, or the path as written. */
function external(binder: Binder, site: Site, path: string[]): Symbol | undefined {
  const [first, ...rest] = path;
  if (first === undefined) return undefined;
  if (site.reader.language === 'typescript') {
    const symbol = [specified(site, first) ?? first, ...rest].join('.');
    return binder.symbols.has(symbol) ? undefined : symbol;
  }
  if ([...RELATIVE, 'Self', ''].includes(first) || binder.packageNames.has(first)) return undefined;
  let full = imported(site, first);
  if (full === undefined) {
    if (rest.length === 0) return undefined;
    full = [first];
  }
  const head = full[0];
  if (head !== undefined && (RELATIVE.includes(head) || binder.packageNames.has(head))) return undefined;
  full.push(...rest);
  const symbol = full.join('::');
  return !binder.symbols.has(symbol) && symbol !== ASK ? symbol : undefined;
}

/** The workspace's IR, out of the bound files. */
export function emit(binder: Binder, files: readonly Lowered[]): IrWorkspace {
  const moduleBodies = new Map<NodeId, [string, number, IrNode[]]>();
  const outFiles: IrFile[] = [];
  const declDefs: (IrDef | undefined)[] = new Array(binder.entries.length).fill(undefined);
  files.forEach((file, index) => {
    const context = binder.files[index]!;
    let body: IrNode | undefined;
    for (const [scope, node] of file.bodies) {
      if (scope === 'file') {
        body = node;
        continue;
      }
      const module = scopeOf(binder, index, scope);
      let place = moduleBodies.get(module);
      if (place === undefined) moduleBodies.set(module, (place = [file.path, node.line, []]));
      place[2].push(node);
    }
    file.inlineModules.forEach((inline, at) => {
      const module = scopeOf(binder, index, at);
      let place = moduleBodies.get(module);
      if (place === undefined) moduleBodies.set(module, (place = [file.path, inline.line, []]));
      place[1] = inline.line;
    });
    file.decls.forEach((decl, at) => {
      declDefs[context.decls[at]!] = decl.def;
    });
    const out = newFile(file.path, file.lines, moduleSymbol(binder, context.module));
    out.test = context.test;
    out.bench = context.bench;
    out.body = body;
    outFiles.push(out);
  });
  const root = binder.tree.root();
  const defs = binder.entries.map((entry, at): IrDef => {
    const inside = entry.owner !== root ? moduleSymbol(binder, entry.owner) : undefined;
    const of = entry.parent === undefined ? undefined : binder.entries[entry.parent]!.symbol;
    if (entry.module !== undefined) {
      const node = binder.tree.node(entry.module);
      const def = newDef(entry.symbol, entry.kind, entry.name);
      def.inside = inside;
      def.test = node.test;
      if (entry.kind === 'package') def.language = node.language;
      const place = moduleBodies.get(entry.module);
      if (place !== undefined) {
        moduleBodies.delete(entry.module);
        const [file, line, bodies] = place;
        def.file = file;
        def.line = line;
        def.body = bodies.length <= 1 ? bodies[0] : withChildren(newNode('block', line), bodies);
      }
      return def;
    }
    const def = declDefs[at];
    if (def === undefined) return newDef(entry.symbol, entry.kind, entry.name);
    def.symbol = entry.symbol;
    def.name = entry.name;
    def.inside = inside;
    def.of = of;
    return def;
  });
  return { version: VERSION, producer: TOOL, files: outFiles, defs };
}

/** The path `name` stands for at `site`, by an import in its module or in one
 * around it in the same file. */
function imported(site: Site, name: string): string[] | undefined {
  let scope: Scope | undefined = site.scope;
  while (scope !== undefined) {
    const current: Scope = scope;
    for (const import_ of site.imports) {
      if (import_.scope !== current) continue;
      const found = binding(import_, site.reader.language);
      if (found !== undefined && found[0] === name) return found[1];
    }
    scope = current === 'file' ? undefined : site.inlineModules[current]?.parent;
  }
  return undefined;
}

/** What a TypeScript import of `name` stands for: the module it is imported
 * from, `node:` left off, and the name imported there:
 * `timers/promises.setTimeout`. */
function specified(site: Site, name: string): string | undefined {
  const import_ = site.imports.find((import_) => {
    const kind = import_.kind;
    switch (kind.kind) {
      case 'named':
        return (kind.alias ?? kind.name) === name;
      case 'namespace':
      case 'default':
        return kind.alias === name;
      default:
        return false;
    }
  });
  const specifier = import_?.specifier;
  if (specifier === undefined) return undefined;
  const module = specifier.startsWith('node:') ? specifier.slice('node:'.length) : specifier;
  return import_!.kind.kind === 'named' ? `${module}.${import_!.kind.name}` : module;
}

/** The name an import binds, and the path it stands for. */
function binding(import_: Import, language: Language): [string, string[]] | undefined {
  const specifier = import_.specifier;
  const path =
    specifier !== undefined && language === 'typescript'
      ? // `node:timers/promises` is `timers/promises`.
        (specifier.startsWith('node:') ? specifier.slice('node:'.length) : specifier).split('/')
      : [...import_.path];
  const kind = import_.kind;
  switch (kind.kind) {
    case 'namespace':
    case 'default':
      return [kind.alias, path];
    case 'named':
      // Rust writes the name in the path: `use std::time::Instant as Now`.
      if (language !== 'rust') path.push(kind.name);
      return [kind.alias ?? kind.name, path];
    default:
      return undefined;
  }
}

/** The path a chain of fields on a name writes: `time.Sleep`. */
function fieldPath(node: IrNode): string[] | undefined {
  const path: string[] = [];
  let current: IrNode | undefined = node;
  while (current.kind === 'field') {
    path.push(nodeName(current));
    current = current.children[0];
    if (current === undefined) return undefined;
  }
  if (current.kind !== 'name' || nodeName(current) === '') return undefined;
  path.push(nodeName(current));
  return path.reverse();
}
