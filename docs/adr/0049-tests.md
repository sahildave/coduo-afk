# 0303: Test-suite decisions

Decisions recorded in test-file comments: what each fixture stands for, which bug an assertion pins, and why a test is shaped the way it is.

Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/lane-admission.test.mjs`: `const otherLane = (dir, pid, project, epic, task) => writeFileSync(`

Other runners' lane files: a fake pid that `alive` says is live.

## `scripts/archive.test.mjs`: `import test from 'node:test';`

One run's state, put away in one place. The policy is what is tested here;
the move itself is three lines of fs.

## `scripts/archive.test.mjs`: `assert.equal(archiveBlocker({ epicClose: { lifecycle: 'awaiting_acceptance' } }), null);`

`gate: after` is where a CORRECT epic waits, sometimes for days. Refusing
to archive it is what sent operators to `rm -rf .afk/`.

## `scripts/archive.test.mjs`: `` for (const k of [1, 2]) writeFileSync(join(afk, `restart-${k}.log`), 'output\n'); ``

Each auto-restart's output (#146), one file per attempt.

## `scripts/archive.test.mjs`: `writeFileSync(join(afk, 'epic-ledger.yaml'), 'entries: []\n');`

Tracked on purpose (scripts/ledger.mjs). Moving it stages a deletion that
the next status flush sweeps onto the epic branch.

## `scripts/archive.test.mjs`: `writeFileSync(join(afk, 'agent-auto.log'), 'lines\n');`

Not per-run either: the log is appended across epics.

## `scripts/archive.test.mjs`: `for (const entry of ['state.json', 'runs', 'verifier', 'fixer', 'reflect', 'supervisor', 'plan-review', 'epic-close', 'recovery']) {`

A new per-run directory that is not in this list is one the next epic
inherits under its own path. `fixer/` and `reflect/` were both added after
the original two-entry auto-archive and neither was noticed.

## `scripts/lanes.test.mjs`: `import test from "node:test";`

scripts/lanes.test.mjs — lane efficiency rows, report and the code-map comparison.
Fixtures only: every test points the readers at a temp transcripts root.

## `scripts/lanes.test.mjs`: `const toolResult = () => JSON.stringify({ type: "user", timestamp: "2026-10-06T10:00:30Z", message: { content: [{ type: "tool_result", content: "x".repeat(5000) }] } });`

A large tool result: skipped before parsing, so it must not change any number.

## `scripts/lanes.test.mjs`: `test("two processes writing one lanes cache at once never leave a reader a partial file", async (t) => {`

The dashboard's warm-up worker, its /lanes workers and the hub each hold their
own cache and write one file. Written in place, a reader could parse half of
one, and loadCache then started empty without a word.

## `scripts/lanes.test.mjs`: `const wideLane = (task, k) => [`

Distinct tool names make each row big, so the file passes 1 MB and one
write takes long enough for a reader to land inside it.

## `scripts/lanes.test.mjs`: `` const code = `import { appendFileSync } from "node:fs"; ``

Each round appends to a transcript, so the row moves and saveCache writes.

## `scripts/lanes.test.mjs`: `const attachment = JSON.stringify({ type: "attachment", attachment: { content: "y".repeat(200_000) } });`

A plan-reviewer run from the project's main checkout, with a large attachment before its first user line.

## `scripts/lanes.test.mjs`: `const merger = "You are a fresh merger agent integrating exactly ONE completed task into main.\n\nTask ID: 72\nTask worktree verification:\n{\"cwd\":\"/Users/x/.afk-claude/worktrees/Users-x-afk-claude-epics-Users-x-code-projects-harbour-486-harbour/72/harbour\"}";`

A merger in a temp folder; its prompt names the epic worktree.

## `scripts/lanes.test.mjs`: `write(r, "-Users-x--afk-claude-worktrees-Users-x-code-projects-riverbend-72-riverbend-role-cwd-supervise-72", "s", [user("You are the supervisor of one running AFK epic.", "/Users/x/.afk-claude/worktrees/Users-x-code-projects-riverbend-72-riverbend/role-cwd-supervise-72"), assistant(5_000)].join("\n"), now - 3_600_000);`

A worktree folder that does not carry "afk-claude-epics" in its name.

## `scripts/lanes.test.mjs`: `write(r, "-Users-x-code-projects-riverbend", "me", [user("I want to explore making the pills movable", "/Users/x/code/projects/riverbend"), assistant(5_000)].join("\n"), now - 3_600_000);`

The owner's own session in the same main checkout folder: not a lane.

## `scripts/cross-checkout.test.mjs`: `import { test } from "node:test";`

scripts/cross-checkout.test.mjs — every assertion in this suite that reads a
checkout OTHER than this repo's.

They live together on purpose. Each one can only be right where the thing it
reads exists, so each is guarded by a presence check and SKIPS OUT LOUD
elsewhere — and a suite that reaches outside its own repo should be auditable
in one place rather than through `existsSync` guards scattered across files.

The rule for anything added here: assert where the fix is possible, print
what was skipped everywhere else, and never fail a partner's machine for
lacking a checkout they were never expected to have.

## `scripts/cross-checkout.test.mjs`: `const { manifest, unverified } = buildSkillManifest();`

Regenerate and diff. Only meaningful where a plugin source exists; the
deterministic half of this check — every catalogue name is IN the manifest
— lives in stack.test.mjs and runs everywhere.

## `scripts/cross-checkout.test.mjs`: `if (!existsSync(MARKETPLACE)) {`

The tripwire for a PARTIAL edit. coduo-afk Phase S.1 delegated to
`setup-coduo-agents`, which was slash-only, so the delegation could never
fire. Phase S is gone and the skill is model-invocable; a copy of either
that still names Phase S is half of that change, and half of it routes a
setup request at a phase that no longer exists.

## `scripts/cross-checkout.test.mjs`: `const path = skill("setup-coduo-agents");`

The other half of the same change, and the one that failed silently for
months: a slash-only skill is absent from every agent's skill list, so a
pointer at it from anywhere resolves to nothing.

## `scripts/salvage.test.mjs`: `import test from 'node:test';`

scripts/salvage.test.mjs — `afk salvage`: integrate a lane a human fixed
after its builder finished, without rebuilding it.

The case is Riverbend epic #109, task 110: a fix committed on top of the
builder's commit carried no verification note, so the restart path would
have thrown it away and started a new builder. The hand recovery copied the
builder's note onto the fix, which recorded checks the fix never met.

## `scripts/salvage.test.mjs`: `const fixture = (t, { fix = 'ok\nfixed\n', checks = [CHECK] } = {}) => {`

A run in which task 110's builder committed and noted its lane, the lane then
failed, 111 is blocked behind it, and the epic closed incomplete. `fix` is
the content of the human's commit on top, or null for no fix commit.

## `scripts/salvage.test.mjs`: `test('salvage without a lesson refuses, naming the three lesson shapes, and changes nothing', async (t) => {`

#215: a hand fix brought back through salvage is a defect caught mid-run, and
a defect that never becomes a rule is caught again next time. Written red
first, before `--lesson` existed.

## `scripts/salvage.test.mjs`: `assert.equal(laneVerified(readLaneVerification(fx.repo, '110', 'afk/task-110')), false);`

The gap: the tip has no note, so the restart path would rebuild the lane.

## `scripts/salvage.test.mjs`: `assert.equal(note.agent, null);`

No agent built the fix, so the note claims none.

## `scripts/salvage.test.mjs`: `assert.deepEqual(note.checks.map((check) => [check.command, check.code, Boolean(check.skipped)]),`

The builder's own checks ran, not defaultChecks (`false`), and the Rust
check was skipped because the lane changed no Rust.

## `scripts/salvage.test.mjs`: `` assert.equal(JSON.parse(git(fx.repo, 'notes', `--ref=${REF}`, 'show', fx.builder)).agent.model, 'builder-model'); ``

The builder's record is untouched on the builder's commit.

## `scripts/salvage.test.mjs`: `assert.deepEqual(deriveBlocked(dag, state), [{ id: '111', lifecycle: 'pending', blocker: null }]);`

What the relaunch does next turn: the dependent behind 110 unblocks.

## `scripts/salvage.test.mjs`: `const fx = fixture(t, { fix: null });`

An `integration_failed` lane whose worktree was pruned: no restart path
re-queues it, so salvage must mark it even though there is nothing to check.

## `scripts/salvage.test.mjs`: `assert.equal(existsSync(join(fx.repo, '.afk', 'runs', '110', 'salvage-verification.json')), false);`

A check run would have written its record here.

## `scripts/salvage.test.mjs`: `const fx = fixture(t, { fix: null });`

The edits would be left out of the merge, and the lane worktree is
force-removed after it, so they would be lost.

## `scripts/salvage.test.mjs`: `const result = await salvage(fx, { config: { defaultChecks: ['true'] } });`

`true` as defaultChecks: a silent fallback would pass and mark the lane ready.

## `scripts/salvage.test.mjs`: `const noDag = JSON.parse(before);`

A state file from before `state.dag` existed: 109 is still failed, but
there is no shape to read the edge from, so salvage does not refuse on it.

## `scripts/salvage.test.mjs`: `` const fx = fixture(t, { checks: [`${CHECK} && git commit -q --allow-empty -m sneaked-in`] }); ``

The check itself commits, standing in for anyone committing to the lane
during a check window that can run thirty minutes.

## `scripts/teardown.test.mjs`: `const pgrep = (tag) => String(spawnSync("pgrep", ["-f", tag], { encoding: "utf8" }).stdout ?? "");`

The pids whose command line carries `tag`. Run directly, not through `sh -c`:
that wrapper's own argv carries the tag, and while BSD pgrep (macOS) leaves out
its ancestors by default, procps pgrep (Linux) leaves out only itself, so a
wrapped call counted its own shell as a survivor.

## `scripts/teardown.test.mjs`: `const signalled = [];`

What this can honestly check is WHICH pids get signalled. The fate strings
it used to assert came out of its own `alive` stub and were true of
nothing; they are checked against real processes in the two tests below.

## `scripts/teardown.test.mjs`: `assert.deepEqual(fates.map((row) => row.fate), [`

A signal that raised is reported as one, and outranks any liveness probe:
a stop this never made must never read as one it did.

## `scripts/teardown.test.mjs`: `` const tag = `afk-teardown-stopped-${process.pid}`; ``

THE INVERSION, against a real process. A lane is this process's own child,
so killing it leaves a ZOMBIE until the event loop reaps it — and
`kill(pid, 0)` cannot tell a zombie from a runner, while `auto.mjs`'s
shutdown handler calls `process.exit` before the loop ever gets that turn.
Every lane the runner killed correctly was therefore reported "still
running after SIGTERM", which is the report that sends a human hunting for
processes that are already gone.

## `scripts/teardown.test.mjs`: `` const call = runAsync(`exec node -e 'setTimeout(()=>{},60000)' ${tag}`, { ``

`exec`, as the runner's own agent launch does (lib.mjs `launchPrefix`): the
recorded pid must BE the lane. bash execs a lone command implicitly; dash,
Linux's /bin/sh, forks it and leaves `sh` as the recorded pid.

## `scripts/teardown.test.mjs`: `` const tag = `afk-teardown-deaf-${process.pid}`; ``

The control on the test above: the settle must not turn every fate into
"stopped". This lane traps SIGTERM and carries on, which is the case the
string exists for and the one a human has to go and find by hand.

## `scripts/teardown.test.mjs`: `` const tag = `afk-teardown-order-${process.pid}`; ``

The leader is IN the group it leads. Signalling the group first could stop
it before the unguarded `process.kill(pid)` ran, and the ESRCH that raised
there meant the kill had WORKED — but `signalError` outranks the `alive()`
probe in `teardownRecordedLanes`, so a lane stopped correctly came back as
`signal failed: kill ESRCH`. That is the false report this function's own
comment forbids, in the opposite direction.

## `scripts/teardown.test.mjs`: `const worktree = mkdtempSync(join(tmpdir(), "afk-teardown-order-"));`

The lane runs in its worktree, which is the identity the group signal is
now gated on (#95): record it and spawn there so the gate reads the pid as
still ours and the group is signalled.

## `scripts/teardown.test.mjs`: `const signalled = [];`

Signal 0 excluded: that is `pidAlive`'s liveness probe, not a teardown.

## `scripts/teardown.test.mjs`: `test("tearing down a lane reaps the grandchildren it forked, not just its leader", async () => {`

A REAL lane, forked, so this fails against a bare `process.kill(pid)`. The
mock above cannot catch it: it asserts which pid was signalled, and the
defect is about which processes that signal reaches. quillnote had to find
these survivors afterwards by cwd with `lsof`, because nothing records them.

## `scripts/teardown.test.mjs`: `const worktree = mkdtempSync(join(tmpdir(), "afk-teardown-reap-"));`

The recorded worktree is the cwd the group signal is gated on (#95); run
the lane there so the gate reads the pid as still ours.

## `scripts/teardown.test.mjs`: `` const call = runAsync(`node -e 'setTimeout(()=>{},60000)' ${tag} & wait`, { ``

`& wait` makes sh fork rather than exec, so the node below is a distinct
pid in the lane's group — the shape of any project test runner or MCP server.

## `scripts/teardown.test.mjs`: `const survivors = () =>`

The lane's own `sh` carries the tag in its command line too, so subtract it:
this test is about the processes BELOW the pid teardown was handed.

## `scripts/teardown.test.mjs`: `` if (left.length) run(`pkill -9 -f ${tag} || true`); ``

Reap before asserting: a failure here must not leak a 60s node into the
rest of the suite, where it would poison the next test's pgrep.

## `scripts/teardown.test.mjs`: `test("a recorded pid recycled onto a stranger's group is not group-signalled (#95)", async () => {`

The wrong-process kill (#95). A recorded pid outlives the lane it named; run
hours after a crash it may be recycled onto an unrelated process. Before the
identity gate, `-pid` SIGTERM'd that stranger's whole process GROUP. Here the
"recycled" pid is a REAL detached group leader with a bystander grandchild, in
a cwd that is NOT the recorded worktree — so the gate must withhold the group
signal and the bystander must survive.

## `scripts/teardown.test.mjs`: `const strangerCwd = mkdtempSync(join(tmpdir(), "afk-teardown-stranger-"));`

The stranger runs somewhere the lane never did; the lane's recorded
worktree is a DIFFERENT directory the recycled pid has no connection to.

## `scripts/teardown.test.mjs`: `` const call = runAsync(`node -e 'setTimeout(()=>{},60000)' ${tag} & wait`, { ``

A detached group leader (`& wait` forks) with a grandchild in its group —
the shape a recycled pid landing on any real process group would have. Its
pgid equals its pid, so a pgid==pid identity check would wave it through;
only the cwd tells it apart from our lane.

## `scripts/teardown.test.mjs`: `teardownRecordedLanes({ activeWorkers: { "01": { taskId: "task-01", pid, worktree: recordedWorktree } } });`

The recorded lane points at this pid but names a worktree that is not the
stranger's cwd: the pid is no longer ours, so its group must be spared.

## `scripts/teardown.test.mjs`: `` run(`pkill -9 -f ${tag} || true`); ``

Reap everything before asserting so neither branch leaks a 60s node.

## `scripts/teardown.test.mjs`: `assert.equal(left.length, 1, "a recycled-pid group signal reached and killed a stranger's process group member");`

The group signal must have been WITHHELD, so the stranger's grandchild is
still running. On HEAD the ungated `-pid` killed it and this is empty.

## `scripts/teardown.test.mjs`: `const worktree = realpathSync(mkdtempSync(join(tmpdir(), "afk-teardown-hook-")));`

The simulator a lane's check booted does not know the builder is dead. The
hook is the only thing that reaches it on this path, so it has to run
after the kill, in the lane's own worktree, and it must not be able to
change the fate the kill earned.

## `scripts/teardown.test.mjs`: `` const call = runAsync(`exec node -e 'setTimeout(()=>{},60000)' ${tag}`, { ``

`exec`, as the runner's own agent launch does (lib.mjs `launchPrefix`): the
recorded pid must BE the lane. bash execs a lone command implicitly; dash,
Linux's /bin/sh, forks it and leaves `sh` as the recorded pid.

## `scripts/teardown.test.mjs`: `assert.deepEqual(fates[0].teardown.map((hook) => hook.status), [3]);`

A hook that exits non-zero is reported on the row and decides nothing.

## `scripts/merge-guards.test.mjs`: `import { test } from "node:test";`

The merge guardrails and delegated acceptance (#188).

No test here calls GitHub: `gh` is `fakeGh`, which throws on any command the
test did not script. `git` is real, against throwaway repositories with a
local bare `origin`, so `trial-merge` merges for real but never anywhere that
matters.

## `scripts/merge-guards.test.mjs`: `process.env.AFK_WORKTREE_ROOT ??= mkdtempSync(join(tmpdir(), "afk-guards-worktrees-"));`

Run on its own (`node --test scripts/merge-guards.test.mjs`), the runs below
would put lanes and role checkouts under the real ~/code/worktrees (#235 S6).
`afk selftest` sets both roots; this does the same when they are unset.

## `scripts/merge-guards.test.mjs`: `const encodePng = (width, height, pixel = () => [255, 255, 255, 255]) => {`

A PNG, filter 0, 8-bit RGBA. `pixel(x, y)` returns [r, g, b, a].

## `scripts/merge-guards.test.mjs`: `const makeRepo = ({ baseFiles = {}, headFiles = { "src/app.js": "export const app = 1;\n" }, mainAfter = null } = {}) => {`

A checkout on branch `feat` with a bare `origin` holding `main`. `baseFiles`
land on main, `headFiles` on feat, `mainAfter` on origin's main after feat
branched (the trial merge's other side).

## `scripts/merge-guards.test.mjs`: `const writeCloseout = (root, head, { mustFix = ["src/app.js returns the wrong value"], fixed = null, left = [], gate = "no_commit" } = {}) => {`

The review, the fixer's report and its gate, all at `head`.

## `scripts/merge-guards.test.mjs`: `const fakeGh = (script = []) => {`

A `gh` that answers only what the test scripted, and throws on anything else.

## `scripts/merge-guards.test.mjs`: `test("a missing fixer report, an unparseable one, no review, and no door globs each fail without throwing", () => {`

The four missing-input cases the ticket names: each fails the guardrail that
reads it, and none throws.

## `scripts/merge-guards.test.mjs`: `const all = evaluateMergeGuards({ root: fx.root, epicId: EPIC, state: {}, config: {}, gh: fakeGh() });`

And the whole evaluation, with every input missing, returns rather than
throws. `trial-merge` reads only git, which is present, so it may pass.

## `scripts/merge-guards.test.mjs`: `assert.equal(readFileSync(join(clash.root, "shared.txt"), "utf8"), "feature side\n");`

The checkout itself was never touched.

## `scripts/merge-guards.test.mjs`: `const noise = (moved) => encodePng(700, 700, (x, y) => {`

700×700 of noise deflates to about 2 MB; one pixel moves in the head.

## `scripts/merge-guards.test.mjs`: `const rgb = encodePng(2, 2, (x) => (x ? [10, 20, 30, 255] : [40, 50, 60, 255]));`

RGB (colour type 2) with a Paeth-filtered row, written by hand.

## `scripts/merge-guards.test.mjs`: `commit(fx.root, { "docs/progress.md": "# progress\n" }, "afk: update task status");`

A status commit does not stale the record.

## `scripts/merge-guards.test.mjs`: `writeWalkthrough(acceptRoot, fx.head);`

The head moved past more than status commits since the record.

## `scripts/merge-guards.test.mjs`: `writeWalkthrough(acceptRoot, git(fx.root, "rev-parse", "HEAD"), { steps: [] });`

A gate issue with no unticked checklist line fails, even with no steps.

## `scripts/merge-guards.test.mjs`: `const names = (delegation) => evaluateMergeGuards({ ...ctxFor(fx), delegation, gh: fakeGh() }).map((result) => result.name);`

Evaluated only when the delegation asks for it.

## `scripts/merge-guards.test.mjs`: `const fakeClaude = (() => {`

The wired half: runAuto against a real repository, every task pre-seeded so
no builder or merger runs. Same harness as epic-close.test.mjs.

## `scripts/merge-guards.test.mjs`: `try {`

`running` with no worker keeps the run from parking, so only the launch is under test.

## `scripts/merge-guards.test.mjs`: `await launch(root, { delegations: [{ id: GATE, condition: "CI green", evidence: null }], mergeGuards: oneWaits }, dag);`

The park: delegated, CI still running.

## `scripts/merge-guards.test.mjs`: `assert.equal(await launch(root, { accept: [GATE], acceptDelegated: true, mergeGuards: oneWaits }, dag), 1);`

Still waiting: refused, stays parked.

## `scripts/merge-guards.test.mjs`: `assert.equal(await launch(root, { accept: [GATE], acceptDelegated: true, mergeGuards: allPass() }, dag), 0);`

CI went green.

## `scripts/merge-guards.test.mjs`: `const afkCli = new URL("../afk.mjs", import.meta.url).pathname;`

---------------------------------------------------------------------------
The fates ledger (#228): a decided finding stays decided
---------------------------------------------------------------------------

## `scripts/merge-guards.test.mjs`: `const OWNER_SAID = "https://github.com/acme/app/pull/545#issuecomment-7";`

A fake `gh` that answers the one `gh api` call an owner fate makes: comment 7,
written by the owner, which the fate cites.

## `scripts/merge-guards.test.mjs`: `test("a #545-shaped history: a finding fated accepted and raised again does not block; an unfated must-fix still does", () => {`

#545: nine reviews raised 17 must-fix items, about six of them already
decided. Replayed here: The owner accepts one finding, the next review raises
it again beside a new one, and only the new one blocks `afk merge`.

## `scripts/merge-guards.test.mjs`: `writeCloseout(fx.root, fx.head, { mustFix: [ACCEPTED, COS], left: [ACCEPTED, COS] });`

Review 1, and the fix pass that left the accepted finding open.

## `scripts/merge-guards.test.mjs`: `assert.equal(afkIn(fx.root, "fate", EPIC, cosId, "--dropped", "--reason=cosmetic", "--by=cos").status, 0);`

A fate the chief of staff records is kept, but it is not the owner's call.

## `scripts/merge-guards.test.mjs`: `const head2 = commit(fx.root, { "src/app.js": "export const app = 2;\n" }, "later work");`

Review 2, at a later head: the accepted finding again, and a new one.

## `scripts/merge-guards.test.mjs`: `writeCloseout(fx.root, head2, { mustFix: [ACCEPTED], left: [ACCEPTED] });`

Review 3: only the accepted finding comes back. Nothing blocks.

## `scripts/merge-guards.test.mjs`: `` assert.match(cleared.evidence, new RegExp(`waived ${acceptedId} accepted by owner owner \\(${OWNER_SAID.replace(/[.?]/g, "\\$&")}\\)`)); ``

S3 (#235): every waiver is named, with who decided and where they said it.

## `scripts/merge-guards.test.mjs`: `writeCloseout(fx.root, head2, { mustFix: [COS], left: [COS] });`

A finding the chief of staff dropped still blocks: only the owner's fate counts.

## `scripts/merge-guards.test.mjs`: `writeCloseout(fx.root, head2, { mustFix: [ACCEPTED, "b", "c", "d", "e"] });`

The count guard skips owner-fated lines too: five raised, one accepted.

## `scripts/merge-guards.test.mjs`: `test("S3: an owner fate with no cited comment, appended by hand, does not unblock", () => {`

---------------------------------------------------------------------------
Fix pass (#235 review S3, S7)
---------------------------------------------------------------------------

## `scripts/merge-guards.test.mjs`: `const head2 = commit(fx.root, { "src/app.js": "export const app = 3;\n" }, "later work");`

The re-review `afk close --redo` runs after the pass: a new head, a new
review, and the fixer's report still answering the first review.

## `scripts/merge-guards.test.mjs`: `const stale = guard("must-fix-cleared", fx, { state: stateAt(head2) });`

Without the re-review mark, a stale fixer still answers nothing.

## `scripts/worker.test.mjs`: `import test from "node:test";`

scripts/worker.test.mjs — the builder's lane boundary, read off its own transcript.

docs/findings.md 3.15 measured a builder writing the main checkout and a
SIBLING lane with the `Write` tool: bypass removes the permission layer, and
the sandbox underneath it never governed `Write` at all. It governs `Bash` —
the same probe's shell redirect to the same two paths was refused.

So the two routes have two different answers, and `foreignWrites` covers the
one that is open. It reads the builder's own stream rather than diffing
worktrees, which matters for a reason that is easy to miss: lanes run in
parallel, so a before/after diff of a sibling lane attributes that lane's own
builder to this one. A detector with routine false positives is a detector
nobody reads.

## `scripts/worker.test.mjs`: `const raw = stream(`

Both of these are the measured escape, verbatim from the 3.15 transcript
shape: the Write succeeded, no error came back, and `permission_denials`
was empty — there is nothing else in the run that would say it happened.

## `scripts/worker.test.mjs`: `const raw = stream({ name: "Write", input: { file_path: "/wt/lane-2044/src/app.ts" } });`

`/wt/lane-204` and `/wt/lane-2044` differ only after the point a naive
`startsWith` stops looking, and lane ids are issue numbers, so this pair is
ordinary rather than contrived.

## `scripts/worker.test.mjs`: `assert.deepEqual(probe(stream({ name: "Write", input: { file_path: WORKTREE } })), []);`

And the worktree root itself is inside its own grant.

## `scripts/worker.test.mjs`: `const raw = stream(`

`Write` is what the live probe reached for, but nothing stops a builder
using `Edit`, `MultiEdit` or `NotebookEdit`, and they carry the path under
two different key names.

## `scripts/worker.test.mjs`: `{ name: "Read", input: { file_path: "/elsewhere/e.txt" } },`

Reading outside the lane is allowed and always has been: the credential
paths are denied separately (CREDENTIAL_DENY in roles.mjs). Flagging a
read here would make the detector fire on ordinary work.

## `scripts/worker.test.mjs`: `const raw = stream(`

Derived from `ROLES.implementer.permissions.sandbox.allowWrite`, not a
second hardcoded list — a role that widens its grant must not start
tripping this, or the two would drift and the detector would be wrong in
whichever direction nobody checked.

## `scripts/worker.test.mjs`: `{ name: "Write", input: { file_path: join(tmpdir(), "scratch.txt") } },`

$TMPDIR is per-session and outside every entry above, but Claude Code
grants it by default alongside the cwd (docs/findings.md 3.2), so a
builder using it is doing something ordinary.

## `scripts/worker.test.mjs`: `assert.deepEqual(probe(stream({ name: "Write", input: { file_path: "src/app.ts" } })), []);`

The agent's cwd IS the worktree, so `src/app.ts` is in-lane. Resolving it
against the runner's own process cwd would call ordinary work an escape,
which is the false positive that would get this detector switched off.

## `scripts/worker.test.mjs`: `assert.deepEqual(`

`..` climbing out is the interesting relative case and must still be seen.

## `scripts/worker.test.mjs`: `for (const raw of ["", "not json", '{"type":"assistant"}', '{"type":"assistant","message":{}}'])`

This runs on every builder, including one that died mid-sentence. A
detector that throws on a truncated transcript would turn a failed lane
into a crashed runner.

## `scripts/worker.test.mjs`: `assert.deepEqual(probe(stream({ name: "Write", input: {} })), []);`

A tool_use with no path at all is not a write anywhere.

## `scripts/worker.test.mjs`: `const raw = stream(`

An agent that retries a refused write would otherwise produce a list whose
length reads as severity.

## `scripts/worker.test.mjs`: `assert.deepEqual(laneGrant("/wt/lane-1", null), ["/wt/lane-1", tmpdir()]);`

A role with NO sandbox still gets the lane. Returning an empty grant would
read downstream as "nothing is foreign", which fails open on exactly the
least-capped role — the one where detection is all that is left.

## `scripts/worker.test.mjs`: `const raw = [`

Under bypass a Write outside the lane simply succeeds — that IS 3.15. So a
call that came back an error was stopped by something else, and treating it
as an escape would halt a whole epic because a cap did its job. That is the
false positive that gets a detector switched off.

## `scripts/worker.test.mjs`: `const flagged = [`

`is_error` alone is enough; not every runtime spells the reason out.

## `scripts/worker.test.mjs`: `const all = probe(stream({ name: "Write", input: { file_path: "/elsewhere/a.txt" } }));`

A transcript truncated by a killed agent has the tool_use and no
tool_result. Defaulting to "refused" there would let an escape downgrade
itself to an attempt by dying — the exact "nothing happened, call it a
pass" shape docs/findings.md keeps warning about.

## `scripts/worker.test.mjs`: `const reordered = laneGrant(WORKTREE, ["/tmp", "<cwd>"]);`

It used to be `grant[0]`, which was only the worktree because
`ROLES.implementer` happens to list CWD first. Reordering that array would
silently have made /tmp the lane: relative paths would resolve there and
every out-of-lane write under /tmp would stop being reported.

## `scripts/worker.test.mjs`: `assert.deepEqual(foreignWrites(stream({ name: "Write", input: { file_path: "src/app.ts" } }), WORKTREE, reordered), []);`

Relative paths still resolve against the lane...

## `scripts/worker.test.mjs`: `assert.deepEqual(`

...and the lane is still the lane.

## `scripts/worker.test.mjs`: `const wide = laneGrant(WORKTREE, ["<cwd>", "/wt"]);`

$TMPDIR is in the grant and a project may put its worktrees under it — this
runner kept them in `.afk/` until recently. A grant prefix that swallows a
sibling lane must lose to the explicit exclusions.

## `scripts/worker.test.mjs`: `assert.deepEqual(foreignWrites(stream({ name: "Write", input: { file_path: "src/app.ts" } }), WORKTREE, wide, ["/wt"]), []);`

And an exclusion that ENCLOSES this lane must lose to the lane, or a
worktree nested under the project root would report all its own work.

## `scripts/worker.test.mjs`: `const codexStream = (...events) => events.map((e) => JSON.stringify(e)).join("\n");`

---------------------------------------------------------------------------
The Codex backend, through the real runBuilder
---------------------------------------------------------------------------

Everything above reads a Claude transcript. Codex reports an edit as a
`file_change` item instead of a `tool_use` block, so the guard was dark on
that backend until it learned the second shape — a builder that wrote the
main checkout would have been reported as a clean lane.

The end-to-end tests below spawn a fake `codex` on PATH and drive the real
`runBuilder`. The fake is not a stub that always succeeds: it writes only
where `--cd` points it and records its own argv, so the invocation this
runner builds is asserted as a command line that actually ran rather than as
a string.

## `scripts/worker.test.mjs`: `const refused = probe(codexStream(fileChange(["/elsewhere/a.txt"], "failed")));`

Same rule as the Claude side: a call the sandbox refused is evidence the
cap worked, and halting an epic over it is the false positive that gets a
detector switched off. Codex carries the verdict on the item itself, so
there is no result event to correlate.

## `scripts/worker.test.mjs`: `for (const raw of [`

And a malformed item is no finding rather than a throw, like every other
shape this parser meets.

## `scripts/worker.test.mjs`: `` const FAKE_CODEX = `#!/usr/bin/env node ``

The fake `codex`. It honours `--cd` (writing anywhere else would be the very
escape these tests are about), records the argv it was invoked with so the
command line can be asserted as something that ran, and emits the Codex
event stream — `item.completed`/`file_change`, then `turn.completed`.

`AFK_FAKE_WRITE` is a path list, so the same fake serves the happy path and
the escape: the lane's own file, or a file in the main checkout.

## `scripts/worker.test.mjs`: `const codexLane = () => {`

A repo, a lane worktree for task 204, and a fake `codex` first on PATH.
`AFK_WORKTREE_ROOT` is pinned to a temp directory: lanes live outside the
project (worktree.mjs `worktreeRoot`), so a suite that does not pin it leaves
orphans under the operator's real ~/.afk-claude.

## `scripts/worker.test.mjs`: `mkdirSync(join(repo, ".claude"), { recursive: true });`

A TRACKED .claude/settings.json: the project owns this directory and a lane
must not be able to commit a change to it, least of all a deletion.

## `scripts/worker.test.mjs`: `process.env.AFK_BACKEND = "codex";`

Which executable the operator ran. `afk-codex` sets it; here the test does.

## `scripts/worker.test.mjs`: `agent: { command: "claude", model: "claude-opus-5", reasoningEffort: "low", timeoutMs: 20_000, runtime: "direct" },`

A real project's Claude-shaped agent block. Under Codex every Claude key in
it is dropped and the tiers in CODEX_ROLE_TIERS decide the model — asserted
on the command line below, not just in the resolver.

## `scripts/worker.test.mjs`: `const args = argv();`

The invocation, as it actually ran. `--cd` is the whole reason the file
landed in the lane at all: the fake writes relative to it and refuses
without it, so a call site that stopped passing the lane fails here.

## `scripts/worker.test.mjs`: `` assert.equal(args.includes("--add-dir"), false, `a builder was granted ${args.join(" ")}`); ``

The integrator's extra writable path is the integrator's alone.

## `scripts/worker.test.mjs`: `for (const flag of ["--settings", "--permission-mode", "--effort", "--dangerously-skip-permissions"])`

No Claude flag reached it, including the ones a config asked for.

## `scripts/worker.test.mjs`: `const evidence = { backend: "codex", model: "gpt-5.6-luna", reasoningEffort: "max" };`

Who built this, on what, at what effort — on both copies of the record,
including the note the restart path reads back off the task branch.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

A herdr lane writes no stream.jsonl, so the reset time only exists on the
agent result; without the fallback auto.mjs sees rateLimit: null. The
transcript watcher is Claude-only, so the lane runs on Claude.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore, git } = codexLane();`

The same guard the Claude path has, reached through the Codex event shape.
Without the `file_change` branch in `foreignWrites` this lane passes: the
file lands in the main checkout and nothing in the run says so.

## `scripts/worker.test.mjs`: `assert.equal(built.verification.agent.backend, "codex");`

And the evidence still names the backend, because a failed attempt is
exactly when a reader needs to know which provider produced it.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore, argv } = codexLane();`

The regression control. The Claude path is unchanged by any of the above,
and its evidence names its own backend rather than defaulting to the one
that happens to be running the suite.

## `scripts/worker.test.mjs`: `assert.deepEqual(built.verification.agent,`

The implementer role pins claude-opus-5-5 over the config's senior
`agent.model`; effort still inherits the config's `low`.

## `scripts/worker.test.mjs`: `process.env.AFK_BACKEND = "claude";`

The mixed scheduler is Claude-primary. The lane still has to reach Codex
when the task assignment says so, without changing AFK_BACKEND for the
checks or any other role.

## `scripts/worker.test.mjs`: `test("a fake mixed Herdr run launches the Codex-assigned task as a Codex agent in its lane and the other on Claude", async () => {`

#292 AC1. Routing comes from run state: task 204 is assigned to Codex and 205
to Claude, on a Claude-primary Herdr run. The Codex lane is launched as an
interactive Codex Herdr agent in ITS lane worktree, the Claude lane as a
Claude agent, and every non-builder role resolves to Claude.

## `scripts/worker.test.mjs`: `const { repo, git, base, lane, restore } = codexLane();`

The three guards that are provider-agnostic by design, exercised on the
provider that did not exist when they were written. A lane deleted the
project's tracked `.claude/settings.json` on every task of the first live
epic, and the merges hid it in the net diff; a builder that commits its own
work leaves the retry standing on the code that just failed.

## `scripts/worker.test.mjs`: `assert.equal(built.verification.builderCommitsRemoved.length, 1);`

The builder's own commit is gone, and the runner's is the only one on the
branch — with the restored file NOT in it.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

Precedence, on the Codex event stream. `rate_limited` routes through the
scheduler's retry, which resets the lane — that would wipe the evidence
while the file written elsewhere stayed exactly where it is.

## `scripts/worker.test.mjs`: `for (const [knob, quotaRejected] of [["429", undefined], ["quota", true]]) {`

#292 defect 3: a transient throttle is a rate limit, not exhaustion.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

Under herdr the broker writes one line per ruling to broker.jsonl in the
attempt's run directory (#53), WHILE the agent runs. Without this fold no
denial is visible after the run: the file sits in .afk/runs/ and nothing
reads it.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

builder-N is reused: a rate limit steps builderAttempt back, and an
infra/auth failure or `afk reset` zeroes it. The broker APPENDS, so a
leftover log would put a dead attempt's denials on this attempt's record.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

The agent call is try/finally with no catch, so a throw skips the write of
this attempt's record. Without clearing it up front, the dead attempt's
verification.json survives in builder-N and the wave digest counts its
broker denials as this attempt's.

## `scripts/worker.test.mjs`: `onPid: (p) => { pid = p; throw new Error("agent launch blew up"); },`

runAsync calls onSpawn inside its Promise executor, so this rejects
the agent run from inside runBuilder's try/finally.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

The quillnote v1 six-hour stall, reproduced small. `runAsync` has always
taken a timeout and both check call sites inherited its 0 default, which
arms no timer at all — so this lane held its worktree and its scheduler
slot until a human woke up. Drop `timeout:` from worker.mjs's check call
and this test stops finishing rather than going red.

## `scripts/worker.test.mjs`: `const [check] = built.verification.checks;`

Distinguishable in verification.json from a red check, on both copies of
the record: `timedOut` says which kind of failure, and 124 (what
`timeout(1)` reports) keeps it a failure to every reader that only asks
`code !== 0` — supervisor.mjs excludes a null code to skip a skipped check.

## `scripts/worker.test.mjs`: `assert.match(`

And in the failure reason the next attempt is shown.

## `scripts/worker.test.mjs`: `const { repo, base, lane, restore } = codexLane();`

The compatibility half. Every existing project's config predates the key,
and a resolver that read the absent value literally would pass 0 straight
back into `runAsync` and re-open the hang.

## `scripts/worker.test.mjs`: `assert.equal("timedOut" in built.verification.checks[0], false);`

A passing check carries no timeout bookkeeping — only a fired bound does.

## `scripts/worker.test.mjs`: `const XCODEBUILD = readFileSync(`

73KB of real `xcodebuild test` output, captured on 2026-09-05 from a
throwaway Swift package with one failing XCTAssertEqual. Its provenance is in
scripts/fixtures/README.md. The point of using it rather than a string
literal: nobody chose where in it the interesting line sits.

## `scripts/worker.test.mjs`: `assert.equal(XCODEBUILD.slice(0, 2_000).includes("error:"), false,`

Head-clipping was the wrong end for a build tool. The first 2,000
characters of this transcript are the command line, a destination warning
and compile progress; the verdict is in the last 1,500.

## `scripts/worker.test.mjs`: `const budget = 2_000;`

AGENTS.md failure mode 5: a merger died on a ~1.3M-token prompt. The
tail-bias moves which 2,000 characters are carried and must not move how
many. Asserted against the 73KB fixture and against a 5MB output, because
"it looked short enough" is how the budget gets lost.

## `scripts/worker.test.mjs`: `assert.ok(text.length < budget * 2,`

The block is the clipped output plus the four short framing lines and a
four-space indent per line; well under twice the budget either way.
