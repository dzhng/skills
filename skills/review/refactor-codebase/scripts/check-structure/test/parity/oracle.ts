// Runs the oracle and the port alike: same arguments, same working directory,
// same environment, and the same capture of what they write.

import { spawn } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Case, defaultModes, type Mode } from './corpus.ts';

/** The upstream commit the oracle is built from, and the goldens recorded by. */
export const ORACLE_COMMIT = '18337978d886e819c96e540740fe81cf1ec11c1f';

export type Outputs = { exit: number; stdout: string; stderr: string; ir?: string; allow?: string };

/** A case's outputs, one run per mode. */
export type Recording = Partial<Record<Mode, Outputs>>;

export type Runner = (workspace: string, args: string[], env?: Record<string, string>) => Promise<Outputs>;

/** A part of the port that a later slice provides. */
export class NotImplemented extends Error {}

/** Where the `ir` and `allow` modes write, beside the workspace. */
export const IR_OUT = '../out.ir';
export const ALLOW_OUT = '../out.allow';

/** What stands for the workspace's absolute path in output, which differs on
 * every run. */
export const WORKSPACE = '<workspace>';

/** The slice that wires `run()` to the workspace loader sets this. */
const PORT_CLI_READY = false;

const LAUNCHER = fileURLToPath(new URL('../../check-structure.mjs', import.meta.url));

export function oracleBinary(): string | undefined {
  return process.env.CHECK_STRUCTURE_ORACLE || undefined;
}

export const runOracle: Runner = (workspace, args, env) => {
  const binary = oracleBinary();
  if (binary === undefined) throw new Error('set CHECK_STRUCTURE_ORACLE to the oracle binary');
  return run(binary, [], workspace, args, env);
};

export const runPort: Runner = (workspace, args, env) => {
  if (!PORT_CLI_READY) throw new NotImplemented('the port has no CLI on a workspace yet');
  return run(process.execPath, [LAUNCHER], workspace, args, env);
};

export function modeArgs(mode: Mode, args: string[]): string[] {
  switch (mode) {
    case 'ir':
      return [...args, '--write-ir', IR_OUT];
    case 'text':
      return args;
    case 'json':
      return [...args, '--json'];
    case 'allow':
      return [...args, '--update-allow', ALLOW_OUT];
  }
}

/** Runs each of `kase`'s modes in turn in `workspace`. */
export async function runCase(kase: Case, workspace: string, runner: Runner): Promise<Recording> {
  const recording: Recording = {};
  for (const mode of defaultModes(kase)) recording[mode] = await runner(workspace, modeArgs(mode, kase.args), kase.env);
  return recording;
}

/**
 * The environment of every run: nothing from the caller's but `PATH`, so a
 * `RUSTFLAGS` or `NO_COLOR` there changes nothing, and an empty home, so no
 * global git configuration or ignore file is read.
 */
async function environment(workspace: string, extra: Record<string, string> = {}): Promise<NodeJS.ProcessEnv> {
  const home = join(dirname(workspace), 'home');
  await mkdir(home, { recursive: true });
  return {
    PATH: process.env.PATH ?? '',
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_NOSYSTEM: '1',
    CARGO_TERM_COLOR: 'never',
    ...extra,
  };
}

/** The value `flag` is given in `args`, as `--flag value` or `--flag=value`. */
function flagValue(args: string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag) return args[i + 1];
    if (args[i]!.startsWith(`${flag}=`)) return args[i]!.slice(flag.length + 1);
  }
  return undefined;
}

async function run(
  program: string,
  prefix: string[],
  workspace: string,
  args: string[],
  env: Record<string, string> | undefined,
): Promise<Outputs> {
  // A file an earlier run wrote must not pass for this run's.
  const writes = ['--write-ir', '--update-allow'].map((flag) => flagValue(args, flag));
  for (const path of writes) if (path !== undefined) await rm(resolve(workspace, path), { force: true });
  const child = spawn(program, [...prefix, ...args], {
    cwd: workspace,
    env: await environment(workspace, env),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
  const exit = await new Promise<number>((done, fail) => {
    child.on('error', fail);
    child.on('close', (code) => done(code ?? -1));
  });
  const located = (text: string) => text.replaceAll(workspace, WORKSPACE);
  const outputs: Outputs = {
    exit,
    stdout: located(Buffer.concat(stdout).toString('utf8')),
    stderr: located(Buffer.concat(stderr).toString('utf8')),
  };
  const [ir, allow] = await Promise.all(
    writes.map((path) =>
      path === undefined ? undefined : readFile(resolve(workspace, path), 'utf8').catch(() => undefined),
    ),
  );
  if (ir !== undefined) outputs.ir = ir;
  if (allow !== undefined) outputs.allow = allow;
  return outputs;
}
