// The member patterns a `pnpm-workspace.yaml` lists under `packages:`, read
// line by line: the file's only part a workspace's layout needs.

import { isFile, readToString } from '../util/io.ts';
import { joinPath } from '../util/path.ts';
import { rustLines, rustTrim } from '../util/text.ts';

/** Patterns `[includes, excludes]` listed under `packages:` in
 * `pnpm-workspace.yaml`. Throws an `Error` whose message is the tool's. */
export function pnpmPatterns(root: string): [string[], string[]] {
  const path = joinPath(root, 'pnpm-workspace.yaml');
  if (!isFile(path)) return [[], []];
  let text: string;
  try {
    text = readToString(path);
  } catch (error) {
    throw new Error(`cannot read \`${path}\`: ${(error as Error).message}`);
  }
  const includes: string[] = [];
  const excludes: string[] = [];
  let inPackages = false;
  for (const line of rustLines(text)) {
    const trimmed = rustTrim(line);
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const indented = line.startsWith(' ') || line.startsWith('\t');
    if (!indented && !trimmed.startsWith('-')) {
      inPackages = trimmed.startsWith('packages:');
      continue;
    }
    if (!inPackages) continue;
    const listed = trimmed.startsWith('- ') || trimmed.startsWith('-\t') ? trimmed.slice(2) : undefined;
    if (listed === undefined) continue;
    const item = trimEndSlashes(unquote(rustTrim(listed)));
    if (item.startsWith('!')) {
      const negated = trimEndSlashes(trimStartDotSlashes(item.slice(1)));
      if (negated !== '') excludes.push(negated);
    } else {
      const included = trimStartDotSlashes(item);
      if (included !== '') includes.push(included);
    }
  }
  return [includes, excludes];
}

function unquote(text: string): string {
  for (const quote of ["'", '"']) {
    if (text.startsWith(quote)) {
      const rest = text.slice(1);
      if (rest.endsWith(quote)) return rest.slice(0, -1);
    }
  }
  return text;
}

/** `trim_end_matches('/')`. */
export function trimEndSlashes(text: string): string {
  return text.replace(/\/+$/, '');
}

/** `trim_start_matches("./")`. */
export function trimStartDotSlashes(text: string): string {
  let rest = text;
  while (rest.startsWith('./')) rest = rest.slice(2);
  return rest;
}
