import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runIrProbeOn } from '../../test/support/ir-probe.ts';
import { rustLines } from '../util/text.ts';
import { readIr, writeIr } from './jsonl.ts';
import {
  type IrDef,
  type IrNode,
  type IrWorkspace,
  VERSION,
  formed,
  namedNode,
  newDef,
  newFile,
  newNode,
  newType,
  shared,
  withChildren,
} from './model.ts';
import { printIr } from './print.ts';
import { validateIr } from './validate.ts';

/** The first example of the IR's specification: `RunQueue` and its `full`. */
function runQueue(): IrWorkspace {
  const ring = 'q::ring';
  const pkg = newDef('q', 'package', 'q');
  pkg.language = 'rust';
  const module = newDef(ring, 'module', 'ring');
  module.inside = 'q';
  const queue = newDef('q::ring::RunQueue', 'type', 'RunQueue');
  queue.inside = ring;
  queue.exported = true;
  const fields = ['items', 'head', 'limit'].map((name) => {
    const field = newDef(`q::ring::RunQueue::${name}`, 'field', `RunQueue::${name}`);
    field.inside = ring;
    field.of = 'q::ring::RunQueue';
    field.ty = newType('usize', 2);
    return field;
  });
  const field = (name: string): IrNode => {
    const node = withChildren(namedNode('field', 9, name), [namedNode('local', 9, 'self')]);
    node.symbol = `q::ring::RunQueue::${name}`;
    return node;
  };
  const full = newDef('q::ring::RunQueue::full', 'function', 'RunQueue::full');
  full.inside = ring;
  full.of = 'q::ring::RunQueue';
  full.file = 'src/ring.rs';
  full.line = 8;
  const self = formed(newType('&', 8), 'reference');
  self.args = [newType('Self', 8)];
  full.params.push({ name: 'self', ty: self, receiver: true, passing: 'shared_borrow', default: undefined });
  full.body = withChildren(newNode('block', 8), [
    withChildren(namedNode('op', 9, '>='), [
      withChildren(namedNode('op', 9, '-'), [
        withChildren(newNode('call', 9), [withChildren(namedNode('field', 9, 'len'), [field('items')])]),
        field('head'),
      ]),
      field('limit'),
    ]),
  ]);
  const defs: IrDef[] = [pkg, module, queue, ...fields, full];
  return { version: VERSION, producer: 'hand', files: [newFile('src/ring.rs', 11, ring)], defs };
}

test('a workspace written to a file reads back the same', () => {
  const workspace = runQueue();
  const text = writeIr(workspace);
  assert.deepEqual(readIr(text), workspace);
  assert.equal(rustLines(text).length, 1 + 1 + 7, text);
});

test('a type query and its qualifier read back', () => {
  const workspace = runQueue();
  const base = namedNode('name', 2, 'source');
  base.qualifier = 'namespace';
  const ty = shared(newType('typeof', 2), 'object');
  ty.query = withChildren(namedNode('field', 2, 'queue'), [base]);
  workspace.defs[3]!.ty = ty;
  assert.deepEqual(readIr(writeIr(workspace)), workspace);
});

test('code nested deeper than JSON readers allow reads back', () => {
  const workspace = runQueue();
  let body = newNode('lit', 1);
  for (let i = 0; i < 1000; i++) body = withChildren(newNode('branch', 1), [body]);
  workspace.files[0]!.body = body;
  // Comparing the trees recurses past the test runner's stack; the text
  // written holds every field, so comparing it compares them.
  const text = writeIr(workspace);
  const back = readIr(text);
  assert.equal(writeIr(back), text);
  let levels = 0;
  for (let node = back.files[0]!.body; node?.kind === 'branch'; node = node.children[0]) levels++;
  assert.equal(levels, 1000);
});

test('code nested past what a reader follows is an error', () => {
  const deep = (levels: number) =>
    `{"version":0}\n{"def":{"symbol":"f","kind":"function","body":${'{"kind":"op","line":1,"children":['.repeat(levels)}{"kind":"lit","line":1}${']}'.repeat(levels)}}}\n`;
  // What is read back is as deep as the text, so it is read on the worker's stack.
  const shallow = runIrProbeOn('read', deep(4_000));
  assert.equal(shallow.status, 0, shallow.stderr);
  assert.match(shallow.stdout, / 1 defs\n$/);
  const error = runIrProbeOn('read', deep(5_000));
  assert.equal(error.status, 1);
  assert.ok(error.stderr.includes('line 2: nested 10003 deep'), error.stderr);
  // A bracket in a string nests nothing.
  const text = `{"version":0}\n{"def":{"symbol":"${'[{\\"'.repeat(9_000)}","kind":"type"}}\n`;
  assert.equal(readIr(text).defs.length, 1);
});

test('a line holds one value', () => {
  assert.throws(() => readIr('{"version":0}\n{"def":{"symbol":"x","kind":"type"}} {}'));
});

test('a kind a reader does not know is other', () => {
  const text =
    '{"version":0}\n{"file":{"path":"a","module":"m","body":{"kind":"future_node","line":3,"children":[{"kind":"local","line":3,"name":"x"}]}}}\n';
  const workspace = readIr(text);
  const body = workspace.files[0]!.body!;
  assert.equal(body.kind, 'other');
  assert.equal(body.children[0]!.kind, 'local');
  assert.throws(() => readIr('{"version":0}\n{"def":{"symbol":"x","kind":"spaceship"}}'));
  assert.throws(() => readIr(''));
});

test('a removed node kind reads as other and keeps its children', () => {
  const text = `{"version":0}
{"file":{"path":"a.py","module":"m","body":{"kind":"lookup","line":3,"children":[{"kind":"local","line":3,"name":"x"},{"kind":"lit","line":3,"name":"0"}]}}}
`;
  const workspace = readIr(text);
  const body = workspace.files[0]!.body!;
  assert.equal(body.kind, 'other');
  assert.equal(body.children.length, 2);
  assert.equal(body.children[0]!.name, 'x');
  assert.equal(body.children[1]!.name, '0');
});

test('a well-formed workspace has no problems and a broken one says what is wrong', () => {
  const workspace = runQueue();
  assert.deepEqual(validateIr(workspace), []);
  workspace.defs[3]!.of = 'q::ring::Missing';
  workspace.defs[4]!.inside = undefined;
  workspace.files[0]!.module = 'q::ring::RunQueue';
  const lonely = newNode('field', 4);
  lonely.name = 'x';
  workspace.defs[2]!.body = lonely;
  const problems = validateIr(workspace);
  assert.equal(problems.length, 4, problems.join('\n'));
  assert.ok(problems.some((problem) => problem.includes('q::ring::Missing')));
});

test('the notation shows each node under what holds it', () => {
  const printed = printIr(runQueue());
  const full = printed.split('def q::ring::RunQueue::full')[1];
  assert.equal(
    full,
    `  function  name=RunQueue::full  in=q::ring  of=q::ring::RunQueue  at=src/ring.rs:8
  param self: &<Self>  receiver
  block  @8
    op >=  @9
      op -  @9
        call  @9
          field len  @9
            field items → q::ring::RunQueue::items  @9
              local self  @9
        field head → q::ring::RunQueue::head  @9
          local self  @9
      field limit → q::ring::RunQueue::limit  @9
        local self  @9
`,
  );
});
