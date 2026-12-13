# Decisions ledger

Decisions made during implementation where the spec was silent. Appended per
pass; consolidated when the spec closes.

## Slice 01

- **Tests sit next to their sources** (`src/**/x.test.ts`), with test-only
  helpers under `test/`. Upstream keeps unit tests beside their modules, so
  ported tests land beside the ported code. *Sound.*
- **The type check installs TypeScript 5.9.3 and `@types/node` 24.10.1 into a
  cache in `$TMPDIR`** (`dev/typecheck.sh`), not into the repo. The repo stays
  free of dependencies, and `npx -p` alone can't supply `@types/node` to `tsc`.
  *Sound.*
- **The worker gets 64 MB of stack.** That is twice upstream's 32 MB. The
  5,000-term walk overflows on the main thread and passes on the worker.
  *Sound; revisit only if memory use matters.*
- **Worker setup errors exit 2 with the stack on stderr**, matching upstream's
  exit code for runtime errors. *Sound.*

## Slices 02–03 (delegated; integrated by the orchestrator)

- **Goldens record every output mode for each case** (`ir.jsonl`, `out.txt`,
  `out.json`, `allow`, `run.json`). `run.json` holds the oracle SHA, a digest of
  the case's inputs, and the arguments, so a stale golden is caught. *Sound.*
- **Case ids are paths** (`field_leak/getters/lent-getter`). *Sound.*
- **The absolute workspace path is replaced with `<workspace>` on both sides when
  output is captured,** not in `normalize`. It isn't a difference between oracle
  and port. *Sound.*
- **Runs pass on only `PATH` from the caller,** plus the spec's variables and the
  case's own. A stray `RUSTFLAGS` can't change results. *Sound.*
- **`gated` cases default to `--target x86_64-unknown-linux-gnu`.** A test makes
  sure every case with a host-dependent `cfg` passes `--target`. *Sound.*
- **The harness switches its port-side levels on as the port grows**
  (`PORT_CLI_READY`, and L0 once `src/ir/jsonl.ts` exists). *Sound; the flag is
  deleted when slice 09 connects the CLI.*
- **Every IR model field is always present, `undefined` when absent.** Ported
  equality tests can then compare whole objects. *Sound.*
- **`readIr` throws upstream's messages.** For malformed JSON, the message is
  JavaScript's. No flag reaches the reader, so users never see it. *Sound.*
- **Upstream's one-value-per-line check is kept** with a small scan
  (`firstValueEnd`). *Sound.*
- **A whole number written as a float (`1.0`) reads as 1;** upstream reads 0.
  No producer writes one. *Accepted as a test-only difference.*
- **Tests that need deep nesting run in a child process on the worker stack,**
  through `dev/ir.ts`. *Sound.*
- **The IR's `NodeKind` and the tree's `NodeKind` keep upstream's two names,**
  imported with an alias where both are used, as upstream does. *Sound.*
- **Spec errata:**
  - Upstream has 27 variants for the kept fixtures, not 28.
  - `gated/host` runs live and has no golden.
  - The `foreign-root` rule has no case left after `mixed` was trimmed.
  - Upstream's own `validateIr` rejects the oracle's IR of this repo; only
    `--from-ir` validates upstream, so the CLI never runs it.
- **`Configuration` was ported ahead of slice 07** (into
  `src/workspace/configuration.ts`), because the CLI (06) and Rust discovery
  (07) both need it and run in parallel. *Sound.*
