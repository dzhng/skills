import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { loadParsers } from '../../parse/grammars.ts';
import { Configuration } from '../../workspace/configuration.ts';
import { wildcardMatch } from '../../workspace/glob.ts';
import { WorkspaceLayout } from '../../workspace/layout.ts';
import { discover, moduleDirectory } from './discovery.ts';

const parsers = await loadParsers();

function testWorkspace(name: string): string {
  return mkdtempSync(join(tmpdir(), `check-structure-rust-discovery-${name}-`));
}

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function discoverWith(root: string, configuration: Configuration): WorkspaceLayout {
  const layout = new WorkspaceLayout(root);
  discover(root, configuration, layout, parsers);
  return layout;
}

function discoverIn(root: string): WorkspaceLayout {
  return discoverWith(root, new Configuration());
}

function modules(layout: WorkspaceLayout): string[] {
  return layout.tree
    .ids()
    .filter((id) => layout.tree.node(id).kind === 'module')
    .map((id) => layout.tree.display(id));
}

function files(layout: WorkspaceLayout): string[] {
  return layout.files.map((file) => file.relPath);
}

function inWorkspace(name: string, body: (root: string) => void): void {
  const root = testWorkspace(name);
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a single crate has a package and its modules', () => {
  inWorkspace('single', (root) => {
    write(root, 'Cargo.toml', '[package]\nname = "my-lib"\nversion = "0.1.0"\n');
    write(root, 'src/lib.rs', 'mod kinds;\nmod socket;\n');
    write(root, 'src/kinds.rs', 'pub struct Kind;\n');
    write(root, 'src/socket/mod.rs', 'mod datagram;\n');
    write(root, 'src/socket/datagram.rs', 'pub struct Datagram;\n');
    const layout = discoverIn(root);
    assert.deepEqual(modules(layout), ['my_lib::kinds', 'my_lib::socket', 'my_lib::socket::datagram']);
    assert.deepEqual(files(layout), ['src/lib.rs', 'src/kinds.rs', 'src/socket/mod.rs', 'src/socket/datagram.rs']);
    const pkg = layout.packageNames.get('my-lib')!;
    assert.equal(layout.tree.display(pkg), 'my_lib');
    assert.equal(layout.packageNames.get('my_lib'), pkg);
    assert.equal(layout.files[0]!.moduleId, pkg);
    assert.equal(
      layout.files.find((file) => file.relPath === 'src/socket/datagram.rs')!.moduleId,
      layout.tree.findChildByName(layout.tree.findChildByName(pkg, 'socket')!, 'datagram'),
    );
  });
});

test('a virtual workspace expands members and their excludes', () => {
  inWorkspace('workspace', (root) => {
    write(root, 'Cargo.toml', '[workspace]\nmembers = ["crates/*"]\nexclude = ["crates/old"]\n');
    write(root, 'crates/core/Cargo.toml', '[package]\nname = "core-lib"\nversion = "0.1.0"\n');
    write(root, 'crates/core/src/lib.rs', 'mod inner;\n');
    write(root, 'crates/core/src/inner.rs', 'pub fn f() {}\n');
    write(root, 'crates/app/Cargo.toml', '[package]\nname = "app"\nversion = "0.1.0"\n');
    write(root, 'crates/app/src/main.rs', 'mod cli;\n');
    write(root, 'crates/app/src/cli.rs', 'pub struct Args;\n');
    write(root, 'crates/old/Cargo.toml', '[package]\nname = "old"\nversion = "0.1.0"\n');
    write(root, 'crates/old/src/lib.rs', '');
    const layout = discoverIn(root);
    assert.deepEqual(modules(layout), ['app::cli', 'core_lib::inner']);
    assert.deepEqual(files(layout), [
      'crates/app/src/main.rs',
      'crates/app/src/cli.rs',
      'crates/core/src/lib.rs',
      'crates/core/src/inner.rs',
    ]);
    assert.ok(layout.packageNames.has('core-lib'));
    assert.ok(layout.packageNames.has('app'));
    assert.ok(!layout.packageNames.has('old'));
  });
});

test('a root package beside its workspace members is a package too', () => {
  inWorkspace('root-package', (root) => {
    write(root, 'Cargo.toml', '[package]\nname = "tool"\nversion = "0.1.0"\n\n[workspace]\nmembers = ["helper"]\n');
    write(root, 'src/main.rs', 'mod report;\n');
    write(root, 'src/report.rs', 'pub fn f() {}\n');
    write(root, 'helper/Cargo.toml', '[package]\nname = "helper"\nversion = "0.1.0"\n');
    write(root, 'helper/src/lib.rs', 'pub fn g() {}\n');
    const layout = discoverIn(root);
    assert.deepEqual(files(layout), ['src/main.rs', 'src/report.rs', 'helper/src/lib.rs']);
    assert.deepEqual(modules(layout), ['tool::report']);
  });
});

test('bins, explicit targets and integration tests are roots', () => {
  inWorkspace('targets', (root) => {
    write(
      root,
      'Cargo.toml',
      '[package]\nname = "wt"\nversion = "0.1.0"\n\n[[bin]]\nname = "git-wt"\npath = "src/git_wt.rs"\n\n[[test]]\nname = "it"\npath = "tests/it.rs"\n',
    );
    write(root, 'src/main.rs', 'mod cli;\nfn main() {}\n');
    write(root, 'src/cli.rs', 'pub struct Args;\n');
    write(root, 'src/git_wt.rs', 'include!("main.rs");\n');
    write(root, 'src/bin/extra.rs', 'fn main() {}\n');
    write(root, 'tests/it.rs', 'mod support;\n');
    write(root, 'tests/support.rs', 'pub fn helper() {}\n');
    const layout = discoverIn(root);
    assert.deepEqual(files(layout), [
      'src/git_wt.rs',
      'src/main.rs',
      'src/cli.rs',
      'src/bin/extra.rs',
      'tests/it.rs',
      'tests/support.rs',
    ]);
    assert.deepEqual(
      layout.files.filter((file) => file.isTest).map((file) => file.relPath),
      ['tests/it.rs', 'tests/support.rs'],
    );
    // `src/git_wt.rs` is a bin root, so its `include!` target keeps `src/`.
    assert.equal(layout.files.find((file) => file.relPath === 'src/main.rs')!.moduleId, layout.packageNames.get('wt'));
  });
});

test('path attributes and cfg gates choose files and mark test modules', () => {
  inWorkspace('gates', (root) => {
    write(
      root,
      'Cargo.toml',
      '[package]\nname = "gated"\nversion = "0.1.0"\n\n[features]\ndefault = ["metrics"]\nmetrics = []\nexport = []\n',
    );
    write(
      root,
      'src/lib.rs',
      '#[cfg(windows)]\npub mod console;\n#[cfg(feature = "export")]\npub mod export;\n#[cfg(feature = "metrics")]\npub mod metrics;\n#[cfg(test)]\nmod support;\n#[path = "moved/real.rs"]\nmod moved;\n',
    );
    for (const file of ['src/console.rs', 'src/export.rs', 'src/metrics.rs', 'src/support.rs', 'src/moved/real.rs']) {
      write(root, file, '');
    }
    const linux = new Configuration();
    linux.target('x86_64-unknown-linux-gnu');
    const layout = discoverWith(root, linux);
    assert.deepEqual(modules(layout), ['gated::metrics', 'gated::support', 'gated::moved']);
    const pkg = layout.packageNames.get('gated')!;
    assert.ok(layout.tree.isTest(layout.tree.findChildByName(pkg, 'support')!));
    assert.ok(!layout.tree.isTest(layout.tree.findChildByName(pkg, 'moved')!));
    assert.ok(layout.files.find((file) => file.relPath === 'src/support.rs')!.isTest);
  });
});

test('features from the manifest and the command line select cfg-gated modules', () => {
  inWorkspace('features', (root) => {
    write(
      root,
      'Cargo.toml',
      '[package]\nname = "gated"\nversion = "0.1.0"\n\n[features]\ndefault = ["metrics"]\nmetrics = []\nexport = []\n',
    );
    write(root, 'src/lib.rs', '#[cfg(feature = "export")]\npub mod export;\n#[cfg(feature = "metrics")]\npub mod metrics;\n');
    write(root, 'src/export.rs', '');
    write(root, 'src/metrics.rs', '');
    assert.deepEqual(modules(discoverIn(root)), ['gated::metrics']);

    const features = new Configuration();
    features.addFeatures('export');
    assert.deepEqual(modules(discoverWith(root, features)), ['gated::export', 'gated::metrics']);

    const all = new Configuration();
    all.allFeatures();
    assert.deepEqual(modules(discoverWith(root, all)), ['gated::export', 'gated::metrics']);

    const none = new Configuration();
    none.noDefaultFeatures();
    assert.deepEqual(modules(discoverWith(root, none)), []);
  });
});

test('a cfg(test) module shares a name with the library module it also is', () => {
  inWorkspace('shared', (root) => {
    write(root, 'Cargo.toml', '[package]\nname = "clean"\nversion = "0.1.0"\n');
    write(root, 'src/lib.rs', 'pub mod queue;\n');
    write(root, 'src/queue.rs', 'pub fn f() {}\n');
    write(root, 'tests/main.rs', 'mod queue;\n');
    write(root, 'tests/queue/mod.rs', 'mod part;\n');
    write(root, 'tests/queue/part.rs', '#[test]\nfn runs() {}\n');
    const layout = discoverIn(root);
    const pkg = layout.packageNames.get('clean')!;
    const queue = layout.tree.findChildByName(pkg, 'queue')!;
    assert.ok(!layout.tree.isTest(queue), 'the library builds `queue` too');
    assert.ok(layout.tree.isTest(layout.tree.findChildByName(queue, 'part')!));
    assert.deepEqual(modules(layout), ['clean::queue', 'clean::queue::part']);
  });
});

test('an empty virtual workspace discovers nothing', () => {
  inWorkspace('empty-workspace', (root) => {
    write(root, 'Cargo.toml', '[workspace]\nmembers = []\n');
    const layout = discoverIn(root);
    assert.equal(layout.files.length, 0);
    assert.equal(layout.tree.ids().length, 1);
  });
});

test('a manifest with no package and no workspace is an error', () => {
  inWorkspace('no-package', (root) => {
    write(root, 'Cargo.toml', '[profile.release]\nlto = true\n');
    assert.throws(() => discoverIn(root), /neither \[package\] nor \[workspace\]/);
  });
});

test('wildcard matching is path-free', () => {
  assert.ok(!wildcardMatch('crates/*', 'crates'));
  assert.ok(wildcardMatch('*', 'crates'));
  assert.ok(!wildcardMatch('crates?', 'crates'));
  assert.ok(wildcardMatch('crate?', 'crates'));
  assert.ok(wildcardMatch('c*', 'crates'));
  assert.ok(!wildcardMatch('d*', 'crates'));
  assert.ok(wildcardMatch('a*b*c', 'axbyc'));
  assert.ok(wildcardMatch('a*b*c', 'abc'));
  assert.ok(!wildcardMatch('a*b*c', 'abd'));
});

test('module directories follow Rust file layout', () => {
  assert.equal(moduleDirectory('src/lib.rs', true), 'src');
  assert.equal(moduleDirectory('src/bin/tool.rs', true), 'src/bin');
  assert.equal(moduleDirectory('src/socket/mod.rs', false), 'src/socket');
  assert.equal(moduleDirectory('src/socket.rs', false), 'src/socket');
  assert.equal(moduleDirectory('tests/it.rs', true), 'tests');
});

test('build scripts are indexed so their path modules exist', () => {
  inWorkspace('build-script', (root) => {
    write(root, 'Cargo.toml', '[package]\nname = "flags"\nversion = "0.1.0"\n');
    write(root, 'src/lib.rs', 'pub fn answer() -> u32 { 42 }\n');
    write(root, 'build.rs', '#[path = "src/flags.rs"]\nmod flags;\nfn main() {}\n');
    write(root, 'src/flags.rs', 'pub struct Flags;\n');
    const layout = discoverIn(root);
    assert.deepEqual(files(layout), ['src/lib.rs', 'build.rs', 'src/flags.rs']);
    assert.deepEqual(modules(layout), ['flags::flags']);
  });
});

test('external modules of inline and non-root files follow the file layout', () => {
  inWorkspace('layout', (root) => {
    write(root, 'Cargo.toml', '[package]\nname = "p"\nversion = "0.1.0"\n');
    write(root, 'src/lib.rs', 'mod outer {\n    mod inner;\n}\nmod leaf;\n');
    write(root, 'src/outer/inner.rs', 'pub fn f() {}\n');
    write(root, 'src/leaf.rs', 'mod child;\n');
    write(root, 'src/leaf/child.rs', 'pub fn g() {}\n');
    const layout = discoverIn(root);
    assert.deepEqual(modules(layout), ['p::outer', 'p::outer::inner', 'p::leaf', 'p::leaf::child']);
    assert.deepEqual(files(layout), ['src/lib.rs', 'src/outer/inner.rs', 'src/leaf.rs', 'src/leaf/child.rs']);
  });
});

test('a path attribute inside a non-root file is relative to its source directory', () => {
  inWorkspace('path-attribute', (root) => {
    write(root, 'Cargo.toml', '[package]\nname = "p"\nversion = "0.1.0"\n');
    write(root, 'src/lib.rs', 'mod branch;\n');
    write(root, 'src/branch.rs', '#[path = "elsewhere/moved.rs"]\nmod moved;\n');
    write(root, 'src/elsewhere/moved.rs', 'pub fn h() {}\n');
    assert.deepEqual(modules(discoverIn(root)), ['p::branch', 'p::branch::moved']);
  });
});
