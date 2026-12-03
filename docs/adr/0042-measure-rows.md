# Measure rows: what the tests pin

Decisions recorded in `scripts/measure.test.mjs` about the docs/measure rows (#181) and how the tests isolate them.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/measure.test.mjs`: `import test from "node:test";`

scripts/measure.test.mjs — the docs/measure rows (#181).

Every test points AFK_MEASURE_ROOT at its own temp directory: a test that
wrote into the runner's real docs/measure would be committed by whoever ran
the suite next. The fixture repos carry a GitHub-shaped `origin` URL so the
project name resolves; nothing here touches the network.

### `scripts/measure.test.mjs`: `process.env.AFK_TRANSCRIPTS_ROOT = join(base, "transcripts");`

Never the operator's real ~/.claude/projects.

### `scripts/measure.test.mjs`: `const answered = { ...launch.forecast, stops: [{ ...launch.forecast.stops[0], answer: { kind: "park" } }], unanswered: 0 };`

`afk epic` hands over the forecast it built with the epic's `stops:`
answers, which the DAG does not carry; the row keeps it verbatim.

### `scripts/measure.test.mjs`: `const commands = ["test -f flag", "true"];`

Untracked, so the tree sha is the same on both runs.

### `scripts/measure.test.mjs`: `await baseline(root, ["true", "true"]);`

A different command list on the same tree is not a repeat.

### `scripts/measure.test.mjs`: `const blocked = join(base, "blocked");`

A FILE where the root directory should be: no mkdir under it can succeed.

### `scripts/measure.test.mjs`: `t.after(() => { try { chmodSync(join(afk, "runs"), 0o700); } catch { /* removed */ } });`

The fixture's own cleanup is registered first and runs first; an empty
read-only directory still removes, so this restore may find nothing.

### `scripts/measure.test.mjs`: `const archive = join(base, "archive", "epic-9");`

An archive-shaped folder outside any git repo: state and lanes, no events.

### `scripts/measure.test.mjs`: `writeState(afk);`

A run the runner already closed and recorded is not recorded twice.

### `scripts/measure.test.mjs`: `const { base } = fixture(t);`

measure.mjs as the main module lazily imports fixer.mjs, which imports
measure.mjs back. A top-level `await cli()` deadlocked that cycle: exit 13.

### `scripts/measure.test.mjs`: `const writeHerdrTranscript = (base, { task = "1", kind = "builder", attempt = 1, role = null, model = "claude-opus-5-5" } = {}) => {`

A herdr lane writes no stream.jsonl: its usage lives only in the Claude Code
session transcript, found by the pointer prompt its first message carries.

### `scripts/measure.test.mjs`: `assert.equal(Math.round(byRole.builder.costUsd * 1e6), 3840);`

$4 in, $20 out, $0.20 read, 1h write at 2x input: 40 + 2000 + 200 + 1600 per million.

### `scripts/measure.test.mjs`: `const ROUTED_STATE = {`

#292: two attempts on 401 (Codex exhausted, then Opus passed), one Opus pass
on 402, one Opus failure on 403. Three of four attempts ran on Opus; one of
three tasks passed on its first attempt.

### `scripts/measure.test.mjs`: `assert.equal(gateFields([events[0], { ...events[1], treeSha: "t2" }]).falseReds, 0);`

A green tail on another tree is not this red's rerun.
