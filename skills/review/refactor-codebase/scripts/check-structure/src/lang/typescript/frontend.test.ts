import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { analyze } from '../../analysis/analyze.ts';
import type { Program } from '../../analysis/program.ts';
import { bind } from '../../bind/bind.ts';
import { loadParsers } from '../../parse/grammars.ts';
import { Configuration } from '../../workspace/configuration.ts';
import { WorkspaceLayout } from '../../workspace/layout.ts';
import { TypeScriptFrontend } from './frontend.ts';

const frontend = new TypeScriptFrontend(await loadParsers());

/** What the lints read of the workspace at `root`, read by this frontend
 * alone. */
function programOf(root: string): Program {
  const configuration = new Configuration();
  const layout = new WorkspaceLayout(root);
  frontend.discover(root, configuration, layout);
  const lowered = layout.files.map((file) => frontend.lowerFile(file, readFileSync(file.absPath, 'utf8'), configuration));
  return analyze(bind(layout, lowered, [frontend]));
}

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

test('a TypeScript workspace resolves into a model', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-structure-ts-program-'));
  try {
    write(root, 'package.json', '{"name":"app"}');
    write(root, 'src/ring.ts', '\nexport interface Item {\n  id: number;\n}\n\nexport class Ring {\n  private count: number = 0;\n  push(item: Item): void {\n    this.count = this.count + item.id;\n  }\n}\n');
    write(
      root,
      'src/queue.ts',
      "\nimport { Item, Ring } from './ring';\n\nexport class Queue {\n  private ring: Ring = new Ring();\n  private head: number = 0;\n\n  get headValue(): number {\n    return this.head;\n  }\n\n  push(item: Item): void {\n    this.ring.push(item);\n  }\n}\n",
    );
    write(root, 'src/app.ts', "\nimport { Queue } from './queue';\nimport { Item } from './ring';\n\nexport function run(queue: Queue, item: Item): void {\n  queue.push(item);\n}\n");

    const program = programOf(root);
    assert.equal(program.files.length, 3);

    const item = (name: string, kind: string) => {
      const found = program.items.findIndex((each) => each.name === name && each.kind === kind);
      assert.ok(found >= 0, `no \`${name}\` item`);
      return found;
    };
    const member = (name: string, parent: number) => {
      const found = program.items.findIndex((each) => each.name === name && each.parent === parent);
      assert.ok(found >= 0, `no \`${name}\` member`);
      return found;
    };
    const queue = item('Queue', 'type');
    const ring = item('Ring', 'type');
    const push = item('push', 'function');
    const ringPush = program.items.findIndex((each) => each.name === 'push' && each.kind === 'function' && each.parent === ring);
    assert.ok(ringPush >= 0, 'Ring::push');
    assert.equal(program.items[push]!.parent, queue);

    // `this.ring.push(item)` forwards to `Ring::push` on the `ring` field.
    assert.deepEqual(program.wrappers.get(push), { kind: 'forwarder', target: ringPush, fields: [member('Queue::ring', queue)] });

    // The getter hands out a primitive field, so it is an accessor that copies.
    assert.deepEqual(program.wrappers.get(member('headValue', queue)), {
      kind: 'accessor',
      copied: [member('Queue::head', queue)],
      lent: [],
      toRead: false,
    });

    // `queue.push(item)` in app.ts reaches the class through its import.
    assert.ok(
      program.references.some((reference) => reference.item === push && !reference.copies),
      'the call resolves to Queue::push',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
