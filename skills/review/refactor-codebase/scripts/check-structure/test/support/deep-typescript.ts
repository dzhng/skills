import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cli } from '../../src/cli/main.ts';
import { loadSource } from '../../src/cli/source.ts';
import { memoryIo } from './cli.ts';

/** Runs the command line on a TypeScript workspace whose two modules use each
 * other, one of them through `1 + 1 + …` with `terms` terms, and succeeds if
 * it reports their cycle. */
export async function main([terms]: string[]): Promise<number> {
  const sum = Array.from({ length: Number(terms) }, () => '1').join(' + ');
  const root = mkdtempSync(join(tmpdir(), 'check-structure-deep-'));
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'package.json'), '{"name":"deep"}');
    writeFileSync(join(root, 'src/a.ts'), `import { mark } from './b';\n\nexport function sum(): number {\n  return mark() + ${sum};\n}\n`);
    writeFileSync(join(root, 'src/b.ts'), "import { sum } from './a';\n\nexport function mark(): number {\n  return sum();\n}\n");
    const [io, captured] = memoryIo({}, {}, root);
    const exit = await cli([], io, loadSource);
    return exit === 1 && captured.stdout.includes('error[module-cycle]') ? 0 : 1;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
