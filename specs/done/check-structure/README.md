# check-structure: a TypeScript port of deslop-please

## What it is

`check-structure` is a structural linter for Rust and TS/JS code. It runs on
plain Node 22.18 or newer, with nothing to install, and it ships inside the
`refactor-codebase` skill. Step 1 of that skill runs it, and agents add its
findings to the refactor list. It reports seven kinds of finding:

| Finding | What it means |
|---|---|
| `module-cycle` | Two or more modules use each other |
| `tangle` | Several things reach into each other in a circle, spread across modules or too many to keep in mind |
| `field-leak` | Code outside a type uses that type's fields |
| `shallow-module` | A module shows more functions than a reader can keep in mind, and at least as many as it hides |
| `wide-directory` | A directory holds too many entries to keep in mind |
| `long-file` | A file has too many lines to read in one pass |
| `time-in-test` | A test sleeps or reads the real clock |

It is a faithful port of
[deslop-please](https://github.com/deterministic-machines/deslop-please) at
commit `18337978`, and is called "the oracle" below. Its output is
byte-identical to the oracle's, and a test suite proves it. Only agents run the
tool; the user doesn't.

- Entry point: `skills/review/refactor-codebase/scripts/check-structure/check-structure.mjs`.
- How it's used: `skills/review/refactor-codebase/SKILL.md`, step 1.
- Every decision made during the build that the user didn't make: [decisions.md](decisions.md).
- Attribution and the map from each upstream file to the port:
  `skills/review/refactor-codebase/THIRD_PARTY_NOTICES.md`.

## Why it is built this way

- **A port, not the Rust binary.** Shipping the Rust tool means either
  requiring a Rust toolchain or committing a 22 MB binary per platform. Either
  way, the repo would own a copy of a fast-moving project. Everyone who
  installs the skills already has Node.
- **A faithful port, not a rewrite.** Upstream's guards and quirks are bug fixes
  someone already paid for (see `skills/implement/port-features/SKILL.md`).
  - A port can be checked against upstream byte for byte; a rewrite can only
    be judged by opinion.
  - So the algorithms are upstream's, quirks included. For example,
    `src/report/picture.ts` measures widths in UTF-8 bytes but pads in
    characters.
  - The module layout differs only where the tool flagged its own code (see
    decisions S1).
- **Tree-sitter through WASM, not the TypeScript compiler.**
  - Upstream parses with tree-sitter. The compiler API would resolve more
    names, but it would be a rewrite, it would vendor about 10 MB, and it would
    break parity.
  - The tree-sitter runtime and grammars are vendored as WASM (`vendor/`), so
    nothing has to be installed.
- **Only TS/JS and Rust.** The user scoped it to those two. Upstream's Go,
  Python, Swift and JVM code was deleted, not ported.
- **What the CLI keeps and drops.**
  - Kept: text, `--json`, `--write-ir`, `--allow`, `--update-allow`,
    `--ignore` and `--lang`, plus the Rust cfg flags and the scope argument.
  - Dropped: `--sarif`, `--from-ir`, and the Go, Python, Swift, Java and
    Kotlin languages. All of them are rejected with exit 2.

## Invariants

Breaking any of these makes output drift silently from upstream.

1. **Rust's orderings have one owner: `src/util/order.ts`.**
   - Rust compares strings by UTF-8 bytes, but JavaScript's `<` and `sort()`
     compare UTF-16 units. The two disagree above U+FFFF.
   - In shipped code, every sorted collection and every string sort uses
     `compareBytes`/`SortedMap`/`SortedSet`. Never `localeCompare`, and never a
     bare `sort()` on strings. Tests sort only ASCII names.
   - Rust path semantics live in `src/util/path.ts`, built on the same
     comparators.
2. **Rust's text semantics have one owner: `src/util/text.ts`.** That covers
   `str::lines`, `trim` keeping U+FEFF, ASCII-only case changes, lossy UTF-8,
   and byte vs character length. IO errors and strict UTF-8 decoding live in
   `src/util/io.ts`.
3. **Tree-sitter positions are UTF-8 byte offsets, as they are upstream.**
   - Text comes from `SourceText.slice` (`src/parse/grammars.ts`) or
     `node.text`.
   - Never slice a JS string with `startIndex`/`endIndex`.
   - Node helpers live in `src/parse/node.ts`.
4. **The vendored runtime reads UTF-8.**
   - `vendor/web-tree-sitter/tree-sitter.wasm` is built from tree-sitter
     v0.25.10 with `vendor/web-tree-sitter/utf8-input.patch`. `SOURCES.md`
     explains why and how to rebuild it.
   - Swapping in npm's build brings back different error recovery (see Dead
     ends).
5. **Every run happens on a worker with a large stack** (`src/parse/host.ts`).
   - Walks recurse as deep as the code nests.
   - Upstream uses 32 MB threads; the port uses 64 MB.
   - `check-structure.mjs` checks the Node version before loading any
     TypeScript.
6. **JSON keys come out in upstream's insertion order.** Empty, false and absent
   fields are left out exactly where upstream leaves them out
   (`src/ir/jsonl.ts`, `src/report/json.ts`).
7. **Allowed differences from the oracle are named rules in
   `test/parity/normalize.ts`.** The tool name, the version and the dropped
   surface. Nothing else may differ.
8. **The tool name has one owner: `src/name.ts`.** The upstream name appears
   only in the notices, the parity harness's allowed-difference rules
   (`test/parity/normalize.ts`) and their tests, and the goldens.
9. **Every vendored file has a sha256 row in `vendor/SOURCES.md`,** except
   our own three: `SOURCES.md`, `web-tree-sitter/tree-sitter.d.ts` and
   `web-tree-sitter/utf8-input.patch`. `src/parse/grammars.test.ts` fails when
   a file is missing a row or its hash doesn't match.

## How parity is proven

The proof lives under `scripts/check-structure/test/`.

- **Inputs and recorded outputs:**
  - `fixtures/upstream/` holds upstream's Rust and TS fixtures and variants.
    `mixed` was trimmed of its Go and Python parts.
  - `parity/golden/` holds the oracle's output for every case in
    `parity/corpus.ts` not tagged `host`, in each of that case's modes.
- **Comparison levels**, in `parity/parity.test.ts`:

  | Level | What is compared |
  |---|---|
  | L0 | IR read and write |
  | L1 | Lints from IR |
  | L2 | Workspace layout |
  | L3 | Lowered defs |
  | L4/L5 | Whole IR and CLI output, byte for byte |

  With `CHECK_STRUCTURE_ORACLE` set, L4/L5 also run live on the tool's
  own source and the corpus cases that depend on the host. Upstream's repo runs
  too, with `--lang rust`, when `CHECK_STRUCTURE_UPSTREAM` is also set. No test
  reads the repo the skill is installed in.
- **Install check:** `install.test.ts` runs a copy of the skill folder from
  outside the repo, inside a CommonJS project, with an empty `PATH`. The tool's
  own `package.json` says it is ES modules, so the project around it can't.
- **Commands:**
  - Tests: `npm run test:check-structure`
  - Type check: `npm run typecheck:check-structure`
  - Re-recording goldens from a built oracle:
    `node test/parity/dev/record-goldens.ts`
- **Moving to a newer upstream:**
  1. Build the new upstream.
  2. Re-record the goldens.
  3. Port what the diffs point at.

## Dead ends

- **Vendoring the Rust binary.** Rejected for the toolchain and binary-size
  reasons above.
- **The TypeScript compiler API for TS.** Rejected; see "Why".
- **npm's `tree-sitter-rust@0.24.0`.** Upstream pins 0.24.2, and npm doesn't
  have it. 0.24.0's grammar parses `unsafe extern` and `&raw const` differently.
  The GitHub release WASM of 0.24.2 is used instead.
- **npm's web-tree-sitter runtime as is.**
  - It hands source to the parser as UTF-16. Tree-sitter weighs error recovery
    by bytes skipped (`ERROR_COST_PER_SKIPPED_CHAR`), so on text that doesn't
    parse, it recovers differently from native.
  - Example: upstream parses Rust macro arguments on their own, such as
    `[0; count]`.
  - On upstream's repo, 78 of 2,693 defs came out different. A native parse
    through `parse_utf16_le` reproduced the WASM trees, which proved the
    cause.
  - Rebuilding the grammar WASM from the crate's `parser.c` changed nothing;
    the runtime's input encoding was the cause.
- **A permitted difference for code that fails to parse.** Considered instead of
  patching the runtime. Rejected, because every Rust repo with macros hits it.
- **Lowering as free functions in separate files**, mirroring Rust functions
  one for one. The tool flagged its own code with a 19-function tangle and a
  module cycle. Upstream avoids that only because the functions are methods of
  one struct in one file. The port uses class chains instead
  (`src/lang/{rust,typescript}/lower/`).
- **Live L1/L2/L3 parity runs.** Redundant once live L4/L5 compares the whole
  IR and output, and they cost about 10 s per run.

## Pointers

All paths are under `scripts/check-structure/`.

**Pipeline**

| Step | Where |
|---|---|
| Launcher | `check-structure.mjs` |
| Worker host | `src/parse/host.ts`, `thread.ts` |
| CLI | `src/cli/main.ts`, then `args.ts` and `run.ts` |
| Source to IR | `src/cli/source.ts` (`loadSource`: the frontend list and the order of steps), `src/workspace/load.ts` (discovery and per-file lowering), then `src/bind/` |
| IR model and codec | `src/ir/` |
| From IR to diagnostics | `src/analysis/` (`analyze`), then `src/graph/` and `src/lint/check.ts` |
| Output | `src/report/` |
| Allow file | `src/cli/allow.ts` |

**Frontends**

| What | Where |
|---|---|
| Rust | `src/lang/rust/`: discovery, `cfg.ts`, imports, `lower/` |
| TS/JS | `src/lang/typescript/`: discovery, imports, `lower/`, and `resolve/` (a subset of `oxc_resolver` that never guesses) |
| Workspace | `src/workspace/`: root, walk, gitignore, globs, TOML, pnpm, `Configuration` |

**Dev probes**

| Probe | Runs |
|---|---|
| `dev/parse.ts` | One parse |
| `dev/ir.ts` | IR read, write and print |
| `dev/lint-ir.ts` | Lints from an IR file |
| `dev/lower.ts` | Lowering |
| `dev/resolve.ts` | The resolver |
| `dev/walk.ts` | The walker |
| `dev/typecheck.sh` | The type check |
