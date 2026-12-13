import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { corpus, defaultModes, UPSTREAM_FIXTURES } from './corpus.ts';
import { readGoldenMeta, recordedIds } from './golden.ts';
import { discard, inputsDigest, materialize, workspaceFiles } from './materialize.ts';
import { ORACLE_COMMIT } from './oracle.ts';

const recorded = corpus.filter((kase) => !kase.tags?.includes('host'));

test('the corpus holds every fixture and variant, once each, under unique ids', () => {
  const subdirectories = (path: string) => readdirSync(new URL(path, UPSTREAM_FIXTURES)).sort();
  const fixtures = subdirectories('fixtures/');
  const variants = subdirectories('variants/').flatMap((fixture) =>
    subdirectories(`variants/${fixture}/`).map((variant) => `${fixture}/${variant}`),
  );
  const plain = corpus.filter((kase) => kase.edits === undefined && kase.allow === undefined);
  for (const fixture of fixtures) {
    assert.ok(plain.some((kase) => kase.id === fixture && kase.fixture === fixture && !kase.variant), fixture);
  }
  for (const id of variants) assert.ok(plain.some((kase) => kase.id === id && `${kase.fixture}/${kase.variant}` === id), id);
  // Unique even where file names ignore case.
  const ids = corpus.map((kase) => kase.id.toLowerCase());
  assert.equal(new Set(ids).size, ids.length);
});

test('every golden was recorded by the pinned oracle from the case as it stands', async () => {
  for (const kase of recorded) {
    const meta = readGoldenMeta(kase.id);
    assert.ok(meta, `${kase.id} has no golden: run test/parity/dev/record-goldens.ts`);
    assert.equal(meta.oracle, ORACLE_COMMIT, kase.id);
    assert.deepEqual(meta.args, kase.args, kase.id);
    assert.deepEqual(meta.env, kase.env, kase.id);
    assert.deepEqual(Object.keys(meta.runs), defaultModes(kase), kase.id);
    const workspace = await materialize(kase);
    try {
      assert.equal(meta.inputs, await inputsDigest(workspace), `${kase.id}: re-record its golden`);
    } finally {
      await discard(workspace);
    }
  }
  const ids = new Set(recorded.map((kase) => kase.id));
  assert.deepEqual(
    recordedIds().filter((id) => !ids.has(id)),
    [],
    'goldens of no case',
  );
});

/** A `cfg` predicate whose value is the target's. */
const HOST_CFG = /cfg(?:_attr)?\([^\n]*\b(?:windows|unix|target_[a-z_]+)\b/;

test('a case whose code depends on the host names its target, or runs live only', async () => {
  for (const kase of recorded) {
    const workspace = await materialize(kase);
    try {
      const files = (await workspaceFiles(workspace)).filter((path) => path.endsWith('.rs'));
      const hosted = files.filter((path) => HOST_CFG.test(readFileSync(join(workspace, path), 'utf8')));
      if (hosted.length > 0) {
        assert.ok(kase.args.some((arg) => arg === '--target' || arg.startsWith('--target=')), `${kase.id}: ${hosted}`);
      }
    } finally {
      await discard(workspace);
    }
  }
});
