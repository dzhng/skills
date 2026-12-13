// The port against the oracle, level by level. A level whose part of the port
// does not exist yet is skipped, never passed.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { type TestContext, test } from 'node:test';
import { compare, type Diff, formatDiff } from './compare.ts';
import { type Case, corpus } from './corpus.ts';
import { readGolden } from './golden.ts';
import { discard, materialize } from './materialize.ts';
import { NotImplemented, oracleBinary, type Recording, runCase, runOracle, runPort } from './oracle.ts';

const recorded = corpus.filter((kase) => !kase.tags?.includes('host'));
const live = corpus.filter((kase) => kase.tags?.includes('host'));

function assertNoDiffs(diffs: Diff[]): void {
  assert.equal(diffs.length, 0, diffs.slice(0, 5).map(formatDiff).join('\n'));
}

/** Runs `body`, and skips the test when it reaches a part of the port that
 * is not there yet. */
async function slot(t: TestContext, body: () => Promise<void>): Promise<void> {
  try {
    await body();
  } catch (error) {
    if (!(error instanceof NotImplemented)) throw error;
    t.skip(`not implemented: ${error.message}`);
  }
}

async function portRecording(kase: Case): Promise<Recording> {
  const workspace = await materialize(kase);
  try {
    return await runCase(kase, workspace, runPort);
  } finally {
    await discard(workspace);
  }
}

const codec = new URL('../../src/ir/jsonl.ts', import.meta.url);

test('L0: writing what readIr reads gives back every golden IR', async (t) => {
  await slot(t, async () => {
    if (!existsSync(codec)) throw new NotImplemented('src/ir/jsonl.ts');
    const { readIr, writeIr } = await import(codec.href);
    const diffs: Diff[] = [];
    for (const kase of recorded) {
      const ir = readGolden(kase.id).ir?.ir;
      if (ir !== undefined) diffs.push(...compare('L0', ir, writeIr(readIr(ir)) as string));
    }
    assertNoDiffs(diffs);
  });
});

test('L1: lints and output from every golden IR', (t) => {
  t.skip('not implemented: run() on an IR loader');
});

test('L2: the workspace layout of every golden', (t) => {
  t.skip('not implemented: workspace discovery');
});

test('L3: the lowered defs of every golden', (t) => {
  t.skip('not implemented: lowering');
});

test('L4 and L5: the CLI on every case matches its golden', async (t) => {
  await slot(t, async () => {
    const diffs: Diff[] = [];
    for (const kase of recorded) {
      const golden = readGolden(kase.id);
      const port = await portRecording(kase);
      if (golden.ir?.ir !== undefined && port.ir?.ir !== undefined) {
        diffs.push(...compare('L4', golden.ir.ir, port.ir.ir));
      }
      diffs.push(...compare('L5', golden, port, kase));
    }
    assertNoDiffs(diffs);
  });
});

test('L5 live: the CLI on cases that depend on the host matches the oracle', { skip: !oracleBinary() && 'set CHECK_STRUCTURE_ORACLE' }, async (t) => {
  await slot(t, async () => {
    const diffs: Diff[] = [];
    for (const kase of live) {
      const workspace = await materialize(kase);
      try {
        const port = await runCase(kase, workspace, runPort);
        diffs.push(...compare('L5', await runCase(kase, workspace, runOracle), port, kase));
      } finally {
        await discard(workspace);
      }
    }
    assertNoDiffs(diffs);
  });
});
