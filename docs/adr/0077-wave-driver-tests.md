# Wave driver test decisions

Decisions recorded from the comments in `scripts/wave-driver.test.mjs`: what each wave-mode test pins and why. Each entry names the source file and quotes the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were swept out.

### `scripts/wave-driver.test.mjs`: `import test from "node:test";`

scripts/wave-driver.test.mjs — the driver's judgments, with no repo.

`docs/wave-mode.md` §4 is five decisions wrapped in git commands. Every one
of them is a pure function in `wave-driver.mjs` precisely so it can be
exercised here, in milliseconds, instead of once at 3am by nobody. The two
that matter most are the ancestor assertion — the whole safety mechanism of
the fast-forward — and the halt rule, which decides whether the rest of the
night is worth running.

The last third of the file drives the real loop end to end over a real git
repository with the agent run faked out, which is as far as the CLI surface
goes without an overnight epic.

### `scripts/wave-driver.test.mjs`: `const ledger = taskLedger(`

§3: "attempts crosses the boundary on purpose: without it a task that
burned two grounded retries in wave 3 gets a fresh two in wave 4, and
'two retries' silently becomes unlimited."

### `scripts/wave-driver.test.mjs`: `const ledger = taskLedger(`

The difference between "a wave crashed at 3am" and "this ticket cannot be
built". Only the budget decides, never the outcome word.

### `scripts/wave-driver.test.mjs`: `const wave = waveFrontier({ dag: chainDag, ledger: {} });`

The property the fast-forward gate leans on: a dependent's edge is only
satisfied once its dependency has PASSED, which happens in an earlier wave.

### `scripts/wave-driver.test.mjs`: `const ledger = taskLedger(`

a is dead, so b and c can never run: 2 of the 3 outstanding tasks (b, c and
the dead a) are unreachable — 67%, well over the quarter.

### `scripts/wave-driver.test.mjs`: `const ledger = taskLedger(`

§4: "the driver carries on with whatever else is still reachable." d is a
leaf, so its death costs exactly itself.

### `scripts/wave-driver.test.mjs`: `const dag = {`

Four in flight behind one dead task out of sixteen outstanding is exactly
25% and must NOT halt; one more orphan must.

### `scripts/wave-driver.test.mjs`: `const ledgerFor = (entries) => Object.fromEntries(`

---------------------------------------------------------------------------
The fast-forward (§4) — the ancestor assertion is the whole safety mechanism
---------------------------------------------------------------------------

### `scripts/wave-driver.test.mjs`: `const decision = fastForwardDecision({`

Something moved the base during the wave. §4: "stop, write the digest,
leave the branch for a human." There is no --force path to reach.

### `scripts/wave-driver.test.mjs`: `const unfinished = fastForwardDecision({`

A task still pending or running means the wave did not finish. Resumable,
not halted — so the two refusals get different mornings.

### `scripts/wave-driver.test.mjs`: `const withDead = fastForwardDecision({`

A dead task does NOT hold its passing siblings off the base. If it did, the
first dead task of the night would strand every later wave.

### `scripts/wave-driver.test.mjs`: `const allDead = fastForwardDecision({`

Nothing passed: there is nothing on the branch to move.

### `scripts/wave-driver.test.mjs`: `assert.equal(verifierStatus(null), "unavailable");`

§4: advisory. It is recorded in the digest and leads the morning report; it
does not hold the wave off the base branch.

### `scripts/wave-driver.test.mjs`: `assert.equal(fastForwardDecision.length, 1, "one destructured argument bag");`

`fastForwardDecision` takes no verifier argument at all, which is the
strongest form this property can be held in.

### `scripts/wave-driver.test.mjs`: `const first = recordWave(emptyWaveLog("main"), { id: "wave-01", outcome: "failed", tasks: { a: { outcome: "failed", attempts: 3 } } });`

The property that makes the command idempotent: re-running must converge,
not accumulate. Appending instead would credit `a` six attempts after two
runs of three and kill it a wave early.

### `scripts/wave-driver.test.mjs`: `const paths = parseStatusPaths([`

The fast-forward moves the ref under this checkout and the driver brings it
back with `reset --hard`. AGENTS.md failure mode 1 is this runner
destroying a user's files once already.

Paths, not porcelain: `parseStatusPaths` is the one parser, and the
untracked lines are dropped before this ever sees them.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(parseStatusPaths("?? scratch.md", { includeUntracked: false }), []);`

Untracked files are never blockers: `reset --hard` does not touch them, and
treating them as failures is failure mode 2.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

A rename is ONE pathspec git will accept, never the literal `old -> new`
the second parser produced — that string matched no file and failed the
boundary stash, which fails closed and stranded the whole wave.

### `scripts/wave-driver.test.mjs`: `assert.match(digest, /swift test/);`

The reason a dead task died is ON the base branch, not only in an archive
directory nobody opens.

### `scripts/wave-driver.test.mjs`: `assert.match(digest, /git update-ref refs\/heads\/main deadbee/);`

The checkpoint sha as a command, because that is what makes an advisory
verifier objection safe to wave through.

### `scripts/wave-driver.test.mjs`: `assert.doesNotMatch(digest, /--force/);`

Never a --force anywhere in the record an operator is invited to copy from.

### `scripts/wave-driver.test.mjs`: `const result = runAfk("wave", "run", "scripts/fixtures/wave/accepted");`

The runner's hardcoded `main` default is how a run lands on a stale base
without saying so; the driver has no default at all.

### `scripts/wave-driver.test.mjs`: `const FAKE_WAVE_AGENT = '#!/usr/bin/env node`

The backend choice crosses two process boundaries in wave mode: the selected
executable starts wave.mjs, then wave.mjs starts a fresh `auto` dispatcher.
Record the role of every fake agent invocation so this cannot pass merely
because both CLIs happen to be logged in on the machine running the suite.

### `scripts/wave-driver.test.mjs`: `writeFileSync(join(repo, ".gitignore"), ".afk/\n");`

Every repo the runner drives gitignores `.afk/`; the wave archive lands there.

### `scripts/wave-driver.test.mjs`: `const fakeRun = ({ passed = null, attempts = 1, work = true } = {}) => ({ runRoot, taskIds }) => {`

Stand in for `afk auto`. Does what a real wave does to the branch — commits
work on it — and writes the `.afk/state.json` the driver reads back, so the
fast-forward, the digest and the log are exercised against real shas.

### `scripts/wave-driver.test.mjs`: `planReview: planReview ?? (() => ({ ok: true, status: "clean", message: "no contradiction between the DAG and the issues" })),`

The reviewer is faked at its seam, exactly like `afk auto` above: these
tests are about the driver's loop, and a real plan review would be an API
call per wave. A clean verdict is the default so every pre-existing case
reads unchanged; the refusal cases below pass their own.

### `scripts/wave-driver.test.mjs`: `assert.equal(planReviewDecision({ ok: true, status: "clean", message: "fine" }).allowed, true);`

`cliEpic` blocks on `!outcome.ok` and does not discriminate between a
contradiction, a dead login and a reviewer that returned nothing usable.
The wave must not invent a second, quieter policy for the same question.

### `scripts/wave-driver.test.mjs`: `const missing = planReviewDecision(null);`

Fail closed: "no review ran" is not "a review found nothing".

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE ORDERING TEST, over a graph that takes more than one wave.
`plan-review.mjs`'s governing sentence is "a contradiction aborts before any
branch or worktree exists", and `cliEpic` keeps it by running the review
above `git branch`. A run that reviewed after cutting would leave a
`wave-01` ref behind on every refusal — and the next run reuses an existing
wave branch rather than re-cutting it, so the refused graph would be
silently adopted as if it had been approved.

AND the reviewer must have been shown the WHOLE graph when it refused. The
first live wave run refused wave 1 with "no child task builds the CLI wire"
for a CLI that was `task-06-cli` in wave 3: correct about the three root
tasks it was handed, wrong about the project. The fixture has the same
shape — GOAL.md is "Repo picker" and `task-02-picker` is in wave 2 — so a
refusal that only ever saw wave 1 is a refusal for work wave 2 does.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

§2's guarantee, end to end: "GOAL.md becomes the epic body handed to the
plan reviewer — the thing a wave is checked against. Without it, review has
only the tasks, and comparing tasks to tasks produces confident nonsense."

THE TEST THAT MATTERS. The fixture is a two-wave graph whose SECOND wave
carries the task GOAL.md is named after: wave 1 is {task-01-model,
task-03-docs} and the picker is wave 2. Show the reviewer wave 1 alone and
it is entitled to refuse — nothing in front of it builds a picker — which
is exactly how the first live run died on `unsatisfied_criterion` for a CLI
sitting in wave 3. The review must therefore hold all three tasks at once,
and must run once for the run rather than once per wave: §4 freezes the
graph at t0, so the second ask would be the same question with less shown.

### `scripts/wave-driver.test.mjs`: `assert.equal(`

No wave branch exists yet at the moment the reviewer is called.

### `scripts/wave-driver.test.mjs`: `assert.equal(seen[0].dag.epic.body, goal);`

The epic body is GOAL.md itself, not the title and not a task body.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

Real edges, not the stripped ones the run is handed: telling the reviewer
that task-02 is a root invites a `missing_dependency` for a model that is
already merged onto the branch the wave it depends on was cut from.

### `scripts/wave-driver.test.mjs`: `assert.match(seen[0].dag.tasks[0].body, /^# /);`

Full task text, which is what the three questions are asked about.

### `scripts/wave-driver.test.mjs`: `const reviewed = readWaveLog(join(repo, "tasks"), "main").planReview;`

Recorded on the log, top-level: the run reviewed its graph, not a wave.

### `scripts/wave-driver.test.mjs`: `assert.equal(typeof seen[0].say, "function");`

The reviewer's own rendering — accepted warnings, findings the graph
refuted, and where the decision record was appended — has somewhere to go.
Only `ok`/`status`/`message` reach the verdict; the rest is the operator's
only account of what was reviewed, and `cliEpic` prints all of it.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The graph is frozen at t0 (§4), so a run resuming a crashed wave is resuming
a decomposition that has already been reviewed and cannot have changed. A
second review is one paid agent session that can only re-derive the first
verdict. `log.planReview` is the memory, and the wave log is the only state
that crosses a wave boundary (§3).

### `scripts/wave-driver.test.mjs`: `await cliWaveRun({`

Wave 1 crashes: task-03 passes, task-01 fails with attempts still on the
clock, so the wave is withheld and the log is written but not committed.

### `scripts/wave-driver.test.mjs`: `const after = readWaveLog(join(repo, "tasks"), "main");`

And the resumed run still ran: this is not a test that passes by doing
nothing. Both remaining waves landed on the base branch.

### `scripts/wave-driver.test.mjs`: `const log = readWaveLog(join(repo, "tasks"), "main");`

Two waves: {task-01, task-03} then {task-02}, because task-02's edge is
only satisfied once task-01 has passed.

### `scripts/wave-driver.test.mjs`: `assert.equal(log.waves[1].headSha, git(repo, ["rev-parse", "wave-02"]));`

The base branch really moved, and it moved to the wave branch. `main` is one
commit further on: the log and the digest are committed to it afterwards.

### `scripts/wave-driver.test.mjs`: `assert.match(readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8"), /outcome: \*\*merged\*\*/);`

The digests and the log are committed, not left dirty.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The 3am-crash property: idempotent. The second run must converge, not
repeat work whose commits are already on the base branch.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The ancestor assertion, end to end. A commit lands on `main` while the wave
is running; `git merge-base --is-ancestor main wave-01` then fails and the
driver stops rather than discarding it.

### `scripts/wave-driver.test.mjs`: `assert.match(git(repo, ["log", "-1", "--format=%s", "main"]), /hotfix/);`

The record is written but NOT committed: committing it would move `main`
past the sha a replay resumes from, and the ancestor assertion would then
fail forever against a base the driver moved itself.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

task-01 dies with its attempts spent, which orphans task-02. Two of the
three outstanding tasks are then unreachable, so the driver halts — and the
reason task-01 died is on the base branch, copied out of `.afk/` before it
was archived.

### `scripts/wave-driver.test.mjs`: `assert.ok(isAncestor(repo, "wave-01", "main"));`

The passing sibling still landed: a dead task does not strand its siblings.

### `scripts/wave-driver.test.mjs`: `assert.ok(existsSync(join(repo, ".afk", "archive", "wave-01", "runs")));`

And the run's artifacts survived the worktree's removal.

### `scripts/wave-driver.test.mjs`: `await cliWaveRun({`

Wave 1: task-03 passes, task-01 fails with attempts still on the clock —
the shape of a run that died rather than a ticket that cannot be built.

### `scripts/wave-driver.test.mjs`: `assert.equal(taskLedger(after)["task-01-model"].attempts, 2);`

Attempts crossed the boundary: task-01 spent one in the crashed wave.

### `scripts/wave-driver.test.mjs`: `const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-evidence-"));`

#70's criterion, on the surface a human actually reads in the morning.
`collectFailureEvidence` copied only `command` and `output` off the failed
check, so a check killed at its bound rendered as ``First failing check:
`swift test` `` — the flat string that sends the reader after a broken
assertion for a command that never returned.

### `scripts/wave-driver.test.mjs`: `const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-evidence-red-"));`

The regression control on the wording every other surface shares.

### `scripts/wave-driver.test.mjs`: `const filedDag = {`

---------------------------------------------------------------------------
Filing a passed task's file under tasks-done/ (§1)
---------------------------------------------------------------------------

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

ONE BIT, DONE OR NOT. There is no tasks-failed/: a third directory would be
a second lifecycle vocabulary competing with the wave log.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

And a file present on BOTH sides moves nothing: that is corruption this
cannot repair, and the loader refuses the directory for it with
`duplicate_id`. Deleting one here would destroy the evidence.

### `scripts/wave-driver.test.mjs`: `assert.deepEqual(`

State is authoritative and the files are a rendering of it, so a tree that
fell behind — a crash between the fast-forward and the commit — converges
on the next merged wave rather than staying stale forever.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The bug a live run found: `docs/wave-mode.md` §1 promised tasks-done/ and
nothing implemented it, so seven task files sat in tasks-todo/ across two
merged waves and the tree reported that nothing had happened.

### `scripts/wave-driver.test.mjs`: `const head = git(repo, ["log", "-1", "--format=%s%n%P"]).split("\n");`

A BOOKKEEPING commit, not the integration merge. The commit that carries
the moves is the same one that carries the log and the digest, and it is
not a merge commit — so `git show` of a lane merge is still only the diff a
reviewer cares about.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

task-01 dies with its attempts spent; task-03 passes. The wave still merges
— a dead task must not strand a passing sibling — and the tree must say
exactly that: one file filed, one still to do, and no third directory.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The move is bound by the same "only when the wave merged" rule as the log
and the digest: a commit here would move the base past the `baseSha` the
replay resumes from, and the wave could never land.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE TEST THIS CHANGE EXISTS FOR. After wave 1 merges, task-01-model's file
is in tasks-done/ and task-02-picker's `blocked_by` still names it. A
loader scoped to tasks-todo/ alone reads that as `dangling_edge`, refuses
the WHOLE directory, and the run can never be resumed — a night that merged
two waves lost to a file move.

### `scripts/wave-driver.test.mjs`: `const first = driverIo(dir, fakeRun());`

Wave 1 merges {task-01-model, task-03-docs}; the run then stops as if the
machine had died, before wave 2.

### `scripts/wave-driver.test.mjs`: `makeWorktree: (args) => {`

The machine dies at the wave-02 boundary, before anything for it is
created — so what the resume opens is exactly the tree wave 1 left.

### `scripts/wave-driver.test.mjs`: `const seen = [];`

The directory the resume opens is the split one. It must load, produce the
same graph, and run only what is left.

### `scripts/wave-driver.test.mjs`: `test("an uncommitted edit made DURING a wave survives every boundary", async () => {`

---------------------------------------------------------------------------
The bookkeeping commit: it discards nothing and it adopts nothing (#72)
---------------------------------------------------------------------------

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE DATA LOSS. `reset --hard HEAD` after the ref move destroyed any tracked
modification a human made while the wave was running, with no error. On
quillnote two edits vanished in one night, and one of them was the
`blocked_by` edge that repaired an `owns` collision — so losing it also put
the task directory back into a state `afk wave validate` refuses, which
stops the next cut. There is no window to commit in instead: a commit on
the base mid-wave breaks the ancestor assertion and strands the wave.

### `scripts/wave-driver.test.mjs`: `assert.equal(git(repo, ["show", "--name-only", "--format=", "HEAD"]).includes("README.md"), false);`

And it is NOT in the driver's commit: the runner commits what it wrote.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

A real `git mv`, because a hand-written porcelain string is how this was
missed. `R  old -> new` was turned into the pathspec `old -> new`, git
matched no file, `stash push` exited non-zero — and the stash guard fails
closed, so the fast-forward was refused and a human renaming a task file at
2am lost the whole night. That is #72's outcome through a different door.

### `scripts/wave-driver.test.mjs`: `assert.match(git(repo, ["status", "--porcelain"]), /READINGS\.md/);`

Still the human's to commit, and not swept into the driver's own commit.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The other half of the fail direction. A stash that cannot be POPPED leaves
the tree clean at the new HEAD rather than in conflict — a conflicted base
checkout would refuse every remaining wave of the night — and the edit is a
real commit in the object store either way, so it is named, not dropped.

### `scripts/wave-driver.test.mjs`: `git(repo, ["stash", "show", "-p", "stash@{0}"]);`

Recoverable, and it is the human's line that comes back.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE ADOPTION. `git add tasks/tasks-todo` swept every untracked file under
it into a commit authored by the human whose message says only that a wave
merged: quillnote 45add77 carries two unreviewed agent-authored draft task
files that way. The driver commits what the driver wrote.

### `scripts/wave-driver.test.mjs`: `const names = git(repo, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort();`

The driver's own records still landed.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE CLOBBER. `reset --hard` leaves untracked files alone — but only where
the target tree does NOT track the path. A human and a lane both working
from the same task list write the same new path; the wave tip then tracks
it, and the reset overwrote the human's copy with the wave's, silently.
#72 stashed only tracked edits, so this one path fell straight through.

### `scripts/wave-driver.test.mjs`: `if (collidePath === null) {`

On the first wave, the human writes an untracked file at the SAME path
this lane is about to commit (`fakeRun` writes `<id>.txt`).

### `scripts/wave-driver.test.mjs`: `assert.equal(git(repo, ["log", "--all", "--format=", "--name-only"]).includes(collidePath), true);`

The wave's version is on the branch — the reset materialised it, as before.

### `scripts/wave-driver.test.mjs`: `assert.match(said.join("\n"), /conflict with wave-01 and were NOT re-applied/);`

The human's copy is NOT destroyed: it is carried into the named stash, and
the boundary says so rather than overwriting in silence.

### `scripts/wave-driver.test.mjs`: `test("the branch decision recreates what carries nothing and refuses what might", () => {`

---------------------------------------------------------------------------
A cut never adopts an existing wave branch (#74)
---------------------------------------------------------------------------

### `scripts/wave-driver.test.mjs`: `assert.equal(waveHasMergedWork(undefined), false);`

`-B` is not the fix and never was: an existing wave branch can carry a
replayed wave's lane merges. `waveHasMergedWork` is the distinguishing
fact, because `passed` is the only outcome that puts a commit there.

### `scripts/wave-driver.test.mjs`: `const stale = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: true, hasMergedWork: false, baseIsAncestor: false });`

quillnote wave-31: baseline died before any lane ran, branch survived at
its original base, and the next cut adopted it silently.

### `scripts/wave-driver.test.mjs`: `const diverged = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: true, hasMergedWork: true, baseIsAncestor: false });`

A branch that DOES carry lane merges is never discarded by the driver.

### `scripts/wave-driver.test.mjs`: `const salvaged = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: false, hasMergedWork: false, branchAheadOfBase: true, baseIsAncestor: false });`

NO RECORD AT ALL is the third case, and it is not the first one. Both
arguments below are the `recreate` case above with the record taken away —
which is the salvage procedure's tree, and used to delete the branch.

### `scripts/wave-driver.test.mjs`: `const halfCut = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: false, hasMergedWork: false, branchAheadOfBase: false, baseIsAncestor: true });`

The one no-record branch that is safe to clear: a driver killed between the
cut and the record, so git itself says there is nothing on it. Refusing
here would strand every crash-resume.

### `scripts/wave-driver.test.mjs`: `assert.equal(salvaged.action, "refuse");`

`salvaged` above answers only "ahead of base" and never "whose commits" —
an unanswered question must read as somebody's work, never as safe to
delete. That is what makes `branchWorkAheadOfBase` default to true.

### `scripts/wave-driver.test.mjs`: `const resumed = waveBranchDecision({`

THE CRASH-RESUME, which the arm above refused outright. `flushStatuses`
commits `docs/progress.md`, the ledger and
`.afk-runs/<id>/integration-verification.json` with `--no-verify` from the
FAILURE paths too, so a driver killed after any lane failed leaves a wave
branch ahead of its base with no record — and "ahead of base" was read as
"somebody's work", ending the night and advising `git branch -D` on the
only copy of that night's evidence.

### `scripts/wave-driver.test.mjs`: `const stranded = waveBranchDecision({`

Bookkeeping only, but the base has moved out from under it: reuse can never
end in a fast-forward, and there is nothing on the branch worth halting a
night for, so the run carries on from the base as it stands — #74's answer.

### `scripts/wave-driver.test.mjs`: `const mixed = waveBranchDecision({`

One commit touching one reviewed path puts it straight back in the refusal
arm, whatever bookkeeping rode along with it.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE END-TO-END #74. wave-01 is recorded `failed` with nothing attempted and
its branch survives at the sha it was cut from. Two repair commits then
land on `main` — which is the whole reason the wave is being re-run. The
old cut adopted the branch AND replayed the recorded baseSha, so the wave
ran at a base predating the repairs and could never be fast-forwarded.

### `scripts/wave-driver.test.mjs`: `assert.ok(isAncestor(repo, repaired, "main"));`

The repairs are underneath the wave, which is the point: an adopted branch
made `main` a non-ancestor and the wave could not be landed at all.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The other path the acceptance asks for. The record says a task passed, so
there is work on that branch the driver is not entitled to discard — and
the sha this cut wants is not in its history, so it is not the branch this
replay resumes either. Stop, and name both shas.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The salvage procedure, end to end: wave state is wiped ON PURPOSE and the
`wave-NN` / `afk/task-*` branches are kept so finished builds are
re-integrated instead of rebuilt. `waveHasMergedWork(undefined)` is false,
so the cut used to read the missing record as "nothing passed", take the
`recreate` branch and DELETE the salvage — lane merges included. A human's
own branch called `wave-01` went the same way.

### `scripts/wave-driver.test.mjs`: `assert.equal(git(repo, ["rev-parse", "wave-01"]), salvaged, "the branch and its lane merges must still be there");`

The data loss first, so it is asserted whichever way the run went.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE PRIMARY RESUME PATH, end to end, and the one the refusal above broke.
The commits below are exactly what `flushStatuses` puts on a wave branch
from its FAILURE paths — `docs/progress.md`, the ledger and
`.afk-runs/<id>/integration-verification.json` — with the wave log record
never written because the driver was killed before it got that far. The
branch is ahead of `main` and nobody can say from the log whose commits
they are; git can, and they are the runner's own.

### `scripts/wave-driver.test.mjs`: `assert.ok(isAncestor(repo, evidence, "main"));`

The evidence is not merely undeleted — it is underneath the wave that
resumed on it, so it reaches `main` with the run.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The upstream half of #74: nothing survives a zero-work wave for the next
cut to adopt. Only a `passed` lane puts a commit on the wave branch, so
there is nothing on this one to keep.

### `scripts/wave-driver.test.mjs`: `assert.match(readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8"), /# wave-01/);`

The digest still exists — the night's record is not what is being cleaned.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

THE EVIDENCE DELETION. `flushStatuses` commits `docs/progress.md` and the
per-task `.afk-runs/<id>/integration-verification.json` from the FAILURE
paths too, so a wave where every lane died still carries the forensics for
WHY on its branch. `archiveWaveRun` moves the `.afk/` artifacts but not
these — they are on the branch, not under `.afk/` — and the zero-work
teardown then removes branch and worktree, the only copy. The night's own
account of why it failed is deleted by the cleanup that runs because it did.

### `scripts/wave-driver.test.mjs`: `const result = fakeRun({ passed: [], attempts: ATTEMPT_BUDGET, work: false })(args);`

Every task dead on the spot: nothing terminal, so the branch is torn
down. `work: false`, so the only thing on the branch is the evidence.

### `scripts/wave-driver.test.mjs`: `const archive = join(repo, ".afk", "archive", "wave-01");`

And the forensics survived, in the same archive dir `archiveWaveRun` uses.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The teardown must not eat the branch the ancestor refusal promises to a
human, and the refusal must print the diagnosis rather than the verdict:
"`main` is not an ancestor of `wave-01`; `wave-01` is based at `<sha>`,
`main` is at `<sha>` (1 commit ahead)".

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

`git branch -D wave-NN` fails while a worktree still holds the branch and
its stderr is suppressed, so a teardown that reported success left a stale
branch behind — the ref the next cut then adopted.

### `scripts/wave-driver.test.mjs`: `const stuck = removeWaveRefs({ git: gitIo, root: repo, branch: "wave-09", removeWorktree: () => {} });`

A removeWorktree that does nothing is the suppressed-stderr failure.

### `scripts/wave-driver.test.mjs`: `const cleared = removeWaveRefs({`

And the real order — worktree, prune, branch — clears both.

### `scripts/wave-driver.test.mjs`: `const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-broker-"));`

#53: a denial is one refused tool call and the lane keeps going, so the
only place a human learns the broker said no is this row.

### `scripts/wave-driver.test.mjs`: `const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-broker-reset-"));`

An infra or auth failure zeroes builderAttempt, so a task can end with
attempts=1 while builder-2 from before the reset still holds denials.

### `scripts/wave-driver.test.mjs`: `const { dir, repo } = makeRepo();`

The baseline skip treats the closeout sweep's paths as inert through its
OWN predicate (`isBaselineInertPath` in auto.mjs). `branchWorkAheadOf` reads
`isStatusFlushPath`, and a wider one would read an evidence-only branch as
"the runner's own bookkeeping" and resume over, or recreate, somebody's
screenshots. This holds `isStatusFlushPath` where it was.
