// Prints a Rust file's lowering as JSON: node dev/lower.ts <file.rs>
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { lower } from '../src/lang/rust/lower/lower.ts';
import { Tree } from '../src/model/tree.ts';
import { loadParsers } from '../src/parse/grammars.ts';
import { Configuration } from '../src/workspace/configuration.ts';

const path = process.argv[2];
if (!path) throw new Error('usage: node dev/lower.ts <file.rs>');
const tree = new Tree();
const pkg = tree.child(tree.root(), 'package', 'p');
const file = { absPath: resolve(path), relPath: path, moduleId: pkg, packageId: pkg, language: 'rust' as const, isTest: false };
const lowered = lower(file, readFileSync(path, 'utf8'), new Configuration(), await loadParsers());
process.stdout.write(`${JSON.stringify(lowered, null, 2)}\n`);
