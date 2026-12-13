// Prints the file a specifier, written in a file, resolves to, or exits 1 when
// it names none:
// node dev/resolve.ts <file> <specifier>
import { resolve } from 'node:path';
import { createResolver } from '../src/lang/typescript/resolve/resolve.ts';

const [file, specifier] = process.argv.slice(2);
if (file === undefined || specifier === undefined) throw new Error('usage: node dev/resolve.ts <file> <specifier>');
const found = createResolver()(resolve(file), specifier);
if (found === undefined) process.exit(1);
process.stdout.write(`${found}\n`);
