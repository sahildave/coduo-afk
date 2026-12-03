# 0304: Run records, fates and reports

Decisions recorded in the readers and writers of run records: the hub's run list, the chief-of-staff store, lane fates, the measure report and the reflection audit.

Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/reflection-audit.mjs`: `import { readFileSync, readdirSync, writeFileSync } from "node:fs";`

Phase 0 + hard-key clustering for docs/reflection. Deterministic, no LLM.
Re-running on an unchanged corpus produces byte-identical output.

## `scripts/cos/store.mjs`: `import { randomUUID } from "node:crypto";`

scripts/cos/store.mjs — the chief of staff's central store (#227).

One directory per run under `~/.afk-claude/cos/<run>/` (root overridable by
AFK_COS_ROOT): `run.json`, written once when the run opens, and
`events.jsonl`, append-only. `afk cos` is the only writer. A run is open from
its `run.json` until its first `stop` event.

Appends take a per-run lock in the style of gate-lock.mjs: the lock file is
published with link(2) from a fully written temp file, and a holder whose
pid is dead is removed through gate-lock's breaker (`takeOver`), so a
crashed writer never wedges the store.

Fail direction: CLOSED for writes (an append that cannot take the lock in
10 s throws; a lost event is worse than a failed command) and LOUD for reads
(a hand-edited line is returned in `flagged` and printed by every reader,
never skipped silently).

## `scripts/cos/store.mjs`: `export const LOG_KINDS = ["note", "decision", "grant", "comment", "owner_intervention"];`

The kinds a person or a session may write with `afk cos log`. The rest are
written by the verb that owns them.

## `scripts/cos/store.mjs`: `export const nowMs = (env = process.env) => {`

The clock. AFK_COS_NOW (an ISO time) is the tests' fake.

## `scripts/cos/store.mjs`: `const START_TOLERANCE_MS = 3_000;`

gate-lock.mjs's reuse check: `ps` reports start time to the second. A holder
with no recorded start time reads as the same process, so it is waited on.

## `scripts/cos/store.mjs`: `export const appendEvent = (dir, kind, fields = {}, env = process.env, { unless = null } = {}) => {`

Append one event, stamped by this process's clock. Returns the event, or
null when `unless(events)`, read under the lock, says not to append: the
one way a writer can act on the store as it is at the moment of writing.
`fields` may be a function of those same events.

## `scripts/cos/store.mjs`: `export const readEvents = (dir) => {`

Every event of a run, plus every line that is not one. A bad line stays in
the file and in `flagged`; callers print `flagLines(flagged)`.

## `scripts/cos/store.mjs`: `export const openRun = ({ root = cosRoot() } = {}) => {`

The open run: the newest run with no `stop` event. Returns
`{ id, dir, meta, events, flagged }` or null.

## `scripts/cos/store.mjs`: `export const newestRun = ({ root = cosRoot() } = {}) => {`

The newest run, open or closed: `{ id, dir, meta, events, flagged }` or
null. `afk cos report` writes here when no run is open, because the report
is also appended to after `afk cos stop`.

## `scripts/cos/store.mjs`: `export const createRun = ({ root = cosRoot(), mode, epics = [], adopted = [], env = process.env }) => {`

Open a new run. `run.json` is written once and never rewritten.

## `scripts/fate.mjs`: `import { createHash } from "node:crypto";`

scripts/fate.mjs — `afk fate`, the closeout fates ledger (#228).

One fate per closeout finding: `accepted`, `fixed` or `dropped`, with a
reason and who decided (`owner` or `cos`). Two readers: the merge guard
(`must-fix-cleared`, `must-fix-count` in scripts/merge-guards.mjs), where a
finding the OWNER accepted or dropped no longer blocks, and the closeout
reviewer's prompt (scripts/verifier.mjs), which is told not to raise a
fated finding again unless the lines it names changed. On #545 nine reviews
raised 17 must-fix items, about six of them already decided.

The ledger is `.afk/fates/<epic>.jsonl` in the epic's checkout, append-only,
one JSON object per line; the latest line for a finding is its fate. A line
that does not parse is reported by every reader, never skipped.

An owner fate must cite the owner's own comment, which `afk fate` reads with
`gh` and refuses when it carries an agent's mark (#235 S3), and the merge
guard names every finding it waives, with who and where. A line appended by
hand with a forged citation is not caught; the guard's output shows it.

A finding's id is `CF-` and 8 hex of the hash of its normalised text, so the
same must-fix line raised by a later review has the same id. A reworded
line is a new finding: that is how a reviewer re-raises one whose lines
changed.

## `scripts/fate.mjs`: `export const readFates = (root, epicId) => {`

The ledger as `{ fates: Map<id, entry>, problems: string[] }`, the latest
entry per finding. No ledger is an empty map, not a problem.

## `scripts/fate.mjs`: `export const ownerCleared = (entry) => Boolean(entry && entry.by === "owner" && (entry.fate === "accepted" || entry.fate === "dropped")`

A fate that lifts the finding from the merge guard: the owner's accept or
drop, citing the comment where the owner said so (#235 S3). `afk fate`
checks that comment with `gh` before it writes the line; a line written by
hand with no citation does not count.

## `scripts/fate.mjs`: `export const ownerEvidence = async (reason, { gh = run, cwd = process.cwd() } = {}) => {`

The owner's own words behind `--by=owner`: the first GitHub comment URL in
the reason, read with `gh api`. It must be written by the repository's owner
(by login or `author_association: OWNER`) and carry no agent's mark, the
same test `afk land` applies (scripts/land.mjs `AGENT_MARK`). Returns
`{ evidence }` or `{ refusal }`.

## `scripts/fate.mjs`: `export const knownFindings = async (root, epicId) => {`

Every finding of the last closeout a fate can name: the review's must-fix
lines and finding titles, the fixer's items (whose `F<n>` ids are what its
PR comment shows), and whatever the ledger already holds.

## `scripts/fate.mjs`: `const VALUE_FLAGS = new Set(["epic", "finding", "reason", "by"]);`

`--name=value` and `--name value` alike, as the dispatcher forwards both.

## `scripts/fate.mjs`: `reviewHead: review?.head ?? state.epicClose?.verifier?.head ?? null,`

The review this fate answers: the reviewer diffs the finding's lines
against it before raising it again.

## `scripts/measure-report.mjs`: `import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";`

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

## `scripts/measure-report.mjs`: `const allKnown = (...values) => (values.every(known) ? sum(values) : null);`

`null` in, `null` out: a sum over parts is only known when every part is.

## `scripts/measure-report.mjs`: `export const NUMBERS = [`

Every number the dashboard draws and the report compares, in graph order.
`better` says which direction is an improvement. `of(row)` reads one close
row and returns a number or null. Gate minutes read the close row's
`gateMs`, lane minutes its lanes' `durationMs`; rows written before those
fields existed answer null, drawn as a gap.

## `scripts/measure-report.mjs`: `key: "mustFixCleared", label: "must-fix cleared", better: "higher", graph: "mustFix",`

Cleared is fixed plus dropped: everything that no longer stands open.

## `scripts/measure-report.mjs`: `export const readRows = (root = measureRoot()) => {`

Every row in every `<project>.jsonl` under `root`. A corrupt line is skipped.

## `scripts/measure-report.mjs`: `export const epicPoints = (rows, { project = null } = {}) => {`

One entry per epic: its newest close row, read into the numbers above.
Sorted by close time. A close row with no parseable `at` is dropped — it
cannot sit on a time axis or in a window.

## `scripts/measure-report.mjs`: `export const buildReport = (rows, { days = 7, now = Date.now(), project = null } = {}) => {`

The last `days` days, (now - days, now], against the `days` before them.
A window's value for a number is the mean over its epics that have one.
A window with no epics compares nothing: every change is null and `note`
says which window was empty.

## `scripts/measure-report.mjs`: `const graphSvg = (graph, points, projects) => {`

One graph as inline SVG. X is close time, Y is shared by the graph's
numbers. Each project draws its own series (a `<g data-project>`, which the
filter hides), each number its own colour. A null value has no point, and
the line breaks there: a gap, never a zero.

## `scripts/measure-report.mjs`: `const runs = [[]];`

Split the series at every null so the line has a gap where the value
is unknown, and draw a point only where it is known.

## `scripts/hub/runs.mjs`: `import { execFile } from "node:child_process";`

scripts/hub/runs.mjs — every run on this machine, for the hub and the handoff (#229).

Three sources, in order:
  1. `/peers`: every dashboard answering `/health` in 4100-4499
     (`discoverDashboards`, the same sweep the dashboards' own `/peers` makes).
  2. The fallback: a checkout the store knows (a run's `adopted` list, a
     check-in's `runs`) that the sweep did not find. Its `.afk/state.json`
     records `dashboard.port`, which is probed on its own; a run started
     with an explicit port outside the range is found this way. A recorded
     port nobody answers on is still listed, as `not answering`. A run
     whose dashboard failed to start records no port, only
     `dashboardSkipped` (#277): it is listed as `no dashboard`, with
     `port` and `dashboard` null. A run that has exited with an open gate
     (`openGates`: a `gate: after` task awaiting acceptance, or a
     `gate: before` task whose dependencies are done) is listed as
     `waits for you`, those task ids its `gates`. A run whose epic closed
     less than 24 h ago is listed as `closed`, so the hub artifact still
     draws its card with a "closed" pill and a late comment on it resolves (#274). Any
     other exited run is not listed.
  3. The no-dashboard record (#279): a run whose dashboard failed is no
     peer, and in a checkout no chief of staff has seen the store does not
     know it either. `runAuto` adds its root to `no-dashboard.json` in the
     store's directory when it carries on without a dashboard, and removes
     it on every exit. A recorded root is listed, as `no dashboard`, only
     while its state still says `dashboardSkipped`: a run killed hard
     leaves its root recorded and its state stale, and the state decides.

Read only, but for the record: nothing else here writes `.afk/` or the store.

Test seams: AFK_COS_PEERS (a JSON file standing in for the sweep, as the
check-in reads it) and AFK_HUB_PEER_PORTS (a comma list of ports to probe in
place of the range, so a test exercises the real probe on its own ports).

## `scripts/hub/runs.mjs`: `export const storeRoots = (env = process.env) => {`

Every checkout root the store has seen: adopted runs and check-in rows, newest store run first.

## `scripts/hub/runs.mjs`: `const startedPath = (env) => join(cosRoot(env), "started-roots.json");`

Every root a run started in (#49): a run that exits before its first
check-in leaves no other trace in the store. Never removed; `listRuns`
drops a root whose run has nothing to show.

## `scripts/hub/runs.mjs`: `if (!env.AFK_COS_ROOT && real(root).startsWith(real(tmpdir()))) return;`

A checkout in the temp dir is a test fixture, never a real epic; with no
AFK_COS_ROOT it would land in the real store and never leave it.

## `scripts/hub/runs.mjs`: `const noDashboardPath = (env) => join(cosRoot(env), "no-dashboard.json");`

A file, not a run folder: `storeRoots` skips an entry with no `run.json`.

## `scripts/hub/runs.mjs`: `const writeNoDashboard = (roots, env) => {`

Through a rename, so a reader never sees half a file.

## `scripts/hub/runs.mjs`: `export const epicId = (epic) => {`

An epic as its id string, or null. A real `.afk/state.json` records
`dag.epic` as `{id, title}`, and `/health` passes it through as it is;
older fixtures and the store carry a bare string or number.

## `scripts/hub/runs.mjs`: `export const openGates = (state) => {`

The `gate: after` tasks awaiting acceptance and the `gate: before` tasks
whose dependencies are done. Here, not in checkin.mjs, because checkin.mjs
imports this module; checkin.mjs re-exports it.

## `scripts/hub/runs.mjs`: `export const isLive = (run) => run?.status === "running" || run?.status === "no dashboard";`

A run that is building: `running`, or `no dashboard`, a running epic whose
dashboard did not start (#277). The check-in's stall check and the hub
snapshot's lane cap both read it.

## `scripts/hub/runs.mjs`: `const CLOSED_KEPT_MS = 24 * 60 * 60 * 1000;`

How long a closed run stays on the list: artifact-draw.mjs draws a run
closed less than this before the snapshot's `at`.

## `scripts/hub/runs.mjs`: `const PR_TTL_MS = 3 * 60 * 1000;`

Is the epic branch's PR merged or closed on GitHub? A run that exited parked
at a gate only knows its local state, so it would wait forever after the
owner merged on GitHub. Fail direction: OPEN. Any error keeps the local
status. MERGED is cached for the process lifetime, anything else for 3 min.

## `scripts/hub/runs.mjs`: `` export const runId = (run) => `${run.project || basename(run.root || "") || "?"}#${run.epic ?? "?"}`; ``

The run id the hub anchors comments on: `<project>#<epic>`.

## `scripts/hub/runs.mjs`: `export const listRuns = async (env = process.env) => {`

`[{root, port, project, epic, branch, status, progress, counts, source, dashboard}]`.
`source` is `peers` or `state.json`; `dashboard` is the run's own URL.
`counts` is `/health`'s tasks per phase (#244), passed through on both
paths; absent from a dashboard running older code, null when not answering.

## `scripts/hub/runs.mjs`: `const gates = openGates(state);`

A runner that exits clears `dashboard` (#277). An epic parked at a
gate has exited too, and the owner still has to answer it. The gates
are the check-in's own (`openGates`), so both count the same ones.

## `scripts/hub/runs.mjs`: `const close = state?.epicClose;`

Fail direction: CLOSED. A missing or unparsable `closedAt` leaves the
run off the list rather than on it forever; a closed run missing
from the hub is the error the owner can still see in `afk status`.

## `scripts/hub/runs.mjs`: `found.push({ ...recorded, ...(answer ?? {}), root, port, source: "state.json" });`

The answer's own `root` is the dashboard's checkout, which may be a
different spelling of this one; the store's root is the one we know.

## `scripts/hub/runs.mjs`: `const checked = await Promise.all(found.map(async (peer) => {`

An exited run still waiting on a gate may have been merged on GitHub since.
