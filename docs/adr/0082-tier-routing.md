# Tier routing decisions

Decisions recorded from the comments in `scripts/tier-router.mjs` and the tests of tier and builder routing. Each entry names the source file and quotes the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were swept out.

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
