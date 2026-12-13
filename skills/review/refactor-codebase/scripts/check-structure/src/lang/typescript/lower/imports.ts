// What a file imports and exports: `import` statements, `require` calls bound
// by a `const`, re-exports, and `export` lists that export what the file
// declares, under its own name or another.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import type { Import, ImportKind, Lowered } from '../../../lower/lowered.ts';
import type { SourceText } from '../../../parse/grammars.ts';
import { text } from '../../../parse/node.ts';
import { allOf, children, propertyName, stringValue } from './syntax.ts';

type Found = [number, Import][];

/** The file's imports in the order they are written, into `out`, and the
 * exports each `export` list makes. */
export function lowerImports(source: SourceText, root: Node, out: Lowered): void {
  const found: Found = [];
  for (const declarator of allOf(root, ['variable_declarator'])) lowerRequire(source, declarator, found);
  for (const node of allOf(root, ['import_statement'])) lowerImport(source, node, found);
  for (const node of allOf(root, ['export_statement'])) lowerExport(source, node, out, found);
  found.sort((a, b) => a[0] - b[0]);
  out.imports.push(...found.map(([, each]) => each));
}

function string(source: SourceText, node: Node | null | undefined): string | undefined {
  return node != null && node.type === 'string' ? stringValue(source, node) : undefined;
}

function lowerImport(source: SourceText, node: Node, found: Found): void {
  const specifier = string(source, node.childForFieldName('source'));
  if (specifier === undefined) return;
  const at = node.startIndex;
  const kinds: ImportKind[] = [];
  for (const child of children(node)) {
    switch (child.type) {
      case 'import_clause':
        kinds.push(...clause(source, child));
        break;
      case 'import_require_clause': {
        const alias = children(child)[0];
        if (alias !== undefined) kinds.push({ kind: 'default', alias: text(source, alias) });
        break;
      }
    }
  }
  if (kinds.length === 0) kinds.push({ kind: 'sideEffect' });
  for (const kind of kinds) found.push([at, newImport(specifier, kind, false)]);
}

/** What one `import` clause binds. */
function clause(source: SourceText, node: Node): ImportKind[] {
  const kinds: ImportKind[] = [];
  for (const child of children(node)) {
    switch (child.type) {
      case 'identifier':
        kinds.push({ kind: 'default', alias: text(source, child) });
        break;
      case 'namespace_import': {
        const alias = children(child)[0];
        if (alias !== undefined) kinds.push({ kind: 'namespace', alias: text(source, alias) });
        break;
      }
      case 'named_imports':
        for (const specifier of children(child)) {
          if (specifier.type !== 'import_specifier') continue;
          const name = specifier.childForFieldName('name');
          if (name === null) continue;
          const alias = specifier.childForFieldName('alias');
          kinds.push({ kind: 'named', name: propertyName(source, name), alias: alias === null ? undefined : propertyName(source, alias) });
        }
        break;
    }
  }
  return kinds;
}

/** `const x = require('./x')`, `const { a, b: c } = require('./x')`. */
function lowerRequire(source: SourceText, declarator: Node, found: Found): void {
  const name = declarator.childForFieldName('name');
  const value = declarator.childForFieldName('value');
  if (name === null || value === null) return;
  const function_ = value.childForFieldName('function');
  if (value.type !== 'call_expression' || function_ === null || function_.type !== 'identifier' || text(source, function_) !== 'require') return;
  const args = value.childForFieldName('arguments');
  const specifier = string(
    source,
    args === null ? undefined : children(args).find((argument) => argument.type === 'string'),
  );
  if (specifier === undefined) return;
  const at = declarator.startIndex;
  switch (name.type) {
    case 'identifier':
      found.push([at, newImport(specifier, { kind: 'default', alias: text(source, name) }, false)]);
      break;
    case 'object_pattern':
      for (const child of children(name)) {
        let kind: ImportKind;
        if (child.type === 'shorthand_property_identifier_pattern') kind = { kind: 'named', name: text(source, child), alias: undefined };
        else if (child.type === 'pair_pattern') {
          const key = child.childForFieldName('key');
          if (key === null) continue;
          const alias = child.childForFieldName('value');
          kind = { kind: 'named', name: propertyName(source, key), alias: alias === null ? undefined : text(source, alias) };
        } else continue;
        found.push([at, newImport(specifier, kind, false)]);
      }
      break;
  }
}

function lowerExport(source: SourceText, node: Node, out: Lowered, found: Found): void {
  if (node.childForFieldName('source') !== null) {
    reexport(source, node, found);
    return;
  }
  const value = node.childForFieldName('value');
  if (value !== null) {
    if (value.type === 'identifier') exportLocal(out, text(source, value), true);
    return;
  }
  for (const exported of children(node)) {
    if (exported.type !== 'export_clause') continue;
    for (const specifier of children(exported)) {
      if (specifier.type !== 'export_specifier') continue;
      const nameNode = specifier.childForFieldName('name');
      if (nameNode === null) continue;
      const name = propertyName(source, nameNode);
      const aliasNode = specifier.childForFieldName('alias');
      const alias = aliasNode === null ? undefined : propertyName(source, aliasNode);
      if (alias === 'default') exportLocal(out, name, true);
      else if (alias !== undefined && alias !== name) out.exportAliases.push([name, alias]);
      else exportLocal(out, name, false);
    }
  }
}

/** `export { a as b } from './x'`, `export * from './x'`, `export * as ns from
 * './x'`. */
function reexport(source: SourceText, node: Node, found: Found): void {
  const specifier = string(source, node.childForFieldName('source'));
  if (specifier === undefined) return;
  const at = node.startIndex;
  let glob = true;
  for (const child of children(node)) {
    switch (child.type) {
      case 'export_clause':
        glob = false;
        for (const specifierNode of children(child)) {
          if (specifierNode.type !== 'export_specifier') continue;
          const name = specifierNode.childForFieldName('name');
          if (name === null) continue;
          const alias = specifierNode.childForFieldName('alias');
          const kind: ImportKind = { kind: 'named', name: propertyName(source, name), alias: alias === null ? undefined : propertyName(source, alias) };
          found.push([at, newImport(specifier, kind, true)]);
        }
        break;
      case 'namespace_export': {
        glob = false;
        const alias = children(child)[0];
        if (alias !== undefined) found.push([at, newImport(specifier, { kind: 'namespace', alias: propertyName(source, alias) }, true)]);
        break;
      }
    }
  }
  if (glob) found.push([at, newImport(specifier, { kind: 'glob' }, true)]);
}

/** Export the last def of the module named `name`, as its default when
 * `default_`. */
function exportLocal(out: Lowered, name: string, default_: boolean): void {
  const decl = out.decls.findLast((each) => each.parent === undefined && each.name === name);
  if (decl === undefined) return;
  decl.def.exported = true;
  decl.defaultExport ||= default_;
}

function newImport(specifier: string, kind: ImportKind, reexport: boolean): Import {
  return {
    scope: 'file',
    path: specifier.split('/').filter((segment) => segment !== ''),
    specifier,
    kind,
    reexport,
  };
}
