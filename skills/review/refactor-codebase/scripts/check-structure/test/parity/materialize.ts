import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareBytes } from '../../src/util/order.ts';
import { type Case, GIVEN_ALLOW, UPSTREAM_FIXTURES } from './corpus.ts';

/**
 * Builds `kase`'s workspace as upstream's `workspace()` does: the fixture,
 * then the variant's files over it, then the edits over both. Returns the
 * workspace's real path. Its parent is the case's own scratch directory, which
 * also holds the allow file and what runs write; `discard` removes it.
 */
export async function materialize(kase: Case): Promise<string> {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'check-structure-parity-')));
  const workspace = join(scratch, 'ws');
  await mkdir(workspace);
  if (kase.fixture !== null) {
    const fixtures = fileURLToPath(UPSTREAM_FIXTURES);
    await cp(join(fixtures, 'fixtures', kase.fixture), workspace, { recursive: true });
    if (kase.variant !== undefined) {
      await cp(join(fixtures, 'variants', kase.fixture, kase.variant), workspace, { recursive: true });
    }
  }
  for (const [path, text] of Object.entries(kase.edits ?? {})) {
    const file = join(workspace, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  if (kase.allow !== undefined) await writeFile(join(workspace, GIVEN_ALLOW), kase.allow);
  return workspace;
}

export async function discard(workspace: string): Promise<void> {
  await rm(dirname(workspace), { recursive: true, force: true });
}

/** The workspace's files, `/`-separated and in byte order. */
export async function workspaceFiles(workspace: string): Promise<string[]> {
  const entries = await readdir(workspace, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(workspace.length + 1).split('\\').join('/'))
    .sort(compareBytes);
}

/** A sha256 of every file a run reads: the workspace's and the allow file. A
 * golden recorded from other inputs is stale. */
export async function inputsDigest(workspace: string): Promise<string> {
  const hash = createHash('sha256');
  for (const path of await workspaceFiles(workspace)) {
    const bytes = await readFile(join(workspace, path));
    hash.update(`${path}\0${bytes.length}\0`).update(bytes);
  }
  const allow = await readFile(join(workspace, GIVEN_ALLOW)).catch(() => undefined);
  if (allow !== undefined) hash.update(`${GIVEN_ALLOW}\0${allow.length}\0`).update(allow);
  return hash.digest('hex');
}
