# 0005: Builder lanes and the lane worker

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/auto.mjs`: `const launchBuilder = (task, startGate = null, dispatchFallback = null, resolved = null, resuming = false) => {`

`dispatchFallback` is why THIS dispatch may not use Codex (a failed quota
read). It decides this one lane only: the stored assignment is untouched,
so the task's next dispatch, and every other Codex lane, reads again.
`resolved` is a tiered task's concrete assignment for this dispatch
(`tierDispatch`); without it the stored assignment is used as it stands.

### `scripts/auto.mjs`: `const baseSha =`

A merger may temporarily move HEAD or leave a conflict index while it works.
Builders scheduled concurrently use the last known-good main snapshot, never
a half-integrated commit. Once integration passes, newly unblocked work uses
the new main tip on the next scheduler turn.

### `scripts/auto.mjs`: `if (!isDiskFull(error)) throw error;`

Only a full disk is the lane's problem (#144, epic #865). Any other
bootstrap throw — a `worktreeSetup.link` naming a missing path — is a
config fault every lane shares, and stays fatal and loud.

### `scripts/auto.mjs`: `taskRuntime.builderDispatchAttempt = (taskRuntime.builderDispatchAttempt ?? 0) + 1;`

A rate-limit retry reuses the attempt number; the dispatch number tells
its `builderRuns` entry apart from the earlier one's.

### `scripts/auto.mjs`: `const asked = roleAgent(roleFor("implementer"), config, route?.backend);`

What this attempt asked for. `finishBuilder` overwrites the model with
what the lane's own record says it ran on (`verification.agent`).

### `scripts/auto.mjs`: `timedOut: false,`

Each attempt starts without a deadline verdict; finishBuilder sets it
only if THIS attempt is killed by the clock after real work (#73).

### `scripts/auto.mjs`: `...(route ? {`

Absent (no assignment), the lane builds exactly as before routing.

### `scripts/auto.mjs`: `ledgerNotes: ledgerFor(task.id),`

Read at launch, not at run start: a lane that finishes at minute 10 and
records a finding must reach a lane that starts at minute 11. Reading
once into a closure would silently make the ledger useless for exactly
the case it exists for.

### `scripts/auto.mjs`: `priorAttempts: priorAttemptsFor({`

Why the previous attempts on this ticket died. Read here rather than
inside the worker because the run directories are per attempt and this
is the only place that knows which attempt is starting. Null on attempt
1, and null when every prior attempt never reached the API.

### `scripts/auto.mjs`: `say,`

Without this the worker's `NEEDS A HUMAN` line defaults to `console.log`
and reaches stdout only, never `.afk/agent-auto.log` — and a diagnosis
only one surface can see is not a diagnosis (AGENTS.md #7, #8).

### `scripts/auto.mjs`: `(error) => {`

ENOSPC writing the lane's own records (`verification.json`) rejects
the builder; it becomes this lane's failure, not the run's (#144).

### `scripts/auto.mjs`: `const probingTasks = new Set();`

Tasks waiting on their Codex quota read. Each holds its builder slot and
its scope claim for the whole wait (#292, defect 1): the scheduler's view
counts it as an active worker and not as runnable, so `maxParallel` and
scope exclusion hold exactly as if its lane had already started.

### `scripts/auto.mjs`: `const escalation = (taskRuntime) => (taskRuntime?.builderAttempt ?? 0) >= 1`

A routine task's builder retry runs on `critical`, never the other way.

### `scripts/auto.mjs`: `const prepareRoutine = (task, startGate) => {`

A `routine` lane reads both providers' quota and takes the one with more
left. It holds its slot and scope claim while it reads, exactly as a
Codex lane does (`probingTasks`).

### `scripts/auto.mjs`: `let resolved = null;`

A tier, from a hand-written assignment or the task's `tier:` in the epic,
names no backend; it becomes one here, at the moment the lane starts, from
the fixed table in scripts/tiers.mjs.

### `scripts/auto.mjs`: `const allowed = quota?.allowed === true;`

FAIL DIRECTION: a failed, timed-out or malformed read sends THIS lane to
Claude Opus and nothing else (#292, defect 2). It is a missing reading,
not a verdict on Codex, so the next Codex lane reads again.

### `scripts/auto.mjs`: `const launchBatch = (tasks) => {`

Several lanes starting together: launch the first, and hold the rest until
its first API response so they read the shared prompt prefix from cache
(worker.mjs `staggerGate`, bounded, never waits on a dead lane).
Claude only: `laneResponded` reads Claude's `"type":"assistant"` event, so
a Codex batch would always sit out the full cap for a cache it never reads.

### `scripts/auto.mjs`: `const leaderOnClaude = !probingTasks.has(leader.id)`

A leader still waiting on its quota read has not started anything yet.

### `scripts/auto.mjs`: `for (const task of followers)`

A Codex follower never reads Claude's prompt cache, so it does not wait.
A routine follower decides its provider after its quota read, and drops
the gate there if it lands on Codex.

### `scripts/auto.mjs`: `const ledgerFor = (taskId) => {`

The ledger's read path. Never fatal: a corrupt or unreadable ledger costs
the lane its cross-lane context, which is strictly less bad than refusing to
start the lane at all over a log file.

### `scripts/auto.mjs`: `let infisicalHalt = false;`

(#210) Set when the Infisical session is gone: no integration starts, and
the queued lanes stay `ready_to_integrate` for the rerun after a login.

### `scripts/auto.mjs`: `const recordOutcome = (taskId, terminal, durationMs, facts = {}) => {`

Returns "infra" when the breaker trips on a cluster of near-instant uniform
failures, "tasks" when it trips on a genuine run of bad tickets, and null
otherwise. The caller marks the ticket accordingly — an infra verdict leaves
it unmarked so a good ticket is never poisoned by a dead login.

### `scripts/auto.mjs`: `if (facts.neverReachedApi) infraFailures += 1;`

A lane that never reached the API failed the HARNESS, not its ticket —
which is why `infra_failed` leaves the ticket unmarked and a clean retry
usually passes. Charging it to the TICKET streak halted a real epic that
had exactly one terminal failure. So it goes on its OWN counter, which has
its own threshold: every terminal failure still advances one of the two,
which is what stops a dead harness burning every remaining lane.

### `scripts/auto.mjs`: `const stopRecordedAgent = (lanes, label) => {`

Stop the agent a recorded lane (or integrator) still has running, before
its record is cleared. Throws when it will not stop; see the callers.

### `scripts/auto.mjs`: `if (ALREADY_EXITED.test(fate.fate)) {`

ESRCH: it had already exited, which is the outcome wanted.

### `scripts/auto.mjs`: `if (fate.fate === "still running after SIGTERM" || (fate.fate.startsWith("signal failed") && processAlive(fate.pid)))`

A signal that failed any other way (EPERM) proves nothing about the
process, so liveness is asked directly, and alive is fatal.

### `scripts/auto.mjs`: `const failLaneOnFullDisk = (taskId, error, where) => {`

A full disk is infra, not the ticket (#144). The lane is left
`infra_failed` — unmarked, like a dead login — and counted on the harness
streak, so a disk that stays full halts new work after two lanes and drains
the rest, where it used to kill the orchestrator on the first. Fail
direction: the lane, never the process.

### `scripts/auto.mjs`: `` stopRecordedAgent({ activeWorkers: { [taskId]: state.activeWorkers[taskId] } }, `builder ${taskId}`); ``

The builder's promise rejecting does not mean its agent exited: a
`saveState` inside `onPid` can throw ENOSPC while the detached agent
runs on. Clearing the pid without stopping it, then rebuilding the task,
put two agents in one worktree with the first untracked. So the recorded
pid is stopped the way a fatal stops it, and one that will not stop is
fatal. Fail direction: closed. An orphan writing into a lane the runner
is about to reset is worse than ending the run.

### `scripts/auto.mjs`: `const saveAttempt = (taskId, result) => {`

An 89-minute build was reset away because one unrelated design test timed out
(#23, #24). Saved under `refs/afk/attempts/`, not on `afk/task-<id>`: a tip on the
task branch is what the restart sweep and the merger read, and the runner never
puts unverified work there itself. The dispatch number is in the ref because a rate-limit retry
and `afk reset` both reuse the attempt number. The commit's short sha is in it because a run
started over, here or on another machine, counts from 1 again and would overwrite the first save.
Fail direction: closed. When the save fails the worktree is not reset.

### `scripts/auto.mjs`: `const pushProblem = pr === PR_EACH && !secretScan ? pushSavedAttempt({ root, saved: dispatched.saved }) : null;`

Pushed only under `pr: each`, the one mode that pushes the epic branch during a run. It is pushed
before the worktree is reset, because the machine can go at any moment after that. The push skips the
pre-push hook, as the per-ticket push does: the hook checks code that is about to be shared, and
this commit is known to be red. Fail direction: open. The work is already saved here, and a
run must not stop because origin did not answer.

### `scripts/auto.mjs`: `const secretScan = unpassedSecretScan(verification?.checks, dispatched.unpassedSecretScan);`

Work that failed the project's secret scan is saved here and not pushed: origin may be public, and a
pushed secret stays readable after the ref is deleted (#136). A retry starts from that work, so its
own save is held back too until the same scan passes, even when it stops before the scan. The fact is
kept on the dispatch as well as the save, so a save that failed on a full disk and is tried again
later still knows it. The post-merge gate records it too: a scan listed only in `baselineChecks` or
`integrationChecks` never runs in the lane, and a lane that failed there is saved only when it is
rebuilt, with no result left to read. (After `afk reset` a lane whose tip still has its verification
note is integrated again; one with a commit on top is rebuilt.) A builder that continues from a kept branch, or
resumes its session on the kept worktree, inherits the hold from the dispatch before it, since it works on top of the held work. Fail direction: closed. A save wrongly
held back costs a rebuild if the machine is lost; a secret wrongly pushed cannot be taken back.

### `scripts/secret-scan.mjs`: `const NAMES_A_SCAN = [SCANNER, SCAN_THEN_SECRET, SECRET_THEN_SCAN];`

The runner has no secret scan of its own, so it knows the project's by the check's command: a known
scanner, or a name that puts "secret" beside scan, check, lint and the like. For a scan wrapped in a
wider script it reads the finding a scanner prints, never its all-clear, so a wider check that failed
on something else is still pushed. A scan with neither is not recognised and its save is pushed.

### `scripts/worktree.mjs`: `const RETRY_STARTS_HERE = 'Afk-Retry: starts-here';`

The commit message says whether a retry may start from the save, because the state that knows it
dies with the machine. It holds no check output: origin may be public. So a taken-over retry
is told that a check failed and to run them all to find which.

### `scripts/worktree.mjs`: `export const dropSavedAttempts = ({ root, epicId, ids, exec = run }) => {`

`afk finish` passes only the tickets that passed. A failed ticket's saved work may be the only copy.
Origin is listed rather than trusted to match this clone, since another machine may have pushed some.

### `scripts/auto.mjs`: `if (thisRun?.saved && isFinishedWorkWithAFailedCheck(result)) taskRuntime.retryFrom = thisRun.saved;`

Only a failed check starts the retry from the saved work. A rate-limited retry
leaves an earlier `retryFrom` in place, because it is the same retry again. The
retry keeps the attempt's own `baseSha`, so there is nothing to conflict with;
the merger meets the newer base, as it would have if the attempt had passed.

An attempt with a reverted protected edit retries from a clean tree. Its ignored
`node_modules` can still hold a package whose manifest line was reverted, so a
retry from its tree could go green without repeating the edit that blocks it.

### `scripts/auto.mjs`: `else if (taskRuntime.keptBranch) taskRuntime.retryFrom = taskRuntime.keptBranch;`

A retry that would start clean (a deadline, a reverted protected edit) starts from the
kept branch instead when the task began from one. A clean tree would drop the commit
the restart promised to keep, one failed attempt later.

### `scripts/auto.mjs`: `const returnBranchToKeptTip = (taskId) => {`

The worker takes the kept commits off the branch to squash them with its own work. When
that lane then fails for good, or waits for a retry, the branch goes back to the kept tip and
the files stay as the attempt left them, so `afk reset` and a restart find the commit again.
A waiting retry counts too: a stop then `afk reset` deletes `keptBranch`, and the sweep only
finds a commit on the branch. The next dispatch resets the worktree to the kept tip anyway.
Fail direction: open. The commit is also in the recovery patch, and a failed `git reset`
must not end the run.

### `scripts/auto.mjs`: `const resetForRetry = (taskId, taskRuntime) => {`

The two retry paths below reset the lane, which re-runs its bootstrap — the
`npm ci` that hit ENOSPC on epic #865 was a retry's.

### `scripts/auto.mjs`: `rememberSession(taskRuntime, result.outcome === "rate_limited" ? result.resume : null);`

Set before anything can return, so a lane whose work could not be saved still knows its
session. Every other outcome forgets it: only an interrupted session is worth continuing.
The id stays while the resumed run is going, which is how a restart finds it.
A full-disk failure never gets here and keeps it too, since that worktree is not reset.

### `scripts/auto.mjs`: `const prepareResume = (task) => {`

Runs before routing, because the session belongs to the backend and model it started on.
Fail direction: a fresh builder. A resume that is wrongly refused costs a rebuild; one that is
wrongly tried runs an agent on a tree it does not know. Setup is run again because the
teardown hook ran when the lane stopped. It can fail on half-done work (an `npm ci` on a
half-edited manifest), and that must not end the run.

### `scripts/auto.mjs`: `if (taskRuntime.resumeSessionId) taskRuntime.retryAt = result.rateLimit.resetsAt * 1000 + LIMIT_RESET_MARGIN_MS;`

`infra_failed` is runnable, so without a time the scheduler sent the lane straight back into
the same limit, and each try would now add a turn to the kept session. The scheduler
does not wait for an `infra_failed` task, so the run still ends. Only a lane with a stored
session gets the time: #113 keeps Codex lanes and the herdr runtime as they were, and those
were dispatched again by the next relaunch.

### `scripts/auto.mjs`: `} else if (result.resumeFailed) {`

Costs no retry: the ticket was not tried. It cannot loop, because the session is forgotten by then.

### `scripts/auto.mjs`: `failLaneOnFullDisk(taskId, error, "the retry's worktree reset");`

Any reset failure is infra, not the ticket and not a reason to end the
run; a full disk additionally keeps its `diskFull` record.

### `scripts/auto.mjs`: `sayHooks(taskId, teardownWorktree({ worktree: state.tasks[taskId]?.worktree, setup: config.worktreeSetup }));`

The teardown hook first, as every other outcome gets it below: the
lane's simulator or container outlives a full disk as it does a pass.

### `scripts/auto.mjs`: `const thisRun = taskRuntime.builderRuns?.at(-1) ?? null;`

The backend and model this attempt ACTUALLY ran on, from the lane's own
record, kept per attempt so a fallback never overwrites the first try.

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "infra_failed";`

FAIL DIRECTION: closed. The Herdr pane could not be proven stopped, so
no teardown hook, no reset and no retry runs against a lane another
agent may still be writing. A human stops the pane first.

### `scripts/auto.mjs`: `sayHooks(taskId, teardownWorktree({ worktree: taskRuntime.worktree, setup: config.worktreeSetup }));`

Before the outcome is read, because every outcome arrives here — a lane
whose builder died leaves its simulator booted exactly as a passed one
does — and before the retry paths reset the worktree the hook runs in.

### `scripts/auto.mjs`: `const codexLaneFallback = thisRun?.backend === "codex" && !result.verification?.wroteOutsideLane`

A Codex lane that named its usage limit, or whose login is gone, is
retried on Claude Opus (#292). It is a retry like any other, so it spends
the ordinary builder retry budget, and it is this task's fallback only:
other Codex lanes keep their route.
Never over a lane that wrote outside itself: that halts, below, with the
evidence left where it is.

### `scripts/auto.mjs`: `const clock = timeoutOutcome(result.verification, agentConfig(config).timeoutMs);`

\#73: before the outcome branches decide retry-or-fail, LABEL a deadline
kill that did real work. The retry/attempt accounting below is deliberately
unchanged — the failure just has to read as its own event, so `timedOut`
rides the recorded outcome into state.json and one log line names the clock.
A lane that timed out but still passed its checks (`ready_to_integrate`) or
is being retried for a rate limit is not this event.

### `scripts/auto.mjs`: `const laneDefect = recordLaneDefect(state, { taskId, taskRuntime, verification: result.verification, attempt: taskRuntime.builderAttempt });`

(#215) An earlier attempt went red on its own check and this one fixed
it: a defect caught mid-run, owed the lesson this builder was asked for.

### `scripts/auto.mjs`: `saveState(state);`

Persisted before the reset can fail or the process die: a restart must
not send this lane back to the Codex that just refused it.

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "infra_failed";`

A quota is the account, not the ticket: unmarked, dependants unblocked.

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "infra_failed";`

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

### `scripts/auto.mjs`: `const invalidated = result.verification?.checksInvalidated ?? [];`

Two causes, one lifecycle, and the log line has to say which: "produced
no source change" printed over a reverted package.json is the diagnosis
that sent a human looking at the builder instead of at the revert.

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "infra_failed";`

A certain infra diagnosis — the session transcript says the login
expired. Leave the ticket unmarked, reset attempts, halt immediately:
every further lane would die the same way.

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "infra_failed";`

(#210) A gate red on Infisical's "No valid login session found" is the
login, not the code: the lane keeps its reset (attempts back to 0), the
ticket is left unmarked, and no further builders start, since every
gate that calls `infisical run` would fail the same way.

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "failed";`

A lane boundary crossing is not a flake, and it must not go down the
retry path: `resetTaskWorktree` below would discard this lane's work
while the file the builder wrote OUTSIDE the lane stays exactly where
it is — destroying the evidence and keeping the escape. So it halts,
like an expired login, and a human looks. docs/findings.md 3.15.

### `scripts/auto.mjs`: `` halted = `builder ${taskId} wrote outside its worktree (${crossings.join(", ")})`; ``

Epic-wide, not lane-wide. The builder may have written INTO another
lane, so every other lane's work is suspect too; scheduling more
builders on top of that buries the one event worth looking at.

### `scripts/auto.mjs`: `noteLaneDefect(taskRuntime, { verification: result.verification, attempt: taskRuntime.builderAttempt });`

(#215) Held until a later attempt passes; a lane that never does
records no defect, it fails.

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "infra_failed";`

Suspected environmental failure: leave the ticket unmarked. It never got
a fair run, so marking it failed would poison a good ticket and block
its dependants. Reset the attempt count so a rerun past preflight gets a
clean build.

### `scripts/auto.mjs`: `observe("onLaneFailed", {`

After `recordOutcome` and after the lifecycle assignment, so the
supervisor can never race a transition it does not own. `recentFailures`
is the breaker's live window; it is copied, not handed over, because the
judgment runs later and the window keeps mutating.

### `scripts/grounded-retry.test.mjs`: `import test from "node:test";`

scripts/grounded-retry.test.mjs — what a retried builder is told about the
attempt that died before it (docs/wave-mode.md §5).

Until this landed, a retry re-ran an identical prompt in a clean worktree:
the evidence existed — `verification.json`, written per attempt precisely so a
retry could not overwrite it — and nothing read it. The two things worth
holding here are the two ways this goes wrong rather than merely useless:
carrying every failing check (the 1.3M-token prompt of AGENTS.md failure mode
5), and grounding a retry on an attempt that never reached the API, which
hands a model an infra error as if it were its own mistake.

### `scripts/grounded-retry.test.mjs`: `const text = renderPriorAttempts([verification({`

The 2,000-char window is orientation. The whole output is already on disk
in that attempt's verification.json; before this, nothing told the
successor the file existed, so the clip read as the end of the evidence.

### `scripts/grounded-retry.test.mjs`: `const text = renderPriorAttempts([verification({`

Noise discipline: the line only earns its place when something was cut.

### `scripts/grounded-retry.test.mjs`: `const text = renderPriorAttempts([verification({`

The whole prompt-size guard. A suite stops at its first failure anyway, so
the later entries are noise that costs tokens the retry needs for the work.

### `scripts/grounded-retry.test.mjs`: `const skipped = renderPriorAttempts([verification({`

A skipped check is not a failing one (`checkFailed`, scripts/lib.mjs).

### `scripts/grounded-retry.test.mjs`: `assert.equal(`

Zero tokens AND no produced files: the herdr kill / expired login shape.
Its failure says nothing about the ticket, so there is nothing to ground on
and the section must be absent rather than empty.

### `scripts/grounded-retry.test.mjs`: `const text = renderPriorAttempts([verification({`

Epic 50 on gitproj-demo: all-zero counters and `src/cli.js` written. Files
are proof the API was reached whatever the counters say, so this attempt
still grounds the retry.

### `scripts/grounded-retry.test.mjs`: `assert.ok(grounded.indexOf("Builder rules:") < grounded.indexOf("Earlier attempts"));`

Placed after the builder rules, whose closing sentence overrides anything
an earlier attempt's output might read as an instruction.

### `scripts/grounded-retry.test.mjs`: `assert.throws(() => agentConfig({ agent: { maxBuilderRetries: "2" } }), /maxBuilderRetries/);`

`"2"` compares against the attempt counter by JS coercion and quietly gives
the run a budget the operator did not write.

### `scripts/lane-admission.mjs`: `import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';`

scripts/lane-admission.mjs — a machine-wide cap on live lanes, across every epic.

`maxParallel` caps lanes per epic; three epics on one Mac at 3 started 9 and
nothing counted them or looked at memory. Each live lane writes one small file
in `~/.afk-claude/lanes/` (pid, start time, project, epic, task). A runner
counts the files of other runners whose pid is alive and not reused (the same
check the gate lock uses), and removes the ones that are not.

Admission also closes while macOS memory pressure is warn or critical, and
reopens only after 3 clean readings in a row. Load average is not a signal:
a busy desktop sits over the core count with no lanes running, and the gate
has its own quiet-host wait (gate-lock.mjs).

Fail direction: OPEN. An unreadable sysctl, an unwritable lanes directory or
a non-darwin host admits lanes as before: a slow machine beats a stalled epic.

### `scripts/lane-admission.mjs`: `export const maxLanesMachine = (config, env = process.env) => {`

The machine lane cap, or null for no cap and no admission check at all.
`AFK_MAX_LANES_MACHINE` (a number, or `off`) wins over `maxLanesMachine` in
`.afk-setup/config.yaml` (a number, or `false`); the default is 8. `afk
selftest` sets it `off` so the suite never reads or writes the real machine.

### `scripts/lane-admission.mjs`: `export const memoryPressureLevel = () => {`

macOS memory pressure: 1 normal, 2 warn, 4 critical. null when unreadable.

### `scripts/lane-admission.mjs`: `export const registerLane = ({ dir = lanesDir(), project, epic = null, taskId }) => {`

Write this runner's lane file; returns its path, or null if it cannot be written.

### `scripts/lane-admission.mjs`: `export const countOtherLanes = ({ dir = lanesDir(), alive = pidAlive, startedAt = processStartedMs } = {}) => {`

Lanes of OTHER live runners; files of dead or pid-reused runners are removed.

### `scripts/lane-admission.mjs`: `export const createLaneAdmission = ({`

Admission for one runner. `machineSlots(ownLanes)` is how many more lanes the
machine will take now: Infinity when off, 0 while closed. Readings and the
lane count are refreshed at most every `refreshMs`.

### `scripts/lane-admission.test.mjs`: `const otherLane = (dir, pid, project, epic, task) => writeFileSync(`

Other runners' lane files: a fake pid that `alive` says is live.

### `scripts/lane-context.mjs`: `import { spawnSync } from "node:child_process";`

What a runner agent loads into its first API call that it never uses, and the
`--settings` keys that keep it out.

Measured on atlas-workspace (epic #1023's lane #1014): a builder's first call
held ~60k tokens, re-read on every turn. Three of the biggest pieces were the
operator's own and nothing to do with the ticket:

- the auto-memory index (MEMORY.md, ~16.9k tokens on that host), which is the
  operator's working notes, not the project's;
- the skill listing (441 skills, ~30k tokens), of which a lane's `roles:` block
  names about thirty;
- hooks from plugins the lane never uses (the coduo-radar vocabulary hook
  rewrote "Context"/"Plan" — the lane's own phase names — into billing terms).

The CLAUDE.md files were the largest piece left (~31k of ~43k after the
above), most of it the operator's own. They are now switched off wholesale,
and the repo's instruction files are handed back once, verbatim
(`laneInstructions`), so a rule the repo makes mandatory still reaches every
role.

Two mechanisms, because one does not reach the other's half:

- `enabledPlugins: { "<plugin>@<marketplace>": false }` for every plugin the
  role's lists name no skill of, by `plugin:skill` or by a bare name no loose
  store has. This removes the plugin's skills AND its
  hooks. `skillOverrides` does not reach plugin skills (measured), so this is
  the only way to drop them.
- `skillOverrides: { <name>: "off" }` for every loose skill (the four stores
  `stack.mjs` resolves unqualified names from) the role does not list.

FAIL DIRECTION: every name the role's `always`/`offer` lists carry, plus the
role's own `requiredSkills` (a skill its prompt names outright), stays
reachable — a lane told to use a skill it cannot load fails in silence. A
plugin or store this reader does not know about is left alone, which costs
tokens and nothing else. Over-keeping is the safe error here.

### `scripts/lane-context.mjs`: `export const enabledPluginKeys = (projectRoot, home = homedir()) => {`

Enabled plugin KEYS (`<plugin>@<marketplace>`), three scopes deep: the user's
settings, then the repo's, then the repo's `settings.local.json` — later wins,
which is Claude Code's own precedence. The local file is real and in use:
coduo-swiftui-factory and quillnote each switch `pstack` off there and
nowhere else.

### `scripts/lane-context.mjs`: `export const syncedPluginKeys = (home = homedir()) => {`

Plugins synced from the operator's claude.ai account. They load in every
session and appear in no `enabledPlugins` map, so a reader of settings alone
never sees them. Claude Code reports them as `<name>@synced` (init event's
`plugins[].source`), and that is the key that switches one off — measured
with figma, whose `figma@knowledge-work-plugins` (its marketplace name in the
manifest) is accepted in silence and changes nothing.

### `scripts/lane-context.mjs`: `export const skillStores = (projectRoot, home = homedir()) => [`

Where an UNQUALIFIED name can live. `~/.agents/skills` is the editor's store
and `~/.claude/skills` is usually symlinks into it; a repo may carry its own.

### `scripts/lane-context.mjs`: `const looseSkillTexts = (projectRoot, home) => {`

Every loose skill's SKILL.md text, first store wins (the order above).

### `scripts/lane-context.mjs`: `export const skillReferences = (texts, names = [...texts.keys()]) =>`

Which loose skills each text points at: `/name`, `` `name` ``,
`` `name <args>` `` (a command line such as `agent-device screenshot`) or
`Skill tool with "name"`.
A listed skill that says "follow `/implement`" is useless if `implement` is
switched off, so the trim keeps what it points at (`laneContextSettings`). A bare
word is not a reference — "check" and "research" are ordinary prose.
`names` are the loose skills a reference can land on; `texts` may also hold
plugin skills (`plugin:skill`), whose references count the same way.

### `scripts/lane-context.mjs`: `const REFERENCE = /'\/?([^'\s]+)(?:\s[^'\n]*)?'|(?<![\w/.-])\/([\w.-]*[\w-])|Skill tool with "([^"\n]+)"/g;`

One pass over the text for every name it could reference, not one regex per
name per text: with some 260 names and 400 texts that took 86 s per command.

### `scripts/lane-context.mjs`: `export const pluginSkillCandidates = (pluginRoot, plugin, skill) => [`

The files a plugin could be keeping `<plugin>:<skill>` in, in the order worth
trying: `skills/<skill>/SKILL.md`, `commands/<skill>.md`, and the
single-skill plugin whose `SKILL.md` sits at its root under the plugin's own
name (`claude-reflect:claude-reflect`), then what the plugin's own manifest
lists (`manifestSkills`). ONE definition: stack.mjs's `resolveSkill` and
manifest builder import it, and `pluginSkillTexts` below enumerates the same
layouts.

### `scripts/lane-context.mjs`: `const manifestSkills = (pluginRoot) =>`

`skills` in `.claude-plugin/plugin.json` adds to the default `skills/` folder.
An entry is one skill's folder or a folder of them. The upstream
`mattpocock-skills` keeps `tdd` in `skills/engineering/tdd` and is found only
this way.

### `scripts/lane-context.mjs`: `const pluginSkillTexts = (pluginKeys, projectRoot, home) => {`

Every skill and command of every enabled plugin, as `plugin:skill` -> text,
across every layout of `pluginSkillCandidates`.
Installed plugins resolve through `installedPlugins` (every install path that
loads in this project, so a stale version only over-reads); synced ones
through `syncedPlugins`.

### `scripts/lane-context.mjs`: `export const installedPlugins = (projectRoot, home = homedir()) => {`

Every recorded install, marked with whether it loads in this project: a
user-scope install does, any other only when its `projectPath` is this
project's main checkout. An install recorded for a worktree does not count. ONE
filter, read by the lane settings and by stack.mjs's `pluginSkillDirs`: with
two, the warning called `karpathy-guidelines` missing in mac-notes while its
lanes kept `coduo`, installed only for shareling.

### `scripts/lane-context.mjs`: `const syncedPlugins = (home) => {`

Each synced plugin's manifest name with its folder. A plugin the account
re-created has a `generation` in the manifest and lives in `<name>~g<n>`; the
old generation's folder can still sit beside it, so the current one wins.

### `scripts/lane-context.mjs`: `const text = pluginSkillCandidates(dir, plugin, skill)`

Every layout that exists counts: a name with both a skill and a
command loads both texts, so a reference in either keeps its target.

### `scripts/lane-context.mjs`: `const INCLUDE = /(?:^|\s)@((?:~\/|\.{1,2}\/|\/)?[\w.-]+(?:\/[\w.-]+)*)/g;`

`@path`, Claude Code's import syntax in an instruction file.

### `scripts/lane-context.mjs`: `const withIncludes = (projectRoot, seeds) => {`

Read every file in `seeds` that exists, and every `@path` it includes,
followed transitively to any depth, resolved against the including file.
Only a file inside `projectRoot` (symlinks resolved) that Git tracks is
read, so an include cannot reach `~/.claude/CLAUDE.md`, `~/.ssh` or
`CLAUDE.local.md`. A `~/` include is never followed.

### `scripts/lane-context.mjs`: `const listed = spawnSync("git", ["ls-files", "-z"], { cwd: projectRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });`

One `git ls-files` for the whole tree. If it fails (not a git repo, no
git), the tracked check is skipped and containment alone applies: in-repo
files are still carried, per FAIL DIRECTION open below, and nothing
outside the repo is.

### `scripts/lane-context.mjs`: `export const repoInstructionFiles = (projectRoot) => {`

The repository's own instruction files, which a runner agent is handed
verbatim (`laneInstructions`) now that Claude Code's CLAUDE.md loading is off
for it (`CLAUDE_CODE_DISABLE_CLAUDE_MDS`, `laneContextSettings`): the root
`AGENTS.md`, `CLAUDE.md` and `.claude/CLAUDE.md`, every `AGENTS.md` /
`CLAUDE.md` Git tracks deeper in the tree, and whatever they `@`-include.
Seeds and includes alike are carried only if they sit inside `projectRoot`
and Git tracks them (`withIncludes`).

What is NOT carried is the operator's: `~/.claude/CLAUDE.md`, a `CLAUDE.md`
above the repo (`~/CLAUDE.md`), and `CLAUDE.local.md`. Those are one person's
working style on one host; a rule a lane must follow belongs in the repo, or
in `roles.<role>.notes` in `.afk-setup/config.yaml`.

FAIL DIRECTION: open. A repo rule a lane never sees is the failure this
exists to prevent (harbour's AGENTS.md refuses a push touching screen inputs
unless `pnpm test:e2e` passed on that exact tree), so every repo-scope file
is carried, including a CLAUDE.md whose rules were never moved to AGENTS.md.
Over-carrying costs tokens and nothing else.

### `scripts/lane-context.mjs`: `export const laneInstructions = (projectRoot, scope = null, plan = laneInstructionPlan(projectRoot, scope), { absolutePointers = false } = {}) => {`

The repository's instruction files as one block for the system prompt
(`roleAgent` appends it after the standing instruction), or "" when the repo
has none. Each file under its repo-relative path, so a nested one reads as
scoped to its directory. Files left out by the scope (below) follow as one
pointer line each: "`<dir>/AGENTS.md` (N bytes): read it before reading or
changing anything under `<dir>/`". A role that does not run
at a checkout's root (`runsAwayFromRepoRoot`: the supervisor in an empty folder,
the reflector in its own workspace) gets absolute paths in those lines. The verifier needs none: it runs in a
checkout of the epic branch.

### `scripts/lane-context.mjs`: `export const laneInstructionPlan = (projectRoot, scope = null) => {`

Which instruction files a role gets inline and which as a pointer. Root files
(`AGENTS.md`, `CLAUDE.md`, `.claude/CLAUDE.md`) and their includes are always
inline. When the nested files and their includes total
`NESTED_INLINE_BUDGET_BYTES` (8,000) or less, all of them are inline, so a
repo with a few small nested files sees no change. Above it, a nested file is
inline only when its folder is an ancestor or a descendant of the literal
prefix of a scope path (`apps/a/**` gives `apps/a`; a changed file
`apps/a/Sources/x.swift` gives its own path), and its includes follow it. Every
other nested file becomes a pointer. A null scope, or one whose only path is
`**`, gives all pointers, never silence.

Why: coduo-swiftui-factory injected 62,060 bytes of recipe-template AGENTS.md
into every role, and a monorepo of seven apps at about 29 KB each would carry
about 50k tokens per role, nearly all about apps the task never touches.

Where the scope comes from (`roleAgent`'s sixth argument; the memo in
`roles.mjs` is keyed by projectRoot and scope): the worker passes the task's
`ticketPaths` (the issue's "Allowed paths" section, or `**` without one); the
integrator passes `ticketPaths` plus the task branch's changed files; the
verifier and fixer pass every task's `ticketPaths` (the fixer its
`closeoutFixScope`) plus the epic branch's changed files; the supervisor,
plan reviewer and reflector pass nothing. Each Claude role start logs one
`ROLES: <role> instructions inlined: …; pointed to: …` line on stderr. The
Codex path is unchanged.

FAIL DIRECTION: open. A file out of scope is never dropped or truncated, only
pointed to, so a lane that wanders into another folder still learns that
rules exist there. Checked with one real builder on 2026-12-24: its first tool
call read the pointed-to file, before any edit under that folder.

### `scripts/lane-context.mjs`: `const REFERENCE_HOPS = 2;`

How far the trim follows references from a kept skill. One reaches what
`coduo-implement` calls; two leaves a margin for a wrapper around it. An
unbounded closure walked mentions, not instructions: `setup-coduo-toolchain`
to `setup-coduo-agents` to every stack skill, which kept 47 skills for a role
that lists none.
FAIL DIRECTION: a skill three references away is off, and a lane that wants it
can fail in silence, as the header says of any unlisted name. Over-keeping is
still the safe error for what a role lists; this bounds it, and listing the
skill keeps it.

### `scripts/lane-context.mjs`: `const pluginsProviding = (bareName, inventory) => Object.keys(inventory?.references ?? {})`

A bare name (`tdd`) can live in a plugin and nowhere else: a cloud session has
no loose skills, only installed plugins. Keeping a plugin only for
`plugin:skill` names switched `coduo` and `mattpocock-skills` off there, and
the agent answered `Unknown skill: tdd` and carried on.

- A loose skill of that name wins and keeps no plugin, so a Mac does not load
  the skill twice.
- Two plugins with the same bare name are both kept, which is what an ordinary
  session has. Picking one could pick the copy that does not load here.
- A name the role denies keeps no plugin.
- Only names the role lists count. A bare name that a skill's text or the
  repo's instruction files mention pulls in loose skills, never a plugin.

### `scripts/lane-context.mjs`: `export const syncedPluginRoots = (home = homedir()) => Object.fromEntries(syncedPluginKeys(home).flatMap((key) => {`

Where each synced plugin's skills are, for `deadNames` in stack.mjs. Synced
plugins load in every session, so a name one provides is not dead.

### `scripts/lane-context.mjs`: `export const laneContextSettings = (role, config, inventory) => {`

The `--settings` keys that trim one role's context. Pure: the host is read by
`hostInventory`, so a test hands in the inventory it wants.

### `scripts/lane-context.mjs`: `const denied = new Set(role.permissions?.denySkills ?? []);`

...and every loose skill a kept one tells the agent to load, REFERENCE_HOPS deep.
A skill the role denies (`herdr`) is never pulled back in this way.

### `scripts/lane-context.mjs`: `pull(inventory?.instructionSkills);`

Seeds beyond the role's lists: skills the repo's instruction files, which
every role is handed (`laneInstructions`), tell the agent to use
(`agent-device` for a UI lane's screenshot), and skills any kept plugin's
skills point at — the whole plugin stays loaded, so every one of its skills
is reachable. The operator's own CLAUDE.md files no longer reach a lane, so
a skill only they name is no longer kept.

### `scripts/lane-context.mjs`: `autoMemoryEnabled: false,`

The operator's auto-memory is their notes across every session on this
host; a lane reads its ticket, the repo and the epic ledger instead.

### `scripts/lane-context.mjs`: `env: { AFK_AGENT_ROLE: role.name, CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" },`

A hook outside this repo cannot be switched off from here (`--settings`
hooks add to the user's, and `disableAllHooks` would also kill the
runner's own time-budget hook). This gives such a hook something to test
on BOTH runtimes — `RUNNER_TASK_ID` is set only by the direct runtime's
shell prefix, never in a herdr pane: `[ -n "$AFK_AGENT_ROLE" ] && exit 0`.

`CLAUDE_CODE_DISABLE_CLAUDE_MDS` stops Claude Code loading any CLAUDE.md
(the operator's ~/.claude/CLAUDE.md and ~/CLAUDE.md, the repo's, nested
ones). Here rather than in the direct runtime's shell prefix because
`--settings` env is the one channel both runtimes share, and it is read
before the files are (measured on 2.1.289: a CLAUDE.md word stops
reaching the agent). The repo's own files come back through
`laneInstructions`, appended to the system prompt.

### `scripts/lane-context.test.mjs`: `import { execFileSync } from "node:child_process";`

The lane context trim: what a runner agent's first API call no longer carries.
One test (or group) per change, each written to fail with that change reverted.

### `scripts/lane-context.test.mjs`: `process.env.AFK_CONTEXT_HOME ??= mkdtempSync(join(tmpdir(), "afk-ctx-empty-home-"));`

Hermetic when run on its own too (`afk selftest` sets this for the suite): a
payload rendered without an explicit inventory reads an empty host, never the
operator's ~/.claude. Read lazily by roles.mjs, so setting it here is in time.

### `scripts/lane-context.test.mjs`: `const INVENTORY = {`

A host shaped like the measured one: plugins the lane names, plugins it does
not, a synced plugin, and loose skills on both sides of the role's lists.

### `scripts/lane-context.test.mjs`: `assert.equal(JSON.parse(roleAgent(roleFor("implementer"), CONFIG, "claude").settings).autoMemoryEnabled, false);`

And it reaches the agent record the runtimes read, not just the helper.

### `scripts/lane-context.test.mjs`: `test("a skill a kept skill tells the agent to load stays on, transitively, but never a denied one", () => {`

coduo-implement says "follow `/implement`"; atlas-tickets says "Read
`coduo-afk` first". Switching those off fails as silently as an unlisted name.

### `scripts/lane-context.test.mjs`: `test("a quoted Skill tool instruction is a reference", () => {`

`implement` says: call the Skill tool with "code-review". That is an instruction,
and the backtick and slash forms did not see it, so a repo listing `implement`
kept `code-review` only by luck of a longer chain.

### `scripts/lane-context.test.mjs`: `test("the closure stops two references from a kept skill", () => {`

A skill that merely mentions another is enough to chain: gitback's instruction
files kept 47 skills, through `setup-coduo-toolchain` to `setup-coduo-agents`
to every stack skill.

### `scripts/lane-context.test.mjs`: `test("the supervisor keeps herdr even when its project lists nothing", () => {`

docs/notifications-and-agent-scope.md: the supervisor is the one role that
reads panes. Its `denySkills: []` keeps the herdr deny off; this keeps the
trim from switching the skill off behind it.

### `scripts/lane-context.test.mjs`: `const fixtureHost = (base) => {`

A host laid out on disk: a home holding ~/.claude/CLAUDE.md and ~/CLAUDE.md,
a project under it with CLAUDE.md including AGENTS.md, loose skills, and an
installed plugin whose skills point at loose ones.

### `scripts/lane-context.test.mjs`: `test("skills the repo's instruction files name stay on, except a denied one; the operator's files keep none", () => {`

The repo's AGENTS.md says "/diagnosing-bugs first"; every role is handed it,
so a trim that switches that skill off contradicts the lane's own
instructions. ~/.claude/CLAUDE.md ("unslop") and ~/CLAUDE.md
("agent-device") no longer reach a lane (CLAUDE_CODE_DISABLE_CLAUDE_MDS), so
they no longer keep a skill on either (#173).

### `scripts/lane-context.test.mjs`: `test("loose skills a kept plugin's skills point at stay on", () => {`

pstack:blast-radius says "per the `unslop` rules"; pstack:show-me-your-work
names `graphify`. The plugin stays loaded whole, so what its skills point at
must too — and nothing they point at survives once the plugin is off.

### `scripts/lane-context.test.mjs`: `test("a kept plugin's root SKILL.md and commands/<name>.md count as its skills", () => {`

claude-reflect ships a ROOT SKILL.md and no skills/ dir; codex's `rescue` is
commands/rescue.md. Both are loaded with the plugin, so what they name stays.

### `scripts/lane-context.test.mjs`: `test("@-includes are followed to any depth", () => {`

The spec says @-includes are followed transitively; a depth cap silently
dropped the seventh file of a chain and the skill it names.

### `scripts/lane-context.test.mjs`: `` test("a synced plugin is inventoried under the `@synced` key Claude Code honours", () => { ``

figma ships from the operator's claude.ai account, not from any settings
file. Its manifest names marketplace "knowledge-work-plugins", but the key
Claude Code honours is `figma@synced` (measured: the former changes nothing).

### `scripts/lane-context.test.mjs`: `test("the fixer, reflector and supervisor payloads keep the skills their config lists", async () => {`

The fixer, reflector and supervisor build their own agent record and re-render
`settings`; without the project config they would switch off every skill
their `roles:` lists name.

### `scripts/lane-context.test.mjs`: `test("every role's payload names the role in env, for hooks outside the repo to skip lanes", () => {`

`--settings` env reaches hook processes (measured: a SessionStart hook echoed
it), on the herdr runtime too, where RUNNER_TASK_ID is never exported.

### `scripts/lane-context.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-hostenv-"));`

A runner started from a Claude Desktop session passed CLAUDE_CODE_ENTRYPOINT
=claude-desktop and the rest to every lane, which then loaded the Desktop
tool set: a one-turn call opened at 43.4k instead of 29.7k (15 Nov).

### `scripts/lane-context.test.mjs`: `test("a failed haiku probe retries on the lane model and never blames the login for a model error", () => {`

An org whose allowlist excludes haiku must not be refused with "log in":
the probe retries on the lanes' own model, and only a login error says login.

### `scripts/lane-context.test.mjs`: `test("lanes that start together launch after the first lane's first response (and the run's auth probe is the cheap one)", async (t) => {`

Through the real scheduler: three ready lanes at maxParallel 3. The first
lane writes its first assistant turn 300 ms in; the other two must not start
until it has, and must be released by that response, not by the timeout.

### `scripts/lane-context.test.mjs`: `await new Promise((done) => setTimeout(done, 1_500));`

A real lane keeps working after its first turn; outlive the gate's poll.

### `scripts/lane-context.test.mjs`: `assert.match(readFileSync(join(base, "claude-argv.log"), "utf8"),`

The run's preflight auth probe is the one real `claude` call here.

### `scripts/lane-context.test.mjs`: `` const E2E_RULE = "Never push a change that touches screen inputs unless `pnpm test:e2e` passed on that exact tree."; ``

6. CLAUDE.md off; the repo's instruction files handed back once (#173)

### `scripts/lane-context.test.mjs`: `` const E2E_RULE = "Never push a change that touches screen inputs unless `pnpm test:e2e` passed on that exact tree."; ``

harbour's AGENTS.md, lines 148-153: a push that touches screen inputs needs
`pnpm test:e2e` to have passed on that exact tree. A rule like that is the
reason the repo's files are carried rather than dropped with the rest.

### `scripts/lane-context.test.mjs`: `const instructedRepo = (base) => {`

A real git repo under a fake home: AGENTS.md with the rule, a CLAUDE.md that
only points at it, a tracked nested CLAUDE.md, an untracked CLAUDE.local.md,
and the operator's two home files.

### `scripts/lane-context.test.mjs`: `test("a repo rule reaches an implementer lane on both runtimes, with CLAUDE.md off", () => {`

End to end, in a child process so roles.mjs reads a real project root and
home rather than the suite's empty AFK_CONTEXT_HOME: an implementer lane's
command, on both runtimes, hands claude the rule in its system prompt and
switches CLAUDE.md off. The direct command runs through a real shell against
a fake `claude` that prints its argv.

### `scripts/lane-context.test.mjs`: `execFileSync("bash", ["-c", direct], { cwd: project });`

bash, not sh: `exec -a` in the launch prefix is not POSIX, and dash rejects it.

### `scripts/lane-forensics.test.mjs`: `import test from 'node:test';`

> scripts/lane-forensics.test.mjs — the three things a lane must not lose.
>
> Every case here is a live epic's post-mortem, not a hypothetical:
>
>   1. Four of six epics shipped a green run over a test file that never
>      executed. The builder wrote `scripts/test-<area>.ts`, wired it into
>      `package.json`'s `test` script exactly as the project's own
>      CODING_STANDARDS.md requires, and the runner reverted the wiring as a
>      "dependency manifest" edit. The old suite chain then ran and reported
>      green. 380 assertions were dark for a whole epic. A check that does not
>      run is indistinguishable from a check that passes.
>   2. Under `--runtime=herdr` the agent draws into a terminal pane and writes
>      no stream, so `agent-output.log` was empty for every lane. Four lanes
>      crashed and the retry replaced their panes; why they died is gone.
>   3. A failed lane's untracked files — one run's only real deliverable among
>      them — sit in a worktree that `afk finish` prunes without naming them.

### `scripts/lane-forensics.test.mjs`: `import { DEFAULT_PROTECTED_EDITS, isProtectedPath, MANIFEST_FILES, PROTECTED_FILES } from './lib.mjs';`

> Lives in lib.mjs because `afk validate` reads it too — the worker's revert and
> validate's refusal must not drift about what a builder may touch.

### `scripts/lane-forensics.test.mjs`: `assert.equal(`

> The bundled case matters most: a builder that wires its test in AND adds a
> dependency must not smuggle the dependency through on the back of the part
> it was allowed to do.

### `scripts/lane-forensics.test.mjs`: `assert.equal(editsOnlyKeys(manifest(), '{ not json', ['scripts']), false);`

> The revert is the safe answer. A manifest a builder mangled into invalid
> JSON is the last thing to wave through on the grounds that we cannot tell.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(DEFAULT_PROTECTED_EDITS, { 'package.json': ['scripts'] });`

> The default reaches a project that never edits its config; the config can
> widen or narrow it, and a file with no entry — every lockfile — is reverted
> whole as before.

### `scripts/lane-forensics.test.mjs`: `assert.match(item, /WITHOUT that edit/);`

> The two things the epics needed said out loud: the checks did not cover it,
> and here is where to change the rule.

### `scripts/lane-forensics.test.mjs`: `const scriptsOf = (test) => JSON.stringify({ name: 'app', scripts: { test } }, null, 2);`

> Epics 1, 2 and 5 shipped a dead suite with no revert in sight — the builder
> simply never appended its new `scripts/test-<area>.ts` to the `test` chain,
> which the project's own CODING_STANDARDS.md required and each child issue
> asked for. Two independent lanes broke it the same way and every gate stayed
> green. The revert fix above cannot see this one: there is nothing to record.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(`

> Wired in, by either the path or the bare file name, and it is not flagged.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(`

> Anywhere in the `scripts` block counts, not only the `test` key: a project
> is free to chain its suites through a script of its own, and flagging a
> registered file would be the false positive that gets this switched off.

### `scripts/lane-forensics.test.mjs`: `const read = (file) => (file === 'scripts/test-alignment.ts' ? "import './test-fillers.ts';\n" : '');`

> Epic 6's lane chained `scripts/test-fillers.ts` into `scripts/test-alignment.ts`
> with a side-effect import, because it could not edit package.json. The file
> DOES run. Accusing it of being dark — and advising the human to drop it —
> would be the false positive that gets this switched off, so the files the
> manifest names are read and what they import counts as registration.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(unregisteredTestScripts(['scripts/test-x.ts'], scriptsOf('node --test scripts/')), []);`

> `node --test scripts/` runs every file in there, so no entry will ever name
> one and every lane would be accused. A directory named as a directory counts
> as registration for everything under it.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(`

> A file path that merely starts with the directory is not the directory.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(DEFAULT_TEST_SCRIPTS, ['scripts/test-*']);`

> `scripts/test-*` is the convention that REQUIRES registration. A glob-
> discovered suite (`*.test.mjs`, which this very repo uses) is picked up by
> the runner without an entry, so flagging it would cry wolf on every lane.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(`

> Per project, like `protectedEdits`: a repo that keeps its suites elsewhere
> says so and gets the same check over its own layout.

### `scripts/lane-forensics.test.mjs`: `const produced = ['scripts/test-judgement.ts'];`

> Fail toward silence. "No package.json" is every non-node project, and a
> mangled one is already the revert's problem — neither is evidence that a
> test file is dark, and a warning nobody can act on trains people to ignore
> the ones that matter.

### `scripts/lane-forensics.test.mjs`: `assert.match(item, /test/);`

> Where to fix it, on the surface the builder could not reach for itself.

### `scripts/lane-forensics.test.mjs`: `const laneWith = (edit) => {`

> A repo with a `package.json`, and a fake `claude` that makes exactly the edit
> the test names before writing its test file.

### `scripts/lane-forensics.test.mjs`: `assert.match(`

> The wiring is on the branch, so the gate the next lane runs is the NEW
> chain. This is the whole point: an unrun test file is a green lie.

### `scripts/lane-forensics.test.mjs`: `assert.equal(built.verification.needsHumanAction.length, 2);`

> 1. the verification, as an action rather than a bare path. Two items: this
> fixture's builder also leaves its test file out of the chain, which is the
> other half of the same failure and reported alongside.

### `scripts/lane-forensics.test.mjs`: `assert.equal(said.filter((line) => /NEEDS A HUMAN/.test(line)).length, 1);`

> 2. the orchestrator log, which is where a human looks during a run;

### `scripts/lane-forensics.test.mjs`: `` const committed = git(fixture.repo, 'show', `${built.commitSha}:.afk-runs/204/ACTION-REQUIRED.md`); ``

> 3. the task branch, so a `passed` cannot be merged as an unqualified one.

### `scripts/lane-forensics.test.mjs`: `const fixture = laneWith('');`

> No revert, nothing to record, every gate green: the lane simply wrote the
> file and left the chain alone. Advisory, so the lane still integrates — the
> checks that DID run still ran, and blocking here would strand work over a
> file a human can wire in from the branch.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(checksInvalidatedBy(['package.json']), ['package.json']);`

> The distinction the gate rests on: does a check command read this file?
> The manifest and its lockfiles decide what the checks run and what they run
> against, so a revert there makes the lane's green cover nothing.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(`

> Everything else on the protected list is agent instruction, runner
> bookkeeping or editor config. `.claude/` matters most: the herdr teardown
> produces that revert on EVERY lane (F3.11), so blocking on it would block
> every herdr run there is — and `scripts/selftest.mjs`'s happy path pins
> exactly that lane as `ready_to_integrate`.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(checksInvalidatedBy(['.claude/settings.json', 'package.json']), ['package.json']);`

> Mixed: the manifest is named, the noise is not.

### `scripts/lane-forensics.test.mjs`: `const fixture = laneWith("pkg.dependencies.sneaky = '^9.9.9';");`

> The failure this exists for: the checks ran the OLD chain, reported green,
> and the task was marked `passed` with 380 assertions never executed.

### `scripts/lane-forensics.test.mjs`: `assert.ok(built.commitSha);`

> Committed anyway, and the branch kept: a human arriving at a blocked lane
> needs the work, the verification and ACTION-REQUIRED.md to read — and the
> restart path needs the verification on the commit to refuse integrating it.

### `scripts/lane-forensics.test.mjs`: `const fixture = laneWith("pkg.scripts.test += ' && bun run scripts/test-judgement.ts';");`

> The restart path: `afk auto` finds a committed task branch it has no
> `ready_to_integrate` for and asks the branch whether it may integrate.
> That record used to be `.afk-runs/204/verification.json`, committed on the
> branch — and read by the consumer's own `format:check` at the next
> integration. Now it is a note on the task commit.

### `scripts/lane-forensics.test.mjs`: `git(fixture.repo, 'update-ref', '-d', 'refs/notes/afk-verification/204');`

> Remove the read-back source and the same lane is no longer trusted: this
> is what a restart does with it — recovery patch and a builder that continues from it, not a merge.

### `scripts/lane-forensics.test.mjs`: `const fixture = laneWith("fs.mkdirSync('.claude', { recursive: true }); fs.writeFileSync('.claude/settings.json', '{}');");`

> `.claude/` is reverted, reported as a human action item, and does not stop
> the lane. Both halves of the distinction in one lane.

### `scripts/lane-forensics.test.mjs`: `const auto = readFileSync(new URL('./auto.mjs', import.meta.url), 'utf8');`

> Item 2, and the reason it is a test rather than a glance: `runBuilder`
> defaults `say` to `console.log`, so the omission is invisible — the line
> still prints, it just never reaches `.afk/agent-auto.log`, and a diagnosis
> only one surface can see is not a diagnosis (AGENTS.md #7, #8).

### `scripts/lane-forensics.test.mjs`: `assert.equal(agentOutputText('', 'Error: connection reset\n$ '), 'Error: connection reset\n$ ');`

> The herdr runtime writes no stream at all, so `raw` is '' for every lane —
> which is why every herdr `agent-output.log` was empty and four crashed
> lanes left nothing to read.

### `scripts/lane-forensics.test.mjs`: `const stream = JSON.stringify({ type: 'result', subtype: 'success', result: 'built it' });`

> A runtime that DID write its stream still wins: the structured transcript
> is better evidence than a terminal redraw.

### `scripts/lane-forensics.test.mjs`: `assert.equal(agentOutputText('', null), '');`

> And nothing anywhere is an empty file, never a crash.

### `scripts/lane-forensics.test.mjs`: `assert.equal(paneText('  agent crashed  '), '  agent crashed  ');`

> `herdr()` parses JSON when it can and hands back the raw string when it
> cannot, and `pane read --format text` is the second case.

### `scripts/lane-forensics.test.mjs`: `assert.match(blocker, /\/wt\/33\/docs\/acceptance\/device-checklist\.md/);`

> By path, absolute, because the operator has to go and get the file.

### `scripts/lane-forensics.test.mjs`: `assert.deepEqual(finishBlockers({ state: { tasks: {} }, lanes: [] }), []);`

> `--discard-untracked` passes no lanes, which is the whole opt-out: the
> blocker must never be able to wedge the command permanently.

### `scripts/lane-forensics.test.mjs`: `const repo = mkdtempSync(join(tmpdir(), 'afk-status-'));`

> `afk finish` blocks on these, but it is the command that DELETES them, so
> by the time it speaks the operator is at the point of loss. The 138-line
> device-acceptance checklist survived only because a supervisor mentioned it.

### `scripts/lane-forensics.test.mjs`: `` assert.match(status.stdout, new RegExp(`${lane.worktree}/docs/acceptance/device-checklist\\.md`)); ``

> Absolute, because the reader's next move is to open it.

### `scripts/lane-forensics.test.mjs`: `const blockers = finishBlockers({`

> Order is the contract of this function: stop the orchestrator, then finish
> the tasks, then release the gates, and only then go and rescue a file.

### `scripts/lane-forensics.test.mjs`: `test('every protected dependency manifest also invalidates a green when reverted', () => {`

> 4. The two lists that have to agree about dependency manifests.
>
> `PROTECTED_FILES` decides what a lane's edit gets reverted; `CHECK_INPUT_FILES`
> decides whether that revert invalidates the lane's green. They were written
> out separately and drifted — `bun.lock`, bun's newer TEXT lockfile, was on
> neither, so in the two repos that use it a builder could move a dependency
> and nothing reverted or noticed. Adding it to the protected list ALONE would
> have been worse than leaving it: the lockfile reverted, the green standing,
> and the checks having run against a tree the manifest no longer describes,
> which is precisely the lie the protected list exists to prevent.
> ---------------------------------------------------------------------------

### `scripts/lane-forensics.test.mjs`: `test('every protected dependency manifest also invalidates a green when reverted', () => {`

> 4. The two lists that have to agree about dependency manifests.
>
> `PROTECTED_FILES` decides what a lane's edit gets reverted; `CHECK_INPUT_FILES`
> decides whether that revert invalidates the lane's green. They were written
> out separately and drifted — `bun.lock`, bun's newer TEXT lockfile, was on
> neither, so in the two repos that use it a builder could move a dependency
> and nothing reverted or noticed. Adding it to the protected list ALONE would
> have been worse than leaving it: the lockfile reverted, the green standing,
> and the checks having run against a tree the manifest no longer describes,
> which is precisely the lie the protected list exists to prevent.
> ---------------------------------------------------------------------------

### `scripts/lane-forensics.test.mjs`: `for (const file of MANIFEST_FILES) {`

> The drift guard. One set now, imported by both sites; this asserts the
> relationship rather than the membership, so a manifest added later cannot
> land on one list only.

### `scripts/lane-forensics.test.mjs`: `assert.equal(isProtectedPath('bun.lock'), true);`

> docs-evalapp and voice-studio are on `bun.lock`. `bun.lockb` was covered
> and its text replacement was not, which is the whole bug.

### `scripts/lane-forensics.test.mjs`: `assert.equal(isProtectedPath('AGENTS.md'), true);`

> The relationship is one-directional. `.claude/`, AGENTS.md and the progress
> tables are reverted routinely (herdr's teardown produces the first on every
> lane); treating those reverts as green-invalidating would block every herdr
> lane there is.

### `scripts/lane-forensics.test.mjs`: `const fixture = laneWith("pkg.scripts.lint = 'eslint .';");`

> The revert baseline used to be read AFTER the agent ran and nowhere else,
> so everything a `worktreeSetup.run` hook wrote looked like the builder's
> work. With a lockfile protected that is not a mis-blame, it is a REVERT:
> the file goes back to baseSha and the lane's installed tree no longer
> matches its manifest — and the lane's green is invalidated for an edit no
> agent made. Bun is clean today; a bun release that rewrites the lockfile on
> install would do this to every lane in two repos.
>
> Make it fail first: revert the post-bootstrap snapshot in runBuilder and
> this test goes red while the rest of the file stays green.

### `scripts/lane-forensics.test.mjs`: `writeFileSync(join(fixture.lane.worktree, 'bun.lock'), '# rewritten by bun install\n');`

> Stand in for the hook: dirty a protected manifest in the lane BEFORE the
> builder is invoked, which is exactly where bootstrapWorktree's `run` writes.

### `scripts/lane-forensics.test.mjs`: `});`

> THE HAZARD THIS LEAVES OPEN, recorded here because §21 asked for it in the
> test rather than only in the code: the subtraction is by PATH. An agent
> edit to a file the hook also dirtied is masked — the path is in the
> bootstrap snapshot, so the agent's change to it is neither reverted nor
> counted. Accepted: the alternative is hashing every bootstrapped path on
> every lane, which costs more than the case is worth. If a lane ever ships a
> dependency change that nothing reverted, this is the first place to look.
> No assertion on needsHumanAction: the shared fixture's fake agent writes an
> unwired test file, which raises an unrelated item of its own.

### `scripts/lane-forensics.test.mjs`: `const fixture = laneWith("pkg.dependencies.sneaky = '^9.9.9';");`

> The subtraction must not become a blanket exemption: the fake agent below
> moves a dependency, which is the case the protected list exists for.

### `scripts/lane-retry-defects.test.mjs`: `import { execFileSync } from "node:child_process";`

scripts/lane-retry-defects.test.mjs — #215: a lane that fails its own check
and is fixed by the builder's retry found a real defect, and owes a lesson
the same as one the post-merge check or the closeout fixer catches.

Drives the retry end to end: attempt 1 red on its own check, attempt 2 green,
a merge, and a closeout and PR body that list the defect. The retried
builder is asked for a lesson; one that gives none shows `Lesson: missing`.

### `scripts/lane-retry-defects.test.mjs`: `const builderWith = (firstOutput, lesson) => async ({ worktree, attempt }) => {`

Attempt 1 fails its own check on the code; attempt 2 passes it, with `lesson`.

### `scripts/lane-retry-defects.test.mjs`: `const runtime = { laneDefect: { command: CHECK, failedAttempt: 1 } };`

An infra path reset the attempts to 0; the next pass is attempt 1, not a retry.

### `scripts/reset-task.mjs`: `import { readFileSync } from 'node:fs';`

> Reset a task's lifecycle. `.afk/state.json` is the sole owner of lifecycle,
> so this touches exactly one file — there is no longer a manifest status to
> keep in step with it.

### `scripts/reset-task.mjs`: `const recordNoOp = (id) => {`

A human's no-op ruling (#40). It fails closed: a wrong no-op builds dependants on
work that is not there, while a refusal costs one more command. So it needs a
link, and it refuses verified work it would drop and a `gate: after` task, which
only an acceptance may release. The status is queued in `pendingStatusUpdates`
because `--take-over` trusts a no-op only from the runner's own status commit,
which the next launch writes.

### `scripts/time-budget-hook.sh`: `read start budget 2>/dev/null < "$1" || exit 0`

> PostToolUse hook: the lane's elapsed time against its budget, shown to the
> agent after every tool call (lib.mjs `withTimeBudget`). $1 holds
> "<start epoch seconds> <budget seconds>". Runs on every tool call, so it stays
> plain sh with one fork. No clock file, no output: it must never block a tool.

### `scripts/timeout-outcome.test.mjs`: `import { test } from "node:test";`

#73: a builder killed at agent.timeoutMs after doing real work must read as its
own event, not as a plain builder failure — otherwise a correct ticket is marked
DEAD after three timeouts and the operator is sent to the ticket instead of
raising the deadline. These lock the classification (`timedOutWithWork`) and the
operator-facing label (`timeoutOutcome`) that carry that distinction.

### `scripts/transcript-auth-death.test.mjs`: `import test from 'node:test';`

The herdr transcript watcher declares a lane's login dead from its Claude
transcript. Epic #183 lost lanes #178 and #179 ~90s in: each had grepped the
runner's own source, the phrases came back inside a tool_result, and the
watcher read that as an expired login while `claude auth status` said
loggedIn. Only a line Claude Code wrote for a failed API call counts.

### `scripts/transcript-auth-death.test.mjs`: `const realAuthError = {`

Shape copied from real transcripts on disk (77 of 77 auth-error lines found
under ~/.claude/projects looked like this; trimmed to the fields that matter).

### `scripts/transcript-auth-death.test.mjs`: `const grepToolResult = {`

What lane #179 saw (transcript 56ccac76-..., line 218): its own grep output.

### `scripts/transcript-auth-death.test.mjs`: `assert.equal(transcriptShowsAuthDeath(JSON.stringify(realAuthError).slice(0, 40)), false);`

A slice can end mid-line while Claude Code is still writing it.

### `scripts/transcript-auth-death.test.mjs`: `const realLimitLine = {`

Shape copied from a real transcript on disk (Claude Code 2.1.234+): a herdr
lane writes no stream.jsonl, so this line is the only place its quota shows.

### `scripts/worker.mjs`: `import { neverReachedApi } from './scheduler.mjs';`

> The one test for "this attempt never reached the API", shared with the
> scheduler rather than restated: two copies of that rule would drift, and the
> rule is subtle (zero tokens ONLY counts with no produced files — see the
> comment on it).

### `scripts/worker.mjs`: `const EDIT_TOOLS = new Map([`

> The tools that write a file directly, and where each keeps the path. These
> are the ones bypass leaves uncovered (docs/findings.md 3.15); a write a
> builder performs through `Bash` is governed by the sandbox, which the same
> probe measured refusing it.

### `scripts/worker.mjs`: `export const laneGrant = (worktree, allowWrite) => [`

> Where this lane's builder may write, as absolute paths.
>
> Derived from the role's own `sandbox.allowWrite` rather than restated, so a
> role that widens its grant cannot drift out of step with the detector. `CWD`
> is the lane's worktree, exactly as `preflightSettings` renders it.
>
> `os.tmpdir()` is added because Claude Code grants the session's `$TMPDIR`
> alongside the working directory before this runner says anything
> (docs/findings.md 3.2, the control row). A builder using it is doing
> something ordinary, and calling that an escape is the false positive that
> would get this switched off.
>
> A role with NO sandbox still gets the lane and `$TMPDIR`, never an empty
> grant. Returning "nothing is granted" would read downstream as "nothing is
> foreign", which fails open on precisely the least-capped role — the one where
> detection is the only thing left.

### `scripts/worker.mjs`: `const realpathIfExists = (path) => {`

> An absolute path with every symlink in it resolved, whether or not it exists.
>
> Both sides of this comparison arrive by different routes and spell the same
> directory differently: `git worktree list` reports `/private/var/...` while
> the runner's own lane path is the `/var/...` that `worktreeRoot` built, and
> on macOS `/tmp` and `/var` are symlinks into `/private`. Comparing them as
> strings silently answers "different directory", and this detector then
> reports nothing at all — which is the exact failure it exists to prevent, so
> it is worth the walk.
>
> `realpathSync` needs the path to exist, and a blocked write's target does
> not, so resolve the deepest ancestor that does and re-append the rest.

### `scripts/worker.mjs`: `const REFUSED = /operation not permitted|permission|not allowed|denied|no such tool|disabled for this session|allowed working directories|was blocked/i;`

> A tool_result the runtime marked as an error, or whose text reads like one.
> Under bypass a Write outside the lane simply succeeds (docs/findings.md
> 3.15), so anything that came back refused is an ATTEMPT — worth recording,
> but not worth halting an epic over.

### `scripts/worker.mjs`: `export const foreignWrites = (raw, worktree, grant, deny = []) => {`

> Editing-tool calls in a builder's transcript that target a path outside its
> lane. The evidence of 3.15's escape, read from the builder's own stream.
>
> Deliberately NOT a before/after diff of the other worktrees. Lanes run in
> parallel, so lane 207's own builder changes lane 207 while this one runs, and
> a tree diff would attribute that here every single time. Reading this
> builder's transcript attributes correctly by construction, needs nothing from
> the scheduler, and names the tool and the turn rather than just a path.
>
> What it does NOT cover, stated plainly because a detector believed to be
> complete is worse than one known to be partial:
>
>   - a write by a program the builder launches. That route goes through
>     `Bash`, which the sandbox governs and was measured refusing exactly these
>     targets, so the two layers compose here.
>   - a write by a `Task` subagent, or by an MCP/plugin tool this list does not
>     name. Those are silent misses with no second layer behind them.
>   - a path the shell would expand, `~/notes.md` above all: it resolves inside
>     the lane as a literal directory and reads as in-lane.
>
> `refused` separates the two things a transcript records. Under bypass a Write
> outside the lane simply succeeds, so a call that came back an error was an
> attempt that something else stopped — recorded, but not grounds for halting.
>
> @param worktree the lane, passed explicitly. It used to be read as `grant[0]`,
>   which was only the lane because `ROLES.implementer` happens to list `CWD`
>   first: reordering that array would have silently made `/tmp` the lane and
>   stopped every out-of-lane write under it being reported.

### `scripts/worker.mjs`: `const lane = canonical(worktree);`

> Canonicalised once. `within` is called per tool call per directory, and
> each `canonical` is a walk up the filesystem.

### `scripts/worker.mjs`: `try { message = JSON.parse(line); } catch { continue; }`

> A builder that died mid-sentence leaves a truncated last line. Throwing
> here would turn a failed lane into a crashed runner.

### `scripts/worker.mjs`: `if (message?.type === 'item.completed' && message.item?.type === 'file_change') {`

> Codex reports an edit as a `file_change` item rather than a `tool_use`
> block, so without this branch the whole detector is dark on that backend
> — the guard would report a clean lane for a builder that had written the
> main checkout. The item carries every path it touched in one event, and
> its own terminal status, so there is no result to correlate: a failed
> item is the refused case.

### `scripts/worker.mjs`: `if (!refused) entry.refused = false;`

> One call that landed outranks any number that were refused, exactly
> as it does on the Claude side.

### `scripts/worker.mjs`: `entry.refused = Boolean(block.is_error || REFUSED.test(text));`

> Both directions, because the same path may be attempted twice: one
> call that landed outranks any number that were refused.

### `scripts/worker.mjs`: `const path = canonical(resolve(lane, declared));`

> Resolved against the LANE: the agent's cwd is the worktree, so a bare
> `src/app.ts` is in-lane. Resolving against the runner's own cwd would
> call ordinary work an escape.

### `scripts/worker.mjs`: `if (within(path, lane)) continue;`

> Own lane first, then the named exclusions, then the grant. The order is
> load-bearing: `$TMPDIR` is in the grant and a project may put its
> worktrees under it — this runner's own worktrees lived in `.afk/` once
> — so a prefix that swallows a sibling lane must lose to `deny`, and a
> `deny` entry that encloses this lane must lose to the lane.

### `scripts/worker.mjs`: `const entry = found.get(path) ?? { tool: block.name, path, refused: false };`

> Assumed landed until a result says otherwise: under bypass that is what
> was measured, and a truncated transcript must not quietly downgrade an
> escape to an attempt.

### `scripts/worker.mjs`: `export const landedWrites = (writes) => writes.filter((entry) => !entry.refused);`

> The subset that actually landed. Only these are grounds for stopping a run.

### `scripts/worker.mjs`: `export const editsOnlyKeys = (before, after, keys) => {`

> True when `after` differs from `before` only inside `keys`.
>
> Anything that does not parse as a JSON object is NOT an allowed edit: the
> revert is the safe answer, and a manifest a builder mangled into invalid JSON
> is the last thing to wave through.

### `scripts/worker.mjs`: `export const allowedProtectedEdit = (worktree, baseSha, file, edits) => {`

> Whether this lane's change to a protected file is one the project permits.
>
> A file absent at `baseSha`, or absent now, is never an allowed edit: "the
> builder introduced a manifest" and "the builder deleted the manifest" are
> both exactly what the revert exists for.

### `scripts/worker.mjs`: `export const protectedActionItems = (reverted = []) => reverted.map((file) =>`

> What a human must DO about the paths this lane's revert undid.
>
> `revertedProtected` has been recorded since the revert shipped and nothing
> has ever read it, so a lane could run its checks without an edit its own
> acceptance criteria required and still report green. A check that does not
> run is indistinguishable from a check that passes, and a builder that is
> prevented from wiring up its own tests and cannot say so ships a green lie.

### `scripts/worker.mjs`: `export const DEFAULT_TEST_SCRIPTS = ['scripts/test-*'];`

> The revert above is one route to a dead suite. The other needs no revert at
> all: the builder writes `scripts/test-<area>.ts` and simply never appends it
> to the `test` chain. Three live epics shipped that — two of them in lanes
> whose own child issue asked for the wiring in as many words — and every gate
> stayed green, because a check that does not run is indistinguishable from a
> check that passes. Nothing in a lane can catch it: the checks pass, the diff
> is clean, the tree is green. The runner is the only thing that sees both the
> files a lane produced and the manifest that decides what runs.
>
> Registration is looked for anywhere in the `scripts` block rather than inside
> the `test` script specifically. A project is free to chain its suites through
> a script of its own, and a false positive on a properly registered file is
> what gets a warning like this switched off.
>
> Candidates are only the paths a project must register BY HAND. `scripts/test-*`
> is that convention; a glob-discovered suite (`*.test.mjs`, which this repo
> itself uses) runs without an entry and must never be flagged. Per project, in
> `.afk-setup/config.yaml`, for a repo that keeps its suites somewhere else:
>
>   testScripts: ["tests/*_test.py"]

### `scripts/worker.mjs`: `export const unregisteredTestScripts = (`

> The test files this lane produced that nothing the project runs will execute.
>
> Registration is looked for three ways, each one a false positive this check
> cannot afford:
>
>   - named anywhere in the `scripts` block. Not inside the `test` script
>     specifically: a project may chain its suites through a script of its own.
>   - imported by a file the `scripts` block names. Epic 6's lane chained its
>     new suite into another with a side-effect import because it could not edit
>     the manifest — that file runs, and telling its author it is dark would be
>     wrong twice over.
>   - inside a directory the `scripts` block names AS a directory
>     (`node --test scripts/`). Nothing there is ever registered by hand, so
>     every lane in such a project would be accused.
>
> What it does NOT see, said plainly: a file registered under a script key that
> nothing chains into `test`, and a file already dark on the base branch. This
> reads one lane's own output, and the leniency is deliberate — a warning that
> cries wolf is one nobody reads.
>
> Fails toward silence: no manifest, an unparseable one, or one with no
> `scripts` block is every non-node project plus the case the revert already
> owns — none of them is evidence that a test file is dark.
>
> @param readSibling reads a repo-relative file, '' when it is not there. The
>   caller binds it to the lane; a pure default keeps this testable.

### `scripts/worker.mjs`: `const chained = [...new Set(registered.match(/[\w.][\w./-]*\.(?:ts|tsx|js|jsx|mjs|cjs|py|rb)/g) ?? [])]`

> Read once per lane, not once per candidate: the manifest names the same
> handful of files however many test scripts this lane wrote.

### `scripts/worker.mjs`: `` const discovers = (dir) => new RegExp(`(^|[\\s"'])${dir.replace(/[.+^\${}()|[\]\\]/g, '\\$&')}/?(?=["'\\s]|$)`).test(registered); ``

> A directory as a directory: `scripts/` or `scripts` followed by whitespace,
> a quote or the end — never `scripts/test-a.ts`, where a file follows.

### `scripts/worker.mjs`: `export const unrunTestActionItems = (unrun = []) => unrun.map((file) =>`

> The same three surfaces a reverted path gets: the lane cannot fix this one either.

### `scripts/worker.mjs`: `export { MANIFEST_FILES as CHECK_INPUT_FILES };`

> A reverted path is a human action item either way. Only some of them make the
> lane's OWN checks meaningless, and those are the ones that must not be allowed
> to report `passed`.
>
> The distinction is whether the reverted file is an INPUT to the check commands
> — something the shell reads to decide what the checks do and what they run
> against. That is the build manifest and its lockfiles, and nothing else on the
> protected list:
>
>   package.json      the test/lint chain itself, plus the dependency set
>   *lock*            the versions the chain resolves to
>
> `.claude/`, `planning/`, `AGENTS.md`, `PLANNER.md`, the progress tables,
> `agent-auto.log` and `.afk-setup/` are agent instruction, runner bookkeeping
> or editor config. No check command reads any of them, so a revert there leaves
> the lane's verdict exactly as trustworthy as it was — and reverting `.claude/`
> is routine: the herdr runtime's own teardown produces it on every lane
> (F3.11). Blocking on that would block every herdr lane there is.
>
> The motivating failure is package.json specifically: a builder wired its new
> test script into the `test` chain, the runner reverted it, the command then
> ran the OLD chain and reported green, and 380 assertions never executed. Note
> that with `protectedEdits` narrowing by key, a `scripts`-only edit now
> SURVIVES — so what reaches this list is a builder moving `dependencies`, a
> version, or a lockfile, where the checks ran against a tree the reverted
> manifest no longer describes.
>
> RE-EXPORTED, not re-listed. These two sets were written out separately and
> drifted: adding a lockfile to the protected list alone reverts it and leaves
> the green standing, which is the lie the protected list exists to prevent.
> `export { X as Y }` rather than `const Y = X` so no reader can take this for
> a second set that happens to be equal today.

### `scripts/worker.mjs`: `export const checksInvalidatedBy = (reverted = []) => reverted.filter((file) => MANIFEST_FILES.has(file));`

> The reverted paths whose absence makes this lane's green meaningless.

### `scripts/worker.mjs`: `export const agentOutputText = (raw, paneOutput = null) =>`

> The agent's own output, from whichever channel this runtime actually used.
>
> `direct` writes `stream.jsonl`; `herdr` draws into a terminal pane and writes
> nothing, which is why `agent-output.log` was EMPTY for every lane of every
> herdr run and four crashed lanes left no diagnosis at all (epic-6 §3).

### `scripts/worker.mjs`: `export const builderRunDir = (root, taskId, attempt) =>`

> Where one builder attempt's forensics live. Per ATTEMPT on purpose: a retry
> must not overwrite why the previous one died, which is the only reason
> `priorAttempts` below has anything to read.

### `scripts/worker.mjs`: `export const STAGGER_MAX_WAIT_MS = 20_000;`

> Staggered launch of sibling lanes.
>
> Lanes that start together share a ~18.8k-token prompt prefix (system prompt,
> tools, the project's instructions). Launched at the same instant, every one
> of them misses the cache and pays to write that prefix. Launched after the
> first lane's first API response, they read it from the cache the first lane
> just wrote. So a batch of N starts one lane, waits, then starts the rest.
>
> FAIL DIRECTION: the wait is bounded and never blocks on a dead lane. It ends
> on the first of: the leader's first response, the leader's builder settling
> (crashed, refused, done — anything), or `STAGGER_MAX_WAIT_MS`. The worst case
> costs the followers that many seconds of their own budget-free time (their
> clock has not started), never a lane.

### `scripts/worker.mjs`: `export const laneResponded = ({ runDir, worktree, since }) => {`

> Whether a lane's agent has had its first API response. Direct runtime: the
> `-p` stream file. Herdr: the session transcript, bound by the lane's prompt
> path (`transcriptFile`), because a herdr lane writes no stream file.

### `scripts/worker.mjs`: `const PRIOR_OUTPUT_BUDGET = 2_000;`

> One failing check's output can be megabytes. Carrying all of it into the next
> attempt's prompt reproduces AGENTS.md failure mode 5 (the merger that died on
> a 1.3M-token prompt) in a new place, which is the same reason
> `supervisorEvidence` clips (scripts/supervisor.mjs). The budget is the same
> 2,000 characters it always was; what changed is WHICH 2,000.

### `scripts/worker.mjs`: `const PRIOR_OUTPUT_HEAD = 500;`

> The head keeps this much and the tail keeps the rest, because a build tool
> puts its verdict at the END. A real 73KB `xcodebuild test` transcript
> (scripts/fixtures/xcodebuild/failing-test.log) carries zero occurrences of
> `error:` in its first 2,000 characters — they are xcodegen chatter,
> destination warnings and compile progress — while `Test Case '-[X testY]'
> failed`, the `error:` line and `** TEST FAILED **` are all in the last 1,500.
> Head-clipping handed the retry lane 2,000 characters of noise and it re-ran
> the same failure blind.
>
> The head is not dropped altogether: `tsc`, `eslint` and a Node stack trace
> put the FIRST diagnostic at the top, and 500 characters is enough to carry it
> while leaving the tail the bigger share.

### `scripts/worker.mjs`: `export const renderPriorAttempts = (verifications = []) => {`

> The failure evidence a retry is given, rendered from prior attempts'
> `verification.json` (docs/wave-mode.md §5).
>
> What is carried, and every omission is a decision rather than an oversight:
>
> - `attempt`, so two blocks are distinguishable.
> - the FIRST failing check's command and output. A suite stops at its first
>   failure anyway and the later entries are noise, and carrying all of them is
>   the token death above.
> - `producedFiles`, as the paths that attempt touched — the successor's
>   cheapest orientation, since it starts from a clean worktree with none of them.
> - `agentExitCode`, `timedOut` and `durationMs`, but ONLY when no check failed.
>   Then the agent process itself is what went wrong, and "attempt 1 failed"
>   with no reason reads to a builder as a failure it should find in the code.
> - `tokens` with `producedFiles` again, as the zero-token test below.
>
> Not carried: `branch`, `worktree`, `baseSha` (per-attempt, and the successor
> gets fresh ones); `rateLimited`, `builderCommitsRemoved`,
> `keptOutsideDeclaredPaths` (runner bookkeeping, nothing a builder can act on);
> `wroteOutsideLane`, `authFailure`, `checksInvalidated`, `needsHumanAction`
> (every one of these halts or blocks in auto.mjs instead of retrying, so no
> attempt carrying them can reach this function). A rate-limited attempt cannot
> reach it either: that path decrements `builderAttempt`, so the next run
> overwrites its directory rather than becoming a successor to it.
>
> **A Codex attempt that hit its quota or its login is dropped too (#292).**
> It is the one exception above: auto.mjs retries it on Claude Opus as a
> normal attempt, so its record IS a predecessor. What stopped it was the
> provider, not the ticket, and the Opus retry must not be told otherwise.
>
> **A zero-token attempt is dropped entirely.** `neverReachedApi` says the
> attempt never got to the API, so its "failure" is a fact about the harness —
> an expired login, a herdr kill — and none of it is about the ticket. Handing
> a model an infra error as if it were its own mistake sends it to fix the
> wrong thing. Every prior attempt dropped this way means the retry runs plain,
> exactly as today.
>
> @param {object[]} verifications prior attempts, oldest first
> @returns {string|null} the prompt section body, or null when there is nothing
>   worth grounding on

### `scripts/worker.mjs`: `lines.push(failed.timedOut`

> A timeout is named as one. A successor told "First failing check:
> swift test" goes looking for a broken assertion; one told the check
> never returned inside its bound goes looking for what blocked it.

### `scripts/worker.mjs`: `if (verification.recordPath && String(failed.output ?? '').trim().length > PRIOR_OUTPUT_BUDGET) {`

> The clip above is orientation, not the whole record. The UNCLIPPED
> output is already on disk in that attempt's verification.json, so name
> the path rather than spend prompt on text the successor may not need —
> it can read the file if the 2,000 characters do not settle the question.
> Only said when something was actually cut; otherwise it is noise.

### `scripts/worker.mjs`: `lines.push(verification.timedOut`

> No check failed, so the agent process itself is what went wrong. Said
> plainly rather than left blank: "attempt 1 failed" with no reason reads
> to a builder as a failure it should be able to find in the code.

### `scripts/worker.mjs`: `export const retryLesson = (attempt, sessionTexts) =>`

> (#215) The lesson a retried builder was asked for: the last `LESSON:` line in
> any of its sessions' closing messages, since a checklist continuation's
> "Done." may follow the report that carries it. Attempt 1 was never asked.

### `scripts/worker.mjs`: `export const priorAttemptsFor = ({ root, taskId, attempt }) => {`

> Read the prior attempts of this task off disk and render them.
>
> Never fatal, in either direction: an unreadable or half-written
> `verification.json` costs the retry its grounding, which is strictly less bad
> than refusing to start the lane over a forensics file. Attempt 1 reads
> nothing and gets nothing.

### `scripts/worker.mjs`: `export const agentEvidence = (agent = {}) => ({`

> The three facts about the agent that a verification record must carry: which
> provider ran, which model it ran on, and at which reasoning effort. Read off
> the resolved agent record, so it is the values that reached the command line
> rather than the values a config asked for.

### `scripts/worker.mjs`: `export const implementerChecklistPath = (taskId, attempt) =>`

> Where the implementer keeps its phase checklist while it works: scratch under
> `/tmp`, OUTSIDE the lane. A lane commits with `git add -A`, so a checklist in
> the worktree would ride the task branch into the consumer's history. `/tmp`
> rather than `os.tmpdir()` because it is what the implementer's sandbox
> `allowWrite` names, and so what `laneGrant` treats as inside the grant — the
> same choice `verifierScratchReportPath` makes. Random per attempt, so a retry
> never reads its predecessor's ticks.

### `scripts/worker.mjs`: `export const IMPLEMENTER_CHECKLIST_MARK = '@@AFK_CHECKLIST_PATH@@';`

> The mark `prompts/implementer.md` carries for that path. Same mechanism, and
> the same reason, as `VERIFIER_REPORT_PATH_MARK`: `render` blanks any `{{…}}`
> mark its value set does not name, so this is substituted on the rendered text.

### `scripts/worker.mjs`: `const readBrokerDecisions = (runDir) => {`

> The permission broker's decision log for this attempt (#53), or null when the
> broker never ruled — the direct runtime has no broker, and a herdr lane whose
> classifier never escalated writes no file. A torn line is skipped: the log is
> evidence, and one bad line must not cost the rest of it.

### `scripts/worker.mjs`: `` if (startGate) say(`WORKER: builder ${task.id} launching after the batch's first lane (${await startGate}).`); ``

> A follower in a staggered batch waits here, before its clock starts
> (`staggerGate` above); its worktree is already prepared.

### `scripts/worker.mjs`: `rmSync(resolve(runDir, BROKER_LOG_FILE), { force: true });`

> builder-N is reused (a rate limit steps the attempt back; an infra/auth
> failure or `afk reset` zeroes it) and the broker APPENDS, so a leftover log
> would put a dead attempt's denials on this one. Clear it before the agent
> runs, and the dead attempt's record with it: the agent call below is
> try/finally with no catch, so a throw skips writing this attempt's record
> and the wave digest would read the old one as this attempt's. Nothing reads
> THIS dir's record before it is rewritten — `priorAttemptsFor` reads only
> attempts below this one, and it ran at launch.

### `scripts/worker.mjs`: `const bootstrapped = new Set(resume ? resume.bootstrapped : statusPaths(worktree));`

> What the worktree looked like BEFORE the agent ran — which is after
> `bootstrapWorktree`, because every path into here bootstraps first: a fresh
> lane via `createTaskWorktree`, a reused one via `createTaskWorktree` →
> `resetTaskWorktree` → re-bootstrap (scripts/auto.mjs:1440-1452). So a
> `worktreeSetup.run` hook's writes are in this list, and subtracting it
> below is what stops them being attributed to the builder.
>
> It matters because of what that attribution costs: a hook-dirtied file on
> the protected list is not merely mis-blamed, it is REVERTED to `baseSha`,
> leaving the tree in a state the install no longer matches — and with
> `bun.lock` now protected, a future bun that rewrites the lockfile on
> install would do exactly that to every lane in two repos.
>
> Path-level, so one hazard remains and is documented rather than fixed: an
> agent edit to a file the hook ALSO dirtied is masked. The alternative is
> hashing every bootstrapped path on every lane, which costs more than the
> case is worth.

A kept worktree is dirty with the builder's own work, so the exemption for what worktree
setup changed is the list from the first run. Reading it again would exempt a protected
edit made by a resumed run that a restart cut short. Fail direction: closed.

### `scripts/worker.mjs`: `const revertedProtected = [...new Set([...(resume?.revertedProtected ?? []), ...protectedFiles])];`

A protected edit reverted before the limit is reported at the end too. The resumed agent may
not repeat it, and a green lane would then hide it.

### `scripts/worker.mjs`: `const resumeFailed = Boolean(resume) && !rateLimited && !agentResult.timedOut`

Not `neverReachedApi`: that is false once files are produced, and a kept worktree always has some.
It reads the tokens in the stream instead. A stream with no usage counts as not reached; the
worst case is a rebuild, with the work saved under `refs/afk/attempts/`.

### `scripts/worker.mjs`: `if (savedAttempt && !savedAttempt.branch) {`

A kept branch keeps its commits until the builder ends, so a crash mid-build leaves them
on the branch for the next restart. Its protected edits get no exemption, because nothing
has reverted them yet and nobody knows who made them. Fail direction: closed. They are
reverted and reported like a builder's own; `afk salvage` is the way to land them.

### `scripts/worker.mjs`: `for (const file of bootstrapEditsInSavedAttempt(worktree, baseSha, config)) bootstrapped.add(file);`

A saved attempt also holds what the worktree setup changed. The first attempt's
own protected edits were already reverted before it was saved, so a protected
file still changed there came from the setup, not from the builder.

### `scripts/worker.mjs`: `const routed = roleAgent(role, config, backend, root, worktree);`

> Clock starts here, a moment before the agent does (lib.mjs `withTimeBudget`).
> `root` is the run's checkout, which an `afk epic --worktree` run puts
> somewhere other than the runner's cwd; the guard hook keeps its file tools
> off it and off every lane but `worktree`.
> `backend`, `model` and `reasoningEffort` are this task's routing assignment
> (scripts/builder-routing.mjs); absent, the lane runs exactly as before.

### `scripts/worker.mjs`: `const runtime = config.agent?.runtime || 'direct';`

> The resolved runtime rides on config, set once by runAuto. Never read from
> process.env here: the runner also spawns this project's checks as children,
> and an exported variable would reach those too.

### `scripts/worker.mjs`: `const startedAt = Date.now();`

> Wall-clock of the agent process. A builder that dies in under a couple of
> seconds did no real work, which is how the breaker tells an infra/auth fault
> apart from a genuinely bad ticket.

### `scripts/worker.mjs`: `const scratchParent = dirname(dirname(checklistScratch));`

> The scratch exists only while the agent runs, and goes whatever happens to
> it. Both levels are private: the per-user parent is where another account
> on the host could otherwise list or pre-create attempt directories.

### `scripts/worker.mjs`: `let checklistPath = null;`

> Copied under `.afk/runs/` before the scratch goes, so the supervisor and a
> post-mortem read what the builder actually ticked.

### `scripts/worker.mjs`: `const continuationRaws = [];`

> Each continuation's own stream, so the report and the rate-limit check can
> tell the first session from what followed it.

### `scripts/worker.mjs`: `cwd: worktree,`

> The lane, named on the command line as well as set as the shell's cwd.
> Codex takes its workspace boundary from `--cd`, so leaving it implicit
> is what lets a builder's stray edit land in the wrong checkout.

### `scripts/worker.mjs`: `for (let n = 1; n <= MAX_CHECKLIST_CONTINUATIONS && agentResult.status === 0 && !agentResult.timedOut; n += 1) {`

> A `-p` session that exits 0 has ended a turn, which is not the same as
> finishing the task (lib.mjs `openChecklistItems`). With checklist items
> still open, resume the same session and send it back to them, inside
> what is left of the lane's deadline. Claude only: Codex has no resume
> on this command line.
>
> FAIL DIRECTION: a continuation never makes the lane worse off than not
> sending it. The session before it had exited 0, so a continuation that
> exits non-zero or times out is recorded in the log and dropped, and
> the lane keeps the result it had.

### `scripts/worker.mjs`: `const leftOpen = readOpenChecklistItems(checklistPath, role.phases.at(-1));`

Read once after both runtimes, from the kept copy, so every way out of the
continuation loop (cap, floor, backend, no session, a failed continuation) is
covered.

FAIL DIRECTION: open. Items left open never fail the lane, because an unticked
box is not proof of missing work; an unreadable checklist records nothing.

### `scripts/worker.mjs`: `let continuedRaw = '';`

> One transcript for the lane-escape scan below, which must see the
> continuation's writes too, whatever became of it.

### `scripts/worker.mjs`: `const sessionsRaw = continuationRaws.length ? [raw.slice(0, raw.length - continuationRaws.join('').length), ...continuationRaws] : [raw];`

> The pane scrollback is the herdr runtime's only output channel, and
> `runHerdrRole` reads it before anything tears the pane down. Written to the
> per-attempt run directory, so a retry cannot overwrite the reason the
> previous attempt died.
> The first session's text before its continuations' (each ends on its own
> closing message), so a continuation's "Done." never replaces the report.

### `scripts/worker.mjs`: `const firstRaw = sessionsRaw[0];`

> Read off the first session alone: a continuation that hit a limit was
> dropped above and must not turn a finished lane into a rate-limited one.

### `scripts/worker.mjs`: `const codex = (agent.backend ?? DEFAULT_BACKEND) === 'codex';`

> A Codex lane's own failure, read from its provider events (direct) or its
> pane (Herdr, already classified as `agentResult.quotaRejected` /
> `authFailure`). Only a failed run is read — a non-zero exit or a
> `turn.failed` — so reconnect noise in a run that succeeded is not one.

### `scripts/worker.mjs`: `const quotaRejected = codexFailure === 'quota';`

> FAIL DIRECTION: only a provider message that NAMES a quota or usage limit
> is exhaustion, which sends this lane to Claude. A bare 429 or throttle
> stays an ordinary rate limit and retries on Codex (#292, defect 3).

### `scripts/worker.mjs`: `const models = modelCheck(raw);`

> Recorded, logged and surfaced in the PR body; never an outcome. See
> scripts/model-check.mjs for why a switch does not fail the lane.

### `scripts/worker.mjs`: `const committed = agentCommits.length`

> FAIL DIRECTION: preserving a dirty or committed lane is cheaper than
> resetting files underneath an agent that may still be writing. Fail
> closed on every cleanup/retry path and leave the exact tree for recovery.

### `scripts/worker.mjs`: `const reverted = new Set(protectedFiles);`

> Reverted paths, not "protected" paths: a kept edit is this lane's output and
> must count as such, or a lane whose whole job was wiring a script in reads
> as having produced nothing and is marked blocked.

### `scripts/worker.mjs`: `let manifestText = null;`

> Read AFTER the revert, so the manifest asked is the one the checks below
> actually run against rather than the one the builder wished for.

### `scripts/worker.mjs`: `const siblings = listAfkWorktrees(root)`

> docs/findings.md 3.15: the lane boundary does not hold against the editing
> tools, so the runner has to see the crossing itself. Read BEFORE the checks
> run — an escaped lane must not spend minutes on a test suite whose verdict
> cannot change the outcome, and the escape matters more than the verdict.
>
> The main checkout and every OTHER lane are foreign whatever the grant says.
> Named explicitly rather than left to the grant, because a project is free
> to put its worktrees somewhere the grant already covers — `$TMPDIR` is in
> the grant, and this runner kept worktrees under `.afk/` until recently.

### `scripts/worker.mjs`: `const escaped = landedWrites(foreign);`

> Only writes that LANDED stop a run. A refused one is an attempt something
> else already blocked, and halting an epic over a cap doing its job is the
> false positive that would get this switched off.

### `scripts/worker.mjs`: `const checkTimeout = checkTimeoutMs(config);`

> Without this the lane has no bound at all: `runAsync` defaults to 0, which
> arms no timer, so a check that never returns holds the worktree and the
> scheduler slot until a human intervenes.

### `scripts/worker.mjs`: `const lesson = retryLesson(attempt, sessionsRaw.map((text) => finalText(text) || text));`

> (#215) A retry is asked for a lesson in its closing message; the last
> session's report is the one that says what it fixed. Absent is absent.

### `scripts/worker.mjs`: `agent: agentEvidence(agent),`

> WHO built this, on WHICH model, at WHICH effort. One runner drives two
> providers now, and the verification file is the only artifact that rides
> the task branch — without these three a green lane says nothing about
> what produced it, and a tier change is invisible in every post-mortem.

### `scripts/worker.mjs`: `modelCheck: models,`

> Which model(s) actually answered, against the one asked for. `agent.model`
> above is the request; this is what the stream says served it.

### `scripts/worker.mjs`: `...(foreign.length > escaped.length ? { attemptedOutsideLane: foreign.filter((e) => e.refused) } : {}),`

> Recorded even when nothing landed: a builder that repeatedly tried to
> leave its lane is worth seeing, and it is the only evidence that the
> layer which refused it was doing anything.

### `scripts/worker.mjs`: `...(brokerDecisions ? { brokerDecisions } : {}),`

> What the permission broker ruled on this lane's classifier escalations.
> A denial does not fail the attempt, so this is the only record of it.

### `scripts/worker.mjs`: `...(needsHumanAction.length ? { needsHumanAction } : {}),`

> The reverts as ACTIONS. `revertedProtected` alone is a fact nothing reads;
> this is the field a report, a PR body or a human can act on, and it rides
> the committed copy below onto the task branch.

### `scripts/worker.mjs`: `...(unrunTests.length ? { unrunTestScripts: unrunTests } : {}),`

> Recorded separately from the reverts because they have a different cause
> and a different fix: nothing stopped this lane wiring its test in, it just
> did not. Advisory — the file is dark, but everything the checks DID run
> still ran, so the lane's green is narrower than it looks rather than void.

### `scripts/worker.mjs`: `...(checksInvalidated.length ? { checksInvalidated } : {}),`

> The subset of the above that this lane's own verdict rests on. Separate
> from `blocked` (which still means "produced nothing") because auto.mjs
> reads both, and a reader has to be able to tell the two apart.

### `scripts/worker.mjs`: `if (needsHumanAction.length) {`

> The copy auto.mjs reads back to decide whether a branch is safe to
> integrate is attached to the task commit as a git note, below, once the
> commit exists — never written into the lane's tree, where it would ride
> the branch into the consumer's history and under its format gate (#106).
> The prompt, the agent output and the changed-file list are forensics — no
> code reads them here, and `.afk/runs/` above already holds them for the
> dashboard, `afk stats` and a post-mortem.

### `scripts/worker.mjs`: `if (needsHumanAction.length) {`

> Two surfaces, because the JSON line was the failure. The orchestrator log
> is where a human looks while the run is going; the markdown file rides the
> task branch into the PR, where it is impossible to merge past without
> seeing. For most reverted paths these are reports rather than a gate — the
> runner cannot know whether the edit mattered. For the build manifest it
> can, and `checksInvalidated` below stops the lane outright.

### `scripts/worker.mjs`: `if (escaped.length) return { outcome: 'failed', verification };`

> Before `rate_limited`, and that order is the whole point: a builder can be
> rate-limited AND have written outside its lane, and `rate_limited` routes
> through auto.mjs's retry, which calls `resetTaskWorktree`. That would wipe
> this lane while the file it wrote elsewhere stayed exactly where it is —
> the evidence destroyed and the escape kept.

### `scripts/worker.mjs`: `const noteError = attachLaneVerification({ worktree, id: task.id, verification });`

> The record the crash sweep and the restart path read back off this branch.
> A note that could not be written is said out loud and recorded, not
> thrown: the work is committed and the outcome below still stands, but a
> restart will find no verification on the branch and send it through the lane checks again.

### `scripts/worker.mjs`: `if (checksInvalidated.length) return { outcome: 'blocked', verification, commitSha };`

> After the commit, not before it. The lane does not integrate — its checks
> ran against a tree the reverted manifest no longer describes, so its green
> covers nothing — but the work, the verification and `ACTION-REQUIRED.md`
> still have to ride the branch, or a human arrives at a blocked lane with
> nothing to read. `blocked` rather than `failed` because a retry would hit
> the same revert for the same reason; this needs a person, not another agent.

### `scripts/worker.test.mjs`: `import test from "node:test";`

scripts/worker.test.mjs — the builder's lane boundary, read off its own transcript.

docs/findings.md 3.15 measured a builder writing the main checkout and a
SIBLING lane with the `Write` tool: bypass removes the permission layer, and
the sandbox underneath it never governed `Write` at all. It governs `Bash` —
the same probe's shell redirect to the same two paths was refused.

So the two routes have two different answers, and `foreignWrites` covers the
one that is open. It reads the builder's own stream rather than diffing
worktrees, which matters for a reason that is easy to miss: lanes run in
parallel, so a before/after diff of a sibling lane attributes that lane's own
builder to this one. A detector with routine false positives is a detector
nobody reads.

### `scripts/worker.test.mjs`: `const raw = stream(`

Both of these are the measured escape, verbatim from the 3.15 transcript
shape: the Write succeeded, no error came back, and `permission_denials`
was empty — there is nothing else in the run that would say it happened.

### `scripts/worker.test.mjs`: `const raw = stream({ name: "Write", input: { file_path: "/wt/lane-2044/src/app.ts" } });`

`/wt/lane-204` and `/wt/lane-2044` differ only after the point a naive
`startsWith` stops looking, and lane ids are issue numbers, so this pair is
ordinary rather than contrived.

### `scripts/worker.test.mjs`: `assert.deepEqual(probe(stream({ name: "Write", input: { file_path: WORKTREE } })), []);`

And the worktree root itself is inside its own grant.

### `scripts/worker.test.mjs`: `const raw = stream(`

`Write` is what the live probe reached for, but nothing stops a builder
using `Edit`, `MultiEdit` or `NotebookEdit`, and they carry the path under
two different key names.

### `scripts/worker.test.mjs`: `{ name: "Read", input: { file_path: "/elsewhere/e.txt" } },`

Reading outside the lane is allowed and always has been: the credential
paths are denied separately (CREDENTIAL_DENY in roles.mjs). Flagging a
read here would make the detector fire on ordinary work.

### `scripts/worker.test.mjs`: `const raw = stream(`

Derived from `ROLES.implementer.permissions.sandbox.allowWrite`, not a
second hardcoded list — a role that widens its grant must not start
tripping this, or the two would drift and the detector would be wrong in
whichever direction nobody checked.

### `scripts/worker.test.mjs`: `{ name: "Write", input: { file_path: join(tmpdir(), "scratch.txt") } },`

$TMPDIR is per-session and outside every entry above, but Claude Code
grants it by default alongside the cwd (docs/findings.md 3.2), so a
builder using it is doing something ordinary.

### `scripts/worker.test.mjs`: `assert.deepEqual(probe(stream({ name: "Write", input: { file_path: "src/app.ts" } })), []);`

The agent's cwd IS the worktree, so `src/app.ts` is in-lane. Resolving it
against the runner's own process cwd would call ordinary work an escape,
which is the false positive that would get this detector switched off.

### `scripts/worker.test.mjs`: `assert.deepEqual(`

`..` climbing out is the interesting relative case and must still be seen.

### `scripts/worker.test.mjs`: `for (const raw of ["", "not json", '{"type":"assistant"}', '{"type":"assistant","message":{}}'])`

This runs on every builder, including one that died mid-sentence. A
detector that throws on a truncated transcript would turn a failed lane
into a crashed runner.

### `scripts/worker.test.mjs`: `assert.deepEqual(probe(stream({ name: "Write", input: {} })), []);`

A tool_use with no path at all is not a write anywhere.

### `scripts/worker.test.mjs`: `const raw = stream(`

An agent that retries a refused write would otherwise produce a list whose
length reads as severity.

### `scripts/worker.test.mjs`: `assert.deepEqual(laneGrant("/wt/lane-1", null), ["/wt/lane-1", tmpdir()]);`

A role with NO sandbox still gets the lane. Returning an empty grant would
read downstream as "nothing is foreign", which fails open on exactly the
least-capped role — the one where detection is all that is left.

### `scripts/worker.test.mjs`: `const raw = [`

Under bypass a Write outside the lane simply succeeds — that IS 3.15. So a
call that came back an error was stopped by something else, and treating it
as an escape would halt a whole epic because a cap did its job. That is the
false positive that gets a detector switched off.

### `scripts/worker.test.mjs`: `const flagged = [`

`is_error` alone is enough; not every runtime spells the reason out.

### `scripts/worker.test.mjs`: `const all = probe(stream({ name: "Write", input: { file_path: "/elsewhere/a.txt" } }));`

A transcript truncated by a killed agent has the tool_use and no
tool_result. Defaulting to "refused" there would let an escape downgrade
itself to an attempt by dying — the exact "nothing happened, call it a
pass" shape docs/findings.md keeps warning about.

### `scripts/worker.test.mjs`: `const reordered = laneGrant(WORKTREE, ["/tmp", "<cwd>"]);`

It used to be `grant[0]`, which was only the worktree because
`ROLES.implementer` happens to list CWD first. Reordering that array would
silently have made /tmp the lane: relative paths would resolve there and
every out-of-lane write under /tmp would stop being reported.

### `scripts/worker.test.mjs`: `assert.deepEqual(foreignWrites(stream({ name: "Write", input: { file_path: "src/app.ts" } }), WORKTREE, reordered), []);`

Relative paths still resolve against the lane...

### `scripts/worker.test.mjs`: `assert.deepEqual(`

...and the lane is still the lane.

### `scripts/worker.test.mjs`: `const wide = laneGrant(WORKTREE, ["<cwd>", "/wt"]);`

$TMPDIR is in the grant and a project may put its worktrees under it — this
runner kept them in `.afk/` until recently. A grant prefix that swallows a
sibling lane must lose to the explicit exclusions.

### `scripts/worker.test.mjs`: `assert.deepEqual(foreignWrites(stream({ name: "Write", input: { file_path: "src/app.ts" } }), WORKTREE, wide, ["/wt"]), []);`

And an exclusion that ENCLOSES this lane must lose to the lane, or a
worktree nested under the project root would report all its own work.

### `scripts/worker.test.mjs`: `const codexStream = (...events) => events.map((e) => JSON.stringify(e)).join("\n");`

---------------------------------------------------------------------------
The Codex backend, through the real runBuilder
---------------------------------------------------------------------------

Everything above reads a Claude transcript. Codex reports an edit as a
`file_change` item instead of a `tool_use` block, so the guard was dark on
that backend until it learned the second shape — a builder that wrote the
main checkout would have been reported as a clean lane.

The end-to-end tests below spawn a fake `codex` on PATH and drive the real
`runBuilder`. The fake is not a stub that always succeeds: it writes only
where `--cd` points it and records its own argv, so the invocation this
runner builds is asserted as a command line that actually ran rather than as
a string.

### `scripts/worker.test.mjs`: `const refused = probe(codexStream(fileChange(["/elsewhere/a.txt"], "failed")));`

Same rule as the Claude side: a call the sandbox refused is evidence the
cap worked, and halting an epic over it is the false positive that gets a
detector switched off. Codex carries the verdict on the item itself, so
there is no result event to correlate.

### `scripts/worker.test.mjs`: `for (const raw of [`

And a malformed item is no finding rather than a throw, like every other
shape this parser meets.

### `scripts/worker.test.mjs`: `` const FAKE_CODEX = `#!/usr/bin/env node ``

The fake `codex`. It honours `--cd` (writing anywhere else would be the very
escape these tests are about), records the argv it was invoked with so the
command line can be asserted as something that ran, and emits the Codex
event stream — `item.completed`/`file_change`, then `turn.completed`.

`AFK_FAKE_WRITE` is a path list, so the same fake serves the happy path and
the escape: the lane's own file, or a file in the main checkout.

### `scripts/worker.test.mjs`: `const codexLane = () => {`

A repo, a lane worktree for task 204, and a fake `codex` first on PATH.
`AFK_WORKTREE_ROOT` is pinned to a temp directory: lanes live outside the
project (worktree.mjs `worktreeRoot`), so a suite that does not pin it leaves
orphans under the operator's real ~/.afk-claude.

### `scripts/worker.test.mjs`: `mkdirSync(join(repo, ".claude"), { recursive: true });`

A TRACKED .claude/settings.json: the project owns this directory and a lane
must not be able to commit a change to it, least of all a deletion.

### `scripts/worker.test.mjs`: `process.env.AFK_BACKEND = "codex";`

Which executable the operator ran. `afk-codex` sets it; here the test does.

### `scripts/worker.test.mjs`: `agent: { command: "claude", model: "claude-opus-5", reasoningEffort: "low", timeoutMs: 20_000, runtime: "direct" },`

A real project's Claude-shaped agent block. Under Codex every Claude key in
it is dropped and the tiers in CODEX_ROLE_TIERS decide the model — asserted
on the command line below, not just in the resolver.

### `scripts/worker.test.mjs`: `const args = argv();`

The invocation, as it actually ran. `--cd` is the whole reason the file
landed in the lane at all: the fake writes relative to it and refuses
without it, so a call site that stopped passing the lane fails here.

### `scripts/worker.test.mjs`: `` assert.equal(args.includes("--add-dir"), false, `a builder was granted ${args.join(" ")}`); ``

The integrator's extra writable path is the integrator's alone.

### `scripts/worker.test.mjs`: `for (const flag of ["--settings", "--permission-mode", "--effort", "--dangerously-skip-permissions"])`

No Claude flag reached it, including the ones a config asked for.

### `scripts/worker.test.mjs`: `const evidence = { backend: "codex", model: "gpt-5.6-luna", reasoningEffort: "max" };`

Who built this, on what, at what effort — on both copies of the record,
including the note the restart path reads back off the task branch.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

A herdr lane writes no stream.jsonl, so the reset time only exists on the
agent result; without the fallback auto.mjs sees rateLimit: null. The
transcript watcher is Claude-only, so the lane runs on Claude.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore, git } = codexLane();`

The same guard the Claude path has, reached through the Codex event shape.
Without the `file_change` branch in `foreignWrites` this lane passes: the
file lands in the main checkout and nothing in the run says so.

### `scripts/worker.test.mjs`: `assert.equal(built.verification.agent.backend, "codex");`

And the evidence still names the backend, because a failed attempt is
exactly when a reader needs to know which provider produced it.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore, argv } = codexLane();`

The regression control. The Claude path is unchanged by any of the above,
and its evidence names its own backend rather than defaulting to the one
that happens to be running the suite.

### `scripts/worker.test.mjs`: `assert.deepEqual(built.verification.agent,`

The implementer role pins claude-opus-5-6 over the config's senior
`agent.model`; effort still inherits the config's `low`.

### `scripts/worker.test.mjs`: `process.env.AFK_BACKEND = "claude";`

The mixed scheduler is Claude-primary. The lane still has to reach Codex
when the task assignment says so, without changing AFK_BACKEND for the
checks or any other role.

### `scripts/worker.test.mjs`: `test("a fake mixed Herdr run launches the Codex-assigned task as a Codex agent in its lane and the other on Claude", async () => {`

#292 AC1. Routing comes from run state: task 204 is assigned to Codex and 205
to Claude, on a Claude-primary Herdr run. The Codex lane is launched as an
interactive Codex Herdr agent in ITS lane worktree, the Claude lane as a
Claude agent, and every non-builder role resolves to Claude.

### `scripts/worker.test.mjs`: `const { repo, git, base, lane, restore } = codexLane();`

The three guards that are provider-agnostic by design, exercised on the
provider that did not exist when they were written. A lane deleted the
project's tracked `.claude/settings.json` on every task of the first live
epic, and the merges hid it in the net diff; a builder that commits its own
work leaves the retry standing on the code that just failed.

### `scripts/worker.test.mjs`: `assert.equal(built.verification.builderCommitsRemoved.length, 1);`

The builder's own commit is gone, and the runner's is the only one on the
branch — with the restored file NOT in it.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

Precedence, on the Codex event stream. `rate_limited` routes through the
scheduler's retry, which resets the lane — that would wipe the evidence
while the file written elsewhere stayed exactly where it is.

### `scripts/worker.test.mjs`: `for (const [knob, quotaRejected] of [["429", undefined], ["quota", true]]) {`

#292 defect 3: a transient throttle is a rate limit, not exhaustion.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

Under herdr the broker writes one line per ruling to broker.jsonl in the
attempt's run directory (#53), WHILE the agent runs. Without this fold no
denial is visible after the run: the file sits in .afk/runs/ and nothing
reads it.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

builder-N is reused: a rate limit steps builderAttempt back, and an
infra/auth failure or `afk reset` zeroes it. The broker APPENDS, so a
leftover log would put a dead attempt's denials on this attempt's record.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

The agent call is try/finally with no catch, so a throw skips the write of
this attempt's record. Without clearing it up front, the dead attempt's
verification.json survives in builder-N and the wave digest counts its
broker denials as this attempt's.

### `scripts/worker.test.mjs`: `onPid: (p) => { pid = p; throw new Error("agent launch blew up"); },`

runAsync calls onSpawn inside its Promise executor, so this rejects
the agent run from inside runBuilder's try/finally.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

The quillnote v1 six-hour stall, reproduced small. `runAsync` has always
taken a timeout and both check call sites inherited its 0 default, which
arms no timer at all — so this lane held its worktree and its scheduler
slot until a human woke up. Drop `timeout:` from worker.mjs's check call
and this test stops finishing rather than going red.

### `scripts/worker.test.mjs`: `const [check] = built.verification.checks;`

Distinguishable in verification.json from a red check, on both copies of
the record: `timedOut` says which kind of failure, and 124 (what
`timeout(1)` reports) keeps it a failure to every reader that only asks
`code !== 0` — supervisor.mjs excludes a null code to skip a skipped check.

### `scripts/worker.test.mjs`: `assert.match(`

And in the failure reason the next attempt is shown.

### `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

The compatibility half. Every existing project's config predates the key,
and a resolver that read the absent value literally would pass 0 straight
back into `runAsync` and re-open the hang.

### `scripts/worker.test.mjs`: `assert.equal("timedOut" in built.verification.checks[0], false);`

A passing check carries no timeout bookkeeping — only a fired bound does.

### `scripts/worker.test.mjs`: `const XCODEBUILD = readFileSync(`

73KB of real `xcodebuild test` output, captured on 2026-09-05 from a
throwaway Swift package with one failing XCTAssertEqual. Its provenance is in
scripts/fixtures/README.md. The point of using it rather than a string
literal: nobody chose where in it the interesting line sits.

### `scripts/worker.test.mjs`: `assert.equal(XCODEBUILD.slice(0, 2_000).includes("error:"), false,`

Head-clipping was the wrong end for a build tool. The first 2,000
characters of this transcript are the command line, a destination warning
and compile progress; the verdict is in the last 1,500.

### `scripts/worker.test.mjs`: `const budget = 2_000;`

AGENTS.md failure mode 5: a merger died on a ~1.3M-token prompt. The
tail-bias moves which 2,000 characters are carried and must not move how
many. Asserted against the 73KB fixture and against a 5MB output, because
"it looked short enough" is how the budget gets lost.

### `scripts/worker.test.mjs`: `assert.ok(text.length < budget * 2,`

The block is the clipped output plus the four short framing lines and a
four-space indent per line; well under twice the budget either way.
