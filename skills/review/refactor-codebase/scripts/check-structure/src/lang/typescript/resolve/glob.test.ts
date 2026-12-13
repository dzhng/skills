import assert from 'node:assert/strict';
import { test } from 'node:test';
import { globMatch } from './glob.ts';

// Each answer is the one the matcher a tsconfig's globs are matched with
// upstream gives.
const CASES: [string, string, boolean][] = [
  ['/x/src/**/*', '/x/src/a/b.ts', true],
  ['/x/src/**/*', '/x/src/b.ts', true],
  ['/x/src/**/*', '/x/srcb.ts', false],
  ['**/*.ts', 'a/b.ts', true],
  ['**/*.ts', 'b.tsx', false],
  ['a/*.{ts,tsx}', 'a/b.tsx', true],
  ['a/*.{ts,tsx}', 'a/c/b.ts', false],
  ['a/[b-d]?', 'a/cz', true],
  ['a/[!b]', 'a/b', false],
  ['a/\\*', 'a/*', true],
  ['a/\\*', 'a/b', false],
  ['!a/*', 'a/b', false],
  ['!a/*', 'b/b', true],
  ['a/**', 'a', false],
  ['a/**/b', 'a/b', true],
  ['a/**/b', 'a/x/y/b', true],
  ['a{/**,}/b', 'a/b', true],
  ['src/{a,**/b}/c', 'src/x/y/b/c', true],
  ['é*', 'éa', true],
  ['*', 'a/b', false],
  ['a?c', 'a/c', false],
  ['{a', 'a', false],
  ['[a', 'a', false],
  ['a/**b', 'a/xb', true],
  ['**', '', true],
  ['a//b', 'a/b', false],
];

test('globs match as upstream matches them', () => {
  for (const [pattern, path, expected] of CASES) assert.equal(globMatch(pattern, path), expected, `${pattern} on ${path}`);
});
