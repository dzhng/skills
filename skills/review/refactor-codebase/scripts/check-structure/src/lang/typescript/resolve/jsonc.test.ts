import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripComments } from './jsonc.ts';

test('comments and trailing commas are blanked out, strings kept', () => {
  const text = '{\n// line\n"a": "/* kept */", # shell\n"b": [1, 2,], /* block */\n}';
  const bytes = new TextEncoder().encode(text);
  assert.ok(stripComments(bytes));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), { a: '/* kept */', b: [1, 2] });
});
