# Vendored files

Each file is copied unchanged from the source named here. The tests check every
sha256 below.

| File | Source | sha256 |
|---|---|---|
| `web-tree-sitter/tree-sitter.js` | npm `web-tree-sitter@0.25.10` | `d4fc466df6358055253bc4cdaab23cdf84fe00741fa5a4ff56506c06c533da42` |
| `web-tree-sitter/tree-sitter.wasm` | npm `web-tree-sitter@0.25.10` | `f38dcc4b43b818f9a0785bc1c6d5611a75ac4cdd428ff3f02757c34ca4e46d7f` |
| `web-tree-sitter/web-tree-sitter.d.ts` | npm `web-tree-sitter@0.25.10` | `6b399f896607ce2567b6fb2fe5e0b9fb703b900add968c818c4018caa338af16` |
| `grammars/tree-sitter-rust.wasm` | GitHub release `tree-sitter/tree-sitter-rust` v0.24.2 | `24c89bd9252255e4aebbcbd7d2d308bd92c86dd95a130fdc80efa49577b8d738` |
| `grammars/tree-sitter-typescript.wasm` | npm `tree-sitter-typescript@0.23.2` | `778025db5a8be0e70f8ccc3671e486dfeddd048c25d9e8a70c26de2e1bf6f97d` |
| `grammars/tree-sitter-tsx.wasm` | npm `tree-sitter-typescript@0.23.2` | `79e5da75ea62855a0cd67177685f0164eac87d5f630b3cbe1e0a099751ad30f8` |

Licenses: `web-tree-sitter/LICENSE`, `grammars/LICENSE-tree-sitter-rust` (from
the v0.24.2 tag) and `grammars/LICENSE-tree-sitter-typescript`.

## Why these versions

The grammars match the crates the original Rust tool is built with
(`tree-sitter-rust 0.24.2`, `tree-sitter-typescript 0.23.2`). Checked on
2026-12-13: `src/grammar.json` at the `tree-sitter-rust` v0.24.2 tag, and
`typescript/src/grammar.json` and `tsx/src/grammar.json` in the npm package, are
byte-identical to those in the crates. npm's newest `tree-sitter-rust` is 0.24.0,
whose grammar differs (`unsafe extern`, `&raw const`), so the Rust WASM comes
from the GitHub release. The runtime matches the crate `tree-sitter 0.25.10`.

`web-tree-sitter/tree-sitter.d.ts` is ours: a one-line re-export, so that
TypeScript finds the runtime's declarations (which declare the module
`web-tree-sitter`) beside `tree-sitter.js`.
