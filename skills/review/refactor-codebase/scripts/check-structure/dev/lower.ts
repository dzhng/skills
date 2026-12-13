// Prints a Rust, TypeScript or JavaScript file's lowering as JSON: node dev/lower.ts <file>
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { lower as lowerRust } from '../src/lang/rust/lower/lower.ts';
import { lower as lowerTypeScript } from '../src/lang/typescript/lower/lower.ts';
import { isTsxFile } from '../src/lang/typescript/source.ts';
import { Tree } from '../src/model/tree.ts';
import { loadParsers } from '../src/parse/grammars.ts';
import { Configuration } from '../src/workspace/configuration.ts';

const path = process.argv[2];
if (!path) throw new Error('usage: node dev/lower.ts <file.rs|file.ts>');
const tree = new Tree();
const pkg = tree.child(tree.root(), 'package', 'p');
const rust = path.endsWith('.rs');
const file = { absPath: resolve(path), relPath: path, moduleId: pkg, packageId: pkg, language: rust ? ('rust' as const) : ('typescript' as const), isTest: false };
const source = readFileSync(path, 'utf8');
const parsers = await loadParsers();
const lowered = rust ? lowerRust(file, source, new Configuration(), parsers) : lowerTypeScript(file, source, isTsxFile(path), parsers);
process.stdout.write(`${JSON.stringify(lowered, null, 2)}\n`);
