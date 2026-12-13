// `wide-directory` and `long-file`: how the code is laid out in files. A reader
// takes in a directory by listing it and finds their way in a file by
// scrolling through it, so each has a most it holds. A directory's members are
// its source files and its directories that hold source files; a file's lines
// are all of them, blank and comment lines too; test code counts like any
// other. A directory concerns a crate or module when one of its files is below
// it.

import type { File, Program } from '../analysis/program.ts';
import type { NodeId } from '../model/tree.ts';
import { compareBytes, SortedMap, SortedSet } from '../util/order.ts';
import type { Diagnostic } from './diagnostic.ts';
import { inScope, listed } from './naming.ts';

/** The most files and directories one directory holds. Past fifteen names, a
 * listing is searched rather than read, and its files want directories of
 * their own, by what they are about. */
export const MOST_MEMBERS = 15;

/** The most lines one file has. Past 2,000, a file holds parts that want files
 * of their own. */
export const MOST_LINES = 2_000;

export function check(program: Program, scope: NodeId | undefined): Diagnostic[] {
  const concerned = (file: File) => inScope(program.tree, scope, file.module);
  const diagnostics = program.files.filter((file) => file.lines > MOST_LINES && concerned(file)).map(longFile);
  // By directory, its members, and whether a file below it is in scope.
  const directories = new SortedMap<string, [SortedSet<string>, boolean]>(compareBytes);
  for (const file of program.files) {
    for (const [directory, member] of holders(file.path)) {
      const entry = directories.getOrInsert(directory, () => [new SortedSet(compareBytes), false]);
      entry[0].add(member);
      entry[1] ||= concerned(file);
    }
  }
  for (const [directory, [members, below]] of directories) {
    if (below && members.size > MOST_MEMBERS) diagnostics.push(wideDirectory(program, directory, members));
  }
  return diagnostics;
}

/** Each directory that holds `path`, outermost first, `""` for the root, with
 * the member it holds `path` by: `src/lint/cycles.rs` is in the root by `src/`,
 * in `src` by `lint/`, and in `src/lint` by `cycles.rs`. */
export function holders(path: string): [string, string][] {
  const ends: number[] = [];
  for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) ends.push(at + 1);
  ends.push(path.length);
  let start = 0;
  return ends.map((end) => {
    const held: [string, string] = [path.slice(0, Math.max(0, start - 1)), path.slice(start, end)];
    start = end;
    return held;
  });
}

function longFile(file: File): Diagnostic {
  return {
    lint: 'long-file',
    key: file.path,
    message: `\`${file.path}\` is long: it has ${file.lines} lines, more than ${MOST_LINES}`,
    location: { file: file.path, line: 1 },
    notes: [],
    picture: { kind: 'bar', label: 'lines', length: file.lines, most: MOST_LINES },
  };
}

/** The file that declares a directory's modules: in it, or beside it. */
const DECLARING = ['mod.rs', 'lib.rs', 'main.rs', 'index.ts', 'index.tsx', 'index.js', 'index.jsx', '__init__.py'];

/** The report of `directory`, which holds `members`. */
function wideDirectory(program: Program, directory: string, members: SortedSet<string>): Diagnostic {
  const inside = directory === '' ? '' : `${directory}/`;
  const shown = directory === '' ? './' : inside;
  const names = members.values();
  const directories = names.filter((member) => member.endsWith('/'));
  const files = names.filter((member) => !member.endsWith('/'));
  const notes = (
    [
      [files, 'file', 'files'],
      [directories, 'directory', 'directories'],
    ] as const
  )
    .filter(([names]) => names.length > 0)
    .map(([names, one, many]) => `${names.length} ${names.length === 1 ? one : many}: ${listed(names)}`);
  const beside = `${directory}.rs`;
  const declaring =
    DECLARING.filter((name) => members.has(name)).map((name) => `${inside}${name}`)[0] ??
    (directory !== '' && program.files.some((file) => file.path === beside) ? beside : undefined);
  return {
    lint: 'wide-directory',
    key: shown,
    message: `\`${shown}\` is wide: it holds ${members.size} files and directories, more than ${MOST_MEMBERS}`,
    location: declaring === undefined ? undefined : { file: declaring, line: 1 },
    notes,
    picture: { kind: 'bar', label: 'holds', length: members.size, most: MOST_MEMBERS },
  };
}
