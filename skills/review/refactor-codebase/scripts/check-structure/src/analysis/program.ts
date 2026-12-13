// What check-structure works out from the IR: everything a lint asks that the
// IR does not say. The IR says what a program is; this layer reads, once for
// every language, which of its names refer to what (`Reference`), which uses
// only read a value (`copies`), which functions only wrap others (`Wrapper`),
// which fields code outside their type may reach (`mayEscape`), and which
// tests use the real clock (`ClockUse`).
//
// What decides an answer and depends on the language, such as which methods
// change what they are called on, is a table here, keyed by language and
// looked up by a node's name, so it works on what a producer could not
// resolve.

import { type NodeId, Tree } from '../model/tree.ts';

/** A workspace as the lints read it. */
export interface Program {
  tree: Tree;
  /** By `FileId`. */
  files: File[];
  /** By `ItemId`. */
  items: Item[];
  references: Reference[];
  /** What each wrapper hands on. No chain of forwarders loops. */
  wrappers: Map<ItemId, Wrapper>;
  /** Every call in test code that waits on the real clock or reads it. */
  clockUses: ClockUse[];
}

export function emptyProgram(tree: Tree = new Tree()): Program {
  return { tree, files: [], items: [], references: [], wrappers: new Map(), clockUses: [] };
}

/** An index of `Program.files`. */
export type FileId = number;

/** An index of `Program.items`. */
export type ItemId = number;

export interface File {
  /** Relative to the workspace's root, `/`-separated. */
  path: string;
  module: NodeId;
  test: boolean;
  /** Every line of its text, blank and comment lines too. */
  lines: number;
}

/** A def, as the lints see it. */
export interface Item {
  /** How its module writes it: `Ready`, `Ready::new`, `<u64 as Display>::fmt`. */
  name: string;
  /** The module it is written in. */
  owner: NodeId;
  /** The module it is, for a module or a package. */
  module: NodeId | undefined;
  file: FileId | undefined;
  kind: ItemKind;
  /** What it is written for: its def's `of`. */
  parent: ItemId | undefined;
  /** A function written to satisfy a trait or an interface. */
  traitImpl: boolean;
  /** A function whose first parameter is a receiver. */
  takesSelf: boolean;
  /** A field of a marker type, `PhantomData` or `PhantomPinned`, which holds
   * nothing. */
  holdsNothing: boolean;
  /** A field code outside its type may reach without this analysis seeing it:
   * one the language lets outsiders name, or one whose name an access it could
   * not place uses. It can be reported as a leak, but does not count as kept. */
  mayEscape: boolean;
}

export type ItemKind =
  /** A module or a package. */
  | 'module'
  /** A struct, enum, union, trait, class, interface, or type alias. */
  | 'type'
  /** An `impl` block, which code names as `Self`. */
  | 'impl'
  | 'function'
  | 'field'
  | 'variant'
  /** A constant, a static, or a variable of a module. */
  | 'constant';

/** A node or a type that names a def of the workspace. */
export interface Reference {
  file: FileId;
  line: number;
  /** The module it is written in. */
  from: NodeId;
  /** The def whose code holds it; `undefined` outside any, and in an `impl`
   * block's header. */
  holder: ItemId | undefined;
  item: ItemId;
  /** For a field: the code only reads its value. It takes a copy, or it
   * borrows plain data to read, or calls a method on a number; it neither
   * writes the field nor reaches into it. For a call of an accessor, directly
   * or through forwarders: the code reads so what it lends. */
  copies: boolean;
  test: boolean;
}

/** A call in test code that waits for real time to pass or reads the real
 * clock: one of the language's own, outside the workspace, with no fake clock
 * put in its place. */
export interface ClockUse {
  file: FileId;
  line: number;
  /** The def whose code holds it; `undefined` outside any. */
  holder: ItemId | undefined;
  /** What it calls, as its language names it: `std::thread::sleep`,
   * `Date.now`. */
  call: string;
}

/** A function that adds nothing of its own. */
export type Wrapper =
  /** Calls `target` and nothing else, passing its parameters on. `fields`: the
   * fields of its receiver it calls that function on. */
  | { kind: 'forwarder'; target: ItemId; fields: ItemId[] }
  /** Hands out or overwrites fields of its receiver, computing nothing: `lent`
   * are those it lends or overwrites, `copied` those whose values it only
   * hands out. `toRead`: it takes `&self` and overwrites nothing, so what it
   * lends can only be read, and code that calls it does with the fields what
   * it does with the call. */
  | { kind: 'accessor'; lent: ItemId[]; copied: ItemId[]; toRead: boolean };
