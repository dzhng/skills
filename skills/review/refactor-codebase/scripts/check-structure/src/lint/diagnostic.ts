// What a lint reports: the diagnostic, where it points, and the picture drawn
// under its notes.

/** What a reader can hold in mind at once: seven (Miller, "The Magical Number
 * Seven, Plus or Minus Two", 1956). The members of a tangle cannot be learned
 * one at a time, so a tangle of more than seven is too much anywhere; an
 * interface of up to seven things, each with up to seven functions, is small
 * enough to need no justification. A note or a picture lists no more than this
 * either. */
export const HELD_IN_MIND = 7;

/** Every lint by its name, in the order reports sort by. */
export const LINTS = [
  'module-cycle',
  'tangle',
  'field-leak',
  'shallow-module',
  'wide-directory',
  'long-file',
  'time-in-test',
] as const;

export type Lint = (typeof LINTS)[number];

export function parseLint(name: string): Lint | undefined {
  return LINTS.find((lint) => lint === name);
}

/** Orders lints as they are declared. */
export function compareLints(a: Lint, b: Lint): number {
  return LINTS.indexOf(a) - LINTS.indexOf(b);
}

export interface Location {
  file: string;
  line: number;
}

export interface Diagnostic {
  lint: Lint;
  /** Stable identifier used in the allow file. */
  key: string;
  message: string;
  location: Location | undefined;
  notes: string[];
  picture: Picture;
}

/** Why a report is a problem, drawn under its notes: the shape of what it
 * found, at a size a reader takes in at once. */
export type Picture =
  /** Members that know each other in a circle, from its cheapest tie: each
   * step's member knows the next step's, and the last step's the first's.
   * `rest` says what of the whole the circle leaves out. */
  | { kind: 'circle'; steps: Step[]; rest: string | undefined }
  /** A field, `owner`'s, and the modules whose code works on it, with how many
   * places in each, most first; then what of its other fields is known
   * outside, and what is kept. */
  | { kind: 'spread'; owner: string; field: string; modules: [number, string][]; others: string[] }
  /** How many functions a module shows and hides, and each list it is learned
   * by that is longer than a reader holds in mind. */
  | { kind: 'lists'; shown: number; hidden: number; lists: [string, number][] }
  /** How much there is of what has a most: a directory's files and
   * directories, a file's lines. */
  | { kind: 'bar'; label: string; length: number; most: number }
  /** A test, and what it calls of the clock, with how many times, most
   * first. */
  | { kind: 'calls'; test: string; calls: [number, string][] };

/** A member of a circle, and its tie to the next one. */
export interface Step {
  member: string;
  /** Where the tie is first written. */
  site: Location;
  /** What of the next member the code there uses: `listen uses Stream`. */
  uses: string;
}
