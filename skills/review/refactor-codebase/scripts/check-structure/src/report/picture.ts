// The picture under each report, in box-drawing characters. What the report is
// about is drawn heavy, and in red when there is color, so it reads the same
// without.

import { HELD_IN_MIND, type Picture, type Step } from '../lint/diagnostic.ts';
import { charCount, padChars, utf8Len } from '../util/text.ts';
import type { Paint } from './color.ts';

/** The longest bar, in cells: with a list's name and length, a line fits in 80
 * columns. A longer list's bar ends in `⋯`. The line at the most is no further
 * than halfway along it. */
const BAR = 40;

/** The lines of `picture`, indented to sit under a report's notes. */
export function draw(picture: Picture, paint: Paint): string[] {
  let lines: string[];
  switch (picture.kind) {
    case 'circle':
      lines = circle(picture.steps, picture.rest, paint);
      break;
    case 'spread':
      lines = spread(picture.owner, picture.field, picture.modules, picture.others, paint);
      break;
    case 'lists': {
      const rows: [string, number, boolean][] = [
        ['shows', picture.shown, true],
        ['hides', picture.hidden, false],
        ...picture.lists.map(([name, length]): [string, number, boolean] => [name, length, true]),
      ];
      lines = bars(rows, HELD_IN_MIND, paint);
      break;
    }
    case 'bar':
      lines = bars([[picture.label, picture.length, true]], picture.most, paint);
      break;
    case 'calls':
      lines = clockCalls(picture.test, picture.calls, paint);
      break;
  }
  return lines.map((line) => `    ${line}`);
}

/** Each member under the last, the tie to the next between them, and the last
 * tie back up to the first. The first tie, the cheapest, is heavy. */
function circle(steps: readonly Step[], rest: string | undefined, paint: Paint): string[] {
  const sites = shortSites(steps);
  // Measured in bytes and padded in characters, as `{:<width$}` pads.
  const width = Math.max(0, ...sites.map(utf8Len));
  const lines: string[] = [];
  steps.forEach((step, index) => {
    const cheapest = index === 0;
    const heavy = (light: string, heavy: string) => (cheapest ? paint.error(heavy) : light);
    const into = cheapest ? '┌─▶ ' : '│   ';
    lines.push(`${into}${paint.bold(step.member)}`);
    lines.push(`│     ${heavy('│', '┃')} ${padChars(sites[index]!, width)}  ${step.uses}`);
    if (index + 1 < steps.length) lines.push(`│     ${heavy('▼', '▼')}`);
  });
  lines.push('└─────┘');
  if (rest !== undefined) lines.push(rest);
  return lines;
}

/** `kinds.rs:10` for `src/kinds.rs:10`: each step's site, from the directory
 * all of them are in. */
function shortSites(steps: readonly Step[]): string[] {
  const directory = (step: Step) => step.site.file.split('/').slice(0, -1);
  let common = steps.length > 0 ? directory(steps[0]!) : [];
  for (const step of steps) {
    const other = directory(step);
    let same = 0;
    while (same < common.length && same < other.length && common[same] === other[same]) same++;
    common = common.slice(0, same);
  }
  const skip = common.reduce((sum, part) => sum + part.length + 1, 0);
  return steps.map((step) => `${step.site.file.slice(skip)}:${step.site.line}`);
}

/** `text` right-aligned in `width` characters, as `{:>width$}` aligns it. */
function padStart(text: string, width: number): string {
  return ' '.repeat(Math.max(0, width - charCount(text))) + text;
}

/** The type, then the field with an arm from each module that works on it,
 * then its other fields. */
function spread(
  owner: string,
  field: string,
  modules: readonly [number, string][],
  others: readonly string[],
  paint: Paint,
): string[] {
  const lines = [owner];
  const digits = Math.max(0, ...modules.map(([count]) => String(count).length));
  const under = ' '.repeat(charCount(field) + 3);
  modules.forEach(([count, module], index) => {
    let lead: string;
    let arm: string;
    if (index === 0) {
      lead = `  ${paint.bold(field)} `;
      arm = modules.length === 1 ? '◀━━━' : '◀━┳━';
    } else if (index + 1 === modules.length) {
      lead = under;
      arm = '  ┗━';
    } else {
      lead = under;
      arm = '  ┣━';
    }
    lines.push(`${lead}${paint.error(arm)} ${padStart(String(count), digits)}  ${module}`);
  });
  lines.push(...others.map((other) => `  ${other}`));
  return lines;
}

/** The test, then an arm from it to each call of the clock, with how many times
 * it makes it. */
function clockCalls(test: string, calls: readonly [number, string][], paint: Paint): string[] {
  const digits = Math.max(0, ...calls.map(([count]) => String(count).length));
  const lines = [test];
  calls.forEach(([count, call], index) => {
    const arm = index + 1 === calls.length ? '┗━▶' : '┣━▶';
    lines.push(`  ${paint.error(arm)} ${padStart(String(count), digits)}  ${call}`);
  });
  return lines;
}

function divCeil(a: number, b: number): number {
  return Math.ceil(a / b);
}

/** A bar for each of `rows`, by its name and length, with a line at `most`;
 * past it, a judged row's bar is heavy. A cell is one, or as many as put the
 * line halfway along the longest bar, and part of one fills one. */
function bars(rows: readonly [string, number, boolean][], most: number, paint: Paint): string[] {
  const unit = Math.max(divCeil(most, BAR / 2), 1);
  const line = divCeil(most, unit);
  const width = Math.max(0, ...rows.map(([name]) => charCount(name)));
  const at = line + 1;
  const lines = [`${padChars('', width)}  ${padStart(String(most), at)}`];
  for (const [name, length, judged] of rows) {
    const cells = divCeil(length, unit);
    const inside = Math.min(cells, line);
    const past = cells - inside;
    let beyond = '█'.repeat(Math.min(past, BAR - line));
    if (past > BAR - line) beyond += '⋯';
    if (judged && past > 0) beyond = paint.error(beyond);
    const full = '█'.repeat(inside);
    const empty = ' '.repeat(line - inside);
    lines.push(`${padChars(name, width)}  ${full}${empty}│${beyond} ${length}`);
  }
  return lines;
}
