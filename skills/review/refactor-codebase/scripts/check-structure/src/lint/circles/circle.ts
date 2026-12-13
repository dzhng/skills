// What `module-cycle` and `tangle` report of a circle: the ties between its
// members, the notes that say where each is written, and the shortest circle
// through the cheapest to draw.

import type { ItemId, Program, Reference } from '../../analysis/program.ts';
import type { NodeId } from '../../model/tree.ts';
import { compareBytes, compareNumbers, compareTuple, SortedMap, SortedSet } from '../../util/order.ts';
import { HELD_IN_MIND, type Location, type Picture, type Step } from '../diagnostic.ts';
import { clickable, counted, listed, withoutGenerics } from '../naming.ts';

type Site = [string, number];

const compareSites = compareTuple<Site>(compareBytes, compareNumbers);

/** The references by which one member of a circle knows another. */
export class Tie {
  readonly items = new SortedSet<ItemId>(compareNumbers);
  /** The items whose code holds them. */
  readonly holders = new SortedSet<ItemId>(compareNumbers);
  readonly sites = new SortedSet<Site>(compareSites);
  /** By each module it is written in, as its report counts them, its first
   * site there. */
  readonly written = new SortedMap<NodeId, Site>(compareNumbers);

  /** Adds `reference`, which is to `item` or to a wrapper of it, written in
   * `module`. */
  add(program: Program, item: ItemId, reference: Reference, module: NodeId): void {
    this.items.add(item);
    if (reference.holder !== undefined) this.holders.add(reference.holder);
    const site: Site = [program.files[reference.file]!.path, reference.line];
    const first = this.written.getOrInsert(module, () => site);
    if (compareSites(site, first) < 0) this.written.set(module, site);
    this.sites.add(site);
  }

  /** How many items it ties by: what cutting it takes. */
  cost(): number {
    return this.items.size;
  }

  site(): Location {
    const first = this.sites.values()[0];
    if (first === undefined) throw new Error('a tie has a site');
    return { file: first[0], line: first[1] };
  }

  /** `src/kinds.rs:2:1: `kinds` uses `socket` by 1 item: LIMIT`, and the first
   * site in each other module it is written in. */
  note(program: Program, verb: string, [user, used]: [string, string]): string {
    const site = this.site();
    const firsts = new SortedSet<Site>(compareSites);
    for (const first of this.written.values()) firsts.add(first);
    const elsewhere = firsts
      .values()
      .filter(([file, line]) => !(file === site.file && line === site.line))
      .map(([file, line]) => clickable({ file, line }));
    const also = elsewhere.length === 0 ? '' : `; also at ${listed(elsewhere)}`;
    return `${clickable(site)}: \`${user}\` ${verb} \`${used}\` by ${counted(this.items.size, 'item')}: ${listed(names(program, this.items))}${also}`;
  }

  /** The step of a circle from `member`, whose code it is in: what it uses of
   * the next, and the item whose code does, when that is one. */
  step(program: Program, member: string): Step {
    const items = grouped(names(program, this.items));
    const holders = names(program, this.holders);
    const uses = holders.length === 1 ? `${holders[0]} uses ${items}` : `uses ${items}`;
    return { member, site: this.site(), uses };
  }
}

/** `Stream::{self, new}, LIMIT`: `names`, with those under one name written
 * once, as a `use` declaration writes them. */
export function grouped(names: readonly string[]): string {
  const groups: [string, string[]][] = [];
  for (const name of names) {
    const at = name.indexOf('::');
    const [head, tail] = at < 0 ? [name, 'self'] : [name.slice(0, at), name.slice(at + 2)];
    const group = groups.find(([other]) => other === head);
    if (group !== undefined) group[1].push(tail);
    else groups.push([head, [tail]]);
  }
  const written = groups.map(([head, tails]) => {
    if (tails.length === 1) return tails[0] === 'self' ? head : `${head}::${tails[0]}`;
    return `${head}::{${listed(tails)}}`;
  });
  return listed(written);
}

function names(program: Program, items: SortedSet<ItemId>): string[] {
  return items.values().map((item) => withoutGenerics(program.items[item]!.name));
}

/** Two members, by name: the one whose code uses, and the one it uses. */
export type Tied = [string, string];

const compareTied = compareTuple<Tied>(compareBytes, compareBytes);

/** What is reported of a circle of `members` `noun`s, by the ties between them,
 * each by the names of the two it ties: where its cheapest tie is, a note for
 * each tie, and a picture of the shortest circle through the cheapest. The
 * ties of fewest items come first: they are the cheapest to cut. */
export function circleReport(
  program: Program,
  verb: string,
  noun: string,
  members: number,
  ties: [Tied, Tie][],
): [Location | undefined, string[], Picture] {
  ties.sort(([a, tieA], [b, tieB]) => compareNumbers(tieA.cost(), tieB.cost()) || compareTied(a, b));
  const notes = ties.slice(0, HELD_IN_MIND).map(([names, tie]) => tie.note(program, verb, names));
  if (ties.length > HELD_IN_MIND) notes.push(`and ${counted(ties.length - HELD_IN_MIND, 'more tie')}`);
  const circle = shortestCircle(ties);
  const steps = circle.map((at) => {
    const [[user], tie] = ties[at]!;
    return tie.step(program, user);
  });
  const leftOut = (
    [
      [members - circle.length, `more ${noun}`],
      [ties.length - circle.length, 'more tie'],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, noun]) => counted(count, noun));
  const rest = leftOut.length > 0 ? `not drawn: ${leftOut.join(', ')}` : undefined;
  const first = ties[0];
  return [first === undefined ? undefined : first[1].site(), notes, { kind: 'circle', steps, rest }];
}

/** The shortest circle through the first of `ties`, each by the names of the
 * two it ties: the indexes of the ties it takes, in order, the first first. Of
 * two as short, it takes the cheaper ties, which come first. */
export function shortestCircle<T>(ties: readonly [Tied, T][]): number[] {
  const [[start, end]] = ties[0]!;
  // By member, the tie it was first reached by, going out from `end`.
  const reached = new SortedMap<string, number | undefined>(compareBytes);
  reached.set(end, undefined);
  const queue = [end];
  for (let at = queue.shift(); at !== undefined && at !== start; at = queue.shift()) {
    ties.forEach(([[user, used]], index) => {
      if (user === at && !reached.has(used)) {
        reached.set(used, index);
        queue.push(used);
      }
    });
  }
  const circle: number[] = [];
  let at = start;
  for (let index = reached.get(at); index !== undefined; index = reached.get(at)) {
    circle.push(index);
    at = ties[index]![0][0];
  }
  circle.push(0);
  circle.reverse();
  return circle;
}
