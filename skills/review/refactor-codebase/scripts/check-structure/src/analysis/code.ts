// Where code is written: each def's types, annotations and body, each module's
// body and each file's; who holds it and where; and the references in it, each
// with how its code uses what it names.

import { type IrDef, type IrNode, type IrType, type IrWorkspace, nodeName, walkType } from '../ir/model.ts';
import type { Language } from '../model/language.ts';
import type { NodeId } from '../model/tree.ts';
import type { Access } from './access.ts';
import { isCallee } from './access.ts';
import type { Index } from './items.ts';
import * as lang from './lang/lang.ts';
import { receiver } from './lang/receiver.ts';
import { isPlainData, isScalar, shape } from './lang/types.ts';
import type { FileId, ItemId, Program, Reference } from './program.ts';

/** Code written in one place. */
export interface Place {
  /** The def it is written in, unless it is a file's. */
  def: IrDef | undefined;
  /** The item whose code it is: `undefined` for a file's, a module's, or an
   * `impl` block's header. */
  holder: ItemId | undefined;
  from: NodeId;
  file: FileId | undefined;
  test: boolean;
  /** A benchmark's, which times what it runs as its work. */
  bench: boolean;
  language: Language | undefined;
  /** Every type written in its signature, each type inside another too. */
  types: IrType[];
  /** Its annotations, its parameters' defaults and its body. */
  nodes: IrNode[];
}

/** A member access that names nothing of the workspace, outside test code and
 * through something other than the receiver. */
export interface Unresolved {
  from: NodeId;
  file: FileId | undefined;
  /** The type the code that holds it is part of. */
  holderType: ItemId | undefined;
  member: string;
  isCall: boolean;
}

/** All the code of a workspace, and how to find its defs. */
export class Code {
  readonly index: Index;
  readonly places: Place[] = [];

  constructor(workspace: IrWorkspace, program: Program, index: Index) {
    this.index = index;
    const tree = program.tree;
    const places = this.places;
    workspace.files.forEach((file, at) => {
      if (file.body === undefined) return;
      const entry = program.files[at]!;
      places.push({
        def: undefined,
        holder: undefined,
        from: entry.module,
        file: at,
        test: entry.test || tree.isTest(entry.module),
        bench: file.bench,
        language: tree.node(entry.module).language,
        types: [],
        nodes: [file.body],
      });
    });
    workspace.defs.forEach((def, at) => {
      const item = program.items[at]!;
      const from = item.module ?? item.owner;
      const file = item.file ?? (def.file === undefined ? undefined : index.files.get(def.file));
      const language = tree.node(from).language;
      const holder = def.kind === 'package' || def.kind === 'module' || def.kind === 'impl' ? undefined : at;
      const signature: IrType[] = [];
      if (def.ty !== undefined) signature.push(def.ty);
      if (def.implements !== undefined) signature.push(def.implements);
      for (const param of def.params) if (param.ty !== undefined) signature.push(param.ty);
      signature.push(...def.bounds);
      const types = signature.flatMap(walkType);
      const bench = file !== undefined && workspace.files[file]!.bench;
      const test = def.test || (file !== undefined && program.files[file]!.test) || tree.isTest(from);
      const defaults = def.params.flatMap((param) => (param.default === undefined ? [] : [param.default]));
      places.push({
        def,
        holder,
        from,
        file,
        test,
        bench,
        language,
        types,
        nodes: [...def.annotations, ...defaults, ...(def.body === undefined ? [] : [def.body])],
      });
    });
  }

  /** Every reference, by file and line, and how the code of each uses what it
   * names. */
  references(program: Program): [Reference[], Access[]] {
    const found: [Reference, Access][] = [];
    for (const place of this.places) {
      const file = place.file;
      if (file === undefined) continue;
      const add = (symbol: string | undefined, line: number, access: Access, result: Access | undefined) => {
        const item = this.index.item(symbol);
        if (item === undefined) return;
        const reference: Reference = {
          file,
          line,
          from: place.from,
          holder: place.holder,
          item,
          copies: this.fieldCopies(program, item, access),
          test: place.test,
        };
        found.push([reference, result ?? access]);
      };
      for (const ty of place.types) add(ty.symbol, ty.line, 'copyOrRead', undefined);
      for (const root of place.nodes) {
        lang.walk(root, (node, above) => {
          if (node.ty !== undefined) {
            for (const ty of walkType(node.ty)) add(ty.symbol, ty.line, 'copyOrRead', undefined);
          }
          if (node.symbol !== undefined && lang.isUse(node)) {
            const access = lang.access(place.language, node, above);
            const result = lang.resultAccess(place.language, node, above);
            add(node.symbol, node.line, access, result);
          }
        });
      }
    }
    // A stable sort, as `sort_by_key` is.
    found.sort(([a], [b]) => a.file - b.file || a.line - b.line);
    return [found.map(([reference]) => reference), found.map(([, access]) => access)];
  }

  /** Whether code that does `access` with `field` only reads its value: its
   * type says whether a borrow or a method call can reach past it. */
  fieldCopies(program: Program, field: ItemId, access: Access): boolean {
    return program.items[field]!.kind === 'field' && this.fieldsCopy(program, [field], access);
  }

  /** Whether code that does `access` with what hands out `fields` only reads
   * every one of them. */
  fieldsCopy(program: Program, fields: readonly ItemId[], access: Access): boolean {
    const shapeOf = (field: ItemId) => {
      const ty = this.index.def(field).ty;
      return ty === undefined ? undefined : shape(ty);
    };
    const typesOf = (field: ItemId) => lang.types(program.tree.node(program.items[field]!.owner).language);
    switch (access) {
      case 'copyOrRead':
        return true;
      case 'work':
        return false;
      case 'sharedBorrow':
        return fields.every((field) => {
          const ty = shapeOf(field);
          return ty !== undefined && isPlainData(ty, typesOf(field));
        });
      case 'methodCall':
        return fields.every((field) => {
          const ty = shapeOf(field);
          return ty !== undefined && isScalar(ty, typesOf(field));
        });
    }
  }

  /** Every member access outside test code that names nothing of the
   * workspace, other than through the receiver or, for a field, a path, a type
   * query's among them. */
  unresolved(program: Program): Unresolved[] {
    const found: Unresolved[] = [];
    for (const place of this.places.filter((place) => !place.test)) {
      const holderType = place.holder === undefined ? undefined : enclosingType(program, place.holder);
      const queried = (ty: IrType): Unresolved[] =>
        lang.queriedMembers(ty).map((member) => ({
          from: place.from,
          file: place.file,
          holderType,
          member,
          isCall: false,
        }));
      for (const ty of place.types) found.push(...queried(ty));
      for (const root of place.nodes) {
        lang.walk(root, (node, above) => {
          if (node.ty !== undefined) for (const ty of walkType(node.ty)) found.push(...queried(ty));
          if (node.kind !== 'field' || this.index.item(node.symbol) !== undefined || !lang.countsUnplaced(node, above)) {
            return;
          }
          const value = node.children[0];
          if (value === undefined) return;
          const isCall = isCallee(node, above);
          const from = receiver(place.def, value);
          if (from.kind !== 'selfValue' && (isCall || from.kind !== 'path')) {
            found.push({ from: place.from, file: place.file, holderType, member: nodeName(node), isCall });
          }
        });
      }
    }
    return found;
  }
}

/** The type `item` is part of: itself, or the nearest type above it. */
function enclosingType(program: Program, item: ItemId): ItemId | undefined {
  for (let i = 0; i < 16; i++) {
    const entry = program.items[item]!;
    if (entry.kind === 'type') return item;
    if (entry.parent === undefined) return undefined;
    item = entry.parent;
  }
  return undefined;
}
