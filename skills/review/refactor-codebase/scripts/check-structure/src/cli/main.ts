import { TOOL } from '../name.ts';

export async function main(_argv: string[]): Promise<number> {
  process.stdout.write(`Usage: ${TOOL} [OPTIONS] [CRATE_OR_MOD]\n`);
  return 0;
}
