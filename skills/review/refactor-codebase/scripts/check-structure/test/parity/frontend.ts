// The port's frontends run on a case in process, for the levels that compare
// parts of its IR: L2, the layout, and L3, the lowered defs.

import { parseArgs } from '../../src/cli/args.ts';
import { RunError } from '../../src/cli/run.ts';
import { loadSource } from '../../src/cli/source.ts';
import { writeIr } from '../../src/ir/jsonl.ts';
import type { Case } from './corpus.ts';
import { type IrJson, type JsonObject, parseIrJson } from './project.ts';

const CFG_VARIABLES = ['RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS'] as const;

/** Runs `body` with the cfg variables of `env` and none other of them set. */
async function withCfgEnv<T>(env: Record<string, string> | undefined, body: () => Promise<T>): Promise<T> {
  const saved = CFG_VARIABLES.map((name) => process.env[name]);
  for (const name of CFG_VARIABLES) {
    if (env?.[name] === undefined) delete process.env[name];
    else process.env[name] = env[name];
  }
  try {
    return await body();
  } finally {
    CFG_VARIABLES.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
  }
}

/** The IR the port writes of `workspace`, as the oracle's case would run
 * there. */
export async function portIr(workspace: string, kase: Pick<Case, 'args' | 'env'>): Promise<IrJson | undefined> {
  const chosen = parseArgs(kase.args);
  if ('error' in chosen) return undefined;
  return withCfgEnv(kase.env, async () => {
    try {
      return parseIrJson(writeIr(await loadSource(workspace, chosen.configuration, chosen.languages)));
    } catch (error) {
      if (error instanceof RunError) return undefined;
      throw error;
    }
  });
}

/** What lowering writes of `ir`: each def but the packages and the modules no
 * file writes inline, and each file's body, as a def of kind `file`. */
export function loweredDefs(ir: IrJson): JsonObject[] {
  const defs = ir.defs.filter((def) => (def.kind !== 'package' && def.kind !== 'module') || def.file !== undefined);
  const bodies = ir.files
    .filter((file) => file.body !== undefined)
    .map((file) => ({ kind: 'file', name: file.path, file: file.path, body: file.body }));
  return [...defs, ...bodies];
}
