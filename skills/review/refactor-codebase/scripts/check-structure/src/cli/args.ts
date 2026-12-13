// The command line: what it asks for, and the usage that says how to ask.

import { type Lint, parseLint } from '../lint/diagnostic.ts';
import { type Language, parseLanguage } from '../model/language.ts';
import { TOOL } from '../name.ts';
import { rustTrim } from '../util/text.ts';
import { Configuration } from '../workspace/configuration.ts';

export type OutputFormat = 'text' | 'json';

export interface Options {
  scope: string | undefined;
  allow: string | undefined;
  updateAllow: string | undefined;
  format: OutputFormat;
  /** The languages to read; every one the workspace has, if empty. */
  languages: Language[];
  /** Lint classes to leave out of the results. */
  ignoredLints: Lint[];
  configuration: Configuration;
  /** Write the workspace's IR here instead of linting it. */
  writeIr: string | undefined;
}

export function usage(): string {
  return `usage: ${TOOL} [crate_or_mod] [--allow <path>] [--update-allow <path>]
       [--ignore <lint>]
       [--lang <rust|typescript>] [--target <triple>]
       [-F, --features <features>] [--all-features] [--no-default-features]
       [--json] [--write-ir <path>]

Runs the lints (module-cycle, tangle, field-leak, shallow-module,
wide-directory, long-file, time-in-test) on the Rust and TypeScript/JavaScript
workspace.

options:
  <crate_or_mod>               check only one crate, package, or module
  --allow <path>               suppress listed existing debt; new errors still fail
  --update-allow <path>        write current diagnostics to <path>
  --ignore <lint>              ignore a lint class; may be given more than once
                               or as a comma-separated list (e.g. wide-directory)
  --lang <lang>                read only this language: \`rust\` (\`rs\`) or
                               \`typescript\` (\`ts\`, \`js\`, \`javascript\`); may
                               be given more than once; the default reads every
                               language found
  --json                       write diagnostics as JSON to stdout
  --write-ir <path>            write the workspace's IR to <path> instead of
                               linting it
  -V, --version                print the version and exit
  -h, --help                   print this help and exit

Rust configuration, as \`cargo check --workspace\` takes it:
  --target <triple>            check for the target triple, not the host's
  -F, --features <features>    space or comma separated list of features to
                               activate; may be given more than once
  --all-features               activate all features of every member
  --no-default-features        do not activate the \`default\` feature

A run checks one Rust configuration: the host's target with default features,
unless these flags or \`RUSTFLAGS\` / \`CARGO_ENCODED_RUSTFLAGS\` choose another.
Code behind a \`cfg\` that it leaves off, such as a \`#[cfg(windows)]\` module on
Linux, is not checked: run once for each configuration that matters.

A flag's value is the next word, or follows \`=\`: \`--target=<triple>\`.
`;
}

/** The flags, and whether each takes a value. `-F` is `--features`. */
const FLAGS: readonly (readonly [string, boolean])[] = [
  ['--allow', true],
  ['--update-allow', true],
  ['--ignore', true],
  ['--lang', true],
  ['--target', true],
  ['--features', true],
  ['--all-features', false],
  ['--no-default-features', false],
  ['--json', false],
  ['--write-ir', true],
];

/** The flags that may be given more than once. */
const REPEATABLE = ['--target', '--features', '--lang', '--ignore'];

/** Reads the command line as cargo reads its own: a flag's value is the next
 * word, or follows `=` in the flag's own (`--target=<triple>`, `-F=a,b`) or
 * `-F` (`-Fa,b`); only `--target`, `--features`, `--lang` and `--ignore` may be
 * given more than once. */
export function parseArgs(args: readonly string[]): Options | { error: string } {
  const options: Options = {
    scope: undefined,
    allow: undefined,
    updateAllow: undefined,
    format: 'text',
    languages: [],
    ignoredLints: [],
    configuration: new Configuration(),
    writeIr: undefined,
  };
  const given: string[] = [];
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!;
    if (!word.startsWith('-')) {
      if (options.scope !== undefined) return { error: `unexpected argument '${word}'` };
      options.scope = word;
      continue;
    }
    const [named, attached] = splitFlag(word);
    const found = FLAGS.find(([name]) => name === named);
    if (found === undefined) return { error: `unexpected argument '${word}'` };
    const [flag, takesValue] = found;
    if (given.includes(flag) && !REPEATABLE.includes(flag)) return { error: `'${flag}' cannot be given more than once` };
    given.push(flag);
    let value: string;
    if (takesValue && attached !== undefined) value = attached;
    else if (takesValue) {
      const next = args[at + 1];
      if (next === undefined || next.startsWith('-')) return { error: `'${flag}' needs a value` };
      value = next;
      at++;
    } else if (attached !== undefined) return { error: `'${flag}' takes no value: '${attached}'` };
    else value = '';
    const configuration = options.configuration;
    switch (flag) {
      case '--allow':
        if (value === '') return { error: "'--allow' needs a path" };
        options.allow = value;
        break;
      case '--update-allow':
        if (value === '') return { error: "'--update-allow' needs a path" };
        options.updateAllow = value;
        break;
      case '--ignore':
        if (value === '') return { error: "'--ignore' needs a lint name" };
        for (const name of value.split(',').map(rustTrim)) {
          const lint = parseLint(name);
          if (lint === undefined) {
            return {
              error: `'${name}' is not a lint: use 'module-cycle', 'tangle', 'field-leak', 'shallow-module', 'wide-directory', 'long-file' or 'time-in-test'`,
            };
          }
          if (!options.ignoredLints.includes(lint)) options.ignoredLints.push(lint);
        }
        break;
      case '--lang':
        if (value === '') return { error: "'--lang' needs a language" };
        for (const name of value.split(',').filter((name) => name !== '')) {
          const language = parseLanguage(name);
          if (language === undefined) return { error: `'${name}' is not a language: use 'rust' or 'typescript'` };
          if (!options.languages.includes(language)) options.languages.push(language);
        }
        break;
      case '--target': {
        const error = configuration.target(value);
        if (error !== undefined) return { error };
        break;
      }
      case '--features':
        configuration.addFeatures(value);
        break;
      case '--all-features':
        configuration.allFeatures();
        break;
      case '--no-default-features':
        configuration.noDefaultFeatures();
        break;
      case '--json':
        options.format = 'json';
        break;
      case '--write-ir':
        if (value === '') return { error: `'${flag}' needs a path` };
        options.writeIr = value;
        break;
    }
  }
  if (options.allow !== undefined && options.updateAllow !== undefined) {
    return { error: "'--allow' and '--update-allow' cannot be given together" };
  }
  if (options.updateAllow !== undefined && options.format === 'json') {
    return { error: "'--json' and '--update-allow' cannot be given together" };
  }
  return options;
}

/** The flag `word` names, and the value written in it: `--target=<triple>`,
 * and `-F<features>` or `-F=<features>`. */
function splitFlag(word: string): [string, string | undefined] {
  if (word.startsWith('-F')) {
    const value = word.slice(2);
    return ['--features', value === '' ? undefined : value.startsWith('=') ? value.slice(1) : value];
  }
  const at = word.indexOf('=');
  return at < 0 ? [word, undefined] : [word.slice(0, at), word.slice(at + 1)];
}
