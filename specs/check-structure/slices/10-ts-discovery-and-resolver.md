# 10: TS discovery and resolver

**Contract:** for a TS/JS workspace, the layout and every in-workspace import
resolution match upstream's. The layout covers packages, modules, files, test
flags and lines.

## Seam

- `src/lang/typescript/discovery.ts`: `discoverTypeScript(root, cfg, layout, io)`.
  - `.tsx` and `.jsx` files use the TSX grammar; everything else uses the
    TypeScript grammar.
  - Port the directory skip list.
- `src/lang/typescript/resolve.ts`: `createResolver(root)` returns
  `(fromAbs, specifier) => string | null`. It covers exactly the
  `oxc_resolver` options at `typescript/mod.rs:105`:
  - 9 extensions;
  - `extension_alias`: `.js → [.ts,.tsx,.js]`, `.mjs → [.mts,.mjs]`,
    `.cjs → [.cts,.cjs]`;
  - conditions `types, import, require, node, default`;
  - main fields `types, module, main`;
  - automatic tsconfig: `paths`, `baseUrl`, `extends` (JSONC);
  - index files, and the symlink canonicalization at `imports.rs:48`.
- Anything outside this list returns `null`: never guess (IR rule 3).

## Probe

- In `<dir>`: `node check-structure.mjs --lang ts --write-ir <out.ir>`
- `node dev/resolve.ts <file> <specifier>`

## Gate

- Port `typescript/discovery.rs` (7), `typescript/imports.rs` (7, including
  `tsconfig_paths_aliases_resolve_through_oxc`) and `typescript/mod.rs` (1).
- A test lists the unsupported resolver cases and asserts they return `null`.
- **L2** on `typescript`, `mixed --lang typescript`, this repo's `video/`, and
  this repo at a pinned SHA.

## Delegated

How the resolver is structured internally.

## Would change this slice

A real repo that L2 shows needs a resolver feature outside the list. Add it
only if upstream's oxc options cover it; otherwise it stays `null`.
