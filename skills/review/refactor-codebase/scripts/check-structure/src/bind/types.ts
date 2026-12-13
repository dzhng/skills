// Types: what a declared type is written as, which type of the workspace it
// holds, and what each `impl` block, field and function says of the types
// around it.
//
// A declared type is read through what only holds a value
// (`Option<Arc<Queue>>` holds a `Queue`), so a local of that type reaches
// `Queue`'s fields and methods.

import type { DefKind, IrType } from '../ir/model.ts';
import type { Lowered } from '../lower/lowered.ts';
import type { Language } from '../model/language.ts';
import type { NodeId } from '../model/tree.ts';
import { type Binder, namesOf, scopeOf } from './binder.ts';
import { resolvePath } from './scope.ts';

/** A declared type as its language writes it: the path of what it names, and
 * what that is applied to. */
export interface Written {
  path: string[];
  args: Written[];
}

function named(path: string[], args: Written[]): Written {
  return { path, args };
}

function isLifetime(ty: IrType): boolean {
  return ty.name.startsWith("'");
}

/** What `ty`, in `language`, is written as. */
export function written(language: Language, ty: IrType): Written | undefined {
  switch (language) {
    case 'typescript':
      return typescriptWritten(ty);
    case 'rust':
      return rustWritten(ty);
  }
}

/** The written form of a declared type, in file `file`'s language. */
export function writtenIn(binder: Binder, file: number, ty: IrType): Written | undefined {
  return written(binder.files[file]!.language, ty);
}

function containsAny(name: string, chars: string): boolean {
  return [...chars].some((c) => name.includes(c));
}

function filterMap<T, U>(items: readonly T[], map: (item: T) => U | undefined): U[] {
  const out: U[] = [];
  for (const item of items) {
    const mapped = map(item);
    if (mapped !== undefined) out.push(mapped);
  }
  return out;
}

/** A TypeScript type's name for member lookup. Use the first type when syntax
 * supplies several possibilities and normalize array shorthand to `Array<T>`.
 * Structural types give lookup no declaration to start from. */
function typescriptWritten(ty: IrType): Written | undefined {
  const first = () => {
    const arg = ty.args[0];
    return arg === undefined ? undefined : typescriptWritten(arg);
  };
  switch (ty.name) {
    case '|':
    case '&':
    case 'readonly':
    case '?':
    case '...':
    case 'keyof':
      return first();
    // `typeof x` is read as `x`, but `typeof a.b` as nothing.
    case 'typeof': {
      const arg = ty.args[0];
      return arg !== undefined && !arg.name.includes('.') && arg.args.length === 0 ? typescriptWritten(arg) : undefined;
    }
    case '[]': {
      if (ty.args.length === 1) {
        const inner = first();
        return inner === undefined ? undefined : named(['Array'], [inner]);
      }
      return first();
    }
    case '()':
    case 'fn':
    case 'new':
    case '{}':
    case '?:':
    case 'infer':
    case 'is':
    case 'asserts':
    case '<>':
    case '=>':
    case '':
      return undefined;
  }
  if (containsAny(ty.name, '`{(<[ ')) return undefined;
  return named(ty.name.split('.'), filterMap(ty.args, typescriptWritten));
}

/** A Rust type, with references, pointers, `impl`, `dyn` and qualified types
 * seen through. */
function rustWritten(ty: IrType): Written | undefined {
  const args = ty.args.filter((arg) => !isLifetime(arg));
  const next = (at: number) => {
    const arg = args[at];
    return arg === undefined ? undefined : rustWritten(arg);
  };
  switch (ty.name) {
    case '&':
    case '&mut':
    case '*const':
    case '*mut':
    case 'impl':
    case 'dyn':
    case 'for':
      return next(0);
    case '+':
      return filterMap(args, rustWritten)[0];
    case 'as':
      return next(1);
    case '[]': {
      const inner = next(0);
      return inner === undefined ? undefined : named([], [inner]);
    }
    case '()':
      return named([], filterMap(args, element));
    case 'fn':
      return named(['fn'], filterMap(args, rustWritten));
    case '!':
      return named([], []);
  }
  if (ty.name === '' || containsAny(ty.name, '()<> ')) return undefined;
  return named(ty.name.split('::'), filterMap(args, rustWritten));
}

/** What a type's name says it is built of, not what it names. */
const STRUCTURAL = ['&', '&mut', '*const', '*mut', 'impl', 'dyn', 'for', '+', 'as', '[]', '()', 'fn', '!'];

/** A tuple element gives lookup its outer type. The arguments of a generic
 * element do not identify the element's own declaration. */
function element(ty: IrType): Written | undefined {
  // `<A as B>` is read as `A`.
  if (ty.name === 'as') {
    const arg = ty.args.find((arg) => !isLifetime(arg));
    return arg === undefined ? undefined : rustWritten(arg);
  }
  const found = rustWritten(ty);
  if (found === undefined) return undefined;
  if (!STRUCTURAL.includes(ty.name)) found.args = [];
  return found;
}

/** What holds a value and is seen through to reach it. */
const HOLDERS = [
  'Optional',
  'List',
  'Dict',
  'Dictionary',
  'Sequence',
  'Iterable',
  'Awaitable',
  'list',
  'dict',
  'set',
  'slice',
  'Option',
  'Result',
  'Box',
  'Arc',
  'Rc',
  'RefCell',
  'Ref',
  'RefMut',
  'Mutex',
  'MutexGuard',
  'RwLock',
  'RwLockReadGuard',
  'RwLockWriteGuard',
  'OnceLock',
  'Cell',
  'Vec',
  'VecDeque',
  'HashMap',
  'BTreeMap',
  'Promise',
  'Array',
  'ArraySlice',
  'ContiguousArray',
  'Readonly',
  'ReadonlyArray',
  'Set',
  'Map',
  'Weak',
  'Task',
  'AsyncStream',
  'CheckedContinuation',
];

/** `Option<Arc<Queue>>` as `Queue`. */
function peelHolder(ty: Written): Written {
  let current = ty;
  for (;;) {
    const name = current.path.at(-1);
    if (name === undefined) return current;
    let inner: Written | undefined;
    if (HOLDERS.includes(name)) {
      switch (name) {
        case 'Result':
        case 'Task':
          inner = current.args[0];
          break;
        case 'Map':
        case 'HashMap':
        case 'BTreeMap':
        case 'Dictionary':
          inner = current.args.at(-1);
          break;
        default:
          inner = current.args.length === 1 ? current.args[0] : undefined;
      }
    } else if (name.endsWith('Map') && current.args.length === 2) {
      inner = current.args.at(-1);
    } else {
      return current;
    }
    if (inner === undefined) return current;
    current = inner;
  }
}

/** Place each `impl` block under its type and its items with it, and work out
 * the types fields hold and functions return. */
export function bindTypes(binder: Binder, files: readonly Lowered[]): void {
  const { entries } = binder;
  // Pre-register nested types under their enclosing type so aliases can
  // resolve qualified nested paths.
  files.forEach((file, index) => {
    file.decls.forEach((decl, at) => {
      if (decl.def.kind !== 'type' || decl.parent === undefined) return;
      const parent = binder.files[index]!.decls[decl.parent]!;
      if (entries[parent]!.kind === 'type') {
        registerMember(binder, parent, decl.name, binder.files[index]!.decls[at]!, decl.def.kind);
      }
    });
  });
  // Aliases first, so that what is looked up through one sees through it.
  files.forEach((file, index) => {
    file.decls.forEach((decl, at) => {
      // TypeScript aliases can be structural or computed. Member lookup does
      // not treat them as names of one declaration.
      if (decl.def.kind !== 'type' || file.language === 'typescript') return;
      const ty = decl.def.ty === undefined ? undefined : writtenIn(binder, index, decl.def.ty);
      if (ty === undefined) return;
      const entry = binder.files[index]!.decls[at]!;
      const module = scopeOf(binder, index, decl.scope);
      const target = resolveWrittenRaw(binder, module, ty, undefined);
      if (target !== undefined && target !== entry) binder.typeAliases.set(entry, target);
    });
  });
  const targets: (number | undefined)[] = new Array(entries.length).fill(undefined);
  const traits: (string | undefined)[] = new Array(entries.length).fill(undefined);
  files.forEach((file, index) => {
    file.decls.forEach((decl, at) => {
      if (decl.def.kind !== 'impl') return;
      const entry = binder.files[index]!.decls[at]!;
      const module = scopeOf(binder, index, decl.scope);
      const pkg = binder.tree.packageOf(entries[entry]!.owner);
      const ty = decl.def.ty === undefined ? undefined : writtenIn(binder, index, decl.def.ty);
      const resolved = ty === undefined ? undefined : resolveWrittenDirect(binder, module, ty, undefined);
      if (resolved !== undefined) binder.selfTypes.set(entry, resolved);
      // An `impl` block belongs to a type of its own package only, so that one
      // for a type of another crate depends on nothing back.
      const target =
        resolved !== undefined && binder.tree.packageOf(entries[resolved]!.owner) === pkg ? resolved : undefined;
      if (target !== undefined) entries[entry]!.parent = target;
      targets[entry] = target;
      const implemented = decl.def.implements === undefined ? undefined : writtenIn(binder, index, decl.def.implements);
      traits[entry] = implemented?.path.at(-1);
    });
  });
  files.forEach((file, index) => {
    file.decls.forEach((decl, at) => {
      if (decl.def.kind === 'impl' || decl.parent === undefined) return;
      const entry = binder.files[index]!.decls[at]!;
      const parent = binder.files[index]!.decls[decl.parent]!;
      switch (entries[parent]!.kind) {
        case 'impl': {
          const isTrait = file.decls[decl.parent]!.traitImpl;
          const selfType = binder.selfTypes.get(parent);
          if (selfType !== undefined) binder.selfTypes.set(entry, selfType);
          const target = targets[parent];
          if (target === undefined) return;
          entries[entry]!.parent = target;
          const typeName = entries[target]!.name;
          entries[entry]!.name = isTrait
            ? `<${typeName} as ${traits[parent] ?? typeName}>::${decl.name}`
            : `${typeName}::${decl.name}`;
          registerMember(binder, target, decl.name, entry, decl.def.kind);
          break;
        }
        case 'type':
          entries[entry]!.parent = parent;
          // A field or a variant is named under its type: `RunQueue::items`.
          if (decl.def.kind === 'field' || decl.def.kind === 'variant') {
            entries[entry]!.name = `${entries[parent]!.name}::${decl.name}`;
          }
          registerMember(binder, parent, decl.name, entry, decl.def.kind);
          break;
        case 'variant':
          entries[entry]!.parent = parent;
          registerMember(binder, parent, decl.name, entry, decl.def.kind);
          break;
      }
    });
  });
  files.forEach((file, index) => {
    file.decls.forEach((decl, at) => {
      const entry = binder.files[index]!.decls[at]!;
      const module = scopeOf(binder, index, decl.scope);
      const self = selfType(binder, entry);
      const ty = decl.def.ty === undefined ? undefined : writtenIn(binder, index, decl.def.ty);
      if (ty === undefined) return;
      switch (decl.def.kind) {
        case 'field': {
          const target = resolveWritten(binder, module, ty, self);
          if (target !== undefined) binder.fieldTypes.set(entry, target);
          break;
        }
        case 'function': {
          const target = resolveWritten(binder, module, ty, self);
          if (target !== undefined) {
            binder.returnTypes.set(entry, target);
          } else if (ty.path.length === 0 && ty.args.length > 0) {
            const elements = ty.args.map((arg) => resolveWritten(binder, module, arg, self));
            if (elements.some((element) => element !== undefined)) binder.returnTupleTypes.set(entry, elements);
          }
          break;
        }
      }
    });
  });
}

/** The type `Self` is in what `entry` writes: its `impl` block's, or the type
 * it is part of. */
export function selfType(binder: Binder, entry: number): number | undefined {
  const own = binder.selfTypes.get(entry);
  if (own !== undefined) return own;
  const parent = binder.entries[entry]!.parent;
  return parent !== undefined && binder.entries[parent]!.kind === 'type' ? parent : undefined;
}

function registerMember(binder: Binder, parent: number, name: string, entry: number, kind: DefKind): void {
  const members = kind === 'field' ? binder.typeFields : kind === 'variant' ? binder.typeVariants : binder.typeMethods;
  namesOf(members, parent).set(name, entry);
}

/** The workspace type a declared type holds, written in `module`, with `Self`
 * as `self`, aliases followed. */
export function resolveWritten(binder: Binder, module: NodeId, ty: Written, self: number | undefined): number | undefined {
  const entry = resolveWrittenRaw(binder, module, ty, self);
  return entry === undefined ? undefined : resolveAlias(binder, entry);
}

/** Follow type aliases to what they stand for, never in a loop. */
export function resolveAlias(binder: Binder, entry: number): number {
  for (let round = 0; round < 16; round++) {
    const target = binder.typeAliases.get(entry);
    if (target === undefined || target === entry) break;
    entry = target;
  }
  return entry;
}

/** Resolve `ty` directly without peeling holder wrappers (`Option<T>`,
 * `Array<T>`), used for `impl` targets. */
function resolveWrittenDirect(binder: Binder, module: NodeId, ty: Written, self: number | undefined): number | undefined {
  const entry = resolveWrittenEntry(binder, module, ty, self);
  return entry === undefined ? undefined : resolveAlias(binder, entry);
}

function resolveWrittenRaw(binder: Binder, module: NodeId, ty: Written, self: number | undefined): number | undefined {
  return resolveWrittenEntry(binder, module, peelHolder(ty), self);
}

function resolveWrittenEntry(binder: Binder, module: NodeId, ty: Written, self: number | undefined): number | undefined {
  if (ty.path.length === 0) return undefined;
  if (ty.path.at(-1) === 'Self') return self;
  const entry = resolvePath(binder, module, ty.path);
  if (entry === undefined) return undefined;
  return binder.entries[entry]!.kind === 'type' ? entry : undefined;
}
