// Prints the IR of the workspace above a directory, as `--write-ir` writes it:
// node dev/layout.ts <dir> [--lang rust] [--target …] [-F …] [--all-features] [--no-default-features]
// With `--lang ts`, TypeScript having no lowering yet, it prints the layout as
// L2 projects it instead.
import { loadSource } from '../src/cli/source.ts';
import { writeIr } from '../src/ir/jsonl.ts';
import { choices } from '../test/parity/frontend.ts';
import { typescriptLayout } from '../test/parity/typescript-layout.ts';

const [dir, ...args] = process.argv.slice(2);
const chosen = dir === undefined ? undefined : choices(args);
if (dir === undefined || chosen === undefined) throw new Error('usage: node dev/layout.ts <dir> [--lang rust] [--target …] [-F …]');
if (chosen.languages.length === 1 && chosen.languages[0] === 'typescript') {
  process.stdout.write(`${JSON.stringify(typescriptLayout(dir, { args }), null, 2)}\n`);
  process.exit(0);
}
process.stdout.write(writeIr(await loadSource(dir, chosen.configuration, chosen.languages)));
