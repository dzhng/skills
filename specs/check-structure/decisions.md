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

## Slice 09 (delegated: bind and the Rust end to end)

- **Bind drops the Swift, Go, Python and JVM paths** (package decls, member
  imports, extensions, supertypes, `inherited`, implicit self/this). Only those
  languages fill them. The `HOLDERS` and `typing.*` tables stay verbatim,
  because they also decide what TS and Rust resolve to. *Sound.*
- **`src/bind/binder.ts` holds the shared state, and the passes are functions
  over it.** Upstream's split, where every module reaches back into `Binder`,
  would make directory cycles that the tool reports in itself. *Sound.*
- **The `ir()` pipeline and the list of frontends live in
  `src/cli/source.ts`,** not `src/workspace/`, to avoid a workspace ↔ bind
  cycle. **`allow.ts` moved into `src/cli/`,** its only user, after `src/` was
  reported as a wide directory. *Sound; the README layout is updated.*
- **`Tree.clone()` was added,** so that marking test-only modules works on a
  copy while `bindImport` still sees the layout's own tree, as upstream does.
  *Sound.*
- **`dropped-surface` is implemented as decided.** The oracle's output is ignored.
  The port must exit 2, print nothing to stdout, write no files, and start
  stderr with `unexpected argument '` or, for `--lang go`,
  `'…' is not a language`. *Sound.*
- **Parity runs one subtest per case.** A case whose golden IR has a TS package
  is skipped as "awaiting TS frontend" until slice 11. *Provisional: slice 11
  removes the skip.*
- **Speed:** on upstream's repo, `--lang rust`, the port takes 0.85 s and the
  oracle 0.19 s. Tests don't time anything, because a test that reads the clock
  is itself a `time-in-test` finding. *Within slice 12's budget.*

## Slice 10 (delegated: TS discovery and the resolver)

- **The resolver ports more than the slice listed:**
  - project references, `rootDirs` and `${configDir}`;
  - the `exports` and `imports` maps, and `NODE_PATH`;
  - query and fragment parsing;
  - tsconfig `include`/`exclude`/`files` ownership, with a port of fast-glob's
    matcher;
  - bare-package `extends`.

  Upstream's automatic tsconfig option reaches all of these, and one real repo
  showed 3,280 mismatches without references. Checked against the real
  `oxc_resolver 11.24.3`: about 108k imports across 9 repos, 0 differences.
  *Sound.*
- **Unsupported cases throw a separate `Unsupported` error** that no swallowing
  path catches, so they can never fall through to a guess. They are a `file://`
  specifier, an `extends` that is a `#` subpath import, and a tsconfig written
  as a JSON array. *Sound.*
- **JSONC comment stripping is a port of json-strip-comments** (Apache-2.0,
  with its license in the notices), not a vendored file. *Sound.*
- **The resolver returns `undefined`, not `null`,** as the rest of the
  codebase does. *Sound.*
- **Known unmodeled gaps:**
  - serde rejecting a tsconfig with a duplicate field;
  - simd-json iterating `exports` objects with more than 32 keys in hash order;
  - integer-like JSON keys, which JavaScript reorders.

  *Accepted: very unlikely, and noted here.*

## Slice 11 (delegated: TS lowering and the TS end to end)

- **TS lowering is a chain of classes** (`TypeReader` → `CodeLowerer` →
  `Lowerer`), not free functions. Written as free functions, the oracle
  reported a 19-function tangle in `expr`. Upstream avoids it because they are
  all methods of one `Lowerer`. *Sound.*
- **Helpers moved to break cycles:**
  - `decorators`, `heritage`, `class_body` and `enum_values` went from
    `mod.rs` to `expr.ts`;
  - the small syntax readers went to `syntax.ts`;
  - the upstream function `constructor` is now the method `constructed`.

  *Sound.*
- **`unasked` moved to `src/lower/lowered.ts`,** shared by Rust and TS. *Sound.*
- **The TS analysis tests run on the port's own frontend.**
  `test/support/oracle-ir.ts` is deleted. This settles the slice 04–06
  provisional entry. *Sound.*
- **The "awaiting TS frontend" skip is gone,** and L2 and L3 compare whole IRs,
  not just their Rust part. This settles the slice 09 provisional entry.
  *Sound.*
- **The deep TS test runs `cli()` on the worker** against a temporary workspace.
  Upstream's version is JVM-only. *Sound.*

## Slice 12 (orchestrator)

- **The install smoke test is a permanent test** (`test/install.test.ts`). It
  copies the skill folder alone, runs it from a workspace outside the repo with
  an empty `PATH` and `NODE_PATH`, and compares it with the in-place run on two
  fixtures that have findings. Checked by hand as well: the installed copy's
  output equals the oracle's on `typescript`, `field_leak` and `mixed`.
  *Sound.*
- **SKILL.md tells the agent to list the cause behind each finding,** not a
  move that hides it. This carries over upstream's own `AGENTS.md` advice.
  *Sound.*
- **Performance needs no worker pool:** this repo takes 2.2 s and upstream
  0.85 s, against a 20 s budget. *Sound.*
- **Size:** the skill folder is 8.3 MB: 4.3 MB of vendored WASM and JS, 2.8 MB
  of tests, fixtures and goldens. *Accepted, as planned.*
