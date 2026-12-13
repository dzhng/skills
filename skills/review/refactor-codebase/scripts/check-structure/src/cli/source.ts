// A workspace read from its source, with no compiler or toolchain: discovery
// walks the manifests into a module tree, lowering parses every file into its
// defs and their code, and binding puts the symbols each name stands for in
// the IR.

import { bind } from '../bind/bind.ts';
import { RustFrontend } from '../lang/rust/frontend.ts';
import { TypeScriptFrontend } from '../lang/typescript/frontend.ts';
import { loadParsers } from '../parse/grammars.ts';
import type { Frontend } from '../workspace/layout.ts';
import { type Loaded, loadWorkspace, lowerFiles } from '../workspace/load.ts';
import { type LoadWorkspace, RunError } from './run.ts';

/** Every frontend there is. */
async function frontends(): Promise<Frontend[]> {
  const parsers = await loadParsers();
  return [new RustFrontend(parsers), new TypeScriptFrontend(parsers)];
}

/** The IR of the workspace whose root is above `start`, out of the languages in
 * `languages`: every language it has, if that is empty. */
export const loadSource: LoadWorkspace = async (start, configuration, languages) => {
  let loaded: Loaded;
  try {
    loaded = loadWorkspace(start, configuration, languages, await frontends());
  } catch (error) {
    throw new RunError(error instanceof Error ? error.message : String(error));
  }
  const { layout, frontends: reading } = loaded;
  return bind(layout, lowerFiles(layout, reading, configuration), reading);
};
