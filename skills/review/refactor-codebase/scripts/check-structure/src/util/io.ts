// Files as Rust's `std::fs` reads them: text must be UTF-8, a path is a file
// or a directory through its symlinks, and an error reads as `io::Error`
// displays it.

import { readFileSync, statSync } from 'node:fs';

const STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** What `strerror` says for the errors a read meets. */
const DESCRIPTIONS: Record<string, string> = {
  ENOENT: 'No such file or directory',
  EACCES: 'Permission denied',
  EPERM: 'Operation not permitted',
  EISDIR: 'Is a directory',
  ENOTDIR: 'Not a directory',
  ELOOP: 'Too many levels of symbolic links',
  ENAMETOOLONG: 'File name too long',
};

/** An error's text as `io::Error`'s `Display` writes it. */
export function ioErrorText(error: unknown): string {
  const failure = error as NodeJS.ErrnoException;
  const description = failure.code === undefined ? undefined : DESCRIPTIONS[failure.code];
  if (description !== undefined && typeof failure.errno === 'number') {
    return `${description} (os error ${Math.abs(failure.errno)})`;
  }
  return failure.message ?? String(error);
}

/** `fs::read_to_string`. Throws an `Error` whose message is `io::Error`'s. */
export function readToString(path: string): string {
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw new Error(ioErrorText(error));
  }
  try {
    return STRICT.decode(bytes);
  } catch {
    throw new Error('stream did not contain valid UTF-8');
  }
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
