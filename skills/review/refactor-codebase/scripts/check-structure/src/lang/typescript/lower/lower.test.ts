// What TypeScript's lowering writes of a file: its imports and re-exports, its
// declarations, what each is `of` and whether it is exported, the types its
// signatures write, what its functions bind their locals to, and what asks to
// be bound.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type IrNode, type IrType, nodeName, walkType } from '../../../ir/model.ts';
import { asks, type Decl, type Lowered } from '../../../lower/lowered.ts';
import { Tree } from '../../../model/tree.ts';
import { loadParsers } from '../../../parse/grammars.ts';
import { runInWorker } from '../../../parse/host.ts';
import { lower } from './lower.ts';

const parsers = await loadParsers();

function lowered(name: string, source: string): Lowered {
  const module = new Tree().root();
  const file = {
    absPath: `/workspace/${name}`,
    relPath: name,
    moduleId: module,
    packageId: module,
    language: 'typescript' as const,
    isTest: false,
  };
  return lower(file, source, name.endsWith('.tsx'), parsers);
}

/** The decls named `name`, each with its index. */
function named(file: Lowered, name: string): [number, Decl][] {
  return file.decls.flatMap((decl, index): [number, Decl][] => (decl.name === name ? [[index, decl]] : []));
}

/** The first decl named `name`, and its index. */
function decl(file: Lowered, name: string): [number, Decl] {
  const found = named(file, name)[0];
  assert.ok(found, `no decl \`${name}\` among ${JSON.stringify(file.decls.map((each) => each.name))}`);
  return found;
}

/** A type as `name[arg, ..]`. */
function written(ty: IrType | undefined): string | undefined {
  if (ty === undefined) return undefined;
  if (ty.args.length === 0) return ty.name;
  return `${ty.name}[${ty.args.map(written).join(', ')}]`;
}

/** Every type the decls write, and each type inside one, that asks for a
 * symbol: their names. */
function askedTypes(file: Lowered): string[] {
  const asked: string[] = [];
  for (const { def } of file.decls) {
    const types = [...(def.ty === undefined ? [] : [def.ty]), ...def.bounds, ...def.params.flatMap((param) => (param.ty === undefined ? [] : [param.ty]))];
    for (const ty of types) {
      for (const inner of walkType(ty)) {
        if (asks(inner.symbol)) asked.push(inner.name);
      }
    }
  }
  return asked;
}

function kindAndName(node: IrNode): [string, string] {
  return [node.kind, nodeName(node)];
}

test('every import and re-export form is lowered', () => {
  const file = lowered(
    'src/imports.ts',
    `
import { A, B as C } from './x';
import Foo from './foo';
import * as ns from './ns';
import './side';
export { A, B as C } from './y';
export * from './z';
export * as all from './all';
const { a, b: bee } = require('./cjs');
const r2 = require('./r2');
`,
  );
  const imports = file.imports;
  assert.deepEqual(
    imports.map((each) => each.specifier),
    ['./x', './x', './foo', './ns', './side', './y', './y', './z', './all', './cjs', './cjs', './r2'],
  );
  const namedImports = imports.filter((each) => each.kind.kind === 'named');
  assert.equal(namedImports.length, 6);
  assert.deepEqual(namedImports[0]!.kind, { kind: 'named', name: 'A', alias: undefined });
  assert.deepEqual(namedImports[1]!.kind, { kind: 'named', name: 'B', alias: 'C' });
  assert.ok(!namedImports[0]!.reexport);
  assert.ok(namedImports[2]!.reexport && namedImports[3]!.reexport);
  assert.ok(!namedImports[4]!.reexport && !namedImports[5]!.reexport, 'CommonJS requires are imports');
  assert.deepEqual(imports[2]!.kind, { kind: 'default', alias: 'Foo' });
  assert.deepEqual(imports[3]!.kind, { kind: 'namespace', alias: 'ns' });
  assert.deepEqual(imports[4]!.kind, { kind: 'sideEffect' });
  assert.deepEqual(imports[7]!.kind, { kind: 'glob' });
  assert.ok(imports[7]!.reexport);
  assert.deepEqual(imports[8]!.kind, { kind: 'namespace', alias: 'all' });
  assert.equal(imports[9]!.kind.kind === 'named' && imports[9]!.kind.name, 'a');
  assert.deepEqual(imports[10]!.kind, { kind: 'named', name: 'b', alias: 'bee' });
  assert.deepEqual(imports[11]!.kind, { kind: 'default', alias: 'r2' });
});

test('a class writes fields, constructor fields, accessors and methods', () => {
  const file = lowered(
    'src/queue.ts',
    `
export class Queue<T> {
  private items: Item[] = [];
  public head: number = 0;
  static count = 0;
  constructor(private ring: Ring, public name: string) {}
  get size(): number { return this.items.length; }
  set size(v: number) { this.head = v; }
  push(item: Item): void { this.items.push(item); }
  peek(): Item | undefined { return this.items[0]; }
  static make(): Queue<Item> { return new Queue(); }
}
`,
  );
  const [queue, queueDecl] = decl(file, 'Queue');
  assert.equal(queueDecl.def.kind, 'type');
  assert.ok(queueDecl.def.exported);
  assert.equal(queueDecl.parent, undefined);

  const field = (name: string) => {
    const [, found] = decl(file, name);
    assert.equal(found.def.kind, 'field', `\`${name}\` is a field`);
    assert.equal(found.parent, queue, `\`${name}\` is of the class`);
    return written(found.def.ty);
  };
  assert.equal(field('items'), '[][Item]');
  assert.equal(field('head'), 'number');
  assert.equal(field('count'), undefined);
  assert.equal(field('ring'), 'Ring', 'a constructor field');
  assert.equal(field('name'), 'string');

  const [, push] = decl(file, 'push');
  assert.equal(push.def.kind, 'function');
  assert.equal(push.parent, queue);
  assert.ok(push.def.params[0]!.receiver, 'a method takes `this`');
  assert.equal(push.def.params[1]!.name, 'item');

  const [, make] = decl(file, 'make');
  assert.ok(
    make.def.params.every((param) => !param.receiver),
    'a static method takes no receiver',
  );

  const sizes = named(file, 'size');
  assert.equal(sizes.length, 2, 'a getter and a setter');
  assert.ok(sizes.every(([, size]) => size.def.params[0]!.receiver));

  const [, peek] = decl(file, 'peek');
  assert.equal(written(peek.def.ty), '|[Item, undefined]');
});

test('delete wraps an assignment without a value', () => {
  const file = lowered('src/f.ts', 'function f(x) { return delete x.y; }');
  const [, function_] = decl(file, 'f');
  const result = function_.def.body!.children[0]!.children[0]!;
  assert.deepEqual(kindAndName(result), ['op', 'delete']);
  assert.equal(result.children.length, 1, 'the effect of the removal');
  const assignment = result.children[0]!;
  assert.deepEqual(kindAndName(assignment), ['assign', 'delete']);
  assert.equal(assignment.children.length, 1, 'one place');
  const target = assignment.children[0]!;
  assert.deepEqual(kindAndName(target), ['field', 'y']);
  assert.equal(nodeName(target.children[0]!), 'x');
});

test('a template literal holds its expressions', () => {
  const file = lowered('src/f.ts', 'function f(x, y) { return `${x} ${y}`; }');
  const [, function_] = decl(file, 'f');
  const string = function_.def.body!.children[0]!.children[0]!;
  assert.deepEqual(kindAndName(string), ['lit', 'str']);
  assert.deepEqual(string.children.map(nodeName), ['x', 'y']);
});

test('interfaces, type aliases and enums are types, and members variants', () => {
  const file = lowered(
    'src/kinds.ts',
    `
export interface Shape extends Base {
  readonly kind: string;
  area(): number;
}
export type Alias<T> = { value: T } | null;
export enum Color { Red = 1, Green, Blue }
`,
  );
  const [, shape] = decl(file, 'Shape');
  assert.equal(shape.def.kind, 'type');
  assert.ok(shape.def.exported);
  assert.ok(
    shape.def.bounds.some((bound) => bound.name === 'Base'),
    'what an interface extends is a bound',
  );
  assert.equal(decl(file, 'Alias')[1].def.kind, 'type');
  const [color, colorDecl] = decl(file, 'Color');
  assert.equal(colorDecl.def.kind, 'type');
  const variants = file.decls.filter((each) => each.def.kind === 'variant');
  assert.deepEqual(
    variants.map((each) => each.name),
    ['Red', 'Green', 'Blue'],
  );
  assert.ok(variants.every((each) => each.parent === color));
});

test('functions and function constants carry signatures', () => {
  const file = lowered(
    'src/functions.ts',
    `
export function forward(q: Queue<Item>, item: Item): void { q.push(item); }
export const arrow = (x: number): number => x * 2;
const plain = function (a: string) { return helper(a); };
const value = 3;
`,
  );
  const [, forward] = decl(file, 'forward');
  assert.equal(forward.def.kind, 'function');
  assert.ok(forward.def.exported);
  assert.deepEqual(
    forward.def.params.map((param) => [param.name, written(param.ty), param.receiver]),
    [
      ['q', 'Queue[Item]', false],
      ['item', 'Item', false],
    ],
  );
  const [, arrow] = decl(file, 'arrow');
  assert.equal(arrow.def.kind, 'function', 'a const bound to a function');
  assert.ok(arrow.def.exported);
  assert.equal(written(arrow.def.ty), 'number');
  assert.equal(decl(file, 'plain')[1].def.kind, 'function');
  const [, value] = decl(file, 'value');
  assert.equal(value.def.kind, 'constant');
  assert.equal(value.def.body, undefined, "a constant's value is the module's code");
});

test('a type query keeps each member of its path', () => {
  const file = lowered('src/query.ts', 'type Value = typeof obj.property.value;');
  const value = decl(file, 'Value')[1].def.ty!.query;
  assert.ok(value, 'the expression queried');
  assert.deepEqual(kindAndName(value), ['field', 'value']);
  const property = value.children[0]!;
  assert.deepEqual(kindAndName(property), ['field', 'property']);
  assert.deepEqual(kindAndName(property.children[0]!), ['name', 'obj']);
});

test('locals are bound to their types and values', () => {
  const file = lowered(
    'src/locals.ts',
    `
function f(q: Queue, item: Item) {
  const a: number = 1;
  let b = new Queue<Item>();
  const c = make();
  const d = q.items;
  const e = b;
}
`,
  );
  const [, f] = decl(file, 'f');
  assert.deepEqual(
    f.bindings.map((binding) => binding.name),
    ['a', 'b', 'c', 'd', 'e'],
  );
  assert.equal(written(f.bindings[0]!.declared), 'number');
  const value = (index: number): IrNode => {
    const init = f.bindings[index]!.init;
    assert.ok(init?.kind === 'value', `binding ${index} has a value`);
    return init.value;
  };
  const made = value(1);
  assert.equal(made.kind, 'call');
  assert.deepEqual(kindAndName(made.children[0]!), ['other', 'new']);
  const call = value(2);
  assert.deepEqual([call.kind, ...kindAndName(call.children[0]!)], ['call', 'name', 'make']);
  const chain = value(3);
  assert.deepEqual(kindAndName(chain), ['field', 'items']);
  assert.deepEqual(kindAndName(chain.children[0]!), ['local', 'q']);
  assert.deepEqual(kindAndName(value(4)), ['local', 'b']);
});

test('TSX components parse with the TSX grammar', () => {
  const file = lowered(
    'src/App.tsx',
    `
import React from 'react';
import { Item } from './item';
export function App({ items }: Props): JSX.Element {
  return <ul>{items.map((entry) => <Item key={entry.id} />)}</ul>;
}
export const Header = () => <h1>Hi</h1>;
`,
  );
  const [, app] = decl(file, 'App');
  assert.equal(app.def.kind, 'function');
  assert.ok(app.def.exported);
  assert.ok(!app.defaultExport);
  const [, header] = decl(file, 'Header');
  assert.equal(header.def.kind, 'function');
  assert.ok(header.def.exported);
});

test('default exports mark the declaration', () => {
  const file = lowered('src/default.ts', 'export default class Service { run(): void {} }\nexport default function boot(): void {}');
  const [, service] = decl(file, 'Service');
  assert.ok(service.def.exported);
  assert.ok(service.defaultExport);
  assert.ok(decl(file, 'boot')[1].defaultExport);
});

test('exporting a local name marks its declaration', () => {
  const file = lowered(
    'src/reexport.ts',
    `
const boot = () => 1;
class Hidden {}
export { boot as default, Hidden };
`,
  );
  const [, boot] = decl(file, 'boot');
  assert.ok(boot.def.exported);
  assert.ok(boot.defaultExport);
  const [, hidden] = decl(file, 'Hidden');
  assert.ok(hidden.def.exported);
  assert.ok(!hidden.defaultExport);
});

test('signature types keep array shorthand and primitives', () => {
  const file = lowered(
    'src/getters.ts',
    `
class Store {
  private items: number[] = [];
  private head: number = 0;
  get all(): number[] { return this.items; }
  set headValue(v: number) { this.head = v; }
}`,
  );
  assert.equal(written(decl(file, 'all')[1].def.ty), '[][number]');
  const [, setter] = decl(file, 'headValue');
  assert.equal(written(setter.def.params.find((param) => !param.receiver)?.ty), 'number');
});

test('types written in signatures ask to be bound', () => {
  const file = lowered(
    'src/types.ts',
    `
import { Queue } from './queue';
export function drain(q: Queue<Item>): Ring { return q.items[0]; }
`,
  );
  const asked = askedTypes(file);
  for (const name of ['Queue', 'Item', 'Ring']) assert.ok(asked.includes(name), `${name} in ${JSON.stringify(asked)}`);
});

test('line counts and file identity are reported', () => {
  const file = lowered('src/lines.ts', 'const a = 1;\nconst b = 2;\n');
  assert.equal(file.path, 'src/lines.ts');
  assert.equal(file.language, 'typescript');
  assert.equal(file.lines, 2);
  assert.equal(file.decls.length, 2);
});

test('an expression 5,000 terms deep runs end to end on the worker stack', async () => {
  const deep = new URL('../../../../test/support/deep-typescript.ts', import.meta.url);
  assert.equal(await runInWorker(deep, ['5000']), 0);
});
