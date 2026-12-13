// Which directory a run's workspace is: the nearest one above where it starts
// that holds a manifest, promoted to the workspace that manifest is a member
// of.

import { readToStringOk, isFile } from '../util/io.ts';
import { ancestors, joinPath } from '../util/path.ts';
import { parseToml, tomlGet } from './toml.ts';

const JS_MANIFESTS = ['package.json', 'tsconfig.json', 'jsconfig.json', 'pnpm-workspace.yaml'];

/** The workspace root above `start`: the nearest directory holding a manifest,
 * promoted to its enclosing workspace root of the same ecosystem (`[workspace]`
 * in `Cargo.toml`, `pnpm-workspace.yaml` / `"workspaces"` in `package.json`). */
export function findWorkspaceRoot(start: string): string {
  for (const directory of ancestors(start)) {
    if (isFile(joinPath(directory, 'Cargo.toml'))) {
      return ancestors(directory).find((above) => declaresCargoWorkspace(joinPath(above, 'Cargo.toml'))) ?? directory;
    }
    if (JS_MANIFESTS.some((manifest) => isFile(joinPath(directory, manifest)))) {
      return (
        ancestors(directory).find(
          (above) =>
            isFile(joinPath(above, 'pnpm-workspace.yaml')) || declaresJsWorkspace(joinPath(above, 'package.json')),
        ) ?? directory
      );
    }
  }
  return start;
}

/** Whether `manifest` declares a Cargo `[workspace]`. */
function declaresCargoWorkspace(manifest: string): boolean {
  const text = readToStringOk(manifest);
  if (text === undefined) return false;
  try {
    return tomlGet(parseToml(text), 'workspace') !== undefined;
  } catch {
    return false;
  }
}

/** Whether `manifest` is a `package.json` declaring `"workspaces"`. */
function declaresJsWorkspace(manifest: string): boolean {
  const text = readToStringOk(manifest);
  if (text === undefined) return false;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, 'workspaces');
  } catch {
    return false;
  }
}
