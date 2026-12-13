import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runIrProbe, runIrProbeOn } from '../../test/support/ir-probe.ts';
import { nesting } from './jsonl.ts';

/** A def whose body nests `levels` ops deep around `innermost`. */
function deep(levels: number, innermost: string): string {
  const body = `${'{"kind":"op","line":1,"children":['.repeat(levels)}${innermost}${']}'.repeat(levels)}`;
  return `{"version":0,"producer":"hand"}\n{"def":{"symbol":"f","kind":"function","name":"f","body":${body}}}\n`;
}

test('a line nested exactly 8,192 deep reads and writes back, and one more is refused', () => {
  // A literal with a type is two brackets, and writes back as it is written.
  const most = deep(4_094, '{"kind":"lit","line":1,"type":{"name":"T","line":1}}');
  const over = deep(4_095, '{"kind":"lit","line":1}');
  assert.equal(nesting(most.split('\n')[1]!), 8_192);
  assert.equal(nesting(over.split('\n')[1]!), 8_193);
  const read = runIrProbeOn('roundtrip', most);
  assert.equal(read.status, 0, read.stderr);
  assert.match(read.stdout, /: identical\n$/);
  const refused = runIrProbeOn('read', over);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /: line 2: nested 8193 deep, more than 8192\n$/);
});

// L0: every IR the oracle writes reads back and writes out byte for byte. The
// IRs are written live, for upstream's Rust and TypeScript fixtures, for this
// repository, and for upstream's own source.
const oracle = process.env.CHECK_STRUCTURE_ORACLE;
test(
  'IRs the oracle writes read back and write out byte for byte',
  { skip: oracle ? false : 'CHECK_STRUCTURE_ORACLE is not set, so there is no oracle to write IRs' },
  () => {
    const upstream = process.env.CHECK_STRUCTURE_UPSTREAM ?? dirname(dirname(dirname(oracle!)));
    const repo = fileURLToPath(new URL('../../../../../../../', import.meta.url));
    const fixtures = join(upstream, 'tests/fixtures');
    const out = mkdtempSync(join(tmpdir(), 'check-structure-l0-'));
    try {
      const runs: [name: string, cwd: string, lang: string][] = [
        ...readdirSync(fixtures)
          .filter((name) => !['go', 'python', 'swift', 'jvm'].includes(name))
          .map((name): [string, string, string] => [`fixture-${name}`, join(fixtures, name), 'rust,typescript']),
        ['repo', repo, 'rust,typescript'],
        ['upstream', upstream, 'rust'],
      ];
      const paths = runs.map(([name, cwd, lang]) => {
        const path = join(out, `${name}.jsonl`);
        execFileSync(oracle!, ['--lang', lang, '--write-ir', path], { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
        assert.ok(existsSync(path), `the oracle wrote no IR for ${name}`);
        return path;
      });
      const result = runIrProbe('roundtrip', paths);
      assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
      assert.equal(result.stdout.match(/: identical$/gm)?.length, runs.length, result.stdout);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
);
