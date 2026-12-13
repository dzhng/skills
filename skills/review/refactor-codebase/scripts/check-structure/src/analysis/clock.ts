// The calls by which tests use the real clock: a node in test code whose
// symbol is outside the workspace and is, in its language's table, what keeps
// time. What a test does under a fake clock is left out, and so is a wait of
// zero, which only yields, and a benchmark's, which times what it runs as its
// work.

import { type IrNode, nodeName } from '../ir/model.ts';
import type { Language } from '../model/language.ts';
import { isAsciiAlphabetic, rustTrim, splitWhitespace } from '../util/text.ts';
import { isCallee } from './access.ts';
import type { Code, Place } from './code.ts';
import { walk } from './lang/lang.ts';
import type { ClockUse, ItemId, Program } from './program.ts';

/** What a call does with time. */
type Clock =
  /** Waits for real time to pass, or reads the real clock. */
  | 'real'
  /** Puts a fake clock in the real one's place for the code around it. */
  | 'fake';

/** What keeps time in Rust. A timeout, such as `tokio::time::timeout`, only
 * bounds a wait for something else, and is not here. */
const RUST: readonly (readonly [string, Clock])[] = [
  ['std::thread::sleep', 'real'],
  ['std::thread::sleep_ms', 'real'],
  ['std::thread::park_timeout', 'real'],
  ['std::time::Instant::now', 'real'],
  ['std::time::SystemTime::now', 'real'],
  ['tokio::time::sleep', 'real'],
  ['tokio::time::sleep_until', 'real'],
  ['tokio::time::interval', 'real'],
  ['tokio::time::interval_at', 'real'],
  ['tokio::time::Instant::now', 'real'],
  ['async_std::task::sleep', 'real'],
  ['chrono::Utc::now', 'real'],
  ['chrono::Local::now', 'real'],
  ['tokio::time::pause', 'fake'],
  ['tokio::time::advance', 'fake'],
];

/** The timers and clocks every JavaScript runtime has, Node's modules of them,
 * and the test frameworks' fake timers. */
const TYPESCRIPT: readonly (readonly [string, Clock])[] = [
  ['setTimeout', 'real'],
  ['setInterval', 'real'],
  ['timers.setTimeout', 'real'],
  ['timers.setInterval', 'real'],
  ['timers/promises.setTimeout', 'real'],
  ['timers/promises.setInterval', 'real'],
  ['Date.now', 'real'],
  ['performance.now', 'real'],
  ['perf_hooks.performance.now', 'real'],
  ['vi.useFakeTimers', 'fake'],
  ['vitest.vi.useFakeTimers', 'fake'],
  ['jest.useFakeTimers', 'fake'],
  ['@jest/globals.jest.useFakeTimers', 'fake'],
  ['sinon.useFakeTimers', 'fake'],
  ['@sinonjs/fake-timers.install', 'fake'],
];

function keepingTime(language: Language): readonly (readonly [string, Clock])[] {
  switch (language) {
    case 'rust':
      return RUST;
    case 'typescript':
      return TYPESCRIPT;
  }
}

/** `std::thread::sleep`, `timers/promises.setTimeout`: a name's parts. */
function parts(name: string): string[] {
  return name.split(/[/.:]/).filter((part) => part !== '');
}

function sameParts(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((part, at) => part === b[at]);
}

/** A call of what keeps time, found in a file. */
interface Found {
  call: string;
  clock: Clock;
  line: number;
  holder: ItemId | undefined;
  callbacks: IrNode[];
  zero: boolean;
}

/** Every use of the real clock in test code. */
export function uses(program: Program, code: Code): ClockUse[] {
  const byFile: [Found[], (ItemId | undefined)[]][] = program.files.map(() => [[], []]);
  for (const place of code.places) {
    if (place.file === undefined) continue;
    const [found, paused] = byFile[place.file]!;
    if (place.def !== undefined && place.def.annotations.some(startsPaused)) paused.push(place.holder);
    if (place.test && !place.bench) found.push(...calls(code, place));
  }
  const uses: ClockUse[] = [];
  byFile.forEach(([found, paused], index) => {
    const fakes: [ItemId | undefined, IrNode | undefined][] = [
      ...found
        .filter((found) => found.clock === 'fake')
        .map((found): [ItemId | undefined, IrNode | undefined] => [found.holder, found.callbacks[found.callbacks.length - 1]]),
      ...paused.map((holder): [ItemId | undefined, IrNode | undefined] => [holder, undefined]),
    ];
    for (const call of found) {
      const faked = fakes.some(([fake, callback]) => {
        let inHolder: boolean;
        if (fake === undefined) inHolder = true;
        else if (call.holder !== undefined) inHolder = isInside(program, call.holder, fake);
        else inHolder = false;
        return inHolder && (callback === undefined || call.callbacks.some((inside) => inside === callback));
      });
      if (call.clock === 'real' && !call.zero && !faked) {
        uses.push({ file: index, line: call.line, holder: call.holder, call: call.call });
      }
    }
  });
  return uses;
}

/** The calls of what keeps time written in `place`: nodes whose symbol is
 * outside the workspace and in the table of its language. */
function calls(code: Code, place: Place): Found[] {
  const language = place.language;
  if (language === undefined) return [];
  const table = keepingTime(language);
  const found: Found[] = [];
  for (const root of place.nodes) {
    walk(root, (node, above) => {
      const symbol = node.symbol;
      if (symbol === undefined) return;
      if (code.index.item(symbol) !== undefined) return;
      const symbolParts = parts(symbol);
      const entry = table.find(([name]) => sameParts(parts(name), symbolParts));
      if (entry === undefined) return;
      const [call, clock] = entry;
      const callArgs = isCallee(node, above) ? above[above.length - 1]?.children.slice(1) : undefined;
      const lastArg = callArgs?.[callArgs.length - 1];
      const zero = lastArg !== undefined && writtenZero(lastArg);
      found.push({
        call,
        clock,
        line: node.line,
        holder: place.holder,
        callbacks: language === 'typescript' ? callbacks(above, clock) : [],
        zero,
      });
    });
  }
  return found;
}

/** JavaScript test callbacks can share a file or line. Their IR nodes keep
 * their lexical scopes distinct, even when they have the same line number. */
function callbacks(above: readonly IrNode[], clock: Clock): IrNode[] {
  const scopes = above.filter((node) => node.kind === 'closure');
  // A setup hook configures the clock for the surrounding suite (or file).
  if (clock === 'fake') {
    for (let at = above.length - 1; at >= 1; at--) {
      if (above[at]!.kind !== 'closure') continue;
      if (isSetupHook(above[at - 1]!)) scopes.pop();
      break;
    }
  }
  return scopes;
}

const SETUP_HOOKS = [
  'beforeEach',
  'beforeAll',
  'vitest.beforeEach',
  'vitest.beforeAll',
  '@jest/globals.beforeEach',
  '@jest/globals.beforeAll',
];

function isSetupHook(call: IrNode): boolean {
  const callee = call.children[0];
  return call.kind === 'call' && callee !== undefined && SETUP_HOOKS.includes(callee.symbol ?? nodeName(callee));
}

/** Whether an annotation starts a test with its clock paused:
 * `#[tokio::test(start_paused = true)]`. */
function startsPaused(annotation: IrNode): boolean {
  if (annotation.children.length === 0) return false;
  const [callee, ...args] = annotation.children as [IrNode, ...IrNode[]];
  const test = nodeName(callee) === 'test' || nodeName(callee).endsWith('::test');
  return (
    test &&
    annotation.kind === 'call' &&
    args.some((arg) => splitWhitespace(nodeName(arg)).join('') === 'start_paused=true')
  );
}

/** Whether an argument is written as zero: `0`, `0.0`, `0u64`,
 * `Duration::ZERO`, or a call of one such, as `Duration::from_millis(0)` is. */
export function writtenZero(node: IrNode): boolean {
  switch (node.kind) {
    case 'lit': {
      const text = rustTrim(nodeName(node));
      // A number's digits end where its suffix starts: `0u64`, `0.0f32`, `0n`.
      let end = 0;
      while (end < text.length && !isAsciiAlphabetic(text[end]!)) end++;
      const digits = text.slice(0, end).replaceAll('_', '');
      return digits.includes('0') && [...digits].every((c) => c === '0' || c === '.');
    }
    case 'name':
    case 'field': {
      const name = nodeName(node);
      return (
        name === 'ZERO' ||
        name.endsWith('::ZERO') ||
        name.endsWith('.ZERO') ||
        name === 'zero' ||
        name === '.zero' ||
        name.endsWith('.zero')
      );
    }
    case 'call':
      return node.children.length === 2 && writtenZero(node.children[1]!);
    default:
      return false;
  }
}

/** Whether `item` is `outer`, or written inside it. */
function isInside(program: Program, item: ItemId, outer: ItemId): boolean {
  let at: ItemId | undefined = item;
  for (let i = 0; i < 16 && at !== undefined; i++) {
    if (at === outer) return true;
    at = program.items[at]!.parent;
  }
  return false;
}
