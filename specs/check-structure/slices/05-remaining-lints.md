# 05: The remaining lints and check()

**Contract:** `check(program, scope?)` returns all seven lints, sorted by
`(LINTS order, compareBytes(key))` as `lint/mod.rs:143` sorts them, and matches
the oracle on every golden.

## Seam

- `src/lint/{leaks,shallow,layout,clocks}.ts`.
- `src/lint/check.ts`: `check`, plus `resolveNode(program, query)` for the
  positional scope.
- Named constants: `BREAK_EVEN`, `MOST_MEMBERS = 15`, `MOST_LINES = 2000`.

## Probe

`node dev/lint-ir.ts <file.ir> [scope]`.

## Gate

- Port `lint/leaks.rs` (6), `shallow.rs` (8) and `layout.rs` (5), plus the
  clock lint's tests.
- **Full L1:** the whole `diagnostics` array equals `golden/out.json` for
  every case, compared field by field: lint, key, message, notes, file and
  line.
- **Live L1:**
  - On this repo's live oracle IR: the oracle's own diagnostics for that commit.
  - On upstream's oracle IR: 0 diagnostics.

## Delegated

Nothing beyond 04's freedoms.
