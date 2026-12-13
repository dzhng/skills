// A run's workspace: the root above where it starts, and what each frontend
// that reads one of its languages discovers there.

import type { Language } from '../model/language.ts';
import { findWorkspaceRoot } from './root.ts';
import type { Configuration } from './configuration.ts';
import { type Frontend, WorkspaceLayout } from './layout.ts';

export type Loaded = { layout: WorkspaceLayout; frontends: Frontend[] };

/** Discover the workspace whose root is above `start`, out of the languages in
 * `languages`, every language it has if that is empty, with the frontends of
 * `all` that read them. Throws an `Error` whose message is the tool's. */
export function loadWorkspace(
  start: string,
  configuration: Configuration,
  languages: readonly Language[],
  all: readonly Frontend[],
): Loaded {
  const root = findWorkspaceRoot(start);
  const frontends = all.filter(
    (frontend) => (languages.length === 0 || languages.includes(frontend.language())) && frontend.detect(root),
  );
  if (frontends.length === 0) {
    const asked = languages.length === 0 ? 'Rust or TypeScript' : languages.join(' or ');
    throw new Error(`no ${asked} workspace found in \`${root}\``);
  }
  const layout = new WorkspaceLayout(root);
  for (const frontend of frontends) frontend.discover(root, configuration, layout);
  return { layout, frontends };
}
