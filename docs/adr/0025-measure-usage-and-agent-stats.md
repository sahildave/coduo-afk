# 0025: Measure, usage, agent stats and lane metrics

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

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

### `scripts/agent-stats.mjs`: `const h = ap ? (Number(hr) % HALF_DAY_HOURS) + (ap.toLowerCase() === 'pm' ? HALF_DAY_HOURS : 0) : Number(hr ?? 0);`

12-hour clock when am/pm is given ("12am" is 0, "12pm" is 12), else 24-hour.

### `scripts/agent-stats.mjs`: `if (!year && ms < now - (hr === undefined ? DAY_MS : JUST_PASSED_MS)) ms = at(nowDate.getFullYear() + 1, mo, Number(day));`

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

### `scripts/lanes.mjs`: `import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";`

> scripts/lanes.mjs — lane efficiency: context and tool calls per AFK lane,
> read from the Claude Code session transcripts (the same files as usage.mjs).
>
> One row per top-level session transcript: laneMetrics (context added and tool
> calls before the first edit, code-map read) and efficiency (turns, tools) from
> agent-stats.mjs, plus peak context, model, cost and timing. Cached per file by
> size + mtime, so only a transcript that moved is read again.
>
> `compareLanes` reproduces ~/code/projects/codemap-lanes.mjs: same folders
> (atlas-workspace), same window (file mtime), same filter (lanes that edited),
> same median (upper middle).

### `scripts/lanes.mjs`: `const KEEP = /"assistant"|"result"|turn\.completed|item\.started/;`

> Only these lines feed the metrics; user lines (tool results) are most of the
> bytes and are skipped before JSON.parse. A user line that happens to contain
> one of these strings is parsed and then ignored by type, so this is safe.

### `scripts/lanes.mjs`: `export const CACHE_VERSION = 2;`

> Rows persist to disk so a restarted dashboard does not re-read every
> transcript (~7s cold on 2,268 files). Bump CACHE_VERSION when a row's shape
> or meaning changes. `AFK_LANES_CACHE` moves the file; the tests set it.

### `scripts/lanes.mjs`: `const saveCache = () => {`

> Written beside the cache and renamed over it: the dashboard's warm-up worker
> and every /lanes worker (dashboard or hub) each hold their own cache and write
> the same file, and an in-place write let a reader parse half of one and start empty.
> The temp name is per writer (pid and thread), so two writers never share one.

### `scripts/lanes.mjs`: `try { rmSync(tmp, { force: true }); } catch {}`

> A read-only home only costs the next cold start.

### `scripts/lanes.mjs`: `export const laneOf = (path, folder = null) => {`

> One lane row for a transcript path; null when unreadable. Cached by size + mtime.

### `scripts/lanes.mjs`: `const tail = [...text.slice(-65536).matchAll(/"timestamp":"([^"]+)"/g)].pop();`

> The last timestamp in the file, which may sit on a skipped line. Copied
> through Date: a regex match is a slice that would keep the whole file alive.

### `scripts/lanes.mjs`: `export const collectLanes = ({ root = transcriptsRoot(), since = 0, match, now = Date.now() } = {}) => {`

> Every top-level AFK session touched since `since` (ms), one lane row each.

### `scripts/lanes.mjs`: `export const median = (values) => {`

> The median codemap-lanes.mjs uses: the upper middle of the sorted values.

### `scripts/lanes.mjs`: `const isLane = (r) => r.role !== "preflight" && r.role !== "unknown";`

> Sessions that are not lanes: the one-word preflight ping, and openings no
> runner prompt matches.

### `scripts/lanes.mjs`: `export const lanesReport = ({ days = 30, project = null, now = Date.now(), root } = {}) => {`

> What /lanes serves: headline, daily trend, by project, by role, every lane, live lanes.

### `scripts/lanes.mjs`: `const openingOf = (path) => {`

> A transcript's first turn: its start time and context size. Cached like a lane row.

### `scripts/lanes.mjs`: `export const openingTrend = ({ root = transcriptsRoot(), days = 30, now = Date.now() } = {}) => {`

> Median opening context per day for each kind of session: main sessions, AFK
> lanes (preflight pings dropped) and sub-agents of either. Main is every other
> top-level session, so it includes scheduled tasks and runner helpers no role
> opening matches. Every project, because a main session has no lane project.

### `scripts/lanes.mjs`: `export const codemapWindow = ({ from, to = "2999-01-01", root } = {}) => {`

> The codemap-lanes.mjs table for one window [from, to] (dates, `to`
> inclusive): edited atlas-workspace lanes, split by whether they read the
> code map. Window and folder rule are that script's, not this page's.

### `scripts/lanes.mjs`: `export const compareLanes = ({ since = "2026-10-05", baselineFrom = "2026-08-25", baselineTo = "2026-10-03", root } = {}) => ({`

> Baseline [baselineFrom, baselineTo] against everything since `since`, as the routine compares them.

### `scripts/lanes.test.mjs`: `import test from "node:test";`

scripts/lanes.test.mjs — lane efficiency rows, report and the code-map comparison.
Fixtures only: every test points the readers at a temp transcripts root.

### `scripts/lanes.test.mjs`: `const toolResult = () => JSON.stringify({ type: "user", timestamp: "2026-10-06T10:00:30Z", message: { content: [{ type: "tool_result", content: "x".repeat(5000) }] } });`

A large tool result: skipped before parsing, so it must not change any number.

### `scripts/lanes.test.mjs`: `test("two processes writing one lanes cache at once never leave a reader a partial file", async (t) => {`

The dashboard's warm-up worker, its /lanes workers and the hub each hold their
own cache and write one file. Written in place, a reader could parse half of
one, and loadCache then started empty without a word.

### `scripts/lanes.test.mjs`: `const wideLane = (task, k) => [`

Distinct tool names make each row big, so the file passes 1 MB and one
write takes long enough for a reader to land inside it.

### `scripts/lanes.test.mjs`: `` const code = `import { appendFileSync } from "node:fs"; ``

Each round appends to a transcript, so the row moves and saveCache writes.

### `scripts/lanes.test.mjs`: `const attachment = JSON.stringify({ type: "attachment", attachment: { content: "y".repeat(200_000) } });`

A plan-reviewer run from the project's main checkout, with a large attachment before its first user line.

### `scripts/lanes.test.mjs`: `const merger = "You are a fresh merger agent integrating exactly ONE completed task into main.\n\nTask ID: 72\nTask worktree verification:\n{\"cwd\":\"/Users/x/.afk-claude/worktrees/Users-x-afk-claude-epics-Users-x-code-projects-harbour-486-harbour/72/harbour\"}";`

A merger in a temp folder; its prompt names the epic worktree.

### `scripts/lanes.test.mjs`: `write(r, "-Users-x--afk-claude-worktrees-Users-x-code-projects-riverbend-72-riverbend-role-cwd-supervise-72", "s", [user("You are the supervisor of one running AFK epic.", "/Users/x/.afk-claude/worktrees/Users-x-code-projects-riverbend-72-riverbend/role-cwd-supervise-72"), assistant(5_000)].join("\n"), now - 3_600_000);`

A worktree folder that does not carry "afk-claude-epics" in its name.

### `scripts/lanes.test.mjs`: `write(r, "-Users-x-code-projects-riverbend", "me", [user("I want to explore making the pills movable", "/Users/x/code/projects/riverbend"), assistant(5_000)].join("\n"), now - 3_600_000);`

The owner's own session in the same main checkout folder: not a lane.

### `scripts/measure-report.fixture.mjs`: `import { mkdirSync, writeFileSync } from "node:fs";`

scripts/measure-report.fixture.mjs — a docs/measure folder whose numbers are
known, for scripts/measure-report.test.mjs (#182).

Dates are relative to `now`, so the two 7-day windows of `afk measure
report` always hold the same epics:

  earlier window  alpha #101 (10 days ago), alpha #102 (9 days ago)
  latest window   beta #201 (3 days ago), alpha #202 (1 day ago, null fields)
  outside both    alpha #50 (30 days ago)

`node scripts/measure-report.fixture.mjs <dir>` writes it to <dir>, for a
hand run with AFK_MEASURE_ROOT=<dir>.

### `scripts/measure-report.fixture.mjs`: `close("alpha", "101", 10, now, {`

times 2+1+1 = 4, parked 3h, share 2/4, cleared 2+1 = 3, cost (100+300)/2

### `scripts/measure-report.fixture.mjs`: `close("alpha", "102", 9, now, {`

times 0, parked 0h, share 2/2, cleared 2, cost 400

### `scripts/measure-report.fixture.mjs`: `close("alpha", "202", 1, now, {`

Every field the rows may leave null, left null. Only the share is known.

### `scripts/measure-report.fixture.mjs`: `close("beta", "201", 3, now, {`

times 1, parked unknown (the still-parked null stop makes it a gap), share 1/4, cleared 1, cost 150

### `scripts/measure-report.fixture.mjs`: `export const FIXTURE_EXPECTED = {`

The report on this fixture, number by number: [earlier, latest, change, direction].

### `scripts/measure-report.mjs`: `import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";`

scripts/measure-report.mjs — read the docs/measure rows back (#182).

  afk measure dashboard           one static HTML file, docs/measure/dashboard.html,
                                  inline SVG, no dependency, regenerated every run
  afk measure report [--days=N]   the last N days against the N before, text or --json

Both read every `<project>.jsonl` under `measureRoot()` (AFK_MEASURE_ROOT
overrides it, as for scripts/measure.mjs, which writes the rows). One point
per epic: the newest close row for each project and epic id.

FAIL DIRECTION: OPEN. These commands report; they never gate. A corrupt line
is skipped, a number a row cannot answer is null, and null is drawn as a gap
and compared as "not comparable", never as zero. The exit code is 0 unless
the command itself was mistyped.

### `scripts/measure-report.mjs`: `const allKnown = (...values) => (values.every(known) ? sum(values) : null);`

`null` in, `null` out: a sum over parts is only known when every part is.

### `scripts/measure-report.mjs`: `export const NUMBERS = [`

Every number the dashboard draws and the report compares, in graph order.
`better` says which direction is an improvement. `of(row)` reads one close
row and returns a number or null. Gate minutes read the close row's
`gateMs`, lane minutes its lanes' `durationMs`; rows written before those
fields existed answer null, drawn as a gap.

### `scripts/measure-report.mjs`: `key: "mustFixCleared", label: "must-fix cleared", better: "higher", graph: "mustFix",`

Cleared is fixed plus dropped: everything that no longer stands open.

### `scripts/measure-report.mjs`: `export const readRows = (root = measureRoot()) => {`

Every row in every `<project>.jsonl` under `root`. A corrupt line is skipped.

### `scripts/measure-report.mjs`: `export const epicPoints = (rows, { project = null } = {}) => {`

One entry per epic: its newest close row, read into the numbers above.
Sorted by close time. A close row with no parseable `at` is dropped — it
cannot sit on a time axis or in a window.

### `scripts/measure-report.mjs`: `export const buildReport = (rows, { days = 7, now = Date.now(), project = null } = {}) => {`

The last `days` days, (now - days, now], against the `days` before them.
A window's value for a number is the mean over its epics that have one.
A window with no epics compares nothing: every change is null and `note`
says which window was empty.

### `scripts/measure-report.mjs`: `const graphSvg = (graph, points, projects) => {`

One graph as inline SVG. X is close time, Y is shared by the graph's
numbers. Each project draws its own series (a `<g data-project>`, which the
filter hides), each number its own colour. A null value has no point, and
the line breaks there: a gap, never a zero.

### `scripts/measure-report.mjs`: `const runs = [[]];`

Split the series at every null so the line has a gap where the value
is unknown, and draw a point only where it is known.

### `scripts/measure-report.test.mjs`: `import test from "node:test";`

scripts/measure-report.test.mjs — `afk measure dashboard` and `afk measure
report` over the docs/measure rows (#182).

Every test writes its fixture to its own temp directory and points
AFK_MEASURE_ROOT there: nothing here reads or writes the real docs/measure.

### `scripts/measure-report.test.mjs`: `const order = GRAPHS.map((graph) => html.indexOf('id="graph-${graph.id}"'));`

In the order the ticket lists them.

### `scripts/measure-report.test.mjs`: `assert.ok(!/<script[^>]+src=|<link[^>]+href=|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "")));`

No network from the page: no external script, stylesheet or image.

### `scripts/measure.mjs`: `import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";`

scripts/measure.mjs — a durable record of every epic, in docs/measure (#181).

Three public jobs, and the runner's call sites hold no logic of their own:

  recordGate      one structured event per gate run, appended to
                  `.afk/runs/gate-events.jsonl` when the gate finishes
  appendLaunchRow one `type: "launch"` row per start and relaunch
  appendCloseRow  one `type: "close"` row, computed from files on disk only

Rows live in ONE JSON-lines file per project, in one container — the
reflection layout (scripts/reflect.mjs), for the same reason:

  <runner>/docs/measure/<project>.jsonl

`AFK_MEASURE_ROOT` overrides the root, as `AFK_REFLECTIONS_ROOT` does for
reflections; the tests depend on it. The runner appends and never commits.

Gate events sit under `.afk/runs/` because that directory is already one of
the things `afk archive` moves (archive.mjs `ARCHIVED`): the events travel
with the run they describe, and nothing about what is archived changes.

FAIL DIRECTION: OPEN, everywhere. A measurement is never worth a run. A
failed write, a missing input or a corrupt one is logged and the caller
carries on; a field that cannot be computed is `null`, never a guess.

### `scripts/measure.mjs`: `const closeMarkerPath = (afkDir) => resolve(afkDir, "runs", "measure-close.json");`

Appended (one JSON line per close) beside the gate events once a close row
is written, so `afk
archive` and the wave driver do not append a second row for a close the
runner already recorded.

### `scripts/measure.mjs`: `export const measureProject = (root) => {`

The project name, from the GitHub `origin` URL, or null.

Local git only — `projectName` in reflect.mjs asks `gh`, which is a network
call, and the close row is computed without one. A checkout with no GitHub
remote cannot have run an epic, and a test fixture never has one: null, so
no test can write into the real docs/measure by accident.

### `scripts/measure.mjs`: `const readJson = (path) => {`

A JSON file, or null when it is missing or unparseable.

### `scripts/measure.mjs`: `const readJsonl = (path) => {`

A JSON-lines file as rows, or null when it is missing or ANY line is
corrupt. A partial event log would undercount silently; null says so.

### `scripts/measure.mjs`: `export const recordGate = async (meta, runner = null) => {`

Record one gate run. Two shapes, one function, so each gate path holds one
call:

  recordGate(meta, () => runChecks(...))  wraps a chain runner (baseline,
      closeout fix gate) and returns its outcome untouched. The load average
      is read here, before the chain starts. A runner that throws still
      throws: measuring must not change what a gate does.
  recordGate({ ..., checks, checkReruns })  records checks that already ran
      (integration). Each check carries its own start load from `runAsync`.
      A re-run of a single failed command (#176) is its own event, kind
      `recheck`, and the integration event keeps that command's FIRST run.

Never throws for its own reasons; a failed write is logged.

A wrapped run's event also says whether the checkout was `clean` both before and after it. Untracked
files count as dirty, and the paths under `isBaselineInertPath` do not. It never changes the outcome.

### `scripts/measure.mjs`: `const lockWaitS = meta.lockWaitS ?? null;`

(#178) Seconds this gate waited for the machine-wide gate lock; null
when the caller did not say. Only on the gate's own event, never on a
recheck row, so a sum over events counts each wait once.

`quietWaitS` sits beside it on a wrapped run's event: seconds spent waiting for
a quiet host, null for a gate that does not wait for one.

### `scripts/measure.mjs`: `export const builderMeasures = (state) => {`

Two numbers off the per-attempt record `auto.mjs` keeps in
`state.tasks[id].builderRuns`: the share of finished builder attempts that
ran on a Claude Opus model, and the share of tasks whose first builder
attempt passed its lane checks. Null when there is nothing to divide, and the
Opus share is null when any finished attempt's model is unknown: an unknown
model is not "not Opus".

### `scripts/measure.mjs`: `export const buildLaunchRow = ({ project, dag, config = {}, baseSha = null, at = new Date().toISOString(), release = null, forecast = null, state = null }) => {`

`forecast` is the stop forecast `afk epic` computed with the epic's `stops:`
answers. A caller without one (the `--dag=` path) gets it computed from the
DAG, which has the gates but no answers.

### `scripts/measure.mjs`: `humanGates: declaredGates({ tasks }),`

`gate: before` holds the task itself and everything behind it; `gate:
after` lets the task run and holds what depends on it, and the close.
Computed in scripts/forecast.mjs, the one place that says what a gate blocks.

### `scripts/measure.mjs`: `runtime: config?.agent?.runtime ?? null,`

The lane runtime after `--runtime=` overrides `agent.runtime` (auto.mjs withRuntime).

### `scripts/measure.mjs`: `release: release && (release.task || release.accept?.length)`

What this launch released, if anything: the `--task=` of a `gate:
before`, the `--accept=` of `gate: after`. The close row reads these to
say what the stop before this launch was waiting on.

### `scripts/measure.mjs`: `...builderMeasures(state),`

The run's builder attempts so far: none on a first launch, every earlier
launch's on a relaunch.

### `scripts/measure.mjs`: `export const buildMergeRow = ({ project, epic, pr, mergeSha = null, mergedAt = null, delegatedGates = [], guards = [], probe = null, state = null }) => ({`

One row per PR the merge verb (scripts/merge.mjs) merged. The verb appends it;
this only shapes it. `probe` is `{ exit: null, ms: null }` when no health
probe was declared.
`state` is the run's `.afk/state.json`, for the builder numbers; without it
they are null.

### `scripts/measure.mjs`: `const allGreen = (event) => Array.isArray(event.commands) && event.commands.length > 0`

Green is judged on the commands that ran: a baseline that skipped its Rust
checks (#176 W3) and passed the rest is green, and its event lists `skipped`.

### `scripts/measure.mjs`: `const gateMsOf = (events) => {`

Total gate wall time: every recorded command's duration, or null if any is unknown.

### `scripts/measure.mjs`: `export const gateFields = (events, decisions = []) => {`

Gate counts from the event log. A repeat is an all-green run whose tree and
command list match an earlier all-green run. A false red is a red run later
followed by an all-green run with the same command list on the same tree —
which includes a #176 recheck of the one failed command passing, and a #77
closeout rerun of the failed command and the ones after it passing.

### `scripts/measure.mjs`: `const declared = Array.isArray(event.declared) ? event.declared : null;`

(#77) A closeout rerun reruns the red command and then the ones after it,
so its declared list is the red chain's tail from the failed command.

### `scripts/measure.mjs`: `const readDecisions = (afkDir) => {`

The supervisor's decisions on disk, keyed by the task id its folder names.

### `scripts/measure.mjs`: `const firstLoggedLaneStart = (afkDir, since, tasks) => {`

Runs from before lanes wrote phases.jsonl still logged each builder start:
"[<iso>] AUTO: builder <id> attempt <n> started ...". The first one at or
after the run's start, for a task in this run's state, is the first lane
start. The log is append-only across launches, so an unknown start is null.

### `scripts/measure.mjs`: `const stopsOf = (launches, events, close, records) => {`

(#28) Stops between launches. The kind and time come from the stop record:
the first one between a launch and the next, because a relaunch that preflight
refused writes a record there too and is not why the run stopped. With no
record (a run from before `stops.jsonl`) the kind is inferred: a next launch
that released a gate followed a human-gate stop, a red baseline as the last
gate is a red-gate halt, and anything else is `unknown`. It used to say
`fatal`, which counted every Ctrl-C and quota park as a crash.

An `unknown` record is dated when the next launch found it, so that stop
keeps the older estimate: the last gate event before the next launch, or the
launch itself when none ran. The parked interval runs from the stop's time.
A run still stopped at the end gets one more stop with `parkedMs: null`.

The record's `reason` stays in `.afk/`: a fatal's message can hold paths, and
the measure file is one a person may commit.

### `scripts/measure.mjs`: `export const runStopRecorder = ({ root, say = say0 }) => {`

(#28) Why a run stopped, one line per exit in `.afk/runs/stops.jsonl`. The
next launch clears `state.fatal` but only appends here, and `afk archive`
moves the file with `runs/`. The first `stopped` wins, so a Ctrl-C during the
closing notifications does not relabel a run that had already finished.

`launched` runs once the lock is held; a start refused before that never
replaced the previous run, so it writes nothing. Each launch is named by
`state.launchedAt`. If the state on disk names a launch with no record, that
run was killed outright and gets `unknown (no exit recorded)`. State from an
older runner has no `launchedAt`, so there a leftover `orchestratorPid` is
the sign.

Fails open: a record that cannot be written is one log line, never the run.
The next launch then says `unknown`, which is safer than a wrong cause.

### `scripts/measure.mjs`: `const readJsonlSkippingBadLines = (path) => (existsSync(path)`

`readJsonl` gives null for the whole file on one bad line. That suits gate
counts, where a partial sum is wrong. A torn stop record must not erase the
causes around it, or make the next launch report a recorded stop as unknown.

### `scripts/measure.mjs`: `if (close?.lifecycle === "closed" || close?.closedAt || !close) return;`

`closedAt` before `lifecycle`: the runner writes the row just before it
flips the lifecycle (auto.mjs closeEpic).

### `scripts/measure.mjs`: `const fixedParts = partitionFixed(report);`

Each bucket counted, not `dropped` as a remainder: a restatement (fixed
or deferred) and a no-op are dropped; only distinct fixes are fixed.

### `scripts/measure.mjs`: `const streamDurationMs = (text) => {`

A lane's wall time: the sum of its stream's `result.duration_ms`, one per
turn. A stream with no result event (a transcript, a lane that died) is null.

### `scripts/measure.mjs`: `} catch {}`

a torn line is not a turn

### `scripts/measure.mjs`: `const modelOf = (text) => /"model":"(claude-[^"]+)"/.exec(text)?.[1] ?? null;`

The model a stream or transcript names on its first assistant message.

### `scripts/measure.mjs`: `const laneFields = async (lanes, { project, epicId }) => {`

A lane's usage. A direct lane has `stream.jsonl`; a herdr lane writes none,
and its usage lives only in the Claude Code session transcript(s) whose first
message points at this lane's prompt.md (usage.mjs laneTranscripts). Before
that fallback every herdr lane's efficiency and wall time were null.

### `scripts/measure.mjs`: `const stats = efficiency(text);`

A lane that ran had at least one turn. Zero turns means the parser
understood nothing in the file (a codex log, say): unknown, not zero.

### `scripts/measure.mjs`: `const usageFields = async ({ project, epicId }) => {`

Every agent session of this epic, any role, from the transcripts: one entry
per (role, task, attempt, model). A role the opening message does not name
is `unknown`. Null when no transcript for this epic exists.

### `scripts/measure.mjs`: `const orchestratorLagFields = async (afkDir, epicId) => {`

The Orchestrator's transcript lives under the main checkout's project folder,
even for an epic-worktree run. Null without one, or on any error.

### `scripts/measure.mjs`: `export const buildCloseRow = async ({ afkDir, project, epicId = null, launchRows = null, at = new Date().toISOString() }) => {`

Build the close row from a run's `.afk/` folder (or its archive) and the
launch rows already in the measure file. No agent, no network.

### `scripts/measure.mjs`: `const noLane = gates.has(taskId) || ["pending", "blocked"].includes(task.lifecycle);`

The runner seeds both counters at 0 and resets them on a relaunch or
an infra failure, so a 0 is a count only when nothing ran: a `gate:
after` task (scheduler.mjs runnableTasks never gives it a lane) or
one still pending or blocked. Any other 0 is unknown.

### `scripts/measure.mjs`: `prOpened: state?.prOpenedAt ?? null,`

(#28) GitHub's own creation time, saved in state by `recordPrOpened`
(`scripts/pr.mjs`), and only under `pr: each`. Under `pr: once` the PR opens
after this row is written, and the row must stay ahead of the artefact sweep,
so it is always null there, also when a gate park opened the PR earlier: a
field filled on some `pr: once` runs would read as a measurement.

### `scripts/measure.mjs`: `export const appendCloseRow = async ({ root, afkDir = resolve(root, ".afk"), epicId = null, project = undefined, once = false, mark = true, say = say0 }) => {`

Append the close row. `once` is for the late writers (`afk archive`, the
wave driver): they skip a close the runner already recorded. `mark: false`
leaves the run folder untouched — backfill reads a run, it does not edit it.

### `scripts/measure.mjs`: `} catch {}`

the marker only prevents a duplicate row

### `scripts/measure.mjs`: `if (isMainModule(import.meta.url)) cli().then((code) => { process.exitCode = code; });`

Not a top-level await: cli() lazily imports fixer.mjs, which imports this
module back, and that import waits for this module to finish evaluating.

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

### `scripts/measure.test.mjs`: `mkdirSync(join(afk, "runs", "gate-events.jsonl"), { recursive: true });`

A directory where the event file should be: the write fails for root too,
which a read-only `runs/` does not.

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

### `scripts/report.mjs`: `import { spawnSync } from 'node:child_process';`

scripts/report.mjs — a lane agent's explicit progress/completion signal.
Writes .afk-report.json in the current directory (the lane's worktree).
The herdr runtime polls this file; its mtime doubles as the freshness
signal, replacing stream.jsonl for stall detection.
Usage: node report.mjs --status working|done|failed [--phase <p>] [--reason <r>]

### `scripts/report.mjs`: `if (process.env.HERDR_PANE_ID) {`

Inside a herdr pane, mirror the phase into the sidebar as the pane title
(display-only; AFK reads the file above, never this).

### `scripts/usage.mjs`: `import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";`

scripts/usage.mjs — AFK token usage and cost, read from Claude Code session
transcripts (~/.claude/projects/<cwd-slug>/<session>.jsonl).

Every AFK agent (direct or herdr, every role) is a Claude Code session, and
Claude Code writes each session's transcript as it runs, so one reader covers
finished epics (backfill) and in-flight lanes (live). The role comes from the
session's first user message, which every runner prompt opens the same way;
a session whose opening matches no prompt is `unknown`, never a guess.

  afk usage [--month] [--json]

`AFK_TRANSCRIPTS_ROOT` moves the transcript root (the tests set it).
`AFK_USAGE_BUDGET_USD` sets the monthly budget (default 200).

### `scripts/usage.mjs`: `export const PRICES = {`

USD per million tokens. Cache writes are priced from `input`: 1.25x for the
5-minute cache, 2x for the 1-hour cache (transcripts split the two; herdr
lanes write mostly 1-hour). Source: platform.claude.com/docs/en/about-claude/pricing,
read 2026-10-09.

### `scripts/usage.mjs`: `"claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },`

Opus 5.5 standard price. $8/$40 on the pricing page is its fast-mode price.

### `scripts/usage.mjs`: `"claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },`

Sonnet 5.5: output $10 is an ASSUMPTION from the brief; the pricing page
read on 2026-10-09 agrees ($10/MTok).

### `scripts/usage.mjs`: `"claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },`

Haiku 5.5 is tiered by prompt length; this is the up-to-100k tier.

### `scripts/usage.mjs`: `export const priceOf = (model) => {`

The PRICES row for a model id, ignoring a date or `[1m]` suffix; null if unknown.

### `scripts/usage.mjs`: `export const costOf = (model, t) => {`

USD for one bucket of tokens; null when the model has no price.

### `scripts/usage.mjs`: `export const roleOf = (text) => {`

Role (and lane, for a herdr pointer prompt) from a session's first user message.

### `scripts/usage.mjs`: `const task = hit ? TASK_ID_LINE.exec(body) : null;`

A direct (non-herdr) builder or merger prompt names its task on a line of its own.

### `scripts/usage.mjs`: `const splitEpicRepo = (name) => {`

`<epic-slug>-<repo>`, the epic slug ending in its id (`-841` or `-wave-34`).

### `scripts/usage.mjs`: `export const placeOf = (cwd, promptRoot = null) => {`

`{ project, epicId }` from a session's cwd (or the lane prompt's root); nulls when unreadable.

### `scripts/usage.mjs`: `const RUNNER_PATH = /\/\.afk-claude\/(?:epics|worktrees)\/[\w.-]+(?:\/[\w.-]+)*/g;`

Literal path characters only, so a placeholder such as `epics/<slug>/<repo>` never matches.

### `scripts/usage.mjs`: `export const placeOfSession = (cwd, first, promptRoot = null) => {`

`{ project, epicId }` for any AFK session: the runner's epic and worktree
paths first (cwd, then any such path quoted in the prompt, which is how a
merger in a temp dir names its worktree), then the repo a plain checkout cwd
sits in. A temp-dir cwd with nothing in the prompt stays null.

### `scripts/usage.mjs`: `const placeOfFolder = (folder) => splitEpicRepo(folder.replace(/^-/, "")) ?? { project: null, epicId: null };`

Project and epic from the transcript folder name alone, when no cwd is in the file.

### `scripts/usage.mjs`: `const cache = new Map();`

Parse cache: path -> { key, parsed }. The dashboard re-reads on every request;
only a file whose size or mtime moved is parsed again.

### `scripts/usage.mjs`: `const USAGE_CACHE_VERSION = 1;`

The same cache on disk, for a short-lived process (`afk hub snapshot`) that
would otherwise parse every transcript of the month cold. Only a caller that
asks for it loads or saves it, so the dashboard and the tests never touch
it. `AFK_USAGE_CACHE` moves the file. Bump USAGE_CACHE_VERSION when a parsed
transcript's shape changes. Entries older than USAGE_CACHE_DAYS are dropped
on save: a month's scan never reads them.

### `scripts/usage.mjs`: `export const loadUsageCache = (path = usageCachePath()) => {`

Fill the parse cache from disk. A missing or unreadable file starts empty.

### `scripts/usage.mjs`: `} catch {}`

no cache yet, or unreadable: start empty

### `scripts/usage.mjs`: `export const saveUsageCache = (path = usageCachePath(), now = Date.now()) => {`

Write the parse cache to disk; a read-only home only costs the next cold start.

### `scripts/usage.mjs`: `export const parseTranscript = (path) => {`

One transcript: its meta (first user message, cwd, session) and every
assistant message's usage keyed by message id. Claude Code writes one line
per content block, each repeating the message's usage; the last line wins.

### `scripts/usage.mjs`: `export const afkFolders = (root = transcriptsRoot(), match = () => true) => {`

AFK transcript folders: Claude Code project dirs for runner epic checkouts and worktrees.

### `scripts/usage.mjs`: `const heads = new Map();`

First-user-message cache: path -> head. The opening never changes once
written, so a found head is kept whatever the file does next.

### `scripts/usage.mjs`: `export const headOf = (path) => {`

`{ first, cwd }` from the start of a transcript, reading 64 KB chunks only
until the first non-meta user message with text (attachments can push it past
100 KB). Classifies a session without parsing the rest of the file.

### `scripts/usage.mjs`: `export const afkSessionFiles = (root = transcriptsRoot(), match = () => true, since = null) => {`

Every AFK session under `root`, whatever folder it sits in: a top-level
transcript whose first user message is a runner prompt (any role, preflight
included), plus anything in a runner epic folder, plus each one's subagents.
Interactive sessions are read to their first user message and dropped.

### `scripts/usage.mjs`: `export const sessionFiles = (folder) => {`

Every session file in a folder: `<session>.jsonl` and its `<session>/subagents/*.jsonl`.

### `scripts/usage.mjs`: `export const collectUsage = ({ root = transcriptsRoot(), since = null, match, now = Date.now(), bucketMs = null } = {}) => {`

One row per (session file, model): role, lane, project, epic, tokens, cost.
`since` (ms) skips files untouched since then and messages before it.
Message ids are deduped across files (a resumed session repeats history).
With `bucketMs`, each row also carries `buckets`: `{ <bucket start ms>: usd }`,
its cost per time bucket by message timestamp; a bucket holding an unpriced
message is null (allKnown), never a partial sum.

### `scripts/usage.mjs`: `const all = afkSessionFiles(root, match);`

Parents first, so each subagent inherits its parent's role and place.

### `scripts/usage.mjs`: `export const transcriptDurationMs = (path) => {`

Wall time of a transcript: first to last timestamp.

### `scripts/usage.mjs`: `export const laneTranscripts = ({ project, epicId, taskId, kind, attempt, root = transcriptsRoot() }) => {`

The transcripts of one lane (a herdr lane writes no stream.jsonl): sessions
whose first message points at `.afk/runs/<task>/<kind>-<attempt>/prompt.md`
for this project and epic. Oldest first.

### `scripts/usage.mjs`: `export const usageReport = ({ month = true, now = new Date(), root, rows: given = null } = {}) => {`

The aggregates `afk usage` prints and the dashboard's /usage serves. `rows`
is a `collectUsage` result over the same window, when the caller already has
one (the hub snapshot), so the transcripts are read once.

### `scripts/usage.mjs`: `export const PROJECT_KINDS = {`

UI or not, per project. Non-UI work is what an Agent SDK lane can run without
a screen, so only it is packed into the API budget. A project in neither list
is "unclassified" and never packed.

### `scripts/usage.mjs`: `export const normaliseProject = (name) => {`

Fold Lumina folders into Lumina and junk keys (ids, numbers, scratch runs) into "other".

### `scripts/usage.mjs`: `const laneCosts = (rows, role) => {`

Lane cost per (project, epic, role, task, attempt), summed across models.

### `scripts/usage.mjs`: `const workItems = (rows) => [`

The packable items (small roles, non-UI projects' builders) with their cost over `rows`.

### `scripts/usage.mjs`: `export const usageInsights = ({ rows, weekRows = [], week = null, budget = budgetUsd(), now = new Date() }) => {`

What the monthly API budget buys, from the trailing `INSIGHT_WINDOW_DAYS`
of AFK rows. `weekRows` (the last 7 days of AFK rows) and `week` (Claude Code
usage over the same 7 days, see claudeCodeWeek) turn each item into a share
of last week's Claude Code usage; both are optional.

### `scripts/usage.mjs`: `const order = [...roles.sort((a, b) => a.costUsd - b.costUsd), ...items.filter((i) => i.kind === "builders").sort((a, b) => a.costUsd - b.costUsd)];`

Cheapest first: roles, then non-UI builders, each group ascending.

### `scripts/usage.mjs`: `export const allTranscriptsRoot = () => resolve(process.env.AFK_ALL_TRANSCRIPTS_ROOT || process.env.AFK_TRANSCRIPTS_ROOT || join(homedir(), ".claude", "projects"));`

---- Claude Code usage over the last week, every transcript on the machine --

### `scripts/usage.mjs`: `export const allTranscriptsRoot = () => resolve(process.env.AFK_ALL_TRANSCRIPTS_ROOT || process.env.AFK_TRANSCRIPTS_ROOT || join(homedir(), ".claude", "projects"));`

Root of the all-transcripts scan. Falls back to AFK_TRANSCRIPTS_ROOT so a pinned test never reads real data.

### `scripts/usage.mjs`: `const weekCache = new Map();`

Lean per-file cache for the week scan: only assistant usage lines are parsed.

### `scripts/usage.mjs`: `export const claudeCodeWeek = ({ root = allTranscriptsRoot(), now = Date.now(), days = WEEK_DAYS } = {}) => {`

Every Claude Code session on this machine (all project folders, subagents
too) over the last `days`, deduped by message id and cost-weighted at API
prices. Cost is the proxy for plan-limit consumption across token types;
Anthropic publishes no weekly limit in tokens, so this is a share of actual
use, never of the limit.

### `scripts/usage.mjs`: `export const insightsReport = ({ now = new Date(), root, allRoot } = {}) => {`

Insights over live data: trailing 30 days of AFK rows plus last week's Claude Code usage.

### `scripts/usage.test.mjs`: `mkdirSync(join(dir, "-Users-x-code-other"));`

Not an AFK folder: ignored.

### `scripts/usage.test.mjs`: `row({ project: "afk-claude", taskId: "1", costUsd: 2 }),`

three afk-claude builder lanes: 2, 4, 10 (the 10 spans two models)

### `scripts/usage.test.mjs`: `assert.deepEqual(r.recommendation.packed.map((i) => i.id), ["role:integration", "role:preflight", "role:fixer", "role:verifier"]);`

cheapest first: preflight 5, integration 3 -> 3, 5, fixer 30, verifier 150 (=188), then afk builders 16 overflows.
