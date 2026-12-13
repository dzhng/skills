// The port against the oracle, level by level. A level whose part of the port
// does not exist yet is skipped, never passed.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type TestContext, test } from 'node:test';
import { analyze } from '../../src/analysis/analyze.ts';
import { readIr } from '../../src/ir/jsonl.ts';
import { check, resolveNode } from '../../src/lint/check.ts';
import type { Diagnostic } from '../../src/lint/diagnostic.ts';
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

/** The diagnostics of a case as `--json` writes them. */
function diagnosticsJson(diagnostics: Diagnostic[]): unknown[] {
  return diagnostics.map((diagnostic) => ({
    lint: diagnostic.lint,
    key: diagnostic.key,
    message: diagnostic.message,
    notes: diagnostic.notes,
    file: diagnostic.location?.file ?? null,
    line: diagnostic.location?.line ?? null,
  }));
}

/** The flags of a case that take a value. */
const VALUED = new Set(['--target', '--features', '-F', '--lang', '--ignore', '--allow']);

/** The scope a case names, and the lints it ignores. */
function lintArgs(args: string[]): { scope: string | undefined; ignored: string[] } {
  let scope: string | undefined;
  const ignored: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [flag, attached] = args[i]!.split('=', 2) as [string, string | undefined];
    if (flag === '--ignore') ignored.push(...(attached ?? args[++i]!).split(',').map((name) => name.trim()));
    else if (VALUED.has(flag) && attached === undefined) i++;
    else if (!flag.startsWith('-')) scope = flag;
  }
  return { scope, ignored };
}

/** The diagnostics of `ir`, as a run with `args` reports them. */
function linted(ir: string, args: string[]): unknown[] {
  const { scope, ignored } = lintArgs(args);
  const program = analyze(readIr(ir));
  const node = scope === undefined ? undefined : resolveNode(program, scope);
  return diagnosticsJson(check(program, node).filter((diagnostic) => !ignored.includes(diagnostic.lint)));
}

function diagnosticDiffs(id: string, oracle: unknown, port: unknown): Diff[] {
  return compare('L2', oracle, port).map((diff) => ({ ...diff, level: 'L1' as const, field: `${id} diagnostics` }));
}

test('L1: the diagnostics of every golden IR', (t) => {
  const cases = recorded.filter((kase) => {
    const golden = readGolden(kase.id);
    return golden.ir?.ir !== undefined && golden.json !== undefined && kase.allow === undefined;
  });
  const diffs: Diff[] = [];
  for (const kase of cases) {
    const golden = readGolden(kase.id);
    const oracle = (JSON.parse(golden.json!.stdout) as { diagnostics: unknown[] }).diagnostics;
    diffs.push(...diagnosticDiffs(kase.id, oracle, linted(golden.ir!.ir!, kase.args)));
  }
  assertNoDiffs(diffs);
  t.diagnostic(`${cases.length} cases`);
});

/** This repository's root. */
const REPOSITORY = fileURLToPath(new URL('../../../../../../../', import.meta.url));

/** The oracle's IR and diagnostics of the workspace at `root`, live. */
function oracleLive(root: string, args: string[]): { ir: string; diagnostics: unknown[] } {
  const home = mkdtempSync(join(tmpdir(), 'check-structure-live-'));
  try {
    const env = { PATH: process.env.PATH ?? '', HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1' };
    const run = (more: string[]) =>
      spawnSync(oracleBinary()!, [...args, ...more], { cwd: root, env, encoding: 'utf8', maxBuffer: 1 << 30 });
    const ir = join(home, 'out.ir');
    const wrote = run(['--write-ir', ir]);
    assert.equal(wrote.status, 0, wrote.stderr);
    const json = run(['--json']);
    return { ir: readFileSync(ir, 'utf8'), diagnostics: (JSON.parse(json.stdout) as { diagnostics: unknown[] }).diagnostics };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test('L1 live: the diagnostics of the oracle\'s IR of this repository and of upstream', { skip: !oracleBinary() && 'set CHECK_STRUCTURE_ORACLE' }, (t) => {
  const roots: [string, string, string[]][] = [['this repository', REPOSITORY, []]];
  const upstream = process.env.CHECK_STRUCTURE_UPSTREAM;
  if (upstream) roots.push(['upstream', upstream, ['--lang', 'rust']]);
  else t.diagnostic('set CHECK_STRUCTURE_UPSTREAM to check upstream too');
  const diffs: Diff[] = [];
  for (const [name, root, args] of roots) {
    const { ir, diagnostics } = oracleLive(root, args);
    diffs.push(...diagnosticDiffs(name, diagnostics, linted(ir, args)));
    t.diagnostic(`${name}: ${diagnostics.length} diagnostics`);
  }
  assertNoDiffs(diffs);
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
