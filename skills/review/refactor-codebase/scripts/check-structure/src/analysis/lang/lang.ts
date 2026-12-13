// Shared questions about IR. The language supplies names with known behavior,
// and the IR supplies the facts about the code that uses them.

import { type IrNode, type IrType, nodeName } from '../../ir/model.ts';
import type { Language } from '../../model/language.ts';
import * as accessOf from '../access.ts';
import { type Access, EMPTY_METHODS, isCallee, type Methods } from '../access.ts';
import { chain, isPath } from './receiver.ts';
import * as rust from './rust.ts';
import { EMPTY_TYPES, type Types } from './types.ts';
import * as typescript from './typescript.ts';

export function access(language: Language | undefined, node: IrNode, above: readonly IrNode[]): Access {
  return accessOf.access(language, methods(language), node, above);
}

export function resultAccess(language: Language | undefined, node: IrNode, above: readonly IrNode[]): Access | undefined {
  return accessOf.resultAccess(node, above, methods(language));
}

export function methods(language: Language | undefined): Methods {
  switch (language) {
    case 'rust':
      return rust.METHODS;
    case 'typescript':
      return typescript.METHODS;
    case undefined:
      return EMPTY_METHODS;
  }
}

/** The names of the language's types that change how a signature reads. */
export function types(language: Language | undefined): Types {
  switch (language) {
    case 'rust':
      return rust.TYPES;
    case 'typescript':
      return typescript.TYPES;
    case undefined:
      return EMPTY_TYPES;
  }
}

/** Whether a name is used on its own. */
export function isUse(node: IrNode): boolean {
  return node.qualifier === undefined;
}

/** Whether a member that names nothing of the workspace may still be one of
 * its fields. A call through an imported namespace can only name an export. */
export function countsUnplaced(node: IrNode, above: readonly IrNode[]): boolean {
  const namespaceCall = isCallee(node, above) && node.children[0]?.qualifier === 'namespace';
  return !namespaceCall && chain(node) !== undefined;
}

/** The members a type query reads through a value. */
export function queriedMembers(ty: IrType): string[] {
  const found = ty.query === undefined ? undefined : chain(ty.query);
  if (found === undefined) return [];
  const [base, fields] = found;
  const skip = base.kind === 'local' || isPath(base) ? 1 : 0;
  return fields.slice(skip).map(nodeName);
}

/** Whether a field of type `ty` holds nothing: a marker plays no part. */
export function holdsNothing(language: Language | undefined, ty: IrType): boolean {
  return types(language).markers.includes(last(ty.name));
}

/** The last name of a path. */
export function last(path: string): string {
  const dots = path.split('.');
  const afterDot = dots[dots.length - 1]!;
  const colons = afterDot.split('::');
  return colons[colons.length - 1]!;
}

/** Every node in `node`, each with what holds it, its parent last, in the
 * order they are written. */
export function walk(node: IrNode, visit: (node: IrNode, above: readonly IrNode[]) => void): void {
  const above: IrNode[] = [];
  const go = (node: IrNode) => {
    visit(node, above);
    above.push(node);
    for (const child of node.children) go(child);
    above.pop();
  };
  go(node);
}
