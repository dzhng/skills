// L2 for the TypeScript part of a workspace, before TypeScript lowering
// exists: the layout the port discovers, projected as `projectLayout`
// projects the oracle's IR. Lowering adds only each file's line count to what
// discovery decides, and that is read here from the file.

import { readFileSync } from 'node:fs';
import { TypeScriptFrontend } from '../../src/lang/typescript/frontend.ts';
import { decodeLossy, lineCount } from '../../src/util/text.ts';
import { loadWorkspace } from '../../src/workspace/load.ts';
import type { Case } from './corpus.ts';
import { choices } from './frontend.ts';
import type { IrJson, JsonObject, LayoutDef, LayoutFile } from './project.ts';

type Layout = { files: LayoutFile[]; defs: LayoutDef[] };

/** The layout the port discovers of `workspace`'s TypeScript part, as the
 * oracle's case would run there; `undefined` when the case reads no
 * TypeScript. Exact while no package of another language has the symbol of a
 * TypeScript one. */
export function typescriptLayout(workspace: string, kase: Pick<Case, 'args'>): Layout | undefined {
  const chosen = choices(kase.args);
  if (chosen === undefined) return undefined;
  if (chosen.languages.length > 0 && !chosen.languages.includes('typescript')) return undefined;
  let loaded;
  try {
    loaded = loadWorkspace(workspace, chosen.configuration, ['typescript'], [new TypeScriptFrontend()]);
  } catch {
    return undefined;
  }
  const { layout } = loaded;
  const tree = layout.tree;
  // Each package and module's symbol: its path, numbered when an earlier one
  // has it.
  const symbols = new Map<number, string>();
  const taken = new Set<string>();
  for (const id of tree.ids()) {
    if (id === tree.root()) continue;
    const symbol = tree.display(id);
    let unique = symbol;
    for (let count = 2; taken.has(unique); count++) unique = `${symbol}#${count}`;
    taken.add(unique);
    symbols.set(id, unique);
  }
  const lines = (path: string) => {
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(path);
    } catch {
      bytes = new Uint8Array();
    }
    return lineCount(decodeLossy(bytes));
  };
  return {
    files: layout.files.map((file) => ({
      path: file.relPath,
      module: symbols.get(file.moduleId)!,
      lines: lines(file.absPath),
      test: file.isTest,
    })),
    defs: tree
      .ids()
      .filter((id) => id !== tree.root())
      .map((id) => ({ symbol: symbols.get(id)!, name: tree.node(id).name })),
  };
}

/** `ir` with only its TypeScript packages, their modules and their files. */
export function typescriptPart(ir: IrJson): IrJson {
  const bySymbol = new Map(ir.defs.map((def) => [def.symbol as string, def]));
  const isTypescript = (symbol: string): boolean => {
    let def: JsonObject | undefined = bySymbol.get(symbol);
    while (def !== undefined && def.kind !== 'package') def = def.in === undefined ? undefined : bySymbol.get(def.in as string);
    return def?.language === 'typescript';
  };
  return {
    header: ir.header,
    files: ir.files.filter((file) => isTypescript(file.module as string)),
    defs: ir.defs.filter((def) => (def.kind === 'package' || def.kind === 'module') && isTypescript(def.symbol as string)),
  };
}
