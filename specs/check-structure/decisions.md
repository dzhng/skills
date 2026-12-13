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
