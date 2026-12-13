// What binding names, on small workspaces: inline modules, imports through
// re-exports, globs and namespaces, `impl` blocks, the types of locals,
// forwarders and accessors, the fields code only reads, and the fields that
// may escape.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceIr } from '../../test/support/source-ir.ts';
import { analyze } from '../analysis/analyze.ts';
import type { ItemId, Program, Reference } from '../analysis/program.ts';

/** What the lints read of a workspace of `files`. */
async function programWith(files: [string, string][]): Promise<Program> {
  return analyze(await sourceIr(files));
}

/** One crate, `p`, of `files` below its root. */
function rust(files: [string, string][]): Promise<Program> {
  return programWith([['Cargo.toml', '[package]\nname = "p"\nversion = "0.1.0"\n'], ...files]);
}

function item(program: Program, name: string): ItemId {
  const found = program.items.findIndex((item) => item.name === name);
  assert.ok(found >= 0, `no item \`${name}\``);
  return found;
}

/** The member `name` of the type `parent`. */
function member(program: Program, parent: string, name: string): ItemId {
  const type = program.items.findIndex((item) => item.name === parent && item.kind === 'type');
  assert.ok(type >= 0, `no type \`${parent}\``);
  const found = program.items.findIndex((item) => item.parent === type && item.name.split('::').at(-1) === name);
  assert.ok(found >= 0, `no member \`${name}\``);
  return found;
}

/** The references written in the file at `path`, in the order written. */
function writtenIn(program: Program, path: string): Reference[] {
  return program.references.filter((reference) => program.files[reference.file]!.path === path);
}

/** The references to any of `items`, in the order written. */
function to(program: Program, items: ItemId[]): Reference[] {
  return program.references.filter((reference) => items.includes(reference.item));
}

test('inline modules are registered and test modules marked', async () => {
  const program = await rust([
    ['src/lib.rs', 'pub mod outer;\n'],
    ['src/outer.rs', 'pub struct Queue;\nmod tests {\n    mod helpers {\n        pub fn helper() {}\n    }\n}\n'],
  ]);
  const file = program.files.find((file) => file.path === 'src/outer.rs');
  assert.ok(file, 'the file is read');
  assert.equal(file.lines, 6);
  const outer = file.module;
  const tests = program.tree.findChildByName(outer, 'tests');
  assert.ok(tests !== undefined, 'the tests module is registered');
  assert.ok(program.tree.node(tests).test, 'a `tests` module is test code');
  const helpers = program.tree.findChildByName(tests, 'helpers');
  assert.ok(helpers !== undefined, 'nested inline modules are registered');
  assert.ok(program.tree.isTest(helpers), 'test code is inherited');
  const modules = program.items.filter((item) => item.kind === 'module').map((item) => item.module);
  assert.ok(modules.includes(outer));
  assert.ok(modules.includes(tests));
  assert.equal(program.items[item(program, 'helper')]!.owner, helpers);
});

test('re-export chains reach the original definition', async () => {
  const program = await rust([
    ['src/lib.rs', 'mod a;\nmod b;\nmod c;\n'],
    ['src/a.rs', 'pub struct Queue;\n'],
    ['src/b.rs', 'pub use crate::a::Queue as Q;\n'],
    ['src/c.rs', 'use crate::b::Q;\npub fn take(_q: Q) {}\n'],
  ]);
  const items = writtenIn(program, 'src/c.rs').map((reference) => reference.item);
  assert.deepEqual(items, [item(program, 'Queue')], 'the re-exported name is the original');
});

test('glob re-exports are transparent', async () => {
  const program = await rust([
    ['src/lib.rs', 'mod a;\nmod b;\nmod c;\n'],
    ['src/a.rs', 'pub struct Queue;\n'],
    ['src/b.rs', 'pub use crate::a::*;\n'],
    ['src/c.rs', 'use crate::b::*;\npub fn take(_q: Queue) {}\n'],
  ]);
  const items = writtenIn(program, 'src/c.rs').map((reference) => reference.item);
  assert.deepEqual(items, [item(program, 'Queue')]);
});

test('namespace imports reach the exported item', async () => {
  const program = await rust([
    ['src/lib.rs', 'mod a;\nmod c;\n'],
    ['src/a.rs', 'pub struct Queue;\n'],
    ['src/c.rs', 'use crate::a as ns;\npub fn take(_q: ns::Queue, _s: String) {}\n'],
  ]);
  const items = writtenIn(program, 'src/c.rs').map((reference) => reference.item);
  assert.deepEqual(items, [item(program, 'Queue')], 'a name outside the workspace names nothing');
});

test('impl blocks bind methods to their target type', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
use std::fmt::{self, Display};
use std::sync::Arc;
pub struct Queue;
impl Queue {
    pub fn push(&self) {}
}
impl Display for Queue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { Ok(()) }
}
pub fn handle(q: Option<Arc<Queue>>) {
    q.push();
}
`,
    ],
  ]);
  const queue = item(program, 'Queue');
  const block = program.items.find((item) => item.kind === 'impl');
  assert.ok(block, 'the inherent impl block exists');
  assert.equal(block.parent, queue);
  const push = item(program, 'Queue::push');
  assert.equal(program.items[push]!.parent, queue);
  assert.ok(program.items[push]!.takesSelf);
  const fmt = program.items[item(program, '<Queue as Display>::fmt')]!;
  assert.equal(fmt.parent, queue);
  assert.ok(fmt.traitImpl);
  const handle = item(program, 'handle');
  assert.ok(
    to(program, [push]).some((reference) => reference.holder === handle),
    'a call on a parameter of a wrapped type names the method',
  );
});

test('local types follow params, returns, calls and field chains', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
use std::sync::Arc;
pub struct Queue { inner: Inner, q_items: Vec<u32> }
pub struct Inner { items: Vec<u32> }
fn make() -> Option<Arc<Queue>> { None }
fn handle(q: Option<Arc<Queue>>) {
    let made = make();
    let inner = q.inner;
    q.inner.items.push(1);
    let _ = q.q_items;
    made.q_items.push(2);
    inner.items.push(3);
}
`,
    ],
  ]);
  const innerItems = member(program, 'Inner', 'items');
  const queueItems = member(program, 'Queue', 'q_items');
  const found = to(program, [innerItems, queueItems]).map((reference) => [reference.item, reference.copies]);
  assert.deepEqual(found, [
    [innerItems, false],
    [queueItems, true],
    [queueItems, false],
    [innerItems, false],
  ]);
});

test('forwarders resolve targets and guard cycles', async () => {
  const program = await rust([['src/lib.rs', 'pub fn alpha() { beta() }\npub fn beta() { alpha() }\n']]);
  const alpha = item(program, 'alpha');
  const beta = item(program, 'beta');
  assert.equal(program.wrappers.size, 1, 'a cycle closes exactly once');
  assert.deepEqual(program.wrappers.get(alpha), { kind: 'forwarder', target: beta, fields: [] });
  assert.ok(!program.wrappers.has(beta));
});

test('forwarders record the fields of self they call on', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
pub struct Inner;
impl Inner { pub fn push(&self) {} }
pub struct Queue { inner: Inner }
impl Queue { pub fn push(&self) { self.inner.push() } }
`,
    ],
  ]);
  assert.deepEqual(program.wrappers.get(item(program, 'Queue::push')), {
    kind: 'forwarder',
    target: item(program, 'Inner::push'),
    fields: [member(program, 'Queue', 'inner')],
  });
});

test('accessors classify lent, copied and read-only fields', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
pub struct Item;
pub struct Queue { items: Vec<Item>, count: u32, label: String }
pub trait Counted { fn trait_method(&self) -> u32; }
impl Queue {
    pub fn get_items(&self) -> &[Item] { self.items.as_slice() }
    pub fn set_count(&mut self, value: u32) { self.count = value; }
    pub fn label_copy(&self) -> &str { &self.label }
    pub fn computing(&self) -> u32 { self.items.len() as u32 + 1 }
    pub fn mismatched(&self) -> bool { self.items.as_ref() }
}
impl Counted for Queue {
    fn trait_method(&self) -> u32 { self.count }
}
pub fn outsider(q: Queue) {
    let _ = q.get_items().clone();
    q.get_items()[0];
    let _ = q.label;
}
`,
    ],
  ]);
  const items = member(program, 'Queue', 'items');
  const count = member(program, 'Queue', 'count');
  const label = member(program, 'Queue', 'label');
  const getter = item(program, 'Queue::get_items');
  assert.deepEqual(program.wrappers.get(getter), { kind: 'accessor', lent: [items], copied: [], toRead: true });
  assert.deepEqual(program.wrappers.get(item(program, 'Queue::set_count')), {
    kind: 'accessor',
    lent: [count],
    copied: [],
    toRead: false,
  });
  assert.deepEqual(program.wrappers.get(item(program, 'Queue::label_copy')), {
    kind: 'accessor',
    lent: [],
    copied: [label],
    toRead: true,
  });
  for (const rejected of ['Queue::computing', '<Queue as Counted>::trait_method', 'Queue::mismatched']) {
    assert.ok(!program.wrappers.has(item(program, rejected)), `\`${rejected}\` is no accessor`);
  }
  const outsider = item(program, 'outsider');
  const copies = to(program, [getter, label])
    .filter((reference) => reference.holder === outsider)
    .map((reference) => reference.copies);
  assert.deepEqual(
    copies,
    [true, false, true],
    'a read call of a lending getter, a call that works on what it lends, a read of a plain field',
  );
});

test('shared borrows and method calls copy only plain fields', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
pub struct Inner;
pub struct Queue { count: u32, flag: bool, name: String, bytes: Vec<u8>, items: Vec<Inner>, inner: Inner, maybe: Option<u32> }
pub fn outsider(q: Queue) {
    let _ = &q.count;
    let _ = &q.bytes;
    let _ = &q.items;
    let _ = &q.inner;
    let _ = &q.name;
    let _ = &q.maybe;
    let _ = q.count.pow(2);
    let _ = q.name.len();
    let _ = q.bytes.len();
    let _ = q.items.len();
    let _ = q.flag.then_some(1);
    let _ = q.maybe.is_some();
}
`,
    ],
  ]);
  const fields = ['count', 'flag', 'name', 'bytes', 'items', 'inner', 'maybe'].map((name) => member(program, 'Queue', name));
  const copies = to(program, fields).map((reference) => reference.copies);
  assert.deepEqual(copies, [true, true, false, false, true, true, true, false, false, false, true, false]);
});

test('accessor-lent plain fields decide shared-borrow and method-call copies', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
pub struct Item;
pub struct Queue { count: u32, name: String, items: Vec<Item> }
impl Queue {
    pub fn count_ref(&self) -> RwLockReadGuard<'_, u32> { self.count.read() }
    pub fn name_ref(&self) -> RwLockReadGuard<'_, String> { self.name.read() }
    pub fn items_ref(&self) -> &[Item] { self.items.as_ref() }
}
pub fn outsider(q: Queue) {
    let _ = &q.count_ref();
    let _ = q.count_ref().pow(2);
    q.count_ref()[0];
    let _ = &q.name_ref();
    let _ = q.name_ref().len();
    let _ = &q.items_ref();
    let _ = q.items_ref().len();
    let _ = q.items_ref().clone();
}
`,
    ],
  ]);
  const getters = ['Queue::count_ref', 'Queue::name_ref', 'Queue::items_ref'].map((name) => item(program, name));
  for (const getter of getters) {
    const wrapper = program.wrappers.get(getter);
    assert.ok(
      wrapper?.kind === 'accessor' && wrapper.toRead,
      `\`${program.items[getter]!.name}\` is an accessor that lends to read`,
    );
  }
  const copies = to(program, getters).map((reference) => reference.copies);
  assert.deepEqual(copies, [true, true, false, true, false, false, false, true]);
});

test('shared-borrow accessors copy plain fields and lend non-plain fields', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
pub struct Item;
pub struct Queue { bytes: Vec<u8>, items: Vec<Item> }
impl Queue {
    pub fn bytes_ref(&self) -> &Vec<u8> { &self.bytes }
    pub fn items_ref(&self) -> &Vec<Item> { &self.items }
}
`,
    ],
  ]);
  assert.deepEqual(program.wrappers.get(item(program, 'Queue::bytes_ref')), {
    kind: 'accessor',
    lent: [],
    copied: [member(program, 'Queue', 'bytes')],
    toRead: true,
  });
  assert.deepEqual(program.wrappers.get(item(program, 'Queue::items_ref')), {
    kind: 'accessor',
    lent: [member(program, 'Queue', 'items')],
    copied: [],
    toRead: true,
  });
});

test('each file binds its imports as its language does', { skip: 'awaiting TS frontend' }, async () => {
  const program = await programWith([
    ['Cargo.toml', '[package]\nname = "p"\nversion = "0.1.0"\n'],
    ['src/lib.rs', 'mod core;\nuse crate::core::Thing;\npub fn f(_t: Thing) {}\n'],
    ['src/core.rs', 'pub struct Thing;\n'],
    ['package.json', '{"name":"web"}'],
    ['web/a.ts', "import { Thing } from './b';\nexport function f(t: Thing) {}\n"],
    ['web/b.ts', 'export class Thing {}\n'],
  ]);
  const named = (path: string) =>
    writtenIn(program, path).map((reference) => {
      const found = program.items[reference.item]!;
      return `${found.name} ${found.file === undefined ? '' : program.files[found.file]!.path}`;
    });
  assert.deepEqual(named('src/lib.rs'), ['Thing src/core.rs']);
  assert.deepEqual(named('web/a.ts'), ['Thing web/b.ts']);
});

test('Self return types resolve to the enclosing type', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
pub struct Stack { levels: Vec<u32> }
impl Stack {
    pub fn new() -> Self { todo!() }
    pub fn maybe() -> Option<Self> { None }
    pub fn via_self() { let s = Self::new(); s.levels.push(1); }
}
pub fn user() {
    let s = Stack::new();
    s.levels.push(1);
    let m = Stack::maybe();
    m.levels.push(2);
}
`,
    ],
  ]);
  assert.equal(to(program, [member(program, 'Stack', 'levels')]).length, 3);
});

test('type aliases expand for field and method resolution', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
pub struct SchedulingState;
impl SchedulingState { pub fn state_here(&self) {} }
pub type Scheduling = SchedulingState;
pub type Scheduling2 = Scheduling;
pub struct Thread { scheduling: Scheduling2 }
impl Thread { pub fn state(&self) { self.scheduling.state_here() } }
`,
    ],
  ]);
  assert.deepEqual(program.wrappers.get(item(program, 'Thread::state')), {
    kind: 'forwarder',
    target: item(program, 'SchedulingState::state_here'),
    fields: [member(program, 'Thread', 'scheduling')],
  });
});

test('cross-crate trait impls do not attach to foreign types', async () => {
  const program = await programWith([
    ['Cargo.toml', '[workspace]\nmembers = ["foreign", "local"]\nresolver = "3"\n'],
    ['foreign/Cargo.toml', '[package]\nname = "foreign"\nversion = "0.1.0"\n'],
    ['foreign/src/lib.rs', 'pub struct Entry;\n'],
    [
      'local/Cargo.toml',
      '[package]\nname = "local"\nversion = "0.1.0"\n\n[dependencies]\nforeign = { path = "../foreign" }\n',
    ],
    ['local/src/lib.rs', 'use foreign::Entry;\nimpl From<u32> for Entry {\n    fn from(_: u32) -> Self { Entry }\n}\n'],
  ]);
  const from = program.items.find((item) => item.kind === 'function' && item.name.endsWith('from'));
  assert.ok(from, "the trait's method is an item");
  assert.equal(from.parent, undefined);
  assert.ok(from.traitImpl);
});

test('a child module imports the private types of its ancestors', async () => {
  const program = await rust([
    ['src/lib.rs', 'mod socket;\n'],
    ['src/socket/mod.rs', 'mod options;\nstruct Socket;\n'],
    ['src/socket/options.rs', 'use crate::socket::Socket;\nimpl Socket {\n    fn flag(&self) {}\n}\n'],
  ]);
  assert.equal(program.items[item(program, 'Socket::flag')]!.parent, item(program, 'Socket'));
});

test('transparent methods preserve the peeled receiver type', async () => {
  const program = await rust([
    [
      'src/lib.rs',
      `
pub struct Ends { top: u32 }
pub struct Walk { ends: Option<Ends> }
impl Walk {
    pub fn next(&mut self) {
        let e = self.ends.as_mut();
        let _ = e.top;
    }
}
`,
    ],
  ]);
  assert.equal(to(program, [member(program, 'Ends', 'top')]).length, 1);
});

test('escaping fields are public ones and ones unplaced code may reach', async () => {
  const program = await rust([
    ['src/lib.rs', 'mod ring;\nmod other;\n'],
    [
      'src/ring.rs',
      `
pub struct Queue { pub pub_f: u32, extent: u32, limit: u32, owners: u32 }
impl Queue {
    pub fn get_owners(&self) -> u32 { self.owners }
}
fn outsider_same(unknown: Thing) {
    let _ = unknown.extent;
}
`,
    ],
    [
      'src/other.rs',
      `
fn outsider_other(unknown: Thing) {
    let _ = unknown.limit;
    unknown.get_owners();
}
`,
    ],
  ]);
  const escapes = (name: string) => program.items[member(program, 'Queue', name)]!.mayEscape;
  assert.ok(escapes('pub_f'), 'a public field');
  assert.ok(escapes('extent'), 'named by an access no def answers in its module');
  assert.ok(!escapes('limit'), 'named so only in another module');
  assert.ok(escapes('owners'), 'lent by a getter an unplaced call names');
});
