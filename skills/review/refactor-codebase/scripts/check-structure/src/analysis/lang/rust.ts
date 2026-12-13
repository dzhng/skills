// Names that affect how Rust code is read.

import { EMPTY_METHODS, type Methods } from '../access.ts';
import type { Types } from './types.ts';

/** Methods that only copy their receiver out. */
const COPIES_OUT = ['clone', 'cloned', 'copied', 'to_owned', 'load'];

/** Methods that borrow their receiver to read. */
const BORROWS = ['as_bytes', 'as_deref', 'as_path', 'as_ref', 'as_slice', 'as_str', 'borrow', 'deref'];

/** Methods that change what they are called on. */
const MUTATING = [
  'append',
  'clear',
  'dedup',
  'drain',
  'extend',
  'extend_from_slice',
  'fill',
  'insert',
  'pop',
  'push',
  'remove',
  'resize',
  'retain',
  'reverse',
  'rotate_left',
  'rotate_right',
  'set',
  'sort',
  'sort_by',
  'sort_by_key',
  'splice',
  'split_off',
  'swap',
  'swap_remove',
];

/** Calls that overwrite what they are called on through a shared reference. */
const OVERWRITES = ['replace', 'set', 'store', 'swap', 'take'];

/** Calls that only pass a value on. */
const PASSES = [
  'Ok',
  'Some',
  'as_deref',
  'as_deref_mut',
  'as_mut',
  'as_mut_slice',
  'as_path',
  'as_ref',
  'as_slice',
  'as_str',
  'borrow',
  'borrow_mut',
  'clone',
  'cloned',
  'copied',
  'deref',
  'deref_mut',
  'expect',
  'get',
  'get_mut',
  'into_inner',
  'load',
  'lock',
  'read',
  'replace',
  'set',
  'store',
  'swap',
  'take',
  'to_owned',
  'unwrap',
  'write',
];

export const METHODS: Methods = {
  ...EMPTY_METHODS,
  copies: COPIES_OUT,
  copiesWithoutArguments: ['get'],
  borrows: BORROWS,
  mutates: MUTATING,
  passes: PASSES,
  overwrites: OVERWRITES,
};

const SCALARS = ['bool', 'char', 'i8', 'i16', 'i32', 'i64', 'i128', 'u8', 'u16', 'u32', 'u64', 'u128', 'isize', 'usize', 'f32', 'f64'];

const PLAIN = [
  'str',
  'String',
  'Path',
  'PathBuf',
  'OsStr',
  'OsString',
  'CStr',
  'CString',
  'Ipv4Addr',
  'Ipv6Addr',
  'IpAddr',
  'SocketAddr',
  'Duration',
  'SystemTime',
  'Instant',
];

/** What a getter hands out for a type: what it dereferences to, or the value
 * an atomic holds. */
const HANDED_OUT: [string, string][] = [
  ['String', 'str'],
  ['PathBuf', 'Path'],
  ['OsString', 'OsStr'],
  ['CString', 'CStr'],
  ['AtomicBool', 'bool'],
  ['AtomicI8', 'i8'],
  ['AtomicI16', 'i16'],
  ['AtomicI32', 'i32'],
  ['AtomicI64', 'i64'],
  ['AtomicIsize', 'isize'],
  ['AtomicU8', 'u8'],
  ['AtomicU16', 'u16'],
  ['AtomicU32', 'u32'],
  ['AtomicU64', 'u64'],
  ['AtomicUsize', 'usize'],
];

export const TYPES: Types = {
  markers: ['PhantomData', 'PhantomPinned'],
  holders: ['Cell', 'RefCell', 'Rc', 'Arc', 'Box', 'Mutex', 'RwLock'],
  sequences: ['Vec'],
  handedOut: HANDED_OUT,
  lenders: [
    ['Ref', false],
    ['RefMut', true],
    ['impl', true],
  ],
  lenderEndings: [
    ['ReadGuard', false],
    ['Guard', true],
    ['Mut', true],
  ],
  plain: PLAIN,
  scalars: SCALARS,
};
