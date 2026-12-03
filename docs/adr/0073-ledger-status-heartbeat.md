# Ledger, status and heartbeat

Status: accepted (recorded 2026-12-03 from code comments)

The decisions behind `scripts/ledger.mjs`, `scripts/status.mjs` and `scripts/heartbeat.mjs`, moved out of their code comments. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

### `scripts/heartbeat.mjs` — `import { spawnSync } from 'node:child_process';`

scripts/heartbeat.mjs — is the AFK runner still working on THIS project? Notifies (macOS notification + terminal bell) when the orchestrator dies, stalls, or reaches a human gate, so an AFK run does not sit idle unnoticed.

afk heartbeat                     one check, prints + exits afk heartbeat --watch             check every 5 min until stopped afk heartbeat --watch --interval=120 --stall=30

Exit code: 0 healthy, 1 needs attention (single-check mode only).

### `scripts/heartbeat.mjs` — `const DEFAULT_TIMEOUT_MS = 45 * 60_000;`

A builder writes nothing to agent-auto.log while it works, so the stall threshold must clear .afk-setup/config.yaml's agent.timeoutMs plus slack. Read the config rather than hard-coding it: projects set very different budgets.

### `scripts/heartbeat.mjs` — `const config = () => {`

Not `loadConfig`: the heartbeat must survive a missing or malformed config rather than throw, so it keeps its own tolerant read.

### `scripts/heartbeat.mjs` — `const orchestratorPid = () => {`

The pid of the orchestrator serving THIS project, or null.

One central afk-claude checkout drives many projects, so a healthy run in another repo must never read as this project being healthy. `.afk/state.json` is per-project and records the pid, which settles it without guessing; the pgrep fallback covers a run whose state file has not landed yet, and filters on the process's own cwd for the same reason.

### `scripts/heartbeat.mjs` — `const argv = (spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '').trim();`

`pgrep -f` also matches the wrapping shell whose argv merely contains the command, and matches sibling runs in other checkouts.

### `scripts/heartbeat.mjs` — `const agentQuietMinutes = (runtime) => {`

Freshest sign of life from any in-flight agent.

Builders stream JSONL into `.afk/runs/<id>/builder-<n>/stream.jsonl` and mergers into `integration-<n>/`, and both keep writing throughout a run — a much finer signal than agent-auto.log, which only moves between tasks.

### `scripts/heartbeat.mjs` — `if (task.worktree) streams.push(resolve(task.worktree, '.afk-report.json'));`

Herdr lanes have no stream.jsonl; the agent's report file is the freshness signal instead (scripts/report.mjs updates it per phase).

### `scripts/heartbeat.mjs` — `function check() {`

@returns {{ok: boolean, title: string, detail: string}}

### `scripts/heartbeat.mjs` — `const tasks = runtime?.dag?.tasks ?? [];`

The graph shape of the current run, recorded by the orchestrator. No run in this directory means no tasks to report on.

### `scripts/heartbeat.mjs` — `if (!tasks.length)`

No plan here at all. "All tasks done" would read as success for a directory that was never a runner project — usually a heartbeat started in the wrong one.

### `scripts/heartbeat.mjs` — `const runnable = tasks.filter((t) => ready(t, tasks, runtime) && !t.humanGated);`

Mirror the scheduler's own selection: a gate only stops the plan when no ungated task is runnable, otherwise the runner would just carry on.

### `scripts/heartbeat.mjs` — `const awaiting = tasks.filter((t) => lifecycleOf(t, runtime) === 'awaiting_acceptance').map((t) => t.id);`

A `gate: after` task sits in `awaiting_acceptance`, which is not `pending` — so without this line an epic parked on a human's device walkthrough read as "Runner finished — All tasks done", which is the one thing it is not.

### `scripts/heartbeat.mjs` — `function notify(title, detail) {`

The stall/health alert. No `-execute`: the heartbeat watches the run from outside and has no lane in hand, so there is no single pane a click should land in — unlike scripts/runtime-herdr.mjs, which knows exactly which lane is asking. An inert notification is the honest one here.

### `scripts/heartbeat.mjs` — `const level = /stalled|NOT running/i.test(title) ? 'error' : 'warn';`

A stall or a dead runner is `error`; a gate is `warn`. Both pierce Do Not Disturb — an unattended run that has stopped is the whole reason this watcher exists — but they sound different, so "it wants you" and "it is broken" are distinguishable without reading the banner.

### `scripts/heartbeat.mjs` — `const kind = level === 'error' ? 'runner_stalled' : 'gate_reached';`

The event name the notification policy filters on. A gate is the run waiting on this human; a stall or a dead runner is the run being broken. Only the gate is in the default allow-list — see NOTIFY_ONLY in lib.mjs.

### `scripts/heartbeat.mjs` — `group: 'afk-heartbeat',`

One heartbeat alert at a time: the watcher re-checks every INTERVAL_S and would otherwise leave a column of identical banners overnight.

### `scripts/heartbeat.mjs` — `if (!r.ok && r.title !== lastAlert) notify(r.title, r.detail);`

Notify on every transition into trouble, and re-notify only when the reason changes — an hourly repeat of the same alert is just noise.

### `scripts/status.mjs` — `import { readFileSync } from 'node:fs';`

The DAG is not on disk; the run's graph shape is, in `.afk/state.json`, which is also the only thing that knows a lifecycle. So status reads one file.

### `scripts/status.mjs` — `const rowsOf = (state) =>`

The rows, with the lifecycle `.afk/state.json` owns folded in. Split out of the script body so the table and `gatedReleaseLines` read one list.

### `scripts/status.mjs` — `export const gatedReleaseLines = (state) => {`

The release command for every `gate: before` task that is gated AND ready.

`pending (gated)` used to be the whole message, and the verb that clears it — `afk epic <n> --task=<id>` — sits several screens down in `afk help`. The place a human learns a task is gated is the place least likely to tell them how to ungate it, and the runner holds both numbers, so nothing here is a placeholder: the epic id comes from `state.dag.epic`, a record on a run the epic command wrote and a bare id on older state.

Ready, not merely gated: a task whose dependencies have not passed would have the command refused, and a command that does not work is worse than silence.

### `scripts/status.mjs` — `export const fatalLine = (state, alive = pidAlive) => {`

The orchestrator's death, said first (#144). A fatal used to leave only the last line of `agent-auto.log`, and this command went on printing lanes as `running` with no scheduler behind them — for 2h13m on one epic. `runAuto` records `{ at, message }` in state on the way out and clears it once a restart reaches its scheduler; `orchestratorFatal` is the dashboard's rule.

### `scripts/status.mjs` — `export const routingLines = (state) => {`

(#292) One builder-routing row per task that has an assignment or a builder attempt: what it was routed to, what its latest attempt actually ran on, and why. Without it a lane quietly retried on Claude reads like a Codex lane.

(#294) The tier, the Jev answers that decided it and the Jev version follow the reason, and a run with no key says once why the router was skipped.

### `scripts/status.mjs` — `const attemptsPart = (row) => {`

An escalated or fallen-back task lists every attempt, so the model the first one ran on is not lost behind the retry's (#295).

### `scripts/status.mjs` — `export const gateRerunLines = (state, limit = 5) =>`

(#179) Each automatic gate rerun, newest last, with the reading that earned it. Without these lines a run that went red and recovered reads exactly like one that never went red, and a misread environment is invisible.

### `scripts/status.mjs` — `export const deliveryLine = (state) => {`

(#179) A refused push or failed PR step that the epic summary does not already carry: mid-run, before the epic has closed.

### `scripts/status.mjs` — `const shownStatus = (status, state) =>`

A lifecycle as this command prints it: an in-flight one under a dead orchestrator is not running.

### `scripts/status.mjs` — `for (const line of restartLines(state)) console.log(line);`

"restarted after fatal (k of N)", and why the chain stopped (#146).

### `scripts/status.mjs` — `const gateWait = gateWaitLine(process.cwd());`

(#178) A full gate parked behind another epic's on this machine. Without this an epic waiting on the gate lock reads as a hung baseline.

### `scripts/status.mjs` — `const close = epicCloseSummary(state);`

The epic's own lifecycle. Without this line an operator cannot tell an epic that is still running from one waiting on their acceptance without reading .afk/state.json by hand.

### `scripts/status.mjs` — `const awaiting = tasks.filter((task) => task.status === AWAITING_ACCEPTANCE).map((task) => task.id);`

A `gate: after` task is never dispatched to a builder; it resolves to `awaiting_acceptance` and only a human's `--accept` moves it. Name the ids and the command here too, because `epicCloseSummary` only speaks once the epic itself has parked — the tasks reach this state first.

### `scripts/status.mjs` — `for (const line of supervisorAdvice(state)) console.log(line);`

The supervisor's last live diagnosis, and the command it would run if it could. Advisory by design; this is the surface where that advice reaches someone in time to use it.

### `scripts/status.mjs` — `for (const lane of laneUntracked(process.cwd())) {`

Untracked files in a retained lane. `afk finish` blocks on these, but it is the command that DELETES them, so by the time it speaks the operator is already at the point of loss. One run's most valuable artifact — a 138-line device-acceptance checklist — survived only because a supervisor happened to mention it. Absolute paths, because the reader's next move is to open one.

### `scripts/status.mjs` — `if (isMainModule(import.meta.url)) main();`

Importing this module must run nothing: the release-command extraction has a test only because the script body no longer fires at import time.

### `scripts/ledger.mjs` — `import { existsSync, mkdirSync, readFileSync, rmdirSync, statSync } from "node:fs";`

scripts/ledger.mjs — `.afk/epic-ledger.yaml`, the one-way cross-lane channel.

docs/epic-schema.md ("Communication"): lanes cannot talk to each other. The ledger is the only channel and it is one-way — a lane records a finding, and only entries tagged `applies_to: [<task>]` enter a *later* lane's prompt.

Two properties this file exists to guarantee:

1. THE RUNNER MUTATES THE LEDGER, NEVER AN AGENT. `afk ledger add` is a deterministic append: the caller supplies three strings and a tag list, and this module does the YAML. There is deliberately no command that hands an LLM the file to rewrite, and no `--set`/`--edit`/`--remove` path. The file lives under `.afk/`, which is a RUNNER_PREFIX (scripts/lib.mjs), so a lane that writes it directly has its change reverted by run.mjs.

2. A KILL NEVER LEAVES A HALF-WRITTEN LEDGER. Every mutation is read → validate → serialise → atomicWrite (temp file + rename) under an exclusive `mkdir` lock, so two lanes appending at the same instant produce two entries rather than one lost update.

No YAML dependency and no second YAML implementation: this reads through `parseYamlSubset` from scripts/epic-spec.mjs. That subset has no block scalars and no mappings-inside-sequences, which is why the on-disk shape is a MAPPING of entries keyed by id rather than the more obvious list of mappings, and why `text` is always emitted as a double-quoted scalar with `\n` escapes. The alternative was widening the epic-block parser, and that parser guards the dependency graph — not a thing to loosen for a log file.

### `scripts/ledger.mjs` — `const TYPE_RE = /^[a-z][a-z0-9-]*$/;`

A vocabulary, not an enum. `--type` is refused when it is not a slug, so `--type="oh no"` cannot become a key nobody can filter on, but the supervisor may coin `interface-contract` without a schema change here.

### `scripts/ledger.mjs` — `const SOURCE_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;`

Task ids are GitHub issue numbers; `source` may also name a role (`verifier`, `supervisor`), so it is the looser of the two.

### `scripts/ledger.mjs` — `const quote = (value, field) => {`

Everything the reader's subset accepts as a double-quoted scalar, and nothing else. Control characters other than \n and \t are refused rather than escaped, because the reader has no `\uXXXX` escape and would fail on its own output.

### `scripts/ledger.mjs` — `export const serializeLedger = (ledger) => {`

Render a ledger to the exact on-disk text. Deterministic: same input, same bytes, so a round-trip through `parseLedger` is byte-stable.

### `scripts/ledger.mjs` — `throw new LedgerError(`

The reader's subset has no `{}` flow mapping and refuses a key with no value, so an empty ledger has no representation. It also has no reason to exist: the file is created by the first `add`.

### `scripts/ledger.mjs` — `export const parseLedger = (text, { path = LEDGER_RELATIVE } = {}) => {`

@returns {{version: number, entries: object[]}} entries in file order, each `{ id, type, source, applies_to: string[], created_at, text }`. @throws {LedgerError} on anything malformed. Never repairs, never guesses.

### `scripts/ledger.mjs` — `export const readLedger = (root = process.cwd()) => {`

Read the ledger from disk. A missing file is not an error — it is an empty ledger, because the file is created by the first `add`.

### `scripts/ledger.mjs` — `export const entriesFor = (entries, taskId) => {`

The entries a lane's prompt should carry.

`applies_to: []` means "recorded, but targeted at no lane": entries enter a prompt only when the task is named explicitly. An untargeted entry going to every lane is how a note about #205's checkout ends up steering an unrelated lane's design.

### `scripts/ledger.mjs` — `export const renderLedgerForPrompt = (entries, taskId) => {`

The ledger block for one lane's prompt, or null when it has nothing to carry.

Null rather than an empty heading, for the reason the PR body renders no verifier section when there is no report: an empty "Cross-lane findings" heading reads as "the other lanes found nothing", which is a claim the runner cannot make — it only knows nothing was *tagged for this task*.

`source` is on every line because provenance is the whole value of a note a lane cannot verify itself: "#205 found this" is actionable, an anonymous assertion in a prompt is just an instruction.

@param {object[]} entries the WHOLE ledger; filtering happens here @param {string} taskId the lane about to start @returns {string|null} markdown, or null when nothing is tagged for this task

### `scripts/ledger.mjs` — `export const filterEntries = (entries, { appliesTo, type, source } = {}) => {`

`entriesFor` plus the two secondary axes, for `afk ledger list`.

### `scripts/ledger.mjs` — `const LOCK_TIMEOUT_MS = 10_000;`

`mkdir` is the one filesystem primitive that is atomic and exclusive on every platform this runs on, so it is the lock. Two `afk ledger add` processes racing would otherwise both read N entries and both write N+1, losing one.

### `scripts/ledger.mjs` — `mkdirSync(dirname(path), { recursive: true });`

`.afk/` may not exist on the first `add`; the lock lives beside the file, so its directory has to exist before the lock can be taken (not after, or the first two concurrent adds both skip the lock).

### `scripts/ledger.mjs` — `export const addEntry = (`

Append one entry. The only mutation this module offers: no update, no delete, no wholesale rewrite.

@param {object} options @param {string} options.type      required, slug (`constraint`, `gotcha`, …) @param {string} options.source    required, the task id or role that found it @param {string} options.text      required, the finding itself @param {string[]} [options.appliesTo]  task ids this entry should reach @returns {object} the entry as written

### `scripts/ledger.mjs` — `export const LIST_BUDGET = 20;`

A run's ledger grows without bound, and `afk ledger list` pastes all of it into whatever session asked. Print the newest entries and say what was held back: a truncation that does not name its flag is indistinguishable from an empty ledger. `--json` is never truncated — that path is parsed, not read.

### `scripts/ledger.mjs` — `...(withheld`

Above the entries, because the ones it stands for are the older ones that would have been printed there.
