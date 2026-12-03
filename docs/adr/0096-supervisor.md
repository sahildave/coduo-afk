# The supervisor: judgment at the events, none of the loop

Design decisions in `scripts/supervisor.mjs` — the evidence, the runner's deterministic prior, the decision merge, the action allowlist, the gate-failure reading, the cache and budget, and the six event entry points — moved from its comments. The role's specification is `docs/epic-schema.md` ("`supervisor`"). Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/supervisor.mjs` — `import { existsSync, readFileSync } from "node:fs";`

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

### `scripts/supervisor.mjs` — `import { INFRA_FAILURE_MS, isNoOpDecision, looksLikeInfra, neverReachedApi } from "./scheduler.mjs";`

Two pure classifiers, reused rather than reimplemented. The runner already
decides "is this cluster infra?" one way; a supervisor that decided it a
second way would be the second source of truth this role is forbidden to be.
Nothing else from scheduler.mjs is imported, and in particular nothing that
touches `state` — see the structural test in scripts/supervisor.test.mjs.

### `scripts/supervisor.mjs` — `const LIMIT_RE = /usage limit|rate limit|quota/i;`

The prose a hard quota arrives as. AGENTS.md failure mode 4: `You've hit your
usage limit ... try again at Aug 16th`. The regex below only says "this text
is about a usage limit"; it deliberately does not try to parse the date, which
is the exact job the specification hands to the model.

### `scripts/supervisor.mjs` — `export const CLASSIFICATIONS = {`

The classification each event may return. Per event, because "infra versus
bad ticket" is a lane question and a gate has no such axis; one shared enum
would let a model answer `bad-ticket` to "the epic ended".

### `scripts/supervisor.mjs` — `export const RECOMMENDATIONS = {`

What the supervisor may recommend. Note what is absent from every list:
`pass`, `fail`, `integrate`, `schedule`, `start`. Those are the four things
docs/epic-schema.md says it does not own, and they are not expressible.

  retry-clean  throw the worktree away and let a fresh agent try again
  salvage      the work is worth keeping; a human should look at the branch
  halt         the cause is shared; starting more lanes wastes them
  leave        do nothing, this resolves itself or is already handled
  wake-human   this needs a person now
  answer       there is nothing to do; the output is the answer

### `scripts/supervisor.mjs` — `export const SUPERVISOR_JSON_SCHEMA = '{`

The JSON contract, as the agent is shown it. A string, not a schema object,
for the same reason the verifier's is: it is prompt text, and what makes it
safe is `normalizeDecision` discarding anything off-schema, not a validator.

### `scripts/supervisor.mjs` — `const ids = (value) =>`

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

### `scripts/supervisor.mjs` — `reset: ({ taskIds } = {}) => {`

Throw a lane's worktree away and let it be picked up fresh. Retry-clean.

### `scripts/supervisor.mjs` — `run: ({ taskId, dagPath } = {}) => {`

Release a human gate, exactly as the human would. Needs the dag path.

### `scripts/supervisor.mjs` — `ledger: ({ type, source, text, appliesTo } = {}) => {`

Record a cross-lane finding so a later lane inherits it. Triage.

### `scripts/supervisor.mjs` — `status: () => ["status"],`

Read-only. Both exist so "go look" is expressible without prose.

### `scripts/supervisor.mjs` — `const LOOP_VERBS = /^(pass|passed|fail|failed|integrate|merge|schedule|start|close|skip)$/i;`

Words that mean the model tried to take the loop. Matched only to produce a
better refusal message than "unknown command"; the allowlist above is what
actually stops it.

### `scripts/supervisor.mjs` — `export const supervisorCommands = (decision, { dagPath = null } = {}) => {`

The decision's actions, rendered to `afk` argv arrays.

@returns {{commands: {argv: string[], why: string|null}[], refused: {command: string, why: string}[]}}

### `scripts/supervisor.mjs` — `const clipCheckOutput = (value) => {`

A check's output is clipped at BOTH ends, not just the head — the same split
`clipOutput` uses in scripts/worker.mjs, and for the same reason. A test
runner puts the assertion, the diff and the summary at the END of its output;
head-only clipping fed the supervisor the compiler preamble and threw away
the line that says what failed. The head is still kept because `tsc`, `eslint`
and a Node stack trace put the FIRST diagnostic at the top.

### `scripts/supervisor.mjs` — `export const supervisorEvidence = (event, context = {}) => {`

What the supervisor is given, per event.

Bounded on purpose. A failed lane's check output can be megabytes, and a
prompt that carries all of it reproduces AGENTS.md failure mode 5 (the merger
that died on a 1.3M-token prompt) in a new place. Only the FIRST failing check
is carried, tail-clipped: a suite stops at its first failure anyway, and the
later entries are noise.

It is also deliberately not the codebase. docs/epic-schema.md: these sessions
read "logs, reports and state rather than the codebase". Paths are named so
the agent can read more if it decides to; nothing is inlined for it.

### `scripts/supervisor.mjs` — `run: context.run ?? null,`

The run as the runner sees it: lifecycle per task and what is in flight.
A snapshot, read by the caller; this module never reads state.json.

### `scripts/supervisor.mjs` — `delivery: context.delivery`

(#179) A refused push or failed PR creation at closeout, with the
refusing hook's own words. Clipped: a hook can print a whole log.

### `scripts/supervisor.mjs` — `neverReachedApi: neverReachedApi(verification),`

Decided HERE, by the scheduler predicate, against the raw verification —
the prior reads the answer and never the counters. A second place that
asks "are the tokens zero?" is a second definition of an infra death, and
the counters are the half of it that lies (scheduler.neverReachedApi).

### `scripts/supervisor.mjs` — `timedOut: Boolean(failedCheck.timedOut),`

Carried because a check KILLED at its bound is a different event
from a red one, and the prior below said the same sentence about
both. `timeoutMs` is deliberately left behind: the prior needs to
know that the bound fired, not how long it was.

### `scripts/supervisor.mjs` — `recentFailures: (context.recentFailures ?? []).map((entry) => ({`

The cluster signal the breaker uses. Two unrelated near-instant failures
is the environment; one is not enough to say (which is the hole this role
exists to cover).

### `scripts/supervisor.mjs` — `artifacts: {`

Named, not inlined. The agent may read them; the prompt does not carry them.
The builder's phase checklist rides the verification record, so it is
named here for every lane event without each call site having to pass it.

### `scripts/supervisor.mjs` — `tail: clip(context.tail, 4_000),`

Free text the runner already printed, e.g. the agent's last message.

### `scripts/supervisor.mjs` — `const TIMEOUT_SIGN = /timed out after \d+|timeout of \d+ ?ms exceeded|timeout \d+ ?ms exceeded|exceeded timeout of \d+/i;`

---------------------------------------------------------------------------
A red gate, read before the run halts on it (#179)
---------------------------------------------------------------------------

### `scripts/supervisor.mjs` — `const TIMEOUT_SIGN = /timed out after \d+|timeout of \d+ ?ms exceeded|timeout \d+ ?ms exceeded|exceeded timeout of \d+/i;`

A test that gave up waiting. `Timeout 90000ms exceeded` is Playwright's
locator wording (harbour #545 launch-545g); the rest are vitest's and node's.

### `scripts/supervisor.mjs` — `const FAILED_TEST_LINE = /\bFAIL\b|❯|✘|×|\bnot ok\b|^\s*\d+\) /;`

A line naming a failed test's file: vitest's `FAIL` and `❯`, Playwright's
numbered `1) [project] › file:line`, node's `not ok`. A passing file's `✓`
line is not one.

### `scripts/supervisor.mjs` — `const failedTestFiles = (lines) => [...new Set(lines`

The test files the output says failed, as printed (relative to some root).

### `scripts/supervisor.mjs` — `const inDiff = (file, changed) => changed.some((path) => path === file || path.endsWith('/${file}'));`

Playwright prints a path relative to its testDir, the diff relative to the
repo, so a printed path matches a changed one on a whole-segment suffix.

### `scripts/supervisor.mjs` — `const ENVIRONMENT_SIGNS = [`

Lines that say the machine, not the code, made a gate red. Each one is a
failure the runner has paid for: a port another process held, a local
service that was not up yet, a schema cache not ready, a dev server that
compiled past a test's own wait. harbour #489 halted three times on these
over 18.5 hours and its code was never the cause.

### `scripts/supervisor.mjs` — `[/GitHub returned HTTP 5\d\d\b|api\.github\.com\S*\s.*\b5\d\d\b/i, "GitHub returned a server error"],`

#223, harbour #545 launch-545f: a roadmap read during `next build` got a 502.
A 4xx is the request's fault and stays out; an issue number in the path is
not a status, so the 5xx must follow the URL after a space.

### `scripts/supervisor.mjs` — `const TICKET_SIGN = /AssertionError|SyntaxError|TypeError|ReferenceError|error TS\d+/;`

Only read when no environment sign matched: an assertion that failed BECAUSE
a port was held is still the port.

### `scripts/supervisor.mjs` — `export const classifyGateFailure = ({ output = "", timedOut = false, changedFiles = null } = {}) => {`

The deterministic reading of one red gate command: `environment` at high
confidence when its output carries a line from `ENVIRONMENT_SIGNS`, `ticket`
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

### `scripts/supervisor.mjs` — `if (Array.isArray(changedFiles) && !timedOut && lines.some((line) => TIMEOUT_SIGN.test(line))) {`

(#223) A timeout is the environment only in a test the epic did not touch.
One in a file its diff changed is the epic's own test, and outranks any
other sign beside it: a test this branch wrote that never finishes is the
branch's to fix. No diff to read keeps the #179 reading.

### `scripts/supervisor.mjs` — `export const earnsGateRerun = (reading) =>`

Whether a reading earns the one automatic rerun.

### `scripts/supervisor.mjs` — `export const GATE_RERUNS_MAX = 20;`

(#179) Append one gate rerun to `state.gateReruns`, keeping the newest
`GATE_RERUNS_MAX`. One entry per rerun: at most one per start for the
baseline, one per failed post-merge check, one per closeout gate (#77).

### `scripts/supervisor.mjs` — `export const supervisorPrior = (evidence = {}) => {`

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

### `scripts/supervisor.mjs` — `return prior({`

`blocked` in this runner means "the agent produced no source change",
which is one observation covering two very different causes: an agent
sitting at a permission prompt, and a ticket that was already done. Both
want a human, so the recommendation is safe while the classification is
genuinely open.

### `scripts/supervisor.mjs` — `if (evidence.neverReachedApi) {`

lane_failed / integration_failed.
Above the auth branch on purpose. Both can hold at once, and they are two
different halts: an expired login says every later lane dies the same way,
a lane that never reached the API says THIS one never started. The narrower
fact is the one worth telling the human, and neither is overturnable.

### `scripts/supervisor.mjs` — `return prior({`

Deliberately NOT locked, and this is the point of AGENTS.md failure mode
4. The runner can see "a usage limit was hit" and cannot see whether the
reset is in five minutes or six days, because the provider says it in
prose when it says it at all. Reading that sentence is the model's job.

### `scripts/supervisor.mjs` — `return prior({`

One near-instant failure. The breaker needs two before it says anything,
so today this is silently retried as a bad ticket. It is the single most
valuable thing to ask about and it is not lockable, because a ticket CAN
fail this fast.

### `scripts/supervisor.mjs` — `why: [`

A check killed at its bound is not a red one, and calling 124 an exit
code sends the reader after a broken assertion for a command that never
returned (#70). The set of causes is a different set, so it is named as
a different set.

### `scripts/supervisor.mjs` — `export const shouldConsult = (priorDecision, consult = "auto") => {`

Whether an event is worth a session.

This is the cost bound, and it is one line of policy: **a locked prior needs
no model.** An expired login, a breaker cluster and a human gate are all
facts, and paying tokens to be told a fact is the failure mode that makes an
event-driven supervisor expensive. Everything ambiguous — which is the set the
role exists for — is consulted.

`consult` overrides it: `'always'` for `afk supervise --ask`, `'never'` for a
dry run or an offline test.

### `scripts/supervisor.mjs` — `export const lastJsonBlock = (text) => {`

The last fenced block that parses as a JSON object. See verifier.mjs.

### `scripts/supervisor.mjs` — `continue;`

Not this one. A block that does not parse is prose, not an error.

### `scripts/supervisor.mjs` — `export const normalizeDecision = (value, event, fallback = {}) => ({`

Coerce whatever the model emitted into the schema, dropping the rest.

Actions survive as data only; they are not validated against the allowlist
here, because `supervisorCommands` is the single place that decides what may
reach a shell and two such places would eventually disagree.

`fallback` is the runner's own prior. A classification or a recommendation
that is not in this event's enum is a value the model invented, and falling
back to the runner's reading is more honest than falling back to a constant —
"unclear" is not even a legal answer to "how did the epic end".

### `scripts/supervisor.mjs` — `export const mergeDecision = (priorDecision, model, event) => {`

Prior + model output → the decision the runner acts on.

The merge rule is the authority split in three lines:

- a LOCKED prior keeps its classification and its recommendation whatever the
  model said, and the disagreement is recorded in `problems` rather than
  dropped, because a model arguing with an observed fact is worth seeing;
- an unlocked prior is fully overridable — that is what the session is for;
- the prior's `why` is always kept, so the human can see what the runner
  thought before the model spoke.

### `scripts/supervisor.mjs` — `export const parseSupervisorOutput = ({`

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

### `scripts/supervisor.mjs` — `status = "auth_failed";`

The same policy scripts/auto.mjs and scripts/verifier.mjs hold: name it,
name the fix, halt nothing here. This module owns no loop to halt.

### `scripts/supervisor.mjs` — `export const supervisorLifecycle = (decision, current = "blocked") => {`

The runner-owned lifecycle interpretation of a blocked-lane verdict.

A supervisor may only make this one narrow recommendation actionable: a
high-confidence `no-op-ticket` with `leave` means the blocked lane is already
satisfied. The function is pure; `auto.mjs` owns the state mutation after it
has waited for the verdict.

### `scripts/supervisor.mjs` — `export const supervisorNotification = (decision) => {`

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

### `scripts/supervisor.mjs` — `export const renderSupervisorOutcome = (decision, { dagPath = null } = {}) => {`

The one-line report `afk supervise` prints, matching the house style.

### `scripts/supervisor.mjs` — `export const eventSignature = (evidence) => {`

A stable name for "this exact event, again".

A flaky suite that fails #207 three times in a row produces three identical
events. Without this, that is three sessions for one judgment. With it, it is
one session and two cache hits — and the moment anything material changes
(a different check fails, the attempt count moves, another task joins the
failure cluster) the signature changes and a fresh judgment is paid for.

The attempt count is deliberately part of the signature only through the
evidence: two attempts that failed identically are the same question.

### `scripts/supervisor.mjs` — `epic: normalizeId(evidence.epic?.id ?? evidence.epic ?? null),`

The epic. Everything else in this hash describes a SHAPE — which event,
which task, what failed — and two epics with the same shape are common:
three tasks passed, nothing timed out, same close reason. Epic #12 closed
with exactly #7's shape and replayed #7's decision, so the runner
announced "Epic 7 is genuinely done" at the close of #12. Same failure as
docs/findings.md 3.12 one level up: that fix made two *outcomes* of one
epic distinct, and left two epics with one outcome identical.

### `scripts/supervisor.mjs` — `evidence.tally?.status ?? null,`

The epic's outcome. Without it every `onEpicEnded` for one epic hashes
the same — taskId is null, no check failed, nothing timed out — so a
successful close REPLAYED the cached decision from an earlier failed
one. After the first live epic finally passed, the supervisor announced
"the epic closed with nothing merged... the merger never ran", which had
been true an hour earlier and was now the opposite of the truth
(docs/findings.md 3.12). A wrong summary from the component whose job is
explaining what happened is worse than no summary.

### `scripts/supervisor.mjs` — `evidence.tally?.failed ?? null,`

(#179) Which tasks, not only how many. #489's end-of-epic text still
said "flaky email test" after that task passed: the count matched an
earlier failed end, so the earlier judgment was replayed. Every task's
lifecycle is in the key, so any move is a fresh judgment.

### `scripts/supervisor.mjs` — `export const SUPERVISOR_MAX_CALLS = 24;`

The per-run session budget.

docs/epic-schema.md estimates "roughly 10–20 such calls" for an 8-task epic.
A flaky suite can beat that estimate badly, and an epic that quietly spends
200 sessions on the same failing test is the failure this cap exists for. On
exhaustion the supervisor does not error: it stops consulting and returns the
prior, which is exactly what it does when the model is down. Degraded, not
broken.

### `scripts/supervisor.mjs` — `const parseJsonOrNull = (path) => {`

A corrupt cache entry is not worth a second thought; pay for the judgment.

### `scripts/supervisor.mjs` — `export const supervisorSettingsArg = (role, config = null) => settingsArg(role, config);`

The supervisor's permission profile as a `--settings` payload. `settingsArg`
renders the whole profile for any role whose sandbox names no cwd, which is
every read-only role — see the note on `verifierSettingsArg`.

### `scripts/supervisor.mjs` — `export const supervisorAgent = (role, config) => ({`

The effective agent invocation. `bypassPermissions: false` is the point.

### `scripts/supervisor.mjs` — `export const spawnSupervisor = async ({ root, agent, promptPath, streamPath, key }) => {`

Spawn the supervisor agent. The default `runAgent`; every test injects its
own, so no test in this repo can reach a model.

### `scripts/supervisor.mjs` — `const cwdKey = 'supervise-${key}';`

Not the project root. The cwd is the one directory Claude Code grants
unconditionally, and `allowWrite` cannot take that grant back — so an
advisory role that runs at the project root can write the run it is
advising on (scripts/worktree.mjs `roleCwd`, docs/findings.md 3.2). This
role reads logs, run state and panes, all by absolute path from its prompt,
so an empty directory costs it nothing. Resolved BEFORE the command is
built: Codex takes the same boundary from `--cd`.

### `scripts/supervisor.mjs` — `export const runSupervisor = async ({`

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

### `scripts/supervisor.mjs` — `return decision;`

Writing the artifact is a convenience for the human, not part of the
decision. A read-only or full disk must not turn a judgment into a crash.

### `scripts/supervisor.mjs` — `const budget = readBudget(root);`

The three cheap exits, in order: cache, budget, cost gate. Each of them
returns a complete decision, so none of them is a failure path.

### `scripts/supervisor.mjs` — `const cached = event === "epic_ended" ? null : budget.seen?.[signature];`

epic_ended is never replayed: its signature cannot see the head sha or the
verifier result, so a cached end replays must-fix items already fixed.

### `scripts/supervisor.mjs` — `decision.modelCheck = modelCheck(raw);`

Which model(s) answered this judgment; scripts/model-check.mjs.

### `scripts/supervisor.mjs` — `return finish(decision);`

Same reasoning as the decision artifact: bookkeeping, not the judgment.
An unwritable budget file costs money, not correctness.

### `scripts/supervisor.mjs` — `export const onLaneFailed = ({ root, config, runAgent, consult, ...context }) =>`

---------------------------------------------------------------------------
The six event entry points
---------------------------------------------------------------------------

One per event in docs/epic-schema.md. Each takes a plain context object of
things the runner ALREADY HOLDS at the moment the event fires, and each is a
single call the integrator adds at that site. None of them reads state.json,
the DAG, or the queue; everything they know is passed in.

### `scripts/supervisor.mjs` — `export const onLaneFailed = ({ root, config, runAgent, consult, ...context }) =>`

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

### `scripts/supervisor.mjs` — `export const onIntegrationFailed = ({ root, config, runAgent, consult, ...context }) =>`

An integration failed terminally.

Call site: `finishIntegration` in scripts/auto.mjs, in the `else` branch of
the retry test, after `recordOutcome(taskId, true)`.

### `scripts/supervisor.mjs` — `export const onLaneBlocked = ({ root, config, runAgent, consult, ...context }) =>`

A lane blocked — the builder produced no source change, or a herdr pane is
sitting at a prompt.

Call site: `finishBuilder`'s `result.outcome === "blocked"` branch.

### `scripts/supervisor.mjs` — `export const onGateReached = ({ root, config, runAgent, consult, ...context }) =>`

A gate is reached and the run cannot proceed past it without a human.

Call site: the `schedulerDone` branch in auto.mjs's loop, where `gated` is
already computed. `gate: 'after'` is Lane L's; the context field exists so
that wiring is a value, not a code change.

### `scripts/supervisor.mjs` — `export const onEpicEnded = ({ root, config, runAgent, consult, ...context }) =>`

The epic ended — cleanly, or halted.

Call site: after the loop in auto.mjs, next to the final `say(...)`.

### `scripts/supervisor.mjs` — `export const onHumanAsked = ({ root, config, runAgent, consult = "always", ...context }) =>`

The human asked something.

Call site: the CLI (`afk supervise question --question="…"`), which is where a
human question arrives. `consult: 'always'` because a question with no answer
is not an answer.

### `scripts/supervisor.mjs` — `return decision.status === "ok" || decision.status === "skipped" ? 0 : 1;`

Exit code reports whether a JUDGMENT was obtained, never what it judged. A
`halt` recommendation exits 0: the supervisor worked. Turning its opinion
into an exit code would be this module deciding an outcome it does not own.
