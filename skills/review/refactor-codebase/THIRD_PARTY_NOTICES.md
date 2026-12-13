# Third-party notices

## deslop-please

`scripts/check-structure/` is a TypeScript port of
[deslop-please](https://github.com/deterministic-machines/deslop-please) at
commit `18337978d886e819c96e540740fe81cf1ec11c1f`. Ported paths, upstream →
here (under `scripts/check-structure/`):

- `src/treesitter/mod.rs` (`STACK`, `line_count`) → `src/parse/host.ts`, `src/util/text.ts`
- `tests/fixtures/` and `tests/variants/` for the Rust and TypeScript fixtures,
  copied unchanged except that `mixed` leaves out its Go and Python parts →
  `test/fixtures/upstream/`
- `tests/end_to_end.rs` (`workspace()` and the scenario cases) →
  `test/parity/materialize.ts`, `test/parity/corpus.ts`
- the output of deslop-please on those cases → `test/parity/golden/`
- `src/ir/mod.rs`, `src/ir/types.rs` → `src/ir/model.ts`
- `src/ir/json.rs` → `src/ir/jsonl.ts`
- `src/ir/validate.rs` → `src/ir/validate.ts`
- `src/ir/print.rs` → `src/ir/print.ts`
- `src/ir/tests.rs` → `src/ir/model.test.ts`
- `src/tree.rs` → `src/model/tree.ts`
- `src/language.rs` (Rust and TypeScript only) → `src/model/language.ts`
- `src/configuration.rs` → `src/workspace/configuration.ts`
- `src/analysis/` (the Rust and TypeScript tables only, without the
  Go-only `fresh.rs`) → `src/analysis/`, with `mod.rs` split into
  `program.ts` and `analyze.ts`, and `lang/mod.rs` → `lang/lang.ts`
- `src/analysis/tests.rs` (`Sample`) → `test/support/sample.ts`, and its
  tests → `src/analysis/analyze.test.ts`
- `src/analysis/lang/tests/` (Rust and TypeScript) →
  `test/support/lang-uses.ts`, `src/analysis/lang/{rust,typescript}.test.ts`
- `src/graph/mod.rs`, `src/graph/components.rs` → `src/graph/graph.ts`,
  `src/graph/components.ts`
- `src/lint/mod.rs` (the diagnostic, ties, names) → `src/lint/diagnostic.ts`,
  `src/lint/circles/circle.ts`, `src/lint/naming.ts`
- `src/lint/mod.rs` (`check`, `resolve_node`) → `src/lint/check.ts`
- `src/lint/{cycles,tangles}.rs` → `src/lint/circles/{cycles,tangles}.ts`
- `src/lint/{leaks,shallow,layout,clocks}.rs` →
  `src/lint/{leaks,shallow,layout,clocks}.ts`
- `src/format/mod.rs` → `src/report/text.ts`, `src/report/json.ts`,
  `src/report/color.ts`
- `src/format/picture.rs` → `src/report/picture.ts`
- `src/allow.rs` → `src/allow.ts`
- `src/main.rs` (the arguments, the run and the exit code, without SARIF and
  `--from-ir`) → `src/cli/args.ts`, `src/cli/run.ts`, `src/cli/main.ts`
- `tests/ir_round_trip.rs` (its contract) → `src/lint/check.test.ts`

```
MIT License

Copyright (c) 2026 Deterministic Machines, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Vendored packages

`scripts/check-structure/vendor/` holds web-tree-sitter (MIT), tree-sitter-rust
(MIT) and tree-sitter-typescript (MIT), each with its license.
`vendor/SOURCES.md` lists every file, its source and its sha256.
