// The IR the port's own frontends write of a small workspace, read in process.

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadSource } from '../../src/cli/source.ts';
import type { IrWorkspace } from '../../src/ir/model.ts';
import { Configuration } from '../../src/workspace/configuration.ts';

/** The IR of a workspace of `files`, each a path and its text. */
export async function sourceIr(files: [string, string][]): Promise<IrWorkspace> {
  const root = await mkdtemp(join(tmpdir(), 'check-structure-source-'));
  try {
    for (const [path, text] of files) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    return await loadSource(root, new Configuration(), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
