// TOML values, read as `toml::Value` is: `get` finds a key of a table and
// nothing of anything else, and each `as…` says what a value holds.

import { parse, TomlDate } from '../../vendor/smol-toml/dist/index.js';

export type TomlValue = unknown;
export type TomlTable = { [key: string]: TomlValue };

/** The value `text` holds. Throws a message when it is no TOML. */
export function parseToml(text: string): TomlTable {
  return parse(text) as TomlTable;
}

export function asTable(value: TomlValue): TomlTable | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof TomlDate)
    ? (value as TomlTable)
    : undefined;
}

/** `Value::get`: the value at `key` of a table. */
export function tomlGet(value: TomlValue, key: string): TomlValue | undefined {
  const table = asTable(value);
  return table !== undefined && Object.hasOwn(table, key) ? table[key] : undefined;
}

export function asArray(value: TomlValue): TomlValue[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

export function asStr(value: TomlValue): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** The strings of an array, each other value left out: `as_array` then
 * `filter_map(as_str)`. */
export function strings(value: TomlValue): string[] {
  return (asArray(value) ?? []).flatMap((item) => (typeof item === 'string' ? [item] : []));
}
