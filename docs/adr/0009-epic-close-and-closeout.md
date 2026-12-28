# 0009: Epic close and the closeout

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/archive.mjs`: `import { existsSync, readdirSync, readFileSync, renameSync } from "node:fs";`

> scripts/archive.mjs — put one epic's run state away, all of it, in one place.
>
> `.afk/` holds exactly one run. Starting a second epic in a checkout that still
> holds the first is the refusal every operator meets sooner or later, and until
> now the advice in that refusal was "reset its tasks, or remove
> .afk/state.json" — a hand-rolled `mv` that has been performed differently
> every time it was needed (docs/dx-proposals.md 2.2). Three things were wrong
> with it, and this file is the three fixes:
>
>   1. THE AUTO-ARCHIVE MOVED TWO OF SIX DIRECTORIES. `state.json` and
>      `supervisor/` went; `runs/`, `verifier/`, `recovery/`, `plan-review/`
>      and `fixer/` stayed, so the next epic inherited the previous one's lane
>      reports and review artifacts under its own paths.
>   2. TWO PATH CONVENTIONS FOR ONE CONCEPT. The auto-archive wrote
>      `.afk/epics/<id>/` and the documented hand-rolled move wrote
>      `.afk/archive/epic-<id>/`. `.afk/archive/epic-<id>/` wins here, because
>      it is the one an operator has been told to type.
>   3. AN EPIC PARKED ON A HUMAN GATE COUNTED AS "STILL OPEN". `gate: after` is
>      where a correct epic waits, sometimes for days, and that is finished work
>      by every measure except the lifecycle field. It is archivable.
>
> What is NOT archivable without `--force` is a half-failed epic: tasks that
> failed, or gates never released. That is an unfinished thread and moving it
> silently loses it.
>
> `.afk/epic-ledger.yaml` is deliberately untouched. It is TRACKED, on purpose
> (scripts/ledger.mjs says why), so moving it stages a deletion that the next
> status flush sweeps onto the epic branch — which is exactly how one run
> discovered it, as an unexplained `D` in `git status`.

### `scripts/archive.mjs`: `export const ARCHIVED = [`

> Everything one run writes under `.afk/`, and nothing that outlives a run.

### `scripts/archive.mjs`: `"restart-*.log",`

> One file per auto-restart's output (#146). A `*` entry matches file names.

### `scripts/archive.mjs`: `export const archiveBlocker = (state) => {`

> Why this epic may not be archived, or null.
>
> Pure, so the policy is testable without a filesystem. `closed` and
> `awaiting_acceptance` are both finished: the second is a correct epic waiting
> on a person, and refusing to archive it is what sent operators to `rm`.

### `scripts/archive.mjs`: `export const archiveEpic = ({ root, epicId, move = renameSync }) => {`

> Move this run's state to `.afk/archive/epic-<id>/`. Moves, never deletes, so a
> mistake costs a `mv` back rather than the run's only record.
>
> Returns what moved and what was not there. Never throws on an absent
> directory — most runs never create `recovery/`, and half of them never reach
> the fixer.

### `scripts/archive.test.mjs`: `import test from 'node:test';`

One run's state, put away in one place. The policy is what is tested here;
the move itself is three lines of fs.

### `scripts/archive.test.mjs`: `assert.equal(archiveBlocker({ epicClose: { lifecycle: 'awaiting_acceptance' } }), null);`

`gate: after` is where a CORRECT epic waits, sometimes for days. Refusing
to archive it is what sent operators to `rm -rf .afk/`.

### `scripts/archive.test.mjs`: `` for (const k of [1, 2]) writeFileSync(join(afk, `restart-${k}.log`), 'output\n'); ``

Each auto-restart's output (#146), one file per attempt.

### `scripts/archive.test.mjs`: `writeFileSync(join(afk, 'epic-ledger.yaml'), 'entries: []\n');`

Tracked on purpose (scripts/ledger.mjs). Moving it stages a deletion that
the next status flush sweeps onto the epic branch.

### `scripts/archive.test.mjs`: `writeFileSync(join(afk, 'agent-auto.log'), 'lines\n');`

Not per-run either: the log is appended across epics.

### `scripts/archive.test.mjs`: `for (const entry of ['state.json', 'runs', 'verifier', 'fixer', 'reflect', 'supervisor', 'plan-review', 'epic-close', 'recovery']) {`

A new per-run directory that is not in this list is one the next epic
inherits under its own path. `fixer/` and `reflect/` were both added after
the original two-entry auto-archive and neither was noticed.

### `scripts/auto.mjs`: `const tickFixedMustFix = (markdown, fixReport) => {`

Tick the must-fix items the fix pass repaired in this same run.

`renderVerifierMarkdown` renders the review as the verifier left it, which is
always BEFORE the fixer ran — so without this a closeout posts blockers as
unticked to-dos that were repaired a minute earlier. Deferred items are left
exactly as they are: they really are still outstanding.

Matching is by title, not by id or by position: a fixer item built from a
must-fix line carries that line verbatim as its title (`fixerItems` in
scripts/fixer.mjs), and a title survives the ids being renumbered by dedup.
Anything absent, off-shape or from a fix pass that fell over reconciles to
nothing and the markdown is returned untouched.

### `scripts/auto.mjs`: `for (const key of [entry.title, ...(Array.isArray(entry.aliases) ? entry.aliases : [])])`

Titles AND aliases: dedup merges a must-fix line with the finding that
raised the same defect, and the displaced titles ride along as `aliases`
(scripts/fixer.mjs). An entry from an older report has none, and works.

### `scripts/auto.mjs`: `` return `- [x] ${text} — fixed in this run${entry.detail ? `: ${entry.detail}` : ""}`; ``

The LINE's own text, not the item's title: the two differ when the match
was on an alias, and the rendered line is what the human is reading.

### `scripts/auto.mjs`: `export const SUPERVISOR_LOG_MAX = 200;`

The epic closeout, rendered in code.

docs/epic-schema.md, "Rejected: librarian": the verifier produces a structured
report and the RUNNER renders it, because a gate that can write to the thing
it gates is honor-system. So this is templating — deterministic, token-free,
and pure, which is why it takes the report rather than fetching one.

@param {object} dag normalised DAG
@param {object} state runtime state, after the close has been recorded
@param {object|null} report the verifier's report, or null when it did not run
@param {object|null} fixReport the closeout fix pass, or null/omitted when none ran

Bound on `state.supervisorLog`. One record per judged event, each a few
hundred bytes; a long epic makes tens, so 200 holds every observation of any
run seen so far and caps the file at well under a megabyte. Overflow drops
the OLDEST and `runAuto` says so — see `appendSupervisorObservation`.

### `scripts/auto.mjs`: `export const appendSupervisorObservation = (existing, record, cap = SUPERVISOR_LOG_MAX) => {`

Append one supervisor observation to the run's log.

`state.supervisor` used to be a single object, so each judgment overwrote the
last. Epic 62 produced two `salvage` verdicts, one per failed lane, and then
an `epic_ended` verdict; the two salvage records were gone before anyone
could read them. This is the append-only side of that fix — the caller still
writes `state.supervisor` for readers that expect the latest as an object.

Returns `dropped` rather than trimming silently: an observation lost to a cap
is exactly the kind of thing this fix exists to stop happening quietly.

@param {Array|undefined} existing `state.supervisorLog`
@param {object|null} record a `supervisorRecord`, or null when there is none
@returns {{list: Array, dropped: number}}

### `scripts/auto.mjs`: `export const salvageLines = (state) => {`

The salvage block, as plain lines, for the halt message and the closeout.
Empty when the supervisor never recommended salvaging anything.

A `salvage` recommendation means "this lane's work is worth keeping and a
human should look at it". The work is uncommitted in a worktree whose path
nobody can guess, so without this the recommendation named evidence that only
a manual `git status` in the right directory would ever find. Reporting it is
the whole fix: the runner does not commit, integrate or open a PR for work
that failed its gate.

@param {object} state runtime state
@returns {string[]}

### `scripts/auto.mjs`: `export const taskTally = (dag, state = {}) => {`

The three closeout stages, as the first thing a human reads.

A closeout is long and its three agents run in sequence, so the interesting
failure is almost always "stage N never ran because stage N-1 produced
nothing usable" — and that was invisible. Epic #671 (2026-09-18) closed
`completed` with a closeout whose verifier returned `unparseable`, whose nine
criteria were therefore all `unknown`, and whose fixer consequently never ran
at all (`fixerItems` returns `[]` on any status but `ok`). Every one of those
facts was somewhere in the document; none was above the fold, and the
document opened by saying every task passed and every gate was accepted.

So this is a ledger of what actually executed, never a verdict on the code.
Each row answers one question: did this stage run, and if it did, what did it
leave behind. The `did not run` rows are the ones this exists for — a stage
that was skipped reads identically to a stage that found nothing, unless
something says so.

Pure, and takes the reports rather than reading them, exactly as
`renderCloseout` does.

@param {object} close `state.epicClose` after the close has been recorded
@param {object|null} report the verifier's report, or null when none exists
@param {object|null} fixReport the fix pass's report, or null when none ran

"4 tasks — 2 passed, 1 failed, 1 blocked", for a `<summary>` line.

A collapsed section is only safe if the collapsed state answers the question,
so the summary carries the tally the table would have shown.

### `scripts/auto.mjs`: `const recovered = report.status === "unparseable"`

The 671 shape. `status` says whether a REPORT was obtained, so a failing
status means there is no review here at all — however much prose the
document goes on to quote.
Unless the prose gave something back (#142): then the fixer row below
reports a pass over it, and "nothing below was reviewed" would be the
closeout contradicting itself.

### `scripts/auto.mjs`: `if (!fixReport) {`

Null is two different events and the reader needs to know which: a review
that produced no work list, or a pass that was never attempted.

### `scripts/auto.mjs`: `const gate = close.fixGate ?? null;`

The gate only re-runs when the fix pass moved HEAD, so `no_commit` is the
common case and is not a failure — but it does mean the tip carries no
check run of its own, which is the thing worth saying out loud.

### `scripts/auto.mjs`: `const over = gate.fixSha && gate.fixSha === gate.headBefore ? "the tip" : "the fix commit";`

No fix commit, but `integrationChecks` is lighter, so the tip was gated anyway.

### `scripts/auto.mjs`: `const itemsLeftOpen = (id, state) => {`

A task that did not pass is read from its latest builder record, because
`taskVerification` is only written when a lane passes and may describe an older
attempt.

### `scripts/auto.mjs`: `export const renderCloseout = (dag, state, report, fixReport) => {`

Neither report is defaulted: a nullish one is handled below, and an arity of 4
is what tells a caller (and a probe) that this renders a RECONCILED closeout.

### `scripts/fixer.mjs`: `export const provisionalNotice = (dag, state) => {`

A closeout also runs when the scheduler idles on a blocked DAG. Harbour epic 318
posted a 35-item review to its PR that way, unlabelled; the closeout after all
five tasks passed had 7 items. It is labelled, not skipped, because a stopped run
still needs its review. A final review that wrongly says provisional costs a
second look, while an unlabelled partial one gets acted on, so every task that is
not `passed` or `no-op` counts, `awaiting_acceptance` included. The PR body also
carries the label mid-run when it shows an earlier closeout's review.

### `scripts/auto.mjs`: `renderStageHeader(close, report, fixReport),`

What executed, before anything it concluded. See `renderStageHeader`.

### `scripts/auto.mjs`: `renderTaskGraphSection(dag, state),`

The graph REPLACES the table as the default view rather than joining it:
a picture added above a table makes a long document longer. What the
picture carries and the table cannot is which failure blocked which
sibling — #665's 666 and 669 were two unremarkable rows and one edge.

### `scripts/auto.mjs`: `const ticked = Boolean(accepted) && accepted.by !== "delegate";`

The criteria the closeout review left out (#78), as the human's checklist.
Ticked only for a person's acceptance: a delegate accepts on a
condition, which says nothing about each check being done.

### `scripts/auto.mjs`: `const salvage = salvageLines(state);`

Before the verifier block: a human reading a closeout for what to do next
must not have to scroll past a review to learn that finished work is
sitting in a worktree nobody will visit.

### `scripts/auto.mjs`: `const unpassed = renderUnpassedLanes(close.unpassedLanes);`

Same reason, one step on: a task that never passed had its criteria kept
out of the fix pass, so its retained branch is named here (#145).

### `scripts/auto.mjs`: `const defects = renderMidRunDefects(state);`

(#215) Defects caught before the closeout, each with its lesson or
`Lesson: missing`, beside the fixer's own findings.

### `scripts/auto.mjs`: `if (report && fixReport?.status === "ok" && Array.isArray(fixReport.fixed)) {`

One line so the reader knows a fix pass happened at all — the deferrals and
what each change was live in the PR run account, not here.

### `scripts/auto.mjs`: `const fixed = partitionFixed(fixReport);`

Every number here comes from fixer.mjs's own partitions, never from a
length counted locally: `renderFixerOutcome` posts the same numbers from
the same report minutes later, and each time this line recomputed one it
drifted — no-ops made it say "4 left for you" against "1", and
`fixed.length` counted five restatements of two defects as five fixes.

### `scripts/auto.mjs`: `const restating = fixed.duplicates.length + duplicates.length;`

Restatements from both branches are one number, as in `renderFixerOutcome`.

### `scripts/auto.mjs`: `const lessons = lessonCounts(fixReport);`

Absent on a report from before lessons existed, so that line is unchanged.

### `scripts/auto.mjs`: `` + `${fixReport.notQueued ? `; ${fixReport.notQueued} minor finding(s) never queued and still open` : ""}._`, ``

"0 left for you" is false while findings the pass never queued are open.

### `scripts/auto.mjs`: `const checkOnlyIds = new Set((fixReport.items ?? []).filter((item) => item.checkOnly).map((item) => item.id));`

The fixer's own word on a criterion the verifier left `unknown`, as the
fixer's claim on its own line; the verdict above stays the verifier's.

### `scripts/auto.mjs`: `const closeDir = resolve(afkDir, "epic-close", String(state.epic?.id ?? state.epic ?? "epic"));`

Epic close

Idempotence, stated plainly: the whole block below is guarded on
`close.lifecycle === "closed"`, so a restart after a close does nothing at
all — no second verifier run, no second issue comment, no second render.
Belt and braces underneath that: `runVerifier({ reuse: true })` returns the
report already on disk under `.afk/verifier/<epic>/` even if the state file
were lost, and the issue comment carries an `<!-- afk:closeout:<id> -->`
marker so a duplicate is at least identifiable. The one way to close twice
is a REOPEN, which is an explicit, logged transition (see below).

### `scripts/auto.mjs`: `const postComment = commentOnEpic`

`editUrl` edits a comment this runner posted before, in place — the minors
checklist of a close that was reopened (`postMinorsToIssue`). Both calls print the comment's
URL, which `postMinorsToIssue` reads from stdout to edit it next time.

### `scripts/auto.mjs`: `verifier: close.verifier ?? null,`

The four records cleared below. Kept here because clearing them is only
safe if the superseded close survives somewhere: what run 1 was told is
how you read what run 2 did differently, and epic #391 lost that when a
relaunch overwrote the previous attempt in place.

### `scripts/auto.mjs`: `minorsComment: close.minorsComment ?? null,`

Kept so the next close edits this comment instead of adding a second.

### `scripts/auto.mjs`: `Object.assign(close, {`

Every artifact of the close, not the two that were easiest to name. A
reopened epic used to keep `fixer` and `reflection` from the close it is
superseding: epic #391 was relaunched after a human reverted a lane's
refusal, and carried forward a fix report about the reverted commit and a
reflection written against the branch before it. `history` above keeps
the superseded record; nothing is lost by clearing the live one.

### `scripts/auto.mjs`: `const runCloseoutVerifier = async (outstanding, gate = null) => {`

The verifier, run once, at epic end (docs/epic-schema.md, roles table).

It is READ-ONLY and ADVISORY. `verifierDecision` returns a recommendation
and never a lifecycle, and this function never lets one become one:

  clean | inconclusive          → outcome `completed`
  must-fix | criteria-unmet     → outcome `completed_with_findings`
  verifier unavailable / threw  → outcome `completed`, `skipped` recorded

In every case the epic closes. The verifier cannot complete an epic (a
human's acceptance and the passing of every gate did that) and it cannot
block one either — a review that could halt the runner would be a gate that
writes to the thing it gates, which docs/epic-schema.md rejects.

### `scripts/auto.mjs`: `if (!report?.reused) sayModelSwitch("closeout verifier", report?.modelCheck);`

A reused report is an earlier session's review; its switch was logged then.

### `scripts/auto.mjs`: `const outstandingWork = (outcome) => [`

What the epic still owes, in the words the review should be labelled with.

### `scripts/auto.mjs`: `const ensureCloseoutVerifier = async (outcome) => {`

Run the closeout review because the epic STOPPED — not because it succeeded.

It used to be gated on `outcome.status === "complete"`, and the line
`verifier did not run — the epic closed incomplete, so there was nothing
complete to review` fired on six of six overnight epics. This is the only
step in the pipeline that reads the integrated branch against the child
issues, so gating it on completeness meant the runs that most needed a
review were exactly the ones that never got one: the run it skipped shipped
a data-loss bug, another a bypassable feature gate, another a mutex that
aborted a live recorder. None were catchable by a check suite; all were
catchable by reading the code once.

Two properties are preserved deliberately:

 - it stays ADVISORY. The recommendation still never becomes a lifecycle,
   and `close.outcome` below is computed from the DAG, not from this.
 - it can never halt the runner. `runVerifier` never throws, the call is
   wrapped anyway, and every failure lands as `skipped` text.

It also runs for an epic PARKED on acceptance, before the human accepts —
the only order in which the review can inform the acceptance.

@returns {Promise<object|null>} the report, or null when it could not run

### `scripts/auto.mjs`: `: "AUTO: every task passed and every gate is accepted; the branch has not been reviewed yet — running the closeout verifier.");`

Says only what is known BEFORE the review: the DAG drained. It used to
read as a verdict on the epic and was then followed, in the same log, by
a `must-fix` recommendation with two blockers.

### `scripts/auto.mjs`: `const gate = await gateCloseoutFix(headSha(root), { force: true });`

`reuse: true` inside: a review already on disk for this epic is
returned rather than re-run, so parking on acceptance and then closing
costs one review, not two.
The checks run here, over the tip, where they can bind ports and write
`.build`; the verifier cites the record instead of re-running them.

### `scripts/auto.mjs`: `head: report.head ?? null,`

The commit the review read, so `--accept` can tell a review at the
branch head from one that predates the last integration.

### `scripts/auto.mjs`: `const runCloseoutFixer = async (report) => {`

One bounded fix pass over the verifier's findings, then nothing else.

Never throws and never changes the epic's outcome — same contract as the
verifier, for the same reason: an agent that could turn its own work into a
lifecycle would be the honor-system gate docs/epic-schema.md rejects. It
only makes the branch better before a human reads it, and says what it left.

`reuse: true` so a close that happens twice across a restart costs one pass.

Whatever the pass does, the branch it leaves behind is gated below before
this returns — see `gateCloseoutFix`.

### `scripts/auto.mjs`: `const headBefore = headSha(root);`

Read BEFORE the pass, and outside the try: it is the only way to tell
afterwards whether the fixer committed, and a pass that dies mid-commit
still has to be gated.

### `scripts/auto.mjs`: `if (report && (report.status === "ok" || report.status === "unparseable")) {`

`unparseable` too: its prose still carries findings (#142).

### `scripts/auto.mjs`: `close.fixer = fixerStateRecord(fixReport);`

The partitioned shape, from fixer.mjs's own helpers — never a length
counted here. See `fixerStateRecord`.

### `scripts/auto.mjs`: `await gateCloseoutFix(fixReport?.head ?? headBefore);`

THE FIX PASS'S OWN `head`, when there is one, because `headBefore` above
is wrong across exactly one restart — the one that matters. Kill the
runner between the fixer's commit and the gate's write, and on the way
back up the fixer's `reuse` returns its report and commits nothing, so
`headBefore` is read AFTER the commit, matches HEAD, and the gate records
"the fix pass committed nothing" over the one ungated commit on the
branch — quillnote wave-34's shape with an artifact asserting it is fine.
`runFixer` reads its `head` before the agent runs, so a reused report
still carries the pre-fix sha. On the ordinary path the two are equal.

### `scripts/auto.mjs`: `const gateCloseoutFix = async (headBefore, { force = false } = {}) => {`

Re-run the project's check chain over whatever the fix pass just committed.

The gap this closes (#78): the fix pass commits AFTER the gates that just
passed, so in the wave that produced it nothing ever checks it. The next
wave's baseline normally covers it by accident — the last wave of a run has
no next wave, and quillnote wave-34 shipped exactly that tip.

Never throws, and deliberately does not change `close.outcome`: see the
stated fail direction on `runCloseoutGate`. The gate reports; the DAG and
the verifier still decide.

### `scripts/auto.mjs`: `const { renderCloseoutGateLine } = await import("./wave-driver.mjs");`

From the judgment layer directly. fixer.mjs re-exported this purely so
this line could hop through it, which made a Middle Man of the module
that runs the checks.

### `scripts/auto.mjs`: `runChecks: ({ commands, cwd }) => runBaselineChecks({`

The same chain `integrate.mjs` re-runs after a merge, and the same one
the run's own baseline ran: `baselineChecks ?? defaultChecks`.

### `scripts/auto.mjs`: `gate = { status: "unavailable", problem: error.message, head: headSha(root), fixSha: null };`

A gate that could not run is an UNGATED tip, which is the whole thing
this exists to make visible. Record it as such rather than as silence.

### `scripts/auto.mjs`: `try {`

ONTO DISK, not only into state. The wave digest reads `gate.json` and
nothing else, so an unwritten record renders as "n/a — no fix pass ran"
over a tip that ran a pass and gated none of it — the one case #78's
criterion names, silent on the unsafe side. `runCloseoutGate` persists
its own unavailable verdict; reaching here means it never got that far.

### `scripts/auto.mjs`: `.catch(() => null);`

fixer.mjs will not load; `close.fixGate` below is all that is left

### `scripts/auto.mjs`: `const runCloseoutReflection = async (outcome) => {`

The run's reflection, written into the RUNNER's repository.

Last on this path, after the fix pass and the epic-issue posts, because
it reads that pass's report, and whether those posts landed, as evidence.
Never throws, and never blocks the close: a run whose reflection failed
is a run that happened, with a document missing.

It writes no commit anywhere. The file lands in a different repository from
the one this run touched, and the operator commits it.

### `scripts/auto.mjs`: `const commentOnPr = async ({ what, marker, body, file }) => {`

The run's account, as a PR COMMENT.

Not the body. `renderPrBody` is a projection of run state that the runner
overwrites on every refresh and never reads back, so a closeout written
there is deleted by the next render with nothing to show it existed. Five
separate epic reflections reached that conclusion independently before it
was ever code (docs/reflection/voice-studio/epic-{1,4,5,47}.md,
docs/reflection/brightpath/epic-1.md).

A failure here is a warning. The closeout is on disk and the epic is closed
either way — the same rule scripts/pr.mjs holds for the draft PR itself.

### `scripts/auto.mjs`: `const postReflection = async (result) => {`

The reflection, as its own comment. Read from the file the reflector wrote
rather than from anything it said: the document IS the output, and a
summary of it in the agent's final message is a second, unverified copy.

### `scripts/auto.mjs`: `const lines = body.trim().split("\n");`

Folded, and the longest thing on the PR by some margin — last night's
ran 52, 54, 145 and 194 lines of agent prose, all of it unfolded, all of
it below a review a human is actually there to read. The run account is
read BEFORE merging; the reflection is read when the same thing goes
wrong again, which is a different day. So it keeps its own comment and
gives that day's reader one line until they want it.

The headline survives the fold: the reflector's first paragraph is its
own summary of the run, so it goes in the summary line and the reader
learns what the reflection concluded without expanding anything.

### `scripts/auto.mjs`: `const refreshEpicPr = async (verifierReport, { passedCommit = null } = {}) => {`

Push-and-render, from both places a run can stop. An epic that parks on a
`gate: after` used to render its body only at feature-branch creation, so
it stayed frozen at "N pending" for as long as the human took — precisely
the window in which someone opens the PR, because the run is waiting on
them. `ensureDraftPr` resolves branch → PR by asking GitHub and holds no
local memory, so calling it twice is safe and idempotent.

### `scripts/auto.mjs`: `const changed = [applyPrDelivery(state, outcome), recordPrOpened(state, outcome, pr)];`

(#179) A refused push or a failed PR creation is state, not a log line:
\#489 closed with its push refused by a pre-push hook, no PR, and a
closeout that read as finished. `afk status` and the epic_ended reading
both read this; the next delivery that lands clears it.

### `scripts/auto.mjs`: `` say(`AUTO: could not refresh the epic's draft PR (${error.message}).`); ``

Same rule as everywhere else this runner touches GitHub: a warning,
never a halt. The run's own state is on disk regardless.

### `scripts/auto.mjs`: `const postCloseoutToIssue = (markdown) => {`

Put the rendered closeout on the epic issue, and record that it landed.

Separate from `closeEpic` because it is the one step of a close that can
fail on its own and be worth retrying: `gh` rate-limits, the network drops,
the process is killed between `saveState` and here. Everything before it is
on disk and costs a session to redo; this costs one API call.

Idempotent on `issueCommentedAt` rather than on the lifecycle, which is why
it can be called from the already-closed path below.

### `scripts/auto.mjs`: `` say(`AUTO: could not comment on epic #${epicId} (${close.closeout.issueCommentError}); the closeout is at ${close.closeout.path}.`); ``

A GitHub failure is a warning, never a halt: the closeout is on disk
and the epic is closed either way. Same rule scripts/pr.mjs follows.

### `scripts/auto.mjs`: `const stageMinors = (report) => {`

The never-queued minor findings, as ONE checklist comment on the epic
issue (#145), in two steps so no failure loses it.

`stageMinors` writes the checklist and records it as owed
(`postedAt: null`) when the closeout is rendered, before anything is
posted — so a crash, or a `gh` 502, between the closeout's comment and this
one leaves a record the re-entry path in `closeEpic` retries. A close after
a reopen edits the comment the superseded close posted (its record is in
`close.history`) rather than adding a second checklist; if that close left
no minors, the old checklist is edited to say so.

A failure is a warning, as every GitHub call here is.

### `scripts/auto.mjs`: `const sayMinorsStillOwed = () => {`

Said when a re-entry does NOT retry an owed checklist because the branch
moved under it, so the debt is visible rather than silently parked.

### `scripts/auto.mjs`: `` if (editUrl && posted?.status !== 0 && COMMENT_GONE.test(`${posted?.stderr ?? ""}${posted?.stdout ?? ""}`)) { ``

The comment to edit was deleted: post a fresh one rather than lose it.

### `scripts/auto.mjs`: `const postIssueSafely = (post, which) => {`

One epic-issue post that cannot stop the close (#57). A post that throws,
or whose state save throws after it, is logged; its error is recorded only
when the post did not land, so state never says both "posted" and
"failed". Anything thrown counts, not only an Error. FAIL DIRECTION: open —
a lost comment is retried on the next run, a stopped close loses the
reflection and the pane reap.

### `scripts/auto.mjs`: `const sweepEpicArtefacts = async () => {`

One commit removing `.afk-runs/<id>/` and `.agents/evidence/<id>/` for this
epic's tasks (#110). Default on; `sweepRunArtefacts: false` in
`.afk-setup/config.yaml` keeps them. Never throws and never changes the
outcome: a sweep that could not run leaves the branch as every epic before
it closed, with the artefacts still tracked.

### `scripts/auto.mjs`: `const reapIntegratorPane = async () => {`

Close the herdr workspace hosting the integrator, once the runner is about
to exit with no integrator to follow. The parent workspace was never closed
by anything: `closeHerdrLane` reaps lanes at integration, and the only
thing that returned the integrator's pane to its shell prompt was the next
integrator to reuse it. The epic's last one sat at its claude prompt for
good — one orphan TUI and permission broker (~420 MB) per closed epic
(#111). Two exits qualify: the close, and the `awaiting_acceptance` park,
which can hold for days before a human accepts. A reopen rebuilds the
parent on demand (`parentPane`), so closing it early costs nothing.

Ungated on the runtime, like `closeHerdrLane`: the registry is the signal,
and an epic run under herdr then relaunched `--runtime=direct` still owns
its pane. `closeHerdrEpic` never throws and counts only what closed, so a
refused reap reads as 0 here and again in `afk finish`.

### `scripts/auto.mjs`: `const redoCloseout = async (outcome) => {`

`afk close --redo` (#213): the same verifier and fix pass the close runs,
at the branch's current head, so `afk merge` judges the head that would
ship. The superseded records go onto `close.redos`, and the reports on
disk are copied beside them before they are overwritten (#140). Posts
nothing to the issue; the merge guards read state and the reports.

### `scripts/auto.mjs`: `if (close.closeout && !close.closeout.issueCommentedAt && existsSync(close.closeout.path)) {`

A close that rendered its closeout and then died — or whose `gh` call
failed — left the epic terminal with its account never delivered. Epic
\#391's second close did exactly that: `issueCommentedAt: null`, no
"closeout posted" line, and the issue left carrying the FIRST run's
verdict about a commit that had since been reverted. Retry the one step
that did not land. Nothing else is re-run: no second review, no second
fix pass, and `closedAt` does not move.
`existsSync` because a re-entry can happen after `afk archive` has moved
`.afk/` away, or in a checkout that never had it. Without the guard the
retry turns a benign "already closed" into a crash on the one path that
exists to be forgiving.

### `scripts/auto.mjs`: `const now = headSha(root);`

Only if it still describes the branch. Between the failed post and
now, a human can have committed — and with every task still `passed`,
`reopenIfWorkResumed` sees no runnable work and never regenerates it.
Posting anyway would put a confident verdict about an older branch on
the issue, which is the exact failure this whole retry exists to undo.

### `scripts/auto.mjs`: `if (`

Same retry, for the minors checklist: owed and never posted, and still
about the branch as it stands.

### `scripts/auto.mjs`: `const storedReview = () => {`

The review a human accepted over is still the binding one when only the
runner's status commits have landed since, so it is read back rather
than re-run: a re-run is a fresh, nondeterministic review, and every
acceptance commits the progress table. Anything that cannot be read back
exactly — no file, a different run — is reviewed again.

### `scripts/auto.mjs`: `if (outcome.status === "complete" && decision?.recommendation === "must-fix") {`

A must-fix review voids every sign-off that was not given over this exact
review: the gate goes back to awaiting_acceptance and the epic parks
instead of closing, before the fixer can edit what was signed (#145, epic
\#715). Fails closed: an acceptance with no recorded review (forced, or
from a runner before this) is reopened too. It cannot loop, because the
review a human accepts over is the one read back above as long as only
status commits land after it.

### `scripts/auto.mjs`: `(close.voidedAcceptances ??= []).push({ id, ...close.acceptances[id] });`

Kept, not just deleted: the measure row counts every sign-off given.

### `scripts/auto.mjs`: `observe("onGateReached", {`

The same event the park fires: the run stopped on a person. Without
it the supervisor's next word is the epic ending.

### `scripts/auto.mjs`: `const fixReport = await runCloseoutFixer(report);`

One bounded pass over what the review found, BEFORE the PR is rendered and
before anything is posted — so the body describes the branch as it will be
read, and the comment can say what was fixed rather than only what was
wrong. It never throws and it cannot change `close.outcome` below: an epic
with findings is `completed_with_findings` whether or not they were fixed,
because the fixer did not review its own work and nothing has re-judged it.

### `scripts/auto.mjs`: `close.outcome = outcome.status === "complete"`

The epic's own run artefacts come off the run branch HERE and nowhere
earlier: the verifier above resolved `.afk-runs/**.json` as evidence off
this working tree, and the fix gate inside `runCloseoutFixer` has run
over the branch. Task branches are never touched, so the crash sweep at
the top of this run still finds its verification note on any lane an
`incomplete` close left alive. Scoped to this epic's ids — a sibling epic
in the same repo is still reading its own. Ordering constraints: sweep.mjs.
Unchanged, and deliberately: the verifier's opinion can turn a completed
epic into `completed_with_findings` and can do nothing else. An incomplete
epic is incomplete because the DAG says so, however clean the review was.

### `scripts/auto.mjs`: `close.closedAt ??= new Date().toISOString();`

`??=`: a close killed mid-sweep re-enters with the same `closedAt`, so
`once` below finds its marker and writes no second row.

### `scripts/auto.mjs`: `await appendCloseRow({ root, once: true, say });`

The measure row BEFORE the sweep (#177 story 2), so it is computed from
the run as it ended. `lifecycle` stays open until after the sweep: a
close killed mid-sweep must re-enter the full path and sweep again.

### `scripts/auto.mjs`: `const markdown = renderCloseout(dag, state, report, fixReport);`

With the fix report, so an item repaired above renders as done rather
than as an unticked to-do the human then goes looking for.

### `scripts/auto.mjs`: `close.closeout = {`

`head` so the retry below can tell "this never got posted" from "this
never got posted and is now about a branch that has moved on".

### `scripts/auto.mjs`: `if (pr !== PR_OFF) {`

The epic's draft PR, refreshed here as well as at feature-branch creation.
At creation the branch is usually IDENTICAL to its base and GitHub refuses
to open a PR at all — so for an epic that finishes in one run, that was the
only attempt and no PR ever existed. The first live epic (#3) closed having
opened none, printing "it will be opened on the next run" six times.
By close there are always commits, and the verifier's report exists to
render into the body.
After any per-merge refresh still in flight, so the last render is this
one and carries the closeout review.

### `scripts/auto.mjs`: `await postRunAccount({ markdown, fixReport });`

The run's account goes in a PR COMMENT, never the body: the body is
re-rendered from run state on every refresh and never read back, so
anything written there is overwritten without trace. Five reflections
reached that conclusion separately before it was ever written down.

### `scripts/auto.mjs`: `postIssueSafely(() => postCloseoutToIssue(markdown), "closeout");`

The issue posts come BEFORE the reflection, because the reflector reads a
copy of state.json and would otherwise see both posts as never made (#57).
Fails open: a post that fails or throws records its error in state, so
the reflection is still written and reads the failure rather than a
post. The re-entry path above retries either.

### `scripts/auto.mjs`: `await postReflection(await runCloseoutReflection(outcome));`

Second PR comment, not appended to the first. The account above is about
the CODE and is read before merging; this is about the RUN and is read
when the same thing goes wrong again. One comment carrying both would be
scrolled past by whichever reader came for the other half.

### `scripts/auto.mjs`: `await reapIntegratorPane();`

Last, after every step that could still want a pane.

### `scripts/auto.mjs`: `say(`

It used to end "The work is merged and accepted", which is the one
thing a close never establishes: `afk finish` prints the merge command
and refuses to run it, so every epic ends on an unmerged branch and the
supervisor's own summary two lines later said so.

### `scripts/auto.mjs`: `try {`

The rest of the stretch before the scheduler, under the same cleanup.

### `scripts/auto.mjs`: `delete state.fatal;`

The previous run's fatal record describes a process that is gone, and this
run has now got past every gate that can refuse it (preflight, disk,
baseline), so it is the restart the record asked for. Cleared here and not
at startup: a refused restart must leave the record for `afk status`.

### `scripts/auto.mjs`: `if (!autoRestarted) delete state.restart;`

The auto-restart count (#146) belongs to one launch. A start a human typed
gets the whole budget again, and a restart keeps counting.

### `scripts/close.mjs`: `import { existsSync, readFileSync } from "node:fs";`

scripts/close.mjs — `afk close --redo <epic>` (#213).

A closed epic's closeout review and fix pass are read by `afk merge`
(`review-at-head`, `must-fix-cleared`), and a relaunch leaves a closed
closeout untouched, so one later commit on the branch made the merge
unpassable for good. This re-runs the closeout through `runAuto`'s own
close path (`redoClose`), so the verifier, the fix pass and its gate are the
ones a close runs, at the branch's current head. The earlier records are
kept in `state.epicClose.redos` (#140). Refused by `redoCloseRefusal`.

One fix pass per epic (#228): once a pass has run, a redo re-reviews the head
and runs no fixer (#235 S7). What that review still raises gets a fate with
`afk fate`, and `must-fix-cleared` judges the re-review against the fates.

### `scripts/close.mjs`: `export const fixPassRan = (close) =>`

The fix pass this closeout already had, or null. A pass counts when the
fixer had items to work on, whatever its outcome; `nothing_to_do` spawned no
agent. Earlier redos count too: their records are in `epicClose.redos`.

### `scripts/close.mjs`: `const loadEpicDefault = async ({ repo, number, config }) => {`

The epic and its DAG from GitHub, as `afk epic` reads them.

### `scripts/close.mjs`: `export const gateDefault = async ({ root, config, number, state = null, saveState = () => {}, epicBase = null }) => {`

The redo after the one fix pass: the closeout review again, at the current
head, and no fixer. The superseded review goes onto `epicClose.redos` with its
report copied beside it, as `runAuto`'s own redo does; the fixer's record and
report stay as the pass left them, so the next redo is review-only too.

The runner's checks over the current head, run here because the verifier's
prompt says the runner ran them and the verifier must not. Never throws: a
gate that could not run is an `unavailable` record the prompt says so about.

### `scripts/close.mjs`: `changedFiles: () => epicChangedFiles(root, epicBase ?? "main"),`

(#223) The epic's diff, so a timeout in a test the epic touched reads as
the ticket and is not rerun, as on the runAuto path.

### `scripts/close.mjs`: `afterFixPass: true,`

Read by `must-fix-cleared`: no fixer answers this review.

### `scripts/close.mjs`: `const why = redoCloseRefusal({ root, state });`

Before the GitHub fetch: a refusal should cost nothing. STDOUT, like every
refusal a supervising agent has to read.

### `scripts/close.mjs`: `const pass = fixPassRan(state?.epicClose);`

One closeout fix pass per epic (#228). On #545 "one last pass" ran four
times and each re-review raised findings already decided; what is left
after the first pass gets a fate, not another pass.

### `scripts/close.test.mjs`: `import test from "node:test";`

`afk close --redo`: one closeout fix pass per epic, enforced in code (#228).

Driven through the `afk` CLI in a throwaway checkout. A fake `gh` on PATH
fails every call, so a redo that gets past the refusals stops at the epic
fetch and never reaches GitHub or an agent.

### `scripts/close.test.mjs`: `assert.doesNotMatch(result.stdout, /fix pass/);`

Past the one-pass rule: it stops at the (offline) epic fetch instead.

### `scripts/close.test.mjs`: `assert.equal(gates.length, 1, "the tip is gated before the re-review");`

The prompt no longer tells the verifier to run the checks, so the re-review
must get the runner's gate over the tip, as a close's review does.

### `scripts/close.test.mjs`: `assert.equal(gates[0].epicBase, "main", "the redo's gate gets the epic base");`

(#77 review) The gate reads the epic's diff from this base, so a timeout in
a test the epic touched is the ticket, not the environment, on a redo too.

### `scripts/closeout-gate.test.mjs`: `import test from "node:test";`

> scripts/closeout-gate.test.mjs — the gate over the closeout fix pass's commit.
>
> Issue #78, measured on `owner/quillnote` wave-34 (2026-09-04, the last
> wave of the night). A wave runs lanes, passes their gates, integrates,
> reviews — and then the fix pass commits. That commit is the branch tip and no
> check in the wave ever ran over it: wave-34's five gates ran at `f2e2fa1`,
> the merge two commits below `18cdd44`. Normally the next wave's baseline
> covers it within minutes. The last wave of a run has no next wave.
>
> Three layers, in dependence order:
>
>   1. `runCloseoutGate` itself — does the chain run, and only when HEAD moved.
>   2. `runAuto`'s close actually reaching it, with the fixer's agent injected
>      so the pass produces a real commit without an agent call.
>   3. the wave digest saying which way it went, over the two-wave fixture.

### `scripts/closeout-gate.test.mjs`: `process.setMaxListeners(60);`

> Each runAuto below installs its own exit/signal handlers.

### `scripts/closeout-gate.test.mjs`: `test("the chain re-runs over the fix pass's commit and the record names that sha", async (t) => {`

> 1. The gate itself
> ---------------------------------------------------------------------------

### `scripts/closeout-gate.test.mjs`: `writeFileSync(join(root, "repair.txt"), "repaired\n");`

> The fix pass, as prompts/fixer.md step 4 leaves the tree: a commit.

### `scripts/closeout-gate.test.mjs`: `assert.deepEqual(JSON.parse(readFileSync(closeoutGatePath(root, "wave-34"), "utf8")), gate);`

> On disk, next to the fix report, so the wave can read it before archiving.

### `scripts/closeout-gate.test.mjs`: `const root = mkdtempSync(join(tmpdir(), "afk-gate-noop-"));`

> The cost control the issue asks for: "run it only when the fix pass actually
> committed something — most closeouts commit nothing". A tip that has not
> moved is still the commit the wave's own gates ran over, and re-running them
> would buy a second identical green per wave.

### `scripts/closeout-gate.test.mjs`: `assert.equal(existsSync(closeoutGatePath(root, "wave-01")), true);`

> Recorded either way — "gated: n/a" is a fact about the wave, not silence.

### `scripts/closeout-gate.test.mjs`: `const root = mkdtempSync(join(tmpdir(), "afk-gate-light-"));`

> `no_commit` is only free because the last integration ran the full chain
> over the tip. A project that set `integrationChecks` to something lighter
> has no full gate anywhere after the baseline unless this one runs, and its
> pre-push e2e proof has no tree to stand on.

### `scripts/closeout-gate.test.mjs`: `assert.match(renderCloseoutGateLine(gate), /gated: \*\*yes\*\*/);`

> Not "re-run over the fix commit": there is none, and the line says why it ran.

### `scripts/closeout-gate.test.mjs`: `const root = mkdtempSync(join(tmpdir(), "afk-gate-reclose-"));`

> The runner commits task status between a close and a re-close (a restart,
> --redo-close). Under `integrationChecks` an unmoved tip runs the full chain,
> so without this tolerance every re-close paid it again for no new code.

### `scripts/closeout-gate.test.mjs`: `const root = mkdtempSync(join(tmpdir(), "afk-gate-red-"));`

> FAIL DIRECTION, asserted rather than described. `runCloseoutFixer`'s
> contract is that the fix pass never throws and never changes the epic's
> outcome; a gate that could throw would break it, and would hand the fixer
> the lifecycle authority docs/epic-schema.md refuses it.

### `scripts/closeout-gate.test.mjs`: `const root = mkdtempSync(join(tmpdir(), "afk-gate-unavailable-"));`

> The one case #78's criterion names that fell on the unsafe side. An
> unavailable gate was set into `close.fixGate` in state and never written to
> `gate.json` — and the wave digest reads `gate.json` and nothing else, so
> `readCloseoutGate` returned null and the digest printed "n/a — no fix pass
> ran" over a tip that ran a pass and gated none of it.

### `scripts/closeout-gate.test.mjs`: `assert.equal(line.includes("no fix pass ran"), false);`

> And it never reads as the "no fix pass ran" line, which is a different claim.

### `scripts/closeout-gate.test.mjs`: `const gateHeadsTail = (heads) => heads[heads.length - 1] ?? null;`

> 2. `runAuto`'s close reaching the gate
> ---------------------------------------------------------------------------

### `scripts/closeout-gate.test.mjs`: `const bin = mkdtempSync(join(tmpdir(), "afk-gate-bin-"));`

> The auth preflight is the only agent this file spawns through PATH: the
> task is pre-seeded passed and the verifier and fixer are both injected.

### `scripts/closeout-gate.test.mjs`: `const closedEpic = async ({ mustFix, commit, before = null, fixAgent = null, config = {}, baselineCheck = null }) => {`

> A closed epic in a real repository, with the two closeout agents faked.
>
> Copied from `epic-close.test.mjs`'s harness rather than rewritten. The
> deltas: `baselineChecks` is a command that APPENDS THE HEAD IT SAW to a file,
> which is the only way to prove the chain ran over the fix commit rather than
> merely being recorded as having, and the fixer's agent is injected so the
> pass leaves a real commit.

### `scripts/closeout-gate.test.mjs`: `preflightProbeOverrides: { ghAuthProbe: null },`

> A fixture may give the repo a github.com origin; the suite must not
> depend on the host's own `gh` login (#214).

### `scripts/closeout-gate.test.mjs`: `const run = await closedEpic({ mustFix: ["reroute the appearance test"], commit: true });`

> The measured failure, reproduced: the fix commit is the branch tip, and
> before this existed the last check of the run had been run two commits below
> it. `gateHeads` is what each chain run saw as HEAD, so the assertion is that
> a check REALLY executed against the fix commit — not that a record says so.

### `scripts/closeout-gate.test.mjs`: `assert.equal(run.state.epicClose.lifecycle, "closed");`

> Advisory, as the fix pass is: a gated close is still a close.

### `scripts/closeout-gate.test.mjs`: `let fixAgentCalls = 0;`

> THE CRASH WINDOW: the fixer commits, then the runner dies before the gate
> is written. On the way back up the fixer's `reuse` returns its report and
> commits nothing, so a `headBefore` read here is the fix commit itself,
> `head === headBefore`, and the gate records "the fix pass committed
> nothing" — over the one commit on the branch nothing has ever checked. That
> is quillnote wave-34 again, this time with an artifact asserting it is fine.

### `scripts/closeout-gate.test.mjs`: `mkdirSync(join(repo, ".afk", "fixer", "203"), { recursive: true });`

> The fixer's report as the interrupted pass left it: keyed on the review
> it answered, and carrying the head as it was BEFORE the commit above.

### `scripts/closeout-gate.test.mjs`: `},`

> No `gate.json`: that is what "killed before the gate" means here.

### `scripts/closeout-gate.test.mjs`: `const run = await closedEpic({`

> The run's baseline is run 1; the gate before the review is run 2, and goes
> red on a held port; its rerun is run 3. The rerun only reaches state when
> runAuto hands the gate its state and saver.

### `scripts/closeout-gate.test.mjs`: `const seedArtefacts = ({ repo, git }) => {`

> 2b. The artefact sweep at close (#110)
> ---------------------------------------------------------------------------

### `scripts/closeout-gate.test.mjs`: `const seedArtefacts = ({ repo, git }) => {`

> The run branch as Lumina's Futari v2 close found it: this epic's lane
> artefacts under both prefixes, and a sibling epic's beside them.

### `scripts/closeout-gate.test.mjs`: `const gate = run.state.epicClose.fixGate;`

> ORDER: the gate ran over the fix commit, which is the sweep's parent — so
> the sweep came after the gate, and the gate never ran over the sweep.

### `scripts/closeout-gate.test.mjs`: `assert.equal(run.state.epicClose.closeout.head, run.head);`

> The closeout's own head is the swept tip, so a re-entry compares like with like.

### `scripts/closeout-gate.test.mjs`: `const measure = mkdtempSync(join(tmpdir(), "afk-gate-measure-"));`

> A post-commit hook records, at each commit, whether the close row is on
> disk yet. The sweep is the close's last commit, so its line must say yes.

### `scripts/closeout-gate.test.mjs`: `const digestFor = (closeoutGate) =>`

> 3. The digest, and the last wave of a run
> ---------------------------------------------------------------------------

### `scripts/closeout-gate.test.mjs`: `const gated = digestFor({`

> Before this section the digest could not distinguish a wave whose tip was
> gated from one whose tip was not — the sentence the issue asks for.

### `scripts/closeout-gate.test.mjs`: `assert.match(digestFor(null), /gated: \*\*n\/a\*\* — no fix pass ran/);`

> No fix pass ran at all — a verifier that could not produce a usable report.

### `scripts/closeout-gate.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-gate-wave-"));`

> THE TWO-WAVE FIXTURE. `tasks/` here is wave-01 = {task-01-model,
> task-03-docs}, wave-02 = {task-02-picker}, so wave-02 is the last wave of
> the run and there is no later baseline to cover it. Its closeout commits a
> repair — quillnote wave-34's shape exactly — and the run must end with the
> base branch sitting on a commit a check chain has actually seen.

### `scripts/closeout-gate.test.mjs`: `const chainLog = join(dir, "chain-saw.txt");`

> `io.runWave` is SYNCHRONOUS — the real one is a `spawnSync` of `afk auto`,
> and the driver does not await it. A promise-returning fake is therefore
> still running when the digest is written, which is a fake bug, not a
> finding. So the closeout stand-in runs where the real one does: in a child
> process, which is also the only way it can be async and still be finished
> when the driver looks.
>
> AND IT CALLS `runAuto`, not `runCloseoutGate`. This is #78's flagship
> property, and while the stand-in invoked the gate itself the whole of
> `auto.mjs`'s wiring could be deleted and this test stayed green — it
> asserted everything about the gate except that anything reaches it.
> `verify` and the fixer's agent are injected so no agent is spawned; the
> path from the close to the gate is the production one.

### `scripts/closeout-gate.test.mjs`: `'const bin = mkdtempSync(join(tmpdir(), "afk-gate-wave-bin-"));',`

> The auth preflight is the only agent that would reach PATH.

### `scripts/closeout-gate.test.mjs`: `` `process.env.PORT = ${JSON.stringify(String(await freePort()))};`, ``

> Picked in the parent. Left to itself the child derives a port from its
> own pid, which is the collision the rest of this file just stopped doing.

### `scripts/closeout-gate.test.mjs`: `` '  config: { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [`git rev-parse HEAD >> \'${log}\'`] },', ``

> `baselineChecks` APPENDS THE HEAD IT SAW, which is the only way to prove
> a check really executed over the fix commit rather than being recorded as
> having. The lanes are pre-seeded passed, so this chain runs twice at most:
> the run's own baseline, and the gate.

### `scripts/closeout-gate.test.mjs`: `const runWave = ({ runRoot, branch, taskIds }) => {`

> Stands in for `afk auto`: it does what a real wave does to the branch, then
> what its closeout does after the gates have passed. Only the LAST wave's
> fix pass commits, which is quillnote wave-34's shape exactly.

### `scripts/closeout-gate.test.mjs`: `const closed = spawnSync(`

> `.afk/state.json` is written by the child, which is where `runAuto` reads
> it: the lanes are pre-seeded passed so the close is all that runs.

### `scripts/closeout-gate.test.mjs`: `assert.match(digest("wave-01"), /gated: \*\*yes\*\* — no fix commit/);`

> Wave 1's closeout commits nothing, which the digest says rather than
> leaving the reader to assume.

### `scripts/closeout-gate.test.mjs`: `const tip = wgit(repo, ["rev-parse", "wave-02"]);`

> THE PROPERTY: the run ended with every code commit on the base branch
> having been seen by a check chain. quillnote wave-34 ended one code commit
> past its last check. The driver's own bookkeeping commit sits above the fix
> commit — it carries the log, the digest and the filed task files and no
> code, which is why it is named here rather than gated.

### `scripts/epic-close.test.mjs`: `import { test } from "node:test";`

> scripts/epic-close.test.mjs — `gate: after` and the epic's lifecycle.
>
> docs/epic-schema.md failure mode 5. Two halves, in dependence order:
>
>   1. the pure half — `epicOutcome`, `recordGateAcceptance`, `acceptedGateIds`
>      in scripts/scheduler.mjs. Every terminal state is named here.
>   2. the wired half — `runAuto` actually reaching each of them, with the
>      verifier and the issue comment injected so a close costs no tokens and
>      no GitHub round-trip.
>
> A separate file rather than more of selftest.mjs, for the reason
> scripts/epic-spec.test.mjs is one: `afk selftest` picks up every
> `scripts/*.test.mjs`, and a lane that adds a file cannot conflict with a lane
> that adds another.

### `scripts/epic-close.test.mjs`: `process.setMaxListeners(60);`

> Each runAuto below installs its own exit/signal handlers.

### `scripts/epic-close.test.mjs`: `test("an epic with every task passed and no gate is complete", () => {`

> The pure half: every way an epic ends
> ---------------------------------------------------------------------------

### `scripts/epic-close.test.mjs`: `assert.deepEqual(outstandingGates(dag, state), ["211"]);`

> The task itself passed like any other. The gate is on the EPIC, not on it.

### `scripts/epic-close.test.mjs`: `assert.deepEqual(recordGateAcceptance(state, { dag, id: 211 }), { ok: true, already: true });`

> Idempotent: releasing twice records one acceptance, not two.

### `scripts/epic-close.test.mjs`: `const dag = dagOf(task("204", { humanGated: true }), task("205", { dependsOn: ["204"] }));`

> A gate that sits unreleased forever is not an outcome: the human can still
> release it, so the epic is in progress and the run exits having done all it
> may. Same for infra_failed, which a rerun past preflight retries.

### `scripts/epic-close.test.mjs`: `test("a gate cannot be accepted before the work it gates has passed", () => {`

> A gated task cannot self-complete
> ---------------------------------------------------------------------------

### `scripts/epic-close.test.mjs`: `const forgeries = [`

> Everything an agent could plausibly forge into the state file, each of
> which is re-checked against the DAG rather than trusted as written.

### `scripts/epic-close.test.mjs`: `const dag = dagOf(task("211", { gateAfter: true }));`

> A reset-and-rerun of accepted work must be re-accepted: the human accepted
> a diff, not a task id.

### `scripts/epic-close.test.mjs`: `assert.equal("gateAfter" in normalized.tasks[1], false);`

> Absent, not `false`, on an ungated task: the shape a pre-change state file
> records is byte-identical for every graph that has no such gate.

### `scripts/epic-close.test.mjs`: `const fakeClaude = (() => {`

> The wired half
> ---------------------------------------------------------------------------

### `scripts/epic-close.test.mjs`: `writeFileSync(fake, "#!/bin/sh\nexit 0\n");`

> The auth preflight is the only agent this file ever spawns: every task is
> pre-seeded passed, so no builder and no merger runs.

### `scripts/epic-close.test.mjs`: `const repo = realpathSync(mkdtempSync(join(tmpdir(), "afk-epic-close-")));`

> realpath: on macOS $TMPDIR is a symlink, and the dashboard reports its own
> resolved cwd — an unresolved root fails its identity check and runAuto
> refuses to start.

### `scripts/epic-close.test.mjs`: `const stateBelongsToEpic = (repo, id) => {`

> `makeRepo` writes the state of a --dag= run, which carries no epic id. The two
> tests below turn on that id, so they set it explicitly rather than by
> widening the helper every other test depends on.

### `scripts/epic-close.test.mjs`: `const headOf = (root) =>`

> The commit a review read, as the real `runVerifier` records it. `--accept`
> needs a review at the branch head (#145), so a fake that omits it can never
> be accepted against.

### `scripts/epic-close.test.mjs`: `const { repo } = makeRepo([task("204")], { 204: "passed" }, {`

> The state file describes ONE run, and the shape guard compares the graph in
> it against the graph being started. Across two different epics that
> comparison is meaningless — every old task reads as removed and every new
> one as added — so epic #12 was refused with a message about a mid-run
> change that never happened, and the operator was told to delete the state
> file by hand. Found by running a second epic in this repo, not by a test.

### `scripts/epic-close.test.mjs`: `const archived = JSON.parse(`

> The old run is history, not litter: it holds the closeout and the verifier's
> recommendation, and deleting it would be the destructive half of the
> workaround this replaces.
> One place, and it is the one an operator has been told to type:
> `.afk/archive/epic-<id>/`. The auto-archive used to write `.afk/epics/<id>/`
> instead, so the automatic path and the documented one were different
> directories for the same concept (docs/dx-proposals.md 2.2).

### `scripts/epic-close.test.mjs`: `const { repo } = makeRepo([task("204")], { 204: "running" });`

> The other half, and the one that must NOT auto-archive: an unfinished run
> has lanes, branches and worktrees behind it, and silently filing it away
> would orphan all three.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo(`

> Reversed deliberately. The review used to be withheld until the epic
> closed, which meant a human accepting a device gate did so with no review
> in hand — and the epics that park on a gate are precisely the ones whose
> acceptance the review exists to inform. It runs first now, and stays
> advisory: the epic is still `awaiting_acceptance` and still unclosed.

### `scripts/epic-close.test.mjs`: `assert.equal(await close({ repo, dag, ...hooks }), 0);`

> The restart. No further review, no second comment, no re-ask for the gate.
> Two so far: the park's, and the close's over the acceptance's own commit.

### `scripts/epic-close.test.mjs`: `test("--accept is refused until a closeout review has read the branch head (#145)", async () => {`

> #145, epic #715: legal gate #720 was accepted at 09:42 against a review that
> predated #718's integration. The review that found the redaction leak ran at
> 09:46, and the fixer then edited the document the human had signed.

### `scripts/epic-close.test.mjs`: `const stale = "0".repeat(40);`

> A review of an older commit: the park stores it, and it is not the head.

### `scripts/epic-close.test.mjs`: `const writingVerifier = (make) => {`

> A verifier that writes its report where the real `runVerifier` does, so a
> close can read the review back instead of re-running it. Each call is a new
> review: a new `ranAt`, and whatever `make` says it found.

### `scripts/epic-close.test.mjs`: `assert.deepEqual(state.epicClose.voidedAcceptances.map((a) => [a.id, a.by]), [["211", "human"]]);`

> The voided sign-off is kept, so the measure row still counts it (#177 minor 8).

### `scripts/epic-close.test.mjs`: `assert.deepEqual(gates.map((g) => [g.gate, g.taskIds]), [["after", ["211"]]]);`

> The run stopped on a person, and the supervisor is told so.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo(`

> The hole a recommendation key left: accepted over must-fix(A), the close
> re-reviewed a moved branch and found must-fix(B), and since the human had
> "signed over must-fix" the fixer went on to edit what they signed.

### `scripts/epic-close.test.mjs`: `const path = join(repo, ".afk", "state.json");`

> The acceptance of review A is recorded, and the epic is not closed on it
> yet: that is an acceptance given while other work was still landing.

### `scripts/epic-close.test.mjs`: `assert.equal(await close({ repo, dag, verify, commentOnEpic }), 0);`

> No loop: the park keeps review B (only the reopen's status commit since),
> the human accepts over it, and the close reads the same B back.

### `scripts/epic-close.test.mjs`: `test("parking at awaiting_acceptance and closing both reap the integrator pane, once", async () => {`

> Issue #111: the epic's last integrator pane never exited — one orphan claude
> TUI (and its permission broker) per closed epic under `runtime: herdr`,
> because `closeHerdrLane` reaps lanes at integration and nothing reaped the
> parent workspace hosting the integrator. Two exits must do it: the park at
> `awaiting_acceptance` (the runner leaves, and a human may take days) and the
> close. Neither may do it twice.

### `scripts/epic-close.test.mjs`: `assert.equal(await close({ repo, dag, accept: ["211"], ...hooks }), 0);`

> The acceptance closes the epic. The pane is already gone: no second
> interrupt, no close of a workspace that does not exist.

### `scripts/epic-close.test.mjs`: `assert.equal(code, 0);`

> Exit 0: the exit code says whether the RUNNER failed. Findings are content.

### `scripts/epic-close.test.mjs`: `const switched = { started: "claude-opus-5-5", observed: { "claude-opus-4-6": 3 }, status: "switched" };`

> `runVerifier({ reuse: true })` hands back the report on disk, modelCheck and
> all. That session ran on an earlier close; logging it again would announce
> a MODEL SWITCH for an agent that did not run this time.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo(`

> Reversed deliberately. `verifier did not run — the epic closed incomplete,
> so there was nothing complete to review` fired on six of six overnight
> epics, and the runs it silenced shipped a data-loss bug, a bypassable
> feature gate and a mutex that aborted a live recorder — none catchable by a
> check suite, all catchable by reading the merged code once. The verifier is
> the only step that reads the integrated branch against the child issues, so
> it runs whenever the epic STOPS, labelled with what was outstanding.

### `scripts/epic-close.test.mjs`: `assert.equal(state.epicClose.outcome, "incomplete");`

> Advisory to the last: a clean review does not rescue an incomplete epic.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo(`

> A close is terminal for the epic, not forever: `afk reset` plus a rerun
> must be able to reach a close again. 205 is `gate: before` so the reopened
> run has runnable-by-a-human work and spawns no builder here.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo(`

> Epic #391 was relaunched after a revert. `verifier` and `closeout` were
> cleared; `fixer` and `reflection` were not — so the reopened run carried a
> fix report about a commit that had been reverted and a reflection written
> against the branch before it. Every artifact of a close a human is about to
> supersede is poison until rewritten.

### `scripts/epic-close.test.mjs`: `reset.epicClose.fixer = { status: "ok", fixed: 2, deferred: 11, ranAt: "2026-08-24T08:32:15.534Z" };`

> Stand in for the previous close's fix pass and reflection, which the
> stubbed-out close above never produced.

### `scripts/epic-close.test.mjs`: `assert.equal(reopened.epicClose.history[0].fixer.ranAt, "2026-08-24T08:32:15.534Z");`

> The superseded close is kept, not thrown away — it is the record of what
> the run was told before the human intervened.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> Epic #391's second close rendered its closeout, saved `lifecycle: closed`,
> and died before the comment — `issueCommentedAt: null`, no "closeout
> posted" line. The guard on re-entry was `closed`, so the epic was closed
> forever with its closeout on disk and the issue still carrying run 1's.

### `scripts/epic-close.test.mjs`: `assert.equal(`

> The next run finds a closed epic whose closeout never landed and posts it,
> without re-reviewing and without moving the close.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> The retry is for a closeout that never landed. If a human commits between
> the failed post and the next run, the rendered closeout is a confident
> verdict about an older branch — and with every task still `passed`,
> `reopenIfWorkResumed` sees no runnable work and never regenerates it. So
> posting late is the very thing the retry exists to stop, one step along.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> `afk archive` moves `.afk/` away, and a state file can be carried into a
> checkout that never had the close dir. The retry path exists to be
> forgiving; reading a file it has not checked for would turn the benign
> re-entry into a crash on exactly that path.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> Forward safety. `.afk/state.json` is written by runs that last hours; one
> started under the previous runner must survive being read by this one.

### `scripts/epic-close.test.mjs`: `before.somethingThisRunnerHasNeverHeardOf = { keep: "me" };`

> A key this runner has never heard of stands in for the reverse direction:
> a state file written by a LATER runner, read by this one.

### `scripts/epic-close.test.mjs`: `const closedState = () => ({`

> The closeout reconciles the fix pass that ran in the same minute
> ---------------------------------------------------------------------------
>
> `renderVerifierMarkdown` renders the PRE-fix review. Real runs posted a
> closeout listing blockers as unticked that the fixer had repaired seconds
> earlier, so the human read a to-do list of work already done.

### `scripts/epic-close.test.mjs`: `deferred: [{ id: "F2", title: "narrow the fixer deny list", reason: "needs a product decision" }],`

> No `kind`: the field is being added by another lane and must not be required.

### `scripts/epic-close.test.mjs`: `for (const fixReport of [null, { status: "agent_failed", items: [{ id: "F1" }], fixed: [], deferred: [] }]) {`

> A fix pass that fell over, or one that fixed nothing, reconciles to nothing.

### `scripts/epic-close.test.mjs`: `const autoLog = (repo) => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");`

> The supervisor, wired — advisory, off the critical path, never fatal
> ---------------------------------------------------------------------------
>
> The seam is `runAuto({ supervisor, notify })`: the module is injected, so
> these cost no session. What is being pinned is the authority split — the
> supervisor observes and proposes, and the runner prints. Nothing here may
> ever spawn a proposed command.

### `scripts/epic-close.test.mjs`: `test("epicCloseSummary names the ids awaiting acceptance and the command to release them", () => {`

> The lifecycle, rendered — `afk status` and the dashboard
> ---------------------------------------------------------------------------
>
> One renderer for both. Two would drift, and the state they would drift about
> is "is this run finished", which is the one an operator acts on.

### `scripts/epic-close.test.mjs`: `assert.equal(epicCloseSummary({}, dagOf(task("204"))), null);`

> A --dag= run that never opened an epic must render nothing, not "epic: open".

### `scripts/epic-close.test.mjs`: `const dag = dagOf(task("211", { gateAfter: true }));`

> It reuses the same derivation, so a hand-edited state file that grants an
> acceptance the scheduler would refuse cannot make the display say accepted.

### `scripts/epic-close.test.mjs`: `test("a must-fix merged with a finding still ticks in the closeout", async () => {`

> The tick survives dedup — end to end, the way a real report reaches it
> ---------------------------------------------------------------------------
>
> A defect raised BOTH as a must-fix line and as a finding is the common shape,
> and it is exactly what `dedupeItems` merges. The merged item has to keep the
> must-fix title, because that is the string `renderVerifierMarkdown` renders
> verbatim into the `- [ ]` line this reconciles against.

### `scripts/epic-close.test.mjs`: `const markdown = renderCloseout(dagOf(task("204")), closedState(), report, fixReport);`

> The same line verifier.mjs renders: `- [ ] ` + the must-fix string, verbatim.

### `scripts/epic-close.test.mjs`: `{ id: "F3", title: "three", reason: "needs a product decision" },`

> No `kind`: a report written before the field existed must still count right.

### `scripts/epic-close.test.mjs`: `const fixPassLine = (markdown) =>`

> The fix-pass line and `renderFixerOutcome` count the same run
> ---------------------------------------------------------------------------
>
> Both are rendered from ONE report, minutes apart, onto the epic issue and the
> log. `report.fixed.length` counts restatements as separate fixes and
> `report.notQueued` findings as nothing at all, so the two disagreed.

### `scripts/epic-close.test.mjs`: `assert.equal(line, "_Fix pass: 1 of 3 item(s) fixed in this run; 1 left for you._");`

> Byte-identical to the line this code shipped before duplicates and
> never-queued findings existed — no-ops stay uncounted and unmentioned.

### `scripts/epic-close.test.mjs`: `{ id: "F4", title: "four", detail: "d", files: [], duplicateOf: "F1", lesson: rule },`

> A restatement shows its primary's rule; it is not a second lesson.

### `scripts/epic-close.test.mjs`: `const artifact = fixture("epic-56/fixer/56/report.json");`

> The REAL fixer report from epic 56 on gitproj-demo, committed under
> scripts/fixtures/ with its provenance — see that directory's README.

### `scripts/epic-close.test.mjs`: `const declared = { F3: "F1", F4: "F2", F5: "F2" };`

> The run as it should have been recorded: the model wrote the restatements
> in its prose ("Same README change as F1") with nowhere in the schema to say
> so, and the severity filter dropped six minor findings.

### `scripts/epic-close.test.mjs`: `assert.deepEqual(numbersOf(line), numbersOf(renderFixerOutcome(fixReport)));`

> Every number in the epic comment, in order, is a number the log line says.

### `scripts/epic-close.test.mjs`: `test("one real failure beside one infra death does not halt the run", async () => {`

> The circuit breaker halts on ANY mix of failures
> ---------------------------------------------------------------------------
>
> A lane that never reached the API is a harness fault, not a bad ticket, so it
> must not charge the ticket streak. But `looksLikeInfra` needs EVERY recent
> failure to be infra-shaped, so counting infra deaths nowhere left a run that
> began with one real failure burning every remaining lane with no halt.

### `scripts/epic-close.test.mjs`: `assert.deepEqual(breakerVerdict({`

> The killer sequence from the review: one real failure, then nothing but
> dead lanes. It must halt, and it must halt blaming the harness.

### `scripts/epic-close.test.mjs`: `const decisionOf = (dir) =>`

> The supervisor's observations survive the run, and a `salvage` verdict names
> work a human can find.
>
> Epic 62 on the gitproj-demo playground produced two `salvage` verdicts — one
> per deliberately-ungateable lane — and then an `epic_ended` verdict. All
> three were written to `state.supervisor`, a single object, so the two that
> pointed at finished work on disk were gone before anyone read them. The
> worktrees survived (only a `passed` integration calls `removeTaskWorktree`)
> and nothing anywhere said so.
>
> The fixtures below are the REAL decision records from that run, committed
> under scripts/fixtures/ with their provenance — an invented fixture agrees
> with whoever invented it, and reading them out of the playground meant they
> vanished the moment it was archived.

### `scripts/epic-close.test.mjs`: `assert.equal(log.length, 3);`

> The bug: a single object kept only the last of the three.

### `scripts/epic-close.test.mjs`: `assert.equal(latest.event, "epic_ended");`

> And the backward-compatible read stays the latest record as an object, so
> `supervisorAdvice` in scripts/scheduler.mjs keeps working unchanged.

### `scripts/epic-close.test.mjs`: `assert.deepEqual(list.map((entry) => entry.taskId), ["2", "3", "4"]);`

> The OLDEST go, and the count is returned rather than swallowed — the caller
> prints it. Silent loss is the bug this whole test file section exists for.

### `scripts/epic-close.test.mjs`: `assert.deepEqual(appendSupervisorObservation(list, null, 3), { list, dropped: 0 });`

> A null record (an `idle` judgment) is not an observation and changes nothing.

### `scripts/epic-close.test.mjs`: `assert.match(lines[1], /Nothing was committed, merged or opened as a PR/);`

> Nothing is merged for the human, and the block says so where they read it.

### `scripts/epic-close.test.mjs`: `const markdown = renderCloseout(dagOf(task("204")), { ...state, ...closedState() }, null);`

> And it reaches the closeout, not only the halt line.

### `scripts/epic-close.test.mjs`: `const unusableReview = {`

> The three-stage header — oversight, not a verdict
> ---------------------------------------------------------------------------
>
> Epic #671 (2026-09-18) closed `completed` on a branch nothing had reviewed:
> the verifier returned `unparseable`, so `fixerItems` produced an empty work
> list and the fixer never ran, so the fix gate had no commit to gate. All
> three facts were in the document and none was above the fold — it opened
> with "every task passed and every gate was accepted". These tests pin the
> header that says so first, and they are written against that run's shape.

### `scripts/epic-close.test.mjs`: `test("never-queued minors are posted once, as an uncollapsed checklist on the epic issue", async () => {`

> #145 — what the fix pass leaves out still reaches a human
> ---------------------------------------------------------------------------

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> #782 closed with five minors whose only home was a collapsed <details> on a
> PR that gets merged and forgotten.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo([task("204"), task("205")], { 204: "passed", 205: "failed" });`

> #803: the fixer rebuilt a failed lane's whole feature on the run branch.

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> #865: seven numbered findings in prose, and the fixer skipped: "the review
> was unusable, so no fix list could be built".

### `scripts/epic-close.test.mjs`: `const nothing = renderStageHeader({}, reviewWith(), { status: "nothing_to_do", items: [], notQueued: 9, unknownNotQueued: 4 });`

> #143: `run.log:85` counted the 9 minors #760 never queued and said nothing
> about its 4 unchecked criteria.

### `scripts/epic-close.test.mjs`: `const minorFindings = [`

> #149 review follow-up — the minors comment survives a failed post, a crash
> and a reopen; the closeout does not contradict itself
> ---------------------------------------------------------------------------

### `scripts/epic-close.test.mjs`: `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> A crash between the closeout's post and the minors' post: the minors are
> recorded as owed before either is posted.

### `scripts/epic-close.test.mjs`: `test("close --redo reviews the head a later commit moved, so review-at-head passes, and keeps the earlier review", async () => {`

> `afk close --redo` (#213)
> ---------------------------------------------------------------------------

### `scripts/epic-close.test.mjs`: `assert.equal(redoCloseRefusal({ root, state: closed, gateHolder: { ...holder, project: "/elsewhere" }, alive: () => true }), null);`

> Another project's gate is not this epic's, and a dead holder holds nothing.

### `scripts/epic-close.test.mjs`: `const reflectorBin = (() => {`

> #57 — the reflection reads whether the closeout and the minors were posted
> ---------------------------------------------------------------------------

### `scripts/epic-close.test.mjs`: `const reflectorBin = (() => {`

> A `gh` that names a repo, so the reflector has a project to file under, and
> a `claude` that plays the reflector: it writes, as its reflection, what the
> STAGED copy of state.json says about the two issue posts. The issue posts
> themselves go through `commentOnEpic`, never through this `gh`.

### `scripts/epic-close.test.mjs`: `const { repo, seen } = await closeWithReflector(t, () => ({ status: 0 }));`

> Every reflection claimed the minors were never posted: it read a copy of
> state taken before either issue comment was made.

### `scripts/epic-close.test.mjs`: `const { seen } = await closeWithReflector(t, ({ body }) => {`

> A rejected value with no .message used to make the catch itself throw.

### `scripts/herdr-epic-close.test.mjs`: `import test from "node:test";`

scripts/herdr-epic-close.test.mjs — an epic's last integrator pane is closed
when the epic closes (issue #111).

`closeHerdrLane` closes a LANE's workspace at integration; the parent
workspace hosting the integrator was never closed by anything. The only thing
that returned its pane's agent to the shell prompt was the NEXT integrator to
reuse it, so the epic's final integrator — with no successor — sat at its
claude prompt forever: one orphan TUI (+ permission broker, ~420 MB) per
closed epic, eight of them after one night on atlas-central.

No live herdr: a fake `herdr` on PATH records every invocation.

### `scripts/herdr-epic-close.test.mjs`: `assert.equal(existsSync(join(fx.dir, ".afk", "herdr.json")), false);`

The registry is launch state for THIS epic's panes; once they are gone a
restart must not adopt ids that no longer exist.

### `scripts/herdr-epic-close.test.mjs`: `const WITH_LANE = { ...REGISTRY, tasks: { 7: { workspaceId: "wT7", paneId: "wT7:p1" } } };`

A failed or blocked lane keeps its pane beside its retained worktree so a
human can read it (auto.mjs task cleanup). The epic close leaves it and keeps
its registry entry; `afk finish` — which prunes the worktree — takes it too.

### `scripts/herdr-epic-close.test.mjs`: `test("no registry means nothing to reap and no herdr call", async () => {`

Null, not zeros: a direct-runtime epic has nothing herdr-side, and the
runner's log should not mention herdr at all.

### `scripts/herdr-epic-close.test.mjs`: `test("a refused close is counted as not closed and never throws", async () => {`

A herdr that refuses (server gone, workspace already closed by hand) must not
fail the close, and must not be reported as reaped.

### `scripts/auto.mjs`: `return REENTER_SCHEDULER;`

A landing by the fix pass makes the close it happened in out of date (#20): the
review listed the task as not passed, its criteria were not handed to the fixer,
and tasks blocked on it can now run. So `closeEpic` returns to the scheduler,
and the epic closes on a review of the branch with the work on it. It cannot
loop: each return moves at least one task out of `integration_failed`. A
`--redo` of a closed epic only recomputes the outcome.

### `scripts/pass-reports.mjs`: `export const startPass = (dir, names) => {`

Each closeout review and fix pass keeps its report as `report-<N>.json`.
`report.json` stays the latest pass, so every reader of it is unchanged.
Before this, epic 318's first fix pass (35 findings, 5 fixed) survived only as
one log line, because the second pass wrote over it.

The number is one more than the highest on disk, so a pass that died before its
report gives its number to the next. A `report.json` with no numbered file
beside it came from a runner before this, and is copied to pass 1 first. The
settle step that reopens a finding rewrites its own pass's file, never an
earlier one (`writeFixerReport` in `scripts/fixer.mjs`).

### `scripts/pass-reports.mjs`: `const isRunnerCommit = ({ subject, parents, onBranchItself }) =>`

The runner's own commits are its status, ledger and sweep commits, its lane
merges, the lane commits those merges brought in, and the closeout fixer's
commit. They are told by the subjects the runner and the fixer prompt write.

FAIL DIRECTION: towards naming a commit. One runner commit too many in the list
costs a glance; a person's commit left out is what the list exists to show. So a
`task <id>:` subject counts as the runner's only when a merge brought it in, and
anything else a person added to a lane is named.

### `scripts/pass-reports.mjs`: `return { since, commits: null, problem: error.message };`

`commits: null` is "could not be listed" and is never written as an empty list,
which means "none landed". The first pass has no previous head, so its
`landedSince` is null.
