// What a run reads and writes, given to it so tests can stand in for the
// process.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface Io {
  /** The directory the run is in, and relative paths are read from. */
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  stdoutIsTerminal: boolean;
  /** Each throws a Node system error when it fails. */
  readFile(path: string): Uint8Array;
  writeFile(path: string, text: string): void;
  makeDirectory(path: string): void;
  stdout(text: string): void;
  stderr(text: string): void;
}

/** The process's own. */
export function processIo(): Io {
  const cwd = process.cwd();
  return {
    cwd,
    env: process.env,
    stdoutIsTerminal: process.stdout.isTTY === true,
    readFile: (path) => readFileSync(resolve(cwd, path)),
    writeFile: (path, text) => writeFileSync(resolve(cwd, path), text),
    makeDirectory: (path) => mkdirSync(resolve(cwd, path), { recursive: true }),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  };
}
