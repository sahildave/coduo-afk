# 0002: Scheduler

Wave mode (`afk wave`, `scripts/wave*.mjs`) was removed on 2026-12-28 because the owner no longer used it; its entries went with it.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/run.mjs`: `import { spawnSync } from 'node:child_process';`

Explicit one-task entry point, including human-gated tasks. It deliberately
uses the same worktree → builder → integration pipeline as auto.mjs.

### `scripts/run.mjs`: `let dag;`

Route the file through the same DAG boundary the run itself uses. Reading it
raw was a bug: `checks` and `allowedPaths` are legally absent on a task, so
`task.allowedPaths.join(' ')` died with a TypeError on exactly the DAG shape
the `afk:` block produces. normalizeDag resolves both and refuses an
ungateable task by id, so --dry-run now predicts what the run would do.

### `scripts/scheduler.mjs`: `export const AWAITING_ACCEPTANCE = 'awaiting_acceptance';`

`awaiting_acceptance` is a TASK lifecycle, not only an epic one. A `gate: after` task is a human acceptance gate — by definition it has no automatable work — so it is never given a lane, and the state it resolves to on admission must read as neither done nor broken. Three epics recorded three different answers (`blocked`, `failed`, `passed`) for the identical ticket shape purely on builder judgment; this is the fourth and only honest one.

### `scripts/scheduler.mjs`: `export const TASK_SUCCESS = new Set(['passed', 'no-op']);`

Both outcomes satisfy a task and its dependants. `no-op` remains distinct so release reporting can say that no code change was needed and require a real `passed` task before moving a wave branch.

### `scripts/scheduler.mjs`: `export const preflightBlockers = ({`

Preflight (fix for the infra-vs-ticket breaker gap). An expired `claude` login makes every builder exit non-zero in under two seconds, which the breaker then reads as two bad tickets and halts — after poisoning good work. Catch a dead login or a missing required secret before the first builder is spawned. `checkAuth` is injected (the orchestrator runs a real probe; tests fake it), mirroring reconcileStaleState's injected `isAlive`.

The host probes (#180) ride the same call: the project's own `preflight.probes` commands, the herdr server under the herdr runtime, and the ports the epic checkout's gates bind. Each seam is optional, so a caller that injects none gets exactly the auth/env preflight it had before. Every probe reports and stops; none of them fixes or kills anything.

### `scripts/scheduler.mjs`: `checkInfisical = null,`

(#210) Returns the Infisical login line, or null when the session answers or no check runs `infisical run` (`infisicalBlocker`). Optional.

### `scripts/scheduler.mjs`: `checkTasks = tasks,`

Tasks whose checks run this run but get no lane (awaiting integration): they need Infisical, never the screen. Defaults to `tasks`.

### `scripts/scheduler.mjs`: `warnings = null,`

Optional sink for non-blocking findings from the probes above.

### `scripts/scheduler.mjs`: `const auth = checkAuth();`

`checkAuth` returns true, false (no login) or the blocker text itself.

### `scripts/scheduler.mjs`: `const configErrors = preflightConfigErrors(config);`

`afk validate` refuses a malformed block first; this is the backstop for `afk auto` run directly, so a typo'd key never reads as "no probes".

### `scripts/scheduler.mjs`: `if (ghAuthProbe) {`

Owner checks (#210): logins a gate or a lane needs that only the owner can grant. Automatic, keyed on what the config and the tickets actually use. The runner reads issues and opens PRs through gh.

### `scripts/scheduler.mjs`: `if (result.deviceInUse) warnings?.push('${DEVICE_IN_USE_LINE}${tailOf(result)}');`

A device another session holds says nothing about the grant, and that session may be a parallel epic's live lane: warn, never block (#214).

### `scripts/scheduler.mjs`: `export const gateCommands = (config, tasks = []) => {`

Every gate command the config and the tasks name: any `*Checks` list in the config (defaultChecks, baselineChecks, ...) plus each task's resolved checks.

### `scripts/scheduler.mjs`: `const UI_TICKET_RE = /agent-device|XCUITest|xcodebuild\s+test/;`

A task drives the screen when its ticket names the tools that do it.

### `scripts/scheduler.mjs`: `const NPM_INSTALL_RE = /\bnpm\s+(?:install|i|add)\b([^\n';&|]*)/g;`

Warnings, never blockers: the Keychain prompt a UI lane's dev app may raise. `npm install foo @scope/bar` / `npm i -D foo` in a ticket body: the packages it names. Flags are skipped; a version suffix (`foo@2`) is stripped.

### `scripts/scheduler.mjs`: `export const missingPackageWarnings = ({ tasks = [], packageJson = null } = {}) => {`

Packages a ticket says to install that the base's package.json lacks.

### `scripts/scheduler.mjs`: `export const PREFLIGHT_KEYS = ['probes', 'ports', 'macAutomation'];`

The keys `preflight:` accepts. Closed, like every other block: an unknown key is a typo, and a typo'd `probe:` would otherwise run no probe at all.

### `scripts/scheduler.mjs`: `export const preflightConfigErrors = (config) => {`

Every way `config.preflight` is malformed, as refusal lines; [] when fine or absent.

### `scripts/scheduler.mjs`: `const TAIL_LINES = 10;`

The last lines of a probe's output, indented under its blocker line. Bounded so a probe that dumps a build log cannot bury the label above it.

### `scripts/scheduler.mjs`: `const portBlockers = ({ command, root, runCommand, portHolders }) => {`

The port probe. The project's command is given the checkout path as its last argument — Harbour derives its ports from a hash of the path, so a fixed list would be wrong — and prints the ports, separated by whitespace or commas. Fail direction: CLOSED. A command that fails or prints something that is not a port blocks the run, because a port probe that silently checked nothing is the 85-minute collision this exists to stop. `portHolders(port)` returns the listeners on that port as `[{ pid, command }]`, or a string when it could not tell.

### `scripts/scheduler.mjs`: `export const INFRA_FAILURE_MS = 2000;`

A bad ticket usually fails once, after real work; an auth/env fault fails EVERY task, near-instantly and uniformly. A cluster of sub-second failures across unrelated tasks is the environment, not the tickets — surface it as suspected-infra instead of marking good tickets failed. Two seconds matches the observed expired-login signature.

### `scripts/scheduler.mjs`: `&& failures.every((failure) =>`

Near-instant is the SIGNATURE, not the definition: the thing being detected is "no real work happened". A lane that burned 114 seconds against a fixed runtime deadline and spent nothing is the same fault running slower, and without this clause the breaker halts it under the "N tasks failed in a row" label — blaming the tickets, which is exactly what the classifier exists to stop.

### `scripts/scheduler.mjs`: `export const neverReachedApi = (verification) => {`

The slow sibling of `looksLikeInfra`, for one lane rather than a cluster: a builder that exits clean having spent NOTHING never reached the API, so "produced no source change" is a fact about the harness, not about the ticket. Two lanes died this way at 114,456ms and 114,711ms — a quarter-second apart on a 900s timeout, which is a fixed internal deadline, not two coincidences.

Only the herdr runtime reports `tokens` today, so ABSENT must read as "no evidence" and leave the lane blocked. Otherwise every direct-runtime lane that correctly refused an unautomatable ticket would be relabelled infra.

Zero tokens means "never reached the API" ONLY when `producedFiles` is also empty. Epic 50 on gitproj-demo falsified the tokens-only version: lanes 45 and 46 both recorded all-zero counters (`{"input":0,"output":0,"cacheRead":0}`) yet had written `src/cli.js` and `src/format.js` respectively — a metering gap, not an infra death, and files on disk are proof the API was reached whatever the counters say. A genuine infra death still shows both: zero tokens AND no produced files, as with the two lanes that died at 114,456ms and 114,711ms against the 900s deadline.

### `scripts/scheduler.mjs`: `if (!counts.length) return false;`

An EMPTY bag is absent-shaped, not zero-shaped: it says the runtime reported no counters, which is the same silence as no `tokens` key at all. Only counters that exist and are all zero are evidence.

### `scripts/scheduler.mjs`: `export const timedOutWithWork = (verification) => {`

The runtime kills a builder at `agent.timeoutMs` and records `timedOut: true`. A kill AFTER real work — tokens spent or files written — is a lane that ran out of clock, not one that got the ticket wrong, and it must read differently from a plain failure so the operator raises the deadline instead of going to the ticket (#73). Deliberately the inverse condition from `neverReachedApi`'s no-work test: a hung lane that spent nothing is NOT a productive timeout.

### `scripts/scheduler.mjs`: `export const clearTaskRuntime = (state, id) => {`

Clear what a task's runtime carries over from its last lifecycle: attempt counters, the retry clock, its integration-queue slot, its worker entry and any `gate: after` acceptance. Mutates `state`; the caller sets the lifecycle. `afk reset` and `afk salvage` both hand a task back through here.

### `scripts/scheduler.mjs`: `releaseLane(state.activeWorkers?.[id]?.laneFile);`

A worker entry outlives the lifecycle it belonged to, and `maxParallel` is measured against this map — so a reset that leaves it consumes a slot with a ghost. Two orphaned lanes with null pids filled both slots of a `max_parallel: 2` epic: `afk status` showed six pending tasks, the restart admitted nobody, and the only escape was deleting the state file. Its machine lane file goes with it, or other runners count the ghost too.

### `scripts/scheduler.mjs`: `delete state.tasks[id].laneDefect;`

(#215) A lane red held for a retry belongs to the attempts just cleared.

### `scripts/scheduler.mjs`: `delete state.epicClose?.acceptances?.[id];`

A `gate: after` acceptance is a RECORD, not an act, so it does not die with the lifecycle. `acceptedGateIds` already stops counting it once the task leaves `passed`, but the record left behind makes the re-acceptance a no-op (`recordGateAcceptance` returns `already`) that never writes `passed` — so the task sits in `awaiting_acceptance` and the epic can never close on it.

### `scripts/scheduler.mjs`: `export { lifecycleOf };`

The "no state entry means pending" rule has one home, in lib.mjs. Re-exported so scheduler callers keep importing lifecycle questions from the scheduler.

### `scripts/scheduler.mjs`: `export const BLOCKING_LIFECYCLE = new Set(['failed', 'integration_failed', 'blocked']);`

A dependency in one of these will never pass on its own, so anything behind it cannot start. This is the ONLY definition of what blocks a task.

### `scripts/scheduler.mjs`: `export const deriveBlocked = (dag, state) => {`

Make `blocked` agree with the dependency graph, in both directions.

`blocked` is a FUNCTION of dependency lifecycle, so it is re-derived every scheduler turn rather than written once and trusted. The bug that forced this: #40 was marked `{"lifecycle":"blocked","blockedBy":"35"}`, #35 later merged and went `passed`, nothing re-read the edge, and the run logged "no active, queued, or automatically runnable tasks remain" and closed the epic incomplete. Nothing errored, and `afk status` showed a blocked task that was indistinguishable from a correctly blocked one. A stored edge that outlives its cause is a silent halt.

Mutates `state` in place and returns what moved, so the caller can log and commit the transitions it actually caused.

@returns {{id: string, lifecycle: string, blocker: string|null}[]}

### `scripts/scheduler.mjs`: `for (let changed = true; changed;) {`

Blocking is transitive: marking A blocked can block B behind it. Loop until the graph stops moving rather than assuming a topological order.

### `scripts/scheduler.mjs`: `if (runtime.lifecycle === 'blocked' && !runtime.blockedBy) continue;`

`blocked` is overloaded: this function owns the dependency-edge kind, which always carries `blockedBy`, and must not touch the other kind — a builder that produced no source change is `blocked` on its own merits and re-deriving it into `pending` would put it straight back in a lane.

### `scripts/scheduler.mjs`: `runtime.lifecycle = 'pending';`

The cause is gone. Back to pending, where the scheduler can see it.

### `scripts/scheduler.mjs`: `export const laneTasks = (dag, state = {}, explicitTaskId = null) => (dag?.tasks ?? []).filter((task) => {`

The tasks that can get a lane this run: what the owner checks key on, so a `--accept`, a `--task=` relaunch or a closeout on an epic whose UI ticket already passed probes nothing for it (#214). Dependencies are not required passed: they can pass during the run. Mirrors `runnableTasks` otherwise.

### `scripts/scheduler.mjs`: `if (lifecycle === 'blocked') return Boolean(state.tasks?.[task.id]?.blockedBy);`

A dependency-blocked task (`blockedBy` set) is re-derived to pending by `deriveBlocked` mid-run, after preflight, so it may still get a lane.

### `scripts/scheduler.mjs`: `export const checkTasks = (dag, state = {}, explicitTaskId = null) => [`

The tasks whose `checks` run this run: every lane task, plus those already built and waiting to merge, whose checks integrate.mjs runs after the merge.

### `scripts/scheduler.mjs`: `if (task.gateAfter) return false;`

A `gate: after` task is human work. It gets no lane, no worktree and no builder — not even under an explicit `--task=`, because there is nothing an agent could do with it that would be true. `resolveGateAfterTasks` moves it to `awaiting_acceptance` instead, and `--accept=` is its only exit.

### `scripts/scheduler.mjs`: `if (lifecycle !== 'pending' && lifecycle !== 'infra_failed') return false;`

`infra_failed` is not the ticket's fault — the breaker paused it on a suspected environmental fault. A fresh run (past the auth/env preflight) rebuilds it like a pending task.

### `scripts/scheduler.mjs`: `export const freeBuilderSlots = (config, state) => Math.max(0,`

Slots come from the stack config (.afk-setup/config.yaml), the ready set from the spec (the DAG) — the two sources stay apart all the way down.

### `scripts/scheduler.mjs`: `export const repoWideScope = (task) => {`

Is this task's scope repo-wide — and therefore no constraint at all?

docs/wave-mode.md §6. This is the load-bearing half of the owns filter, not a nicety. `epicToDag` hardcodes `allowedPaths: ["**"]` for every task on the GitHub path (`epic.mjs:127`), and `**` overlaps everything, so without the opt-out the filter would serialize every existing epic to a single lane — a silent, catastrophic regression on the path that runs weekly.

Fail direction: **open**. An entry the scheduler cannot resolve to a directory — `**`, or a pattern globbed at its very first segment — reads as repo-wide and takes no constraint, which is exactly today's behaviour. The cost of failing open is a merge conflict the runner already knows how to handle; the cost of failing closed is a one-wide epic nobody would connect to this change. An absent or empty `allowedPaths` is repo-wide for the same reason `normalizeDag` defaults it to `['**']` (auto.mjs:167).

### `scripts/scheduler.mjs`: `const activeClaims = (dag, state) => Object.keys(state.activeWorkers ?? {})`

The paths the running lanes hold. A repo-wide lane claims NOTHING here: its scope says "unconstrained", and reading it as "owns the repo" would block every sibling — the same regression `repoWideScope` exists to prevent, just arriving from the other side. Each claim carries its owner, so a deferral can name the lane it lost to rather than the path alone: "205 is deferred" with no second id sends an operator reading a 3am log to grep three files to find out what it lost to.

### `scripts/scheduler.mjs`: `const scopeConflict = (task, claimed) => {`

The first claim this task collides with, or null. First rather than all: the operator needs one name to look at, and a task overlapping a lane on six paths has one problem, not six.

### `scripts/scheduler.mjs`: `export const planBuilderBatch = (dag, config, state, now = Date.now(), explicitTaskId = null, machineSlots = Infinity) => {`

This tick's batch: `picked`, the tasks that may start — capped by free builder slots, and filtered so no task starts whose `owns` overlaps an active lane's or an earlier pick in the same batch (docs/wave-mode.md §6) — and `deferred`, the ones that filter excluded, each naming the path it lost and the lane it lost to. `nextBuilderTasks` is `picked` alone, which is what the scheduler wants; `auto.mjs` takes the whole batch, because an idle lane with no stated reason reads as a broken runner.

An excluded task is DEFERRED — not failed, not marked, not retried. It is still `pending`, still runnable, and the next tick reconsiders it against whatever is running then. Nothing is written to state, which is what keeps this function pure and the exclusion free of consequences.

`explicitTaskId` bypasses the filter, as it already bypasses `humanGated`: an operator who named one task is present, and silently starting nothing would read as the runner being broken.

### `scripts/scheduler.mjs`: `export const deferralAnnouncements = (deferred, announced = new Map()) => {`

One log line per deferral, and only when the deferral is NEW. The scheduler ticks constantly; a line every tick is a log nobody reads, and the operator's question — "why is that lane idle?" — is answered once.

Pure, and the memo is a value in and a value out rather than a mutated Map, so the debounce is testable without a running scheduler. A task that stops being deferred drops out of the memo and speaks again if it comes back: deferred → started → deferred against a different lane is a new fact.

### `scripts/scheduler.mjs`: `export const shouldRetryBuilder = (attempt, budget) => attempt <= budget;`

Has this builder any retry budget left? `attempt` is the number of attempts ALREADY made (auto.mjs increments `builderAttempt` before spawning), and `budget` is `agent.maxBuilderRetries` — retries AFTER the first attempt. So a budget of 1 lets attempt 1 retry and stops attempt 2, and a budget of 0 never retries.

A seam, not a refactor: the decision lived inside `runAuto`'s closure with no harness able to reach it, so the config knob it reads shipped verified only by reading. Here it is a pure function like every other scheduling decision.

### `scripts/scheduler.mjs`: `export const reconcileWithDag = (state, dag) => {`

Fold the DAG's task list into runtime state.

`.afk/state.json` is the sole owner of lifecycle, and a DAG task carries no status, so this is now pure set reconciliation rather than a merge of two opinions:

- a task in the DAG with no state entry has NEVER run — seed it as pending; - a state entry with no task in the DAG is an orphan — report it, keep it (an id dropped from the epic mid-run is a fact a human wants to see, not state to silently delete).

The old adoption branch, where a manifest calling a task `passed` overrode runtime state, is gone with the manifest that carried it. Nothing can now disagree with state about lifecycle, so there is nothing to adopt — see AGENTS.md failure mode 3.

### `scripts/scheduler.mjs`: `export const EPIC_LIFECYCLE = new Set(['open', 'awaiting_acceptance', 'closed']);`

--------------------------------------------------------------------------- The epic's lifecycle (docs/epic-schema.md failure mode 5) ---------------------------------------------------------------------------

Until now the runner had no concept of an epic ending: the loop drained and the process exited. `gate: after` needs one, because it means "the task may run, but the epic cannot close until a human accepts" — a statement about the EPIC, not about the task. The task itself runs, integrates and passes exactly like any other; what the gate holds back is the close.

Mechanically, next to `gate: before`:

gate: before  →  task.humanGated  →  `runnableTasks` skips it, so nothing schedules it until a human runs `afk run --task=<id>`. The release is an ACT (a run) and is not recorded: the task simply leaves `pending`, which is what a restart sees. gate: after   →  task.gateAfter   →  scheduling is untouched. The release is a RECORD in `.afk/state.json` (`epicClose.acceptances[<id>]`), so a restart three hours later reads the acceptance instead of asking again.

Epic lifecycle, and what each writes:

open                 the default; nothing beyond the record itself awaiting_acceptance  every task passed, >=1 `gate: after` unaccepted. Writes `lifecycle`, `enteredAt` and the outstanding ids. Not terminal: the run exits 0 and the next run (or `--accept`) resumes from here. closed               terminal. Writes `outcome`, `closedAt`, `reason` and the closeout artifacts.

Terminal outcomes:

completed                every task passed, every gate accepted, and the verifier was clean, unavailable or inconclusive. completed_with_findings  the same, but the verifier recommended `must-fix` or `criteria-unmet`. The epic still closes — the human's acceptance is the gate, not the verifier's opinion — and the closeout leads with the findings. incomplete               the scheduler drained with at least one task in `failed`, `integration_failed` or `blocked`. No verifier runs: there is little point reviewing an epic against criteria it never delivered.

A halted run (circuit breaker, auth death) is NOT an epic outcome. It ends a RUN, not an epic: the tasks it never reached are still pending, so the epic stays `open` and a rerun continues it. Same for an unreleased `gate: before` and for `infra_failed`.

### `scripts/scheduler.mjs`: `const TERMINAL_FAILURE = new Set(['failed', 'integration_failed', 'blocked']);`

A task in one of these has stopped and will not restart on its own.

### `scripts/scheduler.mjs`: `const IN_FLIGHT = new Set(['running', 'ready_to_integrate', 'integrating']);`

A task in one of these is in flight; the epic cannot be judged yet.

### `scripts/scheduler.mjs`: `export const supervisorRecord = (decision, commands = [], { at = new Date().toISOString(), taskLifecycle = null, runLifecycles = null } = {}) => {`

--- the supervisor's last diagnosis, on the surface a human types ----------- The supervisor is advisory by design and that is right. What was wrong is where its advice landed: one line in `.afk/agent-auto.log`, a file nobody opens while a run is going. Two epics turned on a call it got mechanically right — the fast-forward cause, the exact `afk reset`, and why the retry would work this time — and in both the human found it hours later, or not at all. So the last decision worth acting on rides `.afk/state.json` and is rendered by `afk status`.

Recorded, not executed. Giving the supervisor the loop is the one thing docs/epic-schema.md says that role does not own, and a `reset` run behind a human's back destroys the lane they were about to read.

Here rather than in supervisor.mjs for the same reason `epicCloseSummary` is here: this is state shape and its rendering, and `afk status` must not import the agent-invocation stack to print two lines.

### `scripts/scheduler.mjs`: `export const supervisorRecord = (decision, commands = [], { at = new Date().toISOString(), taskLifecycle = null, runLifecycles = null } = {}) => {`

The last supervisor decision an operator would want to act on, or null.

`leave` with nothing proposed is the supervisor saying the run is fine — recording that would push the last real diagnosis out of view, which is the failure this exists to fix rather than a smaller version of it.

`taskLifecycle` is the lane's lifecycle AT DIAGNOSIS TIME, and it is what makes the advice expire: any move off it means the run has answered the supervisor, whether by the reset it proposed (which lands on `pending`, not on any "resolved" state), a retry that passed, or a human. Enumerating the states that count as resolved was the first attempt and it was wrong twice over — it named a lifecycle that does not exist, and missed the one the advice's own remedy produces.

### `scripts/scheduler.mjs`: `...(runLifecycles ? { runLifecycles } : {}),`

(#179) Every task's lifecycle at diagnosis time, for a record about no one task (the end of an epic). Any move expires it, the same rule as `taskLifecycle`.

### `scripts/scheduler.mjs`: `export const supervisorAdvice = (state) => {`

`afk status`'s supervisor block, as lines. Empty when there is nothing live.

### `scripts/scheduler.mjs`: `if (record.taskId && state?.tasks?.[record.taskId]?.lifecycle !== record.taskLifecycle) return [];`

A note that outlives its cause teaches an operator to skim the whole block.

### `scripts/scheduler.mjs`: `if (record.runLifecycles && Object.entries(record.runLifecycles)`

An end-of-epic note that names a failure later fixed is the same lie at run scale: #489's still said "flaky email test" after that task passed.

### `scripts/scheduler.mjs`: `export const deliveryFailureWords = ({ step }) =>`

(#179) A failed PR delivery step in words: only a push is refused; `error` is a step that threw.

### `scripts/scheduler.mjs`: `export const epicCloseSummary = (state, dag = state?.dag ?? null) => {`

The epic's lifecycle in the two lines an operator needs, or null when there is no epic to speak of.

Written here rather than in `scripts/status.mjs` because the dashboard needs the same answer, and a second rendering of a lifecycle is how the CLI and the web view start disagreeing about whether a run is finished.

`awaiting_acceptance` names the outstanding ids, because that state is the one the operator can personally clear and the ids are the command they have to type (`--accept=`).

@param {object} state parsed .afk/state.json @param {object|null} dag the run's DAG, when the caller has one @returns {{lifecycle: string, outcome: string|null, summary: string}|null}

### `scripts/scheduler.mjs`: `const delivery = state?.prDelivery?.status === 'failed' ? state.prDelivery : null;`

(#179) A closed epic whose branch never reached the remote is not finished: its own state, with the refusing step's words.

### `scripts/scheduler.mjs`: `export const ensureEpicClose = (state) => (state.epicClose ??= epicCloseRecord());`

The record, created in place on a state file written before it existed.

### `scripts/scheduler.mjs`: `export const acceptedGateIds = (dag, state) =>`

The gates a human has actually released.

Every acceptance is re-derived from the DAG and re-checked here rather than trusted as written, so a state file that acquired one by any route other than `recordGateAcceptance` grants nothing:

- the task must still be in the DAG and still carry `gate: after`; - the record must carry `by: "human"` and an `at` timestamp; - the task must be `passed`. A gate cannot be accepted before the work it gates has been built, integrated and post-merge verified.

This is the second of the two checks that stop a gated task self-completing. The first is that no code path fed by an agent ever writes an acceptance — see `recordGateAcceptance`.

### `scripts/scheduler.mjs`: `return Boolean(record)`

`passed` only: `recordGateAcceptance` moves the task there as it writes the record, so an accepted gate is never left in `awaiting_acceptance` and a reset back out of `passed` still voids the acceptance.

### `scripts/scheduler.mjs`: `export const acceptedBy = (record, state, id) =>`

Who may have accepted a gate: a human, or the delegate (#188) — and the delegate only for a gate a human delegated at launch, so a record that says `by: "delegate"` over a gate with no delegation in state grants nothing.

### `scripts/scheduler.mjs`: `export const outstandingGates = (dag, state) => {`

`gate: after` tasks with no valid acceptance, in DAG order.

### `scripts/scheduler.mjs`: `export const resolveGateAfterTasks = (dag, state) => {`

Move every admissible `gate: after` task to `awaiting_acceptance`. Mutates.

"Admissible" is the same test the scheduler applies to any other leaf — every dependency passed — so the gate surfaces at exactly the moment the work it gates is on the branch. What differs is what admission MEANS: for a gate it is not a lane, it is the run handing the ticket to a person.

@returns {string[]} the ids that moved

### `scripts/scheduler.mjs`: `export const recordGateAcceptance = (state, { dag, id, at = new Date().toISOString(), note = null, by = 'human', detail = null }) => {`

Record a human's acceptance of a `gate: after` task.

The ONLY writer of `epicClose.acceptances`. It is called from one place — the `--accept=` CLI path, which a human invokes — and from no path that consumes an agent's output. A builder's `verification.json`, a merger's result and an agent's transcript have no field that reaches this function, so a lane cannot accept its own gate by producing the right artifact. Refusing a gate that has not passed additionally means acceptance cannot be granted ahead of the work.

@returns {{ok: boolean, already?: boolean, reason?: string}}

### `scripts/scheduler.mjs`: `if (lifecycle !== 'passed' && lifecycle !== AWAITING_ACCEPTANCE) {`

`awaiting_acceptance` is the state a gate that was never dispatched sits in; `passed` covers a gate recorded before gates stopped being dispatched, and a re-accept. Everything else — pending, running, failed — still refuses.

### `scripts/scheduler.mjs`: `if (by === 'delegate' && !state.delegations?.[taskId]) {`

The delegate (#188) accepts only a gate a human delegated at launch; its `detail` is the condition, the guardrails and the review they read.

### `scripts/scheduler.mjs`: `const runtime = (state.tasks ??= {})[taskId] ??= {};`

The human's acceptance IS the gate's verdict, and it is the only thing that can produce one. Recording it here keeps `awaiting_acceptance` meaning "still waiting" everywhere it is rendered.

### `scripts/scheduler.mjs`: `export const epicOutcome = (dag, state) => {`

What the epic is, given the DAG and the runtime state. Pure.

Called when the scheduler has drained; the `in_progress` results exist so a caller that asks early gets an honest "not yet" rather than a wrong verdict.

@returns {{status: string, reason: string, failed: string[], pending: string[], awaiting: string[]}}

### `scripts/scheduler.mjs`: `const pending = tasks`

`awaiting_acceptance` is not pending — nothing will ever run it — and not a failure. It is the epic's own `awaiting_acceptance` branch below, reached through `outstandingGates`, so it is excluded from both buckets here.

### `scripts/scheduler.mjs`: `const gated = gateAfterTasks(dag).length > 0;`

Gates are claimed only when the epic had some: `awaiting` is empty here, so any `gate: after` task on the DAG was accepted.

### `scripts/scheduler.mjs`: `export const laneVerified = (verification) =>`

Is a lane's recorded verification one the restart path may integrate on?

Read off the task branch's note (`readLaneVerification`) when `afk auto` starts and finds a committed lane it has no `ready_to_integrate` for — an orchestrator that died between the lane's commit and its state save, or a plain restart. Null (no note, or one that does not parse) is NOT verified: the branch is saved as a recovery patch and the next builder continues from it (#26), so it passes the lane checks again; never merged on trust.

### `scripts/scheduler.mjs`: `(verification.agentExitCode === 0 || Boolean(verification.salvage)) &&`

`afk salvage` re-ran the checks on a commit no agent built, so it has no exit code to report; its `salvage` record stands in for one.

### `scripts/scheduler.mjs`: `!verification.checksInvalidated?.length &&`

A lane whose build manifest was reverted ran its checks against a tree that manifest no longer describes, so its green covers nothing. The branch is kept as a recovery patch rather than integrated.

