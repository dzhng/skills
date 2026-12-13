import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Configuration, hostOs } from './configuration.ts';

test('features are separated by commas or spaces and given any number of times', () => {
  const configuration = new Configuration();
  configuration.addFeatures('b, a  member/c,,');
  configuration.addFeatures('d');
  configuration.addFeatures('');
  assert.deepEqual(configuration.featureNames(), ['a', 'b', 'd', 'member/c']);
  assert.equal(configuration.toString(), '--features a,b,d,member/c');
});

test('the default configuration has no flags', () => {
  const configuration = new Configuration();
  assert.ok(configuration.isDefault());
  assert.equal(configuration.targetTriple(), undefined);
  assert.equal(configuration.targetOs(), hostOs());
  assert.deepEqual(configuration.featureNames(), []);
  assert.ok(!configuration.allFeaturesSelected());
  assert.ok(!configuration.noDefaultFeaturesSelected());
  assert.equal(configuration.toString(), '');
});

test('each flag sets target and feature selection', () => {
  const configuration = new Configuration();
  assert.equal(configuration.target('x86_64-pc-windows-msvc'), undefined);
  configuration.addFeatures('a');
  configuration.allFeatures();
  configuration.noDefaultFeatures();
  assert.equal(configuration.targetTriple(), 'x86_64-pc-windows-msvc');
  assert.equal(configuration.targetOs(), 'windows');
  assert.equal(configuration.targetFamily(), 'windows');
  assert.ok(configuration.allFeaturesSelected());
  assert.ok(configuration.noDefaultFeaturesSelected());
  assert.equal(
    configuration.toString(),
    '--target x86_64-pc-windows-msvc --features a --all-features --no-default-features',
  );
});

test('one target and not two', () => {
  const configuration = new Configuration();
  assert.equal(configuration.target('aarch64-apple-darwin'), undefined);
  assert.equal(configuration.target('aarch64-apple-darwin'), undefined);
  assert.equal(configuration.targetOs(), 'macos');
  assert.equal(configuration.targetFamily(), 'unix');
  const two = configuration.target('x86_64-pc-windows-msvc');
  assert.ok(two?.includes('one target per run'), two);
  assert.notEqual(configuration.target(''), undefined);
});
