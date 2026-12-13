import { readFile } from 'node:fs/promises';
import { Language, Node, Parser, type Tree } from '../../vendor/web-tree-sitter/tree-sitter.js';

export type Grammar = 'rust' | 'typescript' | 'tsx';

const FILES: Record<Grammar, string> = {
  rust: 'tree-sitter-rust.wasm',
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
};

/** A file's text and its UTF-8 bytes. Trees index the bytes, as the native
 * runtime does: the vendored runtime is built to read UTF-8 (see
 * `vendor/SOURCES.md`), because tree-sitter weighs error recovery by bytes
 * skipped, and reading UTF-16 made it recover differently. */
export class SourceText {
  readonly text: string;
  readonly bytes: Buffer;

  constructor(text: string) {
    this.text = text;
    this.bytes = Buffer.from(text, 'utf8');
  }

  /** The text between two byte offsets. */
  slice(start: number, end: number): string {
    return this.bytes.toString('utf8', start, end);
  }
}

export type Parsers = { parse(grammar: Grammar, source: SourceText): Tree };

// A node's text, as the runtime gives it, is a slice of the one-unit-per-byte
// string it was parsed from: decode it back from UTF-8.
const rawText = Object.getOwnPropertyDescriptor(Node.prototype, 'text')!.get!;
Object.defineProperty(Node.prototype, 'text', {
  get(this: Node): string {
    return Buffer.from(rawText.call(this) as string, 'latin1').toString('utf8');
  },
});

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
    parse(grammar, source) {
      // One UTF-16 unit per byte: the runtime narrows each back to a byte.
      const tree = parsers.get(grammar)!.parse(source.bytes.toString('latin1'));
      if (!tree) throw new Error(`tree-sitter returned no tree for a ${grammar} file`);
      return tree;
    },
  };
}
