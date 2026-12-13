// Every case the port is compared with the oracle on: each kept fixture, each
// of its variants, and the scenarios of upstream's end-to-end tests, written
// as edits over a fixture and the arguments of the run.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { lineCount } from '../../src/util/text.ts';

/** How a case is run: `ir` writes the IR, `text` and `json` lint, `allow`
 * writes the allow file. */
export type Mode = 'ir' | 'text' | 'json' | 'allow';

export type Case = {
  /** Also the case's directory under `golden/`. */
  id: string;
  /** A directory of `test/fixtures/upstream/fixtures`, or `null` for an empty
   * directory. */
  fixture: string | null;
  /** A directory of `test/fixtures/upstream/variants/<fixture>`. */
  variant?: string;
  /** Files written over the fixture and variant, by path in the workspace. */
  edits?: Record<string, string>;
  /** The arguments every mode's run gets. */
  args: string[];
  env?: Record<string, string>;
  /** The text of `GIVEN_ALLOW`, for a case that passes `--allow`. */
  allow?: string;
  /** The runs to make; `defaultModes(case)` when absent. */
  modes?: Mode[];
  /**
   * - `host`: depends on the machine it runs on, so it is compared live and
   *   never recorded.
   * - `dropped`: uses surface the port leaves out; only the exit code compares.
   * - `foreign-root`: its nearest manifest is a Go, Python, Swift or JVM one.
   */
  tags?: ('host' | 'dropped' | 'foreign-root')[];
};

/** Where a case's allow file is written, beside the workspace, which is the
 * working directory of every run. */
export const GIVEN_ALLOW = '../given.allow';

export const UPSTREAM_FIXTURES = new URL('../fixtures/upstream/', import.meta.url);

export function defaultModes(kase: Case): Mode[] {
  return kase.modes ?? (kase.allow === undefined ? ['ir', 'text', 'json', 'allow'] : ['ir', 'text', 'json']);
}

/** The text of `path` once `variant` is copied over `fixture`. */
function fixtureText(fixture: string, variant: string | null, path: string): string {
  if (variant !== null) {
    const over = new URL(`variants/${fixture}/${variant}/${path}`, UPSTREAM_FIXTURES);
    if (existsSync(over)) return readFileSync(over, 'utf8');
  }
  return readFileSync(new URL(`fixtures/${fixture}/${path}`, UPSTREAM_FIXTURES), 'utf8');
}

/** Each argument as a line of its own. */
function lines(...each: string[]): string {
  return each.map((line) => `${line}\n`).join('');
}

function directories(url: URL): string[] {
  return readdirSync(url, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

const FIXTURES = directories(new URL('fixtures/', UPSTREAM_FIXTURES));

/** `gated` puts code behind `cfg(windows)` and `cfg(target_arch = "aarch64")`,
 * so a run without `--target` reads the host's. */
const LINUX = ['--target', 'x86_64-unknown-linux-gnu'];

function argsOf(fixture: string): string[] {
  return fixture === 'gated' ? LINUX : [];
}

const fixtureCases: Case[] = FIXTURES.map((fixture) => ({ id: fixture, fixture, args: argsOf(fixture) }));

const variantCases: Case[] = FIXTURES.flatMap((fixture) => {
  const family = new URL(`variants/${fixture}/`, UPSTREAM_FIXTURES);
  if (!existsSync(family)) return [];
  return directories(family).map((variant) => ({
    id: `${fixture}/${variant}`,
    fixture,
    variant,
    args: argsOf(fixture),
  }));
});

// `lending_getter_bound_to_a_local_and_field_forwarding_to_getter_still_leak`
const lentGetter: Record<string, string> = {
  'src/queue/ring.rs': lines(
    'pub struct Task(pub u32);',
    'pub struct RunQueue {',
    'items: Vec<Task>,',
    'bytes: Vec<u8>,',
    "tag: &'static str,",
    'limit: usize,',
    '}',
    'impl RunQueue {',
    'pub fn new(limit: usize) -> Self {',
    'Self { items: Vec::new(), bytes: Vec::new(), tag: "", limit }',
    '}',
    'pub fn full(&self) -> bool { self.items.len() >= self.limit }',
    'pub fn items(&self) -> &Vec<Task> { &self.items }',
    'pub fn bytes(&self) -> &[u8] { &self.bytes }',
    'pub fn tag(&self) -> &str { self.tag }',
    '}',
  ),
  'src/sched/policy.rs': lines(
    'use crate::queue::RunQueue;',
    'pub fn peek(queue: &RunQueue) {',
    'let _items = queue.items();',
    'let _bytes = queue.bytes();',
    'let _tag = queue.tag();',
    '}',
  ),
  'src/sched/report.rs': lines('use crate::queue::RunQueue;', 'pub fn ok(_: &RunQueue) {}'),
};
const forwardedGetter = lines(
  'pub struct Task(pub u32);',
  'pub struct Inner { pub(crate) items: Vec<Task>, limit: usize }',
  'impl Inner {',
  'pub fn new(limit: usize) -> Self { Self { items: Vec::new(), limit } }',
  'pub fn full(&self) -> bool { self.items.len() >= self.limit }',
  'pub fn items(&self) -> &Vec<Task> { &self.items }',
  '}',
  'pub struct RunQueue { inner: Inner, tag: usize }',
  'impl RunQueue {',
  'pub fn new(limit: usize) -> Self { Self { inner: Inner::new(limit), tag: 0 } }',
  'pub fn full(&self) -> bool { self.tag == 0 && self.inner.full() }',
  'pub fn items(&self) -> &Vec<Task> { self.inner.items() }',
  '}',
);

// `a_module_built_only_for_tests_is_test_code_whatever_its_name`
const forTestsKinds = fixtureText('module_cycle', 'for_tests', 'src/kinds.rs');
const uncfgKinds = forTestsKinds.replaceAll('#[cfg(all(test, not(miri)))]', '');

// `a_long_file_and_a_wide_directory_are_reported_until_they_are_split`
const cleanKinds = fixtureText('clean', null, 'src/kinds.rs');
const paddedKinds = cleanKinds + '\n'.repeat(2_000 - lineCount(cleanKinds));
function socketParts(count: number): Record<string, string> {
  const parts: Record<string, string> = {};
  let declared = '';
  for (let n = 1; n <= count; n++) {
    declared += `mod part${n};\n`;
    parts[`src/socket/part${n}.rs`] = `pub struct Part${n};\n`;
  }
  return { 'src/socket/mod.rs': declared + fixtureText('clean', null, 'src/socket/mod.rs'), ...parts };
}
const atTheLimit = { 'src/kinds.rs': paddedKinds, ...socketParts(13) };
const pastTheLimit = { ...socketParts(14), 'src/kinds.rs': `${paddedKinds}pub struct Late;\n` };

// `the_allow_file_suppresses_only_existing_entries_and_notes_what_is_fixed`
const fieldLeakAllow = lines(
  'field-leak runqueue::queue::ring::RunQueue::head',
  'field-leak runqueue::queue::ring::RunQueue::items',
);
const eightRing =
  '\npub mod ring {\n    pub struct A(pub Option<Box<B>>);\n    pub struct B(pub Option<Box<C>>);\n' +
  'pub struct C(pub Option<Box<D>>);\n    pub struct D(pub Option<Box<E>>);\n' +
  'pub struct E(pub Option<Box<F>>);\n    pub struct F(pub Option<Box<G>>);\n' +
  'pub struct G(pub Option<Box<H>>);\n    pub struct H(pub Option<Box<A>>);\n}\n';

// `across_crates_a_field_leaks_and_test_code_is_left_out`
const vault =
  '\npub struct Plain { pub x: u32, pub y: u32 }\n' +
  'pub struct Vault { secret: u32, pub leaked: u32 }\n' +
  'impl Vault {\n    pub fn new() -> Self { Self { secret: 1, leaked: 2 } }\n    ' +
  'pub fn next(&self) -> u32 { self.secret + 1 }\n}\n' +
  '#[cfg(test)]\nmod tests {\n    #[test]\n    fn peeks() { let _ = super::Vault::new().leaked; }\n}\n';
const twoCratesMain = fixtureText('two_crates', null, 'app/src/main.rs');
function twoCrates(main: string): Record<string, string> {
  return {
    'crates/lib/src/lib.rs': fixtureText('two_crates', null, 'crates/lib/src/lib.rs') + vault,
    'app/tests/it.rs':
      fixtureText('two_crates', null, 'app/tests/it.rs') + '\n#[test]\nfn peeks() {\n    let _ = lib::Vault::new().leaked;\n}\n',
    'app/src/main.rs': `${twoCratesMain}\n${main}\n`,
  };
}

// `integration_test_submodules_named_after_a_library_module_do_not_make_it_shallow`
const leafQueue = {
  'src/lib.rs':
    'pub mod queue;\npub fn run() -> u32 {\n    ' +
    'queue::f1() + queue::f2() + queue::f3() + queue::f4() ' +
    '+ queue::f5() + queue::f6() + queue::f7() + queue::f8()\n}\n',
  'src/queue.rs':
    'pub fn f1() -> u32 { 1 }\npub fn f2() -> u32 { 2 }\n' +
    'pub fn f3() -> u32 { 3 }\npub fn f4() -> u32 { 4 }\n' +
    'pub fn f5() -> u32 { 5 }\npub fn f6() -> u32 { 6 }\n' +
    'pub fn f7() -> u32 { 7 }\npub fn f8() -> u32 { 8 }\n',
};
const queuePart = '#[test]\nfn runs() { assert_eq!(clean::run(), super::helper::expected()); }\n';
const testTargetQueue = {
  ...leafQueue,
  'tests/main.rs': 'mod queue;\n',
  'tests/queue/mod.rs': 'mod part;\nmod helper {\n    pub fn expected() -> u32 { 36 }\n}\n',
  'tests/queue/part.rs': queuePart,
};

// `a_test_that_waits_on_or_reads_the_real_clock_is_reported_in_every_language`,
// less the Go and Python files the trimmed `mixed` has no package for.
const realClock = {
  'rs/tests/waits.rs': lines(
    'use std::thread::{self, sleep};',
    'use std::time::{Duration, Instant};',
    '',
    '#[test]',
    'fn waits() {',
    '    let start = Instant::now();',
    '    thread::sleep(Duration::from_millis(10));',
    '    sleep(Duration::from_millis(10));',
    '    assert!(start.elapsed() >= Duration::from_millis(20));',
    '}',
    '',
    '#[test]',
    'fn yields() {',
    '    thread::sleep(Duration::ZERO);',
    '}',
    '',
    '#[tokio::test(start_paused = true)]',
    'async fn starts_paused() {',
    '    tokio::time::sleep(Duration::from_secs(60)).await;',
    '}',
    '',
    '#[tokio::test]',
    'async fn pauses() {',
    '    tokio::time::pause();',
    '    tokio::time::sleep(Duration::from_secs(60)).await;',
    '}',
    '',
    'mod own {',
    '    fn sleep() {}',
    '',
    '    #[test]',
    '    fn calls_its_own() {',
    '        sleep();',
    '    }',
    '}',
  ),
  'rs/benches/timing.rs':
    'fn main() {\n    let start = std::time::Instant::now();\n    println!("{:?}", start.elapsed());\n}\n',
  'rs/src/lib.rs': 'mod ring;\nmod use_it;\n\npub fn stamp() -> std::time::Instant {\n    std::time::Instant::now()\n}\n',
  'web/src/clock.test.ts':
    'test("waits", async () => {\n  await new Promise((done) => setTimeout(done, 10));\n  ' +
    'expect(Date.now()).toBeGreaterThan(0);\n});\n',
  'web/src/yields.test.ts': 'test("yields", async () => {\n  await new Promise((done) => setTimeout(done, 0));\n});\n',
  'web/src/fake.test.ts':
    'import { vi } from "vitest";\n\nbeforeEach(() => {\n  vi.useFakeTimers();\n});\n\n' +
    'test("fakes", () => {\n  setTimeout(() => {}, 1000);\n  vi.advanceTimersByTime(1000);\n});\n',
};

const scenarioCases: Case[] = [
  // `runs_without_any_external_toolchain_on_path`
  { id: 'field_leak/no-path', fixture: 'field_leak', args: [], env: { PATH: '' }, modes: ['text'] },
  // `version_flag_prints_version`, and help.
  ...[
    ['version-long', '--version'],
    ['version-short', '-V'],
    ['version-word', 'version'],
    ['help', '--help'],
  ].map(([name, flag]): Case => ({ id: `clean/${name}`, fixture: 'clean', args: [flag!], modes: ['text'] })),
  // `sarif_output_reports_diagnostics`, and the other surface the port leaves out.
  { id: 'clean/dropped-sarif', fixture: 'clean', args: ['--sarif'], modes: ['text'], tags: ['dropped'] },
  { id: 'clean/dropped-from-ir', fixture: 'clean', args: ['--from-ir', '../none.ir'], modes: ['text'], tags: ['dropped'] },
  { id: 'mixed/dropped-lang-go', fixture: 'mixed', args: ['--lang', 'go'], modes: ['text'], tags: ['dropped'] },
  { id: 'field_leak/getters/lent-getter', fixture: 'field_leak', variant: 'getters', edits: lentGetter, args: [] },
  {
    id: 'field_leak/getters/forwarded-getter',
    fixture: 'field_leak',
    variant: 'getters',
    edits: { ...lentGetter, 'src/queue/ring.rs': forwardedGetter },
    args: [],
  },
  {
    id: 'module_cycle/for_tests/test-or-miri',
    fixture: 'module_cycle',
    variant: 'for_tests',
    edits: { 'src/kinds.rs': forTestsKinds.replaceAll('#[cfg(test)]', '#[cfg(any(test, miri))]') },
    args: [],
  },
  {
    id: 'module_cycle/for_tests/test-attribute-only',
    fixture: 'module_cycle',
    variant: 'for_tests',
    edits: { 'src/kinds.rs': uncfgKinds },
    args: [],
  },
  {
    id: 'module_cycle/for_tests/no-test-attribute',
    fixture: 'module_cycle',
    variant: 'for_tests',
    edits: { 'src/kinds.rs': uncfgKinds.replaceAll('#[test]', '') },
    args: [],
  },
  {
    id: 'module_cycle/for_tests/example-builds-it',
    fixture: 'module_cycle',
    variant: 'for_tests',
    edits: {
      'examples/demo/main.rs': 'mod kinds;\nfn main() {\n    kinds::harness::run();\n}\n',
      'examples/demo/kinds.rs': 'pub mod harness;\n',
      'examples/demo/kinds/harness.rs': 'pub fn run() {}\n',
    },
    args: [],
  },
  { id: 'clean/at-the-limit', fixture: 'clean', edits: atTheLimit, args: [] },
  { id: 'clean/past-the-limit', fixture: 'clean', edits: pastTheLimit, args: [] },
  { id: 'clean/past-the-limit/ignore-one', fixture: 'clean', edits: pastTheLimit, args: ['--ignore=wide-directory'] },
  {
    id: 'clean/past-the-limit/ignore-both',
    fixture: 'clean',
    edits: pastTheLimit,
    args: ['--ignore', 'wide-directory', '--ignore', 'long-file'],
  },
  {
    id: 'clean/past-the-limit/allowed-gone',
    fixture: 'clean',
    edits: pastTheLimit,
    allow: 'wide-directory src/no-longer-present/\n',
    args: ['--allow', GIVEN_ALLOW, '--ignore', 'wide-directory,long-file'],
  },
  { id: 'field_leak/allowed', fixture: 'field_leak', allow: fieldLeakAllow, args: ['--allow', GIVEN_ALLOW] },
  {
    id: 'field_leak/real/allowed-fixed',
    fixture: 'field_leak',
    variant: 'real',
    allow: fieldLeakAllow,
    args: ['--allow', GIVEN_ALLOW],
  },
  {
    id: 'field_leak/real/allowed-new',
    fixture: 'field_leak',
    variant: 'real',
    edits: { 'src/lib.rs': fixtureText('field_leak', 'real', 'src/lib.rs') + eightRing },
    allow: fieldLeakAllow,
    args: ['--allow', GIVEN_ALLOW],
  },
  {
    id: 'two_crates/plain-written',
    fixture: 'two_crates',
    edits: twoCrates('fn bump_plain(p: &mut lib::Plain) { p.x += 1; }'),
    args: [],
  },
  {
    id: 'two_crates/vault-read',
    fixture: 'two_crates',
    edits: twoCrates('fn read_vault(v: &lib::Vault) -> u32 { v.leaked }'),
    args: [],
  },
  {
    id: 'two_crates/vault-written',
    fixture: 'two_crates',
    edits: twoCrates('fn bump_vault(v: &mut lib::Vault) { v.leaked += 1; }'),
    args: [],
  },
  { id: 'clean/leaf-queue', fixture: 'clean', edits: leafQueue, args: [] },
  { id: 'clean/test-target-queue', fixture: 'clean', edits: testTargetQueue, args: [] },
  {
    id: 'clean/test-target-queue-long',
    fixture: 'clean',
    edits: { ...testTargetQueue, 'tests/queue/part.rs': queuePart + '\n'.repeat(2_000) },
    args: [],
  },
  // `a_target_features_or_rustflags_bring_in_the_code_behind_their_cfg`
  { id: 'gated/windows', fixture: 'gated', args: ['--target', 'x86_64-pc-windows-msvc'] },
  { id: 'gated/aarch64', fixture: 'gated', args: ['--target', 'aarch64-apple-darwin'] },
  { id: 'gated/features', fixture: 'gated', args: [...LINUX, '--features', 'export'] },
  { id: 'gated/all-features', fixture: 'gated', args: [...LINUX, '--all-features'] },
  { id: 'gated/no-default-features', fixture: 'gated', args: [...LINUX, '--no-default-features'] },
  { id: 'gated/export-only', fixture: 'gated', args: [...LINUX, '-F', 'export', '--no-default-features'] },
  { id: 'gated/rustflags', fixture: 'gated', args: LINUX, env: { RUSTFLAGS: '--cfg rustflags_console' } },
  { id: 'gated/host', fixture: 'gated', args: [], tags: ['host'] },
  // `typescript_array_mutation_untyped_getters_and_default_class_leaks_are_caught`
  {
    id: 'typescript/default-class',
    fixture: 'typescript',
    edits: {
      'src/queue/ring.ts': lines(
        'export default class Ring {',
        'items: number[] = [];',
        'limit: number = 8;',
        'full(): boolean { return this.items.length >= this.limit; }',
        'get itemsRef() { return this.items; }',
        '}',
      ),
      'src/queue/index.ts': "export { default as Ring } from './ring';\n",
      'src/clock.ts': 'export function tick(): number { return 1; }\n',
      'src/sched/policy.ts':
        "import Ring from '@/queue/ring';\nexport function admit(ring: Ring): void { ring.items.push(1); }\n",
      'src/sched/report.ts':
        "import Ring from '@/queue/ring';\nexport function peek(ring: Ring): number[] { return ring.itemsRef; }\n",
    },
    args: [],
  },
  { id: 'mixed/real-clock', fixture: 'mixed', edits: realClock, args: [] },
  // `a_typescript_fake_clock_stays_in_its_callback_or_setup_suite`
  {
    id: 'typescript/fake-clock',
    fixture: 'typescript',
    edits: {
      'src/fake-clock.test.ts': `import { beforeEach as setup, describe, test, vi } from 'vitest';
test('local fake timer', () => { vi.useFakeTimers(); setTimeout(() => {}, 20); }); test('real clock', () => { Date.now(); });
describe('fake timers for this suite', () => {
    setup(() => { vi.useFakeTimers(); });
    test('suite fake timer', () => { setTimeout(() => {}, 30); });
});
test('an independent timer', () => { setInterval(() => {}, 40); });
`,
    },
    args: [],
  },
  // `outside_a_workspace_or_with_a_missing_language_reports_error`
  { id: 'no-workspace', fixture: null, args: [], modes: ['text'] },
  { id: 'typescript/missing-lang', fixture: 'typescript', args: ['--lang', 'rust'], modes: ['text'] },
  { id: 'typescript/unknown-lang', fixture: 'typescript', args: ['--lang', 'cobol'], modes: ['text'] },
  // `a_mixed_workspace_reports_every_language_and_lang_chooses_one`
  { id: 'mixed/lang-rust', fixture: 'mixed', args: ['--lang', 'rust'] },
  { id: 'mixed/lang-ts', fixture: 'mixed', args: ['--lang', 'ts'] },
  { id: 'mixed/lang-javascript', fixture: 'mixed', args: ['--lang', 'javascript'] },
  { id: 'mixed/lang-rs-ts', fixture: 'mixed', args: ['--lang=rs,ts'] },
  // The positional scope.
  { id: 'field_leak/scope', fixture: 'field_leak', args: ['runqueue::sched'] },
  { id: 'field_leak/scope-missing', fixture: 'field_leak', args: ['runqueue::nowhere'], modes: ['text'] },
];

export const corpus: Case[] = [...fixtureCases, ...variantCases, ...scenarioCases];
