import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadFromIr, memoryIo } from '../../test/support/cli.ts';
import { TOOL, VERSION } from '../name.ts';
import { cli } from './main.ts';

const FIELD_LEAK = fileURLToPath(new URL('../../test/parity/golden/field_leak/ir.jsonl', import.meta.url));

test('dropped surface is an unexpected argument, and exits 2 before reading anything', async () => {
  for (const args of [['--sarif'], ['--from-ir', '../none.ir'], ['--from-ir=x.ir'], ['--lang', 'go']]) {
    const [io, captured] = memoryIo();
    const exit = await cli(args, io, async () => assert.fail('nothing is read'));
    assert.equal(exit, 2, args.join(' '));
    const [first] = captured.stderr.split('\n');
    assert.ok(first!.startsWith(`${TOOL}: `), first);
    assert.equal(captured.stdout, '');
  }
  const [io, captured] = memoryIo();
  await cli(['--sarif'], io, loadFromIr(FIELD_LEAK));
  assert.ok(captured.stderr.startsWith(`${TOOL}: unexpected argument '--sarif'\nusage: ${TOOL} `));
});

test('help and the version print and exit 0', async () => {
  for (const flag of ['-h', '--help', 'help']) {
    const [io, captured] = memoryIo();
    assert.equal(await cli([flag], io, loadFromIr(FIELD_LEAK)), 0);
    assert.ok(captured.stdout.startsWith(`usage: ${TOOL} [crate_or_mod]`));
    assert.ok(!captured.stdout.includes('sarif') && !captured.stdout.includes('from-ir'));
  }
  for (const flag of ['-V', '--version', 'version']) {
    const [io, captured] = memoryIo();
    assert.equal(await cli([flag], io, loadFromIr(FIELD_LEAK)), 0);
    assert.equal(captured.stdout, `${TOOL} ${VERSION}\n`);
  }
});

test('an allow file that cannot be read or holds an invalid entry fails the run', async () => {
  const [missing, missed] = memoryIo();
  assert.equal(await cli(['--allow', 'gone.allow'], missing, loadFromIr(FIELD_LEAK)), 2);
  assert.equal(missed.stderr, `${TOOL}: gone.allow: No such file or directory (os error 2)\n`);
  const [invalid, rejected] = memoryIo({ 'x.allow': '# fine\nfield-leak a::b\nchatty-seam a -> b\n' });
  assert.equal(await cli(['--allow', 'x.allow'], invalid, loadFromIr(FIELD_LEAK)), 2);
  assert.equal(rejected.stderr, `${TOOL}: x.allow:3: invalid allowlist entry\n`);
});

test('the allow file written is read back to allow every diagnostic', async () => {
  const [io, captured] = memoryIo();
  assert.equal(await cli(['--update-allow', 'debt.allow'], io, loadFromIr(FIELD_LEAK)), 0);
  const written = captured.files.get('debt.allow')!;
  assert.ok(written.startsWith(`# Existing architectural debt suppressed by \`${TOOL} --allow\`.\n`));
  const [again, quiet] = memoryIo({ 'debt.allow': written });
  assert.equal(await cli(['--allow', 'debt.allow', '--json'], again, loadFromIr(FIELD_LEAK)), 0);
  assert.deepEqual(JSON.parse(quiet.stdout), { ok: true, count: 0, fixed_allowed: 0, diagnostics: [], allow_path: 'debt.allow' });
});
