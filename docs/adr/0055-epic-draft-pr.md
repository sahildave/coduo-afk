# 0403 The epic's draft PR

This records the decisions behind `scripts/pr.mjs`: how the draft PR body is rendered from run state, when the branch is pushed, and how a refused push or PR creation is recorded. Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/pr.mjs`: `import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";`

scripts/pr.mjs — the epic's draft PR, as a rendered view of run state.

docs/build-prompt.md, Phase 4 Lane K: "Create the draft PR at feature-branch
creation. Its body is a rendered view of run state, never the datastore."

The direction of flow is the whole design, so it is worth saying twice:

  .afk/state.json + the in-memory DAG  ──render──▶  the PR body

and never the other way. Nothing in this file — or anywhere else — parses a PR
body back into run state. `findEpicPr` reads GitHub for exactly one fact, the
PR *number* for a branch, which is GitHub's own identifier and not run state;
that is what makes create-or-update idempotent across a restart without this
module ever persisting a PR id and calling it truth.

Two consequences follow from "view, not datastore", and both are deliberate:

  1. Every failure here degrades to a warning. A run whose PR could not be
     opened is a run missing a *display*, and nothing reads it, so nothing
     downstream is wrong. `fetchEpic` in scripts/epic.mjs aborts on a `gh`
     failure because the DAG it fetches is an input the run cannot proceed
     without; this is an output. Killing a six-hour run over a network blip in
     a cosmetic artifact is the trade nobody would make deliberately.
  2. A human editing the body loses the edit on the next render. Said in the
     body itself, so it is not a surprise.

`afk validate` never reaches this module. Validation is the acceptance path
and creates nothing; only feature-branch creation opens a PR.

### `scripts/pr.mjs`: `export const PR_OFF = "off";`

The `pr:` config knob — when the runner pushes to origin (#130).

### `scripts/pr.mjs`: `` export const prMarker = (epicId) => `<!-- afk:epic-pr ${epicId} -->`; ``

Marks the body as runner-owned. Written, never read for state — its only job
is to tell a human (and a future `afk`) that this text is generated.

### `scripts/pr.mjs`: `const LIFECYCLE_ORDER = [`

The order a human reads a run in, not alphabetical. `awaiting_acceptance`
leads because it is the only lifecycle the reader of this PR can personally
clear — everything else is the runner's job.

### `scripts/pr.mjs`: `const renderEpicStatus = (dag, state) => {`

The epic's own lifecycle, in one line, so the task table is safe to read alone.

Without it the table has no vocabulary for the gate: epic #2's PR #41 said
"4 tasks — 4 pending" while all four had merged, and even a correct table can
only say `passed` for a `gate: after` ticket — which on a device-acceptance
ticket reads as though the device pass happened. The epic-level truth
("awaiting_acceptance, task 32 needs a human") was in the body nowhere at all.

Derived from `state.epicClose` and the task lifecycles, so it costs no import
and keeps `renderPrBody` pure. `open` is the honest default for a state file
that has not reached a close record yet.

### `scripts/pr.mjs`: `export const renderModelSwitches = (state = {}, verifierReport = null) => {`

Every role run whose later replies came from a model other than the one its
session started on, as a section — or null when there were none, so a clean run adds no
heading. Read off the records the runner already keeps: each builder's and
integrator's `modelCheck` in state, and the closeout verifier's report. Above
the task table, because a lane that finished on a model it did not start on looks
exactly like one that did not. scripts/model-check.mjs.

### `scripts/pr.mjs`: `export const renderPrTitle = ({ epic = {}, branch = null }) => {`

The PR title. Stable across renders so a human's tab does not churn.

### `scripts/pr.mjs`: `export const renderPrBody = ({`

The PR body: a pure function of the DAG, `.afk/state.json`, and a timestamp.

Pure on purpose. It is the half of this module that can be tested exhaustively
without a process, which is why the `gh` half is kept as thin as it is.

@param {object} args
@param {{id?: string, title?: string|null}} args.epic
@param {string|null} args.branch feature branch
@param {string|null} args.baseBranch what it merges back into
@param {{tasks: object[], epic?: object}} args.dag the in-memory DAG
@param {object} args.state parsed .afk/state.json, or {} before the first run
@param {object|null} args.verifierReport `.afk/verifier/<epic>/report.json`, or
  null. Null is the normal case for most of a run's life — the verifier only
  has a report once the epic has been closed out — so an absent report renders
  no section at all, not an empty one. Passed in rather than read here so this
  function stays pure and testable without a filesystem.
@param {string} args.renderedAt ISO timestamp; injected so this stays pure
@returns {string} markdown

### `scripts/pr.mjs`: `renderTaskGraphSection(dag, state),`

The graph, then the table folded underneath it. GitHub renders a
```mermaid fence natively and strips inline SVG and every HTML artifact,
so this is the only picture a PR body can carry — and a dependency graph
is the one thing the table genuinely could not show.

### `scripts/pr.mjs`: `const defects = renderMidRunDefects(state);`

The closeout review, when one exists. Last, because it is the end of the
run and the progress table is what a human scans for mid-run.

Guarded on truthiness rather than handed straight to the renderer:
`renderVerifierMarkdown(null)` deliberately renders "_No verifier report._",
which is right for `afk verify --markdown` and wrong here — for most of a
run there is simply nothing to say, and a placeholder in the PR body reads
as a verifier that ran and found nothing rather than one that never ran.
(#215) Every defect caught mid-run with its lesson, or `Lesson: missing`.
Rendered mid-run too: a missing lesson is cheapest to supply while the
salvage that fixed it is fresh.

### `scripts/pr.mjs`: `export const readRunState = (root) => {`

---------------------------------------------------------------------------
The `gh` half. One seam: `exec`, defaulting to lib.mjs's `run`, exactly as
scripts/epic.mjs does for `fetchEpic` and `branchStatusOf`. Tests inject.
---------------------------------------------------------------------------

### `scripts/pr.mjs`: `export const readRunState = (root) => {`

Read `.afk/state.json` if it exists. Absent before the first run, and a
corrupt file is not worth failing a render over.

### `scripts/pr.mjs`: `export const findEpicPr = ({ repo, branch, exec = run, cwd }) => {`

The PR for a branch, asked of GitHub rather than remembered.

This is the create-or-update discriminator, and it deliberately holds no local
memory: GitHub owns the mapping branch → PR number, so a restart, a wiped
`.afk/`, or a PR opened by hand all resolve the same way.

@returns {{number: number, state: string, isDraft: boolean}|null}

### `scripts/pr.mjs`: `export const ensureDraftPr = ({`

Push the branch, then create the epic's draft PR or re-render the body of the
one that exists.

**The push and the render are one step, and the push goes first.** This is not
housekeeping, it is the correctness property: the body describes commits, so a
body rendered ahead of the push describes commits the remote does not have.
Epic #4 closed with `origin/feat/4-daily-challenge-roulette` six commits
behind — including the merge commits for tasks #27 and #28 — while PR #43's
table claimed both had passed and its diff contained neither. The log line
`EPIC: refreshed draft PR #43 from run state` read as though something had
reached GitHub; nothing had. Keeping the push inside this function is what
makes the two atomic by construction, with no call site able to do one without
the other.

Called from `scripts/epic.mjs` at feature-branch creation and on every `afk
epic` restart, and from `closeEpic` in `scripts/auto.mjs` at epic close — the
same call does all three, because "does it exist" is a question for GitHub,
not for state. The close-time call is load-bearing: a run that starts, dies,
restarts onto the existing branch and completes (epic #6) reaches no other
path that can open a PR once commits exist.

**Never throws and never fails a run.** Every problem comes back as a warning
naming its fix, and the caller prints it and carries on. See the header.

@returns {{action: "created"|"updated"|"skipped"|"failed", number: number|null, warnings: string[], notes: string[], failure?: {step: string, message: string}}}

### `scripts/pr.mjs`: `const done = (action, number = null, failure = null) => ({ action, number, warnings, notes, ...(failure ? { failure } : {}) });`

(#179) `failure` names the step that refused and what it said, so a caller
can record a refused push as its own state instead of a log line.

### `scripts/pr.mjs`: `const ahead = git(`

--- push, before a single character of the body is rendered ------------

How many commits the branch carries that the base lacks. Two uses, in this
order: nothing to push when it is zero, and GitHub refuses a PR whose head
is identical to its base — which is exactly the state of a freshly
branched epic, and is a note rather than an error.

### `scripts/pr.mjs`: `` const pushed = git(`git push -u origin ${shellQuote(branch)}`); ``

Unconditional, not "only if the remote branch is missing". The old
condition pushed once at creation and never again, which is precisely
how a PR ends up describing six commits its diff does not contain. A
`git push` with nothing to send is a no-op.

### `scripts/pr.mjs`: `const verifier =`

`.afk/verifier/<epic>/report.json` if the closeout has run, else null.
Read here rather than in `renderPrBody` so the renderer stays pure; the
`undefined` default distinguishes "nobody said" (look on disk) from an
explicit `null` (a caller that has already decided there is no report).

### `scripts/pr.mjs`: `if (commits === 0) {`

Nothing to open a PR against: the branch is identical to its base, which
is the state of a freshly branched epic. Not an error — it opens as soon
as a lane integrates, and at the latest when the epic closes.

### `scripts/pr.mjs`: `warnings.push(`

Anything unforeseen — `gh` missing from PATH, unparseable JSON, a thrown
exec — is still only a missing view. Never a dead run.

### `scripts/pr.mjs`: `export const DELIVERY_FAILURE_STEPS = new Set(["push", "create"]);`

(#179) Folds one `ensureDraftPr` outcome into `state.prDelivery`. Only a
refused push or a failed PR creation means the epic did not reach GitHub; a
failed body refresh on an open PR (step `edit`) leaves branch and PR there, so
it counts as delivered. A compare or thrown error says nothing either way and
leaves the record alone. Returns true when `state` changed.

### `scripts/pr.mjs`: `export const persistPrDelivery = (root, outcome) => {`

`applyPrDelivery` for the callers outside `runAuto` (`afk finish --push`,
`afk epic`): re-reads `.afk/state.json` and writes it back only on a change.

### `scripts/pr.mjs`: `export const renderPrOutcome = (outcome) =>`

The one-line report `afk epic` prints. Kept here so the hook in
scripts/epic.mjs stays a call and a print.
