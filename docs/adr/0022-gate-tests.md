# ADR 0022: gate reruns, the gate lock and gate resets (tests)

This record covers the reasoning behind the cases in `scripts/gate-rerun.test.mjs`, `scripts/gate-lock.test.mjs` and `scripts/reset-gate.test.mjs`.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/gate-rerun.test.mjs: `import test from "node:test";`

scripts/gate-rerun.test.mjs — #179: a red gate the runner can pin on the
environment reruns once instead of halting, and a refused push is state.

harbour #489 ran 18.5 hours for four tasks, 11 of them an overnight halt on a
baseline whose code was never the cause. Its closeout push was refused by a
pre-push hook and written to one log line; the epic read as finished.

The baseline commands append to a file OUTSIDE the repo, so the assertions are
on runs that really happened and running them leaves the tree clean.

### scripts/gate-rerun.test.mjs: `import * as supervisor from "./supervisor.mjs";`

Namespaces, so a missing export fails its own test rather than the file.

### scripts/gate-rerun.test.mjs: `process.env.AFK_GATE_LOCK_DIR ??= mkdtempSync(join(tmpdir(), "afk-gate-rerun-lock-"));`

The machine's gate lock is shared with live epics; waiting on theirs hangs this suite.

### scripts/gate-rerun.test.mjs: `const fakeGh = (() => {`

A fake `gh` that names a repository and finds no PR, so the closeout reaches
the push. Only the push test puts it on PATH.

### scripts/gate-rerun.test.mjs: `const repoWith = ({ failRuns, failOutput }) => {`

A repo whose only task already passed, and a baseline command that fails
with `failOutput` on its first `failRuns` runs and passes after.

### scripts/gate-rerun.test.mjs: `runs: () => {`

The baseline's own runs. Not the script's counter: the closeout's
pre-review gate (#59, `kind: "fix"`) runs the same script over the tip.

### scripts/gate-rerun.test.mjs: `hostLoad: () => 0,`

A quiet host unless a test says otherwise: the real load is not this suite's.

### scripts/gate-rerun.test.mjs: `const baselines = fx.gateEvents().filter((event) => event.kind === "baseline");`

Both runs went through the gate lock and are recorded as gate events.

### scripts/gate-rerun.test.mjs: `const fx = repoWith({ failRuns: 0, failOutput: "" });`

coduo-games #65: the baseline was killed at 600s, and the log's last line was
a harmless Dart build notice that read as the cause.

### scripts/gate-rerun.test.mjs: `` // harbour #545 launch-545f, verbatim: a roadmap read during `next build`. ``

\#223: GitHub 5xx and timeouts outside the epic's diff, read as the environment

### scripts/gate-rerun.test.mjs: `const GITHUB_502 = "[roadmap] owner/brightpath open: Roadmap read failed (http): GitHub returned HTTP 502";`

harbour #545 launch-545f, verbatim: a roadmap read during `next build`.

### scripts/gate-rerun.test.mjs: `const VITEST_LOCATOR_TIMEOUT = [`

harbour #545 launch-545g, trimmed: a Playwright locator inside vitest.

### scripts/gate-rerun.test.mjs: `const PLAYWRIGHT_TIMEOUT = [`

A Playwright test-runner timeout, the shape launch-545i's first red carried.

### scripts/gate-rerun.test.mjs: `assert.equal(classifyGateFailure({ output: PLAYWRIGHT_TIMEOUT.replace("e2e/", ""), changedFiles: ["e2e/board.spec.ts"] }).classification, "ticket");`

Playwright prints a path relative to its testDir; the diff is repo-relative.

### scripts/gate-rerun.test.mjs: `` assert.equal(classifyGateFailure({ output: `${PLAYWRIGHT_TIMEOUT}\n[WebServer]   code: 'ECONNRESET'`, changedFiles: ["e2e/board.spec.ts"] }).classification, "ticket"); ``

A timeout inside the diff outranks a dropped connection beside it.

### scripts/gate-rerun.test.mjs: `let reads = 0;`

Quiet for the first run; busy for three reads after it, then quiet.

### scripts/gate-rerun.test.mjs: `fx.git("checkout", "-q", "-b", "feat/203");`

The epic's branch adds the very spec that timed out.

### scripts/gate-rerun.test.mjs: `/**`

The closeout gate (#77)

### scripts/gate-rerun.test.mjs: `const closeoutWith = ({ failRuns, failOutput, laterFailOutput = null, beforeRun = null }) => {`

A repo with a fix commit on top, and a closeout chain of `first` (red with
`failOutput` on its first `failRuns` runs), `second` (red with
`laterFailOutput` when given) and `third`. Each script appends its name to a
log outside the repo, so the assertions read runs that really happened. The
gate lock lives in a temp dir, and each run notes whether it was held then.

### scripts/gate-rerun.test.mjs: `fx.git("branch", "epic-base");`

The epic's base sits one commit behind, so the branch has work to push.

### scripts/gate-rerun.test.mjs: `const push = { prDelivery: { status: "failed", step: "push", at: "t", message: "pre-push: lint failed" } };`

One wording with the epic summary's: only a push is refused; a thrown step is not "error refused".

### scripts/gate-lock.test.mjs: `import test from "node:test";`

scripts/gate-lock.test.mjs — one full gate at a time across every epic on the machine (#178).

harbour #489 and atlas-workspace #928 overlapped their gates five times in two
days; #489's e2e went red at host load 12 and passed 248/248 on a quiet host.
These tests hold the lock from OTHER processes, because that is the case the
lock exists for: two epics are two orchestrators.

### scripts/gate-lock.test.mjs: `const fakeGate = ({ lockPath, root, epic, ms, record, gateLock = true }) => {`

A fake full gate in its own process: takes the lock (unless the project
config turns it off), records when its body ran, and sleeps `ms` inside it.

### scripts/gate-lock.test.mjs: `` const log = readFileSync(`${record}.log`, "utf8"); ``

The waiter named who held it, with the gate kind and since when.

### scripts/gate-lock.test.mjs: `assert.equal(gateLockEnabled({}), true);`

The control for the test above: the sleep is long enough to overlap, so the
serialisation there is the lock's doing.

### scripts/gate-lock.test.mjs: `const dead = spawnSync(process.execPath, ["-e", ""]).pid;`

A pid that certainly exited: a child we waited for.

### scripts/gate-lock.test.mjs: `const holder = holdGateLock(path); // holds forever`

holds forever

### scripts/gate-lock.test.mjs: `const started = Date.now();`

Waits ~1.5s, then runs a 0.6s command under a 1s bound. Counted from the
gate's entry, the bound would have fired before the command even started.

### scripts/gate-lock.test.mjs: `const waiting = lines.filter((line) => line.includes("waiting for the gate lock held by other-repo #928 (baseline"));`

Once on entry, then at the heartbeat: ~1.5s at 400ms is 3 or more lines.

### scripts/gate-lock.test.mjs: `const dir = scratch();`

The closeout fix gate, end to end: it waits for a held lock.

### scripts/gate-lock.test.mjs: `const read = (name) => readFileSync(join(scripts, name), "utf8");`

The other two sites, by the call itself: each wraps its chain, and the
lane's check runner (worker.mjs) never reaches the lock. The baseline and
the post-merge gate are each driven end to end in baseline.test.mjs and
integration-merge.test.mjs.

### scripts/gate-lock.test.mjs: `const dir = scratch();`

A dead, B already took over and holds the lock, C still acts on its stale
view of A, and D tries to create the lock while C is mid-takeover.

### scripts/gate-lock.test.mjs: `const dir = scratch();`

The holder crashed and its pid was reused by an unrelated live process: a
pid check alone would wait behind it for good.

### scripts/gate-lock.test.mjs: `const dir = scratch();`

A taker crashed holding `<lock>.break`. Until the breaker goes stale the
waiter cannot take over; it must sleep between tries, not spin.

### scripts/gate-lock.test.mjs: `const aged = (Date.now() - 9_600) / 1000; // stale in about 400 ms`

stale in about 400 ms

### scripts/reset-gate.test.mjs: `import { test } from "node:test";`

scripts/reset-gate.test.mjs — `afk reset` and a `gate: after` acceptance.

A gate's release is a RECORD (`epicClose.acceptances[<id>]`), not an act, so
unlike every other thing `reset` clears it does not die with the lifecycle.
`acceptedGateIds` stops counting it once the task leaves `passed`, which is
why this looked harmless — but the record itself survives, and now that the
acceptance is what writes `passed`, a surviving record is a deadlock: the
second `--accept` short-circuits on `already` without moving the task, so it
sits in `awaiting_acceptance` forever and the epic can never close on it.

A separate file because `afk selftest` discovers every `scripts/*.test.mjs`.

### scripts/reset-gate.test.mjs: `const acceptedState = () => ({`

A run in which 204 passed and a human already accepted the gate 211.

### scripts/reset-gate.test.mjs: `assert.deepEqual(resolveGateAfterTasks(dag, state), ["211"]);`

The scheduler re-admits it as a gate, not a lane: 204 is still passed.

### scripts/reset-gate.test.mjs: `assert.deepEqual(outcome, { ok: true, already: false });`

`already: true` here would be the deadlock: recorded, but never passed.

### scripts/reset-gate.test.mjs: `const orphaned = () => ({`

docs/failure-modes.md R8. `reset` cleared the lifecycle and left the
`activeWorkers` entry behind, so `afk status` showed every task pending
while the footer still read `workers: 10, 11` — two ghosts with null pids
holding both slots of a `max_parallel: 2` epic. The restart admitted nobody
and looked, once again, like a scheduler that had simply stopped. The only
way out was deleting `.afk/state.json`, which is safe only when no task has
passed yet.

### scripts/reset-gate.test.mjs: `activeWorkers: { 204: { taskId: "204", pid: null }, 211: { taskId: "211", pid: null } },`

Null pids: the orchestrator died between the spawn and the state write,
which is also why `reconcileStaleState` could not kill them.
