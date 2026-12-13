import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import type { Import, ImportKind } from '../../lower/lowered.ts';
import { loadParsers } from '../../parse/grammars.ts';
import { Configuration } from '../../workspace/configuration.ts';
import { type ResolvedImport, WorkspaceLayout } from '../../workspace/layout.ts';
import { TypeScriptFrontend } from './frontend.ts';

const parsers = await loadParsers();

const roots: string[] = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

class Fixture {
  readonly frontend = new TypeScriptFrontend(parsers);
  readonly layout: WorkspaceLayout;

  constructor(files: [string, string][]) {
    const root = mkdtempSync(join(tmpdir(), 'check-structure-ts-resolve-'));
    roots.push(root);
    write(root, 'package.json', '{"name":"app"}');
    for (const [path, text] of files) write(root, path, text);
    this.layout = new WorkspaceLayout(root);
    this.frontend.discover(root, new Configuration(), this.layout);
  }

  resolve(from: string, specifier: string, kind: ImportKind): ResolvedImport | undefined {
    const file = this.layout.files.find((each) => each.relPath === from);
    assert.ok(file, `no discovered file \`${from}\``);
    const import_: Import = { scope: 'file', path: specifier.split('/'), specifier, kind, reexport: false };
    return this.frontend.bindImport(this.layout, file, file.moduleId, import_);
  }

  display(resolved: ResolvedImport): string {
    return this.layout.tree.display(resolved.module);
  }
}

function named(name: string): ImportKind {
  return { kind: 'named', name, alias: undefined };
}

test('relative specifiers resolve to their files', () => {
  const fixture = new Fixture([
    ['src/app.ts', "import { Ring } from './queue/ring';"],
    ['src/queue/ring.ts', 'export class Ring {}'],
    ['src/queue/index.ts', 'export class Queue {}'],
  ]);
  const resolved = fixture.resolve('src/app.ts', './queue/ring', named('Ring'));
  assert.ok(resolved, 'ring resolves');
  assert.equal(fixture.display(resolved), 'app/src/queue/ring');
  assert.equal(resolved.itemName, 'Ring');
  assert.equal(resolved.isDefault, false);
  assert.equal(resolved.isGlob, false);
});

test('a directory specifier resolves through its index barrel', () => {
  const fixture = new Fixture([
    ['src/app.ts', "import { Queue } from './queue';"],
    ['src/queue/index.ts', "export * from './ring';"],
    ['src/queue/ring.ts', 'export class Ring {}'],
  ]);
  const resolved = fixture.resolve('src/app.ts', './queue', named('Queue'));
  assert.ok(resolved, 'the barrel resolves');
  assert.equal(fixture.display(resolved), 'app/src/queue');
});

test('tsconfig paths aliases resolve', () => {
  const fixture = new Fixture([
    ['tsconfig.json', '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}'],
    ['src/app.ts', "import { util } from '@/utils';"],
    ['src/utils.ts', 'export const util = 1;'],
    ['src/queue/ring.ts', 'export class Ring {}'],
  ]);
  const resolved = fixture.resolve('src/app.ts', '@/utils', named('util'));
  assert.ok(resolved, 'the alias resolves');
  assert.equal(fixture.display(resolved), 'app/src/utils');
  const nested = fixture.resolve('src/app.ts', '@/queue/ring', named('Ring'));
  assert.ok(nested, 'nested aliases resolve');
  assert.equal(fixture.display(nested), 'app/src/queue/ring');
});

test('extension aliases let JavaScript specifiers reach TypeScript files', () => {
  const fixture = new Fixture([
    ['src/app.mts', "import { ring } from './ring.js';"],
    ['src/ring.ts', 'export const ring = 1;'],
  ]);
  const resolved = fixture.resolve('src/app.mts', './ring.js', named('ring'));
  assert.ok(resolved, "'.js' resolves to '.ts'");
  assert.equal(fixture.display(resolved), 'app/src/ring');
});

test('every import kind maps onto the resolved shape', () => {
  const fixture = new Fixture([
    ['src/app.ts', "import './setup';"],
    ['src/setup.ts', 'export const ready = 1;'],
  ]);
  const shape = (resolved: ResolvedImport | undefined) =>
    resolved && { itemName: resolved.itemName, isDefault: resolved.isDefault, isGlob: resolved.isGlob };
  assert.deepEqual(shape(fixture.resolve('src/app.ts', './setup', { kind: 'sideEffect' })), {
    itemName: undefined,
    isDefault: false,
    isGlob: false,
  });
  assert.deepEqual(shape(fixture.resolve('src/app.ts', './setup', { kind: 'default', alias: 'setup' })), {
    itemName: undefined,
    isDefault: true,
    isGlob: false,
  });
  assert.deepEqual(shape(fixture.resolve('src/app.ts', './setup', { kind: 'namespace', alias: 'setup' })), {
    itemName: undefined,
    isDefault: false,
    isGlob: false,
  });
  assert.deepEqual(shape(fixture.resolve('src/app.ts', './setup', { kind: 'glob' })), {
    itemName: undefined,
    isDefault: false,
    isGlob: true,
  });
});

test('external, builtin and missing specifiers do not resolve', () => {
  const fixture = new Fixture([
    ['src/app.ts', "import 'react';"],
    ['node_modules/dep/index.js', 'module.exports = 1;'],
    ['node_modules/dep/package.json', '{"name":"dep","main":"index.js"}'],
  ]);
  for (const specifier of ['react', 'dep', 'node:fs', './missing']) {
    assert.equal(fixture.resolve('src/app.ts', specifier, { kind: 'sideEffect' }), undefined, specifier);
  }
});

test('imports without a specifier are not resolved', () => {
  const fixture = new Fixture([['src/app.ts', 'export const a = 1;']]);
  const file = fixture.layout.files[0]!;
  const import_: Import = { scope: 'file', path: [], specifier: undefined, kind: { kind: 'glob' }, reexport: false };
  assert.equal(fixture.frontend.bindImport(fixture.layout, file, file.moduleId, import_), undefined);
});
