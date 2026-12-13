# 02: Parity harness and goldens

**Contract:** every corpus case can be materialized, run through the oracle
and the port with the same arguments, normalized and compared. The oracle's
outputs are committed as goldens, so `node --test` proves parity without Rust.

## Seam

All under `test/parity/`:

- `corpus.ts`: `Case[]` where
  `Case = { id; fixture; variant?; edits?: Record<path, text>; args: string[]; env?: Record<string, string>; tags?: string[] }`.
  The corpus has:
  - all 12 Rust/TS fixtures;
  - all 28 variants;
  - the scenario cases from `tests/end_to_end.rs` that are in scope, written
    as `edits` plus arguments.
- `materialize.ts`: `materialize(case): Promise<dir>`.
  - Copy the base fixture, overlay the variant, then apply the edits, in the
    same order as upstream's `workspace()` (`end_to_end.rs:15`).
- `oracle.ts`: `runOracle(dir, args, env)` and `runPort(dir, args, env)`. Both
  return
  `Outputs = { exit; stdout; stderr; ir?: string; allow?: string }`.
- Environment for every run:
  - `CARGO_TERM_COLOR=never`;
  - `HOME` and `XDG_CONFIG_HOME` point at an empty temp dir;
  - `GIT_CONFIG_NOSYSTEM=1`.
- `normalize.ts`: the **only** home of the README's permitted differences,
  one named rule each.
- `compare.ts`: `compare(level, oracle, port): Diff[]`.
  - Return the first differing line, plus a JSON path into IR and JSON
    output.
- `project.ts`: `projectLayout` and `projectUnbound`, the L2 and L3
  projections defined in the README.
- `golden/<case-id>/{ir.jsonl, out.json, out.txt, exit, allow?}`: each also
  records the oracle SHA, plus the host triple for cases tagged `host`.
- `dev/record-goldens.ts`: re-records goldens from `$CHECK_STRUCTURE_ORACLE`.
- `dev/diff-ir.ts a b`: groups IR differences by file and def.

Copy upstream's `tests/fixtures/*` and `tests/variants/*` for the 12 kept
fixtures into `test/fixtures/upstream/` unchanged. Trim the Go and Python
parts of `mixed`, and record the trim in the README.

Fixtures that depend on the host (cfg) get an explicit `--target` in their
recorded cases. One extra case, tagged `host`, runs live only.

## Probe

- `node test/parity/dev/record-goldens.ts --only field_leak/getters`
- `node test/parity/dev/diff-ir.ts a.ir b.ir`

## Gate

- Run `record-goldens` twice. `git diff` must be empty, which shows the oracle
  is deterministic on this corpus.
- A unit test shows the materializer applies overlay and edits in upstream's
  order.
- A unit test for each `normalize` rule. A string that falls outside every
  rule must stay different.
- The port's slots in the harness may report "not implemented yet". The suite
  marks those levels as skipped, not passed.

## Delegated

- How golden files are laid out on disk.
- Whether the corpus manifest is TS or JSON.
- How diffs are pretty-printed.

## Would change this slice

The goldens getting too big to ship. Then the user decides whether they move
out of the skill folder.
