import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { recordedIds, goldenDir } from '../../test/parity/golden.ts';
import { analyze } from '../analysis/analyze.ts';
import { readIr, writeIr } from '../ir/jsonl.ts';
import { check } from './check.ts';

test('the IR written and read back lints as the workspace it was read from does', () => {
  const fixtures = recordedIds().filter((id) => !id.includes('/'));
  let linted = 0;
  for (const id of fixtures) {
    let text: string;
    try {
      text = readFileSync(`${goldenDir(id)}/ir.jsonl`, 'utf8');
    } catch {
      continue;
    }
    const workspace = readIr(text);
    assert.deepEqual(check(analyze(readIr(writeIr(workspace))), undefined), check(analyze(workspace), undefined), id);
    linted++;
  }
  assert.ok(linted >= 12, `${linted} fixtures`);
});
