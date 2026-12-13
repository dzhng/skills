// Names that affect how TypeScript code is read.

import { EMPTY_METHODS, type Methods } from '../access.ts';
import { EMPTY_TYPES, type Types } from './types.ts';

/** Methods of JavaScript's collections that change what they are called on. */
const MUTATING = ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'set', 'delete', 'clear', 'add'];

export const METHODS: Methods = { ...EMPTY_METHODS, mutates: MUTATING };

const SCALARS = ['number', 'string', 'boolean', 'bigint', 'symbol'];

export const TYPES: Types = { ...EMPTY_TYPES, scalars: SCALARS, plain: ['Date', 'RegExp'] };
