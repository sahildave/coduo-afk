# Unattended run and supervisor advice decisions

Decisions recorded from the comments in the tests of unattended runs and supervisor advice. Each entry names the source file and quotes the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were swept out.

### `scripts/unattended.test.mjs`: `import test from "node:test";`

scripts/unattended.test.mjs — what keeps an unattended lane working until the
work is done, rather than until its first text-only turn.

Opus 5.5 ends some turns with a progress note and no tool call. Under `-p`
that ends the session; in a herdr pane it leaves the agent idle. Either way
the runner used to hand a half-done lane to the verifier as finished.

### `scripts/unattended.test.mjs`: `for (const name of ["plan-reviewer", "supervisor", "reflector"]) {`

Single-answer roles: one JSON verdict, nothing to keep going on.

### `scripts/unattended.test.mjs`: `const TASK = { id: "7", title: "t", allowedPaths: ["**"], checks: ["true"] };`

Codex gets no --append-system-prompt and no hooks, so what the prompt file
promises has to depend on the backend: the budget line only where the hook
exists, the short no-offer line only where the standing instruction does not.

### `scripts/unattended.test.mjs`: `test("the direct runtime's command hands the paragraph to claude byte for byte", () => {`

The direct runtime builds a shell string, and the paragraph is full of
quotes, backticks and a `$`-free but apostrophe-heavy register. Run the
command through a real shell against a fake `claude` that prints its argv.

### `scripts/unattended.test.mjs`: `const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });`

The direct runtime: `-p` exits 0 on a text-only turn. A fake `claude` stops
the first time with an item open, and ticks it when resumed.

### `scripts/unattended.test.mjs`: `const directLane = ({ sessionId = "sess-1", resume = "tick", firstSleepMs = 0 } = {}) => {`

`resume`: what the resumed session does — "tick" finishes the work, "fail"
exits 1, "hang" never returns. `firstSleepMs` spends budget in the first run.

### `scripts/unattended.test.mjs`: `const settings = JSON.parse(argv[argv.indexOf("--settings") + 1]);`

The lane's clock rides its settings: a PostToolUse hook reading the
budget file the runner wrote into this attempt's run directory at spawn.

### `scripts/unattended.test.mjs`: `assert.notEqual(realpathSync(fx.repo), realpathSync(process.cwd()));`

The project-root guard names the RUN's checkout, which here is not the
runner's cwd (as under `afk epic --worktree`).

### `scripts/unattended.test.mjs`: `assert.ok(guard.hooks[0].command.endsWith(' '${fx.lane.worktree}''), 'guard names the lane: ${guard.hooks[0].command}');`

And names the lane it runs in: the one directory under the lanes dir its
file tools may write. Every other lane is a sibling and refused.

### `scripts/unattended.test.mjs`: `assert.equal(built.outcome, "ready_to_integrate");`

The continuation's work is the lane's work, and its ticks are what was kept.

### `scripts/unattended.test.mjs`: `for (const resume of ["fail", "hang"]) {`

A continuation must never leave the lane worse off than not sending it.

### `scripts/unattended.test.mjs`: `const { built } = await buildDirect(fx, 12_000);`

12s, not 6s: the resume floor is a quarter of the budget, and at 6s a
first session slowed past 4.5s by host load (load average 25 on 15
cores, 2026-10-06) left too little to resume and failed "never resumed".

### `scripts/unattended.test.mjs`: `const fx = directLane({ firstSleepMs: 15_500 });`

Floor is min(5 min, a quarter of 20s) = 5s; the first run spends 15.5s,
leaving 4.5s before the lane's kill for node startup under load.

### `scripts/unattended.test.mjs`: `test("a continued builder's log keeps the first session's report", async () => {`

The first session's closing text is the builder's report; a continuation's
"Done." must not be the only thing agent-output.log keeps.

### `scripts/unattended.test.mjs`: `test("withTimeBudget writes the clock and adds the hook without losing the profile", () => {`

--- the time budget --------------------------------------------------------
Builder and fixer lanes are killed at `agent.timeoutMs` with the work thrown
away. The agent is shown its clock after every tool call so it can leave
time for the checks and the report.

### `scripts/unattended.test.mjs`: `const codex = { backend: "codex", timeoutMs: 1000 };`

Codex has no hooks: the agent is untouched.

### `scripts/unattended.test.mjs`: `const none = spawnSync("sh", [TIME_BUDGET_HOOK, join(dir, "absent")], { encoding: "utf8" });`

No clock, no output, no failure: a missing file must never block a tool.

### `scripts/supervisor-advice.test.mjs`: `import test from "node:test";`

scripts/supervisor-advice.test.mjs — the diagnosis a human never saw.

Two live epics turned on a supervisor call that was mechanically right — the
fast-forward cause, the exact `afk reset`, and why the retry would work this
time — and both times it existed only as one line in `.afk/agent-auto.log`,
which nobody opens while a run is going. Its accuracy argues for a second
surface, not for giving it the loop.

A separate file because `afk selftest` discovers every `scripts/*.test.mjs`,
so a lane adding a file cannot conflict with a lane adding another.

### `scripts/supervisor-advice.test.mjs`: `assert.equal(supervisorRecord({ ...DECISION, recommendation: "leave" }, [], { at: AT }), null);`

`leave` with nothing proposed is the supervisor saying the run is fine.
Recording it would push the last real diagnosis out of view.

### `scripts/supervisor-advice.test.mjs`: `assert.ok(supervisorRecord({ ...DECISION, recommendation: "leave", wake: true }, [], { at: AT }));`

Unless it still wants a human, which is the whole point of `wake`.

### `scripts/supervisor-advice.test.mjs`: `assert.match(lines[1], /advisory/);`

It proposes; it does not act. Saying so on the surface a human reads keeps
the guarantee legible rather than buried in the allowlist's source.

### `scripts/supervisor-advice.test.mjs`: `const state = {`

The failure this avoids: a note about lane 23 still on screen after the
retry passed, which teaches an operator to skim past the block entirely.
Any move off the lifecycle the diagnosis was made against counts — the
reset it PROPOSES lands on `pending`, so a list of "resolved" states would
leave its own remedy's outcome on screen forever.
