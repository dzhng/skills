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
import { loweredDefs, oracleIr, portIr, rustPart } from './frontend.ts';
import { type IrJson, parseIrJson, projectLayout, projectUnbound } from './project.ts';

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

/** The cases whose golden IR has a Rust part, the part the port reads. */
function rustCases(): { kase: Case; oracle: IrJson }[] {
  return recorded.flatMap((kase) => {
    const ir = readGolden(kase.id).ir?.ir;
    if (ir === undefined || kase.tags?.includes('dropped')) return [];
    const oracle = rustPart(parseIrJson(ir));
    return oracle.files.length === 0 && oracle.defs.length === 0 ? [] : [{ kase, oracle }];
  });
}

test('L2: the workspace layout of every golden', async () => {
  const diffs: Diff[] = [];
  const cases = rustCases();
  assert.ok(cases.length > 40, 'every Rust fixture, variant and scenario');
  for (const { kase, oracle } of cases) {
    const workspace = await materialize(kase);
    try {
      const port = await portIr(workspace, kase);
      const found = compare('L2', projectLayout(oracle), port === undefined ? undefined : projectLayout(port));
      diffs.push(...found.map((diff) => ({ ...diff, field: `${kase.id}: ${diff.field}` })));
    } finally {
      await discard(workspace);
    }
  }
  assertNoDiffs(diffs);
});

const upstream = process.env.CHECK_STRUCTURE_UPSTREAM;

test('L2 live: the workspace layout of upstream itself and of the cases that depend on the host', { skip: !(oracleBinary() && upstream) && 'set CHECK_STRUCTURE_ORACLE and CHECK_STRUCTURE_UPSTREAM' }, async () => {
  const args = ['--lang', 'rust'];
  const oracle = rustPart(parseIrJson(await oracleIr(oracleBinary()!, upstream!, args)));
  const port = await portIr(upstream!, { args });
  assert.ok(oracle.files.length > 50);
  const diffs = compare('L2', projectLayout(oracle), port === undefined ? undefined : projectLayout(port));
  for (const kase of live) {
    const workspace = await materialize(kase);
    try {
      const expected = rustPart(parseIrJson(await oracleIr(oracleBinary()!, workspace, kase.args)));
      const found = await portIr(workspace, kase);
      diffs.push(...compare('L2', projectLayout(expected), found === undefined ? undefined : projectLayout(found)));
    } finally {
      await discard(workspace);
    }
  }
  assertNoDiffs(diffs);
});

test('L3: the lowered defs of every golden', async () => {
  const diffs: Diff[] = [];
  for (const { kase, oracle } of rustCases()) {
    const workspace = await materialize(kase);
    try {
      const port = await portIr(workspace, kase);
      const found = compare('L3', projectUnbound(loweredDefs(oracle)), port === undefined ? undefined : projectUnbound(loweredDefs(port)));
      diffs.push(...found.map((diff) => ({ ...diff, field: `${kase.id}: ${diff.field}` })));
    } finally {
      await discard(workspace);
    }
  }
  assertNoDiffs(diffs);
});

test('L3 live: the lowered defs of upstream itself and of the cases that depend on the host', { skip: !(oracleBinary() && upstream) && 'set CHECK_STRUCTURE_ORACLE and CHECK_STRUCTURE_UPSTREAM' }, async () => {
  const args = ['--lang', 'rust'];
  const oracle = rustPart(parseIrJson(await oracleIr(oracleBinary()!, upstream!, args)));
  const port = await portIr(upstream!, { args });
  assert.ok(oracle.defs.length > 1000);
  const diffs = compare('L3', projectUnbound(loweredDefs(oracle)), port === undefined ? undefined : projectUnbound(loweredDefs(port)));
  for (const kase of live) {
    const workspace = await materialize(kase);
    try {
      const expected = rustPart(parseIrJson(await oracleIr(oracleBinary()!, workspace, kase.args)));
      const found = await portIr(workspace, kase);
      diffs.push(...compare('L3', projectUnbound(loweredDefs(expected)), found === undefined ? undefined : projectUnbound(loweredDefs(found))));
    } finally {
      await discard(workspace);
    }
  }
  assertNoDiffs(diffs);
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
