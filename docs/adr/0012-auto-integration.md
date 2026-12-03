# ADR 0012: serialized integration (auto.mjs)

This record covers how `scripts/auto.mjs` starts the integrator and reads its result: full disks, Infisical, retries, cleanup and PR refreshes.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `(error) => {`

A full disk mid-integration (#144, epic #874: ENOSPC writing
`verification.json`) fails this integration, not the run: main goes
back to its pre-merge base exactly as a failed merge's does, and the
ordinary retry-then-`integration_failed` path takes it from there.

### scripts/auto.mjs: `` stopRecordedAgent({ activeIntegrator: state.activeIntegrator }, `integrator ${taskId}`); ``

A merger that may still be writing is stopped before main is reset
under it, for the same reason a builder is (`failLaneOnFullDisk`).

### scripts/auto.mjs: `try {`

Fail direction: open, but said. A restore that fails here leaves main
half-merged, which is bad, but throwing would kill the scheduler
over a disk it cannot free; the next start's restore path
(`reconcileStaleState` → `restoreMain`) retries it, and this line is
the record a human reads first.

### scripts/auto.mjs: `let prRefresh = Promise.resolve();`

Serializes the per-merge PR refreshes below against each other.

### scripts/auto.mjs: `if (!result.verification?.agentStillRunning)`

Post-merge checks run in the root checkout, so that is where the hook runs.

### scripts/auto.mjs: `for (const rerun of result.verification?.checkReruns ?? []) {`

(#179) Every post-merge re-run, with what the first red looked like, where
`afk status` reads it. The full first output stays in verification.json.

### scripts/auto.mjs: `taskRuntime.lifecycle = "infra_failed";`

FAIL DIRECTION: closed, as for a builder. integrate.mjs left the
checkout as the merger had it rather than reset it under a live agent.

### scripts/auto.mjs: `const line = diskFullLine(result.error);`

Infra, not the ticket, and consistent with the builder path: no
`integration_failed` in the progress table, the harness streak rather
than the ticket streak, and no retry this run on the same full disk.
The lane stays `ready_to_integrate` off the queue rather than going to
`infra_failed`, because `infra_failed` is REBUILT, and a rebuild resets
the lane's committed branch to base. A restart re-queues it from the
branch alone (the startup pass after the worktree sweep), so deleting
the lane directory to free space cannot strand it. This run exits
non-zero while any lane is parked here, so no wrapper reads it as done.

### scripts/auto.mjs: `const cleanup = removeTaskWorktree({`

Never throws (#144): the merge above is recorded and flushed, so a
cleanup failure is a warning and a retry on the next start, not a death.

### scripts/auto.mjs: `closeHerdrLane(root, taskId).catch(() => {});`

Herdr lane cleanup mirrors worktree retention: passed closes the
workspace; failures keep it open beside the retained worktree.

### scripts/auto.mjs: `if (pr === PR_EACH) prRefresh = prRefresh.then(() => refreshEpicPr());`

Push the merge and re-render the PR now, not at epic end. The branch
used to sit unpushed for the whole run, so the PR showed "N pending"
and no commits while lanes landed one after another, and a human who
opened it mid-run saw a run that looked like it had not started. It is
also the moment CI has something to run against.

Chained rather than awaited: `finishIntegration` is synchronous and on
the scheduler's path, and a slow `gh` must not hold the next lane. Two
merges landing close together would otherwise race two `git push`es
over one branch. `refreshEpicPr` never throws.

### scripts/auto.mjs: `taskRuntime.lifecycle = "ready_to_integrate";`

(#210) Infra, not the merge. Kept `ready_to_integrate` and queued
rather than `infra_failed`, which would rebuild the committed lane
(the same reasoning as `disk_full` above); no integration starts again
this run.

### scripts/auto.mjs: `` const why = result.failureReason ? ` — ${result.failureReason}` : ""; ``

The reason travels in the log line. It used to live only in
verification.json, so an integration failed by one stray untracked file
looked identical to one failed by a genuinely broken merge.

### scripts/auto.mjs: `if (taskRuntime.integrationAttempt <= MAX_INTEGRATION_RETRIES && !result.checkRerun) {`

A failed check that already had its second run on the clean merged
tree (#176) is not retried whole: a fresh merger rebuilds the same tree.

### scripts/auto.mjs: `const found = recordIntegrationDefect(state, {`

(#215) A check red twice on the same merged tree, not read as the
environment, found a real defect the lane's gate let through. It is
owed a lesson like any fixer finding; the salvage that fixes it
supplies one, and the closeout lists it either way.
