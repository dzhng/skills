# 03: IR model and codec

**Contract:** any upstream IR file reads into typed data. Writing that data
back reproduces the file byte for byte.

## Seam

- `src/ir/model.ts`: `IrWorkspace { version: 0; producer; files; defs }`,
  `IrFile`, `IrDef`, `IrType`, `IrNode` and `Param`, plus string-literal
  unions for `DefKind`, `NodeKind`, `Form`, `Sharing`, `Passing` and
  `Qualifier`.
  - Keep the whole vocabulary, including kinds only other languages use. The
    vocabulary is the format.
- `src/ir/jsonl.ts`:
  - `writeIr(ws): string`: keys in upstream's insertion order; empty, false
    and absent fields left out as `ir/json.rs` does.
  - `readIr(text): IrWorkspace`:
    - enforces the 8,192 nesting limit by scanning brackets, as
      `json.rs:61` does;
    - reads unknown kinds as `other`.
  - Both are iterative or run inside the worker; they must not overflow on
    deep input.
- `src/ir/validate.ts`: `validateIr(ws): string[]`.
- `src/ir/print.ts`: the indented notation, used by tests and probes.
- `src/model/tree.ts` and `src/model/language.ts` (`'rust' | 'typescript'`),
  ported from `tree.rs` and `language.rs`.
- `readIr` is library code only, and no flag reaches it (see the README).

## Probe

- `node dev/ir.ts roundtrip <file.ir>` prints `identical` or the first
  differing line.
- `node dev/ir.ts print <file.ir>`.

## Gate

- Port `src/ir/tests.rs` (9 tests).
- **L0** passes on:
  - every golden `ir.jsonl`;
  - the live oracle IR of this repo (about 17 MB) and of upstream with
    `--lang rust` (8.5 MB), when `$CHECK_STRUCTURE_ORACLE` is set.
- A synthetic IR line nested 8,192 deep reads; 8,193 is rejected with
  upstream's message.

## Delegated

- How absent and empty values are represented internally, as long as the
  writer omits them as upstream does.

## Stays green

01 and 02.
