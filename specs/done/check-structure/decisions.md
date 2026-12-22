# Decisions ledger

The decisions made while building check-structure where the spec or the user
didn't say what to do. Each was checked against the code as it shipped. Grouped
by verdict; within a group, the least confident comes first.

"The oracle" is the original Rust deslop-please binary at commit 18337978. The
port is tested to produce byte-identical output to it.

**Review these first:** the self-built parser runtime (N1), what the skill now
weighs (N2), and the findings the tool reports in its own code (N3).

## Needs you (a provisional call is in place and can be reversed)

### N1. The vendored parser runtime is a build of our own, not npm's

*When:* slice 08, as a fix by the orchestrator.

- **What happened:** the port parses code with tree-sitter compiled to
  WebAssembly (`web-tree-sitter`).
  - npm's build hands the source to the parser as UTF-16, two bytes per
    character.
  - Tree-sitter decides how to recover from a syntax error partly by "how many
    bytes would I skip?". With every byte counted twice, it sometimes picks a
    different recovery than the native Rust tool, which reads UTF-8.
  - Example: upstream lowers the arguments of a Rust macro on their own.
    `vec![0; count]` parses its argument text `[0; count]`, which isn't
    valid code by itself. Native gives `(ERROR (array_expression …))`; npm's
    WASM gives `(expression_statement (array_expression …) (MISSING ";"))`.
  - On upstream's own repo, 78 of 2,693 definitions came out different.
- **Proof of the cause:** a native parse fed UTF-16 reproduced the WASM trees
  exactly.
- **What the code does today:**
  - `vendor/web-tree-sitter/tree-sitter.wasm` is rebuilt from tree-sitter
    v0.25.10 with a 20-line patch (`vendor/web-tree-sitter/utf8-input.patch`).
    The patch makes it read UTF-8, and positions become byte offsets, as they
    are natively.
  - `src/parse/grammars.ts` feeds it one character per byte and decodes node
    text back.
  - The JS glue from npm is unchanged; the rebuilt WASM has the same imports
    and exports.
  - Result: 0 differences on upstream's repo and on this one.
- **The alternative not built:** keep npm's runtime and add a permitted
  difference ("code that fails to parse may lower differently").
- **The gap:** the spec assumed npm's runtime behaves like the native one.
- **The reach:** you now own a binary built by us. Upgrading web-tree-sitter
  means re-applying the patch and rebuilding with Docker; `vendor/SOURCES.md`
  has the steps. The build is not bit-for-bit reproducible, so a test pins the
  sha256 of the file that shipped.
- **Verdict:** needs-user, because shipping a self-built binary is a
  supply-chain choice.
  - **Provisional:** keep it. It is the only way to match upstream on real
    code.
  - **To reverse:** restore npm's `tree-sitter.wasm` (sha256 in git history),
    revert `SourceText` to UTF-16 indexing, and add the permitted difference.
- **Confidence:** medium.

### N2. Tests, fixtures and expected outputs ship inside the skill

*When:* slices 01–12.

- **What happened:** `npx skills add` and `install-skills` copy a skill's
  whole folder.
- **What the code does today:** `refactor-codebase/` is now 8.3 MB:
  - 4.3 MB of vendored WASM and JS;
  - 2.8 MB of tests, upstream's fixtures and upstream's recorded outputs
    ("goldens");
  - the port's code.

  Everyone who installs the skill gets the test suite too.
- **The alternative not built:** move `test/` out of the skill folder, for
  example to a repo-level `tests/check-structure/`. Installs would be about
  3 MB smaller, but the skill would no longer carry its own proof.
- **The gap:** the plan estimated about 5 MB. That was the agent's call in the
  plan's decision table, and you approved the plan as a whole. The goldens and
  fixtures grew past it.
- **The reach:** every install, and every future skill that copies this
  layout.
- **Verdict:** needs-user (it is about distribution cost).
  - **Provisional:** keep it self-contained, as `compare-screenshots` does.
  - **To reverse:** move `scripts/check-structure/test/` to a repo-level folder
    and point the `test:check-structure` script at it.
- **Confidence:** medium.

### N3. The tool reports three findings in its own code, and they stay

*When:* the whole-spec review.

- **What happens:** an agent runs `refactor-codebase` on this repo, and step 1
  runs check-structure. It reports, among others:
  - **`shallow-module` on `src/util`:** callers use 48 of its 58 functions. It
    is a set of small helpers that copy Rust's std semantics: ordering, text,
    IO, paths.
  - **`shallow-module` on `src/model`:** the module tree that every stage
    queries. Its methods are upstream's `tree.rs` API.
  - **`long-file` on `vendor/web-tree-sitter/tree-sitter.js`:** a vendored file
    of 3,980 lines, copied unchanged.

  Every other finding in the port was fixed: cycles, tangles, field leaks, a
  wide directory.
- **What the code does today:** nothing suppresses these three. The agent will
  see them and should judge them as "accepted".
- **The alternative not built:** commit a `.check-structure.allow` baseline
  and pass `--allow` in step 1, or reshape the modules until the lint is quiet.
  Reshaping would mean contorting a faithful port.
- **The gap:** the plan never said whether the tool must be clean on itself.
- **The reach:** every agent run of `refactor-codebase` on this repo.
- **Verdict:** needs-user.
  - **Provisional:** leave them reported; they are honest.
  - **To reverse:** generate an allow file with `--update-allow`.
- **Confidence:** medium.

## Unsound

None after the whole-spec review. These were found and corrected before close:

- two owners of IO error text and UTF-8 decoding, now merged into
  `src/util/io.ts` (`src/cli/io.ts` keeps only the injected `Io`);
- two different `Path::parent` implementations;
- four ways to run the oracle (now `test/parity/oracle.ts`, plus one direct
  call in the live L0 test in `src/ir/jsonl.test.ts`);
- a second argument parser;
- leftover build scaffolding in the parity harness;
- `.gitignore` lines of tabs or other non-space whitespace, which the port
  dropped but the Rust `ignore` crate keeps as patterns;
- a CRLF `.git` file whose `\r` the port kept but the crate strips.

## Sound: the architecture you now own

### S1. The port's module layout differs from upstream's where the tool flagged itself

*Confidence: medium.*

- **What happened:** port-features says to keep upstream's structure. But
  check-structure, run on its own code, reported cycles and tangles that
  upstream doesn't have. Upstream keeps many functions as methods of one big
  struct in a single file, so the lint never sees them as separate modules.
  The same functions as free functions in separate TS files form cycles.
- **What the code does today:**
  - TS and Rust lowering are class chains:
    - TS: `TypeReader` → `CodeLowerer` → `Lowerer`
    - Rust: `TypeReader` → `CodeLowerer` → `LocalReader` → `Lowerer`
  - The node helpers both lowerings share live in `src/parse/node.ts`; TS-only
    ones stay in `lower/syntax.ts`.
  - Bind's shared state is `src/bind/binder.ts`, with the passes as functions
    over it.
  - Upstream's `ir()` is `loadSource` in `src/cli/source.ts`, with the
    list of frontends there and per-file reading and lowering in
    `src/workspace/load.ts`.
  - `allow.ts` moved into `src/cli/`, and `path.ts` into `src/util/`.
  - `analysis/mod.rs` is split into `program.ts` and `analyze.ts`, and the
    circle lints sit in `src/lint/circles/`.

  The algorithms are unchanged, and parity proves it.
- **Reach:** someone diffing the port against upstream file by file will find
  some functions in different files. `THIRD_PARTY_NOTICES.md` maps every path.

### S2. Code for other languages was deleted, not ported

*Confidence: high.*

- **The scope:** you chose TS/JS and Rust only.
- **What was deleted:**
  - upstream branches that only Go, Python, Swift or JVM reach: clock tables,
    decorators, `fresh.rs` (Go-only), `bind_jvm`, package decls, supertypes and
    implicit `self`/`this`;
  - the `Reference.fresh` field, and the one check in the leak lint that read
    it.
- **What stayed:** tables that also change what TS and Rust resolve to (bind's
  `HOLDERS` and `typing.*`) stayed verbatim.
- **Proof:** output for Rust and TS is identical to the oracle's.
- **Reach:** adding a language later means porting those branches back from
  upstream.

### S3. The TS import resolver covers more than the plan listed

*Confidence: high.*

- **What the plan listed:** upstream resolves imports with the Rust crate
  `oxc_resolver`, configured to read tsconfig automatically. The plan listed
  `paths`, `baseUrl` and `extends`.
- **Why more was ported:** in one real repo with solution-style tsconfigs
  (`references`), leaving references out caused 3,280 mismatches.
- **What is ported now:** everything the configured options reach:
  - project references, `rootDirs` and `${configDir}`;
  - the package `exports` and `imports` maps, and `NODE_PATH`;
  - tsconfig `include`, `exclude` and `files`, with a port of fast-glob's
    matcher;
  - bare-package `extends`.
- **Never guesses:**
  - Three unsupported cases return "unresolved" through a separate
    `Unsupported` error that nothing swallows: a `file://` specifier, an
    `extends` that is a `#` import, and a tsconfig that is a JSON array.
  - Three gaps are known and not modeled: a duplicate tsconfig field, an
    `exports` object with more than 32 keys, and integer-like keys.
- **Proof:** against the real `oxc_resolver` 11.24.3, about 108k imports
  across 9 repos gave 0 differences.

### S4. The gitignore matcher calls a private method of a pinned npm package

*Confidence: medium.*

- **What happened:** upstream walks files with the Rust `ignore` crate. The
  port vendors npm `ignore@7.0.5`, and `src/workspace/gitignore.ts` calls its
  internal `_rules.test`. The public `test` also checks parent directories,
  which the crate does not do at that step.
- **Pinning:** 7.0.5 predates a rewrite of the matcher, and the sha256 test
  catches any change to the file.
- **Reach:** upgrading `ignore` may break silently in ways only the walker
  tests catch.

### S5. A few error messages differ from upstream, in paths no golden covers

*Confidence: medium.*

| Where | Upstream says | The port says |
|---|---|---|
| A malformed `Cargo.toml` | the `toml` crate's message | the vendored `smol-toml`'s |
| A malformed IR line | serde's message | JavaScript's `JSON.parse` message |

The IR reader is reached only by tests and the `dev/` scripts; there is no
`--from-ir` flag.

Filesystem errors print Rust-style text (`No such file or directory (os error
2)`) from one strerror table in `src/util/io.ts`. Codes missing from the table
fall back to the OS's own text.

Normal output is byte-identical.

### S6. `--sarif`, `--from-ir` and the dropped languages are rejected with exit 2

*Confidence: high.*

- **Example:** on a clean workspace, the oracle accepts `--sarif` and exits 0.
- **The port:** it prints `unexpected argument '--sarif'` (or `'go' is not a
  language`) and exits 2, with nothing on stdout and no files written.
- **The parity rule:** `dropped-surface` in `test/parity/normalize.ts` ignores
  the oracle's output for these cases and checks exactly that.

### S7. How parity is proven

*Confidence: high.*

- **Goldens:** for 86 cases (12 fixtures, 27 variants and the scenario cases
  from upstream's end-to-end tests), the oracle's output in every mode is
  committed under `test/parity/golden/`. The modes are IR, text, JSON and the
  allow file.
  - `run.json` records the oracle's commit, a digest of the case's inputs, the
    arguments and env, and each mode's exit code and stderr. A stale golden
    fails.
  - `node --test` replays them with no Rust anywhere.
- **Comparison levels:** L0 (IR read/write), L1 (lints from IR), L2 (layout),
  L3 (lowered defs), and L4/L5 (whole IR and CLI output, byte-exact).
- **Live checks:** with `CHECK_STRUCTURE_ORACLE` set, L4/L5 also run on the
  tool's own source and the `gated/host` case, and L0 round-trips the oracle's
  IR of the fixtures and that source. Upstream's repo is added when
  `CHECK_STRUCTURE_UPSTREAM` is also set.
  - Live L1–L3 were dropped as redundant with L4/L5.
- **Harness details:**
  - The workspace path is masked as `<workspace>` on both sides.
  - Runs get only `PATH` plus pinned variables, including an empty `HOME`.
  - Recorded `gated` cases pin `--target x86_64-unknown-linux-gnu`, so goldens
    don't depend on the machine. `gated/host` runs live only.
  - The only permitted differences are named rules in `normalize.ts`:
    - the tool name (IR producer, message prefix, fixed-note line, allow
      header);
    - the usage text;
    - the version;
    - the list of languages in errors;
    - the dropped surface.

### S8. Runs happen on a worker thread with a 64 MB stack

*Confidence: high.*

- **Why:** tree walks recurse as deep as the code nests. A 5,000-term
  `1 + 1 + …` overflows Node's main thread.
- **What the code does today:** `check-structure.mjs` checks the Node version,
  then runs everything in a `Worker` sized in `src/parse/host.ts`. That is
  upstream's 32 MB, doubled.
- **A side effect:** the port reads a 20,000-term expression that crashes the
  oracle.

### S9. The tool runs 4–6× slower than the oracle, and that is accepted

*Confidence: high.*

| Workspace | Port | Oracle |
|---|---|---|
| This repo | 2.2 s | 0.38 s |
| Upstream (`--lang rust`) | 0.85 s | 0.19 s |

It runs single-threaded WASM where upstream uses rayon threads. Both are far
under the 20 s budget, so there is no worker pool.

### S10. Two vendored JS libraries, and code translated from three crates

*Confidence: high.*

- **TOML:** vendored `smol-toml@1.9.1` (BSD-3).
- **Gitignore:** vendored `ignore@7.0.5` (MIT).
- **Translated, not vendored:**
  - parts of `oxc_resolver` (MIT);
  - fast-glob (MIT);
  - json-strip-comments (Apache-2.0, full license text in
    `THIRD_PARTY_NOTICES.md`).

Every file copied from a source has a sha256 in `vendor/SOURCES.md`, and a
test fails on any file without one. Our own files are exempt: the `.d.ts`
re-export, the patch, and `SOURCES.md` itself.

### S11. The Rust grammar comes from GitHub, the TS grammars from npm

*Confidence: high.*

- **Rust:** upstream pins `tree-sitter-rust` 0.24.2, but npm only has 0.24.0,
  which parses `unsafe extern` and `&raw const` differently. The GitHub release
  WASM for 0.24.2 is vendored.
  - Its `grammar.json` matches the crate's.
  - A WASM rebuilt from the crate's own `parser.c` changed nothing.
- **TS:** npm's `tree-sitter-typescript@0.23.2` is byte-identical to the crate
  in its grammar source.

### S12. Tests sit next to their sources; type checking is dev-only

*Confidence: high.*

- **Running tests:** `npm run test:check-structure` runs `node --test` on
  `*.test.ts` through Node's built-in type stripping. Nothing is installed.
- **Type checking:** `npm run typecheck:check-structure` installs TypeScript
  5.9.3 and `@types/node` into a cache in `$TMPDIR`, so the repo keeps zero
  dependencies.
- **Syntax limits:** the code uses only syntax Node can strip. There are no
  enums or namespaces; Rust enums became string unions tagged by `kind`.

### S13. The Rust build flags and the scope argument are kept

*Confidence: high.*

- **You left this to me** ("it's for YOU"). These flags are kept:
  `--target`, `-F/--features`, `--all-features`, `--no-default-features`, and
  the positional `<crate_or_mod>`.
- **Why:** the cfg flags decide which Rust code is checked, and upstream's
  gated tests need them. The scope lets an agent check only the module it
  touched.

### S14. SKILL.md tells agents to list the cause behind each finding

*Confidence: high.*

- **The rule:** step 1 of `refactor-codebase` runs the tool, says exit 1 means
  it found something, and tells the agent to list the cause behind each finding
  rather than a mechanical move that hides it. That carries over upstream's own
  `AGENTS.md` advice.
- **The IR:** `--write-ir` is described as the per-definition graph to build
  skeletons from.

**Trivial discretion (not itemized):**
- naming;
- `--version` printing `check-structure 0.1.0`;
- case ids being paths;
- the ordering helpers in `src/util/order.ts`;
- the 15 small text helpers that copy Rust's character rules.
