import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Picture, Step } from '../lint/diagnostic.ts';
import { Paint } from './color.ts';
import { draw } from './picture.ts';

function plain(picture: Picture): string[] {
  return draw(picture, new Paint(false));
}

function step(member: string, file: string, line: number, uses: string): Step {
  return { member, site: { file, line }, uses };
}

test('a circle runs down its ties and back up from the last', () => {
  const picture: Picture = {
    kind: 'circle',
    steps: [
      step('kinds', 'src/kinds.rs', 10, 'Stream::new uses BACKLOG_MOST'),
      step('socket', 'src/net/socket.rs', 5, 'listen uses Stream'),
    ],
    rest: 'not drawn: 1 more module',
  };
  assert.deepEqual(plain(picture), [
    '    ┌─▶ kinds',
    '    │     ┃ kinds.rs:10      Stream::new uses BACKLOG_MOST',
    '    │     ▼',
    '    │   socket',
    '    │     │ net/socket.rs:5  listen uses Stream',
    '    └─────┘',
    '    not drawn: 1 more module',
  ]);
});

test('a spread draws an arm from each module into the field', () => {
  const spread = (modules: [number, string][]): Picture => ({
    kind: 'spread',
    owner: 'q::RunQueue',
    field: 'items',
    modules,
    others: ['kept: limit'],
  });
  assert.deepEqual(plain(spread([[1, 'q::app']])), ['    q::RunQueue', '      items ◀━━━ 1  q::app', '      kept: limit']);
  assert.deepEqual(
    plain(
      spread([
        [12, 'q::sched'],
        [3, 'q::app'],
        [2, 'in 2 more modules'],
      ]),
    ),
    [
      '    q::RunQueue',
      '      items ◀━┳━ 12  q::sched',
      '              ┣━  3  q::app',
      '              ┗━  2  in 2 more modules',
      '      kept: limit',
    ],
  );
});

test('a bar crosses the line at seven and ends short of eighty columns', () => {
  assert.deepEqual(plain({ kind: 'lists', shown: 50, hidden: 3, lists: [['Store', 9]] }), [
    '                  7',
    '    shows  ███████│█████████████████████████████████⋯ 50',
    '    hides  ███    │ 3',
    '    Store  ███████│██ 9',
  ]);
});

test('each call of the clock hangs off the test, with how many times', () => {
  const picture: Picture = {
    kind: 'calls',
    test: 'p::tests::waits',
    calls: [
      [12, 'std::thread::sleep'],
      [1, 'std::time::Instant::now'],
    ],
  };
  assert.deepEqual(plain(picture), [
    '    p::tests::waits',
    '      ┣━▶ 12  std::thread::sleep',
    '      ┗━▶  1  std::time::Instant::now',
  ]);
});

test('a bar against a larger most puts its line halfway along', () => {
  const bar = (label: string, length: number, most: number): Picture => ({ kind: 'bar', label, length, most });
  assert.deepEqual(plain(bar('holds', 17, 15)), ['                         15', '    holds  ███████████████│██ 17']);
  // A cell is 100 lines, and the line's first past it fills one.
  assert.deepEqual(plain(bar('lines', 2_001, 2_000)), [
    '                            2000',
    '    lines  ████████████████████│█ 2001',
  ]);
  assert.deepEqual(plain(bar('lines', 9_000, 2_000)), [
    '                            2000',
    '    lines  ████████████████████│████████████████████⋯ 9000',
  ]);
});

test('a site is measured in bytes and padded in characters, as upstream pads it', () => {
  const picture: Picture = {
    kind: 'circle',
    steps: [step('a', 'src/é.rs', 1, 'x'), step('b', 'src/b.rs', 2, 'y')],
    rest: undefined,
  };
  // `é.rs:1` is 7 bytes and 6 characters: the widest site is padded by one.
  assert.deepEqual(plain(picture).slice(1, 5), [
    '    │     ┃ é.rs:1   x',
    '    │     ▼',
    '    │   b',
    '    │     │ b.rs:2   y',
  ]);
});
