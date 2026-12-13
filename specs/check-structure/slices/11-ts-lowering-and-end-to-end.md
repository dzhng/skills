# 11: TS lowering, and the TS end to end

**Contract:** TS, TSX, JS and JSX files lower and bind to upstream's exact IR.
TS-only and mixed workspaces work end to end, with languages detected by
default.

## Seam

- `src/lang/typescript/lower/*`: `lower(file, source, tsx, parsers): Lowered`, as upstream's (it reads no configuration).
- `src/lang/typescript/{imports,frontend}.ts`.
- Upstream keys its defs map and scope cache by `node.id()`, and only the
  `parents` list by byte range. The port keeps both: `startIndex`/`endIndex`
  are byte offsets too.

## Probe

- `node dev/lower.ts <file.ts>`
- From this repo's root: `node skills/review/refactor-codebase/scripts/check-structure/check-structure.mjs --json`
  lists the same diagnostics as the oracle run live at the same commit.

## Gate

- Port:
  - `typescript/lower/tests.rs` (14)
  - `analysis/lang/tests/typescript.rs` on real source
  - the TS end-to-end tests:
    - the TS workspace's cycles, tangles and leaks;
    - array mutation;
    - the fake clock;
    - `mixed`, covering both languages and `--lang`;
    - the TS half of time-in-test.
- **L3, L4 and L5** on `typescript`, `mixed`, and every TS scenario case.
- **Live L4 and L5** on this repo and on `video/`.
- The 5,000-term TS expression runs end to end.
