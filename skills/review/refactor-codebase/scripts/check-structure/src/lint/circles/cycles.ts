// `module-cycle`: sibling modules that use each other in a circle, so there is
// no order to read them in. A module uses a sibling when code written in it or
// inside it names an item written in the sibling or inside it. What a module
// and the modules inside it use of each other makes no circle, and neither do
// crates, which Cargo keeps in order.

import type { Program } from '../../analysis/program.ts';
import { circles } from '../../graph/components.ts';
import type { NodeId, Tree } from '../../model/tree.ts';
import { compareBytes, compareNumbers, compareTuple, SortedMap } from '../../util/order.ts';
import { circleReport, Tie, type Tied } from './circle.ts';
import type { Diagnostic } from '../diagnostic.ts';
import { counted, inScope, listed } from '../naming.ts';

type Pair = [NodeId, NodeId];

const comparePairs = compareTuple<Pair>(compareNumbers, compareNumbers);

export function check(program: Program, scope: NodeId | undefined): Diagnostic[] {
  const tree = program.tree;
  // By parent, the ties between its children.
  const ties = new SortedMap<NodeId, SortedMap<Pair, Tie>>(compareNumbers);
  for (const reference of program.references.filter((reference) => !reference.test)) {
    const item = program.items[reference.item]!;
    const test = tree.isTest(item.owner) || (item.file !== undefined && program.files[item.file]!.test);
    if (item.kind === 'module' || test) continue;
    const found = siblings(tree, reference.from, item.owner);
    if (found === undefined) continue;
    const [parent, user, used] = found;
    ties
      .getOrInsert(parent, () => new SortedMap(comparePairs))
      .getOrInsert([user, used], () => new Tie())
      .add(program, reference.item, reference, user);
  }
  const diagnostics: Diagnostic[] = [];
  for (const [parent, between] of ties) {
    const children = [...new Set(between.keys().flat())].sort(compareNumbers);
    const place = (child: NodeId) => children.indexOf(child);
    const uses: number[][] = children.map(() => []);
    for (const [user, used] of between.keys()) uses[place(user)]!.push(place(used));
    for (const circle of circles(uses)) {
      const members = circle.map((at) => children[at]!);
      if (members.some((member) => inScope(tree, scope, member))) {
        diagnostics.push(diagnostic(program, parent, members, between));
      }
    }
  }
  return diagnostics;
}

/** The module that holds both `a` and `b`, and its children that hold each,
 * unless one of the two holds the other or they are in different crates. */
function siblings(tree: Tree, a: NodeId, b: NodeId): [NodeId, NodeId, NodeId] | undefined {
  const parent = tree.commonAncestor(a, b);
  if (parent === a || parent === b || tree.node(parent).kind === 'workspace') return undefined;
  const child = (of: NodeId) => {
    for (const node of tree.ancestors(of)) if (tree.parent(node) === parent) return node;
    return undefined;
  };
  const userChild = child(a);
  if (userChild === undefined) return undefined;
  const usedChild = child(b);
  if (usedChild === undefined) return undefined;
  return [parent, userChild, usedChild];
}

function diagnostic(program: Program, parent: NodeId, members: NodeId[], ties: SortedMap<Pair, Tie>): Diagnostic {
  const tree = program.tree;
  const name = (module: NodeId) => tree.node(module).name;
  const names = members.map(name).sort(compareBytes);
  const keys = members.map((member) => tree.display(member)).sort(compareBytes);
  const inside: [Tied, Tie][] = ties
    .entries()
    .filter(([[user, used]]) => members.includes(user) && members.includes(used))
    .map(([[user, used], tie]) => [[name(user), name(used)], tie]);
  const [location, notes, picture] = circleReport(program, 'uses', 'module', members.length, inside);
  return {
    lint: 'module-cycle',
    key: keys.join(','),
    message: `${counted(members.length, 'module')} in \`${tree.display(parent)}\` use each other in a circle`,
    location,
    notes: [`members: ${listed(names)}`, ...notes],
    picture,
  };
}
