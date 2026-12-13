import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AllowList } from './allow.ts';
import type { Diagnostic } from '../lint/diagnostic.ts';

function tangle(key: string): Diagnostic {
  return { lint: 'tangle', key, message: '', location: undefined, notes: [], picture: { kind: 'circle', steps: [], rest: undefined } };
}

function parsed(text: string): AllowList {
  const allow = AllowList.parse(text);
  assert.ok(allow instanceof AllowList, `invalid at line ${allow}`);
  return allow;
}

test('shrinking an allowed tangle stays allowed', () => {
  const allow = parsed('tangle a::X,a::Y,b::Z\n');
  assert.ok(allow.isAllowed(tangle('a::X,b::Z')));
  assert.ok(!allow.isAllowed(tangle('a::W,a::X,a::Y,b::Z')));
  assert.equal(allow.fixedCount([tangle('a::X,a::Y')], []), 0);
  assert.equal(allow.fixedCount([], []), 1);
  assert.equal(allow.fixedCount([], ['tangle']), 0);
});

test('shrinking an allowed module cycle stays allowed', () => {
  const cycle = (key: string): Diagnostic => ({ ...tangle(key), lint: 'module-cycle' });
  const allow = parsed('module-cycle a::x,a::y,a::z\n');
  assert.ok(allow.isAllowed(cycle('a::x,a::z')));
  assert.ok(!allow.isAllowed(cycle('a::w,a::x')));
  assert.ok(!allow.isAllowed(tangle('a::x,a::z')));
});

test('a comma inside a member’s name splits nothing', () => {
  const allow = parsed('tangle a::<(A, B) as T>::run,a::X,a::Y\n');
  assert.ok(allow.isAllowed(tangle('a::<(A, B) as T>::run,a::Y')));
  assert.ok(!allow.isAllowed(tangle('a::<(A, C) as T>::run,a::Y')));
  assert.ok(!allow.isAllowed(tangle('a::Y,a::Z')));
});

test('a removed lint is an invalid entry', () => {
  assert.equal(AllowList.parse('field-leak a::T::x\nchatty-seam a -> b\n'), 2);
});
