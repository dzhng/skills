---
name: code-review
description: Review a diff or specific files for regressions, missed callers, test gaps, and cleanup of names, comments, and obsolete code. Use after implementation, before committing, or when the user asks for a code review or audit.
allowed-tools: Read Grep Glob Bash
---

# Code Review

Review $ARGUMENTS. With no scope given, check both staged and unstaged changes
and include new files that belong to the change. Complete both passes even
when the first one finds a blocker.

## 1. Verify behavior

Start with the behavior the change promises. Follow it from the real entry
point through the code that changed to the result a caller sees. Look for
a concrete input, state, or sequence of events that would break that promise.

- **Changed assumptions.** Which callers still rely on the old behavior?
  Check both sides of a changed contract, including existing data and callers
  that may update separately. Trace what happens when a guarantee weakens.
- **Trust boundaries.** Where does the acting identity come from? Can a
  caller change a supplied identifier to read or modify something outside
  their authorized scope?
- **Scale and recovery.** What happens on the next page, after a partial
  failure, or on retry? Look for limits applied before filtering that hide
  valid results, work that grows without bound, duplicate side effects,
  and one failed item blocking unrelated work.
- **Regression coverage.** Would the test fail if the bug returned? Check
  that it exercises the relevant production path and asserts the observable
  result. A count can be right while the stored value is wrong. Investigate
  suppressed failures and differences between test and production setups.
- **Ownership and complexity.** Look for decisions duplicated across places
  that can drift and wrappers that add indirection without owning a decision.

## 2. Clean up the change

Read the result as a new maintainer would. In a review, flag specific
cleanup opportunities. When asked to apply them, preserve behavior and
verify the edits.

- **Names describe the current reality.** For each concept that changed,
  ask what you'd call it today. A name can be consistent everywhere and
  still be wrong. Follow it through callers, translations, fixtures, tests,
  and automation. Preserve names that external consumers depend on.
- **Comments earn their place.** Keep the reason a surprising choice matters
  and what would break without it. Cut narration, implementation history,
  and restatements of the code. When a comment mixes both, keep the reason.
- **Leave no residue.** Trace what the old approach depended on. Which
  options, styles, or abstractions lost their last user? Which branches,
  guards, or fallbacks are now unreachable? Search beyond the diff and
  verify remaining uses before removing anything.

## Report

Verify suspected issues against callers, tests, or a focused reproduction.
Group findings by category, most consequential first. For each, cite the
file and line, describe the triggering case and impact, and suggest the
smallest correction. Separate open questions from confirmed findings.

State what you checked and what remains unverified. End with a **clean** or
**not clean** verdict.
