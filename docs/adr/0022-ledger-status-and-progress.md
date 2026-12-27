# 0022: Ledger, status, heartbeat and progress files

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/auto.mjs`: `state.pendingStatusUpdates ??= {};`

Terminal verdicts the runner owes the repository, flushed between
integrations. The statuses themselves live in state.json; what gets
committed is the human-readable progress table and the integration
verification each verdict is based on.

### `scripts/auto.mjs`: `let ledgerCheckFailing = false;`

The ledger has to survive the run that wrote it: an entry recorded at minute
10 steers a lane that starts at minute 40, and if the only copy is the
working tree it is gone the moment the worktree is cleaned or the branch is
checked out elsewhere. `--ignored` because a consuming project gitignores
`.afk/` (README), so an untracked ledger is invisible to a plain `status`.

A status call that could not spawn reads as "not dirty this turn" and says
why (#136): the flush runs every scheduler turn, so the entry is committed
on the next one, where a throw here used to end the run. Fail direction:
open. A ledger commit one turn late loses nothing; a dead scheduler loses
every lane. Said once per failing spell, not once per turn.

### `scripts/auto.mjs`: `const ledgerPending = ledgerDirty();`

A ledger entry can arrive with no status change behind it — the supervisor
records one on a blocked lane. Flushing only on a verdict would leave it
uncommitted until the next one, and a run that ends there loses it.

### `scripts/auto.mjs`: `const files = [];`

The paths staged below are mirrored by `isStatusFlushPath` in lib.mjs,
which `markStaleEvidence` uses to tell "the branch moved" from "the
runner committed its own bookkeeping". Adding a path here means adding
it there, or a closeout starts caveating verdicts nothing invalidated.

### `scripts/auto.mjs`: `if (updates.length) files.push(writeProgress(root, dag, state));`

`writeProgress` (lib.mjs) owns the path: `docs/progress/<epic id>.md`, or
the shared `docs/progress.md` when a DAG carries no epic id at all. One
file per epic is what stops two epics' merges colliding on a file neither
of them disagreed about (#122). The staged list is its return value, never
a second copy of the literal.

### `scripts/auto.mjs`: `` const addLedger = run(`git add -f -- ${shellQuote(LEDGER_RELATIVE)}`, { ``

-f: the first add of an ignored path needs it. Once tracked, later
commits ignore `.gitignore` entirely, so the flag costs nothing after.

### `scripts/auto.mjs`: `const reconcileDerivedLifecycles = () => {`

Every scheduler turn, in this order: re-derive `blocked` from the dependency
graph, then admit any `gate: after` task the graph has now reached. Both are
pure functions in scripts/scheduler.mjs; this wrapper only logs and queues
the committed progress rows for what they moved.

### `scripts/auto.mjs`: `for (const id of resolveGateAfterTasks(dag, state)) {`

A `gate: after` task is human work: it is never dispatched to a builder,
never given a worktree, and resolves here instead. Three epics ran this
ticket shape through a lane and recorded `blocked`, `failed` and `passed`
for it on builder judgment alone — including a `passed` whose own artifact
said no human had touched a device.

### `scripts/heartbeat.mjs`: `import { spawnSync } from 'node:child_process';`

scripts/heartbeat.mjs — is the AFK runner still working on THIS project? Notifies (macOS notification + terminal bell) when the orchestrator dies, stalls, or reaches a human gate, so an AFK run does not sit idle unnoticed.

afk heartbeat                     one check, prints + exits afk heartbeat --watch             check every 5 min until stopped afk heartbeat --watch --interval=120 --stall=30

Exit code: 0 healthy, 1 needs attention (single-check mode only).

### `scripts/heartbeat.mjs`: `const DEFAULT_TIMEOUT_MS = 45 * 60_000;`

A builder writes nothing to agent-auto.log while it works, so the stall threshold must clear .afk-setup/config.yaml's agent.timeoutMs plus slack. Read the config rather than hard-coding it: projects set very different budgets.

### `scripts/heartbeat.mjs`: `const config = () => {`

Not `loadConfig`: the heartbeat must survive a missing or malformed config rather than throw, so it keeps its own tolerant read.

### `scripts/heartbeat.mjs`: `const orchestratorPid = () => {`

The pid of the orchestrator serving THIS project, or null.

One central afk-claude checkout drives many projects, so a healthy run in another repo must never read as this project being healthy. `.afk/state.json` is per-project and records the pid, which settles it without guessing; the pgrep fallback covers a run whose state file has not landed yet, and filters on the process's own cwd for the same reason.

### `scripts/heartbeat.mjs`: `const argv = (spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '').trim();`

`pgrep -f` also matches the wrapping shell whose argv merely contains the command, and matches sibling runs in other checkouts.

### `scripts/heartbeat.mjs`: `const agentQuietMinutes = (runtime) => {`

Freshest sign of life from any in-flight agent.

Builders stream JSONL into `.afk/runs/<id>/builder-<n>/stream.jsonl` and mergers into `integration-<n>/`, and both keep writing throughout a run — a much finer signal than agent-auto.log, which only moves between tasks.

### `scripts/heartbeat.mjs`: `if (task.worktree) streams.push(resolve(task.worktree, '.afk-report.json'));`

Herdr lanes have no stream.jsonl; the agent's report file is the freshness signal instead (scripts/report.mjs updates it per phase).

### `scripts/heartbeat.mjs`: `function check() {`

@returns {{ok: boolean, title: string, detail: string}}

### `scripts/heartbeat.mjs`: `const tasks = runtime?.dag?.tasks ?? [];`

The graph shape of the current run, recorded by the orchestrator. No run in this directory means no tasks to report on.

### `scripts/heartbeat.mjs`: `if (!tasks.length)`

No plan here at all. "All tasks done" would read as success for a directory that was never a runner project — usually a heartbeat started in the wrong one.

### `scripts/heartbeat.mjs`: `const runnable = tasks.filter((t) => ready(t, tasks, runtime) && !t.humanGated);`

Mirror the scheduler's own selection: a gate only stops the plan when no ungated task is runnable, otherwise the runner would just carry on.

### `scripts/heartbeat.mjs`: `const awaiting = tasks.filter((t) => lifecycleOf(t, runtime) === 'awaiting_acceptance').map((t) => t.id);`

A `gate: after` task sits in `awaiting_acceptance`, which is not `pending` — so without this line an epic parked on a human's device walkthrough read as "Runner finished — All tasks done", which is the one thing it is not.

### `scripts/heartbeat.mjs`: `function notify(title, detail) {`

The stall/health alert. No `-execute`: the heartbeat watches the run from outside and has no lane in hand, so there is no single pane a click should land in — unlike scripts/runtime-herdr.mjs, which knows exactly which lane is asking. An inert notification is the honest one here.

### `scripts/heartbeat.mjs`: `const level = RUNNER_STOPPED.test(title) ? 'error' : 'warn';`

A stall or a dead runner is `error`; a gate is `warn`. Both pierce Do Not Disturb — an unattended run that has stopped is the whole reason this watcher exists — but they sound different, so "it wants you" and "it is broken" are distinguishable without reading the banner.

### `scripts/heartbeat.mjs`: `const kind = level === 'error' ? 'runner_stalled' : 'gate_reached';`

The event name the notification policy filters on. A gate is the run waiting on this human; a stall or a dead runner is the run being broken. Only the gate is in the default allow-list — see NOTIFY_ONLY in lib.mjs.

### `scripts/heartbeat.mjs`: `group: 'afk-heartbeat',`

One heartbeat alert at a time: the watcher re-checks every INTERVAL_S and would otherwise leave a column of identical banners overnight.

### `scripts/heartbeat.mjs`: `if (!r.ok && r.title !== lastAlert) notify(r.title, r.detail);`

Notify on every transition into trouble, and re-notify only when the reason changes — an hourly repeat of the same alert is just noise.

### `scripts/lib.mjs`: `export const lifecycleOf = (task, state) =>`

The one seam for "what lifecycle is this task in".

A DAG task carries no status, so `.afk/state.json` is the sole owner and a
task state has never heard of has never run. That single rule used to be
retyped in six files — scheduler, lib, status, heartbeat, dashboard — so
adding a lifecycle or changing the default cost six edits and the copies were
free to drift apart while every one of them still looked right on its own.

Takes a task record or a bare id, because the callers are split between the
two and a seam only one half can reach is not a seam. Re-exported by
`scripts/scheduler.mjs`; lives here because lib.mjs is the layer everything
already imports, and lib.mjs importing the scheduler would invert that.

### `scripts/lib.mjs`: `const routingCells = (id, state) => {`

(#294) The tier router's columns for one task: its tier, the model its
latest builder attempt actually ran on, and the Jev answers that decided the
tier with the Score's confidence. Null for a run the router never touched,
so a table from before routing keeps its four columns.

### `scripts/lib.mjs`: `export const renderProgress = (dag, state = {}) => {`

The DAG supplies the shape, `.afk/state.json` the lifecycle — the same split
the rest of the runner uses.

### `scripts/lib.mjs`: `const PROGRESS_OPEN = (id) => '<!-- afk:progress:${id} -->';`

A section is DELIMITED, not guessed at. The first cut of this took a section
to run from its marker to the next epic's marker, which meant the last section
on the page owned everything after it — so a human's note at the bottom of the
file was deleted by the next status flush. That is the bug this whole function
exists to fix, one scope smaller. An explicit end marker is the only version
where "the runner rewrites its own section and nothing else" is true.

### `scripts/lib.mjs`: `export const mergeProgress = (existing, dag, state = {}) => {`

This epic's progress table, merged into the project's progress file.

`renderProgress` renders ONE epic and the status flush used to `atomicWrite`
the result over the whole of `docs/progress.md` — so every epic silently
deleted every earlier epic's table. Epic #93 lost ~146 lines that way and its
reflection predicted the recurrence, correctly: no ticket owns the file, and
every run's status commits touch it.

Each epic gets a section between its own open and close markers, replaced
exactly between them on re-flush and appended when new. Content the runner did
not write is never touched, wherever it sits: above the sections, between two
of them, or below the last one.

A section whose close marker has been removed by hand is left alone and a
fresh one is appended, so the file grows a visible duplicate rather than
losing text. That is deliberate: the only other option is to guess where the
section ended, and guessing is what deleted the human's note in the first cut.

A run with no epic id (the `--dag=` seam) has nothing to key a section on and
keeps the whole-file behaviour. Inventing an id would file two unrelated runs
under one heading, which is worse than overwriting on a surface that has only
ever held one run's table.

### `scripts/lib.mjs`: `if (start === -1 || end === -1) {`

No section of ours yet — including a whole file written before markers
existed, which is every consuming project's today. It keeps its content and
this epic's table goes below it.

### `scripts/lib.mjs`: `export const PROGRESS_FILE = "docs/progress.md";`

Where an epic's table lives. One file per epic, because a SHARED file is a
merge conflict per epic by construction: two branches that both appended a
section collide textually even though the marker scheme guarantees they have
nothing to disagree about. Five conflicts across three repos in one morning
(#122), zero of them real.

The markers above stay. They are what keeps an EXISTING single-file
`docs/progress.md` — every consuming project's today — safe when a run
rewrites its own section, and a run with NO epic id still lands there.
That is `afk auto --dag=<file>` over a hand-written DAG, and nothing else: a
wave is NOT epic-less, whatever the shape of its id suggests. `wave-loader.mjs`
stamps `epic: { id: waveId }` and `wave.mjs` re-stamps it per wave, so
`wave-01` writes `docs/progress/wave-01.md` like any other run.

Both paths are exported because four separate lists have to name them —
`BOOKKEEPING_FILES`, `PROTECTED_*`, `isStatusFlushPath` and wave.mjs's
evidence archive — and a literal copied into each is how the old path fell
out of three of them at once. `PROGRESS_DIR` carries its trailing slash
because its commonest use is a `startsWith` prefix; `resolve()` drops it for
the two filesystem callers.

### `scripts/lib.mjs`: `export const progressPath = (dag) => {`

An id that is not a plain filename keeps the whole-file path rather than
building one out of it: an id is a GitHub issue number or a wave id, and a
`/` or a `..` in one would write outside `docs/`. FAIL DIRECTION: open, onto
the shared file — which is the collision this whole change exists to stop, so
two runs landing there is a bug report, not a quiet success. Writing outside
`docs/` is the worse of the two failures, which is why it fails this way.

### `scripts/lib.mjs`: `` return PROGRESS_ID.test(String(id)) ? `${PROGRESS_DIR}${id}.md` : PROGRESS_FILE; ``

No dot in the class: it is what would let `.` through as `docs/progress/..md`
and it buys nothing — an issue number has none.

### `scripts/lib.mjs`: `export const writeProgress = (root, dag, state = {}) => {`

The write behind `flushStatuses`' staged file list: it pushes what this
returns, so the path a run commits and the path this computes cannot drift.
Merged rather than overwritten because the destination may already hold a
section — the per-epic file on a re-flush, or the project's pre-existing
shared file on the epic-less seam.

### `scripts/progress-path.test.mjs`: `import { test } from "node:test";`

scripts/progress-path.test.mjs — one progress file per epic (#122).

`docs/progress.md` was one file every epic appended to, and appends from two
branches are a textual conflict by construction: five conflicts across three
repositories in one morning, every one resolved by keeping both marker
sections. The markers made the runner stop overwriting its neighbours; they
could never make git merge two appends.

The merge test at the bottom is the one that matters. It fails against the
shared-file behaviour with `CONFLICT (add/add): docs/progress.md` and passes
against a path per epic.

A separate file rather than more of selftest.mjs, for the reason
scripts/epic-close.test.mjs is one: `afk selftest` picks up every
`scripts/*.test.mjs`, and a lane that adds a file cannot conflict with a lane
that adds another.

### `scripts/progress-path.test.mjs`: `const root = temporary(t, "afk-progress-dagless-");`

`afk auto --dag=<file>` over a hand-written DAG, and only that: a wave run
is NOT epic-less (`wave-loader.mjs` stamps `epic: { id: waveId }`), which
the case below this one pins. With no id there is nothing to key a file on,
and inventing one would file two unrelated runs under one name.

### `scripts/progress-path.test.mjs`: `assert.equal(progressPath({ epic: { id: "../../etc/passwd" } }), "docs/progress.md");`

Defence, not a case any epic hits: an id is a GitHub issue number. A `/` or
a `..` interpolated into the path would write outside docs/.

### `scripts/progress-path.test.mjs`: `const root = temporary(t, "afk-progress-legacy-");`

Every consuming project has one, with an epic's marker sections in it. The
change moves where NEW tables go; it does not migrate, rewrite or delete.

### `scripts/progress-path.test.mjs`: `for (const file of ["prompts/implementer.md", "prompts/integrator.md", "PLANNER.md"]) {`

The code half of this coupling is one constant now. The PROSE half is not:
the same path is typed out in the two prompts a lane reads and in PLANNER's
scaffolding rules, and nothing but this test connects them to `lib.mjs`. A
prompt that names only the old shared file tells a builder the per-epic
table is fair game — which `restoreProtected` would then revert under it,
silently, exactly as #122's couplings failed.

### `scripts/progress-path.test.mjs`: `const dir = temporary(t, "afk-wave-evidence-");`

An all-failed wave never fast-forwards, so its branch is the only copy of
its progress tables — and the teardown that runs BECAUSE it failed deletes
the branch (#96). Naming only the shared file would erase every epic table
a wave produced.

### `scripts/progress-path.test.mjs`: `archiveWaveEvidence({ worktree, target });`

Archiving twice to the same target — a retried teardown — replaces rather
than nests. `cp -R dir dest` with dest present would leave
`docs/progress/progress`, which is evidence of nothing.

### `scripts/progress-path.test.mjs`: `const dir = temporary(t, "afk-wave-evidence-fail-");`

The fix for the nesting above cleared the destination BEFORE copying, which
is destructive on exactly the path this function exists for: an all-failed
wave whose branch is the only copy of its tables. A `cp` that then fails had
deleted the archive and put nothing back. Copy-to-staging-then-swap instead.

### `scripts/progress-path.test.mjs`: `chmodSync(join(worktree, "docs", "progress"), 0o000);`

Now make the copy fail: an unreadable source is the cheapest way, and it is
a real failure mode on a worktree being torn down under the archive.

### `scripts/progress-path.test.mjs`: `chmodSync(join(worktree, "docs", "progress"), 0o755);`

Restored here, not in an `after` hook: the temp-dir cleanup is registered
first and would run first, and rimraf cannot descend an unreadable dir.

### `scripts/progress-path.test.mjs`: `const repo = temporary(t, "afk-progress-merge-");`

THE BUG. Both branches flush from the same base, exactly as two concurrent
epics do, and the merge is asked for the only thing that matters: how many
paths git could not reconcile.

### `scripts/status.mjs`: `import { readFileSync } from 'node:fs';`

The DAG is not on disk; the run's graph shape is, in `.afk/state.json`, which is also the only thing that knows a lifecycle. So status reads one file.

### `scripts/status.mjs`: `const rowsOf = (state) =>`

The rows, with the lifecycle `.afk/state.json` owns folded in. Split out of the script body so the table and `gatedReleaseLines` read one list.

### `scripts/status.mjs`: `export const gatedReleaseLines = (state) => {`

The release command for every `gate: before` task that is gated AND ready.

`pending (gated)` used to be the whole message, and the verb that clears it — `afk epic <n> --task=<id>` — sits several screens down in `afk help`. The place a human learns a task is gated is the place least likely to tell them how to ungate it, and the runner holds both numbers, so nothing here is a placeholder: the epic id comes from `state.dag.epic`, a record on a run the epic command wrote and a bare id on older state.

Ready, not merely gated: a task whose dependencies have not passed would have the command refused, and a command that does not work is worse than silence.

### `scripts/status.mjs`: `export const fatalLine = (state, alive = pidAlive) => {`

The orchestrator's death, said first (#144). A fatal used to leave only the last line of `agent-auto.log`, and this command went on printing lanes as `running` with no scheduler behind them — for 2h13m on one epic. `runAuto` records `{ at, message }` in state on the way out and clears it once a restart reaches its scheduler; `orchestratorFatal` is the dashboard's rule.

### `scripts/status.mjs`: `export const routingLines = (state) => {`

(#292) One builder-routing row per task that has an assignment or a builder attempt: what it was routed to, what its latest attempt actually ran on, and why. Without it a lane quietly retried on Claude reads like a Codex lane.

(#294) The tier, the Jev answers that decided it and the Jev version follow the reason, and a run with no key says once why the router was skipped.

### `scripts/status.mjs`: `const attemptsPart = (row) => {`

An escalated or fallen-back task lists every attempt, so the model the first one ran on is not lost behind the retry's (#295).

### `scripts/status.mjs`: `export const gateRerunLines = (state, limit = 5) =>`

(#179) Each automatic gate rerun, newest last, with the reading that earned it. Without these lines a run that went red and recovered reads exactly like one that never went red, and a misread environment is invisible.

### `scripts/status.mjs`: `export const deliveryLine = (state) => {`

(#179) A refused push or failed PR step that the epic summary does not already carry: mid-run, before the epic has closed.

### `scripts/status.mjs`: `const shownStatus = (status, state) =>`

A lifecycle as this command prints it: an in-flight one under a dead orchestrator is not running.

### `scripts/status.mjs`: `for (const line of restartLines(state)) console.log(line);`

"restarted after fatal (k of N)", and why the chain stopped (#146).

### `scripts/status.mjs`: `const gateWait = gateWaitLine(process.cwd());`

(#178) A full gate parked behind another epic's on this machine. Without this an epic waiting on the gate lock reads as a hung baseline.

### `scripts/status.mjs`: `const close = epicCloseSummary(state);`

The epic's own lifecycle. Without this line an operator cannot tell an epic that is still running from one waiting on their acceptance without reading .afk/state.json by hand.

### `scripts/status.mjs`: `const awaiting = tasks.filter((task) => task.status === AWAITING_ACCEPTANCE).map((task) => task.id);`

A `gate: after` task is never dispatched to a builder; it resolves to `awaiting_acceptance` and only a human's `--accept` moves it. Name the ids and the command here too, because `epicCloseSummary` only speaks once the epic itself has parked — the tasks reach this state first.

### `scripts/status.mjs`: `for (const line of supervisorAdvice(state)) console.log(line);`

The supervisor's last live diagnosis, and the command it would run if it could. Advisory by design; this is the surface where that advice reaches someone in time to use it.

### `scripts/status.mjs`: `for (const lane of laneUntracked(process.cwd())) {`

Untracked files in a retained lane. `afk finish` blocks on these, but it is the command that DELETES them, so by the time it speaks the operator is already at the point of loss. One run's most valuable artifact — a 138-line device-acceptance checklist — survived only because a supervisor happened to mention it. Absolute paths, because the reader's next move is to open one.

### `scripts/status.mjs`: `if (isMainModule(import.meta.url)) main();`

Importing this module must run nothing: the release-command extraction has a test only because the script body no longer fires at import time.

### `scripts/status.test.mjs`: `import { execFileSync } from "node:child_process";`

The place a human learns a task is gated is `afk status`, and until now it was
the one place that would not tell them how to ungate it: `pending (gated)` and
nothing else, with the release verb several screens down in `afk help`. The
runner holds every value the command needs, so a placeholder is not an option
— these tests pin the literal `afk epic 296 --task=260`.

The third test is the one that keeps the other two honest. `scripts/status.mjs`
used to be a top-level script that read `.afk/state.json` and printed at import
time, so there was nothing to call; if the extraction ever regresses, importing
the module talks and this test says so.

### `scripts/status.test.mjs`: `assert.deepEqual(`

A gated task whose dependencies have not passed is not ready, and a command
that would be refused is worse than no command.

### `scripts/status.test.mjs`: `const status = resolve(here, "status.mjs");`

A child process, because this file has already imported the module: an
in-process re-import is served from the cache and would prove nothing.

### `scripts/status.test.mjs`: `test("afk status prints a builder routing row per task with preferred and actual model", () => {`

\#292: one routing row per task — preferred backend/model, the backend/model
the latest attempt ACTUALLY ran on (after a fallback too), and why.

### `scripts/status.test.mjs`: `assert.match(out, /#401: .* · attempts codex\/gpt-5\.6-luna \(rate_limited\), claude\/claude-opus-5-5\n/);`

\#295: an escalated task shows every attempt, not only the last one.

### `scripts/status.test.mjs`: `const statusOf = (state) => {`

\#294: the tier, the Jev answers that decided it and the Jev version per task,
"router skipped: <reason>" for a ticket that fell back, and a run with no key
says once why the router was skipped.

### `scripts/take-over.mjs`: `export const LANDED_STATUS = "landed";`

`--take-over` trusts a merge commit, not a status commit that says `passed`. A
task the closeout fixer landed has no merge commit (#20), so its status commit
says `landed` and that word is kept as passed. An older runner that reads it
rebuilds the task, as before.

### `scripts/archive.mjs`: `export const archivedLandings = ({ root, epicId, dag }) => {`

Adding a task to an epic changes its shape, and the only way to relaunch is to
archive the run. The landed task has no merge its next builder would notice, so
its status is carried over while `landedSha` is on the branch (#20). Anything
unreadable carries nothing: a rebuild is the cheaper error.
