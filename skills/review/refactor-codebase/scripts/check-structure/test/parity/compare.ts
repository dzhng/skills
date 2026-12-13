// Compares what the oracle and the port produced, at one of the README's
// comparison levels, and says where they first differ.

import type { Case, Mode } from './corpus.ts';
import { normalize, normalizeIrHeader } from './normalize.ts';
import type { Outputs, Recording } from './oracle.ts';

export type Level = 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export type Diff = {
  level: Level;
  /** What differs: `ir`, a projection, or a mode's output, as `json.stdout`. */
  field: string;
  /** The first line that differs, from 1. */
  line?: number;
  /** Where in that line's JSON, or the whole JSON document's, the values
   * first differ, as `$.def.body.children[0].name`. */
  path?: string;
  oracle: string;
  port: string;
};

/** What each level compares. */
type Subjects = {
  L0: string;
  L1: Recording;
  L2: unknown;
  L3: unknown;
  L4: string;
  L5: Recording;
};

/**
 * The differences between the oracle's and the port's output at `level`:
 * - L0 and L4 take IR text; L4 normalizes the header;
 * - L1 and L5 take a case's recording, and normalize it for `kase`;
 * - L2 and L3 take projections.
 */
export function compare<L extends Level>(level: L, oracle: Subjects[L], port: Subjects[L], kase?: Case): Diff[] {
  switch (level) {
    case 'L0':
      return textDiffs(level, 'ir', oracle as string, port as string, true);
    case 'L4':
      return textDiffs(level, 'ir', normalizeIrHeader(oracle as string), normalizeIrHeader(port as string), true);
    case 'L2':
    case 'L3':
      return textDiffs(level, 'projection', pretty(oracle), pretty(port), false);
    default: {
      if (kase === undefined) throw new Error(`${level} compares a case's outputs, and needs the case`);
      return recordingDiffs(level, oracle as Recording, port as Recording, kase);
    }
  }
}

function recordingDiffs(level: Level, oracle: Recording, port: Recording, kase: Case): Diff[] {
  const diffs: Diff[] = [];
  const modes = new Set([...Object.keys(oracle), ...Object.keys(port)] as Mode[]);
  for (const mode of modes) {
    const a = oracle[mode];
    const b = port[mode];
    if (a === undefined || b === undefined) {
      diffs.push({ level, field: mode, oracle: a ? 'ran' : 'not run', port: b ? 'ran' : 'not run' });
      continue;
    }
    const left = normalize(a, kase, 'oracle');
    const right = normalize(b, kase, 'port');
    if (left.exit !== right.exit) {
      diffs.push({ level, field: `${mode}.exit`, oracle: String(left.exit), port: String(right.exit) });
    }
    for (const field of ['stdout', 'stderr', 'ir', 'allow'] as const satisfies (keyof Outputs)[]) {
      diffs.push(...textDiffs(level, `${mode}.${field}`, left[field], right[field], field === 'ir'));
    }
  }
  return diffs;
}

function pretty(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** The first differing line of two texts, or nothing when they are equal.
 * `jsonLines` says each line is a JSON value of its own, as in the IR. */
function textDiffs(
  level: Level,
  field: string,
  oracle: string | undefined,
  port: string | undefined,
  jsonLines: boolean,
): Diff[] {
  if (oracle === port) return [];
  if (oracle === undefined || port === undefined) {
    return [{ level, field, oracle: oracle === undefined ? 'absent' : 'present', port: port === undefined ? 'absent' : 'present' }];
  }
  const a = oracle.split('\n');
  const b = port.split('\n');
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index++;
  const diff: Diff = { level, field, line: index + 1, oracle: a[index] ?? '<end>', port: b[index] ?? '<end>' };
  const path = jsonLines ? jsonPath(a[index], b[index]) : jsonPath(oracle, port);
  if (path !== undefined) diff.path = path;
  return [diff];
}

function parse(text: string | undefined): { value: unknown } | undefined {
  if (text === undefined) return undefined;
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

/** Where two JSON texts' values first differ, in document order. */
export function jsonPath(oracle: string | undefined, port: string | undefined): string | undefined {
  const a = parse(oracle);
  const b = parse(port);
  if (a === undefined || b === undefined) return undefined;
  // Iterative: an IR line nests thousands deep.
  const stack: [unknown, unknown, string][] = [[a.value, b.value, '$']];
  while (stack.length > 0) {
    const [x, y, path] = stack.pop()!;
    if (Object.is(x, y)) continue;
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return path;
    if (Array.isArray(x) !== Array.isArray(y)) return path;
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length !== y.length) return `${path}.length`;
      for (let i = x.length - 1; i >= 0; i--) stack.push([x[i], y[i], `${path}[${i}]`]);
      continue;
    }
    const xKeys = Object.keys(x);
    const yKeys = Object.keys(y);
    if (xKeys.join('\0') !== yKeys.join('\0')) return `${path} (keys: ${xKeys.join(',')} vs ${yKeys.join(',')})`;
    for (let i = xKeys.length - 1; i >= 0; i--) {
      const key = xKeys[i]!;
      stack.push([(x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key], `${path}.${key}`]);
    }
  }
  return undefined;
}

export function formatDiff(diff: Diff): string {
  const at = [diff.line === undefined ? '' : ` line ${diff.line}`, diff.path === undefined ? '' : ` at ${diff.path}`].join('');
  return `${diff.level} ${diff.field}${at}\n  oracle: ${diff.oracle}\n  port:   ${diff.port}`;
}
