import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, formatDiff } from './compare.ts';
import type { Case } from './corpus.ts';
import { readGolden } from './golden.ts';

const header = (tool: string) => `{"version":0,"producer":"${tool}"}\n`;
const file = '{"file":{"path":"src/lib.rs","lines":3,"module":"p"}}\n';

test('an IR difference is found at its first line and its JSON path', () => {
  const oracle = `${header('x')}${file}{"def":{"symbol":"p::f","kind":"function","body":{"kind":"block","children":[{"kind":"name","name":"a"}]}}}\n`;
  const port = oracle.replace('"name":"a"', '"name":"b"');
  assert.deepEqual(compare('L0', oracle, oracle), []);
  const [diff, ...rest] = compare('L0', oracle, port);
  assert.deepEqual(rest, []);
  assert.equal(diff!.line, 3);
  assert.equal(diff!.path, '$.def.body.children[0].name');
});

test('keys in another order differ, and say so', () => {
  const [diff] = compare('L0', `${header('x')}{"file":{"path":"a","lines":1}}\n`, `${header('x')}{"file":{"lines":1,"path":"a"}}\n`);
  assert.equal(diff!.path, '$.file (keys: path,lines vs lines,path)');
});

test('L4 lets only the header name another producer', () => {
  assert.deepEqual(compare('L4', header('deslop-please') + file, header('check-structure') + file), []);
  assert.equal(compare('L0', header('deslop-please') + file, header('check-structure') + file).length, 1);
  assert.equal(compare('L4', header('deslop-please') + file, header('check-structure') + file.replace('3', '4')).length, 1);
});

test('L5 compares every mode of a recording after normalizing it', () => {
  const kase: Case = { id: 'field_leak', fixture: 'field_leak', args: [] };
  const oracle = readGolden('field_leak');
  const renamed = JSON.parse(JSON.stringify(oracle).replaceAll('deslop-please', 'check-structure'));
  assert.deepEqual(compare('L5', oracle, renamed, kase), []);

  const port = structuredClone(renamed);
  port.json!.stdout = port.json!.stdout.replace('"line": 13', '"line": 14');
  port.text!.exit = 0;
  delete port.allow;
  const diffs = compare('L5', oracle, port, kase);
  assert.deepEqual(
    diffs.map((diff) => [diff.field, diff.path]),
    [
      ['text.exit', undefined],
      ['json.stdout', '$.diagnostics[0].line'],
      ['allow', undefined],
    ],
  );
  assert.match(formatDiff(diffs[1]!), /^L5 json\.stdout line \d+ at \$\.diagnostics\[0\]\.line\n {2}oracle: .*13\n {2}port: {3}.*14$/);
});

test('L2 and L3 compare projections', () => {
  assert.deepEqual(compare('L3', [{ kind: 'type', name: 'A' }], [{ kind: 'type', name: 'A' }]), []);
  const [diff] = compare('L3', [{ kind: 'type', name: 'A' }], [{ kind: 'type', name: 'B' }]);
  assert.equal(diff!.path, '$[0].name');
});
