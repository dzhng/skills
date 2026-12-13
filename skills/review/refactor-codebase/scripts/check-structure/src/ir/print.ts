// The indented notation the IR's examples are written in: one line for a file,
// a def or a node, each node under what holds it. It is for reading, in tests
// and probes; nothing reads it back.

import type { IrDef, IrFile, IrNode, IrType, IrWorkspace } from './model.ts';

/** `workspace` in the notation. */
export function printIr(workspace: IrWorkspace): string {
  const out = { text: `version ${workspace.version}  producer ${workspace.producer}\n` };
  for (const file of workspace.files) printFile(out, file);
  for (const def of workspace.defs) printDef(out, def);
  return out.text;
}

interface Out {
  text: string;
}

function printFile(out: Out, file: IrFile): void {
  out.text += `file ${file.path}  module=${file.module}  lines=${file.lines}`;
  flag(out, file.test, 'test');
  flag(out, file.bench, 'bench');
  out.text += '\n';
  if (file.body !== undefined) printNode(out, file.body, 1);
}

function printDef(out: Out, def: IrDef): void {
  out.text += `def ${def.symbol}  ${def.kind}`;
  out.text += `  name=${def.name}`;
  for (const [key, value] of [
    ['in', def.inside],
    ['of', def.of],
  ] as const) {
    if (value !== undefined) out.text += `  ${key}=${value}`;
  }
  if (def.file !== undefined) out.text += `  at=${def.file}:${def.line}`;
  if (def.language !== undefined) out.text += `  language=${def.language}`;
  flag(out, def.test, 'test');
  flag(out, def.exported, 'exported');
  out.text += '\n';
  const indent = '  ';
  if (def.implements !== undefined) out.text += `${indent}implements ${typed(def.implements)}\n`;
  if (def.ty !== undefined) out.text += `${indent}type ${typed(def.ty)}\n`;
  for (const param of def.params) {
    const ty = param.ty !== undefined ? typed(param.ty) : '';
    out.text += `${indent}param ${param.name}: ${ty}`;
    flag(out, param.receiver, 'receiver');
    out.text += '\n';
    if (param.default !== undefined) {
      out.text += `${indent}  default\n`;
      printNode(out, param.default, 3);
    }
  }
  for (const bound of def.bounds) out.text += `${indent}bound ${typed(bound)}\n`;
  for (const annotation of def.annotations) {
    out.text += `${indent}annotation\n`;
    printNode(out, annotation, 2);
  }
  if (def.body !== undefined) printNode(out, def.body, 1);
}

function printNode(out: Out, node: IrNode, depth: number): void {
  out.text += `${'  '.repeat(depth)}${node.kind}`;
  if (node.name !== undefined) out.text += ` ${node.name}`;
  if (node.symbol !== undefined) out.text += ` → ${node.symbol}`;
  if (node.ty !== undefined) out.text += `: ${typed(node.ty)}`;
  out.text += `  @${node.line}\n`;
  for (const child of node.children) printNode(out, child, depth + 1);
}

/** `Option<Arc<Queue → p::Queue>>`. */
export function typed(ty: IrType): string {
  let out = ty.name;
  if (ty.symbol !== undefined) out += ` → ${ty.symbol}`;
  if (ty.args.length > 0) out += `<${ty.args.map(typed).join(', ')}>`;
  return out;
}

function flag(out: Out, set: boolean, name: string): void {
  if (set) out.text += `  ${name}`;
}
