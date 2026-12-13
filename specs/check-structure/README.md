# check-structure: a TypeScript port of deslop-please

## Next Agent Prompt

*Status (2026-12-13):* slices 01–11 done. Rust and TS/JS run end to end,
byte-exact with the oracle on every golden and live on this repo, `video/`
and upstream. 348 tests, none skipped with the oracle set. Timings: this repo
2.2 s (oracle 0.38 s), upstream 0.85 s (oracle 0.19 s). Slice 12 done: `refactor-codebase` step 1 runs the tool, and an installed copy
runs with nothing on PATH (`test/install.test.ts`). Next: the whole-spec
review, then consolidate `decisions.md` and close the spec. Tests:
`npm run test:check-structure`. Type check: `npm run typecheck:check-structure`.
Decisions made during the build go in [decisions.md](decisions.md).

You are porting the Rust linter **deslop-please** to TypeScript that runs on
plain Node, as `check-structure`. It is a script inside
`skills/review/refactor-codebase/` and checks TS/JS and Rust code.

- **Process:** follow [implement-spec](../../skills/implement/implement-spec/SKILL.md)
  and [port-features](../../skills/implement/port-features/SKILL.md). Copy
  upstream's code and translate it; never rewrite it from your own understanding.
- **One slice at a time:** take the lowest unchecked slice below and read its
  file. Land it with its gate green. Commit it on its own.
- **Gates:** every gate is a parity diff against upstream (the "oracle") that
  must come back empty, apart from the permitted differences listed below. When
  a diff is not empty, fix the port, not the test or the normalizer.
- **Before you end a pass:** update this section — status, date, next pickup
  point and the checklist.

Setting up the oracle, if `$CHECK_STRUCTURE_ORACLE` is not already set:

```bash
D=$(mktemp -d) && git clone -q https://github.com/deterministic-machines/deslop-please "$D/r" \
  && git -C "$D/r" checkout -q 18337978d886e819c96e540740fe81cf1ec11c1f \
  && (cd "$D/r" && cargo build --release -q) \
  && export CHECK_STRUCTURE_ORACLE="$D/r/target/release/deslop-please" CHECK_STRUCTURE_UPSTREAM="$D/r"
```

On the machine this was built on, the checkout and its build are at
`~/.cache/check-structure/upstream`.

**Checklist**

- [x] 01 [Foundations and parser spike](slices/01-foundations-and-parser-spike.md)
- [x] 02 [Parity harness and goldens](slices/02-parity-harness-and-goldens.md)
- [x] 03 [IR model and codec](slices/03-ir-model-and-codec.md)
- [x] 04 [Analysis, graph, module-cycle, tangle](slices/04-analysis-graph-cycles-tangles.md)
- [x] 05 [Remaining lints and check()](slices/05-remaining-lints.md)
- [x] 06 [Report, allow list, CLI on IR](slices/06-report-allow-cli.md)
- [x] 07 [Workspace scaffolding and Rust discovery](slices/07-workspace-and-rust-discovery.md)
- [x] 08 [Rust lowering](slices/08-rust-lowering.md)
- [x] 09 [Bind and the Rust end to end](slices/09-bind-and-rust-end-to-end.md)
- [x] 10 [TS discovery and resolver](slices/10-ts-discovery-and-resolver.md)
- [x] 11 [TS lowering and the TS end to end](slices/11-ts-lowering-and-end-to-end.md)
- [x] 12 [Ship: skill wiring, install smoke test, performance](slices/12-ship.md)

When every slice is checked, run [close-spec](../../skills/implement/close-spec/SKILL.md).

## Goal

`refactor-codebase` step 1 asks the agent to script "a skeleton … and a graph
of what imports what". check-structure does that deterministically:

- **module-cycle:** modules that use each other.
- **tangle:** types that know each other in a cycle across modules.
- **field-leak:** a type's fields touched from outside it.
- **shallow-module:** a module whose callers use most of what it exposes.
- **wide-directory** and **long-file:** directories and files too big to hold
  in mind.
- **time-in-test:** tests that sleep or read the real clock.

Everyone who installs the skills gets it without Rust, a native binary or
`npm install`. Only agents run it; the user won't.

## Decisions (with reasons)

| Decision | Reason | Decided by |
|---|---|---|
| Not vendoring the Rust tool | It needs a Rust toolchain or a 22 MB binary per platform, and shipping it means owning a fast-moving copy | user |
| A faithful TS port instead | Plain Node is enough to run it. A port is checked line for line against upstream; a rewrite can't be | user |
| Home: a script inside `refactor-codebase`, not its own skill | The user chose it; that is the skill whose step 1 it serves | user |
| Name: `check-structure` | port-features says to naturalize names. The allow file becomes `.check-structure.allow` | user |
| Languages: TS/JS and Rust only | Go, Python, Swift and JVM are out | user |
| Parser: tree-sitter via `web-tree-sitter` WASM | Keeps the port faithful and its output diffable. The TypeScript compiler API was rejected: it would be a rewrite, it would vendor about 10 MB, and parity would break | user |
| Kept: all 7 lints, text, `--json`, `--write-ir`, `--allow`, `--update-allow`, `--ignore`, `--lang` | Agents need JSON. `--write-ir` is what parity diffs. Allow and ignore let an agent baseline a codebase | user |
| Kept: `--target`, `-F/--features`, `--all-features`, `--no-default-features`, the positional `<crate_or_mod>` scope, `-V`, `-h` | They are agent-facing and the user left them to me ("it's for YOU"). The cfg flags decide which Rust code is seen, and upstream's gated tests need them. The scope lets an agent check only the module it touched | me |
| Dropped: SARIF, `--from-ir`, the Go, Python, Swift and JVM frontends | Not needed | user |
| Upstream's output is committed as goldens | `node --test` proves parity anywhere, without Rust. Real repos are compared live only | user |
| `mixed` is copied without its Go and Python parts | Those languages are out; the oracle then sees the same files as the port | me |
| Live runs on this repo compare against the oracle's live output, not a fixed count | The copied fixtures (with their `Cargo.toml` and `package.json`) are part of this repo now, so the oracle's diagnostics on it change as the repo does | me |
| No compat or migrations | It's a new feature | default |
| Rust grammar: the **v0.24.2** `tree-sitter-rust.wasm` from the GitHub release, not npm's 0.24.0 | Upstream's `Cargo.lock` pins 0.24.2. npm 0.24.0's `grammar.json` differs (`unsafe extern`, `&raw const`, `string_close`). The 0.24.2 release WASM was tried in web-tree-sitter 0.25.10 and parses both | me (draft C recon) |
| TS grammars: npm `tree-sitter-typescript@0.23.2` | Its `grammar.json` and `parser.c` are byte-identical to the crate upstream uses | me (draft C recon) |
| Runtime: `web-tree-sitter@0.25.10`, with its WASM rebuilt to read UTF-8 (`vendor/web-tree-sitter/utf8-input.patch`) | It matches upstream's `tree-sitter 0.25.10`. Read as UTF-16, error recovery differs from native, because tree-sitter weighs it by bytes skipped; that changed 78 of 2,693 defs on upstream's repo, e.g. in Rust macro arguments | me (slice 08 finding) |
| The pipeline runs in a `Worker` with a large `stackSizeMb` | Upstream uses 32 MB threads. A 5,000-term expression overflows Node's main stack; a Worker with 4 MB handles it | me (probed) |
| Tests: `node --test` over `*.test.ts`, with Node's built-in type stripping; erasable syntax only | Nothing to install, and it matches compare-screenshots' `node:test` precedent. Type checking is a dev-only `npx -y -p typescript@<pin> tsc` gate | me |
| The IR reader exists for tests only, with no CLI flag | It gates the lint half before any parser exists (slices 03–06) without bringing back `--from-ir` | me |
| Tests, fixtures and goldens ship inside the skill folder | `install-skills` copies the whole folder, as compare-screenshots already does. Cost: about 0.7 MB of fixtures plus about 4.3 MB of WASM. The alternative, moving tests out of the skill, was rejected so the skill stays self-contained | me |

## Upstream

- `deterministic-machines/deslop-please`, pinned at
  `18337978d886e819c96e540740fe81cf1ec11c1f` (v0.2.0, 2026-12-07), MIT.
- The IR spec is in `docs/ir.md`.
- Pipeline:
  `main.rs` → `treesitter::ir()` (discovery → lowering → `bind`) →
  `ir::Workspace` → `analysis::analyze` → `graph` → `lint::check` →
  `format` / `allow`.
- **The IR is the only link between frontend and backend.** That is why the
  lint half (slices 03–06) is ported and proven against the oracle's own IR
  before any parser exists.
- Kept Rust code is about 24k lines:

  | Area | Lines |
  |---|---|
  | lint | 2.2k |
  | analysis | 4.9k |
  | graph | 0.3k |
  | ir | 1.4k |
  | format, minus SARIF | ~0.6k |
  | bind | 3.9k |
  | rust frontend | 5.5k |
  | typescript frontend | 4.2k |
  | top level | 1.2k |

  Kept tests: about 200 unit tests and about 26 of the 43 end-to-end tests.
- How deterministic the oracle is (measured): `--write-ir` and `--json` were
  byte-identical across repeated runs on all 12 Rust/TS fixtures, on this repo
  (157 files, 16 MB IR, 5 diagnostics, before the fixtures were copied in) and on upstream itself (`--lang rust`:
  111 files, 8.5 MB IR, 0 diagnostics, 0.38 s).

## Invariants (every slice inherits these)

1. **One owner per concept**, and no second copy anywhere:

   | Concept | Owner |
   |---|---|
   | Rust ordering (BTreeMap/BTreeSet, UTF-8 byte order, enum declaration order, `None` first) | `src/util/order.ts`. Never `localeCompare`, and never a bare `<` on strings that may hold non-BMP text |
   | Rust text semantics (`str::lines`, `trim` that keeps U+FEFF, ASCII-only case, `from_utf8_lossy`, byte vs char length) | `src/util/text.ts` |
   | Stack size and the worker | `src/parse/host.ts` |
   | Grammar loading | `src/parse/grammars.ts` |
   | The tool name (`check-structure`) | `src/name.ts` |
   | Permitted differences from the oracle | `test/parity/normalize.ts`, as named rules |
   | What was vendored and where it came from | `vendor/SOURCES.md` |
   | Attribution | `THIRD_PARTY_NOTICES.md` |
2. **Tree-sitter positions are UTF-8 byte offsets**, as they are upstream.
   The vendored runtime is patched to read UTF-8 (see `vendor/SOURCES.md`).
   Text is sliced from `SourceText` (`src/parse/grammars.ts`) by byte offsets,
   or read as `node.text`; never slice a JS string with `startIndex`.
3. **JSON key order is upstream's insertion order.** Leave out empty, false or
   absent fields exactly where upstream does.
4. **Port the code, don't rewrite it.**
   - Keep upstream's module split and algorithms. Translate names to
     camelCase, with no other renames apart from `deslop-please` →
     `check-structure`.
   - Port bugs too (e.g. `format/picture.rs` measures width in UTF-8 bytes but
     pads in chars).
   - A difference in behaviour is a decision for the user, not a port edit.
5. **No attribution in code.** No per-file license headers and no "ported
   from" comments; `THIRD_PARTY_NOTICES.md` holds all of it.
6. **Done looks like this:**
   - The code reads as if this repo wrote it.
   - A case-insensitive search for `deslop` finds it only in
     `THIRD_PARTY_NOTICES.md`, `vendor/SOURCES.md`, the parity harness's
     oracle wiring and the goldens.

## Permitted differences from the oracle (the complete list)

Each is a named rule in `test/parity/normalize.ts`. Nothing else may differ:
not ordering, line numbers, symbols, notes, keys, JSON whitespace, picture
alignment, exit codes or allow-file entries.

1. **The `producer` field in the IR header:** `check-structure` instead of
   `deslop-please`.
2. **The tool name in human-facing text:** the stderr prefix, the text summary
   line, the allow file's header comment, usage, help and `--version`.
3. **Dropped surface:**
   - `--sarif`, `--from-ir` and `--lang go|python|swift|java|kotlin` are
     rejected as unknown. Those cases compare exit code 2 only.
   - Error messages that list the supported languages differ.
4. **Workspace root:** when the nearest manifest belongs to Go, Python, Swift
   or JVM, the root may differ. This applies only to cases tagged
   `foreign-root`.
5. **Time:** how long a run takes.

The corpus runs the oracle with `--lang rust,typescript` whenever a case also
holds other languages. That is a choice of corpus, not an allowed difference
in output.

## Slice graph

```
01 foundations + parser spike ─┬─ 02 harness + goldens ─ 03 IR ─ 04 analysis/cycles/tangles ─ 05 lints ─ 06 report/allow/CLI-on-IR ─┐
                               └─ 07 workspace + Rust discovery ─ 08 Rust lowering ─ 09 bind + Rust e2e ◀──────────────────────────────┘
                                                                     09 ─ 10 TS discovery/resolver ─ 11 TS lowering + TS e2e ─ 12 ship
```

- **Two tracks:**
  - The lint half (02→06) and the parser half (07→08) can proceed in parallel
    after 01.
  - They join at 09, the first source-to-diagnostics run.
- **Rust before TS:** all 19 of bind's unit tests are written in Rust source,
  so bind is only unit-gated once the Rust frontend exists.
- **The parse spike comes first (risk-first):** if WASM loading, the deep
  stack or the grammar pins fail, the plan dies in slice 01, not in slice 08.

## Comparison levels

Each slice gate names its levels.

| Level | Compares | Projection |
|---|---|---|
| L0 | `writeIr(readIr(oracleIr))` against `oracleIr` | none; must be byte-exact |
| L1 | lints and output computed from `readIr(golden.ir)` against the golden JSON, text and allow file | none, after `normalize` |
| L2 | the port's workspace layout against the oracle IR | `projectLayout`: files `{path,module,lines,test}`; package and module defs `{symbol,name,file,line}` |
| L3 | the port's `Lowered` against the oracle IR | `projectUnbound`: per def, `{file,line,kind,leaf name, type/params/body with symbols removed}`, sorted |
| L4 | the port's `--write-ir` against the oracle's | none, except the header |
| L5 | every CLI output: exit code, stdout, stderr, IR, allow file | none, after `normalize` |

## Known unknowns

| Unknown | First slice that finds out |
|---|---|
| ~~Whether web-tree-sitter trees match native trees~~ | Settled in 08: they do once the runtime reads UTF-8. L3 on upstream's whole repo: 0 diffs |
| Fidelity of the `oxc_resolver` subset (tsconfig `extends`/`paths`, extension alias, `exports`, workspace symlinks) | 10. Unsupported cases return `null` ("never guess") and are listed in a test |
| `ignore` crate semantics (`require_git`, parent and global excludes, hidden files) | 07. The harness pins `HOME`, `XDG_CONFIG_HOME` and `GIT_CONFIG_NOSYSTEM` |
| Speed: single-threaded WASM vs rayon | An early number in 09 (the upstream repo); the budget is in 12 |
| Node minimum: type stripping needs Node ≥ 22.18 | 01. The `.mjs` launcher checks it |

## Layout

```
skills/review/refactor-codebase/
  SKILL.md                     # step 1 gains the check-structure call (slice 12)
  LICENSE                      # existing
  THIRD_PARTY_NOTICES.md       # deslop-please MIT text, pinned SHA, ported paths, vendored packages
  scripts/check-structure/
    check-structure.mjs        # launcher: checks Node, then starts src/cli/main.ts in the worker host
    tsconfig.json              # dev-only type check (erasableSyntaxOnly, allowImportingTsExtensions, noEmit, strict)
    src/
      name.ts util/{order,text}.ts
      model/{tree,language}.ts ir/{model,jsonl,validate,print}.ts
      analysis/… graph/… lint/… report/{text,json,picture,color}.ts
      cli/{args,run,main,source,allow}.ts     # source.ts: the ir() pipeline and the list of frontends
      parse/{grammars,host}.ts
      workspace/{layout,walk,gitignore,root,glob,toml,pnpm,configuration}.ts
      lower/lowered.ts lang/rust/… lang/typescript/… bind/…
      **/*.test.ts
    dev/                       # human probes (parse, ir, lint-ir, walk, layout, lower, resolve)
    vendor/
      web-tree-sitter/ grammars/ [toml/] [ignore/] SOURCES.md
    test/
      fixtures/upstream/{fixtures,variants}/   # trimmed copies of upstream tests/
      parity/{corpus,materialize,oracle,normalize,compare,project}.ts
      parity/dev/{record-goldens,diff-ir}.ts
      parity/golden/<case>/…
```

The repo root's `package.json` gets
`"test:check-structure": "node --test skills/review/refactor-codebase/scripts/check-structure/"`.

## Human review

There is no visual surface, so no screenshot gates apply. The one review point
is non-blocking:
- **Slice 12:** a sample run on this repo, pasted into the hand-off.
- **Mid-build:** if a slice needs to decide a behaviour difference, record it
  here and keep going. Only the user can approve it, so flag it in the
  hand-off.
