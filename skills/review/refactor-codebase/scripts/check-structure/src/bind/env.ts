// The types of a def's locals, and what a path or a member written in it
// names.
//
// Every def gets an environment from its receiver, its parameters and its
// locals, each typed by what it is declared as or bound to: a struct literal, a
// call's result, a field reached through another local. That is what makes
// `q.push(x)` name `Queue::push` rather than nothing, and what lets a chain of
// fields reach a field of a field's type.

import { type IrNode, nodeName } from '../ir/model.ts';
import type { Decl, Import, Init } from '../lower/lowered.ts';
import type { Language } from '../model/language.ts';
import type { NodeId } from '../model/tree.ts';
import { firstChar, isUppercase } from '../util/text.ts';
import { type Binder, scopeOf } from './binder.ts';
import { moduleMember, resolvePath } from './scope.ts';
import { resolveAlias, resolveWritten, selfType, writtenIn } from './types.ts';

/** A local's name, and the workspace type it holds. */
export type Env = Map<string, number>;

/** What a value a member is reached through is, as written. */
export type Recv =
  | { kind: 'self' }
  | { kind: 'local'; name: string }
  | { kind: 'path'; segments: string[] }
  | { kind: 'chain'; base: Recv; fields: string[] }
  | { kind: 'call'; callee: Callee }
  | { kind: 'unknown' };

/** What a call calls, as written. */
export type Callee = { kind: 'path'; segments: string[] } | { kind: 'method'; receiver: Recv; method: string };

/** What gives a local its value, as far as its type goes. */
type Value =
  | { kind: 'struct'; path: string[] }
  | { kind: 'call'; callee: Callee }
  | { kind: 'chain'; base: Recv; fields: string[] }
  | { kind: 'var'; name: string };

/** What a value evaluates to, when it is a type or a module of the workspace. */
type Found = { kind: 'type'; ty: number } | { kind: 'module'; node: NodeId };

const UNKNOWN: Recv = { kind: 'unknown' };

/** How the code of one def is read: its language, and what its file
 * imports. */
export class Reader {
  readonly language: Language;
  readonly imports: readonly Import[];

  constructor(language: Language, imports: readonly Import[]) {
    this.language = language;
    this.imports = imports;
  }

  /** Whether `import * as name` binds `name`. */
  private namespace(name: string): boolean {
    return this.imports.some(
      (import_) => !import_.reexport && import_.kind.kind === 'namespace' && import_.kind.alias === name,
    );
  }

  /** A path's segments: `a::b::C` in Rust, `a.b.C` in TypeScript. */
  segments(name: string): string[] {
    if (name === '') return [];
    return name.split(this.language === 'rust' ? '::' : '.');
  }

  /** What a node wraps without changing what it names, as a receiver: in Rust
   * a borrow, a dereference, a unary operator, an index, `?` or `.await`. */
  private wrapped(node: IrNode): IrNode | undefined {
    let wraps: boolean;
    switch (node.kind) {
      case 'deref':
      case 'ref':
      case 'address':
      case 'propagate':
        wraps = true;
        break;
      case 'await':
        wraps = true;
        break;
      case 'index':
        wraps = this.language === 'rust';
        break;
      case 'op':
        wraps = this.language === 'rust' && node.children.length === 1 && !nodeName(node).endsWith('!');
        break;
      default:
        wraps = false;
    }
    return wraps ? node.children[0] : undefined;
  }

  /** What `node` is, as the value a member is reached through. */
  receiver(node: IrNode): Recv {
    const name = nodeName(node);
    if (this.language === 'typescript' && (node.kind === 'name' || node.kind === 'local')) {
      // A TypeScript name is a path when it is a class's, as its capital says,
      // or a module's an `import * as` binds.
      if (node.kind === 'local' && name === 'this') return { kind: 'self' };
      const first = firstChar(name);
      if ((first !== undefined && isUppercase(first)) || this.namespace(name)) {
        return { kind: 'path', segments: this.segments(name) };
      }
      return { kind: 'local', name };
    }
    switch (node.kind) {
      case 'local':
        return name === 'self' ? { kind: 'self' } : { kind: 'local', name };
      case 'name':
        return name.includes('::') || node.children.length > 0
          ? { kind: 'path', segments: this.segments(name) }
          : { kind: 'local', name };
      case 'field': {
        const chain = this.chain(node);
        return chain === undefined ? UNKNOWN : { kind: 'chain', base: chain[0], fields: chain[1] };
      }
      case 'call': {
        const function_ = node.children[0];
        return function_ === undefined ? UNKNOWN : { kind: 'call', callee: this.callee(function_) };
      }
      default: {
        const inner = this.wrapped(node);
        return inner === undefined ? UNKNOWN : this.receiver(inner);
      }
    }
  }

  /** A chain of fields, outermost last, and what it starts from. */
  private chain(node: IrNode): [Recv, string[]] | undefined {
    const fields: string[] = [];
    let current: IrNode | undefined = node;
    while (current.kind === 'field') {
      fields.push(nodeName(current));
      current = current.children[0];
      if (current === undefined) return undefined;
    }
    fields.reverse();
    return [this.receiver(current), fields];
  }

  callee(node: IrNode): Callee {
    switch (node.kind) {
      case 'field': {
        const value = node.children[0];
        return { kind: 'method', receiver: value === undefined ? UNKNOWN : this.receiver(value), method: nodeName(node) };
      }
      case 'name':
        return { kind: 'path', segments: this.segments(nodeName(node)) };
      case 'local':
        if (this.language === 'typescript') return { kind: 'path', segments: [nodeName(node)] };
        break;
      // `new X()` calls what `X` names.
      case 'other':
        if (this.language === 'typescript' && nodeName(node) === 'new') {
          const made = node.children[0];
          return made === undefined ? { kind: 'path', segments: [] } : this.callee(made);
        }
        break;
    }
    return { kind: 'path', segments: [] };
  }

  value(node: IrNode): Value | undefined {
    if (this.language === 'typescript') return this.typescriptValue(node);
    switch (node.kind) {
      case 'new':
        return { kind: 'struct', path: this.segments(nodeName(node)) };
      case 'call': {
        const function_ = node.children[0];
        return function_ === undefined ? undefined : { kind: 'call', callee: this.callee(function_) };
      }
      case 'field': {
        const chain = this.chain(node);
        return chain === undefined ? undefined : { kind: 'chain', base: chain[0], fields: chain[1] };
      }
      case 'local':
      case 'name': {
        const name = nodeName(node);
        return node.children.length === 0 && !name.includes('::') && name !== 'self' ? { kind: 'var', name } : undefined;
      }
      case 'ref':
      case 'address': {
        const inner = node.children[0];
        return inner === undefined ? undefined : this.value(inner);
      }
      default: {
        const inner = this.wrapped(node);
        return inner === undefined ? undefined : this.value(inner);
      }
    }
  }

  /** A TypeScript value, as far as its type goes: what `new` makes, what a
   * call returns, a chain of members, or another variable. An awaited value's
   * type needs more than the expression that yields it. */
  private typescriptValue(node: IrNode): Value | undefined {
    switch (node.kind) {
      case 'call': {
        const callee = node.children[0];
        if (callee === undefined) return undefined;
        const made = callee.children[0];
        if (
          made !== undefined &&
          callee.kind === 'other' &&
          nodeName(callee) === 'new' &&
          (made.kind === 'name' || made.kind === 'local')
        ) {
          return { kind: 'struct', path: this.segments(nodeName(made)) };
        }
        return { kind: 'call', callee: this.callee(callee) };
      }
      case 'field': {
        const chain = this.chain(node);
        return chain === undefined ? undefined : { kind: 'chain', base: chain[0], fields: chain[1] };
      }
      case 'local':
      case 'name':
        return nodeName(node) !== 'this' ? { kind: 'var', name: nodeName(node) } : undefined;
      default:
        return undefined;
    }
  }
}

/** The types `decl`'s code can name: `self`, its parameters, and each of its
 * locals in the order they are written. */
export function localEnv(binder: Binder, file: number, decl: Decl, entry: number, reader: Reader): Env {
  const module = scopeOf(binder, file, decl.scope);
  const env: Env = new Map();
  const self = selfType(binder, entry);
  if (self !== undefined) {
    env.set('Self', self);
    env.set('self', self);
    env.set('this', self);
  }
  for (const param of decl.def.params) {
    if (param.receiver) continue;
    const ty = param.ty === undefined ? undefined : writtenIn(binder, file, param.ty);
    if (ty === undefined) continue;
    const resolved = resolveWritten(binder, module, ty, self);
    if (resolved !== undefined) env.set(param.name, resolved);
  }
  for (const binding of decl.bindings) {
    const declared = binding.declared === undefined ? undefined : writtenIn(binder, file, binding.declared);
    let resolved: number | undefined;
    if (declared !== undefined) resolved = resolveWritten(binder, module, declared, self);
    else if (binding.init !== undefined) resolved = initType(binder, reader, module, env, binding.init);
    if (resolved !== undefined) env.set(binding.name, resolved);
  }
  return env;
}

function initType(binder: Binder, reader: Reader, module: NodeId, env: Env, init: Init): number | undefined {
  switch (init.kind) {
    case 'value': {
      const value = reader.value(init.value);
      if (value === undefined) return undefined;
      switch (value.kind) {
        case 'struct':
          return typeFromPath(binder, module, env, value.path);
        case 'call':
          return calleeReturn(binder, module, env, value.callee);
        case 'chain': {
          const found = evalReceiver(binder, module, env, { kind: 'chain', base: value.base, fields: value.fields });
          return found?.kind === 'type' ? found.ty : undefined;
        }
        case 'var':
          return env.get(value.name);
      }
      break;
    }
    case 'tupleElement': {
      const value = reader.value(init.call);
      if (value?.kind !== 'call') return undefined;
      const function_ = resolveCallee(binder, module, env, value.callee);
      if (function_ === undefined) return undefined;
      return binder.returnTupleTypes.get(function_)?.[init.index];
    }
    case 'variantPayload': {
      const variant = resolvePathInEnv(binder, module, env, init.path);
      if (variant === undefined) return undefined;
      const field = binder.typeFields.get(variant)?.get(String(init.index));
      return field === undefined ? undefined : binder.fieldTypes.get(field);
    }
  }
}

function typeFromPath(binder: Binder, module: NodeId, env: Env, path: string[]): number | undefined {
  if (path.length === 1) {
    const name = path[0]!;
    const ty = env.get(name);
    if (ty !== undefined) return ty;
    if (name === 'Self') return env.get('self');
  }
  return resolveWritten(binder, module, { path, args: [] }, undefined);
}

function resolvePathInEnv(binder: Binder, module: NodeId, env: Env, segments: readonly string[]): number | undefined {
  if (segments.length === 2 && segments[0] === 'Self') {
    const ty = env.get('self');
    if (ty === undefined) return undefined;
    return memberOfType(binder, ty, segments[1]!, true);
  }
  return resolvePath(binder, module, segments);
}

/** The def a path written as code names: `Self` is the type `self` is, and a
 * local's name names no def. */
export function pathRef(binder: Binder, module: NodeId, env: Env, segments: readonly string[]): number | undefined {
  const first = segments[0];
  if (first === undefined) return undefined;
  if (segments.length === 1) {
    if (first === 'Self') return env.get('self');
    if (first === 'self' || first === 'this' || env.has(first)) return undefined;
  }
  return resolvePathInEnv(binder, module, env, segments);
}

/** The member `member` of what `receiver` is: a method first when it is
 * called, a field first when it is not. */
export function memberRef(
  binder: Binder,
  module: NodeId,
  env: Env,
  receiver: Recv,
  member: string,
  isCall: boolean,
): number | undefined {
  const found = evalReceiver(binder, module, env, receiver);
  if (found === undefined) return undefined;
  return found.kind === 'module' ? moduleMember(binder, found.node, member) : memberOfType(binder, found.ty, member, isCall);
}

function memberOfType(binder: Binder, ty: number, member: string, preferMethod: boolean): number | undefined {
  const find = (members: Map<number, Map<string, number>>) => members.get(ty)?.get(member);
  return preferMethod
    ? (find(binder.typeMethods) ?? find(binder.typeFields) ?? find(binder.typeVariants))
    : (find(binder.typeFields) ?? find(binder.typeVariants) ?? find(binder.typeMethods));
}

function resolveCallee(binder: Binder, module: NodeId, env: Env, callee: Callee): number | undefined {
  switch (callee.kind) {
    case 'path':
      return resolvePathInEnv(binder, module, env, callee.segments);
    case 'method': {
      const found = evalReceiver(binder, module, env, callee.receiver);
      if (found === undefined) return undefined;
      return found.kind === 'type'
        ? binder.typeMethods.get(found.ty)?.get(callee.method)
        : moduleMember(binder, found.node, callee.method);
    }
  }
}

/** The workspace type a call returns. */
function calleeReturn(binder: Binder, module: NodeId, env: Env, callee: Callee): number | undefined {
  switch (callee.kind) {
    case 'path': {
      const entry = resolvePathInEnv(binder, module, env, callee.segments);
      return entry === undefined ? undefined : returned(binder, entry);
    }
    case 'method': {
      const found = evalReceiver(binder, module, env, callee.receiver);
      if (found === undefined) return undefined;
      if (found.kind === 'type') {
        const member = binder.typeMethods.get(found.ty)?.get(callee.method);
        if (member !== undefined) return returned(binder, member);
        return TRANSPARENT_METHODS.has(callee.method) ? found.ty : undefined;
      }
      const member = moduleMember(binder, found.node, callee.method);
      return member === undefined ? undefined : returned(binder, member);
    }
  }
}

/** What calling `entry` gives: a function's return type, or a tuple struct
 * itself, as `Wrap(x)` does. */
function returned(binder: Binder, entry: number): number | undefined {
  switch (binder.entries[entry]!.kind) {
    case 'function':
      return binder.returnTypes.get(entry);
    case 'type':
      return resolveAlias(binder, entry);
    default:
      return undefined;
  }
}

/** What `expression` evaluates to, when it is a type or a module of the
 * workspace. */
function evalReceiver(binder: Binder, module: NodeId, env: Env, expression: Recv): Found | undefined {
  const type = (ty: number | undefined): Found | undefined => (ty === undefined ? undefined : { kind: 'type', ty });
  switch (expression.kind) {
    case 'self':
      return type(env.get('self'));
    case 'local':
      return type(env.get(expression.name));
    case 'path': {
      const segments = expression.segments;
      if (segments.length === 1) {
        const name = segments[0]!;
        if (name === 'this') return type(env.get('this') ?? env.get('self'));
        if (name === 'self' || name === 'Self') return type(env.get('self'));
        const ty = env.get(name);
        if (ty !== undefined) return type(ty);
      }
      const entry = resolvePath(binder, module, segments);
      if (entry === undefined) return undefined;
      const found = binder.entries[entry]!;
      switch (found.kind) {
        case 'type':
          return type(resolveAlias(binder, entry));
        case 'package':
        case 'module':
          return found.module === undefined ? undefined : { kind: 'module', node: found.module };
        default:
          return undefined;
      }
    }
    case 'chain': {
      let current: Found | undefined = evalReceiver(binder, module, env, expression.base);
      if (current === undefined) return undefined;
      for (const field of expression.fields) {
        if (current.kind === 'type') {
          const ty: number = current.ty;
          const held: number | undefined = binder.typeFields.get(ty)?.get(field);
          let next: number | undefined = held === undefined ? undefined : binder.fieldTypes.get(held);
          if (next === undefined) {
            const member = binder.typeMethods.get(ty)?.get(field);
            if (member !== undefined && binder.entries[member]!.kind === 'type') next = resolveAlias(binder, member);
          }
          if (next === undefined) return undefined;
          current = { kind: 'type', ty: next };
        } else {
          const entry = moduleMember(binder, current.node, field);
          if (entry === undefined) return undefined;
          const found = binder.entries[entry]!;
          switch (found.kind) {
            case 'type':
              current = { kind: 'type', ty: entry };
              break;
            case 'package':
            case 'module':
              if (found.module === undefined) return undefined;
              current = { kind: 'module', node: found.module };
              break;
            default:
              return undefined;
          }
        }
      }
      return current;
    }
    case 'call':
      return type(calleeReturn(binder, module, env, expression.callee));
    case 'unknown':
      return undefined;
  }
}

/** Standard wrapper, container and borrow methods that give back what their
 * receiver holds, when that type has no method of the name itself. */
const TRANSPARENT_METHODS = new Set([
  'as_deref',
  'as_deref_mut',
  'as_mut',
  'as_ref',
  'borrow',
  'borrow_mut',
  'clone',
  'cloned',
  'copied',
  'deref',
  'deref_mut',
  'downgrade',
  'drain',
  'entry',
  'expect',
  'first',
  'first_mut',
  'get',
  'get_mut',
  'get_or_insert',
  'get_or_insert_default',
  'get_or_insert_with',
  'get_unchecked',
  'get_unchecked_mut',
  'into_inner',
  'into_iter',
  'iter',
  'iter_mut',
  'last',
  'last_mut',
  'lock',
  'ok',
  'ok_or',
  'ok_or_else',
  'or_default',
  'or_insert',
  'or_insert_with',
  'pop',
  'pop_back',
  'pop_front',
  'read',
  'remove',
  'take',
  'to_owned',
  'try_borrow',
  'try_borrow_mut',
  'try_lock',
  'try_read',
  'try_write',
  'unwrap',
  'unwrap_or',
  'unwrap_or_default',
  'unwrap_or_else',
  'upgrade',
  'values',
  'values_mut',
  'write',
]);
