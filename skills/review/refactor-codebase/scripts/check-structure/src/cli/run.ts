// A run: read the workspace, lint it, and report, write the allow file or
// write the IR.

import { AllowList } from '../allow.ts';
import { analyze } from '../analysis/analyze.ts';
import { writeIr } from '../ir/jsonl.ts';
import type { IrWorkspace } from '../ir/model.ts';
import { check, resolveNode } from '../lint/check.ts';
import type { Language } from '../model/language.ts';
import { TOOL } from '../name.ts';
import { colorEnabled, Paint } from '../report/color.ts';
import { renderJson } from '../report/json.ts';
import { renderText } from '../report/text.ts';
import type { Configuration } from '../workspace/configuration.ts';
import type { Options } from './args.ts';
import { InvalidUtf8, type Io, ioErrorMessage, readText } from './io.ts';

/** Why a run cannot go on: reported as `check-structure: <message>`, with exit
 * code 2. */
export class RunError extends Error {}

/** Reads the workspace in `directory` into its IR, or throws a `RunError`. */
export type LoadWorkspace = (
  directory: string,
  configuration: Configuration,
  languages: readonly Language[],
) => Promise<IrWorkspace>;

/** Runs with `options`: 0 when nothing is reported, 1 when something is, 2 when
 * the run fails. */
export async function run(options: Options, io: Io, loadWorkspace: LoadWorkspace): Promise<0 | 1 | 2> {
  try {
    return (await lint(options, io, loadWorkspace)) ? 0 : 1;
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    io.stderr(`${TOOL}: ${error.message}\n`);
    return 2;
  }
}

async function lint(options: Options, io: Io, loadWorkspace: LoadWorkspace): Promise<boolean> {
  const directory = io.cwd;
  if (options.writeIr !== undefined) {
    const path = options.writeIr;
    const workspace = await loadWorkspace(directory, options.configuration, options.languages);
    try {
      io.writeFile(path, writeIr(workspace));
    } catch (error) {
      throw new RunError(`cannot write ${path}: ${ioErrorMessage(error)}`);
    }
    io.stderr(`${TOOL}: wrote the IR of ${workspace.files.length} files and ${workspace.defs.length} defs to ${path}\n`);
    return true;
  }
  const workspace = await loadWorkspace(directory, options.configuration, options.languages);
  const program = analyze(workspace);
  let scope: number | undefined;
  if (options.scope !== undefined) {
    scope = resolveNode(program, options.scope);
    if (scope === undefined) throw new RunError(`${options.scope}: no such crate or module`);
  }
  const all = check(program, scope).filter((diagnostic) => !options.ignoredLints.includes(diagnostic.lint));

  if (options.updateAllow !== undefined) {
    writeAllow(io, AllowList.fromDiagnostics(all), options.updateAllow);
    io.stderr(`${TOOL}: wrote ${all.length} entries to ${options.updateAllow}\n`);
    return true;
  }

  let reported = all;
  let fixedAllowed = 0;
  const allowShown = options.allow;
  if (options.allow !== undefined) {
    const allow = readAllow(io, options.allow);
    fixedAllowed = allow.fixedCount(all, options.ignoredLints);
    reported = all.filter((diagnostic) => !allow.isAllowed(diagnostic));
  }

  switch (options.format) {
    case 'text':
      io.stdout(renderText(reported, fixedAllowed, allowShown, new Paint(colorEnabled(io.env, io.stdoutIsTerminal))));
      break;
    case 'json':
      io.stdout(renderJson(reported, fixedAllowed, allowShown));
      break;
  }
  return reported.length === 0;
}

function readAllow(io: Io, path: string): AllowList {
  let text: string;
  try {
    text = readText(io, path);
  } catch (error) {
    throw new RunError(`${path}: ${error instanceof InvalidUtf8 ? error.message : ioErrorMessage(error)}`);
  }
  const allow = AllowList.parse(text);
  if (typeof allow === 'number') throw new RunError(`${path}:${allow}: invalid allowlist entry`);
  return allow;
}

function writeAllow(io: Io, allow: AllowList, path: string): void {
  const parent = parentOf(path);
  if (parent !== undefined && parent !== '') {
    try {
      io.makeDirectory(parent);
    } catch (error) {
      throw new RunError(`${parent}: ${ioErrorMessage(error)}`);
    }
  }
  try {
    io.writeFile(path, allow.toText());
  } catch (error) {
    throw new RunError(`${path}: ${ioErrorMessage(error)}`);
  }
}

/** `Path::parent`: the path without its last component; `''` for a bare name,
 * and none for a root. */
function parentOf(path: string): string | undefined {
  const trimmed = path.replace(/\/+$/, '');
  if (trimmed === '') return undefined;
  const at = trimmed.lastIndexOf('/');
  if (at < 0) return '';
  return trimmed.slice(0, at).replace(/\/+$/, '') || '/';
}
