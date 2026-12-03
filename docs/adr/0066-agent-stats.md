# 0414 afk stats --efficiency against real transcripts

This records the facts about Claude and Codex transcripts that `scripts/agent-stats.test.mjs` pins, and where its expected numbers come from. Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/agent-stats.test.mjs`: `import test from "node:test";`

scripts/agent-stats.test.mjs — `afk stats --efficiency` against a real
session transcript excerpt. Expected values come from the reference
implementation (/tmp/impl-eff/analyze.py) run on the same file, so the
numbers below were not computed by the code under test.

### `scripts/agent-stats.test.mjs`: `const streamFixture = fileURLToPath(new URL("./fixtures/claude/stream-excerpt.jsonl", import.meta.url));`

A lane's stream.jsonl (claude -p --output-format stream-json), excerpted.

### `scripts/agent-stats.test.mjs`: `const multiResult = readFileSync(fileURLToPath(new URL("./fixtures/claude/stream-multi-result.jsonl", import.meta.url)), "utf8");`

Two assistant lines and the first two result events of a resumed verifier run.

### `scripts/agent-stats.test.mjs`: `const e = efficiency(transcript);`

11 lines, 5 messages: stream-json writes one line per content block and
repeats the message's usage on each. Summing lines double-counts.

### `scripts/agent-stats.test.mjs`: `assert.equal(e.firstContextShare, (48624 * 4) / 260766);`

The first turn creates that context rather than re-reading it.

### `scripts/agent-stats.test.mjs`: `assert.equal(e.tokens.outputEstimate.text, Math.round(138 / 4));`

text 138 chars, tool input 717 chars (compact JSON of each unique
tool_use input, counted by a separate Python pass); thinking is the
remainder, since a transcript reports no thinking count.

### `scripts/agent-stats.test.mjs`: `` assert.equal(text.stdout.split("\n")[0], `${fixture} efficiency`); ``

Only the efficiency block: the legacy one-line summary disagreed with it.

### `scripts/agent-stats.test.mjs`: `const result = JSON.parse(stream.trim().split("\n").at(-1));`

Each assistant line in stream-json carries a stub output_tokens (1-3
here); only the closing `result` event has the final count. Figures
below are that event's usage, read off the fixture's last line.

### `scripts/agent-stats.test.mjs`: `const e = efficiency(stream);`

Two main-thread messages (one tool call each) and one sub-agent message
(two tool calls) that stream-json marks with parent_tool_use_id.

### `scripts/agent-stats.test.mjs`: `const usage = (input, output, read = 0, write = 0) =>`

Lane exploration metrics: did the lane read docs/CODE-MAP.md, and what did it
spend finding its way around before its first edit.

### `scripts/agent-stats.test.mjs`: `const LANE = [`

A stream-json lane: reads the code map, explores, asks graphify, then edits.

### `scripts/agent-stats.test.mjs`: `test("a message split over transcript lines is counted once and charged to its tool", () => {`

A session transcript writes one line per content block, each repeating the
message's usage: counted once, and charged to the message's tool call.

### `scripts/agent-stats.test.mjs`: `test("a Codex lane's wrapped commands are classified and its file_change is the first edit", () => {`

Codex: commands arrive wrapped in a login shell, edits as `file_change`.
