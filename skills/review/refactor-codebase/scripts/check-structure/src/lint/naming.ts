// How the lints write what they report: places, names and counts.

import type { Program } from '../analysis/program.ts';
import type { Graph, ThingId } from '../graph/graph.ts';
import { separator as languageSeparator } from '../model/language.ts';
import type { NodeId, Tree } from '../model/tree.ts';
import { compareBytes, compareNumbers, compareTuple } from '../util/order.ts';
import { isAlphanumeric, lastChar } from '../util/text.ts';
import { HELD_IN_MIND, type Location } from './diagnostic.ts';

/** `file:line:1`, the shape rustc writes, so terminals and editors link it. */
export function clickable(location: Location): string {
  return `${location.file}:${location.line}:1`;
}

export function inScope(tree: Tree, scope: NodeId | undefined, node: NodeId): boolean {
  return scope === undefined || tree.isWithin(node, scope);
}

/** The separator a module's path uses: `/` for TypeScript, `::` for Rust. */
export function separator(tree: Tree, module: NodeId): string {
  const language = tree.node(module).language;
  return language === undefined ? '::' : languageSeparator(language);
}

/** `my_crate::kinds::Ready`, `app/src/queue/Queue`: where a thing is defined,
 * and its name there. */
export function fullName(program: Program, graph: Graph, thing: ThingId): string {
  const { item, home } = graph.things[thing]!;
  const name = withoutGenerics(program.items[item]!.name);
  return `${program.tree.display(home)}${separator(program.tree, home)}${name}`;
}

/** `a, b, c, +2 more`: at most `HELD_IN_MIND` of `names`. */
export function listed(names: readonly string[]): string {
  const shown = names.slice(0, HELD_IN_MIND).join(', ');
  const more = names.length - HELD_IN_MIND;
  return more > 0 ? `${shown}, +${more} more` : shown;
}

/** `1 module`, `2 modules`. */
export function counted(count: number, noun: string): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

/** `<Ready as Display>`: a name with generic arguments left out. */
export function withoutGenerics(name: string): string {
  let out = '';
  let depth = 0;
  for (const c of name) {
    if (c === '<' && (depth > 0 || endsInWord(out))) depth += 1;
    else if (c === '>' && depth > 0) depth -= 1;
    else if (depth > 0) continue;
    else out += c;
  }
  return out;
}

function endsInWord(text: string): boolean {
  const c = lastChar(text);
  return c !== undefined && (isAlphanumeric(c) || c === '_');
}

const compareRanked = compareTuple<[number, string]>(compareNumbers, compareBytes);

/** The first line of `module`'s primary non-test file, if it has one. */
export function moduleLocation(program: Program, module: NodeId): Location | undefined {
  let best: [number, string] | undefined;
  for (const file of program.files) {
    if (file.test || file.module !== module) continue;
    const path = file.path;
    const name = path.split('/').pop()!;
    const entry =
      path === 'src/lib.rs' ||
      path.endsWith('/src/lib.rs') ||
      ['index.ts', 'index.tsx', 'index.js', 'index.jsx', '__init__.py'].includes(name);
    let rank: number;
    if (entry) rank = 0;
    else if (path.endsWith('/mod.rs') || path.endsWith('src/main.rs')) rank = 1;
    else if (path.includes('/examples/')) rank = 3;
    else rank = 2;
    const key: [number, string] = [rank, path];
    if (best === undefined || compareRanked(key, best) < 0) best = key;
  }
  return best === undefined ? undefined : { file: best[1], line: 1 };
}
