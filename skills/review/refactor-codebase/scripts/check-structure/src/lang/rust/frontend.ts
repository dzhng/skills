// Rust frontend using `Cargo.toml` and `tree-sitter-rust`: it discovers a
// pure-TOML Cargo workspace, walks each crate's `mod` tree, lowers each file
// with its inline modules, imports and declarations, and binds `use` paths
// against the discovered tree.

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

/** The Rust language frontend. */
export class RustFrontend implements Frontend {
  private readonly parsers: Parsers;

  constructor(parsers: Parsers) {
    this.parsers = parsers;
  }

  language(): Language {
    return 'rust';
  }

  detect(root: string): boolean {
    return isFile(joinPath(root, 'Cargo.toml'));
  }

  discover(root: string, configuration: Configuration, layout: WorkspaceLayout): void {
    discover(root, configuration, layout, this.parsers);
  }

  lowerFile(file: DiscoveredFile, source: string, configuration: Configuration): Lowered {
    return lower(file, source, configuration, this.parsers);
  }

  bindImport(layout: WorkspaceLayout, fromFile: DiscoveredFile, fromModule: NodeId, import_: Import): ResolvedImport | undefined {
    return bindImport(layout, fromFile, fromModule, import_);
  }
}
