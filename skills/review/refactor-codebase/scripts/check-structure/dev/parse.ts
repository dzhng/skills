// Prints the syntax tree of a file: node dev/parse.ts <file>
import { readFileSync } from 'node:fs';
import { loadParsers } from '../src/parse/grammars.ts';

const path = process.argv[2];
if (!path) throw new Error('usage: node dev/parse.ts <file>');
const grammar = path.endsWith('.rs') ? 'rust' : /\.[jt]sx$/.test(path) ? 'tsx' : 'typescript';
const tree = (await loadParsers()).parse(grammar, readFileSync(path, 'utf8'));
process.stdout.write(`${tree.rootNode.toString()}\n`);
tree.delete();
