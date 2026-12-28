# 0007: Integration and salvage

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/auto.mjs`: `(error) => {`

A full disk mid-integration (#144, epic #874: ENOSPC writing
`verification.json`) fails this integration, not the run: main goes
back to its pre-merge base exactly as a failed merge's does, and the
ordinary retry-then-`integration_failed` path takes it from there.

### `scripts/auto.mjs`: `` stopRecordedAgent({ activeIntegrator: state.activeIntegrator }, `integrator ${taskId}`); ``

A merger that may still be writing is stopped before main is reset
under it, for the same reason a builder is (`failLaneOnFullDisk`).

### `scripts/auto.mjs`: `try {`

Fail direction: open, but said. A restore that fails here leaves main
half-merged, which is bad, but throwing would kill the scheduler
over a disk it cannot free; the next start's restore path
(`reconcileStaleState` → `restoreMain`) retries it, and this line is
the record a human reads first.

### `scripts/auto.mjs`: `let prRefresh = Promise.resolve();`

Serializes the per-merge PR refreshes below against each other.

### `scripts/auto.mjs`: `if (!result.verification?.agentStillRunning)`

Post-merge checks run in the root checkout, so that is where the hook runs.

### `scripts/auto.mjs`: `for (const rerun of result.verification?.checkReruns ?? []) {`

(#179) Every post-merge re-run, with what the first red looked like, where
`afk status` reads it. The full first output stays in verification.json.

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "infra_failed";`

FAIL DIRECTION: closed, as for a builder. integrate.mjs left the
checkout as the merger had it rather than reset it under a live agent.

### `scripts/auto.mjs`: `const line = diskFullLine(result.error);`

Infra, not the ticket, and consistent with the builder path: no
`integration_failed` in the progress table, the harness streak rather
than the ticket streak, and no retry this run on the same full disk.
The lane stays `ready_to_integrate` off the queue rather than going to
`infra_failed`, because `infra_failed` is REBUILT, and a rebuild resets
the lane's committed branch to base. A restart re-queues it from the
branch alone (the startup pass after the worktree sweep), so deleting
the lane directory to free space cannot strand it. This run exits
non-zero while any lane is parked here, so no wrapper reads it as done.

### `scripts/auto.mjs`: `const cleanup = removeTaskWorktree({`

Never throws (#144): the merge above is recorded and flushed, so a
cleanup failure is a warning and a retry on the next start, not a death.

### `scripts/auto.mjs`: `closeHerdrLane(root, taskId).catch(() => {});`

Herdr lane cleanup mirrors worktree retention: passed closes the
workspace; failures keep it open beside the retained worktree.

### `scripts/auto.mjs`: `if (pr === PR_EACH) {`

Push the merge and re-render the PR now, not at epic end. The branch
used to sit unpushed for the whole run, so the PR showed "N pending"
and no commits while lanes landed one after another, and a human who
opened it mid-run saw a run that looked like it had not started. It is
also the moment CI has something to run against.

Chained rather than awaited: `finishIntegration` is synchronous and on
the scheduler's path, and a slow `gh` must not hold the next lane. Two
merges landing close together would otherwise race two `git push`es
over one branch. `refreshEpicPr` never throws.
The commit is read before the push is queued: the next integrator can move the
branch before the push runs (2026-12-22).

### `scripts/auto.mjs`: `taskRuntime.lifecycle = "ready_to_integrate";`

(#210) Infra, not the merge. Kept `ready_to_integrate` and queued
rather than `infra_failed`, which would rebuild the committed lane
(the same reasoning as `disk_full` above); no integration starts again
this run.

### `scripts/auto.mjs`: `` const why = result.failureReason ? ` — ${result.failureReason}` : ""; ``

The reason travels in the log line. It used to live only in
verification.json, so an integration failed by one stray untracked file
looked identical to one failed by a genuinely broken merge.

### `scripts/auto.mjs`: `if (taskRuntime.integrationAttempt <= MAX_INTEGRATION_RETRIES && !result.checkRerun) {`

A failed check that already had its second run on the clean merged
tree (#176) is not retried whole: a fresh merger rebuilds the same tree.

### `scripts/auto.mjs`: `const found = recordIntegrationDefect(state, {`

(#215) A check red twice on the same merged tree, not read as the
environment, found a real defect the lane's gate let through. It is
owed a lesson like any fixer finding; the salvage that fixes it
supplies one, and the closeout lists it either way.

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

### `scripts/integrate.mjs`: `const skip = checkGroupSkip({ root, config, gate: 'integration', base: integrationBase, head, since: 'the integration base', say });`

(#42) From `integrationBase`, not the lane's `baseSha`: siblings merged since the
lane forked were gated by their own integrations, and counting their files would
run their groups again. A red integration is rolled back, so the base is green.
A commit made on the run branch by hand is not covered here; the closeout diffs
from the last green baseline and is.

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

### `scripts/integrate.mjs`: `const launchFailureOf = ({ runtime, result, raw, rateLimited }) => {`

Did the merger never start? On the direct runtime that is a non-zero exit with an
empty stream: both CLIs print an event before they do anything. Herdr writes no
stream, so an empty one proves nothing there, and `runHerdrRole` says so itself
(`launchFailed`). A timeout is never a launch failure: a free retry could hold the
serial queue for another whole `agent.timeoutMs`.

FAIL DIRECTION: when it cannot tell, it is a merger that ran, which spends an
attempt as before. Calling a real failure a launch failure is the worse error: it
would park the lane and hide the merge problem behind "never started".

### `scripts/integrate.mjs`: `stderrToPipe: true,`

Only the merger's stderr is kept apart from its stream. With `2>&1` a shell's
"command not found" made the stream non-empty, so a merger that never started
looked like one that ran. The rate-limit check still reads both.

### `scripts/integrate.mjs`: `for (let launch = 1; ; launch += 1) {`

The retries are inside one integration, so they cannot spend an attempt and the
record of each launch survives in `launchFailures`, also when a later one merges.
The pid is cleared before the wait, so a restart never signals a reused pid. Each
herdr launch has its own agent name, because a start that timed out can still hold
the old one.

### `scripts/integrate.mjs`: `const dirtyBeforeChecks = parseStatusPaths(run('git status --porcelain -z -uall', { cwd: root }).stdout)`

An unrelated untracked file sitting in the tree once failed an integration
whose conflicts were resolved correctly and whose checks would have passed.
Only dirt this integration introduced counts.

`preexisting` comes from `git ls-files -z` and this list from `git status -z`, so
both hold real names. With one side quoted, a file called `café.txt` from before the
merge never matched its own entry and failed the integration.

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

### `scripts/integration-merge.test.mjs`: `import test from "node:test";`

scripts/integration-merge.test.mjs — the two ways a finished lane failed to
reach a human, from the six-epic overnight run.

Both findings are about the same seam — what the runner does once a lane's
work is good — so they are tested together:

  1. `runIntegration` refused the FIRST merge of every epic, because a branch
     still at its own base can only fast-forward. Epic #4 lost four of five
     tasks to it; epic #5 lost its fastest root task.
  2. `ensureDraftPr` rendered a PR body describing commits it had not pushed.
     Epic #4's PR #43 claimed tasks #27 and #28 passed while its diff
     contained neither.

Nothing here touches the network. The merge tests run real `git` in a
throwaway repo and spawn no agent at all — which is itself the point of §1.
The PR tests drive `ensureDraftPr` entirely through its injected `exec`.

### `scripts/integration-merge.test.mjs`: `const repoWithFirstLane = () => {`

A repo whose `main` is exactly where the task branch forked from — the state
of every epic branch before its first lane integrates, and the state in which
`git merge` can only fast-forward.

### `scripts/integration-merge.test.mjs`: `writeFileSync(join(root, ".gitignore"), ".afk/\n");`

`.afk/` is the runner's own scratch space; untracked, it would read as dirt.

### `scripts/integration-merge.test.mjs`: `assert.equal(`

The regression, in one line. This returned "integration_failed" with
`merge commit is a fast-forward, not a real merge`, twice per task,
and took the failed root's whole blast radius with it.

### `scripts/integration-merge.test.mjs`: `const parents = git("rev-list", "--parents", "-n", "1", "HEAD")`

A REAL merge commit, because that is the runner's rollback anchor: HEAD
plus two parents is three tokens from `rev-list --parents -n 1`.

### `scripts/integration-merge.test.mjs`: `const runDir = join(root, ".afk", "runs", "300", "integration-1");`

No prompt was written and no stream came back, which is the proof no
merger was invoked: there is no conflict for one to resolve. This also
retires the retry that epic #5 paid for — a deterministic condition
re-run 60 seconds later, unchanged, failing identically.

### `scripts/integration-merge.test.mjs`: `const { root, git, base } = repoWithFirstLane();`

The guard on the fix: `--no-ff` is only reached when there is genuinely
nothing to reconcile. Once the epic branch carries a commit the lane lacks,
a real merge is required and the merger owns it as before. Here that means
the agent path — which this fixture has no agent for, so the integration
fails. Failing for "the merger did not run" rather than merging in-process
is exactly the behaviour under test.

### `scripts/integration-merge.test.mjs`: `const fakeExec = (answers = []) => {`

Records commands in order and answers from [matcher, result] pairs; anything
unmatched succeeds silently.

### `scripts/integration-merge.test.mjs`: `const { outcome, exec } = ensure([`

Epic #4: `origin/feat/4-daily-challenge-roulette` was six commits behind at
close — including the merge commits for tasks #27 and #28 — while the log
said `EPIC: refreshed draft PR #43 from run state` and the body claimed both
had passed. The old code pushed only when the remote branch was ABSENT, so
every render after the first described commits GitHub had never seen.

### `scripts/integration-merge.test.mjs`: `for (const [answers, where] of [`

The load-bearing half. If the push cannot happen, the alternative to "no
render" is a PR that actively lies about its own diff — so the render is
abandoned, and the warning says which of the two happened.

### `scripts/integration-merge.test.mjs`: `const { outcome, exec } = ensure([`

The freshly-branched epic. Zero commits ahead: nothing to push, and GitHub
cannot open a PR against a branch identical to its base. A note, not a
warning — and unchanged by the push-first reordering.

### `scripts/integration-merge.test.mjs`: `const text = renderPrBody({`

Epic #2: PR #41 read "4 tasks — 4 pending" while all four had merged and
three were long integrated, and the body had no vocabulary for the gate at
all — `passed` on a device-acceptance ticket reads as though the device
pass happened. The epic-level line makes the table safe to read alone.

### `scripts/integration-merge.test.mjs`: `assert.match(text, /\| 32 \| Device acceptance \| awaiting_acceptance \| 28 \|/);`

The task-level lifecycle the scheduler now writes renders as itself, and
leads the summary because it is the only one this reader can clear.

### `scripts/integration-merge.test.mjs`: `const FAKE_CODEX_MERGER = '#!/usr/bin/env node`

---------------------------------------------------------------------------
4. The Codex integrator, and the Git metadata directory it cannot merge without
---------------------------------------------------------------------------

Ported from the Codex fork, where it was found after the port rather than
before it: the merger edited files happily and then died on
`Unable to create '<gitdir>/index.lock': Operation not permitted`. Codex's
`workspace-write` sandbox grants the working tree; Git's index and refs live
in the metadata directory beside it, which the sandbox does not grant.

The fake below enforces that boundary rather than assuming it: it refuses to
run `git merge` unless the metadata directory was passed as `--add-dir`. So
removing the grant from `runIntegration` turns this test red with the real
error, which is the only way a test of a permission fix has teeth.

### `scripts/integration-merge.test.mjs`: `const codexMergeFixture = () => {`

A repo whose `main` has moved on, so the merge is a real one and the merger
actually runs — the fast-forward path spends no agent and would prove nothing.

### `scripts/integration-merge.test.mjs`: `const args = argv();`

Exactly one extra writable directory in a plain checkout, and it is the
one git named — not an assumed `<root>/.git`. In a plain checkout the
per-worktree gitdir and the common dir are the same path, so the deduped
grant is a single entry; a linked worktree splits them (own test below).

### `scripts/integration-merge.test.mjs`: `const { root, git, base, restore } = codexMergeFixture();`

Epic #841 task 849: the merger exited 0, the history held the task tip, the
tree was clean, nothing conflicted, and the head had ONE parent. It was
rejected as "a fast-forward, not a real merge" with `checks: []` and
requeued for 27 minutes. Here the fake merger moves main onto the lane's
tip, which is exactly that shape.

### `scripts/integration-merge.test.mjs`: `const { root, git, base, restore } = codexMergeFixture();`

`integrationChecks` reads the task's change set as `HEAD^1...HEAD`, and the
rollback anchor is HEAD^1 too. A two-parent merge built from the task side
has the task tip there, so that diff would be every OTHER lane's work and
none of this task's: a gate that passes over the wrong files, silently.

### `scripts/integration-merge.test.mjs`: `const { root, git, base, restore } = codexMergeFixture();`

The redo can only succeed when the merge was clean. Here main and the lane
both wrote roulette.js, the fake merger "resolved" it by moving main onto
the lane's tip, and the --no-ff redo conflicts. Calling that a
fast-forward would send a reader looking for the wrong thing.

### `scripts/integration-merge.test.mjs`: `const { root } = repoWithFirstLane();`

The integrator runs in an epic/lane worktree, which is a LINKED worktree:
`--absolute-git-dir` is `.git/worktrees/<name>` (holds index.lock) but a real
merge also writes objects to the common `.git`. Granting only the first — as
the code did before this test — leaves a Codex merger failing one directory
over on the object write, the same `Operation not permitted` the grant exists
to prevent. Both must be granted.

### `scripts/integration-merge.test.mjs`: `rmSync(linked, { recursive: true, force: true });`

`git worktree add` wants a fresh path

### `scripts/integration-merge.test.mjs`: `const { root, git, base, argv, restore } = codexMergeFixture();`

The regression control for the merge half: same fixture, same real merge,
the Claude executable — which takes its working directory from the shell
and must be handed no Codex flag at all.

### `scripts/integration-merge.test.mjs`: `writeFileSync(join(bin, "claude"), FAKE_CODEX_MERGER`

Claude gets no `--cd` and no `--add-dir`, so the fake must merge from the
shell's own cwd and must not demand the grant.

### `scripts/integration-merge.test.mjs`: `const { root, base, restore } = codexMergeFixture();`

The wiring into `runIntegration`'s verification record: same real merge as
above, but the fake starts on one model and answers its one turn on another.

### `scripts/integration-merge.test.mjs`: `assert.deepEqual(result.verification.modelCheck, {`

Not failed — recorded.

### `scripts/integration-merge.test.mjs`: `const paths = { nodeBin: "/runtime/bin", promptPath: "p.md", streamPath: "s.jsonl", cwd: "/wt/43" };`

External grants are call-site supplied only where a role needs them. A
default on the agent record would leak those paths into every invocation.
Assert the unadorned command for every role stays free of add-dir flags.

### `scripts/integration-merge.test.mjs`: `const writer = ["implementer", "integrator", "fixer", "reflector"].includes(name);`

And the read/write split the Claude permission profile carried, rendered
as the sandbox mode Codex enforces.

### `scripts/integration-merge.test.mjs`: `assert.deepEqual(postMergeChecks(task, config), ["tsc", "eslint", "pnpm run check", "pnpm run test:e2e"]);`

Unset: the baseline chain rides along, as it always has.

### `scripts/integration-merge.test.mjs`: `assert.deepEqual(`

Set: the merged tree gets the task's checks plus the lighter list, never the baseline.

### `scripts/integration-merge.test.mjs`: `assert.deepEqual(postMergeChecks(task, { ...config, integrationChecks: [] }), ["tsc", "eslint"]);`

`[]` is honoured: only the task's own checks run on the merged tree.

### `scripts/integration-rerun.test.mjs`: `import { execFileSync } from "node:child_process";`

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

### `scripts/integration-rerun.test.mjs`: `const checksFor = (logFile, passOnRun) => ({`

> `first` always passes; `last` fails until it has run `passOnRun` times
> (Infinity: never passes).

### `scripts/integration-rerun.test.mjs`: `const integrateOnce = async (t, passOnRun) => {`

> runIntegration itself
> ---------------------------------------------------------------------------

### `scripts/integration-rerun.test.mjs`: `const runIn = async (repo, args) => {`

> The orchestrator: what happens after the integration reports back
> ---------------------------------------------------------------------------

### `scripts/integration-rerun.test.mjs`: `const fx = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

> The paths are only known once the temp dir exists, so the config is
> rewritten with the real checks before the run.

### `scripts/integration-rerun.test.mjs`: `assert.deepEqual(invocations(logFile), ["first", "last", "last"], logOf(repo));`

> Before #176: first,last then the full retry's first,last — four runs, two
> mergers' worth, over the same tree.

### `scripts/integration-rerun.test.mjs`: `test("an integration with no Rust in its diff still runs the Rust checks (#176 W3)", async (t) => {`

> #176 W3: baselines may skip the Rust checks; integration never does. It is
> the backstop for every hole the lane and baseline skips have.
> ---------------------------------------------------------------------------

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

### `scripts/salvage.test.mjs`: `import test from 'node:test';`

scripts/salvage.test.mjs — `afk salvage`: integrate a lane a human fixed
after its builder finished, without rebuilding it.

The case is Riverbend epic #109, task 110: a fix committed on top of the
builder's commit carried no verification note, so the restart path would
have thrown it away and started a new builder. The hand recovery copied the
builder's note onto the fix, which recorded checks the fix never met.

### `scripts/salvage.test.mjs`: `const fixture = (t, { fix = 'ok\nfixed\n', checks = [CHECK] } = {}) => {`

A run in which task 110's builder committed and noted its lane, the lane then
failed, 111 is blocked behind it, and the epic closed incomplete. `fix` is
the content of the human's commit on top, or null for no fix commit.

### `scripts/salvage.test.mjs`: `test('salvage without a lesson refuses, naming the three lesson shapes, and changes nothing', async (t) => {`

#215: a hand fix brought back through salvage is a defect caught mid-run, and
a defect that never becomes a rule is caught again next time. Written red
first, before `--lesson` existed.

### `scripts/salvage.test.mjs`: `assert.equal(laneVerified(readLaneVerification(fx.repo, '110', 'afk/task-110')), false);`

The gap: the tip has no note, so the restart path would send it to a builder and the lane checks again.

### `scripts/salvage.test.mjs`: `assert.equal(note.agent, null);`

No agent built the fix, so the note claims none.

### `scripts/salvage.test.mjs`: `assert.deepEqual(note.checks.map((check) => [check.command, check.code, Boolean(check.skipped)]),`

The builder's own checks ran, not defaultChecks (`false`), and the Rust
check was skipped because the lane changed no Rust.

### `scripts/salvage.test.mjs`: `` assert.equal(JSON.parse(git(fx.repo, 'notes', `--ref=${REF}`, 'show', fx.builder)).agent.model, 'builder-model'); ``

The builder's record is untouched on the builder's commit.

### `scripts/salvage.test.mjs`: `assert.deepEqual(deriveBlocked(dag, state), [{ id: '111', lifecycle: 'pending', blocker: null }]);`

What the relaunch does next turn: the dependent behind 110 unblocks.

### `scripts/salvage.test.mjs`: `const fx = fixture(t, { fix: null });`

An `integration_failed` lane whose worktree was pruned: no restart path
re-queues it, so salvage must mark it even though there is nothing to check.

### `scripts/salvage.test.mjs`: `assert.equal(existsSync(join(fx.repo, '.afk', 'runs', '110', 'salvage-verification.json')), false);`

A check run would have written its record here.

### `scripts/salvage.test.mjs`: `const fx = fixture(t, { fix: null });`

The edits would be left out of the merge, and the lane worktree is
force-removed after it, so they would be lost.

### `scripts/salvage.test.mjs`: `const result = await salvage(fx, { config: { defaultChecks: ['true'] } });`

`true` as defaultChecks: a silent fallback would pass and mark the lane ready.

### `scripts/salvage.test.mjs`: `const noDag = JSON.parse(before);`

A state file from before `state.dag` existed: 109 is still failed, but
there is no shape to read the edge from, so salvage does not refuse on it.

### `scripts/salvage.test.mjs`: `` const fx = fixture(t, { checks: [`${CHECK} && git commit -q --allow-empty -m sneaked-in`] }); ``

The check itself commits, standing in for anyone committing to the lane
during a check window that can run thirty minutes.
