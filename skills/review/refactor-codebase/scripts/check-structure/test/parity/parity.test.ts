// The port against the oracle, level by level:
//
// - L0: the IR codec writes back every golden IR as it reads it.
// - L1: the command line on a golden IR, in memory, gives each mode's golden
//   output. A case with no IR to read is left to L5.
// - L2 and L3: the port's frontends give each golden IR's layout and lowered
//   defs, so a difference is found where it starts, not only in the output.
// - L4 and L5: the port's CLI writes each golden's IR (L4) and output (L5)
//   byte for byte; live against the oracle on this repository, its video,
//   upstream and the cases that depend on the host.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { cli } from '../../src/cli/main.ts';
import { readIr, writeIr } from '../../src/ir/jsonl.ts';
import { loadFromIr, memoryIo } from '../support/cli.ts';
import { compare, type Diff, formatDiff } from './compare.ts';
import { type Case, corpus, GIVEN_ALLOW, type Mode } from './corpus.ts';
import { goldenDir, readGolden } from './golden.ts';
import { discard, materialize } from './materialize.ts';
import { BESIDE, modeArgs, type Outputs, oracleBinary, outPaths, type Recording, runCase, runOracle, runPort } from './oracle.ts';
import { loweredDefs, portIr } from './frontend.ts';
import { type IrJson, parseIrJson, projectLayout, projectUnbound } from './project.ts';

const recorded = corpus.filter((kase) => !kase.tags?.includes('host'));
const live = corpus.filter((kase) => kase.tags?.includes('host'));

function assertNoDiffs(diffs: Diff[]): void {
  assert.equal(diffs.length, 0, diffs.slice(0, 5).map(formatDiff).join('\n'));
}

async function portRecording(kase: Case): Promise<Recording> {
  const workspace = await materialize(kase);
  try {
    return await runCase(kase, workspace, runPort);
  } finally {
    await discard(workspace);
  }
}

test('L0: writing what readIr reads gives back every golden IR', () => {
  const diffs: Diff[] = [];
  for (const kase of recorded) {
    const ir = readGolden(kase.id).ir?.ir;
    if (ir !== undefined) diffs.push(...compare('L0', ir, writeIr(readIr(ir))));
  }
  assertNoDiffs(diffs);
});

/** The flags that change what a workspace's IR holds. */
const READING = ['--lang', '--target', '--features', '-F', '--all-features', '--no-default-features'];

/** The IR a case's run reads in place of its workspace: its own golden IR, or
 * its fixture's when the case changes nothing the IR holds. */
function irOf(kase: Case): string | undefined {
  if (readGolden(kase.id).ir?.ir !== undefined) return join(goldenDir(kase.id), 'ir.jsonl');
  const unchanged =
    kase.fixture !== null &&
    kase.variant === undefined &&
    kase.edits === undefined &&
    kase.env?.RUSTFLAGS === undefined &&
    !kase.args.some((arg) => READING.some((flag) => arg === flag || arg.startsWith(flag)));
  if (unchanged && readGolden(kase.fixture!).ir?.ir !== undefined) return join(goldenDir(kase.fixture!), 'ir.jsonl');
  return undefined;
}

/** What the port's command line does on the IR at `ir` in each of `kase`'s
 * modes, as the harness captures a run. */
async function cliRecording(kase: Case, ir: string, oracle: Recording): Promise<Recording> {
  const out = outPaths(BESIDE);
  const recording: Recording = {};
  for (const mode of Object.keys(oracle) as Mode[]) {
    const files: Record<string, string> = kase.allow === undefined ? {} : { [GIVEN_ALLOW]: kase.allow };
    const [io, captured] = memoryIo(files, { CARGO_TERM_COLOR: 'never', ...kase.env });
    const exit = await cli(modeArgs(mode, kase.args, BESIDE), io, loadFromIr(ir));
    const outputs: Outputs = { exit, stdout: captured.stdout, stderr: captured.stderr };
    const written = (path: string) => (files[path] === undefined ? captured.files.get(path) : undefined);
    if (written(out.ir) !== undefined) outputs.ir = written(out.ir);
    if (written(out.allow) !== undefined) outputs.allow = written(out.allow);
    recording[mode] = outputs;
  }
  return recording;
}

test('L1: the output of every golden IR, in every mode', async (t) => {
  const diffs: Diff[] = [];
  // A run on dropped surface fails before it reads anything; its own test is
  // in `src/cli/main.test.ts`.
  const cases = recorded.filter((kase) => !kase.tags?.includes('dropped'));
  const unread = cases.filter((kase) => irOf(kase) === undefined).map((kase) => kase.id);
  for (const kase of cases) {
    const ir = irOf(kase);
    if (ir === undefined) continue;
    const golden = readGolden(kase.id);
    const port = await cliRecording(kase, ir, golden);
    diffs.push(...compare('L1', golden, port, kase).map((diff) => ({ ...diff, field: `${kase.id} ${diff.field}` })));
  }
  assertNoDiffs(diffs);
  t.diagnostic(`${cases.length - unread.length} cases; without IR, so left to L5: ${unread.join(', ')}`);
});

/** The cases with a golden IR, each with it. */
function irCases(): { kase: Case; oracle: IrJson }[] {
  return recorded.flatMap((kase) => {
    const ir = readGolden(kase.id).ir?.ir;
    return ir === undefined || kase.tags?.includes('dropped') ? [] : [{ kase, oracle: parseIrJson(ir) }];
  });
}

test('L2: the workspace layout of every golden', async () => {
  const diffs: Diff[] = [];
  const cases = irCases();
  assert.ok(cases.length > 50, 'every fixture, variant and scenario');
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

test('L3: the lowered defs of every golden', async () => {
  const diffs: Diff[] = [];
  for (const { kase, oracle } of irCases()) {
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

test('L4 and L5: the CLI on every case matches its golden', async (t) => {
  for (const kase of recorded) {
    const golden = readGolden(kase.id);
    await t.test(kase.id, async () => {
      const port = await portRecording(kase);
      const diffs: Diff[] = [];
      if (golden.ir?.ir !== undefined && port.ir?.ir !== undefined) diffs.push(...compare('L4', golden.ir.ir, port.ir.ir));
      diffs.push(...compare('L5', golden, port, kase));
      assertNoDiffs(diffs);
    });
  }
});

test('L5 live: the CLI on cases that depend on the host matches the oracle', { skip: !oracleBinary() && 'set CHECK_STRUCTURE_ORACLE' }, async () => {
  const diffs: Diff[] = [];
  for (const kase of live) {
    const workspace = await materialize(kase);
    try {
      const port = await runCase(kase, workspace, runPort);
      const oracle = await runCase(kase, workspace, runOracle);
      if (oracle.ir?.ir !== undefined && port.ir?.ir !== undefined) diffs.push(...compare('L4', oracle.ir.ir, port.ir.ir));
      diffs.push(...compare('L5', oracle, port, kase));
    } finally {
      await discard(workspace);
    }
  }
  assertNoDiffs(diffs);
});

/** This repository's root. */
const REPOSITORY = fileURLToPath(new URL('../../../../../../../', import.meta.url));

/** The real workspaces compared live, each a name, its root and the arguments
 * it is run with: this repository and its video, and upstream when it is
 * checked out. */
function liveRoots(): [string, string, string[]][] {
  const roots: [string, string, string[]][] = [
    ['this repository', REPOSITORY, []],
    ['video', `${REPOSITORY}video`, []],
  ];
  const upstream = process.env.CHECK_STRUCTURE_UPSTREAM;
  if (upstream) roots.push(['upstream', upstream, ['--lang', 'rust']]);
  return roots;
}

test('L4 and L5 live: the CLI on this repository, its video and upstream matches the oracle', { skip: !oracleBinary() && 'set CHECK_STRUCTURE_ORACLE' }, async (t) => {
  for (const [name, root, args] of liveRoots()) {
    await t.test(name, async () => {
      const kase: Case = { id: name, fixture: null, args };
      const scratch = await mkdtemp(join(tmpdir(), 'check-structure-live-'));
      try {
        const oracle = await runCase(kase, root, runOracle, scratch);
        const port = await runCase(kase, root, runPort, scratch);
        assert.ok(oracle.ir?.ir !== undefined && port.ir?.ir !== undefined, 'both write the IR');
        assertNoDiffs([...compare('L4', oracle.ir.ir, port.ir.ir), ...compare('L5', oracle, port, kase)]);
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    });
  }
});
