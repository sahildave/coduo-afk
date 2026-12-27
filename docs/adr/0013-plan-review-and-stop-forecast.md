# 0013: Plan review and the stop forecast

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/forecast.mjs`: `import { renderLaunchStatus } from "./launch-status.mjs";`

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

### `scripts/forecast.mjs`: `export const gateOf = (task) =>`

`before`, `after` or null. Reads a DAG task (`humanGated`/`gateAfter`) or a spec task (`gate`).

### `scripts/forecast.mjs`: `const tasksOf = (source) =>`

One task list for both inputs: the spec's `tasks:` mapping (`depends_on`,
`gate`) and a DAG's `tasks` array (`dependsOn`, `humanGated`/`gateAfter`).

### `scripts/forecast.mjs`: `export const dependentsOf = (tasks, id) => {`

Every task that depends, directly or not, on `id`.

### `scripts/forecast.mjs`: `export const declaredGates = (source) => {`

The declared gates and what each one blocks. `gate: before` holds the task
itself and everything behind it; `gate: after` lets the task run and holds
what depends on it, and the close.
@param {{tasks: object[]|object}} source a DAG or a parsed `afk:` spec
@returns {{taskId: string, gate: "before"|"after", blocked: string[]}[]}

### `scripts/forecast.mjs`: `export const parseStopAnswer = (value) => {`

One `stops:` value, parsed. Null for anything that is not a valid answer;
`validateStops` says why.
@returns {{kind: "park"}|{kind: "last"}|{kind: "delegate", condition: string}|null}

### `scripts/launch-status.mjs`: `export const deriveLaunchStatus = ({ releases, paths = [] }) => {`

The launch status, derived from GitHub Releases (#105). It used to be a config
key set by hand, and it went stale in both directions.

Fails CLOSED: releases that cannot be read mean `launched`. The worse error is
merging to an app with users without a health probe; the cheaper one is asking a
pre-launch project for a probe while GitHub is down.

### `scripts/launch-status.mjs`: `const isInApp = (path, app) => {`

Anchored at the root or `apps/`, never matched anywhere in the path:
`packages/ui/calendar/` is shared code that a launched app may ship.

### `scripts/launch-status.mjs`: `if (!everyPathHasAnApp) return decide(published);`

A path outside every tagged app may reach any of them, so every release counts.
An app with no release yet cannot be told from a shared folder, so it lands here
too and reads as launched when a sibling is.

### `scripts/launch-status.mjs`: `const changed = paths.filter((path) => !isStatusFlushPath(path));`

Every epic's diff holds the runner's progress files. Counted as shared code, they
would make no epic a one-app epic.

### `scripts/forecast.mjs`: `export const validateStops = (spec) => {`

The `stops:` rules that need the graph. Errors refuse the epic; the one
warning does not, because the plan reviewer may raise a stop later.
@returns {{errors: object[], warnings: object[]}} entries shaped like validateEpicSpec's

### `scripts/forecast.mjs`: `export const buildForecast = ({ spec, launch = null }) => {`

The stop forecast.
@param {{spec: object, launch: {value: string, evidence: string}|null}} input `spec` is the parsed
  `afk:` block or a DAG; answers come from its `stops:` key when it has one

### `scripts/forecast.mjs`: `export const withReviewStops = (forecast, { spec, findings = [] }) => {`

The forecast with the plan reviewer's `needs_human` findings added as stops.
Each holds its task and every transitive dependant, and takes its answer from
`stops:` like a gate. One stop per task: `stops:` answers per task.
@param {object} forecast from `buildForecast`
@param {{spec: object, findings: object[]}} input the kept review findings

### `scripts/forecast.mjs`: `for (const stop of added) {`

`validateStops` checks `last` against declared gates only; it runs before
the review raises these. The same rule, here: `last` cannot hold while a
task with no stop of its own waits behind it. Fails closed: the stop is
left unanswered, so `--unattended` refuses.

### `scripts/forecast.mjs`: `if (stop.answer.kind !== "last") {`

`park` and `delegate` are refused on every stop the review raises. These tasks
have no gate (a gated one is already in `taken`), and an answer changes no
scheduling, so the runner builds the task while the forecast says it is held.
Seen on 2026-10-16: an ungated task answered `park` was built anyway. Refusing
a launch costs one edit to the epic; a hold that never happens costs the
decision, so this fails closed. No gate is injected: that is the author's call.

### `scripts/forecast.mjs`: `const STOP_LABEL = { gate_before: "gate: before", gate_after: "gate: after", needs_human: "needs_human" };`

`needs_human` is raised by the plan reviewer (scripts/plan-review.mjs), not
declared: a child issue asks for a human decision, approval or secret mid-run.

### `scripts/forecast.mjs`: `export const renderStop = (stop, total) => {`

One forecast line.

### `scripts/forecast.mjs`: `export const renderParked = (forecast) => {`

The forecast's totals line.

### `scripts/forecast.mjs`: `export const renderForecast = (forecast, { epicId, unattended = false } = {}) => {`

The validate report's "Stop forecast" section, ending with the UNATTENDED
line unless `unattended` is set — then the caller prints the verdict itself.
@returns {string[]}

### `scripts/forecast.mjs`: `export const unattendedVerdict = ({ report, review, nothing = "Nothing was created.", infisical = null, reviewAtLaunch = false }) => {`

The `--unattended` decision. Ready only when the deterministic tier passed,
the plan review passed and every stop has an answer.

Fails closed: anything it cannot confirm (no report, no review, an unanswered
stop, an expired Infisical session) refuses. A false "ready" leaves a run waiting on a human nobody warned.
@returns {{ok: boolean, line: string, reason: string|null}}

### `scripts/forecast.mjs`: `if (infisical) return refuse(infisical.replace(/\.$/, ""));`

(#210) The Infisical login line from `infisicalBlocker`, beside the agent
login the plan review just exercised: a run nobody watches must not reach
a gate whose `infisical run` has no session.

### `scripts/forecast.mjs`: `if (!review && !reviewAtLaunch) return refuse("the plan review did not run");`

`reviewAtLaunch`: this is `afk validate`, and `afk epic` reviews before it
creates anything and refuses there, so the gate still fails closed. A stop
only the review can raise shows up at launch, not here.

### `scripts/forecast.test.mjs`: `import test from "node:test";`

scripts/forecast.test.mjs — the stop forecast (#191, epic #190).

The pure module is called directly; `afk validate` and `afk epic` are spawned
through afk.mjs with `gh` and `claude` replaced by scripts on PATH, so nothing
here reaches the network or a model. The fake `claude` answers the plan
review with no findings and records that it ran.

### `scripts/forecast.test.mjs`: `const blockFor = ({ stops = null, gate204 = "before" } = {}) => [`

Eight tasks. #204 is a `gate: before` root with two transitive dependants
(#205, then #208); #211 is a `gate: after` leaf. Nothing else is gated.

### `scripts/forecast.test.mjs`: `assert.equal(fx.agentRan(), false);`

Plain validate is offline and token-free: the plan reviewer never ran.

### `scripts/plan-review-gate.test.mjs`: `import test from "node:test";`

scripts/plan-review-gate.test.mjs — the plan reviewer's findings have
consequences, which is the thing six live epics proved they did not.

Sibling to scripts/plan-review.test.mjs, which covers the prompt, the parse,
the audit and the transport. This file covers only the two properties added
after the overnight run:

  1. an `unsatisfied_criterion` naming a task that has not started BLOCKS, and
     the model's `severity` dial cannot talk it down;
  2. every finding that does not block leaves a written decision behind.

Nothing here spawns a process or reaches the network: the pure seams are
called directly, and `runPlanReview` is driven through its injected `exec`.

### `scripts/plan-review-gate.test.mjs`: `const DAG = {`

Epic #5's shape, reduced: a shared module, then two screens repointed at it,
and no task that deletes the originals.

### `scripts/plan-review-gate.test.mjs`: `const verdict = verdictOf([criterionFinding({ severity: "warning" })], new Set());`

Epic #5 verbatim: this exact finding arrived as advisory, was correct, and
changed nothing. `severity` is the model's confidence, not its authority.

### `scripts/plan-review-gate.test.mjs`: `const started = new Set(["34", "37", "38"]);`

The repair is "put the criterion back on the task". Once every task it names
has run, that repair does not exist, and this project has no plan-review
override — blocking forever would leave a restart with no move at all.

### `scripts/plan-review-gate.test.mjs`: `const storeReview = ({ storePath, findings, epicBody = EPIC_BODY, dag = DAG }) => {`

---------------------------------------------------------------------------
5 — a stable verdict: a refusing finding is carried forward until its quoted
    text is edited out or its task leaves the graph
---------------------------------------------------------------------------

### `scripts/plan-review-gate.test.mjs`: `const run2 = await storeReview({ storePath, findings: [] });`

Same bodies, and this sample of the reviewer happens to say nothing.

### `scripts/plan-review-gate.test.mjs`: `const again = await storeReview({ storePath, findings: [raised] });`

The reviewer raising it again is the same finding, not a second one.

### `scripts/plan-review-gate.test.mjs`: `const run3 = await storeReview({`

The criterion is edited out of the epic body: nothing left to carry.

### `scripts/plan-review.mjs`: `import { appendFileSync, existsSync, readFileSync } from 'node:fs';`

scripts/plan-review.mjs — the semantic tier of validation (`plan-reviewer`).

docs/epic-schema.md, "Validation": the deterministic tier proves the block is
well-formed — YAML parses, no cycles, every task is a real open sub-issue, the
branch does not diverge. It cannot read English. This tier does, and asks the
five questions a graph cannot answer:

  1. does a child issue need an artifact from a task it does not depend on
  2. do two parallel-eligible tasks claim overlapping file surfaces
  3. does a stated acceptance criterion have no task that could satisfy it
  4. does a child issue need a human decision, approval or secret mid-run
  5. does a child issue contradict itself — a ruling, waiver or note that
     says one thing and a criterion or red test that still says another

The fifth also runs alone, on one issue, as `afk review ticket` (the
`ticket-reviewer` prompt): the cheap check after a mid-run ticket edit.
atlas#1237 is why: one ruling line was edited, two criteria still said
"fails closed", and the first four questions passed it twice.

The fourth never refuses: a kept `needs_human` finding becomes a stop in the
stop forecast (scripts/forecast.mjs), which the human answers in `stops:`.

The governing sentence is "a contradiction aborts before any branch or
worktree exists". This role's entire value is being the last cheap "no", so it
runs inside `afk epic` before `git branch`, before the draft PR, before any
worktree. It is read-only: it cannot repair the DAG and cannot write a file.

## The division of labour, which is the whole design

The model supplies the *semantic claim*. Code supplies the *graph fact*.

A model asked "does 208 need something from 206 that it does not depend on?"
reliably reads the two issues correctly and then gets the transitive closure
wrong — 208 → 205 → 206 looks like a missing edge if you only read
`depends_on`. So the model is never asked for the verdict. It returns findings
naming task ids and quoting text; `auditFindings` below re-derives reachability
from the runner's own DAG and *drops* any finding the graph refutes, and
`verdictOf` computes abort-or-proceed in code. The runner never greps prose,
and the LLM never decides whether a run starts.

Dropped findings are reported, not silently discarded — a reviewer that is
consistently refuted is a signal about the reviewer.

### `scripts/plan-review.mjs`: `const EPIC_BODY_BUDGET = 24_000;`

Bodies go into the prompt verbatim. An epic with a 200KB body is a runaway,
not a spec; truncate loudly rather than paying for it or silently dropping it.

### `scripts/plan-review.mjs`: `export const ABORT_KINDS = new Set(['missing_dependency', 'unsatisfied_criterion', 'inconsistent_ticket']);`

The only two kinds that can stop a run. See `verdictOf` for the argument.

### `scripts/plan-review.mjs`: `export const PLAN_REVIEW_CONTRACT = '{`

Stated as a schema, in the prompt, so the contract lives next to the thing
that must satisfy it. `severity` is the model's *confidence* dial, not its
authority: `verdictOf` lets it downgrade a finding and never lets it upgrade
one, so a reviewer cannot make a scope overlap fatal by asserting harder.

### `scripts/plan-review.mjs`: `export const planReviewPrompt = ({ epic, dag, metrics, customInstructions = null, skills = null, projectRoot = null, template = 'plan-reviewer' }) => {`

Everything the reviewer is given: the epic body (which carries the acceptance
criteria), every child issue body, the edges, and the depth/blast-radius math
the deterministic tier already computed. No repo tour is requested — the
questions are about the tickets, and paying an agent to wander a codebase on
every `afk epic` is the cost this role cannot justify. It keeps Read/Grep/Glob
so it *can* check a file surface claim, but the prompt does not ask it to.

### `scripts/plan-review.mjs`: `return promptFor(template, projectRoot, {`

`template` is `ticket-reviewer` for `afk review ticket`: the same profile,
contract and audit, asked only the fifth question.

### `scripts/plan-review.mjs`: `const jsonCandidates = (text) => {`

Candidate JSON strings, best first: fenced blocks (last one wins, because the
contract says the report ends with it), then the whole message, then a
balanced-brace scan back from the last `"findings"`. Each is tried in turn.

### `scripts/plan-review.mjs`: `export const extractFindings = (text) => {`

Structured and machine-checkable, or rejected. A finding that is missing a
kind, a task list or a message is not a weaker finding — it is unusable, and
treating it as "probably fine" is how a semantic gate becomes decoration.

@param {string} text the agent's final message
@returns {{kind: string, tasks: string[], message: string, severity: string|null, evidence: string, criterion: string}[]}
@throws {PlanReviewFormatError} when nothing in the message satisfies the contract

### `scripts/plan-review.mjs`: `const closureOf = (dag) => {`

---------------------------------------------------------------------------
The audit: code refutes what the graph can refute
---------------------------------------------------------------------------

### `scripts/plan-review.mjs`: `const closureOf = (dag) => {`

Transitive `dependsOn` closure. The deterministic tier proved acyclicity, so
the `seen` set is belt-and-braces against a caller that skipped it.

### `scripts/plan-review.mjs`: `const flatten = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();`

Whitespace-insensitive, case-insensitive containment. A model that quotes a
criterion it invented fails this; a model that reflows a quote does not.

### `scripts/plan-review.mjs`: `export const auditFindings = ({ findings = [], dag, epicBody = '' }) => {`

Drop every finding the runner's own data refutes, and say why.

This is the check that makes the tier trustworthy enough to abort on. Each
rule refutes the specific mistake that kind of finding is prone to:

- `missing_dependency`: the model reads `depends_on` and misses transitive
  reachability. Recompute the closure; if the consumer already reaches the
  producer, there is no missing edge.
- `scope_overlap`: "parallel-eligible" is a graph property, not a reading.
  If one task reaches the other, they never run at the same time.
- `unsatisfied_criterion`: the failure mode is inventing a criterion. Require
  the quote to appear in the epic body.
- `needs_human`: the same invention, on a task. Require exactly one task, the
  quote in that task's body, and no gate already on it.
- `inconsistent_ticket`: the invention is a passage, or a paraphrase that
  reads as a conflict the ticket never states. Require exactly one task, both
  quotes (`evidence` and `contradicts`) in that task's body, and two
  different passages. Whether they really disagree stays the model's claim;
  code checks only that the ticket says both things.

A finding naming a task that is not in the DAG is dropped for every kind.

@returns {{kept: object[], dropped: {finding: object, reason: string}[]}}

### `scripts/plan-review.mjs`: `if (quote.length < 12 || !flatten(task.body).includes(quote)) {`

Fails open: a needs_human finding whose quote does not check out is
dropped, and the run proceeds without that stop. A stop invented by the
reviewer would park a task nobody needs to see; the drop is reported.

### `scripts/plan-review.mjs`: `if (missing.length) {`

Fails open, like needs_human: a conflict whose passages the ticket does
not contain is the reviewer's paraphrase, and refusing on it would send
a human to fix text that is not there. The drop is reported.

### `scripts/plan-review.mjs`: `export const repairIsStillFree = (finding, started = new Set()) =>`

---------------------------------------------------------------------------
The verdict: abort or proceed, decided in code
---------------------------------------------------------------------------

### `scripts/plan-review.mjs`: `export const repairIsStillFree = (finding, started = new Set()) =>`

Where the abort line sits, and why.

Aborts.** `missing_dependency` — the runner will schedule the consumer
against a tree that does not contain the artifact, so the lane fails or, worse,
reinvents it. Nothing downstream recovers from this; the scheduler has no
concept of "wait, actually". `unsatisfied_criterion` — the alternative is
running the whole epic and discovering at the verifier that it never could
have satisfied the ask. Both are refuted by code above when the model is
wrong, so the false-positive cost is already paid down.

Warns.** `scope_overlap` — docs/epic-schema.md failure mode 2 is explicit
that v1 ships repo-wide advisory scope: the worker keeps out-of-scope edits for
review rather than failing, and the integrator resolves conflicts semantically.
Aborting on a *predicted* overlap would refuse epics that run fine today, and
the prediction is about code that does not exist yet — the highest
false-positive surface of the three. It costs merge time, not correctness.

Unknown kinds warn.** A future reviewer inventing a category must not be
able to stop a run with a string the runner has never heard of.

The model may downgrade an abort-kind to a warning to express low confidence.
It may not upgrade a warn-kind. Confidence is its job; authority is not.

Except on `unsatisfied_criterion`, where it may not downgrade either.**
Six live epics: the reviewer emitted this kind as a warning three times and was
right all three times, and nothing revisited it. Epic #5's warning named the
exact outcome — "no task explicitly says it strips the duplicated logic out of
the two hooks" — and the run ended green with the duplication intact and a
third copy added. This is the one class that predicts a green run producing the
wrong artifact, and it arrives at the only moment when the repair is free.
Confidence is not the useful dial here: a reviewer unsure whether any task
covers a criterion is describing the same cheap question as one that is sure.

`started` is what keeps that absolute rule from becoming a trap. The repair is
"put the criterion back on the task", which only exists while the task is still
pending — on a restart of a half-run epic a criterion naming only merged work
cannot be actioned, and refusing forever would leave a human with no move,
because this project deliberately has no plan-review override. So the block
holds exactly while at least one named task has not started; past that the
model's own severity applies again and the finding gets a recorded decision
like any other warning. A finding naming no task at all is "nothing here
satisfies this" — still actionable, by adding a task, so it blocks.

### `scripts/plan-review.mjs`: `export const severityOf = (finding, started = new Set()) => {`

`inconsistent_ticket` refuses, on the `missing_dependency` terms: the model
may downgrade it to express low confidence, and code has already checked both
quoted passages are in the ticket. It refuses rather than warns because what
it predicts is question 3's failure — a green lane that built the wrong thing,
the builder satisfying one passage and the verifier holding it to the other —
and because the repair, editing one ticket, is free until that lane starts. It
is not question 2's prediction about code that does not exist yet: both
passages are on the page. Unlike `unsatisfied_criterion` the model keeps its
downgrade, because "do these two lines disagree" can turn on a condition the
ticket states elsewhere, and confidence is the honest dial there.

Once the named task has started the refusal has nothing left to protect — the
lane already read the ticket — so it warns, and the decision is recorded.

### `scripts/plan-review.mjs`: `export const UNCARRIED_KINDS = new Set(['inconsistent_ticket']);`

---------------------------------------------------------------------------
Carry-forward: a refusing finding outlives the sample that raised it
---------------------------------------------------------------------------

### `scripts/plan-review.mjs`: `export const UNCARRIED_KINDS = new Set(['inconsistent_ticket']);`

One model session per review means one sample per review, and a sample can
miss what the last one saw: one epic body was refused, passed two minutes
later, and refused again with the same correct finding. So every kept finding
that refused the run, and every `needs_human` stop, is written to a store
outside the repository and raised again by the next review for as long as
the text it quoted is still there and its tasks are still in the graph.

Carried findings go back through `auditFindings` with the new DAG, because
not every repair is an edit to the quoted text: a missing dependency is
repaired by adding the edge, a `needs_human` stop by adding a gate.

There is no override flag. The price is that a false positive stays until the
ticket is reworded.

`inconsistent_ticket` is the exception: it is never stored or carried. Whether
two passages disagree is the model's claim alone (code checks only that both
are quoted), so one sample must not refuse every later launch. It refuses
only the review that raises it, and again only when a fresh review does.

### `scripts/plan-review.mjs`: `export const findingKey = (finding) =>`

Same kind, same tasks, same evidence is one finding. An inconsistent ticket
adds its second passage: one edited ruling against two stale criteria is two
findings that share their `evidence`, and both must be reported.

### `scripts/plan-review.mjs`: `export const readStore = (storePath) => {`

Fails closed: a store that will not parse, or parses without a findings array,
throws, and the run stops rather than forget a finding it was told to remember.
`runPlanReview` reads it before the reviewer session, so the refusal costs no tokens.

### `scripts/plan-review.mjs`: `export const carriedFindings = ({ stored = [], dag, epicBody = '' }) => {`

The stored findings that still stand: every task still in the DAG, and every
quote (`evidence`, plus `criterion` on `unsatisfied_criterion`) still in the
epic or a child body. A finding that quotes nothing has nothing to stand on.

### `scripts/plan-review.mjs`: `export const renderDecisions = (findings = [], started = new Set(), at = new Date()) =>`

The decision record: every finding leaves with a verdict attached, and the
verdict outlives the process.

The complaint this answers is epic #4's — the reviewer flagged two things, both
turned out harmless, "noted, accepted" was the right response, "but that was
luck, not judgement, and nothing recorded the call". A warning that only ever
existed in stdout scrollback is indistinguishable afterwards from one nobody
read.

Two decisions, because two are all that are observable from here. `blocked` is
the run this refused. `accepted` is a human reading the printed warning and
starting the run anyway — that is a choice, and writing it down is the fix.
There is no `actioned` value: a finding that was actioned is one the next
review does not raise, so it leaves the record by disappearing from it.

Appended rather than overwritten, so a restart adds to the history instead of
erasing what the previous attempt decided.

### `scripts/plan-review.mjs`: `export const planReviewAgent = (role, config) => roleAgent(role, config);`

The role's permission profile as a `--settings` payload.

`roleAgent`'s own `settingsArg` renders only the skill denials, because the
two roles that existed before this one get their sandbox from a preflight file
in a worktree the runner owns. `plan-reviewer` has no worktree — it runs at the
project root, where `.claude/` is the project's and the runner must not write
it. So the *whole* profile, sandbox included, travels on the invocation.
`preflightSettings` already renders exactly that object; it is reused rather
than reimplemented so a change to the profile shape reaches both paths.

`bypassPermissions: false` is the other half: docs/epic-schema.md says only
`implementer` and `integrator` need `--dangerously-skip-permissions`.

### `scripts/plan-review.mjs`: `export const runPlanReview = async ({`

One agent session. Read-only, direct runtime only — this runs before any herdr
workspace exists, and before `runAuto`'s auth probe, so it is also the first
thing in an `afk epic` to notice a dead login.

Failure policy, deliberately matched to the one this runner already has rather
than invented alongside it:

- **auth death** → refuse, with the same words `auto.mjs` uses. A run whose
  login has expired dies at the auth probe seconds later anyway; failing here
  costs the human nothing and saves a confusing second failure.
- **unparseable or empty output** → one retry, then refuse. A reviewer that
  silently no-ops is the honor-system shape this project rejects for task
  completion; a reviewer that blocks a six-hour run over one bad sample is
  worse. One retry buys the transient and bounds the cost.
- **findings** → `verdictOf` decides, in code, above.

@param {{root: string, config: object, epic: object, dag: object, metrics: object,
         runDir: string, customInstructions?: string|null, exec?: Function}} input
@returns {Promise<object>} outcome; `ok` is the proceed decision

### `scripts/plan-review.mjs`: `storePath = null,`

The carry-forward store (`planReviewStorePath`); null keeps no memory.

### `scripts/plan-review.mjs`: `template = 'plan-reviewer',`

`afk review ticket` (scripts/review.mjs): the `ticket-reviewer` prompt, and
only the kinds it asks about. A finding of any other kind is dropped and
reported, so a reviewer that answers the wrong question cannot refuse.

### `scripts/plan-review.mjs`: `cwd: root,`

Where `exec` below runs it. Read-only under Codex, so this is the
directory it may read, not one it may write.

### `scripts/plan-review.mjs`: `const tokens = { contextTokens: stats.contextTokens, outputTokens: stats.outputTokens };`

Cost telemetry, in the same two numbers scripts/agent-stats.mjs reports
for a lane, so `verification.tokens` and this are comparable.

### `scripts/plan-review.mjs`: `const carry = {`

Which model(s) answered; printed by `renderPlanReview`, never a refusal.
scripts/model-check.mjs.

### `scripts/plan-review.mjs`: `const remember = kept.filter(`

A review with nothing to remember, over a store with nothing in it,
writes no file: a clean epic leaves nothing behind in the home directory.

### `scripts/plan-review.mjs`: `const decisionsPath = resolve(runDir, 'decisions.md');`

The decision, on disk, next to the transcript that produced it. Appended
so restarts stack rather than overwrite.

### `scripts/plan-review.mjs`: `export const renderPlanReview = (outcome) => {`

The human rendering. Contradictions are the only thing printed with a ✗, so
the one line that decided the run is the one line that looks like a decision.

### `scripts/plan-review.mjs`: `const quotes = (finding) =>`

An inconsistent ticket prints both passages: the human's repair is to pick
one, and they should not have to open the issue to see which two.

### `scripts/plan-review.mjs`: `for (const finding of outcome.warnings ?? []) {`

A warning is not a mention; it is a decision the human is making by starting
the run. Say which decision it is, and where it was written down. A
`needs_human` finding is neither: it is a stop the forecast below carries.

### `scripts/plan-review.mjs`: `if ((outcome.contradictions ?? []).some((f) => f.kind === 'unsatisfied_criterion')) {`

The hand-back, and the design call it encodes. The runner does not repair
this itself — docs/epic-schema.md is explicit that this role "cannot mutate
the spec", and the repair spans three artifacts that are written together:
the child issue that carries the acceptance criteria, the epic's `tasks:`
block, and the Mermaid the block is rendered into. `coduo-tickets` is the
single writer of that set. A runner that patched one of the three would
leave the picture lying about the other two, which is the drift the epics
named. So: refuse, name the repair, and hand it back to the layer that owns
it — the same shape as every other "Nothing was created" in `afk epic`.

### `scripts/plan-review.test.mjs`: `import test from "node:test";`

> scripts/plan-review.test.mjs — the semantic tier of validation.
>
> **No test in this file calls a real model or reaches the network.** There are
> two ways an agent is faked here and no third:
>
>   1. the injected `exec` seam on `runPlanReview`, which returns a canned exit
>      code and writes a canned JSONL transcript where the real command would;
>   2. a fake `claude` and a fake `gh` on PATH ahead of anything real, in a
>      throwaway git repo — the same fixture shape scripts/pr.test.mjs uses.
>
> The property under test is the one the whole role exists for: a contradiction
> aborts before any branch or worktree exists. `an epic whose plan review finds
> a contradiction creates nothing` at the bottom is what holds it, and it
> asserts on the repository's state, not on a log line.

### `scripts/plan-review.test.mjs`: `const DAG = {`

> 204 → 205 → 208, and 206 parallel to 205. 208 reaches 206 only through 205.

### `scripts/plan-review.test.mjs`: `test("the prompt carries the epic body, every child body, the edges and the graph math", () => {`

> Seam 1 — the prompt: what the reviewer is actually given
> ---------------------------------------------------------------------------

### `scripts/plan-review.test.mjs`: `test("a clean review is an empty findings array, not silence", () => {`

> Seam 2 — the output contract
> ---------------------------------------------------------------------------

### `scripts/plan-review.test.mjs`: `const audit = (findings, epicBody = EPIC_BODY) =>`

> Seam 3 — the audit: code refutes what the graph can refute
> ---------------------------------------------------------------------------

### `scripts/plan-review.test.mjs`: `const { kept, dropped } = audit([finding({ tasks: ["208", "204"] })]);`

> 208 → 205 → 204. The reviewer only read `depends_on: 205` and missed 204.

### `scripts/plan-review.test.mjs`: `const { kept, dropped } = audit([finding({ tasks: ["208", "206"] })]);`

> 208 does not reach 206 at all: 206 is a sibling of 205, not an ancestor.

### `scripts/plan-review.test.mjs`: `const { kept, dropped } = audit([humanFinding({ evidence: "Create the Price table." })]);`

> The sentence is #204's, not #206's.

### `scripts/plan-review.test.mjs`: `test("the abort set is exactly the three kinds nothing downstream recovers from", () => {`

> Seam 4 — the verdict, decided in code
> ---------------------------------------------------------------------------

### `scripts/plan-review.test.mjs`: `test("the role's rendered settings permit no write anywhere and deny the write tools", () => {`

> Seam 5 — read-only enforcement, as rendered onto the invocation
> ---------------------------------------------------------------------------

### `scripts/plan-review.test.mjs`: `const fakeAgent = (turns) => {`

> Seam 6 — runPlanReview, driven entirely through its injected `exec`
> ---------------------------------------------------------------------------

### `scripts/plan-review.test.mjs`: `const fakeAgent = (turns) => {`

> A fake agent: writes the transcript the real command would have written, then
> returns an exit code. Nothing spawns; nothing resolves a hostname.

### `scripts/plan-review.test.mjs`: `const EPIC_YAML = [`

> Seam 7 — end to end: a contradiction aborts before anything exists
> ---------------------------------------------------------------------------

### `scripts/plan-review.test.mjs`: `{ number: 204, title: "Schema", state: "OPEN", body: schemaBody },`

> The criteria sections are load-bearing: a child that states none
> is a `no_acceptance_criteria` error and this epic never validates.

### `scripts/plan-review.test.mjs`: `const fixture = (reviewOutput, epic = {}) => {`

> `claude` here is a shell script that ignores its prompt and prints one
> stream-json line. It cannot reach a model; `gh` is a shell script too, and
> `origin` never exists. The whole fixture is a directory under $TMPDIR.

### `scripts/plan-review.test.mjs`: `writeFileSync(`

> The transcript is `cat`ed from a file, never interpolated into the script:
> a review report contains ``` fences, and a backtick inside a double-quoted
> shell string is command substitution.

### `scripts/plan-review.test.mjs`: `` const env = { ...process.env, PATH: `${fx.bin}:${process.env.PATH}`, AFK_PLAN_REVIEW_STORE: join(fx.dir, "store") }; ``

> The outer runner may have an explicit dashboard PORT. These fixtures are
> separate projects and must use their own derived ports, especially when
> the suite runs as an active epic's baseline check and that port is bound.
> Each fixture has its own carry-forward store, outside its repository.

### `scripts/plan-review.test.mjs`: `assert.equal(fx.git("branch", "--list").stdout, branchesBefore, "no feature branch");`

> The assertion that matters is the repository's, not the log's.

### `scripts/plan-review.test.mjs`: `afk(fx, ["epic", "203", "--repo=owner/afk"]);`

> The run itself will not get far — `claude` is a stub and there is no
> remote — but the branch is the first thing downstream of the review, and its
> existence is what proves the gate opened rather than silently held.

### `scripts/plan-review.test.mjs`: `` const NEEDS_HUMAN_BODY = `Create the Price table.\n\nAsk the owner to paste the live Stripe secret key into Infisical before running the migration.\n\n## Acceptance criteria\n\n- The Price table exists\n`; ``

> Seam 8 — needs_human: a forecast stop, never a refusal of its own
> ---------------------------------------------------------------------------
