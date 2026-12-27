# 0002: Scheduler, waves and the wave loader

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

### `scripts/wave-driver.mjs`: `const allPassed = (gate) => (gate.rerun?.passed`

scripts/wave-driver.mjs — the wave driver's DECISIONS, with no effects.

`docs/wave-mode.md` §4 is a loop of five judgments wrapped in git commands:
which tasks are runnable, how many of them fit in one wave, whether the wave
may be fast-forwarded onto the base branch, whether the remaining graph is
still worth the night, and what the morning reads. Every one of them is a
function of data here, and `scripts/wave.mjs` is the thin edge that fetches
the data and applies the result. `scripts/scheduler.mjs` is the house pattern
and the reason: the runner's hardest bugs were all in judgment, and a
judgment that needs a repo, a git history and an overnight agent run to
exercise gets exercised once, at 3am, by nobody.

The wave log (`tasks/.wave-log.json`, §3) is the only input that crosses a
wave boundary, because `.afk/` is archived wholesale at each one. Everything
below reads it and nothing below writes it.

### `scripts/wave-driver.mjs`: `const allPassed = (gate) => (gate.rerun?.passed`

(#77) A green that took one rerun is not "all exited 0" on the first try.

### `scripts/wave-driver.mjs`: `export const renderCloseoutGateLine = (gate) => {`

One sentence, rendered by both the orchestrator log (auto.mjs imports it from
here) and the digest below. `fixerStateRecord`'s comment is the reason it is
one function: every surface that phrased the fixer's numbers locally has
drifted from the others at least once.

It lives HERE and not in fixer.mjs so the arrow points the right way. This
module is the judgment layer and imports nothing on purpose (see the head of
this file); an import of fixer.mjs would drag lib, roles, verifier and
worktree behind it, and the reason these judgments are testable at all is
that exercising one needs no repo, no git history and no overnight run.

### `scripts/wave-driver.mjs`: `` return `closeout fix gated: **n/a** — the fix pass committed nothing, so it added nothing after the gates; the tip is ${at}.`; ``

Only what is known: the pass added nothing. NOT "the tip is the commit the
gates ran over" — true of a wave, and a claim about a commit this pass
never saw the moment anything else has touched the branch since.

### `scripts/wave-driver.mjs`: `const tipOnly = Boolean(gate.fixSha && gate.fixSha === gate.headBefore);`

Run over a tip the fix pass never moved: `integrationChecks` is lighter
than the full chain, so this was the epic's only full gate after the baseline.

### `scripts/wave-driver.mjs`: `if (gate.timedOut) {`

A BOUND FIRING IS NOT A RED CHECK, and saying so is the whole of ccae24b:
"it FAILED — exited non-zero" over a `baselineTimeoutMs` kill sends a
human looking for a broken assertion that does not exist. What a timeout
proves is that the tip is UNVERIFIED, not that it is broken — so the
sentence says which, and the status stays `failed` because a check that
did not pass is not a pass.

### `scripts/wave-driver.mjs`: `export const WAVE_CAP = 12;`

§4: "wave = frontier, capped at WAVE_CAP (default 12)".

### `scripts/wave-driver.mjs`: `export const ATTEMPT_BUDGET = 3;`

One first attempt plus §5's two grounded retries. Named as a BUDGET rather
than a retry count because that is the question asked of it — "has this task
spent everything it is going to get?" — and because `attempts` in the log
counts attempts, not retries. The driver sets `agent.maxBuilderRetries: 2`,
so a task that fails a whole wave has spent all three.

### `scripts/wave-driver.mjs`: `export const ORPHAN_HALT_RATIO = 0.25;`

§4: "if dead tasks orphan more than 25% of the remaining graph, halt".

### `scripts/wave-driver.mjs`: `` export const waveId = (index) => `wave-${String(index).padStart(2, "0")}`; ``

`wave-01`, `wave-02`, … Zero-padded so the digests sort.

### `scripts/wave-driver.mjs`: `export const emptyWaveLog = (base) => ({ version: 1, base, waves: [], planReview: null });`

`planReview` is null until the run's one review passes (§4). It is top-level
rather than a field on a wave record because the thing reviewed is the whole
frozen graph — a property of the run, not of any wave — and because a run
that resumes must be able to answer "has this decomposition been reviewed?"
without picking a wave to ask. A log written before the field existed reads
as null and is reviewed once, which is the safe direction.

### `scripts/wave-driver.mjs`: `export const taskLedger = (log) => {`

Fold every recorded wave into one verdict per task.

`attempts` ACCUMULATE across waves and the outcome is the last one recorded.
The accumulation is the whole reason this file is git-tracked (§3): without
it a task that burned three attempts in wave 3 gets three fresh ones in
wave 4, and "two grounded retries" silently becomes unlimited — the failure
this schema exists to prevent.

@param {object} log a wave log, or anything log-shaped enough to have `waves`
@returns {Record<string, {outcome: string, attempts: number}>}

### `scripts/wave-driver.mjs`: `export const isTerminal = (ledger, id) =>`

`no-op` is a satisfied task, but it is not a passing code change. Keeping the
distinction lets the release gate require at least one real pass while
allowing a supervisor-confirmed no-op to finish alongside it.

### `scripts/wave-driver.mjs`: `export const isDead = (ledger, id, budget = ATTEMPT_BUDGET) => {`

A task that will never run again: it did not pass and it has no attempts left.

Deliberately NOT "outcome === 'failed'". A wave that crashed before its
scheduler finished leaves tasks recorded `failed` with attempts still on the
clock, and those are re-runnable — that is what makes `afk wave run`
idempotent after a 3am crash rather than a machine for burning the remaining
graph. Only the budget decides death.

### `scripts/wave-driver.mjs`: `export const unreachableTasks = (dag, dead) => {`

Tasks that can no longer be reached: something they transitively depend on is
dead. §4 — "its dependents never become runnable".

The dead tasks themselves are NOT in the result. They are dead, which is a
different fact with a different cause, and conflating the two double-counts
them in the halt arithmetic below.

### `scripts/wave-driver.mjs`: `for (let changed = true; changed; ) {`

Blocking is transitive, so loop until the set stops growing rather than
assuming the DAG arrives topologically sorted — `scheduler.mjs`'s
`deriveBlocked` learned this the same way.

### `scripts/wave-driver.mjs`: `export const waveFrontier = ({ dag, ledger, budget = ATTEMPT_BUDGET, cap = WAVE_CAP }) => {`

The next wave's task ids: everything runnable, capped.

Runnable is exactly the scheduler's definition, read off the log instead of
`.afk/state.json`: not satisfied, not dead, and every `dependsOn` satisfied.
A task filed under `tasks-done/` is satisfied from the loader's filesystem
bit even when its ledger record is stale. Note
what follows from it — a wave's tasks can never depend on each other, because
a dependent's edge is only satisfied once its dependency has PASSED, which
happens in an earlier wave. That is why the fast-forward gate below can treat
the wave's tasks as independent.

The cap slices in DAG order, which is the loader's filename order: stable
across runs, so a resumed wave picks the same tasks as the one it replaces.

### `scripts/wave-driver.mjs`: `export const haltDecision = ({ dag, ledger, budget = ATTEMPT_BUDGET, ratio = ORPHAN_HALT_RATIO }) => {`

Whether the night is still worth running (§4).

"Draining the night on 8% of a graph produces the same morning as stopping at
1am, and costs six hours." The denominator is the work still outstanding —
every task that has not been satisfied — and the numerator is the part of it that is
unreachable rather than merely unfinished. Dead tasks are excluded from the
numerator (see `unreachableTasks`) but stay in the denominator: they are
still work the morning has to deal with.

Strictly greater than the ratio, per §4's "more than 25%".

### `scripts/wave-driver.mjs`: `const describeDivergence = (divergence) => {`

The ancestor refusal as a DIAGNOSIS rather than a verdict.

"the base is not an ancestor of the wave branch" names neither ref and
neither sha, and the operator's next move depends entirely on both. quillnote
wave-31 was refused correctly and the account of why — the branch was reused
from an attempt that died at the baseline, so its base predated two repair
commits — had to be reconstructed by hand from the ledger afterwards (#74).
Short shas because this is read, not pasted; the digest carries the full one.

### `scripts/wave-driver.mjs`: `export const waveHasMergedWork = (recorded) =>`

Does this wave's recorded run have lane merges sitting on its branch?

`passed` is the only outcome that puts a commit on the wave branch — a
`no-op` is a supervisor's ruling recorded in the log, and everything else
failed — so this is the question "would re-cutting `wave-NN` destroy
anything?" asked of the only record that crosses a wave boundary (§3).

### `scripts/wave-driver.mjs`: `export const waveBranchDecision = ({ id, branchSha, baseSha, hasRecord, hasMergedWork, branchAheadOfBase, branchWorkAheadOfBase = true, baseIsAncestor }) => {`

What a cut does about a `wave-NN` branch that already exists.

`-B` is deliberately not used and never was: an existing wave branch can
carry a replayed wave's earlier lane merges, and resetting it would discard
them. That reasoning is right and stays — but it never covered the branch
left behind by an attempt that died BEFORE any lane ran. On quillnote
wave-31's baseline died on a timed-out package fetch, two repair commits
landed on `main`, the wave was relaunched, and the cut silently ADOPTED the
branch at its original base. Three tasks then passed onto a base predating
the repairs, and the runner rightly refused to move the ref: a wave that was
entirely green and could not be landed at all (#74).

The record says which case this is, and `waveHasMergedWork` is the question.
Nothing recorded as passed means nothing on the branch to protect.

ABSENCE OF A RECORD IS NOT EVIDENCE OF NO WORK, which is why `hasRecord` is
threaded in rather than inferred from a falsy `hasMergedWork`. Wiping wave
state while deliberately KEEPING the `wave-NN` and `afk/task-*` branches is
this project's own salvage procedure — finished builds are re-integrated
instead of rebuilt — so reading a missing record as "nothing passed" deletes
exactly what the salvage was preserving. A human's own branch that happens to
be named `wave-07` reads the same way. Three cases, not two.

When there is no record, the branch itself is asked instead:
`branchAheadOfBase` is git's own answer to "does this carry a commit the base
branch does not?". A driver killed between the cut and the record leaves a
`wave-NN` sitting at the base with nothing on it, which is the ordinary
crash-resume and must not halt the night.

"AHEAD OF THE BASE" IS NOT THE SAME QUESTION AS "CARRIES SOMEBODY'S WORK",
and treating them as one refused every real crash-resume there is.
`flushStatuses` in auto.mjs commits the epic's progress table and the ledger (and,
before #106, `.afk-runs/<id>/integration-verification.json`) with
`--no-verify` from the FAILURE paths as well as the passing one, so a driver killed after any lane
failed leaves a wave branch ahead of its base by pure runner bookkeeping and
no record. Refusing there ends the night and tells the human to
`git branch -D` the only copy of that night's evidence — while the pre-#74
behaviour, reusing the branch and its worktree and resuming from
`.afk/state.json`, was the PRIMARY resume path. So the branch is asked the
narrower question too: `branchWorkAheadOfBase`, whose paths are
`isStatusFlushPath`'s in lib.mjs — the same distinction `markStaleEvidence`
in verifier.mjs already draws for the same reason.

FAIL DIRECTION: recreate only where something PROVES there is nothing to lose
— the record saying no task passed, or git saying the branch carries no
commit but the runner's own. Refuse wherever there might be. Halting an
unattended run over a branch known to carry nothing a reviewer read wastes a
night for no gain; discarding lane merges nobody can reconstruct is worse
than a refusal a human reads in the morning. `branchWorkAheadOfBase`
therefore DEFAULTS TO TRUE: a caller that cannot answer it, or has not been
taught to, gets the refusal rather than the deletion.

@param {object} args
@param {string|null} args.branchSha `refs/heads/wave-NN`, or null if absent
@param {string} args.baseSha the sha this wave is to be cut from
@param {boolean} args.hasRecord whether the wave log holds a record for `id`
@param {boolean} args.hasMergedWork `waveHasMergedWork` of this wave's record
@param {boolean} args.branchAheadOfBase `rev-list --count <base>..<branchSha>` is
  non-zero — consulted only when there is no record to consult
@param {boolean} [args.branchWorkAheadOfBase] whether any of those commits touched
  a path that is not runner bookkeeping — likewise only consulted with no record
@param {boolean} args.baseIsAncestor `merge-base --is-ancestor baseSha branchSha`
@returns {{action: 'cut'|'reuse'|'recreate'|'refuse', reason: string}}

### `scripts/wave-driver.mjs`: `export const fastForwardDecision = ({ waveTasks, ledger, isAncestor, budget = ATTEMPT_BUDGET, divergence = null }) => {`

May this wave's branch be moved onto the base branch?

THE ANCESTOR ASSERTION IS THE WHOLE SAFETY MECHANISM (§4). `isAncestor` is
the boolean result of `git merge-base --is-ancestor <base> wave-NN`, computed
by the caller; if it is false something moved the base during the wave, and
the only correct move is to stop and leave the branch for a human. There is
no `--force` anywhere in this file or its caller, and there must never be:
the wave branch was cut hours ago from a base that has since gained commits,
and forcing the ref discards them silently.

FAIL DIRECTION (AGENTS.md): closed, on both clauses. Not moving a good wave
costs a morning of `git merge`; moving a bad one costs whatever was on the
base branch. `verdict` distinguishes the two refusals, because they want
different mornings — `failed` is "this wave did not finish, resume it",
`halted` is "a human must look at the base branch before anything else runs".

The gate on the tasks is "every task in the wave is terminal". A confirmed
`no-op` is terminal without being a pass; a dead task is terminal and already
accounted for in the halt rule, so treating it as a reason to withhold the
fast-forward would make §4's "the driver carries on with whatever else is
still reachable" unreachable code — the first dead task of the night would
strand every passing sibling off the base branch. What is NOT tolerated is a
blocked task without that verdict, or a task that is otherwise neither
terminal nor dead: still pending, still running, or failed with attempts left
means the wave did not finish, and a half-finished wave on the base branch is
a base branch nobody can reason about.

@param {object} args
@param {string[]} args.waveTasks ids scheduled in this wave
@param {Record<string, {outcome: string, attempts: number}>} args.ledger the
  ledger INCLUDING this wave's own results
@param {boolean} args.isAncestor `git merge-base --is-ancestor base wave-NN`
@param {object|null} args.divergence `{base, id, baseSha, baseNow, ahead}` — the
  two shas and the distance between them, for the ancestor refusal's diagnosis
@returns {{allowed: boolean, verdict: 'merged'|'failed'|'halted', reason: string}}

### `scripts/wave-driver.mjs`: `export const planReviewDecision = (outcome) => {`

May this wave be cut at all? The plan reviewer's verdict, read in code.

§2 makes GOAL.md "the thing a wave is checked against"; `plan-review.mjs`
turns that into a verdict computed in code from audited findings, and its
governing sentence is "a contradiction aborts before any branch or worktree
exists". This function is the driver's half of that sentence: the reviewer's
outcome in, permission to cut the branch out. The caller runs it BEFORE
`git branch`, which is the same ordering `cliEpic` uses on purpose.

FAIL DIRECTION (AGENTS.md): closed, and deliberately not re-decided here.
`runPlanReview` already computes `ok` — false for a contradiction, for an
expired login, and for a reviewer that returned nothing usable twice — and
`cliEpic` blocks on exactly `!outcome.ok` without discriminating between
them. A wave that split those three apart would be a second, quieter policy
for the same question. A MISSING outcome blocks too: "no review ran" is not
"a review found nothing" (the same distinction `verifierStatus` draws), and
a judgment gate that silently no-ops is decoration.

@param {object|null} outcome `runPlanReview`'s return value
@returns {{allowed: boolean, status: string, reason: string}}

### `scripts/wave-driver.mjs`: `export const resumePlan = (log) => {`

What a re-run does with the log it finds (§3: "resume is reading this file").

A wave recorded `merged` is history: its work is on the base branch and
re-running it would rebuild merged code. Anything else is replayed — the same
wave id, cut again from its recorded `baseSha`, with the frontier recomputed
so that whatever DID pass inside it is not run twice. That recomputation is
what makes the command idempotent rather than merely restartable: the second
run converges on the same end state as an uninterrupted first one.

@returns {{mergedWaves: object[], replay: object|null, nextIndex: number}}

### `scripts/wave-driver.mjs`: `export const recordWave = (log, record) => {`

Append a wave record, or replace the one with the same id.

Replacing rather than appending is what stops a resumed wave from recording
itself twice and double-counting its attempts in `taskLedger`. Returns a new
log; the caller writes it.

### `scripts/wave-driver.mjs`: `export const dirtyBlockers = (paths, exempt = []) =>`

Tracked changes in the base checkout that the driver must not run over.

The fast-forward moves the base ref out from under a checkout that is sitting
on it, so the working tree has to be brought back to the new HEAD — and that
is a `git reset --hard`, which discards tracked modifications. AGENTS.md
failure mode 1 is this runner destroying a user's files once already, so the
driver refuses to start rather than discovering the problem after the ref has
moved.

The driver's own two records are exempt: a withheld wave deliberately leaves
its log and digest in the working tree for the next merged wave to commit,
and refusing to resume because of them would deadlock the thing they exist
for. UNTRACKED files are not considered at all — `reset --hard` does not
touch them, and treating them as blockers is failure mode 2 — which is the
caller's job now: this takes PATHS, not porcelain.

Parsing moved to `parseStatusPaths` in lib.mjs after the second parser here
turned a rename into the literal `old -> new`, handed it to the boundary's
`git stash push -- <pathspec>`, and stranded the wave on a pathspec that
matched no file. This module knows which paths block; git's output format is
not judgment and does not belong in it.

@param {string[]} paths tracked changed paths, already parsed
@param {string[]} exempt repo-relative path prefixes the driver owns

### `scripts/wave-driver.mjs`: `export const mergeWaveTasks = (prior = {}, results = {}) => {`

Fold a replayed wave's results into the record it is replacing.

A crashed wave is re-run with the frontier recomputed, so the second run
schedules only what did not pass — which means its results name FEWER tasks
than the record it replaces. Replacing the record wholesale would drop the
passed ones out of the log, and `taskLedger` would then re-offer them to the
next frontier and rebuild code already on the branch. Attempts add, for the
same reason they add across waves: the budget is spent whichever run spent it.

### `scripts/wave-driver.mjs`: `export const followUpFiles = (frozenFiles, presentFiles) => {`

Task files an agent wrote during the wave.

§4 freezes the graph at t0: a builder that writes a follow-up task file still
writes it, and the file waits in `tasks-todo/` for morning triage rather than
joining tonight's run. "A driver that re-read the directory each wave would
schedule an agent's excuse for not doing the work." They still have to be
NAMED, or the morning never finds them.

@param {string[]} frozenFiles filenames present when the graph was frozen
@param {string[]} presentFiles filenames present now

### `scripts/wave-driver.mjs`: `export const doneFileMoves = ({ dag, ledger, todoFiles = [], doneFiles = [] }) => {`

Which task files the tree should be showing under `tasks-done/` (§1).

The file tree is how a human sees overnight progress at a glance, and a tree
that still lists every task as to-do after five of them merged reports that
nothing happened. So the runner files the file — never the task itself: an
agent that moves its own file into `tasks-done/` is an agent marking its own
homework, and the ledger, not the agent, is what says `passed`.

STATE IS AUTHORITATIVE AND THE FILES ARE A RENDERING OF IT. The ledger is
read here, so the answer is the same whether this is the wave that passed the
task or a later one converging after a crash. That is also what makes it
idempotent: a file already on the far side is not in `todoFiles`, so it
yields no move, and re-running produces the empty list rather than an error.

A file present on BOTH sides yields no move either. That is a corruption this
function cannot repair, and the loader already refuses the whole directory
for it with `duplicate_id` — deleting one of the two here to tidy the tree
would destroy the evidence of how it happened.

ONE BIT, DONE OR NOT. A failed or dead task keeps its file in `tasks-todo/`
and there is no `tasks-failed/`: a third directory would be a second
lifecycle vocabulary competing with the wave log, which is the only thing
that crosses a wave boundary and the only thing entitled to say why a task
did not finish.

The filename is `<id>.md` because the loader refuses `id_mismatch` when the
frontmatter id and the filename stem disagree, and defaults a missing id to
the stem — so in any directory that loaded at all, they are the same string.

@param {object} dag the frozen graph
@param {Record<string, {outcome: string}>} ledger the wave log's fold
@param {string[]} todoFiles filenames currently in `tasks-todo/`
@param {string[]} doneFiles filenames currently in `tasks-done/`
@returns {string[]} filenames to move, in DAG order

### `scripts/wave-driver.mjs`: `export const verifierStatus = (decision) => {`

The verifier's standing, for the log's `verifier` field (§3).

Advisory, always: §4 is explicit that an objection is recorded and does not
hold the wave off the base branch. Holding would make one disputed criterion
at 1am cost the rest of the night, and the checkpoint sha makes it reversible.
`unavailable` is its own value rather than folded into `clean`, because "no
review ran" and "a review found nothing" are the difference between a green
night and an unreviewed one.
`unverified` is separate from `disputed` for the same reason: "I could not run
the build" is the review's own blindness, not an objection to the branch.

### `scripts/wave-driver.mjs`: `export const renderDigest = ({`

The digest, `docs/afk-runs/wave-NN.md` (§4), committed to the base branch.

This is how a failed task is documented on the base branch even though its
code is not. It carries the failing attempts' evidence because the caller
copies it in BEFORE `.afk/` is archived — otherwise a dead task's reason ends
up in a directory nobody opens.

Pure: every fact it renders is passed in.

### `scripts/wave-driver.mjs`: `closeoutGate = null,`

`runCloseoutGate`'s record, read off `.afk/fixer/<wave>/gate.json` before
the run is archived. Null when no fix pass ran at all.

### `scripts/wave-driver.mjs`: `const reportedFailures = failures.filter(`

A blocked lane may have left a verification artifact before the supervisor
confirmed it was a no-op. Keep the no-op task row as evidence, but do not
render its stale blocked artifact as a wave failure.

### `scripts/wave-driver.mjs`: `"The base branch before this wave, and the exact command to put it back:",`

The checkpoint sha is what makes an advisory verifier objection safe to
wave through, so it is a command an operator can paste, not a fact.

### `scripts/wave-driver.mjs`: `` + (task.broker?.denied ? `; broker: ${task.broker.denied} denied${task.broker.subjects?.length ? ` (${task.broker.subjects.join(", ")})` : ""}` : ""), ``

A broker denial never fails a lane, so this row is where it shows (#53).

### `scripts/wave-driver.mjs`: `` failure.reason ?? (failure.command ? `First failing check: \`${failure.command}\`` : failure.note ?? "No check failed; the agent process itself did not finish."), ``

`reason` is set only when the check hit its bound: `First failing
check: swift test` sends the morning's reader after a broken
assertion for a check that never returned (#70). Rendered, not
composed — the seconds are formatted by `checkFailureReason` in
lib.mjs, and this module imports nothing.

### `scripts/wave-driver.mjs`: `"## Closeout fix gate",`

Without this section the digest cannot tell a wave whose tip was checked
from one whose tip was not, and the last wave of a run is the one where
that difference is permanent (#78).

### `scripts/wave-driver.test.mjs`: `import test from "node:test";`

scripts/wave-driver.test.mjs — the driver's judgments, with no repo.

`docs/wave-mode.md` §4 is five decisions wrapped in git commands. Every one
of them is a pure function in `wave-driver.mjs` precisely so it can be
exercised here, in milliseconds, instead of once at 3am by nobody. The two
that matter most are the ancestor assertion — the whole safety mechanism of
the fast-forward — and the halt rule, which decides whether the rest of the
night is worth running.

The last third of the file drives the real loop end to end over a real git
repository with the agent run faked out, which is as far as the CLI surface
goes without an overnight epic.

### `scripts/wave-driver.test.mjs`: `const ledger = taskLedger(`

§3: "attempts crosses the boundary on purpose: without it a task that
burned two grounded retries in wave 3 gets a fresh two in wave 4, and
'two retries' silently becomes unlimited."

### `scripts/wave-driver.test.mjs`: `const ledger = taskLedger(`

The difference between "a wave crashed at 3am" and "this ticket cannot be
built". Only the budget decides, never the outcome word.

### `scripts/wave-driver.test.mjs`: `const wave = waveFrontier({ dag: chainDag, ledger: {} });`

The property the fast-forward gate leans on: a dependent's edge is only
satisfied once its dependency has PASSED, which happens in an earlier wave.

### `scripts/wave-driver.test.mjs`: `const ledger = taskLedger(`

a is dead, so b and c can never run: 2 of the 3 outstanding tasks (b, c and
the dead a) are unreachable — 67%, well over the quarter.

### `scripts/wave-driver.test.mjs`: `const ledger = taskLedger(`

§4: "the driver carries on with whatever else is still reachable." d is a
leaf, so its death costs exactly itself.

### `scripts/wave-driver.test.mjs`: `const dag = {`

Four in flight behind one dead task out of sixteen outstanding is exactly
25% and must NOT halt; one more orphan must.

### `scripts/wave-driver.test.mjs`: `const ledgerFor = (entries) => Object.fromEntries(`

---------------------------------------------------------------------------
The fast-forward (§4) — the ancestor assertion is the whole safety mechanism
---------------------------------------------------------------------------

### `scripts/wave-driver.test.mjs`: `const decision = fastForwardDecision({`

Something moved the base during the wave. §4: "stop, write the digest,
leave the branch for a human." There is no --force path to reach.

### `scripts/wave-driver.test.mjs`: `const unfinished = fastForwardDecision({`

A task still pending or running means the wave did not finish. Resumable,
not halted — so the two refusals get different mornings.

### `scripts/wave-driver.test.mjs`: `const withDead = fastForwardDecision({`

A dead task does NOT hold its passing siblings off the base. If it did, the
first dead task of the night would strand every later wave.

### `scripts/wave-driver.test.mjs`: `const allDead = fastForwardDecision({`

Nothing passed: there is nothing on the branch to move.

### `scripts/wave-driver.test.mjs`: `assert.equal(verifierStatus(null), "unavailable");`

§4: advisory. It is recorded in the digest and leads the morning report; it
does not hold the wave off the base branch.

### `scripts/wave-driver.test.mjs`: `assert.equal(fastForwardDecision.length, 1, "one destructured argument bag");`

`fastForwardDecision` takes no verifier argument at all, which is the
strongest form this property can be held in.

### `scripts/wave-driver.test.mjs`: `const first = recordWave(emptyWaveLog("main"), { id: "wave-01", outcome: "failed", tasks: { a: { outcome: "failed", attempts: 3 } } });`

The property that makes the command idempotent: re-running must converge,
not accumulate. Appending instead would credit `a` six attempts after two
runs of three and kill it a wave early.

### `scripts/wave-driver.test.mjs`: `const paths = parseStatusPaths([`

The fast-forward moves the ref under this checkout and the driver brings it
back with `reset --hard`. AGENTS.md failure mode 1 is this runner
destroying a user's files once already.

Paths, not porcelain: `parseStatusPaths` is the one parser, and the
untracked lines are dropped before this ever sees them.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(parseStatusPaths("?? scratch.md", { includeUntracked: false }), []);`

Untracked files are never blockers: `reset --hard` does not touch them, and
treating them as failures is failure mode 2.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

A rename is ONE pathspec git will accept, never the literal `old -> new`
the second parser produced — that string matched no file and failed the
boundary stash, which fails closed and stranded the whole wave.

### `scripts/wave-driver.test.mjs`: `assert.match(digest, /swift test/);`

The reason a dead task died is ON the base branch, not only in an archive
directory nobody opens.

### `scripts/wave-driver.test.mjs`: `assert.match(digest, /git update-ref refs\/heads\/main deadbee/);`

The checkpoint sha as a command, because that is what makes an advisory
verifier objection safe to wave through.

### `scripts/wave-driver.test.mjs`: `assert.doesNotMatch(digest, /--force/);`

Never a --force anywhere in the record an operator is invited to copy from.

### `scripts/wave-driver.test.mjs`: `const result = runAfk("wave", "run", "scripts/fixtures/wave/accepted");`

The runner's hardcoded `main` default is how a run lands on a stale base
without saying so; the driver has no default at all.

### `scripts/wave-driver.test.mjs`: `const FAKE_WAVE_AGENT = '#!/usr/bin/env node`

The backend choice crosses two process boundaries in wave mode: the selected
executable starts wave.mjs, then wave.mjs starts a fresh `auto` dispatcher.
Record the role of every fake agent invocation so this cannot pass merely
because both CLIs happen to be logged in on the machine running the suite.

### `scripts/wave-driver.test.mjs`: `writeFileSync(join(repo, ".gitignore"), ".afk/\n");`

Every repo the runner drives gitignores `.afk/`; the wave archive lands there.

### `scripts/wave-driver.test.mjs`: `const fakeRun = ({ passed = null, attempts = 1, work = true } = {}) => ({ runRoot, taskIds }) => {`

Stand in for `afk auto`. Does what a real wave does to the branch — commits
work on it — and writes the `.afk/state.json` the driver reads back, so the
fast-forward, the digest and the log are exercised against real shas.

### `scripts/wave-driver.test.mjs`: `planReview: planReview ?? (() => ({ ok: true, status: "clean", message: "no contradiction between the DAG and the issues" })),`

The reviewer is faked at its seam, exactly like `afk auto` above: these
tests are about the driver's loop, and a real plan review would be an API
call per wave. A clean verdict is the default so every pre-existing case
reads unchanged; the refusal cases below pass their own.

### `scripts/wave-driver.test.mjs`: `assert.equal(planReviewDecision({ ok: true, status: "clean", message: "fine" }).allowed, true);`

`cliEpic` blocks on `!outcome.ok` and does not discriminate between a
contradiction, a dead login and a reviewer that returned nothing usable.
The wave must not invent a second, quieter policy for the same question.

### `scripts/wave-driver.test.mjs`: `const missing = planReviewDecision(null);`

Fail closed: "no review ran" is not "a review found nothing".

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE ORDERING TEST, over a graph that takes more than one wave.
`plan-review.mjs`'s governing sentence is "a contradiction aborts before any
branch or worktree exists", and `cliEpic` keeps it by running the review
above `git branch`. A run that reviewed after cutting would leave a
`wave-01` ref behind on every refusal — and the next run reuses an existing
wave branch rather than re-cutting it, so the refused graph would be
silently adopted as if it had been approved.

AND the reviewer must have been shown the WHOLE graph when it refused. The
first live wave run refused wave 1 with "no child task builds the CLI wire"
for a CLI that was `task-06-cli` in wave 3: correct about the three root
tasks it was handed, wrong about the project. The fixture has the same
shape — GOAL.md is "Repo picker" and `task-02-picker` is in wave 2 — so a
refusal that only ever saw wave 1 is a refusal for work wave 2 does.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

§2's guarantee, end to end: "GOAL.md becomes the epic body handed to the
plan reviewer — the thing a wave is checked against. Without it, review has
only the tasks, and comparing tasks to tasks produces confident nonsense."

THE TEST THAT MATTERS. The fixture is a two-wave graph whose SECOND wave
carries the task GOAL.md is named after: wave 1 is {task-01-model,
task-03-docs} and the picker is wave 2. Show the reviewer wave 1 alone and
it is entitled to refuse — nothing in front of it builds a picker — which
is exactly how the first live run died on `unsatisfied_criterion` for a CLI
sitting in wave 3. The review must therefore hold all three tasks at once,
and must run once for the run rather than once per wave: §4 freezes the
graph at t0, so the second ask would be the same question with less shown.

### `scripts/wave-driver.test.mjs`: `assert.equal(`

No wave branch exists yet at the moment the reviewer is called.

### `scripts/wave-driver.test.mjs`: `assert.equal(seen[0].dag.epic.body, goal);`

The epic body is GOAL.md itself, not the title and not a task body.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

Real edges, not the stripped ones the run is handed: telling the reviewer
that task-02 is a root invites a `missing_dependency` for a model that is
already merged onto the branch the wave it depends on was cut from.

### `scripts/wave-driver.test.mjs`: `assert.match(seen[0].dag.tasks[0].body, /^# /);`

Full task text, which is what the three questions are asked about.

### `scripts/wave-driver.test.mjs`: `const reviewed = readWaveLog(join(repo, "tasks"), "main").planReview;`

Recorded on the log, top-level: the run reviewed its graph, not a wave.

### `scripts/wave-driver.test.mjs`: `assert.equal(typeof seen[0].say, "function");`

The reviewer's own rendering — accepted warnings, findings the graph
refuted, and where the decision record was appended — has somewhere to go.
Only `ok`/`status`/`message` reach the verdict; the rest is the operator's
only account of what was reviewed, and `cliEpic` prints all of it.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The graph is frozen at t0 (§4), so a run resuming a crashed wave is resuming
a decomposition that has already been reviewed and cannot have changed. A
second review is one paid agent session that can only re-derive the first
verdict. `log.planReview` is the memory, and the wave log is the only state
that crosses a wave boundary (§3).

### `scripts/wave-driver.test.mjs`: `await cliWaveRun({`

Wave 1 crashes: task-03 passes, task-01 fails with attempts still on the
clock, so the wave is withheld and the log is written but not committed.

### `scripts/wave-driver.test.mjs`: `const after = readWaveLog(join(repo, "tasks"), "main");`

And the resumed run still ran: this is not a test that passes by doing
nothing. Both remaining waves landed on the base branch.

### `scripts/wave-driver.test.mjs`: `const log = readWaveLog(join(repo, "tasks"), "main");`

Two waves: {task-01, task-03} then {task-02}, because task-02's edge is
only satisfied once task-01 has passed.

### `scripts/wave-driver.test.mjs`: `assert.equal(log.waves[1].headSha, git(repo, ["rev-parse", "wave-02"]));`

The base branch really moved, and it moved to the wave branch. `main` is one
commit further on: the log and the digest are committed to it afterwards.

### `scripts/wave-driver.test.mjs`: `assert.match(readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8"), /outcome: \*\*merged\*\*/);`

The digests and the log are committed, not left dirty.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The 3am-crash property: idempotent. The second run must converge, not
repeat work whose commits are already on the base branch.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The ancestor assertion, end to end. A commit lands on `main` while the wave
is running; `git merge-base --is-ancestor main wave-01` then fails and the
driver stops rather than discarding it.

### `scripts/wave-driver.test.mjs`: `assert.match(git(repo, ["log", "-1", "--format=%s", "main"]), /hotfix/);`

The record is written but NOT committed: committing it would move `main`
past the sha a replay resumes from, and the ancestor assertion would then
fail forever against a base the driver moved itself.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

task-01 dies with its attempts spent, which orphans task-02. Two of the
three outstanding tasks are then unreachable, so the driver halts — and the
reason task-01 died is on the base branch, copied out of `.afk/` before it
was archived.

### `scripts/wave-driver.test.mjs`: `assert.ok(isAncestor(repo, "wave-01", "main"));`

The passing sibling still landed: a dead task does not strand its siblings.

### `scripts/wave-driver.test.mjs`: `assert.ok(existsSync(join(repo, ".afk", "archive", "wave-01", "runs")));`

And the run's artifacts survived the worktree's removal.

### `scripts/wave-driver.test.mjs`: `await cliWaveRun({`

Wave 1: task-03 passes, task-01 fails with attempts still on the clock —
the shape of a run that died rather than a ticket that cannot be built.

### `scripts/wave-driver.test.mjs`: `assert.equal(taskLedger(after)["task-01-model"].attempts, 2);`

Attempts crossed the boundary: task-01 spent one in the crashed wave.

### `scripts/wave-driver.test.mjs`: `const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-evidence-"));`

#70's criterion, on the surface a human actually reads in the morning.
`collectFailureEvidence` copied only `command` and `output` off the failed
check, so a check killed at its bound rendered as ``First failing check:
`swift test` `` — the flat string that sends the reader after a broken
assertion for a command that never returned.

### `scripts/wave-driver.test.mjs`: `const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-evidence-red-"));`

The regression control on the wording every other surface shares.

### `scripts/wave-driver.test.mjs`: `const filedDag = {`

---------------------------------------------------------------------------
Filing a passed task's file under tasks-done/ (§1)
---------------------------------------------------------------------------

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

ONE BIT, DONE OR NOT. There is no tasks-failed/: a third directory would be
a second lifecycle vocabulary competing with the wave log.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

And a file present on BOTH sides moves nothing: that is corruption this
cannot repair, and the loader refuses the directory for it with
`duplicate_id`. Deleting one here would destroy the evidence.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

State is authoritative and the files are a rendering of it, so a tree that
fell behind — a crash between the fast-forward and the commit — converges
on the next merged wave rather than staying stale forever.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The bug a live run found: `docs/wave-mode.md` §1 promised tasks-done/ and
nothing implemented it, so seven task files sat in tasks-todo/ across two
merged waves and the tree reported that nothing had happened.

### `scripts/wave-driver.test.mjs`: `const head = git(repo, ["log", "-1", "--format=%s%n%P"]).split("\n");`

A BOOKKEEPING commit, not the integration merge. The commit that carries
the moves is the same one that carries the log and the digest, and it is
not a merge commit — so `git show` of a lane merge is still only the diff a
reviewer cares about.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

task-01 dies with its attempts spent; task-03 passes. The wave still merges
— a dead task must not strand a passing sibling — and the tree must say
exactly that: one file filed, one still to do, and no third directory.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The move is bound by the same "only when the wave merged" rule as the log
and the digest: a commit here would move the base past the `baseSha` the
replay resumes from, and the wave could never land.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE TEST THIS CHANGE EXISTS FOR. After wave 1 merges, task-01-model's file
is in tasks-done/ and task-02-picker's `blocked_by` still names it. A
loader scoped to tasks-todo/ alone reads that as `dangling_edge`, refuses
the WHOLE directory, and the run can never be resumed — a night that merged
two waves lost to a file move.

### `scripts/wave-driver.test.mjs`: `const first = driverIo(dir, fakeRun());`

Wave 1 merges {task-01-model, task-03-docs}; the run then stops as if the
machine had died, before wave 2.

### `scripts/wave-driver.test.mjs`: `makeWorktree: (args) => {`

The machine dies at the wave-02 boundary, before anything for it is
created — so what the resume opens is exactly the tree wave 1 left.

### `scripts/wave-driver.test.mjs`: `const seen = [];`

The directory the resume opens is the split one. It must load, produce the
same graph, and run only what is left.

### `scripts/wave-driver.test.mjs`: `test("an uncommitted edit made DURING a wave survives every boundary", async () => {`

---------------------------------------------------------------------------
The bookkeeping commit: it discards nothing and it adopts nothing (#72)
---------------------------------------------------------------------------

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE DATA LOSS. `reset --hard HEAD` after the ref move destroyed any tracked
modification a human made while the wave was running, with no error. On
quillnote two edits vanished in one night, and one of them was the
`blocked_by` edge that repaired an `owns` collision — so losing it also put
the task directory back into a state `afk wave validate` refuses, which
stops the next cut. There is no window to commit in instead: a commit on
the base mid-wave breaks the ancestor assertion and strands the wave.

### `scripts/wave-driver.test.mjs`: `assert.equal(git(repo, ["show", "--name-only", "--format=", "HEAD"]).includes("README.md"), false);`

And it is NOT in the driver's commit: the runner commits what it wrote.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

A real `git mv`, because a hand-written porcelain string is how this was
missed. `R  old -> new` was turned into the pathspec `old -> new`, git
matched no file, `stash push` exited non-zero — and the stash guard fails
closed, so the fast-forward was refused and a human renaming a task file at
2am lost the whole night. That is #72's outcome through a different door.

### `scripts/wave-driver.test.mjs`: `assert.match(git(repo, ["status", "--porcelain"]), /READINGS\.md/);`

Still the human's to commit, and not swept into the driver's own commit.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The other half of the fail direction. A stash that cannot be POPPED leaves
the tree clean at the new HEAD rather than in conflict — a conflicted base
checkout would refuse every remaining wave of the night — and the edit is a
real commit in the object store either way, so it is named, not dropped.

### `scripts/wave-driver.test.mjs`: `git(repo, ["stash", "show", "-p", "stash@{0}"]);`

Recoverable, and it is the human's line that comes back.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE ADOPTION. `git add tasks/tasks-todo` swept every untracked file under
it into a commit authored by the human whose message says only that a wave
merged: quillnote 45add77 carries two unreviewed agent-authored draft task
files that way. The driver commits what the driver wrote.

### `scripts/wave-driver.test.mjs`: `const names = git(repo, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort();`

The driver's own records still landed.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE CLOBBER. `reset --hard` leaves untracked files alone — but only where
the target tree does NOT track the path. A human and a lane both working
from the same task list write the same new path; the wave tip then tracks
it, and the reset overwrote the human's copy with the wave's, silently.
#72 stashed only tracked edits, so this one path fell straight through.

### `scripts/wave-driver.test.mjs`: `if (collidePath === null) {`

On the first wave, the human writes an untracked file at the SAME path
this lane is about to commit (`fakeRun` writes `<id>.txt`).

### `scripts/wave-driver.test.mjs`: `assert.equal(git(repo, ["log", "--all", "--format=", "--name-only"]).includes(collidePath), true);`

The wave's version is on the branch — the reset materialised it, as before.

### `scripts/wave-driver.test.mjs`: `assert.match(said.join("\n"), /conflict with wave-01 and were NOT re-applied/);`

The human's copy is NOT destroyed: it is carried into the named stash, and
the boundary says so rather than overwriting in silence.

### `scripts/wave-driver.test.mjs`: `test("the branch decision recreates what carries nothing and refuses what might", () => {`

---------------------------------------------------------------------------
A cut never adopts an existing wave branch (#74)
---------------------------------------------------------------------------

### `scripts/wave-driver.test.mjs`: `assert.equal(waveHasMergedWork(undefined), false);`

`-B` is not the fix and never was: an existing wave branch can carry a
replayed wave's lane merges. `waveHasMergedWork` is the distinguishing
fact, because `passed` is the only outcome that puts a commit there.

### `scripts/wave-driver.test.mjs`: `const stale = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: true, hasMergedWork: false, baseIsAncestor: false });`

quillnote wave-31: baseline died before any lane ran, branch survived at
its original base, and the next cut adopted it silently.

### `scripts/wave-driver.test.mjs`: `const diverged = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: true, hasMergedWork: true, baseIsAncestor: false });`

A branch that DOES carry lane merges is never discarded by the driver.

### `scripts/wave-driver.test.mjs`: `const salvaged = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: false, hasMergedWork: false, branchAheadOfBase: true, baseIsAncestor: false });`

NO RECORD AT ALL is the third case, and it is not the first one. Both
arguments below are the `recreate` case above with the record taken away —
which is the salvage procedure's tree, and used to delete the branch.

### `scripts/wave-driver.test.mjs`: `const halfCut = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: false, hasMergedWork: false, branchAheadOfBase: false, baseIsAncestor: true });`

The one no-record branch that is safe to clear: a driver killed between the
cut and the record, so git itself says there is nothing on it. Refusing
here would strand every crash-resume.

### `scripts/wave-driver.test.mjs`: `assert.equal(salvaged.action, "refuse");`

`salvaged` above answers only "ahead of base" and never "whose commits" —
an unanswered question must read as somebody's work, never as safe to
delete. That is what makes `branchWorkAheadOfBase` default to true.

### `scripts/wave-driver.test.mjs`: `const resumed = waveBranchDecision({`

THE CRASH-RESUME, which the arm above refused outright. `flushStatuses`
commits `docs/progress.md`, the ledger and
`.afk-runs/<id>/integration-verification.json` with `--no-verify` from the
FAILURE paths too, so a driver killed after any lane failed leaves a wave
branch ahead of its base with no record — and "ahead of base" was read as
"somebody's work", ending the night and advising `git branch -D` on the
only copy of that night's evidence.

### `scripts/wave-driver.test.mjs`: `const stranded = waveBranchDecision({`

Bookkeeping only, but the base has moved out from under it: reuse can never
end in a fast-forward, and there is nothing on the branch worth halting a
night for, so the run carries on from the base as it stands — #74's answer.

### `scripts/wave-driver.test.mjs`: `const mixed = waveBranchDecision({`

One commit touching one reviewed path puts it straight back in the refusal
arm, whatever bookkeeping rode along with it.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE END-TO-END #74. wave-01 is recorded `failed` with nothing attempted and
its branch survives at the sha it was cut from. Two repair commits then
land on `main` — which is the whole reason the wave is being re-run. The
old cut adopted the branch AND replayed the recorded baseSha, so the wave
ran at a base predating the repairs and could never be fast-forwarded.

### `scripts/wave-driver.test.mjs`: `assert.ok(isAncestor(repo, repaired, "main"));`

The repairs are underneath the wave, which is the point: an adopted branch
made `main` a non-ancestor and the wave could not be landed at all.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The other path the acceptance asks for. The record says a task passed, so
there is work on that branch the driver is not entitled to discard — and
the sha this cut wants is not in its history, so it is not the branch this
replay resumes either. Stop, and name both shas.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The salvage procedure, end to end: wave state is wiped ON PURPOSE and the
`wave-NN` / `afk/task-*` branches are kept so finished builds are
re-integrated instead of rebuilt. `waveHasMergedWork(undefined)` is false,
so the cut used to read the missing record as "nothing passed", take the
`recreate` branch and DELETE the salvage — lane merges included. A human's
own branch called `wave-01` went the same way.

### `scripts/wave-driver.test.mjs`: `assert.equal(git(repo, ["rev-parse", "wave-01"]), salvaged, "the branch and its lane merges must still be there");`

The data loss first, so it is asserted whichever way the run went.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE PRIMARY RESUME PATH, end to end, and the one the refusal above broke.
The commits below are exactly what `flushStatuses` puts on a wave branch
from its FAILURE paths — `docs/progress.md`, the ledger and
`.afk-runs/<id>/integration-verification.json` — with the wave log record
never written because the driver was killed before it got that far. The
branch is ahead of `main` and nobody can say from the log whose commits
they are; git can, and they are the runner's own.

### `scripts/wave-driver.test.mjs`: `assert.ok(isAncestor(repo, evidence, "main"));`

The evidence is not merely undeleted — it is underneath the wave that
resumed on it, so it reaches `main` with the run.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The upstream half of #74: nothing survives a zero-work wave for the next
cut to adopt. Only a `passed` lane puts a commit on the wave branch, so
there is nothing on this one to keep.

### `scripts/wave-driver.test.mjs`: `assert.match(readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8"), /# wave-01/);`

The digest still exists — the night's record is not what is being cleaned.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE EVIDENCE DELETION. `flushStatuses` commits `docs/progress.md` and the
per-task `.afk-runs/<id>/integration-verification.json` from the FAILURE
paths too, so a wave where every lane died still carries the forensics for
WHY on its branch. `archiveWaveRun` moves the `.afk/` artifacts but not
these — they are on the branch, not under `.afk/` — and the zero-work
teardown then removes branch and worktree, the only copy. The night's own
account of why it failed is deleted by the cleanup that runs because it did.

### `scripts/wave-driver.test.mjs`: `const result = fakeRun({ passed: [], attempts: ATTEMPT_BUDGET, work: false })(args);`

Every task dead on the spot: nothing terminal, so the branch is torn
down. `work: false`, so the only thing on the branch is the evidence.

### `scripts/wave-driver.test.mjs`: `const archive = join(repo, ".afk", "archive", "wave-01");`

And the forensics survived, in the same archive dir `archiveWaveRun` uses.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The teardown must not eat the branch the ancestor refusal promises to a
human, and the refusal must print the diagnosis rather than the verdict:
"`main` is not an ancestor of `wave-01`; `wave-01` is based at `<sha>`,
`main` is at `<sha>` (1 commit ahead)".

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

`git branch -D wave-NN` fails while a worktree still holds the branch and
its stderr is suppressed, so a teardown that reported success left a stale
branch behind — the ref the next cut then adopted.

### `scripts/wave-driver.test.mjs`: `const stuck = removeWaveRefs({ git: gitIo, root: repo, branch: "wave-09", removeWorktree: () => {} });`

A removeWorktree that does nothing is the suppressed-stderr failure.

### `scripts/wave-driver.test.mjs`: `const cleared = removeWaveRefs({`

And the real order — worktree, prune, branch — clears both.

### `scripts/wave-driver.test.mjs`: `const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-broker-"));`

#53: a denial is one refused tool call and the lane keeps going, so the
only place a human learns the broker said no is this row.

### `scripts/wave-driver.test.mjs`: `const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-broker-reset-"));`

An infra or auth failure zeroes builderAttempt, so a task can end with
attempts=1 while builder-2 from before the reset still holds denials.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The baseline skip treats the closeout sweep's paths as inert through its
OWN predicate (`isBaselineInertPath` in sweep.mjs). `branchWorkAheadOf` reads
`isStatusFlushPath`, and a wider one would read an evidence-only branch as
"the runner's own bookkeeping" and resume over, or recreate, somebody's
screenshots. This holds `isStatusFlushPath` where it was.

### `scripts/wave-loader.mjs`: `import { existsSync, readFileSync, readdirSync } from "node:fs";`

The markdown task loader — `docs/wave-mode.md` §1 and §2.

A directory of markdown task files in, the DAG JSON `normalizeDag` already
accepts out, or a list of refusals. **Pure**: `loadWaveDag` takes the files as
text and touches no filesystem, no git and no network, so the refusal table in
§1 can be a fixture table one directory per code. `readWaveDirectory` is the
only thing here that reads a disk, and it does nothing but read.

Refusals, never warnings, and a malformed file refuses the WHOLE directory:
a warning at 3am is a warning nobody reads, and a directory that half-loads
schedules a graph the author never wrote.

**Codes beyond the fourteen in the spec**

§1's table names fourteen conditions. Two more are reachable and unnamed
there, so they are named here rather than squeezed into a code that means
something else:

  `bad_shape`    — the frontmatter is not the strict YAML subset, or a key's
                   value is off-shape: `status` that is not `ready-for-agent`,
                   `gate` that is not `before`/`after`, a list key holding a
                   scalar. Reporting these as `missing_key` would send the
                   author looking for an absent key that is right there.
  `missing_goal` — no `GOAL.md`. §2 makes it the epic body the plan reviewer
                   checks the wave against; without it review compares tasks
                   to tasks, which is the failure that section exists to stop.

Fail direction (AGENTS.md): every guard here fails
*closed**. This runs before a branch exists, which is the cheap moment to
stop bad work, and the cost of a wrong refusal is one edit to a markdown file.

### `scripts/wave-loader.mjs`: `export const FRONTMATTER_KEYS = [...REQUIRED_KEYS, ...OPTIONAL_KEYS];`

The closed set: anything else is `unknown_key`.

### `scripts/wave-loader.mjs`: `export const TASK_STATUS = "ready-for-agent";`

The only `status` a task file may carry. §1: the executor is the runner's `implementer` role.

### `scripts/wave-loader.mjs`: `const CRITERIA = /^##[ \t]+Acceptance criteria[ \t]*$/im;`

§1's `no_criteria`, which the closeout verifier depends on existing.

### `scripts/wave-loader.mjs`: `const ownKey = (path) => {`

Two spellings of one file are one claim, and collision has to see that or a
pair that races is admitted: `Sources/Feature/` and `Sources/Feature`,
`./docs/x.md` and `docs/x.md`, `a/../b` and `b`. Normalised by hand rather
than through `node:path` because this stays pure — there is no root to
resolve against, and `path.normalize` is platform-dependent about separators.
`..` is resolved rather than refused here; a path that escapes the root is
already a separate refusal.

### `scripts/wave-loader.mjs`: `export const ownsOverlap = (left, right) => {`

§1: collision is directory-prefix aware. `Sources/Feature/` and
`Sources/Feature/View.swift` collide; `Sources/A/` and `Sources/B/` do not.

The comparison is per SEGMENT, not per character, and it is `lib.mjs`'s
`ownsOverlap`: the scheduler's `owns` filter asks the same question of the
same claims, and two answers to one question is how a directory loads clean
and races anyway. Normalisation stays here — `ownKey` is about the two
spellings of one path a markdown author types, which the scheduler never
sees, and `lib`'s half is about the region a pattern covers.

The two halves disagree in exactly one place, and this is where that is
decided: a claim that normalises to the empty key (`.`, `a/..`, `""` — the
whole repo) makes `lib.ownsOverlap` fail CLOSED and answer "overlaps
everything". Held at the loader's own direction instead, which is that such
a claim collides with nothing.

That claim is now `owns_root`, so no ACCEPTED directory can reach here with
an empty key — but the divergence is still load-bearing, because a REFUSED
one can. The loader collects every problem in one pass rather than stopping
at the first, so the collision loop below still runs over a directory whose
`owns_root` already fired. Deferring to `lib`'s fail-closed answer there
would report one break as two codes, and send an author who typed `.` off
hunting a collision with a sibling that is not the mistake they made. One
break, one code, which is what makes the fixture table readable.

### `scripts/wave-loader.mjs`: `const ownsEscapes = (path) => {`

Absolute, or climbing out of the repo root with `..`. Walked segment by
segment rather than resolved against a real path, because the loader is pure
and has no root to resolve against — and because `a/../../b` escapes even
though it never starts with `..`.

### `scripts/wave-loader.mjs`: `const claimsRepoRoot = (path) => ownKey(path) === "";`

Claims the repository itself: an entry that normalises away to nothing (`.`,
`./`, `""`, `a/..`). §1's other `owns` codes all read the entry as typed;
this one reads what it MEANS, which is every file in the repo. Such a task
races every sibling — and `owns_collision` cannot say so, because a claim on
everything overlaps each sibling individually and the author would get one
refusal per pair naming paths they never wrote.

`owns_glob`'s neighbour, deliberately: `**` is the same claim spelled with a
glob, and that one `owns_glob` already refuses.

### `scripts/wave-loader.mjs`: `const transitiveDeps = (tasks) => {`

Every id each task transitively depends on. A fixpoint rather than a DFS on
purpose: it terminates on a cyclic graph, so `owns_collision` is still
reported for a directory that also has a `cycle` and the author fixes both in
one pass instead of two.

### `scripts/wave-loader.mjs`: `const findCycles = (tasks) => {`

DFS over dependency edges, reporting the real cycle path — "a cycle exists"
is not actionable on an eight-task graph. Same shape as `findCycles` in
epic-spec.mjs, over `dependsOn` instead of `depends_on`.

### `scripts/wave-loader.mjs`: `if (!edges.has(next)) continue;`

dangling; reported separately

### `scripts/wave-loader.mjs`: `const key = [...path.slice(0, -1)].sort().join(",");`

Sorted so every rotation of one cycle collapses to one key: a 3-cycle
is reached from all three of its nodes and would otherwise read as
three separate problems to fix.

### `scripts/wave-loader.mjs`: `const readTaskFile = ({ name, text, status }, fail) => {`

Parse one task file. Collects every problem in it rather than throwing on the
first: an author who fixes one key per run of the loader fixes six keys in six
runs, and the whole point of a load-time refusal is that it is cheap.

### `scripts/wave-loader.mjs`: `at("owns_empty", "owns", '${name}: \'owns\' is absent — a task with no owned paths claims nothing, and collision checking has nothing to check');`

Absent is BOTH `missing_key` (reported above) and `owns_empty`: §1 defines
`owns_empty` as "`owns` is absent or empty", and an author reading a bare
`missing_key` learns nothing about why this key in particular is fatal.

### `scripts/wave-loader.mjs`: `if (ownsEscapes(path)) {`

Escape is asked first, and `owns_root` is its `else`. `/` is the one
entry both descriptions fit — absolute, and normalising to nothing —
and `owns_escape` is the older and the more specific reading of it, so
it keeps that input rather than the two codes both firing on one break.
Neither subsumes the other: leaving the repo root and claiming it are
different mistakes with different fixes.

### `scripts/wave-loader.mjs`: `if (!CRITERIA.test(split.rest)) {`

Tested against the whole file below the frontmatter, not against `body`: a
file with no `# ` heading has an empty body, and checking `body` would
report `no_criteria` on top of `no_title` for one missing `#`, sending the
author to add a section that is already there.

### `scripts/wave-loader.mjs`: `at("no_criteria", null, '${name}: no \'## Acceptance criteria\' section — without one the closeout verifier reviews the diff against itself');`

Load-bearing, not pedantic: a task with no criteria section makes the
closeout verifier diff-only, and it then reviews the code against itself.

### `scripts/wave-loader.mjs`: `status: status === "done" ? "done" : "todo",`

Which of the two directories the file was read from. STATUS, NOT
MEMBERSHIP: it never reaches the DAG, so a task's edges resolve across
the split and the graph is byte-identical whichever side each file sits
on. It exists for two things only — the `duplicate_id` message, which is
unreadable when both spellings are the same basename, and the human
rendering of `afk wave validate`.

### `scripts/wave-loader.mjs`: `export const loadWaveDag = ({ goal, files, waveId = "wave", defaultChecks = [] }) => {`

The pure core. Directory contents in; the §2 DAG out, or the refusals.

@param {object} input
@param {string|null} input.goal `GOAL.md`'s text, or null when it is absent
@param {{name: string, text: string}[]} input.files `tasks-todo/*.md`
@param {string} [input.waveId] the wave's id and branch. The driver supplies
  `wave-NN`; `afk wave validate` has no wave number and validates the whole
  directory, so it leaves this at `wave`.
@param {string[]} [input.defaultChecks] the project's `defaultChecks`, or `[]`
  when there is no `.afk-setup/config.yaml` at all. Whether the list is empty
  because the config has no key, because it sets an empty one, or because
  there is no config, is not a distinction worth drawing — the lane is
  ungateable either way, the same rule `epicToDag` and `normalizeDag` apply.
  `afk validate` tolerates a missing config so it stays useful in an unwired
  repo; this deliberately does not, because §2's guarantee is that any graph
  this PRINTS is one `normalizeDag` accepts, and `normalizeDag` throws on a
  task with no checks.
@returns {{ok: true, dag: object}|{ok: false, refusals: object[]}}

### `scripts/wave-loader.mjs`: `message: 'tasks-${task.status}/${task.file} and tasks-${first.status}/${first.file} both claim id \'${task.id}\'',`

The directory is named because the two files may be the same basename
on either side of the todo/done split, and "x.md and x.md both claim
id x" sends an operator hunting a second file that does not exist.

### `scripts/wave-loader.mjs`: `message: '${file}: dependency cycle: ${cycle.join(" → ")}',`

The file leads, like every other refusal: a cycle is the one problem
that belongs to several files at once, and an operator still has to
open one of them first.

### `scripts/wave-loader.mjs`: `const reach = transitiveDeps(tasks);`

--- cross-file: owns -----------------------------------------------------
Two tasks may share a path when one transitively depends on the other: that
is a sequencing decision the author made, not a mistake.

### `scripts/wave-loader.mjs`: `const done = tasks.filter((task) => task.status === "done").map((task) => task.id);`

Alongside the DAG, never inside its enumerable shape: the graph must not
change when a file moves, but the wave driver still needs the filesystem's
done bit when it cuts a resumed frontier. Non-enumerable keeps JSON output,
plan review and the existing graph-equality contract unchanged.

### `scripts/wave-loader.mjs`: `epic: { id: waveId, title: goalHeading[1], body: goal.slice(goalHeading.index) },`

`body` is the half of §2's guarantee the title alone does not keep:
GOAL.md is what the plan reviewer checks a wave AGAINST, and
`auditFindings` drops any `unsatisfied_criterion` whose quote does not
appear verbatim in the epic body — so a DAG carrying only the title
makes every criterion finding undroppable-in-reverse: none can ever be
kept, and the one class of finding that predicts a green run producing
the wrong artifact is silently disabled. Sliced from the heading down,
verbatim, exactly like a task's own `body`.

### `scripts/wave-loader.mjs`: `checks: [...(task.checks ?? fallback)],`

Resolved here rather than left to `normalizeDag`, so `--dag=` and the
driver see the same commands this printed.

### `scripts/wave-loader.mjs`: `export const readWaveDirectory = (dir, options = {}) => {`

The filesystem edge. Reads, and does nothing else — no git, no writes.

BOTH SIDES OF THE SPLIT. `tasks-done/` is where the driver files a task's
file once the wave that passed it merged (§1), and the two directories are
one graph: a `blocked_by` edge naming a task whose file has moved must keep
resolving, or the first merged wave would make the directory unloadable with
a `dangling_edge` for every dependent — and a run that had merged two waves
could then never be resumed, which is the failure the wave log exists to
prevent. The split is STATUS, not membership.

Merged and sorted as ONE list rather than todo-then-done, so the DAG's task
order — which is what `waveFrontier`'s cap slices, and what makes a replayed
wave pick the same tasks as the one it replaces — does not shift as files
move between the directories.

Either side may be absent. `tasks-done/` does not exist until the first wave
merges, and `tasks-todo/` stops existing once the last file leaves it, since
git does not track an empty directory. Only the absence of both is a
directory that is not a wave directory.

@throws {Error} when the directory itself is not a wave directory

### `scripts/wave-loader.mjs`: `export const renderWaveDag = (dag, done = []) => {`

The accepted graph, for a human.

`done` is the ids already filed under `tasks-done/`. Marked rather than
hidden: they are still in the graph and still satisfy their dependents' edges
— a `validate` that printed seven tasks with five of them long since merged,
and said nothing about it, would tell an operator the same untruth the file
tree told before it started moving anything.

### `scripts/wave-loader.test.mjs`: `import test from "node:test";`

scripts/wave-loader.test.mjs — the refusal table IS the test table.

`docs/wave-mode.md` §1 lists fourteen conditions that refuse a task
directory, and `scripts/fixtures/wave/` holds one directory per condition:
`accepted/`, plus a copy of it broken in exactly one way and named for the
code that break must produce. A code with no fixture is a code nobody has
ever seen fire.

Nothing here reaches a model, git or the network — the loader is pure, which
is the property that makes this table cheap enough to be complete.

### `scripts/wave-loader.test.mjs`: `const DEFAULT_CHECKS = ["swift test"];`

The project the fixtures are written against: `task-02` and `task-03` carry
no `checks:` of their own, so the directory only loads when a `defaultChecks`
falls through to them.

### `scripts/wave-loader.test.mjs`: `assert.deepEqual(byId["task-01-model"].checks, ["swift build"]);`

`checks` on the task wins; absent falls through to the project's.

### `scripts/wave-loader.test.mjs`: `assert.deepEqual(byId["task-02-picker"].allowedPaths, [`

`owns` becomes `allowedPaths`, verbatim.

### `scripts/wave-loader.test.mjs`: `assert.equal(byId["task-02-picker"].gateAfter, true);`

`gate:` maps to the two flags the runner already reads, key-only-when-true.

### `scripts/wave-loader.test.mjs`: `assert.equal(byId["task-01-model"].title, "The repository model");`

The title is the first `# ` heading; the body is the file from it down,
verbatim — the heading line included, the frontmatter not.

### `scripts/wave-loader.test.mjs`: `test("GOAL.md's body reaches the DAG, so the reviewer's criterion audit has something to check", () => {`

§2: "GOAL.md becomes the epic body handed to the plan reviewer — the thing a
wave is checked against." A title alone does not keep that guarantee, and the
consequence is not cosmetic: `auditFindings` DROPS every
`unsatisfied_criterion` whose quoted criterion does not appear verbatim in
the epic body, so an empty body means no criterion finding can ever survive
the audit — the one class that predicts a green run producing the wrong
artifact is silently disabled while the review still reports itself clean.

### `scripts/wave-loader.test.mjs`: `assert.ok(dag.epic.body.startsWith("# Repo picker\n"));`

From the first heading down, verbatim, exactly like a task's own `body`.

### `scripts/wave-loader.test.mjs`: `const criterion = "A scaffold nobody cares about.";`

The check the audit actually performs, run here against the real quote.

### `scripts/wave-loader.test.mjs`: `test("the loader's output is something normalizeDag accepts unchanged", () => {`

The reason the loader is worth having at all: its output feeds
`afk auto --dag=` with nothing in between.

### `scripts/wave-loader.test.mjs`: `test("slug ids survive normalizeId, so the runner needs no change for them", () => {`

Verified rather than assumed (`docs/wave-mode.md` §2 asserts it): slug ids
need no runner change because `normalizeId` is `String(id)`.

### `scripts/wave-loader.test.mjs`: `const TABLE = [`

One row per code in §1's table, plus the two codes this loader adds for
conditions that table does not name (`bad_shape`, `missing_goal` — see the
header of wave-loader.mjs). `expect` is the FULL set of codes the fixture
must produce: a break that also trips a second guard is a fixture that is
broken in two ways, and the point of the table is one break per row.

### `scripts/wave-loader.test.mjs`: `["duplicate_id", ["duplicate_id", "id_mismatch"]],`

The one row that cannot be a single break. `id_mismatch` pins `id` to the
filename stem and a directory cannot hold two files with one stem, so on
the filesystem path a duplicate id ALWAYS arrives with a mismatch attached.
The guard is still load-bearing: `loadWaveDag` takes its files as an
argument, and a caller that is not a directory can hand it two of anything.

### `scripts/wave-loader.test.mjs`: `` assert.ok(refusal.file, `${fixture}: a refusal with no file: ${refusal.message}`); ``

Every refusal names the offending file. Without it an operator reading
a 3am log has a code and no place to go.

### `scripts/wave-loader.test.mjs`: `test("duplicate_id fires on its own when the ids collide without a stem mismatch", () => {`

The half of `duplicate_id` the fixture cannot isolate, driven straight at the
pure core: two files, one id, both stems matching. The guard fires alone.

### `scripts/wave-loader.test.mjs`: `const rootClaim = (owns) => {`

`owns_root` has more spellings than one fixture can carry, and the fixture
table is one break per directory. The rest are driven at the pure core.

The hole this closes: `.` normalises to the empty key, which is the whole
repository. No refusal caught it, so a task could claim the repo, race every
sibling, and load without complaint.

### `scripts/wave-loader.test.mjs`: `test("owns_root leaves a path that normalises to a real subdirectory alone", () => {`

A repo-relative path that is not the root still loads: a guard that refuses
`docs/picker.md` because it once had a `..` in it is worse than the hole.

### `scripts/wave-loader.test.mjs`: `` test("owns_escape still owns the entries that leave the repo, and keeps a leading `/`", () => { ``

The two are different problems and must keep the code that names each
accurately: escaping the root is not claiming it. A leading `/` is the input
both descriptions fit — absolute, and normalising to nothing — and
`owns_escape`, the older and more specific reading, keeps it, so no one break
ever produces two codes.

### `scripts/wave-loader.test.mjs`: `test("one malformed file refuses the whole directory", () => {`

A malformed file refuses the WHOLE directory, not just itself. The break in
`unknown_key/` is in one of three files; nothing loads.

### `scripts/wave-loader.test.mjs`: `assert.equal(ownsOverlap("Sources/Feature/", "Sources/Feature/View.swift"), true);`

§1's own examples.

### `scripts/wave-loader.test.mjs`: `assert.equal(ownsOverlap("Sources/Feature", "Sources/Feature/"), true);`

The trailing slash is punctuation, not meaning.

### `scripts/wave-loader.test.mjs`: `assert.equal(ownsOverlap("Sources/Feature", "Sources/FeatureFlags"), false);`

A shared string prefix that is not a shared directory is NOT a collision:
a raw startsWith would refuse a pair that never touches one file.

### `scripts/wave-loader.test.mjs`: `assert.equal(ownsOverlap("./docs/picker.md", "docs/picker.md"), true);`

Two spellings of one file are one claim. Without this, a pair that races
for the same bytes loads clean and surfaces as a 3am merge conflict.

### `scripts/wave-loader.test.mjs`: `assert.equal(ownsOverlap("./docs/picker.md", "docs/other.md"), false);`

And a normalisation that is too eager is just as wrong.

### `scripts/wave-loader.test.mjs`: `assert.equal(load("accepted").ok, true);`

The accepted fixture already relies on it: task-02 owns
`Sources/Model/Repository.swift`, inside task-01's `Sources/Model/`, and
depends on task-01. Loading it proves the direct case.

### `scripts/wave-loader.test.mjs`: `const goal = "# Chain\n";`

The transitive case, which a direct-edge check would refuse: c → b → a,
and a and c share a path with no edge between them.

### `scripts/wave-loader.test.mjs`: `const broken = loadWaveDag({`

Break only the transitive edge and the same pair collides.

### `scripts/wave-loader.test.mjs`: `const refused = load("accepted", { defaultChecks: [] });`

§2's guarantee is that any graph this PRINTS is one `normalizeDag` accepts,
and `normalizeDag` throws on a task with no checks. So an empty fallback
refuses here rather than emitting a graph the runner would reject later —
`afk validate`'s tolerance of a missing config is deliberately not copied.

### `scripts/wave-loader.test.mjs`: `assert.equal(`

The task that carries its own `checks:` is not implicated.

### `scripts/wave-loader.test.mjs`: `const { dag } = load("accepted", { waveId: "wave-03" });`

And whatever this DOES print survives normalizeDag, for every fixture that
loads at all — the property, not one example of it.

### `scripts/wave-loader.test.mjs`: `` for (const task of dag.tasks) assert.ok(task.checks.length > 0, `${task.id} has no checks`); ``

The runner's own .afk-setup/config.yaml supplies the fallback checks, so
the two tasks without their own still resolve to something.

### `scripts/wave-loader.test.mjs`: `assert.equal(result.stderr, "", result.stderr);`

Refusals go to stdout: a supervising agent reads stdout, and a decline it
cannot see is a command that failed for no stated reason.

### `scripts/wave-loader.test.mjs`: `` test("`afk wave validate` refuses a task that claims the whole repository", () => { ``

The refusal table is the contract `coduo-tasks` authors read, and a refusal
only exists if the CLI they run actually prints it and exits non-zero.

### `scripts/wave-loader.test.mjs`: `` test("`--json` stays parseable in a repo with no .afk-setup/config.yaml", () => { ``

The note about a missing config is friendly on the human stream and a syntax
error on the parsed one.

### `scripts/wave-loader.test.mjs`: `` test("`afk wave run` refuses with a reason rather than printing usage", () => { ``

The driver has landed (docs/wave-mode.md §4), so `run` no longer refuses by
name. What it must still never do is print usage and exit as if the verb were
a typo: its refusals name what is missing. Its own behaviour is covered in
scripts/wave-driver.test.mjs.

### `scripts/wave-loader.test.mjs`: `const splitFixture = (names) => {`

The todo/done split (§1, "the split is status, not membership")

The interaction that makes this load-bearing rather than cosmetic: the driver
files a passed task's file under `tasks-done/` when its wave merged, and a
loader scoped to `tasks-todo/` alone would then read `blocked_by:
[task-01-model]` on a task whose dependency is no longer in the directory it
can see. That is `dangling_edge`, which refuses the WHOLE directory — so a
run that had merged two waves could never be resumed, which is the exact
failure the wave log exists to prevent.

### `scripts/wave-loader.test.mjs`: `const splitFixture = (names) => {`

A copy of the `accepted` fixture with `names` moved into `tasks-done/`.

### `scripts/wave-loader.test.mjs`: `const dir = splitFixture(["task-01-model.md"]);`

task-01-model is task-02-picker's `blocked_by`. Filing it is exactly the
move that would strand the dependent behind a dangling edge.

### `scripts/wave-loader.test.mjs`: `const dir = splitFixture(["task-01-model.md", "task-03-docs.md"]);`

`waveFrontier` slices the cap in DAG order and `docs/wave-mode.md` §4 leans
on that order being "stable across runs". Todo-then-done concatenation
would reorder the graph every time a file moved.

### `scripts/wave-loader.test.mjs`: `const dir = splitFixture(["task-01-model.md", "task-02-picker.md", "task-03-docs.md"]);`

Git does not track an empty directory, so `tasks-todo/` stops existing once
the last file leaves it. A loader that required it would refuse the
directory of a run that finished.

### `scripts/wave-loader.test.mjs`: `const dir = splitFixture([]);`

The corruption the driver refuses to repair by deleting: `x.md and x.md
both claim id x` would send an operator hunting a file that does not exist.

### `scripts/wave.mjs`: `import { existsSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";`

`afk wave` — the wave-mode entry point (`docs/wave-mode.md`).

Two verbs. `validate` refuses or prints the accepted graph and creates
NOTHING: no branch, no worktree, no `.afk/`. `run` is the driver of §4 — a
serial loop of waves over the frozen graph, each one an `afk auto` run in its
own worktree, fast-forwarded onto the base branch only when the wave finished
and the ancestor assertion holds.

`validate` is what `coduo-tasks` must exit 0 on before it is finished, which
is what makes the authoring rules mechanical instead of aspirational.

THIS FILE IS THE EFFECTS EDGE. Every decision the driver makes — the
frontier, the cap, whether a plan-review verdict blocks the run, the
fast-forward permission, the halt rule, the digest — is a pure function in
`scripts/wave-driver.mjs`, tested with no repo, no git and no agent run. What
is here is git commands, file writes, and two subprocesses. When something
below looks like a judgment, it is in the wrong file.

### `scripts/wave.mjs`: `let setup = null;`

The project's `worktreeSetup.teardown` reaches each lane here too (#109):
a stop from outside the driver is the R11 path, and the simulator a lane's
check booted outlives the builder either way. A config that will not load
costs the hooks, not the stop.

### `scripts/wave.mjs`: `const config = existsSync(configPath(root)) ? loadConfig(root) : null;`

No config is the same as a config supplying no `defaultChecks`: every task
without its own `checks` is ungateable, and says so. `afk validate`
tolerates a missing config; this must not, because the graph it prints is
meant to be handed to `afk auto --dag=` unchanged, and that path throws on
a task with no checks.

### `scripts/wave.mjs`: `if (!config && !json) {`

Not under `--json`: that stream is parsed, and a friendly note on it is a
syntax error at the caller.

### `scripts/wave.mjs`: `console.log(json ? JSON.stringify({ ok: false, refusals: result.refusals }, null, 2) : renderRefusals(result.refusals));`

Refusals to STDOUT, like every other refusal in this runner: a supervising
agent reads stdout, and a decline it cannot see is a command that failed
for no stated reason. `--json` still emits them, so a caller has one shape
to read whichever way it went.

### `scripts/wave.mjs`: `export const listTaskFiles = (waveDir, side) => {`

One side of the todo/done split, tolerating its absence.

Neither directory is guaranteed to exist at any given moment: `tasks-done/`
appears at the first merged wave, and `tasks-todo/` disappears when the last
file leaves it, because git does not track an empty directory. A `readdirSync`
that threw here would take the night down between the fast-forward and the
commit, which is the worst possible place to lose it.

### `scripts/wave.mjs`: `export const fileDoneTasks = ({ git, root, waveDir, names, say }) => {`

File the passed tasks' markdown under `tasks-done/`.

`git mv`, not `renameSync`: the files are tracked, and the move has to be a
staged rename so the bookkeeping commit below records it as one rather than
as a delete and an add. A mv that fails is reported and skipped — the tree is
a rendering of the log, and a rendering that is one file stale must never be
a reason to lose a wave that merged.

### `scripts/wave.mjs`: `` throw new Error(`${path} is unreadable (${error.message}) — it is the driver's only memory across a wave boundary, and starting fresh would re-run merged work. Fix or delete it deliberately.`); ``

Fail closed. A corrupt log is the ONLY record of what crossed the last
wave boundary, and treating it as empty re-runs merged work against a
base branch that already has it.

### `scripts/wave.mjs`: `export const waveTaskResults = (runRoot, taskIds) => {`

A wave's per-task result, read off the run's own state (`.afk/state.json`).

`passed` is the runner's terminal success state and the only outcome that
lets a dependent start (CONTEXT.md). Everything else is recorded verbatim so
the digest can say `blocked` rather than flatten it to "failed", but only
`passed` counts anywhere a decision is made.

### `scripts/wave.mjs`: `} catch {}`

no state: the run never started, and every task reads as unattempted

### `scripts/wave.mjs`: `export const collectFailureEvidence = (runRoot, results) => {`

The failing attempts' evidence, read BEFORE `.afk/` is archived.

§4: "the failing attempts' evidence is copied into the digest before
archiving, or a dead task's reason is in a directory nobody opens." The shape
is `renderPriorAttempts`' (worker.mjs) — the first failing check's command
and output, and when no check failed, the fact that the agent process itself
is what went wrong. Same reason, too: a suite stops at its first failure and
carrying the rest is the 1.3M-token death AGENTS.md failure mode 5 records.

### `scripts/wave.mjs`: `reason: failed?.timedOut ? checkFailureReason(failed) : null,`

A timed-out check is not a red one, and the digest is the surface a
human actually reads in the morning: `First failing check: swift
test` sends them looking for a broken assertion when what fired was
the bound (#70). Same split as `renderPriorAttempts` in worker.mjs —
named for a timeout, untouched for a real failure.

### `scripts/wave.mjs`: `export const collectBrokerDenials = (runRoot, results) => {`

Each task's permission-broker denials across all its attempts, read BEFORE
`.afk/` is archived, for the digest's task rows (#53). A denial is one refused
tool call and the lane carries on, so without this nobody learns it happened.
Only tasks with at least one denial appear.

### `scripts/wave.mjs`: `const taskDir = dirname(builderRunDir(runRoot, id, 1));`

Every builder-N dir on disk, not 1..attempts: an infra or auth failure
zeroes the attempt counter, and the dirs from before it still count.

### `scripts/wave.mjs`: `continue;`

Fails OPEN: an unreadable record undercounts that attempt's denials
rather than stopping the digest. The count is advisory — a denial
never failed the lane — so a missing number costs a line, not a gate.

### `scripts/wave.mjs`: `` if (run(`cp -R ${shellQuote(source)} ${shellQuote(resolve(target, entry))}`).status !== 0) continue; ``

The wave worktree lives under ~/.afk-claude/epics and the repo may be on
another filesystem, where rename() is EXDEV. Copy, then remove — never
remove without copying.

### `scripts/wave.mjs`: `const WAVE_EVIDENCE = [PROGRESS_FILE, PROGRESS_DIR, ".afk-runs"];`

The run evidence `flushStatuses` commits from the FAILURE paths too, which
`archiveWaveRun` does NOT cover: it lives on the wave BRANCH, not under
`.afk/`. An all-failed wave never fast-forwards, so its branch is the only
copy — and the teardown that runs BECAUSE the wave failed then deletes it,
erasing the night's own account of why every lane died (#96). Copied (not
moved: the worktree is about to be removed anyway) into the same archive dir
before the branch and worktree go. `docs/progress.md` is what `flushStatuses`
commits from the failure paths; `.afk-runs` is kept for a lane's
`ACTION-REQUIRED.md` and for waves from before #106, when the integration
verification was committed there too. The force-tracked ledger keeps its
copy on the base, so it is left out.

Both progress paths (#122). A wave run carries an epic id like any other —
`epic: { id: waveId }`, stamped by the loader and re-stamped per wave below —
so its table is `docs/progress/wave-01.md` and the DIRECTORY is what has to be
archived. The shared file is kept beside it for waves recorded before this,
and for a project whose own `docs/progress.md` rode the branch. `cp -R` takes
a directory as happily as a file, and a path that does not exist is skipped.

### `scripts/wave.mjs`: `` const staging = `${dest}.incoming`; ``

Copy beside the destination and swap, rather than clearing it first.
Both halves are load-bearing:

  the swap — `cp -R dir dest` NESTS when dest exists, so a second archive
  to one target left `docs/progress/progress`, which reads as evidence of
  nothing. Reachable only since this list grew a directory entry (#122).

  the staging path — clearing dest first is destructive on the failure
  path: a `cp` that then errors has deleted the only copy of an all-failed
  wave's tables, which is the ONE case this function exists for. FAIL
  DIRECTION: a failed copy leaves the previous archive exactly as it was
  and reports the entry as not moved.

### `scripts/wave.mjs`: `rmSync(staging, { recursive: true, force: true });`

A partial copy is still a copy: `cp -R` over an unreadable directory
creates the destination and THEN fails, so leaving it would strand an
empty `<entry>.incoming` beside the real archive on every retry.

### `scripts/wave.mjs`: `const afkEntry = () => resolve(dirname(fileURLToPath(import.meta.url)), "..", "afk.mjs");`

The nested `auto` dispatcher is always this same shared entry point. The
backend rides in AFK_BACKEND — set by whichever executable started this wave
— and `main` resolves it from there, so `afk-codex wave` gets a Codex `auto`
and `afk wave` a Claude one without wave picking an executable of its own.

### `scripts/wave.mjs`: `const spawnWavePlanReview = async ({ root, config, dag, runDir, say }) => {`

The semantic tier, ONCE PER RUN over the WHOLE frozen graph (§2). One
read-only agent at the project root.

Runs at `root`, not in a worktree, because there is no worktree yet — that is
the whole point of where it sits, and it is also where the epic path runs it
(`plan-review.mjs`: "it runs at the project root").

WHY NOT PER WAVE. It was per wave, and the first live run proved that wrong
in one shot: `wave-01`'s prompt carried three root tasks and the whole of
GOAL.md, and the reviewer refused with `unsatisfied_criterion` — "no child
task builds the CLI wire" — for a CLI that is `task-06-cli` in wave 3. It was
right about what it was shown and wrong about the project. Reviewing one
slice of a graph against the whole goal structurally guarantees that refusal
on wave 1 of any project whose goal needs more than one wave, and no wording
of GOAL.md fixes it: the missing tasks are missing from the prompt, not from
the directory. §4 already freezes the graph at t0, so the decomposition never
changes between waves — one review answers the question for every wave, and
each later re-ask would have strictly less information than the first.

What it is given, and why:

- `epic.body` is GOAL.md, carried onto the DAG by the loader. §2: without it
  review has only the tasks, and `auditFindings` has no body to check an
  `unsatisfied_criterion` quote against, so no such finding could ever be
  kept.
- the children are EVERY task in the directory, with their real `dependsOn`
  from the frozen graph — not a wave's slice, and not the stripped edges the
  run is handed. Stripping is a scheduling fact (a wave's dependencies are
  already merged onto the base it was cut from); telling the reviewer a
  dependent is a root would invite a `missing_dependency` for an artifact
  that is already on the branch.
- `metrics` is null. `graphMetrics` computes depth and blast radius from an
  `afk:` block keyed by issue numbers (`epic-spec.mjs`), which a task
  directory is not; porting it to this shape is a change of its own and is
  listed under "Open" in `docs/wave-mode.md`. `planReviewPrompt` omits the
  line when the row is absent. Note that the old justification — a wave has
  no internal edge, so every row would read depth 0 — died with the per-wave
  review, and is not the reason any more.
- `started` is empty, and now trivially so: the review runs before the first
  branch is cut, so nothing in the graph has been built. It exists to release
  the `unsatisfied_criterion` block once the repair is no longer free, and at
  this point every repair is free.

Body budgets, checked rather than assumed: `EPIC_BODY_BUDGET` is 24_000 and
`TASK_BODY_BUDGET` 9_000, applied per body — so a directory of N tasks is
bounded at 24_000 + N × 9_000 characters of body text. `clip` truncates
loudly above that rather than dropping or overpaying. See the arithmetic in
`docs/wave-mode.md` §4 for where that starts to strain.

### `scripts/wave.mjs`: `say(renderPlanReview(outcome));`

`planReviewDecision` reads three fields — `ok`, `status`, `message` — and the
outcome carries more: the kept findings, the ones the graph refuted, the
warnings the operator is accepting by letting the wave run, and where the
decision record was appended. None of them change the verdict, and all of
them are the operator's only account of what was reviewed. `cliEpic` prints
exactly this; a wave that swallowed it would make an accepted warning
indistinguishable afterwards from one nobody read. Printed here rather than
in the loop so it stays on the effects side of the seam.

### `scripts/wave.mjs`: `export const cliWaveRun = async ({`

The loop of §4. Serial, one wave at a time, `--worktree` always, so the main
checkout stays on the base branch and belongs to the driver alone.

Every `io` entry is an effect and is injected so the loop is exercisable
without an overnight run.

### `scripts/wave.mjs`: `let loaded;`

The graph is FROZEN here, at t0, and never re-read (§4). A driver that
re-read the directory each wave would schedule an agent's excuse for not
doing the work, and the graph would stop being finite.

### `scripts/wave.mjs`: `const frozenFiles = listTaskFiles(waveDir, "tasks-todo");`

Follow-up detection compares `tasks-todo/` against itself over the wave, so
it is the todo side alone: a file the driver FILED under `tasks-done/` left
this list by leaving the directory, and a file an agent WROTE joined it.

### `scripts/wave.mjs`: `` say(`WAVE: this checkout is on \`${head}\`, not \`${base}\`. The driver owns the base checkout — check it out, or pass the branch you are on.`); ``

Fail closed. The driver commits the log and the digest to the base branch
and moves its ref; doing either from a checkout on another branch writes
the night's record somewhere nobody will look for it.

### `scripts/wave.mjs`: `const driverOwned = [relative(root, waveLogPath(waveDir)), "docs/afk-runs/"];`

The two records the driver itself leaves uncommitted between waves: a
withheld wave deliberately parks its log and digest in the working tree for
the next merged wave to carry, so neither may block a resume, and neither
belongs in the boundary stash below — the driver rewrites both immediately
after the reset.

### `scripts/wave.mjs`: `const trackedDirty = () =>`

Both places that ask "what tracked change is in the way?" ask it the same
way. They did not: one parsed porcelain here and the other in the driver,
and the driver's copy turned `R old -> new` into a pathspec git rejects, so
a mid-wave `git mv` failed the boundary stash and stranded the wave.

### `scripts/wave.mjs`: `const dirty = trackedDirty();`

The fast-forward brings this checkout back to the moved ref with a
`reset --hard`, so a tracked modification the driver did not write would be
destroyed hours into the night. Refuse before anything is created — an edit
that exists BEFORE the run can simply be committed, which is the cheapest
outcome for everyone. An edit made DURING the run has no such window (a
commit on the base strands the wave), and is carried across the boundary
instead; see the stash at the fast-forward.

### `scripts/wave.mjs`: `if (!log.planReview) {`

THE SEMANTIC TIER, AND THE LAST LINE BEFORE THIS RUN CREATES ANYTHING.
Everything below — the branch, the worktree, the lane — is downstream, so a
contradiction here costs one short read-only session and leaves the
repository exactly as it was. Same ordering as `cliEpic`, and for the same
reason: `plan-review.mjs`'s governing sentence is "a contradiction aborts
before any branch or worktree exists". It sits above the loop rather than
inside it because the graph is frozen at t0 (§4): the decomposition the
reviewer judges is the same one at wave 5 as at wave 1, and a per-wave
review re-asked that fixed question while showing it strictly less each
time — see `spawnWavePlanReview` for the run this cost.

`log.planReview` is the memory. It is TOP-LEVEL, not a field on a wave
record: the thing reviewed is the whole frozen graph, which is a property
of the run, and hanging it off `waves[0]` would imply the answer could
differ between waves. It rides the same `atomicWrite` as the first wave's
record, so a run that dies before any wave is recorded re-reviews on the
next attempt — the safe direction, and the same one a log written by a
build from before this field takes.

### `scripts/wave.mjs`: `const recorded = (log.waves ?? []).find((wave) => wave.id === id);`

Resume re-uses the recorded checkpoint: §3's "anything else re-runs from
its recorded baseSha". A replayed wave that re-cut its branch from a
moved base would silently change what it was reviewed against.

That holds only while there is something to be consistent WITH. A wave
that recorded no passed task put no lane merge on its branch, so pinning
the replay to its recorded sha protects nothing and pins the staleness
instead: quillnote wave-31 died at the baseline, two repair commits
landed on `main`, and the replay ran at the sha from before them and
could never be fast-forwarded (#74). Such a wave is re-cut from the base
as it stands now, which is where the repairs are.

### `scripts/wave.mjs`: `const waveTaskSpecs = dag.tasks.filter((task) => taskIds.includes(task.id));`

The wave's tasks as the frozen graph states them. The stripped-edge copy
the run is handed is built further down.

### `scripts/wave.mjs`: `` const branchSha = git(root, `rev-parse --verify --quiet ${shellQuote(`refs/heads/${id}`)}`).stdout.trim(); ``

Cut the branch, reuse it on a real replay, or clear a stale one. `-B` is
still deliberately not used — see `waveBranchDecision` for what the four
answers are and which failure each of them is avoiding. Adopting an
existing branch silently, which is what this used to do, is the one
answer that had to go.

### `scripts/wave.mjs`: `const branchAheadOf = (from, sha) => {`

The evidence a missing wave-log record cannot give: does this branch hold
a commit the base branch does not? Fails CLOSED — a `rev-list` that could
not run answers "yes, it carries something", because the decision that
consumes this deletes the branch when the answer is no.

### `scripts/wave.mjs`: `const branchWorkAheadOf = (from, sha) => {`

The narrower question, and the one that separates a crash-resume from a
stranger's branch: of those commits, did any touch a path a reviewer
read? `flushStatuses` commits progress, the ledger and the per-task
verification from the FAILURE paths too, so "ahead of base" alone is true
of every resume after a lane failed. Same path list as
`markStaleEvidence` in verifier.mjs, for the same reason.

Fails CLOSED, like the count above: a `log` that could not run, or commits
whose paths it did not print (a merge shows none), answers "yes, somebody's
work" — the caller deletes the branch when the answer is no.

### `scripts/wave.mjs`: `hasRecord: Boolean(recorded),`

Whether the log has anything to say about this wave at all, kept apart
from what it says. `waveHasMergedWork(undefined)` is false, and a cut
that could not tell those two apart deleted a branch it had no evidence
about — which is the salvage procedure's branches and a human's own.

### `scripts/wave.mjs`: `const cleared = removeWaveRefs({ git, root, branch: id, removeWorktree });`

Worktree, then prune, then branch — and verified, because `branch -D`
fails quietly while a worktree still holds the ref, and cutting after a
delete that did not happen is the adoption all over again.

### `scripts/wave.mjs`: `if (!cleared.worktreeGone)`

A worktree the recreate could not shed is not fatal — the branch is gone
and the cut proceeds — but it must not be swallowed: it is a directory a
human has to clear, and the makeWorktree below may collide with it (#96).

### `scripts/wave.mjs`: `dependsOn: [],`

The wave IS the disjoint set: its tasks' dependencies all passed in an
earlier wave and are already on the base branch this one was cut from.
Carrying the edges would leave every task blocked on a task the run
has never heard of.

### `scripts/wave.mjs`: `const results = waveTaskResults(worktree, taskIds);`

--- everything below runs whatever the run's exit status was: a run that
--- died still has a state file, evidence and a branch worth reading.

### `scripts/wave.mjs`: `const closeoutGate = readCloseoutGate(worktree, id);`

The only evidence that this wave's TIP was checked: the closeout's fix
pass commits after the wave's own gates have passed. Read here, beside the
verifier, because `archiveWaveRun` below moves `.afk/` out of the
worktree — and for the last wave of a run nothing else ever closes that
gap (#78).

### `scripts/wave.mjs`: `const waveTasks = mergeWaveTasks(recorded?.tasks, results);`

A replayed wave keeps what its first run achieved: the frontier only
scheduled what had not passed, so `results` names fewer tasks than the
record it replaces.

### `scripts/wave.mjs`: `divergence: {`

Read whether or not it is used: the refusal is the one moment the two
shas matter, and reconstructing them afterwards from the ledger is what
#74 cost a morning.

### `scripts/wave.mjs`: `const status = git(root, "status --porcelain -z").stdout;`

A human's uncommitted edit to a TRACKED file, made during the wave, is
carried across the boundary rather than run over. The `reset --hard`
below used to discard it with no error — twice in one night on
quillnote, and one of the two was the `blocked_by` edge repairing an
`owns` collision, so losing it also stopped the next cut (#72).
Committing is not the alternative the human has: a commit on the base
mid-wave breaks the ancestor assertion and strands the wave.

Stashed BEFORE `update-ref`, while HEAD is still the sha the edit was
made against; a stash taken after the ref moved would diff against the
whole wave. Pathspec-limited, so the driver's own withheld records stay
where they are and untracked files are never touched (failure mode 2).

FAIL DIRECTION: closed on capture, open on restore. A stash that cannot
be TAKEN aborts the fast-forward, because moving the ref anyway is the
data loss this exists to prevent. A stash that cannot be POPPED — the
wave changed the same file — leaves the tree clean at the new HEAD and
NAMES the stash: the edit is a real commit in the object store either
way, and a tree left in conflict would refuse every remaining wave.
One status snapshot answers both "what tracked change is in the way?"
and "which untracked file will the tip overwrite?" — the same way the
boundary already asks the tracked question, not a second `git status`.

### `scripts/wave.mjs`: `const collided = dirtyBlockers(parseStatusPaths(status), driverOwned)`

`reset --hard` leaves untracked files alone (failure mode 2) EXCEPT
where the wave tip tracks the same path, which it then silently
overwrites (#91). A human and a lane working from the same task list
write the same new path; the human's untracked copy has to be carried
too, with `-u` so the stash captures it — a plain pathspec stash skips
untracked files. A non-colliding untracked file (a lane's follow-up
draft) matches no wave-tip path and is left where it was written.

### `scripts/wave.mjs`: `` const move = git(root, `update-ref ${shellQuote(`refs/heads/${base}`)} ${shellQuote(id)}`); ``

The ancestor assertion above is the whole safety mechanism. `update-ref`
with no `--force` anywhere: if anything moved the base since the check,
git refuses and so do we.

### `scripts/wave.mjs`: `git(root, "reset --hard HEAD");`

The main checkout is ON `base`, so the ref move left its index behind.

### `scripts/wave.mjs`: `const survives = taskIds.some((taskId) => isTerminal(afterLedger, taskId));`

A wave that reached no terminal task outcome puts no lane commit on its
branch to keep, and a branch that survives is one the next cut can adopt
at a base the repairs have since moved past (#74) — so it is removed:
worktree, prune, branch, each verified, because `git branch -D` fails
quietly while a worktree holds the ref. But "no lane commit" is NOT "no
evidence": `flushStatuses` commits the failure forensics on that branch
too, and removing the branch is the only-copy deletion #96 fixes — so the
evidence is archived out FIRST. A wave that DID produce terminal work
keeps its branch for a human, which is what the ancestor refusal promises.

### `scripts/wave.mjs`: `` say(`WAVE: ${id}'s worktree could not be removed: ${cleared.notes.join("; ")}.`); ``

Not fatal, and never was: a worktree that will not go is not worth
losing the night over. It is said out loud rather than swallowed.

### `scripts/wave.mjs`: `if (fastForward.allowed) {`

The log and the digest are the night's record and they go onto the base
branch, not into `.afk/`, because `.afk/` is archived and the base branch
is what the morning opens.

ONLY WHEN THE WAVE MERGED, and this is not tidiness. §3 resumes an
unfinished wave "from its recorded baseSha", and a commit here would move
the base branch past that sha — so the ancestor assertion on the replay
would fail against a base the driver itself moved, and the wave could
never land however many times it was re-run. A withheld wave leaves its
log and digest in the working tree instead, where `git status` shows them
and the next merged wave commits them along with its own.

The task files move on the same condition and in the same commit. §1's
directory contract makes `tasks-done/` the tree's rendering of what
finished, and the tree is what a human reads at a glance in the morning —
seven files still sitting in `tasks-todo/` after two merged waves says
nothing happened. It rides THIS commit rather than the integration merge:
a lane merge is the work, and a file being filed is bookkeeping about the
work, the same class as the log and the digest beside it. And it is bound
by the same "only when the wave merged" rule for the same reason — an
unconditional commit here moves the base past the `baseSha` a replay
resumes from, and the wave could then never land.

### `scripts/wave.mjs`: `const paths = [`

NAMED PATHS, NEVER DIRECTORIES. `git add tasks/tasks-todo` sweeps every
UNTRACKED file under it, and on quillnote that put two unreviewed
agent-authored draft task files into the history under the human's
name, in a commit whose message says only that a wave merged (#72).
What the driver owns is enumerable and is enumerated here: the log, one
digest per wave it has recorded — a withheld wave's digest is still
waiting to be carried — and the exact two paths of each file it just
moved. Anything else in those directories belongs to whoever wrote it.

### `scripts/wave.mjs`: `...filed.flatMap((name) => [join(waveDir, "tasks-todo", name), join(waveDir, "tasks-done", name)]),`

Both sides of every rename: the todo path no longer exists in the
tree and has to be named for the deletion to be recorded.

### `scripts/wave.mjs`: `const present = paths.filter((path) => existsSync(path));`

`git add` takes only what is still on disk. A single pathspec matching
nothing makes it stage NOTHING — so naming the gone half of a rename
here silently loses the untracked digest, and the commit that needed it
fails for a reason two steps away. `git mv` already staged that half.

### `scripts/wave.mjs`: `if (commit.status !== 0)`

Said out loud rather than swallowed: the wave is already on the base
branch at this point, so a lost bookkeeping commit does not lose work —
it loses the night's record, and silently, which is how it stays lost.
