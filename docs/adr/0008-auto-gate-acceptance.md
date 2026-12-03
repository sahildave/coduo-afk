# ADR 0008: accepting `gate: after` tasks (auto.mjs)

This record covers how `scripts/auto.mjs` takes a human or delegated acceptance of a `gate: after` task and which review binds it.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `const reviewIsCurrent = () => reviewIsCurrentAt(root, close.verifier, headSha(root));`

Is the stored closeout review still a review of this branch? The shared
test in lib.mjs, which the `review-at-head` merge guardrail applies too.

### scripts/auto.mjs: `const acceptanceReview = (id) => close.acceptances?.[id]?.review ?? null;`

The review an acceptance was given over, and whether `report` is that very
review. Identified by the commit it read and when it ran, never by what it
said: a re-run can word the same findings differently, and a new blocker
must never pass as one the human already read.

### scripts/auto.mjs: `const releaseDelegatedGate = (id) => {`

The delegate's side of a `gate: after` (#188). Evaluates every merge
guardrail for gate `id`, logs each with its evidence, and records the
acceptance only when all pass. Any `fail` or `wait` leaves the gate parked
and records what it waits on for the closeout's human-acceptance line.
Only reachable for a gate delegated at launch; `recordGateAcceptance`
refuses `by: "delegate"` on any other.

### scripts/auto.mjs: `if (accept.length) {`

A human's acceptance of a `gate: after` task, and the ONE place a run reads
one. It comes from the `--accept=` flag a human typed; no agent result, no
verification file and no transcript reaches this call.

### scripts/auto.mjs: `if (acceptDelegated) {`

The review that binds a sign-off is the one at the branch head. Epic #715's
human accepted legal gate #720 at 09:42 over a review that predated #718's
integration; the review that found the redaction leak ran at 09:46, and the
fixer then edited the signed document. Fails closed: no review at head, no
acceptance, unless the human says `--force`. A review that could not run
(`skipped`) is not a review at head either.
The delegate's acceptance (#188): the same guardrails the park applies,
for the chief of staff to retry after CI went green or evidence landed.

### scripts/auto.mjs: `if (!outcome.already) {`

Which review the human signed against, so the close can tell a must-fix
they already read from one they never saw. Null when forced.

### scripts/auto.mjs: `(state.pendingStatusUpdates ??= {})[id] = "passed";`

The acceptance moved the task out of `awaiting_acceptance`, so the
committed progress table owes a row. `queueStatus` is not in scope yet
(it is built with the scheduler below); the queue it writes to is.
