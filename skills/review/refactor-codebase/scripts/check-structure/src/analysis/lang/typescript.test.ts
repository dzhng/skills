// TypeScript's rules, on what a producer writes of TypeScript.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyOf, checkWrapperBodies, fieldNames, modes, uses } from '../../../test/support/lang-uses.ts';
import { NO_ORACLE, workspace } from '../../../test/support/oracle-ir.ts';
import type { IrDef, IrWorkspace } from '../../ir/model.ts';
import { body } from './body.ts';

const options = { skip: NO_ORACLE };

function typescript(name: string, source: string): Promise<IrWorkspace> {
  return workspace([
    ['package.json', '{"name":"app"}'],
    [name, source],
  ]);
}

/** The functions written as `name`, in order. */
function functions(workspace: IrWorkspace, name: string): IrDef[] {
  return workspace.defs.filter((def) => def.name === name && def.kind === 'function');
}

test('a method forwards, reads or computes', options, async () => {
  const ws = await typescript(
    'src/queue.ts',
    `
export class Queue<T> {
  private items: Item[] = [];
  public head: number = 0;
  constructor(private ring: Ring) {}
  get size(): number { return this.items.length; }
  get inner(): Ring { return this.ring; }
  set size(v: number) { this.head = v; }
  push(item: Item): void { this.items.push(item); }
  add(item: Item): void { this.items.push(item); this.head++; }
  empty(): boolean { return this.head === 0; }
  static make(): Queue<Item> { return new Queue(); }
}
`,
  );
  const push = bodyOf(ws, 'typescript', 'push');
  assert.ok(push.computes);
  assert.ok(push.forwarding !== undefined, 'push forwards');
  assert.deepEqual([push.forwarding.callee.kind, push.forwarding.callee.name], ['field', 'push']);
  assert.deepEqual(fieldNames(push.forwarding.fields), ['items']);

  const sizes = functions(ws, 'size');
  assert.equal(sizes.length, 2, 'a getter and a setter');
  assert.equal(body('typescript', sizes[0]!).accessor, undefined, '`.length` is no field of the class');
  const setter = body('typescript', sizes[1]!).accessor;
  assert.ok(setter !== undefined, 'the setter writes a field');
  assert.ok(setter.ops.get('head')!.write);
  assert.ok(setter.ops.get('head')!.lent);

  const inner = bodyOf(ws, 'typescript', 'inner').accessor;
  assert.ok(inner !== undefined, 'inner hands out a field');
  assert.equal(inner.ops.size, 1);
  const ring = inner.ops.get('ring')!;
  assert.ok(!ring.lent && !ring.write, 'TypeScript has no borrow syntax: returning a field is a plain read');

  const add = bodyOf(ws, 'typescript', 'add');
  assert.equal(add.forwarding, undefined);
  assert.ok(add.computes);
  assert.ok(bodyOf(ws, 'typescript', 'empty').computes, 'a comparison computes');
  const make = functions(ws, 'make')[0]!;
  assert.ok(make.params.every((param) => !param.receiver));
  assert.ok(body('typescript', make).computes);
});

test('a function forwards to a method of a parameter or a function', options, async () => {
  const ws = await typescript(
    'src/functions.ts',
    `
export function forward(q: Queue<Item>, item: Item): void { q.push(item); }
export const arrow = (x: number): number => x * 2;
const plain = function (a: string) { return helper(a); };
`,
  );
  const forward = bodyOf(ws, 'typescript', 'forward');
  assert.ok(forward.computes);
  assert.ok(forward.forwarding !== undefined, 'forward forwards');
  assert.equal(forward.forwarding.callee.name, 'push');
  assert.deepEqual(forward.forwarding.fields, []);
  assert.deepEqual(uses(ws, 'typescript', 'push')[0]!.receiver, { kind: 'local', name: 'q' });
  assert.ok(bodyOf(ws, 'typescript', 'arrow').computes);
  const plain = bodyOf(ws, 'typescript', 'plain');
  assert.ok(plain.computes);
  assert.ok(plain.forwarding !== undefined, 'plain forwards');
  assert.deepEqual([plain.forwarding.callee.kind, plain.forwarding.callee.name], ['name', 'helper']);
});

test('a use writes, calls or reads', options, async () => {
  const ws = await typescript(
    'src/refs.ts',
    `
import * as ns from './ns';
function f(q: Queue, item: Item) {
  q.items = [];
  q.items[0] = item;
  const n = q.count;
  q.ring.push(item);
  const m = q.items.length;
  q.count++;
  delete q.cache;
  q.other();
  ns.helper();
}
`,
  );
  assert.deepEqual(modes(ws, 'typescript', 'items', false).slice(0, 2), ['work', 'work']);
  assert.deepEqual(modes(ws, 'typescript', 'count', false), ['copyOrRead', 'work']);
  assert.deepEqual(modes(ws, 'typescript', 'cache', false), ['work']);

  const push = uses(ws, 'typescript', 'push')[0]!;
  assert.ok(push.called);
  assert.equal(push.access, 'work', 'push mutates a collection');
  assert.ok(
    push.receiver.kind === 'fieldChain' &&
      push.receiver.base.kind === 'local' &&
      push.receiver.base.name === 'q' &&
      fieldNames(push.receiver.fields).join() === 'ring',
  );

  const length = uses(ws, 'typescript', 'length')[0]!;
  assert.ok(!length.called);
  assert.equal(length.access, 'copyOrRead');
  assert.ok(length.receiver.kind === 'fieldChain' && fieldNames(length.receiver.fields).join() === 'items');

  assert.deepEqual(modes(ws, 'typescript', 'other', true), ['methodCall']);
  const helper = uses(ws, 'typescript', 'helper')[0]!;
  assert.deepEqual(helper.receiver, { kind: 'path' }, "a namespace's members are read from a path");
});

test('mutating method calls are work and other calls are method calls', options, async () => {
  const ws = await typescript(
    'src/fields.ts',
    `
class Counter {
  private hits: number = 0;
  private ring: Ring = new Ring();
  tick(): number { return this.hits.toFixed(0); }
  advance(): void { this.ring.push(item); }
}
`,
  );
  assert.ok(bodyOf(ws, 'typescript', 'tick').computes, 'a method call computes');
  assert.deepEqual(modes(ws, 'typescript', 'toFixed', true), ['methodCall']);
  assert.ok(bodyOf(ws, 'typescript', 'advance').computes);
  assert.deepEqual(modes(ws, 'typescript', 'push', true), ['work']);
});

test('a component that maps computes', options, async () => {
  const ws = await typescript(
    'src/App.tsx',
    `
import React from 'react';
export function App({ items }: Props): JSX.Element {
  return <ul>{items.map((entry) => <Item key={entry.id} />)}</ul>;
}
`,
  );
  const app = bodyOf(ws, 'typescript', 'App');
  assert.ok(app.computes, 'calling items.map computes');
  assert.equal(app.forwarding, undefined);
  const map = uses(ws, 'typescript', 'map')[0]!;
  assert.ok(map.called);
  assert.deepEqual(map.receiver, { kind: 'local', name: 'items' });
});

test('wrapper bodies follow the shared rule', options, async () => {
  const ws = await typescript(
    'src/holder.ts',
    `
class Holder {
    private item: number[];
    forward(input: number) { return helper(input); }
    forward_self() { return helper(this); }
    get() { const result = this.item; return result; }
    set(input: number[]) { this.item = input; }
    reset() { this.item = []; }
    peek() { return this.item[0]; }
    nested() { const f = (x: number) => x + 1; return this.item; }
}
`,
  );
  checkWrapperBodies(ws, 'typescript', '');
});
