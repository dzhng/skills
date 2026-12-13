// The IR of a small workspace, as the oracle writes it. Tests of the analysis
// that upstream runs on its own TypeScript frontend's IR run on the oracle's
// until the port reads TypeScript.

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readIr } from '../../src/ir/jsonl.ts';
import type { IrWorkspace } from '../../src/ir/model.ts';
import { oracleBinary, runOracle } from '../parity/oracle.ts';

/** Why a test of the oracle's IR cannot run here, if it cannot. */
export const NO_ORACLE = !oracleBinary() && 'set CHECK_STRUCTURE_ORACLE';

/** The IR of a workspace of `files`, each a path and its text. */
export async function workspace(files: [string, string][]): Promise<IrWorkspace> {
  const dir = await mkdtemp(join(tmpdir(), 'check-structure-analysis-'));
  try {
    const root = join(dir, 'workspace');
    for (const [path, text] of files) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    const outputs = await runOracle(root, ['--write-ir', '../out.ir']);
    if (outputs.exit !== 0 || outputs.ir === undefined) throw new Error(`the workspace lowers: ${outputs.stderr}`);
    return readIr(outputs.ir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
