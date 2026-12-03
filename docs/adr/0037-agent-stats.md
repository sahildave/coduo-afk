# Reading agent streams: stats, limits, efficiency and exploration

Decisions behind `scripts/agent-stats.mjs`, which reads Claude and Codex JSONL streams and transcripts into live stats, rate-limit reset times, token efficiency and pre-edit exploration metrics.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/agent-stats.mjs`: `import { existsSync, readFileSync, readdirSync } from 'node:fs';`

scripts/agent-stats.mjs — read a worker's JSONL log into live stats.
`claude -p --output-format stream-json` emits one JSON object per line, so a
run can be inspected while it is still in flight.
Powers agent:stats, the dashboard, and auto.mjs's rate-limit detection.

### `scripts/agent-stats.mjs`: `export const CONTEXT_LIMIT = Number(process.env.AGENT_CONTEXT_LIMIT || 1_000_000);`

Keep the display denominator configurable because the model's effective
context window is supplied by the service rather than exposed as a CLI flag.

### `scripts/agent-stats.mjs`: `export const describeTool = (name, input = {}) => {`

A command item carries the whole command string; other item types expose a
useful detail under one of these common fields.

### `scripts/agent-stats.mjs`: `return describeTool(`

`McpToolCallItem` names the tool in `tool` and its server in `server`;
`name` is the older shape. Both, so a stream from either CLI reads.

### `scripts/agent-stats.mjs`: `return describeTool(item.tool ?? item.name ?? item.type, item.arguments ?? item.input ?? {});`

`DynamicToolCallItem` is `{namespace, tool, arguments}`; `name` again is
the older shape.

### `scripts/agent-stats.mjs`: `const contentBlocks = (event) => {`

--- claude stream-json ------------------------------------------------------
`claude -p --output-format stream-json` reports one event per assistant turn:
tool calls arrive as `tool_use` content blocks and finish when the matching
`tool_result` comes back from the user side. The per-item event shape below
is also accepted, so older stream logs still parse.

### `scripts/agent-stats.mjs`: `const first = wall - zoneOffsetMs(zone, wall);`

Second pass: the offset at the answer, not at the guess, holds across DST.

### `scripts/agent-stats.mjs`: `const JUST_PASSED_MS = 3 * 3600_000;`

A reset this recently past is the one the message meant, not tomorrow's:
rolling it forward would fail a lane that should simply retry now.

### `scripts/agent-stats.mjs`: `export const parseResetTime = (text, now = Date.now()) => {`

Reset moment (epoch seconds) named in a limit message, or null. Shapes seen:
"try again at 5:04 PM.", "try again at Oct 2nd, 2026 12:47 AM.",
"try again at Aug 16th", "resets 3pm (Asia/Kolkata)", "resets at 5:30am".
Fail direction: null. An unread message falls back to the old 5-minute
retry, which only wastes time; a wrong far-future reset would fail the lane.

### `scripts/agent-stats.mjs`: `const h = ap ? (Number(hr) % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0) : Number(hr ?? 0);`

12-hour clock when am/pm is given ("12am" is 0, "12pm" is 12), else 24-hour.

### `scripts/agent-stats.mjs`: `if (!year && ms < now - (hr === undefined ? 24 * 3600_000 : JUST_PASSED_MS)) ms = at(nowDate.getFullYear() + 1, mo, Number(day));`

A date with no time is midnight: today's date is past by up to a day.

### `scripts/agent-stats.mjs`: `export const quotaExhaustedUntil = (rateLimit, waitedMs, budgetMs, now = Date.now()) => {`

Epoch seconds of a reset that lies beyond the wait budget left, else null.
Fail direction: null (keep retrying) whenever there is no reset to read.

### `scripts/agent-stats.mjs`: `const texts = [];`

Every message the agent emitted, not just the last one. `lastText` is the
right thing for a progress line and the WRONG thing for harvesting a
deliverable: anything that wakes an agent after it answers — a stale timer,
a late tool result — replaces the answer with whatever it says next.

### `scripts/agent-stats.mjs`: `if (texts.at(-1) !== message) texts.push(message);`

The `result` line usually repeats the final assistant message verbatim.

### `scripts/agent-stats.mjs`: `s.model = e.model ?? e.model_slug ?? e.modelSlug ?? e.item?.model`

A Codex stream names the model NOWHERE today — `thread.started` carries
only a thread id — so this stays null for a Codex run and the model on a
lane's row comes from the role tier that built the command. `e.thread`
is read anyway so that a CLI which starts reporting it is picked up
without a code change; see scripts/fixtures/codex/README.md.

### `scripts/agent-stats.mjs`: `export const finalText = (text) => parseStream(text).lastText;`

Final agent text — what the runner stores in agent-output.log.

### `scripts/agent-stats.mjs`: `export const reportText = (text) => parseStream(text).allText;`

Everything the agent said, oldest first — what a REPORT is read from. Every
consumer scans it backwards for the last block that parses, so a trailing
message that is not the deliverable costs nothing, while a missing one cost a
whole review.

### `scripts/agent-stats.mjs`: `export const reportMessages = (text) => parseStream(text).texts;`

The same messages one by one, oldest first, for a reader that has to know
which message a line came from (scripts/verifier.mjs, prose recovery).

### `scripts/agent-stats.mjs`: `export const COST_WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 };`

--- efficiency --------------------------------------------------------------
Where a lane's tokens went, from the per-message `usage` a Claude stream-json
log (or the session transcript under ~/.claude/projects) carries. Codex
streams report usage per turn only, so they yield `turns: 0` here.

Deliberately NOT computed: narration ratio and tokens-per-changed-line. Both
are gameable and measured at ~0.1% of cost on ten lanes. No composite score
either — the components are printed and the reader weighs them.

### `scripts/agent-stats.mjs`: `const CHARS_PER_TOKEN = 4;`

A rough chars-per-token ratio. Thinking text is stored empty (signature
only), so thinking tokens are what is left of output after visible text and
tool input — an estimate, and labelled one wherever it is shown.

### `scripts/agent-stats.mjs`: `let resultCount = 0;`

stream-json only: the `result` events. Their usage carries the final
output count; each assistant line's own output_tokens is a stub (1-20)
written before the message finished. A transcript has no result event.
A resumed or follow-up turn appends another result whose usage covers only
its own segment, so output and thinking are summed over all of them.

### `scripts/agent-stats.mjs`: `if ('parent_tool_use_id' in e) streamJson = true;`

Only stream-json carries `parent_tool_use_id`; a transcript has `isSidechain`.

### `scripts/agent-stats.mjs`: `if (e.type !== 'assistant' || e.isSidechain || e.parent_tool_use_id) continue;`

Sub-agent turns are billed to the sub-agent, not this lane's context.
A transcript marks them `isSidechain`; stream-json sets
`parent_tool_use_id` to the Agent call that spawned them.

### `scripts/agent-stats.mjs`: `const id = m.id ?? 'line-${messages.size}';`

stream-json emits one line per content block, each repeating the
message's usage — so usage is per message id, never per line.

### `scripts/agent-stats.mjs`: `const outputSource = resultCount ? 'result' : streamJson ? 'stub' : 'transcript';`

'stub': stream-json with no result yet (running or killed lane), so the
per-message sum is a stub count, not the output.

### `scripts/agent-stats.mjs`: `thinkingSource: reportedThinking == null ? 'estimate' : 'reported',`

'reported' when the result event counted thinking tokens, else the
remainder above.

### `scripts/agent-stats.mjs`: `firstContextShare: cacheRead ? (firstContext * Math.max(0, turns - 1)) / cacheRead : null,`

The fixed starting context is re-read on every turn after the first
(which creates it); this is the share of all cache reads that
re-reading accounts for.

### `scripts/agent-stats.mjs`: `const findArchived = (taskId, dir = '.afk/archive', depth = 0) => {`

An archived stream log for a task id: .afk/archive/<epic>/<role>/<id>/stream.jsonl.

### `scripts/agent-stats.mjs`: `export const timeline = (text, limit = 14) => {`

Recent activity, readable — raw JSONL lines are unreadable in a panel.

### `scripts/agent-stats.mjs`: `const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);`

--- lane exploration metrics ------------------------------------------------
Does a lane that reads docs/CODE-MAP.md spend less finding its way around
before it starts editing? These are the numbers that answer it, per lane.

"Before the first edit" is every assistant message before the one carrying
the first Edit/Write/MultiEdit/NotebookEdit call (or a Codex `file_change`).
A message's tokens are its input (uncached + cache write + cache read) plus
its output, so they add up to what the lane was billed for, cached or not.
Each message is charged to the category of its first tool call: `explore`
(ls/grep/find/sed/cat/head/tail/rg via the shell, or Read/Grep/Glob),
`graphify` (graphify explain/path/query), `other` (any other tool, or none).
`tokens` is the billed sum, so it counts the context once per turn; the
context the exploration ADDED is `contextGrowth`: the last pre-edit message's
input minus the first message's (the system prompt and the task brief).
Codex reports usage only when its single turn completes, so a Codex lane's
pre-edit TOKENS read 0; its pre-edit tool calls are still exact.
Messages are de-duplicated by id: a session transcript writes one message
per content block, each carrying the same usage.

### `scripts/agent-stats.mjs`: `const shellCommand = (command) =>`

Codex wraps every command in a login shell: `/bin/zsh -lc "sed -n 1,9p f"`.

### `scripts/agent-stats.mjs`: `const steps = [];`

One step per assistant message (calls merged across its transcript lines)
or per Codex turn/item, in order.

### `scripts/agent-stats.mjs`: `let parsed;`

Same reading as `afk`'s own flag check: `--json=1` is `--json`.

### `scripts/agent-stats.mjs`: `let tasks = {};`

With no id given, "which tasks are running" is a runtime question, and
`.afk/state.json` is the only thing that can answer it.

### `scripts/agent-stats.mjs`: `const isFile = id.endsWith('.jsonl') && existsSync(id);`

A path to a .jsonl (a session transcript) is read as-is; anything else
is a task id under .afk/runs.

### `scripts/agent-stats.mjs`: `if (text == null) {`

A herdr lane writes no stream.jsonl; its usage is in the session
transcript under ~/.claude/projects, which has to be named directly.
