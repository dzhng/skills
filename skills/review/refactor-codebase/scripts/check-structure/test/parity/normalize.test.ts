import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Case, corpus } from './corpus.ts';
import { readGolden } from './golden.ts';
import { normalize, rules } from './normalize.ts';
import type { Outputs } from './oracle.ts';

const plain: Case = { id: 'plain', fixture: 'clean', args: [] };
const dropped: Case = { ...plain, tags: ['dropped'] };
const foreign: Case = { ...plain, tags: ['foreign-root'] };

const out = (fields: Partial<Outputs>): Outputs => ({ exit: 0, stdout: '', stderr: '', ...fields });

/** Asserts the oracle's and the port's forms normalize to the same outputs
 * under `kase`, and that `apart` stays apart from `port`. */
function permits(kase: Case, oracle: Partial<Outputs>, port: Partial<Outputs>, apart: Partial<Outputs>): void {
  assert.deepEqual(normalize(out(oracle), kase, 'oracle'), normalize(out(port), kase, 'port'));
  assert.notDeepEqual(normalize(out(oracle), kase, 'oracle'), normalize(out(apart), kase, 'port'));
}

test('every rule has a test below', () => {
  assert.deepEqual(rules.map((rule) => rule.name).sort(), [
    'allow-header',
    'dropped-surface',
    'fixed-note',
    'foreign-root',
    'language-list',
    'message-prefix',
    'producer',
    'usage',
    'version',
  ]);
});

test('producer: the IR header names either tool', () => {
  const body = '{"file":{"path":"src/lib.rs","lines":3,"module":"p"}}\n';
  permits(
    plain,
    { ir: `{"version":0,"producer":"deslop-please"}\n${body}` },
    { ir: `{"version":0,"producer":"check-structure"}\n${body}` },
    { ir: `{"version":0,"producer":"other"}\n${body}` },
  );
  // A name in the IR's body is no header.
  permits(
    plain,
    { ir: '{"version":0,"producer":"deslop-please"}\n{"def":{"name":"deslop-please"}}\n' },
    { ir: '{"version":0,"producer":"check-structure"}\n{"def":{"name":"deslop-please"}}\n' },
    { ir: '{"version":0,"producer":"check-structure"}\n{"def":{"name":"check-structure"}}\n' },
  );
});

test('message-prefix: the name that starts a message or the summary', () => {
  permits(
    plain,
    { stdout: 'error[tangle]: x\n\ndeslop-please: 1 error, well done!\n', stderr: 'deslop-please: wrote 2 entries to ../a\n' },
    { stdout: 'error[tangle]: x\n\ncheck-structure: 1 error, well done!\n', stderr: 'check-structure: wrote 2 entries to ../a\n' },
    { stdout: 'error[tangle]: deslop-please: x\n\ncheck-structure: 1 error, well done!\n', stderr: 'check-structure: wrote 2 entries to ../a\n' },
  );
});

test('fixed-note: the command the note on fixed entries suggests', () => {
  const note = (tool: string) => `note: 2 allowed entries in a are now fixed (run \`${tool} --update-allow a\` to tighten it)\n`;
  permits(plain, { stdout: note('deslop-please') }, { stdout: note('check-structure') }, { stdout: note('other') });
});

test('allow-header: the allow file names the tool in its first comment', () => {
  const header = (tool: string) =>
    `# Existing architectural debt suppressed by \`${tool} --allow\`.\n# Fixing an entry here never fails CI; new issues not listed here fail.\nfield-leak a::B::c\n`;
  permits(
    plain,
    { allow: header('deslop-please') },
    { allow: header('check-structure') },
    { allow: header('check-structure').replace('a::B::c', 'deslop-please::B::c') },
  );
});

test('usage: the usage block compares only where it is printed', () => {
  permits(
    plain,
    { exit: 2, stderr: "deslop-please: unexpected argument '--sarif'\nusage: deslop-please [crate_or_mod]\n  --sarif\n" },
    { exit: 2, stderr: "check-structure: unexpected argument '--sarif'\nusage: check-structure [crate_or_mod]\n" },
    { exit: 2, stderr: "check-structure: unexpected argument '--json'\nusage: check-structure [crate_or_mod]\n" },
  );
  permits(plain, { stdout: 'usage: deslop-please x\n' }, { stdout: 'usage: check-structure y\n' }, { stdout: 'usage: other\n' });
});

test('version: the name and version that --version prints', () => {
  permits(plain, { stdout: 'deslop-please 0.2.0\n' }, { stdout: 'check-structure 0.1.0\n' }, { stdout: 'check-structure\n' });
});

test('language-list: errors that list the languages the tool reads', () => {
  const unknown = (list: string, tool: string) => `${tool}: 'cobol' is not a language: use ${list}\nusage: ${tool} x\n`;
  permits(
    plain,
    { exit: 2, stderr: unknown("'rust', 'typescript', 'go', 'python', 'swift', 'java' or 'kotlin'", 'deslop-please') },
    { exit: 2, stderr: unknown("'rust' or 'typescript'", 'check-structure') },
    { exit: 2, stderr: unknown("'rust' or 'typescript'", 'check-structure').replace('cobol', 'cobra') },
  );
  const none = (list: string, tool: string) => `${tool}: no ${list} workspace found in \`<workspace>\`\n`;
  permits(
    plain,
    { exit: 2, stderr: none('Rust, TypeScript, Go, Python, Swift, Java or Kotlin', 'deslop-please') },
    { exit: 2, stderr: none('Rust or TypeScript', 'check-structure') },
    // The languages `--lang` asked for are no list of what the tool reads.
    { exit: 2, stderr: none('rust or typescript', 'check-structure') },
  );
});

test('dropped-surface: whatever the oracle does, the port rejects the argument as unknown', () => {
  const unexpected = "check-structure: unexpected argument '--sarif'\nusage: check-structure [crate_or_mod]\n";
  permits(dropped, { exit: 0, stdout: '{"version":"2.1.0"}\n' }, { exit: 2, stderr: unexpected }, { exit: 0 });
  permits(dropped, { exit: 0 }, { exit: 2, stderr: unexpected }, { exit: 2, stderr: 'check-structure: no Rust workspace found\n' });
  permits(
    dropped,
    { exit: 2, stderr: 'deslop-please: no Go workspace found\n' },
    { exit: 2, stderr: "check-structure: 'go' is not a language: use 'rust' or 'typescript'\n" },
    { exit: 1, stderr: "check-structure: 'go' is not a language: use 'rust' or 'typescript'\n" },
  );
  // Elsewhere the same outputs stay apart.
  assert.notDeepEqual(normalize(out({ exit: 0 }), plain, 'oracle'), normalize(out({ exit: 2, stderr: unexpected }), plain, 'port'));
});

test('foreign-root: a case tagged so may find its workspace root elsewhere', () => {
  const none = (root: string) => `check-structure: no rust or typescript workspace found in \`${root}\`\n`;
  permits(
    foreign,
    { exit: 2, stderr: none('<workspace>/gosvc') },
    { exit: 2, stderr: none('<workspace>') },
    { exit: 1, stderr: none('<workspace>') },
  );
  assert.notDeepEqual(
    normalize(out({ stderr: none('<workspace>/gosvc') }), plain, 'oracle'),
    normalize(out({ stderr: none('<workspace>') }), plain, 'port'),
  );
});

test('the rules cover every place a golden names the oracle', () => {
  for (const kase of corpus.filter((kase) => !kase.tags?.includes('host'))) {
    for (const [mode, outputs] of Object.entries(readGolden(kase.id))) {
      const normalized = normalize(outputs, kase, 'oracle');
      for (const field of ['stdout', 'stderr', 'ir', 'allow'] as const) {
        assert.doesNotMatch(normalized[field] ?? '', /deslop/i, `${kase.id} ${mode}.${field}`);
      }
    }
  }
});
