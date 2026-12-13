import type { IrNode } from '../../src/ir/model.ts';
import { lower } from '../../src/lang/rust/lower/lower.ts';
import { Tree } from '../../src/model/tree.ts';
import { loadParsers } from '../../src/parse/grammars.ts';
import { Configuration } from '../../src/workspace/configuration.ts';

/** Lowers `fn f() -> i32 { 1 + 1 + … }` with `terms` terms, and succeeds if
 * its body holds every literal. */
export async function main([terms]: string[]): Promise<number> {
  const count = Number(terms);
  const source = `fn f() -> i32 { ${Array.from({ length: count }, () => '1').join(' + ')} }\n`;
  const tree = new Tree();
  const pkg = tree.child(tree.root(), 'package', 'p');
  const file = { absPath: '/nonexistent/src/lib.rs', relPath: 'src/lib.rs', moduleId: pkg, packageId: pkg, language: 'rust' as const, isTest: false };
  const lowered = lower(file, source, new Configuration(), await loadParsers());
  const literals = (node: IrNode): number =>
    node.kind === 'lit' ? 1 : node.children.reduce((total, child) => total + literals(child), 0);
  const body = lowered.decls[0]?.def.body;
  return body !== undefined && literals(body) === count ? 0 : 1;
}
