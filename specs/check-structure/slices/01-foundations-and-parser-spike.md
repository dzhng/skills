# 01: Foundations and parser spike

**Contract:** the tool's skeleton runs on plain Node with nothing installed. It
parses Rust, TS and TSX through vendored WASM, and it survives deep nesting.
Rust's ordering and text semantics exist as tested primitives. If any of this
fails, the plan stops here.

## Seam

- `check-structure.mjs` (plain JS launcher):
  - If `process.features.typescript` is missing or Node is older than 22.18,
    print a readable error and exit 2.
  - Otherwise start `src/cli/main.ts` through `src/parse/host.ts`.
- `src/parse/host.ts`: `runInWorker(entryUrl, argv, { stackSizeMb })`.
  - This is the only place the stack size is chosen. Default: 64 MB.
  - It forwards stdout, stderr and the exit code.
- `src/parse/grammars.ts`: `loadParsers(): Promise<Parsers>` and
  `parse(grammar: 'rust' | 'typescript' | 'tsx', text): Tree`.
  - Initialise once and free trees explicitly.
  - Load WASM with `new URL('../../vendor/…', import.meta.url)`.
- `src/util/order.ts`:
  - `compareBytes` (UTF-8 byte order)
  - `compareTuple`, `compareOption` (`None` first)
  - `SortedMap<K,V>` and `SortedSet<K>` with explicit comparators, iterated in
    sorted order
- `src/util/text.ts`:
  - `rustLines`, `lineCount`
  - `rustTrim` (Unicode White_Space, not U+FEFF), `asciiLower`
  - `decodeLossy` (`TextDecoder('utf-8', { ignoreBOM: true })`)
  - `charCount`, `utf8Len`, `padChars`
- `src/name.ts`: `TOOL = 'check-structure'`.
- `src/cli/main.ts`: a stub that prints usage.
- Vendor, each package with its own `LICENSE` and `package.json`, and record
  the URL, version and sha256 of each in `vendor/SOURCES.md`:
  - `vendor/web-tree-sitter/` from npm `web-tree-sitter@0.25.10`
    (`tree-sitter.js`, `tree-sitter.wasm`)
  - `vendor/grammars/tree-sitter-rust.wasm` from the GitHub release
    `tree-sitter/tree-sitter-rust` **v0.24.2**
  - `vendor/grammars/tree-sitter-{typescript,tsx}.wasm` from npm
    `tree-sitter-typescript@0.23.2`
- `tsconfig.json` for the dev-only type check.
- Root `package.json` script `test:check-structure`.
- `THIRD_PARTY_NOTICES.md` with the upstream MIT text and SHA. Each later
  slice adds its ported paths to it.

## Probe

- `node check-structure.mjs --help`
- `node dev/parse.ts <file>` prints the S-expression.

## Gate

- **Table tests:**
  - `compareBytes`: `"\u{FFFF}"` vs `"😀"`, which sort differently by byte and
    by UTF-16 unit
  - `rustLines`: `""`, `"a\n"`, `"a\r\n\nb"`, and a lone `\r`
  - `rustTrim` on a string with a BOM
  - `decodeLossy([0xff, 0x61])`
- **Vendored files:** every one matches its sha256 in `SOURCES.md`.
- **Grammar identity:** the vendored grammars come from the same source as
  upstream's crates. The `src/grammar.json` of each grammar's release or npm
  package must equal the crate's, at:
  - `~/.cargo/registry/src/*/tree-sitter-rust-0.24.2/`
  - `~/.cargo/registry/src/*/tree-sitter-typescript-0.23.2/`

  Record the comparison in `SOURCES.md`. It runs once; it is not a test.
- **Parsing:**
  - Every `.rs`, `.ts` and `.tsx` file under upstream's
    `tests/fixtures/{clean,typescript,tangle,field_leak}` parses with
    `rootNode.hasError === false`.
  - So do `unsafe extern "C" { fn f(); }` and `&raw const y`.
- **Deep nesting:** a generated 5,000-term `1 + 1 + …` expression, in both
  Rust and TS, is walked recursively to its last leaf inside the worker.
- **Byte offsets** (revised in 08; first written as UTF-16 indices): `node.text === source.slice(node.startIndex, node.endIndex)`
  for every node of a file with `é😀`.
- `node --test` and the `tsc` check both pass.

## Delegated

- One long-lived worker or a fresh one per run.
- Whether tests sit next to their sources or under `test/`. Pick one and
  record it in the README.
- The exact `tsc` version pin.

## Stays green

The repo's existing scripts are untouched.

## Would change this slice

The 5,000-deep walk still overflowing at 64 MB. That forces an iterative
walker (record it in the README).
