# `afk merge` and the integration merge

Decisions behind the guarded `afk merge` (#189) and the integration merge step, moved from the comments in `scripts/merge.test.mjs` and `scripts/integration-merge.test.mjs`. Each entry names the file and the code line the comment sat on, followed by the comment's own words.


### `scripts/merge.test.mjs` — `import test from "node:test";`

scripts/merge.test.mjs — `afk merge`, the guarded merge (#189).

No test here calls GitHub: `gh` is `fakeGh`, which answers only the calls
the test scripted and throws on anything else, so a write nobody planned for
— a `pr merge` in a refusal test, say — fails the test instead of reaching
GitHub. `git` is real, against throwaway repositories with a local bare
`origin`, so `trial-merge`, `pr-head` and the branch delete run for real but
never anywhere that matters. The measure root, the merge lock and the
acceptance root are all temp directories.

### `scripts/merge.test.mjs` — `const READS = /^gh (issue view|pr list|pr view|pr checks|api graphql) /;`

The reads a dry run is allowed to make; anything else fails the test.

### `scripts/merge.test.mjs` — `const makeRun = ({`

A run root on branch `feat`, pushed to a bare `origin` that holds `main`,
with a closeout review, a fixer report and its gate at the head, and a run
state where every task passed and the one `gate: after` is accepted.

### `scripts/merge.test.mjs` — `const script = (fx, { checks = [{ name: "test", state: "SUCCESS" }], pr = {}, comments = [], omit = [] } = {}) => {`

Every read and write a full merge makes. `overrides` replace by pattern source.

### `scripts/merge.test.mjs` — `const third = fakeGh(script(fx, { checks: [{ name: "test", state: "PENDING" }], comments: earlier }));`

A different verdict is a new comment.

### `scripts/merge.test.mjs` — `const AUTHORED = {`

---------------------------------------------------------------------------
Merging as a configured author (#212)
---------------------------------------------------------------------------

### `scripts/integration-merge.test.mjs` — `import test from "node:test";`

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

### `scripts/integration-merge.test.mjs` — `const repoWithFirstLane = () => {`

A repo whose `main` is exactly where the task branch forked from — the state
of every epic branch before its first lane integrates, and the state in which
`git merge` can only fast-forward.

### `scripts/integration-merge.test.mjs` — `writeFileSync(join(root, ".gitignore"), ".afk/\n");`

`.afk/` is the runner's own scratch space; untracked, it would read as dirt.

### `scripts/integration-merge.test.mjs` — `assert.equal(`

The regression, in one line. This returned "integration_failed" with
`merge commit is a fast-forward, not a real merge`, twice per task,
and took the failed root's whole blast radius with it.

### `scripts/integration-merge.test.mjs` — `const parents = git("rev-list", "--parents", "-n", "1", "HEAD")`

A REAL merge commit, because that is the runner's rollback anchor: HEAD
plus two parents is three tokens from `rev-list --parents -n 1`.

### `scripts/integration-merge.test.mjs` — `const runDir = join(root, ".afk", "runs", "300", "integration-1");`

No prompt was written and no stream came back, which is the proof no
merger was invoked: there is no conflict for one to resolve. This also
retires the retry that epic #5 paid for — a deterministic condition
re-run 60 seconds later, unchanged, failing identically.

### `scripts/integration-merge.test.mjs` — `const { root, git, base } = repoWithFirstLane();`

The guard on the fix: `--no-ff` is only reached when there is genuinely
nothing to reconcile. Once the epic branch carries a commit the lane lacks,
a real merge is required and the merger owns it as before. Here that means
the agent path — which this fixture has no agent for, so the integration
fails. Failing for "the merger did not run" rather than merging in-process
is exactly the behaviour under test.

### `scripts/integration-merge.test.mjs` — `const fakeExec = (answers = []) => {`

Records commands in order and answers from [matcher, result] pairs; anything
unmatched succeeds silently.

### `scripts/integration-merge.test.mjs` — `const { outcome, exec } = ensure([`

Epic #4: `origin/feat/4-daily-challenge-roulette` was six commits behind at
close — including the merge commits for tasks #27 and #28 — while the log
said `EPIC: refreshed draft PR #43 from run state` and the body claimed both
had passed. The old code pushed only when the remote branch was ABSENT, so
every render after the first described commits GitHub had never seen.

### `scripts/integration-merge.test.mjs` — `for (const [answers, where] of [`

The load-bearing half. If the push cannot happen, the alternative to "no
render" is a PR that actively lies about its own diff — so the render is
abandoned, and the warning says which of the two happened.

### `scripts/integration-merge.test.mjs` — `const { outcome, exec } = ensure([`

The freshly-branched epic. Zero commits ahead: nothing to push, and GitHub
cannot open a PR against a branch identical to its base. A note, not a
warning — and unchanged by the push-first reordering.

### `scripts/integration-merge.test.mjs` — `const text = renderPrBody({`

Epic #2: PR #41 read "4 tasks — 4 pending" while all four had merged and
three were long integrated, and the body had no vocabulary for the gate at
all — `passed` on a device-acceptance ticket reads as though the device
pass happened. The epic-level line makes the table safe to read alone.

### `scripts/integration-merge.test.mjs` — `assert.match(text, /\| 32 \| Device acceptance \| awaiting_acceptance \| 28 \|/);`

The task-level lifecycle the scheduler now writes renders as itself, and
leads the summary because it is the only one this reader can clear.

### `scripts/integration-merge.test.mjs` — `const FAKE_CODEX_MERGER = '#!/usr/bin/env node`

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

### `scripts/integration-merge.test.mjs` — `const codexMergeFixture = () => {`

A repo whose `main` has moved on, so the merge is a real one and the merger
actually runs — the fast-forward path spends no agent and would prove nothing.

### `scripts/integration-merge.test.mjs` — `const args = argv();`

Exactly one extra writable directory in a plain checkout, and it is the
one git named — not an assumed `<root>/.git`. In a plain checkout the
per-worktree gitdir and the common dir are the same path, so the deduped
grant is a single entry; a linked worktree splits them (own test below).

### `scripts/integration-merge.test.mjs` — `const { root, git, base, restore } = codexMergeFixture();`

Epic #841 task 849: the merger exited 0, the history held the task tip, the
tree was clean, nothing conflicted, and the head had ONE parent. It was
rejected as "a fast-forward, not a real merge" with `checks: []` and
requeued for 27 minutes. Here the fake merger moves main onto the lane's
tip, which is exactly that shape.

### `scripts/integration-merge.test.mjs` — `const { root, git, base, restore } = codexMergeFixture();`

`integrationChecks` reads the task's change set as `HEAD^1...HEAD`, and the
rollback anchor is HEAD^1 too. A two-parent merge built from the task side
has the task tip there, so that diff would be every OTHER lane's work and
none of this task's: a gate that passes over the wrong files, silently.

### `scripts/integration-merge.test.mjs` — `const { root, git, base, restore } = codexMergeFixture();`

The redo can only succeed when the merge was clean. Here main and the lane
both wrote roulette.js, the fake merger "resolved" it by moving main onto
the lane's tip, and the --no-ff redo conflicts. Calling that a
fast-forward would send a reader looking for the wrong thing.

### `scripts/integration-merge.test.mjs` — `const { root } = repoWithFirstLane();`

The integrator runs in an epic/lane worktree, which is a LINKED worktree:
`--absolute-git-dir` is `.git/worktrees/<name>` (holds index.lock) but a real
merge also writes objects to the common `.git`. Granting only the first — as
the code did before this test — leaves a Codex merger failing one directory
over on the object write, the same `Operation not permitted` the grant exists
to prevent. Both must be granted.

### `scripts/integration-merge.test.mjs` — `rmSync(linked, { recursive: true, force: true });`

`git worktree add` wants a fresh path

### `scripts/integration-merge.test.mjs` — `const { root, git, base, argv, restore } = codexMergeFixture();`

The regression control for the merge half: same fixture, same real merge,
the Claude executable — which takes its working directory from the shell
and must be handed no Codex flag at all.

### `scripts/integration-merge.test.mjs` — `writeFileSync(join(bin, "claude"), FAKE_CODEX_MERGER`

Claude gets no `--cd` and no `--add-dir`, so the fake must merge from the
shell's own cwd and must not demand the grant.

### `scripts/integration-merge.test.mjs` — `const { root, base, restore } = codexMergeFixture();`

The wiring into `runIntegration`'s verification record: same real merge as
above, but the fake starts on one model and answers its one turn on another.

### `scripts/integration-merge.test.mjs` — `assert.deepEqual(result.verification.modelCheck, {`

Not failed — recorded.

### `scripts/integration-merge.test.mjs` — `const paths = { nodeBin: "/runtime/bin", promptPath: "p.md", streamPath: "s.jsonl", cwd: "/wt/43" };`

External grants are call-site supplied only where a role needs them. A
default on the agent record would leak those paths into every invocation.
Assert the unadorned command for every role stays free of add-dir flags.

### `scripts/integration-merge.test.mjs` — `const writer = ["implementer", "integrator", "fixer", "reflector"].includes(name);`

And the read/write split the Claude permission profile carried, rendered
as the sandbox mode Codex enforces.

### `scripts/integration-merge.test.mjs` — `assert.deepEqual(postMergeChecks(task, config), ["tsc", "eslint", "pnpm run check", "pnpm run test:e2e"]);`

Unset: the baseline chain rides along, as it always has.

### `scripts/integration-merge.test.mjs` — `assert.deepEqual(`

Set: the merged tree gets the task's checks plus the lighter list, never the baseline.

### `scripts/integration-merge.test.mjs` — `assert.deepEqual(postMergeChecks(task, { ...config, integrationChecks: [] }), ["tsc", "eslint"]);`

`[]` is honoured: only the task's own checks run on the merged tree.
