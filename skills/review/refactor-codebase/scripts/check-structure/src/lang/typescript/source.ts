// Which files the TypeScript and JavaScript frontend reads, and with which
// grammar.

import { asciiLower } from '../../util/text.ts';

/** Source extensions the frontend walks and parses. */
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** True for a file name this frontend parses, excluding declaration files. */
export function isSourceFile(name: string): boolean {
  const lower = asciiLower(name);
  if (lower.endsWith('.d.ts') || lower.endsWith('.d.mts') || lower.endsWith('.d.cts')) return false;
  return SOURCE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** True when the file is TSX, and so must be parsed with the TSX grammar. */
export function isTsxFile(name: string): boolean {
  const lower = asciiLower(name);
  return lower.endsWith('.tsx') || lower.endsWith('.jsx');
}
