import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Configuration } from '../workspace/configuration.ts';
import { type Options, parseArgs } from './args.ts';

function parsed(words: string[]): Options {
  const options = parseArgs(words);
  if ('error' in options) assert.fail(`${words.join(' ')}: ${options.error}`);
  return options;
}

function configuration(words: string[]): Configuration {
  return parsed(words).configuration;
}

test('no flags choose the default configuration', () => {
  const options = parsed(['my-crate']);
  assert.equal(options.scope, 'my-crate');
  assert.deepEqual([options.allow, options.updateAllow], [undefined, undefined]);
  assert.equal(options.format, 'text');
  assert.deepEqual(options.ignoredLints, []);
  assert.ok(options.configuration.isDefault());
});

test('a value follows its flag, or an equals sign in it', () => {
  const spaced = ['my-crate', '--allow', 'a.allow', '--target', 'aarch64-apple-darwin'];
  const joined = ['--allow=a.allow', '--target=aarch64-apple-darwin', 'my-crate'];
  for (const words of [spaced, joined]) {
    const options = parsed(words);
    assert.equal(options.scope, 'my-crate');
    assert.equal(options.allow, 'a.allow');
    assert.equal(options.configuration.toString(), '--target aarch64-apple-darwin');
  }
  for (const words of [['--update-allow', 'b.allow'], ['--update-allow=b.allow']]) {
    assert.equal(parsed(words).updateAllow, 'b.allow');
  }
});

test('features are written as cargo takes them', () => {
  const expected = configuration(['--features', 'a,b']).toString();
  for (const words of [
    ['--features', 'a b'],
    ['--features= a , b '],
    ['--features', 'a', '--features', 'b'],
    ['-F', 'a', '-Fb'],
    ['-F=a,b'],
  ]) {
    assert.equal(configuration(words).toString(), expected, words.join(' '));
  }
  assert.ok(configuration(['--features=']).isDefault());
  assert.equal(
    configuration(['--no-default-features', '--all-features']).toString(),
    '--all-features --no-default-features',
  );
});

test('languages are named by flag aliases', () => {
  assert.deepEqual(parsed(['my-crate']).languages, []);
  assert.deepEqual(parsed(['--lang=javascript']).languages, ['typescript']);
  assert.deepEqual(parsed(['--lang', 'rs,ts']).languages, ['rust', 'typescript']);
  assert.deepEqual(parsed(['--lang', 'rust', '--lang', 'rs']).languages, ['rust']);
});

test('ignored lints can be repeated or comma-separated', () => {
  const options = parsed(['--ignore', 'wide-directory', '--ignore=long-file, wide-directory']);
  assert.deepEqual(options.ignoredLints, ['wide-directory', 'long-file']);
});

test('the json flag is parsed, and SARIF is not a format', () => {
  const options = parsed(['--json', 'my-crate']);
  assert.equal(options.format, 'json');
  assert.equal(options.scope, 'my-crate');
  assert.ok('error' in parseArgs(['--json', '--json']));
  for (const words of [['--sarif'], ['--sarif', 'my-crate'], ['--from-ir', 'x.ir'], ['--from-ir=x.ir']]) {
    const result = parseArgs(words);
    assert.ok('error' in result && result.error === `unexpected argument '${words[0]}'`, words.join(' '));
  }
});

test('two targets are an error', () => {
  const two = parseArgs(['--target', 'aarch64-apple-darwin', '--target=x86_64-pc-windows-msvc']);
  assert.ok('error' in two && two.error.includes('one target per run'));
  const same = ['--target', 'aarch64-apple-darwin', '--target=aarch64-apple-darwin'];
  assert.equal(configuration(same).toString(), '--target aarch64-apple-darwin');
});

test('invalid flags are an error', () => {
  for (const words of [
    ['--target'],
    ['--target='],
    ['--features'],
    ['--target', '--features', 'a'],
    ['--all-features', '--all-features'],
    ['--no-default-features=true'],
    ['--allow', 'a', '--allow', 'b'],
    ['--allow', 'a', '--update-allow', 'b'],
    ['--allow='],
    ['--update-allow='],
    ['--json', '--update-allow', 'a'],
    ['--release'],
    ['-p', 'my-crate'],
    ['my-crate', 'other-crate'],
    ['--backend', 'tree-sitter'],
    ['--lang'],
    ['--lang='],
    ['--lang', 'cobol'],
    ['--lang', 'auto'],
    ['--lang', 'go'],
    ['--ignore'],
    ['--ignore='],
    ['--ignore', 'wide-directory,'],
    ['--ignore', 'not-a-lint'],
  ]) {
    assert.ok('error' in parseArgs(words), words.join(' '));
  }
  const notALint = parseArgs(['--ignore', 'not-a-lint']);
  assert.ok('error' in notALint && notALint.error.includes("'not-a-lint' is not a lint"));
});
