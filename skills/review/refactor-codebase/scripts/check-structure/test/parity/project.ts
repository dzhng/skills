// The projections of an IR that levels L2 and L3 compare: what the workspace
// layout decides, and what lowering decides before names are bound. They read
// the IR as plain JSON, so they work on the oracle's file as it is.

import { compareBytes, compareNumbers, compareOption, compareTuple } from '../../src/util/order.ts';

export type JsonObject = { [key: string]: unknown };

export type IrJson = { header: JsonObject; files: JsonObject[]; defs: JsonObject[] };

export function parseIrJson(text: string): IrJson {
  const [header, ...records] = text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as JsonObject);
  const ir: IrJson = { header: header ?? {}, files: [], defs: [] };
  for (const record of records) {
    if ('file' in record) ir.files.push(record.file as JsonObject);
    else if ('def' in record) ir.defs.push(record.def as JsonObject);
  }
  return ir;
}

export type LayoutFile = { path: string; module: string; lines: number; test: boolean };
export type LayoutDef = { symbol: string; name: string; file?: string; line?: number };

/** L2: each file's path, module, lines and whether it is test code, and each
 * package and module def's symbol, name and place, in the IR's order. */
export function projectLayout(ir: IrJson): { files: LayoutFile[]; defs: LayoutDef[] } {
  return {
    files: ir.files.map((file) => ({
      path: file.path as string,
      module: file.module as string,
      lines: (file.lines as number | undefined) ?? 0,
      test: file.test === true,
    })),
    defs: ir.defs
      .filter((def) => def.kind === 'package' || def.kind === 'module')
      .map((def) => ({
        symbol: def.symbol as string,
        name: def.name as string,
        ...(def.file !== undefined && { file: def.file as string }),
        ...(def.line !== undefined && { line: def.line as number }),
      })),
  };
}

export type UnboundDef = {
  file?: string;
  line?: number;
  kind: string;
  name: string;
  test?: true;
  exported?: true;
  type?: unknown;
  params?: unknown;
  body?: unknown;
  implements?: unknown;
  bounds?: unknown;
  annotations?: unknown;
};

export function leafName(name: string): string {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < name.length; i++) {
    const c = name[i];
    if (c === '<' || c === '(' || c === '[') depth++;
    else if (c === '>' || c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && c === ':' && name[i + 1] === ':') start = i + 2;
  }
  return name.slice(start);
}

/**
 * A copy of `value` with what binding writes left out, at any depth:
 * - every `symbol`;
 * - the `optional` form, which binding gives a type it finds is `Option`.
 */
export function withoutBinding(value: unknown): unknown {
  const root: { value?: unknown } = {};
  // Iterative: a body nests thousands deep.
  const stack: [unknown, (copy: unknown) => void][] = [[value, (copy) => (root.value = copy)]];
  while (stack.length > 0) {
    const [from, put] = stack.pop()!;
    if (Array.isArray(from)) {
      const copy: unknown[] = new Array(from.length);
      put(copy);
      from.forEach((item, i) => stack.push([item, (c) => (copy[i] = c)]));
    } else if (typeof from === 'object' && from !== null) {
      const copy: JsonObject = {};
      put(copy);
      for (const [key, item] of Object.entries(from)) {
        if (key === 'symbol' || (key === 'form' && item === 'optional')) continue;
        copy[key] = undefined;
        stack.push([item, (c) => (copy[key] = c)]);
      }
    } else {
      put(from);
    }
  }
  return root.value;
}

/** L3's view of one def: where it is, its kind and bare name, whether it is
 * test code and exported, and its types and code with nothing bound. An `impl`
 * block's name is binding's: lowering writes none. A lowered def projects
 * through this too. */
export function unboundDef(def: JsonObject): UnboundDef {
  const projected: UnboundDef = {
    kind: def.kind as string,
    name: def.kind === 'impl' ? '' : leafName(def.name as string),
  };
  if (def.file !== undefined) projected.file = def.file as string;
  if (def.line !== undefined) projected.line = def.line as number;
  if (def.test === true) projected.test = true;
  if (def.exported === true) projected.exported = true;
  for (const key of ['type', 'params', 'body', 'implements', 'bounds', 'annotations'] as const) {
    if (def[key] !== undefined) projected[key] = withoutBinding(def[key]);
  }
  return projected;
}

const byPlace = compareTuple<[string | undefined, number | undefined, string, string, string]>(
  compareOption(compareBytes),
  compareOption(compareNumbers),
  compareBytes,
  compareBytes,
  compareBytes,
);

/** L3: every def as `unboundDef` sees it, sorted by file, line, kind, name,
 * then the rest. */
export function projectUnbound(defs: JsonObject[]): UnboundDef[] {
  return defs
    .map(unboundDef)
    .map((def) => ({ def, key: [def.file, def.line, def.kind, def.name, JSON.stringify(def)] as const }))
    .sort((a, b) => byPlace([...a.key], [...b.key]))
    .map(({ def }) => def);
}
