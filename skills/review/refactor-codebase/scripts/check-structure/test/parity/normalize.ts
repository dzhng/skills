// The permitted differences between the oracle and the port, and nothing
// else. Each rule rewrites the oracle's form and the port's form of one
// difference to the same text, and leaves everything else as it is.
//
// The fifth permitted difference, how long a run takes, needs no rule: no
// output records it.

import { TOOL } from '../../src/name.ts';
import type { Case } from './corpus.ts';
import type { Outputs } from './oracle.ts';

/** The oracle's name, where its output writes it. */
const UPSTREAM = 'deslop-please';

/** Whose outputs a rule rewrites. */
export type Side = 'oracle' | 'port';

export type Rule = {
  name: string;
  applies: (kase: Case) => boolean;
  apply: (outputs: Outputs, side: Side) => Outputs;
};

const always = () => true;

function onStreams(rewrite: (text: string) => string): (outputs: Outputs) => Outputs {
  return (outputs) => ({ ...outputs, stdout: rewrite(outputs.stdout), stderr: rewrite(outputs.stderr) });
}

export const rules: Rule[] = [
  // 3. Dropped surface: whatever the oracle does with it, the port rejects it
  // as unknown, an argument or a language, and exits 2 having read nothing.
  {
    name: 'dropped-surface',
    applies: (kase) => kase.tags?.includes('dropped') ?? false,
    apply: (outputs, side) => (side === 'oracle' || rejected(outputs) ? REJECTED : outputs),
  },
  // 1. The IR header names its producer.
  {
    name: 'producer',
    applies: always,
    apply: (outputs) =>
      outputs.ir === undefined
        ? outputs
        : {
            ...outputs,
            ir: outputs.ir.replace(new RegExp(`^(\\{"version":\\d+,"producer":)"${UPSTREAM}"\\}\\n`), `$1"${TOOL}"}\n`),
          },
  },
  // 2. The tool's name in what people read. The usage, which also lists the
  // dropped flags and languages, is compared only for where it is printed.
  {
    name: 'usage',
    applies: always,
    apply: onStreams((text) => text.replace(new RegExp(`^usage: (${UPSTREAM}|${TOOL}) [^]*`, 'm'), 'usage: <usage>\n')),
  },
  {
    name: 'version',
    applies: always,
    apply: (outputs) => ({
      ...outputs,
      stdout: outputs.stdout.replace(new RegExp(`^(${UPSTREAM}|${TOOL}) \\d+\\.\\d+\\.\\d+\\n$`), `${TOOL} <version>\n`),
    }),
  },
  {
    name: 'message-prefix',
    applies: always,
    apply: onStreams((text) => text.replaceAll(new RegExp(`^${UPSTREAM}: `, 'gm'), `${TOOL}: `)),
  },
  {
    name: 'fixed-note',
    applies: always,
    apply: onStreams((text) =>
      text.replaceAll(new RegExp(`now fixed \\(run \`${UPSTREAM} --update-allow `, 'g'), `now fixed (run \`${TOOL} --update-allow `),
    ),
  },
  {
    name: 'allow-header',
    applies: always,
    apply: (outputs) =>
      outputs.allow === undefined
        ? outputs
        : {
            ...outputs,
            allow: outputs.allow.replace(
              new RegExp(`^# Existing architectural debt suppressed by \`${UPSTREAM} --allow\`\\.\\n`),
              `# Existing architectural debt suppressed by \`${TOOL} --allow\`.\n`,
            ),
          },
  },
  // 3. Messages that list the languages the tool reads.
  {
    name: 'language-list',
    applies: always,
    apply: onStreams((text) =>
      text
        .replace(/^(.*'[^']*' is not a language: use ).*$/m, '$1<languages>')
        .replace(
          /^(.*: no )(?:Rust, TypeScript, Go, Python, Swift, Java or Kotlin|Rust or TypeScript)( workspace found in )/m,
          '$1<languages>$2',
        ),
    ),
  },
  // 4. A workspace whose nearest manifest is Go's, Python's, Swift's or a
  // JVM build's may have its root elsewhere.
  {
    name: 'foreign-root',
    applies: (kase) => kase.tags?.includes('foreign-root') ?? false,
    apply: onStreams((text) => text.replace(/( workspace found in )`[^`\n]*`/, '$1`<root>`')),
  },
];

/** What a run on dropped surface normalizes to. */
const REJECTED: Outputs = { exit: 2, stdout: '', stderr: 'rejected as unknown\n' };

/** Whether a run rejected an argument it does not know, before reading
 * anything. */
function rejected(outputs: Outputs): boolean {
  const [first] = outputs.stderr.split('\n');
  return (
    outputs.exit === 2 &&
    outputs.stdout === '' &&
    outputs.ir === undefined &&
    outputs.allow === undefined &&
    new RegExp(`^${TOOL}: (unexpected argument '|'[^']*' is not a language: )`).test(first!)
  );
}

/** `outputs`, by `side`, with every rule that applies to `kase` applied. */
export function normalize(outputs: Outputs, kase: Case, side: Side): Outputs {
  return rules.reduce((out, rule) => (rule.applies(kase) ? rule.apply(out, side) : out), outputs);
}

/** The IR with only its header normalized, as level L4 compares it. */
export function normalizeIrHeader(ir: string): string {
  return rules.find((rule) => rule.name === 'producer')!.apply({ exit: 0, stdout: '', stderr: '', ir }, 'port').ir!;
}
