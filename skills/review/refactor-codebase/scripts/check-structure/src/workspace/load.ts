// A run's workspace: the root above where it starts, and what each frontend
// that reads one of its languages discovers there.

import { readFileSync } from 'node:fs';
import type { Lowered } from '../lower/lowered.ts';
import type { Language } from '../model/language.ts';
import { decodeLossy } from '../util/text.ts';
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

/** Every file of `layout`, lowered by the frontend of its language. A file that
 * is not valid UTF-8 is read lossily, not dropped as empty: a decode error must
 * not cost it its diagnostics. */
export function lowerFiles(layout: WorkspaceLayout, frontends: readonly Frontend[], configuration: Configuration): Lowered[] {
  return layout.files.map((file) => {
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(file.absPath);
    } catch {
      bytes = new Uint8Array();
    }
    const frontend = frontends.find((each) => each.language() === file.language);
    if (frontend === undefined) throw new Error('every discovered file is in a language a frontend reads');
    return frontend.lowerFile(file, decodeLossy(bytes), configuration);
  });
}
