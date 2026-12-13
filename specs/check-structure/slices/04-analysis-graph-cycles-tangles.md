# 04: Analysis, graph, module-cycle and tangle

**Contract:** `analyze(IrWorkspace) -> Program` works with the Rust and TS
language tables. The first two lints match the oracle on its own IR.

## Seam

- `src/analysis/`: one file per upstream module:
  - `access`, `clock`, `code`, `escape`, `fresh`, `items`, `wrappers`
  - `lang/{body,receiver,types,rust,typescript}`

  Drop the Go, Python, JVM and Swift tables.
- `Program { tree; files; items; references; wrappers; clockUses }`, exactly
  as upstream shapes it.
- A `Sample` builder ported from `analysis/tests.rs`, used as a test fixture.
- `src/graph/{graph,components}.ts`.
- `src/lint/diagnostic.ts`:
  - `LINTS`: a tuple in upstream's declaration order, which is also the sort
    order: module-cycle, tangle, field-leak, shallow-module, wide-directory,
    long-file, time-in-test;
  - `Diagnostic`, `Picture`, `Step`;
  - `HELD_IN_MIND = 7`.
- `src/lint/{cycles,tangles}.ts`: each is
  `(program, graph, scope?) => Diagnostic[]`.
- Every BTreeMap or BTreeSet in upstream becomes a `SortedMap` or `SortedSet`
  from `util/order.ts`.

## Probe

`node dev/lint-ir.ts <file.ir> --only module-cycle,tangle` prints JSON.

## Gate

- Port these tests:
  - `analysis/tests.rs`: the hand-built-IR tests. The producer-dependent tests
    wait for 09.
  - `analysis/{clock,fresh}.rs`
  - `analysis/lang/tests/{rust,typescript}.rs`, run on IR
  - `graph/` (3)
  - `lint/cycles.rs` (4), `lint/tangles.rs` (5), and the shared part of
    `lint/mod.rs`
- **L1:** for every golden, the port's `module-cycle` and `tangle` diagnostics
  equal the same entries in `golden/out.json`. Diagnostics are computed from
  `analyze(readIr(golden.ir))`.

## Delegated

- Whether ids are branded numbers.
- The internal graph representation.
- Splitting a file over about 500 lines along upstream's own internal
  sections.
