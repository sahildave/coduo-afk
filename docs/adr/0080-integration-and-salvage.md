# Integration and salvage decisions

Decisions recorded from the comments in `scripts/integrate.mjs` and `scripts/salvage.mjs`: merging a lane into the run branch and rescuing a lane that did not land. Each entry names the source file and quotes the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were swept out.

### `scripts/integrate.mjs`: `const DIFF_CHAR_BUDGET = 400_000;`

Binary blobs in the merge prompt once produced a ~1.34M-token request against a
1M limit — both attempts died instantly on a merge a human finished in minutes.
Plain `git diff` renders binaries as one "Binary files differ" line; past this
budget the merger gets the file list instead of the patch.

### `scripts/integrate.mjs`: `const restoreMain = (root, integrationBase, preserved) => {`

Put `main` back the way the merger found it.

`preserved` is the untracked file list captured before this integration
started; everything untracked that is NOT in it was written by the merger and
is removed. Omit it and only Git's own merge leftovers go — a caller that
cannot say what pre-existed must not guess. This replaces a `git clean -fdq -e
.afk` that destroyed every untracked file in the repo, twice deleting real
task specs with nothing in the log to say so.

### `scripts/integrate.mjs`: `if (!integrationBase) throw new Error('Refusing to restore main: no integration base was recorded.');`

An empty base is a `git rev-parse` that failed upstream (a spawn that could
not start reads as empty stdout since #136). Fail closed: a reset to an
unknown target is the one move here that can lose work.

### `scripts/integrate.mjs`: `for (const file of removed) rmSync(resolve(root, file), { recursive: true, force: true });`

Files only, so an untracked directory the merger half-filled may be left
behind empty. Git ignores empty directories, so no check sees it as dirt.

### `scripts/integrate.mjs`: `export const postMergeChecks = (task, config) => [`

The post-merge gate: the task's own checks, plus whatever the stack insists on
re-running against the merged tree. Deliberately NO `task.checks ?? []` — that
fallback is how a task that reached integration without resolved checks merged
having run ZERO post-merge commands, and said nothing. `checks` is resolved at
the DAG boundary (normalizeDag in auto.mjs), which refuses to admit a task
whose resolved list is empty, so this list is non-empty by construction; a
task arriving here without one bypassed that boundary and should throw, loudly,
before the merge is blessed rather than after.

`integrationChecks`, when set, replaces the baseline chain here: a project
whose full chain is minutes long runs it at the baseline and at closeout
(`runCloseoutGate` then gates the tip even with no fix commit) instead of once
per integrated task. `[]` means the task's own checks only.

### `scripts/integrate.mjs`: `if (!integrationBase || !taskTip) {`

Fail closed and loud, before anything is merged: an empty sha here used to
flow into the merge and into `restoreMain`'s reset (#144 review). Nothing
has touched main yet, so there is nothing to restore.

### `scripts/integrate.mjs`: `const preexistingUntracked = untrackedPaths(root);`

Untracked files that were already here. They are the user's, not this
integration's: never cleaned on rollback, never counted as a dirty tree.

### `scripts/integrate.mjs`: `const fastForward = Boolean(taskTip)`

Every epic's FIRST integration is a fast-forward, by construction: the
feature branch still sits at its own base commit, so the task tip is a
descendant of it and git has NOTHING to reconcile. Rejecting that shape cost
epic #4 four of five tasks — a root's blast radius of 3 went down with it,
the epic closed incomplete, and the closeout verifier was suppressed — and
cost epic #5 its fastest root task. Because the condition is fully
deterministic, the retry 60 seconds later re-ran an identical state and
failed identically: pure waste.

The runner wants a real merge commit as its rollback anchor, and `--no-ff`
is exactly how you ask git for one. It is safe here precisely because the
merge is trivial. So do it in-process: no agent session is spent on a merge
with no conflict to resolve, and the deterministic "fast-forward, not a real
merge" failure never has to be retried because it never happens.

### `scripts/integrate.mjs`: `onPid(null, integrationBase);`

No agent, so no child pid — but integrationBase must still publish so
concurrent builders keep branching from the pre-merge snapshot.

### `scripts/integrate.mjs`: `onPid(null, integrationBase);`

No child pid in a pane, but integrationBase must still publish so
concurrent builders keep branching from the pre-merge snapshot.

### `scripts/integrate.mjs`: `addDirs: metadataDirs ?? [],`

The integrator's extra writable paths. Empty when git names none: a
merge that then fails on a lock file is recoverable, while granting
the wrong directory would widen the sandbox.

### `scripts/integrate.mjs`: `const dirtyBeforeChecks = parseStatusPaths(run('git status --porcelain -uall', { cwd: root }).stdout)`

An unrelated untracked file sitting in the tree once failed an integration
whose conflicts were resolved correctly and whose checks would have passed.
Only dirt this integration introduced counts.

### `scripts/integrate.mjs`: `let redoneNoFf = null;`

A merger that fast-forwarded instead of merging (#145, epic #841 task 849):
the history holds the task, the tree is clean, nothing conflicted, and the
one thing missing is the two-parent commit the runner rolls back to. That
was rejected as "a fast-forward, not a real merge" before a single check
ran, and requeued behind two lanes for 27 minutes. The runner now makes the
commit itself from `integrationBase`, as the in-process path above does.
Fails closed: a redo that does not come out a clean two-parent merge is
rolled back by the same gate below, with its own reason.

### `scripts/integrate.mjs`: `let failureReason = agentResult.agentStillRunning ? 'merger agent is still running in its Herdr pane'`

Why this integration is being rolled back, in words, so the orchestrator log
carries the reason instead of hiding it inside verification.json.

### `scripts/integrate.mjs`: `: redoneNoFf?.exitCode ? 'the merger left a one-parent commit instead of a merge (${redoneNoFf.singleParentHead.slice(0, 12)}), and the --no-ff redo exited ${redoneNoFf.exitCode}${conflicts.length ? ' with conflicts: ${conflicts.join(', ')}' : ''}'`

Not "fast-forwarded": a merger that linearised a CONFLICTING merge leaves
the same one-parent shape, and only the redo tells the two apart.

### `scripts/integrate.mjs`: `: parents[0] !== integrationBase ? 'merge commit's first parent is ${parents[0].slice(0, 12)}, not the integration base ${integrationBase.slice(0, 12)} (merged from the task side)'`

HEAD^1 is the rollback anchor and the base `--changed HEAD^1` diffs from.

### `scripts/integrate.mjs`: `const checkReruns = [];`

Each check that failed on the merged tree and was run a second time
(#176). The merge was clean, so a fresh merger would rebuild the same tree
— five of five whole-integration retries on disk failed again the same way.
One more run of just the failed command is the only retry that can differ.
`checks` keeps one entry per command, the re-run's: every reader of it
(the dashboard, the wave digest) asks "did a check fail?", and a first run
the re-run overturned would answer yes on a passed integration.

### `scripts/integrate.mjs`: `const checkTimeout = checkTimeoutMs(config);`

Integration is SERIAL, so an unbounded check here holds the whole epic,
not one lane. `runAsync` arms no timer at 0, which is what it inherited.

### `scripts/integrate.mjs`: `await withGateLock({ root, config, epic, kind: 'integration', say }, async ({ lockWaitS }) => {`

(#178) The post-merge chain is a full gate: it waits for the machine-wide
gate lock. `checkTimeout` is armed per command inside, so the wait never
counts against it, and the lock is released however the chain ends.

### `scripts/integrate.mjs`: `if (checkFailed(check) && !check.timedOut) {`

Fail direction: OPEN for a flaky check — a red first run that passes on
the re-run lands the integration green, and the first run is kept in
`checkReruns` and the gate events so the false red stays countable.
Never for a timeout: integration is serial, a second run holds every
lane for another `checkTimeoutMs`, and a slow check is not a flake.

### `scripts/integrate.mjs`: `...classifyGateFailure({ output: first.output, timedOut: first.timedOut }),`

(#179) What the first red looked like to the deterministic
reading. Recorded only: this re-run predates it and runs on any red.

### `scripts/integrate.mjs`: `agent: agentEvidence(agent),`

Same three facts as a builder's record, for the same reason. Recorded on
a fast-forward too, where no agent ran: the record then says which
provider WOULD have merged, and `fastForward: true` alongside it says
none did. Blanking it there would read as "backend unknown".

### `scripts/integrate.mjs`: `modelCheck: modelCheck(raw),`

Which model(s) answered the merger; `unknown` on a fast-forward, where no
agent ran. scripts/model-check.mjs.

### `scripts/integrate.mjs`: `gitMetadataDirs: metadataDirs,`

The extra writable paths this integration granted, or null. The one thing
that distinguishes a merger which could take Git's index.lock and write
its objects from one which could not, and there is no other record of it.

### `scripts/integrate.mjs`: `if (agentResult.agentStillRunning) {`

FAIL DIRECTION: leaving the checkout dirty is cheaper than resetting it
while an unproven merger may still be writing. Fail closed on reuse and
retain both the tree and pane for a human to stop and inspect.

### `scripts/integrate.mjs`: `checkRerun: checkReruns.some((rerun) => !rerun.passed) || checks.some((check) => check.timedOut),`

The failed check already had its second run; a retry would only
re-merge into the same tree. A failure after a re-run that PASSED
(dirt the checks left) is not a check failure and keeps the retry.
A timeout gets no whole-integration retry either: it would rebuild
the same tree and wait out the same timeout on every check.

### `scripts/integrate.mjs`: `return { outcome: 'passed', verification, integrationBase, head };`

No second copy under the project root: it used to be committed as
`.afk-runs/<id>/integration-verification.json` by `flushStatuses` and
then read by the consumer's own format gate at the next integration (#106).
`runDir` above is the record.

### `scripts/salvage.mjs`: `import { readFileSync } from 'node:fs';`

`afk salvage <id> [--commit=<sha>]` — integrate a lane branch someone fixed
after its builder finished, without rebuilding it.

The restart path integrates a committed lane only when its branch TIP carries
a verification note (`readLaneVerification`, `laneVerified`). A fix committed
on top of the builder's commit has none, so `afk reset` alone threw the fix
away and started a new builder. The hand recovery on Riverbend #109 task 110
was `git notes copy <builder> <fix>`, which put a record of checks run on the
builder commit onto a commit they never saw. This re-runs the lane's checks
at the tip, attaches a fresh note there, and marks the task
`ready_to_integrate`, so a relaunch merges the fix and the post-merge gate is
not the only check it ever met.

### `scripts/salvage.mjs`: `const priorNote = (root, id, tip) => {`

The nearest commit on `tip`'s first-parent line that carries this task's
note, and the note. That is the builder's record: the only place the task's
own `checks:` survive, because `state.dag` keeps the shape and not the gate.

### `scripts/salvage.mjs`: `for (const commit of git(root, 'rev-list --first-parent --max-count=1000 ${shellQuote(tip)}').stdout.split('\n')) {`

Bounded: the builder's commit sits a few hand fixes below the tip, and an
unbounded walk of a long history overflows run()'s output buffer.

### `scripts/salvage.mjs`: `export const salvageLane = async ({ root = cwdRoot, id: rawId, commit = null, config = null, lesson: rawLesson = null, say = console.log }) => {`

Re-verify task `id`'s lane at its branch tip and hand it back to the Runner.

Refuses, changing nothing, while `afk auto` holds the lock, when the task
already succeeded (or awaits acceptance), when a dependency has not
succeeded, when `commit` is given and is not the tip, when the note on the
branch's history does not parse, when the lane has no work over its base,
when its worktree is dirty or cannot be set up, when the branch moves while
the checks run, or when there is no check to run. A red check writes no note
and leaves state alone. A tip that already carries a verified note runs no
checks and keeps its note; the task is only marked `ready_to_integrate`.

`lesson` is required (#215), in `--lesson` spelling (`parseLessonFlag`) or
as a lesson object. A hand fix is a defect caught mid-run; it is recorded in
`state.midRunDefects` with this lesson, and the closeout lists it.

@returns {Promise<{ok: boolean, message: string, verification?: object}>}

### `scripts/salvage.mjs`: `const lesson = typeof rawLesson === 'string' ? parseLessonFlag(rawLesson) : coerceLessonObject(rawLesson);`

Fails CLOSED, first: a defect fixed by hand with no lesson is caught again
next epic, and asking costs one flag. The shapes are the fixer's own
`LESSON_FIELDS`, so a salvage lesson and a fixer lesson render alike.

### `scripts/salvage.mjs`: `const shaped = state.dag?.tasks?.find((task) => task.id === id);`

A lane merged ahead of a dependency integrates out of order. `state.dag`
is written by every `afk auto` start; a state file from before it has
none, and then this check is skipped rather than refusing every salvage.

### `scripts/salvage.mjs`: `if (wanted !== tip)`

The note is read off the tip and nowhere else, so verifying any other
commit would write a record nothing reads.

### `scripts/salvage.mjs`: `const markReady = (fields, verification) => {`

What `afk reset` clears, then the record the restart path re-queues on:
a `ready_to_integrate` whose branch tip is its `commitSha`. That re-queue
needs the branch, not the worktree.

### `scripts/salvage.mjs`: `const existing = taskWorktree(root, id);`

A check over a dirty tree verifies something other than the commit, and a
verified tip marked ready with edits left uncommitted merges without them;
the lane worktree is then force-removed and the edits are gone. Read before
both, and BEFORE the bootstrap below, which writes the project's own setup
files and would otherwise refuse every salvage on output nobody authored.

### `scripts/salvage.mjs`: `const tipNote = readLaneVerification(root, id, branch);`

An already-verified tip is not re-checked and its note is not touched:
`notes add -f` would replace the builder's record with this one. It may
still need marking: an `integration_failed` task whose worktree was pruned
is seen by neither the restart sweep (registered worktrees only) nor the
re-queue (`ready_to_integrate` only), so a relaunch alone never merges it.

### `scripts/salvage.mjs`: `if (prior && !prior.note)`

Fails CLOSED. A note that does not parse is the builder's record of the
task's own checks, lost; falling back to defaultChecks would verify the
lane against a gate weaker than the one it was built under, and mark it
mergeable on that. Refusing costs a human one look at the note.

### `scripts/salvage.mjs`: `if (!commands.length)`

The house rule `normalizeDag` follows: a lane with no gate is not merged.

### `scripts/salvage.mjs`: `const mergeBase = state.branch ? git(root, 'merge-base ${shellQuote(state.branch)} ${shellQuote(tip)}').stdout.trim() : '';`

Merge-base first: after a human rebases the lane or merges the run branch
into it, the builder's recorded base is stale and `produced` would count
the run branch's own files. The restart sweep measures it the same way.

### `scripts/salvage.mjs`: `return refuse('cannot set up the lane worktree: ${String(error.message).trim()} Switch that checkout off ${branch}, then salvage.');`

Most often the branch is checked out in the checkout the human fixed it
in, and git will not check one branch out twice.

### `scripts/salvage.mjs`: `const head = revParse(worktree, 'HEAD');`

The note goes on the worktree's HEAD, so it must still be the commit the
checks ran on. A commit landed during a 30-minute check would otherwise
take a record of checks it never met.

### `scripts/salvage.mjs`: `salvage: { at: new Date().toISOString(), from: prior?.commit ?? null, checksFrom: priorChecks.length ? 'note' : 'defaultChecks' },`

No agent built this commit, so no agent fields: `laneVerified` accepts a
`salvage` record in place of a builder's exit code. `from` is the
builder's commit, whose own note still says who built that.
