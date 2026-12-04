# 0018: Model routing, tiers and quotas

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/builder-routing.mjs`: `import { BACKENDS, codexModel, codexReasoningEffort, runAsync } from "./lib.mjs";`

Per-task builder routing (#292). A task's lane runs on Claude or on Codex,
chosen from `state.builderRouting.assignments[<id>]` in `.afk/state.json`.
Every other role stays on Claude. This module only decides and describes;
`auto.mjs` dispatches, and `worker.mjs` runs the lane.

An assignment is
  { preferredBackend: "claude" | "codex", model, reasoningEffort, reason }
and a task with no assignment builds exactly as it did before routing
existed: on the backend the executable selected, at the role's own tier.

### `scripts/builder-routing.mjs`: `export const CLAUDE_FALLBACK_MODEL = "claude-opus-5-5";`

What a Codex lane falls back to when its quota read fails, when it reports
exhaustion, or when its login is gone. Named, not read from the role tier,
because the fallback is a promise to the operator ("retried on Opus").

### `scripts/builder-routing.mjs`: `export const DEFAULT_TIERS = {`

What each tier the router (scripts/tier-router.mjs) decides builds on.
`critical` is its first entry; `routine` is whichever entry's provider has
the most `all_models` quota left when the lane starts, list order breaking a
tie. `.afk-setup/config.yaml` replaces either list under `routing.tiers`.
Named here, not read from quota-axi's model catalog: at 0.1.67 that still
lists 4.5-era models.

### `scripts/builder-routing.mjs`: `const ENTRY_RE = /^([a-z]+)\/([^@\s]+)(?:@([a-z]+))?$/;`

`codex/gpt-6.1-sol@medium`: the one spelling of a tier entry the config's
YAML subset can carry, since it refuses a mapping inside a list.

### `scripts/builder-routing.mjs`: `export const routingTiers = (config = {}) => {`

The tiers in force: `routing.tiers` from the config over `DEFAULT_TIERS`,
tier by tier. An absent key means the defaults. A malformed one throws,
naming the entry, because a typo read as "use the defaults" would quietly
route a whole epic to models the operator turned off.

### `scripts/builder-routing.mjs`: `export const tierDispatch = (tier, tiers = DEFAULT_TIERS, { quota = null, escalate = null } = {}) => {`

The concrete assignment for one dispatch of a tiered task. `quota` is the
per-provider read (`checkProviderQuotas`), needed only for `routine`.
`escalate` names why this dispatch runs on `critical` whatever the tier: a
routine task's retry always does, never the other way.

### `scripts/builder-routing.mjs`: `export const builderRoute = (assignment, { fallbackReason = null } = {}) => {`

The route for ONE builder dispatch, or null when the task has no assignment
(the caller then launches exactly as on main).

`fallbackReason` is why this dispatch may not use Codex: a failed quota read
(this dispatch only) or a Codex lane failure recorded on the task
(`taskRuntime.codexFallbackReason`, this task only). Neither is run-wide.

### `scripts/builder-routing.mjs`: `export const builderRoutingRow = (id, assignment, runtime = {}, { skipped = null } = {}) => {`

One `afk status` row: what the task was routed to, what its latest builder
attempt actually ran on, and why. `builderRuns` is the per-attempt record
`auto.mjs` keeps; an attempt still running has no outcome yet but is listed.

### `scripts/builder-routing.mjs`: `const preferred = !assignment ? "-"`

A tiered assignment names no backend until its lane starts; before that
its preferred column is the tier itself.

### `scripts/builder-routing.mjs`: `tier: assignment?.tier ?? (skipped ? "critical" : null),`

A run with no key wrote no assignment; its lanes ran as `critical` does.

### `scripts/builder-routing.mjs`: `export const providerQuotaDecision = (text, name) => {`

One provider's verdict out of a quota-axi payload. A read that is stale,
has unknown semantics or no numeric `all_models` percent is no quota.

### `scripts/builder-routing.mjs`: `export const checkCodexQuota = async ({ exec = runAsync } = {}) => {`

One bounded, asynchronous quota read. FAIL DIRECTION: toward Claude, for the
one dispatch that asked. A read that cannot run, times out or is malformed
says nothing about the next lane, which reads again.

### `scripts/builder-routing.mjs`: `export const checkProviderQuotas = async ({ exec = runAsync } = {}) => {`

Both providers' quota in one bounded read, for a `routine` lane choosing
between them. FAIL DIRECTION: a read that cannot run, times out or is
malformed is no quota for either, and the lane runs on `critical`.

### `scripts/herdr-codex.test.mjs`: `const config = args.flatMap((arg, i) => (args[i - 1] === "-c" ? [arg] : []));`

An unattended lane must never stop at Codex's "Update available" prompt: herdr reads it as blocked during startup and the attempt never runs (#295).

### `scripts/herdr-codex.test.mjs`: `for (const [fixture, expected] of [`

#292 defect 3: only a message that NAMES a quota or usage limit is exhaustion. A bare 429 is a transient throttle ("rate-limit"), and quoted historical error text is nothing. Both the captured `codex exec --json` streams and interactive pane captures are read.

### `scripts/jev-calibrate.mjs`: `import { readFileSync, writeFileSync } from "node:fs";`

scripts/jev-calibrate.mjs — calibrate the tier router (#294) against tickets
whose outcome is already known.

  node scripts/jev-calibrate.mjs --issues <file> [--out <file>]

`<file>` is a JSON list of `{repo, number, outcome}`, outcome one of
`first_try`, `retried`, `needed_human`. Each issue body is fetched with `gh`,
asked the router's own questions (scripts/tier-router.mjs), and written as a
markdown table: ticket, answers, tier, outcome. Then the same run again with
every Score's levels presented in reverse, and the tickets whose tier
changed: an answer that follows the position of a level rather than its
meaning shows up there. Needs TYPESAFE_API_KEY and the network, so it runs
at the acceptance gate, never in a lane.

### `scripts/jev-calibrate.mjs`: `export const allAnswers = (answers) => {`

Every answer, not only the deciding ones: calibration reads them all.

### `scripts/jev-calibrate.mjs`: `const tierCell = (decision) => (decision.routerSkipped ? "skipped" : decision.tier);`

A skipped ask defaults to `critical` at runtime; in calibration it is no verdict.

### `scripts/jev-calibrate.mjs`: `export const calibrate = async ({ issues, key, exec = run, fetchImpl = fetch }) => {`

The calibration report as markdown. Pure apart from its two seams: `exec`
for `gh`, `fetchImpl` for Jev.

### `scripts/jev-calibrate.test.mjs`: `import test from "node:test";`

The calibration command (#294), run offline: a faked `gh` and a faked Jev.
The real run happens at the acceptance gate, because lanes have no network.

### `scripts/jev-calibrate.test.mjs`: `const fakeJev = () => {`

501 is a small, well-specified ticket whose scope Jev reads by MEANING: it
picks "one file and its test" wherever that level sits. 502's answer follows
the POSITION instead: it always picks the first level, so reversing the list
flips it from scope 0 to scope 2 — exactly what the diff is there to show.

### `scripts/quota-reset.test.mjs`: `import test from "node:test";`

scripts/quota-reset.test.mjs — a limit message with no machine-readable resetsAt still yields one, so a quota hours away fails the lane at once instead of retrying every 5 minutes for 12 hours (AGENTS.md A#4).

### `scripts/quota-reset.test.mjs`: `const now = Date.UTC(2026, 10, 15, 15, 30);`

2026-11-15 21:00 IST.

### `scripts/quota-reset.test.mjs`: `const at = parseResetTime("You've hit your weekly limit · resets 6:30am (Asia/Calcutta)", now);`

The real message that stopped two lanes on 2026-11-15.

### `scripts/quota-reset.test.mjs`: `assert.equal(parseResetTime("try again at Mar 14th, 2027 3:30 AM (America/New_York)", now) * 1000, Date.UTC(2027, 2, 14, 7, 30));`

2027-03-14 is the US spring-forward day: 3:30am EDT is 07:30Z.

### `scripts/tier-router.mjs`: `export const JEV_URL = "https://api.typesafe.ai/v1/systemone";`

The tier router (#294). Before the first lane starts, the runner asks Jev
(TypeSafe System One) a handful of atomic questions about each executable
ticket, and turns the answers into a tier HERE, in code: `critical` builds on
Opus, `routine` on Sonnet or Codex by quota (scripts/builder-routing.mjs).
Jev observes; it never picks the tier. The wide question — "is this ticket
hard?" — is the one a model is worst at, so it is never asked.

FAIL DIRECTION: toward `critical`. No key, a 429/529, any error, an
unreadable answer, or no answer within 20 seconds makes that ticket
`critical`, which is what every ticket was before the router existed. A
wrongly-`critical` ticket costs Opus tokens; a wrongly-`routine` one costs a
failed lane and a retry, so the router only says `routine` when every
observation it needs is present and points that way.

### `scripts/tier-router.mjs`: `export const JEV_MODEL = "jev-1.14.0";`

Pinned to the version the calibration run reported
(docs/measure/jev-calibration.md). An alias moves under the thresholds.

### `scripts/tier-router.mjs`: `export const TIER_THRESHOLDS = {`

The policy, set from the calibration run on 44 real tickets: see
docs/measure/jev-calibration.md for why each value is what it is.

### `scripts/tier-router.mjs`: `export const RISK_QUESTIONS = ["sensitive", "format", "shared_interface", "unknown_cause"];`

Any one of these above its threshold makes the ticket `critical`.

### `scripts/tier-router.mjs`: `export const ROUTINE_QUESTIONS = ["pattern_named", "concrete_criteria"];`

Both of these above threshold are what a `routine` ticket needs.

### `scripts/tier-router.mjs`: `export const tierQuestions = ({ reverseScores = false } = {}) => {`

The questions, keyed by id, in the shape `scripts/stack.mjs` already sends.
`reverseScores` presents the Score's levels top-down, so the calibration run
can see whether the answer follows the meaning or the position.

### `scripts/tier-router.mjs`: `criteria: levels,`

An ordered array: Jev answers 422 to a Score whose levels are an object.

### `scripts/tier-router.mjs`: `export const readTierAnswers = (result, { reverseScores = false } = {}) => {`

The answers as plain numbers, or a throw naming the first one that is
missing. A partial answer is not read as "the rest were false": the caller
turns the throw into `critical`.

### `scripts/tier-router.mjs`: `export const decideTier = (answers, thresholds = TIER_THRESHOLDS) => {`

The combining rule. Returns the tier and the answer ids that decided it, so
the routing row can show WHY, not just what.

### `scripts/tier-router.mjs`: `export const describeAnswers = (answers, deciding = []) => {`

`sensitive 0.91, scope 2 (confidence 0.80)`: the deciding answers, and the Score's confidence always.

### `scripts/tier-router.mjs`: `export const askTier = async ({`

One ticket, one request, no retry: a 429 at launch is not worth a minute of
every lane's start, and `critical` is the safe answer. Never throws.

### `scripts/tier-router.mjs`: `export const JEV_CONCURRENCY = 4;`

Jev rate-limits a burst, and a 429 makes a ticket `critical`: every batch of
asks runs through this pool, never `Promise.all` over the whole list.

### `scripts/tier-router.mjs`: `export const routeTasks = async ({ tasks, epic = null, state, key, fetchImpl = fetch, timeoutMs = JEV_TIMEOUT_MS }) => {`

Ask about every ticket that has no stored routing decision, and write each
answer into `state.builderRouting.assignments`. A task that already has an
assignment — the router's own, kept from an earlier start, or one written by
hand — is never asked again: a resumed run reuses the stored decision.

With no key nothing is written per task and every lane launches exactly as
it did before the router existed; `state.builderRouting.skipped` says why,
once, for `afk status`.

### `scripts/tier-router.test.mjs`: `const SAFE = {`

A ticket with no risk, a named pattern, runnable criteria, small scope and a
confident Score: the one shape that is `routine`. Each test moves one answer.

### `scripts/tier-router.test.mjs`: `const jevResult = (answers = SAFE, model = "jev-1.14.2") => ({`

The response shape `scripts/stack.mjs` already reads: `answers[id].noul`,
and a Score's level with its confidence.

### `scripts/tier-router.test.mjs`: `assert.ok(Array.isArray(body.questions.scope.criteria), "Score levels are an ordered array");`

Jev's API takes a Score's levels as an ordered array; an object is a 422.
