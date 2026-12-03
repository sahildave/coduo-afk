# 0411 Orchestrator death, full disks and lane cleanup

This records the decisions pinned by `scripts/orchestrator-death.test.mjs` (#144, #136): separating worktree cleanup from merge, making a fatal visible, checking disk before launch, ENOSPC as a lane's failure, and spawn failures as failed commands. Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/orchestrator-death.test.mjs`: `import { execFileSync, spawn, spawnSync } from "node:child_process";`

#144 (and #136): the orchestrator died silently on a mid-run throw, four
times on atlas-workspace epics, and nothing noticed for up to 2h13m.

  #841  TypeError in `ledgerDirty` on a failed spawn           (#136)
  #865  ENOSPC from a retry's bootstrap `npm ci`
  #874  ENOSPC writing `verification.json`
  #790  `git worktree remove` failing after the merge had passed

Each test below reproduces one of those shapes, or one of the three things
the issue asks for (a visible death, a disk check before launch, cleanup that
cannot kill a passed merge). `auto.mjs` is imported as a namespace so a
missing export fails its own test, not the whole file.

### `scripts/orchestrator-death.test.mjs`: `const fakeClaude = (() => {`

The auth preflight's `claude`: the only agent any test here would spawn,
and every builder and integrator below is stubbed or never reached.

### `scripts/orchestrator-death.test.mjs`: `const { base, repo } = makeRepo(t);`

Epic #790: `Cannot remove worktree …: Directory not empty` after all nine
post-merge checks passed. The throw killed the scheduler and left a merged
task with no `worktreeRemoved`. A `git` shim makes exactly that one
subcommand fail, with the directory still on disk.

### `scripts/orchestrator-death.test.mjs`: `assert.doesNotMatch(git(repo, "worktree", "list"), /task-7|\/7\b/);`

`git worktree prune` dropped the registration, so the branch could go too.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t);`

The state a failed cleanup leaves: merged, `passed`, and the lane still on
disk. The worktree-list sweep only sees lanes git still lists, so state is
the one record that can find the rest.

### `scripts/orchestrator-death.test.mjs`: `9: { lifecycle: "passed", branch: "afk/task-9", worktreeRemoved: true },`

Already clean, and a gate accepted by a human with no lane at all:
neither is touched.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, {`

A `worktreeSetup.link` naming a missing path throws from `prepareBuilder`,
inside the loop, after a healthy start — the same place #841's TypeError
came from. It is a config fault every lane shares, so it stays fatal.

### `scripts/orchestrator-death.test.mjs`: `const merged = mergeDashboardState({ tasks: [{ id: "401", dependsOn: [] }] }, state, [], () => false);`

The dashboard reads the same record.

### `scripts/orchestrator-death.test.mjs`: `const BASELINE_MARK = "echo BASELINE-RAN >> .afk/agent-auto.log";`

The baseline command writes into the same log the runner does, so the order
of the two lines is the order they happened in.

### `scripts/orchestrator-death.test.mjs`: `test("ENOSPC in a lane's bootstrap fails that task as infra, and the run ends normally", async (t) => {`

---------------------------------------------------------------------------
ENOSPC is the lane's failure, not the process's
---------------------------------------------------------------------------

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, {`

Epic #865: `npm ci` in `worktreeSetup.run` hit ENOSPC and the throw came up
through `bootstrapWorktree` into `runAuto`, killing the run for 2h13m.

### `scripts/orchestrator-death.test.mjs`: `writeFileSync(`

A committed script, so the command line itself says nothing about a disk
and the log line has to come from its stderr, as `npm ci`'s does.

### `scripts/orchestrator-death.test.mjs`: `assert.match(log, /2 lanes never reached the API/);`

`infra_failed` is rebuildable, so the lane gets one more go; the second
full disk trips the harness breaker and the run stops on its own terms.

### `scripts/orchestrator-death.test.mjs`: `assert.equal(readFileSync(join(base, "lanes", "teardown.log"), "utf8").trim().split("\n").length, 2);`

Two attempts (the second trips the harness breaker), one teardown each.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

Epic #874: ENOSPC writing `verification.json.*.tmp` in `runIntegration`.
It used to become `integration_failed`, retried at once on the same full
disk and charged to the ticket; the builder path already called it infra.

### `scripts/orchestrator-death.test.mjs`: `integrate: async ({ root, branch, onPid }) => {`

Merges for real, then dies writing its record — the #874 order.

### `scripts/orchestrator-death.test.mjs`: `assert.equal(state.tasks[401].lifecycle, "ready_to_integrate", log);`

Kept, not rebuilt: `infra_failed` would reset the committed lane to base.

### `scripts/orchestrator-death.test.mjs`: `assert.notEqual(spawnSync("git", ["merge-base", "--is-ancestor", laneSha, "HEAD"], { cwd: repo }).status, 0);`

The half-landed merge was rolled back: main never took the lane's commit.
(HEAD itself moved: the runner commits its own status table.)

### `scripts/orchestrator-death.test.mjs`: `test("run() turns a spawn failure into a failed result instead of stdout: null", () => {`

---------------------------------------------------------------------------
#136: a spawn that fails outright is a failed command, not a TypeError
---------------------------------------------------------------------------

### `scripts/orchestrator-death.test.mjs`: `const result = run("true", { cwd: join(tmpdir(), "afk-136-no-such-dir") });`

Epic #841: `ledgerDirty` read `.stdout.trim()` of a spawn that never
happened (EAGAIN under process pressure) and the TypeError ended the run.
A missing cwd fails the spawn the same way, deterministically.

### `scripts/orchestrator-death.test.mjs`: `const running = (pid) => {`

---------------------------------------------------------------------------
PR #148 review pass
---------------------------------------------------------------------------

### `scripts/orchestrator-death.test.mjs`: `const running = (pid) => {`

Running, as opposed to a zombie still answering signal 0.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

`saveState` inside `onPid` can throw ENOSPC while the detached agent runs
on. Clearing the pid and rebuilding put two agents in one worktree.

### `scripts/orchestrator-death.test.mjs`: `const breakStateWrites = (repo) => {`

Replace state.json with a non-empty directory, so the next `saveState`'s
rename fails — the shape of a state write on a full disk.

### `scripts/orchestrator-death.test.mjs`: `const ahead = join(worktreeRoot(repo), "11");`

Ahead of main, with an uncommitted file an rm -rf would take.

### `scripts/orchestrator-death.test.mjs`: `const swept = join(worktreeRoot(repo), "12");`

Handled by the sweep this start.

### `scripts/orchestrator-death.test.mjs`: `const gone = join(worktreeRoot(repo), "13");`

Its branch already deleted by an earlier pass; only the directory is left.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

The call site, not just the function: removing it must fail a test.

### `scripts/orchestrator-death.test.mjs`: `const strandDag = () => dagOf(`

---------------------------------------------------------------------------
PR #148 second review pass
---------------------------------------------------------------------------

### `scripts/orchestrator-death.test.mjs`: `const strandDag = () => dagOf(`

401 → 402, plus a gated task so neither run reaches the epic close.

### `scripts/orchestrator-death.test.mjs`: `const mergeFor = async ({ root, branch, onPid }) => {`

A real `--no-ff` merge, returned as the passing integration it is.

### `scripts/orchestrator-death.test.mjs`: `const parkThenDeleteLane = async (repo) => {`

Run 1: 401 builds, then its integration hits a full disk. The operator frees space by deleting the lane.

### `scripts/orchestrator-death.test.mjs`: `const brokenShowRef = (t, base) => {`

A `git` that fails `show-ref` the way a spawn or repository error does: not exit 1.

### `scripts/orchestrator-death.test.mjs`: `const { repo } = makeRepo(t, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });`

pid 1 is always alive and never ours to signal: the EPERM shape, safely.
