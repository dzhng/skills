// Reads IR files on the worker's stack, as deep as they nest.
//   node dev/ir.ts roundtrip <file.ir>...  prints `identical`, or the first line that writes back differently
//   node dev/ir.ts print <file.ir>         prints the indented notation
//   node dev/ir.ts read <file.ir>          prints how many files and defs it holds, or why it holds none
import { readFileSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';
import { readIr, writeIr } from '../src/ir/jsonl.ts';
import { printIr } from '../src/ir/print.ts';
import { runInWorker } from '../src/parse/host.ts';

const USAGE = 'usage: node dev/ir.ts roundtrip|print|read <file.ir>...';

export async function main([command, ...paths]: string[]): Promise<number> {
  if (paths.length === 0) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let code = 0;
  for (const path of paths) {
    const text = readFileSync(path, 'utf8');
    let workspace;
    try {
      workspace = readIr(text);
    } catch (error) {
      process.stderr.write(`${path}: ${(error as Error).message}\n`);
      code = 1;
      continue;
    }
    if (command === 'print') process.stdout.write(printIr(workspace));
    else if (command === 'read') process.stdout.write(`${path}: ${workspace.files.length} files, ${workspace.defs.length} defs\n`);
    else if (command === 'roundtrip') {
      const difference = firstDifference(text, writeIr(workspace));
      process.stdout.write(`${path}: ${difference ?? 'identical'}\n`);
      if (difference !== undefined) code = 1;
    } else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  return code;
}

function firstDifference(expected: string, actual: string): string | undefined {
  if (expected === actual) return undefined;
  const want = expected.split('\n');
  const got = actual.split('\n');
  for (let i = 0; ; i++) {
    const [a, b] = [want[i] ?? '', got[i] ?? ''];
    if (a === b && i < want.length && i < got.length) continue;
    let column = 0;
    while (column < a.length && a[column] === b[column]) column++;
    const around = (line: string) => line.slice(Math.max(0, column - 80), column + 80);
    return `line ${i + 1} differs at column ${column + 1}\n  oracle: ${around(a)}\n  port:   ${around(b)}`;
  }
}

if (isMainThread) {
  process.exitCode = await runInWorker(new URL(import.meta.url), process.argv.slice(2));
}
