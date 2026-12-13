// What a well-formed IR is: each def has a symbol of its own; every `in`, `of`
// and module a def or a file names is a def of the right kind; every def's file
// is one of the workspace's; and each node has the children its kind says. A
// symbol a node or a type carries need not be a def: one without is outside
// the workspace.

import { type DefKind, type IrDef, type IrNode, type IrType, type IrWorkspace, VERSION, nodeName, walkType } from './model.ts';

const MODULES: readonly DefKind[] = ['package', 'module'];

/** Every way `workspace` breaks the rules, each a sentence; none if it keeps
 * them. */
export function validateIr(workspace: IrWorkspace): string[] {
  const problems: string[] = [];
  if (workspace.version !== VERSION) {
    problems.push(`version ${workspace.version} is not ${VERSION}, the one this reader knows`);
  }
  const defs = new Map<string, IrDef>();
  for (const def of workspace.defs) {
    if (defs.has(def.symbol)) problems.push(`two defs are \`${def.symbol}\``);
    defs.set(def.symbol, def);
  }
  const files = new Set(workspace.files.map((file) => file.path));
  const is = (symbol: string, kinds: readonly DefKind[]): boolean => {
    const def = defs.get(symbol);
    return def !== undefined && kinds.includes(def.kind);
  };
  for (const file of workspace.files) {
    if (!is(file.module, MODULES)) problems.push(`\`${file.path}\` is in \`${file.module}\`, which is no module`);
    if (file.body !== undefined) checkNode(file.body, file.path, problems);
  }
  for (const def of workspace.defs) {
    const symbol = def.symbol;
    if (def.inside !== undefined) {
      if (!is(def.inside, MODULES)) problems.push(`\`${symbol}\` is in \`${def.inside}\`, which is no module`);
    } else if (def.kind !== 'package') {
      problems.push(`\`${symbol}\` is in no module`);
    }
    if (def.of !== undefined && !is(def.of, ['type', 'variant'])) {
      problems.push(`\`${symbol}\` is of \`${def.of}\`, which is no type`);
    }
    if (def.file !== undefined && !files.has(def.file)) {
      problems.push(`\`${symbol}\` is written in \`${def.file}\`, no file of it`);
    }
    if (def.kind === 'package' && def.language === undefined) problems.push(`package \`${symbol}\` has no language`);
    const types: IrType[] = [
      ...(def.ty ? [def.ty] : []),
      ...(def.implements ? [def.implements] : []),
      ...def.bounds,
      ...def.params.flatMap((param) => (param.ty ? [param.ty] : [])),
    ];
    for (const ty of types) checkType(ty, symbol, problems);
    const defaults = def.params.flatMap((param) => (param.default ? [param.default] : []));
    for (const node of [...def.annotations, ...defaults, ...(def.body ? [def.body] : [])]) {
      checkNode(node, symbol, problems);
    }
  }
  return problems;
}

/** The problems of `node`, in what `holder` names, and of every node in it. */
function checkNode(node: IrNode, holder: string, problems: string[]): void {
  const count = node.children.length;
  let fits: boolean;
  switch (node.kind) {
    case 'local':
      fits = count === 0;
      break;
    case 'field':
    case 'init':
    case 'ref':
    case 'address':
    case 'deref':
    case 'propagate':
    case 'await':
    case 'view':
    case 'spread':
      fits = count === 1;
      break;
    case 'index':
      fits = count >= 1 && count <= 4;
      break;
    case 'assign':
      fits = count >= 1 && count <= 2;
      break;
    case 'bind':
      fits = count >= 1 && count <= 2 && node.children[count - 1]!.kind === 'group';
      break;
    case 'call':
      fits = count >= 1;
      break;
    case 'let':
    case 'return':
      fits = count <= 1;
      break;
    case 'branch':
    case 'loop':
    case 'closure':
      fits = count >= 1;
      break;
    case 'name':
      fits = node.children.every((child) => child.kind === 'name' || child.kind === 'other');
      break;
    case 'new':
      fits = node.children.every(
        (child) => child.kind === 'init' || child.kind === 'name' || (child.kind === 'other' && nodeName(child) === '..'),
      );
      break;
    case 'block':
    case 'op':
    case 'other':
    case 'group':
    case 'lit':
      fits = true;
      break;
  }
  if (!fits) problems.push(`in \`${holder}\`, a \`${node.kind}\` on line ${node.line} has ${count} children`);
  const named = ['name', 'local', 'lit', 'field', 'new', 'init', 'let'].includes(node.kind);
  if (named && node.name === undefined) problems.push(`in \`${holder}\`, a \`${node.kind}\` on line ${node.line} has no name`);
  if (node.ty !== undefined) checkType(node.ty, holder, problems);
  for (const child of node.children) checkNode(child, holder, problems);
}

function checkType(ty: IrType, holder: string, problems: string[]): void {
  for (const each of walkType(ty)) {
    if (each.query !== undefined) checkNode(each.query, holder, problems);
  }
}
