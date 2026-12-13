import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sample } from '../../test/support/sample.ts';
import type { ItemId, Wrapper } from '../analysis/program.ts';
import { Graph } from '../graph/graph.ts';
import { compareBytes } from '../util/order.ts';
import { check } from './leaks.ts';

/** `RunQueue { items, head, limit }` in `queue`, whose `full(&self)` reads
 * every field, and a scheduler in `sched` that reads `items`. */
function queue(): [Sample, ItemId, ItemId] {
  const sample = new Sample();
  const [queue, sched] = [sample.module('queue'), sample.module('sched')];
  const runQueue = sample.item(queue, 'RunQueue', 'type');
  const [items, head, limit] = ['items', 'head', 'limit'].map((field) =>
    sample.member(runQueue, queue, `RunQueue::${field}`, 'field'),
  ) as [ItemId, ItemId, ItemId];
  const full = sample.member(runQueue, queue, 'RunQueue::full', 'function');
  sample.program.items[full]!.takesSelf = true;
  for (const field of [items, head, limit]) sample.refer(full, field);
  const admit = sample.item(sched, 'admit', 'function');
  sample.refer(admit, items);
  return [sample, admit, head];
}

function keys(sample: Sample): string[] {
  return check(sample.program, new Graph(sample.program), undefined)
    .map((diagnostic) => diagnostic.key)
    .sort(compareBytes);
}

test('a field an outsider uses leaks from a struct that guards its others', () => {
  const [sample] = queue();
  assert.deepEqual(keys(sample), ['p::queue::RunQueue::items']);
  assert.deepEqual(check(sample.program, new Graph(sample.program), undefined)[0]!.picture, {
    kind: 'spread',
    owner: 'p::queue::RunQueue',
    field: 'items',
    modules: [[1, 'p::sched']],
    others: ['kept: head, limit'],
  });
});

test('a getter is seen through, and free code in the same file is an outsider', () => {
  const [sample, admit, head] = queue();
  const queueModule = sample.program.items[head]!.owner;
  const runQueue = sample.program.items[head]!.parent!;
  const getter = sample.member(runQueue, queueModule, 'RunQueue::head', 'function');
  sample.refer(getter, head);
  const handsOut = (copies: boolean): Wrapper => ({
    kind: 'accessor',
    lent: copies ? [] : [head],
    copied: copies ? [head] : [],
    toRead: true,
  });
  sample.program.wrappers.set(getter, handsOut(false));
  const drained = sample.item(queueModule, 'drained', 'function');
  sample.refer(drained, getter);
  sample.refer(admit, getter);
  assert.deepEqual(keys(sample), ['p::queue::RunQueue::head', 'p::queue::RunQueue::items']);
  // `fn head(&self) -> usize { self.head }` hands out a copy.
  sample.program.wrappers.set(getter, handsOut(true));
  assert.deepEqual(keys(sample), ['p::queue::RunQueue::items']);
});

test('a borrow a getter lends is no leak where its caller only reads it', () => {
  const [sample, admit, head] = queue();
  const queueModule = sample.program.items[head]!.owner;
  const runQueue = sample.program.items[head]!.parent!;
  // `fn head(&self) -> &Head { &self.head }`
  const getter = sample.member(runQueue, queueModule, 'RunQueue::head', 'function');
  sample.refer(getter, head);
  sample.program.wrappers.set(getter, { kind: 'accessor', lent: [head], copied: [], toRead: true });
  // `*queue.head()`
  sample.read(admit, getter);
  assert.deepEqual(keys(sample), ['p::queue::RunQueue::items']);
  // `queue.head().advance()`
  sample.refer(admit, getter);
  assert.deepEqual(keys(sample), ['p::queue::RunQueue::head', 'p::queue::RunQueue::items']);
});

test('taking a copy of a field is no leak, but the field is not kept', () => {
  const [sample, admit, head] = queue();
  sample.read(admit, head);
  assert.deepEqual(keys(sample), ['p::queue::RunQueue::items']);
  const limit = head + 1;
  sample.read(admit, limit);
  assert.deepEqual(keys(sample), []);
});

test('a marker field is not one a struct keeps', () => {
  const [sample, admit, head] = queue();
  const limit = head + 1;
  sample.refer(admit, head);
  const queueModule = sample.program.items[head]!.owner;
  const runQueue = sample.program.items[head]!.parent!;
  const marker = sample.member(runQueue, queueModule, 'RunQueue::_owner', 'field');
  sample.program.items[marker]!.holdsNothing = true;
  assert.deepEqual(keys(sample), ['p::queue::RunQueue::head', 'p::queue::RunQueue::items']);
  sample.refer(admit, limit);
  assert.deepEqual(keys(sample), []);
});

test('a struct that keeps nothing or does nothing guards nothing', () => {
  const [sample, admit, head] = queue();
  sample.refer(admit, head);
  sample.refer(admit, head + 1);
  assert.deepEqual(keys(sample), []);
  const [idle] = queue();
  for (const item of idle.program.items) item.takesSelf = false;
  assert.deepEqual(keys(idle), []);
});
