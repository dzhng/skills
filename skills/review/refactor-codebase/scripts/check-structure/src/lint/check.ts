// Every lint over a program, and the scope a query names.

import type { Program } from '../analysis/program.ts';
import { Graph } from '../graph/graph.ts';
import type { NodeId } from '../model/tree.ts';
import { compareBytes } from '../util/order.ts';
import { check as clocks } from './clocks.ts';
import { check as cycles } from './circles/cycles.ts';
import { compareLints, type Diagnostic } from './diagnostic.ts';
import { check as layout } from './layout.ts';
import { check as leaks } from './leaks.ts';
import { check as shallow } from './shallow.ts';
import { check as tangles } from './circles/tangles.ts';

/** Every lint over `program`, optionally only where `scope`, a crate or
 * module, is concerned. */
export function check(program: Program, scope: NodeId | undefined): Diagnostic[] {
  const graph = new Graph(program);
  const diagnostics = [
    ...cycles(program, scope),
    ...tangles(program, graph, scope),
    ...leaks(program, graph, scope),
    ...shallow(program, graph, scope),
    ...layout(program, scope),
    ...clocks(program, scope),
  ];
  diagnostics.sort((a, b) => compareLints(a.lint, b.lint) || compareBytes(a.key, b.key));
  return diagnostics;
}

export function resolveNode(program: Program, query: string): NodeId | undefined {
  const tree = program.tree;
  const normalized = query.replaceAll('-', '_');
  return tree.ids().find((id) => {
    if (tree.node(id).kind === 'workspace') return false;
    const display = tree.display(id);
    return display === query || display === normalized;
  });
}
