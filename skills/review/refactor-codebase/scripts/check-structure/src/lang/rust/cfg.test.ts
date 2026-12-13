import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareBytes, SortedSet } from '../../util/order.ts';
import { Configuration } from '../../workspace/configuration.ts';
import { parseToml } from '../../workspace/toml.ts';
import {
  ALWAYS,
  type Cfg,
  CfgContext,
  enabledFeatures,
  featuresForFile,
  FOR_TESTS,
  isTestAttr,
  marksTest,
  NEVER,
  ofAttrs,
  parseAttr,
  parseRustflagsCfgs,
  pathOf,
} from './cfg.ts';

function config(target: string | undefined, features: string[], all: boolean, noDefault: boolean): Configuration {
  const configuration = new Configuration();
  if (target !== undefined) assert.equal(configuration.target(target), undefined);
  configuration.addFeatures(features.join(','));
  if (all) configuration.allFeatures();
  if (noDefault) configuration.noDefaultFeatures();
  return configuration;
}

function set(names: readonly string[]): SortedSet<string> {
  const out = new SortedSet<string>(compareBytes);
  for (const name of names) out.add(name);
  return out;
}

function linux(features: string[]): CfgContext {
  const cargo = config('x86_64-unknown-linux-gnu', features, false, false);
  return new CfgContext(cargo, set(cargo.featureNames()), {});
}

function cfgOf(text: string): Cfg {
  const attribute = parseAttr(text);
  assert.ok(attribute, 'attribute');
  return ofAttrs([attribute], linux(['x']));
}

test('attributes are decoded without their delimiters', () => {
  assert.deepEqual(parseAttr('cfg(test)'), { name: 'cfg', value: undefined, args: 'test' });
  assert.deepEqual(parseAttr('path = "src/moved.rs"'), { name: 'path', value: 'src/moved.rs', args: undefined });
  assert.deepEqual(parseAttr('derive(Debug, Clone)'), { name: 'derive', value: undefined, args: 'Debug, Clone' });
  assert.deepEqual(parseAttr('test'), { name: 'test', value: undefined, args: undefined });
  assert.deepEqual(parseAttr('doc = "a(b)"'), { name: 'doc', value: 'a(b)', args: undefined });
  assert.deepEqual(parseAttr('path = r"raw/path.rs"'), { name: 'path', value: 'raw/path.rs', args: undefined });
  assert.equal(parseAttr(''), undefined);
  assert.deepEqual(parseAttr('cfg(test'), { name: 'cfg', value: undefined, args: undefined });
});

test('test attributes are recognized however they are named', () => {
  assert.ok(isTestAttr(parseAttr('test')!));
  assert.ok(isTestAttr(parseAttr('tokio::test')!));
  assert.ok(!isTestAttr(parseAttr('cfg(test)')!));
  assert.ok(!isTestAttr(parseAttr('derive(Test)')!));
});

test('target predicates hold for the selected target only', () => {
  assert.deepEqual(cfgOf('cfg(unix)'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(windows)'), NEVER);
  assert.deepEqual(cfgOf('cfg(target_os = "linux")'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(target_os = "macos")'), NEVER);
  assert.deepEqual(cfgOf('cfg(target_family = "unix")'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(target_family = "windows")'), NEVER);
  assert.deepEqual(cfgOf('cfg(target_arch = "x86_64")'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(target_pointer_width = "64")'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(target_endian = "little")'), ALWAYS);
});

test('combinators are evaluated for the normal and the test build', () => {
  assert.deepEqual(cfgOf('cfg(all(unix, target_arch = "x86_64"))'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(any(windows, unix))'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(not(windows))'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(any())'), NEVER);
  assert.deepEqual(cfgOf('cfg(all())'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(test)'), FOR_TESTS);
  assert.deepEqual(cfgOf('cfg(all(test, unix))'), FOR_TESTS);
  assert.deepEqual(cfgOf('cfg(any(test, windows))'), FOR_TESTS);
  assert.deepEqual(cfgOf('cfg(not(test))'), { normal: true, test: false });
  assert.deepEqual(cfgOf('cfg(unknown_cfg)'), NEVER);
  assert.deepEqual(cfgOf('cfg(miri)'), NEVER);
  assert.deepEqual(cfgOf('cfg(not(miri))'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(test'), ALWAYS);

  const [keys, values] = parseRustflagsCfgs(['--cfg', 'shuttle', '--cfg=mode="fast"', '-C', 'opt-level=2']);
  const custom = linux([]);
  custom.customCfgs = keys;
  custom.customValues = values;
  assert.deepEqual(custom.eval('shuttle'), ALWAYS);
  assert.deepEqual(custom.eval('all(test, shuttle)'), FOR_TESTS);
  assert.deepEqual(custom.eval('mode = "fast"'), ALWAYS);
  assert.deepEqual(custom.eval('mode = "slow"'), NEVER);
  assert.deepEqual(custom.eval('other'), NEVER);
});

test('feature predicates follow the enabled features', () => {
  assert.deepEqual(cfgOf('cfg(feature = "x")'), ALWAYS);
  assert.deepEqual(cfgOf('cfg(feature = "export")'), NEVER);
  assert.deepEqual(cfgOf('cfg(any(feature = "export", feature = "x"))'), ALWAYS);
});

test('a cfg(test) predicate marks test code and never skips it', () => {
  const context = linux([]);
  assert.ok(marksTest([parseAttr('cfg(test)')!], context));
  assert.ok(marksTest([parseAttr('test')!], context));
  assert.ok(!marksTest([parseAttr('cfg(unix)')!], context));
  const windows = new Configuration();
  windows.target('x86_64-pc-windows-msvc');
  const onWindows = new CfgContext(windows, set([]), {});
  assert.deepEqual(onWindows.eval('windows'), ALWAYS);
  assert.deepEqual(onWindows.eval('unix'), NEVER);
  assert.deepEqual(onWindows.eval('test'), FOR_TESTS);
});

test('a path attribute is read directly or through an active cfg_attr', () => {
  const context = linux([]);
  const path = (text: string) => pathOf([parseAttr(text)!], context);
  assert.equal(path('path = "x.rs"'), 'x.rs');
  assert.equal(path('cfg_attr(unix, path = "x.rs")'), 'x.rs');
  assert.equal(path('cfg_attr(windows, path = "x.rs")'), undefined);
  assert.equal(path('cfg_attr(test, path = "x.rs")'), undefined);
  assert.equal(path('inline'), undefined);
});

test('enabled features expand defaults, requested features and all features', () => {
  const manifest = parseToml(
    '[features]\ndefault = ["metrics"]\nmetrics = []\nexport = []\nalias = ["dep:serde", "pkg/feat", "extra"]\nextra = []\n',
  );
  const names = (cargo: Configuration) => enabledFeatures(manifest, cargo).values();
  assert.deepEqual(names(new Configuration()), ['default', 'metrics']);
  const noDefault = new Configuration();
  noDefault.noDefaultFeatures();
  assert.deepEqual(names(noDefault), []);
  const requested = new Configuration();
  requested.addFeatures('export');
  assert.deepEqual(names(requested), ['default', 'export', 'metrics']);
  const all = new Configuration();
  all.allFeatures();
  assert.deepEqual(names(all), ['alias', 'default', 'export', 'extra', 'metrics']);
  // `dep:` and `pkg/feat` entries enable no feature of this crate.
  assert.ok(enabledFeatures(manifest, all).has('extra'));
});

test('features for a file come from its package manifest', () => {
  const directory = mkdtempSync(join(tmpdir(), 'check-structure-rust-cfg-features-'));
  try {
    writeFileSync(
      join(directory, 'Cargo.toml'),
      '[package]\nname = "p"\nversion = "0.1.0"\n\n[features]\ndefault = ["on"]\non = []\noff = []\n',
    );
    const file = join(directory, 'src/lib.rs');
    mkdirSync(join(directory, 'src'));
    writeFileSync(file, '');
    const cargo = new Configuration();
    assert.deepEqual(featuresForFile(file, cargo).values(), ['default', 'on']);
    // The cache answers the same way on the second call.
    assert.ok(featuresForFile(file, cargo).has('on'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('rustflags cfgs come from CARGO_ENCODED_RUSTFLAGS before RUSTFLAGS', () => {
  const cargo = config('x86_64-unknown-linux-gnu', [], false, false);
  const context = (env: NodeJS.ProcessEnv) => new CfgContext(cargo, set([]), env);
  assert.deepEqual(context({ RUSTFLAGS: '-C x  --cfg  console' }).eval('console'), ALWAYS);
  assert.deepEqual(context({ CARGO_ENCODED_RUSTFLAGS: '--cfg\x1fshuttle', RUSTFLAGS: '--cfg console' }).eval('console'), NEVER);
  assert.deepEqual(context({ CARGO_ENCODED_RUSTFLAGS: '--cfg\x1fshuttle' }).eval('shuttle'), ALWAYS);
  assert.deepEqual(context({}).eval('console'), NEVER);
});

test('a target triple names its architecture, vendor, width, endianness and env', () => {
  const context = (triple: string) => new CfgContext(config(triple, [], false, false), set([]), {});
  const x86 = context('i686-unknown-linux-musl');
  assert.deepEqual([x86.targetArch, x86.targetVendor, x86.targetPointerWidth, x86.targetEndian, x86.targetEnv], [
    'i686',
    'unknown',
    '32',
    'little',
    'musl',
  ]);
  const windows = context('x86_64-pc-windows-msvc');
  assert.deepEqual([windows.targetOs, windows.targetFamily, windows.targetEnv], ['windows', 'windows', 'msvc']);
  const s390 = context('s390x-unknown-linux-gnu');
  assert.deepEqual([s390.targetPointerWidth, s390.targetEndian, s390.targetEnv], ['64', 'big', 'gnu']);
});
