import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareBytes,
  compareNumbers,
  compareOption,
  compareSequence,
  compareTuple,
  SortedMap,
  SortedSet,
} from './order.ts';

test('strings order by UTF-8 bytes, not UTF-16 units', () => {
  // In UTF-16 the surrogate pair of 😀 (U+D83D) sorts below U+FFFF; in UTF-8 it sorts above.
  assert.ok(compareBytes('\u{FFFF}', '😀') < 0);
  assert.ok(compareBytes('😀', '\u{E000}') > 0);
  assert.ok(compareBytes('a', 'ab') < 0);
  assert.ok(compareBytes('B', 'a') < 0);
  assert.equal(compareBytes('é', 'é'), 0);
});

test('None sorts before Some, and tuples and sequences compare field by field', () => {
  const option = compareOption(compareNumbers);
  assert.ok(option(undefined, 0) < 0);
  assert.equal(option(undefined, undefined), 0);
  const tuple = compareTuple<[string, number]>(compareBytes, compareNumbers);
  assert.ok(tuple(['a', 2], ['b', 1]) < 0);
  assert.ok(tuple(['a', 2], ['a', 1]) > 0);
  const sequence = compareSequence(compareNumbers);
  assert.ok(sequence([1, 2], [1, 2, 0]) < 0);
  assert.ok(sequence([2], [1, 9]) > 0);
});

test('a sorted map keys tuples by value and iterates in key order', () => {
  const map = new SortedMap<[string, number], string>(compareTuple(compareBytes, compareNumbers));
  map.set(['b', 1], 'b1').set(['a', 2], 'a2').set(['a', 1], 'a1');
  map.set(['a', 2], 'A2');
  assert.deepEqual(map.values(), ['a1', 'A2', 'b1']);
  assert.equal(map.get(['b', 1]), 'b1');
  assert.equal(map.getOrInsert(['c', 0], () => 'c0'), 'c0');
  assert.equal(map.getOrInsert(['c', 0], () => 'other'), 'c0');
  assert.ok(map.delete(['a', 1]));
  assert.deepEqual(map.keys(), [['a', 2], ['b', 1], ['c', 0]]);
});

test('a sorted set says whether an insert was new', () => {
  const set = new SortedSet(compareBytes);
  assert.ok(set.add('😀'));
  assert.ok(set.add('\u{FFFF}'));
  assert.ok(!set.add('😀'));
  assert.deepEqual([...set], ['\u{FFFF}', '😀']);
});
