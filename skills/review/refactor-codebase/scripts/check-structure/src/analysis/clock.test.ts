import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type IrNode, namedNode, newNode, withChildren } from '../ir/model.ts';
import { writtenZero } from './clock.ts';

const lit = (text: string): IrNode => namedNode('lit', 1, text);
const call = (callee: string, arg: IrNode): IrNode => withChildren(newNode('call', 1), [namedNode('name', 1, callee), arg]);

test('a wait of zero is written as a zero or a call of one', () => {
  const zeros = [
    lit('0'),
    lit('0.0'),
    lit('0u64'),
    lit('0_000'),
    lit('.0'),
    namedNode('name', 1, 'Duration::ZERO'),
    namedNode('name', 1, 'std::time::Duration::ZERO'),
    namedNode('name', 1, '.zero'),
    withChildren(namedNode('field', 1, 'ZERO'), [namedNode('name', 1, 'Duration')]),
    withChildren(namedNode('field', 1, 'zero'), [namedNode('name', 1, 'Duration')]),
    call('Duration::from_millis', lit('0')),
    call('Duration::from_secs_f64', lit('0.0')),
    call('.seconds', lit('0')),
  ];
  for (const zero of zeros) assert.ok(writtenZero(zero), JSON.stringify(zero));
  const more = [
    lit('10'),
    lit('0.5'),
    lit('1e-3'),
    namedNode('local', 1, 'period'),
    call('Duration::from_millis', lit('10')),
    withChildren(namedNode('op', 1, '*'), [lit('10'), namedNode('field', 1, 'Millisecond')]),
    newNode('closure', 1),
    namedNode('name', 1, 'done'),
  ];
  for (const other of more) assert.ok(!writtenZero(other), JSON.stringify(other));
});
