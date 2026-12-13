// What a name written in a module names. A module's scope has three layers:
// what it declares, what it imports (names, modules imported whole, and
// globs), and the packages of the workspace. Re-exports are followed to a
// fixpoint, so a chain of `pub use` names the def it starts from.

import type { Lowered } from '../lower/lowered.ts';
import type { NodeId } from '../model/tree.ts';
import type { Frontend } from '../workspace/layout.ts';
import { type Binder, isModule, type Names, namesOf, orDefault, scopeOf, type Target } from './binder.ts';

/** One import, kept between passes so re-exports can reach a fixpoint. */
interface Edge {
  from: NodeId;
  target: NodeId;
  binding: Binding;
  reexport: boolean;
  /** It names a default export. */
  default: boolean;
}

type Binding =
  | { kind: 'named'; name: string; alias: string | undefined }
  | { kind: 'default'; alias: string }
  | { kind: 'namespace'; alias: string }
  | { kind: 'glob' };

/** Follow every import through its file's frontend, then re-exports to a
 * fixpoint, then bind what each module imports. */
export function resolveImports(binder: Binder, files: readonly Lowered[], frontends: readonly Frontend[]): void {
  const edges: Edge[] = [];
  files.forEach((file, index) => {
    const discovered = binder.files[index]!.discovered;
    if (discovered === undefined) return;
    const found = binder.layout.files[discovered]!;
    const frontend = frontends.find((frontend) => frontend.language() === found.language);
    if (frontend === undefined) return;
    for (const import_ of file.imports) {
      const from = scopeOf(binder, index, import_.scope);
      const resolved = frontend.bindImport(binder.layout, found, from, import_);
      if (resolved === undefined) continue;
      const { module, itemName, isDefault, isGlob } = resolved;
      const kind = import_.kind;
      let binding: Binding;
      if (isGlob) {
        binding = { kind: 'glob' };
      } else if (isDefault) {
        let alias: string;
        switch (kind.kind) {
          case 'default':
          case 'namespace':
            alias = kind.alias;
            break;
          case 'named':
            alias = kind.alias ?? kind.name;
            break;
          case 'glob':
          case 'sideEffect':
            continue;
        }
        binding = { kind: 'default', alias };
      } else {
        switch (kind.kind) {
          case 'named':
            binding =
              itemName !== undefined
                ? { kind: 'named', alias: kind.alias ?? (kind.name !== itemName ? kind.name : undefined), name: itemName }
                : { kind: 'namespace', alias: kind.alias ?? kind.name };
            break;
          case 'default':
            binding = { kind: 'default', alias: kind.alias };
            break;
          case 'namespace':
            binding =
              itemName !== undefined
                ? { kind: 'named', alias: kind.alias !== itemName ? kind.alias : undefined, name: itemName }
                : { kind: 'namespace', alias: kind.alias };
            break;
          case 'glob':
            binding = { kind: 'glob' };
            break;
          case 'sideEffect':
            continue;
        }
      }
      edges.push({ from, target: module, binding, reexport: import_.reexport, default: isDefault });
    }
  });
  followReexports(binder, edges);
  bindImports(binder, edges);
}

function cloneNames(map: Map<NodeId, Names>): Map<NodeId, Names> {
  return new Map([...map].map(([module, names]) => [module, new Map(names)]));
}

function sameMap<K, V>(a: Map<K, V>, b: Map<K, V>, same: (x: V, y: V) => boolean): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    const other = b.get(key);
    if (other === undefined || !same(value, other)) return false;
  }
  return true;
}

const sameNames = (a: Names, b: Names) => sameMap(a, b, (x, y) => x === y);

/** Re-export names to the def they start from, a bounded number of rounds so
 * that no chain loops forever. */
function followReexports(binder: Binder, edges: readonly Edge[]): void {
  const baseExports = cloneNames(binder.localExports);
  const baseDefaults = new Map(binder.moduleDefault);
  for (let round = 0; round < 16; round++) {
    const exports = cloneNames(baseExports);
    const defaults = new Map(baseDefaults);
    for (const edge of edges.filter((edge) => edge.reexport)) {
      const binding = edge.binding;
      switch (binding.kind) {
        case 'named': {
          const entry = exported(binder, edge.target, binding.name, edge.default);
          if (entry !== undefined) namesOf(exports, edge.from).set(binding.alias ?? binding.name, entry);
          break;
        }
        case 'default': {
          const entry = binder.moduleDefault.get(edge.target);
          if (entry !== undefined) {
            defaults.set(edge.from, entry);
            const names = namesOf(exports, edge.from);
            if (!names.has(binding.alias)) names.set(binding.alias, entry);
          }
          break;
        }
        case 'glob': {
          const source = binder.moduleExports.get(edge.target);
          if (source !== undefined) {
            const destination = namesOf(exports, edge.from);
            for (const [name, entry] of source) if (!destination.has(name)) destination.set(name, entry);
          }
          break;
        }
        case 'namespace': {
          const entry = binder.moduleEntries.get(edge.target);
          if (entry !== undefined) namesOf(exports, edge.from).set(binding.alias, entry);
          break;
        }
      }
    }
    const converged =
      sameMap(exports, binder.moduleExports, sameNames) && sameMap(defaults, binder.moduleDefault, (x, y) => x === y);
    binder.moduleExports = exports;
    binder.moduleDefault = defaults;
    if (converged) break;
  }
}

/** Bind the names code in each module can write: named and default imports as
 * defs, namespaces as modules, globs as scopes. Named imports run to a
 * fixpoint, so a module can `use super::Name` for what its parent declares or
 * imports privately. */
function bindImports(binder: Binder, edges: readonly Edge[]): void {
  for (const edge of edges) {
    const binding = edge.binding;
    switch (binding.kind) {
      case 'default': {
        const entry = binder.moduleDefault.get(edge.target);
        if (entry !== undefined) namesOf(binder.moduleImports, edge.from).set(binding.alias, entry);
        break;
      }
      case 'namespace':
        orDefault(binder.moduleNamespaces, edge.from, () => new Map<string, NodeId>()).set(binding.alias, edge.target);
        break;
      case 'glob': {
        const globs = orDefault(binder.moduleGlobs, edge.from, () => []);
        if (!globs.includes(edge.target)) globs.push(edge.target);
        break;
      }
      case 'named':
        break;
    }
  }
  for (let round = 0; round < 8; round++) {
    let changed = false;
    for (const edge of edges) {
      const binding = edge.binding;
      if (binding.kind !== 'named') continue;
      const entry = visible(binder, edge.from, edge.target, binding.name, edge.default);
      if (entry === undefined) continue;
      const key = binding.alias ?? binding.name;
      const imports = namesOf(binder.moduleImports, edge.from);
      if (imports.get(key) !== entry) {
        imports.set(key, entry);
        changed = true;
      }
    }
    if (!changed) break;
  }
}

/** A def of `target` that code in `from` can name: an exported one, or any it
 * declares or imports when `target` is around `from`. */
function visible(binder: Binder, from: NodeId, target: NodeId, name: string, isDefault: boolean): number | undefined {
  const found = exported(binder, target, name, isDefault);
  if (found !== undefined) return found;
  if (!binder.tree.isWithin(from, target)) return undefined;
  return binder.moduleDecls.get(target)?.get(name) ?? binder.moduleImports.get(target)?.get(name);
}

function exported(binder: Binder, module: NodeId, name: string, isDefault: boolean): number | undefined {
  if (isDefault || name === 'default') return binder.moduleDefault.get(module);
  return binder.moduleExports.get(module)?.get(name);
}

/** The def a path written in `module` names. A path that ends at a module
 * names the module. */
export function resolvePath(binder: Binder, module: NodeId, segments: readonly string[]): number | undefined {
  const [first, ...rest] = segments;
  if (first === undefined) return undefined;
  let target = lookupName(binder, module, first);
  if (target === undefined) return undefined;
  let entry = target.kind === 'entry' ? target.entry : undefined;
  for (const segment of rest) {
    if (entry === undefined) {
      if (target.kind !== 'module') return undefined;
      const node: NodeId = target.node;
      let relative: Target | undefined;
      switch (segment) {
        case 'super': {
          const parent = binder.tree.parent(node);
          relative = parent === undefined ? undefined : { kind: 'module', node: parent };
          break;
        }
        case 'self':
          relative = { kind: 'module', node };
          break;
        case 'crate':
          relative = { kind: 'module', node: packageRoot(binder, node) };
          break;
      }
      if (relative !== undefined) {
        target = relative;
        continue;
      }
      const next = lookupDirect(binder, node, segment);
      if (next === undefined) return undefined;
      if (next.kind === 'module') {
        target = next;
        entry = undefined;
      } else {
        entry = next.entry;
      }
    } else {
      entry = memberAny(binder, entry, segment);
      if (entry === undefined) return undefined;
    }
  }
  if (entry !== undefined) return entry;
  return target.kind === 'module' ? binder.moduleEntries.get(target.node) : undefined;
}

/** A single name as code in `module` sees it: what the module declares,
 * imports, holds and globs, or a package of the workspace. */
function lookupName(binder: Binder, module: NodeId, name: string): Target | undefined {
  switch (name) {
    case 'crate':
      return { kind: 'module', node: packageRoot(binder, module) };
    case 'self':
      return { kind: 'module', node: module };
    case 'super': {
      const parent = binder.tree.parent(module);
      return parent === undefined ? undefined : { kind: 'module', node: parent };
    }
  }
  const direct = lookupDirect(binder, module, name);
  if (direct !== undefined) return direct;
  const node = binder.packageNames.get(name);
  return node === undefined ? undefined : { kind: 'module', node };
}

/** A name in one module only, not in those around it. */
export function lookupDirect(binder: Binder, module: NodeId, name: string): Target | undefined {
  const namespace = binder.moduleNamespaces.get(module)?.get(name);
  if (namespace !== undefined) return { kind: 'module', node: namespace };
  const declared = binder.moduleDecls.get(module)?.get(name);
  if (declared !== undefined) return { kind: 'entry', entry: declared };
  const imported = binder.moduleImports.get(module)?.get(name);
  if (imported !== undefined) return { kind: 'entry', entry: imported };
  const child = binder.tree.findChildByName(module, name);
  if (child !== undefined) return { kind: 'module', node: child };
  for (const glob of binder.moduleGlobs.get(module) ?? []) {
    const entry = binder.moduleExports.get(glob)?.get(name);
    if (entry !== undefined) return { kind: 'entry', entry };
  }
  return undefined;
}

export function packageRoot(binder: Binder, module: NodeId): NodeId {
  return binder.tree.packageOf(module) ?? binder.tree.root();
}

export function memberAny(binder: Binder, entry: number, name: string): number | undefined {
  const current = binder.entries[entry]!;
  if (isModule(current)) {
    if (current.module === undefined) return undefined;
    const found = lookupDirect(binder, current.module, name);
    if (found === undefined) return undefined;
    return found.kind === 'entry' ? found.entry : binder.moduleEntries.get(found.node);
  }
  if (current.kind !== 'type') return undefined;
  const find = (members: Map<number, Names>) => members.get(entry)?.get(name);
  return find(binder.typeVariants) ?? find(binder.typeMethods) ?? find(binder.typeFields);
}

/** A member named through a module imported whole or a module's path. */
export function moduleMember(binder: Binder, module: NodeId, member: string): number | undefined {
  const exportedEntry = binder.moduleExports.get(module)?.get(member);
  if (exportedEntry !== undefined) return exportedEntry;
  if (member === 'default') {
    const entry = binder.moduleDefault.get(module);
    if (entry !== undefined) return entry;
  }
  const found = lookupDirect(binder, module, member);
  if (found === undefined) return undefined;
  return found.kind === 'entry' ? found.entry : binder.moduleEntries.get(found.node);
}
