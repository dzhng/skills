// Lints an IR file on the worker's stack, as deep as it nests.
//   node dev/lint-ir.ts <file.ir> [scope] [--only lint,...]  prints the diagnostics as JSON
//   node dev/lint-ir.ts --cli <file.ir> -- <arguments>         runs the command line on the IR in place of a workspace
import { readFileSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';
import { analyze } from '../src/analysis/analyze.ts';
import { processIo } from '../src/cli/io.ts';
import { cli } from '../src/cli/main.ts';
import { readIr } from '../src/ir/jsonl.ts';
import { check, resolveNode } from '../src/lint/check.ts';
import { runInWorker } from '../src/parse/host.ts';
import { loadFromIr } from '../test/support/cli.ts';

const USAGE = 'usage: node dev/lint-ir.ts <file.ir> [scope] [--only lint,...] | --cli <file.ir> -- <arguments>';

export async function main(args: string[]): Promise<number> {
  if (args[0] === '--cli') {
    const [, path, separator, ...rest] = args;
    if (path === undefined || (separator !== undefined && separator !== '--')) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    return cli(rest, processIo(), loadFromIr(path));
  }
  const at = args.indexOf('--only');
  const only = at < 0 ? undefined : new Set(args[at + 1]?.split(','));
  const [path, scope] = at < 0 ? args : args.toSpliced(at, 2);
  if (path === undefined) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const program = analyze(readIr(readFileSync(path, 'utf8')));
  const node = scope === undefined ? undefined : resolveNode(program, scope);
  if (scope !== undefined && node === undefined) {
    process.stderr.write(`${scope}: no such crate or module\n`);
    return 2;
  }
  const shown = check(program, node).filter((diagnostic) => only === undefined || only.has(diagnostic.lint));
  process.stdout.write(`${JSON.stringify(shown, null, 2)}\n`);
  return 0;
}

if (isMainThread) {
  process.exitCode = await runInWorker(new URL(import.meta.url), process.argv.slice(2));
}
