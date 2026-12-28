# 0001: The auto runner: startup, options, loop and breaker

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/auto.mjs`: `import { spawnSync } from "node:child_process";`

Continuous AFK task factory: parallel isolated builders, serialized integration.

### `scripts/auto.mjs`: `import { pidAlive as processAlive } from "./dashboard-data.mjs";`

Not the local `pidAlive` in runAuto (`kill -0` through a shell), which reads
EPERM as dead: this one reads it as alive, which is the question after a
signal that failed with EPERM.

### `scripts/auto.mjs`: `const MAX_CONSECUTIVE_FAILURES = 2;`

Tasks failing back to back point at a shared cause — a broken baseline, a bad
dependency — not at the tasks. Stop scheduling rather than marching the rest of
the plan into the same wall. A single pass resets the count, so unrelated
failures spread across a long plan never accumulate into a false alarm.

### `scripts/auto.mjs`: `export const DEFAULT_DISK_PER_LANE_BYTES = 2 * 1024 ** 3;`

Disk a lane is expected to need, and the free space below which a run is
refused outright (#144). Both are config (`diskPerLaneBytes`,
`diskFloorBytes`). The per-lane default suits a Node project with linked
`node_modules`; a stack whose lanes each build their own target dir sets it
from `du -sh` of one (atlas's Rust target measured 14 GB).

### `scripts/auto.mjs`: `export const diskPreflight = ({ freeBytes, maxParallel, perLaneBytes, floorBytes, path }) => {`

Is there room to run? Pure: the caller measures, this decides.

Fail direction: a warning below `maxParallel × perLane`, because the estimate
is rough and a run that would have fit must not be refused on a guess; a
refusal only below the floor, where `npm ci` and the state write itself start
failing with ENOSPC — three epics died exactly there (#865, #874). A free
space that cannot be measured is `ok`: a missing statfs must not block a run.

### `scripts/auto.mjs`: `export const diskConfig = (config) => {`

The two disk keys as numbers, or the refusal that names the bad one. A value
written as `14G` is `NaN`, and `NaN` comparisons are all false, so the check
used to pass silently with the guard switched off. Fail direction: closed. A
typo in a key that exists only to stop a run is not a reason to run.

### `scripts/auto.mjs`: `export const diskVerdict = ({ root, config, freeDisk = freeDiskBytes }) => {`

The disk preflight for `root` (#144): a refusal, a warning line, or neither.
One implementation for `runAuto` and `afk preflight` (#180), so they cannot drift.

### `scripts/auto.mjs`: `export const withRuntime = (config, runtime) => ({`

`config` with the runtime a run uses: the flag, then `agent.runtime`, then direct.

### `scripts/auto.mjs`: `export const freeDiskBytes = (path) => {`

Free bytes on the volume holding `path`, or its nearest existing ancestor. NaN if unmeasurable.

### `scripts/auto.mjs`: `export const isDiskFull = (error) =>`

Did this throw come from a full disk? `code` when node raised it itself; the
OS's own "no space left on device" text when it came through a child's stderr
(`npm ci` in a bootstrap). Not a bare `ENOSPC` anywhere in the text: a check
whose output merely names it (a test called "handles ENOSPC") would turn a
config fault every lane shares into one quiet lane failure.

### `scripts/auto.mjs`: `const diskFullLine = (error) => {`

The line of a disk-full error worth logging: the one that names the disk, not the command that ran.

### `scripts/auto.mjs`: `export const recordCleanup = (taskRuntime, cleanup) => {`

Write one `removeTaskWorktree` result onto a task's runtime record. The one
place the three cleanup sites (integration, the restart sweep, the retry
below) record it, so they cannot drift apart again.

### `scripts/auto.mjs`: `export const retryPassedCleanup = ({ state, root, baseBranch = "main", setup = null, skip = new Set(), remove = removeTaskWorktree }) => {`

Finish the cleanup of every `passed` task whose worktree removal did not take
(#144). `removeTaskWorktree` no longer throws after a merge, so a failed
removal is recorded as `worktreeRemoved: false` plus a `cleanupWarning` and
retried here on the next start. The worktree-list sweep in `runAuto` only sees
lanes git still lists; one whose registration was pruned while its directory
survived is visible only through state. Returns what it retried and what it
refused.

`skip` is the ids the sweep already handled this start, so one restart never
runs a lane's cleanup (and its `finish` hook) twice. A branch that still
exists and is NOT merged into `baseBranch` is left alone, the same guard the
sweep applies: `passed` in state with work ahead of base is a contradiction a
human resolves, and `rm -rf` would take any uncommitted file in that lane with
it. Fail direction: closed, a leftover directory over lost work.

### `scripts/auto.mjs`: `const known = branchState(root, task.branch);`

A branch check git could not answer is not "gone": that reading skipped
the ancestry check and rm -rf'd the lane. Unknown leaves it (closed).

### `scripts/auto.mjs`: `export const breakerVerdict = ({ recentFailures, consecutiveFailures, infraFailures }) => {`

Should the breaker trip, and what should it blame? Pure, and exported only so
it can be tested — the counters themselves live in a closure inside `runAuto`.

Three ways to stop, checked in that order:

  cluster   every recent failure is infra-shaped (`looksLikeInfra`) — a dead
            login, so the tickets are left unmarked
  harness   MAX_CONSECUTIVE_FAILURES lanes never reached the API, whatever
            else failed alongside them
  tasks     MAX_CONSECUTIVE_FAILURES lanes failed having done real work

`harness` is why a mixed run cannot burn forever. `looksLikeInfra` is
all-or-nothing, so one genuine failure early makes it false for the rest of
the run; before this counter existed, the dead lanes after it advanced NO
counter at all and neither branch could ever fire. Now every terminal failure
advances exactly one of the two counters and neither is ever decremented
short of a pass, so any unbroken run of failures reaches a threshold within
2 * MAX_CONSECUTIVE_FAILURES - 1 failures.

### `scripts/auto.mjs`: `export const timeoutOutcome = (verification, timeoutMs) => {`

A builder killed at the agent deadline after doing real work is not the same
event as one that got the ticket wrong. Return the operator-facing facts — the
configured deadline, the elapsed time, tokens and files — so the failure reads
as "ran out of clock, raise agent.timeoutMs", not "the ticket is broken" (#73).
null for anything that is not a productive timeout, so the caller can gate on it.

### `scripts/auto.mjs`: `const tokens = verification.tokens;`

A Codex lane in Herdr reports no token usage: unknown, never zero.

### `scripts/auto.mjs`: `export const normalizeDag = (dag, config = {}) => ({`

Ids arrive from JSON/YAML/CLI, where `204` and `"204"` are both plausible and
only one of them matches an object key in `.afk/state.json`. One normalisation
at the boundary, and the rest of the runner may assume strings.

The spec's optional fields become mandatory here, for the same reason. The
epic block omits `checks` when the task wants the default gate and never
authors `allowedPaths` at all, and every consumer used to guess for itself:
worker.mjs called `task.checks.join()` and threw, while integrate.mjs's
`task.checks ?? []` ran the POST-MERGE gate over an empty command list and
merged silently. The crash was the safe half of that bug. Resolve both once,
here, so no consumer downstream has a default left to get wrong.

`allowedPaths` defaults to `['**']`, not `[]`: scope is advisory and repo-wide
in v1 (docs/epic-schema.md), and `pathAllowed(file, [])` is false for every
file, which would report all work out-of-scope — noise wearing the costume of
safety.

### `scripts/auto.mjs`: `const checks = [...(task.checks ?? config.defaultChecks ?? [])];`

Copied, not aliased: without the spread every defaulted task shares ONE
array with .afk-setup/config.yaml, so a single downstream mutation would rewrite
the stack config and every other task's gate at once.

### `scripts/auto.mjs`: `if (!checks.length) {`

A lane admitted with no checks reaches integration and merges having run
nothing. There is no safe way to run it, so refuse to admit it — the
house rule that `loadConfig` follows when .afk-setup/config.yaml is missing.

### `scripts/auto.mjs`: `...(task.gateAfter ? { gateAfter: true } : {}),`

`gate: after`. Present only when true, so the shape recorded in
.afk/state.json is unchanged for every graph that has no such gate —
which is every graph written before this landed.

### `scripts/auto.mjs`: `const dagShape = (dag) => ({`

The graph shape, without the specification text.

Recorded in `.afk/state.json` so out-of-process readers — `afk status`, the
dashboard, the heartbeat, herdr lane naming — can name the tasks of a live
run without a manifest file to read. Deliberately shape only: task bodies
stay in memory, because a cached local copy of the spec is exactly what
docs/epic-schema.md rejects.

### `scripts/auto.mjs`: `claimedPaths = [],`

The paths this epic's tickets name, from `epicModifiedPaths` at validate
time. Written to state so a concurrently-starting epic can find them — see
`liveEpics` in scripts/worktree.mjs. Never read by this run.

### `scripts/auto.mjs`: `acceptForce = false,`

`--force` beside `--accept`: accept without a closeout review at the
branch head. Typed by a person, like `accept` itself.

### `scripts/auto.mjs`: `acceptDelegated = false,`

`--delegated` beside `--accept` (#188): the delegate's acceptance, taken
only for a gate delegated at launch and only when every merge guardrail
passes. Refused with `--force`: no flag skips a guardrail on this path.

### `scripts/auto.mjs`: `delegations = [],`

`--delegate=<id> --delegate-condition=…` from the launch, as
`[{ id, condition, evidence }]`, and `--waive-user-facing=<reason>`.
Persisted additively into state, like `customInstructions`.

### `scripts/auto.mjs`: `mergeGuards = null,`

Test seam: the guardrail evaluator. Null means scripts/merge-guards.mjs's.

### `scripts/auto.mjs`: `autoRestarted = false,`

True on a process `afk epic` re-launched after a fatal (#146,
scripts/restart.mjs). Only decides whether this run keeps the restart
record it inherits; the restart itself is decided outside `runAuto`.

### `scripts/auto.mjs`: `forecast = null,`

The stop forecast `afk epic` built with the epic's `stops:` answers, which
the DAG does not carry. Only the launch row reads it.

### `scripts/auto.mjs`: `redoClose = false,`

`afk close --redo` (#213): re-run the closeout verifier and the fix pass
with its gate at the head of an already-closed epic, keeping the earlier
records in `close.redos`. Refused by `redoCloseRefusal`.

### `scripts/auto.mjs`: `gateHolder = undefined,`

Test seam for `redoCloseRefusal`: the gate-lock holder. Undefined reads it.

### `scripts/auto.mjs`: `fixAgent = null,`

The fix pass's agent, injected for the same reason `verify` is: a self-test
that closes an epic must be able to produce the fixer's COMMIT — the thing
the gate below it is about — without an agent call. Null means the real one.

### `scripts/auto.mjs`: `dagPath = null,`

The path the DAG was read from, when there was one. Only the supervisor's
`run` action needs it (`afk run --task=… --dag=…`); `afk epic` hands the
DAG over in memory and passes nothing, which correctly makes that one
proposal unrenderable rather than wrong.

### `scripts/auto.mjs`: `freeDisk = freeDiskBytes,`

Test seams for #144: the free-space probe the disk preflight reads, and the
builder and integrator, so a test can make either throw ENOSPC the way a
full disk does mid-record-write without filling a disk.

### `scripts/auto.mjs`: `hostLoad = undefined,`

Test seams for #223: the 1-minute load a baseline waits under the
threshold for, and how often it reads it. Undefined means the real ones.

### `scripts/auto.mjs`: `herdrStatus = null,`

Test seam for #180: `herdr status server`, which a test cannot stand up.
Null means the real one (see `hostProbes`).

### `scripts/auto.mjs`: `infisicalProbe = null,`

Test seam for #210: the Infisical session probe. Null means the real one
(`probeInfisicalSession`), which runs only when a check calls `infisical run`.

### `scripts/auto.mjs`: `baselineGate = null,`

Test seam for #279: replaces the whole baseline gate, so a test can make it
throw. Null means the real one (`runBaselineGate`).

### `scripts/auto.mjs`: `preflightProbeOverrides = {},`

Test seam (#210): replaces the real infisical / agent-device probes.

### `scripts/auto.mjs`: `quotaProbe = () => checkCodexQuota(),`

Test seam (#292): the Codex quota read a Codex-routed dispatch waits on.

### `scripts/auto.mjs`: `jevKey = process.env.TYPESAFE_API_KEY,`

Test seams (#294): the tier router's key and transport, and the
two-provider quota read a `routine` lane chooses its provider from.

### `scripts/auto.mjs`: `supervisor = null,`

Test seams for the advisory supervisor. `supervisor` is the module (a
loader, so a missing or broken module is a null, not a crash) and `notify`
is the EXISTING desktop notifier, adapted to (title, message). Neither is
ever on the scheduler's critical path — see `observe` below.

### `scripts/auto.mjs`: `notify = (title, message, event = null, taskId = null) => notifyDesktop({`

The supervisor only asks to be heard when it set `wake`, so anything
reaching here is by definition worth a sound. `epic_ended` is the one that
is good news rather than a problem.

### `scripts/auto.mjs`: `` group: taskId ? `afk-lane-${taskId}` : event === "orchestrator_fatal" ? "afk-orchestrator-fatal" : "afk-supervisor", ``

The TICKET's group when the opinion is about a ticket, which is the same
group the lane's own banner used. A blocked lane says so, and 40s later
the supervisor finishes judging that same lane and wants to say it too —
both correct, both about #207, and the second one interrupts a human who
is already looking. One group makes them one event, and the repeat window
in lib.mjs drops the follow-up.

A fatal is never "the same thing" as a supervisor opinion: sharing its
group let a `gate_reached` banner from minutes earlier dedupe the one
notification that says the run is dead (#144).

### `scripts/auto.mjs`: `kind: event ?? "supervisor",`

The supervisor's own event name IS the policy key, so a supervisor
opinion about a blocked lane and the lane's own banner are one filter
decision. `wake` only says the supervisor wants to be heard; NOTIFY_ONLY
in lib.mjs decides whether that reaches the desktop.

### `scripts/auto.mjs`: `{ const refusal = herdrRefusal({ runtime, config });`

--runtime=herdr runs builders as interactive agents in herdr panes. Resolved
once here and carried on the IN-MEMORY config. Nothing writes .afk-setup/config.yaml
back, so a per-run flag still cannot be persisted into the committed file —
which is the property the old `process.env.AFK_RUNTIME` channel existed for.

It must NOT be process.env: the runner spawns the project's own checks as
child processes, and an exported variable reaches every one of them. This
repo's baseline check is its own selftest, whose happy-path test calls
runBuilder — under an inherited AFK_RUNTIME=herdr it took the herdr path and
failed, so `afk epic --runtime=herdr` could never get past its own baseline.
docs/findings.md 3.4 carried that as an unreproducible flake; it was this,
and it was deterministic all along.
The backstop for `afk auto` invoked directly. `cliEpic` refuses this before
the plan review, which is the moment that matters; this one catches the
operator who skipped that command, and it still lands before any lane is
dispatched.

### `scripts/auto.mjs`: `const sayModelSwitch = (label, check) => {`

One line per role run whose later replies came from a model other than the
one its session started on. The builder logs its own (scripts/worker.mjs); every other
role's record comes back here. scripts/model-check.mjs.

### `scripts/auto.mjs`: `const sayHooks = (taskId, hooks) => {`

A refusal is an error, so it keeps stderr — but it also ENDS a run, so it
has to survive in `agent-auto.log` too. Refusals used to be `console.error`
alone: one run died on a config-caused fatal printed to a stdout nobody was
capturing, left the log ending on a healthy scheduler line, and was started
again three hours later and died identically, because the durable record
held no cause to act on.
The project's `worktreeSetup.teardown`/`finish` hooks never decide a lane's
outcome; a non-zero exit is a log line and nothing else (#109).

### `scripts/auto.mjs`: `if (redoClose) {`

Retries after the first builder attempt. Read here, once, so a malformed
value refuses the run before a worktree exists rather than at the first
failure hours in — and read through `agentConfig` like every other
`agent.*` value, so the default lives in one place.

### `scripts/auto.mjs`: `{ const previous = loadState();`

A NEW epic in a directory whose last epic finished.

`.afk/state.json` describes one run, and the shape guard below compares the
graph in it against the graph being started. Across two different epics
that comparison is meaningless: every task of the old epic reads as
"removed" and every task of the new one as "added", so a finished epic
refused the next one with a message about a mid-run change that never
happened, and told the operator to delete the state file by hand. The id is
what distinguishes the two cases, and it is already in the file.

### `scripts/auto.mjs`: `const { target, moved } = archiveEpic({ root, epicId: previousEpic });`

Finished, so it is history rather than a conflict. MOVED, never
deleted: it holds the closeout, the verifier's recommendation, the fix
pass and the per-task record. One verb does all of it (scripts/archive.mjs)
so the automatic path and the one an operator types are the same path,
to the same place.

### `scripts/auto.mjs`: `const prunedRoleCwds = pruneRoleCwds(root);`

Task worktrees are retained on purpose (they may hold unverified work);
a read-only role's cwd never holds anything, so a crash mid-review must
not leave a detached worktree in `git worktree list` for good.

### `scripts/auto.mjs`: `{ const merged = reconcileWithDag(state, dag);`

The DAG says which tasks exist; state.json says what has happened to them.
Fold the first into the second before scheduling anything, or a task the
state file already knows about is treated as brand new.

### `scripts/auto.mjs`: `const shapeHash = graphShapeHash(dag);`

docs/epic-schema.md failure mode 4. The spec is never cached, so a restart
re-fetches and can legitimately see a different graph: a child issue closed,
unlinked, or a dependency rewritten mid-run. Refuse, and say what moved — a
silently orphaned lane is the outcome this exists to prevent. Shape only:
ids, edges and gates, so a retitled issue cannot halt a six-hour run.

A graph that only adds tasks is accepted (`addedTasksOnly`): no recorded lane
is touched, and the only other route, `afk reset all` and `afk archive`, rebuilt
passed tasks whose lanes were gone.

### `scripts/auto.mjs`: `let tiers;`

`routing.tiers` (#294), refused here, before anything has started: a
malformed list read as "the defaults" would route the epic to models
nobody chose.

### `scripts/auto.mjs`: `if (customInstructions && state.customInstructions && customInstructions !== state.customInstructions) {`

Epic-wide custom instructions are persisted, not re-supplied: a restart three
hours in must carry the same context the first lane got. A restart that
supplies a different string is a mid-run spec change, and is refused for the
same reason a changed graph is.

### `scripts/auto.mjs`: `{ const merged = mergeDelegations({`

Delegated acceptance (#188). Additive for the same reason as the
instructions: a restart may delegate another gate, never rewrite one.

### `scripts/auto.mjs`: `state.claimedPaths = claimedPaths.length ? claimedPaths : (state.claimedPaths ?? []);`

A restart keeps the paths the first run published rather than blanking them:
`afk auto` invoked directly supplies none, and an epic that silently stopped
claiming anything mid-run would go invisible to the epic starting beside it.

### `scripts/auto.mjs`: `state.epicBase = epicBase ?? "main";`

The base this run's closeout diffs against, for the commands that run later
without the launch flags: `afk review plan`, `afk close --redo` and
`afk finish --push`. Written on every start from what this start was given, so
it always names the base the run is using, never an earlier start's.

### `scripts/auto.mjs`: `const close = ensureEpicClose(state);`

The epic's lifecycle record. `??=` on purpose: a `.afk/state.json` written
by a runner from before this existed has no `epicClose` key, and gets the
default here without any other field being touched. Nothing else in the
state file changes shape, so a run started before this change continues
under a runner that has it (and one started after it continues under a
runner that does not, which simply ignores the extra key).

### `scripts/auto.mjs`: `const swept = new Set();`

Recover a completed task branch even if the orchestrator died after commit but
before state.json was updated. Never delete or reset an ahead branch blindly.
Passed lanes this sweep already looked at, so `retryPassedCleanup` below
does not run the same cleanup (and `finish` hook) a second time.

### `scripts/auto.mjs`: `const keptBranch = { branch, commits, sha: tip, baseSha: base };`

A tip with no verification note is a person's commit or an interrupted builder's, and
nothing tells the two apart. It used to be rebuilt from scratch, with its patch saved where
nobody read it. Continuing from a crashed builder's half-finished commit is the cheaper
error: the lane checks still stand between it and the run branch. A tip whose note says its
checks do not count is still rebuilt, so a reverted manifest edit is reported again.

### `scripts/auto.mjs`: `if (tip === state.tasks[id].keptBranch?.sha && FAILED_WITH_KEPT_BRANCH.has(state.tasks[id].lifecycle)) continue;`

A lane that already failed from this very tip stays failed until `afk reset`, as any
failed lane does. A new commit on top moves the tip and is picked up.

### `scripts/auto.mjs`: `if (tipIsNew) state.tasks[id].retryAt = null;`

A lane stopped by a far quota limit is `infra_failed` with `retryAt` at the reset, and the
scheduler waits for a `pending` task. Made `pending` with that time kept, a hand commit held
the run open for days. A new commit is a person asking for another try now, as `afk reset` is.
Fail direction: one early try into the limit, which stops the lane again. A tip the sweep has
already kept leaves the wait alone.

### `scripts/auto.mjs`: `if (worktreeGone && (verification || tip === state.tasks[id].commitSha)) continue;`

A branch whose worktree was deleted is kept too, or the next builder would reset it.
It is skipped instead, and left as it is, when it carries a lane note, verified or not, or
its tip is the task's recorded commit: that lane already ended and its outcome is in state.

### `scripts/auto.mjs`: `if (lifecycleOf(task, state) === "no-op") {`

A no-op ruling outranks the lane left behind (#40): a failed merge keeps its
branch, and requeuing or rebuilding it would undo `afk reset --no-op`. The lane
is kept, not removed, because its commits are not on the base branch and a plain
`afk reset <id>` takes the ruling back.

### `scripts/auto.mjs`: `{ const { retried, refused } = retryPassedCleanup({`

A passed task whose cleanup failed after its merge (#144). Never fatal, and
never blocks the run: a warning here is a leftover directory, not lost work.

### `scripts/auto.mjs`: `{ const queued = new Set([...(state.integrationQueue ?? []), state.activeIntegrator?.taskId].filter(Boolean));`

A lane parked `ready_to_integrate` off the queue by a disk-full
integration (#144). The sweep above re-queues it only while git still
lists its worktree, and freeing disk by deleting that directory (then any
`git worktree prune`) made it invisible: every restart then exited with the
lane "in flight" forever and its dependents never ran. Integration needs
the branch, not the worktree. The branch is trusted when its tip is the
commit state recorded as verified (`commitSha`, set only when the builder's
checks passed), or failing that when its verification note says so — the
sweep's own test. A branch that is gone or moved fails the task by name.

### `scripts/auto.mjs`: `const dirty = parseStatusPaths(run("git status --porcelain -z", { cwd: root }).stdout);`

The backstop for `afk auto` invoked directly. `cliEpic`'s hoisted preflight
is the path an operator normally takes and refuses first; this one says the
same thing, from the same source, for the one who skipped it.

### `scripts/auto.mjs`: `if (lockedPid !== process.pid && pidAlive(lockedPid)) {`

A lock holding this process's own pid is a dead run's: a rebooted machine hands out the same
pids again, and this process has not taken the lock yet. The recovery below runs whenever a
state was loaded from disk, for the same reason.

### `scripts/auto.mjs`: `const release = () => {`

Defined before the preflight block below, which calls it on failure.

Only this process's own lock (#146, #136). A process that died on a fatal
can linger ~15 minutes with its `exit` handler still armed; by the time it
exits, an auto-restart or a human may have taken the lock, and removing
theirs would let a third orchestrator start beside them. Fail direction:
a lock that cannot be read is left, and the next start removes it once its
pid is dead.

### `scripts/auto.mjs`: `const auth = authCommands();`

Preflight: verify `claude` is authenticated and every required secret is
present before spawning the first builder. A dead login fails every task in
under two seconds and used to trip the breaker as if two tickets were bad —
and, like the base-branch guard before it, that died in the background log.
This speaks to STDOUT and exits before any builder runs. The host probes
(#180) run in the same call; `afk preflight` runs the identical set.

### `scripts/auto.mjs`: `const gatesUseInfisical = usesInfisicalRun(config, dag);`

(#210) The Infisical session, probed only when a configured check runs
`infisical run`: before the first builder (in preflight), and again before
each baseline and integration gate, because a session can expire mid-run
and `infisical run` without one can sit on an interactive prompt.
A repo whose checks never call `infisical run` can still print the phrase
(afk-claude's own selftest does), so only then is it the login.

### `scripts/auto.mjs`: `const lanes = laneTasks(dag, state, explicitTaskId);`

Only tasks that will get a lane this run (#214): a passed or gated UI
ticket must not drive the screen on `--accept` or a relaunch.

### `scripts/auto.mjs`: `` say(`AUTO: ${preflightLine(blocker)}`); ``

The probe ran the backend THIS executable selected, so the remedy is
that backend's login and no other. `afk-codex` telling an operator to
run `claude auth login` sends them to fix a CLI the run never touched.

### `scripts/auto.mjs`: `const shouldRefreshAuth = async () => {`

An OAuth session lasts ~24h from login; a full-DAG run started late in that
window dies mid-run at the first builder. Offer a refresh at start, where a
human is present — never stall an unattended start (TTY-only, 20s default No).

### `scripts/auto.mjs`: `{ const verdict = diskVerdict({ root, config, freeDisk });`

Disk, before the baseline and before any lane (#144). Three epics died of
ENOSPC mid-run — in a retry's `npm ci`, and writing a verification record —
on a volume that was already short when the run started. Its own call site,
separate from the baseline gate, so the two stay independent.

### `scripts/auto.mjs`: `if (verdict.level === "refuse") {`

A refusal ENDS the run, so it goes through `refuse` (stderr and the log,
R7); a warning is a scheduler line like any other.

### `scripts/auto.mjs`: `state.orchestratorPid = null;`

The state write is exactly what a full disk breaks. Guarded, so the
refusal above stays the reason this run stopped and the lock still goes.

### `scripts/auto.mjs`: `const noDashboardRecord = (write) => {`

The machine-wide record the hub lists a no-dashboard run from (#279).
Fail direction: OPEN. A failed write is logged and the run carries on; the
record is a window on the run, like the dashboard it stands in for.

### `scripts/auto.mjs`: `try { recordStartedRoot(root); } catch (error) {`

The hub lists a run from its root; a run that exits before the first
check-in is found only through this record (#49). Fail direction: OPEN.

### `scripts/auto.mjs`: `const clearDashboardSkipped = () => {`

Every path that deletes `dashboardSkipped` takes the root off the record.

### `scripts/auto.mjs`: `const exitBeforeScheduler = () => {`

Every exit between the dashboard step and the scheduler's own `finally`
(#279): `afk start` reads either dashboard field as "the run is up". Each
step on its own, as in that `finally`, so a full disk neither replaces the
error that ended the run nor keeps the lock.

### `scripts/auto.mjs`: `const killLanes = () => {`

Killing the orchestrator does NOT kill its lanes: they hold their own
worktrees and herdr panes and keep burning tokens, and `state.activeWorkers`
is the only map of them — a lane whose pid was never recorded is findable
afterwards only by cwd (`lsof -a -p <pid> -d cwd`), never by argv. Shared
with the fatal handler below, which used to leave them all running.

### `scripts/auto.mjs`: `if (state.activeIntegrator) sayHooks(state.activeIntegrator.taskId, teardownWorktree({ worktree: root, setup: config.worktreeSetup }));`

The integrator's checks ran in the root checkout, not in its lane, so
whatever they booted there is torn down where it was created.

### `scripts/auto.mjs`: `export const runAuto = async (options) => {`

(#28) The wrapper is the one place that sees a throw from anywhere in the
run, including the preflight steps before the scheduler's own catch. It
records the fatal and rethrows; a stop already recorded is left alone.

### `scripts/auto.mjs`: `runStop.stopped(STOP_KINDS.signal, signal);`

Before `killLanes`, which can take long enough for an impatient second kill.

### `scripts/auto.mjs`: `const signalHandlers = [];`

Kept, so a fatal can take them off again (#146): see the catch below.

### `scripts/auto.mjs`: `` const log = error.logPath ? "" : ` Dashboard log: ${dashboardLogPath}.`; ``

The dashboard is a window on the run, not part of it: an epic that dies
here never reaches its baseline, for want of a page nobody is looking at.

### `scripts/auto.mjs`: `state.dashboardSkipped = { at: new Date().toISOString(), reason: error.message };`

`afk start` waits for a dashboard or for this: either means the run is up.

### `scripts/auto.mjs`: `{ const routed = await routeTasks({`

The tier router (#294): after the plan review, before the launch row and
the first lane. `tiers` was validated before anything started.

### `scripts/auto.mjs`: `try {`

From here to the scheduler's `try`, a throw (a gate that could not run, a
git call that failed) is not a scheduler fatal: it rethrows as before, after
the cleanup every planned exit does (#279).

### `scripts/auto.mjs`: `let deferralMemo = new Map();`

Which scope deferrals have already been logged, keyed by task id and
replaced wholesale each tick by `deferralAnnouncements`. A tick's-worth of
memory, held out here because the loop below is re-entered thousands of
times a run.

### `scripts/auto.mjs`: `if (!halted) {`

A halted run still integrates and drains what is already building — the
work is done and paid for. It just starts nothing new.

### `scripts/auto.mjs`: `const machineSlots = explicitTaskId ? Infinity : admission.machineSlots(Object.keys(planned.activeWorkers ?? {}).length);`

A task the operator named skips the machine cap: they are present.

### `scripts/auto.mjs`: `launchBatch(batch.picked.filter((task) => !activeBuilders.has(task.id)));`

After the builders start, so the log reads in the order it happened:
the lane a task lost to is named as running by the line above it.
Said once per deferral, not once per tick — the loop spins
continuously, and `deferralMemo` is what stops one idle lane from
filling the log with the same sentence. `deferralAnnouncements` owns
the decision; this owns the effect.
A task still waiting on its quota read already owns its dispatch.

### `scripts/auto.mjs`: `await supervisorChain;`

The salvage evidence is written by the supervisor's chain, which the
scheduler deliberately never awaits. Here it is safe and necessary:
no builder, no integrator, nothing queued — the run is over, so this
is not the critical path, and the wait (bounded by SUPERVISOR_WALL_MS
per observation) is the difference between reporting salvageable work
and halting on top of it. `supervisorChain` never rejects.

### `scripts/auto.mjs`: `close.lastHalt = { reason: halted, at: new Date().toISOString() };`

A halt ends this RUN, not the epic: the tasks it never reached are
still pending, and a rerun past the shared cause continues them. So
the epic record stays `open` and only remembers why the run stopped.

### `scripts/auto.mjs`: `await supervisorChain;`

A blocked lane is not terminal until its optional supervisor
judgment has had a chance to convert it to `no-op`. Recheck the
scheduler after the chain so a valid verdict can release the epic.

### `scripts/auto.mjs`: `if (!explicitTaskId) {`

An explicit single-task run sees one node of the graph, so it is not
entitled to an opinion about the epic. Only a full run closes one.

### `scripts/auto.mjs`: `const closeoutReport = reviewIsCurrent() ? null : await ensureCloseoutVerifier(outcome);`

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

### `scripts/auto.mjs`: `const delegated = outcome.awaiting.filter((id) => state.delegations?.[id]);`

Delegated gates (#188): after the review, the fix pass and its
gate, then every guardrail. All pass, the delegate accepts and
the epic closes in this same run; anything else parks as before.

### `scripts/auto.mjs`: `if (pr !== PR_OFF) prRefresh = prRefresh.then(() => refreshEpicPr(closeoutReport));`

The body has to say "waiting on you" while that is true, not
only once the epic finally closes.

### `scripts/auto.mjs`: `observe("onGateReached", {`

Lane L's `gate: after`. Same event, different value of the field
Lane I built for exactly this — the run has stopped and cannot
proceed without a person, which is what `gate_reached` means.
Mutually exclusive with the `before` firing above: a pending
human-gated task makes `epicOutcome` `in_progress`, never
`awaiting_acceptance`, so the two can never both fire in one pass.

### `scripts/auto.mjs`: `} else if (result.outcome === "launch_failed") {`

Parked like a full disk, but without `recordOutcome`: a merger that cannot start
says nothing about the tickets, and even the infra counter would stop new lanes.
FAIL DIRECTION: the lane waits for a restart rather than failing, because a failed
integration closes the epic as incomplete over work that is verified and intact.

### `scripts/auto.mjs`: `const parkedBy = (isCause) => dag.tasks`

A lane parked for a disk-full restart means this run is NOT done, and a
wrapper reading exit 0 would say it was.

### `scripts/auto.mjs`: `const message = firstLineOf(error);`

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

### `scripts/auto.mjs`: `try {`

\#144: a fatal used to be one line at the END of the log, and a watcher
reading `afk status` saw a quiet run with lanes `running`, for up to
2h13m. `orchestrator_fatal` is on the default NOTIFY_ONLY list.

### `scripts/auto.mjs`: `state.fatal = { at, message };`

Read by `afk status` and the dashboard; saved by the `finally` below.

### `scripts/auto.mjs`: `try {`

The mark `afk epic` restarts on (#146): a scheduler fatal, as opposed to
a refusal (which returns 1) or a throw before the scheduler started.

### `scripts/auto.mjs`: `if (state.activeIntegrator?.integrationBase)`

The same restore the signal handler does: a fatal mid-integration would
otherwise leave the base checkout parked on a half-merged tree, which is
the one state the next run cannot reason about.

### `scripts/auto.mjs`: `for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler);`

The lanes are stopped and the checkout restored, so the signal handlers
have nothing left to do, and armed they are a hazard (#146, #136): a
Ctrl-C while this process lingers would run them again and save this
stale in-memory state over whatever an auto-restart has since written.
Off, a signal takes its default action and ends the process; `afk epic`
installs its own while it hands over to a restart.

### `scripts/auto.mjs`: `try {`

Each step on its own: on a full disk `saveState` throws, and a throw here
would replace the error that ended the run (the cause a human needs) and
skip `release()`, leaving a lock the next start has to reason about.

### `scripts/auto.mjs`: `const finalOutcome = explicitTaskId ? null : epicOutcome(dag, state);`

The epic ended. Fired here — after the loop, after the `finally` has
written final state and released the lock — so it observes a run that is
finished and can race nothing. `close.verifier` is Lane L's closeout
review, joined here because the `epic_ended` evidence has a `verifier`
field and nothing else fills it: without it the 2am notification says
"epic finished" when what a human needs to hear is "epic finished, and the
closeout review has two must-fix findings". It is already in memory, so it
costs a projection and no work.

`tally.gated` carries the `gate: before` ids the run stopped on, the same
list `onGateReached` was given, and when the run was not halted and the
outcome is `in_progress` the reason says `waiting on human gate(s) <ids>`.
Without it `epicOutcome` reports those tasks only as "have not run yet",
and the supervisor read a gate stop as an epic that ended with no reason
recorded and woke a human for it (#111).

### `scripts/auto.mjs`: `if (dag.tasks.length) await observe("onEpicEnded", {`

A DAG with no tasks ended nothing. Judging it would cost a session to be
told so, and it is the shape the dashboard and --base tests run.

### `scripts/auto.mjs`: `await supervisorChain;`

Drain anything still on the chain — a lane that failed a second before the
epic ended must not lose its judgment to process exit. Every job on the
chain carries its own wall clock, so this is bounded and cannot hang.

### `scripts/auto.mjs`: `const leftover = stopProcessesUnder([worktreeRoot(root), isEpicCheckout(root) ? root : null]);`

The one place every stop converges — close, park, a halted breaker, nothing
runnable — after the supervisor chain has drained, so no in-flight
judgment is caught in its role checkout. A herdr lane's `claude` outlives
its lane and is tied to the run only by its cwd; leave it and it idles for
hours. The epic checkout counts only when `afk epic --worktree` made it:
the main checkout is where a human's own shells live.

### `scripts/auto.mjs`: `if (isMainModule(import.meta.url)) {`

The dev/test seam. `--dag=<path>` reads a JSON file of the DAG shape declared
in lib.mjs; Wave 2's `afk epic` imports runAuto directly with a DAG fetched
from GitHub and no file at all.

### `scripts/auto.mjs`: `process.exitCode = await runAuto({`

`process.exitCode`, never `process.exit()`: this process has just written a
run's worth of lines to a pipe, and exiting hard can truncate them.

### `scripts/auto.mjs`: `baseBranch: flag("base") || "main",`

Which branch tasks branch from and integrate into. The merge logic
already works against whatever HEAD is; only the pre-flight guard ever
pinned "main".

### `scripts/auto.mjs`: `accept: (flag("accept") ?? "").split(",").map((id) => id.trim()).filter(Boolean),`

The human's release of `gate: after` work: `--accept=211` or
`--accept=211,212`. Typed by a person, never derived from an agent.

### `scripts/auto.mjs`: `epicBase: flag("epic-base") || "main",`

The fixed point the closeout review is taken against. It is NOT
`--base`: `--base` is the branch lanes integrate into (the epic's feature
branch), and reviewing that branch against itself is an empty diff.

### `scripts/auto.mjs`: `dagPath,`

Only so the supervisor's `run` proposal renders a command a human can
paste. Nothing reads the file twice.

### `scripts/orchestrator-death.test.mjs`: `import { execFileSync, spawn, spawnSync } from "node:child_process";`

#144 (and #136): the orchestrator died silently on a mid-run throw, four
times on atlas-workspace epics, and nothing noticed for up to 2h13m.

  #841  TypeError in `ledgerDirty` on a failed spawn           (#136)
  #865  ENOSPC from a retry's bootstrap `npm ci`
  #874  ENOSPC writing `verification.json`
  #790  `git worktree remove` failing after the merge had passed

Each test below reproduces one of those shapes, or one of the three things
the issue asks for (a visible death, a disk check before launch, cleanup that
cannot kill a passed merge). `auto.mjs` is imported as a namespace so a
missing export fails its own test, not the whole file.

### `scripts/orchestrator-death.test.mjs`: `const fakeClaude = (() => {`

The auth preflight's `claude`: the only agent any test here would spawn,
and every builder and integrator below is stubbed or never reached.

### `scripts/orchestrator-death.test.mjs`: `const { base, repo } = makeRepo(t);`

Epic #790: `Cannot remove worktree …: Directory not empty` after all nine
post-merge checks passed. The throw killed the scheduler and left a merged
task with no `worktreeRemoved`. A `git` shim makes exactly that one
subcommand fail, with the directory still on disk.

### `scripts/orchestrator-death.test.mjs`: `assert.doesNotMatch(git(repo, "worktree", "list"), /task-7|\/7\b/);`

`git worktree prune` dropped the registration, so the branch could go too.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t);`

The state a failed cleanup leaves: merged, `passed`, and the lane still on
disk. The worktree-list sweep only sees lanes git still lists, so state is
the one record that can find the rest.

### `scripts/orchestrator-death.test.mjs`: `9: { lifecycle: "passed", branch: "afk/task-9", worktreeRemoved: true },`

Already clean, and a gate accepted by a human with no lane at all:
neither is touched.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, {`

A `worktreeSetup.link` naming a missing path throws from `prepareBuilder`,
inside the loop, after a healthy start — the same place #841's TypeError
came from. It is a config fault every lane shares, so it stays fatal.

### `scripts/orchestrator-death.test.mjs`: `const merged = mergeDashboardState({ tasks: [{ id: "401", dependsOn: [] }] }, state, [], () => false);`

The dashboard reads the same record.

### `scripts/orchestrator-death.test.mjs`: `const BASELINE_MARK = "echo BASELINE-RAN >> .afk/agent-auto.log";`

The baseline command writes into the same log the runner does, so the order
of the two lines is the order they happened in.

### `scripts/orchestrator-death.test.mjs`: `test("ENOSPC in a lane's bootstrap fails that task as infra, and the run ends normally", async (t) => {`

---------------------------------------------------------------------------
ENOSPC is the lane's failure, not the process's
---------------------------------------------------------------------------

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, {`

Epic #865: `npm ci` in `worktreeSetup.run` hit ENOSPC and the throw came up
through `bootstrapWorktree` into `runAuto`, killing the run for 2h13m.

### `scripts/orchestrator-death.test.mjs`: `writeFileSync(`

A committed script, so the command line itself says nothing about a disk
and the log line has to come from its stderr, as `npm ci`'s does.

### `scripts/orchestrator-death.test.mjs`: `assert.match(log, /2 lanes never reached the API/);`

`infra_failed` is rebuildable, so the lane gets one more go; the second
full disk trips the harness breaker and the run stops on its own terms.

### `scripts/orchestrator-death.test.mjs`: `assert.equal(readFileSync(join(base, "lanes", "teardown.log"), "utf8").trim().split("\n").length, 2);`

Two attempts (the second trips the harness breaker), one teardown each.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

Epic #874: ENOSPC writing `verification.json.*.tmp` in `runIntegration`.
It used to become `integration_failed`, retried at once on the same full
disk and charged to the ticket; the builder path already called it infra.

### `scripts/orchestrator-death.test.mjs`: `integrate: async ({ root, branch, onPid }) => {`

Merges for real, then dies writing its record — the #874 order.

### `scripts/orchestrator-death.test.mjs`: `assert.equal(state.tasks[401].lifecycle, "ready_to_integrate", log);`

Kept, not rebuilt: `infra_failed` would reset the committed lane to base.

### `scripts/orchestrator-death.test.mjs`: `assert.notEqual(spawnSync("git", ["merge-base", "--is-ancestor", laneSha, "HEAD"], { cwd: repo }).status, 0);`

The half-landed merge was rolled back: main never took the lane's commit.
(HEAD itself moved: the runner commits its own status table.)

### `scripts/orchestrator-death.test.mjs`: `test("run() turns a spawn failure into a failed result instead of stdout: null", () => {`

---------------------------------------------------------------------------
#136: a spawn that fails outright is a failed command, not a TypeError
---------------------------------------------------------------------------

### `scripts/orchestrator-death.test.mjs`: `const result = run("true", { cwd: join(tmpdir(), "afk-136-no-such-dir") });`

Epic #841: `ledgerDirty` read `.stdout.trim()` of a spawn that never
happened (EAGAIN under process pressure) and the TypeError ended the run.
A missing cwd fails the spawn the same way, deterministically.

### `scripts/orchestrator-death.test.mjs`: `const running = (pid) => {`

---------------------------------------------------------------------------
PR #148 review pass
---------------------------------------------------------------------------

### `scripts/orchestrator-death.test.mjs`: `const running = (pid) => {`

Running, as opposed to a zombie still answering signal 0.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

`saveState` inside `onPid` can throw ENOSPC while the detached agent runs
on. Clearing the pid and rebuilding put two agents in one worktree.

### `scripts/orchestrator-death.test.mjs`: `const breakStateWrites = (repo) => {`

Replace state.json with a non-empty directory, so the next `saveState`'s
rename fails — the shape of a state write on a full disk.

### `scripts/orchestrator-death.test.mjs`: `const ahead = join(worktreeRoot(repo), "11");`

Ahead of main, with an uncommitted file an rm -rf would take.

### `scripts/orchestrator-death.test.mjs`: `const swept = join(worktreeRoot(repo), "12");`

Handled by the sweep this start.

### `scripts/orchestrator-death.test.mjs`: `const gone = join(worktreeRoot(repo), "13");`

Its branch already deleted by an earlier pass; only the directory is left.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

The call site, not just the function: removing it must fail a test.

### `scripts/orchestrator-death.test.mjs`: `const strandDag = () => dagOf(`

---------------------------------------------------------------------------
PR #148 second review pass
---------------------------------------------------------------------------

### `scripts/orchestrator-death.test.mjs`: `const strandDag = () => dagOf(`

401 → 402, plus a gated task so neither run reaches the epic close.

### `scripts/orchestrator-death.test.mjs`: `const mergeFor = async ({ root, branch, onPid }) => {`

A real `--no-ff` merge, returned as the passing integration it is.

### `scripts/orchestrator-death.test.mjs`: `const parkThenDeleteLane = async (repo) => {`

Run 1: 401 builds, then its integration hits a full disk. The operator frees space by deleting the lane.

### `scripts/orchestrator-death.test.mjs`: `const brokenShowRef = (t, base) => {`

A `git` that fails `show-ref` the way a spawn or repository error does: not exit 1.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

pid 1 is always alive and never ours to signal: the EPERM shape, safely.

### `scripts/restart.mjs`: `import { spawn } from "node:child_process";`

Opt-in auto-restart after an orchestrator fatal (#146).

Four epics in #144 died on a mid-run throw and every one resumed cleanly the
moment someone typed `afk epic <n>` again. `autoRestart: N` in
`.afk-setup/config.yaml` types it for them, at most N times per launch.

A restart is a NEW PROCESS running the same argv, never a second `runAuto` in
this one: `runAuto` installs signal and exit handlers on every call, so a
second call would stack a second set and the first set's `process.exit(130)`
would still fire (#146, "Where it has to live").

The old process is the hazard, not the new one (#136). After a fatal it has
already released its lock, but it can stay alive ~15 minutes, held open by
the dashboard child and herdr output. So the two never overlap: `runAuto`
takes its signal handlers off on a fatal, the old process spawns its
successor and exits within `EXIT_GRACE_MS` (`exitAfterFatal`), and the
successor waits for the old pid to be gone before it does anything at all
(`awaitPredecessor`).

### `scripts/restart.mjs`: `export const ATTEMPT_ENV = "AFK_RESTART_ATTEMPT";`

Set on a restarted process, and only on it: the attempt number (1-based), the
pid it replaces, and the directory its `.afk/` lives in (the epic worktree
under `--worktree`). `takeRestartEnv` removes all three before anything else
runs, so no check, builder or hook the restarted run spawns inherits them.

### `scripts/restart.mjs`: `export const EXIT_GRACE_MS = 2_000;`

How long a process that died on a fatal has left before it exits.

### `scripts/restart.mjs`: `export const PREDECESSOR_WAIT_MS = 60_000;`

How long a restart waits for the process it replaces to exit.

### `scripts/restart.mjs`: `export const restartBudget = (config) => {`

`autoRestart` from config: absent is 0 (off). Anything that is not a
non-negative integer throws, so `afk epic` refuses before it creates
anything — a typo must not silently switch the guard off, or on.

### `scripts/restart.mjs`: `export const normalizeFatal = (message) =>`

A fatal's message with everything that differs between two runs of the same
failure taken out, so "the same wall" compares equal: absolute and `~/`
paths, UUIDs, hex of seven characters or more with a digit in it (a commit
sha, a sha256), and then every run of digits —
timestamps, pids, ports, durations, positions, attempt numbers, temp-file
suffixes, task ids. What is left is the wording, error codes and config keys.

Deliberately coarse. Two faults that differ only in a number (task 401 vs
task 402) compare EQUAL, which stops the chain one restart early; the other
way round, a volatile number the list missed would let a repeating wall burn
the whole budget. Stopping early costs a relaunch by hand, which is the
direction this guard fails in.

### `scripts/restart.mjs`: `export const restartDecision = ({ budget, attempt, fatal, previous }) => {`

Whether to restart after `fatal`, as `{ restart: true }` or
`{ restart: false, reason }`. `attempt` is how many restarts this launch has
already made; `previous` is the fatal that caused the last one.

### `scripts/restart.mjs`: `export const restartLines = (state) => {`

What `afk status` says about restarts. While a fatal is on record, the
count; once a restarted run has got past its baseline (the fatal is
cleared), when it happened — "restarted after fatal (1 of 2)" with no fatal
under it read as a run still dead.

### `scripts/restart.mjs`: `export const recordStop = (root, reason, { notifyFatal = false, state = null, restart = undefined } = {}) => {`

Record why the restart chain stopped: `state.restart.stopped`, a log line,
and, when `notifyFatal`, the `orchestrator_fatal` notification — for a stop
nothing else has announced (a restarted run that refused to start).
Never throws; returns whether the record reached state.

### `scripts/restart.mjs`: `current.restart = { ...((restart === undefined ? current.restart : restart) ?? {}), stopped: { at, reason } };`

`restart`, when given, replaces the record first: a restart that never
ran must not be counted as one.

### `scripts/restart.mjs`: `export const restartAfterFatal = ({ root, config, fatal, attempt = 0, env = process.env, spawnChild = spawn }) => {`

Called by `afk epic` when `runAuto` threw a scheduler fatal (`error.fatal`).
Decides, records the decision in `.afk/state.json`, and on a restart spawns
the same argv detached. Returns the successor, or null.

The successor's stdin is closed and its stdout and stderr go to
`.afk/restart-<k>.log`, never to this process's: this process is about to
exit, and a pipe or terminal whose reader goes with it would kill the
successor with EPIPE or EIO on its first write, before it could log a line.

Fail direction: closed. Anything that makes the restart unsafe to reason
about — the lock still present, state unreadable or unwritable (a full disk
fails here) — is logged and the run stays stopped. The fatal has already
notified; one run too few is a relaunch by hand, one too many is two
orchestrators on one checkout.

### `scripts/restart.mjs`: `const stop = !decision.restart`

`runAuto`'s `finally` releases the lock before the throw reaches here, so
a lock that is still present belongs to something else.

### `scripts/restart.mjs`: `let child = null;`

From here until this process exits, a human's SIGINT/SIGTERM/SIGHUP means
"stop", and the successor runs in its own process group where a terminal's
Ctrl-C cannot reach it. So the signal is passed on, and the stop recorded.
Armed before anything is written or spawned: `runAuto` took its own
handlers off on the fatal, and the restart line below is the cue a human
(or a test) acts on.

### `scripts/restart.mjs`: `const before = state.restart;`

What the record goes back to if the successor never runs.

### `scripts/restart.mjs`: `let output;`

Fresh per restart: `a` would append a later launch's restart to an
earlier one's under the same name. Archived with the epic (archive.mjs).

### `scripts/restart.mjs`: `if (!child.pid) {`

A spawn that fails asynchronously (ENOENT, EAGAIN) returns a child with no
pid and reports on `error` a tick later. There is no pid to log.

### `scripts/restart.mjs`: `export const exitAfterFatal = () => {`

After any scheduler fatal, restart or not: exit within `EXIT_GRACE_MS`.

`process.exit()` here breaks the rule in epic.mjs and auto.mjs
(`process.exitCode`, never `process.exit()`, so a pipe is not truncated),
deliberately. Without it the process lingers ~15 minutes after a fatal (#136),
held open by the dashboard child and herdr output. What the rule protects is
safe by now: `agent-auto.log` is written with `appendFileSync`, so it is
complete, and a successor's output goes to a file, not this process's pipe.
The timer is unref'd, so a process with nothing holding it exits sooner.

### `scripts/restart.mjs`: `export const takeRestartEnv = (env = process.env) => {`

The restart context this process was started with, or null for a start a
human typed — and the variables removed from `env`, so nothing this run
spawns inherits them. A check that runs the runner's own tests would
otherwise run them as "a restarted run".

### `scripts/restart.mjs`: `export const awaitPredecessor = async ({ pid, waitMs = PREDECESSOR_WAIT_MS }) => {`

On a restarted process, wait for the one it replaces to exit before doing
anything. Resolves null when it is gone, or a refusal message when it is
still alive after `waitMs`. Fail direction: closed — a successor that starts
beside a live predecessor can race it for state.json and the checkout.

### `scripts/restart.test.mjs`: `import { spawn, spawnSync } from "node:child_process";`

#146: opt-in auto-restart after an orchestrator fatal, through the real `afk epic` CLI and real processes.

The fault is injected by a preload (`--import`) that makes `fs.symlinkSync` throw. The runner's only call to it is `worktreeSetup.link` inside `prepareBuilder`, so the throw lands in the scheduler loop — the place #841's TypeError came from — after plan review, preflight, dashboard and baseline have all passed. The preload is an exec argument, so a restart only faults again if it really re-ran the same argv.

Nothing touches the network or a model, and nothing reaches the desktop: `gh`, `claude` and `terminal-notifier` are scripts on PATH that log what they were asked, and lanes live in a temp directory.

### `scripts/restart.test.mjs`: `const FAKE_CLAUDE = '#!/usr/bin/env node`

Every agent this run reaches is a reader (auth probe, plan reviewer), and a clean report satisfies all of them. No builder starts: the fault fires first. It is also a child the run spawns, so it reports any restart variable it inherited (#146: they must not leak into checks, builders or hooks).

### `scripts/restart.test.mjs`: `const FAULT = 'import fs from "node:fs";`

`distinct`: each process throws a differently worded message. `same`: every process throws the same fault, worded with its own pid and time, which is what the comparison has to see through. `FAULT_HOLD` keeps the event loop busy after the throw, the way the dashboard child and herdr output held #136's process open for ~15 minutes.

### `scripts/restart.test.mjs`: `writeFileSync(join(repo, ".gitignore"), ".afk/\nnode_modules/\n");`

Ignored, so it exists only in this checkout and every lane has to link it.

### `scripts/restart.test.mjs`: `t.after(() => {`

Whatever a red run left alive: every process that faulted, every successor the log names, and anything the test itself started.

### `scripts/restart.test.mjs`: `const launch = async (fx, mode, { env = {}, onOutput = () => {} } = {}) => {`

`afk epic` with the fault preloaded. Resolves when the launched process has exited; `onOutput` sees its stdout and stderr as they arrive.

### `scripts/restart.test.mjs`: `const chainEnd = (fx, ms = 90_000) =>`

The chain is over: a stop is on record and every process that faulted is gone.

### `scripts/restart.test.mjs`: `mkdirSync(join(fx.repo, ".afk"), { recursive: true });`

A leftover from an earlier launch: each restart's file starts fresh.

### `scripts/restart.test.mjs`: `assert.equal(state.customInstructions, "keep it small");`

Custom instructions carried over: the same argv, and the state guard that refuses a different string never fired.

### `scripts/restart.test.mjs`: `assert.match(readFileSync(join(fx.repo, ".afk", "restart-1.log"), "utf8"), /injected fault bravo/);`

Each successor wrote to its own file, not to the parent's pipe.

### `scripts/restart.test.mjs`: `const fx = fixture(t, { autoRestart: 1 });`

A check that runs this runner's own suite (this repo's does) saw AFK_RESTART_ATTEMPT and ran restart.test.mjs as "a restarted run".

### `scripts/restart.test.mjs`: `assert.notEqual(state.restart.last.message, state.fatal.message);`

The two messages differ as written (pid, time) and equal once normalised.

### `scripts/restart.test.mjs`: `const fx = fixture(t, { autoRestart: 2 });`

Inherited stdio died with EPIPE on the successor's first write once the reader went away, before it could log anything.

### `scripts/restart.test.mjs`: `const { signal, code } = await launch(fx, "distinct", {`

FAULT_HOLD keeps the predecessor alive for EXIT_GRACE_MS after the restart line. Without it the process exits ~0.5ms after writing the line, and the SIGINT races that exit: it lands after the handlers are gone, so the successor is never told to stop.

### `scripts/restart.test.mjs`: `await new Promise((done) => setTimeout(done, 3_000));`

Time for a successor that survived to fault, so a red run shows it.

### `scripts/restart.test.mjs`: `const fx = fixture(t, {});`

#136: after the fatal, the process lived ~15 minutes, held open by the dashboard child and herdr output. With no restart to hand over to, it still has to go.

### `scripts/restart.test.mjs`: `const restartWith = async (fx, spawnChild) => {`

`restartAfterFatal` arms signal handlers, so it runs in a child of its own rather than in this test process.

### `scripts/restart.test.mjs`: `const seedRestarted = (fx) => {`

The state a restart's predecessor left: a fatal, and the record of restart 1.

### `scripts/restart.test.mjs`: `const fx = fixture(t, {});`

#136: the process that died on a fatal lingered ~15 minutes, and its `process.on("exit", release)` was still armed when it finally went. By then the lock is a restart's, and removing it lets a third one start.

### `scripts/restart.test.mjs`: `const SAME_WALL = [`

Each pair is one failure hit twice: it must compare equal.

### `scripts/restart.test.mjs`: `const DIFFERENT_WALL = [`

Different failures: they must not.
