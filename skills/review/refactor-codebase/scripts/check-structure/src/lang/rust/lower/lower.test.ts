// What Rust's lowering writes of a file: its defs and what holds each, its
// imports, its inline modules, what `cfg` leaves out, and what a function binds
// its locals to.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IrNode } from '../../../ir/model.ts';
import type { Decl, ImportKind, Lowered } from '../../../lower/lowered.ts';
import { Tree } from '../../../model/tree.ts';
import { loadParsers } from '../../../parse/grammars.ts';
import { runInWorker } from '../../../parse/host.ts';
import { Configuration } from '../../../workspace/configuration.ts';
import { lower } from './lower.ts';

const parsers = await loadParsers();

function lowered(source: string): Lowered {
  const tree = new Tree();
  const pkg = tree.child(tree.root(), 'package', 'p');
  const file = {
    absPath: '/nonexistent/check-structure-rust-lower/src/lib.rs',
    relPath: 'src/lib.rs',
    moduleId: pkg,
    packageId: pkg,
    language: 'rust' as const,
    isTest: false,
  };
  return lower(file, source, new Configuration(), parsers);
}

/** The decls named `name`, each with its index. */
function named(file: Lowered, name: string): [number, Decl][] {
  return file.decls.flatMap((decl, index): [number, Decl][] => (decl.name === name ? [[index, decl]] : []));
}

/** The one decl named `name`, and its index. */
function decl(file: Lowered, name: string): [number, Decl] {
  const found = named(file, name);
  assert.equal(found.length, 1, `one decl \`${name}\``);
  return found[0]!;
}

/** Every node of every decl's code, the files' bodies too. */
function nodes(file: Lowered): IrNode[] {
  const out: IrNode[] = [];
  const go = (node: IrNode) => {
    out.push(node);
    for (const child of node.children) go(child);
  };
  for (const each of file.decls) {
    for (const root of each.def.annotations) go(root);
    if (each.def.body !== undefined) go(each.def.body);
  }
  for (const [, body] of file.bodies) go(body);
  return out;
}

/** The lines of the members named `member` read anywhere in the file. */
function memberLines(file: Lowered, member: string): number[] {
  return nodes(file)
    .filter((node) => node.kind === 'field' && node.name === member)
    .map((node) => node.line);
}

test('types and their fields are declared with parents', () => {
  const file = lowered(`
pub struct Queue { pub items: Vec<u32>, head: usize, marker: PhantomData<fn()> }
pub struct Pair(u32, pub i32);
pub enum State { Idle, Busy { at: u32 }, Done(u8) }
`);
  const [queue, queueDecl] = decl(file, 'Queue');
  assert.equal(queueDecl.def.kind, 'type');
  assert.ok(queueDecl.def.exported);
  for (const name of ['items', 'head', 'marker']) {
    const [, field] = decl(file, name);
    assert.equal(field.parent, queue, name);
    assert.equal(field.def.kind, 'field', name);
  }
  assert.ok(decl(file, 'items')[1].def.exported);
  assert.ok(!decl(file, 'head')[1].def.exported);

  const [pair] = decl(file, 'Pair');
  const tuple = file.decls.filter((field) => field.parent === pair);
  assert.equal(tuple.length, 2, 'tuple fields are numbered');
  assert.deepEqual([tuple[0]!.name, tuple[1]!.name], ['0', '1']);
  assert.ok(!tuple[0]!.def.exported);
  assert.ok(tuple[1]!.def.exported);

  const [state] = decl(file, 'State');
  const [busy, busyDecl] = decl(file, 'Busy');
  assert.equal(busyDecl.def.kind, 'variant');
  assert.equal(busyDecl.parent, state);
  assert.equal(decl(file, 'at')[1].parent, busy);
});

test('traits and impls carry their targets and receivers', () => {
  const file = lowered(`
trait Show { fn show(&self) -> String; const LIMIT: usize; }
struct Queue;
impl Show for Queue {
fn show(&self) -> String { String::new() }
const LIMIT: usize = 1;
}
impl Queue {
fn reset(&mut self) {}
fn head(&self) -> usize { 0 }
}
`);
  const impls = file.decls.flatMap((each, index): [number, Decl][] => (each.def.kind === 'impl' ? [[index, each]] : []));
  assert.equal(impls.length, 2);
  const [traitImpl, traitDecl] = impls[0]!;
  assert.ok(traitDecl.traitImpl);
  assert.equal(traitDecl.def.implements?.name, 'Show');
  assert.equal(traitDecl.def.ty?.name, 'Queue');
  assert.ok(!impls[1]![1].traitImpl);

  const receiver = (each: Decl) => {
    const param = each.def.params[0];
    return param?.receiver ? param.ty?.name : undefined;
  };
  const show = named(file, 'show')[1]![1];
  assert.ok(show.traitImpl);
  assert.equal(receiver(show), '&');
  const limit = named(file, 'LIMIT')[1]![1];
  assert.equal(limit.def.kind, 'constant');
  assert.equal(limit.parent, traitImpl);
  const reset = decl(file, 'reset')[1];
  assert.equal(receiver(reset), '&mut');
  assert.ok(!reset.traitImpl);
});

test('use declarations are flattened with their kinds', () => {
  const file = lowered(`
use crate::a::{self, b::C as D, e::*};
use super::x;
pub use crate::y::Z;
use crate::w as namespace;
`);
  const describe = (kind: ImportKind): string => {
    switch (kind.kind) {
      case 'named':
        return `named ${kind.name}${kind.alias === undefined ? '' : ` as ${kind.alias}`}`;
      case 'namespace':
        return `namespace ${kind.alias}`;
      case 'glob':
        return 'glob';
      default:
        throw new Error('no Rust import is a default or side-effect one');
    }
  };
  const imports = file.imports.map((each) => JSON.stringify([each.path, describe(each.kind)]));
  const has = (path: string[], kind: string) => assert.ok(imports.includes(JSON.stringify([path, kind])), `${path} ${kind}`);
  has(['crate', 'a'], 'namespace a');
  has(['crate', 'a', 'b', 'C'], 'named C as D');
  has(['crate', 'a', 'e'], 'glob');
  has(['super', 'x'], 'namespace x');
  has(['crate', 'y', 'Z'], 'namespace Z');
  has(['crate', 'w'], 'named w as namespace');
  assert.ok(file.imports.some((each) => each.reexport && each.path.join('::') === 'crate::y::Z'));
});

test('inline modules carry scopes and test names', () => {
  const file = lowered(`
mod outer {
pub fn f() {}
mod inner { pub fn g() {} }
}
mod tests { fn t() {} }
#[cfg(test)]
mod gated { fn g() {} }
`);
  const modules = file.inlineModules.map((module) => [module.name, module.parent, module.test] as const);
  assert.deepEqual(modules[0], ['outer', 'file', false]);
  assert.deepEqual(modules[1], ['inner', 0, false]);
  assert.equal(modules[2]![0], 'tests');
  assert.ok(modules[2]![2]);
  assert.equal(modules[3]![0], 'gated');
  assert.ok(modules[3]![2]);
  const g = named(file, 'g');
  assert.notEqual(g[0]![1].scope, 'file');
  assert.ok(decl(file, 't')[1].def.test);
  assert.ok(g[1]![1].def.test);
});

test('cfg gates items and marks test items without skipping them', () => {
  const file = lowered(`
#[cfg(feature = "extra")]
pub fn extra() {}
#[cfg(test)]
pub fn only_tests() {}
#[test]
fn checks() { assert!(true); }
pub fn plain() {}
`);
  assert.equal(named(file, 'extra').length, 0);
  assert.ok(decl(file, 'only_tests')[1].def.test);
  assert.ok(decl(file, 'checks')[1].def.test);
  assert.ok(!decl(file, 'plain')[1].def.test);
});

test('a function binds its locals to their values', () => {
  const file = lowered(`
struct Queue { items: Vec<u32>, head: usize }
impl Queue {
fn make() -> Queue { Queue { items: Vec::new(), head: 0 } }
}
fn plain(q: &Queue) -> usize { let head = q.head; head }
`);
  const plain = decl(file, 'plain')[1];
  assert.equal(plain.bindings.length, 1);
  const head = plain.bindings[0]!;
  assert.equal(head.name, 'head');
  assert.equal(head.declared, undefined);
  assert.equal(head.init?.kind, 'value');
  if (head.init?.kind !== 'value') return;
  assert.deepEqual([head.init.value.kind, head.init.value.name], ['field', 'head']);
  assert.equal(head.init.value.children[0]!.name, 'q');
  const make = decl(file, 'make')[1];
  assert.equal(make.bindings.length, 0);
  assert.equal(make.def.params.length, 0);
});

test('a struct cfg leaves out before a module it leaves out takes its fields', () => {
  const file = lowered(`
#[cfg(feature = "off")]
pub struct Disabled(pub u32);
#[cfg(feature = "off")]
mod disabled_mod {
    pub fn hidden() {}
}
pub struct Kept(pub u32);
`);
  assert.equal(named(file, 'Disabled').length, 0);
  assert.equal(named(file, 'hidden').length, 0);
  const fields = file.decls.filter((each) => each.def.kind === 'field');
  assert.equal(fields.length, 1);
  assert.equal(fields[0]!.parent, decl(file, 'Kept')[0]);
});

test('types are written on what holds them', () => {
  const file = lowered(`
struct Holder { ring: Ring }
type Alias = crate::kinds::Kind;
const LIMIT: usize = 0;
impl Holder {
fn new(ring: &Ring) -> Option<Holder> {
    let holder = Holder { ring: Ring::new() };
    Some(holder)
}
}
`);
  assert.equal(decl(file, 'ring')[1].def.ty?.name, 'Ring');
  const made = decl(file, 'new')[1];
  const param = made.def.params[0]!.ty!;
  assert.deepEqual([param.name, param.args[0]!.name], ['&', 'Ring']);
  assert.equal(decl(file, 'Alias')[1].def.ty?.name, 'crate::kinds::Kind');
  const namedInNew: string[] = [];
  const go = (node: IrNode) => {
    if (node.kind === 'name' || node.kind === 'new') namedInNew.push(node.name ?? '');
    for (const child of node.children) go(child);
  };
  go(made.def.body!);
  assert.ok(namedInNew.includes('Holder'));
  assert.ok(namedInNew.includes('Ring::new'));
});

test('macro arguments are code at the lines they are written on', () => {
  const file = lowered(
    'struct Flags { names: Vec<String>, target: String }\nimpl Flags {\n    fn describe(&self) -> String {\n        format!("{}: {}", self.target, self.names.join(","))\n    }\n    fn empty(&self) -> Vec<String> {\n        vec![]\n    }\n}\nfn report(flags: &Flags) {\n    println!("{}", flags.names.len());\n}\n',
  );
  assert.deepEqual(memberLines(file, 'names'), [4, 11]);
});

test('a file reports its path, language and line count', () => {
  const file = lowered('//! docs\n\npub fn f() {}\n\n');
  assert.equal(file.path, 'src/lib.rs');
  assert.equal(file.language, 'rust');
  assert.ok(!file.test);
  assert.equal(file.lines, 4);
});

test('inner cfg attributes skip inactive files and mark test files', () => {
  const skipped = lowered('#![cfg(shuttle)]\n\npub struct World { pub x: u32 }\n');
  assert.equal(skipped.decls.length, 0);
  const tested = lowered('#![cfg(test)]\n\npub fn helper() {}\n');
  assert.ok(tested.test);
  assert.equal(tested.decls.length, 1);
  assert.ok(tested.decls[0]!.def.test);
});

test('a struct written in a method is not the impl block’s', () => {
  const file = lowered(`
pub struct HostOptions { pub control: u32 }
impl HostOptions {
    pub fn controlled(&self) {
        struct Guard { finished: bool }
        let _ = Guard { finished: true };
    }
}
`);
  const [guard, guardDecl] = decl(file, 'Guard');
  assert.equal(guardDecl.parent, undefined);
  assert.equal(decl(file, 'finished')[1].parent, guard);
});

test('a local bound to a borrow of an element keeps what it borrows', () => {
  const file = lowered(`
struct State { vcpus: Vec<Vcpu> }
struct Vcpu { asked: bool }
fn touch(state: &mut State, n: usize) {
    let vcpu = &mut state.vcpus[n];
    vcpu.asked = true;
}
`);
  const bindings = decl(file, 'touch')[1].bindings;
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0]!.name, 'vcpu');
  const init = bindings[0]!.init;
  assert.equal(init?.kind, 'value', 'vcpu is bound to a value');
  if (init?.kind !== 'value') return;
  const found: [string, string][] = [];
  const fields = (node: IrNode) => {
    const base = node.children[0];
    if (node.kind === 'field' && base !== undefined) found.push([base.name ?? '', node.name ?? '']);
    for (const child of node.children) fields(child);
  };
  fields(init.value);
  assert.deepEqual(found, [['state', 'vcpus']]);
});

test('cfg attributes skip inactive statements', () => {
  const file = lowered(`
struct Parts { hardware: u32 }
impl Parts {
    fn use_it(&self) {
        #[cfg(shuttle)]
        let _ = self.hardware;
    }
}
`);
  assert.deepEqual(memberLines(file, 'hardware'), [], 'a statement #[cfg(shuttle)] leaves out is left out');
});

test('patterns and closures bind locals to what they take', () => {
  const file = lowered(`
struct State { clients: Vec<Client> }
struct Client { unsent: Vec<u8> }
enum Order { Recorded(Client) }
fn check(state: &mut State, order: Order) {
    for c in &mut state.clients {
        let _ = c.unsent.len();
    }
    state.clients.retain_mut(|item| item.unsent.is_empty());
    if let Order::Recorded(rec) = order {
        let _ = rec.unsent.len();
    }
}
`);
  const bindings = decl(file, 'check')[1].bindings;
  assert.ok(bindings.some((b) => b.name === 'c' && b.init !== undefined));
  assert.ok(bindings.some((b) => b.name === 'item' && b.init !== undefined));
  assert.ok(
    bindings.some(
      (b) =>
        b.name === 'rec' &&
        b.init?.kind === 'variantPayload' &&
        b.init.index === 0 &&
        b.init.path.join('::') === 'Order::Recorded',
    ),
  );
});

test('a called parameter or local is a local and a called function a name', () => {
  const file = lowered(`
fn run(each: impl Fn(u32) -> u32) -> u32 {
    let twice = |x| each(x);
    helper(twice(1))
}
`);
  const callee = (name: string) => {
    const found = nodes(file)
      .filter((node) => node.kind === 'call')
      .flatMap((call) => (call.children[0] === undefined ? [] : [call.children[0]]))
      .filter((node) => node.name === name);
    assert.equal(found.length, 1, `one call of \`${name}\``);
    return [found[0]!.kind, found[0]!.symbol !== undefined];
  };
  assert.deepEqual(callee('each'), ['local', false]);
  assert.deepEqual(callee('twice'), ['local', false]);
  assert.deepEqual(callee('helper'), ['name', true]);
});

test('an expression 5,000 terms deep lowers on the worker stack', async () => {
  const deep = new URL('../../../../test/support/deep-lower.ts', import.meta.url);
  assert.equal(await runInWorker(deep, ['5000']), 0);
});
