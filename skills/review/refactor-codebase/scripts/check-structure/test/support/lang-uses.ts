// What the analysis's language rules say of the IR a producer writes of small
// workspaces: what a body says of its def, what a use does with what it names,
// and what a member is read from.

import assert from 'node:assert/strict';
import type { Access } from '../../src/analysis/access.ts';
import { isCallee } from '../../src/analysis/access.ts';
import { type Body, body } from '../../src/analysis/lang/body.ts';
import { access, resultAccess, walk } from '../../src/analysis/lang/lang.ts';
import { type Receiver, receiver } from '../../src/analysis/lang/receiver.ts';
import { type IrDef, type IrNode, type IrWorkspace, nodeName } from '../../src/ir/model.ts';
import type { Language } from '../../src/model/language.ts';

/** The def its module writes as `name`. */
export function def(workspace: IrWorkspace, name: string): IrDef {
  const found = workspace.defs.find((def) => def.name === name);
  if (found === undefined) throw new Error(`no def \`${name}\` among ${workspace.defs.map((def) => def.name).join(', ')}`);
  return found;
}

/** What the body of the function written as `name` says of it. */
export function bodyOf(workspace: IrWorkspace, language: Language, name: string): Body {
  const found = workspace.defs.find((def) => def.name === name && def.kind === 'function');
  if (found === undefined) {
    throw new Error(`no function \`${name}\` among ${workspace.defs.map((def) => def.name).join(', ')}`);
  }
  return body(language, found);
}

/** A use of a member: what it does with the member, what the member is read
 * from, and whether it is called. */
export interface Use {
  access: Access;
  result: Access | undefined;
  receiver: Receiver;
  called: boolean;
}

/** Every use of a member named `member` in the code of every def, in the
 * order the defs and their code are written. */
export function uses(workspace: IrWorkspace, language: Language, member: string): Use[] {
  const found: Use[] = [];
  for (const def of workspace.defs) {
    const code = [...def.annotations, ...(def.body === undefined ? [] : [def.body])];
    for (const root of code) {
      walk(root, (node, above) => {
        if (!(node.kind === 'field' || node.kind === 'init') || nodeName(node) !== member) return;
        const from = node.kind === 'field' ? node.children[0] : undefined;
        found.push({
          access: access(language, node, above),
          result: resultAccess(language, node, above),
          receiver: from === undefined ? { kind: 'unknown' } : receiver(def, from),
          called: isCallee(node, above),
        });
      });
    }
  }
  return found;
}

/** What each use of `member`, called or not as `called` says, does with it. */
export function modes(workspace: IrWorkspace, language: Language, member: string, called: boolean): Access[] {
  return uses(workspace, language, member)
    .filter((found) => found.called === called)
    .map((found) => found.access);
}

/** The names of the fields of a chain, outermost first. */
export function fieldNames(fields: readonly IrNode[]): string[] {
  return fields.map(nodeName);
}

/** The same bodies give the same answers in each language. */
export function checkWrapperBodies(workspace: IrWorkspace, language: Language, prefix: string): void {
  const find = (name: string) => bodyOf(workspace, language, `${prefix}${name}`);
  for (const name of ['forward', 'forward_self']) {
    const found = find(name);
    assert.ok(found.computes, `${name} calls a helper`);
    assert.ok(found.forwarding !== undefined, name);
    assert.ok(found.accessor === undefined, name);
  }
  const get = find('get');
  assert.ok(!get.computes);
  assert.ok(get.accessor !== undefined, 'the local does not change the read');
  assert.equal(get.accessor.ops.size, 1);
  assert.ok(!get.accessor.ops.get('item')!.write);
  assert.ok(!get.accessor.ops.get('item')!.lent);

  const set = find('set');
  assert.ok(!set.computes);
  assert.ok(set.accessor !== undefined, 'storing a parameter is a write');
  assert.equal(set.accessor.ops.size, 1);
  assert.ok(set.accessor.ops.get('item')!.write);
  assert.ok(set.accessor.ops.get('item')!.lent);

  for (const name of ['reset', 'peek']) {
    const found = find(name);
    assert.ok(!found.computes, name);
    assert.ok(found.accessor === undefined, name);
  }
  assert.ok(find('nested').computes, 'the closure computes');
}
