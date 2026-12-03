# ADR 0013: the epic close (auto.mjs)

This record covers the epic close in `scripts/auto.mjs`: its idempotence, the closeout verifier, the fix pass and its gate, the reflection, and what is posted to the PR and the issue.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `const closeDir = resolve(afkDir, "epic-close", String(state.epic?.id ?? state.epic ?? "epic"));`

Epic close

Idempotence, stated plainly: the whole block below is guarded on
`close.lifecycle === "closed"`, so a restart after a close does nothing at
all — no second verifier run, no second issue comment, no second render.
Belt and braces underneath that: `runVerifier({ reuse: true })` returns the
report already on disk under `.afk/verifier/<epic>/` even if the state file
were lost, and the issue comment carries an `<!-- afk:closeout:<id> -->`
marker so a duplicate is at least identifiable. The one way to close twice
is a REOPEN, which is an explicit, logged transition (see below).

### scripts/auto.mjs: `const postComment = commentOnEpic`

`editUrl` edits a comment this runner posted before, in place — the minors
checklist of a close that was reopened (`postMinorsToIssue`).

### scripts/auto.mjs: `verifier: close.verifier ?? null,`

The four records cleared below. Kept here because clearing them is only
safe if the superseded close survives somewhere: what run 1 was told is
how you read what run 2 did differently, and epic #391 lost that when a
relaunch overwrote the previous attempt in place.

### scripts/auto.mjs: `minorsComment: close.minorsComment ?? null,`

Kept so the next close edits this comment instead of adding a second.

### scripts/auto.mjs: `Object.assign(close, {`

Every artifact of the close, not the two that were easiest to name. A
reopened epic used to keep `fixer` and `reflection` from the close it is
superseding: epic #391 was relaunched after a human reverted a lane's
refusal, and carried forward a fix report about the reverted commit and a
reflection written against the branch before it. `history` above keeps
the superseded record; nothing is lost by clearing the live one.

### scripts/auto.mjs: `const runCloseoutVerifier = async (outstanding, gate = null) => {`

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

### scripts/auto.mjs: `if (!report?.reused) sayModelSwitch("closeout verifier", report?.modelCheck);`

A reused report is an earlier session's review; its switch was logged then.

### scripts/auto.mjs: `const outstandingWork = (outcome) => [`

What the epic still owes, in the words the review should be labelled with.

### scripts/auto.mjs: `const ensureCloseoutVerifier = async (outcome) => {`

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

### scripts/auto.mjs: `: "AUTO: every task passed and every gate is accepted; the branch has not been reviewed yet — running the closeout verifier.");`

Says only what is known BEFORE the review: the DAG drained. It used to
read as a verdict on the epic and was then followed, in the same log, by
a `must-fix` recommendation with two blockers.

### scripts/auto.mjs: `const gate = await gateCloseoutFix(headSha(root), { force: true });`

`reuse: true` inside: a review already on disk for this epic is
returned rather than re-run, so parking on acceptance and then closing
costs one review, not two.
The checks run here, over the tip, where they can bind ports and write
`.build`; the verifier cites the record instead of re-running them.

### scripts/auto.mjs: `head: report.head ?? null,`

The commit the review read, so `--accept` can tell a review at the
branch head from one that predates the last integration.

### scripts/auto.mjs: `const runCloseoutFixer = async (report) => {`

One bounded fix pass over the verifier's findings, then nothing else.

Never throws and never changes the epic's outcome — same contract as the
verifier, for the same reason: an agent that could turn its own work into a
lifecycle would be the honor-system gate docs/epic-schema.md rejects. It
only makes the branch better before a human reads it, and says what it left.

`reuse: true` so a close that happens twice across a restart costs one pass.

Whatever the pass does, the branch it leaves behind is gated below before
this returns — see `gateCloseoutFix`.

### scripts/auto.mjs: `const headBefore = headSha(root);`

Read BEFORE the pass, and outside the try: it is the only way to tell
afterwards whether the fixer committed, and a pass that dies mid-commit
still has to be gated.

### scripts/auto.mjs: `if (report && (report.status === "ok" || report.status === "unparseable")) {`

`unparseable` too: its prose still carries findings (#142).

### scripts/auto.mjs: `close.fixer = fixerStateRecord(fixReport);`

The partitioned shape, from fixer.mjs's own helpers — never a length
counted here. See `fixerStateRecord`.

### scripts/auto.mjs: `await gateCloseoutFix(fixReport?.head ?? headBefore);`

THE FIX PASS'S OWN `head`, when there is one, because `headBefore` above
is wrong across exactly one restart — the one that matters. Kill the
runner between the fixer's commit and the gate's write, and on the way
back up the fixer's `reuse` returns its report and commits nothing, so
`headBefore` is read AFTER the commit, matches HEAD, and the gate records
"the fix pass committed nothing" over the one ungated commit on the
branch — quillnote wave-34's shape with an artifact asserting it is fine.
`runFixer` reads its `head` before the agent runs, so a reused report
still carries the pre-fix sha. On the ordinary path the two are equal.

### scripts/auto.mjs: `const gateCloseoutFix = async (headBefore, { force = false } = {}) => {`

Re-run the project's check chain over whatever the fix pass just committed.

The gap this closes (#78): the fix pass commits AFTER the gates that just
passed, so in the wave that produced it nothing ever checks it. The next
wave's baseline normally covers it by accident — the last wave of a run has
no next wave, and quillnote wave-34 shipped exactly that tip.

Never throws, and deliberately does not change `close.outcome`: see the
stated fail direction on `runCloseoutGate`. The gate reports; the DAG and
the verifier still decide.

### scripts/auto.mjs: `const { renderCloseoutGateLine } = await import("./wave-driver.mjs");`

From the judgment layer directly. fixer.mjs re-exported this purely so
this line could hop through it, which made a Middle Man of the module
that runs the checks.

### scripts/auto.mjs: `runChecks: ({ commands, cwd }) => runBaselineChecks({`

The same chain `integrate.mjs` re-runs after a merge, and the same one
the run's own baseline ran: `baselineChecks ?? defaultChecks`.

### scripts/auto.mjs: `gate = { status: "unavailable", problem: error.message, head: headSha(root), fixSha: null };`

A gate that could not run is an UNGATED tip, which is the whole thing
this exists to make visible. Record it as such rather than as silence.

### scripts/auto.mjs: `try {`

ONTO DISK, not only into state. The wave digest reads `gate.json` and
nothing else, so an unwritten record renders as "n/a — no fix pass ran"
over a tip that ran a pass and gated none of it — the one case #78's
criterion names, silent on the unsafe side. `runCloseoutGate` persists
its own unavailable verdict; reaching here means it never got that far.

### scripts/auto.mjs: `.catch(() => null);` (after `await import("./fixer.mjs")` in `gateCloseoutFix`)

fixer.mjs will not load; `close.fixGate` below is all that is left

### scripts/auto.mjs: `const runCloseoutReflection = async (outcome) => {`

The run's reflection, written into the RUNNER's repository.

Last on this path, after the fix pass and the epic-issue posts, because
it reads that pass's report, and whether those posts landed, as evidence.
Never throws, and never blocks the close: a run whose reflection failed
is a run that happened, with a document missing.

It writes no commit anywhere. The file lands in a different repository from
the one this run touched, and the operator commits it.

### scripts/auto.mjs: `const commentOnPr = async ({ what, marker, body, file }) => {`

The run's account, as a PR COMMENT.

Not the body. `renderPrBody` is a projection of run state that the runner
overwrites on every refresh and never reads back, so a closeout written
there is deleted by the next render with nothing to show it existed. Five
separate epic reflections reached that conclusion independently before it
was ever code (docs/reflection/voice-studio/epic-{1,4,5,47}.md,
docs/reflection/brightpath/epic-1.md).

A failure here is a warning. The closeout is on disk and the epic is closed
either way — the same rule scripts/pr.mjs holds for the draft PR itself.

### scripts/auto.mjs: `const postReflection = async (result) => {`

The reflection, as its own comment. Read from the file the reflector wrote
rather than from anything it said: the document IS the output, and a
summary of it in the agent's final message is a second, unverified copy.

### scripts/auto.mjs: `const lines = body.trim().split("\n");`

Folded, and the longest thing on the PR by some margin — last night's
ran 52, 54, 145 and 194 lines of agent prose, all of it unfolded, all of
it below a review a human is actually there to read. The run account is
read BEFORE merging; the reflection is read when the same thing goes
wrong again, which is a different day. So it keeps its own comment and
gives that day's reader one line until they want it.

The headline survives the fold: the reflector's first paragraph is its
own summary of the run, so it goes in the summary line and the reader
learns what the reflection concluded without expanding anything.

### scripts/auto.mjs: `const refreshEpicPr = async (verifierReport) => {`

Push-and-render, from both places a run can stop. An epic that parks on a
`gate: after` used to render its body only at feature-branch creation, so
it stayed frozen at "N pending" for as long as the human took — precisely
the window in which someone opens the PR, because the run is waiting on
them. `ensureDraftPr` resolves branch → PR by asking GitHub and holds no
local memory, so calling it twice is safe and idempotent.

### scripts/auto.mjs: `if (applyPrDelivery(state, outcome)) saveState(state);`

(#179) A refused push or a failed PR creation is state, not a log line:
\#489 closed with its push refused by a pre-push hook, no PR, and a
closeout that read as finished. `afk status` and the epic_ended reading
both read this; the next delivery that lands clears it.

### scripts/auto.mjs: `` say(`AUTO: could not refresh the epic's draft PR (${error.message}).`); ``

Same rule as everywhere else this runner touches GitHub: a warning,
never a halt. The run's own state is on disk regardless.

### scripts/auto.mjs: `const postCloseoutToIssue = (markdown) => {`

Put the rendered closeout on the epic issue, and record that it landed.

Separate from `closeEpic` because it is the one step of a close that can
fail on its own and be worth retrying: `gh` rate-limits, the network drops,
the process is killed between `saveState` and here. Everything before it is
on disk and costs a session to redo; this costs one API call.

Idempotent on `issueCommentedAt` rather than on the lifecycle, which is why
it can be called from the already-closed path below.

### scripts/auto.mjs: `` say(`AUTO: could not comment on epic #${epicId} (${close.closeout.issueCommentError}); the closeout is at ${close.closeout.path}.`); ``

A GitHub failure is a warning, never a halt: the closeout is on disk
and the epic is closed either way. Same rule scripts/pr.mjs follows.

### scripts/auto.mjs: `const stageMinors = (report) => {`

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

### scripts/auto.mjs: `const sayMinorsStillOwed = () => {`

Said when a re-entry does NOT retry an owed checklist because the branch
moved under it, so the debt is visible rather than silently parked.

### scripts/auto.mjs: `` if (editUrl && posted?.status !== 0 && /\b404\b|not found/i.test(`${posted?.stderr ?? ""}${posted?.stdout ?? ""}`)) { ``

The comment to edit was deleted: post a fresh one rather than lose it.

### scripts/auto.mjs: `const postIssueSafely = (post, which) => {`

One epic-issue post that cannot stop the close (#57). A post that throws,
or whose state save throws after it, is logged; its error is recorded only
when the post did not land, so state never says both "posted" and
"failed". Anything thrown counts, not only an Error. FAIL DIRECTION: open —
a lost comment is retried on the next run, a stopped close loses the
reflection and the pane reap.

### scripts/auto.mjs: `const sweepEpicArtefacts = async () => {`

One commit removing `.afk-runs/<id>/` and `.agents/evidence/<id>/` for this
epic's tasks (#110). Default on; `sweepRunArtefacts: false` in
`.afk-setup/config.yaml` keeps them. Never throws and never changes the
outcome: a sweep that could not run leaves the branch as every epic before
it closed, with the artefacts still tracked.

### scripts/auto.mjs: `const reapIntegratorPane = async () => {`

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

### scripts/auto.mjs: `const redoCloseout = async (outcome) => {`

`afk close --redo` (#213): the same verifier and fix pass the close runs,
at the branch's current head, so `afk merge` judges the head that would
ship. The superseded records go onto `close.redos`, and the reports on
disk are copied beside them before they are overwritten (#140). Posts
nothing to the issue; the merge guards read state and the reports.

### scripts/auto.mjs: `if (close.closeout && !close.closeout.issueCommentedAt && existsSync(close.closeout.path)) {`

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

### scripts/auto.mjs: `const now = headSha(root);`

Only if it still describes the branch. Between the failed post and
now, a human can have committed — and with every task still `passed`,
`reopenIfWorkResumed` sees no runnable work and never regenerates it.
Posting anyway would put a confident verdict about an older branch on
the issue, which is the exact failure this whole retry exists to undo.

### scripts/auto.mjs: `if (`

Same retry, for the minors checklist: owed and never posted, and still
about the branch as it stands.

### scripts/auto.mjs: `const storedReview = () => {`

The review a human accepted over is still the binding one when only the
runner's status commits have landed since, so it is read back rather
than re-run: a re-run is a fresh, nondeterministic review, and every
acceptance commits the progress table. Anything that cannot be read back
exactly — no file, a different run — is reviewed again.

### scripts/auto.mjs: `if (outcome.status === "complete" && decision?.recommendation === "must-fix") {`

A must-fix review voids every sign-off that was not given over this exact
review: the gate goes back to awaiting_acceptance and the epic parks
instead of closing, before the fixer can edit what was signed (#145, epic
\#715). Fails closed: an acceptance with no recorded review (forced, or
from a runner before this) is reopened too. It cannot loop, because the
review a human accepts over is the one read back above as long as only
status commits land after it.

### scripts/auto.mjs: `(close.voidedAcceptances ??= []).push({ id, ...close.acceptances[id] });`

Kept, not just deleted: the measure row counts every sign-off given.

### scripts/auto.mjs: `observe("onGateReached", {`

The same event the park fires: the run stopped on a person. Without
it the supervisor's next word is the epic ending.

### scripts/auto.mjs: `const fixReport = await runCloseoutFixer(report);`

One bounded pass over what the review found, BEFORE the PR is rendered and
before anything is posted — so the body describes the branch as it will be
read, and the comment can say what was fixed rather than only what was
wrong. It never throws and it cannot change `close.outcome` below: an epic
with findings is `completed_with_findings` whether or not they were fixed,
because the fixer did not review its own work and nothing has re-judged it.

### scripts/auto.mjs: `close.outcome = outcome.status === "complete"`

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

### scripts/auto.mjs: `close.closedAt ??= new Date().toISOString();`

`??=`: a close killed mid-sweep re-enters with the same `closedAt`, so
`once` below finds its marker and writes no second row.

### scripts/auto.mjs: `await appendCloseRow({ root, once: true, say });`

The measure row BEFORE the sweep (#177 story 2), so it is computed from
the run as it ended. `lifecycle` stays open until after the sweep: a
close killed mid-sweep must re-enter the full path and sweep again.

### scripts/auto.mjs: `const markdown = renderCloseout(dag, state, report, fixReport);`

With the fix report, so an item repaired above renders as done rather
than as an unticked to-do the human then goes looking for.

### scripts/auto.mjs: `close.closeout = {`

`head` so the retry below can tell "this never got posted" from "this
never got posted and is now about a branch that has moved on".

### scripts/auto.mjs: `if (pr !== PR_OFF) {`

The epic's draft PR, refreshed here as well as at feature-branch creation.
At creation the branch is usually IDENTICAL to its base and GitHub refuses
to open a PR at all — so for an epic that finishes in one run, that was the
only attempt and no PR ever existed. The first live epic (#3) closed having
opened none, printing "it will be opened on the next run" six times.
By close there are always commits, and the verifier's report exists to
render into the body.
After any per-merge refresh still in flight, so the last render is this
one and carries the closeout review.

### scripts/auto.mjs: `await postRunAccount({ markdown, fixReport });`

The run's account goes in a PR COMMENT, never the body: the body is
re-rendered from run state on every refresh and never read back, so
anything written there is overwritten without trace. Five reflections
reached that conclusion separately before it was ever written down.

### scripts/auto.mjs: `postIssueSafely(() => postCloseoutToIssue(markdown), "closeout");`

The issue posts come BEFORE the reflection, because the reflector reads a
copy of state.json and would otherwise see both posts as never made (#57).
Fails open: a post that fails or throws records its error in state, so
the reflection is still written and reads the failure rather than a
post. The re-entry path above retries either.

### scripts/auto.mjs: `await postReflection(await runCloseoutReflection(outcome));`

Second PR comment, not appended to the first. The account above is about
the CODE and is read before merging; this is about the RUN and is read
when the same thing goes wrong again. One comment carrying both would be
scrolled past by whichever reader came for the other half.

### scripts/auto.mjs: `await reapIntegratorPane();`

Last, after every step that could still want a pane.

### scripts/auto.mjs: `say(`

It used to end "The work is merged and accepted", which is the one
thing a close never establishes: `afk finish` prints the merge command
and refuses to run it, so every epic ends on an unmerged branch and the
supervisor's own summary two lines later said so.

### scripts/auto.mjs: `try {`

The rest of the stretch before the scheduler, under the same cleanup.

### scripts/auto.mjs: `delete state.fatal;`

The previous run's fatal record describes a process that is gone, and this
run has now got past every gate that can refuse it (preflight, disk,
baseline), so it is the restart the record asked for. Cleared here and not
at startup: a refused restart must leave the record for `afk status`.

### scripts/auto.mjs: `if (!autoRestarted) delete state.restart;`

The auto-restart count (#146) belongs to one launch. A start a human typed
gets the whole budget again, and a restart keeps counting.
