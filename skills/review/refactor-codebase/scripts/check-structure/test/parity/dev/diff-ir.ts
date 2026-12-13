// Prints how two IR files differ, grouped by file and then by def.
//
//   node test/parity/dev/diff-ir.ts <a.ir> <b.ir>
//
// Exits 0 when they are the same, 1 when they differ.

import { readFileSync } from 'node:fs';
import { compareBytes } from '../../../src/util/order.ts';
import { jsonPath } from '../compare.ts';
import { type JsonObject, parseIrJson } from '../project.ts';

const [aPath, bPath] = process.argv.slice(2);
if (aPath === undefined || bPath === undefined) {
  process.stderr.write('usage: node test/parity/dev/diff-ir.ts <a.ir> <b.ir>\n');
  process.exit(2);
}
const a = parseIrJson(readFileSync(aPath, 'utf8'));
const b = parseIrJson(readFileSync(bPath, 'utf8'));

/** Each difference, under the file it is in. */
const groups = new Map<string, string[]>();
function note(file: string, line: string): void {
  groups.set(file, [...(groups.get(file) ?? []), line]);
}

function differ(x: unknown, y: unknown): string | undefined {
  const left = JSON.stringify(x);
  const right = JSON.stringify(y);
  return left === right ? undefined : (jsonPath(left, right) ?? '$');
}

const headerAt = differ(a.header, b.header);
if (headerAt !== undefined) note('(header)', `header differs at ${headerAt}`);

function byKey(records: JsonObject[], key: string): Map<string, JsonObject[]> {
  const map = new Map<string, JsonObject[]>();
  for (const record of records) map.set(record[key] as string, [...(map.get(record[key] as string) ?? []), record]);
  return map;
}

const aFiles = byKey(a.files, 'path');
const bFiles = byKey(b.files, 'path');
for (const path of new Set([...aFiles.keys(), ...bFiles.keys()])) {
  const left = aFiles.get(path);
  const right = bFiles.get(path);
  if (left === undefined) note(path, 'file only in b');
  else if (right === undefined) note(path, 'file only in a');
  else {
    const at = differ(left, right);
    if (at !== undefined) note(path, `file record differs at ${at}`);
  }
}
if (a.files.map((f) => f.path).join('\n') !== b.files.map((f) => f.path).join('\n')) {
  note('(order)', 'files are in a different order');
}

const aDefs = byKey(a.defs, 'symbol');
const bDefs = byKey(b.defs, 'symbol');
for (const symbol of new Set([...aDefs.keys(), ...bDefs.keys()])) {
  const left = aDefs.get(symbol);
  const right = bDefs.get(symbol);
  const file = ((left ?? right)![0]!.file as string | undefined) ?? '(no file)';
  if (left === undefined) note(file, `def ${symbol}: only in b`);
  else if (right === undefined) note(file, `def ${symbol}: only in a`);
  else {
    const at = differ(left, right);
    if (at !== undefined) note(file, `def ${symbol}: differs at ${at}`);
  }
}
if (a.defs.map((d) => d.symbol).join('\n') !== b.defs.map((d) => d.symbol).join('\n')) {
  note('(order)', 'defs are in a different order');
}

if (groups.size === 0) {
  process.stdout.write('identical\n');
  process.exit(0);
}
for (const file of [...groups.keys()].sort(compareBytes)) {
  process.stdout.write(`${file}\n${groups.get(file)!.map((line) => `  ${line}\n`).join('')}`);
}
process.exit(1);
