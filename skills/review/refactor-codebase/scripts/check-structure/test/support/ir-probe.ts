import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const probe = fileURLToPath(new URL('../../dev/ir.ts', import.meta.url));

/** Runs `dev/ir.ts <command> <paths>`, which reads on the worker's stack, as
 * deep as an IR nests. */
export function runIrProbe(command: string, paths: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [probe, command, ...paths], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** The same, on IR text written to a file for the run. */
export function runIrProbeOn(command: string, text: string): { status: number | null; stdout: string; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), 'check-structure-ir-'));
  try {
    const path = join(dir, 'ir.jsonl');
    writeFileSync(path, text);
    return runIrProbe(command, [path]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
