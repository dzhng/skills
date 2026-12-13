import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Node } from '../../vendor/web-tree-sitter/tree-sitter.js';
import { type Grammar, loadParsers, SourceText } from './grammars.ts';
import { runInWorker } from './host.ts';

const vendor = new URL('../../vendor/', import.meta.url);

test('every vendored file matches the sha256 recorded in SOURCES.md', () => {
  const sources = readFileSync(new URL('SOURCES.md', vendor), 'utf8');
  const rows = [...sources.matchAll(/^\| `([^`]+)` \|.*\| `([0-9a-f]{64})` \|$/gm)];
  assert.ok(rows.length >= 5, 'SOURCES.md lists the vendored files');
  for (const [, path, sha] of rows) {
    const digest = createHash('sha256').update(readFileSync(new URL(path!, vendor))).digest('hex');
    assert.equal(digest, sha, path);
  }
});

test('syntax that only tree-sitter-rust 0.24.2 reads parses without errors', async () => {
  const parsers = await loadParsers();
  for (const source of ['unsafe extern "C" { fn f(); }\n', 'fn f(y: u8) { let p = &raw const y; }\n']) {
    const tree = parsers.parse('rust', new SourceText(source));
    assert.equal(tree.rootNode.hasError, false, source);
    tree.delete();
  }
});

test('positions are UTF-8 byte offsets, and a node\'s text is decoded from them', async () => {
  const parsers = await loadParsers();
  for (const [grammar, text] of [
    ['typescript', 'const a = "é😀";\nconst b = a;\n'],
    ['rust', 'fn é() { let s = "😀"; }\n'],
  ] as [Grammar, string][]) {
    const source = new SourceText(text);
    const tree = parsers.parse(grammar, source);
    assert.equal(tree.rootNode.endIndex, source.bytes.length);
    const visit = (node: Node): void => {
      assert.equal(node.text, source.slice(node.startIndex, node.endIndex));
      for (const child of node.children) visit(child!);
    };
    visit(tree.rootNode);
    tree.delete();
  }
});

// Printed by the native runtime (tree-sitter 0.25.10, tree-sitter-rust 0.24.2)
// reading UTF-8. Read as UTF-16, the same text recovers into an expression
// statement with a missing `;`, because error costs count bytes.
test('error recovery matches the native runtime reading UTF-8', async () => {
  const parsers = await loadParsers();
  for (const [text, expected] of [
    ['[0; count]', '(source_file (ERROR (array_expression (integer_literal) length: (identifier))))'],
    ['(a, b)', '(source_file (ERROR (tuple_expression (identifier) (identifier))))'],
  ]) {
    const tree = parsers.parse('rust', new SourceText(text!));
    assert.equal(tree.rootNode.toString(), expected);
    tree.delete();
  }
});

test('an expression 5,000 terms deep is walked to its end on the worker stack', async () => {
  const walk = new URL('../../test/support/deep-walk.ts', import.meta.url);
  assert.equal(await runInWorker(walk, ['rust', '5000']), 0);
  assert.equal(await runInWorker(walk, ['typescript', '5000']), 0);
});

// Upstream's fixtures are copied in by slice 02; until then they are read from
// an upstream checkout when one is named.
const upstream = process.env.CHECK_STRUCTURE_UPSTREAM;
test('upstream fixture sources parse without errors', { skip: upstream ? false : 'CHECK_STRUCTURE_UPSTREAM is not set' }, async () => {
  const parsers = await loadParsers();
  const grammarOf = (path: string): Grammar | undefined =>
    path.endsWith('.rs') ? 'rust' : /\.(tsx|jsx)$/.test(path) ? 'tsx' : /\.(ts|mts|cts|js|mjs|cjs)$/.test(path) ? 'typescript' : undefined;
  let parsed = 0;
  for (const fixture of ['clean', 'typescript', 'tangle', 'field_leak']) {
    for (const path of files(join(upstream!, 'tests/fixtures', fixture))) {
      const grammar = grammarOf(path);
      if (!grammar) continue;
      const tree = parsers.parse(grammar, new SourceText(readFileSync(path, 'utf8')));
      assert.equal(tree.rootNode.hasError, false, path);
      tree.delete();
      parsed++;
    }
  }
  assert.ok(parsed > 0);
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}
