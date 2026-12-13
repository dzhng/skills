# 12: Ship: skill wiring, install smoke test, performance

**Contract:** `refactor-codebase` uses the tool, which runs from an installed
copy of the skill with nothing else present.

## Work

- **`SKILL.md` step 1:** add one or two sentences. Suggested:

  > For a Rust or TS/JS codebase, first run
  > `node <this skill>/scripts/check-structure/check-structure.mjs --json` from
  > its root (Node 22.18+, nothing to install) and add each finding to the
  > list. `--write-ir <path>` dumps the import and definition graph.

  Keep the skill's existing voice; follow
  [write-skills](../../../skills/authoring/write-skills/SKILL.md).
- **`THIRD_PARTY_NOTICES.md`:** complete. It lists every ported path and every
  vendored package.
- **Name check:** a case-insensitive search for `deslop` matches only the
  places README invariant 6 allows.
- **Performance budget:**
  - this repo and upstream's repo each finish in under 20 s;
  - if they don't, add a lowering worker pool that keeps output order, and
    re-run L4 to show the order is unchanged.
- **Review:** run [review](../../../skills/review/review/SKILL.md) over the
  whole port.

## Gate

- **Install smoke test:**
  - Copy `skills/review/refactor-codebase/` into a temp dir with `cpSync`, as
    `install-skills` does.
  - Run it from an unrelated repo with no `node_modules`, an empty
    `NODE_PATH`, and no `cargo` on `PATH`.
  - It must give the same output as a run from the repo.
- `npm run test:check-structure` and the `tsc` gate are green.
- Every live L5 run is green.

## Human checkpoint (non-blocking)

Paste a `--json` run on this repo and the timing numbers into the hand-off.
Don't wait for an answer.
Then run [close-spec](../../../skills/implement/close-spec/SKILL.md).
