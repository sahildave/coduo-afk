# ADR 0015: token usage and cost from transcripts (usage.mjs)

This record covers how `scripts/usage.mjs` reads Claude Code transcripts into token usage and cost, prices models, caches parses and builds the budget insights.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/usage.mjs: `import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";`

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

### scripts/usage.mjs: `export const PRICES = {`

USD per million tokens. Cache writes are priced from `input`: 1.25x for the
5-minute cache, 2x for the 1-hour cache (transcripts split the two; herdr
lanes write mostly 1-hour). Source: platform.claude.com/docs/en/about-claude/pricing,
read 2026-10-09.

### scripts/usage.mjs: `"claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },`

Opus 5.5 standard price. $8/$40 on the pricing page is its fast-mode price.

### scripts/usage.mjs: `"claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },`

Sonnet 5.5: output $10 is an ASSUMPTION from the brief; the pricing page
read on 2026-10-09 agrees ($10/MTok).

### scripts/usage.mjs: `"claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },`

Haiku 5.5 is tiered by prompt length; this is the up-to-100k tier.

### scripts/usage.mjs: `export const priceOf = (model) => {`

The PRICES row for a model id, ignoring a date or `[1m]` suffix; null if unknown.

### scripts/usage.mjs: `export const costOf = (model, t) => {`

USD for one bucket of tokens; null when the model has no price.

### scripts/usage.mjs: `export const roleOf = (text) => {`

Role (and lane, for a herdr pointer prompt) from a session's first user message.

### scripts/usage.mjs: `const task = hit ? /^Task ID: (\S+)/m.exec(body) : null;`

A direct (non-herdr) builder or merger prompt names its task on a line of its own.

### scripts/usage.mjs: `const splitEpicRepo = (name) => {`

`<epic-slug>-<repo>`, the epic slug ending in its id (`-841` or `-wave-34`).

### scripts/usage.mjs: `export const placeOf = (cwd, promptRoot = null) => {`

`{ project, epicId }` from a session's cwd (or the lane prompt's root); nulls when unreadable.

### scripts/usage.mjs: `const RUNNER_PATH = /\/\.afk-claude\/(?:epics|worktrees)\/[\w.-]+(?:\/[\w.-]+)*/g;`

Literal path characters only, so a placeholder such as `epics/<slug>/<repo>` never matches.

### scripts/usage.mjs: `export const placeOfSession = (cwd, first, promptRoot = null) => {`

`{ project, epicId }` for any AFK session: the runner's epic and worktree
paths first (cwd, then any such path quoted in the prompt, which is how a
merger in a temp dir names its worktree), then the repo a plain checkout cwd
sits in. A temp-dir cwd with nothing in the prompt stays null.

### scripts/usage.mjs: `const placeOfFolder = (folder) => splitEpicRepo(folder.replace(/^-/, "")) ?? { project: null, epicId: null };`

Project and epic from the transcript folder name alone, when no cwd is in the file.

### scripts/usage.mjs: `const cache = new Map();`

Parse cache: path -> { key, parsed }. The dashboard re-reads on every request;
only a file whose size or mtime moved is parsed again.

### scripts/usage.mjs: `const USAGE_CACHE_VERSION = 1;`

The same cache on disk, for a short-lived process (`afk hub snapshot`) that
would otherwise parse every transcript of the month cold. Only a caller that
asks for it loads or saves it, so the dashboard and the tests never touch
it. `AFK_USAGE_CACHE` moves the file. Bump USAGE_CACHE_VERSION when a parsed
transcript's shape changes. Entries older than USAGE_CACHE_DAYS are dropped
on save: a month's scan never reads them.

### scripts/usage.mjs: `export const loadUsageCache = (path = usageCachePath()) => {`

Fill the parse cache from disk. A missing or unreadable file starts empty.

### scripts/usage.mjs: `} catch {` (in `loadUsageCache`, and the same in `saveUsageCache`)

no cache yet, or unreadable: start empty

### scripts/usage.mjs: `export const saveUsageCache = (path = usageCachePath(), now = Date.now()) => {`

Write the parse cache to disk; a read-only home only costs the next cold start.

### scripts/usage.mjs: `export const parseTranscript = (path) => {`

One transcript: its meta (first user message, cwd, session) and every
assistant message's usage keyed by message id. Claude Code writes one line
per content block, each repeating the message's usage; the last line wins.

### scripts/usage.mjs: `export const afkFolders = (root = transcriptsRoot(), match = () => true) => {`

AFK transcript folders: Claude Code project dirs for runner epic checkouts and worktrees.

### scripts/usage.mjs: `const heads = new Map();`

First-user-message cache: path -> head. The opening never changes once
written, so a found head is kept whatever the file does next.

### scripts/usage.mjs: `export const headOf = (path) => {`

`{ first, cwd }` from the start of a transcript, reading 64 KB chunks only
until the first non-meta user message with text (attachments can push it past
100 KB). Classifies a session without parsing the rest of the file.

### scripts/usage.mjs: `export const afkSessionFiles = (root = transcriptsRoot(), match = () => true, since = null) => {`

Every AFK session under `root`, whatever folder it sits in: a top-level
transcript whose first user message is a runner prompt (any role, preflight
included), plus anything in a runner epic folder, plus each one's subagents.
Interactive sessions are read to their first user message and dropped.

### scripts/usage.mjs: `export const sessionFiles = (folder) => {`

Every session file in a folder: `<session>.jsonl` and its `<session>/subagents/*.jsonl`.

### scripts/usage.mjs: `export const collectUsage = ({ root = transcriptsRoot(), since = null, match, now = Date.now(), bucketMs = null } = {}) => {`

One row per (session file, model): role, lane, project, epic, tokens, cost.
`since` (ms) skips files untouched since then and messages before it.
Message ids are deduped across files (a resumed session repeats history).
With `bucketMs`, each row also carries `buckets`: `{ <bucket start ms>: usd }`,
its cost per time bucket by message timestamp; a bucket holding an unpriced
message is null (allKnown), never a partial sum.

### scripts/usage.mjs: `const all = afkSessionFiles(root, match);`

Parents first, so each subagent inherits its parent's role and place.

### scripts/usage.mjs: `export const transcriptDurationMs = (path) => {`

Wall time of a transcript: first to last timestamp.

### scripts/usage.mjs: `export const laneTranscripts = ({ project, epicId, taskId, kind, attempt, root = transcriptsRoot() }) => {`

The transcripts of one lane (a herdr lane writes no stream.jsonl): sessions
whose first message points at `.afk/runs/<task>/<kind>-<attempt>/prompt.md`
for this project and epic. Oldest first.

### scripts/usage.mjs: `export const usageReport = ({ month = true, now = new Date(), root, rows: given = null } = {}) => {`

The aggregates `afk usage` prints and the dashboard's /usage serves. `rows`
is a `collectUsage` result over the same window, when the caller already has
one (the hub snapshot), so the transcripts are read once.

### scripts/usage.mjs: `export const PROJECT_KINDS = {`

UI or not, per project. Non-UI work is what an Agent SDK lane can run without
a screen, so only it is packed into the API budget. A project in neither list
is "unclassified" and never packed.

### scripts/usage.mjs: `export const normaliseProject = (name) => {`

Fold Lumina folders into Lumina and junk keys (ids, numbers, scratch runs) into "other".

### scripts/usage.mjs: `const laneCosts = (rows, role) => {`

Lane cost per (project, epic, role, task, attempt), summed across models.

### scripts/usage.mjs: `const workItems = (rows) => [`

The packable items (small roles, non-UI projects' builders) with their cost over `rows`.

### scripts/usage.mjs: `export const usageInsights = ({ rows, weekRows = [], week = null, budget = budgetUsd(), now = new Date() }) => {`

What the monthly API budget buys, from the trailing `INSIGHT_WINDOW_DAYS`
of AFK rows. `weekRows` (the last 7 days of AFK rows) and `week` (Claude Code
usage over the same 7 days, see claudeCodeWeek) turn each item into a share
of last week's Claude Code usage; both are optional.

### scripts/usage.mjs: `const order = [...roles.sort((a, b) => a.costUsd - b.costUsd), ...items.filter((i) => i.kind === "builders").sort((a, b) => a.costUsd - b.costUsd)];`

Cheapest first: roles, then non-UI builders, each group ascending.

### scripts/usage.mjs: `/** Root of the all-transcripts scan. Falls back to AFK_TRANSCRIPTS_ROOT so a pinned test never reads real data. */`

---- Claude Code usage over the last week, every transcript on the machine --

### scripts/usage.mjs: `export const allTranscriptsRoot = () => resolve(process.env.AFK_ALL_TRANSCRIPTS_ROOT || process.env.AFK_TRANSCRIPTS_ROOT || join(homedir(), ".claude", "projects"));`

Root of the all-transcripts scan. Falls back to AFK_TRANSCRIPTS_ROOT so a pinned test never reads real data.

### scripts/usage.mjs: `const weekCache = new Map();`

Lean per-file cache for the week scan: only assistant usage lines are parsed.

### scripts/usage.mjs: `export const claudeCodeWeek = ({ root = allTranscriptsRoot(), now = Date.now(), days = WEEK_DAYS } = {}) => {`

Every Claude Code session on this machine (all project folders, subagents
too) over the last `days`, deduped by message id and cost-weighted at API
prices. Cost is the proxy for plan-limit consumption across token types;
Anthropic publishes no weekly limit in tokens, so this is a share of actual
use, never of the limit.

### scripts/usage.mjs: `export const insightsReport = ({ now = new Date(), root, allRoot } = {}) => {`

Insights over live data: trailing 30 days of AFK rows plus last week's Claude Code usage.
