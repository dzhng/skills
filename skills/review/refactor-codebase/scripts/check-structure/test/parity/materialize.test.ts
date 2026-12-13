import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { GIVEN_ALLOW, UPSTREAM_FIXTURES } from './corpus.ts';
import { discard, materialize, workspaceFiles } from './materialize.ts';

const upstream = (path: string) => readFileSync(new URL(path, UPSTREAM_FIXTURES), 'utf8');

test('the variant goes over the fixture and the edits over both, as upstream builds a workspace', async () => {
  // `getters` replaces ring.rs, policy.rs and report.rs, and leaves app.rs.
  const workspace = await materialize({
    id: 'order',
    fixture: 'field_leak',
    variant: 'getters',
    edits: { 'src/sched/policy.rs': 'edited\n', 'src/new/deep/file.rs': 'new\n' },
    allow: 'field-leak x\n',
    args: [],
  });
  try {
    const read = (path: string) => readFileSync(join(workspace, path), 'utf8');
    assert.equal(read('src/app.rs'), upstream('fixtures/field_leak/src/app.rs'));
    assert.notEqual(upstream('variants/field_leak/getters/src/queue/ring.rs'), upstream('fixtures/field_leak/src/queue/ring.rs'));
    assert.equal(read('src/queue/ring.rs'), upstream('variants/field_leak/getters/src/queue/ring.rs'));
    assert.equal(read('src/sched/policy.rs'), 'edited\n');
    assert.equal(read('src/new/deep/file.rs'), 'new\n');
    assert.equal(read(GIVEN_ALLOW), 'field-leak x\n');
    assert.deepEqual(await workspaceFiles(workspace), [
      'Cargo.toml',
      'src/app.rs',
      'src/lib.rs',
      'src/new/deep/file.rs',
      'src/queue/mod.rs',
      'src/queue/ring.rs',
      'src/sched/mod.rs',
      'src/sched/policy.rs',
      'src/sched/report.rs',
    ]);
  } finally {
    await discard(workspace);
  }
  assert.equal(existsSync(workspace), false);
});

test('a case with no fixture is an empty directory', async () => {
  const workspace = await materialize({ id: 'empty', fixture: null, args: [] });
  try {
    assert.deepEqual(await workspaceFiles(workspace), []);
  } finally {
    await discard(workspace);
  }
});
