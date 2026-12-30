# 0021: The dashboard

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/dashboard-data.mjs`: `.filter((entry) => !String(entry.worktree).split('/').filter(Boolean).at(-1).startsWith('role-cwd-'))`

A `role-cwd-*` directory is the throwaway checkout a read-only role runs in
(scripts/worktree.mjs `roleCwd`). It is not a lane, it lives for one agent,
and listing it would show the closeout review as a leftover worktree.

### `scripts/dashboard-data.mjs`: `export const pidAlive = (pid) => {`

Is `pid` a process we can still signal? ESRCH means it is gone; EPERM means it
exists but belongs to another user, which still counts as alive.

### `scripts/dashboard-data.mjs`: `export const orchestratorFatal = (state, alive = pidAlive) =>`

The recorded fatal, if the orchestrator that wrote it is really gone (#144).
One rule for `afk status` and the dashboard: a live orchestrator pid outranks
any record, so the two views cannot disagree about whether a run is dead.

### `scripts/dashboard-data.mjs`: `const STAGE_OF = {`

The five stages a ticket walks, drawn as pips so "how far along is this
ticket" has an answer that is not a made-up percentage: queued, building,
review, integrating, passed — each one a lifecycle the runner records.
`passed`, not "done": CONTEXT.md reserves done for a runtime-level hint that
an agent stopped working.

### `scripts/dashboard-data.mjs`: `'no-op': 4,`

A supervisor can rule a task a no-op. `renderCloseout` marks it ✅ beside
passed, so the graph must not leave it sitting at the starting line.

### `scripts/dashboard-data.mjs`: `export const phaseOf = (task) => {`

A merged task's phase, the one the dashboard's bar is coloured by. Copied
from `getPhase` in dashboard.html, keep the two in step. `ready` and
`blocked` are both `waiting` here: the bar and the hub draw them alike.

### `scripts/dashboard-data.mjs`: `export const phaseCounts = (tasks) => {`

`{done, active, review, gate, failed, stale, waiting}` over merged tasks (#244).

### `scripts/dashboard-data.mjs`: `export const stageOf = (status) => STAGE_OF[status] ?? 0;`

How far along the five stages a lifecycle sits. Unknown lifecycles read as queued.

### `scripts/dashboard-data.mjs`: `export const checkSummary = (verification) => {`

A lane's gate results, reduced to what fits on a card. Null when the lane has
no verification record yet — which is NOT the same as "no checks passed", and
the dashboard must not render it as a zero.

### `scripts/dashboard-data.mjs`: `export const depthsOf = (tasks) => {`

Longest dependency chain from a root to each task — the graph column a ticket
is drawn in. `epic-spec.mjs` already refuses a cyclic epic, but a dashboard
that hangs on a malformed state file is worse than one that draws it flat, so
a cycle resolves to depth 0 rather than recursing forever.

### `scripts/dashboard-data.mjs`: `export const mergeDashboardState = (dag, state, worktrees, alive = pidAlive, liveStats = {}) => {`

A worktree directory and a `running` lifecycle both outlive the process that
created them: when the orchestrator dies mid-run its state file freezes with
every in-flight task still marked `running`, and its worktrees stay on disk.
Rendering either as "running" makes a dead run indistinguishable from a live
one. Liveness therefore comes from the recorded pids and nothing else — a task
is `stale` when it claims to be running with no process behind it, and a
worktree with neither a live process nor an active lifecycle is a leftover.

### `scripts/dashboard-data.mjs`: `const vouched = (entry) => (entry.pid == null ? orchestrator.alive : alive(entry.pid));`

A just-spawned agent is recorded before its pid is known; the orchestrator
that is about to fill it in vouches for it.

### `scripts/dashboard-data.mjs`: `const live = (id) => orchestrator.alive || backed.has(id);`

The orchestrator drives the lifecycle itself, so while it lives a task may
legitimately sit between agents with no child process of its own.

### `scripts/dashboard-data.mjs`: `task.status = lifecycleOf(task, state);`

A DAG task carries no status: the display one comes from runtime state.

### `scripts/dashboard-data.mjs`: `task.depth = depths.get(task.id) ?? 0;`

Progress, from what the runner already recorded — no new bookkeeping.

### `scripts/dashboard-data.mjs`: `task.live = task.status === 'stale' ? null : liveStats[task.id] ?? null;`

Live agent stats for the lanes with an agent in flight. A `stale` task's
stream file is frozen, not live: printing its last tool call as current
activity is the dead-run-looks-live bug one field further in.

### `scripts/dashboard-data.mjs`: `dag.progress = {`

Epic-level progress. `passed` is finished tasks and nothing else — a run is
not 4/6 because two lanes are busy.

### `scripts/dashboard-data.mjs`: `fatal: orchestratorFatal(state, alive),`

`{ at, message }` when the orchestrator died on a fatal (#144), cleared
by the next start. `orchestratorFatal` is the rule `afk status` uses too.

### `scripts/dashboard-data.mjs`: `epicClose: epicCloseSummary(state, dag),`

The epic's lifecycle, from the same renderer `afk status` uses — a second
one is how the CLI and the web view start disagreeing about whether a run
is finished. Null until an epic close record exists.

### `scripts/dashboard-herdr-log.test.mjs`: `import test from "node:test";`

scripts/dashboard-herdr-log.test.mjs — the ticket panel on a herdr run.

A `direct` lane streams JSONL into its attempt directory and the panel reads it. A herdr lane draws into a terminal pane and writes nothing there until it ends, so for the whole life of every herdr run the panel answered `no stream log yet · (waiting for output)` — the buttons were real, the log behind them never was. Two channels replace it: the pane while the attempt is the live one, and the scrollback captured into `agent-output.log` afterwards.

Nothing here talks to a model or to a real herdr: `herdr` is a shell script on PATH that prints a known pane.

### `scripts/dashboard-herdr-log.test.mjs`: `const LANE_PANE_TEXT = "⏺ some other agent entirely";`

The lane's OWN pane, which by now hosts whatever ran there next. Answering with it for a finished attempt is the failure the liveness guard exists for.

### `scripts/dashboard-herdr-log.test.mjs`: `const fakeHerdr = (dir) => {`

A `herdr` on PATH that answers `pane read`, and nothing else.

### `scripts/dashboard-herdr-log.test.mjs`: `writeFileSync(join(attempt("builder-1"), "agent-output.log"), "all gates green\n");`

Attempt 1 ended: only the scrollback captured when it finished.

### `scripts/dashboard-herdr-log.test.mjs`: `attempt("integration-1");`

Attempt 2 is the integrator, live in the parent pane. No file at all.

### `scripts/dashboard-herdr-log.test.mjs`: `orchestratorPid: process.pid,`

This process is alive by definition, so the run reads as live — the pane belongs to a dead run otherwise and must not be quoted.

### `scripts/dashboard-herdr-log.test.mjs`: `assert.match(ended.body.timeline, /all gates green/);`

Not the integrator's pane: this attempt is not the live one, so the only honest answer is what it left behind.

### `scripts/dashboard-herdr-log.test.mjs`: `const bare = join(root, ".afk", "runs", "663", "builder-1");`

An attempt that reported nothing has no walk — not a fabricated first phase.

### `scripts/dashboard-herdr-log.test.mjs`: `last = recordPhase(dir, { status: "working", phase: "Resolve", step: 1, total: 7, updatedAt: "2026-09-18T22:07:00.000Z" }, last);`

`.afk-report.json` is rewritten on every poll, not only on a transition: recording each read would put one line per 5s tick in the walk.

### `scripts/dashboard-herdr-log.test.mjs`: `last = recordPhase(dir, null, last);`

A lane with no report yet writes nothing at all.

### `scripts/dashboard-herdr-log.test.mjs`: `assert.equal(lines()[1].step, 5);`

The agent's own timestamp, not the poll's: a phase is dated when it was entered, not when the runner next looked.

### `scripts/dashboard-launcher.test.mjs`: `import test from "node:test";`

scripts/dashboard-launcher.test.mjs — `./dashboard` opens the dashboard on
its own port (PORT, else the port derived from the caller's cwd), replaces a
stale server from another checkout there, and never touches the hub port.
Every test points AFK_HUB_PORT at a free port, so no run of this file (old
launcher or new) can reach the real hub on 4099.

### `scripts/dashboard-launcher.test.mjs`: `const checkout = (t) => {`

A checkout dir holding the launcher, the real dashboard-process.mjs it asks
for the derived port, and a stub server that reports the PORT it was given.
The fake `open` records the URL it was asked to open.

### `scripts/dashboard-launcher.test.mjs`: `let cwd; let derived;`

A caller dir whose derived port is free, so the launcher cannot touch a real dashboard.

### `scripts/dashboard-port.test.mjs`: `import test from "node:test";`

scripts/dashboard-port.test.mjs — the dashboard port, and the ordering of
`afk epic`'s cheapest preflight.

Six concurrent epic runs from six checkouts of one project, on one machine,
on one night: four of them died on a fixed `PORT=4041` already held by a
sibling checkout, each diagnosed cold. The cost was not the refusal — the
refusal was correct — it was that the check ran LAST, after a paid plan
review, the feature branch and `.afk/state.json`, and reported itself only in
a background log. Both halves are pinned here.

Nothing here talks to a model. `gh` and `claude` are shell scripts on PATH,
and the "other project's dashboard" is a four-line `/health` server.

### `scripts/dashboard-port.test.mjs`: `const SPAWNED_CHILD_PORT = String(await freePort());`

One port for this file's spawned children, taken from the OS at load.
The call sites are synchronous `spawnSync` helpers, so the await is hoisted.

### `scripts/dashboard-port.test.mjs`: `assert.equal(derivedDashboardPort(a), derivedDashboardPort(a));`

Same checkout, same port on every run: a bookmarked dashboard URL keeps
working, which is the whole reason this is a hash and not a scan from zero.

### `scripts/dashboard-port.test.mjs`: `assert.notEqual(derivedDashboardPort(a), derivedDashboardPort(b));`

Two checkouts of one project were the actual failure. They must differ
before any scanning happens at all.

### `scripts/dashboard-port.test.mjs`: `assert.equal(derivedDashboardPort("."), derivedDashboardPort(resolve(".")));`

Relative and absolute spellings of one checkout are one port.

### `scripts/dashboard-port.test.mjs`: `assert.deepEqual(resolveDashboardPort({ root, env: {} }), {`

No caller passes a port it did not choose any more — `scripts/auto.mjs`
used to pass `Number(process.env.PORT || 4041)`, and the sentinel that
caught that historical default is gone with it. Absent both, derive.

### `scripts/dashboard-port.test.mjs`: `isolateEnv(t, dir, { PORT: undefined });`

No PORT: this is the path a plain `afk epic` takes, and the port must fall
out of the checkout rather than out of a constant.

### `scripts/dashboard-port.test.mjs`: `const fixture = () => {`

The point of the fixture: `claude` records every invocation. A preflight that
runs in the right order leaves this file absent — no plan review was paid for.

### `scripts/dashboard-port.test.mjs`: `writeFileSync(`

The exact shape that bit epic 2: one uncommitted line in the runner's own
config, edited immediately before the run, which is the expected workflow.

### `scripts/dashboard-port.test.mjs`: `assert.match(result.stderr, /never reaches the lanes/);`

The reason a human needs, and the one epic 1 had to work out: a lane never
sees the edit at all, because its worktree is cut from the committed branch.

### `scripts/dashboard-port.test.mjs`: `assert.doesNotMatch(result.stderr, /Commit or stash unrelated work/);`

The old wording, which called a deliberate config edit unrelated work.

### `scripts/dashboard-port.test.mjs`: `assert.throws(() => readFileSync(fx.claudeLog, "utf8"), { code: "ENOENT" });`

The ordering claim, and the only assertion that costs money when it fails.

### `scripts/dashboard-port.test.mjs`: `const port = Number(SPAWNED_CHILD_PORT);`

Stand in for a sibling checkout's dashboard: the same `/health` shape the
runner serves, answering for a different root. It has to be a separate
PROCESS — the `spawnSync` below blocks this one's event loop, so an
in-process server would never accept the probe's connection and the test
would pass for the wrong reason.
The SAME port `runEpic` hands its child, because the point of the test is
that the child finds this one occupied. The two used to agree by both
spelling out `46000 + (process.pid % 1000)`; they now share the constant,
so the coupling is visible instead of being two copies of a formula.

### `scripts/dashboard-port.test.mjs`: `assert.match(result.stderr, /already serving a different project/);`

Named on STDOUT/STDERR with its remedy, not buried in `.afk/agent-auto.log`.

### `scripts/dashboard-port.test.mjs`: `const SERVER_READY_MS = 60_000;`

---------------------------------------------------------------------------
The run's non-lane agents — verifier, supervisor, fixer, reflector — are
reachable from the page. Each writes `.afk/<dir>/<id>/stream.jsonl`, and the
scan is structural so a role added later needs no edit here. The id comes
from the client, so the traversal guard is pinned beside the happy path.
---------------------------------------------------------------------------

### `scripts/dashboard-port.test.mjs`: `const SERVER_READY_MS = 60_000;`

Node startup plus a listen is 6-10s on an idle machine and worse under the
full suite, so readiness is waited out generously and its failure is stated.
A 3s budget here failed roughly one full-suite run in two, and the failure
read as a broken endpoint rather than a tight clock.

### `scripts/dashboard-port.test.mjs`: `mkdirSync(join(root, ".afk", "plan-review", "56"), { recursive: true });`

The plan reviewer numbers its stream by attempt. Matching only the plain
name made every plan review invisible to the page.

### `scripts/dashboard-port.test.mjs`: `stream("role-invented-tomorrow", "56");`

A role this file has never heard of. The whole point of scanning by shape:
it is listed anyway.

### `scripts/dashboard-port.test.mjs`: `stream("runs", "57", "builder-1");`

A lane's own stream lives one level deeper and belongs to its ticket; an
archived run is a previous epic. Neither is an agent of THIS run.

### `scripts/dashboard-port.test.mjs`: `mkdirSync(join(root, ".afk", "supervisor", "58-ab12"), { recursive: true });`

A supervisor call decided deterministically never spawns an agent: it
writes `decision.json` and no stream. Scanning for streams alone hid every
one of them, along with the epic-close agent's prose — the rulings an
operator most wants to read were the ones with no chip.

### `scripts/dashboard-port.test.mjs`: `writeFileSync(join(root, ".afk", "supervisor", "58-ab12", "prompt.md"), "x".repeat(2000));`

Its prompt is input, not output, and is the biggest file in the directory.

### `scripts/dashboard-port.test.mjs`: `mkdirSync(join(root, ".afk", "supervisor", "59-empty"), { recursive: true });`

Still nothing here: an empty directory is not an agent.

### `scripts/dashboard-port.test.mjs`: `assert.equal(log.body.finished, true);`

The stream carries a result line, so the agent answered — `recent` is a
claim about the file's mtime and this is the one about the agent.

### `scripts/dashboard-port.test.mjs`: `const decision = await getJson(port, "/agent-log?id=supervisor%2F58-ab12");`

The streamless one serves its artifacts, and not its prompt.

### `scripts/dashboard-port.test.mjs`: `for (const bad of [`

The id is client input. None of these may 200.

### `scripts/dashboard-port.test.mjs`: `const missing = await getJson(port, "/agent-log?id=verifier%2F99");`

Well-formed, just not there.

### `scripts/dashboard-port.test.mjs`: `test("every dashboard in the range is discovered, in a stable order", async () => {`

---------------------------------------------------------------------------
Several runs, one page. Discovery is the same `/health` probe the port scan
trusts — no registry file, which would go stale the first time a dashboard
was killed with -9.
---------------------------------------------------------------------------

### `scripts/dashboard-port.test.mjs`: `4104: { status: "fine" },`

Something that answers 200 but is not a dashboard, and a dead one.

### `scripts/dashboard-port.test.mjs`: `assert.deepEqual(probed.sort((a, b) => a - b), [`

Every port in the window, chunked — none skipped, none probed twice.

### `scripts/dashboard-port.test.mjs`: `orchestratorPid: 2_147_483_600,`

A pid that cannot be alive: the dashboard answering says nothing about
whether the RUN is still going, and the tab must not claim otherwise.

### `scripts/dashboard-port.test.mjs`: `656: { lifecycle: "no-op" },`

`no-op` is finished work — `renderCloseout` marks it ✅ beside passed.

### `scripts/dashboard-port.test.mjs`: `assert.equal(health.ok, true);`

The fields the port scan already depends on are untouched.

### `scripts/dashboard-port.test.mjs`: `assert.equal(health.status, "stale");`

A frozen state file with `running` tasks in it is STALE, not idle, and not
running: a live web server is not a live run.

### `scripts/dashboard-port.test.mjs`: `assert.deepEqual(health.counts, { done: 2, active: 0, review: 0, gate: 0, failed: 0, stale: 1, waiting: 0 });`

#244: the per-phase counts sit beside progress, never inside it.

### `scripts/dashboard-port.test.mjs`: `orchestratorPid: process.pid,`

This test process: alive, so `running` is active, not stale.

### `scripts/dashboard-port.test.mjs`: `assert.match(html, /body\[data-embed\] \.peers \{\s*display: none !important;/);`

The strip is hidden by CSS, so the JS that shows it after a sweep cannot bring it back.

### `scripts/dashboard-port.test.mjs`: `assert.ok(HUB_PORT < derivedDashboardPort("/any/checkout"));`

Below the derived window on purpose: no checkout can hash onto it, so
holding it never costs a run the port it needed. `afk hub` holds it; no
dashboard listens there (#237 H4, checked in hub.test.mjs).

### `scripts/dashboard-port.test.mjs`: `const blockingTranscripts = (t) => {`

---------------------------------------------------------------------------
The dashboard is off the launch path. Its lanes warm-up read every Claude
transcript on this machine synchronously inside the listen callback (~15k
files, 2 s warm to 23 s cold), so `/health` missed startDashboard's 3 s
deadline and the epic died before its baseline.
---------------------------------------------------------------------------

### `scripts/dashboard-port.test.mjs`: `const blockingTranscripts = (t) => {`

A transcripts root whose scan never finishes: `.jsonl` files that are FIFOs
with no writer, so opening one to read its head blocks until killed. One sits
in a atlas-workspace folder, the only folders /lanes/compare reads.

### `scripts/dashboard-port.test.mjs`: `t.after(() => server.kill("SIGKILL"));`

SIGKILL: a thread blocked opening a FIFO does not wait for SIGTERM's turn.

### `scripts/dashboard-port.test.mjs`: `for (const path of ["/lanes", "/lanes/compare"]) {`

/lanes and /lanes/compare scan on a cold cache too. On the request thread
that scan held every other request, /health included, until it finished.

### `scripts/dashboard-port.test.mjs`: `await new Promise((done) => setTimeout(done, 300));`

Long enough for the server to take the request before /health is sent.

### `scripts/dashboard-port.test.mjs`: `isolateEnv(t, dir, { PORT: undefined });`

derived port: the case that used to walk 20 ports

### `scripts/dashboard-port.test.mjs`: `const outcome = await startDashboard({ root: dir, logPath, healthTimeoutMs: 50 }).then(`

50 ms is shorter than node takes to boot, so the child is alive and silent.
A start that wrongly succeeds is stopped, so a red run does not hang.

### `scripts/dashboard-port.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-dash-squat-"));`

A dev server bound to 127.0.0.1 answers the probe's /health with a 404, so
the probe calls the port free. The dashboard must then fail to bind (exit
98) and walk on. Bound to `::`, it bound beside the squatter on macOS, the
probe kept reaching the 404, and the start died as a /health timeout.

### `scripts/dashboard-port.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-dash-v6-"));`

Node's default listen (no host) is `::`, e.g. a Next dev server. The
dashboard binds 127.0.0.1 beside it on macOS, and `localhost` resolves to
::1 first, so a printed `http://localhost:P` opened the other process.

### `scripts/dashboard-port.test.mjs`: `let printed = null;`

The link the dashboard prints, and the one the runner prints from the start.

### `scripts/dashboard-process.mjs`: `const samePath = (a, b) => {`

Two spellings of one checkout must compare equal. `resolve` alone does not
do that on macOS, where a temp path arrives as both `/var/...` and
`/private/var/...`; the same trap `isMainModule` in scripts/lib.mjs exists
for. A mismatch here reads as "another project holds this port" and sends the
scan off looking for a port that was never taken.

### `scripts/dashboard-process.mjs`: `export const DASHBOARD_HOST = "127.0.0.1";`

The host the dashboard binds and this probe dials, and so the only host a
printed link may name. `localhost` resolves to ::1 first, and a process that
listens on `::` at the same port (Node's default with no host, e.g. a Next
dev server) shares the port with a 127.0.0.1 bind on macOS: a `localhost`
link opened that process instead of the dashboard.

### `scripts/dashboard-process.mjs`: `const health = (port) =>`

`agent: false`: a fresh connection per probe. The default agent keeps sockets
alive, so a probe that once reached a `::` squatter at this port kept reusing
that socket after the dashboard bound 127.0.0.1, and the start timed out.

### `scripts/dashboard-process.mjs`: `export const EXIT_PORT_IN_USE = 98;`

The exit code of a dashboard whose port someone else bound first. It is the
one start failure that sends the scan to the next port; every other one is
reported as itself.

### `scripts/dashboard-process.mjs`: `const PORT_RANGE_START = 4100;`

The port the dashboard binds, and why it is not a constant.

One machine routinely holds several checkouts of the same project — six ran
concurrently the night this was written — and a fixed 4041 makes a collision
the DEFAULT rather than an edge case. Four of six runs died on it, each
diagnosed cold. So the default is derived from the checkout's absolute path:
two checkouts of one repo cannot pick the same port, and one checkout picks
the same port on every run, which keeps a bookmarked dashboard URL valid.

### `scripts/dashboard-process.mjs`: `export const HUB_PORT = 4099;`

One fixed URL for "show me every run on this machine", deliberately just
BELOW the derived range: no checkout can ever hash onto it, so claiming it
cannot take a port some run needs. The hub (`afk hub`, kept up by launchd via
`afk hub install`) owns it; each dashboard serves only its own derived port.

### `scripts/dashboard-process.mjs`: `const SCAN_ATTEMPTS = 20;`

How far to scan upward from the derived port before giving up. Only applies
when the port was derived; an explicit `PORT=` is honoured exactly.

### `scripts/dashboard-process.mjs`: `export const discoverDashboards = async ({`

Every dashboard listening in the derived range, probed concurrently.

Discovery needs no registry and no broadcast: the range is fixed, the probe
is the same `/health` the port scan already trusts, and a file of "running
dashboards" would go stale the first time one was killed with -9. The probe
IS the truth.

The one thing it cannot see is a dashboard started with an explicit `PORT=`
outside 4100-4499. That is the documented escape hatch for a machine whose
range is congested, and a run that took it is reachable only by its own URL.

`probe` is injected so this is testable without binding 400 sockets.

### `scripts/dashboard-process.mjs`: `return found.sort(`

By project, then port: the order a person reads them in, and stable across
polls so tabs do not reshuffle under the cursor.

### `scripts/dashboard-process.mjs`: `const conflictMessage = (root, conflicts) =>`

One conflict keeps the original wording — that is the `PORT=<n>` case, where
the caller named the port and wants to know who has it. A whole exhausted
window is a different report, and both name the remedy in the message itself:
a diagnosis only a background log can see is not a diagnosis.

### `scripts/dashboard-process.mjs`: `export const probeDashboardPort = async ({`

Find the port this checkout should use, starting at `port` and scanning
upward. A port already serving THIS root is returned for reuse; a port
serving another project is skipped. The probe is the runner's own `/health`
endpoint and never `lsof` — `lsof` reports a free port and loses the race to
whoever binds it next, which is exactly how epic 4 collided three times.

Throws with the remedy in the message when the whole window is taken.

### `scripts/dashboard-process.mjs`: `const logged = (message) => Object.assign(new Error(message), { logPath });`

An error whose message already names the log carries it as `logPath`, so
the caller adds the path only when the message lacks it.

### `scripts/dashboard-process.mjs`: `if (!conflicts.length) throw error;`

The scan window is exhausted by live dashboards; fold in any port we
failed to bind so the message names every port that was tried.

### `scripts/dashboard-process.mjs`: `const exitCode = child.exitCode;`

Read before the kill below, which would make every child look exited.

### `scripts/dashboard-process.mjs`: `if (exitCode === null)`

Alive and silent is not a port conflict: the dashboard bound the port and
never answered. Walking on would only start the same slow server again.

### `scripts/dashboard-process.mjs`: `if (exitCode !== EXIT_PORT_IN_USE)`

Died for any reason but a taken port: say so, rather than blame a port.

### `scripts/dashboard-process.mjs`: `if (explicit)`

A health probe can lose the same race `lsof` loses: the port answered
nothing a moment ago and someone bound it in the gap. That is a reason to
move up, not to die — unless the caller named the port itself.

### `scripts/dashboard-server.mjs`: `const root = process.cwd();`

The runner is installed once and invoked from many projects. Project state
always belongs to the caller's current working directory, never this script's
installation directory.

### `scripts/dashboard-server.mjs`: `const PORT = Number(process.env.PORT || derivedDashboardPort(root));`

Same derivation the runner uses, so a standalone `afk dashboard` lands on
the port the run would have picked rather than the retired fixed 4041.

### `scripts/dashboard-server.mjs`: `const projectName = () => basename(root);`

The run's graph shape lives in `.afk/state.json` (there is no manifest file
any more), so a project with no run yet has nothing to render.
The run's own name for itself. The checkout's directory, because that is what
the operator calls it and `.afk-setup/config.yaml` has no project key — an
invented one would be schema nobody else reads.

### `scripts/dashboard-server.mjs`: `const liveStats = (state) => {`

What the agent on a lane is doing right now, for the lanes that have one.
Bounded: only tasks with a live worker or the integrator are read, and each
read is the same 256 KB tail every other stream read here uses — a 5s poll
must never grow with the size of a run's logs.

### `scripts/dashboard-server.mjs`: `let startedMs = null;`

How long THIS attempt has been going. The runner records no start time
per attempt, but the attempt's own stream file was created when its agent
was spawned, which is the same instant to the second.

### `scripts/dashboard-server.mjs`: `} catch {}`

a stream we cannot stat still reports its counters

### `scripts/dashboard-server.mjs`: `const paneTail = async (paneId, lines = PANE_TAIL_LINES) => {`

The last lines of a pane, for the running log where a full one will not fit.

### `scripts/dashboard-server.mjs`: `const body = async (raw, taskId, kind) => {`

A herdr lane writes no stream, so what it is doing lives only in its pane.

### `scripts/dashboard-server.mjs`: `const streamPath = (taskId, kind, attempt) =>`

Where one attempt's stream lives. One builder, so the three readers below
cannot drift apart on the layout of `.afk/runs`.

### `scripts/dashboard-server.mjs`: `const execFileAsync = promisify(execFile);`

── herdr lanes: the pane IS the log ─────────────────────────────────────
A `direct` lane streams JSONL into its attempt directory; a herdr lane draws
into a terminal and writes NOTHING there until it ends (runtime-herdr.mjs,
"scrollback: the only output channel this runtime has"). So on a herdr run
every ticket answered `no stream log yet` for its entire life, and the panel
the operator opens to watch a lane work was empty by construction.

`.afk/herdr.json` already records which pane hosts which lane — a builder its
own workspace pane, the merger the parent pane the integrator reuses — so the
live channel is one `herdr pane read` away.

### `scripts/dashboard-server.mjs`: `const PANE_TTL_MS = 2_500;`

Several tabs on one panel poll every 3s; a pane read is a subprocess, so it
is cached for one poll interval rather than run per request. Bounded and
never fatal: a missing `herdr`, a closed pane or a slow one all resolve to
null, and the caller falls back to the file on disk.

### `scripts/dashboard-server.mjs`: `const liveAttempt = (state, taskId) => {`

The attempt directory an agent is writing RIGHT NOW for this task, or null.

A pane shows one agent: whichever is in it now. Reading it for an attempt
that has already ended would caption someone else's scrollback with this
attempt's number, so the pane is consulted only for the attempt the runner
records as active — and only while the orchestrator lives, because a dead
run's panes are reused by the next one.

### `scripts/dashboard-server.mjs`: `const TAIL_BYTES = 256 * 1024;`

Per-task logs. Stream files grow to megabytes while a builder runs, so every
read is a bounded tail — never a whole-file read on a 5s poll.

### `scripts/dashboard-server.mjs`: `if (start > 0) {`

A mid-file start almost always lands inside a line; drop that fragment so
JSONL stays parseable.

### `scripts/dashboard-server.mjs`: `const NOT_AGENT_DIRS = new Set(["runs", "archive"]);`

── the agents a run spawns that are not a lane ──────────────────────────
A run is more than its builders: the verifier, the supervisor, the fixer, the
reflector and the plan reviewer each come and go with their own stream, and
until now none of them was reachable from the page. (The epic-close agent is
not one of them — `.afk/epic-close/<id>/` holds rendered prose, no stream.)

The scan is STRUCTURAL, not a list of roles. Every one of them writes
`.afk/<dir>/<id>/stream.jsonl`, and those directory names are string literals
spread across supervisor.mjs, verifier.mjs, fixer.mjs, reflect.mjs, wave.mjs
and epic.mjs — there is no registry to read (`ROLES` in roles.mjs names agent
definitions, not paths). A second hand-typed list here would be one more copy
to drift, and a role added later would be invisible to the page. So: anything
at that exact depth with a stream in it is an agent, and a role added later
appears with no edit here.

`runs/` and `archive/` are excluded by name because they are the only `.afk`
directories that go DEEPER — a lane's stream is at `runs/<id>/<attempt>/` and
is reachable from its ticket, an archived run is a previous epic entirely.

### `scripts/dashboard-server.mjs`: `const STREAM_RE = /^stream(-\d+)?\.jsonl$/;`

`stream.jsonl` for most roles; the plan reviewer numbers its attempts as
`stream-1.jsonl`. Matching only the plain name made every plan review
invisible, which is the failure this pattern exists to stop.

### `scripts/dashboard-server.mjs`: `const name = names.at(-1);`

Sorted by name, so `stream-2` wins over `stream-1`; a plain `stream.jsonl`
is the only file when it exists.

### `scripts/dashboard-server.mjs`: `const ARTIFACT_RE = /\.(json|md)$/;`

A role run's readable leftovers, newest first.

Not every role agent leaves a stream. A supervisor call that is decided
deterministically never spawns one and writes `decision.json` alone; the
epic-close agent writes prose and no stream at all. Scanning for streams only
made exactly those runs — the rulings an operator most wants to read — the
ones with no chip on the page.

`prompt.md` is excluded: it is this run's input, it is the largest file in
most of these directories, and it is already in the ticket.

### `scripts/dashboard-server.mjs`: `const LIVE_WINDOW_MS = 90_000;`

A stream is only live while its agent is writing it. The runner records no
pid for these, so recency is the honest signal — and it is stated as such in
the UI rather than dressed up as liveness.

### `scripts/dashboard-server.mjs`: `recent: Date.now() - newest.stat.mtimeMs < LIVE_WINDOW_MS,`

Recent writes only; whether the agent ANSWERED is `finished`, read
from the stream itself by the log endpoint.

### `scripts/dashboard-server.mjs`: `return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));`

Newest first: what an operator wants is whatever just happened.

### `scripts/dashboard-server.mjs`: `const roleLog = (key) => {`

`<role>/<id>`, both segments whitelisted against traversal, then the resolved
path confirmed to be inside `.afk` — the same belt and braces the lane logs
use. A directory that holds no stream 404s rather than 400s: the id was
well-formed, there is just nothing there.

### `scripts/dashboard-server.mjs`: `const body = artifacts`

8 KB each so one long review cannot bury the decision beside it.

### `scripts/dashboard-server.mjs`: `attempts: [],`

A role run has no attempts to switch between: one directory, one
stream. The panel renders an empty switcher rather than a fake one.

### `scripts/dashboard-server.mjs`: `const runDir = (id) => {`

The id comes from the client. Whitelist its shape, then confirm the resolved
directory is still inside .afk/runs — belt and braces against traversal.

### `scripts/dashboard-server.mjs`: `const phaseWalk = (dir, attempt) => {`

The phase walk this attempt reported, oldest first.

`runtime-herdr.mjs` appends one line per transition (`recordPhase`). A lane
that never reported — any `direct` lane, or a herdr lane that died before its
first phase — has no file and gets an empty walk, which the panel omits
rather than drawing as a stalled first phase.

### `scripts/dashboard-server.mjs`: `const mtime = (name) => {`

The highest attempt number is not always the live one — a retry can be
abandoned and an earlier builder left running. Default to whichever stream
was written most recently; a herdr attempt has no stream to compare, so its
own directory's mtime stands in.

### `scripts/dashboard-server.mjs`: `const ended = tail(resolve(dir, attempt, "agent-output.log"), 16 * 1024)`

agent-output.log is written when the attempt ends. On a `direct` lane that
means it belongs to an earlier run while a stream is live, so it is shown
only once this attempt has a result; on a herdr lane it is the ONLY file
the attempt leaves behind, and withholding it was most of "there is never a
log in these buttons".

### `scripts/dashboard-server.mjs`: `const state = json(".afk/state.json") ?? {};`

No stream: a herdr lane. Its pane is the live channel while the attempt is
the active one, and its captured scrollback is what is left afterwards.

### `scripts/dashboard-server.mjs`: `const RUNNING_LIFECYCLES = new Set(["running", "integrating"]);`

── who else is running on this machine ──────────────────────────────────
`/health` is the contract the port scan already depends on, so the extra
fields are additive: an older dashboard still answers `{ok, pid, root, port}`
and the tab strip falls back to its directory name.

`alive` is the ORCHESTRATOR's pid, not this server's. A dashboard outlives
its run — that is the whole reason the page distinguishes running from stale
— so a tab that said "alive" because a web server answered would be the same
lie one level up.

### `scripts/dashboard-server.mjs`: `status: runStatus(state),`

The RUN's status, in the same three words the page shows at the top: a
dashboard answering says nothing about whether its run is still going,
and a frozen state file full of `running` tasks is stale, not idle.

### `scripts/dashboard-server.mjs`: `counts: phaseCounts(`

#244: tasks per phase, for the hub's coloured bar. A sibling of
`progress`, not inside it, so nothing that reads `progress` changes.
Statuses come from the same merge `/state` uses (stale needs the pids);
no worktrees and no live stats, so a probe never shells out to git.

### `scripts/dashboard-server.mjs`: `const PEERS_TTL_MS = 10_000;`

Sweeping 400 ports costs a round of probes, so it is cached briefly: several
open tabs polling at once must not turn into several sweeps a second.

### `scripts/dashboard-server.mjs`: `res.end(page.searchParams.get("embed") === "1" ? html.replace("<body>", "<body data-embed>") : html);`

#243: inside a hub tab (`?embed=1`) the hub's own tabs already switch
runs, so the page is marked and its peer strip hidden by CSS. Fails
open: if `<body>` ever gains an attribute the strip shows again, which
the `?embed=1` test in dashboard-port.test.mjs catches.

### `scripts/dashboard-server.mjs`: `} else if (req.url === "/state" || req.url === "/manifest") {`

`/state`, not `/manifest`: planning/manifest.json was dissolved and no
file of that name exists any more. `/manifest` still answers so a page
left open across the upgrade keeps refreshing instead of going blank.

### `scripts/dashboard-server.mjs`: `} else if (req.url === "/health") {`

/usage, /lanes and their pages: scripts/machine-views.mjs, shared with the hub.

### `scripts/dashboard-server.mjs`: `server.listen(PORT, DASHBOARD_HOST, () => {`

The host the runner's /health probe dials (scripts/dashboard-process.mjs).
Bound to `::` instead, macOS let this listen succeed beside another process
on 127.0.0.1:<port>; the probe then reached that process, and a taken port
read as a dashboard that never answered /health, so the port walk never ran.
The printed link names the same host. Not `localhost`: it resolves to ::1
first, and a process on `::` at this port (Node's default with no host) binds
beside this one on macOS, so a `localhost` link opened that process instead.

### `scripts/dashboard-server.mjs`: `const lanes = JSON.stringify(new URL("./lanes.mjs", import.meta.url).href);`

Read every lane transcript once, so the first /lanes answers from the disk
cache (cold read measured ~7s on 2,268 transcripts, 23s on ~15k). In a
worker: on this thread the read is synchronous and /health went unanswered
for its whole length, which failed the runner's start. The worker writes
the cache file; each /lanes worker (scripts/machine-views.mjs) loads it.

### `scripts/dashboard-server.mjs`: ``

The hub port (4099) belongs to `afk hub`, kept up by launchd (#226, #229).
A dashboard never listens there: one that did held the port while the hub
was down, or shared it on `::` so `localhost:4099` opened the old page (#237 H4).

### `scripts/machine-views.mjs`: `import { readFileSync } from "node:fs";`

scripts/machine-views.mjs — the two machine-wide pages, AFK spending
(usage.html) and AFK lanes (lanes.html), and the JSON they fetch. They read
Claude Code transcripts on this machine and need no run, so the dashboard
server and the hub serve them through this one function.

  GET /usage.html, /lanes.html   the pages (`?embed=1` hides their nav links)
  GET /usage[?all=1]             token usage and cost (scripts/usage.mjs)
  GET /lanes[?days=N&project=]   context and tool calls per lane (scripts/lanes.mjs)
  GET /lanes/compare             the codemap-removal routine's table
  GET /lanes/opening[?days=N]    opening context per day, by session type

### `scripts/machine-views.mjs`: `const lanesModule = JSON.stringify(new URL("./lanes.mjs", import.meta.url).href);`

The lanes reports read every transcript on a cold cache (~7s on 2,268 files,
23s on ~15k). On the request thread that read is synchronous, and every
other request, /health included, waited behind it. So each runs in a worker
and the request is answered when it finishes; the worker loads the disk cache
the dashboard's warm-up writes, and writes back what it read.

### `scripts/machine-views.mjs`: `export const serveMachineView = (req, res) => {`

Answers the request and returns true when it is one of the machine views.

### `scripts/machine-views.mjs`: `answer(res, 200, { ...usageReport({ month: q.get("all") !== "1" }), insights: insightsReport() });`

`insights` (trailing 30 days, plus last week's Claude Code share) is the
same whichever period is asked for.

### `scripts/dashboard-mirror.mjs`: `await writeFile(`${base}.json`, JSON.stringify({ v: 1, at, final, ...run }));`

A cloud machine takes no inbound connection, and a claude.ai page may not fetch
other hosts. The one place both reach without a model is the claude.ai
project's shared folder. The file is written every tick even when nothing
changed, because its time is the page's only sign that the machine is alive. A
failed write is one line in the log and never stops the dashboard. Writes are
asynchronous and the last one has four seconds, because a shared folder that
blocks must not keep the dashboard, or the runner that stops it, alive.

### `scripts/cloud-dashboard.page.js`: `window.fetch = async (address) => {`

The page is `dashboard.html` itself with its requests answered from the copied
files, so there is one dashboard to maintain. A copy older than three minutes
shows its running tickets as stale: a frozen page that says "running" is the
worse error.
