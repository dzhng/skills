// `shallow-module`: a crate, or a module with child modules, that shows more
// functions than a reader holds in mind, at least as many as it hides, and a
// list that long: more things, or more functions of one thing. A reader learns
// an interface one list at a time, the things it shows and then the functions
// of one thing, so a few small types pass where one wide type does not. A
// thing's functions are its methods and the module's free functions that use
// it; one that uses none of the module's types is a thing of its own. It counts
// its working functions: those that are not wrappers and not of a trait's
// `impl` block, each at its thing's home, so a method at its type's. It shows
// those that code outside it uses, through wrappers; code is outside by its
// function's home, or by its module where no function holds it. It shows a
// thing when it shows one of its functions.

import type { ItemId, Program } from '../analysis/program.ts';
import type { Graph, ThingId } from '../graph/graph.ts';
import type { NodeId, Tree } from '../model/tree.ts';
import { compareBytes, compareNumbers, compareSequence, compareTuple, SortedMap, SortedSet } from '../util/order.ts';
import { type Diagnostic, HELD_IN_MIND } from './diagnostic.ts';
import { counted, inScope, listed, moduleLocation, withoutGenerics } from './naming.ts';

/** What a module hides for each function it shows, at break-even. A module's
 * interface is the cost of using it and what it hides is the benefit; *A
 * Philosophy of Software Design* calls a module shallow when "the benefit of
 * not having to learn about how they work internally is negated by the cost of
 * learning and using their interfaces". The two are equal when it shows as
 * much as it hides. */
export const BREAK_EVEN = 1;

export function check(program: Program, graph: Graph, scope: NodeId | undefined): Diagnostic[] {
  const tree = program.tree;
  const judgedModules = judged(program);
  const home = (item: ItemId) => {
    const thing = graph.thingOf[item];
    return thing === undefined ? undefined : graph.things[thing]!.home;
  };
  const working = (item: ItemId) => {
    const function_ = program.items[item]!;
    return function_.kind === 'function' && !function_.traitImpl && !program.wrappers.has(item);
  };
  const total = new Map<NodeId, number>();
  for (let item = 0; item < program.items.length; item++) {
    const at = home(item);
    if (at === undefined || !working(item)) continue;
    for (const module of modulesAround(tree, at)) {
      if (judgedModules.has(module)) total.set(module, (total.get(module) ?? 0) + 1);
    }
  }
  const shown = new Map<NodeId, SortedSet<ItemId>>();
  for (const usage of graph.uses) {
    const at = home(usage.item);
    if (at === undefined || !working(usage.item)) continue;
    const reference = program.references[usage.reference]!;
    const user = usage.user === undefined ? reference.from : graph.things[usage.user]!.home;
    for (const module of modulesAround(tree, at)) {
      if (within(tree, user, module)) break;
      if (judgedModules.has(module)) {
        let items = shown.get(module);
        if (items === undefined) shown.set(module, (items = new SortedSet(compareNumbers)));
        items.add(usage.item);
      }
    }
  }
  const known = typesKnown(program, graph);
  const diagnostics: Diagnostic[] = [];
  for (const module of judgedModules) {
    const all = total.get(module) ?? 0;
    const showing = shown.get(module);
    if (showing === undefined) continue;
    const hidden = Math.max(0, all - showing.size);
    const [notes, long] = tooLong(lists(program, graph, known, module, showing));
    const shallow = showing.size > HELD_IN_MIND && notes.length > 0 && hidden <= showing.size * BREAK_EVEN;
    if (shallow && inScope(tree, scope, module)) {
      const name = tree.display(module);
      diagnostics.push({
        lint: 'shallow-module',
        key: name,
        message: `\`${name}\` is shallow: it shows ${showing.size} of its ${counted(all, 'function')}`,
        location: moduleLocation(program, module),
        notes,
        picture: { kind: 'lists', shown: showing.size, hidden, lists: long },
      });
    }
  }
  return diagnostics;
}

/** The types each free function knows: those whose items its code uses. */
function typesKnown(program: Program, graph: Graph): Map<ThingId, SortedSet<ThingId>> {
  const kind = (thing: ThingId) => program.items[graph.things[thing]!.item]!.kind;
  const known = new Map<ThingId, SortedSet<ThingId>>();
  for (const usage of graph.uses) {
    const user = usage.user;
    const used = graph.thingOf[usage.item];
    if (user !== undefined && used !== undefined && kind(user) === 'function' && kind(used) === 'type') {
      let types = known.get(user);
      if (types === undefined) known.set(user, (types = new SortedSet(compareNumbers)));
      types.add(used);
    }
  }
  return known;
}

type List = [string, string[]];

const compareLists = compareTuple<List>(compareBytes, compareSequence(compareBytes));

/** The lists a reader learns what `module` shows by, one at a time: each thing
 * it shows, by name, with the names of its functions there, widest first. A
 * method is on its type's list, and a free function on the list of each type
 * of `module` it knows, or on its own if it knows none. */
function lists(
  program: Program,
  graph: Graph,
  known: Map<ThingId, SortedSet<ThingId>>,
  module: NodeId,
  shown: SortedSet<ItemId>,
): List[] {
  const name = (item: ItemId) => withoutGenerics(program.items[item]!.name);
  const ofModule = (ty: ThingId) => within(program.tree, graph.things[ty]!.home, module);
  const byThing = new SortedMap<ThingId, string[]>(compareNumbers);
  for (const function_ of shown) {
    const thing = graph.thingOf[function_];
    if (thing === undefined) continue;
    let on = [thing];
    if (graph.things[thing]!.item === function_) {
      const types = (known.get(thing)?.values() ?? []).filter(ofModule);
      if (types.length > 0) on = types;
    }
    for (const list of on) byThing.getOrInsert(list, () => []).push(name(function_));
  }
  const found: List[] = byThing
    .entries()
    .map(([thing, functions]) => [name(graph.things[thing]!.item), functions.sort(compareBytes)]);
  found.sort(compareLists);
  found.sort((a, b) => b[1].length - a[1].length);
  return found;
}

/** A note for each of `lists` longer than a reader holds in mind, the list of
 * things first, then each thing's functions; and each such list's name and
 * length, `things` for the list of things. */
function tooLong(lists: readonly List[]): [string[], [string, number][]] {
  const notes: string[] = [];
  const long: [string, number][] = [];
  if (lists.length > HELD_IN_MIND) {
    const names = lists.map(([thing]) => thing);
    notes.push(`shows ${counted(lists.length, 'thing')}: ${listed(names)}`);
    long.push(['things', lists.length]);
  }
  for (const [thing, functions] of lists) {
    if (functions.length > HELD_IN_MIND) {
      notes.push(`\`${thing}\` shows ${counted(functions.length, 'function')}: ${listed(functions)}`);
      long.push([thing, functions.length]);
    }
  }
  return [notes, long];
}

/** Every crate, and every non-test module with child modules. One that holds
 * nothing but a single child that is judged shows what the child shows, as
 * `com` and `example` do around `com.example.queue`, and is judged as it. */
function judged(program: Program): SortedSet<NodeId> {
  const tree = program.tree;
  const children = new Map<NodeId, NodeId[]>();
  for (const id of tree.ids()) {
    const parent = tree.parent(id);
    if (parent === undefined || tree.isTest(id)) continue;
    let list = children.get(parent);
    if (list === undefined) children.set(parent, (list = []));
    list.push(id);
  }
  const all = new SortedSet<NodeId>(compareNumbers);
  for (const id of tree.ids()) {
    if (tree.isTest(id)) continue;
    const kind = tree.node(id).kind;
    if (kind === 'package' || (kind === 'module' && children.has(id))) all.add(id);
  }
  const holders = new Set(program.items.filter((item) => item.kind !== 'module').map((item) => item.owner));
  const passesOn = (id: NodeId) => {
    const list = children.get(id);
    return !holders.has(id) && list !== undefined && list.length === 1 && all.has(list[0]!);
  };
  const found = new SortedSet<NodeId>(compareNumbers);
  for (const id of all) if (!passesOn(id)) found.add(id);
  return found;
}

/** `node`, then the modules around it, up to its crate. */
function modulesAround(tree: Tree, node: NodeId): NodeId[] {
  const pkg = tree.packageOf(node);
  const found: NodeId[] = [];
  for (const at of tree.ancestors(node)) {
    if (tree.packageOf(at) !== pkg || tree.node(at).kind === 'workspace') break;
    found.push(at);
  }
  return found;
}

/** Whether `node` is in `module`'s subtree, its crate's code and not another
 * crate's. */
function within(tree: Tree, node: NodeId, module: NodeId): boolean {
  return tree.isWithin(node, module) && tree.packageOf(node) === tree.packageOf(module);
}
