// `rustc`/`clippy`-style diagnostic formatting, in color when stdout is a
// terminal, with a picture under each report.

import type { Diagnostic } from '../lint/diagnostic.ts';
import { TOOL } from '../name.ts';
import type { Paint } from './color.ts';
import { draw } from './picture.ts';

export function renderText(
  diagnostics: readonly Diagnostic[],
  fixedAllowed: number,
  allowPath: string | undefined,
  paint: Paint,
): string {
  let out = '';
  for (const diagnostic of diagnostics) {
    out += `${paint.error(`error[${diagnostic.lint}]`)}${paint.bold(`: ${diagnostic.message}`)}\n`;
    const location = diagnostic.location;
    // rustc's shape (`file:line:column`), so IDE terminals link it.
    if (location !== undefined) out += `  ${paint.gutter('-->')} ${location.file}:${location.line}:1\n`;
    for (const note of diagnostic.notes) out += `  ${paint.gutter('=')} ${paint.bold('note:')} ${note}\n`;
    for (const line of draw(diagnostic.picture, paint)) out += `${line}\n`;
    out += '\n';
  }

  if (fixedAllowed > 0 && allowPath !== undefined) {
    const noun = fixedAllowed === 1 ? 'entry' : 'entries';
    out += `${paint.bold('note:')} ${fixedAllowed} allowed ${noun} in ${allowPath} are now fixed (run \`${TOOL} --update-allow ${allowPath}\` to tighten it)\n`;
  }

  if (diagnostics.length === 0) {
    out += `${TOOL}: ${paint.ok('ok')}\n`;
  } else {
    const noun = diagnostics.length === 1 ? 'error' : 'errors';
    out += `${TOOL}: ${paint.error(`${diagnostics.length} ${noun}`)}, well done!\n`;
  }
  return out;
}
