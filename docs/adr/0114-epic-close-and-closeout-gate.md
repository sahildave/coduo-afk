# Closing an epic: acceptance, the closeout gate and archiving

Decisions recorded in the comments of the epic-close and closeout-gate tests, the integration re-run, mid-run defect, gate-criteria and failure-reason tests, and `scripts/archive.mjs`, which puts a finished run away. Each entry is headed by the line of code the comment sat on, followed by the comment's own words.

## `scripts/archive.mjs`

### `import { existsSync, readdirSync, readFileSync, renameSync } from "node:fs";`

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

### `export const ARCHIVED = [`

> Everything one run writes under `.afk/`, and nothing that outlives a run.

### `"restart-*.log",`

> One file per auto-restart's output (#146). A `*` entry matches file names.

### `export const archiveBlocker = (state) => {`

> Why this epic may not be archived, or null.
>
> Pure, so the policy is testable without a filesystem. `closed` and
> `awaiting_acceptance` are both finished: the second is a correct epic waiting
> on a person, and refusing to archive it is what sent operators to `rm`.

### `export const archiveEpic = ({ root, epicId, move = renameSync }) => {`

> Move this run's state to `.afk/archive/epic-<id>/`. Moves, never deletes, so a
> mistake costs a `mv` back rather than the run's only record.
>
> Returns what moved and what was not there. Never throws on an absent
> directory — most runs never create `recovery/`, and half of them never reach
> the fixer.

## `scripts/epic-close.test.mjs`

### `import { test } from "node:test";`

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

### `process.setMaxListeners(60);`

> Each runAuto below installs its own exit/signal handlers.

### `test("an epic with every task passed and no gate is complete", () => {`

> The pure half: every way an epic ends
> ---------------------------------------------------------------------------

### `assert.deepEqual(outstandingGates(dag, state), ["211"]);`

> The task itself passed like any other. The gate is on the EPIC, not on it.

### `assert.deepEqual(recordGateAcceptance(state, { dag, id: 211 }), { ok: true, already: true });`

> Idempotent: releasing twice records one acceptance, not two.

### `const dag = dagOf(task("204", { humanGated: true }), task("205", { dependsOn: ["204"] }));`

> A gate that sits unreleased forever is not an outcome: the human can still
> release it, so the epic is in progress and the run exits having done all it
> may. Same for infra_failed, which a rerun past preflight retries.

### `test("a gate cannot be accepted before the work it gates has passed", () => {`

> A gated task cannot self-complete
> ---------------------------------------------------------------------------

### `const forgeries = [`

> Everything an agent could plausibly forge into the state file, each of
> which is re-checked against the DAG rather than trusted as written.

### `const dag = dagOf(task("211", { gateAfter: true }));`

> A reset-and-rerun of accepted work must be re-accepted: the human accepted
> a diff, not a task id.

### `assert.equal("gateAfter" in normalized.tasks[1], false);`

> Absent, not `false`, on an ungated task: the shape a pre-change state file
> records is byte-identical for every graph that has no such gate.

### `const fakeClaude = (() => {`

> The wired half
> ---------------------------------------------------------------------------

### `writeFileSync(fake, "#!/bin/sh\nexit 0\n");`

> The auth preflight is the only agent this file ever spawns: every task is
> pre-seeded passed, so no builder and no merger runs.

### `const repo = realpathSync(mkdtempSync(join(tmpdir(), "afk-epic-close-")));`

> realpath: on macOS $TMPDIR is a symlink, and the dashboard reports its own
> resolved cwd — an unresolved root fails its identity check and runAuto
> refuses to start.

### `const stateBelongsToEpic = (repo, id) => {`

> `makeRepo` writes the state of a --dag= run, which carries no epic id. The two
> tests below turn on that id, so they set it explicitly rather than by
> widening the helper every other test depends on.

### `const headOf = (root) =>`

> The commit a review read, as the real `runVerifier` records it. `--accept`
> needs a review at the branch head (#145), so a fake that omits it can never
> be accepted against.

### `const { repo } = makeRepo([task("204")], { 204: "passed" }, {`

> The state file describes ONE run, and the shape guard compares the graph in
> it against the graph being started. Across two different epics that
> comparison is meaningless — every old task reads as removed and every new
> one as added — so epic #12 was refused with a message about a mid-run
> change that never happened, and the operator was told to delete the state
> file by hand. Found by running a second epic in this repo, not by a test.

### `const archived = JSON.parse(`

> The old run is history, not litter: it holds the closeout and the verifier's
> recommendation, and deleting it would be the destructive half of the
> workaround this replaces.
> One place, and it is the one an operator has been told to type:
> `.afk/archive/epic-<id>/`. The auto-archive used to write `.afk/epics/<id>/`
> instead, so the automatic path and the documented one were different
> directories for the same concept (docs/dx-proposals.md 2.2).

### `const { repo } = makeRepo([task("204")], { 204: "running" });`

> The other half, and the one that must NOT auto-archive: an unfinished run
> has lanes, branches and worktrees behind it, and silently filing it away
> would orphan all three.

### `const { repo, dag } = makeRepo(`

> Reversed deliberately. The review used to be withheld until the epic
> closed, which meant a human accepting a device gate did so with no review
> in hand — and the epics that park on a gate are precisely the ones whose
> acceptance the review exists to inform. It runs first now, and stays
> advisory: the epic is still `awaiting_acceptance` and still unclosed.

### `assert.equal(await close({ repo, dag, ...hooks }), 0);`

> The restart. No further review, no second comment, no re-ask for the gate.
> Two so far: the park's, and the close's over the acceptance's own commit.

### `test("--accept is refused until a closeout review has read the branch head (#145)", async () => {`

> #145, epic #715: legal gate #720 was accepted at 09:42 against a review that
> predated #718's integration. The review that found the redaction leak ran at
> 09:46, and the fixer then edited the document the human had signed.

### `const stale = "0".repeat(40);`

> A review of an older commit: the park stores it, and it is not the head.

### `const writingVerifier = (make) => {`

> A verifier that writes its report where the real `runVerifier` does, so a
> close can read the review back instead of re-running it. Each call is a new
> review: a new `ranAt`, and whatever `make` says it found.

### `assert.deepEqual(state.epicClose.voidedAcceptances.map((a) => [a.id, a.by]), [["211", "human"]]);`

> The voided sign-off is kept, so the measure row still counts it (#177 minor 8).

### `assert.deepEqual(gates.map((g) => [g.gate, g.taskIds]), [["after", ["211"]]]);`

> The run stopped on a person, and the supervisor is told so.

### `const { repo, dag } = makeRepo(`

> The hole a recommendation key left: accepted over must-fix(A), the close
> re-reviewed a moved branch and found must-fix(B), and since the human had
> "signed over must-fix" the fixer went on to edit what they signed.

### `const path = join(repo, ".afk", "state.json");`

> The acceptance of review A is recorded, and the epic is not closed on it
> yet: that is an acceptance given while other work was still landing.

### `assert.equal(await close({ repo, dag, verify, commentOnEpic }), 0);`

> No loop: the park keeps review B (only the reopen's status commit since),
> the human accepts over it, and the close reads the same B back.

### `test("parking at awaiting_acceptance and closing both reap the integrator pane, once", async () => {`

> Issue #111: the epic's last integrator pane never exited — one orphan claude
> TUI (and its permission broker) per closed epic under `runtime: herdr`,
> because `closeHerdrLane` reaps lanes at integration and nothing reaped the
> parent workspace hosting the integrator. Two exits must do it: the park at
> `awaiting_acceptance` (the runner leaves, and a human may take days) and the
> close. Neither may do it twice.

### `assert.equal(await close({ repo, dag, accept: ["211"], ...hooks }), 0);`

> The acceptance closes the epic. The pane is already gone: no second
> interrupt, no close of a workspace that does not exist.

### `assert.equal(code, 0);`

> Exit 0: the exit code says whether the RUNNER failed. Findings are content.

### `const switched = { started: "claude-opus-5-5", observed: { "claude-opus-4-6": 3 }, status: "switched" };`

> `runVerifier({ reuse: true })` hands back the report on disk, modelCheck and
> all. That session ran on an earlier close; logging it again would announce
> a MODEL SWITCH for an agent that did not run this time.

### `const { repo, dag } = makeRepo(`

> Reversed deliberately. `verifier did not run — the epic closed incomplete,
> so there was nothing complete to review` fired on six of six overnight
> epics, and the runs it silenced shipped a data-loss bug, a bypassable
> feature gate and a mutex that aborted a live recorder — none catchable by a
> check suite, all catchable by reading the merged code once. The verifier is
> the only step that reads the integrated branch against the child issues, so
> it runs whenever the epic STOPS, labelled with what was outstanding.

### `assert.equal(state.epicClose.outcome, "incomplete");`

> Advisory to the last: a clean review does not rescue an incomplete epic.

### `const { repo, dag } = makeRepo(`

> A close is terminal for the epic, not forever: `afk reset` plus a rerun
> must be able to reach a close again. 205 is `gate: before` so the reopened
> run has runnable-by-a-human work and spawns no builder here.

### `const { repo, dag } = makeRepo(`

> Epic #391 was relaunched after a revert. `verifier` and `closeout` were
> cleared; `fixer` and `reflection` were not — so the reopened run carried a
> fix report about a commit that had been reverted and a reflection written
> against the branch before it. Every artifact of a close a human is about to
> supersede is poison until rewritten.

### `reset.epicClose.fixer = { status: "ok", fixed: 2, deferred: 11, ranAt: "2026-08-24T08:32:15.534Z" };`

> Stand in for the previous close's fix pass and reflection, which the
> stubbed-out close above never produced.

### `assert.equal(reopened.epicClose.history[0].fixer.ranAt, "2026-08-24T08:32:15.534Z");`

> The superseded close is kept, not thrown away — it is the record of what
> the run was told before the human intervened.

### `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> Epic #391's second close rendered its closeout, saved `lifecycle: closed`,
> and died before the comment — `issueCommentedAt: null`, no "closeout
> posted" line. The guard on re-entry was `closed`, so the epic was closed
> forever with its closeout on disk and the issue still carrying run 1's.

### `assert.equal(`

> The next run finds a closed epic whose closeout never landed and posts it,
> without re-reviewing and without moving the close.

### `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> The retry is for a closeout that never landed. If a human commits between
> the failed post and the next run, the rendered closeout is a confident
> verdict about an older branch — and with every task still `passed`,
> `reopenIfWorkResumed` sees no runnable work and never regenerates it. So
> posting late is the very thing the retry exists to stop, one step along.

### `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> `afk archive` moves `.afk/` away, and a state file can be carried into a
> checkout that never had the close dir. The retry path exists to be
> forgiving; reading a file it has not checked for would turn the benign
> re-entry into a crash on exactly that path.

### `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> Forward safety. `.afk/state.json` is written by runs that last hours; one
> started under the previous runner must survive being read by this one.

### `before.somethingThisRunnerHasNeverHeardOf = { keep: "me" };`

> A key this runner has never heard of stands in for the reverse direction:
> a state file written by a LATER runner, read by this one.

### `const closedState = () => ({`

> The closeout reconciles the fix pass that ran in the same minute
> ---------------------------------------------------------------------------
>
> `renderVerifierMarkdown` renders the PRE-fix review. Real runs posted a
> closeout listing blockers as unticked that the fixer had repaired seconds
> earlier, so the human read a to-do list of work already done.

### `deferred: [{ id: "F2", title: "narrow the fixer deny list", reason: "needs a product decision" }],`

> No `kind`: the field is being added by another lane and must not be required.

### `for (const fixReport of [null, { status: "agent_failed", items: [{ id: "F1" }], fixed: [], deferred: [] }]) {`

> A fix pass that fell over, or one that fixed nothing, reconciles to nothing.

### `const autoLog = (repo) => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");`

> The supervisor, wired — advisory, off the critical path, never fatal
> ---------------------------------------------------------------------------
>
> The seam is `runAuto({ supervisor, notify })`: the module is injected, so
> these cost no session. What is being pinned is the authority split — the
> supervisor observes and proposes, and the runner prints. Nothing here may
> ever spawn a proposed command.

### `test("epicCloseSummary names the ids awaiting acceptance and the command to release them", () => {`

> The lifecycle, rendered — `afk status` and the dashboard
> ---------------------------------------------------------------------------
>
> One renderer for both. Two would drift, and the state they would drift about
> is "is this run finished", which is the one an operator acts on.

### `assert.equal(epicCloseSummary({}, dagOf(task("204"))), null);`

> A --dag= run that never opened an epic must render nothing, not "epic: open".

### `const dag = dagOf(task("211", { gateAfter: true }));`

> It reuses the same derivation, so a hand-edited state file that grants an
> acceptance the scheduler would refuse cannot make the display say accepted.

### `test("a must-fix merged with a finding still ticks in the closeout", async () => {`

> The tick survives dedup — end to end, the way a real report reaches it
> ---------------------------------------------------------------------------
>
> A defect raised BOTH as a must-fix line and as a finding is the common shape,
> and it is exactly what `dedupeItems` merges. The merged item has to keep the
> must-fix title, because that is the string `renderVerifierMarkdown` renders
> verbatim into the `- [ ]` line this reconciles against.

### `const markdown = renderCloseout(dagOf(task("204")), closedState(), report, fixReport);`

> The same line verifier.mjs renders: `- [ ] ` + the must-fix string, verbatim.

### `{ id: "F3", title: "three", reason: "needs a product decision" },`

> No `kind`: a report written before the field existed must still count right.

### `` /** The `_Fix pass: …_` line of a rendered closeout, or "" when none. */ ``

> The fix-pass line and `renderFixerOutcome` count the same run
> ---------------------------------------------------------------------------
>
> Both are rendered from ONE report, minutes apart, onto the epic issue and the
> log. `report.fixed.length` counts restatements as separate fixes and
> `report.notQueued` findings as nothing at all, so the two disagreed.

### `assert.equal(line, "_Fix pass: 1 of 3 item(s) fixed in this run; 1 left for you._");`

> Byte-identical to the line this code shipped before duplicates and
> never-queued findings existed — no-ops stay uncounted and unmentioned.

### `{ id: "F4", title: "four", detail: "d", files: [], duplicateOf: "F1", lesson: rule },`

> A restatement shows its primary's rule; it is not a second lesson.

### `const artifact = fixture("epic-56/fixer/56/report.json");`

> The REAL fixer report from epic 56 on gitproj-demo, committed under
> scripts/fixtures/ with its provenance — see that directory's README.

### `const declared = { F3: "F1", F4: "F2", F5: "F2" };`

> The run as it should have been recorded: the model wrote the restatements
> in its prose ("Same README change as F1") with nowhere in the schema to say
> so, and the severity filter dropped six minor findings.

### `assert.deepEqual(numbersOf(line), numbersOf(renderFixerOutcome(fixReport)));`

> Every number in the epic comment, in order, is a number the log line says.

### `test("one real failure beside one infra death does not halt the run", async () => {`

> The circuit breaker halts on ANY mix of failures
> ---------------------------------------------------------------------------
>
> A lane that never reached the API is a harness fault, not a bad ticket, so it
> must not charge the ticket streak. But `looksLikeInfra` needs EVERY recent
> failure to be infra-shaped, so counting infra deaths nowhere left a run that
> began with one real failure burning every remaining lane with no halt.

### `assert.deepEqual(breakerVerdict({`

> The killer sequence from the review: one real failure, then nothing but
> dead lanes. It must halt, and it must halt blaming the harness.

### `const decisionOf = (dir) =>`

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

### `assert.equal(log.length, 3);`

> The bug: a single object kept only the last of the three.

### `assert.equal(latest.event, "epic_ended");`

> And the backward-compatible read stays the latest record as an object, so
> `supervisorAdvice` in scripts/scheduler.mjs keeps working unchanged.

### `assert.deepEqual(list.map((entry) => entry.taskId), ["2", "3", "4"]);`

> The OLDEST go, and the count is returned rather than swallowed — the caller
> prints it. Silent loss is the bug this whole test file section exists for.

### `assert.deepEqual(appendSupervisorObservation(list, null, 3), { list, dropped: 0 });`

> A null record (an `idle` judgment) is not an observation and changes nothing.

### `assert.match(lines[1], /Nothing was committed, merged or opened as a PR/);`

> Nothing is merged for the human, and the block says so where they read it.

### `const markdown = renderCloseout(dagOf(task("204")), { ...state, ...closedState() }, null);`

> And it reaches the closeout, not only the halt line.

### `const unusableReview = {`

> The three-stage header — oversight, not a verdict
> ---------------------------------------------------------------------------
>
> Epic #671 (2026-09-18) closed `completed` on a branch nothing had reviewed:
> the verifier returned `unparseable`, so `fixerItems` produced an empty work
> list and the fixer never ran, so the fix gate had no commit to gate. All
> three facts were in the document and none was above the fold — it opened
> with "every task passed and every gate was accepted". These tests pin the
> header that says so first, and they are written against that run's shape.

### `test("never-queued minors are posted once, as an uncollapsed checklist on the epic issue", async () => {`

> #145 — what the fix pass leaves out still reaches a human
> ---------------------------------------------------------------------------

### `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> #782 closed with five minors whose only home was a collapsed <details> on a
> PR that gets merged and forgotten.

### `const { repo, dag } = makeRepo([task("204"), task("205")], { 204: "passed", 205: "failed" });`

> #803: the fixer rebuilt a failed lane's whole feature on the run branch.

### `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> #865: seven numbered findings in prose, and the fixer skipped: "the review
> was unusable, so no fix list could be built".

### `const nothing = renderStageHeader({}, reviewWith(), { status: "nothing_to_do", items: [], notQueued: 9, unknownNotQueued: 4 });`

> #143: `run.log:85` counted the 9 minors #760 never queued and said nothing
> about its 4 unchecked criteria.

### `const minorFindings = [`

> #149 review follow-up — the minors comment survives a failed post, a crash
> and a reopen; the closeout does not contradict itself
> ---------------------------------------------------------------------------

### `const { repo, dag } = makeRepo([task("204")], { 204: "passed" });`

> A crash between the closeout's post and the minors' post: the minors are
> recorded as owed before either is posted.

### `test("close --redo reviews the head a later commit moved, so review-at-head passes, and keeps the earlier review", async () => {`

> `afk close --redo` (#213)
> ---------------------------------------------------------------------------

### `assert.equal(redoCloseRefusal({ root, state: closed, gateHolder: { ...holder, project: "/elsewhere" }, alive: () => true }), null);`

> Another project's gate is not this epic's, and a dead holder holds nothing.

### `` // A `gh` that names a repo, so the reflector has a project to file under, and ``

> #57 — the reflection reads whether the closeout and the minors were posted
> ---------------------------------------------------------------------------

### `const reflectorBin = (() => {`

> A `gh` that names a repo, so the reflector has a project to file under, and
> a `claude` that plays the reflector: it writes, as its reflection, what the
> STAGED copy of state.json says about the two issue posts. The issue posts
> themselves go through `commentOnEpic`, never through this `gh`.

### `const { repo, seen } = await closeWithReflector(t, () => ({ status: 0 }));`

> Every reflection claimed the minors were never posted: it read a copy of
> state taken before either issue comment was made.

### `const { seen } = await closeWithReflector(t, ({ body }) => {`

> A rejected value with no .message used to make the catch itself throw.

## `scripts/closeout-gate.test.mjs`

### `import test from "node:test";`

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

### `process.setMaxListeners(60);`

> Each runAuto below installs its own exit/signal handlers.

### `test("the chain re-runs over the fix pass's commit and the record names that sha", async (t) => {`

> 1. The gate itself
> ---------------------------------------------------------------------------

### `writeFileSync(join(root, "repair.txt"), "repaired\n");`

> The fix pass, as prompts/fixer.md step 4 leaves the tree: a commit.

### `assert.deepEqual(JSON.parse(readFileSync(closeoutGatePath(root, "wave-34"), "utf8")), gate);`

> On disk, next to the fix report, so the wave can read it before archiving.

### `const root = mkdtempSync(join(tmpdir(), "afk-gate-noop-"));`

> The cost control the issue asks for: "run it only when the fix pass actually
> committed something — most closeouts commit nothing". A tip that has not
> moved is still the commit the wave's own gates ran over, and re-running them
> would buy a second identical green per wave.

### `assert.equal(existsSync(closeoutGatePath(root, "wave-01")), true);`

> Recorded either way — "gated: n/a" is a fact about the wave, not silence.

### `const root = mkdtempSync(join(tmpdir(), "afk-gate-light-"));`

> `no_commit` is only free because the last integration ran the full chain
> over the tip. A project that set `integrationChecks` to something lighter
> has no full gate anywhere after the baseline unless this one runs, and its
> pre-push e2e proof has no tree to stand on.

### `assert.match(renderCloseoutGateLine(gate), /gated: \*\*yes\*\*/);`

> Not "re-run over the fix commit": there is none, and the line says why it ran.

### `const root = mkdtempSync(join(tmpdir(), "afk-gate-reclose-"));`

> The runner commits task status between a close and a re-close (a restart,
> --redo-close). Under `integrationChecks` an unmoved tip runs the full chain,
> so without this tolerance every re-close paid it again for no new code.

### `const root = mkdtempSync(join(tmpdir(), "afk-gate-red-"));`

> FAIL DIRECTION, asserted rather than described. `runCloseoutFixer`'s
> contract is that the fix pass never throws and never changes the epic's
> outcome; a gate that could throw would break it, and would hand the fixer
> the lifecycle authority docs/epic-schema.md refuses it.

### `const root = mkdtempSync(join(tmpdir(), "afk-gate-unavailable-"));`

> The one case #78's criterion names that fell on the unsafe side. An
> unavailable gate was set into `close.fixGate` in state and never written to
> `gate.json` — and the wave digest reads `gate.json` and nothing else, so
> `readCloseoutGate` returned null and the digest printed "n/a — no fix pass
> ran" over a tip that ran a pass and gated none of it.

### `assert.equal(line.includes("no fix pass ran"), false);`

> And it never reads as the "no fix pass ran" line, which is a different claim.

### `const gateHeadsTail = (heads) => heads[heads.length - 1] ?? null;`

> 2. `runAuto`'s close reaching the gate
> ---------------------------------------------------------------------------

### `const bin = mkdtempSync(join(tmpdir(), "afk-gate-bin-"));`

> The auth preflight is the only agent this file spawns through PATH: the
> task is pre-seeded passed and the verifier and fixer are both injected.

### `const closedEpic = async ({ mustFix, commit, before = null, fixAgent = null, config = {}, baselineCheck = null }) => {`

> A closed epic in a real repository, with the two closeout agents faked.
>
> Copied from `epic-close.test.mjs`'s harness rather than rewritten. The
> deltas: `baselineChecks` is a command that APPENDS THE HEAD IT SAW to a file,
> which is the only way to prove the chain ran over the fix commit rather than
> merely being recorded as having, and the fixer's agent is injected so the
> pass leaves a real commit.

### `preflightProbeOverrides: { ghAuthProbe: null },`

> A fixture may give the repo a github.com origin; the suite must not
> depend on the host's own `gh` login (#214).

### `const run = await closedEpic({ mustFix: ["reroute the appearance test"], commit: true });`

> The measured failure, reproduced: the fix commit is the branch tip, and
> before this existed the last check of the run had been run two commits below
> it. `gateHeads` is what each chain run saw as HEAD, so the assertion is that
> a check REALLY executed against the fix commit — not that a record says so.

### `assert.equal(run.state.epicClose.lifecycle, "closed");`

> Advisory, as the fix pass is: a gated close is still a close.

### `let fixAgentCalls = 0;`

> THE CRASH WINDOW: the fixer commits, then the runner dies before the gate
> is written. On the way back up the fixer's `reuse` returns its report and
> commits nothing, so a `headBefore` read here is the fix commit itself,
> `head === headBefore`, and the gate records "the fix pass committed
> nothing" — over the one commit on the branch nothing has ever checked. That
> is quillnote wave-34 again, this time with an artifact asserting it is fine.

### `mkdirSync(join(repo, ".afk", "fixer", "203"), { recursive: true });`

> The fixer's report as the interrupted pass left it: keyed on the review
> it answered, and carrying the head as it was BEFORE the commit above.

### `},`

> No `gate.json`: that is what "killed before the gate" means here.

### `const run = await closedEpic({`

> The run's baseline is run 1; the gate before the review is run 2, and goes
> red on a held port; its rerun is run 3. The rerun only reaches state when
> runAuto hands the gate its state and saver.

### `// The run branch as Lumina's Futari v2 close found it: this epic's lane`

> 2b. The artefact sweep at close (#110)
> ---------------------------------------------------------------------------

### `const seedArtefacts = ({ repo, git }) => {`

> The run branch as Lumina's Futari v2 close found it: this epic's lane
> artefacts under both prefixes, and a sibling epic's beside them.

### `const gate = run.state.epicClose.fixGate;`

> ORDER: the gate ran over the fix commit, which is the sweep's parent — so
> the sweep came after the gate, and the gate never ran over the sweep.

### `assert.equal(run.state.epicClose.closeout.head, run.head);`

> The closeout's own head is the swept tip, so a re-entry compares like with like.

### `const measure = mkdtempSync(join(tmpdir(), "afk-gate-measure-"));`

> A post-commit hook records, at each commit, whether the close row is on
> disk yet. The sweep is the close's last commit, so its line must say yes.

### `const digestFor = (closeoutGate) =>`

> 3. The digest, and the last wave of a run
> ---------------------------------------------------------------------------

### `const gated = digestFor({`

> Before this section the digest could not distinguish a wave whose tip was
> gated from one whose tip was not — the sentence the issue asks for.

### `assert.match(digestFor(null), /gated: \*\*n\/a\*\* — no fix pass ran/);`

> No fix pass ran at all — a verifier that could not produce a usable report.

### `const dir = mkdtempSync(join(tmpdir(), "afk-gate-wave-"));`

> THE TWO-WAVE FIXTURE. `tasks/` here is wave-01 = {task-01-model,
> task-03-docs}, wave-02 = {task-02-picker}, so wave-02 is the last wave of
> the run and there is no later baseline to cover it. Its closeout commits a
> repair — quillnote wave-34's shape exactly — and the run must end with the
> base branch sitting on a commit a check chain has actually seen.

### `const chainLog = join(dir, "chain-saw.txt");`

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

### `'const bin = mkdtempSync(join(tmpdir(), "afk-gate-wave-bin-"));',`

> The auth preflight is the only agent that would reach PATH.

### `` `process.env.PORT = ${JSON.stringify(String(await freePort()))};`, ``

> Picked in the parent. Left to itself the child derives a port from its
> own pid, which is the collision the rest of this file just stopped doing.

### `` '  config: { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [`git rev-parse HEAD >> \'${log}\'`] },', ``

> `baselineChecks` APPENDS THE HEAD IT SAW, which is the only way to prove
> a check really executed over the fix commit rather than being recorded as
> having. The lanes are pre-seeded passed, so this chain runs twice at most:
> the run's own baseline, and the gate.

### `const runWave = ({ runRoot, branch, taskIds }) => {`

> Stands in for `afk auto`: it does what a real wave does to the branch, then
> what its closeout does after the gates have passed. Only the LAST wave's
> fix pass commits, which is quillnote wave-34's shape exactly.

### `const closed = spawnSync(`

> `.afk/state.json` is written by the child, which is where `runAuto` reads
> it: the lanes are pre-seeded passed so the close is all that runs.

### `assert.match(digest("wave-01"), /gated: \*\*yes\*\* — no fix commit/);`

> Wave 1's closeout commits nothing, which the digest says rather than
> leaving the reader to assume.

### `const tip = wgit(repo, ["rev-parse", "wave-02"]);`

> THE PROPERTY: the run ended with every code commit on the base branch
> having been seen by a check chain. quillnote wave-34 ended one code commit
> past its last check. The driver's own bookkeeping commit sits above the fix
> commit — it carries the log, the digest and the filed task files and no
> code, which is why it is named here rather than gated.

## `scripts/integration-rerun.test.mjs`

### `import { execFileSync } from "node:child_process";`

> scripts/integration-rerun.test.mjs — #176 W1: a clean merge whose post-merge
> check fails re-runs only that command, once, on the same merged tree.
>
> Before this, any failed check retried the whole integration: base restored,
> merge redone, every check run again. Five of five such retries on disk failed
> again the same way, and on a fast-forward the retried tree is byte-identical
> by construction. A merge conflict or a merger failure still gets the full
> retry, because a fresh merger can actually produce a different tree.
>
> The checks below append to a log OUTSIDE the repo, so the assertions are on
> the commands that really ran, and running them leaves the tree clean.

### `const checksFor = (logFile, passOnRun) => ({`

> `first` always passes; `last` fails until it has run `passOnRun` times
> (Infinity: never passes).

### `const integrateOnce = async (t, passOnRun) => {`

> runIntegration itself
> ---------------------------------------------------------------------------

### `const runIn = async (repo, args) => {`

> The orchestrator: what happens after the integration reports back
> ---------------------------------------------------------------------------

### `const fx = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

> The paths are only known once the temp dir exists, so the config is
> rewritten with the real checks before the run.

### `assert.deepEqual(invocations(logFile), ["first", "last", "last"], logOf(repo));`

> Before #176: first,last then the full retry's first,last — four runs, two
> mergers' worth, over the same tree.

### `test("an integration with no Rust in its diff still runs the Rust checks (#176 W3)", async (t) => {`

> #176 W3: baselines may skip the Rust checks; integration never does. It is
> the backstop for every hole the lane and baseline skips have.
> ---------------------------------------------------------------------------

## `scripts/mid-run-defects.test.mjs`

### `import { execFileSync } from "node:child_process";`

> scripts/mid-run-defects.test.mjs — #215: a defect caught before the closeout
> is owed a lesson, the same as one the closeout fixer fixes.
>
> The incident: a lane statically imported a desktop-only module, only the
> post-merge `build:web` caught it, the fix came back through `afk salvage`,
> and nothing asked what rule would have caught it. This drives that run end
> to end: integration red twice on a check the lane never ran, a hand fix, a
> salvage that refuses without a lesson, a relaunch that merges, a closeout
> and a PR body that list the defect with its lesson.

### `const LINT = "true";`

> The lane runs LINT only; integration runs LINT and BUILD, and BUILD is red
> until the lane's file says `fixed` — the desktop-only import, in miniature.

### `let state = stateOf(repo);`

> Red twice on the same merged tree, so a real defect, owed a lesson.

### `` assert.ok(logOf(repo).includes(`lane checks lack \`${BUILD}\``), logOf(repo)); ``

> The lane's own gate never ran the check that caught it, and the log says which.

### `const integrate = async ({ root, task, branch, attempt, onPid }) => {`

> The relaunch merges the fix, and the defect survives into the closeout.
> The merge itself is git's: this fixture has no merger to call, and the
> relaunch's job here is only to land the salvaged tip and keep the record.

### `const real = { command: "npm run build:web", passed: false, classification: "ticket", confidence: "medium" };`

> Unknown lane checks are not "lacks": no log line is owed.

## `scripts/gate-criteria.test.mjs`

### `import { test } from "node:test";`

> A `gate: after` task's criteria describe what the human does at the gate, so
> the closeout review cannot judge them (#78). They stay out of its counts, its
> recommendation and the fixer's queue, and the closeout shows them under the
> gate as the human's checklist.

### `const delegated = section(renderCloseout(`

> (#78 review) A delegate's acceptance is a condition met, not a person who did
> each check, so its boxes stay unticked.

### `` const stale = { criteria: [{ id: "3.1", taskId: "3", verdict: "unknown", text: "`afk epic 1 --accept=3` has run", evidence: "a person does this" }], f… ``

> A pre-#78 report that scored the gate's criteria queues none of them.

## `scripts/failure-reasons.test.mjs`

### `import { execFileSync } from "node:child_process";`

> scripts/failure-reasons.test.mjs — #79: a red builder attempt and a red
> baseline name what was red. The retry line named nothing, so the line before
> it ("stopped with 6 open checklist item(s)") read as the cause; the baseline
> excerpt kept TAP `not ok` lines only, so swiftlint's one serious violation
> was cut and its "Found 84 violations, 1 serious" summary was all that showed.

### `import * as lib from "./lib.mjs";`

> A namespace, so a missing export fails its own test rather than the file.

### `const swiftlintOutput = [`

> swiftlint prints every violation as `<path>:<line>:<col>: <severity>: ...`
> and a summary last. The one serious violation sits above 40 warnings, so a
> 25-line tail cannot reach it.

### `const scripts = mkdtempSync(join(tmpdir(), "afk-failure-reasons-lint-"));`

> Outside the repo, so running it leaves the tree clean.
