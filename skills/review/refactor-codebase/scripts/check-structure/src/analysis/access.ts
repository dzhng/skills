// How code uses a place and what a method call does with its receiver.

import type { IrNode } from '../ir/model.ts';
import { nodeName } from '../ir/model.ts';
import type { Language } from '../model/language.ts';

/** What code does with the value a node names, by what holds the node. */
export type Access = 'copyOrRead' | 'sharedBorrow' | 'methodCall' | 'work';

export interface Methods {
  copies: readonly string[];
  copiesWithoutArguments: readonly string[];
  borrows: readonly string[];
  mutates: readonly string[];
  writesFirstArgument: readonly string[];
  passes: readonly string[];
  overwrites: readonly string[];
}

export const EMPTY_METHODS: Methods = {
  copies: [],
  copiesWithoutArguments: [],
  borrows: [],
  mutates: [],
  writesFirstArgument: [],
  passes: [],
  overwrites: [],
};

function call(methods: Methods, name: string, args: number): Access {
  if (methods.copies.includes(name) || (args === 0 && methods.copiesWithoutArguments.includes(name))) {
    return 'copyOrRead';
  } else if (methods.borrows.includes(name)) {
    return 'sharedBorrow';
  } else if (methods.mutates.includes(name)) {
    return 'work';
  } else {
    return 'methodCall';
  }
}

/** Whether the place is the value a projection acts on. */
function projects(parent: IrNode, node: IrNode): boolean {
  switch (parent.kind) {
    case 'group':
      return true;
    case 'field':
    case 'index':
    case 'deref':
    case 'propagate':
    case 'view':
    case 'spread':
      return firstOf(parent, node);
    default:
      return false;
  }
}

/** The place and each of its enclosing projections, with what holds each. */
function places(node: IrNode, above: readonly IrNode[], throughWrappers: boolean): [IrNode, readonly IrNode[]][] {
  const found: [IrNode, readonly IrNode[]][] = [[node, above]];
  for (;;) {
    const [node, above] = found[found.length - 1]!;
    if (above.length === 0) return found;
    const parent = above[above.length - 1]!;
    const rest = above.slice(0, -1);
    const wraps =
      throughWrappers &&
      (parent.kind === 'ref' || parent.kind === 'address' || parent.kind === 'await') &&
      firstOf(parent, node);
    if (!(projects(parent, node) || wraps)) return found;
    found.push([parent, rest]);
  }
}

/** The assignment whose target contains this place, if there is one. */
export function assignment(node: IrNode, above: readonly IrNode[]): IrNode | undefined {
  const all = places(node, above, false);
  const [place, outer] = all[all.length - 1]!;
  const parent = outer[outer.length - 1];
  return parent !== undefined && parent.kind === 'assign' && firstOf(parent, place) ? parent : undefined;
}

/** Whether the code uses a part of the place and not the whole of it: a member
 * of what it holds, or an element. */
export function reachesInside(node: IrNode, above: readonly IrNode[]): boolean {
  return places(node, above, true)
    .slice(1)
    .some(([place, above]) => {
      switch (place.kind) {
        case 'index':
          return true;
        case 'field':
          return !isCallee(place, above);
        default:
          return false;
      }
    });
}

function placeAccess(node: IrNode, above: readonly IrNode[], methods: Methods): Access | undefined {
  if (assignment(node, above) !== undefined) return 'work';
  let indexed = false;
  for (const [place, above_] of places(node, above, false)) {
    indexed ||= place.kind === 'index';
    if (above_.length === 0) break;
    const parent = above_[above_.length - 1]!;
    const outer = above_.slice(0, -1);
    if (parent.kind === 'ref') return nodeName(parent) === '&mut' ? 'work' : 'sharedBorrow';
    if (parent.kind === 'address') return 'work';
    if (parent.kind === 'field' && isCallee(parent, outer) && !indexed) {
      const call_ = outer[outer.length - 1];
      if (call_ === undefined) return undefined;
      return call(methods, nodeName(parent), call_.children.length - 1);
    }
    if (parent.kind === 'call' && parent.children[1] === place) {
      const callee = parent.children[0];
      if (
        callee !== undefined &&
        (callee.kind === 'name' || callee.kind === 'local') &&
        methods.writesFirstArgument.includes(nodeName(callee))
      ) {
        return 'work';
      }
    }
  }
  return indexed ? 'work' : undefined;
}

/** A call can hand out a borrow. What its caller does with that result can
 * copy it out, keep the borrow, or write through it. */
export function resultAccess(node: IrNode, above: readonly IrNode[], methods: Methods): Access | undefined {
  if (!isCallee(node, above)) return undefined;
  if (above.length === 0) return undefined;
  const call_ = above[above.length - 1]!;
  const outer = above.slice(0, -1);
  const found = placeAccess(call_, outer, methods);
  if (found !== undefined) return found;
  const parent = outer[outer.length - 1];
  if (parent !== undefined && (parent.kind === 'field' || parent.kind === 'deref') && firstOf(parent, call_)) {
    return 'copyOrRead';
  }
  return 'sharedBorrow';
}

/** What code at `node`, under `above` with its parent last, does with what it
 * names. */
export function access(language: Language | undefined, methods: Methods, node: IrNode, above: readonly IrNode[]): Access {
  switch (node.kind) {
    case 'field': {
      if (isCallee(node, above)) {
        const call_ = above[above.length - 1]!;
        return call(methods, nodeName(node), call_.children.length - 1);
      }
      const found = placeAccess(node, above, methods);
      if (found !== undefined) return found;
      // A JavaScript member can invoke a getter on its base.
      const parent = above[above.length - 1];
      return language === 'typescript' && parent !== undefined && parent.kind === 'field' ? 'methodCall' : 'copyOrRead';
    }
    case 'name':
    case 'local':
      return isCallee(node, above) ? 'work' : 'copyOrRead';
    default:
      return 'copyOrRead';
  }
}

/** Whether `node` is the first child of `parent`. */
export function firstOf(parent: IrNode, node: IrNode): boolean {
  return parent.children.length > 0 && parent.children[0] === node;
}

/** Whether `node`, under `above`, is what a call calls. */
export function isCallee(node: IrNode, above: readonly IrNode[]): boolean {
  const parent = above[above.length - 1];
  return parent !== undefined && parent.kind === 'call' && firstOf(parent, node);
}
