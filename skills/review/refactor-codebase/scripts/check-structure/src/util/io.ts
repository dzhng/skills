// Files as Rust's `std::fs` reads them: text must be UTF-8, a path is a file
// or a directory through its symlinks, and an error reads as `io::Error`
// displays it.

import { readFileSync, statSync } from 'node:fs';
import { getSystemErrorMessage } from 'node:util';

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

/** Bytes that are not UTF-8, as `read_to_string` reports them. */
export class InvalidUtf8 extends Error {
  constructor() {
    super('stream did not contain valid UTF-8');
  }
}

const STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** `bytes` as `String::from_utf8` reads them, a byte order mark kept: valid
 * UTF-8, or an `InvalidUtf8`. */
export function decodeUtf8(bytes: Uint8Array): string {
  try {
    return STRICT.decode(bytes);
  } catch {
    throw new InvalidUtf8();
  }
}

/** `fs::read_to_string`. Throws an `Error` whose message is `io::Error`'s. */
export function readToString(path: string): string {
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw new Error(ioErrorMessage(error));
  }
  return decodeUtf8(bytes);
}

/** `fs::read_to_string(path).ok()`. */
export function readToStringOk(path: string): string | undefined {
  try {
    return readToString(path);
  } catch {
    return undefined;
  }
}

function stat(path: string): ReturnType<typeof statSync> {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** `Path::is_file`. */
export function isFile(path: string): boolean {
  return stat(path)?.isFile() ?? false;
}

/** `Path::is_dir`. */
export function isDir(path: string): boolean {
  return stat(path)?.isDirectory() ?? false;
}

/** `Path::exists`. */
export function exists(path: string): boolean {
  return stat(path) !== undefined;
}
