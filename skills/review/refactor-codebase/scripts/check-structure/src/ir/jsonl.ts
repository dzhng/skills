// The encoding: JSON Lines. The first line is the header, then one line for
// each file and one for each def, in order:
//
//   {"version":0,"producer":"check-structure"}
//   {"file":{"path":"src/lib.rs","lines":12,"module":"p"}}
//   {"def":{"symbol":"p::f","kind":"function","name":"f","in":"p",…}}
//
// A field that is empty, false or absent is left out. Nothing else in the tool
// knows how a file is written, so another encoding replaces only this module.
//
// Reading and writing go a level deeper for each bracket. They run on the
// worker's stack (`src/parse/host.ts`), which has room for the deepest line.

import { rustLines, rustTrim, utf8Len } from '../util/text.ts';
import {
  type IrDef,
  type IrFile,
  type IrNode,
  type IrType,
  type IrWorkspace,
  type Param,
  newDef,
  parseDefKind,
  parseForm,
  parseNodeKind,
  parsePassing,
  parseSharing,
} from './model.ts';

/** The most brackets a line nests in. A node with children is two of them, so
 * this is code about four thousand deep: past what anyone writes, and a third
 * of what the lints can follow down on the worker's stack. */
const MOST_NESTED = 8_192;

type Value = unknown;
type JsonMap = Record<string, Value>;

/** `workspace` as the text of a file. */
export function writeIr(workspace: IrWorkspace): string {
  let out = JSON.stringify({ version: workspace.version, producer: workspace.producer });
  out += '\n';
  for (const file of workspace.files) {
    out += JSON.stringify({ file: fileValue(file) });
    out += '\n';
  }
  for (const def of workspace.defs) {
    out += JSON.stringify({ def: defValue(def) });
    out += '\n';
  }
  return out;
}

/** How many brackets deep `line` nests, outside its strings. */
export function nesting(line: string): number {
  let depth = 0;
  let deepest = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === BACKSLASH) escaped = true;
      else if (c === QUOTE) quoted = false;
      continue;
    }
    if (c === QUOTE) quoted = true;
    else if (c === OPEN_BRACE || c === OPEN_BRACKET) {
      depth += 1;
      deepest = Math.max(deepest, depth);
    } else if (c === CLOSE_BRACE || c === CLOSE_BRACKET) depth = Math.max(0, depth - 1);
  }
  return deepest;
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;

/** JSON's whitespace, which is all a value may be surrounded by. */
function isJsonSpace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
}

/** Where the first value of `line` ends: as a stream of values is read, which
 * stops after one and leaves the rest. */
function firstValueEnd(line: string): number {
  let i = 0;
  while (i < line.length && isJsonSpace(line.charCodeAt(i))) i++;
  const first = line.charCodeAt(i);
  if (first !== OPEN_BRACE && first !== OPEN_BRACKET && first !== QUOTE) {
    while (i < line.length && !isJsonSpace(line.charCodeAt(i))) i++;
    return i;
  }
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === BACKSLASH) escaped = true;
      else if (c === QUOTE) {
        quoted = false;
        if (depth === 0) return i + 1;
      }
      continue;
    }
    if (c === QUOTE) quoted = true;
    else if (c === OPEN_BRACE || c === OPEN_BRACKET) depth += 1;
    else if (c === CLOSE_BRACE || c === CLOSE_BRACKET) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return line.length;
}

/** The value one line holds, as deep as `MOST_NESTED` lets its code nest. */
function parse(line: string): Value {
  const depth = nesting(line);
  if (depth > MOST_NESTED) throw `nested ${depth} deep, more than ${MOST_NESTED}`;
  const end = firstValueEnd(line);
  if (rustTrim(line.slice(0, end)) === '') throw 'no value';
  const value = parseJson(line.slice(0, end));
  if (rustTrim(line.slice(end)) !== '') throw `trailing characters at column ${utf8Len(line.slice(0, end)) + 1}`;
  return value;
}

function parseJson(text: string): Value {
  try {
    return JSON.parse(text) as Value;
  } catch (error) {
    throw (error as Error).message;
  }
}

/** The workspace a file's `text` holds; throws why it holds none. */
export function readIr(text: string): IrWorkspace {
  try {
    return readLines(text);
  } catch (error) {
    if (typeof error === 'string') throw new Error(error);
    throw error;
  }
}

function readLines(text: string): IrWorkspace {
  const lines = rustLines(text)
    .map((line, index) => [index, line] as const)
    .filter(([, line]) => rustTrim(line) !== '');
  const [first, ...rest] = lines;
  if (first === undefined) throw 'the file is empty';
  const header = (() => {
    try {
      return parseJson(first[1]);
    } catch (error) {
      throw `line 1: ${error}`;
    }
  })();
  const version = u32(get(header, 'version'));
  if (version === undefined) throw 'line 1: no version';
  const workspace: IrWorkspace = { version, producer: string(header, 'producer') ?? '', files: [], defs: [] };
  for (const [index, line] of rest) {
    try {
      const value = parse(line);
      const file = get(value, 'file');
      const def = get(value, 'def');
      if (file !== undefined) workspace.files.push(readFile(file));
      else if (def !== undefined) workspace.defs.push(readDef(def));
      else throw 'neither a file nor a def';
    } catch (error) {
      throw typeof error === 'string' ? `line ${index + 1}: ${error}` : error;
    }
  }
  return workspace;
}

function fileValue(file: IrFile): JsonMap {
  const map: JsonMap = {};
  map.path = file.path;
  map.lines = file.lines;
  map.module = file.module;
  putFlag(map, 'test', file.test);
  putFlag(map, 'bench', file.bench);
  if (file.body !== undefined) map.body = nodeValue(file.body);
  return map;
}

function readFile(value: Value): IrFile {
  const path = string(value, 'path');
  if (path === undefined) throw 'a file with no path';
  const lines = get(value, 'lines');
  const module = string(value, 'module');
  if (module === undefined) throw 'a file in no module';
  const body = get(value, 'body');
  return {
    path,
    lines: typeof lines === 'number' && Number.isInteger(lines) && lines >= 0 ? lines : 0,
    module,
    test: flag(value, 'test'),
    bench: flag(value, 'bench'),
    body: body === undefined ? undefined : readNode(body),
  };
}

function defValue(def: IrDef): JsonMap {
  const map: JsonMap = {};
  map.symbol = def.symbol;
  map.kind = def.kind;
  map.name = def.name;
  for (const [key, value] of [
    ['in', def.inside],
    ['of', def.of],
    ['file', def.file],
    ['language', def.language],
  ] as const) {
    if (value !== undefined) map[key] = value;
  }
  if (def.line !== 0) map.line = def.line;
  putFlag(map, 'test', def.test);
  putFlag(map, 'exported', def.exported);
  if (def.instances !== undefined) map.instances = def.instances;
  if (def.implements !== undefined) map.implements = typeValue(def.implements);
  if (def.ty !== undefined) map.type = typeValue(def.ty);
  putList(map, 'params', def.params.map(paramValue));
  putList(map, 'bounds', def.bounds.map(typeValue));
  putList(map, 'annotations', def.annotations.map(nodeValue));
  if (def.body !== undefined) map.body = nodeValue(def.body);
  return map;
}

function readDef(value: Value): IrDef {
  const symbol = string(value, 'symbol');
  if (symbol === undefined) throw 'a def with no symbol';
  const kindName = string(value, 'kind') ?? '';
  const kind = parseDefKind(kindName);
  if (kind === undefined) throw `\`${symbol}\` is a \`${kindName}\``;
  const name = string(value, 'name') ?? '';
  const def = newDef(symbol, kind, name);
  def.inside = string(value, 'in');
  def.of = string(value, 'of');
  def.file = string(value, 'file');
  def.line = number(value, 'line');
  def.language = string(value, 'language');
  def.test = flag(value, 'test');
  def.exported = flag(value, 'exported');
  def.instances = optional(string(value, 'instances'), parseSharing);
  def.implements = optional(get(value, 'implements'), readType);
  def.ty = optional(get(value, 'type'), readType);
  def.params = list(value, 'params', readParam);
  def.bounds = list(value, 'bounds', readType);
  def.annotations = list(value, 'annotations', readNode);
  def.body = optional(get(value, 'body'), readNode);
  return def;
}

function paramValue(param: Param): JsonMap {
  const map: JsonMap = {};
  map.name = param.name;
  if (param.ty !== undefined) map.type = typeValue(param.ty);
  putFlag(map, 'receiver', param.receiver);
  if (param.passing !== undefined) map.passing = param.passing;
  if (param.default !== undefined) map.default = nodeValue(param.default);
  return map;
}

function readParam(value: Value): Param {
  return {
    name: string(value, 'name') ?? '',
    ty: optional(get(value, 'type'), readType),
    receiver: flag(value, 'receiver'),
    passing: optional(string(value, 'passing'), parsePassing),
    default: optional(get(value, 'default'), readNode),
  };
}

function typeValue(ty: IrType): JsonMap {
  const map: JsonMap = {};
  map.name = ty.name;
  if (ty.symbol !== undefined) map.symbol = ty.symbol;
  if (ty.form !== undefined) map.form = ty.form;
  if (ty.sharing !== undefined) map.sharing = ty.sharing;
  if (ty.query !== undefined) map.query = nodeValue(ty.query);
  putList(map, 'args', ty.args.map(typeValue));
  map.line = ty.line;
  return map;
}

function readType(value: Value): IrType {
  return {
    name: string(value, 'name') ?? '',
    symbol: string(value, 'symbol'),
    form: optional(string(value, 'form'), parseForm),
    sharing: optional(string(value, 'sharing'), parseSharing),
    query: optional(get(value, 'query'), readNode),
    args: list(value, 'args', readType),
    line: number(value, 'line'),
  };
}

function nodeValue(node: IrNode): JsonMap {
  const map: JsonMap = {};
  map.kind = node.kind;
  map.line = node.line;
  if (node.name !== undefined) map.name = node.name;
  if (node.symbol !== undefined) map.symbol = node.symbol;
  if (node.ty !== undefined) map.type = typeValue(node.ty);
  if (node.qualifier !== undefined) map.qualifier = node.qualifier;
  putList(map, 'children', node.children.map(nodeValue));
  return map;
}

function readNode(value: Value): IrNode {
  const qualifier = string(value, 'qualifier');
  return {
    kind: parseNodeKind(string(value, 'kind') ?? ''),
    line: number(value, 'line'),
    name: string(value, 'name'),
    symbol: string(value, 'symbol'),
    ty: optional(get(value, 'type'), readType),
    qualifier: qualifier === 'import' || qualifier === 'namespace' ? qualifier : undefined,
    children: list(value, 'children', readNode),
  };
}

function putFlag(map: JsonMap, key: string, set: boolean): void {
  if (set) map[key] = true;
}

function putList(map: JsonMap, key: string, values: Value[]): void {
  if (values.length > 0) map[key] = values;
}

/** The field `key` of an object, `null` included; nothing for any other
 * value. */
function get(value: Value, key: string): Value | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return Object.hasOwn(value, key) ? (value as JsonMap)[key] : undefined;
}

function optional<T, U>(value: T | undefined, read: (value: T) => U | undefined): U | undefined {
  return value === undefined ? undefined : read(value);
}

function string(value: Value, key: string): string | undefined {
  const field = get(value, key);
  return typeof field === 'string' ? field : undefined;
}

/** A whole number that fits a `u32`. */
function u32(value: Value): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff ? value : undefined;
}

function number(value: Value, key: string): number {
  return u32(get(value, key)) ?? 0;
}

function flag(value: Value, key: string): boolean {
  return get(value, key) === true;
}

function list<T>(value: Value, key: string, read: (value: Value) => T): T[] {
  const field = get(value, key);
  if (field === undefined) return [];
  if (Array.isArray(field)) return field.map((item: Value) => read(item));
  throw `\`${key}\` is not a list`;
}
