// Prints what a walk of a directory keeps: node dev/walk.ts <dir>
import { walk } from '../src/workspace/walk.ts';

const root = process.argv[2];
if (!root) throw new Error('usage: node dev/walk.ts <dir>');
for (const entry of walk(root)) process.stdout.write(`${entry.isDir ? 'd' : 'f'} ${entry.path}\n`);
