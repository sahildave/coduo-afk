# ADR 0014: the scheduler loop and run exit (auto.mjs)

This record covers the scheduler loop at the end of `runAuto` in `scripts/auto.mjs`, its fatal handling and what the run does on exit, plus the CLI entry point.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `let deferralMemo = new Map();`

Which scope deferrals have already been logged, keyed by task id and
replaced wholesale each tick by `deferralAnnouncements`. A tick's-worth of
memory, held out here because the loop below is re-entered thousands of
times a run.

### scripts/auto.mjs: `if (!halted) {`

A halted run still integrates and drains what is already building — the
work is done and paid for. It just starts nothing new.

### scripts/auto.mjs: `const machineSlots = explicitTaskId ? Infinity : admission.machineSlots(Object.keys(planned.activeWorkers ?? {}).length);`

A task the operator named skips the machine cap: they are present.

### scripts/auto.mjs: `launchBatch(batch.picked.filter((task) => !activeBuilders.has(task.id)));`

After the builders start, so the log reads in the order it happened:
the lane a task lost to is named as running by the line above it.
Said once per deferral, not once per tick — the loop spins
continuously, and `deferralMemo` is what stops one idle lane from
filling the log with the same sentence. `deferralAnnouncements` owns
the decision; this owns the effect.
A task still waiting on its quota read already owns its dispatch.

### scripts/auto.mjs: `await supervisorChain;`

The salvage evidence is written by the supervisor's chain, which the
scheduler deliberately never awaits. Here it is safe and necessary:
no builder, no integrator, nothing queued — the run is over, so this
is not the critical path, and the wait (bounded by SUPERVISOR_WALL_MS
per observation) is the difference between reporting salvageable work
and halting on top of it. `supervisorChain` never rejects.

### scripts/auto.mjs: `close.lastHalt = { reason: halted, at: new Date().toISOString() };`

A halt ends this RUN, not the epic: the tasks it never reached are
still pending, and a rerun past the shared cause continues them. So
the epic record stays `open` and only remembers why the run stopped.

### scripts/auto.mjs: `await supervisorChain;`

A blocked lane is not terminal until its optional supervisor
judgment has had a chance to convert it to `no-op`. Recheck the
scheduler after the chain so a valid verdict can release the epic.

### scripts/auto.mjs: `if (!explicitTaskId) {`

An explicit single-task run sees one node of the graph, so it is not
entitled to an opinion about the epic. Only a full run closes one.

### scripts/auto.mjs: `const closeoutReport = reviewIsCurrent() ? null : await ensureCloseoutVerifier(outcome);`

Before the human is asked, not after. The closeout review is the
only thing that reads the whole integrated branch against the
child issues, and a person accepting a device gate should have it
in hand — that is the only order in which it can inform the
acceptance. Advisory as ever: it cannot accept, refuse or halt.
`close.verifier` is the stored SUMMARY, not the report the PR
body renders — only a review that ran this pass can be folded in.
A stored review of an older commit is re-run: `--accept` is refused
until a current review exists, so parking over a stale one would
leave the human nothing to accept against.

### scripts/auto.mjs: `const delegated = outcome.awaiting.filter((id) => state.delegations?.[id]);`

Delegated gates (#188): after the review, the fix pass and its
gate, then every guardrail. All pass, the delegate accepts and
the epic closes in this same run; anything else parks as before.

### scripts/auto.mjs: `if (pr !== PR_OFF) prRefresh = prRefresh.then(() => refreshEpicPr(closeoutReport));`

The body has to say "waiting on you" while that is true, not
only once the epic finally closes.

### scripts/auto.mjs: `observe("onGateReached", {`

Lane L's `gate: after`. Same event, different value of the field
Lane I built for exactly this — the run has stopped and cannot
proceed without a person, which is what `gate_reached` means.
Mutually exclusive with the `before` firing above: a pending
human-gated task makes `epicOutcome` `in_progress`, never
`awaiting_acceptance`, so the two can never both fire in one pass.

### scripts/auto.mjs: `const parked = dag.tasks`

A lane parked for a disk-full restart means this run is NOT done, and a
wrapper reading exit 0 would say it was.

### scripts/auto.mjs: `const message = String(error?.message ?? error).split("\n")[0];`

`agent-auto.log` exists because the runner is designed to be started and
walked away from, so every message that ENDS a run belongs in it. Until
this catch existed only scheduler events did: a throw here went to a
stdout nobody was capturing, and the durable record of a fatal,
reproducible, config-caused failure was a run that started two builders
and stopped having opinions. The same run was launched again three hours
later and died identically, because the log held no cause to act on.

`say` writes both streams, so the rethrow below still surfaces to a
foreground caller. The lanes die here rather than outliving the process
that was supposed to own them.

Every step below is guarded on its own: the throw that got us here may be
ENOSPC, and then the log append and the state write fail too. The
notification goes first because it needs no disk.

### scripts/auto.mjs: `try {`

\#144: a fatal used to be one line at the END of the log, and a watcher
reading `afk status` saw a quiet run with lanes `running`, for up to
2h13m. `orchestrator_fatal` is on the default NOTIFY_ONLY list.

### scripts/auto.mjs: `state.fatal = { at, message };`

Read by `afk status` and the dashboard; saved by the `finally` below.

### scripts/auto.mjs: `try {`

The mark `afk epic` restarts on (#146): a scheduler fatal, as opposed to
a refusal (which returns 1) or a throw before the scheduler started.

### scripts/auto.mjs: `if (state.activeIntegrator?.integrationBase)`

The same restore the signal handler does: a fatal mid-integration would
otherwise leave the base checkout parked on a half-merged tree, which is
the one state the next run cannot reason about.

### scripts/auto.mjs: `for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler);`

The lanes are stopped and the checkout restored, so the signal handlers
have nothing left to do, and armed they are a hazard (#146, #136): a
Ctrl-C while this process lingers would run them again and save this
stale in-memory state over whatever an auto-restart has since written.
Off, a signal takes its default action and ends the process; `afk epic`
installs its own while it hands over to a restart.

### scripts/auto.mjs: `try {`

Each step on its own: on a full disk `saveState` throws, and a throw here
would replace the error that ended the run (the cause a human needs) and
skip `release()`, leaving a lock the next start has to reason about.

### scripts/auto.mjs: `const finalOutcome = explicitTaskId ? null : epicOutcome(dag, state);`

The epic ended. Fired here — after the loop, after the `finally` has
written final state and released the lock — so it observes a run that is
finished and can race nothing. `close.verifier` is Lane L's closeout
review, joined here because the `epic_ended` evidence has a `verifier`
field and nothing else fills it: without it the 2am notification says
"epic finished" when what a human needs to hear is "epic finished, and the
closeout review has two must-fix findings". It is already in memory, so it
costs a projection and no work.

### scripts/auto.mjs: `if (dag.tasks.length) await observe("onEpicEnded", {`

A DAG with no tasks ended nothing. Judging it would cost a session to be
told so, and it is the shape the dashboard and --base tests run.

### scripts/auto.mjs: `await supervisorChain;`

Drain anything still on the chain — a lane that failed a second before the
epic ended must not lose its judgment to process exit. Every job on the
chain carries its own wall clock, so this is bounded and cannot hang.

### scripts/auto.mjs: `const leftover = stopProcessesUnder([worktreeRoot(root), isEpicCheckout(root) ? root : null]);`

The one place every stop converges — close, park, a halted breaker, nothing
runnable — after the supervisor chain has drained, so no in-flight
judgment is caught in its role checkout. A herdr lane's `claude` outlives
its lane and is tied to the run only by its cwd; leave it and it idles for
hours. The epic checkout counts only when `afk epic --worktree` made it:
the main checkout is where a human's own shells live.

### scripts/auto.mjs: `if (isMainModule(import.meta.url)) {`

The dev/test seam. `--dag=<path>` reads a JSON file of the DAG shape declared
in lib.mjs; Wave 2's `afk epic` imports runAuto directly with a DAG fetched
from GitHub and no file at all.

### scripts/auto.mjs: `process.exitCode = await runAuto({`

`process.exitCode`, never `process.exit()`: this process has just written a
run's worth of lines to a pipe, and exiting hard can truncate them.

### scripts/auto.mjs: `baseBranch: flag("base") || "main",`

Which branch tasks branch from and integrate into. The merge logic
already works against whatever HEAD is; only the pre-flight guard ever
pinned "main".

### scripts/auto.mjs: `accept: (flag("accept") ?? "").split(",").map((id) => id.trim()).filter(Boolean),`

The human's release of `gate: after` work: `--accept=211` or
`--accept=211,212`. Typed by a person, never derived from an agent.

### scripts/auto.mjs: `epicBase: flag("epic-base") || "main",`

The fixed point the closeout review is taken against. It is NOT
`--base`: `--base` is the branch lanes integrate into (the epic's feature
branch), and reviewing that branch against itself is an empty diff.

### scripts/auto.mjs: `dagPath,`

Only so the supervisor's `run` proposal renders a command a human can
paste. Nothing reads the file twice.
