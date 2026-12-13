// Plain-text allowlist for existing architectural debt. One `<lint> <key>` per
// line, sorted. Fixing an allowed entry never fails the check.

import { compareLints, type Diagnostic, type Lint, parseLint } from '../lint/diagnostic.ts';
import { TOOL } from '../name.ts';
import { compareBytes, compareTuple, SortedSet } from '../util/order.ts';
import { rustLines, rustTrim } from '../util/text.ts';

type Entry = [Lint, string];

const compareEntries = compareTuple<Entry>(compareLints, compareBytes);

export class AllowList {
  private readonly entries = new SortedSet<Entry>(compareEntries);

  static fromDiagnostics(diagnostics: readonly Diagnostic[]): AllowList {
    const allow = new AllowList();
    for (const diagnostic of diagnostics) allow.entries.add([diagnostic.lint, diagnostic.key]);
    return allow;
  }

  /** The list `text` holds, or the line, from 1, of its first invalid entry. */
  static parse(text: string): AllowList | number {
    const allow = new AllowList();
    const lines = rustLines(text);
    for (let index = 0; index < lines.length; index++) {
      const trimmed = rustTrim(lines[index]!);
      if (trimmed === '' || trimmed.startsWith('#')) continue;
      const space = trimmed.indexOf(' ');
      if (space < 0) return index + 1;
      const lint = parseLint(trimmed.slice(0, space));
      if (lint === undefined) return index + 1;
      const key = rustTrim(trimmed.slice(space + 1));
      if (key === '') return index + 1;
      allow.entries.add([lint, key]);
    }
    return allow;
  }

  toText(): string {
    let out =
      `# Existing architectural debt suppressed by \`${TOOL} --allow\`.\n` +
      '# Fixing an entry here never fails CI; new issues not listed here fail.\n';
    for (const [lint, key] of this.entries) out += `${lint} ${key}\n`;
    return out;
  }

  isAllowed(diagnostic: Diagnostic): boolean {
    return this.entries.values().some(([lint, key]) => covers(lint, key, diagnostic));
  }

  /** Allowed entries that are no longer present in the checked lint classes. */
  fixedCount(diagnostics: readonly Diagnostic[], ignoredLints: readonly Lint[]): number {
    return this.entries
      .values()
      .filter(([lint, key]) => !ignoredLints.includes(lint) && !diagnostics.some((d) => covers(lint, key, d))).length;
  }
}

/** Whether the entry `lint key` allows `diagnostic`. Shrinking an allowed circle
 * is an improvement, never a new error, so an entry allows every tangle or
 * module cycle whose members are among its own. */
function covers(lint: Lint, key: string, diagnostic: Diagnostic): boolean {
  if (diagnostic.lint !== lint) return false;
  if (diagnostic.key === key) return true;
  const allowed = members(key);
  return (lint === 'tangle' || lint === 'module-cycle') && members(diagnostic.key).every((member) => allowed.includes(member));
}

/** The members a circle's key lists. A member's own commas are inside
 * brackets, as in `<(A, B) as Trait>::run`, and split nothing. */
function members(key: string): string[] {
  const found: string[] = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < key.length; at++) {
    const c = key[at];
    if (c === '<' || c === '(' || c === '[') depth += 1;
    else if (c === '>' || c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      found.push(key.slice(start, at));
      start = at + 1;
    }
  }
  found.push(key.slice(start));
  return found;
}
