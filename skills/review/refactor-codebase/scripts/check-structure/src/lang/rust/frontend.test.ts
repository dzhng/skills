import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import type { Lowered } from '../../lower/lowered.ts';
import { loadParsers } from '../../parse/grammars.ts';
import { Configuration } from '../../workspace/configuration.ts';
import { WorkspaceLayout } from '../../workspace/layout.ts';
import { RustFrontend } from './frontend.ts';

const frontend = new RustFrontend(await loadParsers());

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function discover(root: string, cargo: Configuration): WorkspaceLayout {
  const layout = new WorkspaceLayout(root);
  frontend.discover(root, cargo, layout);
  return layout;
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

function lower(layout: WorkspaceLayout, relative: string): Lowered {
  const file = layout.files.find((each) => each.relPath === relative);
  assert.ok(file, `no file \`${relative}\``);
  return frontend.lowerFile(file, readFileSync(file.absPath, 'utf8'), new Configuration());
}

test('detect looks for a Cargo manifest', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-structure-rust-frontend-detect-'));
  try {
    assert.ok(!frontend.detect(root));
    write(root, 'Cargo.toml', '[package]\nname = "p"\nversion = "0.1.0"\n');
    assert.ok(frontend.detect(root));
    assert.equal(frontend.language(), 'rust');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a workspace is discovered, lowered and bound end to end', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-structure-rust-frontend-end-to-end-'));
  try {
    write(root, 'Cargo.toml', '[workspace]\nmembers = ["app", "crates/lib"]\nresolver = "3"\n');
    write(
      root,
      'app/Cargo.toml',
      '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nlib = { path = "../crates/lib" }\n',
    );
    write(root, 'app/src/main.rs', 'mod cli;\nuse lib::queue::RunQueue;\nfn main() { let _ = RunQueue::new(1); }\n');
    write(root, 'app/src/cli.rs', 'pub struct Args { pub verbose: u32 }\n');
    write(root, 'crates/lib/Cargo.toml', '[package]\nname = "lib"\nversion = "0.1.0"\n');
    write(root, 'crates/lib/src/lib.rs', 'pub mod queue;\n');
    write(
      root,
      'crates/lib/src/queue.rs',
      'pub struct RunQueue { items: Vec<u32> }\nimpl RunQueue { pub fn new(limit: usize) -> Self { RunQueue { items: Vec::with_capacity(limit) } } }\n',
    );

    const layout = discover(root, new Configuration());
    assert.deepEqual(modules(layout), ['app::cli', 'lib::queue']);
    assert.deepEqual(files(layout), ['app/src/main.rs', 'app/src/cli.rs', 'crates/lib/src/lib.rs', 'crates/lib/src/queue.rs']);

    const main = lower(layout, 'app/src/main.rs');
    assert.equal(main.imports.length, 1);
    const written = main.imports[0]!;
    assert.deepEqual(written.path, ['lib', 'queue', 'RunQueue']);
    const file = layout.files.find((each) => each.relPath === 'app/src/main.rs')!;
    const resolved = frontend.bindImport(layout, file, file.moduleId, written);
    assert.ok(resolved, 'resolved import');
    assert.equal(layout.tree.display(resolved.module), 'lib::queue');
    assert.equal(resolved.itemName, 'RunQueue');
    assert.ok(!resolved.isGlob);

    const queue = lower(layout, 'crates/lib/src/queue.rs');
    assert.ok(queue.decls.some((decl) => decl.name === 'RunQueue'));
    assert.ok(queue.decls.some((decl) => decl.name === 'new'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const fixtures = fileURLToPath(new URL('../../../test/fixtures/upstream/fixtures/', import.meta.url));

test('the clean fixture has the module tree of its files', () => {
  const layout = discover(join(fixtures, 'clean'), new Configuration());
  assert.deepEqual(modules(layout), ['clean::kinds', 'clean::socket', 'clean::socket::datagram']);
  assert.deepEqual(files(layout), ['src/lib.rs', 'src/kinds.rs', 'src/socket/mod.rs', 'src/socket/datagram.rs']);
});

test('the gated fixture honours the target and features', () => {
  // `console` is built for aarch64 and Windows: a Linux x86-64 target leaves
  // it out on any host.
  const linux = () => {
    const configuration = new Configuration();
    assert.equal(configuration.target('x86_64-unknown-linux-gnu'), undefined);
    return configuration;
  };
  const gated = join(fixtures, 'gated');
  assert.deepEqual(modules(discover(gated, linux())), ['gated::metrics', 'gated::metrics::counter', 'gated::metrics::sink']);
  const all = linux();
  all.allFeatures();
  assert.deepEqual(modules(discover(gated, all)), [
    'gated::export',
    'gated::export::csv',
    'gated::export::rows',
    'gated::metrics',
    'gated::metrics::counter',
    'gated::metrics::sink',
  ]);
  const exportOnly = linux();
  exportOnly.addFeatures('export');
  exportOnly.noDefaultFeatures();
  assert.deepEqual(modules(discover(gated, exportOnly)), ['gated::export', 'gated::export::csv', 'gated::export::rows']);
});

test('the two_crates fixture is a pure-TOML workspace with a test target', () => {
  const layout = discover(join(fixtures, 'two_crates'), new Configuration());
  assert.deepEqual(modules(layout), ['lib::inner', 'lib::parts', 'lib::parts::detail']);
  assert.deepEqual(files(layout), [
    'app/src/main.rs',
    'app/tests/it.rs',
    'crates/lib/src/lib.rs',
    'crates/lib/src/inner.rs',
    'crates/lib/src/parts/mod.rs',
    'crates/lib/src/parts/detail.rs',
  ]);
  assert.ok(layout.files.find((file) => file.relPath === 'app/tests/it.rs')!.isTest);
  assert.ok(layout.packageNames.has('app'));
  assert.ok(layout.packageNames.has('lib'));
});

test('the included_module fixture finds the build script’s path module', () => {
  const layout = discover(join(fixtures, 'included_module'), new Configuration());
  assert.deepEqual(modules(layout), ['flags::flags']);
  // An `impl` block has no name of its own until it is bound.
  assert.deepEqual(
    lower(layout, 'src/flags.rs').decls.map((decl) => decl.name),
    ['Flags', 'names', 'target', '', 'for_target', 'describe'],
  );
});

test('the field_leak fixture lowers its fields and its receivers', () => {
  const layout = discover(join(fixtures, 'field_leak'), new Configuration());
  const ring = lower(layout, 'src/queue/ring.rs');
  assert.deepEqual(
    ring.decls.map((decl) => decl.name),
    ['RunQueue', 'items', 'head', 'limit', '', 'new', 'full'],
  );
  const receiver = ring.decls.find((decl) => decl.name === 'full')!.def.params[0];
  assert.ok(receiver?.receiver, 'a receiver');
  assert.equal(receiver.ty?.name, '&');
});
