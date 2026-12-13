import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { Import } from '../../lower/lowered.ts';
import { Configuration } from '../../workspace/configuration.ts';
import { WorkspaceLayout } from '../../workspace/layout.ts';
import { TypeScriptFrontend } from './frontend.ts';

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

// Upstream's test of this name goes on to lower and bind the workspace into a
// model: `Queue.push` forwards to `Ring.push`, `Queue.headValue` copies a
// field, and `queue.push(item)` in `app.ts` reaches `Queue.push`. That half
// needs TypeScript lowering, so it lands with slice 11; this half checks what
// discovery and resolution give the model.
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

    const frontend = new TypeScriptFrontend();
    const layout = new WorkspaceLayout(root);
    frontend.discover(root, new Configuration(), layout);
    assert.equal(layout.files.length, 3);

    const bound = (from: string, specifier: string, name: string) => {
      const file = layout.files.find((each) => each.relPath === from)!;
      const import_: Import = { scope: 'file', path: [specifier], specifier, kind: { kind: 'named', name, alias: undefined }, reexport: false };
      const resolved = frontend.bindImport(layout, file, file.moduleId, import_);
      return resolved && layout.tree.display(resolved.module);
    };
    assert.equal(bound('src/queue.ts', './ring', 'Ring'), 'app/src/ring');
    assert.equal(bound('src/app.ts', './queue', 'Queue'), 'app/src/queue');
    assert.equal(bound('src/app.ts', './ring', 'Item'), 'app/src/ring');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
