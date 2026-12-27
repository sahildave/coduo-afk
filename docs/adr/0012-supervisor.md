# 0012: The supervisor and unattended runs

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/auto.mjs`: `const SUPERVISOR_WALL_MS = 240_000 + SUPERVISOR_RETRY_TIMEOUT_MS;`

The supervisor — advisory, off the critical path

scripts/supervisor.mjs judges six events. It OBSERVES; it does not own the
queue, and nothing below may let it. Three properties hold that line:

 1. **Never on the critical path.** `observe` captures its context
    synchronously — at the exact moment the event fires, after the
    lifecycle assignment it observes — and then returns. The judgment runs
    on a serialized chain that the scheduler loop never awaits, so no
    builder start, integration dequeue or `schedulerDone` test ever waits
    behind a model session. The chain is drained once, after the loop.
 2. **Bounded.** `runSupervisor` bounds its own agent at the supervisor
    role's 180s `timeoutMs` (SIGTERM, then SIGKILL 5s later). That bound
    depends on the child's stdio reaching EOF, which an orphaned
    grandchild can delay indefinitely, so `observe` puts an outer wall
    clock over the whole call, with room for the one re-prompt. On expiry the observation is abandoned; the
    child is already condemned and nothing waits for it.
 3. **Never fatal.** The module is loaded lazily through a catch, every
    call is wrapped, and the chain swallows rejections. A supervisor that
    is absent, throws, hangs, or is unauthenticated costs the run exactly
    one log line and nothing else.

Proposed commands are PRINTED, never executed, with one exception: a `ledger`
entry is written by the runner (#14), because a verdict that lives only in a
pruned log cannot be corrected. Executing the others would put gate release (`afk run`) and worktree destruction
(`afk reset`) under an LLM's discretion, which is the authority split this
whole design exists to keep.

### `scripts/auto.mjs`: `const supervisorMode =`

"off" fires nothing at all; "never" still produces the runner's own
deterministic reading and its notification, for free, with no session;
"auto" (the default) and "always" are `shouldConsult`'s own vocabulary.

### `scripts/auto.mjs`: `const runSnapshot = () => {`

A compact projection of run state, not the state file: `evidence` is
JSON-stringified whole into the prompt, and `taskVerification` blobs would
reproduce the oversized-prompt failure the evidence budget exists to avoid.

### `scripts/auto.mjs`: `const recordSalvage = (decision) => {`

The evidence behind a `salvage` recommendation, captured at the moment it
is made. The worktree of a FAILED lane is retained on purpose (see
`finishIntegration`: only `passed` calls `removeTaskWorktree`), and a
terminal failure is the only lane failure the supervisor observes, so the
retry path's `resetTaskWorktree` can never have wiped what is recorded
here. Reading it is a `git status` in a directory nobody would think to
look in; this is what makes it findable.

### `scripts/auto.mjs`: `try {`

Never fatal, and never silent: a lane whose status cannot be read is
still worth naming by path.

### `scripts/auto.mjs`: `paths = changedPaths(worktree).filter((file) => !isBookkeeping(file, config));`

`runs/` and the rest of `isBookkeeping` is the runner's own output, not
the lane's — the same filter `runBuilder` uses for `producedFiles`.
Listing it here would bury the two files a human came to look at.

### `scripts/auto.mjs`: `if (supervisorMode === "off") return supervisorChain;`

"off" is the only mode that fires nothing. The other three are
`shouldConsult`'s vocabulary and are handed straight through, so "never"
still yields the runner's own deterministic reading without a session.

### `scripts/auto.mjs`: `` if (!decision.reused) sayModelSwitch(`supervisor (${event})`, decision.modelCheck); ``

A cached decision is an earlier session's answer; its switch was logged then.

### `scripts/auto.mjs`: `const recordSupervisorFindings = () => {`

(#14) The supervisor's ledger entries wait in `state.pendingLedgerEntries` and
are written only from `flushStatuses`, when no integration is running. Once the
ledger is tracked, a write during an integration fails it with "merger left the
tree dirty", and `restoreMain` would throw the entry away. The queue is in state
so a restart keeps it.

Fail direction: OPEN. A ledger that cannot be written costs a WARN and a comment
on the task's issue, never the run.

### `scripts/auto.mjs`: `const postUnrecordedVerdict = (verdict, refused) => {`

(#14) The answer goes on the task's issue, or on the epic's for a run-wide event.
Without an epic, task ids are not issue numbers, so nothing is posted.

### `scripts/auto.mjs`: `for (const entry of proposals) {`

Advisory only. These are printed for a human to run, never spawned.

### `scripts/auto.mjs`: `const record = supervisorRecord(decision, commands, {`

And onto the surface a human actually types. The log line above is the
only place two epics' correct diagnoses ever appeared, and neither human
saw one while it still mattered.

### `scripts/auto.mjs`: `runLifecycles: taskId ? null : runSnapshot()?.tasks ?? null,`

(#179) A run-wide note expires on any task's move (`supervisorAdvice`).

### `scripts/auto.mjs`: `state.supervisor = record;`

Two keys, deliberately. `state.supervisor` stays the LATEST record as
an object because `supervisorAdvice` (scripts/scheduler.mjs, via `afk
status`) reads it that way and shows one live diagnosis — turning it
into an array would silently break the one surface an operator types.
`state.supervisorLog` is the append-only history that fix exists for.

### `scripts/auto.mjs`: `const salvaged = decision.recommendation === "salvage" && recordSalvage(decision);`

A `salvage` verdict names work that exists only as uncommitted files in
a lane worktree. Record what and where, now, while the supervisor is
still holding the reason. Never commits, never integrates, never opens
a PR — the lane failed its gate and that judgment is a human's.

### `scripts/auto.mjs`: `try {`

Includes an unimportable module, a thrown entry point and a notifier
that blew up. None of them is the run's problem.

### `scripts/auto.mjs`: `} catch {}`

Even the log line is optional.

### `scripts/supervisor-advice.test.mjs`: `import test from "node:test";`

scripts/supervisor-advice.test.mjs — the diagnosis a human never saw.

Two live epics turned on a supervisor call that was mechanically right — the
fast-forward cause, the exact `afk reset`, and why the retry would work this
time — and both times it existed only as one line in `.afk/agent-auto.log`,
which nobody opens while a run is going. Its accuracy argues for a second
surface, not for giving it the loop.

A separate file because `afk selftest` discovers every `scripts/*.test.mjs`,
so a lane adding a file cannot conflict with a lane adding another.

### `scripts/supervisor-advice.test.mjs`: `assert.equal(supervisorRecord({ ...DECISION, recommendation: "leave" }, [], { at: AT }), null);`

`leave` with nothing proposed is the supervisor saying the run is fine.
Recording it would push the last real diagnosis out of view.

### `scripts/supervisor-advice.test.mjs`: `assert.ok(supervisorRecord({ ...DECISION, recommendation: "leave", wake: true }, [], { at: AT }));`

Unless it still wants a human, which is the whole point of `wake`.

### `scripts/supervisor-advice.test.mjs`: `assert.match(lines[1], /advisory/);`

It proposes; it does not act. Saying so on the surface a human reads keeps
the guarantee legible rather than buried in the allowlist's source.

### `scripts/supervisor-advice.test.mjs`: `const state = {`

The failure this avoids: a note about lane 23 still on screen after the
retry passed, which teaches an operator to skim past the block entirely.
Any move off the lifecycle the diagnosis was made against counts — the
reset it PROPOSES lands on `pending`, so a list of "resolved" states would
leave its own remedy's outcome on screen forever.

### `scripts/supervisor.mjs`: `import { existsSync, readFileSync } from "node:fs";`

scripts/supervisor.mjs — judgment at the events, and none of the loop.

docs/epic-schema.md, "`supervisor`": "An LLM with real authority over
judgment, and none over the loop."

The constraint that shapes every line below:

  THE SUPERVISOR CANNOT MOVE A TASK, START A BUILDER, OR ORDER AN INTEGRATION.

So this module has no state transition in it, no queue, no timer and no
scheduler import beyond two pure classifiers. It produces a *decision*; the
runner turns the decision into `afk` commands, in code, from a fixed
allowlist that contains no lifecycle verb. `supervisorCommands` is the whole
of "it acts through the same `afk` commands a human would" — the model
proposes an action by name, the runner renders it to argv, and the model is
denied `Bash(afk:*)` so it can never be the thing that executes.

## The shape

  1. `supervisorEvidence`  — pure. Runner context in, a compact, bounded,
                             secret-free evidence object out.
  2. `supervisorPrior`     — pure. Evidence in, the runner's OWN deterministic
                             reading out, with `locked` set when that reading
                             rests on an observed fact rather than a signal.
  3. `parseSupervisorOutput` — pure. Agent text in, decision out. Never throws.
  4. `mergeDecision`       — pure. Prior + model decision out; a locked prior
                             wins.
  5. `supervisorCommands`  — pure. Decision in, argv arrays out, everything
                             off the allowlist refused with a reason.
  6. `runSupervisor`       — the one impure function; `runAgent` injected.

and six thin event entry points over (6), one per event in the specification:
`onLaneFailed`, `onIntegrationFailed`, `onLaneBlocked`, `onGateReached`,
`onEpicEnded`, `onHumanAsked`.

## Why the prior exists, and why it comes first

Two reasons, and both are about not making the run worse.

**The model is not on the critical path.** Every event has a complete
deterministic decision *before* any agent starts. If the model is unavailable,
unauthenticated, slow or wrong, the prior stands and the runner is exactly as
well off as it is today. A supervisor that could hang a run by being down
would be a resident dependency, which is the thing docs/epic-schema.md
refuses.

**Most events do not need a model at all.** An expired login is not an
ambiguous failure; it is a fact in the transcript, and `finishBuilder` already
reads it. Consulting a model about it would be paying tokens to be told what
the runner just observed. `shouldConsult` therefore skips the session whenever
the prior is locked — which is what bounds the cost on the failure mode that
fires most often.

## What is NOT wired

Nothing calls any of these entry points. The events all fire inside
`scripts/auto.mjs`, which belongs to another lane this wave, and inventing a
second event source here — a poller, a timer, a watcher — is explicitly
refused by the specification ("No timer, no polling"). So this module is an
independently invocable unit with a CLI (`afk supervise <event>`) and a
one-line call site per event, listed in this lane's report and in
docs/deferred.md.

### `scripts/supervisor.mjs`: `import { INFRA_FAILURE_MS, isNoOpDecision, looksLikeInfra, neverReachedApi } from "./scheduler.mjs";`

Two pure classifiers, reused rather than reimplemented. The runner already
decides "is this cluster infra?" one way; a supervisor that decided it a
second way would be the second source of truth this role is forbidden to be.
Nothing else from scheduler.mjs is imported, and in particular nothing that
touches `state` — see the structural test in scripts/supervisor.test.mjs.

### `scripts/supervisor.mjs`: `const LIMIT_RE = /usage limit|rate limit|quota/i;`

The prose a hard quota arrives as. AGENTS.md failure mode 4: `You've hit your
usage limit ... try again at Aug 16th`. The regex below only says "this text
is about a usage limit"; it deliberately does not try to parse the date, which
is the exact job the specification hands to the model.

### `scripts/supervisor.mjs`: `export const CLASSIFICATIONS = {`

The classification each event may return. Per event, because "infra versus
bad ticket" is a lane question and a gate has no such axis; one shared enum
would let a model answer `bad-ticket` to "the epic ended".

### `scripts/supervisor.mjs`: `export const RECOMMENDATIONS = {`

What the supervisor may recommend. Note what is absent from every list:
`pass`, `fail`, `integrate`, `schedule`, `start`. Those are the four things
docs/epic-schema.md says it does not own, and they are not expressible.

  retry-clean  throw the worktree away and let a fresh agent try again
  salvage      the work is worth keeping; a human should look at the branch
  halt         the cause is shared; starting more lanes wastes them
  leave        do nothing, this resolves itself or is already handled
  wake-human   this needs a person now
  answer       there is nothing to do; the output is the answer

### `scripts/supervisor.mjs`: `export const SUPERVISOR_JSON_SCHEMA = '{`

The JSON contract, as the agent is shown it. A string, not a schema object,
for the same reason the verifier's is: it is prompt text, and what makes it
safe is `normalizeDecision` discarding anything off-schema, not a validator.

### `scripts/supervisor.mjs`: `const ids = (value) =>`

---------------------------------------------------------------------------
The action allowlist — "the same `afk` commands a human would"
---------------------------------------------------------------------------

Every entry here is a command a human already types. There is deliberately no
entry that moves a task to `passed` or `failed`, no entry that enqueues an
integration, and no entry that starts a builder outside the queue: those are
the runner's, and an allowlist that cannot express them is a stronger
guarantee than a rule saying not to.

`run --task=` is the one that looks like scheduling and is not: it is the
documented way a HUMAN releases a `gate: before` task, and it is emitted only
when the caller supplied the dag path a human would also have to supply.

### `scripts/supervisor.mjs`: `reset: ({ taskIds } = {}) => {`

Throw a lane's worktree away and let it be picked up fresh. Retry-clean.

### `scripts/supervisor.mjs`: `run: ({ taskId, dagPath } = {}) => {`

Release a human gate, exactly as the human would. Needs the dag path.

### `scripts/supervisor.mjs`: `ledger: ({ type, source, text, appliesTo } = {}) => {`

Record a cross-lane finding so a later lane inherits it. Triage.

### `scripts/supervisor.mjs`: `status: () => ["status"],`

Read-only. Both exist so "go look" is expressible without prose.

### `scripts/supervisor.mjs`: `const supervisorCanCorrect = (name, args) => name !== "run" || ids(args?.taskId).length === 0;`

(#14) `run` also needs the DAG path, which only the runner has. Asking the
supervisor again cannot supply it, so that refusal costs no second session.

### `scripts/supervisor.mjs`: `const LOOP_VERBS = /^(pass|passed|fail|failed|integrate|merge|schedule|start|close|skip)$/i;`

Words that mean the model tried to take the loop. Matched only to produce a
better refusal message than "unknown command"; the allowlist above is what
actually stops it.

### `scripts/supervisor.mjs`: `export const supervisorCommands = (decision, { dagPath = null } = {}) => {`

The decision's actions, rendered to `afk` argv arrays.

@returns {{commands: {argv: string[], why: string|null}[], refused: {command: string, why: string}[]}}

### `scripts/supervisor.mjs`: `const clipCheckOutput = (value) => {`

A check's output is clipped at BOTH ends, not just the head — the same split
`clipOutput` uses in scripts/worker.mjs, and for the same reason. A test
runner puts the assertion, the diff and the summary at the END of its output;
head-only clipping fed the supervisor the compiler preamble and threw away
the line that says what failed. The head is still kept because `tsc`, `eslint`
and a Node stack trace put the FIRST diagnostic at the top.

### `scripts/supervisor.mjs`: `export const supervisorEvidence = (event, context = {}) => {`

What the supervisor is given, per event.

Bounded on purpose. A failed lane's check output can be megabytes, and a
prompt that carries all of it reproduces AGENTS.md failure mode 5 (the merger
that died on a 1.3M-token prompt) in a new place. Only the FIRST failing check
is carried, tail-clipped: a suite stops at its first failure anyway, and the
later entries are noise.

It is also deliberately not the codebase. docs/epic-schema.md: these sessions
read "logs, reports and state rather than the codebase". Paths are named so
the agent can read more if it decides to; nothing is inlined for it.

### `scripts/supervisor.mjs`: `run: context.run ?? null,`

The run as the runner sees it: lifecycle per task and what is in flight.
A snapshot, read by the caller; this module never reads state.json.

### `scripts/supervisor.mjs`: `delivery: context.delivery`

(#179) A refused push or failed PR creation at closeout, with the
refusing hook's own words. Clipped: a hook can print a whole log.

### `scripts/supervisor.mjs`: `mustFix: clipReviewItems(context.verifier.mustFix),`

The items themselves, not their count (#152): the owner's message is written
from this, and "one must-fix item" sends them looking. `blocking` keeps the
counted reasons, which also say why a review was inconclusive. `mustFix` names
whatever made the review recommend must-fix: its own lines, then blockers,
unwired symbols and unread seams no line already names.

`fixedByFixPass` says the closeout fix pass repaired the item after the review,
so the message does not call it open. It is false when unsure: calling a fixed
item open costs a look, calling an open one fixed hides it. A criterion is matched
by its id, never its text, because tasks share boilerplate criteria (#154).

`mustFix`, `unmetCriteria` and `openMinorFindings` are null, never empty or 0,
when no usable review could be read: that is not "nothing to fix". Each text is
clipped and no item is dropped. `closeoutPath` is the rendered `closeout.md`,
null until the epic closes; `reportPath` is the review's `report.json`.

### `scripts/supervisor.mjs`: `neverReachedApi: neverReachedApi(verification),`

Decided HERE, by the scheduler predicate, against the raw verification —
the prior reads the answer and never the counters. A second place that
asks "are the tokens zero?" is a second definition of an infra death, and
the counters are the half of it that lies (scheduler.neverReachedApi).

### `scripts/supervisor.mjs`: `timedOut: Boolean(failedCheck.timedOut),`

Carried because a check KILLED at its bound is a different event
from a red one, and the prior below said the same sentence about
both. `timeoutMs` is deliberately left behind: the prior needs to
know that the bound fired, not how long it was.

### `scripts/supervisor.mjs`: `recentFailures: (context.recentFailures ?? []).map((entry) => ({`

The cluster signal the breaker uses. Two unrelated near-instant failures
is the environment; one is not enough to say (which is the hole this role
exists to cover).

### `scripts/supervisor.mjs`: `artifacts: {`

Named, not inlined. The agent may read them; the prompt does not carry them.
The builder's phase checklist rides the verification record, so it is
named here for every lane event without each call site having to pass it.

### `scripts/supervisor.mjs`: `tail: clip(context.tail, 4_000),`

Free text the runner already printed, e.g. the agent's last message.

### `scripts/supervisor.mjs`: `const TIMEOUT_SIGN = /timed out after \d+|timeout of \d+ ?ms exceeded|timeout \d+ ?ms exceeded|exceeded timeout of \d+/i;`

---------------------------------------------------------------------------
A red gate, read before the run halts on it (#179)
---------------------------------------------------------------------------

### `scripts/supervisor.mjs`: `const TIMEOUT_SIGN = /timed out after \d+|timeout of \d+ ?ms exceeded|timeout \d+ ?ms exceeded|exceeded timeout of \d+/i;`

A test that gave up waiting. `Timeout 90000ms exceeded` is Playwright's
locator wording (harbour #545 launch-545g); the rest are vitest's and node's.

### `scripts/supervisor.mjs`: `const FAILED_TEST_LINE = /\bFAIL\b|❯|✘|×|\bnot ok\b|^\s*\d+\) /;`

A line naming a failed test's file: vitest's `FAIL` and `❯`, Playwright's
numbered `1) [project] › file:line`, node's `not ok`. A passing file's `✓`
line is not one.

### `scripts/supervisor.mjs`: `const failedTestFiles = (lines) => [...new Set(lines`

The test files the output says failed, as printed (relative to some root).

### `scripts/supervisor.mjs`: `const inDiff = (file, changed) => changed.some((path) => path === file || path.endsWith('/${file}'));`

Playwright prints a path relative to its testDir, the diff relative to the
repo, so a printed path matches a changed one on a whole-segment suffix.

### `scripts/supervisor.mjs`: `const ENVIRONMENT_SIGNS = [`

Lines that say the machine, not the code, made a gate red. Each one is a
failure the runner has paid for: a port another process held, a local
service that was not up yet, a schema cache not ready, a dev server that
compiled past a test's own wait. harbour #489 halted three times on these
over 18.5 hours and its code was never the cause.

### `scripts/supervisor.mjs`: `[/GitHub returned HTTP 5\d\d\b|api\.github\.com\S*\s.*\b5\d\d\b/i, "GitHub returned a server error"],`

#223, harbour #545 launch-545f: a roadmap read during `next build` got a 502.
A 4xx is the request's fault and stays out; an issue number in the path is
not a status, so the 5xx must follow the URL after a space.

### `scripts/supervisor.mjs`: `const TICKET_SIGN = /AssertionError|SyntaxError|TypeError|ReferenceError|error TS\d+/;`

Only read when no environment sign counted. An assertion whose own error names
the held port is still the port; see `readFailures` for one that does not.

### `scripts/supervisor.mjs`: `const readFailures = (lines) => {`

(#149) Once an assertion failed, an environment sign counts only on a line of
some failure's own error: the failure's header, the first line under it, or a
line shaped like an error or its cause before the next result. Suites print
refused connections while passing, and 11 of 14 reruns granted on one host
failed again.

Fail direction: towards `environment`. Reading noise as the environment costs
one gate run; reading a real refusal as the ticket halts the epic. So a refused
connection in ANY failure's error keeps `environment`, even beside an unrelated
failed assertion, and output with no failed assertion is read as before.

An assertion in captured output (`stderr |`, `console.error`), or one with no
failure header that a passing result follows, was logged by a passing test: it is
not a failed assertion (#154). A received value in the assertion's diff is the
failure's own error; an expected value (`-`) is what the test asked for, so it is not.

Inside a failure, an indented line that carries a non-timeout environment sign also
counts, so an error object's field (`details: '... ECONNREFUSED ...'`) is read. A
`stderr | <file> > <test>` block counts too when that test has a failure header: it is
the failing test's own output, not a passing test's noise (#154 review).

### `scripts/supervisor.mjs`: `export const classifyGateFailure = ({ output = "", timedOut = false, changedFiles = null } = {}) => {`

The deterministic reading of one red gate command: `environment` at high
confidence when its output carries a line from `ENVIRONMENT_SIGNS` (once an assertion
failed, only in a failure's own error, #149), `ticket`
when it names a broken assertion or a compile error instead, `unclear`
otherwise. The runner reruns the gate once on `environment`/`high` and halts
on anything else, exactly as before.

Fail direction: CLOSED. A command killed at its own bound is `unclear` even
when a sign is present, because a rerun would hold the gate for another full
bound and a hang is not a flake. A real regression misread as environment
costs one more gate run and still halts: the rerun must be green on the same
tree.

`changedFiles` is the epic's diff, repo-relative (#223): a timeout in a test
file it names is `ticket`, not `environment`. Null means no diff was read.

@param {{output?: string, timedOut?: boolean, changedFiles?: string[]|null}} failure
@returns {{classification: "environment"|"ticket"|"unclear", confidence: "high"|"medium"|"low", evidence: string[]}}

### `scripts/supervisor.mjs`: `if (Array.isArray(changedFiles) && !timedOut && lines.some((line) => TIMEOUT_SIGN.test(line))) {`

(#223) A timeout is the environment only in a test the epic did not touch.
One in a file its diff changed is the epic's own test, and outranks any
other sign beside it: a test this branch wrote that never finishes is the
branch's to fix. No diff to read keeps the #179 reading.

### `scripts/supervisor.mjs`: `export const earnsGateRerun = (reading) =>`

Whether a reading earns the one automatic rerun.

### `scripts/supervisor.mjs`: `export const GATE_RERUNS_MAX = 20;`

(#179) Append one gate rerun to `state.gateReruns`, keeping the newest
`GATE_RERUNS_MAX`. One entry per rerun: at most one per start for the
baseline, one per failed post-merge check, one per closeout gate (#77).

### `scripts/supervisor.mjs`: `export const supervisorPrior = (evidence = {}) => {`

The deterministic decision, from the evidence alone.

`locked: true` means this rests on a MECHANICALLY OBSERVED fact — a transcript
that says the login expired, a cluster the breaker already classified — and
not on an inference. A locked prior is not overturnable by the model
(`mergeDecision`), and it also skips the model entirely (`shouldConsult`).

Everything else is `locked: false` and low or medium confidence, which is the
honest state of affairs: a single lane that failed after four minutes with a
failing test could be a bad ticket, a broken baseline, or a flake, and no
signal available to this function distinguishes them. That is precisely the
judgment docs/epic-schema.md hands to an LLM.

### `scripts/supervisor.mjs`: `return prior({`

`blocked` in this runner means "the agent produced no source change",
which is one observation covering two very different causes: an agent
sitting at a permission prompt, and a ticket that was already done. Both
want a human, so the recommendation is safe while the classification is
genuinely open.

### `scripts/supervisor.mjs`: `if (evidence.neverReachedApi) {`

lane_failed / integration_failed.
Above the auth branch on purpose. Both can hold at once, and they are two
different halts: an expired login says every later lane dies the same way,
a lane that never reached the API says THIS one never started. The narrower
fact is the one worth telling the human, and neither is overturnable.

### `scripts/supervisor.mjs`: `return prior({`

Deliberately NOT locked, and this is the point of AGENTS.md failure mode
4. The runner can see "a usage limit was hit" and cannot see whether the
reset is in five minutes or six days, because the provider says it in
prose when it says it at all. Reading that sentence is the model's job.

### `scripts/supervisor.mjs`: `return prior({`

One near-instant failure. The breaker needs two before it says anything,
so today this is silently retried as a bad ticket. It is the single most
valuable thing to ask about and it is not lockable, because a ticket CAN
fail this fast.

### `scripts/supervisor.mjs`: `why: [`

A check killed at its bound is not a red one, and calling 124 an exit
code sends the reader after a broken assertion for a command that never
returned (#70). The set of causes is a different set, so it is named as
a different set.

### `scripts/supervisor.mjs`: `export const shouldConsult = (priorDecision, consult = "auto") => {`

Whether an event is worth a session.

This is the cost bound, and it is one line of policy: **a locked prior needs
no model.** An expired login, a breaker cluster and a human gate are all
facts, and paying tokens to be told a fact is the failure mode that makes an
event-driven supervisor expensive. Everything ambiguous — which is the set the
role exists for — is consulted.

`consult` overrides it: `'always'` for `afk supervise --ask`, `'never'` for a
dry run or an offline test.

### `scripts/supervisor.mjs`: `export const lastJsonBlock = (text) => {`

The last fenced block that parses as a JSON object. See verifier.mjs.

### `scripts/supervisor.mjs`: `continue;`

Not this one. A block that does not parse is prose, not an error.

### `scripts/supervisor.mjs`: `export const normalizeDecision = (value, event, fallback = {}) => ({`

Coerce whatever the model emitted into the schema, dropping the rest.

Actions survive as data only; they are not validated against the allowlist
here, because `supervisorCommands` is the single place that decides what may
reach a shell and two such places would eventually disagree.

`fallback` is the runner's own prior. A classification or a recommendation
that is not in this event's enum is a value the model invented, and falling
back to the runner's reading is more honest than falling back to a constant —
"unclear" is not even a legal answer to "how did the epic end".

### `scripts/supervisor.mjs`: `export const mergeDecision = (priorDecision, model, event) => {`

Prior + model output → the decision the runner acts on.

The merge rule is the authority split in three lines:

- a LOCKED prior keeps its classification and its recommendation whatever the
  model said, and the disagreement is recorded in `problems` rather than
  dropped, because a model arguing with an observed fact is worth seeing;
- an unlocked prior is fully overridable — that is what the session is for;
- the prior's `why` is always kept, so the human can see what the runner
  thought before the model spoke.

### `scripts/supervisor.mjs`: `export const parseSupervisorOutput = ({`

The whole of "agent output in, decision out". Pure, total, never throws.

`status` is about whether a JUDGMENT was obtained, never about the run:

  ok            a schema-shaped block was found
  skipped       no session was run; the prior is the decision
  unparseable   the agent exited 0 and emitted no usable block
  agent_failed  the agent process exited non-zero or timed out
  auth_failed   the transcript says the claude login expired

On every path other than `ok` the decision is the prior. A supervisor that
could not be reached costs the run nothing, which is the property that lets it
be wired into a hot loop at all.

### `scripts/supervisor.mjs`: `status = "auth_failed";`

The same policy scripts/auto.mjs and scripts/verifier.mjs hold: name it,
name the fix, halt nothing here. This module owns no loop to halt.

### `scripts/supervisor.mjs`: `export const supervisorLifecycle = (decision, current = "blocked") => {`

The runner-owned lifecycle interpretation of a blocked-lane verdict.

A supervisor may only make this one narrow verdict actionable: a
high-confidence `no-op-ticket` means the blocked lane is already satisfied.
`recommendation` is not read (#40): the verdict and its confidence carry the
decision, and requiring `leave` left eight tasks blocked for a night behind a
correct verdict that said `wake-human`. The worse error is a false no-op, which
builds dependants on work that is not there, so anything below "high" stays
blocked and a human decides with `afk reset --no-op`. The function is pure; `auto.mjs` owns the state mutation after it
has waited for the verdict.

### `scripts/supervisor.mjs`: `export const supervisorNotification = (decision) => {`

The notification for a decision, or null.

This function deliberately does not notify. Two notifiers already exist
(`scripts/heartbeat.mjs` for stalls, `scripts/runtime-herdr.mjs` for blocked
lanes and auth death) and docs/notifications-and-agent-scope.md §1 is an open
plan to replace BOTH with one clickable `terminal-notifier` call. Adding a
third here would give that plan a third call site to migrate. So the
supervisor returns the words and the caller — which already holds a `notify`
— fires it:

    const note = supervisorNotification(decision);
    if (note) notify(note.title, note.message);

@returns {{title: string, message: string}|null}

### `scripts/supervisor.mjs`: `export const renderSupervisorOutcome = (decision, { dagPath = null } = {}) => {`

The one-line report `afk supervise` prints, matching the house style.

### `scripts/supervisor.mjs`: `export const eventSignature = (evidence) => {`

A stable name for "this exact event, again".

A flaky suite that fails #207 three times in a row produces three identical
events. Without this, that is three sessions for one judgment. With it, it is
one session and two cache hits — and the moment anything material changes
(a different check fails, the attempt count moves, another task joins the
failure cluster) the signature changes and a fresh judgment is paid for.

The attempt count is deliberately part of the signature only through the
evidence: two attempts that failed identically are the same question.

### `scripts/supervisor.mjs`: `epic: normalizeId(evidence.epic?.id ?? evidence.epic ?? null),`

The epic. Everything else in this hash describes a SHAPE — which event,
which task, what failed — and two epics with the same shape are common:
three tasks passed, nothing timed out, same close reason. Epic #12 closed
with exactly #7's shape and replayed #7's decision, so the runner
announced "Epic 7 is genuinely done" at the close of #12. Same failure as
docs/findings.md 3.12 one level up: that fix made two *outcomes* of one
epic distinct, and left two epics with one outcome identical.

### `scripts/supervisor.mjs`: `evidence.tally?.status ?? null,`

The epic's outcome. Without it every `onEpicEnded` for one epic hashes
the same — taskId is null, no check failed, nothing timed out — so a
successful close REPLAYED the cached decision from an earlier failed
one. After the first live epic finally passed, the supervisor announced
"the epic closed with nothing merged... the merger never ran", which had
been true an hour earlier and was now the opposite of the truth
(docs/findings.md 3.12). A wrong summary from the component whose job is
explaining what happened is worse than no summary.

### `scripts/supervisor.mjs`: `evidence.tally?.failed ?? null,`

(#179) Which tasks, not only how many. #489's end-of-epic text still
said "flaky email test" after that task passed: the count matched an
earlier failed end, so the earlier judgment was replayed. Every task's
lifecycle is in the key, so any move is a fresh judgment.

### `scripts/supervisor.mjs`: `export const SUPERVISOR_MAX_CALLS = 24;`

The per-run session budget.

docs/epic-schema.md estimates "roughly 10–20 such calls" for an 8-task epic.
A flaky suite can beat that estimate badly, and an epic that quietly spends
200 sessions on the same failing test is the failure this cap exists for. On
exhaustion the supervisor does not error: it stops consulting and returns the
prior, which is exactly what it does when the model is down. Degraded, not
broken.

### `scripts/supervisor.mjs`: `const parseJsonOrNull = (path) => {`

A corrupt cache entry is not worth a second thought; pay for the judgment.

### `scripts/supervisor.mjs`: `export const supervisorSettingsArg = (role, config = null) => settingsArg(role, config);`

The supervisor's permission profile as a `--settings` payload. `settingsArg`
renders the whole profile for any role whose sandbox names no cwd, which is
every read-only role — see the note on `verifierSettingsArg`.

### `scripts/supervisor.mjs`: `export const supervisorAgent = (role, config) => ({`

The effective agent invocation. `bypassPermissions: false` is the point.

### `scripts/supervisor.mjs`: `export const spawnSupervisor = async ({ root, agent, promptPath, streamPath, key }) => {`

Spawn the supervisor agent. The default `runAgent`; every test injects its
own, so no test in this repo can reach a model.

### `scripts/supervisor.mjs`: `const cwdKey = 'supervise-${key}';`

Not the project root. The cwd is the one directory Claude Code grants
unconditionally, and `allowWrite` cannot take that grant back — so an
advisory role that runs at the project root can write the run it is
advising on (scripts/worktree.mjs `roleCwd`, docs/findings.md 3.2). This
role reads logs, run state and panes, all by absolute path from its prompt,
so an empty directory costs it nothing. Resolved BEFORE the command is
built: Codex takes the same boundary from `--cd`.

### `scripts/supervisor.mjs`: `export const runSupervisor = async ({`

Judge one event.

**Never throws**, and never blocks on the model: the prior is computed first
and is returned unchanged if anything at all goes wrong. A caller may treat
this as an ordinary function call in its hot path.

@param {object} args
@param {string} args.root project root
@param {object} args.config .afk-setup/config.yaml
@param {string} args.event one of SUPERVISOR_EVENTS
@param {object} args.context the per-event context object (see the entry points)
@param {'auto'|'always'|'never'} args.consult override the cost gate
@param {Function} args.runAgent injected spawn seam
@returns {Promise<object>} the decision

### `scripts/supervisor.mjs`: `return decision;`

Writing the artifact is a convenience for the human, not part of the
decision. A read-only or full disk must not turn a judgment into a crash.

### `scripts/supervisor.mjs`: `const budget = readBudget(root);`

The three cheap exits, in order: cache, budget, cost gate. Each of them
returns a complete decision, so none of them is a failure path.

### `scripts/supervisor.mjs`: `const cached = event === "epic_ended" ? null : budget.seen?.[signature];`

epic_ended is never replayed: its signature cannot see the head sha or the
verifier result, so a cached end replays must-fix items already fixed.

### `scripts/supervisor.mjs`: `export const SUPERVISOR_RETRY_TIMEOUT_MS = 90_000;`

(#14) A malformed action gets one more session, told what was refused and what
the action takes. Only the refused actions are replaced: the first verdict and
its well-formed actions stand, so a second session cannot change the diagnosis.
It is short because nothing is left to investigate, it counts against the run's
session budget, and if it dies the first refusal stands.

### `scripts/supervisor.mjs`: `const withoutPings = (text) =>`

A verdict quotes import paths such as `@/lib/x` and `@tauri-apps`. On an issue,
`@name` notifies that GitHub account.

### `scripts/supervisor.mjs`: `decision.modelCheck = modelCheck(raw);`

Which model(s) answered this judgment; scripts/model-check.mjs.

### `scripts/supervisor.mjs`: `return finish(decision);`

Same reasoning as the decision artifact: bookkeeping, not the judgment.
An unwritable budget file costs money, not correctness.

### `scripts/supervisor.mjs`: `export const onLaneFailed = ({ root, config, runAgent, consult, ...context }) =>`

---------------------------------------------------------------------------
The six event entry points
---------------------------------------------------------------------------

One per event in docs/epic-schema.md. Each takes a plain context object of
things the runner ALREADY HOLDS at the moment the event fires, and each is a
single call the integrator adds at that site. None of them reads state.json,
the DAG, or the queue; everything they know is passed in.

### `scripts/supervisor.mjs`: `export const onLaneFailed = ({ root, config, runAgent, consult, ...context }) =>`

A lane failed terminally (after its retries).

Call site: `finishBuilder` in scripts/auto.mjs, in the final `else` — after
`recordOutcome(...)` has classified the cluster and the lifecycle has been
set. AFTER, so the supervisor never races the transition it does not own.

@param {object} args
@param {string} args.root @param {object} args.config
@param {string} args.taskId @param {object} args.task the DAG task
@param {number} args.attempt @param {object} args.verification worker verification.json
@param {{taskId: string, durationMs: number}[]} args.recentFailures the breaker's window
@param {string} args.tail the agent's last message, if the caller has it

### `scripts/supervisor.mjs`: `export const onIntegrationFailed = ({ root, config, runAgent, consult, ...context }) =>`

An integration failed terminally.

Call site: `finishIntegration` in scripts/auto.mjs, in the `else` branch of
the retry test, after `recordOutcome(taskId, true)`.

### `scripts/supervisor.mjs`: `export const onLaneBlocked = ({ root, config, runAgent, consult, ...context }) =>`

A lane blocked — the builder produced no source change, or a herdr pane is
sitting at a prompt.

Call site: `finishBuilder`'s `result.outcome === "blocked"` branch.

### `scripts/supervisor.mjs`: `export const onGateReached = ({ root, config, runAgent, consult, ...context }) =>`

A gate is reached and the run cannot proceed past it without a human.

Call site: the `schedulerDone` branch in auto.mjs's loop, where `gated` is
already computed. `gate: 'after'` is Lane L's; the context field exists so
that wiring is a value, not a code change.

### `scripts/supervisor.mjs`: `export const onEpicEnded = ({ root, config, runAgent, consult, ...context }) =>`

The epic ended — cleanly, or halted.

Call site: after the loop in auto.mjs, next to the final `say(...)`.

### `scripts/supervisor.mjs`: `export const onHumanAsked = ({ root, config, runAgent, consult = "always", ...context }) =>`

The human asked something.

Call site: the CLI (`afk supervise question --question="…"`), which is where a
human question arrives. `consult: 'always'` because a question with no answer
is not an answer.

### `scripts/supervisor.mjs`: `return decision.status === "ok" || decision.status === "skipped" ? 0 : 1;`

Exit code reports whether a JUDGMENT was obtained, never what it judged. A
`halt` recommendation exits 0: the supervisor worked. Turning its opinion
into an exit code would be this module deciding an outcome it does not own.

### `scripts/supervisor.test.mjs`: `import test from "node:test";`

> scripts/supervisor.test.mjs — judgment at the events, and none of the loop.
>
> **No test in this file reaches a model, `gh`, or `herdr`.** Four layers:
>
>   1. the pure functions (evidence, prior, parsing, merge, action rendering)
>      take plain objects and return values, and touch no process at all;
>   2. `runSupervisor` takes its agent spawn as an injected `runAgent`, so every
>      test here supplies its own and the real `claude` is never built into a
>      command line, let alone executed;
>   3. the tests that must NOT spawn assert it by handing in a `runAgent` that
>      fails the test if it is ever called;
>   4. one end-to-end test puts a fake `claude` on PATH ahead of anything real,
>      in a throwaway directory, and a `gh` and a `herdr` that exit non-zero, so
>      any call to either would fail the test loudly rather than reach a network.
>
> The two properties most worth holding are the authority split — it proposes
> `afk` commands and cannot express a lifecycle transition — and the fallback:
> a supervisor that is down, slow or unauthenticated costs the run nothing.

### `scripts/supervisor.test.mjs`: `const VERIFICATION = {`

> A worker verification.json for a lane that failed a check after real work.
> The shape is copied from scripts/worker.mjs, not imagined.

### `scripts/supervisor.test.mjs`: `test("every event has a classification set and a recommendation set", () => {`

> The contract itself
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `const forbidden = /^(pass|passed|fail|failed|integrate|schedule|start|queue|close)$/;`

> The specification's "does not own": the ready queue, slot accounting,
> integration serialization, and the passed/failed transitions. If any of
> these words becomes expressible, the split has quietly moved.

### `scripts/supervisor.test.mjs`: `assert.deepEqual(SUPERVISOR_ACTIONS.reset({ taskIds: ["207"] }), ["reset", "207"]);`

> `reset` and `run` are the two that touch a task at all, and both are
> literally what a human types: `afk reset 207`, `afk run --task=204`.

### `scripts/supervisor.test.mjs`: `test("evidence carries only the first failing check, tail-clipped", () => {`

> Evidence
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `test("a clipped check output keeps its tail, where the assertion is", () => {`

> The test above passed for as long as the clip was head-ONLY: a uniform
> "x".repeat(50_000) fixture cannot tell the two ends apart, and `/more chars/`
> matches either. So this one marks both ends. A test runner prints the
> assertion, the diff and the summary LAST; losing the tail loses the finding.

### `scripts/supervisor.test.mjs`: `test("an observed expired login is infra, locked, and halts", () => {`

> The deterministic prior — what the runner concludes before any model runs
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `const prior = supervisorPrior(`

> scheduler.neverReachedApi, imported rather than restated: counters that
> exist and are all zero, and nothing written. A builder that spent nothing
> and produced nothing never got as far as the ticket, so the ticket cannot
> be what failed.

### `scripts/supervisor.test.mjs`: `const prior = supervisorPrior(`

> Both conditions hold at once. The order matters because the two reasons are
> different halts: an expired login says every later lane dies the same way,
> and a dead harness says this one never started. The specific fact wins.

### `scripts/supervisor.test.mjs`: `const prior = supervisorPrior(`

> Exactly the breaker's own reading (scheduler.looksLikeInfra), reused rather
> than reimplemented — a second opinion here would be a second source of truth.

### `scripts/supervisor.test.mjs`: `const prior = supervisorPrior(`

> AGENTS.md failure mode 4, the one still OPEN. The runner can see that a
> limit was hit; it cannot see whether the reset is in five minutes or six
> days, because the provider says so in prose. That sentence is the judgment.

### `scripts/supervisor.test.mjs`: `const timedOut = supervisorEvidence("lane_failed", laneContext({`

> #70's criterion. `swift test` exited 124 — read as "a bad ticket, a broken
> baseline or a flake" — is the misdiagnosis: the check never returned and
> was killed, so the causes are a different set, and 124 is the runner's own
> code rather than anything the command reported.

### `scripts/supervisor.test.mjs`: `const parsed = (over = {}) => {`

> Parsing and merging
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `const decision = normalizeDecision(`

> "unclear" is not a legal answer to "how did the epic end", so a constant
> fallback would emit a value outside the event's own enum.

### `scripts/supervisor.test.mjs`: `test("allowlisted actions render to afk argv", () => {`

> Actions — "the same `afk` commands a human would"
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `test("the module contains no state mutation and no queue ownership", () => {`

> Structural: it cannot mutate state and it does not own the queue
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `const source = readFileSync(fileURLToPath(new URL("./supervisor.mjs", import.meta.url)), "utf8")`

> The technique is Lane H's, in scripts/verifier.test.mjs. The list is longer
> here because this role is the one with a plausible reason to reach for them.
> Comment lines are stripped first: this file argues about state at length and
> the assertion is about what it DOES, not what it says.

### `scripts/supervisor.test.mjs`: `assert.doesNotMatch(source, /state\.json/);`

> It is handed a run snapshot by the caller; it never opens `.afk/state.json`.

### `scripts/supervisor.test.mjs`: `assert.doesNotMatch(source, /setInterval|setTimeout/);`

> No timer, no polling — docs/build-prompt.md states this as a requirement of
> the design, not a preference.

### `scripts/supervisor.test.mjs`: `assert.doesNotMatch(source, /spawnSync|execFile/);`

> And it never spawns an `afk` command itself: it renders argv, the runner runs it.

### `scripts/supervisor.test.mjs`: `test("the supervisor is the ONE role that keeps the herdr skill", () => {`

> The role record
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `for (const [name, role] of Object.entries(ROLES)) {`

> docs/notifications-and-agent-scope.md, roles table: implementer no,
> integrator no, plan-reviewer no, verifier no, supervisor YES — "Reading
> panes is how it answers 'what is 207 doing'".

### `scripts/supervisor.test.mjs`: `assert.ok(deny.includes("Bash(herdr agent:*)"));`

> It may read a pane. It may not start an agent in one, or close a workspace —
> that would be scheduling, which it does not own.

### `scripts/supervisor.test.mjs`: `assert.ok(deny.includes("Bash(afk:*)"));`

> And it may not run the commands it proposes. The runner runs them.

### `scripts/supervisor.test.mjs`: `assert.deepEqual(settings.sandbox.filesystem.allowWrite, ["/tmp", "/private/tmp", "/var/tmp"]);`

> A sandbox naming no cwd renders the whole profile onto the invocation —
> roles.mjs `settingsArg`. Not re-rendered here; that workaround is retired.

### `scripts/supervisor.test.mjs`: `test("a locked prior spends no session at all", async () => {`

> Running it — always with an injected spawn
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `const root = tempRoot();`

> #489's end-of-epic text still said "flaky email test" after that task
> passed: the tally's counts matched an earlier end, so its judgment replayed.

### `scripts/supervisor.test.mjs`: `await onLaneFailed({`

> A materially different failure is a different question and is paid for.

### `scripts/supervisor.test.mjs`: `const ended = (tally) => eventSignature({ event: "onEpicEnded", tally });`

> The signature is a CACHE KEY: an identical one replays the earlier decision
> verbatim instead of paying for a session. `onEpicEnded` carries no taskId,
> no failed check and no timeout, so the outcome is the only thing telling the
> two apart. Without it the first live epic's successful close replayed the
> failed run's decision and announced "the epic closed with nothing merged"
> over a run that merged everything.

### `scripts/supervisor.test.mjs`: `assert.equal(good, ended({ status: "completed", reason: "every task passed", passed: ["4", "5", "6"] }));`

> Same outcome twice IS the same question, which is what the cache is for.

### `scripts/supervisor.test.mjs`: `const tally = { status: "completed", reason: "every task passed", passed: ["4", "5", "6"] };`

> The fix above made two OUTCOMES of one epic distinct and left two EPICS
> with one outcome identical, which is the same bug one level up. Epic #12
> closed with #7's exact shape — three tasks passed, nothing failed, same
> reason — replayed #7's cached decision, and the runner announced "Epic 7 is
> genuinely done" at the close of #12. Measured on a live run, not imagined.

### `scripts/supervisor.test.mjs`: `assert.equal(`

> A --dag= run carries no epic, and two of those still cache against each
> other exactly as before.

### `scripts/supervisor.test.mjs`: `test("end to end against a fake claude: the read-only profile reaches the process", () => {`

> End to end, offline
> ---------------------------------------------------------------------------

### `scripts/supervisor.test.mjs`: `writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 97\n", { mode: 0o755 });`

> A `gh` and a `herdr` that fail loudly. This test drives runSupervisor
> directly and neither should be reached; if one is, the run fails here rather
> than in a place where it might have reached a network.

### `scripts/supervisor.test.mjs`: `` assert.match(result.stdout, /SUPERVISE: lane_failed — `quota`/); ``

> The judgment a regex could not make: prose "Aug 16th" became a timestamp,
> and a soft-looking rate limit was called a hard quota. AGENTS.md failure
> mode 4.

### `scripts/supervisor.test.mjs`: `const agentCwd = readFileSync(seenCwd, "utf8").trim();`

> Where it ran is the cap that matters. `allowWrite` only widens, so it cannot
> take back Claude Code's default grant of the agent's own cwd — a supervisor
> at the project root writes the run it is advising on, through a Bash
> redirect no deny rule can name (docs/findings.md 3.2). So it runs in a
> scratch directory, and that directory does not outlive the session.

### `scripts/supervisor.test.mjs`: `const supervisorRuns = spawnSync("ls", [resolve(repo, ".afk", "supervisor")], { encoding: "utf8" })`

> ... and it was told where the project is, since its cwd is no longer there.

### `scripts/unattended.test.mjs`: `import test from "node:test";`

scripts/unattended.test.mjs — what keeps an unattended lane working until the
work is done, rather than until its first text-only turn.

Opus 5.5 ends some turns with a progress note and no tool call. Under `-p`
that ends the session; in a herdr pane it leaves the agent idle. Either way
the runner used to hand a half-done lane to the verifier as finished.

### `scripts/unattended.test.mjs`: `for (const name of ["plan-reviewer", "supervisor", "reflector"]) {`

Single-answer roles: one JSON verdict, nothing to keep going on.

### `scripts/unattended.test.mjs`: `const TASK = { id: "7", title: "t", allowedPaths: ["**"], checks: ["true"] };`

Codex gets no --append-system-prompt and no hooks, so what the prompt file
promises has to depend on the backend: the budget line only where the hook
exists, the short no-offer line only where the standing instruction does not.

### `scripts/unattended.test.mjs`: `test("the direct runtime's command hands the paragraph to claude byte for byte", () => {`

The direct runtime builds a shell string, and the paragraph is full of
quotes, backticks and a `$`-free but apostrophe-heavy register. Run the
command through a real shell against a fake `claude` that prints its argv.

### `scripts/unattended.test.mjs`: `const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });`

The direct runtime: `-p` exits 0 on a text-only turn. A fake `claude` stops
the first time with an item open, and ticks it when resumed.

### `scripts/unattended.test.mjs`: `const directLane = ({ sessionId = "sess-1", resume = "tick", firstSleepMs = 0 } = {}) => {`

`resume`: what the resumed session does — "tick" finishes the work, "fail"
exits 1, "hang" never returns. `firstSleepMs` spends budget in the first run.

### `scripts/unattended.test.mjs`: `const settings = JSON.parse(argv[argv.indexOf("--settings") + 1]);`

The lane's clock rides its settings: a PostToolUse hook reading the
budget file the runner wrote into this attempt's run directory at spawn.

### `scripts/unattended.test.mjs`: `assert.notEqual(realpathSync(fx.repo), realpathSync(process.cwd()));`

The project-root guard names the RUN's checkout, which here is not the
runner's cwd (as under `afk epic --worktree`).

### `scripts/unattended.test.mjs`: `assert.ok(guard.hooks[0].command.endsWith(' '${fx.lane.worktree}''), 'guard names the lane: ${guard.hooks[0].command}');`

And names the lane it runs in: the one directory under the lanes dir its
file tools may write. Every other lane is a sibling and refused.

### `scripts/unattended.test.mjs`: `assert.equal(built.outcome, "ready_to_integrate");`

The continuation's work is the lane's work, and its ticks are what was kept.

### `scripts/unattended.test.mjs`: `for (const resume of ["fail", "hang"]) {`

A continuation must never leave the lane worse off than not sending it.

### `scripts/unattended.test.mjs`: `const { built } = await buildDirect(fx, 12_000);`

12s, not 6s: the resume floor is a quarter of the budget, and at 6s a
first session slowed past 4.5s by host load (load average 25 on 15
cores, 2026-10-06) left too little to resume and failed "never resumed".

### `scripts/unattended.test.mjs`: `const fx = directLane({ firstSleepMs: 15_500 });`

Floor is min(5 min, a quarter of 20s) = 5s; the first run spends 15.5s,
leaving 4.5s before the lane's kill for node startup under load.

### `scripts/unattended.test.mjs`: `test("a continued builder's log keeps the first session's report", async () => {`

The first session's closing text is the builder's report; a continuation's
"Done." must not be the only thing agent-output.log keeps.

### `scripts/unattended.test.mjs`: `test("withTimeBudget writes the clock and adds the hook without losing the profile", () => {`

--- the time budget --------------------------------------------------------
Builder and fixer lanes are killed at `agent.timeoutMs` with the work thrown
away. The agent is shown its clock after every tool call so it can leave
time for the checks and the report.

### `scripts/unattended.test.mjs`: `const codex = { backend: "codex", timeoutMs: 1000 };`

Codex has no hooks: the agent is untouched.

### `scripts/unattended.test.mjs`: `const none = spawnSync("sh", [TIME_BUDGET_HOOK, join(dir, "absent")], { encoding: "utf8" });`

No clock, no output, no failure: a missing file must never block a tool.
