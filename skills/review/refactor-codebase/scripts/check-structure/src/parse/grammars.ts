import { readFile } from 'node:fs/promises';
import { Language, Parser, type Tree } from '../../vendor/web-tree-sitter/tree-sitter.js';

export type Grammar = 'rust' | 'typescript' | 'tsx';

const FILES: Record<Grammar, string> = {
  rust: 'tree-sitter-rust.wasm',
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
};

export type Parsers = { parse(grammar: Grammar, text: string): Tree };

let loaded: Promise<Parsers> | undefined;

/** Loads the runtime and every grammar once. Trees are WASM memory: call
 * `tree.delete()` when done with one. */
export function loadParsers(): Promise<Parsers> {
  loaded ??= load();
  return loaded;
}

async function load(): Promise<Parsers> {
  await Parser.init();
  const parsers = new Map<Grammar, Parser>();
  for (const grammar of Object.keys(FILES) as Grammar[]) {
    const url = new URL(`../../vendor/grammars/${FILES[grammar]}`, import.meta.url);
    const parser = new Parser();
    parser.setLanguage(await Language.load(new Uint8Array(await readFile(url))));
    parsers.set(grammar, parser);
  }
  return {
    parse(grammar, text) {
      const tree = parsers.get(grammar)!.parse(text);
      if (!tree) throw new Error(`tree-sitter returned no tree for a ${grammar} file`);
      return tree;
    },
  };
}
