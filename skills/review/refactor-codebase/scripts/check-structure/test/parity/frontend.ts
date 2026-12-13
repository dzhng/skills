// The port's frontend run on a case in process, for the levels that compare
// parts of its IR: L2, the layout, and L3, the lowered defs. Until the
// TypeScript frontend exists, the oracle's IR is compared on its Rust part
// only.

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunError } from '../../src/cli/run.ts';
import { loadSource } from '../../src/cli/source.ts';
import { writeIr } from '../../src/ir/jsonl.ts';
import { type Language, parseLanguage } from '../../src/model/language.ts';
import { Configuration } from '../../src/workspace/configuration.ts';
import type { Case } from './corpus.ts';
import { type IrJson, type JsonObject, parseIrJson } from './project.ts';

/** The configuration and the languages a case's arguments choose. `undefined`
 * when they name a language the port does not read. */
export function choices(args: readonly string[]): { configuration: Configuration; languages: Language[] } | undefined {
  const configuration = new Configuration();
  const languages: Language[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const value = () => inline ?? args[++i] ?? '';
    switch (flag) {
      case '--target':
        configuration.target(value());
        break;
      case '--features':
      case '-F':
        configuration.addFeatures(value());
        break;
      case '--all-features':
        configuration.allFeatures();
        break;
      case '--no-default-features':
        configuration.noDefaultFeatures();
        break;
      case '--lang':
        for (const name of value().split(',')) {
          const language = parseLanguage(name);
          if (language === undefined) return undefined;
          languages.push(language);
        }
        break;
      case '--allow':
      case '--ignore':
        value();
        break;
    }
  }
  return { configuration, languages };
}

const CFG_VARIABLES = ['RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS'] as const;

/** Runs `body` with the cfg variables of `env` and none other of them set. */
export async function withCfgEnv<T>(env: Record<string, string> | undefined, body: () => Promise<T>): Promise<T> {
  const saved = CFG_VARIABLES.map((name) => process.env[name]);
  for (const name of CFG_VARIABLES) {
    if (env?.[name] === undefined) delete process.env[name];
    else process.env[name] = env[name];
  }
  try {
    return await body();
  } finally {
    CFG_VARIABLES.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
  }
}

/** The IR the port writes of `workspace`, as the oracle's case would run
 * there. */
export async function portIr(workspace: string, kase: Pick<Case, 'args' | 'env'>): Promise<IrJson | undefined> {
  const chosen = choices(kase.args);
  if (chosen === undefined) return undefined;
  return withCfgEnv(kase.env, async () => {
    const languages = chosen.languages.filter((language) => language === 'rust');
    if (chosen.languages.length > 0 && languages.length === 0) return undefined;
    try {
      return parseIrJson(writeIr(await loadSource(workspace, chosen.configuration, languages)));
    } catch (error) {
      if (error instanceof RunError) return undefined;
      throw error;
    }
  });
}

/** `ir` with only its Rust packages, their modules and their files. */
export function rustPart(ir: IrJson): IrJson {
  const packages = new Set(
    ir.defs.filter((def) => def.kind === 'package' && def.language === 'rust').map((def) => def.symbol as string),
  );
  const inRust = (symbol: string) => packages.has(symbol) || packages.has(symbol.split('::')[0]!);
  return {
    header: ir.header,
    files: ir.files.filter((file) => inRust(file.module as string)),
    defs: ir.defs.filter((def) => inRust(def.symbol as string)),
  };
}

/** The IR the oracle writes of `directory` with `args`, run with an empty
 * home and no cfg variables. */
export async function oracleIr(binary: string, directory: string, args: readonly string[]): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), 'check-structure-live-'));
  const out = join(scratch, 'out.ir');
  try {
    const child = spawn(binary, [...args, '--write-ir', out], {
      cwd: directory,
      env: { PATH: process.env.PATH ?? '', HOME: scratch, XDG_CONFIG_HOME: scratch, GIT_CONFIG_NOSYSTEM: '1' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    const stderr: Buffer[] = [];
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    const exit = await new Promise<number>((done, fail) => {
      child.on('error', fail);
      child.on('close', (code) => done(code ?? -1));
    });
    const ir = await readFile(out, 'utf8').catch(() => undefined);
    if (ir === undefined) throw new Error(`the oracle exited ${exit} and wrote no IR: ${Buffer.concat(stderr).toString('utf8')}`);
    return ir;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** What lowering writes of `ir`: each def but the packages and the modules no
 * file writes inline, and each file's body, as a def of kind `file`. */
export function loweredDefs(ir: IrJson): JsonObject[] {
  const defs = ir.defs.filter((def) => (def.kind !== 'package' && def.kind !== 'module') || def.file !== undefined);
  const bodies = ir.files
    .filter((file) => file.body !== undefined)
    .map((file) => ({ kind: 'file', name: file.path, file: file.path, body: file.body }));
  return [...defs, ...bodies];
}
