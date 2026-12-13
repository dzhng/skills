// Prints the IR of the workspace above a directory as lowering leaves it,
// before binding:
// node dev/layout.ts <dir> [--lang rust] [--target …] [-F …] [--all-features] [--no-default-features]
import { writeIr } from '../src/ir/jsonl.ts';
import { RustFrontend } from '../src/lang/rust/frontend.ts';
import { irBeforeBind } from '../src/lower/ir-before-bind.ts';
import { loadParsers } from '../src/parse/grammars.ts';
import { loadWorkspace, lowerFiles } from '../src/workspace/load.ts';
import { choices } from '../test/parity/frontend.ts';

const [dir, ...args] = process.argv.slice(2);
const chosen = dir === undefined ? undefined : choices(args);
if (dir === undefined || chosen === undefined) throw new Error('usage: node dev/layout.ts <dir> [--lang rust] [--target …] [-F …]');
const parsers = await loadParsers();
const { layout, frontends } = loadWorkspace(dir, chosen.configuration, chosen.languages, [new RustFrontend(parsers)]);
process.stdout.write(writeIr(irBeforeBind(layout, lowerFiles(layout, frontends, chosen.configuration))));
