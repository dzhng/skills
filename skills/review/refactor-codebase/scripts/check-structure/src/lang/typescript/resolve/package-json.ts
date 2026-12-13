// A `package.json` as resolution reads it: its name, its main fields and its
// `exports` and `imports` maps.

import { parentOf } from '../../../workspace/path.ts';
import { ResolveError } from './error.ts';
import { isAsciiWhitespace } from './jsonc.ts';

const STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export type JsonObject = { [key: string]: unknown };

export type PackageJson = {
  /** Where it was found, `package.json` included. */
  path: string;
  /** The same, its symlinks followed. */
  realpath: string;
  value: unknown;
};

/** Parses a `package.json`. Throws a `json` error for an empty or invalid
 * file. */
export function parsePackageJson(path: string, realpath: string, bytes: Uint8Array): PackageJson {
  const json = replaceBomWithWhitespace(bytes);
  if (json.every(isAsciiWhitespace)) throw new ResolveError('json', `${path}: File is empty`);
  let value: unknown;
  try {
    value = JSON.parse(STRICT.decode(json));
  } catch (error) {
    throw new ResolveError('json', `${path}: ${(error as Error).message}`);
  }
  return { path, realpath, value };
}

/** A UTF-8 byte order mark replaced with three spaces. */
export function replaceBomWithWhitespace(bytes: Uint8Array): Uint8Array {
  if (bytes[0] !== 0xef || bytes[1] !== 0xbb || bytes[2] !== 0xbf) return bytes;
  const copy = new Uint8Array(bytes);
  copy.fill(0x20, 0, 3);
  return copy;
}

export function asObject(value: unknown): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonObject) : undefined;
}

/** The value of `key` in `object`, absent keys `undefined`, a `null` kept. */
export function get(object: JsonObject, key: string): unknown {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

function field(pkg: PackageJson, key: string): unknown {
  const object = asObject(pkg.value);
  return object === undefined ? undefined : get(object, key);
}

/** The directory the file is really in. */
export function packageDirectory(pkg: PackageJson): string {
  return parentOf(pkg.realpath)!;
}

export function packageName(pkg: PackageJson): string | undefined {
  const name = field(pkg, 'name');
  return typeof name === 'string' ? name : undefined;
}

/** The string values of `mainFields`, in their order. */
export function mainFields(pkg: PackageJson, fields: readonly string[]): string[] {
  return fields.map((name) => field(pkg, name)).filter((value): value is string => typeof value === 'string');
}

/** The `exports` field, `null` included, if the file has one. */
export function exportsFields(pkg: PackageJson): unknown[] {
  const object = asObject(pkg.value);
  return object !== undefined && Object.hasOwn(object, 'exports') ? [object.exports] : [];
}

/** The `imports` field, if it is an object. */
export function importsFields(pkg: PackageJson): JsonObject[] {
  const imports = asObject(field(pkg, 'imports'));
  return imports === undefined ? [] : [imports];
}
