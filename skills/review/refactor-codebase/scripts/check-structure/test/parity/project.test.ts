import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare } from './compare.ts';
import { readGolden } from './golden.ts';
import { leafName, parseIrJson, projectLayout, projectUnbound } from './project.ts';

const fieldLeak = readGolden('field_leak').ir!.ir!;

test('a leaf name is the last segment outside brackets', () => {
  assert.equal(leafName('Ready::new'), 'new');
  assert.equal(leafName('<u64 as Display>::fmt'), 'fmt');
  assert.equal(leafName('<Vec<a::B> as c::D>::e'), 'e');
  assert.equal(leafName('f'), 'f');
});

test('L3 sees through what binding decides, and not past what lowering does', () => {
  const unbound = (ir: string) => projectUnbound(parseIrJson(ir).defs);
  // Binding writes symbols; lowering writes everything else.
  const unresolved = fieldLeak.replaceAll(',"symbol":"runqueue::queue::ring::RunQueue::items"', '');
  assert.notEqual(unresolved, fieldLeak);
  assert.deepEqual(compare('L3', unbound(fieldLeak), unbound(unresolved)), []);
  const renamed = fieldLeak.replaceAll('"name":"items"', '"name":"elements"');
  const [diff] = compare('L3', unbound(fieldLeak), unbound(renamed));
  assert.match(diff!.path!, /\.name$/);

  const defs = unbound(fieldLeak);
  assert.doesNotMatch(JSON.stringify(defs), /"symbol"/);
  const places = defs.map((def) => `${def.file ?? ''}:${String(def.line ?? 0).padStart(4, '0')}`);
  assert.deepEqual(places, [...places].sort());
});

test('L2 keeps the files and the package and module defs, in order', () => {
  const layout = projectLayout(parseIrJson(fieldLeak));
  assert.deepEqual(layout.files[0], { path: 'src/lib.rs', module: 'runqueue', lines: 3, test: false });
  assert.deepEqual(
    layout.defs.map((def) => def.symbol),
    ['runqueue', 'runqueue::app', 'runqueue::queue', 'runqueue::queue::ring', 'runqueue::sched', 'runqueue::sched::policy', 'runqueue::sched::report'],
  );
});

test('L3 leaves out the names and forms binding writes, and keeps what lowering writes', () => {
  const lowered = { kind: 'impl', name: '', file: 'src/a.rs', line: 3, type: { name: 'Option', args: [] } };
  const bound = { ...lowered, name: 'Ring', symbol: 'p::impl Ring', type: { name: 'Option', symbol: 'std::option::Option', form: 'optional', args: [] } };
  assert.deepEqual(projectUnbound([bound]), projectUnbound([lowered]));
  const exported = projectUnbound([{ kind: 'function', name: 'f', exported: true }]);
  assert.notDeepEqual(exported, projectUnbound([{ kind: 'function', name: 'f' }]));
});
