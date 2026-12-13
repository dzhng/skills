// `time-in-test`: a test that waits for real time to pass, or reads the real
// clock. A test that waits a while for something to happen is slow when it
// passes and fails when the machine is busy; one that reads the clock checks
// something else on each run. Either way the test guesses at a timing the code
// it tests does not tell it. The fix is for the code to tell it: by something
// the test can wait on, which says the work is done, or by a clock passed in,
// which the test sets. A test, here, is the innermost item the calls are
// written in, or their file when they are written in none.

import type { ClockUse, FileId, ItemId, Program } from '../analysis/program.ts';
import type { NodeId } from '../model/tree.ts';
import { compareBytes, compareNumbers, compareOption, compareTuple, SortedMap } from '../util/order.ts';
import { type Diagnostic, HELD_IN_MIND, type Location } from './diagnostic.ts';
import { clickable, counted, inScope, listed, separator, withoutGenerics } from './naming.ts';

type Test = [FileId, ItemId | undefined];

export function check(program: Program, scope: NodeId | undefined): Diagnostic[] {
  const tests = new SortedMap<Test, ClockUse[]>(compareTuple<Test>(compareNumbers, compareOption(compareNumbers)));
  for (const clock of program.clockUses) {
    const module = program.files[clock.file]!.module;
    if (inScope(program.tree, scope, module)) tests.getOrInsert([clock.file, clock.holder], () => []).push(clock);
  }
  return tests.entries().map(([[file, holder], uses]) => report(program, file, holder, uses));
}

/** The report of the test `holder` in `file`, by its `uses` of the clock. */
function report(program: Program, file: FileId, holder: ItemId | undefined, uses: ClockUse[]): Diagnostic {
  const path = program.files[file]!.path;
  let test: string;
  if (holder !== undefined) {
    const item = program.items[holder]!;
    test = `${program.tree.display(item.owner)}${separator(program.tree, item.owner)}${withoutGenerics(item.name)}`;
  } else {
    test = path;
  }
  uses.sort((a, b) => compareNumbers(a.line, b.line) || compareBytes(a.call, b.call));
  const site = (clock: ClockUse): Location => ({ file: path, line: clock.line });
  const notes = uses.slice(0, HELD_IN_MIND).map((clock) => `${clickable(site(clock))}: \`${clock.call}\``);
  if (uses.length > HELD_IN_MIND) notes.push(`and ${counted(uses.length - HELD_IN_MIND, 'more call')}`);
  // By what it calls, how many times, most first.
  const counts = new SortedMap<string, number>(compareBytes);
  for (const clock of uses) counts.set(clock.call, (counts.get(clock.call) ?? 0) + 1);
  let calls: [number, string][] = counts.entries().map(([call, count]) => [count, call]);
  calls.sort(([a, callA], [b, callB]) => compareNumbers(b, a) || compareBytes(callA, callB));
  const named = calls.map(([, call]) => `\`${call}\``);
  if (calls.length > HELD_IN_MIND) {
    const rest = calls.slice(HELD_IN_MIND);
    calls = calls.slice(0, HELD_IN_MIND);
    calls.push([rest.reduce((sum, [count]) => sum + count, 0), `of ${counted(rest.length, 'more')}`]);
  }
  return {
    lint: 'time-in-test',
    key: test,
    message: `\`${test}\` uses the real clock: ${listed(named)}`,
    location: site(uses[0]!),
    notes,
    picture: { kind: 'calls', test, calls },
  };
}
