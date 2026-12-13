// The analysis, on what a producer writes of a small workspace.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_ORACLE, workspace } from '../../test/support/oracle-ir.ts';
import { analyze } from './analyze.ts';

test('accessor signatures determine whether fields are lent or copied', { skip: NO_ORACLE }, async () => {
  const program = analyze(
    await workspace([
      ['Cargo.toml', '[package]\nname = "p"\nversion = "0.1.0"\n'],
      [
        'src/lib.rs',
        `
struct Part;
struct State { count: Mutex<u32>, items: Vec<Part>, label: String }
impl State {
    fn with_count(mut self, count: u32) -> Self { self.count = Mutex::new(count); self }
    fn replace_count(mut self, count: u32) -> Self { self.count.replace(count); self }
    fn count(&self) -> u32 { *self.count.lock().unwrap() }
    fn lock_count(&self) -> MutexGuard<'_, u32> { self.count.lock().unwrap() }
    fn items(&self) -> &[Part] { self.items.as_slice() }
    fn set_items(&mut self, items: Vec<Part>) { self.items = items; }
    fn label(&self) -> &str { self.label.as_str() }
    fn size(&self) -> usize { self.items }
}
`,
      ],
    ]),
  );
  const find = (name: string) => {
    const item = program.items.findIndex((item) => item.kind === 'function' && item.name === `State::${name}`);
    return item < 0 ? undefined : program.wrappers.get(item);
  };
  const check = (name: string, held: string, copiedOut: boolean, reads: boolean) => {
    const wrapper = find(name);
    assert.ok(wrapper?.kind === 'accessor', `${name} is an accessor`);
    const [matching, empty] = copiedOut ? [wrapper.copied, wrapper.lent] : [wrapper.lent, wrapper.copied];
    assert.deepEqual(empty, [], name);
    assert.equal(matching.length, 1, `${name} accesses one field`);
    assert.equal(program.items[matching[0]!]!.name, `State::${held}`);
    assert.equal(wrapper.toRead, reads, name);
  };
  check('replace_count', 'count', true, false);
  check('count', 'count', true, true);
  check('lock_count', 'count', false, false);
  check('items', 'items', false, true);
  check('set_items', 'items', false, false);
  check('label', 'label', true, true);
  assert.equal(find('with_count'), undefined, 'a constructor call computes');
  assert.equal(find('size'), undefined, 'the signature never writes the field type');
});
