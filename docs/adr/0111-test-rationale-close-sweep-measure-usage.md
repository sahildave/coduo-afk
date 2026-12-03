# Test rationale: close, lane sweep, measure report, usage

Why the tests for `afk close --redo`, the lane-process sweep, `afk measure` and token usage are shaped the way they are. Each entry names the test file and the code line its comment sat on, followed by the comment's own words.


### `scripts/close.test.mjs` — `import test from "node:test";`

`afk close --redo`: one closeout fix pass per epic, enforced in code (#228).

Driven through the `afk` CLI in a throwaway checkout. A fake `gh` on PATH
fails every call, so a redo that gets past the refusals stops at the epic
fetch and never reaches GitHub or an agent.

### `scripts/close.test.mjs` — `assert.doesNotMatch(result.stdout, /fix pass/);`

Past the one-pass rule: it stops at the (offline) epic fetch instead.

### `scripts/close.test.mjs` — `assert.equal(gates.length, 1, "the tip is gated before the re-review");`

The prompt no longer tells the verifier to run the checks, so the re-review
must get the runner's gate over the tip, as a close's review does.

### `scripts/close.test.mjs` — `assert.equal(gates[0].epicBase, "main", "the redo's gate gets the epic base");`

(#77 review) The gate reads the epic's diff from this base, so a timeout in
a test the epic touched is the ticket, not the environment, on a redo too.

### `scripts/lane-sweep.test.mjs` — `import test from "node:test";`

scripts/lane-sweep.test.mjs — a run that stops takes its lane processes with it.

After the 2026-10-01 overnight runs ended normally, five lane `claude`
sessions (each with an MCP and a permission-broker child) stayed alive 5 to 9
hours in lane and epic worktrees. Their argv names no lane; only the cwd ties
them to the run. Fakes only: a `sleep` with its cwd inside a fake lane
worktree, and one outside every worktree that must survive.

### `scripts/lane-sweep.test.mjs` — `const closedRepo = () => {`

A repo whose only task already passed, so the run goes straight to close.

### `scripts/lane-sweep.test.mjs` — `const endedWithin = (child, ms) => new Promise((done) => {`

Resolves with the signal that ended the child, or null if it is still alive
after `ms`. The child is ours, so `exit` fires once it is reaped.

### `scripts/lane-sweep.test.mjs` — `const stubborn = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1e6)"], { cwd: lane, stdio: "ignore" });`

An interactive pane shell ignores SIGTERM; it has to be escalated.

### `scripts/measure-report.test.mjs` — `import test from "node:test";`

scripts/measure-report.test.mjs — `afk measure dashboard` and `afk measure
report` over the docs/measure rows (#182).

Every test writes its fixture to its own temp directory and points
AFK_MEASURE_ROOT there: nothing here reads or writes the real docs/measure.

### `scripts/measure-report.test.mjs` — `const order = GRAPHS.map((graph) => html.indexOf('id="graph-${graph.id}"'));`

In the order the ticket lists them.

### `scripts/measure-report.test.mjs` — `assert.ok(!/<script[^>]+src=|<link[^>]+href=|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "")));`

No network from the page: no external script, stylesheet or image.

### `scripts/usage.test.mjs` — `mkdirSync(join(dir, "-Users-x-code-other"));`

Not an AFK folder: ignored.

### `scripts/usage.test.mjs` — `row({ project: "afk-claude", taskId: "1", costUsd: 2 }),`

three afk-claude builder lanes: 2, 4, 10 (the 10 spans two models)

### `scripts/usage.test.mjs` — `assert.deepEqual(r.recommendation.packed.map((i) => i.id), ["role:integration", "role:preflight", "role:fixer", "role:verifier"]);`

cheapest first: preflight 5, integration 3 -> 3, 5, fixer 30, verifier 150 (=188), then afk builders 16 overflows.
