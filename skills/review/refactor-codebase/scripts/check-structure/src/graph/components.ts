// Strongly connected components: the sets of nodes in which each reaches every
// other (Tarjan's algorithm, with a stack of its own instead of recursion, so a
// long chain cannot overflow the thread's).

import { compareNumbers, compareSequence } from '../util/order.ts';

/** Each component of two or more nodes, sorted, in order of their first node.
 * `edges[node]` are the nodes `node` reaches in one step. */
export function circles(edges: readonly (readonly number[])[]): number[][] {
  const UNSEEN = -1;
  const count = edges.length;
  const index: number[] = new Array(count).fill(UNSEEN);
  const low: number[] = new Array(count).fill(0);
  const onStack: boolean[] = new Array(count).fill(false);
  const stack: number[] = [];
  let next = 0;
  const found: number[][] = [];
  for (let start = 0; start < count; start++) {
    if (index[start] !== UNSEEN) continue;
    const work: [number, number][] = [[start, 0]];
    index[start] = next;
    low[start] = next;
    next += 1;
    stack.push(start);
    onStack[start] = true;
    while (work.length > 0) {
      const top = work[work.length - 1]!;
      const [node, edge] = top;
      const to = edges[node]![edge];
      if (to !== undefined) {
        top[1] += 1;
        if (index[to] === UNSEEN) {
          index[to] = next;
          low[to] = next;
          next += 1;
          stack.push(to);
          onStack[to] = true;
          work.push([to, 0]);
        } else if (onStack[to]) {
          low[node] = Math.min(low[node]!, index[to]!);
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent !== undefined) low[parent[0]] = Math.min(low[parent[0]]!, low[node]!);
      if (low[node] === index[node]) {
        const component: number[] = [];
        for (;;) {
          const member = stack.pop();
          if (member === undefined) break;
          onStack[member] = false;
          component.push(member);
          if (member === node) break;
        }
        if (component.length > 1) {
          component.sort(compareNumbers);
          found.push(component);
        }
      }
    }
  }
  found.sort(compareSequence(compareNumbers));
  return found;
}
