// The path operations resolution is written in, as `Path` and `PathBuf` do
// them: joining a subpath folds its `.` and `..` lexically, and an extension
// is added or replaced on the text.

import { realpathSync } from 'node:fs';
import { ioErrorMessage } from '../../../util/io.ts';
import { components, extension, joinPath, parentOf } from '../../../util/path.ts';
import { ResolveError } from './error.ts';

/** `subpath` resolved against `base`, its `.` and `..` folded without I/O. An
 * absolute or empty `subpath` is returned as it is. */
export function normalizeWith(base: string, subpath: string): string {
  const parts = components(subpath);
  const head = parts[0];
  if (head === undefined || head.kind === 'root') return subpath;
  let out = base;
  for (const part of parts) out = pushNormalized(out, part.kind, part.text);
  return out;
}

function pushNormalized(path: string, kind: string, text: string): string {
  switch (kind) {
    case 'current':
      return path;
    case 'parent':
      return parentOf(path) ?? path;
    default:
      return joinPath(path, text);
  }
}

/** `normalize_relative`: `.` dropped, `..` folded where it can be and kept
 * where it climbs above the start. */
export function normalizeRelative(path: string): string {
  let out = '';
  for (const part of components(path)) {
    if (part.kind === 'parent') {
      const above = parentOf(out);
      out = above === undefined ? joinPath(out, '..') : above;
    } else if (part.kind !== 'current') {
      out = part.kind === 'root' ? '/' : joinPath(out, part.text);
    }
  }
  return out;
}

/** `path` with `ext` (`.ts`) appended to its text. */
export function addExtension(path: string, ext: string): string {
  return `${path}${ext}`;
}

/** `path` with its extension, if any, replaced by `ext` (`.ts`). */
export function replaceExtension(path: string, ext: string): string {
  const previous = extension(path);
  return `${previous === undefined ? path : path.slice(0, path.length - previous.length - 1)}${ext}`;
}

/** Whether a component of `path` is `node_modules`. */
export function insideNodeModules(path: string): boolean {
  return components(path).some((part) => part.kind === 'normal' && part.text === 'node_modules');
}

/** Whether the last component of `path` is `node_modules`. */
export function isNodeModules(path: string): boolean {
  const last = components(path).at(-1);
  return last?.kind === 'normal' && last.text === 'node_modules';
}

/** A specifier split into its path, its `?query` and its `#fragment`. A `#`
 * written `\0#` belongs to the path. */
export type Specifier = { path: string; query: string | undefined; fragment: string | undefined };

/** Throws a `specifier` error for an empty specifier or path. */
export function parseSpecifier(specifier: string): Specifier {
  if (specifier === '') throw new ResolveError('specifier', specifier);
  const offset = specifier.startsWith('/') || specifier.startsWith('.') || specifier.startsWith('#') ? 1 : 0;
  const parsed = parseQueryFragment(specifier, offset);
  if (parsed.path === '') throw new ResolveError('specifier', specifier);
  return parsed;
}

function parseQueryFragment(specifier: string, skip: number): Specifier {
  const rest = specifier.slice(skip);
  if (!rest.includes('?') && !rest.includes('#')) return { path: specifier, query: undefined, fragment: undefined };
  let queryStart: number | undefined;
  let fragmentStart: number | undefined;
  let prev = specifier[0];
  const escaped: number[] = [];
  for (let i = skip; i < specifier.length; i++) {
    const c = specifier[i];
    if (c === '?' && queryStart === undefined) queryStart = i;
    if (c === '#') {
      if (prev === '\0') {
        escaped.push(i - 1);
      } else {
        fragmentStart = i;
        break;
      }
    }
    prev = c;
  }
  let path = specifier;
  let query: string | undefined;
  let fragment: string | undefined;
  if (queryStart !== undefined && fragmentStart !== undefined) {
    path = specifier.slice(0, queryStart);
    query = specifier.slice(queryStart, fragmentStart);
    fragment = specifier.slice(fragmentStart);
  } else if (queryStart !== undefined) {
    path = specifier.slice(0, queryStart);
    query = specifier.slice(queryStart);
  } else if (fragmentStart !== undefined) {
    path = specifier.slice(0, fragmentStart);
    fragment = specifier.slice(fragmentStart);
  }
  if (escaped.length > 0) path = path.split('').filter((_, i) => !escaped.includes(i)).join('');
  return { path, query, fragment };
}

/** The real path of `path`. */
export function canonicalize(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    throw new ResolveError('io', `${path}: ${ioErrorMessage(error)}`);
  }
}
