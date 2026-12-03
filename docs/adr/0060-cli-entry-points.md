# 0408 CLI entry points: afk start and --root

This records the decisions pinned by `scripts/start.test.mjs` (the one-terminal-per-epic launcher and the session CLI choice) and `scripts/root-flag.test.mjs` (`--root` for reset and salvage). Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/start.test.mjs`: `import test from "node:test";`

scripts/start.test.mjs — `afk start`, the one-terminal-per-epic launcher.

**No test here spawns a real `claude` session or a real orchestrator.** The
two things that would are seams on `startCommand`: `openSession` and
`spawnEpic`, both injected. The one test that spawns a real process is
`the orchestrator outlives the process that started it`, which is the whole
point of the command and cannot be faked — it runs a throwaway Node script as
the stand-in orchestrator and asserts on the process table after its parent
has exited.

### `scripts/start.test.mjs`: `const fakeSpawn = (calls, { alive = () => true, reports = null } = {}) => (options) => {`

A `spawnEpic` that pretends the orchestrator started and stayed up. `reports`
is what that orchestrator writes to `.afk/state.json` once it is up — written
at spawn time, after `startCommand` has taken its launch timestamp, exactly
as a real run does.

### `scripts/start.test.mjs`: `writeFileSync(join(root, ".afk", "orchestrator.lock"), "999999999\n");`

A pid that cannot exist: exceeds every platform's pid_max.

### `scripts/start.test.mjs`: `dashboard: { port: 4137, pid: 9, startedAt: new Date().toISOString() },`

The port the dashboard layer resolved — not one this command chose.

### `scripts/start.test.mjs`: `const outcome = await awaitRun({`

And with no fresh report, the wait times out as "pending" rather than
printing the old port as if the new run had claimed it.

### `scripts/start.test.mjs`: `const skippedReport = () => ({`

A run whose dashboard failed to start carries on without one (#277). It
reports that in `dashboardSkipped`, and `afk start` must read it as started:
not wait out its 120 s as STILL STARTING, and not call a run that has since
finished "exited before it reported a dashboard ... It refused or failed".

### `scripts/start.test.mjs`: `writeFileSync(`

Stands in for epic.mjs: records that it ran, then stays up long enough to
be observed after its parent is gone.

### `scripts/start.test.mjs`: `assert.notEqual(pgid(pid), pgid(process.pid));`

And it is in its own process group, so the terminal's SIGHUP misses it.

### `scripts/start.test.mjs`: `const deadline = Date.now() + 10_000;`

The parent exits without waiting, so the orphan may still be booting Node.
Give it a deadline rather than reading the marker on the first tick.

### `scripts/start.test.mjs`: `test("the session CLI is the one the entry point selected", () => {`

--- the two entry points ---------------------------------------------------

`afk start` and `afk-codex start` are this same file. Which CLI it checks for
and opens is the whole difference, and it arrives in `AFK_BACKEND` — set by
afk.mjs on every subcommand it spawns. Before this, `afk-codex start` refused
on a missing `claude` and then opened a Claude session to watch a Codex run.

### `scripts/start.test.mjs`: `assert.equal(sessionCli(undefined), "claude");`

Absent means Claude, like every other backend read in this runner.

### `scripts/start.test.mjs`: `onPath: (command) => { calls.push(command); return command === "codex"; },`

The recorded argument is what makes this a real assertion: a check that
only counted calls would pass with `claude` hardcoded.

### `scripts/root-flag.test.mjs`: `import test from "node:test";`

scripts/root-flag.test.mjs — `afk reset|salvage --root=<epic checkout>` runs
against that checkout, so an Orchestrator never needs `cd <epic> && afk ...`.
A `cd` outside its working directories sends the whole command to the
auto-mode classifier, which refused `afk salvage 548` on 2026-10-12; a bare
`afk ... --root=` matches the Orchestrator profile's `Bash(afk:*)`.

### `scripts/root-flag.test.mjs`: `assert.match(r.stdout, /task 548 is passed; there is nothing to salvage/, r.stdout + r.stderr);`

Only the state under --root knows task 548; the current directory has none.
