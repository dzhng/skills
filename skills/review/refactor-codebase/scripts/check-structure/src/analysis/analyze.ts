// The analysis, in the order each part needs the ones before it.

import type { IrWorkspace } from '../ir/model.ts';
import { uses as clockUses } from './clock.ts';
import { Code } from './code.ts';
import { mark } from './escape.ts';
import { build } from './items.ts';
import type { Program } from './program.ts';
import { find, relax } from './wrappers.ts';

/** Everything the lints read of `workspace`. */
export function analyze(workspace: IrWorkspace): Program {
  const [program, index] = build(workspace);
  const code = new Code(workspace, program, index);
  const [references, accesses] = code.references(program);
  program.references = references;
  program.wrappers = find(program, code);
  relax(program, code, accesses);
  mark(program, code);
  program.clockUses = clockUses(program, code);
  return program;
}
