// What a run reads and writes, given to it so tests can stand in for the
// process, and the messages its file errors give.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getSystemErrorMessage } from 'node:util';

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

/** What `strerror` says of the errors a file operation commonly meets, where
 * it differs from libuv's wording. */
const STRERROR: Readonly<Record<string, string>> = {
  ENOENT: 'No such file or directory',
  EACCES: 'Permission denied',
  EPERM: 'Operation not permitted',
  EISDIR: 'Is a directory',
  ENOTDIR: 'Not a directory',
  EEXIST: 'File exists',
  EROFS: 'Read-only file system',
  ENOSPC: 'No space left on device',
  ENAMETOOLONG: 'File name too long',
  ELOOP: 'Too many levels of symbolic links',
};

/** A file error as Rust's `io::Error` displays it: `No such file or directory
 * (os error 2)`. */
export function ioErrorMessage(error: unknown): string {
  const system = error as NodeJS.ErrnoException;
  if (typeof system?.errno !== 'number') return String((error as Error)?.message ?? error);
  const detail = (system.code !== undefined && STRERROR[system.code]) || getSystemErrorMessage(system.errno);
  return `${detail} (os error ${Math.abs(system.errno)})`;
}

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The text of `path`, as `read_to_string` reads it: valid UTF-8 or an error. */
export function readText(io: Io, path: string): string {
  const bytes = io.readFile(path);
  try {
    return UTF8.decode(bytes);
  } catch {
    throw new InvalidUtf8();
  }
}

export class InvalidUtf8 extends Error {
  constructor() {
    super('stream did not contain valid UTF-8');
  }
}
