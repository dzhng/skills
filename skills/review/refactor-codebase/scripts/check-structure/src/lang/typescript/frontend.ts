// TypeScript/JavaScript frontend: workspace discovery, import resolution, and
// lowering by tree-sitter into the IR.

import type { Import, Lowered } from '../../lower/lowered.ts';
import type { Language } from '../../model/language.ts';
import type { NodeId } from '../../model/tree.ts';
import { isFile } from '../../util/io.ts';
import type { Configuration } from '../../workspace/configuration.ts';
import type { DiscoveredFile, Frontend, ResolvedImport, WorkspaceLayout } from '../../workspace/layout.ts';
import { joinPath } from '../../workspace/path.ts';
import { discover } from './discovery.ts';
import { bindImport } from './imports.ts';
import { createResolver, type Resolve } from './resolve/resolve.ts';

/** TypeScript and JavaScript frontend. */
export class TypeScriptFrontend implements Frontend {
  private readonly resolve: Resolve = createResolver();

  language(): Language {
    return 'typescript';
  }

  detect(root: string): boolean {
    return ['package.json', 'tsconfig.json', 'jsconfig.json', 'pnpm-workspace.yaml'].some((name) => isFile(joinPath(root, name)));
  }

  discover(root: string, _configuration: Configuration, layout: WorkspaceLayout): void {
    discover(root, layout);
  }

  lowerFile(_file: DiscoveredFile, _source: string, _configuration: Configuration): Lowered {
    throw new Error('TS lowering arrives in slice 11');
  }

  bindImport(layout: WorkspaceLayout, fromFile: DiscoveredFile, _fromModule: NodeId, import_: Import): ResolvedImport | undefined {
    return bindImport(this.resolve, layout, fromFile, import_);
  }
}
