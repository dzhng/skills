// Which identifiers are locals, as TypeScript scopes them: a name is local to
// a function (a `function`, an arrow function, a method) when its parameters
// or its body bind it anywhere: a parameter, a `const`, `let` or `var`, what a
// `for` declares, a `catch`'s binding, or the name of a function or class
// declared in it. A function written inside sees the locals of those around
// it. What a module binds outside every function is no local: it is a def of
// the module or an import.

import type { Node } from '../../../../vendor/web-tree-sitter/tree-sitter.js';
import type { SourceText } from '../../../parse/grammars.ts';
import { text } from '../../../parse/node.ts';
import { children } from './syntax.ts';

/** What makes a scope of locals. */
const FUNCTIONS = [
  'function_declaration',
  'generator_function_declaration',
  'function_expression',
  'generator_function',
  'arrow_function',
  'method_definition',
];

/** Whether a node of `kind` is a function, whose locals are its own. */
export function isFunction(kind: string): boolean {
  return FUNCTIONS.includes(kind);
}

export class Scopes {
  private readonly source: SourceText;
  /** The names each function binds, by its node. */
  private readonly bound = new Map<number, Set<string>>();

  constructor(source: SourceText) {
    this.source = source;
  }

  /** Whether the identifier `node` names a local of a function it is written
   * in. */
  isLocal(node: Node): boolean {
    const name = text(this.source, node);
    for (let scope = node.parent; scope !== null; scope = scope.parent) {
      if (FUNCTIONS.includes(scope.type) && this.binds(scope, name)) return true;
    }
    return false;
  }

  private binds(function_: Node, name: string): boolean {
    const known = this.bound.get(function_.id);
    if (known !== undefined) return known.has(name);
    const bound = new Set<string>();
    // A function expression's own name is seen only inside it.
    if (function_.type === 'function_expression' || function_.type === 'generator_function') {
      const own = function_.childForFieldName('name');
      if (own !== null) bound.add(text(this.source, own));
    }
    const parameters = function_.childForFieldName('parameters');
    if (parameters !== null) {
      for (const parameter of children(parameters)) {
        const pattern = parameter.childForFieldName('pattern') ?? parameter.childForFieldName('name');
        if (pattern !== null) this.pattern(pattern, bound);
      }
    }
    const parameter = function_.childForFieldName('parameter');
    if (parameter !== null) this.pattern(parameter, bound);
    const body = function_.childForFieldName('body');
    if (body !== null) this.collect(body, bound);
    this.bound.set(function_.id, bound);
    return bound.has(name);
  }

  /** The names `node` binds in the function it is part of, without going into
   * a function written in it but for that function's own name. */
  private collect(node: Node, bound: Set<string>): void {
    const kind = node.type;
    switch (kind) {
      case 'function_declaration':
      case 'generator_function_declaration':
      case 'class_declaration':
      case 'abstract_class_declaration': {
        const name = node.childForFieldName('name');
        if (name !== null) bound.add(text(this.source, name));
        if (kind.includes('class')) {
          for (const child of children(node)) this.collect(child, bound);
        }
        return;
      }
      case 'variable_declarator': {
        const name = node.childForFieldName('name');
        if (name !== null) this.pattern(name, bound);
        break;
      }
      case 'catch_clause': {
        const parameter = node.childForFieldName('parameter');
        if (parameter !== null) this.pattern(parameter, bound);
        break;
      }
      case 'for_in_statement': {
        if (node.childForFieldName('kind') !== null) {
          const left = node.childForFieldName('left');
          if (left !== null) this.pattern(left, bound);
        }
        break;
      }
      default:
        if (FUNCTIONS.includes(kind)) return;
    }
    for (const child of children(node)) this.collect(child, bound);
  }

  /** The names a pattern binds. */
  private pattern(node: Node, bound: Set<string>): void {
    switch (node.type) {
      case 'identifier':
      case 'shorthand_property_identifier_pattern':
        bound.add(text(this.source, node));
        break;
      case 'pair_pattern': {
        const value = node.childForFieldName('value');
        if (value !== null) this.pattern(value, bound);
        break;
      }
      case 'object_assignment_pattern':
      case 'assignment_pattern': {
        const left = node.childForFieldName('left');
        if (left !== null) this.pattern(left, bound);
        break;
      }
      case 'object_pattern':
      case 'array_pattern':
      case 'rest_pattern':
        for (const child of children(node)) this.pattern(child, bound);
        break;
    }
  }
}
