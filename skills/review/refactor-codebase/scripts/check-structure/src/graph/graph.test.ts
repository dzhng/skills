import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Wrapper } from '../analysis/program.ts';
import { Sample } from '../../test/support/sample.ts';
import { Graph } from './graph.ts';

test('a method written anywhere is part of its type, and things that use each other are a tangle', () => {
  const sample = new Sample();
  const [a, b] = [sample.module('a'), sample.module('b')];
  const tasks = sample.item(a, 'Tasks', 'type');
  const timers = sample.item(b, 'Timers', 'type');
  // `impl Timers { fn fire(&mut self, tasks: &mut Tasks) { .. } }`, written in `a`.
  const fire = sample.member(timers, a, 'Timers::fire', 'function');
  const spawn = sample.member(tasks, a, 'Tasks::spawn', 'function');
  sample.refer(fire, tasks);
  sample.refer(spawn, timers);
  const graph = new Graph(sample.program);
  const ofFire = graph.thingOf[fire]!;
  assert.equal(graph.things[ofFire]!.item, timers);
  assert.equal(graph.things[ofFire]!.home, b);
  assert.equal(graph.tangles.length, 1);
  assert.equal(graph.tangles[0]!.length, 2);
});

test('a use of a wrapper is a use of what is behind it, and its own body is no use', () => {
  const sample = new Sample();
  const [a, b] = [sample.module('a'), sample.module('b')];
  const queue = sample.item(a, 'Queue', 'type');
  const inner = sample.item(a, 'Inner', 'type');
  const items = sample.member(inner, a, 'Inner::items', 'field');
  const field = sample.member(queue, a, 'Queue::inner', 'field');
  // `fn items(&self) -> &Vec<u32> { &self.items }`
  const getter = sample.member(inner, a, 'Inner::items', 'function');
  const accessor: Wrapper = { kind: 'accessor', lent: [items], copied: [], toRead: true };
  // `fn items(&self) -> &Vec<u32> { self.inner.items() }`
  const forwarder = sample.member(queue, a, 'Queue::items', 'function');
  const forwarding: Wrapper = { kind: 'forwarder', target: getter, fields: [field] };
  sample.program.wrappers.set(getter, accessor);
  sample.program.wrappers.set(forwarder, forwarding);
  sample.refer(getter, items);
  sample.refer(forwarder, field);
  sample.refer(forwarder, getter);
  const report = sample.item(b, 'report', 'function');
  sample.refer(report, forwarder);
  const graph = new Graph(sample.program);
  assert.deepEqual(
    graph.uses.map((use) => [use.item, use.through]),
    [
      [field, forwarder],
      [items, forwarder],
    ],
  );
  const reporter = graph.thingOf[report];
  assert.ok(graph.uses.every((use) => use.user === reporter));
});
