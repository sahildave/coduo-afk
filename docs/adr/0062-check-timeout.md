# 0410 The bound on a check command

This records the decisions pinned by `scripts/check-timeout.test.mjs`: the default check timeout, why a forking check is the shape that matters, the drain and the kill escalation, and how a timed-out check reads in each of its three call sites. Each entry names the line of code it explains, followed by the words that sat above or beside it.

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
