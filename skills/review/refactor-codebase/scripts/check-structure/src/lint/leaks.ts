// `field-leak`: code that works on a field of a type it is not part of. A
// struct guards its fields when it keeps at least one of them to itself and
// has a method of its own with a `self` parameter, not a wrapper, that uses
// them. A marker field, a `PhantomData`, holds nothing to keep and plays no
// part. Then each of its fields that an outsider writes, borrows, indexes or
// calls a method on, directly or through a getter or setter, is known outside
// it. Reading a value is no leak, with or without a getter: a copy of a field,
// or a borrow of plain data. Whoever reads a value depends on what it is, not
// on how the struct keeps it. Neither is calling a method that passes the call
// on to a field, whose callers never see the field. Its insiders are its own
// definition and methods, wherever their `impl` blocks are, and the things in
// its tangle. Fields that syntax-only analysis cannot prove are kept inside
// their type (`mayEscape`) do not count as kept, though they can still be
// reported as leaks when another field is kept.

import type { ItemId, Program } from '../analysis/program.ts';
import type { Graph, ThingId, Use } from '../graph/graph.ts';
import type { NodeId } from '../model/tree.ts';
import { compareBytes, compareNumbers, compareTuple, SortedMap, SortedSet } from '../util/order.ts';
import { type Diagnostic, HELD_IN_MIND, type Location } from './diagnostic.ts';
import { clickable, counted, inScope, listed, separator, withoutGenerics } from './naming.ts';

export function check(program: Program, graph: Graph, scope: NodeId | undefined): Diagnostic[] {
  // The fields of each type, with the thing the type is part of: a type nested
  // in another keeps its own fields, and the code of the type around it is
  // inside.
  const fields = new SortedMap<ItemId, [ThingId, ItemId[]]>(compareNumbers);
  program.items.forEach((item, index) => {
    const owner = item.parent !== undefined && program.items[item.parent]!.kind === 'type' ? item.parent : undefined;
    const thing = graph.thingOf[index];
    if (item.kind === 'field' && !item.holdsNothing && owner !== undefined && thing !== undefined) {
      fields.getOrInsert(owner, () => [thing, []])[1].push(index);
    }
  });
  const outside = new Map<ItemId, Use[]>();
  const working = new Set<ItemId>();
  for (const usage of graph.uses) {
    const field = program.items[usage.item]!;
    const owner = field.kind === 'field' ? graph.thingOf[usage.item] : undefined;
    if (owner === undefined) continue;
    const tangle = graph.tangleOf[owner];
    const user = usage.user;
    const insider = user !== undefined && (user === owner || (tangle !== undefined && graph.tangleOf[user] === tangle));
    if (!insider) {
      let uses = outside.get(usage.item);
      if (uses === undefined) outside.set(usage.item, (uses = []));
      uses.push(usage);
    } else if (usage.user === owner && works(program, usage)) {
      const declaringType = field.parent;
      if (declaringType !== undefined && program.items[declaringType]!.kind === 'type') working.add(declaringType);
    }
  }
  const diagnostics: Diagnostic[] = [];
  for (const [ownerType, [thing, members]] of fields) {
    const kept = members.some((field) => !program.items[field]!.mayEscape && !outside.has(field));
    if (!kept || !working.has(ownerType)) continue;
    for (const field of members) {
      const uses = (outside.get(field) ?? []).filter((usage) => !usage.copies);
      if (uses.length === 0) continue;
      const home = graph.things[thing]!.home;
      const concerned =
        inScope(program.tree, scope, home) ||
        uses.some((usage) => inScope(program.tree, scope, program.references[usage.reference]!.from));
      if (concerned) {
        diagnostics.push(diagnostic(program, graph, ownerType, thing, field, uses, others(program, field, members, outside)));
      }
    }
  }
  return diagnostics;
}

/** Whether `usage` is by a method with a `self` parameter: one that works on
 * its type's fields. */
function works(program: Program, usage: Use): boolean {
  const holder = program.references[usage.reference]!.holder;
  if (holder === undefined) return false;
  const item = program.items[holder]!;
  return item.kind === 'function' && item.takesSelf;
}

/** What a picture of a leak of `field` says of the other `fields` of its type:
 * those that are known outside too, and those it keeps. */
function others(program: Program, field: ItemId, fields: readonly ItemId[], outside: Map<ItemId, Use[]>): string[] {
  const known: string[] = [];
  const kept: string[] = [];
  for (const other of fields.filter((other) => other !== field)) {
    const uses = outside.get(other);
    if (uses === undefined) {
      if (!program.items[other]!.mayEscape) kept.push(bareName(program, other));
    } else if (uses.some((usage) => !usage.copies)) {
      known.push(bareName(program, other));
    }
  }
  const found: string[] = [];
  if (known.length > 0) found.push(`also known outside: ${listed(known)}`);
  if (kept.length > 0) found.push(`kept: ${listed(kept)}`);
  return found;
}

/** `items` for `RunQueue::items`. */
function bareName(program: Program, field: ItemId): string {
  return program.items[field]!.name.split('::').pop()!;
}

const compareLocations = (a: Location, b: Location) => compareBytes(a.file, b.file) || compareNumbers(a.line, b.line);

function diagnostic(
  program: Program,
  graph: Graph,
  ownerType: ItemId,
  thing: ThingId,
  field: ItemId,
  uses: readonly Use[],
  others: string[],
): Diagnostic {
  const tree = program.tree;
  const sites = new SortedMap<Location, string>(compareLocations);
  const places = new SortedMap<NodeId, SortedSet<Location>>(compareNumbers);
  for (const usage of uses) {
    const reference = program.references[usage.reference]!;
    let user: string;
    if (reference.holder !== undefined) {
      const holder = program.items[reference.holder]!;
      user = `${tree.display(holder.owner)}${separator(tree, holder.owner)}${withoutGenerics(holder.name)}`;
    } else {
      user = tree.display(reference.from);
    }
    const through =
      usage.through === undefined ? '' : `, through \`${withoutGenerics(program.items[usage.through]!.name)}\``;
    const at: Location = { file: program.files[reference.file]!.path, line: reference.line };
    places.getOrInsert(reference.from, () => new SortedSet(compareLocations)).add(at);
    sites.getOrInsert(at, () => `\`${user}\`${through}`);
  }
  const owner = graph.things[thing]!;
  const typeName = withoutGenerics(program.items[ownerType]!.name);
  const fieldName = program.items[field]!.name;
  const notes = sites
    .entries()
    .slice(0, HELD_IN_MIND)
    .map(([at, user]) => `${clickable(at)}: ${user}`);
  if (sites.size > HELD_IN_MIND) notes.push(`and ${counted(sites.size - HELD_IN_MIND, 'more place')}`);
  let modules: [number, string][] = places.entries().map(([module, places]) => [places.size, tree.display(module)]);
  modules.sort(compareTuple<[number, string]>((a, b) => compareNumbers(b, a), compareBytes));
  const moduleCount = modules.length;
  if (moduleCount > HELD_IN_MIND) {
    const more = modules.slice(HELD_IN_MIND);
    modules = modules.slice(0, HELD_IN_MIND);
    const count = more.reduce((sum, [places]) => sum + places, 0);
    modules.push([count, `in ${counted(more.length, 'more module')}`]);
  }
  const between = separator(tree, owner.home);
  const home = tree.display(owner.home);
  return {
    lint: 'field-leak',
    key: `${home}${between}${fieldName}`,
    message: `\`${fieldName}\` is known outside \`${typeName}\`: ${counted(sites.size, 'place')} in ${counted(moduleCount, 'module')}`,
    location: sites.keys()[0],
    notes,
    picture: {
      kind: 'spread',
      owner: `${home}${between}${typeName}`,
      field: bareName(program, field),
      modules,
      others,
    },
  };
}
