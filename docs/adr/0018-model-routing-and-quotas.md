# 0018: Model routing, tiers and quotas

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/builder-routing.mjs`: `import { runAsync } from "./lib.mjs";`

Per-task builder routing (#292). A task's lane runs on Claude or on Codex,
chosen at dispatch from, in order: a hand-written
`state.builderRouting.assignments[<id>]` in `.afk/state.json`, then the
task's `tier:` in the epic's `afk:` block, then nothing. Every other role
stays on its own model. This module only decides and describes; `auto.mjs`
dispatches, and `worker.mjs` runs the lane.

An assignment is
  { preferredBackend: "claude" | "codex", model, reasoningEffort, reason }
or { tier: "routine" | "critical", reason }, and a task with neither an
assignment nor a `tier:` builds exactly as it did before routing existed: on
the backend the executable selected, at the role's own model.

The tier used to come from Typesafe's Jev, asked about every ticket at
launch, with `routing.tiers` in each repo's config saying what a tier meant
and a quota read choosing between Claude and Codex for `routine` (#294).
Removed (2026-12-29, owner's ruling): most runs had no Jev key, so every
lane ran on the default; the cloud has no `quota-axi`, so `routine` fell to
`critical` there; and the one epic that wanted a model (gitsu #1438) pinned
it in `.afk/state.json` by hand. The ticket-writing agent now marks the
tier, by the rule in docs/epic-schema.md, and the table is fixed here.

### `scripts/builder-routing.mjs`: `export const CLAUDE_FALLBACK_MODEL = TIER_MODELS.critical.model;`

What a Codex lane falls back to when its quota read fails, when it reports
exhaustion, or when its login is gone. It is the critical tier's model,
because the fallback is a promise to the operator ("retried on Opus").

### `scripts/tiers.mjs`: `export const TIER_MODELS = {`

What each tier builds on, the same in every repo, on the Mac and in the
cloud. No repo may override it: a repo's `routing:` block is warned about
and ignored (`routingConfigWarning`), never refused, so a repo that still
carries one keeps running. Its own module because `epic-spec.mjs`
validates `tier:` against it and `lib.mjs` already imports `epic-spec.mjs`.

### `scripts/tiers.mjs`: `export const routerWritten = (assignment) =>`

An assignment the removed Jev router wrote carries `jev` and `routerSkipped`;
a hand-written one has neither. `handAssignment` is the one reader every
consumer of `builderRouting.assignments` goes through, so a run started
before the upgrade cannot let a stale Jev tier outvote the epic's `tier:`
(`staleRouterWarning` says so once at launch). It lives here, not in
builder-routing.mjs, because lib.mjs reads it and builder-routing.mjs
imports lib.mjs.

### `scripts/builder-routing.mjs`: `export const routingConfigWarning = (config) =>`

FAIL DIRECTION: open. A dead `routing:` block costs a line at launch and in
`afk validate`; refusing it would stop every run in a repo nobody has
edited yet, which "no repo setup" rules out.

### `scripts/builder-routing.mjs`: `export const tierDispatch = (tier, { escalate = null } = {}) => {`

The concrete assignment for one dispatch of a tiered task. `routine` runs
on its one model with no quota read. `escalate` names why this dispatch
runs on `critical` whatever the tier: a routine task's retry always does,
never the other way. FAIL DIRECTION: a wrong `routine` costs one failed lane
and an Opus retry, which is why the rule says to leave `tier:` off when
unsure.

### `scripts/builder-routing.mjs`: `export const builderRoute = (assignment, { fallbackReason = null } = {}) => {`

The route for ONE builder dispatch, or null when the task has no assignment
and no tier (the caller then launches exactly as on main).

`fallbackReason` is why this dispatch may not use Codex: a failed quota read
(this dispatch only) or a Codex lane failure recorded on the task
(`taskRuntime.codexFallbackReason`, this task only). Neither is run-wide.

### `scripts/builder-routing.mjs`: `export const builderRoutingRow = (id, assignment, runtime = {}) => {`

One `afk status` row: what the task was routed to, what its latest builder
attempt actually ran on, its tier, and why. `builderRuns` is the
per-attempt record `auto.mjs` keeps; an attempt still running has no
outcome yet but is listed.

### `scripts/builder-routing.mjs`: `const preferred = !assignment ? "-"`

A tiered assignment names no backend until its lane starts; before that
its preferred column is the tier itself.

### `scripts/builder-routing.mjs`: `export const providerQuotaDecision = (text, name) => {`

One provider's verdict out of a quota-axi payload, read only for a lane a
person assigned to Codex by hand. A read that is stale, has unknown
semantics or no numeric `all_models` percent is no quota.

### `scripts/builder-routing.mjs`: `export const checkCodexQuota = async ({ exec = runAsync } = {}) => {`

One bounded, asynchronous quota read. FAIL DIRECTION: toward Claude, for the
one dispatch that asked. A read that cannot run, times out or is malformed
says nothing about the next lane, which reads again.

### `scripts/auto.mjs`: `const tiersIgnored = resolveBackend() === "codex" && (dag.tasks ?? []).some((task) => task.tier);`

The tier table names Claude models. Under `AFK_BACKEND=codex` a tier would
pull a lane off the backend the operator chose, so tiers are ignored there,
with one line saying so, and the implementer's Codex model applies.

### `scripts/herdr-codex.test.mjs`: `const config = args.flatMap((arg, i) => (args[i - 1] === "-c" ? [arg] : []));`

An unattended lane must never stop at Codex's "Update available" prompt: herdr reads it as blocked during startup and the attempt never runs (#295).

### `scripts/herdr-codex.test.mjs`: `for (const [fixture, expected] of [`

#292 defect 3: only a message that NAMES a quota or usage limit is exhaustion. A bare 429 is a transient throttle ("rate-limit"), and quoted historical error text is nothing. Both the captured `codex exec --json` streams and interactive pane captures are read.

### `scripts/quota-reset.test.mjs`: `import test from "node:test";`

scripts/quota-reset.test.mjs — a limit message with no machine-readable resetsAt still yields one, so a quota hours away fails the lane at once instead of retrying every 5 minutes for 12 hours (AGENTS.md A#4).

### `scripts/quota-reset.test.mjs`: `const now = Date.UTC(2026, 10, 15, 15, 30);`

2026-11-15 21:00 IST.

### `scripts/quota-reset.test.mjs`: `const at = parseResetTime("You've hit your weekly limit · resets 6:30am (Asia/Calcutta)", now);`

The real message that stopped two lanes on 2026-11-15.

### `scripts/quota-reset.test.mjs`: `assert.equal(parseResetTime("try again at Mar 14th, 2027 3:30 AM (America/New_York)", now) * 1000, Date.UTC(2027, 2, 14, 7, 30));`

2027-03-14 is the US spring-forward day: 3:30am EDT is 07:30Z.
