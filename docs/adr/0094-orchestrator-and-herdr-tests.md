# Orchestrator and herdr tests

Decisions recorded in the Orchestrator and herdr tests: scripts/orchestrator-herdr.test.mjs, scripts/orchestrator-lag.test.mjs and scripts/herdr-epic-close.test.mjs. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/orchestrator-lag.test.mjs`: `writeFileSync(join(folder, "other.jsonl"), [`

Not an Orchestrator: a session in the same folder that names every lane.

## `scripts/orchestrator-lag.test.mjs`: `assert.equal(byTask["635"].mentionedAt, "2026-11-12T13:24:00.000Z");`

In time: 4 minutes after the commit. The 12:50 mention predates it.

## `scripts/orchestrator-lag.test.mjs`: `assert.equal(byTask["636"].lagMin, 40);`

Late: the 14:05 tool call and thinking name 636 but do not count; text at 14:40 is 40 min on.

## `scripts/orchestrator-lag.test.mjs`: `assert.equal(byTask["637"].mentionedAt, null);`

Never: only the non-Orchestrator session named 637 and 638.

## `scripts/orchestrator-herdr.test.mjs`: `import test from "node:test";`

scripts/orchestrator-herdr.test.mjs — the argv that starts an Orchestrator in
a herdr pane (#208). Nothing here talks to herdr or a model.

## `scripts/orchestrator-herdr.test.mjs`: `assert.throws(`

No <name>: main must run and fail with the usage error, not exit 0 silently.

## `scripts/orchestrator-herdr.test.mjs`: `const runWithFakeHerdr = async (argv, env = {}) => {`

A fake `herdr` on PATH that logs each call, so main's ordering is testable.

## `scripts/orchestrator-herdr.test.mjs`: `const cosRoot = join(dir, "cos");`

The chief of staff's store lives in this temp home; an open run is opened
through the store module, as `afk cos start` would leave it.

## `scripts/orchestrator-herdr.test.mjs`: `import { formatRelay, markSuggestion, orchestratorProfile } from "./orchestrator-herdr.mjs";`

--- Chief-of-staff command over Orchestrators (2026-10-12) ---

## `scripts/orchestrator-herdr.test.mjs`: `const ansi = "  done.\r\n❯ \x1b[0m\x1b[2mgo with salvage if the fixer gate is green\x1b[0m\r\n";`

`herdr agent read --format ansi` of an idle Orchestrator: the input line is ❯ + a dim (SGR 2) suggestion.

## `scripts/orchestrator-herdr.test.mjs`: `assert.match(markSuggestion("❯ \x1b[0mmerge it\x1b[0m"), /❯ merge it/);`

Text the user really typed is not dim, and stays.

## `scripts/orchestrator-herdr.test.mjs`: `assert.throws(() => formatRelay({ said: "x", at: "13:14 IST" }), /--session/);`

A quote with no source is the laundering shape.

## `scripts/orchestrator-herdr.test.mjs`: `assert.ok(!existsSync(join(settingsArg, "..", "settings.json")));`

The shared profile the running Orchestrators were started with is never rewritten.

## `scripts/orchestrator-herdr.test.mjs`: `test("cold guard: a prompt to a session idle 56 min exits non-zero with the restart line; at 54 min it is delivered", async () => {`

--- Cold guard and start gate (#227) ---

## `scripts/orchestrator-herdr.test.mjs`: `for (const argv of [["prompt", "o", "status?"], ["relay", "o", "--decided", "salvage 548"]]) {`

No transcript under ~/.claude/projects: the age cannot be read.

## `scripts/herdr-epic-close.test.mjs`: `import test from "node:test";`

scripts/herdr-epic-close.test.mjs — an epic's last integrator pane is closed
when the epic closes (issue #111).

`closeHerdrLane` closes a LANE's workspace at integration; the parent
workspace hosting the integrator was never closed by anything. The only thing
that returned its pane's agent to the shell prompt was the NEXT integrator to
reuse it, so the epic's final integrator — with no successor — sat at its
claude prompt forever: one orphan TUI (+ permission broker, ~420 MB) per
closed epic, eight of them after one night on atlas-central.

No live herdr: a fake `herdr` on PATH records every invocation.

## `scripts/herdr-epic-close.test.mjs`: `assert.equal(existsSync(join(fx.dir, ".afk", "herdr.json")), false);`

The registry is launch state for THIS epic's panes; once they are gone a
restart must not adopt ids that no longer exist.

## `scripts/herdr-epic-close.test.mjs`: `const WITH_LANE = { ...REGISTRY, tasks: { 7: { workspaceId: "wT7", paneId: "wT7:p1" } } };`

A failed or blocked lane keeps its pane beside its retained worktree so a
human can read it (auto.mjs task cleanup). The epic close leaves it and keeps
its registry entry; `afk finish` — which prunes the worktree — takes it too.

## `scripts/herdr-epic-close.test.mjs`: `test("no registry means nothing to reap and no herdr call", async () => {`

Null, not zeros: a direct-runtime epic has nothing herdr-side, and the
runner's log should not mention herdr at all.

## `scripts/herdr-epic-close.test.mjs`: `test("a refused close is counted as not closed and never throws", async () => {`

A herdr that refuses (server gone, workspace already closed by hand) must not
fail the close, and must not be reported as reaped.

