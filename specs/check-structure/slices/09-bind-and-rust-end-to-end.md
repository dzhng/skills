# 09: Bind, and the Rust end to end

**Contract:** `bind(layout, lowered[], frontends) -> IrWorkspace` produces
upstream's exact IR: symbols, the `#2`/`#3` disambiguation, def order and
bodies. The CLI runs from source to diagnostics on any Cargo workspace.

## Seam

- `src/bind/{bind,scope,env,types,emit}.ts`.
  - Keep the step order of `bind/mod.rs:33`, minus `bind_jvm`.
  - `emit.ts` writes `producer: TOOL`.
- `src/cli/main.ts` wires the real loader:
  discovery → lowering (in the worker) → bind → `run()` from slice 06.
- Delete slice 07's layout-only emitter. L2 now projects from the real IR.

## Probe

```
cd test/fixtures/upstream/fixtures/field_leak && node ../../../../../check-structure.mjs
```

It prints two `field-leak` errors and exits 1. Then try `--write-ir /tmp/x.ir`
and `node test/parity/dev/diff-ir.ts /tmp/x.ir <golden>`.

## Gate

- Port `bind/tests.rs` (19), the producer-dependent tests in
  `analysis/tests.rs`, and about 17 Rust end-to-end tests from
  `tests/end_to_end.rs`, as corpus cases. Among them:
  - `runs_without_any_external_toolchain_on_path`: spawn with `PATH=''` and
    the absolute `process.execPath`.
  - `a_target_features_or_rustflags_bring_in_the_code_behind_their_cfg`
  - `outside_a_workspace…`
  - the Rust half of the time-in-test test
- **L4 and L5** on every Rust fixture, variant, `gated` configuration and
  scenario case.
- **Live L4 and L5** on upstream's own repo (`--lang rust`). Record the wall
  time in the README as the first performance number; the oracle takes
  0.38 s.

## Delegated

Splitting `env.ts` (942 lines upstream) by concept, as long as each part can
be read in one pass.
