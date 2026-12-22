// The skill as `install-skills` installs it: the folder copied on its own, run
// from a workspace outside this repository, with nothing on PATH and inside a
// project whose own modules are CommonJS. It must behave exactly as it does in
// place.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = fileURLToPath(new URL('../', import.meta.url));
const skill = fileURLToPath(new URL('../../../', import.meta.url));

test('an installed copy runs in a CommonJS project with no PATH, no NODE_PATH and no node_modules, as it does in place', () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'check-structure-install-')));
  try {
    const installed = join(scratch, 'refactor-codebase');
    cpSync(skill, installed, { recursive: true });
    writeFileSync(join(scratch, 'package.json'), '{"type":"commonjs"}');
    for (const fixture of ['typescript', 'field_leak']) {
      const workspace = join(scratch, fixture);
      cpSync(join(here, 'test/fixtures/upstream/fixtures', fixture), workspace, { recursive: true });
      const run = (launcher: string) =>
        spawnSync(process.execPath, [launcher, '--json'], {
          cwd: workspace,
          env: { HOME: scratch, PATH: '', NODE_PATH: '' },
          encoding: 'utf8',
        });
      const copy = run(join(installed, 'scripts/check-structure/check-structure.mjs'));
      const inPlace = run(join(here, 'check-structure.mjs'));
      assert.equal(copy.stderr, '', fixture);
      assert.equal(copy.status, 1, `${fixture} has findings`);
      assert.deepEqual([copy.status, copy.stdout], [inPlace.status, inPlace.stdout], fixture);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
