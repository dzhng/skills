// How lints compare types and what copying a value of a type carries.

import type { IrType, Sharing } from '../../ir/model.ts';

/** The names of a language's types that change how a signature reads. */
export interface Types {
  /** Types that hold nothing. */
  markers: readonly string[];
  /** Types that hold one value of another type. A signature that writes the
   * held type writes the holder's. */
  holders: readonly string[];
  /** Types whose elements a signature may write as a slice of them. */
  sequences: readonly string[];
  /** Types, each with what a signature may write in its place. */
  handedOut: readonly (readonly [string, string])[];
  /** Types that lend what they were made from, each with whether what it lends
   * can be written. */
  lenders: readonly (readonly [string, boolean])[];
  /** How the names of other such types end. The first that fits decides. */
  lenderEndings: readonly (readonly [string, boolean])[];
  /** Scalar values: a method call on one cannot reach past its value. */
  scalars: readonly string[];
  /** Other types whose values are plain data: a borrow of a scalar or of one
   * of these reads a value, no matter how the owning type keeps it. */
  plain: readonly string[];
}

export const EMPTY_TYPES: Types = {
  markers: [],
  holders: [],
  sequences: [],
  handedOut: [],
  lenders: [],
  lenderEndings: [],
  plain: [],
  scalars: [],
};

/** Whether a type of this name lends what it was made from, and if so whether
 * to write. */
export function lends(types: Types, name: string): boolean | undefined {
  const named = types.lenders.find(([lender]) => lender === name);
  const found = named ?? types.lenderEndings.find(([ending]) => name.endsWith(ending));
  return found?.[1];
}

/** The shape of a value that may be absent, in any language. A signature that
 * writes the type of the value writes the optional's. */
export const OPTIONAL = 'Option';

/** A type as a lint weighs it: its path, what it is applied to, and how it is
 * held. A reference type's shape is what it refers to. */
export interface Shape {
  path: string[];
  args: Shape[];
  sharedRef: boolean;
  mutRef: boolean;
  sharing: Sharing | undefined;
}

function named(path: string[], args: Shape[]): Shape {
  return { path, args, sharedRef: false, mutRef: false, sharing: undefined };
}

function shapeName(shape: Shape): string | undefined {
  return shape.path[shape.path.length - 1];
}

const UNSHAPED = ['`', '{', '(', '<', '[', ' '];

export function shape(ty: IrType): Shape | undefined {
  const args = ty.args.filter((arg) => arg.form !== 'lifetime');
  let at = 0;
  const next = (): IrType | undefined => args[at++];
  const rest = (): IrType[] => args.slice(at);
  const form = ty.form;
  const one = (name: string, args: Shape[]) => named([name], args);
  let found: Shape | undefined;
  switch (form) {
    case 'reference':
    case 'mutable_reference':
    case 'pointer': {
      const arg = next();
      const inner = arg && shape(arg);
      if (inner === undefined) return undefined;
      inner.sharedRef = form === 'reference';
      inner.mutRef = form === 'mutable_reference' || ty.sharing === 'handle';
      found = inner;
      break;
    }
    case 'array':
    case 'slice': {
      const arg = next();
      const inner = arg && shape(arg);
      if (inner === undefined) return undefined;
      const element = [inner];
      if (ty.sharing === 'object') found = one('Array', element);
      else if (form === 'slice' && ty.sharing === 'handle') found = one('slice', element);
      else found = named([], element);
      break;
    }
    case 'tuple':
      found = named([], shapes(rest()));
      break;
    case 'results':
      found = shapes(rest()).find((part) => shapeName(part) !== 'error');
      if (found === undefined) return undefined;
      break;
    case 'union':
      found = shapes(rest()).find((part) => {
        const name = shapeName(part);
        return !(name === 'None' || name === 'NoneType');
      });
      if (found === undefined) return undefined;
      break;
    case 'intersection':
    case 'projection': {
      const arg = next();
      found = arg && shape(arg);
      if (found === undefined) return undefined;
      break;
    }
    case 'optional': {
      const arg = next();
      const inner = arg && shape(arg);
      if (inner === undefined) return undefined;
      found = one(OPTIONAL, [inner]);
      break;
    }
    case 'map': {
      const key = next();
      const keyShape = key && shape(key);
      if (keyShape === undefined) return undefined;
      const value = next();
      const valueShape = value && shape(value);
      if (valueShape === undefined) return undefined;
      found = one('Map', [keyShape, valueShape]);
      break;
    }
    case 'channel': {
      const arg = next();
      const inner = arg && shape(arg);
      found = one('chan', inner === undefined ? [] : [inner]);
      break;
    }
    case 'lifetime':
      return undefined;
    case undefined: {
      const name = ty.name;
      switch (name) {
        case 'impl':
        case 'dyn':
        case 'for':
        case '...':
        case '~':
        case 'readonly':
        case 'keyof':
        case 'some':
        case 'any': {
          const arg = next();
          found = arg && shape(arg);
          if (found === undefined) return undefined;
          break;
        }
        case '+':
          found = firstShape(rest());
          if (found === undefined) return undefined;
          break;
        case 'as': {
          next();
          const arg = next();
          found = arg && shape(arg);
          if (found === undefined) return undefined;
          break;
        }
        case '!':
          found = named([], []);
          break;
        case 'typeof': {
          const arg = next();
          if (arg === undefined || arg.name.includes('.') || arg.args.length > 0) return undefined;
          found = shape(arg);
          if (found === undefined) return undefined;
          break;
        }
        case 'new':
        case '{}':
        case '?:':
        case 'infer':
        case 'is':
        case 'asserts':
        case '<>':
        case '=>':
        case '':
          return undefined;
        default:
          if (UNSHAPED.some((c) => name.includes(c))) return undefined;
          found = named(
            name.split('::').flatMap((part) => part.split('.')),
            shapes(rest()),
          );
      }
      break;
    }
  }
  found.sharing = ty.sharing ?? found.sharing;
  return found;
}

/** Each of `types` that has a shape, in order. */
function shapes(types: IrType[]): Shape[] {
  return types.map(shape).filter((found): found is Shape => found !== undefined);
}

/** The first of `types` that has a shape. */
function firstShape(types: IrType[]): Shape | undefined {
  for (const ty of types) {
    const found = shape(ty);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Whether copying the field's value still gives access to what it keeps. */
export function isReferenceField(
  ty: IrType,
  shape: Shape | undefined,
  instances: Sharing | undefined,
  types: Types,
): boolean {
  switch (ty.sharing ?? shape?.sharing ?? instances) {
    case 'handle':
      return true;
    case 'object':
      return shape === undefined || !isPlainData(shape, types);
    case undefined:
      return false;
  }
}

/** Whether `ty` holds only plain data (numbers, text, bytes, optionally inside
 * `Option`/`Box`/`Vec`, arrays, slices, or tuples of plain data). */
export function isPlainData(ty: Shape, types: Types): boolean {
  if (ty.path.length === 0) return ty.args.every((arg) => isPlainData(arg, types));
  const name = ty.path[ty.path.length - 1]!;
  if ((name === 'Option' || name === 'Optional' || name === 'Box' || name === 'Vec') && ty.args.length === 1) {
    return isPlainData(ty.args[0]!, types);
  }
  return ty.args.length === 0 && (types.scalars.includes(name) || types.plain.includes(name));
}

/** Whether `ty` is a bare scalar primitive (not wrapped in `Option`, `Box`,
 * `Vec`, etc.), so a non-mutating method call cannot reach past its value. */
export function isScalar(ty: Shape, types: Types): boolean {
  const name = ty.path[ty.path.length - 1];
  return !ty.sharedRef && !ty.mutRef && ty.args.length === 0 && name !== undefined && types.scalars.includes(name);
}
