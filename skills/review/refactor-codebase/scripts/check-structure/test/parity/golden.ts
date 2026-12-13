// The oracle's outputs on each case, committed under `golden/<case id>/`:
//
// - `ir.jsonl`: the IR the `ir` mode writes;
// - `out.txt` and `out.json`: what the `text` and `json` modes print;
// - `allow`: the file the `allow` mode writes;
// - `run.json`: the oracle commit, the inputs' digest, the arguments and
//   environment, and each mode's exit code and stderr (and stdout, for the
//   modes whose stdout has no file of its own).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Case, Mode } from './corpus.ts';
import type { Outputs, Recording } from './oracle.ts';

export const GOLDEN = fileURLToPath(new URL('golden/', import.meta.url));

export type RunRecord = { exit: number; stderr: string; stdout?: string };

export type GoldenMeta = {
  oracle: string;
  inputs: string;
  args: string[];
  env?: Record<string, string>;
  runs: Partial<Record<Mode, RunRecord>>;
};

/** Each golden file, and the mode and output it holds. */
const FILES = [
  ['ir.jsonl', 'ir', 'ir'],
  ['out.txt', 'text', 'stdout'],
  ['out.json', 'json', 'stdout'],
  ['allow', 'allow', 'allow'],
] as const;

export function goldenDir(id: string): string {
  return join(GOLDEN, ...id.split('/'));
}

export async function writeGolden(kase: Case, recording: Recording, oracle: string, inputs: string): Promise<void> {
  const dir = goldenDir(kase.id);
  await mkdir(dir, { recursive: true });
  for (const name of [...FILES.map(([file]) => file), 'run.json']) await rm(join(dir, name), { force: true });
  const meta: GoldenMeta = { oracle, inputs, args: kase.args, ...(kase.env && { env: kase.env }), runs: {} };
  for (const [mode, outputs] of Object.entries(recording) as [Mode, Outputs][]) {
    const record: RunRecord = { exit: outputs.exit, stderr: outputs.stderr };
    if (mode !== 'text' && mode !== 'json' && outputs.stdout !== '') record.stdout = outputs.stdout;
    meta.runs[mode] = record;
  }
  for (const [file, mode, field] of FILES) {
    const text = recording[mode]?.[field];
    if (text !== undefined) await writeFile(join(dir, file), text);
  }
  await writeFile(join(dir, 'run.json'), `${JSON.stringify(meta, null, 2)}\n`);
}

export function readGoldenMeta(id: string): GoldenMeta | undefined {
  const path = join(goldenDir(id), 'run.json');
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as GoldenMeta) : undefined;
}

export function readGolden(id: string): Recording {
  const meta = readGoldenMeta(id);
  if (meta === undefined) throw new Error(`no golden for ${id}: run test/parity/dev/record-goldens.ts`);
  const recording: Recording = {};
  for (const [mode, record] of Object.entries(meta.runs) as [Mode, RunRecord][]) {
    recording[mode] = { exit: record.exit, stdout: record.stdout ?? '', stderr: record.stderr };
  }
  for (const [file, mode, field] of FILES) {
    const path = join(goldenDir(id), file);
    if (existsSync(path)) recording[mode]![field] = readFileSync(path, 'utf8');
  }
  return recording;
}

/** The id of every case with a golden. */
export function recordedIds(dir = GOLDEN, prefix = ''): string[] {
  if (!existsSync(dir)) return [];
  const ids = existsSync(join(dir, 'run.json')) && prefix !== '' ? [prefix] : [];
  for (const name of readdirSync(dir)) {
    if (statSync(join(dir, name)).isDirectory()) {
      ids.push(...recordedIds(join(dir, name), prefix === '' ? name : `${prefix}/${name}`));
    }
  }
  return ids;
}
