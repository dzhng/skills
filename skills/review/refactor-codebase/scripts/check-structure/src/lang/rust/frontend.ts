// Rust frontend using `Cargo.toml` and `tree-sitter-rust`: it discovers a
// pure-TOML Cargo workspace and walks each crate's `mod` tree.

import type { Language } from '../../model/language.ts';
import type { Parsers } from '../../parse/grammars.ts';
import { isFile } from '../../util/io.ts';
import type { Configuration } from '../../workspace/configuration.ts';
import type { Frontend, WorkspaceLayout } from '../../workspace/layout.ts';
import { joinPath } from '../../workspace/path.ts';
import { discover } from './discovery.ts';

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
}
