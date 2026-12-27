# 0004: Gates, checks and the gate lock

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/auto.mjs`: `const reviewIsCurrent = () => reviewIsCurrentAt(root, close.verifier, headSha(root));`

Is the stored closeout review still a review of this branch? The shared
test in lib.mjs, which the `review-at-head` merge guardrail applies too.

### `scripts/auto.mjs`: `const acceptanceReview = (id) => close.acceptances?.[id]?.review ?? null;`

The review an acceptance was given over, and whether `report` is that very
review. Identified by the commit it read and when it ran, never by what it
said: a re-run can word the same findings differently, and a new blocker
must never pass as one the human already read.

### `scripts/auto.mjs`: `const releaseDelegatedGate = (id) => {`

The delegate's side of a `gate: after` (#188). Evaluates every merge
guardrail for gate `id`, logs each with its evidence, and records the
acceptance only when all pass. Any `fail` or `wait` leaves the gate parked
and records what it waits on for the closeout's human-acceptance line.
Only reachable for a gate delegated at launch; `recordGateAcceptance`
refuses `by: "delegate"` on any other.

### `scripts/auto.mjs`: `if (accept.length) {`

A human's acceptance of a `gate: after` task, and the ONE place a run reads
one. It comes from the `--accept=` flag a human typed; no agent result, no
verification file and no transcript reaches this call.

### `scripts/auto.mjs`: `if (acceptDelegated) {`

The review that binds a sign-off is the one at the branch head. Epic #715's
human accepted legal gate #720 at 09:42 over a review that predated #718's
integration; the review that found the redaction leak ran at 09:46, and the
fixer then edited the signed document. Fails closed: no review at head, no
acceptance, unless the human says `--force`. A review that could not run
(`skipped`) is not a review at head either.
The delegate's acceptance (#188): the same guardrails the park applies,
for the chief of staff to retry after CI went green or evidence landed.

### `scripts/auto.mjs`: `if (!outcome.already) {`

Which review the human signed against, so the close can tell a must-fix
they already read from one they never saw. Null when forced.

### `scripts/auto.mjs`: `(state.pendingStatusUpdates ??= {})[id] = "passed";`

The acceptance moved the task out of `awaiting_acceptance`, so the
committed progress table owes a row. `queueStatus` is not in scope yet
(it is built with the scheduler below); the queue it writes to is.

### `scripts/check-timeout.test.mjs`: `import test from "node:test";`

scripts/check-timeout.test.mjs — the bound on a check command.

`runAsync` has taken a `timeout` since it was written and the check call sites
— the builder's in worker.mjs and the post-merge gate's in integrate.mjs, and
now the closeout fix gate's in fixer.mjs — passed `cwd` and `env` and nothing
else, so every check inherited the 0 default, which arms no timer at all.
There are THREE of them, and the third one arrived with the same defect the
other two were repaired for. That is the quillnote v1
six-hour stall: a closeout-authored test ran NSAppleScript under `swift
test`, macOS raised a TCC consent dialog, and the suite sat behind a GUI
prompt nobody was awake to click.

worker.test.mjs drives the builder end to end. This file covers the resolver,
the record and the reason string the sites share, the post-merge gate — where
an unbounded check holds the whole epic, because integration is serial — and
the closeout fix gate, where the bound fires but the record threw away the
fact and printed the failure as a red check.

### `scripts/check-timeout.test.mjs`: `assert.equal(checkTimeoutMs({}), DEFAULT_CHECK_TIMEOUT_MS);`

Every config that predates the key, which is all of them.

### `scripts/check-timeout.test.mjs`: `assert.equal(DEFAULT_CHECK_TIMEOUT_MS, 1_800_000);`

30 minutes, matching agent.timeoutMs. A cold xcodebuild lane pays for a
full Swift compile before the first test runs, so 10 would kill honest work.

### `scripts/check-timeout.test.mjs`: `for (const value of [0, -1, null, "1800000", NaN, Infinity, {}, undefined])`

Fail SAFE toward a bound. `runAsync` reads 0 as "no timer", so passing any
of these through is the hang this whole file is about.

### `scripts/check-timeout.test.mjs`: `` const marker = `afk-reason-probe-${process.pid}-${Date.now()}`; ``

`sleep 99999` was the command here, and it is the one shape where every
defect this file covers is invisible: `sh` execs it, so there is no
grandchild, nothing holds the stdout pipe, and the whole test passed
verbatim against the `runAsync` that predates this work. A real check forks.

### `scripts/check-timeout.test.mjs`: `new Promise((settle) => { giveUp = setTimeout(() => settle("never resolved"), 20_000); }),`

A revert must go RED here, not hang: `runAsync` resolving on `close`
never settles while the grandchild holds the pipe, and a test that stops
finishing is a test nobody can read the result of.

### `scripts/check-timeout.test.mjs`: `assert.equal(check.code, CHECK_TIMEOUT_EXIT_CODE);`

`null !== 0` is true, so `checkFailed` would have caught this anyway — but
supervisor.mjs's own failed-check scan excludes a null code to skip a
skipped check, and would have reported this attempt as having no failing
check at all. 124 is what `timeout(1)` reports; the runner is the wrapper.

### `scripts/check-timeout.test.mjs`: `assert.equal(checkFailureReason(check), "check timed out after 1s: sleep 99999");`

The reason string a human, a retry lane and the closeout read.

### `scripts/check-timeout.test.mjs`: `` const marker = `afk-fork-probe-${process.pid}-${Date.now()}`; ``

`sleep 99999` above is the one shape where this bug is invisible: `sh` execs
a single simple command, so there is no grandchild and nothing holding the
stdout pipe. Everything a real check actually is — a pipeline, a background
job, `npm test`, `xcodebuild ... | tee` — forks, and so does the Claude CLI
every other `runAsync` call site spawns (it starts per-lane MCP servers).
Against those the bound could not fire at all.

### `scripts/check-timeout.test.mjs`: `` const command = `"${process.execPath}" -e "setTimeout(()=>{}, 60000)" ${marker} & wait`; ``

A grandchild that outlives its `sh` AND inherits the stdout pipe.

### `scripts/check-timeout.test.mjs`: `let giveUp;`

Cleared below whoever wins: an armed 20s timer holds this file's event
loop open long after the assertions are done, and a suite that takes 20s
to exit is the next person's mystery.

### `scripts/check-timeout.test.mjs`: `assert.notEqual(result, "never resolved", "the timer fired but the promise never settled");`

The failure that matters. `runAsync` resolved on `close`, which waits for
the stdio pipes to shut, and the surviving grandchild held the write end
open forever: the timer fired, the `sh` died, and the caller went on
awaiting — so the timeout could not unblock a lane for exactly the checks
it was written for.

### `scripts/check-timeout.test.mjs`: `assert.deepEqual(survivors(), [], "a grandchild outlived the timeout");`

The other one: SIGTERM to the `sh` pid alone never reached what `sh`
forked, so the thing actually burning the machine survived its own bound.

### `scripts/check-timeout.test.mjs`: `spawnSync("pkill", ["-f", marker]);`

Reap whatever survived, or a leaked `node` pollutes every later assertion
in this suite — and closing the pipe it holds is also what lets a hung
`runAsync` finally settle so this file's process can exit.

### `scripts/check-timeout.test.mjs`: `` const marker = `afk-drain-probe-${process.pid}-${Date.now()}`; ``

The drain that bounds `exit` was a bare timer, and timers run BEFORE poll in
each turn of the event loop: block synchronously for longer than DRAIN_MS
between the `exit` event and the next poll — routine here, where concurrent
lanes run `spawnSync` git constantly — and the timer expires with the pipes
never read, so `finish` destroys them and the WHOLE output is gone. Not a
clipped tail: 24,000 bytes written, 0 captured, and `renderPriorAttempts`
then reports "It produced no output" over an attempt that produced plenty.

### `scripts/check-timeout.test.mjs`: `` const command = `"${process.execPath}" -e "setTimeout(()=>{process.stdout.write('x'.repeat(24000));setTimeout(()=>{},60000)},300)" ${marker} &`; ``

A grandchild that outlives its `sh`, so nothing closes the pipe and the
drain window is the only thing deciding when the output stops being read.

### `scripts/check-timeout.test.mjs`: `onSpawn: (child) => { child.on("exit", () => { process.nextTick(() => blockSync(2_500)); }); },`

`onSpawn` fires BEFORE `runAsync` registers its own `exit` listener, so
this one runs first and the `nextTick` it queues runs after the drain
has been armed and before the poll phase delivers anything — the only
window where the defect exists. Blocking in the listener body instead
lets the drain be armed after the block, and reproduces nothing.

### `scripts/check-timeout.test.mjs`: `spawnSync("pkill", ["-f", marker]);`

The grandchild sleeps 60s on purpose, so that `close` can never fire and
decide this test for the drain. Reap it, or it poisons the next pgrep.

### `scripts/check-timeout.test.mjs`: `const signalled = [];`

The escalation handle was dropped on the floor. On the ordinary path
SIGTERM works, `exit` fires, Node reaps the child — and five seconds later
`process.kill(-pid, "SIGKILL")` went to whatever process group owns that
pid now. Every lane this runner spawns is `detached`, so that group is most
likely a healthy sibling lane's, killed silently from inside a reaper. The
old `child.kill()` was a harmless no-op after a reap; `process.kill(-pid)`
is not.

### `scripts/check-timeout.test.mjs`: `await new Promise((settle) => setTimeout(settle, KILL_ESCALATION_MS + 750));`

Past the escalation, with the child long since reaped.

### `scripts/check-timeout.test.mjs`: `` const marker = `afk-escalation-probe-${process.pid}-${Date.now()}`; ``

The case the escalation was written for, and the one it could not reach.
The leader `sh` does not trap SIGTERM, so it dies at once, `exit` fires —
and the escalation used to be cleared right there, by the very event that
proves the leader is gone. What survived was everything below it: the
grandchildren that DO trap the signal, which is the whole "killing the
driver does not kill its lanes" complaint. Nothing was ever SIGKILLed.

### `scripts/check-timeout.test.mjs`: `const failed = checkResult("npm test", { status: 1, timedOut: false, stdout: "1 failing\n", stderr: "" }, 1_800_000);`

The regression control on the reason string. `check failed: <command>` is
what integrate.mjs has always written and what the log and the closeout are
read against; only the timeout branch is new.

### `scripts/check-timeout.test.mjs`: `const output = "x".repeat(200_000);`

The clip in worker.mjs is on the PROMPT copy only. This record is the one
that rides the task branch, and it is untruncated on purpose.

### `scripts/check-timeout.test.mjs`: `const repoWithFirstLane = (config) => {`

---------------------------------------------------------------------------
The post-merge gate, end to end
---------------------------------------------------------------------------

Driven through the fast-forward path, which spawns no agent: `main` sits
exactly where the lane forked from, so `runIntegration` merges with git alone
and every second the test spends is the check's own.

### `scripts/check-timeout.test.mjs`: `` const GATE_MARKER = `afk-gate-probe-${process.pid}-${Date.now()}`; ``

A FORKING check, not `sleep 99999`. `sh` execs a simple command, so that one
has no grandchild and nothing holding the stdout pipe — the shape where every
defect in this file is invisible, and the shape no real check has.

### `scripts/check-timeout.test.mjs`: `const config = { maxParallel: 1, defaultChecks: [GATE_CHECK], checkTimeoutMs: 2_000 };`

Integration is serial, so this one is worse than a stuck lane: nothing else
merges behind it.

### `scripts/check-timeout.test.mjs`: `const result = await Promise.race([`

RACED, so a revert is a RED and not a hang. Drop `timeout:` from
integrate.mjs's check call, or resolve on `close` again, and this used to
stop finishing — a test whose failure signal is that the suite never ends
reports nothing to the person reading the run.

### `scripts/check-timeout.test.mjs`: `assert.deepEqual(`

The grandchild the check forked is what was actually burning the machine;
a bound that only reaches the `sh` above it has not bounded anything.

### `scripts/check-timeout.test.mjs`: `` assert.equal(result.verification.failureReason, `check timed out after 2s: ${GATE_CHECK}`); ``

Distinguishable from a red check in the reason the orchestrator log
prints and in the record, rather than the flat `check failed: …` that
sends a reader looking for a broken assertion.

### `scripts/check-timeout.test.mjs`: `test("a closeout gate check that hits its bound reads as timed out, not as a red check", async (t) => {`

---------------------------------------------------------------------------
The closeout fix gate, the third call site
---------------------------------------------------------------------------

### `scripts/check-timeout.test.mjs`: `const root = mkdtempSync(join(tmpdir(), "afk-gate-timeout-"));`

The gate hands `runBaselineChecks`'s outcome back into a record and used to
drop `timedOut` on the way through, so a `baselineTimeoutMs` kill was
rendered "and it FAILED — `swift test` exited non-zero". That sentence is
verbatim the misdiagnosis ccae24b removed from the other two call sites,
reintroduced in a third that the same change added: it sends a human to
look for a broken assertion, when what happened is that nothing checked the
tip at all.

### `scripts/check-timeout.test.mjs`: `const line = renderCloseoutGateLine(gate);`

The sentence a human reads in the morning digest.

### `scripts/check-timeout.test.mjs`: `const config = { maxParallel: 1, defaultChecks: ["sleep 0.5"], checkTimeoutMs: 1_000 };`

A 1s bound on a 0.5s check, behind a holder that keeps the lock ~1.2s.
Counted from the gate's entry, the bound would fire before the check ran.

### `scripts/failure-reasons.test.mjs`: `import { execFileSync } from "node:child_process";`

> scripts/failure-reasons.test.mjs — #79: a red builder attempt and a red
> baseline name what was red. The retry line named nothing, so the line before
> it ("stopped with 6 open checklist item(s)") read as the cause; the baseline
> excerpt kept TAP `not ok` lines only, so swiftlint's one serious violation
> was cut and its "Found 84 violations, 1 serious" summary was all that showed.

### `scripts/failure-reasons.test.mjs`: `import * as lib from "./lib.mjs";`

> A namespace, so a missing export fails its own test rather than the file.

### `scripts/failure-reasons.test.mjs`: `const swiftlintOutput = [`

> swiftlint prints every violation as `<path>:<line>:<col>: <severity>: ...`
> and a summary last. The one serious violation sits above 40 warnings, so a
> 25-line tail cannot reach it.

### `scripts/failure-reasons.test.mjs`: `const scripts = mkdtempSync(join(tmpdir(), "afk-failure-reasons-lint-"));`

> Outside the repo, so running it leaves the tree clean.

### `scripts/gate-criteria.test.mjs`: `import { test } from "node:test";`

> A `gate: after` task's criteria describe what the human does at the gate, so
> the closeout review cannot judge them (#78). They stay out of its counts, its
> recommendation and the fixer's queue, and the closeout shows them under the
> gate as the human's checklist.

### `scripts/gate-criteria.test.mjs`: `const delegated = section(renderCloseout(`

> (#78 review) A delegate's acceptance is a condition met, not a person who did
> each check, so its boxes stay unticked.

### `scripts/gate-criteria.test.mjs`: `` const stale = { criteria: [{ id: "3.1", taskId: "3", verdict: "unknown", text: "`afk epic 1 --accept=3` has run", evidence: "a person does this" }], findings: [], mustFix: [] }; ``

> A pre-#78 report that scored the gate's criteria queues none of them.

### `scripts/gate-lifecycle.test.mjs`: `import { test } from "node:test";`

scripts/gate-lifecycle.test.mjs — the three findings from the overnight epics.

One file, because the three are one story: a `gate: after` task was dispatched
to a builder, the builder's verdict closed the epic incomplete, and closing
incomplete suppressed the only holistic review in the pipeline. A stale
`blocked` reached the same end by a different road.

  Fix 1  a `gate: after` task is never given a lane; it resolves to the
         task-level lifecycle `awaiting_acceptance`, and only `--accept` moves
         it. Four epics ran the identical ticket shape and recorded `blocked`,
         `failed` and `passed` for it, on builder judgment alone.
  Fix 2  the closeout verifier runs when the epic STOPS, not when it succeeds.
  Fix 3  `blocked` is derived from dependency lifecycle every scheduler turn,
         so an edge cannot outlive its cause and halt a run silently.

A separate file, per the note at the top of scripts/epic-close.test.mjs:
`afk selftest` discovers every `scripts/*.test.mjs`, so a lane adding a file
cannot conflict with a lane adding another.

### `scripts/gate-lifecycle.test.mjs`: `assert.deepEqual(runnableTasks(dag, state, Date.now(), "211").map((t) => t.id), []);`

Not even by hand. There is nothing an agent can do with a device
walkthrough that would be true, so `afk run --task=211` gets no lane either.

### `scripts/gate-lifecycle.test.mjs`: `assert.deepEqual(resolveGateAfterTasks(dag, state), []);`

Not yet: the work it gates has not landed.

### `scripts/gate-lifecycle.test.mjs`: `assert.deepEqual(resolveGateAfterTasks(dag, state), []);`

Idempotent, and it never reads as done or broken.

### `scripts/gate-lifecycle.test.mjs`: `assert.deepEqual(outcome.pending, []);`

Not counted as never-run and not counted as a failure: it is its own thing.

### `scripts/gate-lifecycle.test.mjs`: `assert.equal(state.tasks["211"].lifecycle, "passed");`

The human's acceptance IS the verdict, so the task leaves the waiting state.

### `scripts/gate-lifecycle.test.mjs`: `const staged = spawnSync("git", ["show", "--name-only", "--format=", "HEAD"], {`

And the honesty requirement: the committed progress table says the true
thing, not `passed` and not `blocked`.

Read from the PER-EPIC path, which is where `flushStatuses` stages it
(#122) — one file per epic, so two epics' merges cannot collide on it. This
assertion is the path's end-to-end proof: it comes from a real run's commit,
not from a helper asked what it would have done.

### `scripts/gate-lifecycle.test.mjs`: `assert.equal(state.epicClose.outcome, "incomplete");`

Advisory: a must-fix review cannot halt the runner (exit 0 above) and
cannot change what the DAG says the epic was.

### `scripts/gate-lifecycle.test.mjs`: `const state = stateOf({ 35: "passed", 40: { lifecycle: "blocked", blockedBy: "35" } });`

Exactly the record epic #5 halted on: #35 merged and went `passed`, #40's
entry still named it as the blocker, and nothing ever re-read the edge.

### `scripts/gate-lifecycle.test.mjs`: `assert.deepEqual(runnableTasks(dag, state).map((t) => t.id), ["40"]);`

And the run does not stop with work left: #40 is schedulable again.

### `scripts/gate-lifecycle.test.mjs`: `const dag = dagOf(task("204"));`

The other `blocked`: a lane that produced no source change. It carries no
`blockedBy`, and un-blocking it would put it straight back into a lane.

### `scripts/gate-lifecycle.test.mjs`: `const fakeClaude = (() => {`

---------------------------------------------------------------------------
Fixture plumbing. Mirrors scripts/epic-close.test.mjs: a real git repo, a fake
`claude` on PATH for the auth preflight, and injected closeout seams so a run
costs no tokens and no GitHub round-trip.
---------------------------------------------------------------------------

### `scripts/gate-lock.mjs`: `import {`

scripts/gate-lock.mjs — full gates on one machine run together only when their core costs fit (#178, and the core budget of 2026-12-23).

A baseline, an integration's post-merge checks and a closeout fix gate are
each a whole-machine load spike, and two epics ran them at the same time by
construction: harbour #489's e2e went red at host load 12 and passed 248/248
on a quiet host. One at a time fixed that and left a 15-core Mac 70% idle
while four jobs waited; no limit took the load to 480. So each check has a
fixed cost in cores, and it enters while the costs of the running ones plus
its own fit the budget. It reads no load and learns nothing: the usage log
below is for a person who wants to correct the table. Lane checks
(`defaultChecks` inside a lane) never take a place.

Each holder and each waiter has one file, a ticket, in `~/.afk-claude/gate.lock.d/`,
named by arrival time. A holder's ticket has `since`; a waiter's has null.
`~/.afk-claude/gate.lock` itself stays, because clients from before the budget
and other repos' scripts look only at it. It is always the record of one live
holder, created with `link(2)` and replaced with `rename(2)`, so it is never
absent while a place is held.

A holder whose pid is dead (crashed, SIGKILLed), or whose pid now belongs to a
process that started later (a reused pid), does not count.

Fail direction: OPEN. A gate that cannot take a place for a reason other than
the holders and waiters before it (an unwritable home, say) runs anyway: an
overlapping gate is slow, a gate that never runs stops the epic.

### `scripts/gate-lock.mjs`: `export const GATE_HEARTBEAT_MS = 30_000;`

The baseline's heartbeat interval (`BASELINE_HEARTBEAT_MS` in auto.mjs is
this value). A waiting gate speaks at the same cadence as a running one.

### `scripts/gate-lock.mjs`: `export const gateLockDir = () => (process.env.AFK_GATE_LOCK_DIR`

Where the lock lives: the runner's home, shared by every epic and repo.

### `scripts/gate-lock.mjs`: `export const gateLockEnabled = (config) => config?.gateLock !== false;`

`gateLock: false` in `.afk-setup/config.yaml` turns the lock off. Default on.

### `scripts/gate-lock.mjs`: `export const gateWaitPath = (root) => resolve(root, '.afk', 'gate-wait.json');`

The project's marker that it is waiting, read by `afk status`.

### `scripts/gate-lock.mjs`: `export const processStartedMs = (pid) => {`

When `pid` started, in ms, from `ps`; null when it cannot be read.

### `scripts/gate-lock.mjs`: `const result = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });`

`lstart` follows the locale, and Date.parse reads only the C one.

### `scripts/gate-lock.mjs`: `const START_TOLERANCE_MS = 3_000;`

`ps` reports a start time to the second; the holder's own estimate is ms.

### `scripts/gate-lock.mjs`: `export const pidReused = (holder, startedAt) => {`

Is the live `pid` a different process from the one that wrote the lock? A
crashed holder's pid can be reused by an unrelated process, and a pid check
alone would then wait behind it forever. Unknown either way reads as the
same process: the wait goes on, as before.

### `scripts/gate-lock.mjs`: `export const describeHolder = (holder) => {`

"<project> #<epic> (<kind>, since <iso>)" — who a waiter is waiting on.

### `scripts/gate-lock.mjs`: `const tryCreate = (path, record) => {`

Create the lock file atomically, or return false if one is already there.

### `scripts/gate-lock.mjs`: `export const gateBudget = (cores = cpus().length) => Math.max(1, cores - CORES_LEFT_FREE);`

The cores that checks may share: 13 on the 15-core Mac. Two stay free for the
agent sessions.

### `scripts/gate-lock.mjs`: `export const costOf = (command, budget = gateBudget()) => {`

Fail direction: too high. A cost that is too high makes a job wait; one that
is too low puts two heavy jobs together and tests hit their time limits. So
each step of the command must match the table from its first word, steps cost
their maximum because they run one after another, and an unknown step, a
background `&`, a subshell or a substitution costs the whole budget. A `git
push` counts as a full check: agents gate a push because its pre-push hook
runs one.

An epic's own gates hold the whole budget, because tests in them have time
limits: `withGateLock` passes no command, and no command costs everything.

`git add`, `git commit`, `git fetch` and `git status` add nothing to a line
that also pushes; the push's cost covers a heavy pre-commit hook. A line with
only such steps still runs alone.

### `scripts/gate-lock.mjs`: `const BREAKER_STALE_MS = 10_000;`

A breaker is held for one read and one unlink. One older than this was left
by a process that died holding it. Removing a stale breaker is a stat then
an rm, so this bound assumes no pause of 10 s between the two.

### `scripts/gate-lock.mjs`: `const withBreaker = (path, section) => {`

Run `section` while holding the breaker (`<lock>.break`, created exclusively).
Every decision about a place is made inside it, so two starts at the same
moment cannot both take the last one. Returns false, without running
`section`, when another process holds it. `section` never runs `ps`, which can
take seconds on a loaded machine: `learn` does that before.

### `scripts/gate-lock.mjs`: `export const takeOver = (path, dead, between = () => {}) => withBreaker(path, () => {`

Remove a lock whose holder is dead, only while it still carries the dead
holder's token. Used by `merge.mjs` and `cos/store.mjs` for their own locks,
and by gate-lock clients from before the budget. A holder removes only its own
lock without the breaker, so between the read and the unlink the file cannot
be replaced. `between` is a test seam, run between the read and the unlink.

### `scripts/gate-lock.mjs`: `const WAITER_SILENT_MS = 30_000;`

A waiter rewrites its ticket at every poll. One that is alive but has not
polled for this long (suspended, or its event loop is blocked) keeps its
ticket and stops holding up the waiters behind it.

### `scripts/gate-lock.mjs`: `const oldClient = Boolean(front) && front.cost == null && live(front);`

A client from before the budget writes only `gate.lock`, with no cost. It
counts as the whole budget. A `gate.lock` that has a cost and no ticket is
left over from a release that could not finish, and does not count.

### `scripts/gate-lock.mjs`: `const claimFront = (path, front, record) => {`

Make `gate.lock` name `record`, called only inside the breaker and only when
it names no live holder. A dead record is replaced by rename: nobody else may
remove it, so it is still the dead one. An absent file is created by link,
which fails if an old client linked its own first; the caller then retries.

### `scripts/gate-lock.mjs`: `export const acquireGateLock = async ({`

Wait for a place, then take it. Resolves to `{ release, waitedMs }`.

Waiters go in strict order of arrival: a small job that would fit still waits
behind an earlier big one, or a stream of small jobs would starve it. A client
from before the budget has no ticket, so it has no place in that order.

`onWait(holder, holders)` is called once on entry when there is no place and
then every `heartbeatMs`. When nothing runs and only an earlier waiter is
ahead, it gets that waiter. A holder with this process's own pid is not waited
on: the orchestrator never nests two gates, so that would be a deadlock, and
running is the open direction.

### `scripts/gate-lock.mjs`: `const nameALiveHolder = setInterval(() => {`

When the holder that `gate.lock` names is SIGKILLed, another holder puts its
own name there at its next poll. For up to that second an old client can take
the lock beside the checks that still run; a new client cannot, because it
reads the tickets.

### `scripts/gate-lock.mjs`: `await sleep(outcome.retry ? Math.min(pollMs, TAKEOVER_YIELD_MS) : pollMs);`

A decision blocked by another's breaker yields before retrying, or the waiter
spins until that breaker is freed.

### `scripts/gate-lock.mjs`: `process.once('exit', release);`

A normal exit or an uncaught throw still releases. A SIGKILL cannot run this;
the next waiter's pid check covers that.

### `scripts/gate-lock.mjs`: `if (Date.now() >= deadline) { abandon(); return; }`

Without the breaker a release may only remove what is its own. It cannot name
another holder safely, because that one may be leaving too; the other holders'
own poll restores `gate.lock`.

### `scripts/gate-lock.mjs`: `export const withGateLock = async ({`

Run `gate({ lockWaitS })` holding the machine-wide gate lock.

The gate's own time bounds are armed inside `gate`, so the wait is never
counted against them. The lock is released however `gate` ends, including a
throw and a per-command timeout kill. While waiting, `.afk/gate-wait.json`
names the holder for `afk status`.

### `scripts/gate-lock.mjs`: `export const recordGateWait = (state, { lockWaitS = 0, quietWaitS = 0, newGate = true }) => {`

(coduo-afk#89) Adds one gate's waits to `state.gateWaits`, which a relaunch
keeps, so the closeout can total them. `gates` counts a gate once if it waited
for the lock, a quiet host or both. It is called when the wait ends, before the
checks run, so a runner that dies mid-check keeps the wait. A rerun waits a second
time inside one gate; `newGate: false` adds that wait without counting the gate again.

The baseline, integration, closeout fix and proof gates report here. The
preflight baseline does not: it runs before there is run state to add to.

### `scripts/gate-lock.mjs`: `export const QUIET_HOST_LOAD = 20;`

---------------------------------------------------------------------------
A quiet host before a baseline (#223)
---------------------------------------------------------------------------

The lock above stops two full gates overlapping; it cannot stop another
epic's lanes. harbour #545's relaunch baseline ran while atlas #1184's lane
vitest pushed the 1-minute load from 4.5 to 24, and went red on timeouts that
passed alone. So a baseline, and the one rerun an environment red earns,
waits for the load to fall under a threshold after it holds the lock.

The load is read again just before each check that was red (#75). A rerun runs the
whole list, so a heavy check ahead of the red one can put the load back over the
threshold. The closeout fix gate and proof reruns wait too. Lane and post-merge
reruns do not: in a lane, the other lanes are the load, and it would wait on them.

### `scripts/gate-lock.mjs`: `export const QUIET_HOST_MAX_WAIT_MS = 30 * 60_000;`

A bound on the wait, not on the gate: past it the gate runs anyway.

### `scripts/gate-lock.mjs`: `export const quietHostLoad = (config, env = process.env) => {`

The 1-minute load a baseline waits under, or null for no wait.
`AFK_QUIET_HOST_LOAD` (a number, or `off`) wins over `quietHostLoad` in
`.afk-setup/config.yaml` (a number, or `false`); the default is 20. `afk
selftest` sets it `off`: the suite's own parallel files are the load.

### `scripts/gate-lock.mjs`: `export const waitForQuietHost = async ({`

Wait until the 1-minute load is under `threshold`. Resolves to the seconds
waited. Says so once on entry and every `heartbeatMs` while it waits.

Fail direction: OPEN. A host that never quiets runs the gate after
`maxWaitMs`, and a load that cannot be read counts as quiet: a slow gate is
the pre-#223 behaviour, a gate that never runs stops the epic.

### `scripts/gate-lock.mjs`: `export const gateWaitLine = (root, alive = pidAlive) => {`

The `afk status` line for a project waiting on another's gate, or null.

### `scripts/gate-lock.mjs`: `if (Date.now() - statSync(breaker).mtimeMs > BREAKER_STALE_MS) rmSync(breaker, { force: true });`

gone already

### `scripts/gate-lock.mjs`: `` writeFileSync(waitPath, `${JSON.stringify({ pid: process.pid, kind, holder })}\n`); ``

the status line is a convenience; the wait itself goes on

### `scripts/gate-lock.mjs`: `export const startUsageLog = ({`

What each check really used, one JSON line per run in
`~/.afk-claude/usage.jsonl`. Nothing reads it to decide anything. coduo-gate
calls it; the runner's own gates do not, because they hold the whole budget.

Fail direction: a missing or poor line, never a slow or failed check. `ps`
runs in the background, every error is ignored, and the timer keeps no process
alive. With fewer than two samples the cores are null, not 0.

`ps` gives each process's own CPU time and not that of children that already
ended, so a process that starts and ends between two samples is missed: the
cores are a lower bound. Resident memory counts shared pages once per process,
so the memory is an upper bound. Agents put tokens in commands, so the command
is masked and cut before it is written.

### `scripts/gate-lock.mjs`: `const STARTED_BY_MACOS = {`

Work that a check causes but macOS starts outside its process tree. One of
these may serve several checks at once, so each is a machine-wide total in its
own field and is never added to the command's own. CPU time from before the
first sample does not count.

### `scripts/gate-cores.test.mjs`: `const MACOS_PS = `

The runner's tests run on Linux in the cloud too, and `ps` there prints CPU
time as `HH:MM:SS`. macOS prints minutes that go past 60, with hundredths.

### `scripts/gate-lock.test.mjs`: `import test from "node:test";`

scripts/gate-lock.test.mjs — an epic's full gate runs alone on the machine (#178).

harbour #489 and atlas-workspace #928 overlapped their gates five times in two
days; #489's e2e went red at host load 12 and passed 248/248 on a quiet host.
These tests hold the lock from OTHER processes, because that is the case the
lock exists for: two epics are two orchestrators.

### `scripts/gate-lock.test.mjs`: `const fakeGate = ({ lockPath, root, epic, ms, record, gateLock = true }) => {`

A fake full gate in its own process: takes the lock (unless the project
config turns it off), records when its body ran, and sleeps `ms` inside it.

### `scripts/gate-lock.test.mjs`: `` const log = readFileSync(`${record}.log`, "utf8"); ``

The waiter named who held it, with the gate kind and since when.

### `scripts/gate-lock.test.mjs`: `assert.equal(gateLockEnabled({}), true);`

The control for the test above: the sleep is long enough to overlap, so the
serialisation there is the lock's doing.

### `scripts/gate-lock.test.mjs`: `const dead = spawnSync(process.execPath, ["-e", ""]).pid;`

A pid that certainly exited: a child we waited for.

### `scripts/gate-lock.test.mjs`: `const holder = holdGateLock(path);`

holds forever

### `scripts/gate-lock.test.mjs`: `const started = Date.now();`

Waits ~1.5s, then runs a 0.6s command under a 1s bound. Counted from the
gate's entry, the bound would have fired before the command even started.

### `scripts/gate-lock.test.mjs`: `const waiting = lines.filter((line) => line.includes("waiting for the gate lock held by other-repo #928 (baseline"));`

Once on entry, then at the heartbeat: ~1.5s at 400ms is 3 or more lines.

### `scripts/gate-lock.test.mjs`: `const dir = scratch();`

The closeout fix gate, end to end: it waits for a held lock.

### `scripts/gate-lock.test.mjs`: `const read = (name) => readFileSync(join(scripts, name), "utf8");`

The other two sites, by the call itself: each wraps its chain, and the
lane's check runner (worker.mjs) never reaches the lock. The baseline and
the post-merge gate are each driven end to end in baseline.test.mjs and
integration-merge.test.mjs.

### `scripts/gate-lock.test.mjs`: `const dir = scratch();`

A dead, B already took over and holds the lock, C still acts on its stale
view of A, and D tries to create the lock while C is mid-takeover.

### `scripts/gate-lock.test.mjs`: `const dir = scratch();`

The holder crashed and its pid was reused by an unrelated live process: a
pid check alone would wait behind it for good.

### `scripts/gate-lock.test.mjs`: `const dir = scratch();`

A taker crashed holding `<lock>.break`. Until the breaker goes stale the
waiter cannot take over; it must sleep between tries, not spin.

### `scripts/gate-lock.test.mjs`: `const aged = (Date.now() - 9_600) / 1000;`

stale in about 400 ms

### `scripts/gate-rerun.test.mjs`: `import test from "node:test";`

scripts/gate-rerun.test.mjs — #179: a red gate the runner can pin on the
environment reruns once instead of halting, and a refused push is state.

harbour #489 ran 18.5 hours for four tasks, 11 of them an overnight halt on a
baseline whose code was never the cause. Its closeout push was refused by a
pre-push hook and written to one log line; the epic read as finished.

The baseline commands append to a file OUTSIDE the repo, so the assertions are
on runs that really happened and running them leaves the tree clean.

### `scripts/gate-rerun.test.mjs`: `import * as supervisor from "./supervisor.mjs";`

Namespaces, so a missing export fails its own test rather than the file.

### `scripts/gate-rerun.test.mjs`: `process.env.AFK_GATE_LOCK_DIR ??= mkdtempSync(join(tmpdir(), "afk-gate-rerun-lock-"));`

The machine's gate lock is shared with live epics; waiting on theirs hangs this suite.

### `scripts/gate-rerun.test.mjs`: `const fakeGh = (() => {`

A fake `gh` that names a repository and finds no PR, so the closeout reaches
the push. Only the push test puts it on PATH.

### `scripts/gate-rerun.test.mjs`: `const repoWith = ({ failRuns, failOutput }) => {`

A repo whose only task already passed, and a baseline command that fails
with `failOutput` on its first `failRuns` runs and passes after.

### `scripts/gate-rerun.test.mjs`: `runs: () => {`

The baseline's own runs. Not the script's counter: the closeout's
pre-review gate (#59, `kind: "fix"`) runs the same script over the tip.

### `scripts/gate-rerun.test.mjs`: `hostLoad: () => 0,`

A quiet host unless a test says otherwise: the real load is not this suite's.

### `scripts/gate-rerun.test.mjs`: `const baselines = fx.gateEvents().filter((event) => event.kind === "baseline");`

Both runs went through the gate lock and are recorded as gate events.

### `scripts/gate-rerun.test.mjs`: `const fx = repoWith({ failRuns: 0, failOutput: "" });`

coduo-games #65: the baseline was killed at 600s, and the log's last line was
a harmless Dart build notice that read as the cause.

### `scripts/gate-rerun.test.mjs`: `const GITHUB_502 = "[roadmap] owner/brightpath open: Roadmap read failed (http): GitHub returned HTTP 502";`

\#223: GitHub 5xx and timeouts outside the epic's diff, read as the environment

### `scripts/gate-rerun.test.mjs`: `const GITHUB_502 = "[roadmap] owner/brightpath open: Roadmap read failed (http): GitHub returned HTTP 502";`

harbour #545 launch-545f, verbatim: a roadmap read during `next build`.

### `scripts/gate-rerun.test.mjs`: `const VITEST_LOCATOR_TIMEOUT = [`

harbour #545 launch-545g, trimmed: a Playwright locator inside vitest.

### `scripts/gate-rerun.test.mjs`: `const PLAYWRIGHT_TIMEOUT = [`

A Playwright test-runner timeout, the shape launch-545i's first red carried.

### `scripts/gate-rerun.test.mjs`: `assert.equal(classifyGateFailure({ output: PLAYWRIGHT_TIMEOUT.replace("e2e/", ""), changedFiles: ["e2e/board.spec.ts"] }).classification, "ticket");`

Playwright prints a path relative to its testDir; the diff is repo-relative.

### `scripts/gate-rerun.test.mjs`: `` assert.equal(classifyGateFailure({ output: `${PLAYWRIGHT_TIMEOUT}\n[WebServer]   code: 'ECONNRESET'`, changedFiles: ["e2e/board.spec.ts"] }).classification, "ticket"); ``

A timeout inside the diff outranks a dropped connection beside it.

### `scripts/gate-rerun.test.mjs`: `let reads = 0;`

Quiet for the first run; busy for three reads after it, then quiet.

### `scripts/gate-rerun.test.mjs`: `fx.git("checkout", "-q", "-b", "feat/203");`

The epic's branch adds the very spec that timed out.

### `scripts/gate-rerun.test.mjs`: `const closeoutWith = ({ failRuns, failOutput, laterFailOutput = null, beforeRun = null }) => {`

The closeout gate (#77)

### `scripts/gate-rerun.test.mjs`: `const closeoutWith = ({ failRuns, failOutput, laterFailOutput = null, beforeRun = null }) => {`

A repo with a fix commit on top, and a closeout chain of `first` (red with
`failOutput` on its first `failRuns` runs), `second` (red with
`laterFailOutput` when given) and `third`. Each script appends its name to a
log outside the repo, so the assertions read runs that really happened. The
gate lock lives in a temp dir, and each run notes whether it was held then.

### `scripts/gate-rerun.test.mjs`: `fx.git("branch", "epic-base");`

The epic's base sits one commit behind, so the branch has work to push.

### `scripts/gate-rerun.test.mjs`: `const push = { prDelivery: { status: "failed", step: "push", at: "t", message: "pre-push: lint failed" } };`

One wording with the epic summary's: only a push is refused; a thrown step is not "error refused".

### `scripts/lib.mjs`: `export const isRustPath = (file) =>`

--- Rust gate skipping -----------------------------------------------------
The three Rust checks (`rust:fmt:check`, `rust:clippy`, `rust:test`) are the
runner's CPU spike — several minutes each — and on a frontend-only ticket they
prove only that no Rust changed. Skip them when the run's change set contains
no Rust, and NEVER skip anything else.

### `scripts/lib.mjs`: `export const isRustPath = (file) =>`

Rust-relevant: anything under src-tauri/, plus a Cargo manifest or lockfile
wherever it lives (a workspace member can carry its own).

### `scripts/lib.mjs`: `export const isRustCheck = (command) =>`

Matched on the command text, not on an index into task.checks: projects spell
the gates as npm scripts, and a task may list them in any order.

### `scripts/lib.mjs`: `export const shouldSkipRustChecks = (changedFiles) =>`

Fail SAFE toward running. A change set that is not an array, is empty, or is
unknown for any reason means "run the checks" — a skipped gate must only ever
follow from positive evidence that nothing Rust was touched.

### `scripts/lib.mjs`: `const rustScriptEntries = (scripts) =>`

The baseline's wider notion of Rust-relevant (#176 W3). A baseline skips the
Rust checks over the diff from the last green baseline, so it also counts what
changes a Rust build without being Rust source: cargo's own config, the
toolchain pin, any file a `rust:*` package script names (a sidecar build
script), and the text of the `rust:*` scripts themselves. `scriptsBefore` and
`scriptsAfter` are `package.json`'s `scripts` at each end; null when it could
not be read, which fails toward running when `package.json` is in the diff.

Deliberately NOT folded into `isRustPath`: lanes keep their own narrower skip,
and integration runs every Rust check either way, which is the backstop for what
both lists miss — a file reached only through a script's own imports. Checks in a
declared `checkGroups` group have no such backstop (#42, below).

### `scripts/check-groups.mjs`: `export const checkGroupSkip = ({ root, config, gate, base, head, since, say = () => {} }) => {`

(#42) The one place a repo-wide gate decides that a diff cannot affect a check.
A wrong skip is worse than a wasted run, so every doubt runs everything: no
base, a diff git could not make, an empty diff, or a changed file no declared
group claims and nothing calls inert. That last rule replaces the backstop
integration used to be for grouped checks.

The skip is sound only from a base whose own groups were green. A baseline that
skipped a group is still such a base: the group was green at the base before it
and nothing in it changed since.

### `scripts/check-groups.mjs`: `const RUST_GROUP = {`

Built in, and for the baseline only: post-merge and closeout have always run the
Rust checks (#176 W3), and a project that wants them skipped there declares a
group. Its `isAffected` reads `package.json`'s `rust:*` scripts, which a list of
paths cannot say. It claims no file, so in a project with declared groups a
`src-tauri/` change that none of them lists runs everything.

### `scripts/check-groups.mjs`: `!groups.some((group) => pathMatches(file, group.paths)) && !isBaselineInertPath(file) && !pathMatches(file, inert));`

`isBaselineInertPath` because the runner commits its own status and evidence
files between a green baseline and the closeout; without it every epic would hold
an unclaimed file. A group's `paths` win over `inert`: `docs/harvest.md` can start
a group while `docs/**` is inert.

### `scripts/check-groups.mjs`: `export const closeoutDiffBase = ({ root, state, gate, headBefore, head, commands, toolchain }) => {`

`headBefore` is a base only when the last closeout gate passed on it with the same
checks and toolchain. After a red one, a web-only fix would otherwise skip the
broken Swift that is still on the branch. The fallback is the last green baseline,
whose diff covers the whole epic, commits nobody gated included; it is also the
base for a tip with no fix commit, where `headBefore..head` is empty.

### `scripts/lib.mjs`: `const rustScriptPaths = (scripts) => new Set(rustScriptEntries(scripts)`

Every token a `rust:*` script carries, as a repo-relative path. Over-inclusive
on purpose — a token that is not a file never matches a changed path.

### `scripts/lib.mjs`: `export const checkFailed = (check) => !check.skipped && check.code !== 0;`

A skipped check is recorded with `skipped: true` and `code: null` — never
`code: 0`, which would claim clippy passed when it never ran. Anything looking
for failures must go through this, because `null !== 0` is true.

### `scripts/lib.mjs`: `export const DEFAULT_CHECK_TIMEOUT_MS = 30 * 60_000;`

A check with no timeout can hang a lane until a human wakes up. quillnote v1
lost six hours to exactly this: a closeout-authored test ran NSAppleScript
under `swift test`, macOS raised a TCC consent dialog, and the suite sat
behind a GUI prompt nobody was there to click. `runAsync` has always
supported a timeout; neither check call site passed one.

30 minutes, matching the factory config's `agent.timeoutMs`. Deliberately not
10: a cold `xcodebuild` lane pays for a full Swift compile before the first
test runs, and a bound that kills honest work is a bound an operator turns
off.

### `scripts/lib.mjs`: `export const checkTimeoutMs = (config = {}) => {`

Fail SAFE toward a bound. Anything that is not a positive number — key
absent, a typo, a string, an explicit 0 — takes the default rather than
being passed through, because `runAsync` reads 0 as "arm no timer at all",
which is the hang this exists to stop. A project that genuinely wants a
longer check sets a bigger number.

### `scripts/lib.mjs`: `export const CHECK_TIMEOUT_EXIT_CODE = 124;`

What `timeout(1)` reports for a command it killed, borrowed here because the
runner IS the timeout wrapper. A killed process has no exit status of its own
(`runAsync` resolves `status: null` on SIGTERM), and recording that null would
hide the timeout from every reader that asks `code !== 0` and excludes null to
skip a skipped check — supervisor.mjs does exactly that. So the timeout reads
as a failure to everything, and `timedOut` says which kind of failure it was.

### `scripts/lib.mjs`: `export const checkResult = (command, result, timeoutMs) => ({`

One record shape for both check call sites — the builder's in worker.mjs and
the post-merge gate's in integrate.mjs. They ran the same three lines
separately and drifted: only one of them ever grew a timeout.

### `scripts/lib.mjs`: `...(result.startedAt ? { startedAt: result.startedAt, durationMs: result.durationMs, load1: result.load1 } : {}),`

Timing for scripts/measure.mjs (#181); absent from a result built by hand.

### `scripts/lib.mjs`: `export const checkFailureReason = (check) =>`

A timed-out check must not read as a red one. `check failed: swift test` sends
a human, a retry lane and the closeout looking for a broken assertion; the
bound that fired is the thing they need to see instead.

### `scripts/lib.mjs`: `export const builderFailureReason = (verification) => {`

The first red check of a builder attempt, for the retry and give-up log lines
(#79). Null when no check was red: a builder that died or stopped before its
checks ran gets no reason rather than a guessed one, since a named check sends
the reader to that check.

### `scripts/lib.mjs`: `export const baselineExcerpt = (output) => {`

What a red baseline prints: the lines that name a failure, then a blind tail.
A suite that fails one test of 73 buries the name far above its summary, which
a tail alone cannot show. TAP prints `not ok`; swiftlint's serious violations,
the Swift compiler and XCTest print `<path>:<line>: error:` (#79). `not ok`
lines come first, so a run of compiler errors cannot push a failing test's
name out of the cap. `failingTests` reads the other test runners' formats too (#75):
shareling #684's log held only build warnings, so the owner ran `swift test` by hand
to learn which test had failed.

### `scripts/reset-gate.test.mjs`: `import { test } from "node:test";`

scripts/reset-gate.test.mjs — `afk reset` and a `gate: after` acceptance.

A gate's release is a RECORD (`epicClose.acceptances[<id>]`), not an act, so
unlike every other thing `reset` clears it does not die with the lifecycle.
`acceptedGateIds` stops counting it once the task leaves `passed`, which is
why this looked harmless — but the record itself survives, and now that the
acceptance is what writes `passed`, a surviving record is a deadlock: the
second `--accept` short-circuits on `already` without moving the task, so it
sits in `awaiting_acceptance` forever and the epic can never close on it.

A separate file because `afk selftest` discovers every `scripts/*.test.mjs`.

### `scripts/reset-gate.test.mjs`: `const acceptedState = () => ({`

A run in which 204 passed and a human already accepted the gate 211.

### `scripts/reset-gate.test.mjs`: `assert.deepEqual(resolveGateAfterTasks(dag, state), ["211"]);`

The scheduler re-admits it as a gate, not a lane: 204 is still passed.

### `scripts/reset-gate.test.mjs`: `assert.deepEqual(outcome, { ok: true, already: false });`

`already: true` here would be the deadlock: recorded, but never passed.

### `scripts/reset-gate.test.mjs`: `const orphaned = () => ({`

docs/failure-modes.md R8. `reset` cleared the lifecycle and left the
`activeWorkers` entry behind, so `afk status` showed every task pending
while the footer still read `workers: 10, 11` — two ghosts with null pids
holding both slots of a `max_parallel: 2` epic. The restart admitted nobody
and looked, once again, like a scheduler that had simply stopped. The only
way out was deleting `.afk/state.json`, which is safe only when no task has
passed yet.

### `scripts/reset-gate.test.mjs`: `activeWorkers: { 204: { taskId: "204", pid: null }, 211: { taskId: "211", pid: null } },`

Null pids: the orchestrator died between the spawn and the state write,
which is also why `reconcileStaleState` could not kill them.
