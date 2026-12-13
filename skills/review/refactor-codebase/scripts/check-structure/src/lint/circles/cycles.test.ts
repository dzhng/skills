import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sample } from '../../../test/support/sample.ts';
import { check } from './cycles.ts';

function keys(sample: Sample): string[] {
  return check(sample.program, undefined).map((diagnostic) => diagnostic.key);
}

test('siblings that use each other are a circle, though no two things are', () => {
  const sample = new Sample();
  const [socket, kinds] = [sample.module('socket'), sample.module('kinds')];
  const open = sample.item(socket, 'open', 'function');
  const limit = sample.item(socket, 'LIMIT', 'constant');
  const stream = sample.item(kinds, 'Stream', 'type');
  const checkLimit = sample.item(kinds, 'fits', 'function');
  sample.refer(open, stream);
  assert.deepEqual(keys(sample), []);
  sample.refer(checkLimit, limit);
  const diagnostics = check(sample.program, undefined);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0]!.key, 'p::kinds,p::socket');
  assert.equal(diagnostics[0]!.message, '2 modules in `p` use each other in a circle');
  assert.deepEqual(diagnostics[0]!.notes, [
    'members: kinds, socket',
    'src/kinds.rs:2:1: `kinds` uses `socket` by 1 item: LIMIT',
    'src/socket.rs:1:1: `socket` uses `kinds` by 1 item: Stream',
  ]);
  const at = (file: string, line: number) => ({ file, line });
  assert.deepEqual(diagnostics[0]!.picture, {
    kind: 'circle',
    steps: [
      { member: 'kinds', site: at('src/kinds.rs', 2), uses: 'fits uses LIMIT' },
      { member: 'socket', site: at('src/socket.rs', 1), uses: 'open uses Stream' },
    ],
    rest: undefined,
  });
});

test('a circle is between the children of the module that holds it', () => {
  const sample = new Sample();
  const [epoll, address] = [sample.module('kinds::epoll'), sample.module('socket::address')];
  const wait = sample.item(epoll, 'wait', 'function');
  const parse = sample.item(address, 'parse', 'function');
  sample.refer(wait, parse);
  sample.refer(parse, wait);
  assert.deepEqual(keys(sample), ['p::kinds,p::socket']);
});

test('a module and what is inside it make no circle', () => {
  const sample = new Sample();
  const [kinds, epoll] = [sample.module('kinds'), sample.module('kinds::epoll')];
  const kind = sample.item(kinds, 'Kind', 'type');
  const wait = sample.item(epoll, 'wait', 'function');
  const poll = sample.item(kinds, 'poll', 'function');
  sample.refer(wait, kind);
  sample.refer(poll, wait);
  assert.deepEqual(keys(sample), []);
});

test('a method counts where it is written', () => {
  const sample = new Sample();
  const [tasks, timers] = [sample.module('tasks'), sample.module('timers')];
  const task = sample.item(tasks, 'Tasks', 'type');
  const timer = sample.item(timers, 'Timers', 'type');
  const fire = sample.member(timer, timers, 'Timers::fire', 'function');
  sample.refer(fire, task);
  // `impl Tasks { fn spawn(&mut self, timers: &mut Timers) }`, in `timers`.
  const spawn = sample.member(task, timers, 'Tasks::spawn', 'function');
  sample.refer(spawn, timer);
  assert.deepEqual(keys(sample), []);
  // The same, in `tasks`.
  const spawnInTasks = sample.member(task, tasks, 'Tasks::spawn', 'function');
  sample.refer(spawnInTasks, timer);
  assert.deepEqual(keys(sample), ['p::tasks,p::timers']);
});
