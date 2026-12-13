import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sample } from '../../test/support/sample.ts';
import type { NodeId } from '../model/tree.ts';
import { check, holders } from './layout.ts';

/** Single-letter names, from `a`, as many as `count`. */
function letters(count: number): string[] {
  return Array.from({ length: count }, (_, at) => String.fromCharCode(0x61 + at));
}

/** A sample whose crate, `p`, has its root at `src/lib.rs`, and the crate's
 * node. */
function crateP(): [Sample, NodeId] {
  const sample = new Sample();
  const tree = sample.program.tree;
  const p = tree.child(tree.root(), 'package', 'p');
  sample.file(p, 'src/lib.rs', 1);
  return [sample, p];
}

function keys(sample: Sample, scope: NodeId | undefined): string[] {
  return check(sample.program, scope).map((diagnostic) => `${diagnostic.lint} ${diagnostic.key}`);
}

test('a directory of more than fifteen files and directories is wide', () => {
  const [sample] = crateP();
  for (const name of letters(14)) sample.module(name);
  assert.deepEqual(keys(sample, undefined), []);
  sample.module('o::p');
  const diagnostics = check(sample.program, undefined);
  assert.equal(diagnostics.length, 1);
  const wide = diagnostics[0]!;
  assert.equal(wide.key, 'src/');
  assert.equal(wide.message, '`src/` is wide: it holds 16 files and directories, more than 15');
  assert.deepEqual(wide.location, { file: 'src/lib.rs', line: 1 });
  assert.deepEqual(wide.notes, ['15 files: a.rs, b.rs, c.rs, d.rs, e.rs, f.rs, g.rs, +8 more', '1 directory: o/']);
  assert.deepEqual(wide.picture, { kind: 'bar', label: 'holds', length: 16, most: 15 });
});

test('a wide directory is found where its modules are declared', () => {
  const [sample] = crateP();
  const store = sample.module('store');
  for (const name of letters(16)) {
    sample.file(store, `src/store/${name}.rs`, 1);
    sample.file(store, `tests/${name}.rs`, 1);
  }
  const location = (key: string) => check(sample.program, undefined).find((diagnostic) => diagnostic.key === key)?.location;
  assert.deepEqual(location('src/store/'), { file: 'src/store.rs', line: 1 });
  assert.ok(check(sample.program, undefined).some((diagnostic) => diagnostic.key === 'tests/'));
  assert.equal(location('tests/'), undefined);
  sample.file(store, 'src/store/mod.rs', 1);
  assert.deepEqual(location('src/store/'), { file: 'src/store/mod.rs', line: 1 });
});

test('a file of more than 2000 lines is long', () => {
  const [sample, p] = crateP();
  sample.file(p, 'src/table.rs', 2_000);
  assert.deepEqual(keys(sample, undefined), []);
  sample.program.files[sample.program.files.length - 1]!.lines = 2_001;
  const diagnostics = check(sample.program, undefined);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0]!.key, 'src/table.rs');
  assert.equal(diagnostics[0]!.message, '`src/table.rs` is long: it has 2001 lines, more than 2000');
});

test('a wide directory concerns what is below it, and a long file its module', () => {
  const [sample, p] = crateP();
  const modules = letters(15).map((name) => sample.module(name));
  sample.program.files[1]!.lines = 2_001;
  const tree = sample.program.tree;
  const q = tree.child(tree.root(), 'package', 'q');
  sample.file(q, 'q/src/lib.rs', 1);
  const both = ['long-file src/a.rs', 'wide-directory src/'];
  assert.deepEqual(keys(sample, undefined), both);
  assert.deepEqual(keys(sample, p), both);
  assert.deepEqual(keys(sample, modules[0]), both);
  assert.deepEqual(keys(sample, modules[1]), ['wide-directory src/']);
  assert.deepEqual(keys(sample, q), []);
});

test('a path is held by each directory above it', () => {
  assert.deepEqual(holders('src/lint/cycles.rs'), [
    ['', 'src/'],
    ['src', 'lint/'],
    ['src/lint', 'cycles.rs'],
  ]);
  assert.deepEqual(holders('build.rs'), [['', 'build.rs']]);
});
