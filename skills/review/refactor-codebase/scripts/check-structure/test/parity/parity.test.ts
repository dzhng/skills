// The port against the oracle, level by level. A level whose part of the port
// does not exist yet is skipped, never passed.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type TestContext, test } from 'node:test';
import { cli } from '../../src/cli/main.ts';
import type { LoadWorkspace } from '../../src/cli/run.ts';
import { loadFromIr, memoryIo } from '../support/cli.ts';
import { compare, type Diff, formatDiff } from './compare.ts';
import { type Case, corpus, GIVEN_ALLOW, type Mode } from './corpus.ts';
import { goldenDir, readGolden } from './golden.ts';
import { discard, materialize } from './materialize.ts';
import {
  ALLOW_OUT,
  IR_OUT,
  LAUNCHER,
  modeArgs,
  NotImplemented,
  type Outputs,
  oracleBinary,
  type Recording,
  runCase,
  runOracle,
  runPort,
} from './oracle.ts';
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

/** What the port's command line does on `ir` in each of `kase`'s modes, as the
 * harness captures a run. */
async function cliRecording(kase: Case, ir: string | undefined, oracle: Recording): Promise<Recording> {
  const load: LoadWorkspace =
    ir === undefined
      ? async () => {
          throw new NotImplemented('reading a workspace from source');
        }
      : loadFromIr(ir);
  const recording: Recording = {};
  for (const mode of Object.keys(oracle) as Mode[]) {
    const files: Record<string, string> = kase.allow === undefined ? {} : { [GIVEN_ALLOW]: kase.allow };
    const [io, captured] = memoryIo(files, { CARGO_TERM_COLOR: 'never', ...kase.env });
    const exit = await cli(modeArgs(mode, kase.args), io, load);
    const outputs: Outputs = { exit, stdout: captured.stdout, stderr: captured.stderr };
    const written = (path: string) => (files[path] === undefined ? captured.files.get(path) : undefined);
    if (written(IR_OUT) !== undefined) outputs.ir = written(IR_OUT);
    if (written(ALLOW_OUT) !== undefined) outputs.allow = written(ALLOW_OUT);
    recording[mode] = outputs;
  }
  return recording;
}

test('L1: the output of every golden IR, in every mode', async (t) => {
  const diffs: Diff[] = [];
  let compared = 0;
  const unread: string[] = [];
  // A run on dropped surface fails before it reads anything; its own test is
  // in `src/cli/main.test.ts`.
  for (const kase of recorded.filter((kase) => !kase.tags?.includes('dropped'))) {
    const golden = readGolden(kase.id);
    let port: Recording;
    try {
      port = await cliRecording(kase, irOf(kase), golden);
    } catch (error) {
      if (!(error instanceof NotImplemented)) throw error;
      unread.push(kase.id);
      continue;
    }
    compared++;
    diffs.push(...compare('L1', golden, port, kase).map((diff) => ({ ...diff, field: `${kase.id} ${diff.field}` })));
  }
  assertNoDiffs(diffs);
  t.diagnostic(`${compared} cases; without IR, so left to L5: ${unread.join(', ')}`);
});

/** This repository's root. */
const REPOSITORY = fileURLToPath(new URL('../../../../../../../', import.meta.url));

test('L1 live: the output on the oracle\'s IR of this repository and of upstream', { skip: !oracleBinary() && 'set CHECK_STRUCTURE_ORACLE' }, async (t) => {
  const roots: [string, string, string[]][] = [['this repository', REPOSITORY, []]];
  const upstream = process.env.CHECK_STRUCTURE_UPSTREAM;
  if (upstream) roots.push(['upstream', upstream, ['--lang', 'rust']]);
  else t.diagnostic('set CHECK_STRUCTURE_UPSTREAM to check upstream too');
  const diffs: Diff[] = [];
  const home = mkdtempSync(join(tmpdir(), 'check-structure-live-'));
  try {
    for (const [name, root, args] of roots) {
      const env = { PATH: process.env.PATH ?? '', HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1', CARGO_TERM_COLOR: 'never' };
      const ir = join(home, 'out.ir');
      const oracle: Recording = {};
      for (const [mode, more] of [['ir', ['--write-ir', ir]], ['text', []], ['json', ['--json']]] as const) {
        const ran = spawnSync(oracleBinary()!, [...args, ...more], { cwd: root, env, encoding: 'utf8', maxBuffer: 1 << 30 });
        oracle[mode] = { exit: ran.status ?? -1, stdout: ran.stdout, stderr: ran.stderr };
      }
      assert.equal(oracle.ir!.exit, 0, oracle.ir!.stderr);
      const kase: Case = { id: name, fixture: null, args, modes: ['text', 'json'] };
      const port = await cliRecording(kase, ir, { text: oracle.text, json: oracle.json });
      diffs.push(...compare('L1', { text: oracle.text, json: oracle.json }, port, kase).map((diff) => ({ ...diff, field: `${name} ${diff.field}` })));
      t.diagnostic(`${name}: ${(JSON.parse(oracle.json!.stdout) as { count: number }).count} diagnostics`);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  assertNoDiffs(diffs);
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

/** Why a case cannot pass yet: the oracle read TypeScript in it, and the port
 * reads Rust only until its TypeScript frontend exists. */
function awaiting(golden: Recording): string | undefined {
  return golden.ir?.ir?.includes('"language":"typescript"') ? 'awaiting TS frontend' : undefined;
}

test('L4 and L5: the CLI on every case matches its golden', async (t) => {
  for (const kase of recorded) {
    const golden = readGolden(kase.id);
    await t.test(kase.id, { skip: awaiting(golden) }, async () => {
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

test('L4 and L5 live: the CLI on upstream itself matches the oracle', { skip: !(oracleBinary() && upstream) && 'set CHECK_STRUCTURE_ORACLE and CHECK_STRUCTURE_UPSTREAM' }, async () => {
  const kase: Case = { id: 'upstream', fixture: null, args: ['--lang', 'rust'] };
  const home = mkdtempSync(join(tmpdir(), 'check-structure-live-'));
  const env = { PATH: process.env.PATH ?? '', HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1', CARGO_TERM_COLOR: 'never' };
  /** Each mode's run of `command`. */
  const record = (side: string, command: string[]): Recording => {
    const recording: Recording = {};
    for (const mode of ['ir', 'text', 'json', 'allow'] as const) {
      const out = join(home, `${side}.${mode}`);
      const more = { ir: ['--write-ir', out], text: [], json: ['--json'], allow: ['--update-allow', out] }[mode];
      const ran = spawnSync(command[0]!, [...command.slice(1), ...kase.args, ...more], { cwd: upstream, env, encoding: 'utf8', maxBuffer: 1 << 30 });
      const outputs: Outputs = { exit: ran.status ?? -1, stdout: ran.stdout, stderr: ran.stderr.replaceAll(out, '<out>') };
      if (mode === 'ir') outputs.ir = readFileSync(out, 'utf8');
      if (mode === 'allow') outputs.allow = readFileSync(out, 'utf8');
      recording[mode] = outputs;
    }
    return recording;
  };
  try {
    const oracle = record('oracle', [oracleBinary()!]);
    const port = record('port', [process.execPath, LAUNCHER]);
    assertNoDiffs([...compare('L4', oracle.ir!.ir!, port.ir!.ir!), ...compare('L5', oracle, port, kase)]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
