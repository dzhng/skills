// Paths as Rust's `Path` reads them, which `node:path` does not: joining keeps
// `..` and `.` as written, and comparing and stripping go by components, so
// `a//b/./c` is `a/b/c` there but `a/../b` stays as it is.

import { compareBytes, compareSequence } from '../util/order.ts';

/** One component of a path: `/` for the root, `.` for a leading one, `..`,
 * or a name. */
export type Component = { kind: 'root' | 'current' | 'parent' | 'normal'; text: string };

/** `Path::components`: repeated and trailing separators and every `.` but a
 * leading one left out. */
export function components(path: string): Component[] {
  const parts: Component[] = [];
  if (path.startsWith('/')) parts.push({ kind: 'root', text: '/' });
  const segments = path.split('/');
  segments.forEach((segment, index) => {
    if (segment === '') return;
    if (segment === '.') {
      if (index === 0) parts.push({ kind: 'current', text: '.' });
      return;
    }
    parts.push({ kind: segment === '..' ? 'parent' : 'normal', text: segment });
  });
  return parts;
}

const RANK = { root: 0, current: 1, parent: 2, normal: 3 } as const;

const compareComponents = compareSequence<Component>((a, b) =>
  a.kind !== b.kind ? RANK[a.kind] - RANK[b.kind] : compareBytes(a.text, b.text),
);

/** Orders paths as `Path`'s `Ord` does: component by component. */
export function comparePaths(a: string, b: string): number {
  return compareComponents(components(a), components(b));
}

function render(parts: Component[]): string {
  if (parts.length === 0) return '';
  const rooted = parts[0]!.kind === 'root';
  const rest = (rooted ? parts.slice(1) : parts).map((part) => part.text).join('/');
  return rooted ? `/${rest}` : rest;
}

/** `PathBuf::join`: an absolute `path` replaces `base`. */
export function joinPath(base: string, path: string): string {
  if (path.startsWith('/') || base === '') return path;
  return base.endsWith('/') ? `${base}${path}` : `${base}/${path}`;
}

/** `Path::strip_prefix`: what is left of `path` past `base`, by components,
 * or `undefined` when `base` does not lead it. */
export function stripPrefix(path: string, base: string): string | undefined {
  const own = components(path);
  const lead = components(base);
  if (lead.length > own.length) return undefined;
  for (let i = 0; i < lead.length; i++) {
    if (lead[i]!.kind !== own[i]!.kind || lead[i]!.text !== own[i]!.text) return undefined;
  }
  return render(own.slice(lead.length));
}

/** `Path::parent`: `undefined` for the root and for an empty path. */
export function parentOf(path: string): string | undefined {
  const parts = components(path);
  const last = parts[parts.length - 1];
  if (last === undefined || last.kind === 'root') return undefined;
  return render(parts.slice(0, -1));
}

/** `Path::ancestors`: `path`, then each parent up to the root. */
export function ancestors(path: string): string[] {
  const all: string[] = [];
  for (let at: string | undefined = path; at !== undefined; at = parentOf(at)) all.push(at);
  return all;
}

/** `Path::file_name`: the last component, when it is a name. */
export function fileName(path: string): string | undefined {
  const last = components(path).at(-1);
  return last?.kind === 'normal' ? last.text : undefined;
}

/** `Path::file_stem`: the file name before its last `.`, unless that `.` leads
 * it. */
export function fileStem(path: string): string | undefined {
  const name = fileName(path);
  if (name === undefined) return undefined;
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? name : name.slice(0, dot);
}

/** `Path::extension`: what follows the file name's last `.`, unless that `.`
 * leads it. */
export function extension(path: string): string | undefined {
  const name = fileName(path);
  if (name === undefined) return undefined;
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? undefined : name.slice(dot + 1);
}

/** Each component, `/`-joined: a path as the IR writes it. */
export function slashPath(path: string): string {
  return components(path)
    .map((part) => part.text)
    .join('/');
}

/** A path relative to `base`, `/`-separated, with `.` components removed.
 * Empty when `path` is not under `base` or climbs out with `..`. */
export function relativePath(base: string, path: string): string {
  const relative = stripPrefix(path, base);
  if (relative === undefined) return '';
  const parts: string[] = [];
  for (const part of components(relative)) {
    if (part.kind === 'normal') parts.push(part.text);
    else if (part.kind !== 'current') return '';
  }
  return parts.join('/');
}
