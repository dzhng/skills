// Rust's rules, on what a producer writes of Rust.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyOf, checkWrapperBodies, def, fieldNames, modes, type Use, uses } from '../../../test/support/lang-uses.ts';
import { NO_ORACLE, workspace } from '../../../test/support/oracle-ir.ts';
import type { IrWorkspace } from '../../ir/model.ts';
import { holdsNothing } from './lang.ts';
import type { Receiver } from './receiver.ts';

const options = { skip: NO_ORACLE };

function rust(source: string): Promise<IrWorkspace> {
  return workspace([
    ['Cargo.toml', '[package]\nname = "p"\nversion = "0.1.0"\n'],
    ['src/lib.rs', source],
  ]);
}

function computes(workspace: IrWorkspace, name: string): boolean {
  return bodyOf(workspace, 'rust', name).computes;
}

test('a marker field holds nothing', options, async () => {
  const ws = await rust('pub struct Queue { pub items: Vec<u32>, head: usize, marker: PhantomData<fn()> }\n');
  const ty = (name: string) => def(ws, name).ty!;
  assert.ok(holdsNothing('rust', ty('Queue::marker')));
  assert.ok(!holdsNothing('rust', ty('Queue::items')));
});

test('a body computes when it works something out', options, async () => {
  const ws = await rust(`
struct Queue { items: Vec<u32>, head: usize }
impl Queue {
fn len(&self) -> usize { self.items.len() }
fn make() -> Queue { Queue { items: Vec::new(), head: 0 } }
}
fn plain(q: &Queue) -> usize { let head = q.head; head }
fn adds(a: usize, b: usize) -> usize { a + b }
fn branches(q: &Queue) -> usize { if q.head > 0 { 0 } else { 1 } }
fn borrow(q: &Queue) -> &[u32] { &q.items }
fn derefs(q: &Queue) -> usize { *&q.head }
fn clones(q: &Queue) -> Queue { q.clone() }
fn makes() -> Queue { Queue::new() }
fn checks(q: &Queue) -> bool { q.items.len() > 1 }
`);
  for (const name of ['adds', 'branches', 'makes', 'checks']) assert.ok(computes(ws, name), name);
  for (const name of ['plain', 'borrow', 'derefs', 'clones']) assert.ok(!computes(ws, name), name);
  assert.deepEqual(def(ws, 'Queue::make').params, []);
});

test('a forwarder passes its parameters to one call', options, async () => {
  const ws = await rust(`
struct Wrapper { inner: Vec<u32> }
impl Wrapper {
fn push(&self, task: u32) -> bool { self.inner.push(task) }
fn get(&self, key: &u32) -> Option<u32> { self.inner.get(key) }
fn span(&self, raw: u32) -> u32 { helper(self, raw) }
fn bound(&self) -> u32 { self.target(self.inner) }
fn added(&self, x: u32) -> u32 { self.inner.get(x + 1) }
fn twice(&self, x: u32) -> u32 { let y = self.inner.get(x); y }
fn plain(x: u32) -> u32 { helper(x) }
fn unary(&self, x: i32) -> i32 { helper(-x) }
fn associated(&self, x: u32) -> u32 { Self::plain(x) }
fn tail(&self, x: u32) -> u32 { return helper(x); }
fn commented(&self, x: u32) -> u32 {
    // a note
    helper(x)
}
}
`);
  const forwarding = (name: string) => {
    const found = bodyOf(ws, 'rust', `Wrapper::${name}`).forwarding;
    return found && [found.callee.kind, found.callee.name, fieldNames(found.fields)];
  };
  assert.deepEqual(forwarding('push'), ['field', 'push', ['inner']]);
  assert.deepEqual(forwarding('get'), ['field', 'get', ['inner']]);
  assert.deepEqual(forwarding('span'), ['name', 'helper', []]);
  for (const name of ['bound', 'added', 'twice', 'unary']) assert.equal(forwarding(name), undefined, name);
  for (const name of ['plain', 'tail', 'associated']) assert.ok(forwarding(name) !== undefined, name);
  assert.deepEqual(forwarding('commented'), ['name', 'helper', []]);
});

test('an accessor lends, writes or reads the fields of its receiver', options, async () => {
  const ws = await rust(`
struct Wrapper { items: Vec<u32>, head: usize }
impl Wrapper {
fn items(&self) -> &Vec<u32> { &self.items }
fn items_mut(&mut self) -> &mut Vec<u32> { &mut self.items }
fn head(&self) -> usize { self.head }
fn set_head(&mut self, head: usize) { self.head = head; }
fn take(self) -> Vec<u32> { self.items }
fn len(&self) -> usize { self.items.len() }
}
struct View<'a> { slice: &'a [u8] }
impl<'a> View<'a> {
fn slice(&self) -> &'a [u8] { self.slice }
}
struct Table { values: Vec<u32> }
impl Table {
fn value(&self, at: usize) -> u32 { self.values[at] }
fn put(&mut self, at: usize, value: u32) { self.values[at] = value; }
fn borrowed(&self, at: usize) -> u32 { (&self.values)[at] }
}
`);
  // (lent, shared borrow, write) of the one field each reaches.
  const op = (name: string, field: string) => {
    const accessor = bodyOf(ws, 'rust', name).accessor;
    assert.ok(accessor !== undefined, `${name} is an accessor`);
    assert.equal(accessor.ops.size, 1, name);
    const found = accessor.ops.get(field)!;
    return [found.lent, found.sharedBorrow, found.write];
  };
  assert.deepEqual(op('Wrapper::items', 'items'), [false, true, false]);
  assert.deepEqual(op('Wrapper::items_mut', 'items'), [true, false, false]);
  assert.deepEqual(op('Wrapper::head', 'head'), [false, false, false]);
  assert.deepEqual(op('View::slice', 'slice'), [false, false, false]);
  assert.deepEqual(op('Wrapper::set_head', 'head'), [true, false, true]);
  assert.ok(!op('Wrapper::take', 'items')[0]);
  assert.equal(bodyOf(ws, 'rust', 'Wrapper::len').accessor, undefined, 'len computes');
  for (const name of ['Table::value', 'Table::put', 'Table::borrowed']) {
    const found = bodyOf(ws, 'rust', name);
    assert.ok(!found.computes, name);
    assert.equal(found.accessor, undefined, `${name} reaches into the field`);
  }
});

test('an accessor lends to write through interior mutability, callbacks and builders', options, async () => {
  const ws = await rust(`
struct State { items: Mutex<Vec<u32>>, head: Cell<usize>, count: usize }
impl State {
    fn lock_items(&self) -> MutexGuard<'_, Vec<u32>> { self.items.lock().unwrap() }
    fn set_head(&self, head: usize) { self.head.set(head); }
    fn with_items<R>(&self, f: impl Fn(&Mutex<Vec<u32>>) -> R) -> R { (f)(&self.items) }
    fn with_count(mut self, count: usize) -> Self { self.count = count; self }
}
`);
  const accessor = (name: string) => {
    const found = bodyOf(ws, 'rust', `State::${name}`).accessor;
    assert.ok(found !== undefined, `${name} is an accessor`);
    return found;
  };
  const locked = accessor('lock_items');
  assert.ok(!locked.lendsToWrite);
  assert.ok(locked.ops.get('items')!.lent);
  const setHead = accessor('set_head');
  assert.ok(setHead.lendsToWrite);
  assert.ok(setHead.ops.get('head')!.write);
  assert.ok(accessor('with_items').lendsToWrite);
  assert.ok(accessor('with_count').ops.get('count')!.write);
});

test('a member use reads, borrows, calls or works on it', options, async () => {
  const ws = await rust(`
struct Queue { items: Vec<u32>, head: usize }
fn work(q: &mut Queue) {
let _ = q.head;
q.head = 1;
q.head += 1;
let _ = &q.items;
let _ = &mut q.items;
let _ = q.items[0];
let _ = q.items.len();
q.items.push(1);
let _ = q.items.clone();
let _ = q.items.get(0);
let _ = q.items.get();
}
`);
  assert.deepEqual(modes(ws, 'rust', 'head', false), ['copyOrRead', 'work', 'work']);
  assert.deepEqual(modes(ws, 'rust', 'items', false), [
    'sharedBorrow',
    'work',
    'work',
    'methodCall',
    'work',
    'copyOrRead',
    'methodCall',
    'copyOrRead',
  ]);
  assert.ok(uses(ws, 'rust', 'len').every((found) => found.called));
  assert.deepEqual(uses(ws, 'rust', 'items')[3]!.receiver, { kind: 'local', name: 'q' });
});

test('a method call uses what it returns as its caller does', options, async () => {
  const ws = await rust(`
struct Queue { items: Vec<u32>, head: usize }
impl Queue {
fn items(&self) -> &Vec<u32> { &self.items }
fn head(&self) -> usize { self.head }
}
fn uses(q: &Queue) {
let _ = q.items().get(0);
let _ = q.items().clone();
let _ = q.items().len();
let _ = *q.head() + 1;
let _ = q.items();
}
`);
  const results = (member: string) =>
    uses(ws, 'rust', member)
      .filter((found) => found.called)
      .map((found) => found.result);
  assert.deepEqual(results('items'), ['methodCall', 'copyOrRead', 'methodCall', 'sharedBorrow']);
  assert.deepEqual(results('head'), ['copyOrRead']);
});

test('a member is read from self, a chain of fields or a call', options, async () => {
  const ws = await rust(`
struct Inner { buf: Vec<u32> }
struct Wrapper { inner: Inner }
impl Wrapper {
fn first(&self) -> u32 { self.inner.buf[0] + self.inner.buf.len() as u32 }
fn wrap(&self) -> u32 { create().inner.buf.len() as u32 }
}
`);
  const chain = (found: Use): [Receiver, string[]] | undefined =>
    found.receiver.kind === 'fieldChain' ? [found.receiver.base, fieldNames(found.receiver.fields)] : undefined;
  const is = (found: Use, base: Receiver, fields: string[]) => {
    const got = chain(found);
    return got !== undefined && JSON.stringify(got) === JSON.stringify([base, fields]);
  };
  assert.ok(uses(ws, 'rust', 'buf').some((found) => is(found, { kind: 'selfValue' }, ['inner'])));
  const len = uses(ws, 'rust', 'len');
  assert.ok(len.some((found) => found.called && is(found, { kind: 'selfValue' }, ['inner', 'buf'])));
  assert.ok(len.some((found) => is(found, { kind: 'callResult' }, ['inner', 'buf'])));
});

test('a struct literal reads into the fields it builds', options, async () => {
  const ws = await rust(`
struct Queue { items: Vec<u32>, head: usize }
fn build(head: usize) -> Queue { Queue { items: Vec::new(), head } }
`);
  for (const member of ['items', 'head']) {
    const found = uses(ws, 'rust', member);
    assert.equal(found.length, 1, member);
    assert.ok(!found[0]!.called);
    assert.equal(found[0]!.access, 'copyOrRead');
  }
});

test('macro arguments are read as code', options, async () => {
  const ws = await rust(
    'struct Flags { names: Vec<String>, target: String }\nimpl Flags {\n    fn describe(&self) -> String {\n        format!("{}: {}", self.target, self.names.join(","))\n    }\n    fn empty(&self) -> Vec<String> {\n        vec![]\n    }\n}\nfn report(flags: &Flags) {\n    println!("{}", flags.names.len());\n}\n',
  );
  assert.deepEqual(modes(ws, 'rust', 'target', false), ['copyOrRead']);
  assert.ok(!computes(ws, 'Flags::empty'));
});

test('a typed self receiver still forwards', options, async () => {
  const ws = await rust(`
struct Cache;
struct Insert<'a>(&'a Cache);
impl<'a> Insert<'a> {
    fn new(cache: &'a Cache) -> Self { Self(cache) }
}
impl Cache {
    fn insert<'a>(self: &'a Arc<Self>) -> Insert<'a> {
        Insert::new(self)
    }
}
`);
  const receiver = def(ws, 'Cache::insert').params[0]!;
  assert.ok(receiver.receiver);
  assert.equal(receiver.ty?.name, '&');
  assert.ok(bodyOf(ws, 'rust', 'Cache::insert').forwarding !== undefined, 'a typed self receiver still forwards');
});

test('wrapper bodies follow the shared rule', options, async () => {
  const ws = await rust(`
struct Holder { item: Vec<u32> }
impl Holder {
    fn forward(&self, input: u32) -> u32 { return helper(input); }
    fn forward_self(&self) -> u32 { return helper(self); }
    fn get(&self) -> Vec<u32> { let result = self.item; result }
    fn set(&mut self, input: Vec<u32>) { self.item = input; }
    fn reset(&mut self) { self.item = []; }
    fn peek(&self) -> u32 { self.item[0] }
    fn nested(&self) -> Vec<u32> { let f = |x| x + 1; self.item }
}
`);
  checkWrapperBodies(ws, 'rust', 'Holder::');
});

test('storing parameters through pass-through calls', options, async () => {
  const ws = await rust(`
struct Holder { item: Option<Vec<u32>>, slot: Cell<Vec<u32>> }
impl Holder {
    fn store(&mut self, item: Vec<u32>) { self.item = Some(item.clone()); }
    fn put(&self, item: Vec<u32>) { self.slot.set(item.clone()); }
    fn take(&self) -> Vec<u32> { self.slot.take() }
    fn put_constant(&self) { self.slot.set([]); }
    fn callback(&self, clone: impl Fn(&Option<Vec<u32>>)) { (clone)(&self.item); }
    fn path_call(&self, f: impl Fn(&Option<Vec<u32>>)) { f(&self.item); }
    fn method(&self, other: Other, update: u32) { other.update(update); }
}
`);
  const find = (name: string) => bodyOf(ws, 'rust', `Holder::${name}`);
  assert.ok(find('store').accessor!.ops.get('item')!.write);
  for (const name of ['put', 'take']) {
    const accessor = find(name).accessor!;
    assert.ok(accessor.ops.get('slot')!.write);
    assert.ok(accessor.lendsToWrite);
  }
  assert.equal(find('put_constant').accessor, undefined);
  for (const name of ['callback', 'path_call']) {
    const found = find(name);
    assert.ok(!found.computes, `${name}: calling a parameter passes on`);
    assert.ok(found.accessor!.lendsToWrite, name);
  }
  assert.ok(find('method').computes);
});
