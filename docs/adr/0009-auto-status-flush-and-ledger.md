# ADR 0009: status flushes, the ledger and derived lifecycles (auto.mjs)

This record covers the committed progress rows and ledger that `scripts/auto.mjs` flushes between integrations, and the per-turn reconciliation of derived lifecycles.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `state.pendingStatusUpdates ??= {};`

Terminal verdicts the runner owes the repository, flushed between
integrations. The statuses themselves live in state.json; what gets
committed is the human-readable progress table and the integration
verification each verdict is based on.

### scripts/auto.mjs: `let ledgerCheckFailing = false;`

The ledger has to survive the run that wrote it: an entry recorded at minute
10 steers a lane that starts at minute 40, and if the only copy is the
working tree it is gone the moment the worktree is cleaned or the branch is
checked out elsewhere. `--ignored` because a consuming project gitignores
`.afk/` (README), so an untracked ledger is invisible to a plain `status`.

A status call that could not spawn reads as "not dirty this turn" and says
why (#136): the flush runs every scheduler turn, so the entry is committed
on the next one, where a throw here used to end the run. Fail direction:
open. A ledger commit one turn late loses nothing; a dead scheduler loses
every lane. Said once per failing spell, not once per turn.

### scripts/auto.mjs: `const ledgerPending = ledgerDirty();`

A ledger entry can arrive with no status change behind it — the supervisor
records one on a blocked lane. Flushing only on a verdict would leave it
uncommitted until the next one, and a run that ends there loses it.

### scripts/auto.mjs: `const files = [];`

The paths staged below are mirrored by `isStatusFlushPath` in lib.mjs,
which `markStaleEvidence` uses to tell "the branch moved" from "the
runner committed its own bookkeeping". Adding a path here means adding
it there, or a closeout starts caveating verdicts nothing invalidated.

### scripts/auto.mjs: `if (updates.length) files.push(writeProgress(root, dag, state));`

`writeProgress` (lib.mjs) owns the path: `docs/progress/<epic id>.md`, or
the shared `docs/progress.md` when a DAG carries no epic id at all. One
file per epic is what stops two epics' merges colliding on a file neither
of them disagreed about (#122). The staged list is its return value, never
a second copy of the literal.

### scripts/auto.mjs: `` const addLedger = run(`git add -f -- ${shellQuote(LEDGER_RELATIVE)}`, { ``

-f: the first add of an ignored path needs it. Once tracked, later
commits ignore `.gitignore` entirely, so the flag costs nothing after.

### scripts/auto.mjs: `const reconcileDerivedLifecycles = () => {`

Every scheduler turn, in this order: re-derive `blocked` from the dependency
graph, then admit any `gate: after` task the graph has now reached. Both are
pure functions in scripts/scheduler.mjs; this wrapper only logs and queues
the committed progress rows for what they moved.

### scripts/auto.mjs: `for (const id of resolveGateAfterTasks(dag, state)) {`

A `gate: after` task is human work: it is never dispatched to a builder,
never given a worktree, and resolves here instead. Three epics ran this
ticket shape through a lane and recorded `blocked`, `failed` and `passed`
for it on builder judgment alone — including a `passed` whose own artifact
said no human had touched a device.
