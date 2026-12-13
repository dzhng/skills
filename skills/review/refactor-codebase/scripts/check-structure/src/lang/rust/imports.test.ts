import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Import, ImportKind } from '../../lower/lowered.ts';
import type { NodeId } from '../../model/tree.ts';
import { type DiscoveredFile, type ResolvedImport, WorkspaceLayout } from '../../workspace/layout.ts';
import { bindImport } from './imports.ts';

type Fixture = {
  layout: WorkspaceLayout;
  file: DiscoveredFile;
  app: NodeId;
  cli: NodeId;
  part: NodeId;
  lib: NodeId;
  queue: NodeId;
};

function fixture(): Fixture {
  const layout = new WorkspaceLayout('');
  const app = layout.tree.child(layout.tree.root(), 'package', 'app');
  const cli = layout.tree.child(app, 'module', 'cli');
  const part = layout.tree.child(cli, 'module', 'part');
  const lib = layout.tree.child(layout.tree.root(), 'package', 'lib');
  const queue = layout.tree.child(lib, 'module', 'queue');
  layout.packageNames.set('app', app);
  layout.packageNames.set('lib', lib);
  const file: DiscoveredFile = {
    absPath: '/w/app/src/main.rs',
    relPath: 'app/src/main.rs',
    moduleId: app,
    packageId: app,
    language: 'rust',
    isTest: false,
  };
  return { layout, file, app, cli, part, lib, queue };
}

function import_(kind: ImportKind, path: string[]): Import {
  return { scope: 'file', path, kind, specifier: undefined, reexport: false };
}

function resolve(fixture: Fixture, fromModule: NodeId, written: Import): ResolvedImport | undefined {
  return bindImport(fixture.layout, fixture.file, fromModule, written);
}

const named = (name: string, alias?: string): ImportKind => ({ kind: 'named', name, alias });
const namespace = (alias: string): ImportKind => ({ kind: 'namespace', alias });

function module(found: NodeId, itemName?: string, isGlob = false): ResolvedImport {
  return { module: found, itemName, isDefault: false, isGlob };
}

test('crate paths resolve through modules to their items', () => {
  const f = fixture();
  assert.deepEqual(resolve(f, f.app, import_(named('Args'), ['crate', 'cli', 'Args'])), module(f.cli, 'Args'));
  assert.deepEqual(resolve(f, f.app, import_(namespace('cli'), ['crate', 'cli'])), module(f.cli));
  assert.deepEqual(resolve(f, f.app, import_({ kind: 'glob' }, ['crate', 'cli'])), module(f.cli, undefined, true));
});

test('self and super resolve from the module that writes them', () => {
  const f = fixture();
  assert.deepEqual(resolve(f, f.cli, import_(named('Thing'), ['self', 'part', 'Thing'])), module(f.part, 'Thing'));
  assert.deepEqual(resolve(f, f.part, import_(named('Args'), ['super', 'Args'])), module(f.cli, 'Args'));
  assert.deepEqual(resolve(f, f.part, import_(namespace('cli'), ['super', 'super', 'cli'])), module(f.cli));
});

test('a sibling crate is found by its package name', () => {
  const f = fixture();
  assert.deepEqual(resolve(f, f.app, import_(named('Vault'), ['lib', 'Vault'])), module(f.lib, 'Vault'));
  assert.deepEqual(resolve(f, f.app, import_(namespace('queue'), ['lib', 'queue'])), module(f.queue));
});

test('a relative child module resolves from the module that writes it', () => {
  const f = fixture();
  assert.deepEqual(resolve(f, f.cli, import_(named('Thing'), ['part', 'Thing'])), module(f.part, 'Thing'));
});

test('a namespace import of an item names it when the path is not a module', () => {
  const f = fixture();
  assert.deepEqual(resolve(f, f.app, import_(namespace('Kind'), ['crate', 'cli', 'Kind'])), module(f.cli, 'Kind'));
});

test('an aliased module import resolves to the module itself', () => {
  const f = fixture();
  assert.deepEqual(resolve(f, f.app, import_(named('cli', 'command'), ['crate', 'cli'])), module(f.cli));
});

test('unknown and non-Rust imports resolve to nothing', () => {
  const f = fixture();
  assert.equal(resolve(f, f.app, import_(named('X'), ['crate', 'missing', 'X'])), undefined);
  assert.equal(resolve(f, f.app, import_(named('Serde'), ['serde', 'Serialize'])), undefined);
});

test('crate alone is the package root', () => {
  const f = fixture();
  assert.deepEqual(resolve(f, f.cli, import_(namespace('crate'), ['crate'])), module(f.app));
});
