# The stop forecast

Decisions behind scripts/forecast.mjs and its tests: forecasting the stops an epic will make before the owner leaves. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/forecast.test.mjs`: `import test from "node:test";`

scripts/forecast.test.mjs — the stop forecast (#191, epic #190).

The pure module is called directly; `afk validate` and `afk epic` are spawned
through afk.mjs with `gh` and `claude` replaced by scripts on PATH, so nothing
here reaches the network or a model. The fake `claude` answers the plan
review with no findings and records that it ran.

## `scripts/forecast.test.mjs`: `const blockFor = ({ stops = null, gate204 = "before" } = {}) => [`

Eight tasks. #204 is a `gate: before` root with two transitive dependants
(#205, then #208); #211 is a `gate: after` leaf. Nothing else is gated.

## `scripts/forecast.test.mjs`: `assert.equal(fx.agentRan(), false);`

Plain validate is offline and token-free: the plan reviewer never ran.

## `scripts/forecast.mjs`: `export const LAUNCH_STATUSES = ["pre-launch", "launched"];`

scripts/forecast.mjs — the stop forecast (epic #190, #191).

Every place a run will wait for a human, what waits behind it, and the answer
the epic recorded for it. `afk validate` and `afk epic` print it; the launch
row in docs/measure carries it (scripts/measure.mjs).

Pure: no model, no network, no file. Input is the parsed `afk:` spec (or a
DAG, which the measurement module holds) and the project's AFK config.

The gate computation — which tasks are gated, and which tasks wait behind
each — lives here and only here. scripts/measure.mjs imports it for the
launch row's `humanGates`, so the forecast and the row cannot disagree about
what a gate blocks.

An answer changes no scheduling. `park` and `delegate` both still park; this
module records what the human decided, it never releases a gate.

## `scripts/forecast.mjs`: `export const gateOf = (task) =>`

`before`, `after` or null. Reads a DAG task (`humanGated`/`gateAfter`) or a spec task (`gate`).

## `scripts/forecast.mjs`: `const tasksOf = (source) =>`

One task list for both inputs: the spec's `tasks:` mapping (`depends_on`,
`gate`) and a DAG's `tasks` array (`dependsOn`, `humanGated`/`gateAfter`).

## `scripts/forecast.mjs`: `export const dependentsOf = (tasks, id) => {`

Every task that depends, directly or not, on `id`.

## `scripts/forecast.mjs`: `export const declaredGates = (source) => {`

The declared gates and what each one blocks. `gate: before` holds the task
itself and everything behind it; `gate: after` lets the task run and holds
what depends on it, and the close.
@param {{tasks: object[]|object}} source a DAG or a parsed `afk:` spec
@returns {{taskId: string, gate: "before"|"after", blocked: string[]}[]}

## `scripts/forecast.mjs`: `export const parseStopAnswer = (value) => {`

One `stops:` value, parsed. Null for anything that is not a valid answer;
`validateStops` says why.
@returns {{kind: "park"}|{kind: "last"}|{kind: "delegate", condition: string}|null}

## `scripts/forecast.mjs`: `export const launchStatusOf = (config) => {`

The project's launch status, read off the loaded config object. A missing
key is treated as `launched`, and says so: the safe reading of an unknown
audience is that there is one.
@returns {{value: string, declared: boolean}}

## `scripts/forecast.mjs`: `export const validateStops = (spec) => {`

The `stops:` rules that need the graph. Errors refuse the epic; the one
warning does not, because the plan reviewer may raise a stop later.
@returns {{errors: object[], warnings: object[]}} entries shaped like validateEpicSpec's

## `scripts/forecast.mjs`: `export const buildForecast = ({ spec, config = null }) => {`

The stop forecast.
@param {{spec: object, config: object|null}} input `spec` is the parsed
  `afk:` block or a DAG; answers come from its `stops:` key when it has one

## `scripts/forecast.mjs`: `export const withReviewStops = (forecast, { spec, findings = [] }) => {`

The forecast with the plan reviewer's `needs_human` findings added as stops.
Each holds its task and every transitive dependant, and takes its answer from
`stops:` like a gate. One stop per task: `stops:` answers per task.
@param {object} forecast from `buildForecast`
@param {{spec: object, findings: object[]}} input the kept review findings

## `scripts/forecast.mjs`: `for (const stop of added) {`

`validateStops` checks `last` against declared gates only; it runs before
the review raises these. The same rule, here: `last` cannot hold while a
task with no stop of its own waits behind it. Fails closed: the stop is
left unanswered, so `--unattended` refuses.

## `scripts/forecast.mjs`: `const STOP_LABEL = { gate_before: "gate: before", gate_after: "gate: after", needs_human: "needs_human" };`

`needs_human` is raised by the plan reviewer (scripts/plan-review.mjs), not
declared: a child issue asks for a human decision, approval or secret mid-run.

## `scripts/forecast.mjs`: `export const renderStop = (stop, total) => {`

One forecast line.

## `scripts/forecast.mjs`: `export const renderParked = (forecast) => {`

The forecast's totals line.

## `scripts/forecast.mjs`: `export const renderForecast = (forecast, { epicId, unattended = false } = {}) => {`

The validate report's "Stop forecast" section, ending with the UNATTENDED
line unless `unattended` is set — then the caller prints the verdict itself.
@returns {string[]}

## `scripts/forecast.mjs`: `export const unattendedVerdict = ({ report, review, nothing = "Nothing was created.", infisical = null, reviewAtLaunch = false }) => {`

The `--unattended` decision. Ready only when the deterministic tier passed,
the plan review passed and every stop has an answer.

Fails closed: anything it cannot confirm (no report, no review, an unanswered
stop, an expired Infisical session) refuses. A false "ready" leaves a run waiting on a human nobody warned.
@returns {{ok: boolean, line: string, reason: string|null}}

## `scripts/forecast.mjs`: `if (infisical) return refuse(infisical.replace(/\.$/, ""));`

(#210) The Infisical login line from `infisicalBlocker`, beside the agent
login the plan review just exercised: a run nobody watches must not reach
a gate whose `infisical run` has no session.

## `scripts/forecast.mjs`: `if (!review && !reviewAtLaunch) return refuse("the plan review did not run");`

`reviewAtLaunch`: this is `afk validate`, and `afk epic` reviews before it
creates anything and refuses there, so the gate still fails closed. A stop
only the review can raise shows up at launch, not here.

