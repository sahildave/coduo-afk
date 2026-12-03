# ADR 0007: run startup, restart and preflight inside runAuto (auto.mjs)

This record covers what `runAuto` in `scripts/auto.mjs` does before the scheduler starts: logging and refusals, state loading and archiving, the shape guard, the restart sweep, the lock, preflight and the dashboard.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `const sayModelSwitch = (label, check) => {`

One line per role run whose later replies came from a model other than the
one its session started on. The builder logs its own (scripts/worker.mjs); every other
role's record comes back here. scripts/model-check.mjs.

### scripts/auto.mjs: `const sayHooks = (taskId, hooks) => {`

A refusal is an error, so it keeps stderr — but it also ENDS a run, so it
has to survive in `agent-auto.log` too. Refusals used to be `console.error`
alone: one run died on a config-caused fatal printed to a stdout nobody was
capturing, left the log ending on a healthy scheduler line, and was started
again three hours later and died identically, because the durable record
held no cause to act on.
The project's `worktreeSetup.teardown`/`finish` hooks never decide a lane's
outcome; a non-zero exit is a log line and nothing else (#109).

### scripts/auto.mjs: `if (redoClose) {`

Retries after the first builder attempt. Read here, once, so a malformed
value refuses the run before a worktree exists rather than at the first
failure hours in — and read through `agentConfig` like every other
`agent.*` value, so the default lives in one place.

### scripts/auto.mjs: `{ const previous = loadState();`

A NEW epic in a directory whose last epic finished.

`.afk/state.json` describes one run, and the shape guard below compares the
graph in it against the graph being started. Across two different epics
that comparison is meaningless: every task of the old epic reads as
"removed" and every task of the new one as "added", so a finished epic
refused the next one with a message about a mid-run change that never
happened, and told the operator to delete the state file by hand. The id is
what distinguishes the two cases, and it is already in the file.

### scripts/auto.mjs: `const { target, moved } = archiveEpic({ root, epicId: previousEpic });`

Finished, so it is history rather than a conflict. MOVED, never
deleted: it holds the closeout, the verifier's recommendation, the fix
pass and the per-task record. One verb does all of it (scripts/archive.mjs)
so the automatic path and the one an operator types are the same path,
to the same place.

### scripts/auto.mjs: `const prunedRoleCwds = pruneRoleCwds(root);`

Task worktrees are retained on purpose (they may hold unverified work);
a read-only role's cwd never holds anything, so a crash mid-review must
not leave a detached worktree in `git worktree list` for good.

### scripts/auto.mjs: `{ const merged = reconcileWithDag(state, dag);`

The DAG says which tasks exist; state.json says what has happened to them.
Fold the first into the second before scheduling anything, or a task the
state file already knows about is treated as brand new.

### scripts/auto.mjs: `const shapeHash = graphShapeHash(dag);`

docs/epic-schema.md failure mode 4. The spec is never cached, so a restart
re-fetches and can legitimately see a different graph: a child issue closed,
unlinked, or a dependency rewritten mid-run. Refuse, and say what moved — a
silently orphaned lane is the outcome this exists to prevent. Shape only:
ids, edges and gates, so a retitled issue cannot halt a six-hour run.

### scripts/auto.mjs: `let tiers;`

`routing.tiers` (#294), refused here, before anything has started: a
malformed list read as "the defaults" would route the epic to models
nobody chose.

### scripts/auto.mjs: `if (customInstructions && state.customInstructions && customInstructions !== state.customInstructions) {`

Epic-wide custom instructions are persisted, not re-supplied: a restart three
hours in must carry the same context the first lane got. A restart that
supplies a different string is a mid-run spec change, and is refused for the
same reason a changed graph is.

### scripts/auto.mjs: `{ const merged = mergeDelegations({`

Delegated acceptance (#188). Additive for the same reason as the
instructions: a restart may delegate another gate, never rewrite one.

### scripts/auto.mjs: `state.claimedPaths = claimedPaths.length ? claimedPaths : (state.claimedPaths ?? []);`

A restart keeps the paths the first run published rather than blanking them:
`afk auto` invoked directly supplies none, and an epic that silently stopped
claiming anything mid-run would go invisible to the epic starting beside it.

### scripts/auto.mjs: `const close = ensureEpicClose(state);`

The epic's lifecycle record. `??=` on purpose: a `.afk/state.json` written
by a runner from before this existed has no `epicClose` key, and gets the
default here without any other field being touched. Nothing else in the
state file changes shape, so a run started before this change continues
under a runner that has it (and one started after it continues under a
runner that does not, which simply ignores the extra key).

### scripts/auto.mjs: `const swept = new Set();`

Recover a completed task branch even if the orchestrator died after commit but
before state.json was updated. Never delete or reset an ahead branch blindly.
Passed lanes this sweep already looked at, so `retryPassedCleanup` below
does not run the same cleanup (and `finish` hook) a second time.

### scripts/auto.mjs: `{ const { retried, refused } = retryPassedCleanup({`

A passed task whose cleanup failed after its merge (#144). Never fatal, and
never blocks the run: a warning here is a leftover directory, not lost work.

### scripts/auto.mjs: `{ const queued = new Set([...(state.integrationQueue ?? []), state.activeIntegrator?.taskId].filter(Boolean));`

A lane parked `ready_to_integrate` off the queue by a disk-full
integration (#144). The sweep above re-queues it only while git still
lists its worktree, and freeing disk by deleting that directory (then any
`git worktree prune`) made it invisible: every restart then exited with the
lane "in flight" forever and its dependents never ran. Integration needs
the branch, not the worktree. The branch is trusted when its tip is the
commit state recorded as verified (`commitSha`, set only when the builder's
checks passed), or failing that when its verification note says so — the
sweep's own test. A branch that is gone or moved fails the task by name.

### scripts/auto.mjs: `const dirty = parseStatusPaths(run("git status --porcelain", { cwd: root }).stdout);`

The backstop for `afk auto` invoked directly. `cliEpic`'s hoisted preflight
is the path an operator normally takes and refuses first; this one says the
same thing, from the same source, for the one who skipped it.

### scripts/auto.mjs: `const release = () => {`

Defined before the preflight block below, which calls it on failure.

Only this process's own lock (#146, #136). A process that died on a fatal
can linger ~15 minutes with its `exit` handler still armed; by the time it
exits, an auto-restart or a human may have taken the lock, and removing
theirs would let a third orchestrator start beside them. Fail direction:
a lock that cannot be read is left, and the next start removes it once its
pid is dead.

### scripts/auto.mjs: `const auth = authCommands();`

Preflight: verify `claude` is authenticated and every required secret is
present before spawning the first builder. A dead login fails every task in
under two seconds and used to trip the breaker as if two tickets were bad —
and, like the base-branch guard before it, that died in the background log.
This speaks to STDOUT and exits before any builder runs. The host probes
(#180) run in the same call; `afk preflight` runs the identical set.

### scripts/auto.mjs: `const gatesUseInfisical = usesInfisicalRun(config, dag);`

(#210) The Infisical session, probed only when a configured check runs
`infisical run`: before the first builder (in preflight), and again before
each baseline and integration gate, because a session can expire mid-run
and `infisical run` without one can sit on an interactive prompt.
A repo whose checks never call `infisical run` can still print the phrase
(afk-claude's own selftest does), so only then is it the login.

### scripts/auto.mjs: `const lanes = laneTasks(dag, state, explicitTaskId);`

Only tasks that will get a lane this run (#214): a passed or gated UI
ticket must not drive the screen on `--accept` or a relaunch.

### scripts/auto.mjs: `` say(`AUTO: ${preflightLine(blocker)}`); ``

The probe ran the backend THIS executable selected, so the remedy is
that backend's login and no other. `afk-codex` telling an operator to
run `claude auth login` sends them to fix a CLI the run never touched.

### scripts/auto.mjs: `const shouldRefreshAuth = async () => {`

An OAuth session lasts ~24h from login; a full-DAG run started late in that
window dies mid-run at the first builder. Offer a refresh at start, where a
human is present — never stall an unattended start (TTY-only, 20s default No).

### scripts/auto.mjs: `{ const verdict = diskVerdict({ root, config, freeDisk });`

Disk, before the baseline and before any lane (#144). Three epics died of
ENOSPC mid-run — in a retry's `npm ci`, and writing a verification record —
on a volume that was already short when the run started. Its own call site,
separate from the baseline gate, so the two stay independent.

### scripts/auto.mjs: `if (verdict.level === "refuse") {`

A refusal ENDS the run, so it goes through `refuse` (stderr and the log,
R7); a warning is a scheduler line like any other.

### scripts/auto.mjs: `state.orchestratorPid = null;`

The state write is exactly what a full disk breaks. Guarded, so the
refusal above stays the reason this run stopped and the lock still goes.

### scripts/auto.mjs: `const noDashboardRecord = (write) => {`

The machine-wide record the hub lists a no-dashboard run from (#279).
Fail direction: OPEN. A failed write is logged and the run carries on; the
record is a window on the run, like the dashboard it stands in for.

### scripts/auto.mjs: `try { recordStartedRoot(root); } catch (error) {`

The hub lists a run from its root; a run that exits before the first
check-in is found only through this record (#49). Fail direction: OPEN.

### scripts/auto.mjs: `const clearDashboardSkipped = () => {`

Every path that deletes `dashboardSkipped` takes the root off the record.

### scripts/auto.mjs: `const exitBeforeScheduler = () => {`

Every exit between the dashboard step and the scheduler's own `finally`
(#279): `afk start` reads either dashboard field as "the run is up". Each
step on its own, as in that `finally`, so a full disk neither replaces the
error that ended the run nor keeps the lock.

### scripts/auto.mjs: `const killLanes = () => {`

Killing the orchestrator does NOT kill its lanes: they hold their own
worktrees and herdr panes and keep burning tokens, and `state.activeWorkers`
is the only map of them — a lane whose pid was never recorded is findable
afterwards only by cwd (`lsof -a -p <pid> -d cwd`), never by argv. Shared
with the fatal handler below, which used to leave them all running.

### scripts/auto.mjs: `if (state.activeIntegrator) sayHooks(state.activeIntegrator.taskId, teardownWorktree({ worktree: root, setup: config.worktreeSetup }));`

The integrator's checks ran in the root checkout, not in its lane, so
whatever they booted there is torn down where it was created.

### scripts/auto.mjs: `const signalHandlers = [];`

Kept, so a fatal can take them off again (#146): see the catch below.

### scripts/auto.mjs: `` const log = error.logPath ? "" : ` Dashboard log: ${dashboardLogPath}.`; ``

The dashboard is a window on the run, not part of it: an epic that dies
here never reaches its baseline, for want of a page nobody is looking at.

### scripts/auto.mjs: `state.dashboardSkipped = { at: new Date().toISOString(), reason: error.message };`

`afk start` waits for a dashboard or for this: either means the run is up.

### scripts/auto.mjs: `{ const routed = await routeTasks({`

The tier router (#294): after the plan review, before the launch row and
the first lane. `tiers` was validated before anything started.

### scripts/auto.mjs: `try {`

From here to the scheduler's `try`, a throw (a gate that could not run, a
git call that failed) is not a scheduler fatal: it rethrows as before, after
the cleanup every planned exit does (#279).
