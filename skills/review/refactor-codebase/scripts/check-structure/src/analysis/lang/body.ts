// What a body computes and which values it passes on.
//
// Operators, branches, loops and calls that do work compute, including in
// closures. A single call can forward its parameters even when it computes.
// An accessor computes nothing and only hands out or overwrites whole fields
// of its receiver.

import { type IrDef, type IrNode, nodeName } from '../../ir/model.ts';
import type { Language } from '../../model/language.ts';
import { compareBytes, SortedMap } from '../../util/order.ts';
import { assignment, isCallee, type Methods, reachesInside } from '../access.ts';
import { access, last, methods, walk } from './lang.ts';
import { receiverName } from './receiver.ts';

export interface Body {
  computes: boolean;
  forwarding: Forwarding | undefined;
  accessor: Accessor | undefined;
}

/** A body that is one call, each argument a parameter or the receiver. */
export interface Forwarding {
  callee: IrNode;
  /** The fields of the receiver the method is called on, from its base out. */
  fields: IrNode[];
}

export interface Accessor {
  ops: SortedMap<string, Op>;
  /** It overwrites through a call or calls a parameter. */
  lendsToWrite: boolean;
}

/** How a body reaches one field of its receiver. */
export interface Op {
  field: string | undefined;
  lent: boolean;
  sharedBorrow: boolean;
  write: boolean;
}

function newAccessor(): Accessor {
  return { ops: new SortedMap(compareBytes), lendsToWrite: false };
}

function fieldOp(accessor: Accessor, field: IrNode): Op {
  const op = accessor.ops.getOrInsert(nodeName(field), () => ({
    field: undefined,
    lent: false,
    sharedBorrow: false,
    write: false,
  }));
  if (op.field === undefined) op.field = field.symbol;
  return op;
}

interface Effects {
  accessor: Accessor;
  computes: boolean;
  disqualified: boolean;
}

class Function {
  readonly language: Language | undefined;
  readonly methods: Methods;
  readonly receiver: string | undefined;
  readonly params: string[];

  constructor(language: Language | undefined, methods: Methods, receiver: string | undefined, params: string[]) {
    this.language = language;
    this.methods = methods;
    this.receiver = receiver;
    this.params = params;
  }

  isParam(node: IrNode): boolean {
    return node.kind === 'local' && this.params.includes(nodeName(node));
  }

  isSelf(node: IrNode): boolean {
    return node.kind === 'local' && this.receiver === nodeName(node);
  }

  forwarding(code: IrNode): Forwarding | undefined {
    let statement: IrNode;
    switch (code.kind) {
      case 'call':
        statement = code;
        break;
      case 'block': {
        const statements = code.children.filter((node) => node.kind !== 'lit');
        if (statements.length !== 1) return undefined;
        statement = statements[0]!;
        break;
      }
      default:
        return undefined;
    }
    let call: IrNode;
    switch (statement.kind) {
      case 'call':
        call = statement;
        break;
      case 'return': {
        if (statement.children.length !== 1) return undefined;
        call = statement.children[0]!;
        if (call.kind !== 'call') return undefined;
        break;
      }
      default:
        return undefined;
    }
    if (call.children.length === 0) return undefined;
    const [callee, ...args] = call.children as [IrNode, ...IrNode[]];
    if (
      !args.every((arg) => {
        const value = unwrapped(arg, true);
        return this.isParam(value) || this.isSelf(value);
      })
    ) {
      return undefined;
    }
    const fields: IrNode[] = [];
    switch (callee.kind) {
      case 'field': {
        const first = callee.children[0];
        if (first === undefined) return undefined;
        let base = unwrapped(first, true);
        while (base.kind === 'field') {
          fields.push(base);
          const next = base.children[0];
          if (next === undefined) return undefined;
          base = unwrapped(next, true);
        }
        if (!(this.isSelf(base) || (fields.length === 0 && this.isParam(base)))) return undefined;
        fields.reverse();
        break;
      }
      case 'name':
      case 'local':
        break;
      default:
        return undefined;
    }
    return { callee, fields };
  }

  /** Whether the value being stored comes from parameters. */
  storesParam(node: IrNode): boolean {
    node = unwrapped(node, false);
    switch (node.kind) {
      case 'group':
        return node.children.length > 0 && node.children.every((part) => this.storesParam(part));
      case 'call': {
        if (node.children.length === 0) return false;
        const [callee, ...args] = node.children as [IrNode, ...IrNode[]];
        if (!this.methods.passes.includes(last(nodeName(callee)))) return false;
        let part: IrNode | undefined;
        if (callee.kind === 'field') part = callee.children[0];
        else if ((callee.kind === 'name' || callee.kind === 'local') && args.length === 1) part = args[0];
        return part !== undefined && this.storesParam(part);
      }
      default:
        return this.isParam(node);
    }
  }

  call(effects: Effects, call: IrNode): void {
    if (call.children.length === 0) {
      effects.computes = true;
      return;
    }
    const [callee, ...args] = call.children as [IrNode, ...IrNode[]];
    const name = last(nodeName(callee));
    const parameter = this.isParam(callee);
    effects.computes ||= !parameter && !this.methods.passes.includes(name);
    effects.accessor.lendsToWrite ||= parameter;

    if (this.methods.overwrites.includes(name) && callee.kind === 'field') {
      const base = callee.children[0];
      const field = base === undefined ? undefined : unwrapped(base, false);
      if (field !== undefined && this.receiverField(field)) {
        if (args.length === 0 || args.some((arg) => this.storesParam(arg))) {
          effects.accessor.lendsToWrite = true;
          const op = fieldOp(effects.accessor, field);
          op.write = true;
          op.lent = true;
        } else {
          effects.disqualified = true;
        }
      }
    }
  }

  receiverField(node: IrNode): boolean {
    const base = node.children[0];
    return node.kind === 'field' && base !== undefined && this.isSelf(unwrapped(base, false));
  }

  field(effects: Effects, node: IrNode, above: readonly IrNode[]): void {
    if (!this.receiverField(node) || isCallee(node, above)) return;
    if (reachesInside(node, above)) {
      effects.disqualified = true;
      return;
    }
    const write = assignment(node, above);
    if (write !== undefined) {
      const value = write.children[1];
      if (write.kind === 'assign' && value !== undefined && this.storesParam(value)) {
        const op = fieldOp(effects.accessor, node);
        op.write = true;
        op.lent = true;
      } else {
        effects.disqualified = true;
      }
    } else {
      const mode = access(this.language, node, above);
      const op = fieldOp(effects.accessor, node);
      op.sharedBorrow ||= mode === 'sharedBorrow';
      op.lent ||= mode === 'methodCall' || mode === 'work';
    }
  }
}

export function body(language: Language | undefined, def: IrDef): Body {
  const code = def.body;
  if (code === undefined) return { computes: false, forwarding: undefined, accessor: undefined };
  const function_ = new Function(
    language,
    methods(language),
    receiverName(def),
    def.params.filter((param) => !param.receiver).map((param) => param.name),
  );
  const effects: Effects = { accessor: newAccessor(), computes: false, disqualified: false };
  walk(code, (node, above) => {
    switch (node.kind) {
      case 'op':
      case 'branch':
      case 'loop':
        effects.computes = true;
        break;
      case 'call':
        function_.call(effects, node);
        break;
      case 'field':
        if (function_.receiver !== undefined) function_.field(effects, node, above);
        break;
    }
  });
  const accessor = !effects.computes && !effects.disqualified && effects.accessor.ops.size > 0;
  return {
    computes: effects.computes,
    forwarding: function_.forwarding(code),
    accessor: accessor ? effects.accessor : undefined,
  };
}

/** The value threaded through a borrow, view or argument expansion. */
function unwrapped(node: IrNode, spread: boolean): IrNode {
  for (;;) {
    const wrapper =
      node.kind === 'ref' ||
      node.kind === 'address' ||
      node.kind === 'deref' ||
      node.kind === 'propagate' ||
      node.kind === 'await' ||
      node.kind === 'view' ||
      (spread && node.kind === 'spread');
    const child = node.children[0];
    if (!wrapper || child === undefined) return node;
    node = child;
  }
}
