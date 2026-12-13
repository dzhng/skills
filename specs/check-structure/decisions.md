# Decisions ledger

Decisions made during implementation where the spec was silent. Appended per
pass; consolidated when the spec closes.

## Slice 01

- **Tests sit next to their sources** (`src/**/x.test.ts`), with test-only
  helpers under `test/`. Upstream keeps unit tests beside their modules, so
  ported tests land beside the ported code. *Sound.*
- **The type check installs TypeScript 5.9.3 and `@types/node` 24.10.1 into a
  cache in `$TMPDIR`** (`dev/typecheck.sh`), not into the repo. The repo stays
  free of dependencies, and `npx -p` alone can't supply `@types/node` to `tsc`.
  *Sound.*
- **The worker gets 64 MB of stack.** That is twice upstream's 32 MB. The
  5,000-term walk overflows on the main thread and passes on the worker.
  *Sound; revisit only if memory use matters.*
- **Worker setup errors exit 2 with the stack on stderr**, matching upstream's
  exit code for runtime errors. *Sound.*

## Slices 02–03 (delegated; integrated by the orchestrator)

- **Goldens record every output mode for each case** (`ir.jsonl`, `out.txt`,
  `out.json`, `allow`, `run.json`). `run.json` holds the oracle SHA, a digest of
  the case's inputs, and the arguments, so a stale golden is caught. *Sound.*
- **Case ids are paths** (`field_leak/getters/lent-getter`). *Sound.*
- **The absolute workspace path is replaced with `<workspace>` on both sides when
  output is captured,** not in `normalize`. It isn't a difference between oracle
  and port. *Sound.*
- **Runs pass on only `PATH` from the caller,** plus the spec's variables and the
  case's own. A stray `RUSTFLAGS` can't change results. *Sound.*
- **`gated` cases default to `--target x86_64-unknown-linux-gnu`.** A test makes
  sure every case with a host-dependent `cfg` passes `--target`. *Sound.*
- **The harness switches its port-side levels on as the port grows**
  (`PORT_CLI_READY`, and L0 once `src/ir/jsonl.ts` exists). *Sound; the flag is
  deleted when slice 09 connects the CLI.*
- **Every IR model field is always present, `undefined` when absent.** Ported
  equality tests can then compare whole objects. *Sound.*
- **`readIr` throws upstream's messages.** For malformed JSON, the message is
  JavaScript's. No flag reaches the reader, so users never see it. *Sound.*
- **Upstream's one-value-per-line check is kept** with a small scan
  (`firstValueEnd`). *Sound.*
- **A whole number written as a float (`1.0`) reads as 1;** upstream reads 0.
  No producer writes one. *Accepted as a test-only difference.*
- **Tests that need deep nesting run in a child process on the worker stack,**
  through `dev/ir.ts`. *Sound.*
- **The IR's `NodeKind` and the tree's `NodeKind` keep upstream's two names,**
  imported with an alias where both are used, as upstream does. *Sound.*
- **Spec errata:**
  - Upstream has 27 variants for the kept fixtures, not 28.
  - `gated/host` runs live and has no golden.
  - The `foreign-root` rule has no case left after `mixed` was trimmed.
  - Upstream's own `validateIr` rejects the oracle's IR of this repo; only
    `--from-ir` validates upstream, so the CLI never runs it.
- **`Configuration` was ported ahead of slice 07** (into
  `src/workspace/configuration.ts`), because the CLI (06) and Rust discovery
  (07) both need it and run in parallel. *Sound.*

## Slices 04–06 (delegated: the lint half)

- **Ids are plain numbers. `Program.wrappers` is a plain `Map`,** because upstream
  only looks it up. *Sound.*
- **Rust enums with data became unions tagged by `kind`.** A `Lint` is its name,
  ordered by the `LINTS` tuple. *Sound.*
- **Files split where the oracle flagged the port itself:**
  - `analysis/mod.rs` → `program.ts` and `analyze.ts`; as one file, the
    oracle saw a module cycle;
  - `lint/mod.rs` → `diagnostic.ts`, `naming.ts` and `circle.ts`;
  - the circle lints → `src/lint/circles/`, after `src/lint/` was reported
    as a wide directory.

  The port's own code adds no diagnostics when this repo is checked. *Sound.*
- **Go, Python, Swift and JVM branches were deleted,** and so was `fresh.rs`,
  which only fires for Go, along with `Reference.fresh` and the one check in
  `leaks` that read it. *Sound: same output for Rust and TS.*
- **File-error messages copy Rust's** (`strerror` text plus `(os error N)`), in
  `src/cli/io.ts`. *Sound.*
- **`--version` prints `check-structure 0.1.0`** (`VERSION` in `src/name.ts`).
  *Sound.*
- **Frontend-dependent analysis tests run on the oracle's IR for now**
  (`test/support/oracle-ir.ts`). *Provisional: switch to the port's frontend in
  09 (Rust) and 11 (TS).*
- **`clean/dropped-sarif` can't pass as normalized today.** On `clean`, the
  oracle exits 0 on `--sarif`; the port must reject it with exit 2. *Decision:
  the `dropped-surface` rule ignores the oracle's output and requires exit 2 and
  "unexpected argument" from the port. Lands in 09, when L5 runs.*

## Slices 07–08 (delegated: the Rust parser half)

- **Vendored `smol-toml@1.9.1` for TOML, and `ignore@7.0.5` for gitignore
  matching.** 7.0.5 predates a rewrite of the matcher. `gitignore.ts` calls the
  package's internal `_rules.test`, because the public `test` also checks parent
  directories, which the Rust crate doesn't. The file is pinned and its sha256
  is checked. *Sound, but brittle against an upgrade; the pin makes that
  explicit.*
- **A malformed `Cargo.toml` reports smol-toml's error text,** not the toml
  crate's. No corpus case covers it. *Accepted difference in an error path.*
- **Rust path semantics live in `src/workspace/path.ts`** (join without
  normalizing, component-wise compare). Its `comparePaths` is built on
  `order.ts`. *Sound.*
- **The `pnpm.ts` port moved to slice 10,** where TS discovery uses it.
  *Sound.*
- **The temporary IR emitter is `src/lower/ir-before-bind.ts`.** It also places
  module defs, because their file and line come from lowering. *Slice 09
  deletes it.*
- **The L3 projection also compares** `test`, `exported`, `implements`, `bounds`
  and `annotations`. It drops impl names and `form: "optional"`, which binding
  sets. *Sound; stricter than the spec.*
- **The web-tree-sitter runtime was rebuilt to read UTF-8**
  (`vendor/web-tree-sitter/utf8-input.patch`), by the orchestrator.
  - Read as UTF-16, error recovery differed from native on 78 of 2,693 defs in
    upstream's repo. A native UTF-16 parse reproduced the WASM trees, which
    proved the cause.
  - Positions are now byte offsets, as upstream's are.
  - Rebuilding the grammar WASM from the crate's `parser.c` changed nothing,
    so the release grammar stays.
  - The alternative was a permitted difference for code that fails to parse;
    it was rejected because real repos hit it.

  *Sound.*
