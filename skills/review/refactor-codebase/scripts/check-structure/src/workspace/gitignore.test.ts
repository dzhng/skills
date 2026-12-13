import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Gitignore, type Match } from './gitignore.ts';

const ROOT = '/repo';

/** Each row: the patterns, the path relative to the root, whether it is a
 * directory, and the match. */
const TABLE: [string[], string, boolean, Match][] = [
  // A pattern without a slash matches a name at any depth.
  [['*.log'], 'debug.log', false, 'ignore'],
  [['*.log'], 'a/b/debug.log', false, 'ignore'],
  [['*.log'], 'debug.txt', false, 'none'],
  // Negation re-includes what an earlier pattern ignores; the last match wins.
  [['*.log', '!keep.log'], 'keep.log', false, 'whitelist'],
  [['*.log', '!keep.log'], 'drop.log', false, 'ignore'],
  [['!keep.log', '*.log'], 'keep.log', false, 'ignore'],
  // A leading slash, or a slash inside, anchors to the root.
  [['/build'], 'build', true, 'ignore'],
  [['/build'], 'src/build', true, 'none'],
  [['doc/frotz'], 'doc/frotz', false, 'ignore'],
  [['doc/frotz'], 'a/doc/frotz', false, 'none'],
  // A trailing slash matches directories only.
  [['out/'], 'out', true, 'ignore'],
  [['out/'], 'out', false, 'none'],
  [['out/'], 'src/out', true, 'ignore'],
  // `**` crosses directories; `*` does not.
  [['**/cache'], 'a/b/cache', true, 'ignore'],
  [['a/**/z'], 'a/z', false, 'ignore'],
  [['a/**/z'], 'a/b/c/z', false, 'ignore'],
  [['a/*/z'], 'a/b/c/z', false, 'none'],
  [['logs/**'], 'logs/x/y', false, 'ignore'],
  // Comments and blank lines are no patterns; an escaped `#` is.
  [['# note', '', '\\#hash'], '#hash', false, 'ignore'],
  [['# note'], 'note', false, 'none'],
  // Only trailing spaces are trimmed, unless escaped: a tab is part of the
  // pattern, and a line of spaces is blank but a line of tabs is not.
  [['a   '], 'a', false, 'ignore'],
  [['a\\ '], 'a ', false, 'ignore'],
  [['a\t'], 'a\t', false, 'ignore'],
  [['a\t'], 'a', false, 'none'],
  [['a\\\t'], 'a\t', false, 'ignore'],
  [['\t'], '\t', false, 'ignore'],
  [['   '], ' ', false, 'none'],
  // Case matters.
  [['README'], 'readme', false, 'none'],
  // Only the path itself is matched: an ignored parent is the walk's to skip.
  [['out/'], 'out/a.txt', false, 'none'],
];

test('patterns match as git reads them', () => {
  for (const [patterns, path, isDir, expected] of TABLE) {
    const matcher = new Gitignore(ROOT, patterns);
    assert.equal(matcher.matched(`${ROOT}/${path}`, isDir), expected, `${JSON.stringify(patterns)} on ${path}`);
  }
});

test('a nested ignore file matches relative to its own directory', () => {
  const nested = new Gitignore(`${ROOT}/sub`, ['/only-here', 'anywhere']);
  assert.equal(nested.matched(`${ROOT}/sub/only-here`, false), 'ignore');
  assert.equal(nested.matched(`${ROOT}/sub/deeper/only-here`, false), 'none');
  assert.equal(nested.matched(`${ROOT}/sub/deeper/anywhere`, false), 'ignore');
});

test('an empty matcher matches nothing', () => {
  assert.equal(Gitignore.empty().matched('/repo/a', false), 'none');
  assert.ok(new Gitignore(ROOT, ['# only a comment', '', '   ']).isEmpty());
  assert.ok(!new Gitignore(ROOT, ['\t']).isEmpty());
});
