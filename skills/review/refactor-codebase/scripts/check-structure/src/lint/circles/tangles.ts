// `tangle`: things that know each other in a circle, written in more than one
// module, or more of them than a reader holds in mind. Where a tangle is
// written is its members' homes and the modules of the references that tie it,
// so moving an `impl` block or lifting a member into the parent module's file
// changes nothing.

import type { Program } from '../../analysis/program.ts';
import type { Graph, ThingId } from '../../graph/graph.ts';
import type { NodeId } from '../../model/tree.ts';
import { compareBytes, compareNumbers, compareTuple, SortedMap, SortedSet } from '../../util/order.ts';
import { circleReport, Tie, type Tied } from './circle.ts';
import { type Diagnostic, HELD_IN_MIND } from '../diagnostic.ts';
import { counted, fullName, inScope, listed } from '../naming.ts';

type Pair = [ThingId, ThingId];

interface Written {
  modules: SortedSet<NodeId>;
  ties: SortedMap<Pair, Tie>;
}

export function check(program: Program, graph: Graph, scope: NodeId | undefined): Diagnostic[] {
  const written: Written[] = graph.tangles.map((members) => {
    const modules = new SortedSet<NodeId>(compareNumbers);
    for (const member of members) modules.add(graph.things[member]!.home);
    return { modules, ties: new SortedMap(compareTuple<Pair>(compareNumbers, compareNumbers)) };
  });
  const tangleOf = (thing: ThingId) => graph.tangleOf[thing];
  for (const usage of graph.uses) {
    const user = usage.user;
    if (user === undefined) continue;
    const used = graph.thingOf[usage.item];
    if (used === undefined) continue;
    const tangle = tangleOf(user);
    if (tangle === undefined || user === used || tangleOf(used) !== tangle) continue;
    const reference = program.references[usage.reference]!;
    const into = written[tangle]!;
    into.modules.add(reference.from);
    into.ties.getOrInsert([user, used], () => new Tie()).add(program, usage.item, reference, reference.from);
  }
  const diagnostics: Diagnostic[] = [];
  written.forEach((into, index) => {
    const members = graph.tangles[index]!;
    const concerned = members.some((member) => inScope(program.tree, scope, graph.things[member]!.home));
    const modules = into.modules.size;
    if (concerned && (modules > 1 || members.length > HELD_IN_MIND)) {
      diagnostics.push(diagnostic(program, graph, members, into));
    }
  });
  return diagnostics;
}

function diagnostic(program: Program, graph: Graph, members: ThingId[], written: Written): Diagnostic {
  const names = members.map((member) => fullName(program, graph, member)).sort(compareBytes);
  const ties: [Tied, Tie][] = written.ties
    .entries()
    .map(([[user, used], tie]) => [[fullName(program, graph, user), fullName(program, graph, used)], tie]);
  const [location, tieNotes, picture] = circleReport(program, 'knows', 'thing', members.length, ties);
  const notes = [`members: ${listed(names)}`];
  if (written.modules.size > 1) {
    const modules = written.modules
      .values()
      .map((module) => program.tree.display(module))
      .sort(compareBytes);
    notes.push(`written in: ${listed(modules)}`);
  }
  notes.push(...tieNotes);
  const count = names.length;
  const modules = written.modules.values();
  const message =
    modules.length === 1
      ? `${count} things know each other in a circle, all in \`${program.tree.display(modules[0]!)}\``
      : `${count} things know each other in a circle, across ${counted(written.modules.size, 'module')}`;
  return { lint: 'tangle', key: names.join(','), message, location, notes, picture };
}
