# 08: Rust lowering

**Contract:** one Rust file becomes `Lowered`: decls with bare names, imports,
export aliases, bodies and bindings. Upstream does the same.

## Seam

- `src/lower/lowered.ts`: `Lowered`, `Decl`, `Import`, `ImportKind`, `Scope`,
  `Binding` and `Init`, as typed unions copied from `treesitter/lowered.rs`.
- `src/lang/rust/lower/*`: `lowerRust(file, source, cfg, parsers): Lowered`.
- `src/lang/rust/{imports,frontend}.ts`: Rust's `bindImport` over the module
  tree, and the `Frontend` implementation.
- Every `utf8_text`/`byte_range`/`start_byte` site in upstream becomes
  `node.text` or `startIndex`/`endIndex` (README invariant 2).

## Probe

`node dev/lower.ts <file.rs>` prints the `Lowered` as JSON.

## Gate

- Port `rust/lower/tests.rs` (17), `rust/imports.rs` (8) and `rust/mod.rs` (7).
- **L3** on every Rust fixture and variant, and live on upstream's own repo.
  - This is the first real proof that WASM parse trees match the native
    ones.
  - If a diff traces to a difference in parse trees rather than to the port,
    stop. Record it in the README and raise it.
- The 5,000-term Rust expression lowers inside the worker.

## Delegated

- The internal module split of `lower/`.
- The list of fields `projectUnbound` drops, which must be written into
  `project.ts`.
