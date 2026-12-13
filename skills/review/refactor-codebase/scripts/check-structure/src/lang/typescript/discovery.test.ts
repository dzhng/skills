import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { loadParsers } from '../../parse/grammars.ts';
import { Configuration } from '../../workspace/configuration.ts';
import { WorkspaceLayout } from '../../workspace/layout.ts';
import { TypeScriptFrontend } from './frontend.ts';

const parsers = await loadParsers();

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function inWorkspace(name: string, body: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), `check-structure-ts-${name}-`));
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function discover(root: string): WorkspaceLayout {
  const layout = new WorkspaceLayout(root);
  new TypeScriptFrontend(parsers).discover(root, new Configuration(), layout);
  return layout;
}

function paths(layout: WorkspaceLayout): string[] {
  return layout.files.map((file) => file.relPath);
}

function display(layout: WorkspaceLayout, path: string): string {
  const module = layout.fileToModule.get(path);
  assert.ok(module !== undefined, `no module for \`${path}\``);
  return layout.tree.display(module);
}

function packageNames(layout: WorkspaceLayout): string[] {
  return layout.tree
    .ids()
    .filter((id) => layout.tree.node(id).kind === 'package')
    .map((id) => layout.tree.node(id).name);
}

test('a single package yields barrels, tests and nested modules', () => {
  inWorkspace('disc', (root) => {
    write(root, 'package.json', '{"name":"app"}');
    write(root, 'src/index.ts', 'export const a = 1;');
    write(root, 'src/queue/index.ts', 'export const b = 2;');
    write(root, 'src/queue/ring.ts', 'export const c = 3;');
    write(root, 'src/queue.test.ts', 'export const d = 4;');
    write(root, 'src/__tests__/helper.ts', 'export const e = 5;');
    write(root, 'src/main.spec.tsx', 'export const f = 6;');
    write(root, 'tests/e2e.ts', 'export const g = 7;');
    write(root, 'src/types.d.ts', 'declare const h: number;');
    write(root, 'node_modules/dep/index.js', 'module.exports = 1;');
    write(root, 'dist/bundle.js', 'export default 1;');
    write(root, 'README.md', '# app');

    const layout = discover(root);
    assert.deepEqual(paths(layout), [
      'src/__tests__/helper.ts',
      'src/index.ts',
      'src/main.spec.tsx',
      'src/queue.test.ts',
      'src/queue/index.ts',
      'src/queue/ring.ts',
      'tests/e2e.ts',
    ]);
    assert.equal(display(layout, 'src/index.ts'), 'app/src', 'a barrel belongs to its directory');
    assert.equal(display(layout, 'src/queue/index.ts'), 'app/src/queue');
    assert.equal(display(layout, 'src/queue/ring.ts'), 'app/src/queue/ring');
    assert.equal(display(layout, 'src/queue.test.ts'), 'app/src/queue.test');
    assert.equal(display(layout, 'src/__tests__/helper.ts'), 'app/src/__tests__/helper');
    assert.equal(display(layout, 'tests/e2e.ts'), 'app/tests/e2e');

    const testOf = (path: string) => layout.files.find((file) => file.relPath === path)!.isTest;
    assert.ok(testOf('src/queue.test.ts'));
    assert.ok(testOf('src/main.spec.tsx'));
    assert.ok(testOf('src/__tests__/helper.ts'));
    assert.ok(testOf('tests/e2e.ts'));
    assert.ok(!testOf('src/index.ts'));
    assert.ok(!testOf('src/queue/ring.ts'));

    assert.deepEqual(packageNames(layout), ['app']);
    const pkg = layout.packageNames.get('app')!;
    assert.equal(layout.tree.node(pkg).kind, 'package');
    assert.equal(layout.tree.node(pkg).language, 'typescript');
    assert.equal(layout.tree.parent(pkg), layout.tree.root());
    assert.ok(layout.files.every((file) => file.language === 'typescript'));
  });
});

test('npm workspaces create one package per member', () => {
  inWorkspace('disc', (root) => {
    write(root, 'package.json', '{"name":"monorepo","private":true,"workspaces":["packages/*"]}');
    write(root, 'packages/a/package.json', '{"name":"@app/a"}');
    write(root, 'packages/a/src/index.ts', 'export const a = 1;');
    write(root, 'packages/a/src/deep/leaf.ts', 'export const b = 2;');
    write(root, 'packages/a/test/unit.ts', 'export const c = 3;');
    write(root, 'packages/b/package.json', '{"name":"@app/b"}');
    write(root, 'packages/b/src/main.ts', 'export const d = 4;');
    write(root, 'packages/not-a-package/README.md', 'ignored');
    write(root, 'src/root.ts', 'export const e = 5;');

    const layout = discover(root);
    assert.deepEqual(packageNames(layout), ['@app/a', '@app/b']);
    assert.deepEqual(paths(layout), [
      'packages/a/src/deep/leaf.ts',
      'packages/a/src/index.ts',
      'packages/a/test/unit.ts',
      'packages/b/src/main.ts',
    ]);
    assert.equal(display(layout, 'packages/a/src/index.ts'), '@app/a/src');
    assert.equal(display(layout, 'packages/a/src/deep/leaf.ts'), '@app/a/src/deep/leaf');
    assert.equal(display(layout, 'packages/b/src/main.ts'), '@app/b/src/main');
    assert.equal(layout.tree.parent(layout.packageNames.get('@app/a')!), layout.tree.root());
    assert.ok(!layout.packageNames.has('monorepo'), 'the workspace root is no package');
    assert.ok(layout.files.find((file) => file.relPath === 'packages/a/test/unit.ts')!.isTest);
  });
});

test('workspace objects and pnpm yaml are supported', () => {
  inWorkspace('disc', (root) => {
    write(root, 'package.json', '{"name":"monorepo","workspaces":{"packages":["libs/*"]}}');
    write(root, 'libs/core/package.json', '{"name":"core"}');
    write(root, 'libs/core/src/index.ts', 'export const a = 1;');

    const layout = discover(root);
    assert.deepEqual(packageNames(layout), ['core']);
    assert.deepEqual(paths(layout), ['libs/core/src/index.ts']);
  });
  inWorkspace('disc', (root) => {
    write(root, 'package.json', '{"name":"monorepo"}');
    write(root, 'pnpm-workspace.yaml', 'packages:\n  - \'apps/*\'\n  - "tools/*"\n');
    write(root, 'apps/web/package.json', '{"name":"web"}');
    write(root, 'apps/web/src/app.tsx', 'export const a = 1;');
    write(root, 'tools/cli/package.json', '{"name":"cli"}');
    write(root, 'tools/cli/src/main.ts', 'export const b = 2;');

    const layout = discover(root);
    assert.deepEqual(packageNames(layout), ['web', 'cli'], 'packages follow directory order');
    assert.deepEqual(paths(layout), ['apps/web/src/app.tsx', 'tools/cli/src/main.ts']);
  });
});

test('extension and ignore rules select only source files', () => {
  inWorkspace('disc', (root) => {
    write(root, 'package.json', '{"name":"app"}');
    for (const name of ['a.ts', 'b.tsx', 'c.mts', 'd.cts', 'e.js', 'f.jsx', 'g.mjs', 'h.cjs', 'i.d.ts', 'j.d.mts', 'k.d.cts', 'l.json', 'm.md']) {
      write(root, name, 'export const x = 1;');
    }
    write(root, 'coverage/report.ts', 'export const x = 1;');
    write(root, 'out/generated.ts', 'export const x = 1;');
    write(root, '.next/page.tsx', 'export const x = 1;');

    const layout = discover(root);
    assert.deepEqual(paths(layout), ['a.ts', 'b.tsx', 'c.mts', 'd.cts', 'e.js', 'f.jsx', 'g.mjs', 'h.cjs']);
  });
});

test('package name falls back to the directory name', () => {
  inWorkspace('disc', (root) => {
    write(root, 'package.json', '{"private":true}');
    write(root, 'main.ts', 'export const a = 1;');

    const layout = discover(root);
    const expected = basename(root);
    assert.deepEqual(packageNames(layout), [expected]);
    assert.equal(display(layout, 'main.ts'), `${expected}/main`);
  });
});

test('detect recognizes JavaScript and TypeScript projects', () => {
  const frontend = new TypeScriptFrontend(parsers);
  inWorkspace('disc', (root) => {
    assert.ok(!frontend.detect(root));
    write(root, 'tsconfig.json', '{}');
    assert.ok(frontend.detect(root));
  });
  inWorkspace('disc', (root) => {
    write(root, 'jsconfig.json', '{}');
    assert.ok(frontend.detect(root));
  });
  inWorkspace('disc', (root) => {
    write(root, 'package.json', '{}');
    assert.ok(frontend.detect(root));
  });
  inWorkspace('detect-pnpm', (root) => {
    write(root, 'pnpm-workspace.yaml', "packages:\n  - 'apps/*'\n");
    assert.ok(frontend.detect(root));
  });
});

test('negated workspace patterns exclude matching packages', () => {
  inWorkspace('negated', (root) => {
    write(root, 'package.json', '{"name":"mono","private":true,"workspaces":["packages/*","!packages/legacy"]}');
    write(root, 'packages/core/package.json', '{"name":"core"}');
    write(root, 'packages/core/src/index.ts', 'export const a = 1;');
    write(root, 'packages/legacy/package.json', '{"name":"legacy"}');
    write(root, 'packages/legacy/src/index.ts', 'export const b = 2;');

    const layout = discover(root);
    assert.deepEqual(packageNames(layout), ['core']);
    assert.deepEqual(paths(layout), ['packages/core/src/index.ts']);
  });
});
