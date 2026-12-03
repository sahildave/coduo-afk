# ADR 0018: drawing the hub artifact (hub/artifact-draw.mjs)

This record covers `scripts/hub/artifact-draw.mjs`, which draws one hub snapshot as the hub artifact's HTML.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/hub/artifact-draw.mjs: `export const DAY_MS = 86_400_000;`

scripts/hub/artifact-draw.mjs — draws one hub snapshot (`afk hub snapshot`)
as the hub artifact's HTML (#274; redesigned for #273, 2026-10-19).

Pure and import-free on purpose: `afk hub artifact --out` inlines this file
into the page, which runs on claude.ai, and the tests call `drawSnapshot`
with a snapshot object and read the HTML back. The page's `db` read is only
where the snapshot comes from. The drawing is the frozen, owner-approved
design (docs/design/hub-artifact/hub-proto.src.html), with its globals —
`now`, the owner's picks `S` and `decisions` — passed in as a context.

Every element a comment can land on carries a fixed `id` and
`data-comment-target`, so a comment anywhere inside it anchors as `#<id>`,
the same on every redraw: `cos`, `run-<project>-<epic>`,
`gate-<project>-<epic>-<task>`, `ask-<slug>`, `report`, `usage`, `lanes`.
`afk hub threads` routes by that id, through `cardIds` below.

### scripts/hub/artifact-draw.mjs: `const part = (v) => String(v ?? "?").replace(/[^A-Za-z0-9_-]+/g, "-");`

An id part keeps letters, digits, `_` and `-`; anything else becomes `-`.

### scripts/hub/artifact-draw.mjs: `export const drawnRuns = (snapshot) => {`

The runs a snapshot draws: open ones, and one closed less than 24 h before
the snapshot's `at` (with a "closed" pill), so a late thread's anchor still
resolves.

### scripts/hub/artifact-draw.mjs: `export const cardIds = (snapshot) => [`

Every card id the snapshot draws.

### scripts/hub/artifact-draw.mjs: `export const answerOf = (S, d) => S.answers?.[d.key] ?? null;`

The owner's picks `S` ({tab, answers, sent, note, open, gtab}) set each decision's state.

### scripts/hub/artifact-draw.mjs: `export const drawContext = (s, { now = Date.now(), state = {} } = {}) => {`

`{s, now, S, decisions}`: what each drawing below reads.

### scripts/hub/artifact-draw.mjs: `const isLive = (run) => run.status === "running" || run.status === "no dashboard";`

A live run: "running", or "no dashboard", a running epic whose dashboard did
not start (#277). The same predicate as `isLive` in hub/runs.mjs, copied
because this file is inlined into the page and cannot import.

### scripts/hub/artifact-draw.mjs: `export const drawHeader = (c) => {`

The header's four parts, `{kicker, title, dek, tiles}`, as HTML.

### scripts/hub/artifact-draw.mjs: `const axisOf = (rows, nowMs) => {`

Gantt geometry: hub/plan.mjs, local hours, greedy tracks

### scripts/hub/artifact-draw.mjs: `export const LANE_GAP_MS = 900000;`

Gaps under this between one ticket's spans still hold its lane.

### scripts/hub/artifact-draw.mjs: `export const heldSpans = (timeline, now) => {`

One run's held lanes as `[[start, end]]` ms: a ticket (its label) holds a
lane while it builds or merges, an open span until `now`, and a gap under
LANE_GAP_MS between its spans still holds it.

### scripts/hub/artifact-draw.mjs: `const laneRow = (ax, rows, runs, cap, now) => {`

Lanes at once: the plan page's strip (parse_runs.py, gen.py). A ticket (epic + label) holds a lane
   while it builds or merges; gaps under 15 min between its spans still hold it. Sampled every 30 s.

### scripts/hub/artifact-draw.mjs: `const svgLine = ({ points, yMax, yLabel, endLabel, from, to, step }) => {`

one epic's graphs

### scripts/hub/artifact-draw.mjs: `export const taskDag = (tasks) => {`

The task DAG, after the afk epic dashboard's renderDag: one band per dependency depth, rows
centred, an edge per `after` from the bottom of the parent to the top of the child.
Fixed-size nodes; a band wider than the panel scrolls inside .dag-scroll, never the page.

### scripts/hub/artifact-draw.mjs: `if (seen.has(id)) return 0; // a cycle resolves to depth 0, as dashboard-data's depthsOf does`

a cycle resolves to depth 0, as dashboard-data's depthsOf does

### scripts/hub/artifact-draw.mjs: `const width = Math.max(...Array.from(levels, (l) => (l?.length ?? 0) * (W + HGAP) - HGAP));`

Array.from, not map: a cycle can leave band 0 empty, a hole map skips, and Math.max then gives NaN.

### scripts/hub/artifact-draw.mjs: `const fatalText = (fatal) => (typeof fatal === "string" ? fatal : fatal?.message ?? "the Orchestrator died");`

A fatal is `{at, message}`: read by its parts, never `esc(object)` (#273).

### scripts/hub/artifact-draw.mjs: `export const drawHub = (c) => {`

The Hub panel: tonight's Gantt, then the epic cards.

### scripts/hub/artifact-draw.mjs: `export const drawSent = () => '<span class="pill green">sent · Claude replies in the comments on the header card</span><button type="button" class="btn" data-see-reply>See reply</button>';`

What a sent decision card and the Respond panel show: Claude's reply lands on the `#cos` thread.

### scripts/hub/artifact-draw.mjs: `export const drawDecide = (c) => {`

The Decide panel: each gate and ask as a card the owner answers.

### scripts/hub/artifact-draw.mjs: `export const drawReport = (s) => {`

The morning report as the snapshot holds it, `{id, summary, sections: [{key, text}]}`:
the summary, then each section under its key, the text kept as written.

### scripts/hub/artifact-draw.mjs: `` const topSection = ({ kicker, title, dek, tiles }) => `<section class="top" id="cos" data-comment-target> ``

The header card `#cos`, the anchor every Respond is sent on.

### scripts/hub/artifact-draw.mjs: `export const drawEmpty = (title, dek = "") => topSection({ kicker: "<span>afk hub</span>", title: esc(title), dek: esc(dek), tiles: "" });`

The page body with no snapshot to draw: the header card alone, so `#cos`
still takes a comment. Never sample data.

### scripts/hub/artifact-draw.mjs: `export const drawSnapshot = (snapshot, { now = Date.now(), state = {} } = {}) => {`

Everything inside `<main id="hub">` for one snapshot. `now` (ms) sets
"N min ago"; `state` is the owner's picks, open graphs and tab.

### scripts/hub/artifact-draw.mjs: `const keys = PANELS.filter((key) => key !== "report" || snapshot.report);`

The Report tab and its panel are drawn only when the snapshot has a report.

### scripts/hub/artifact-draw.mjs: `export const buildResponse = (decisions, S) => {`

---------- the response, in page.js buildResponse's shape ----------

The Markdown one Respond sends: `# Re: afk hub`, then one `[ask:<key>]` line per decision.
