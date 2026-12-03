# `gate: after` tasks, the closeout on an incomplete stop, and derived `blocked`

The three overnight-epic findings tested in `scripts/gate-lifecycle.test.mjs`, moved from its comments. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/gate-lifecycle.test.mjs` — `import { test } from "node:test";`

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

### `scripts/gate-lifecycle.test.mjs` — `assert.deepEqual(runnableTasks(dag, state, Date.now(), "211").map((t) => t.id), []);`

Not even by hand. There is nothing an agent can do with a device
walkthrough that would be true, so `afk run --task=211` gets no lane either.

### `scripts/gate-lifecycle.test.mjs` — `assert.deepEqual(resolveGateAfterTasks(dag, state), []);`

Not yet: the work it gates has not landed.

### `scripts/gate-lifecycle.test.mjs` — `assert.deepEqual(resolveGateAfterTasks(dag, state), []);`

Idempotent, and it never reads as done or broken.

### `scripts/gate-lifecycle.test.mjs` — `assert.deepEqual(outcome.pending, []);`

Not counted as never-run and not counted as a failure: it is its own thing.

### `scripts/gate-lifecycle.test.mjs` — `assert.equal(state.tasks["211"].lifecycle, "passed");`

The human's acceptance IS the verdict, so the task leaves the waiting state.

### `scripts/gate-lifecycle.test.mjs` — `const staged = spawnSync("git", ["show", "--name-only", "--format=", "HEAD"], {`

And the honesty requirement: the committed progress table says the true
thing, not `passed` and not `blocked`.

Read from the PER-EPIC path, which is where `flushStatuses` stages it
(#122) — one file per epic, so two epics' merges cannot collide on it. This
assertion is the path's end-to-end proof: it comes from a real run's commit,
not from a helper asked what it would have done.

### `scripts/gate-lifecycle.test.mjs` — `assert.equal(state.epicClose.outcome, "incomplete");`

Advisory: a must-fix review cannot halt the runner (exit 0 above) and
cannot change what the DAG says the epic was.

### `scripts/gate-lifecycle.test.mjs` — `const state = stateOf({ 35: "passed", 40: { lifecycle: "blocked", blockedBy: "35" } });`

Exactly the record epic #5 halted on: #35 merged and went `passed`, #40's
entry still named it as the blocker, and nothing ever re-read the edge.

### `scripts/gate-lifecycle.test.mjs` — `assert.deepEqual(runnableTasks(dag, state).map((t) => t.id), ["40"]);`

And the run does not stop with work left: #40 is schedulable again.

### `scripts/gate-lifecycle.test.mjs` — `const dag = dagOf(task("204"));`

The other `blocked`: a lane that produced no source change. It carries no
`blockedBy`, and un-blocking it would put it straight back into a lane.

### `scripts/gate-lifecycle.test.mjs` — `const fakeClaude = (() => {`

---------------------------------------------------------------------------
Fixture plumbing. Mirrors scripts/epic-close.test.mjs: a real git repo, a fake
`claude` on PATH for the auth preflight, and injected closeout seams so a run
costs no tokens and no GitHub round-trip.
---------------------------------------------------------------------------
