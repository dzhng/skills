// Prints the layout IR of the workspace above a directory:
// node dev/layout.ts <dir> [--lang rust] [--target …] [-F …] [--all-features] [--no-default-features]
import { writeIr } from '../src/ir/jsonl.ts';
import { RustFrontend } from '../src/lang/rust/frontend.ts';
import { loadParsers } from '../src/parse/grammars.ts';
import { layoutIrBeforeBind, layoutOfFiles } from '../src/workspace/layout-ir-before-bind.ts';
import { loadWorkspace } from '../src/workspace/load.ts';
import { choices } from '../test/parity/frontend.ts';

const [dir, ...args] = process.argv.slice(2);
const chosen = dir === undefined ? undefined : choices(args);
if (dir === undefined || chosen === undefined) throw new Error('usage: node dev/layout.ts <dir> [--lang rust] [--target …] [-F …]');
const parsers = await loadParsers();
const { layout } = loadWorkspace(dir, chosen.configuration, chosen.languages, [new RustFrontend(parsers)]);
process.stdout.write(writeIr(layoutIrBeforeBind(layout, layoutOfFiles(layout, chosen.configuration, parsers))));
