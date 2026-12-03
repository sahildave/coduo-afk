# 0412 One progress file per epic

This records the decisions pinned by `scripts/progress-path.test.mjs` (#122): where an epic's progress table lives, the legacy file, and archiving a failed wave's evidence. Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/progress-path.test.mjs`: `import { test } from "node:test";`

scripts/progress-path.test.mjs — one progress file per epic (#122).

`docs/progress.md` was one file every epic appended to, and appends from two
branches are a textual conflict by construction: five conflicts across three
repositories in one morning, every one resolved by keeping both marker
sections. The markers made the runner stop overwriting its neighbours; they
could never make git merge two appends.

The merge test at the bottom is the one that matters. It fails against the
shared-file behaviour with `CONFLICT (add/add): docs/progress.md` and passes
against a path per epic.

A separate file rather than more of selftest.mjs, for the reason
scripts/epic-close.test.mjs is one: `afk selftest` picks up every
`scripts/*.test.mjs`, and a lane that adds a file cannot conflict with a lane
that adds another.

### `scripts/progress-path.test.mjs`: `const root = temporary(t, "afk-progress-dagless-");`

`afk auto --dag=<file>` over a hand-written DAG, and only that: a wave run
is NOT epic-less (`wave-loader.mjs` stamps `epic: { id: waveId }`), which
the case below this one pins. With no id there is nothing to key a file on,
and inventing one would file two unrelated runs under one name.

### `scripts/progress-path.test.mjs`: `assert.equal(progressPath({ epic: { id: "../../etc/passwd" } }), "docs/progress.md");`

Defence, not a case any epic hits: an id is a GitHub issue number. A `/` or
a `..` interpolated into the path would write outside docs/.

### `scripts/progress-path.test.mjs`: `const root = temporary(t, "afk-progress-legacy-");`

Every consuming project has one, with an epic's marker sections in it. The
change moves where NEW tables go; it does not migrate, rewrite or delete.

### `scripts/progress-path.test.mjs`: `for (const file of ["prompts/implementer.md", "prompts/integrator.md", "PLANNER.md"]) {`

The code half of this coupling is one constant now. The PROSE half is not:
the same path is typed out in the two prompts a lane reads and in PLANNER's
scaffolding rules, and nothing but this test connects them to `lib.mjs`. A
prompt that names only the old shared file tells a builder the per-epic
table is fair game — which `restoreProtected` would then revert under it,
silently, exactly as #122's couplings failed.

### `scripts/progress-path.test.mjs`: `const dir = temporary(t, "afk-wave-evidence-");`

An all-failed wave never fast-forwards, so its branch is the only copy of
its progress tables — and the teardown that runs BECAUSE it failed deletes
the branch (#96). Naming only the shared file would erase every epic table
a wave produced.

### `scripts/progress-path.test.mjs`: `archiveWaveEvidence({ worktree, target });`

Archiving twice to the same target — a retried teardown — replaces rather
than nests. `cp -R dir dest` with dest present would leave
`docs/progress/progress`, which is evidence of nothing.

### `scripts/progress-path.test.mjs`: `const dir = temporary(t, "afk-wave-evidence-fail-");`

The fix for the nesting above cleared the destination BEFORE copying, which
is destructive on exactly the path this function exists for: an all-failed
wave whose branch is the only copy of its tables. A `cp` that then fails had
deleted the archive and put nothing back. Copy-to-staging-then-swap instead.

### `scripts/progress-path.test.mjs`: `chmodSync(join(worktree, "docs", "progress"), 0o000);`

Now make the copy fail: an unreadable source is the cheapest way, and it is
a real failure mode on a worktree being torn down under the archive.

### `scripts/progress-path.test.mjs`: `chmodSync(join(worktree, "docs", "progress"), 0o755);`

Restored here, not in an `after` hook: the temp-dir cleanup is registered
first and would run first, and rimraf cannot descend an unreadable dir.

### `scripts/progress-path.test.mjs`: `const repo = temporary(t, "afk-progress-merge-");`

THE BUG. Both branches flush from the same base, exactly as two concurrent
epics do, and the merge is asked for the only thing that matters: how many
paths git could not reconcile.
