// The globs workspace manifests write for their members: `crates/*`,
// `packages/**`, `tools/?x`. `*` and `?` never cross a `/`; `**` stands for any
// number of directories.

/** Whether `pattern` holds a `*` or a `?`. */
export function hasWildcard(pattern: string): boolean {
  return pattern.includes('*') || pattern.includes('?');
}

/** Whether `/`-separated `relative` matches any glob pattern (`*`, `?`, `**`). */
export function matchesAnyGlob(relative: string, patterns: readonly string[]): boolean {
  const parts = relative.split('/').filter((part) => part !== '');
  return patterns.some((pattern) => {
    const pat = pattern.split('/').filter((part) => part !== '');
    return pathGlobMatch(pat, parts);
  });
}

/** Whether `/`-separated `relative` is excluded by any pattern or directory
 * prefix. */
export function matchesAnyExclude(relative: string, excludes: readonly string[]): boolean {
  return (
    matchesAnyGlob(relative, excludes) ||
    excludes.some((pattern) => {
      if (hasWildcard(pattern) || !relative.startsWith(pattern)) return false;
      const rest = relative.slice(pattern.length);
      return rest === '' || rest.startsWith('/');
    })
  );
}

function pathGlobMatch(pattern: readonly string[], path: readonly string[]): boolean {
  const [p, ...patternRest] = pattern;
  if (p === undefined) return path.length === 0;
  if (p === '**') return pathGlobMatch(patternRest, path) || (path.length > 0 && pathGlobMatch(pattern, path.slice(1)));
  const s = path[0];
  return s !== undefined && wildcardMatch(p, s) && pathGlobMatch(patternRest, path.slice(1));
}

/** `*` and `?` matching of one path segment, by characters. */
export function wildcardMatch(patternText: string, textText: string): boolean {
  const pattern = Array.from(patternText);
  const text = Array.from(textText);
  let at = 0;
  let inText = 0;
  let star: number | undefined;
  let mark = 0;
  while (inText < text.length) {
    const ch = pattern[at];
    if (ch === '*') {
      star = at;
      mark = inText;
      at += 1;
    } else if (ch === '?') {
      at += 1;
      inText += 1;
    } else if (ch !== undefined && ch === text[inText]) {
      at += 1;
      inText += 1;
    } else if (star !== undefined) {
      at = star + 1;
      mark += 1;
      inText = mark;
    } else {
      return false;
    }
  }
  return pattern.slice(at).every((ch) => ch === '*');
}
