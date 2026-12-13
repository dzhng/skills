// One file as a language's lowering leaves it, before its names are bound: its
// defs with their IR, its imports, its inline modules, and what each function
// binds its locals to. Nothing here leaves the producer but the IR the defs
// carry; the rest is what binding names takes.
//
// A lowering writes no symbol. Where it wants one, on a node or a type that
// names something, it writes `ASK` instead, and binding puts the symbol there,
// or nothing when it finds none. What names nothing a reader of the language
// would look up, such as a binding a pattern makes, asks nothing.

import type { IrDef, IrNode, IrType, Symbol } from '../ir/model.ts';
import type { Language } from '../model/language.ts';
import type { NodeId } from '../model/tree.ts';

/** The symbol a lowering writes where it asks binding for one. No symbol is
 * empty, so this one never reaches the IR. */
export const ASK = '';

/** Whether a node or a type asks to be bound. */
export function asks(symbol: Symbol | undefined): boolean {
  return symbol === ASK;
}

/** `written` with nothing in it asking what it names: a type whose names the
 * code already asks about where it is written. */
export function unasked(written: IrType): IrType {
  written.symbol = undefined;
  written.args = written.args.map(unasked);
  return written;
}

/** Which module of a file something is written in: `'file'`, the file's own
 * module, or the index in `Lowered.inlineModules` of an inline one. */
export type Scope = 'file' | number;

export interface Lowered {
  /** Relative to the workspace's root, `/`-separated. */
  path: string;
  module: NodeId;
  language: Language;
  test: boolean;
  lines: number;
  inlineModules: InlineModule[];
  imports: Import[];
  /** Local declarations exported under another name: `[local, exported]`. */
  exportAliases: [string, string][];
  decls: Decl[];
  /** What is written in each module of the file outside any def. */
  bodies: [Scope, IrNode][];
}

export function newLowered(path: string, module: NodeId, language: Language, test: boolean, lines: number): Lowered {
  return { path, module, language, test, lines, inlineModules: [], imports: [], exportAliases: [], decls: [], bodies: [] };
}

export interface InlineModule {
  parent: Scope;
  name: string;
  test: boolean;
  line: number;
}

export interface Import {
  scope: Scope;
  /** The path's segments as the language writes them: `["crate", "kinds",
   * "Kind"]`. */
  path: string[];
  /** The module specifier as written, for a language that resolves paths
   * through a resolver rather than a module tree: `"./ring"`. */
  specifier: string | undefined;
  kind: ImportKind;
  /** `pub use ...`, `export ... from '...'`. */
  reexport: boolean;
}

export type ImportKind =
  /** `use a::b::Foo as Bar`, `import { Foo as Bar } from './b'`. */
  | { kind: 'named'; name: string; alias: string | undefined }
  /** `import Foo from './b'`. */
  | { kind: 'default'; alias: string }
  /** `use a::b as ns`, `import * as ns from './b'`. */
  | { kind: 'namespace'; alias: string }
  /** `use a::b::*`, `export * from './a'`. */
  | { kind: 'glob' }
  /** `import './setup'`. */
  | { kind: 'sideEffect' };

/** A definition, with what its lowering knows before names are bound. */
export interface Decl {
  scope: Scope;
  /** The declaration in this file it is written in and belongs to: a type for
   * its fields, an `impl` block for its items, a variant for its fields. */
  parent: number | undefined;
  /** Its name as written, bare: `Queue`, `push`, `items`. */
  name: string;
  /** Exported as the module's default (TypeScript). */
  defaultExport: boolean;
  /** Visible across its enclosing package without an explicit import. */
  packageVisible: boolean;
  /** An `impl` block of a trait, or a function in one. */
  traitImpl: boolean;
  /** The def, with its name bare and nothing bound: its symbol, `in`, `of` and
   * the symbols its IR carries are the binding's to write. */
  def: IrDef;
  /** What the function binds its locals to, in order. */
  bindings: Binding[];
  /** The types a type extends and implements, whose members it has as its own
   * when it does not declare them. */
  supertypes: IrType[];
}

/** A local of a function, and what gives it its value. */
export interface Binding {
  name: string;
  declared: IrType | undefined;
  init: Init | undefined;
}

export type Init =
  /** The value an expression evaluates to. */
  | { kind: 'value'; value: IrNode }
  /** Element `index` of the tuple a call returns: `let (a, b) = f()`. */
  | { kind: 'tupleElement'; call: IrNode; index: number }
  /** Payload `index` of a tuple variant: `Kind::Ready(v) => ..`. */
  | { kind: 'variantPayload'; path: string[]; index: number };
