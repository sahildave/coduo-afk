# Lane metrics from session transcripts

Decisions recorded in the comments of `scripts/lanes.mjs`, which reads AFK session transcripts into per-lane rows for `/lanes` and the comparison routine. Each entry is headed by the line of code the comment sat on, followed by the comment's own words.

## `scripts/lanes.mjs`

### `import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";`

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

### `const KEEP = /"assistant"|"result"|turn\.completed|item\.started/;`

> Only these lines feed the metrics; user lines (tool results) are most of the
> bytes and are skipped before JSON.parse. A user line that happens to contain
> one of these strings is parsed and then ignored by type, so this is safe.

### `export const CACHE_VERSION = 2;`

> Rows persist to disk so a restarted dashboard does not re-read every
> transcript (~7s cold on 2,268 files). Bump CACHE_VERSION when a row's shape
> or meaning changes. `AFK_LANES_CACHE` moves the file; the tests set it.

### `const saveCache = () => {`

> Written beside the cache and renamed over it: the dashboard's warm-up worker
> and every /lanes worker (dashboard or hub) each hold their own cache and write
> the same file, and an in-place write let a reader parse half of one and start empty.
> The temp name is per writer (pid and thread), so two writers never share one.

### `try { rmSync(tmp, { force: true }); } catch { return; }`

> A read-only home only costs the next cold start.

### `export const laneOf = (path, folder = null) => {`

> One lane row for a transcript path; null when unreadable. Cached by size + mtime.

### `const tail = [...text.slice(-65536).matchAll(/"timestamp":"([^"]+)"/g)].pop();`

> The last timestamp in the file, which may sit on a skipped line. Copied
> through Date: a regex match is a slice that would keep the whole file alive.

### `export const collectLanes = ({ root = transcriptsRoot(), since = 0, match, now = Date.now() } = {}) => {`

> Every top-level AFK session touched since `since` (ms), one lane row each.

### `export const median = (values) => {`

> The median codemap-lanes.mjs uses: the upper middle of the sorted values.

### `const isLane = (r) => r.role !== "preflight" && r.role !== "unknown";`

> Sessions that are not lanes: the one-word preflight ping, and openings no
> runner prompt matches.

### `export const lanesReport = ({ days = 30, project = null, now = Date.now(), root } = {}) => {`

> What /lanes serves: headline, daily trend, by project, by role, every lane, live lanes.

### `const openingOf = (path) => {`

> A transcript's first turn: its start time and context size. Cached like a lane row.

### `export const openingTrend = ({ root = transcriptsRoot(), days = 30, now = Date.now() } = {}) => {`

> Median opening context per day for each kind of session: main sessions, AFK
> lanes (preflight pings dropped) and sub-agents of either. Main is every other
> top-level session, so it includes scheduled tasks and runner helpers no role
> opening matches. Every project, because a main session has no lane project.

### `export const codemapWindow = ({ from, to = "2999-01-01", root } = {}) => {`

> The codemap-lanes.mjs table for one window [from, to] (dates, `to`
> inclusive): edited atlas-workspace lanes, split by whether they read the
> code map. Window and folder rule are that script's, not this page's.

### `export const compareLanes = ({ since = "2026-10-05", baselineFrom = "2026-08-25", baselineTo = "2026-10-03", root } = {}) => ({`

> Baseline [baselineFrom, baselineTo] against everything since `since`, as the routine compares them.
