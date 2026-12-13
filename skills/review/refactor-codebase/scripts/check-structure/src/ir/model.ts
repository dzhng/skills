// The IR: what a producer knows of a workspace, which the lints run on without
// the source. This module is its specification as types; `jsonl.ts` is the
// encoding a file holds it in, `validate.ts` says whether it is well formed, and
// `print.ts`, for tests and probes, prints the indented notation.
//
// It holds facts about the program and never a lint's answer, and it depends
// on nothing else in the tool: anyone can produce it.

/** The version of the format this module reads and writes. */
export const VERSION = 0;

/** A string that names one definition. Two symbols are compared and never
 * taken apart. */
export type Symbol = string;

/** Everything one producer wrote of a workspace. */
export interface IrWorkspace {
  version: number;
  /** The program that wrote it. */
  producer: string;
  files: IrFile[];
  /** Every definition, each with its body. */
  defs: IrDef[];
}

export interface IrFile {
  /** Relative to the workspace's root, `/`-separated. */
  path: string;
  /** Every line of its text, blank and comment lines too. */
  lines: number;
  /** The module or package it belongs to. */
  module: Symbol;
  /** It is test code. */
  test: boolean;
  /** It is a benchmark's, which times what it runs as its work. */
  bench: boolean;
  /** What is written in it outside any def and any module written inside it:
   * statements at the top of a script, macros among its items. */
  body: IrNode | undefined;
}

export function newFile(path: string, lines: number, module: Symbol): IrFile {
  return { path, lines, module, test: false, bench: false, body: undefined };
}

export type DefKind =
  | 'package'
  | 'module'
  /** A struct, enum, union, class, interface, trait or type alias. */
  | 'type'
  | 'impl'
  | 'function'
  | 'field'
  | 'variant'
  /** A constant, a static or a variable of a module. */
  | 'constant';

const DEF_KINDS: readonly DefKind[] = ['package', 'module', 'type', 'impl', 'function', 'field', 'variant', 'constant'];

export function parseDefKind(name: string): DefKind | undefined {
  return DEF_KINDS.find((kind) => kind === name);
}

export interface IrDef {
  symbol: Symbol;
  kind: DefKind;
  /** How its module writes it: `Ready`, `Ready::new`, `<Ready as Display>::fmt`. */
  name: string;
  /** The module or package it is written in; for a package, the package whose
   * directory holds it. */
  inside: Symbol | undefined;
  /** What it is written for: a type, for its fields, variants and methods,
   * wherever they are written; a variant, for its fields. */
  of: Symbol | undefined;
  /** Where it is written: a path of `IrWorkspace.files`, and a line. */
  file: string | undefined;
  line: number;
  /** For a package: the language it and everything in it is written in. */
  language: string | undefined;
  /** It is test code, and so is everything in it. */
  test: boolean;
  /** The language lets code outside its module or type name it. */
  exported: boolean;
  /** For a function: the trait or interface it is written to satisfy. */
  implements: IrType | undefined;
  /** A field's or constant's type, a function's return type, the type an
   * `impl` block is for, what a type alias stands for. */
  ty: IrType | undefined;
  /** A function's parameters in order; a receiver is the first. */
  params: Param[];
  /** The types its generic parameters, its bounds and its `where` clause name,
   * and the supertypes a type is written to extend. */
  bounds: IrType[];
  /** The attributes or decorators written on it. */
  annotations: IrNode[];
  /** The representation of an instance of this type. */
  instances: Sharing | undefined;
  /** What is written in it and in no def inside it. `undefined`: not read. */
  body: IrNode | undefined;
}

/** A def with nothing but what every def has. */
export function newDef(symbol: Symbol, kind: DefKind, name: string): IrDef {
  return {
    symbol,
    kind,
    name,
    inside: undefined,
    of: undefined,
    file: undefined,
    line: 0,
    language: undefined,
    test: false,
    exported: false,
    implements: undefined,
    ty: undefined,
    params: [],
    bounds: [],
    annotations: [],
    instances: undefined,
    body: undefined,
  };
}

export interface Param {
  name: string;
  ty: IrType | undefined;
  /** The receiver: `self`, `this`, a Go method's. */
  receiver: boolean;
  /** How the parameter receives its value, when known. */
  passing: Passing | undefined;
  /** The value it takes when a call gives none, as code. */
  default: IrNode | undefined;
}

/** A type as it is written, with what the producer knows of it. */
export interface IrType {
  name: string;
  symbol: Symbol | undefined;
  args: IrType[];
  line: number;
  form: Form | undefined;
  sharing: Sharing | undefined;
  /** The expression whose type this type queries. */
  query: IrNode | undefined;
}

export function newType(name: string, line: number): IrType {
  return { name, symbol: undefined, args: [], line, form: undefined, sharing: undefined, query: undefined };
}

export function formed(ty: IrType, form: Form): IrType {
  ty.form = form;
  return ty;
}

export function shared(ty: IrType, sharing: Sharing): IrType {
  ty.sharing = sharing;
  return ty;
}

/** `ty` and every type inside it, outermost first. */
export function walkType(ty: IrType): IrType[] {
  const all = [ty];
  for (let at = 0; at < all.length; at++) all.push(...all[at]!.args);
  return all;
}

/** How a name qualifies a member in a qualified use. */
export type Qualifier = 'import' | 'namespace';

export interface IrNode {
  kind: NodeKind;
  line: number;
  /** The text the source writes for it: an identifier, a path, an operator, a
   * literal. */
  name: string | undefined;
  /** What `name` stands for, when the producer is sure. */
  symbol: Symbol | undefined;
  /** For a `let`, and a Python `assign` or `annotated`: the type written on it;
   * for a TypeScript `call`, the type arguments it is given; for a TypeScript
   * `closure`, what it returns; for a TypeScript `other` that casts or holds
   * types, those types. */
  ty: IrType | undefined;
  qualifier: Qualifier | undefined;
  children: IrNode[];
}

export function newNode(kind: NodeKind, line: number): IrNode {
  return { kind, line, name: undefined, symbol: undefined, ty: undefined, qualifier: undefined, children: [] };
}

export function namedNode(kind: NodeKind, line: number, name: string): IrNode {
  const node = newNode(kind, line);
  node.name = name;
  return node;
}

export function withChildren(node: IrNode, children: IrNode[]): IrNode {
  node.children = children;
  return node;
}

/** The value inside grouping syntax, or the lowered parts of malformed syntax. */
export function ungroup(line: number, parts: IrNode[]): IrNode {
  return parts.length === 1 ? parts[0]! : withChildren(newNode('other', line), parts);
}

/** Names bound together, with their source value written once. */
export function binding(line: number, pattern: IrNode[], value: IrNode[]): IrNode {
  value.push(withChildren(newNode('group', line), pattern));
  return withChildren(newNode('bind', line), value);
}

export function nodeName(node: IrNode): string {
  return node.name ?? '';
}

/** What a node is. A reader takes a kind it does not know for `other`. */
export type NodeKind =
  /** A def named by its path; its children are the type arguments written on
   * the path, each a `name`. */
  | 'name'
  /** A local, a parameter or the receiver. */
  | 'local'
  /** A literal. A string with expressions to fill holds them. */
  | 'lit'
  /** A member of a value: a field, or a method named to be called. Its child
   * is the value. */
  | 'field'
  /** An element or a subrange of a value: the value, then the index or the
   * bounds that were written. */
  | 'index'
  /** What is called, then the arguments. */
  | 'call'
  /** A value made by naming its type and its fields: an `init` for each. */
  | 'new'
  /** One field of a `new`: its value. */
  | 'init'
  /** A write: where to, then what, when a value is given. A place declared
   * without a value and a place removed are writes of none. */
  | 'assign'
  /** Places or values supplied together, for a write or a return. */
  | 'group'
  /** A borrow, `&` or `&mut`, of the place. */
  | 'ref'
  /** A writable address taken of a place. */
  | 'address'
  /** The place reached through a pointer or reference. */
  | 'deref'
  /** A value extracted or an error returned to the caller. */
  | 'propagate'
  /** A value obtained after waiting for its computation. */
  | 'await'
  /** A type assertion that leaves the runtime value unchanged. */
  | 'view'
  /** A value expanded into several arguments or elements. */
  | 'spread'
  /** A local bound, to its value if it is given one. */
  | 'let'
  /** A binding pattern: the value when given, then a group of bindings. */
  | 'bind'
  | 'return'
  /** Parts that run in order, in one scope. */
  | 'block'
  /** What is tested, then each arm, one of which runs. */
  | 'branch'
  /** What it runs over, then its body, which runs any number of times. */
  | 'loop'
  /** A function written in place: a `let` for each parameter, then its body. */
  | 'closure'
  /** Something worked out from its parts: an operator, a comparison, a macro. */
  | 'op'
  /** Anything else, holding its parts. */
  | 'other';

export const NODE_KINDS: readonly NodeKind[] = [
  'name',
  'local',
  'lit',
  'field',
  'index',
  'call',
  'new',
  'init',
  'assign',
  'ref',
  'let',
  'return',
  'block',
  'branch',
  'loop',
  'closure',
  'op',
  'group',
  'address',
  'deref',
  'propagate',
  'await',
  'view',
  'spread',
  'bind',
  'other',
];

/** The kind `name` names; `other` for one this reader does not know. */
export function parseNodeKind(name: string): NodeKind {
  return NODE_KINDS.find((kind) => kind === name) ?? 'other';
}

/** What builds a type that has no name of its own, independent of how it is
 * written. A named standard type can also have a form when it is known. */
export type Form =
  | 'reference'
  | 'mutable_reference'
  | 'pointer'
  | 'array'
  | 'slice'
  | 'tuple'
  | 'results'
  | 'union'
  | 'intersection'
  | 'optional'
  | 'projection'
  | 'map'
  | 'channel'
  | 'lifetime';

const FORMS: readonly Form[] = [
  'reference',
  'mutable_reference',
  'pointer',
  'array',
  'slice',
  'tuple',
  'results',
  'union',
  'intersection',
  'optional',
  'projection',
  'map',
  'channel',
  'lifetime',
];

export function parseForm(name: string): Form | undefined {
  return FORMS.find((form) => form === name);
}

/** What copying an existing value of this type shares with the original. */
export type Sharing =
  /** An address or descriptor carries access to the same storage. */
  | 'handle'
  /** The value is a reference to an object with its own identity. */
  | 'object';

export function parseSharing(name: string): Sharing | undefined {
  return name === 'handle' || name === 'object' ? name : undefined;
}

/** How a parameter receives the value it is given. */
export type Passing =
  /** It receives an owned value, possibly moved from its caller. */
  | 'owned'
  /** It receives a copy of the value. */
  | 'copy'
  /** It receives a pointer to the caller's storage. */
  | 'pointer'
  /** It receives a reference to an object. */
  | 'object'
  | 'shared_borrow'
  | 'mutable_borrow';

const PASSINGS: readonly Passing[] = ['owned', 'copy', 'pointer', 'object', 'shared_borrow', 'mutable_borrow'];

export function parsePassing(name: string): Passing | undefined {
  return PASSINGS.find((passing) => passing === name);
}
