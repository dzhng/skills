// Forwarders call a workspace function with their parameters or receiver.
// Accessors hand out or store fields of their type. Their signatures say which
// field types can cross the boundary and whether the values are lent or
// copied. Methods written for a trait or interface are skipped.
//
// Chains of forwarders are kept acyclic.

import { type IrType, walkType } from '../ir/model.ts';
import type { Language } from '../model/language.ts';
import type { Access } from './access.ts';
import type { Code } from './code.ts';
import { type Body, body } from './lang/body.ts';
import * as lang from './lang/lang.ts';
import { isReferenceField, lends, OPTIONAL, type Shape, shape, type Types } from './lang/types.ts';
import type { ItemId, Program, Wrapper } from './program.ts';

/** Every wrapper of the workspace. */
export function find(program: Program, code: Code): Map<ItemId, Wrapper> {
  const bodies: [ItemId, Body][] = [];
  program.items.forEach((item, at) => {
    if (item.kind === 'function' && !item.traitImpl) bodies.push([at, body(language(program, at), code.index.def(at))]);
  });
  const wrappers = new Map<ItemId, Wrapper>();
  for (const [item, found] of bodies) {
    const wrapper = forwarder(program, code, item, found, wrappers);
    if (wrapper !== undefined) wrappers.set(item, wrapper);
  }
  for (const [item, found] of bodies) {
    if (wrappers.has(item) || found.computes) continue;
    const wrapper = accessor(program, code, item, found);
    if (wrapper !== undefined) wrappers.set(item, wrapper);
  }
  return wrappers;
}

function language(program: Program, item: ItemId): Language | undefined {
  return program.tree.node(program.items[item]!.owner).language;
}

function forwarder(
  program: Program,
  code: Code,
  item: ItemId,
  found: Body,
  wrappers: Map<ItemId, Wrapper>,
): Wrapper | undefined {
  const forwarding = found.forwarding;
  if (forwarding === undefined) return undefined;
  const target = code.index.item(forwarding.callee.symbol);
  if (target === undefined) return undefined;
  const function_ = program.items[target]!;
  if (target === item || function_.kind !== 'function') return undefined;
  // A method is reached through a value of its type, not of a module.
  if (forwarding.callee.kind === 'field' && function_.parent === undefined) return undefined;
  const fields: ItemId[] = [];
  if (forwarding.fields.length > 0) {
    const parent = program.items[item]!.parent;
    if (parent === undefined) return undefined;
    if (program.items[parent]!.kind !== 'type') return undefined;
    for (const node of forwarding.fields) {
      const field = code.index.item(node.symbol);
      if (field === undefined) return undefined;
      if (program.items[field]!.kind !== 'field') return undefined;
      fields.push(field);
    }
    const first = program.items[fields[0]!]!;
    if (first.parent !== parent) return undefined;
  }
  if (reaches(wrappers, target, item)) return undefined;
  return { kind: 'forwarder', target, fields };
}

/** Whether following forwarders from `from` reaches `to`. */
function reaches(wrappers: Map<ItemId, Wrapper>, from: ItemId, to: ItemId): boolean {
  let at = from;
  for (let i = 0; i < 1024; i++) {
    if (at === to) return true;
    const wrapper = wrappers.get(at);
    if (wrapper?.kind !== 'forwarder') return false;
    at = wrapper.target;
  }
  return false;
}

function accessor(program: Program, code: Code, item: ItemId, found: Body): Wrapper | undefined {
  const candidate = found.accessor;
  if (candidate === undefined) return undefined;
  const function_ = program.items[item]!;
  if (!function_.takesSelf || candidate.ops.size === 0) return undefined;
  const parent = function_.parent;
  if (parent === undefined) return undefined;
  if (program.items[parent]!.kind !== 'type') return undefined;
  const def = code.index.def(item);
  const passing = def.params[0]?.passing;
  const types = lang.types(language(program, item));
  const signature: IrType[] = [];
  if (def.ty !== undefined) signature.push(def.ty);
  for (const param of def.params) if (param.ty !== undefined) signature.push(param.ty);
  const written: [IrType, Shape | undefined][] = signature.flatMap(walkType).map((ty) => [ty, shape(ty)]);
  const whole = passing === 'owned';
  const lendsToWrite =
    candidate.lendsToWrite ||
    (def.ty !== undefined &&
      walkType(def.ty).some(
        (part) => part.form === 'mutable_reference' || part.form === 'pointer' || lends(types, lang.last(part.name)) === true,
      ));
  const writes = candidate.ops.values().some((op) => op.write);
  const toRead = passing === 'shared_borrow' && !writes && !lendsToWrite;
  const copiesOut =
    (passing === 'shared_borrow' || passing === 'copy') &&
    !writes &&
    !lendsToWrite &&
    def.ty !== undefined &&
    !walkType(def.ty).some(
      (part) =>
        part.form === 'reference' ||
        part.form === 'mutable_reference' ||
        part.form === 'pointer' ||
        part.form === 'lifetime' ||
        lends(types, lang.last(part.name)) !== undefined ||
        shares(code, types, part, shape(part)),
    );

  const lent: ItemId[] = [];
  let copied: ItemId[] = [];
  for (const op of candidate.ops.values()) {
    const field = code.index.item(op.field);
    if (field === undefined) return undefined;
    const entry = program.items[field]!;
    if (entry.kind !== 'field' || entry.parent !== parent) return undefined;
    const ty = code.index.def(field).ty;
    const fieldShape = ty === undefined ? undefined : shape(ty);
    if (ty !== undefined && !typeMentioned(types, written, ty, fieldShape)) return undefined;
    const lendsIt =
      !whole &&
      !copiesOut &&
      (op.lent ||
        (op.sharedBorrow && !code.fieldCopies(program, field, 'sharedBorrow')) ||
        (ty !== undefined && shares(code, types, ty, fieldShape)));
    if (lendsIt) {
      if (!lent.includes(field)) lent.push(field);
      copied = copied.filter((other) => other !== field);
    } else if (!lent.includes(field) && !copied.includes(field)) {
      copied.push(field);
    }
  }
  return { kind: 'accessor', lent, copied, toRead };
}

/** Whether copying a value still shares what it holds. */
function shares(code: Code, types: Types, ty: IrType, tyShape: Shape | undefined): boolean {
  let inner = ty;
  while (
    inner.form === 'optional' ||
    (inner.symbol === undefined && inner.name === 'Optional' && inner.args.length === 1)
  ) {
    const arg = inner.args[0];
    if (arg === undefined) break;
    inner = arg;
  }
  const item = code.index.item(inner.symbol);
  const instances = item === undefined ? undefined : code.index.def(item).instances;
  return isReferenceField(ty, tyShape, instances, types);
}

/** Whether the signature writes the field type or what it hands out. */
function typeMentioned(
  types: Types,
  written: [IrType, Shape | undefined][],
  field: IrType,
  fieldShape: Shape | undefined,
): boolean {
  if (written.length === 0) return true;
  if (fieldShape === undefined) return written.some(([ty]) => sameType(ty, field));
  const peeled = peelHolder(types, fieldShape);
  const name = peeled.path[peeled.path.length - 1];
  const handedOut = types.handedOut.find(([from]) => from === name)?.[1];
  const sequence = name !== undefined && types.sequences.includes(name);
  return written.some(([ty, candidate]) => {
    if (candidate === undefined) return false;
    return (
      sameShape(candidate, fieldShape) ||
      sameShape(candidate, peeled) ||
      (handedOut !== undefined && candidate.path[candidate.path.length - 1] === handedOut) ||
      (sequence &&
        ty.form === 'slice' &&
        candidate.args.length === 1 &&
        peeled.args.length === 1 &&
        sameShape(candidate.args[0]!, peeled.args[0]!))
    );
  });
}

function sameType(left: IrType, right: IrType): boolean {
  return (
    left.name === right.name &&
    left.form === right.form &&
    left.args.length === right.args.length &&
    left.args.every((arg, at) => sameType(arg, right.args[at]!))
  );
}

/** Whether two types have the same shape once references are taken off. */
function sameShape(left: Shape, right: Shape): boolean {
  return (
    left.path.length === right.path.length &&
    left.path.every((part, at) => part === right.path[at]) &&
    left.args.length === right.args.length &&
    left.args.every((arg, at) => sameShape(arg, right.args[at]!))
  );
}

function peelHolder(types: Types, shape: Shape): Shape {
  for (;;) {
    const name = shape.path[shape.path.length - 1];
    if (shape.args.length !== 1 || name === undefined || !(name === OPTIONAL || types.holders.includes(name))) return shape;
    shape = shape.args[0]!;
  }
}

/** Where code reads only what an accessor that lends to read hands out,
 * directly or through forwarders, it reads only the fields it lends. */
export function relax(program: Program, code: Code, accesses: readonly Access[]): void {
  accesses.forEach((access, index) => {
    let item = program.references[index]!.item;
    for (let i = 0; i < 256; i++) {
      const wrapper = program.wrappers.get(item);
      if (wrapper?.kind !== 'forwarder') break;
      item = wrapper.target;
    }
    const wrapper = program.wrappers.get(item);
    if (wrapper?.kind === 'accessor' && wrapper.toRead && wrapper.lent.length > 0) {
      program.references[index]!.copies = code.fieldsCopy(program, wrapper.lent, access);
    }
  });
}
