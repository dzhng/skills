import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circles } from './components.ts';

test('finds each circle and leaves out the rest', () => {
  // 0 -> 1 -> 2 -> 0, 2 -> 3, 3 -> 4 -> 3, 5 alone.
  const edges = [[1], [2], [0, 3], [4], [3], []];
  assert.deepEqual(circles(edges), [
    [0, 1, 2],
    [3, 4],
  ]);
});
