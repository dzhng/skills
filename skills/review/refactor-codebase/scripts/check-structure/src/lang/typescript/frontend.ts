// TypeScript/JavaScript frontend: workspace discovery, import resolution, and
// lowering by tree-sitter into the IR.

import type { Import, Lowered } from '../../lower/lowered.ts';
import type { Language } from '../../model/language.ts';
import type { NodeId } from '../../model/tree.ts';
import type { Parsers } from '../../parse/grammars.ts';
import { isFile } from '../../util/io.ts';
import type { Configuration } from '../../workspace/configuration.ts';
import type { DiscoveredFile, Frontend, ResolvedImport, WorkspaceLayout } from '../../workspace/layout.ts';
import { joinPath } from '../../workspace/path.ts';
import { discover } from './discovery.ts';
import { bindImport } from './imports.ts';
import { lower } from './lower/lower.ts';
import { createResolver, type Resolve } from './resolve/resolve.ts';
import { isTsxFile } from './source.ts';

/** TypeScript and JavaScript frontend. */
export class TypeScriptFrontend implements Frontend {
  private readonly parsers: Parsers;
  private readonly resolve: Resolve = createResolver();

  constructor(parsers: Parsers) {
    this.parsers = parsers;
  }

  language(): Language {
    return 'typescript';
  }

  detect(root: string): boolean {
    return ['package.json', 'tsconfig.json', 'jsconfig.json', 'pnpm-workspace.yaml'].some((name) => isFile(joinPath(root, name)));
  }

  discover(root: string, _configuration: Configuration, layout: WorkspaceLayout): void {
    discover(root, layout);
  }

  lowerFile(file: DiscoveredFile, source: string, _configuration: Configuration): Lowered {
    const name = file.relPath.split('/').at(-1) ?? '';
    return lower(file, source, isTsxFile(name), this.parsers);
  }

  bindImport(layout: WorkspaceLayout, fromFile: DiscoveredFile, _fromModule: NodeId, import_: Import): ResolvedImport | undefined {
    return bindImport(this.resolve, layout, fromFile, import_);
  }
}
