import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutGenerics } from './naming.ts';

test('a name without its generic arguments', () => {
  assert.equal(withoutGenerics('<Vec<T> as From<(A, B)>>::from'), '<Vec as From>::from');
  assert.equal(withoutGenerics('Ready::new'), 'Ready::new');
});
