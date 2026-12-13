// What a TypeScript import names: the module of the workspace its specifier
// resolves to, with `tsconfig` paths, index files and extension aliases.

import { realpathSync } from 'node:fs';
import type { Import } from '../../lower/lowered.ts';
import type { DiscoveredFile, ResolvedImport, WorkspaceLayout } from '../../workspace/layout.ts';
import { components, stripPrefix } from '../../workspace/path.ts';
import type { Resolve } from './resolve/resolve.ts';

/** The module `import`, written in `fromFile`, names. */
export function bindImport(
  resolve: Resolve,
  layout: WorkspaceLayout,
  fromFile: DiscoveredFile,
  import_: Import,
): ResolvedImport | undefined {
  const specifier = import_.specifier;
  if (specifier === undefined || specifier === '') return undefined;
  // Resolution uses the tsconfig that owns the importing file.
  const resolved = resolve(fromFile.absPath, specifier);
  if (resolved === undefined) return undefined;
  const relative = workspaceRelative(layout, resolved);
  if (relative === undefined) return undefined;
  const module = layout.fileToModule.get(relative);
  if (module === undefined) return undefined;
  const kind = import_.kind;
  return {
    module,
    itemName: kind.kind === 'named' ? kind.name : undefined,
    isDefault: kind.kind === 'default',
    isGlob: kind.kind === 'glob',
  };
}

/** The workspace-relative, `/`-separated form of `path`, if it is inside the
 * workspace. */
export function workspaceRelative(layout: WorkspaceLayout, path: string): string | undefined {
  const relative = stripPrefix(path, layout.root);
  if (relative !== undefined) return relativeString(relative);
  // The resolver follows symlinks, so its answer may be canonical while the
  // configured root (a temporary directory, say) is not.
  let root: string;
  try {
    root = realpathSync(layout.root);
  } catch {
    return undefined;
  }
  const canonical = stripPrefix(path, root);
  return canonical === undefined ? undefined : relativeString(canonical);
}

function relativeString(relative: string): string | undefined {
  const parts: string[] = [];
  for (const part of components(relative)) {
    if (part.kind === 'normal') parts.push(part.text);
    else if (part.kind !== 'current') return undefined;
  }
  return parts.join('/');
}
