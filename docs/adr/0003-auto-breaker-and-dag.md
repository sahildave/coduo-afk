# ADR 0003: the failure breaker, timeouts and DAG normalisation (auto.mjs)

This record covers the breaker that stops a run on a shared cause, how a productive timeout is reported, and how `scripts/auto.mjs` normalises the task graph at the boundary.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `export const breakerVerdict = ({ recentFailures, consecutiveFailures, infraFailures }) => {`

Should the breaker trip, and what should it blame? Pure, and exported only so
it can be tested — the counters themselves live in a closure inside `runAuto`.

Three ways to stop, checked in that order:

  cluster   every recent failure is infra-shaped (`looksLikeInfra`) — a dead
            login, so the tickets are left unmarked
  harness   MAX_CONSECUTIVE_FAILURES lanes never reached the API, whatever
            else failed alongside them
  tasks     MAX_CONSECUTIVE_FAILURES lanes failed having done real work

`harness` is why a mixed run cannot burn forever. `looksLikeInfra` is
all-or-nothing, so one genuine failure early makes it false for the rest of
the run; before this counter existed, the dead lanes after it advanced NO
counter at all and neither branch could ever fire. Now every terminal failure
advances exactly one of the two counters and neither is ever decremented
short of a pass, so any unbroken run of failures reaches a threshold within
2 * MAX_CONSECUTIVE_FAILURES - 1 failures.

### scripts/auto.mjs: `export const timeoutOutcome = (verification, timeoutMs) => {`

A builder killed at the agent deadline after doing real work is not the same
event as one that got the ticket wrong. Return the operator-facing facts — the
configured deadline, the elapsed time, tokens and files — so the failure reads
as "ran out of clock, raise agent.timeoutMs", not "the ticket is broken" (#73).
null for anything that is not a productive timeout, so the caller can gate on it.

### scripts/auto.mjs: `const tokens = verification.tokens;`

A Codex lane in Herdr reports no token usage: unknown, never zero.

### scripts/auto.mjs: `export const normalizeDag = (dag, config = {}) => ({`

Ids arrive from JSON/YAML/CLI, where `204` and `"204"` are both plausible and
only one of them matches an object key in `.afk/state.json`. One normalisation
at the boundary, and the rest of the runner may assume strings.

The spec's optional fields become mandatory here, for the same reason. The
epic block omits `checks` when the task wants the default gate and never
authors `allowedPaths` at all, and every consumer used to guess for itself:
worker.mjs called `task.checks.join()` and threw, while integrate.mjs's
`task.checks ?? []` ran the POST-MERGE gate over an empty command list and
merged silently. The crash was the safe half of that bug. Resolve both once,
here, so no consumer downstream has a default left to get wrong.

`allowedPaths` defaults to `['**']`, not `[]`: scope is advisory and repo-wide
in v1 (docs/epic-schema.md), and `pathAllowed(file, [])` is false for every
file, which would report all work out-of-scope — noise wearing the costume of
safety.

### scripts/auto.mjs: `const checks = [...(task.checks ?? config.defaultChecks ?? [])];`

Copied, not aliased: without the spread every defaulted task shares ONE
array with .afk-setup/config.yaml, so a single downstream mutation would rewrite
the stack config and every other task's gate at once.

### scripts/auto.mjs: `if (!checks.length) {`

A lane admitted with no checks reaches integration and merges having run
nothing. There is no safe way to run it, so refuse to admit it — the
house rule that `loadConfig` follows when .afk-setup/config.yaml is missing.

### scripts/auto.mjs: `...(task.gateAfter ? { gateAfter: true } : {}),`

`gate: after`. Present only when true, so the shape recorded in
.afk/state.json is unchanged for every graph that has no such gate —
which is every graph written before this landed.

### scripts/auto.mjs: `const dagShape = (dag) => ({`

The graph shape, without the specification text.

Recorded in `.afk/state.json` so out-of-process readers — `afk status`, the
dashboard, the heartbeat, herdr lane naming — can name the tasks of a live
run without a manifest file to read. Deliberately shape only: task bodies
stay in memory, because a cached local copy of the spec is exactly what
docs/epic-schema.md rejects.
