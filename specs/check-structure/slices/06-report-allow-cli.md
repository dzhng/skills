# 06: Report, allow list, and the CLI on IR

**Contract:**
- For a `Diagnostic[]`, text and JSON output are byte-identical to upstream's,
  apart from the tool name.
- The allow file reads and writes upstream's format.
- Every kept flag parses as upstream parses it.
- `run()` produces upstream's stdout, stderr, files and exit code, with the
  workspace loader injected.

## Seam

- `src/report/json.ts`: `renderJson(diags, fixedAllowed, allowShown?)`.
  - Uses `JSON.stringify(v, null, 2)` plus a newline.
  - Keys go in upstream's order: `ok`, `count`, `fixed_allowed`,
    `diagnostics`; within each diagnostic, `lint`, `key`, `message`, `notes`,
    `file`, `line`.
- `src/report/text.ts`, `picture.ts` (keep upstream's mix of byte width and
  char padding, bug for bug) and `color.ts` (`colorEnabled(env, isTTY)`, which
  honours `CARGO_TERM_COLOR` and `NO_COLOR`).
- `src/allow.ts`: `parseAllow`, `allowToText`, `isAllowed`, `fixedCount`,
  `fromDiagnostics`.
- `src/cli/args.ts`: `parseArgs(argv): Options | { error }`. It accepts the
  surface the README keeps:
  - flags: `--json`, `--write-ir`, `--allow`, `--update-allow`, `--ignore`
    (repeatable or comma-separated), `--lang`, `--target`, `-F/--features`,
    `--all-features`, `--no-default-features`, `-V`, `-h`;
  - the positional scope.
- `src/cli/run.ts`:
  `run(options, io, loadWorkspace: (opts) => Promise<IrWorkspace>): Promise<0 | 1 | 2>`.
  `io` is injected: `cwd`, `env`, `readFile`, `writeFile`, `stdout`, `stderr`.
- A test-only `loadFromIr(path)` loader.

## Probe

`node dev/lint-ir.ts --cli <file.ir> -- --allow x.allow --ignore wide-directory`

## Gate

- Port `format/picture.rs` (5), `allow.rs` (4) and `main.rs` (8, minus SARIF
  and `--from-ir`). `--sarif` and `--from-ir` now give "unexpected argument"
  with exit code 2.
- **L1 output parity** for every golden:
  - text (`CARGO_TERM_COLOR=never`);
  - JSON;
  - the `--update-allow` file;
  - the allow and ignore scenarios from
    `the_allow_file_suppresses_only_existing_entries_and_notes_what_is_fixed`.
- Port `ir_round_trip.rs`'s contract as a library test:
  `check(analyze(readIr(writeIr(ws))))` equals `check(analyze(ws))`.

## Delegated

- The wording of usage and help. Keep upstream's structure, minus the dropped
  flags.
- Where the `--version` string comes from.
