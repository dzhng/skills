// Re-records the goldens from the oracle at $CHECK_STRUCTURE_ORACLE.
//
//   node test/parity/dev/record-goldens.ts [--only <case id or id prefix>]
//
// Without --only, every golden is rewritten and goldens of cases no longer in
// the corpus are removed. Cases tagged `host` are compared live and never
// recorded.

import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { corpus } from '../corpus.ts';
import { GOLDEN, writeGolden } from '../golden.ts';
import { discard, inputsDigest, materialize } from '../materialize.ts';
import { ORACLE_COMMIT, oracleBinary, runCase, runOracle } from '../oracle.ts';

const binary = oracleBinary();
if (binary === undefined) throw new Error('set CHECK_STRUCTURE_ORACLE to the oracle binary');
const checkout = process.env.CHECK_STRUCTURE_UPSTREAM || resolve(binary, '../../..');
const head = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (head !== ORACLE_COMMIT) throw new Error(`the oracle's checkout ${checkout} is at ${head}, not ${ORACLE_COMMIT}`);

const at = process.argv.indexOf('--only');
const only = at >= 0 ? process.argv[at + 1] : undefined;
const cases = corpus.filter(
  (kase) =>
    !kase.tags?.includes('host') && (only === undefined || kase.id === only || kase.id.startsWith(`${only}/`)),
);
if (cases.length === 0) throw new Error(`no case matches ${only}`);
if (only === undefined) await rm(GOLDEN, { recursive: true, force: true });

for (const kase of cases) {
  const workspace = await materialize(kase);
  try {
    const recording = await runCase(kase, workspace, runOracle);
    await writeGolden(kase, recording, ORACLE_COMMIT, await inputsDigest(workspace));
  } finally {
    await discard(workspace);
  }
}
process.stdout.write(`recorded ${cases.length} cases\n`);
