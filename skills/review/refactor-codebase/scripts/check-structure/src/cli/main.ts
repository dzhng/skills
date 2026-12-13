// The command line's entry, on the worker's stack.

import { TOOL, VERSION } from '../name.ts';
import { parseArgs, usage } from './args.ts';
import { type Io, processIo } from './io.ts';
import { type LoadWorkspace, RunError, run } from './run.ts';

/** Reads a workspace from its source. The frontends that do are not ported
 * yet. */
const loadSource: LoadWorkspace = async () => {
  throw new RunError('reading a workspace from source is not supported yet');
};

export function main(argv: string[]): Promise<number> {
  return cli(argv, processIo(), loadSource);
}

/** The command line `args`: help, the version, or a run. */
export async function cli(args: readonly string[], io: Io, loadWorkspace: LoadWorkspace): Promise<number> {
  if (args.length === 1 && ['-h', '--help', 'help'].includes(args[0]!)) {
    io.stdout(usage());
    return 0;
  }
  if (args.length === 1 && ['-V', '--version', 'version'].includes(args[0]!)) {
    io.stdout(`${TOOL} ${VERSION}\n`);
    return 0;
  }
  const options = parseArgs(args);
  if ('error' in options) {
    io.stderr(`${TOOL}: ${options.error}\n`);
    io.stderr(usage());
    return 2;
  }
  return run(options, io, loadWorkspace);
}
