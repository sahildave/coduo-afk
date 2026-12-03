# Measure rows and the lane report signal

Decisions behind scripts/measure.mjs (the measure row writers) and scripts/report.mjs (a lane agent's progress signal). Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/report.mjs`: `import { spawnSync } from 'node:child_process';`

scripts/report.mjs — a lane agent's explicit progress/completion signal.
Writes .afk-report.json in the current directory (the lane's worktree).
The herdr runtime polls this file; its mtime doubles as the freshness
signal, replacing stream.jsonl for stall detection.
Usage: node report.mjs --status working|done|failed [--phase <p>] [--reason <r>]

## `scripts/report.mjs`: `if (process.env.HERDR_PANE_ID) {`

Inside a herdr pane, mirror the phase into the sidebar as the pane title
(display-only; AFK reads the file above, never this).

## `scripts/measure.mjs`: `import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";`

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

## `scripts/measure.mjs`: `const closeMarkerPath = (afkDir) => resolve(afkDir, "runs", "measure-close.json");`

Appended (one JSON line per close) beside the gate events once a close row
is written, so `afk
archive` and the wave driver do not append a second row for a close the
runner already recorded.

## `scripts/measure.mjs`: `export const measureProject = (root) => {`

The project name, from the GitHub `origin` URL, or null.

Local git only — `projectName` in reflect.mjs asks `gh`, which is a network
call, and the close row is computed without one. A checkout with no GitHub
remote cannot have run an epic, and a test fixture never has one: null, so
no test can write into the real docs/measure by accident.

## `scripts/measure.mjs`: `const readJson = (path) => {`

A JSON file, or null when it is missing or unparseable.

## `scripts/measure.mjs`: `const readJsonl = (path) => {`

A JSON-lines file as rows, or null when it is missing or ANY line is
corrupt. A partial event log would undercount silently; null says so.

## `scripts/measure.mjs`: `export const recordGate = async (meta, runner = null) => {`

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

## `scripts/measure.mjs`: `const lockWaitS = meta.lockWaitS ?? null;`

(#178) Seconds this gate waited for the machine-wide gate lock; null
when the caller did not say. Only on the gate's own event, never on a
recheck row, so a sum over events counts each wait once.

## `scripts/measure.mjs`: `export const builderMeasures = (state) => {`

Two numbers off the per-attempt record `auto.mjs` keeps in
`state.tasks[id].builderRuns`: the share of finished builder attempts that
ran on a Claude Opus model, and the share of tasks whose first builder
attempt passed its lane checks. Null when there is nothing to divide, and the
Opus share is null when any finished attempt's model is unknown: an unknown
model is not "not Opus".

## `scripts/measure.mjs`: `export const buildLaunchRow = ({ project, dag, config = {}, baseSha = null, at = new Date().toISOString(), release = null, forecast = null, state = null }) => {`

`forecast` is the stop forecast `afk epic` computed with the epic's `stops:`
answers. A caller without one (the `--dag=` path) gets it computed from the
DAG, which has the gates but no answers.

## `scripts/measure.mjs`: `humanGates: declaredGates({ tasks }),`

`gate: before` holds the task itself and everything behind it; `gate:
after` lets the task run and holds what depends on it, and the close.
Computed in scripts/forecast.mjs, the one place that says what a gate blocks.

## `scripts/measure.mjs`: `runtime: config?.agent?.runtime ?? null,`

The lane runtime after `--runtime=` overrides `agent.runtime` (auto.mjs withRuntime).

## `scripts/measure.mjs`: `release: release && (release.task || release.accept?.length)`

What this launch released, if anything: the `--task=` of a `gate:
before`, the `--accept=` of `gate: after`. The close row reads these to
say what the stop before this launch was waiting on.

## `scripts/measure.mjs`: `...builderMeasures(state),`

The run's builder attempts so far: none on a first launch, every earlier
launch's on a relaunch.

## `scripts/measure.mjs`: `export const buildMergeRow = ({ project, epic, pr, mergeSha = null, mergedAt = null, delegatedGates = [], guards = [], probe = null, state = null }) => ({`

One row per PR the merge verb (scripts/merge.mjs) merged. The verb appends it;
this only shapes it. `probe` is `{ exit: null, ms: null }` when no health
probe was declared.
`state` is the run's `.afk/state.json`, for the builder numbers; without it
they are null.

## `scripts/measure.mjs`: `const allGreen = (event) => Array.isArray(event.commands) && event.commands.length > 0`

Green is judged on the commands that ran: a baseline that skipped its Rust
checks (#176 W3) and passed the rest is green, and its event lists `skipped`.

## `scripts/measure.mjs`: `const gateMsOf = (events) => {`

Total gate wall time: every recorded command's duration, or null if any is unknown.

## `scripts/measure.mjs`: `export const gateFields = (events, decisions = []) => {`

Gate counts from the event log. A repeat is an all-green run whose tree and
command list match an earlier all-green run. A false red is a red run later
followed by an all-green run with the same command list on the same tree —
which includes a #176 recheck of the one failed command passing, and a #77
closeout rerun of the failed command and the ones after it passing.

## `scripts/measure.mjs`: `const declared = Array.isArray(event.declared) ? event.declared : null;`

(#77) A closeout rerun reruns the red command and then the ones after it,
so its declared list is the red chain's tail from the failed command.

## `scripts/measure.mjs`: `const readDecisions = (afkDir) => {`

The supervisor's decisions on disk, keyed by the task id its folder names.

## `scripts/measure.mjs`: `const firstLoggedLaneStart = (afkDir, since, tasks) => {`

Runs from before lanes wrote phases.jsonl still logged each builder start:
"[<iso>] AUTO: builder <id> attempt <n> started ...". The first one at or
after the run's start, for a task in this run's state, is the first lane
start. The log is append-only across launches, so an unknown start is null.

## `scripts/measure.mjs`: `const stopsOf = (launches, events, close) => {`

Stops between launches. The kind is read from what the NEXT launch did: a
launch that released a gate followed a human-gate stop; otherwise a red
baseline as the last gate before it is a red-gate halt; anything else is
fatal. The stop is the last gate event before the next launch (or the
launch itself when none ran), and the parked interval runs from there.
A run still parked at the end gets one more stop with `parkedMs: null`.

## `scripts/measure.mjs`: `if (close?.lifecycle === "closed" || close?.closedAt || !close) return;`

`closedAt` before `lifecycle`: the runner writes the row just before it
flips the lifecycle (auto.mjs closeEpic).

## `scripts/measure.mjs`: `const fixedParts = partitionFixed(report);`

Each bucket counted, not `dropped` as a remainder: a restatement (fixed
or deferred) and a no-op are dropped; only distinct fixes are fixed.

## `scripts/measure.mjs`: `const streamDurationMs = (text) => {`

A lane's wall time: the sum of its stream's `result.duration_ms`, one per
turn. A stream with no result event (a transcript, a lane that died) is null.

## `scripts/measure.mjs`: `} catch { continue; }` (in `streamDurationMs`)

a torn line is not a turn

## `scripts/measure.mjs`: `const modelOf = (text) => /"model":"(claude-[^"]+)"/.exec(text)?.[1] ?? null;`

The model a stream or transcript names on its first assistant message.

## `scripts/measure.mjs`: `const laneFields = async (lanes, { project, epicId }) => {`

A lane's usage. A direct lane has `stream.jsonl`; a herdr lane writes none,
and its usage lives only in the Claude Code session transcript(s) whose first
message points at this lane's prompt.md (usage.mjs laneTranscripts). Before
that fallback every herdr lane's efficiency and wall time were null.

## `scripts/measure.mjs`: `const stats = efficiency(text);`

A lane that ran had at least one turn. Zero turns means the parser
understood nothing in the file (a codex log, say): unknown, not zero.

## `scripts/measure.mjs`: `const usageFields = async ({ project, epicId }) => {`

Every agent session of this epic, any role, from the transcripts: one entry
per (role, task, attempt, model). A role the opening message does not name
is `unknown`. Null when no transcript for this epic exists.

## `scripts/measure.mjs`: `const orchestratorLagFields = async (afkDir, epicId) => {`

The Orchestrator's transcript lives under the main checkout's project folder,
even for an epic-worktree run. Null without one, or on any error.

## `scripts/measure.mjs`: `export const buildCloseRow = async ({ afkDir, project, epicId = null, launchRows = null, at = new Date().toISOString() }) => {`

Build the close row from a run's `.afk/` folder (or its archive) and the
launch rows already in the measure file. No agent, no network.

## `scripts/measure.mjs`: `const noLane = gates.has(taskId) || ["pending", "blocked"].includes(task.lifecycle);`

The runner seeds both counters at 0 and resets them on a relaunch or
an infra failure, so a 0 is a count only when nothing ran: a `gate:
after` task (scheduler.mjs runnableTasks never gives it a lane) or
one still pending or blocked. Any other 0 is unknown.

## `scripts/measure.mjs`: `prOpened: null,`

Nothing on disk records when the draft PR opened, and this row may not
ask GitHub. Null until the runner writes it down.

## `scripts/measure.mjs`: `export const appendCloseRow = async ({ root, afkDir = resolve(root, ".afk"), epicId = null, project = undefined, once = false, mark = true, say = say0 }) => {`

Append the close row. `once` is for the late writers (`afk archive`, the
wave driver): they skip a close the runner already recorded. `mark: false`
leaves the run folder untouched — backfill reads a run, it does not edit it.

## `scripts/measure.mjs`: `} catch { return row; }` (after `appendRow(closeMarkerPath(afkDir), { closedAt });`)

the marker only prevents a duplicate row

## `scripts/measure.mjs`: `if (isMainModule(import.meta.url)) cli().then((code) => { process.exitCode = code; });`

Not a top-level await: cli() lazily imports fixer.mjs, which imports this
module back, and that import waits for this module to finish evaluating.

