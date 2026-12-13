// L2 for the TypeScript frontend: the layout it discovers against the
// oracle's IR, on every golden and, live, on fixtures and on this repository.

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { compare, type Diff, formatDiff } from './compare.ts';
import { type Case, corpus } from './corpus.ts';
import { oracleIr } from './frontend.ts';
import { readGolden } from './golden.ts';
import { discard, materialize } from './materialize.ts';
import { oracleBinary } from './oracle.ts';
import { type IrJson, parseIrJson, projectLayout } from './project.ts';
import { typescriptLayout, typescriptPart } from './typescript-layout.ts';

function assertNoDiffs(diffs: Diff[]): void {
  assert.equal(diffs.length, 0, diffs.slice(0, 5).map(formatDiff).join('\n'));
}

/** `oracle`'s TypeScript layout against the port's of `workspace`. */
function layoutDiffs(name: string, oracle: IrJson, workspace: string, kase: Pick<Case, 'args'>): Diff[] {
  const port = typescriptLayout(workspace, kase);
  return compare('L2', projectLayout(typescriptPart(oracle)), port).map((diff) => ({ ...diff, field: `${name}: ${diff.field}` }));
}

test('L2 TypeScript: the workspace layout of every golden with a TypeScript part', async () => {
  const diffs: Diff[] = [];
  let compared = 0;
  for (const kase of corpus.filter((each) => !each.tags?.includes('host') && !each.tags?.includes('dropped'))) {
    const ir = readGolden(kase.id).ir?.ir;
    if (ir === undefined) continue;
    const oracle = parseIrJson(ir);
    if (typescriptPart(oracle).files.length === 0) continue;
    compared++;
    const workspace = await materialize(kase);
    try {
      diffs.push(...layoutDiffs(kase.id, oracle, workspace, kase));
    } finally {
      await discard(workspace);
    }
  }
  assert.ok(compared >= 5, 'the TypeScript fixture, its variants and the mixed one');
  assertNoDiffs(diffs);
});

/** This repository's root. */
const REPOSITORY = fileURLToPath(new URL('../../../../../../../', import.meta.url));

test('L2 TypeScript live: the fixtures, this repository and its video', { skip: !oracleBinary() && 'set CHECK_STRUCTURE_ORACLE' }, async (t) => {
  const diffs: Diff[] = [];
  const fixtureRuns: [string, string[]][] = [
    ['typescript', []],
    ['mixed', ['--lang', 'typescript']],
  ];
  for (const [fixture, args] of fixtureRuns) {
    const workspace = await materialize({ id: fixture, fixture, args });
    try {
      const oracle = parseIrJson(await oracleIr(oracleBinary()!, workspace, args));
      assert.ok(typescriptPart(oracle).files.length > 0, fixture);
      diffs.push(...layoutDiffs(`${fixture} ${args.join(' ')}`, oracle, workspace, { args }));
    } finally {
      await discard(workspace);
    }
  }
  for (const [name, directory] of [
    ['this repository', REPOSITORY],
    ['video', `${REPOSITORY}video`],
  ]) {
    const oracle = parseIrJson(await oracleIr(oracleBinary()!, directory!, []));
    const files = typescriptPart(oracle).files.length;
    assert.ok(files > 0, name);
    t.diagnostic(`${name}: ${files} TypeScript files`);
    diffs.push(...layoutDiffs(name!, oracle, directory!, { args: [] }));
  }
  assertNoDiffs(diffs);
});
