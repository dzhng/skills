import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { createResolver } from './resolve.ts';

const roots: string[] = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** A workspace of `files` in a new directory, its real path. */
function workspace(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'check-structure-ts-resolver-')));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test('cases outside the resolver name nothing, rather than a guess', () => {
  const cases: { name: string; files: Record<string, string>; from: string; specifier: (root: string) => string }[] = [
    {
      name: 'a file URL',
      files: { 'src/a.ts': '', 'src/b.ts': '' },
      from: 'src/a.ts',
      specifier: (root) => `file://${root}/src/b.ts`,
    },
    {
      name: 'a tsconfig extending a subpath import, for every file it owns',
      files: {
        'package.json': '{"imports":{"#config":"./base.json"}}',
        'base.json': '{}',
        'tsconfig.json': '{"extends":"#config"}',
        'src/a.ts': '',
        'src/b.ts': '',
      },
      from: 'src/a.ts',
      specifier: () => './b',
    },
    {
      name: 'a tsconfig written as an array',
      files: { 'tsconfig.json': '[]', 'src/a.ts': '', 'src/b.ts': '' },
      from: 'src/a.ts',
      specifier: () => './b',
    },
  ];
  for (const kase of cases) {
    const root = workspace(kase.files);
    assert.equal(createResolver()(join(root, kase.from), kase.specifier(root)), undefined, kase.name);
  }
});

test('a workspace package linked into node_modules resolves through its exports to its real file', () => {
  const root = workspace({
    'packages/lib/package.json': '{"name":"@m/lib","exports":{".":{"types":"./src/index.ts"},"./deep/*.js":"./src/deep/*.ts"}}',
    'packages/lib/src/index.ts': '',
    'packages/lib/src/deep/leaf.ts': '',
    'packages/app/src/main.ts': '',
  });
  mkdirSync(join(root, 'node_modules/@m'), { recursive: true });
  symlinkSync('../../packages/lib', join(root, 'node_modules/@m/lib'));
  const resolve = createResolver();
  const from = join(root, 'packages/app/src/main.ts');
  assert.equal(resolve(from, '@m/lib'), join(root, 'packages/lib/src/index.ts'));
  assert.equal(resolve(from, '@m/lib/deep/leaf.js'), join(root, 'packages/lib/src/deep/leaf.ts'));
  assert.equal(resolve(from, '@m/lib/src/index'), undefined, 'a path the exports do not list');
});

test('tsconfig extends, comments and trailing commas, and ownership decide the paths a file resolves with', () => {
  const root = workspace({
    'node_modules/@base/tsconfig/package.json': '{"name":"@base/tsconfig"}',
    'node_modules/@base/tsconfig/tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
    'app/tsconfig.json': '// the app\n{"extends":"@base/tsconfig","compilerOptions":{"baseUrl":".",},"include":["src"]}',
    'app/src/main.ts': '',
    'app/src/util.ts': '',
    'app/scripts/build.ts': '',
  });
  const resolve = createResolver();
  assert.equal(resolve(join(root, 'app/src/main.ts'), 'src/util'), join(root, 'app/src/util.ts'), 'baseUrl');
  assert.equal(resolve(join(root, 'app/src/main.ts'), '@/util'), join(root, 'app/src/util.ts'), 'paths, from the base, under baseUrl');
  assert.equal(resolve(join(root, 'app/scripts/build.ts'), 'src/util'), undefined, 'a file the tsconfig does not include');
});

test('a solution tsconfig resolves each file with the project that references it', () => {
  const root = workspace({
    'tsconfig.json': '{"files":[],"include":[],"references":[{"path":"./web"}]}',
    'web/tsconfig.json': '{"compilerOptions":{"paths":{"~/*":["./src/*"]}},"include":["src"]}',
    'web/src/main.ts': '',
    'web/src/view.ts': '',
  });
  assert.equal(createResolver()(join(root, 'web/src/main.ts'), '~/view'), join(root, 'web/src/view.ts'));
});
