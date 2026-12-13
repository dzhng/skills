// Who knows what. A thing is a type with everything written for it (its
// fields, variants, associated items and methods, wherever their `impl` blocks
// are), a free function, or a free constant or static. A use is a reference
// from non-test code to an item of a non-test thing, seen through wrappers: a
// use of a forwarder is a use of the function at the end of its chain and a
// read of the fields of `self` the chain calls on, a use of an accessor is a
// use of its fields, and what a wrapper's own item names is no one's use. A
// thing knows another if its code uses one of the other's items; things that
// know each other in a circle are a tangle.

import type { ItemId, Program, Reference } from '../analysis/program.ts';
import type { NodeId } from '../model/tree.ts';
import { circles } from './components.ts';

/** An index of `Graph.things`. */
export type ThingId = number;

/** An index of `Graph.tangles`. */
export type TangleId = number;

export interface Thing {
  /** The type, function, or constant. */
  item: ItemId;
  /** The module it is defined in, which is also its methods' home. */
  home: NodeId;
}

export interface Use {
  /** The reference, by its place in the program's. */
  reference: number;
  /** The thing whose code holds the reference: the function, type, field or
   * constant it is in, or that one's type. */
  user: ThingId | undefined;
  /** What is used, past wrappers. */
  item: ItemId;
  /** The wrapper the reference names, if it names one. */
  through: ItemId | undefined;
  /** For a field: the user only reads its value, directly or through wrappers
   * that hand out nothing else. */
  copies: boolean;
}

export class Graph {
  /** By `ThingId`. */
  readonly things: Thing[];
  /** By `ItemId`: the thing each item is part of. */
  readonly thingOf: (ThingId | undefined)[];
  readonly uses: Use[];
  /** Each set of two or more things that know each other in a circle, sorted,
   * by `TangleId`. */
  readonly tangles: ThingId[][];
  /** By `ThingId`: the tangle each thing is in. */
  readonly tangleOf: (TangleId | undefined)[];

  constructor(program: Program) {
    const [things, thingOf] = thingsOf(program);
    const found = uses(program, thingOf);
    const knows: number[][] = things.map(() => []);
    for (const usage of found) {
      const used = thingOf[usage.item];
      if (usage.user !== undefined && used !== undefined && usage.user !== used) knows[usage.user]!.push(used);
    }
    const tangles = circles(knows);
    const tangleOf: (TangleId | undefined)[] = things.map(() => undefined);
    tangles.forEach((members, index) => {
      for (const member of members) tangleOf[member] = index;
    });
    this.things = things;
    this.thingOf = thingOf;
    this.uses = found;
    this.tangles = tangles;
    this.tangleOf = tangleOf;
  }
}

/** Each thing, and the thing each item is part of: the item at the top of its
 * chain of parents, if that is a non-test type, function or constant. */
function thingsOf(program: Program): [Thing[], (ThingId | undefined)[]] {
  const tree = program.tree;
  const counted = (id: ItemId) => {
    const item = program.items[id]!;
    return item.kind !== 'module' && !tree.isTest(item.owner) && (item.file === undefined || !program.files[item.file]!.test);
  };
  const things: Thing[] = [];
  const ofRoot: (ThingId | undefined)[] = program.items.map(() => undefined);
  const thingOf: (ThingId | undefined)[] = program.items.map(() => undefined);
  for (let id = 0; id < program.items.length; id++) {
    let root = id;
    for (let parent = program.items[root]!.parent; parent !== undefined; parent = program.items[root]!.parent) root = parent;
    const item = program.items[root]!;
    const isThing = item.kind === 'type' || item.kind === 'function' || item.kind === 'constant';
    if (!isThing || !counted(id) || !counted(root)) continue;
    let thing = ofRoot[root];
    if (thing === undefined) {
      things.push({ item: root, home: item.owner });
      thing = things.length - 1;
      ofRoot[root] = thing;
    }
    thingOf[id] = thing;
  }
  return [things, thingOf];
}

/** The uses of non-test code, seen through wrappers. */
function uses(program: Program, thingOf: readonly (ThingId | undefined)[]): Use[] {
  const isWrapper = (id: ItemId) => program.wrappers.has(id);
  const found: Use[] = [];
  program.references.forEach((reference, index) => {
    if (reference.test || (reference.holder !== undefined && isWrapper(reference.holder))) return;
    const user = reference.holder === undefined ? undefined : thingOf[reference.holder];
    const through = isWrapper(reference.item) ? reference.item : undefined;
    for (const [item, copies] of behind(program, reference)) {
      if (thingOf[item] !== undefined) found.push({ reference: index, user, item, through, copies });
    }
  });
  return found;
}

/** What `reference` uses, and whether it only reads each: the item it names,
 * or what is behind that if it is a wrapper. A forwarder only reads the fields
 * it calls on: its callers call the function behind it and never see them.
 * What an accessor lends is only read where the code that calls it only reads
 * it. */
function behind(program: Program, reference: Reference): [ItemId, boolean][] {
  const used: [ItemId, boolean][] = [];
  let at = reference.item;
  for (;;) {
    const wrapper = program.wrappers.get(at);
    if (wrapper === undefined) {
      const direct = at === reference.item;
      used.push([at, direct && reference.copies]);
      return used;
    }
    if (wrapper.kind === 'forwarder') {
      for (const field of wrapper.fields) used.push([field, true]);
      at = wrapper.target;
    } else {
      for (const field of wrapper.lent) used.push([field, reference.copies]);
      for (const field of wrapper.copied) used.push([field, true]);
      return used;
    }
  }
}
