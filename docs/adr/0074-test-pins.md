# What the smaller test files pin

Status: accepted (recorded 2026-12-03 from code comments)

Why cases in `restart.test.mjs`, `model-check.test.mjs`, `dashboard-herdr-log.test.mjs`, `quota-reset.test.mjs` and `herdr-codex.test.mjs` exist, moved out of their code comments. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

### `scripts/quota-reset.test.mjs` — `import test from "node:test";`

scripts/quota-reset.test.mjs — a limit message with no machine-readable resetsAt still yields one, so a quota hours away fails the lane at once instead of retrying every 5 minutes for 12 hours (AGENTS.md A#4).

### `scripts/quota-reset.test.mjs` — `const now = Date.UTC(2026, 10, 15, 15, 30);`

2026-11-15 21:00 IST.

### `scripts/quota-reset.test.mjs` — `const at = parseResetTime("You've hit your weekly limit · resets 6:30am (Asia/Calcutta)", now);`

The real message that stopped two lanes on 2026-11-15.

### `scripts/quota-reset.test.mjs` — `assert.equal(parseResetTime("try again at Mar 14th, 2027 3:30 AM (America/New_York)", now) * 1000, Date.UTC(2027, 2, 14, 7, 30));`

2027-03-14 is the US spring-forward day: 3:30am EDT is 07:30Z.

### `scripts/herdr-codex.test.mjs` — `const config = args.flatMap((arg, i) => (args[i - 1] === "-c" ? [arg] : []));`

An unattended lane must never stop at Codex's "Update available" prompt: herdr reads it as blocked during startup and the attempt never runs (#295).

### `scripts/herdr-codex.test.mjs` — `for (const [fixture, expected] of [`

#292 defect 3: only a message that NAMES a quota or usage limit is exhaustion. A bare 429 is a transient throttle ("rate-limit"), and quoted historical error text is nothing. Both the captured `codex exec --json` streams and interactive pane captures are read.

### `scripts/dashboard-herdr-log.test.mjs` — `import test from "node:test";`

scripts/dashboard-herdr-log.test.mjs — the ticket panel on a herdr run.

A `direct` lane streams JSONL into its attempt directory and the panel reads it. A herdr lane draws into a terminal pane and writes nothing there until it ends, so for the whole life of every herdr run the panel answered `no stream log yet · (waiting for output)` — the buttons were real, the log behind them never was. Two channels replace it: the pane while the attempt is the live one, and the scrollback captured into `agent-output.log` afterwards.

Nothing here talks to a model or to a real herdr: `herdr` is a shell script on PATH that prints a known pane.

### `scripts/dashboard-herdr-log.test.mjs` — `const LANE_PANE_TEXT = "⏺ some other agent entirely";`

The lane's OWN pane, which by now hosts whatever ran there next. Answering with it for a finished attempt is the failure the liveness guard exists for.

### `scripts/dashboard-herdr-log.test.mjs` — `const fakeHerdr = (dir) => {`

A `herdr` on PATH that answers `pane read`, and nothing else.

### `scripts/dashboard-herdr-log.test.mjs` — `writeFileSync(join(attempt("builder-1"), "agent-output.log"), "all gates green\n");`

Attempt 1 ended: only the scrollback captured when it finished.

### `scripts/dashboard-herdr-log.test.mjs` — `attempt("integration-1");`

Attempt 2 is the integrator, live in the parent pane. No file at all.

### `scripts/dashboard-herdr-log.test.mjs` — `orchestratorPid: process.pid,`

This process is alive by definition, so the run reads as live — the pane belongs to a dead run otherwise and must not be quoted.

### `scripts/dashboard-herdr-log.test.mjs` — `assert.match(ended.body.timeline, /all gates green/);`

Not the integrator's pane: this attempt is not the live one, so the only honest answer is what it left behind.

### `scripts/dashboard-herdr-log.test.mjs` — `const bare = join(root, ".afk", "runs", "663", "builder-1");`

An attempt that reported nothing has no walk — not a fabricated first phase.

### `scripts/dashboard-herdr-log.test.mjs` — `last = recordPhase(dir, { status: "working", phase: "Resolve", step: 1, total: 7, updatedAt: "2026-09-18T22:07:00.000Z" }, last);`

`.afk-report.json` is rewritten on every poll, not only on a transition: recording each read would put one line per 5s tick in the walk.

### `scripts/dashboard-herdr-log.test.mjs` — `last = recordPhase(dir, null, last);`

A lane with no report yet writes nothing at all.

### `scripts/dashboard-herdr-log.test.mjs` — `assert.equal(lines()[1].step, 5);`

The agent's own timestamp, not the poll's: a phase is dated when it was entered, not when the runner next looked.

### `scripts/model-check.test.mjs` — `import test from 'node:test';`

scripts/model-check.test.mjs — the Opus 5.5 lane hardening:

1. a role silently moved to another model is recorded, logged and surfaced; 2./3. the implementer's checklist lives in scratch outside the lane, is copied back under .afk/runs/, and is named to the supervisor; 4. a verifier finding says how to show it fails, and that reaches the fixer.

### `scripts/model-check.test.mjs` — `const init = (model) => JSON.stringify({ type: 'system', subtype: 'init', model });`

--- fixtures: stream.jsonl lines in the shape `claude -p --output-format stream-json` writes them (checked against real lane streams) -------------

### `scripts/model-check.test.mjs` — `const raw = stream(`

No real stream on this machine shows a safeguard switch yet; this fixture encodes the assumption stated in scripts/model-check.mjs (init keeps the starting model, later turns carry the fallback model).

### `scripts/model-check.test.mjs` — `for (const raw of [`

A herdr pane, a Codex stream and a fast-forward merge all look like this.

### `scripts/model-check.test.mjs` — `said('claude-haiku-4-5', { parent_tool_use_id: 'toolu_1' }),`

A sub-agent runs on its own definition's model; that is a choice.

### `scripts/model-check.test.mjs` — `const fakeLane = (answeredOn) => {`

A lane and a fake `claude` that reads its prompt from stdin, keeps a checklist at the scratch path the prompt names, makes one edit, and answers on the model `answeredOn` — the forced mismatch.

### `scripts/model-check.test.mjs` — `assert.equal(built.outcome, 'ready_to_integrate');`

Not failed: the work continued legitimately.

### `scripts/model-check.test.mjs` — `const note = readLaneVerification(fixture.repo, '301', built.commitSha);`

The copy restart and integration read back, off the task commit.

### `scripts/model-check.test.mjs` — `assert.equal(built.verification.checklistPath, join(runDir, 'checklist.md'));`

Copied back under .afk/runs/, and the scratch removed.

### `scripts/model-check.test.mjs` — `assert.equal(git(fixture.repo, 'show', '--name-only', '--format=', built.commitSha).stdout.trim(), 'feature.txt');`

Nothing of it rode the branch.

### `scripts/model-check.test.mjs` — `const evidence = supervisorEvidence('lane_failed', { taskId: '301', verification: built.verification });`

And the supervisor is told where it is, for every lane event.

### `scripts/model-check.test.mjs` — `writeFileSync(join(fixture.bin, 'herdr'), '#!/bin/sh\necho "herdr: no server" >&2\nexit 1\n');`

A herdr that fails every call: `runHerdrRole` throws before any agent runs.

### `scripts/model-check.test.mjs` — `const clean = renderPrBody({ epic: { id: '9' }, dag: { tasks: [{ id: '302', title: 'b', dependsOn: [] }] }, state: { tasks: { 302: state.tasks[302] } }, renderedAt: 'T' });`

A clean run leaves no trace in the body, not even a blank line (the body's own blank-line collapse sees to it; this pins that it stays so).

### `scripts/model-check.test.mjs` — `const merged = fixerItems({ status: 'ok', findings: [withProof], mustFix: ['no auth check'], criteria: [] });`

A must-fix line restating the same finding keeps the reproduction.

### `scripts/model-check.test.mjs` — `assert.match(prompt, /local, non-interactive command that terminates/);`

Bounded: only a local command that ends by itself, never a server or a human harness.

### `scripts/model-check.test.mjs` — `recordIntegratorModelCheck(taskRuntime, { ...switched, observed: { 'claude-opus-5-5': 1 }, status: 'match' });`

The retry stayed on the model it started on: the PR must not name a switch the merge that landed never had.

### `scripts/model-check.test.mjs` — `recordIntegratorModelCheck(taskRuntime, switched);`

A fast-forward retry (no agent, `unknown`) replaces it too.

### `scripts/model-check.test.mjs` — `recordIntegratorModelCheck(taskRuntime, switched);`

And a second switch replaces the first rather than keeping the stale one.

### `scripts/restart.test.mjs` — `import { spawn, spawnSync } from "node:child_process";`

#146: opt-in auto-restart after an orchestrator fatal, through the real `afk epic` CLI and real processes.

The fault is injected by a preload (`--import`) that makes `fs.symlinkSync` throw. The runner's only call to it is `worktreeSetup.link` inside `prepareBuilder`, so the throw lands in the scheduler loop — the place #841's TypeError came from — after plan review, preflight, dashboard and baseline have all passed. The preload is an exec argument, so a restart only faults again if it really re-ran the same argv.

Nothing touches the network or a model, and nothing reaches the desktop: `gh`, `claude` and `terminal-notifier` are scripts on PATH that log what they were asked, and lanes live in a temp directory.

### `scripts/restart.test.mjs` — `const FAKE_CLAUDE = '#!/usr/bin/env node`

Every agent this run reaches is a reader (auth probe, plan reviewer), and a clean report satisfies all of them. No builder starts: the fault fires first. It is also a child the run spawns, so it reports any restart variable it inherited (#146: they must not leak into checks, builders or hooks).

### `scripts/restart.test.mjs` — `const FAULT = 'import fs from "node:fs";`

`distinct`: each process throws a differently worded message. `same`: every process throws the same fault, worded with its own pid and time, which is what the comparison has to see through. `FAULT_HOLD` keeps the event loop busy after the throw, the way the dashboard child and herdr output held #136's process open for ~15 minutes.

### `scripts/restart.test.mjs` — `writeFileSync(join(repo, ".gitignore"), ".afk/\nnode_modules/\n");`

Ignored, so it exists only in this checkout and every lane has to link it.

### `scripts/restart.test.mjs` — `t.after(() => {`

Whatever a red run left alive: every process that faulted, every successor the log names, and anything the test itself started.

### `scripts/restart.test.mjs` — `const launch = async (fx, mode, { env = {}, onOutput = () => {} } = {}) => {`

`afk epic` with the fault preloaded. Resolves when the launched process has exited; `onOutput` sees its stdout and stderr as they arrive.

### `scripts/restart.test.mjs` — `const chainEnd = (fx, ms = 90_000) =>`

The chain is over: a stop is on record and every process that faulted is gone.

### `scripts/restart.test.mjs` — `mkdirSync(join(fx.repo, ".afk"), { recursive: true });`

A leftover from an earlier launch: each restart's file starts fresh.

### `scripts/restart.test.mjs` — `assert.equal(state.customInstructions, "keep it small");`

Custom instructions carried over: the same argv, and the state guard that refuses a different string never fired.

### `scripts/restart.test.mjs` — `assert.match(readFileSync(join(fx.repo, ".afk", "restart-1.log"), "utf8"), /injected fault bravo/);`

Each successor wrote to its own file, not to the parent's pipe.

### `scripts/restart.test.mjs` — `const fx = fixture(t, { autoRestart: 1 });`

A check that runs this runner's own suite (this repo's does) saw AFK_RESTART_ATTEMPT and ran restart.test.mjs as "a restarted run".

### `scripts/restart.test.mjs` — `assert.notEqual(state.restart.last.message, state.fatal.message);`

The two messages differ as written (pid, time) and equal once normalised.

### `scripts/restart.test.mjs` — `const fx = fixture(t, { autoRestart: 2 });`

Inherited stdio died with EPIPE on the successor's first write once the reader went away, before it could log anything.

### `scripts/restart.test.mjs` — `const { signal, code } = await launch(fx, "distinct", {`

FAULT_HOLD keeps the predecessor alive for EXIT_GRACE_MS after the restart line. Without it the process exits ~0.5ms after writing the line, and the SIGINT races that exit: it lands after the handlers are gone, so the successor is never told to stop.

### `scripts/restart.test.mjs` — `await new Promise((done) => setTimeout(done, 3_000));`

Time for a successor that survived to fault, so a red run shows it.

### `scripts/restart.test.mjs` — `const fx = fixture(t, {});`

#136: after the fatal, the process lived ~15 minutes, held open by the dashboard child and herdr output. With no restart to hand over to, it still has to go.

### `scripts/restart.test.mjs` — `const restartWith = async (fx, spawnChild) => {`

`restartAfterFatal` arms signal handlers, so it runs in a child of its own rather than in this test process.

### `scripts/restart.test.mjs` — `const seedRestarted = (fx) => {`

The state a restart's predecessor left: a fatal, and the record of restart 1.

### `scripts/restart.test.mjs` — `const fx = fixture(t, {});`

#136: the process that died on a fatal lingered ~15 minutes, and its `process.on("exit", release)` was still armed when it finally went. By then the lock is a restart's, and removing it lets a third one start.

### `scripts/restart.test.mjs` — `const SAME_WALL = [`

Each pair is one failure hit twice: it must compare equal.

### `scripts/restart.test.mjs` — `const DIFFERENT_WALL = [`

Different failures: they must not.
