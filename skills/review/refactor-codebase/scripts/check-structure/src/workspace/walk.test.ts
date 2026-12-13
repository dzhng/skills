import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { walk } from './walk.ts';

function write(root: string, path: string, text = ''): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function relative(root: string, paths: string[]): string[] {
  return paths.map((path) => (path === root ? '.' : path.slice(root.length + 1)));
}

test('the walk leaves out what a git user leaves out, in path order', () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'check-structure-walk-')));
  try {
    const home = join(scratch, 'home');
    write(home, '.config/git/ignore', '*.global\n');
    const repo = join(scratch, 'repo');
    mkdirSync(join(repo, '.git/info'), { recursive: true });
    write(repo, '.git/info/exclude', 'excluded.txt\n');
    write(repo, '.gitignore', '*.log\n!keep.log\nbuild/\n/anchored.txt\n');
    write(repo, '.ignore', 'ignored-by-dot-ignore\n');
    write(repo, '.hidden/file.ts');
    write(repo, '.github/workflow.yml');
    write(repo, 'a.log');
    write(repo, 'keep.log');
    write(repo, 'build/out.js');
    write(repo, 'anchored.txt');
    write(repo, 'src/anchored.txt');
    write(repo, 'src/z.ts');
    write(repo, 'src/a-b.ts');
    write(repo, 'src/a/b.ts');
    write(repo, 'src/.gitignore', 'local.ts\n');
    write(repo, 'src/local.ts');
    write(repo, 'excluded.txt');
    write(repo, 'ignored-by-dot-ignore');
    write(repo, 'x.global');
    // Outside a repository `.gitignore` is not read, but `.ignore` is.
    const plain = join(scratch, 'plain');
    write(plain, '.gitignore', '*.log\n');
    write(plain, '.ignore', 'skipped.ts\n');
    write(plain, 'a.log');
    write(plain, 'skipped.ts');

    const env = { HOME: home };
    const walked = (root: string, maxDepth?: number) =>
      relative(
        root,
        walk(root, { env, cwd: root, ...(maxDepth !== undefined && { maxDepth }) }).map((entry) => entry.path),
      );
    assert.deepEqual(walked(repo), [
      '.',
      'keep.log',
      'src',
      'src/a',
      'src/a/b.ts',
      'src/a-b.ts',
      'src/anchored.txt',
      'src/z.ts',
    ]);
    assert.deepEqual(walked(repo, 1), ['.', 'keep.log', 'src']);
    assert.deepEqual(walked(plain), ['.', 'a.log']);
    // A directory below the repository's root is walked with the ignore files
    // above it.
    assert.deepEqual(walked(join(repo, 'src')), ['.', 'a', 'a/b.ts', 'a-b.ts', 'anchored.txt', 'z.ts']);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('a worktree reads its common directory\'s excludes, its pointers ended by CRLF', () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'check-structure-walk-')));
  try {
    const main = join(scratch, 'main');
    write(main, '.git/info/exclude', 'excluded.txt\n');
    write(main, '.git/worktrees/wt/commondir', '../..\r\n');
    const worktree = join(scratch, 'wt');
    write(worktree, '.git', `gitdir: ${main}/.git/worktrees/wt\r\n`);
    write(worktree, 'excluded.txt');
    write(worktree, 'kept.txt');
    const walked = walk(worktree, { env: { HOME: join(scratch, 'home') }, cwd: worktree }).map((entry) => entry.path);
    assert.deepEqual(relative(worktree, walked), ['.', 'kept.txt']);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
