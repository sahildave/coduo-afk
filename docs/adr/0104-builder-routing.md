# Per-task builder routing

How `scripts/builder-routing.mjs` routes a task's builder lane between Claude and Codex (#292), moved from its comments. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/builder-routing.mjs` — `import { BACKENDS, codexModel, codexReasoningEffort, runAsync } from "./lib.mjs";`

Per-task builder routing (#292). A task's lane runs on Claude or on Codex,
chosen from `state.builderRouting.assignments[<id>]` in `.afk/state.json`.
Every other role stays on Claude. This module only decides and describes;
`auto.mjs` dispatches, and `worker.mjs` runs the lane.

An assignment is
  { preferredBackend: "claude" | "codex", model, reasoningEffort, reason }
and a task with no assignment builds exactly as it did before routing
existed: on the backend the executable selected, at the role's own tier.

### `scripts/builder-routing.mjs` — `export const CLAUDE_FALLBACK_MODEL = "claude-opus-5-5";`

What a Codex lane falls back to when its quota read fails, when it reports
exhaustion, or when its login is gone. Named, not read from the role tier,
because the fallback is a promise to the operator ("retried on Opus").

### `scripts/builder-routing.mjs` — `export const DEFAULT_TIERS = {`

What each tier the router (scripts/tier-router.mjs) decides builds on.
`critical` is its first entry; `routine` is whichever entry's provider has
the most `all_models` quota left when the lane starts, list order breaking a
tie. `.afk-setup/config.yaml` replaces either list under `routing.tiers`.
Named here, not read from quota-axi's model catalog: at 0.1.67 that still
lists 4.5-era models.

### `scripts/builder-routing.mjs` — `const ENTRY_RE = /^([a-z]+)\/([^@\s]+)(?:@([a-z]+))?$/;`

`codex/gpt-6.1-sol@medium`: the one spelling of a tier entry the config's
YAML subset can carry, since it refuses a mapping inside a list.

### `scripts/builder-routing.mjs` — `export const routingTiers = (config = {}) => {`

The tiers in force: `routing.tiers` from the config over `DEFAULT_TIERS`,
tier by tier. An absent key means the defaults. A malformed one throws,
naming the entry, because a typo read as "use the defaults" would quietly
route a whole epic to models the operator turned off.

### `scripts/builder-routing.mjs` — `export const tierDispatch = (tier, tiers = DEFAULT_TIERS, { quota = null, escalate = null } = {}) => {`

The concrete assignment for one dispatch of a tiered task. `quota` is the
per-provider read (`checkProviderQuotas`), needed only for `routine`.
`escalate` names why this dispatch runs on `critical` whatever the tier: a
routine task's retry always does, never the other way.

### `scripts/builder-routing.mjs` — `export const builderRoute = (assignment, { fallbackReason = null } = {}) => {`

The route for ONE builder dispatch, or null when the task has no assignment
(the caller then launches exactly as on main).

`fallbackReason` is why this dispatch may not use Codex: a failed quota read
(this dispatch only) or a Codex lane failure recorded on the task
(`taskRuntime.codexFallbackReason`, this task only). Neither is run-wide.

### `scripts/builder-routing.mjs` — `export const builderRoutingRow = (id, assignment, runtime = {}, { skipped = null } = {}) => {`

One `afk status` row: what the task was routed to, what its latest builder
attempt actually ran on, and why. `builderRuns` is the per-attempt record
`auto.mjs` keeps; an attempt still running has no outcome yet but is listed.

### `scripts/builder-routing.mjs` — `const preferred = !assignment ? "-"`

A tiered assignment names no backend until its lane starts; before that
its preferred column is the tier itself.

### `scripts/builder-routing.mjs` — `tier: assignment?.tier ?? (skipped ? "critical" : null),`

A run with no key wrote no assignment; its lanes ran as `critical` does.

### `scripts/builder-routing.mjs` — `export const providerQuotaDecision = (text, name) => {`

One provider's verdict out of a quota-axi payload. A read that is stale,
has unknown semantics or no numeric `all_models` percent is no quota.

### `scripts/builder-routing.mjs` — `export const checkCodexQuota = async ({ exec = runAsync } = {}) => {`

One bounded, asynchronous quota read. FAIL DIRECTION: toward Claude, for the
one dispatch that asked. A read that cannot run, times out or is malformed
says nothing about the next lane, which reads again.

### `scripts/builder-routing.mjs` — `export const checkProviderQuotas = async ({ exec = runAsync } = {}) => {`

Both providers' quota in one bounded read, for a `routine` lane choosing
between them. FAIL DIRECTION: a read that cannot run, times out or is
malformed is no quota for either, and the lane runs on `critical`.
