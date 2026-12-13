// One ignore file's patterns, matched as the `ignore` crate's `Gitignore`
// matches them: a path relative to the file's directory, whose last matching
// pattern decides, with `!` re-including it and a trailing `/` matching only a
// directory.

import { readFileSync } from 'node:fs';
import { joinPath, stripPrefix } from '../util/path.ts';
import ignore from '../../vendor/ignore/index.js';
import { decodeUtf8 } from '../util/io.ts';

/** What a matcher says of a path: nothing, ignore it, or re-include it. */
export type Match = 'none' | 'ignore' | 'whitelist';

type TestResult = { ignored: boolean; unignored: boolean };

/** The rules of an `ignore` instance. Its public `test` also tests each parent
 * directory, as git does; the crate tests the path alone and leaves parents to
 * the walk, which never enters an ignored directory. */
type Rules = { _rules: { test(path: string, checkUnignored: boolean, mode: 'regex'): TestResult } };

export class Gitignore {
  /** The directory every match is relative to. */
  readonly root: string;
  private readonly rules: ReturnType<typeof ignore>;
  private readonly count: number;

  constructor(root: string, lines: readonly string[]) {
    this.root = root;
    const patterns = lines
      .filter((line) => !line.startsWith('#'))
      .map(trimTrailingUnescapedSpaces)
      .filter((line) => line !== '')
      .map(keepTrailingWhitespace);
    this.count = patterns.length;
    this.rules = ignore({ ignorecase: false, allowRelativePaths: true }).add(patterns);
  }

  static empty(): Gitignore {
    return new Gitignore('', []);
  }

  /** The patterns of the files at `dirForFiles/<name>`, matched relative to
   * `root`. A file that cannot be read adds none; a line that is not UTF-8 is
   * left out. */
  static fromFiles(root: string, dirForFiles: string, names: readonly string[]): Gitignore {
    const lines: string[] = [];
    for (const name of names) {
      let bytes: Uint8Array;
      try {
        bytes = readFileSync(joinPath(dirForFiles, name));
      } catch {
        continue;
      }
      splitLines(bytes).forEach((line, index) => {
        let text: string;
        try {
          text = decodeUtf8(line);
        } catch {
          return;
        }
        // Git ignores a byte order mark at the start of the file.
        lines.push(index === 0 ? text.replace(/^﻿+/, '') : text);
      });
    }
    return new Gitignore(root, lines);
  }

  isEmpty(): boolean {
    return this.count === 0;
  }

  /** Whether `path`, a directory when `isDir`, matches, relative to `root`. */
  matched(path: string, isDir: boolean): Match {
    if (this.isEmpty()) return 'none';
    const stripped = this.strip(path);
    // Keep the directory name when stripping would consume the entire path.
    // Otherwise an unanchored glob cannot match the root itself.
    const candidate = stripped === '' ? path : stripped;
    const result = (this.rules as unknown as Rules)._rules.test(isDir ? `${candidate}/` : candidate, true, 'regex');
    if (result.ignored) return 'ignore';
    if (result.unignored) return 'whitelist';
    return 'none';
  }

  private strip(written: string): string {
    let path = written.startsWith('./') ? written.slice(2) : written;
    if (this.root !== '.' && path.includes('/')) {
      const rest = stripPrefix(path, this.root);
      if (rest !== undefined) path = rest.replace(/^\/+/, '');
    }
    return path;
  }
}

/** The crate's `trim_trailing_unescaped_spaces`: trailing spaces go, unless a
 * backslash escapes them; a tab or other whitespace stays. */
function trimTrailingUnescapedSpaces(line: string): string {
  let lastSpace: number | undefined;
  let i = 0;
  while (i < line.length) {
    if (line[i] === '\\') {
      if (i + 1 >= line.length) return line;
      i += 2;
      lastSpace = undefined;
    } else if (line[i] === ' ') {
      lastSpace ??= i;
      i += 1;
    } else {
      lastSpace = undefined;
      i += 1;
    }
  }
  return line.slice(0, lastSpace ?? line.length);
}

/** `pattern` with its trailing whitespace other than spaces, which `ignore`
 * trims and the crate keeps as written, each as a one-character class. */
function keepTrailingWhitespace(pattern: string): string {
  const run = /\s+$/.exec(pattern);
  if (run === null || !/[^ ]/.test(run[0])) return pattern;
  let head = pattern.slice(0, run.index);
  // A backslash escaping the run's first character escapes a literal one.
  if (run[0][0] !== ' ' && /(^|[^\\])(\\\\)*\\$/.test(head)) head = head.slice(0, -1);
  return head + [...run[0]].map((char) => (char === ' ' ? char : `[${char}]`)).join('');
}

/** `BufRead::lines`: split at `\n`, each line without its `\r\n` or `\n`. */
function splitLines(bytes: Uint8Array): Uint8Array[] {
  const lines: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i <= bytes.length; i++) {
    if (i === bytes.length || bytes[i] === 0x0a) {
      if (i === bytes.length && start === i) break;
      let end = i;
      if (i < bytes.length && end > start && bytes[end - 1] === 0x0d) end -= 1;
      lines.push(bytes.subarray(start, end));
      start = i + 1;
    }
  }
  return lines;
}
