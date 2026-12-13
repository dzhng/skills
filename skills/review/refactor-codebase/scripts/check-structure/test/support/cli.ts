// The command line on IR and in memory: a loader that reads the IR a file
// holds in place of a workspace, and an `Io` whose files are a map.

import { readFileSync } from 'node:fs';
import type { Io } from '../../src/cli/io.ts';
import type { LoadWorkspace } from '../../src/cli/run.ts';
import { readIr } from '../../src/ir/jsonl.ts';

/** A loader that reads the IR at `path`, whatever the workspace and flags. */
export function loadFromIr(path: string): LoadWorkspace {
  return async () => readIr(readFileSync(path, 'utf8'));
}

/** What a run in memory wrote. */
export interface Captured {
  stdout: string;
  stderr: string;
  /** Every file, by the path the run gave, with what was there before. */
  files: Map<string, string>;
}

/** An `Io` in `cwd` over `files`, by path as a run names them, that captures
 * what the run writes. */
export function memoryIo(
  files: Record<string, string> = {},
  env: Record<string, string> = {},
  cwd = '/workspace',
): [Io, Captured] {
  const captured: Captured = { stdout: '', stderr: '', files: new Map(Object.entries(files)) };
  const missing = (path: string) =>
    Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), { errno: -2, code: 'ENOENT' });
  const io: Io = {
    cwd,
    env,
    stdoutIsTerminal: false,
    readFile: (path) => {
      const text = captured.files.get(path);
      if (text === undefined) throw missing(path);
      return new TextEncoder().encode(text);
    },
    writeFile: (path, text) => {
      captured.files.set(path, text);
    },
    makeDirectory: () => {},
    stdout: (text) => {
      captured.stdout += text;
    },
    stderr: (text) => {
      captured.stderr += text;
    },
  };
  return [io, captured];
}
