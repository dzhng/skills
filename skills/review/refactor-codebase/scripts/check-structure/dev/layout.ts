// Prints the IR of the workspace above a directory, as `--write-ir` writes it:
// node dev/layout.ts <dir> [--lang rust] [--target …] [-F …] [--all-features] [--no-default-features]
import { loadSource } from '../src/cli/source.ts';
import { writeIr } from '../src/ir/jsonl.ts';
import { choices } from '../test/parity/frontend.ts';

const [dir, ...args] = process.argv.slice(2);
const chosen = dir === undefined ? undefined : choices(args);
if (dir === undefined || chosen === undefined) throw new Error('usage: node dev/layout.ts <dir> [--lang rust] [--target …] [-F …]');
process.stdout.write(writeIr(await loadSource(dir, chosen.configuration, chosen.languages)));
