# ADR 0010: launching and finishing builder lanes (auto.mjs)

This record covers how `scripts/auto.mjs` launches builder lanes (routing, quota reads, staggering, the ledger) and how it reads each lane's outcome (retries, infra failures, full disks, boundary crossings).

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `const launchBuilder = (task, startGate = null, dispatchFallback = null, resolved = null) => {`

`dispatchFallback` is why THIS dispatch may not use Codex (a failed quota
read). It decides this one lane only: the stored assignment is untouched,
so the task's next dispatch, and every other Codex lane, reads again.
`resolved` is a tiered task's concrete assignment for this dispatch
(`tierDispatch`); without it the stored assignment is used as it stands.

### scripts/auto.mjs: `const baseSha =`

A merger may temporarily move HEAD or leave a conflict index while it works.
Builders scheduled concurrently use the last known-good main snapshot, never
a half-integrated commit. Once integration passes, newly unblocked work uses
the new main tip on the next scheduler turn.

### scripts/auto.mjs: `if (!isDiskFull(error)) throw error;`

Only a full disk is the lane's problem (#144, epic #865). Any other
bootstrap throw — a `worktreeSetup.link` naming a missing path — is a
config fault every lane shares, and stays fatal and loud.

### scripts/auto.mjs: `taskRuntime.builderDispatchAttempt = (taskRuntime.builderDispatchAttempt ?? 0) + 1;`

A rate-limit retry reuses the attempt number; the dispatch number tells
its `builderRuns` entry apart from the earlier one's.

### scripts/auto.mjs: `const asked = roleAgent(roleFor("implementer"), config, route?.backend);`

What this attempt asked for. `finishBuilder` overwrites the model with
what the lane's own record says it ran on (`verification.agent`).

### scripts/auto.mjs: `timedOut: false,`

Each attempt starts without a deadline verdict; finishBuilder sets it
only if THIS attempt is killed by the clock after real work (#73).

### scripts/auto.mjs: `...(route ? {`

Absent (no assignment), the lane builds exactly as before routing.

### scripts/auto.mjs: `ledgerNotes: ledgerFor(task.id),`

Read at launch, not at run start: a lane that finishes at minute 10 and
records a finding must reach a lane that starts at minute 11. Reading
once into a closure would silently make the ledger useless for exactly
the case it exists for.

### scripts/auto.mjs: `priorAttempts: priorAttemptsFor({`

Why the previous attempts on this ticket died. Read here rather than
inside the worker because the run directories are per attempt and this
is the only place that knows which attempt is starting. Null on attempt
1, and null when every prior attempt never reached the API.

### scripts/auto.mjs: `say,`

Without this the worker's `NEEDS A HUMAN` line defaults to `console.log`
and reaches stdout only, never `.afk/agent-auto.log` — and a diagnosis
only one surface can see is not a diagnosis (AGENTS.md #7, #8).

### scripts/auto.mjs: `(error) => {`

ENOSPC writing the lane's own records (`verification.json`) rejects
the builder; it becomes this lane's failure, not the run's (#144).

### scripts/auto.mjs: `const probingTasks = new Set();`

Tasks waiting on their Codex quota read. Each holds its builder slot and
its scope claim for the whole wait (#292, defect 1): the scheduler's view
counts it as an active worker and not as runnable, so `maxParallel` and
scope exclusion hold exactly as if its lane had already started.

### scripts/auto.mjs: `const escalation = (taskRuntime) => (taskRuntime?.builderAttempt ?? 0) >= 1`

A routine task's builder retry runs on `critical`, never the other way.

### scripts/auto.mjs: `const prepareRoutine = (task, startGate) => {`

A `routine` lane reads both providers' quota and takes the one with more
left. It holds its slot and scope claim while it reads, exactly as a
Codex lane does (`probingTasks`).

### scripts/auto.mjs: `let resolved = null;`

A tiered assignment names a tier, not a backend; it becomes one here,
at the moment the lane starts, from `routing.tiers` and live quota.

### scripts/auto.mjs: `const allowed = quota?.allowed === true;`

FAIL DIRECTION: a failed, timed-out or malformed read sends THIS lane to
Claude Opus and nothing else (#292, defect 2). It is a missing reading,
not a verdict on Codex, so the next Codex lane reads again.

### scripts/auto.mjs: `const launchBatch = (tasks) => {`

Several lanes starting together: launch the first, and hold the rest until
its first API response so they read the shared prompt prefix from cache
(worker.mjs `staggerGate`, bounded, never waits on a dead lane).
Claude only: `laneResponded` reads Claude's `"type":"assistant"` event, so
a Codex batch would always sit out the full cap for a cache it never reads.

### scripts/auto.mjs: `const leaderOnClaude = !probingTasks.has(leader.id)`

A leader still waiting on its quota read has not started anything yet.

### scripts/auto.mjs: `for (const task of followers)`

A Codex follower never reads Claude's prompt cache, so it does not wait.
A routine follower decides its provider after its quota read, and drops
the gate there if it lands on Codex.

### scripts/auto.mjs: `const ledgerFor = (taskId) => {`

The ledger's read path. Never fatal: a corrupt or unreadable ledger costs
the lane its cross-lane context, which is strictly less bad than refusing to
start the lane at all over a log file.

### scripts/auto.mjs: `let infisicalHalt = false;`

(#210) Set when the Infisical session is gone: no integration starts, and
the queued lanes stay `ready_to_integrate` for the rerun after a login.

### scripts/auto.mjs: `const recordOutcome = (taskId, terminal, durationMs, facts = {}) => {`

Returns "infra" when the breaker trips on a cluster of near-instant uniform
failures, "tasks" when it trips on a genuine run of bad tickets, and null
otherwise. The caller marks the ticket accordingly — an infra verdict leaves
it unmarked so a good ticket is never poisoned by a dead login.

### scripts/auto.mjs: `if (facts.neverReachedApi) infraFailures += 1;`

A lane that never reached the API failed the HARNESS, not its ticket —
which is why `infra_failed` leaves the ticket unmarked and a clean retry
usually passes. Charging it to the TICKET streak halted a real epic that
had exactly one terminal failure. So it goes on its OWN counter, which has
its own threshold: every terminal failure still advances one of the two,
which is what stops a dead harness burning every remaining lane.

### scripts/auto.mjs: `const stopRecordedAgent = (lanes, label) => {`

Stop the agent a recorded lane (or integrator) still has running, before
its record is cleared. Throws when it will not stop; see the callers.

### scripts/auto.mjs: `if (/ESRCH/.test(fate.fate)) {`

ESRCH: it had already exited, which is the outcome wanted.

### scripts/auto.mjs: `if (fate.fate === "still running after SIGTERM" || (fate.fate.startsWith("signal failed") && processAlive(fate.pid)))`

A signal that failed any other way (EPERM) proves nothing about the
process, so liveness is asked directly, and alive is fatal.

### scripts/auto.mjs: `const failLaneOnFullDisk = (taskId, error, where) => {`

A full disk is infra, not the ticket (#144). The lane is left
`infra_failed` — unmarked, like a dead login — and counted on the harness
streak, so a disk that stays full halts new work after two lanes and drains
the rest, where it used to kill the orchestrator on the first. Fail
direction: the lane, never the process.

### scripts/auto.mjs: `` stopRecordedAgent({ activeWorkers: { [taskId]: state.activeWorkers[taskId] } }, `builder ${taskId}`); ``

The builder's promise rejecting does not mean its agent exited: a
`saveState` inside `onPid` can throw ENOSPC while the detached agent
runs on. Clearing the pid without stopping it, then rebuilding the task,
put two agents in one worktree with the first untracked. So the recorded
pid is stopped the way a fatal stops it, and one that will not stop is
fatal. Fail direction: closed. An orphan writing into a lane the runner
is about to reset is worse than ending the run.

### scripts/auto.mjs: `const resetForRetry = (taskId, taskRuntime) => {`

The two retry paths below reset the lane, which re-runs its bootstrap — the
`npm ci` that hit ENOSPC on epic #865 was a retry's.

### scripts/auto.mjs: `failLaneOnFullDisk(taskId, error, "the retry's worktree reset");`

Any reset failure is infra, not the ticket and not a reason to end the
run; a full disk additionally keeps its `diskFull` record.

### scripts/auto.mjs: `sayHooks(taskId, teardownWorktree({ worktree: state.tasks[taskId]?.worktree, setup: config.worktreeSetup }));`

The teardown hook first, as every other outcome gets it below: the
lane's simulator or container outlives a full disk as it does a pass.

### scripts/auto.mjs: `const thisRun = taskRuntime.builderRuns?.at(-1) ?? null;`

The backend and model this attempt ACTUALLY ran on, from the lane's own
record, kept per attempt so a fallback never overwrites the first try.

### scripts/auto.mjs: `taskRuntime.lifecycle = "infra_failed";`

FAIL DIRECTION: closed. The Herdr pane could not be proven stopped, so
no teardown hook, no reset and no retry runs against a lane another
agent may still be writing. A human stops the pane first.

### scripts/auto.mjs: `sayHooks(taskId, teardownWorktree({ worktree: taskRuntime.worktree, setup: config.worktreeSetup }));`

Before the outcome is read, because every outcome arrives here — a lane
whose builder died leaves its simulator booted exactly as a passed one
does — and before the retry paths reset the worktree the hook runs in.

### scripts/auto.mjs: `const codexLaneFallback = thisRun?.backend === "codex" && !result.verification?.wroteOutsideLane`

A Codex lane that named its usage limit, or whose login is gone, is
retried on Claude Opus (#292). It is a retry like any other, so it spends
the ordinary builder retry budget, and it is this task's fallback only:
other Codex lanes keep their route.
Never over a lane that wrote outside itself: that halts, below, with the
evidence left where it is.

### scripts/auto.mjs: `const clock = timeoutOutcome(result.verification, agentConfig(config).timeoutMs);`

\#73: before the outcome branches decide retry-or-fail, LABEL a deadline
kill that did real work. The retry/attempt accounting below is deliberately
unchanged — the failure just has to read as its own event, so `timedOut`
rides the recorded outcome into state.json and one log line names the clock.
A lane that timed out but still passed its checks (`ready_to_integrate`) or
is being retried for a rate limit is not this event.

### scripts/auto.mjs: `const laneDefect = recordLaneDefect(state, { taskId, taskRuntime, verification: result.verification, attempt: taskRuntime.builderAttempt });`

(#215) An earlier attempt went red on its own check and this one fixed
it: a defect caught mid-run, owed the lesson this builder was asked for.

### scripts/auto.mjs: `saveState(state);`

Persisted before the reset can fail or the process die: a restart must
not send this lane back to the Codex that just refused it.

### scripts/auto.mjs: `taskRuntime.lifecycle = "infra_failed";`

A quota is the account, not the ticket: unmarked, dependants unblocked.

### scripts/auto.mjs: `taskRuntime.lifecycle = "infra_failed";`

A lane that never reached the API did not refuse its ticket. Two lanes
died at 114,456ms and 114,711ms — a quarter-second apart on a 900s
timeout, so a fixed deadline in the runtime, not two flukes — with zero
tokens in and out and no files, and both were recorded as `blocked`,
which reads as "the builder looked at this and had nothing to do". Both
passed on a clean retry.

`looksLikeInfra` already catches the fast version of this, but it needs
a CLUSTER of sub-second failures across unrelated tasks; this is one
lane, slow, and certain on its own evidence. The ticket is left unmarked
and `infra_failed` does not block dependants, so `afk reset` is the
whole recovery.

### scripts/auto.mjs: `const invalidated = result.verification?.checksInvalidated ?? [];`

Two causes, one lifecycle, and the log line has to say which: "produced
no source change" printed over a reverted package.json is the diagnosis
that sent a human looking at the builder instead of at the revert.

### scripts/auto.mjs: `taskRuntime.lifecycle = "infra_failed";`

A certain infra diagnosis — the session transcript says the login
expired. Leave the ticket unmarked, reset attempts, halt immediately:
every further lane would die the same way.

### scripts/auto.mjs: `taskRuntime.lifecycle = "infra_failed";`

(#210) A gate red on Infisical's "No valid login session found" is the
login, not the code: the lane keeps its reset (attempts back to 0), the
ticket is left unmarked, and no further builders start, since every
gate that calls `infisical run` would fail the same way.

### scripts/auto.mjs: `taskRuntime.lifecycle = "failed";`

A lane boundary crossing is not a flake, and it must not go down the
retry path: `resetTaskWorktree` below would discard this lane's work
while the file the builder wrote OUTSIDE the lane stays exactly where
it is — destroying the evidence and keeping the escape. So it halts,
like an expired login, and a human looks. docs/findings.md 3.15.

### scripts/auto.mjs: `` halted = `builder ${taskId} wrote outside its worktree (${crossings.join(", ")})`; ``

Epic-wide, not lane-wide. The builder may have written INTO another
lane, so every other lane's work is suspect too; scheduling more
builders on top of that buries the one event worth looking at.

### scripts/auto.mjs: `noteLaneDefect(taskRuntime, { verification: result.verification, attempt: taskRuntime.builderAttempt });`

(#215) Held until a later attempt passes; a lane that never does
records no defect, it fails.

### scripts/auto.mjs: `taskRuntime.lifecycle = "infra_failed";`

Suspected environmental failure: leave the ticket unmarked. It never got
a fair run, so marking it failed would poison a good ticket and block
its dependants. Reset the attempt count so a rerun past preflight gets a
clean build.

### scripts/auto.mjs: `observe("onLaneFailed", {`

After `recordOutcome` and after the lifecycle assignment, so the
supervisor can never race a transition it does not own. `recentFailures`
is the breaker's live window; it is copied, not handed over, because the
judgment runs later and the window keeps mutating.
