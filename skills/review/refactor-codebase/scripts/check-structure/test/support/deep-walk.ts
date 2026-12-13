import type { Node } from '../../vendor/web-tree-sitter/tree-sitter.js';
import { type Grammar, loadParsers, SourceText } from '../../src/parse/grammars.ts';

/** Parses `fn f() { 1 + 1 + … }` (or its TS twin) with `terms` terms, walks the
 * tree recursively, and succeeds if the walk reaches every literal. */
export async function main([grammar, terms]: string[]): Promise<number> {
  const count = Number(terms);
  const sum = Array.from({ length: count }, () => '1').join(' + ');
  const source = grammar === 'rust' ? `fn f() -> i32 { ${sum} }\n` : `function f() { return ${sum}; }\n`;
  const tree = (await loadParsers()).parse(grammar as Grammar, new SourceText(source));
  const literals = (node: Node): number =>
    node.type === 'integer_literal' || node.type === 'number'
      ? 1
      : node.children.reduce((total: number, child: Node | null) => total + literals(child!), 0);
  const found = literals(tree.rootNode);
  tree.delete();
  return found === count ? 0 : 1;
}
