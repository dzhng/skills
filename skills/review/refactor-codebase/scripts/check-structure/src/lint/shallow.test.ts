import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sample } from '../../test/support/sample.ts';
import type { ItemId } from '../analysis/program.ts';
import { Graph } from '../graph/graph.ts';
import { check } from './shallow.ts';

/** `store`, with a child module, whose `Store` has `shown` methods that `app`
 * calls and `hidden` that only `Store` calls. */
function store(shown: number, hidden: number): Sample {
  const sample = new Sample();
  const [storeModule, app] = [sample.module('store'), sample.module('app')];
  sample.module('store::table');
  const ty = sample.item(storeModule, 'Store', 'type');
  const run = sample.item(app, 'run', 'function');
  const helpers: ItemId[] = [];
  for (let i = 0; i < hidden; i++) helpers.push(sample.member(ty, storeModule, `Store::helper${i}`, 'function'));
  for (let i = 0; i < shown; i++) {
    const method = sample.member(ty, storeModule, `Store::m${i}`, 'function');
    sample.refer(run, method);
    for (const helper of helpers) sample.refer(method, helper);
  }
  return sample;
}

/** `store`, with a child module, that hides nothing and shows to `app` a type
 * `T{i}` with `widths[i]` methods for each `i`, and `free` free functions
 * `f{i}`. */
function things(widths: number[], free: number): Sample {
  const sample = new Sample();
  const [storeModule, app] = [sample.module('store'), sample.module('app')];
  sample.module('store::table');
  const run = sample.item(app, 'run', 'function');
  widths.forEach((width, t) => {
    const ty = sample.item(storeModule, `T${t}`, 'type');
    for (let i = 0; i < width; i++) sample.refer(run, sample.member(ty, storeModule, `T${t}::m${i}`, 'function'));
  });
  for (let i = 0; i < free; i++) sample.refer(run, sample.item(storeModule, `f${i}`, 'function'));
  return sample;
}

/** Adds to `store` a free function `name` that `app` calls and whose code uses
 * each of `types`. */
function knowing(sample: Sample, name: string, types: string[]): void {
  const storeModule = sample.module('store');
  const function_ = sample.item(storeModule, name, 'function');
  sample.refer(named(sample, 'run'), function_);
  for (const ty of types) sample.refer(function_, named(sample, ty));
}

function named(sample: Sample, name: string): ItemId {
  return sample.program.items.findIndex((item) => item.name === name);
}

function keys(sample: Sample): string[] {
  return check(sample.program, new Graph(sample.program), undefined).map((diagnostic) => diagnostic.key);
}

function notes(sample: Sample): string[] {
  const diagnostics = check(sample.program, new Graph(sample.program), undefined);
  assert.equal(diagnostics.length, 1);
  return diagnostics[0]!.notes;
}

test('a module that shows more than it hides, and more than seven, is shallow', () => {
  assert.deepEqual(keys(store(8, 8)), ['p::store']);
  const sample = store(8, 8);
  assert.deepEqual(check(sample.program, new Graph(sample.program), undefined)[0]!.picture, {
    kind: 'lists',
    shown: 8,
    hidden: 8,
    lists: [['Store', 8]],
  });
  assert.deepEqual(keys(store(8, 9)), []);
  assert.deepEqual(keys(store(7, 0)), []);
});

test('a module that holds only one judged module is judged as it', () => {
  const sample = new Sample();
  const [storeModule, app] = [sample.module('com::example::store'), sample.module('app')];
  sample.module('com::example::store::table');
  const ty = sample.item(storeModule, 'Store', 'type');
  const run = sample.item(app, 'run', 'function');
  for (let i = 0; i < 8; i++) sample.refer(run, sample.member(ty, storeModule, `Store::m${i}`, 'function'));
  assert.deepEqual(keys(sample), ['p::com::example::store']);
  const com = sample.module('com');
  sample.item(com, 'Shared', 'type');
  assert.deepEqual(keys(sample), ['p::com', 'p::com::example::store'], '`com` holds a type of its own');
});

test('seven is a limit on each list, not on their sum', () => {
  assert.deepEqual(keys(things([5, 5, 5], 0)), []);
  assert.deepEqual(keys(things([5, 4, 3], 1)), []);
  assert.deepEqual(keys(things([7, 7, 7, 7, 7, 7, 7], 0)), []);
  assert.deepEqual(keys(things([], 7)), []);
  assert.deepEqual(keys(things([], 8)), ['p::store']);
  assert.deepEqual(keys(things([8], 0)), ['p::store']);
});

test('the notes name each list that is too long, the things first, then the widest', () => {
  assert.deepEqual(notes(things([2, 8], 5)), [
    '`T1` shows 8 functions: T1::m0, T1::m1, T1::m2, T1::m3, T1::m4, T1::m5, T1::m6, +1 more',
  ]);
  assert.deepEqual(notes(things([8, 9, 9], 5)), [
    'shows 8 things: T1, T2, T0, f0, f1, f2, f3, +1 more',
    '`T1` shows 9 functions: T1::m0, T1::m1, T1::m2, T1::m3, T1::m4, T1::m5, T1::m6, +2 more',
    '`T2` shows 9 functions: T2::m0, T2::m1, T2::m2, T2::m3, T2::m4, T2::m5, T2::m6, +2 more',
    '`T0` shows 8 functions: T0::m0, T0::m1, T0::m2, T0::m3, T0::m4, T0::m5, T0::m6, +1 more',
  ]);
  assert.deepEqual(notes(things([1], 7)), ['shows 8 things: T0, f0, f1, f2, f3, f4, f5, +1 more']);
});

test('a free function is on the list of each type of the module it knows', () => {
  const sample = things([6], 0);
  knowing(sample, 'fa', ['T0']);
  knowing(sample, 'fb', ['T0']);
  assert.deepEqual(keys(sample), ['p::store']);
  assert.deepEqual(keys(things([6], 2)), []);

  const two = things([6, 6], 0);
  knowing(two, 'both', ['T0', 'T1']);
  knowing(two, 'first', ['T0']);
  knowing(two, 'second', ['T1']);
  assert.deepEqual(notes(two), [
    '`T0` shows 8 functions: T0::m0, T0::m1, T0::m2, T0::m3, T0::m4, T0::m5, both, +1 more',
    '`T1` shows 8 functions: T1::m0, T1::m1, T1::m2, T1::m3, T1::m4, T1::m5, both, +1 more',
  ]);
});

test('a free function that knows no type of the module is a thing of its own', () => {
  const sample = things([], 7);
  const app = sample.module('app');
  sample.item(app, 'Outside', 'type');
  knowing(sample, 'e', ['Outside']);
  assert.deepEqual(notes(sample), ['shows 8 things: e, f0, f1, f2, f3, f4, f5, +1 more']);
});

test('lists that share a free function never make a module shallow that shows seven', () => {
  const sample = things([0, 0, 0, 0, 0, 0, 0, 0], 0);
  knowing(
    sample,
    'build',
    Array.from({ length: 8 }, (_, t) => `T${t}`),
  );
  assert.deepEqual(keys(sample), []);
});

test('wrappers count for nothing, and a method counts at its type’s home', () => {
  const sample = store(8, 8);
  const ty = 0;
  const [storeModule, app] = [sample.module('store'), sample.module('app')];
  // Eight private forwarders do not hide anything.
  for (let i = 0; i < 8; i++) {
    const forwarder = sample.member(ty, storeModule, `Store::pad${i}`, 'function');
    sample.program.wrappers.set(forwarder, { kind: 'forwarder', target: 3, fields: [] });
  }
  // A method written in `app` is still the store's.
  const moved = sample.member(ty, app, 'Store::moved', 'function');
  const run = 1;
  sample.refer(run, moved);
  const diagnostics = check(sample.program, new Graph(sample.program), undefined);
  assert.equal(diagnostics[0]!.message, '`p::store` is shallow: it shows 9 of its 17 functions');
});
