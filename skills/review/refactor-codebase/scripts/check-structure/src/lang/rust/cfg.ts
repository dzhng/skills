// `#[cfg(..)]` evaluation and Cargo feature resolution for Rust sources.
//
// Every predicate is evaluated twice: once for a normal (non-test) build and
// once for a test build. A module that only the test build compiles is test
// code; a module no build compiles is skipped entirely. Custom `--cfg` flags
// are read from `CARGO_ENCODED_RUSTFLAGS` / `RUSTFLAGS`, and unknown
// predicates evaluate to false (matching `rustc`).

import type { Node } from '../../../vendor/web-tree-sitter/tree-sitter.js';
import type { SourceText } from '../../parse/grammars.ts';
import { compareBytes, SortedMap, SortedSet } from '../../util/order.ts';
import { readToStringOk, isFile } from '../../util/io.ts';
import { asciiLower, rustTrim, splitWhitespace } from '../../util/text.ts';
import { type Configuration, hostArch } from '../../workspace/configuration.ts';
import { joinPath, parentOf } from '../../workspace/path.ts';
import { asArray, asTable, parseToml, strings, type TomlValue, tomlGet } from '../../workspace/toml.ts';

/** Whether code behind an attribute is built normally and/or for tests. */
export type Cfg = {
  /** Built when the crate is built normally. */
  readonly normal: boolean;
  /** Built when the crate is built for tests. */
  readonly test: boolean;
};

export const ALWAYS: Cfg = { normal: true, test: true };
export const NEVER: Cfg = { normal: false, test: false };
/** `cfg(test)`: built only when testing. */
export const FOR_TESTS: Cfg = { normal: false, test: true };

export function and(a: Cfg, b: Cfg): Cfg {
  return { normal: a.normal && b.normal, test: a.test && b.test };
}

export function or(a: Cfg, b: Cfg): Cfg {
  return { normal: a.normal || b.normal, test: a.test || b.test };
}

export function negate(cfg: Cfg): Cfg {
  return { normal: !cfg.normal, test: !cfg.test };
}

/** Built in at least one of the two configurations. */
export function built(cfg: Cfg): boolean {
  return cfg.normal || cfg.test;
}

export function fromBool(value: boolean): Cfg {
  return value ? ALWAYS : NEVER;
}

/** One attribute, decoded from `#[..]` without its delimiters. */
export type Attr = {
  /** Attribute path, e.g. `cfg`, `path`, `test`, `tokio::test`, `cfg_attr`. */
  name: string;
  /** `name = "value"`. */
  value: string | undefined;
  /** `name(..)` arguments, exactly as written. */
  args: string | undefined;
};

/** Decode the text of one attribute: `cfg(test)`, `path = "x.rs"`, `test`. */
export function parseAttr(source: string): Attr | undefined {
  const text = rustTrim(source);
  if (text === '') return undefined;
  const found = text.search(/[(=]/);
  const nameEnd = found < 0 ? text.length : found;
  const name = rustTrim(text.slice(0, nameEnd));
  if (name === '') return undefined;
  const rest = text.slice(nameEnd);
  if (rest.startsWith('=')) {
    return { name, value: unquote(rustTrim(rest.slice(1))), args: undefined };
  }
  if (rest.startsWith('(')) {
    const inner = rest.slice(1);
    if (!inner.endsWith(')')) return { name, value: undefined, args: undefined };
    return { name, value: undefined, args: rustTrim(inner.slice(0, -1)) };
  }
  return { name, value: undefined, args: undefined };
}

/** Attributes that mark test code: `#[test]`, `#[tokio::test]`, ... */
export function isTestAttr(attr: Attr): boolean {
  return attr.name === 'test' || attr.name.split('::').at(-1) === 'test';
}

/** What `#[cfg(..)]` and `#[cfg_attr(..)]` see: the target, enabled features,
 * and any custom `--cfg` flags from `CARGO_ENCODED_RUSTFLAGS` / `RUSTFLAGS`. */
export class CfgContext {
  targetOs: string;
  targetFamily: string;
  targetArch: string;
  targetPointerWidth: string;
  targetVendor: string;
  targetEndian: string;
  targetEnv: string;
  features: SortedSet<string>;
  customCfgs: SortedSet<string>;
  customValues: SortedMap<string, SortedSet<string>>;

  constructor(cargo: Configuration, features: SortedSet<string>, env: NodeJS.ProcessEnv = process.env) {
    const [arch, vendor, width, endian, targetEnv] = targetDetails(cargo);
    const [customCfgs, customValues] = rustflagsCfgs(env);
    this.targetOs = cargo.targetOs();
    this.targetFamily = cargo.targetFamily();
    this.targetArch = arch;
    this.targetPointerWidth = width;
    this.targetVendor = vendor;
    this.targetEndian = endian;
    this.targetEnv = targetEnv;
    this.features = features;
    this.customCfgs = customCfgs;
    this.customValues = customValues;
  }

  /** The value of one cfg key, for the normal and test configurations. */
  key(name: string): Cfg {
    switch (name) {
      case 'test':
        return FOR_TESTS;
      case 'unix':
        return fromBool(this.targetFamily === 'unix');
      case 'windows':
        return fromBool(this.targetFamily === 'windows');
      case 'debug_assertions':
      case 'target_thread_local':
      case 'target_has_atomic':
        return ALWAYS;
      case 'miri':
      case 'clippy':
      case 'docsrs':
      case 'doc':
      case 'doctest':
      case 'rust_analyzer':
        return NEVER;
      default:
        return fromBool(this.customCfgs.has(name));
    }
  }

  /** The value of `name = "value"`. */
  value(name: string, value: string): Cfg {
    switch (name) {
      case 'feature':
        return fromBool(this.features.has(value));
      case 'target_os':
        return fromBool(this.targetOs === value);
      case 'target_family':
        return fromBool(this.targetFamily === value);
      case 'target_arch':
        return fromBool(this.targetArch === value);
      case 'target_pointer_width':
        return fromBool(this.targetPointerWidth === value);
      case 'target_vendor':
        return fromBool(this.targetVendor === value);
      case 'target_endian':
        return fromBool(this.targetEndian === value);
      case 'target_env':
        return fromBool(this.targetEnv === value);
      case 'panic':
        return fromBool(value === 'unwind');
      case 'target_feature':
      case 'target_has_atomic':
        return ALWAYS;
      default:
        return fromBool(this.customValues.get(name)?.has(value) ?? false);
    }
  }

  /** Evaluate the argument text of one `cfg(..)` attribute. */
  eval(args: string): Cfg {
    // Malformed or empty: include rather than lose code.
    return new Predicates(args).expression(this) ?? ALWAYS;
  }
}

/** The text after the last element of a comma-separated list at depth zero. */
function splitFirst(args: string): [string, string] | undefined {
  let depth = 0;
  let quote = false;
  for (let at = 0; at < args.length; at++) {
    const ch = args[at];
    if (ch === '"') quote = !quote;
    else if (quote) continue;
    else if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (ch === ',' && depth === 0) return [rustTrim(args.slice(0, at)), rustTrim(args.slice(at + 1))];
  }
  return undefined;
}

/** The `#[cfg(..)]` attributes of `attrs`, ANDed together. */
export function ofAttrs(attrs: readonly Attr[], ctx: CfgContext): Cfg {
  let cfg = ALWAYS;
  for (const attr of attrs) {
    if (attr.name !== 'cfg' || attr.args === undefined) continue;
    cfg = and(cfg, ctx.eval(attr.args));
  }
  return cfg;
}

/** `#[test]`, `#[cfg(test)]`, `#[cfg(all(test, ..))]` among `attrs`.
 * `#[cfg(any(test, miri))]` does not imply `test` and is not test-only. */
export function marksTest(attrs: readonly Attr[], _ctx: CfgContext): boolean {
  return attrs.some(isTestAttr) || impliesTestAttrs(attrs);
}

/** Whether `attrs` carries a `#[cfg(..)]` that only holds when `test` does:
 * `test`, an `all` containing one, or a non-empty `any` of only such
 * predicates. */
export function impliesTestAttrs(attrs: readonly Attr[]): boolean {
  return attrs.some((attr) => attr.name === 'cfg' && attr.args !== undefined && impliesTestPredicate(attr.args));
}

function impliesTestPredicate(args: string): boolean {
  return new Predicates(args).impliesTest() ?? false;
}

/** The active `#[path = ".."]` attribute of `attrs`, whether written directly
 * or through an active `#[cfg_attr(.., path = "..")]`. */
export function pathOf(attrs: readonly Attr[], ctx: CfgContext): string | undefined {
  for (const attr of attrs) {
    if (attr.name === 'path' && attr.value !== undefined) return attr.value;
    if (attr.name === 'cfg_attr') {
      if (attr.args === undefined) continue;
      const split = splitFirst(attr.args);
      if (split === undefined) continue;
      const [condition, rest] = split;
      if (!ctx.eval(condition).normal) continue;
      const inner = parseAttr(rest);
      if (inner === undefined) continue;
      if (inner.name === 'path') return inner.value;
    }
  }
  return undefined;
}

/** The text of `node` in `source`, read at the node's own place. */
function textIn(node: Node, source: SourceText): string {
  return source.slice(node.startIndex, node.endIndex);
}

/** The inner attributes (`#![..]`) at the top of a file or inline module
 * body. */
export function innerAttributesOf(node: Node, source: SourceText): Attr[] {
  const attributes: Attr[] = [];
  for (const child of node.namedChildren) {
    if (child === null) continue;
    const kind = child.type;
    if (kind === 'inner_attribute_item') {
      const inner = child.namedChild(0);
      const attr = inner === null ? undefined : parseAttr(textIn(inner, source));
      if (attr !== undefined) attributes.push(attr);
    } else if (kind !== 'line_comment' && kind !== 'block_comment') {
      break;
    }
  }
  return attributes;
}

/** The attributes written before `node`, comments aside, in source order. */
export function attributesOf(node: Node, source: SourceText): Attr[] {
  const attributes: Attr[] = [];
  for (let current = node.previousNamedSibling; current !== null; current = current.previousNamedSibling) {
    const kind = current.type;
    if (kind === 'attribute_item') {
      const inner = current.namedChild(0);
      const attr = inner === null ? undefined : parseAttr(textIn(inner, source));
      if (attr !== undefined) attributes.push(attr);
    } else if (kind !== 'line_comment' && kind !== 'block_comment') {
      break;
    }
  }
  return attributes.reverse();
}

/** Rust's `u8::is_ascii_whitespace`. */
function isAsciiWhitespace(c: string | undefined): boolean {
  return c === ' ' || c === '\t' || c === '\n' || c === '\f' || c === '\r';
}

function isIdentChar(c: string | undefined): boolean {
  return c !== undefined && /^[A-Za-z0-9_]$/.test(c);
}

/** A tiny recursive-descent parser for cfg predicates. */
class Predicates {
  private readonly text: string;
  private at = 0;

  constructor(text: string) {
    this.text = text;
  }

  expression(ctx: CfgContext): Cfg | undefined {
    this.space();
    const name = this.ident();
    if (name === undefined) return undefined;
    this.space();
    switch (this.text[this.at]) {
      case '=': {
        this.at += 1;
        this.space();
        const value = this.string();
        if (value === undefined) return undefined;
        return ctx.value(name, value);
      }
      case '(': {
        this.at += 1;
        const parts: Cfg[] = [];
        for (;;) {
          this.space();
          if (this.text[this.at] === ')') {
            this.at += 1;
            break;
          }
          const part = this.expression(ctx);
          if (part === undefined) return undefined;
          parts.push(part);
          this.space();
          const next = this.text[this.at];
          if (next === ',') this.at += 1;
          else if (next === ')') {
            this.at += 1;
            break;
          } else return undefined;
        }
        switch (name) {
          case 'all':
            return parts.reduce(and, ALWAYS);
          case 'any':
            return parts.reduce(or, NEVER);
          case 'not':
            return parts.length === 1 ? negate(parts[0]!) : ALWAYS;
          default:
            return ALWAYS;
        }
      }
      default:
        return ctx.key(name);
    }
  }

  impliesTest(): boolean | undefined {
    this.space();
    const name = this.ident();
    if (name === undefined) return undefined;
    this.space();
    switch (this.text[this.at]) {
      case '=': {
        this.at += 1;
        this.space();
        if (this.string() === undefined) return undefined;
        return false;
      }
      case '(': {
        this.at += 1;
        const parts: boolean[] = [];
        for (;;) {
          this.space();
          if (this.text[this.at] === ')') {
            this.at += 1;
            break;
          }
          const part = this.impliesTest();
          if (part === undefined) return undefined;
          parts.push(part);
          this.space();
          const next = this.text[this.at];
          if (next === ',') this.at += 1;
          else if (next === ')') {
            this.at += 1;
            break;
          } else return undefined;
        }
        switch (name) {
          case 'all':
            return parts.some((p) => p);
          case 'any':
            return parts.length > 0 && parts.every((p) => p);
          default:
            return false;
        }
      }
      default:
        return name === 'test';
    }
  }

  private space(): void {
    while (isAsciiWhitespace(this.text[this.at])) this.at += 1;
  }

  private ident(): string | undefined {
    this.space();
    const start = this.at;
    while (isIdentChar(this.text[this.at])) this.at += 1;
    return this.at > start ? this.text.slice(start, this.at) : undefined;
  }

  private string(): string | undefined {
    if (this.text[this.at] !== '"') return undefined;
    this.at += 1;
    const start = this.at;
    while (this.at < this.text.length && this.text[this.at] !== '"') this.at += 1;
    const value = this.text.slice(start, this.at);
    this.at += 1;
    return value;
  }
}

/** The best guesses for a target's architecture, vendor, pointer width,
 * endianness, and env. */
function targetDetails(cargo: Configuration): [string, string, string, string, string] {
  const triple = asciiLower(cargo.targetTriple() ?? '');
  const parts = triple.split('-');
  const arch = parts[0] !== undefined && parts[0] !== '' ? parts[0] : hostArch();
  const vendor = parts[1] ?? 'unknown';
  let width: string;
  if (arch.includes('64') || arch === 'x86_64' || arch === 'aarch64') width = '64';
  else if (arch.includes('32') || ['x86', 'i386', 'i586', 'i686', 'arm'].includes(arch)) width = '32';
  else if (hostArch().includes('64')) width = '64';
  else width = '32';
  const endian =
    (arch.startsWith('mips') && !arch.startsWith('mipsel')) ||
    (arch.startsWith('powerpc') && !arch.startsWith('powerpc64le')) ||
    arch.startsWith('s390') ||
    arch.startsWith('sparc')
      ? 'big'
      : 'little';
  let env: string;
  if (triple.includes('musl')) env = 'musl';
  else if (triple.includes('msvc')) env = 'msvc';
  else if (triple.includes('gnu')) env = 'gnu';
  else if (cargo.targetOs() === 'windows') env = 'msvc';
  else if (cargo.targetOs() === 'linux') env = 'gnu';
  else env = '';
  return [arch, vendor, width, endian, env];
}

type CustomCfgs = [SortedSet<string>, SortedMap<string, SortedSet<string>>];

/** Custom `--cfg` flags from `CARGO_ENCODED_RUSTFLAGS` (takes precedence) or
 * `RUSTFLAGS`. */
export function rustflagsCfgs(env: NodeJS.ProcessEnv): CustomCfgs {
  const encoded = env.CARGO_ENCODED_RUSTFLAGS;
  if (encoded !== undefined && encoded !== '') return parseRustflagsCfgs(encoded.split('\x1f'));
  const flags = env.RUSTFLAGS;
  if (flags !== undefined && flags !== '') {
    return parseRustflagsCfgs(splitWhitespace(flags));
  }
  return [new SortedSet(compareBytes), new SortedMap(compareBytes)];
}

export function parseRustflagsCfgs(args: readonly string[]): CustomCfgs {
  const keys = new SortedSet<string>(compareBytes);
  const values = new SortedMap<string, SortedSet<string>>(compareBytes);
  for (let index = 0; index < args.length; index++) {
    let spec: string | undefined;
    if (args[index] === '--cfg') {
      index += 1;
      spec = args[index];
    } else if (args[index]!.startsWith('--cfg=')) {
      spec = args[index]!.slice('--cfg='.length);
    }
    if (spec === undefined) continue;
    spec = rustTrim(spec);
    const equals = spec.indexOf('=');
    if (equals >= 0) {
      const key = rustTrim(spec.slice(0, equals));
      const value = unquote(rustTrim(spec.slice(equals + 1)));
      if (key !== '') values.getOrInsert(key, () => new SortedSet(compareBytes)).add(value);
    } else if (spec !== '') {
      keys.add(spec);
    }
  }
  return [keys, values];
}

/** Strip the quotes of a string literal, including raw strings. */
function unquote(source: string): string {
  const value = rustTrim(source);
  if (value.startsWith('"')) {
    const rest = value.slice(1);
    return rest.endsWith('"') ? rest.slice(0, -1) : rest;
  }
  if (value.startsWith('r')) {
    let rest = value.slice(1);
    const hashes = rest.length - rest.replace(/^#+/, '').length;
    rest = rest.slice(hashes);
    if (rest.startsWith('"')) {
      const inner = rest.slice(1);
      const closing = `"${'#'.repeat(hashes)}`;
      if (inner.endsWith(closing)) return inner.slice(0, inner.length - closing.length);
    }
  }
  return value;
}

/** The features enabled for a package whose manifest is `manifest`. */
export function enabledFeatures(manifest: TomlValue, cargo: Configuration): SortedSet<string> {
  const table = asTable(tomlGet(manifest, 'features')) ?? {};
  const entries = new SortedMap<string, string[]>(compareBytes);
  for (const [name, list] of Object.entries(table)) {
    entries.set(name, asArray(list) === undefined ? [] : strings(list));
  }
  const enabled = new SortedSet<string>(compareBytes);
  const queue: string[] = [];
  if (!cargo.noDefaultFeaturesSelected() && entries.has('default')) queue.push('default');
  queue.push(...cargo.featureNames());
  if (cargo.allFeaturesSelected()) queue.push(...entries.keys());
  for (let feature = queue.pop(); feature !== undefined; feature = queue.pop()) {
    if (!enabled.add(feature)) continue;
    const list = entries.get(feature);
    if (list === undefined) continue;
    for (const entry of list) {
      if (entry.includes('/') || entry.startsWith('dep:')) continue;
      if (!enabled.has(entry)) queue.push(entry);
    }
  }
  return enabled;
}

const FEATURES = new Map<string, SortedSet<string>>();

function featureSet(names: readonly string[]): SortedSet<string> {
  const set = new SortedSet<string>(compareBytes);
  for (const name of names) set.add(name);
  return set;
}

/** The features enabled for the package that owns `file`. */
export function featuresForFile(file: string, cargo: Configuration): SortedSet<string> {
  const manifest = nearestManifest(file);
  if (manifest === undefined) return featureSet(cargo.featureNames());
  const key = JSON.stringify([manifest, cargo.toString()]);
  const cached = FEATURES.get(key);
  if (cached !== undefined) return cached;
  const text = readToStringOk(manifest);
  let value: TomlValue | undefined;
  if (text !== undefined) {
    try {
      value = parseToml(text);
    } catch {
      value = undefined;
    }
  }
  const features = value === undefined ? featureSet(cargo.featureNames()) : enabledFeatures(value, cargo);
  FEATURES.set(key, features);
  return features;
}

/** The closest `Cargo.toml` above `file`. */
export function nearestManifest(file: string): string | undefined {
  for (let directory = parentOf(file); directory !== undefined; directory = parentOf(directory)) {
    const candidate = joinPath(directory, 'Cargo.toml');
    if (isFile(candidate)) return candidate;
  }
  return undefined;
}
