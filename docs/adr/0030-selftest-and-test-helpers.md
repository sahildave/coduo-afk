# 0030: Selftest regressions and test helpers

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/selftest.mjs`: `import { test } from "node:test";`

scripts/selftest.mjs — regression tests for the runner's own logic.
Run: afk selftest
These cover the parts where a silent bug corrupts a whole unattended run:
scope matching (wrongly reverts in-scope work) and status parsing (mangles
paths, so files are never staged). Each test names the failure it prevents.

### `scripts/selftest.mjs`: `process.env.AFK_WORKTREE_ROOT ??= mkdtempSync(`

Keep test lanes out of the real ~/.afk-claude — a selftest run must not leave
worktrees in the user's home directory. Set before any worktree is created.

### `scripts/selftest.mjs`: `process.env.AFK_REFLECTIONS_ROOT ??= mkdtempSync(`

Same reason, different directory: a reflection written during a self-test
would otherwise land in the runner's OWN docs/ under a project name that does
not exist, and get committed by whoever ran the tests before looking.

### `scripts/selftest.mjs`: `assert.ok(globToRegExp("app/theme/**").test("app/theme/x/y.ts"));`

Regression: sequential `**`→`.*` then `*`→`[^/]*` yields `.[^/]*`, which
stops `**` crossing `/`. Nested files then get reverted as out-of-scope.

### `scripts/selftest.mjs`: `assert.ok(pathAllowed("src/", ["src/**"]));`

Bare `git status --porcelain` collapses a wholly-untracked tree to `src/`.
auto.mjs passes -uall so it never should, and aborts if one appears anyway —
a collapsed `app/features/` matches a narrower `app/features/auth/**` not at
all, which silently drops a task's whole feature from its own commit. This
stays asserted because the directory form must not *widen* scope either.

### `scripts/selftest.mjs`: `assert.equal(ownScope("**"), "");`

Repo-wide, and the whole `["**"]` opt-out hangs off this one answer.

### `scripts/selftest.mjs`: `assert.equal(ownScope("tsconfig.*.json"), "");`

Globbed at the first segment: nothing narrower than the repo can be proven,
so it answers repo-wide and the scheduler leaves it unconstrained.

### `scripts/selftest.mjs`: `assert.ok(ownsOverlap("**", "Sources/A/x.swift"));`

Fails closed here on purpose: repo-wide DOES touch every file. Only the
scheduler reads repo-wide as "unconstrained", and it drops those claims
before they reach this function rather than asking it to guess.

### `scripts/selftest.mjs`: `const porcelain =`

Regression: trimming the whole blob before splitting eats the leading space
of ` M path`, so the first file becomes `gent-auto.log` and is dropped.

### `scripts/selftest.mjs`: `assert.ok(isProtectedPath("docs/progress.md"));`

`docs/progress.md` was a literal string in three separate lists, and a per
epic path is a different string: it falls out of all three silently (#122).
What each one costs when missed — the reason this test names them together:
  isBookkeeping  — the flush reads as an agent's out-of-scope edit.
  isProtectedPath — a lane may quietly rewrite the runner's status file.
  isStatusFlushPath — every closeout caveats verdicts nothing invalidated.

### `scripts/selftest.mjs`: `const nasty = buildAgentCommand(agentConfig({}), {`

Task ids are data from the DAG: they must not break out of the label.

### `scripts/selftest.mjs`: `test("a named run starts its agent under plain sh, not only under bash", () => {`

Every caller runs the command under `sh -c` (lib.mjs `run`/`runAsync`), and
/bin/sh is dash on most Linux machines: `exec -a` there is "-a: not found",
exit 127, and no agent ever starts. Run it the way the runner does.

### `scripts/selftest.mjs`: `test("the agent is the caller's 'claude', not one that sits beside the runner's node", () => {`

npm installs `claude` beside `node`. Prepending the runner's node directory
made every agent launch run THAT copy instead of the one the caller's PATH
names — a test's fake, or a newer native install that preflight had checked.

### `scripts/selftest.mjs`: `const AGENT_PATHS = {`

--- the two backends -------------------------------------------------------
One implementation, two executables: `afk` resolves Claude, `afk-codex`
resolves Codex. The executable is authoritative and reaches the shared
scripts in the environment, so everything below pins the seam between them —
each provider's flags, models and efforts must stay on their own side of it.

### `scripts/selftest.mjs`: `const CLAUDE_ONLY = [`

The Claude arguments a Codex command must never carry, and vice versa. Named
as data because the assertion is symmetric and a leak in either direction is
the same bug: a command line built for the provider that is not running it.

### `scripts/selftest.mjs`: `assert.throws(`

And a hand-assembled agent record naming one refuses at the builder, which
is the last gate before a provider's CLI is spawned.

### `scripts/selftest.mjs`: `assert.equal(resolveBackend(undefined), "claude");`

Absent means Claude — the auth probe and a few callers assemble a record by
hand, and they must keep working.

### `scripts/selftest.mjs`: `assert.match(command, /--cd "\$PWD"/);`

The working directory is always named. With no `cwd` in paths it is the
shell's own, which every caller already sets to the lane worktree.

### `scripts/selftest.mjs`: `assert.match(command, /< 'runs\/41\/prompt\.md' > 'runs\/41\/stream\.jsonl' 2>&1/);`

Prompt on stdin, JSONL to the path the runner reads back.

### `scripts/selftest.mjs`: `const expected = {`

Sol/medium reviews and merges; Luna/max writes. Table-driven and exhaustive
on purpose: a role added without a tier chosen for it would otherwise run
on whatever the defaults happened to be, which is a model choice made by
accident and paid for on every lane.

### `scripts/selftest.mjs`: `const command = buildAgentCommand(agent, AGENT_PATHS);`

Every one of them reaches a real command line with those values on it.

### `scripts/selftest.mjs`: `const sandboxes = {`

The filesystem boundary is the Claude profile's intent, re-rendered: a role
that may write its own worktree is a writer, a reviewer is read-only.
Exhaustive over the roles, for the reason the tier table above is: asserting
four of the seven let docs/permissions.md ship a `fixer` row saying
read-only while the code returned workspace-write, and the table is what
42.8 and 43.4 rest on. A role added without a mode named here fails.

### `scripts/selftest.mjs`: `for (const [name, mode] of Object.entries(sandboxes))`

The mode the table names is the mode that reaches the command line.

### `scripts/selftest.mjs`: `const config = {`

The real .afk-setup/config.yaml of every project on this runner: a Claude
model globally and Claude models per role. `afk-codex` must LOAD it — the
file is shared by both executables — and must ignore every one of those
values rather than passing `claude-fable-5` to the Codex CLI.

### `scripts/selftest.mjs`: `assert.equal(roleAgent(roleFor("implementer"), config, "codex").timeoutMs, 123_000);`

A backend-neutral key still comes from the config. Asserted on a role that
pins no timeout of its own — plan-reviewer pins 5 minutes deliberately.

### `scripts/selftest.mjs`: `const claude = roleAgent(roleFor("plan-reviewer"), config, "claude");`

And the Claude path is untouched by any of this.

### `scripts/selftest.mjs`: `assert.equal(`

A project that genuinely wants to move a role between tiers says so in the
Codex-specific key, which is the only one read here.

### `scripts/selftest.mjs`: `assert.throws(`

Fails CLOSED at load, like `maxBuilderRetries`: a Codex run whose model or
effort was silently dropped is a whole epic on the wrong tier, discovered
by its bill.

### `scripts/selftest.mjs`: `assert.throws(`

And a record that reached the builder with a bad value still refuses there:
several roles assemble their agent by spreading over `roleAgent`'s result.

### `scripts/selftest.mjs`: `const required = ["prompt", "model", "permissions", "phases", "pane", "timeoutMs"];`

The point of roles-as-data: `plan-reviewer`, `verifier` and `supervisor`
must be addable as an entry here, not as a branch in worker/integrate.

### `scripts/selftest.mjs`: `for (const name of ["implementer", "integrator"]) assert.ok(name in ROLES, name);`

The two roles that predate the epic spec layer are still here and still
records. This is deliberately not an exhaustive key list: roles added since
(Lane H's `verifier`, and `plan-reviewer`/`supervisor` when they land) are
entries alongside them, which is exactly the property under test.

### `scripts/selftest.mjs`: `const config = { agent: { model: "claude-sonnet-5", timeoutMs: 123_000 } };`

`null` model/timeoutMs mean "whatever .afk-setup/config.yaml says".
`integrator` keeps inheriting the project's `agent.model`; `implementer`
and `reflector` pin their own tier below the senior default, so they do
NOT inherit it. Both are still beaten by a per-role `roles:` override —
tested separately below.

### `scripts/selftest.mjs`: `assert.equal(roleFor("implementer").model, "claude-opus-5-6");`

The pinned build/report roles keep their tier over the project default,
but a per-role override still wins.

### `scripts/selftest.mjs`: `assert.equal(roleFor("reflector").reasoningEffort, "high");`

The reflector pins high effort from its record; roleAgent must read it.

### `scripts/selftest.mjs`: `assert.equal(`

A per-role effort override still beats the record's pin.

### `scripts/selftest.mjs`: `const role = roleFor("implementer");`

Not a flag on buildAgentCommand — that builder is shared by every role.
The cap is data on the role, rendered into the worktree's settings file.

### `scripts/selftest.mjs`: `assert.equal(preflightSettings(roleFor("integrator"), "/repo").sandbox, undefined);`

A read-only role sets `sandbox: null` and gets no sandbox block at all.

### `scripts/selftest.mjs`: `const guardHook = (settings) => settings.hooks?.PreToolUse`

The guard hook a rendered `--settings` payload carries, or undefined.

### `scripts/selftest.mjs`: `const root = "/Users/someone/code/proj";`

Bypass mode removes the layer that refused an out-of-directory `Write`, and
the sandbox never covered `Write` (docs/permissions.md gotcha 6). Two lanes
wrote their project's main checkout through it (docs/failure-modes.md F3.15).
The root is not the runner's cwd: `afk epic --worktree` runs elsewhere.

### `scripts/selftest.mjs`: `JSON.parse(settingsArg(role, null, undefined, root)),`

`--runtime=direct` writes no preflight, so the invocation carries it.

### `scripts/selftest.mjs`: `JSON.parse(roleAgent(role, {}, "claude", root).settings),`

What `runBuilder` hands the agent, with the run's own root.

### `scripts/selftest.mjs`: `assert.equal(guardHook(JSON.parse(settingsArg(roleFor("integrator"), null, undefined, root))), undefined);`

The integrator merges in the project root: no guard.

### `scripts/selftest.mjs`: `const root = "/Users/someone/code/proj";`

Claude Code merges `Edit(...)` denies into the sandbox's `denyWrite` and
`Read(...)` denies into `denyRead`. A project-root Edit deny refused
sandboxed git the shared `<root>/.git` (`index.lock: Operation not
permitted`); a `~/.infisical` Read deny broke offline `infisical run`.

### `scripts/selftest.mjs`: `mkdirSync(join(base, "proj-lanes", "204"), { recursive: true });`

A sibling whose name starts with the root's: a prefix test without a `/`
boundary would take it for the checkout.

### `scripts/selftest.mjs`: `process.env.AFK_WORKTREE_ROOT = join(proj, ".lanes");`

Lanes INSIDE the project: the case the old Edit deny had to be dropped for.

### `scripts/selftest.mjs`: `const sibling = taskWorktree(proj, "2045");`

A sibling lane whose id has this lane's id as a prefix, and a symlink
from inside this lane into it.

### `scripts/selftest.mjs`: `const decide = (tool_name, tool_input, cwd = lane) => {`

`cwd` is where the agent is now: it moves with every `cd`, and the hook
process starts there too.

### `scripts/selftest.mjs`: `assert.equal(decide("Write", { file_path: join(sibling, "src", "x.rs") }), "deny", "a sibling lane");`

Another lane under the lanes dir is not this lane's to write (live check:
the implementer's Write reached `probe-implementer-sibling`).

### `scripts/selftest.mjs`: `assert.equal(decide("Edit", { file_path: join(lane, "src", "a.rs") }, join(lane, "src")), "allow", "own lane from a subdirectory");`

The own lane is fixed at render time, so a `cd` does not move it.

### `scripts/selftest.mjs`: `const root = "/Users/someone/code/proj";`

It runs at the project root, where `.claude/` is the project's, so it gets
no preflight file: `settingsArg` is the only path its profile has.

### `scripts/selftest.mjs`: `for (const name of ["implementer", "integrator", "verifier"]) {`

fixer and reflector are left out: they never receive `preflightSettings`.

### `scripts/selftest.mjs`: `for (const role of Object.values(ROLES)) {`

The skill can start sibling agents in other panes, which would break
"one ticket, one agent, one sealed worktree" — and nothing filesystem
scoped would notice (docs/notifications-and-agent-scope.md section 2).
Both forms are needed: bare, and with arguments.

The `supervisor` is the documented exception and is asserted separately
below: docs/notifications-and-agent-scope.md's roles table gives it `yes`,
because reading panes is how it answers "what is 207 doing". It has no lane
to escape from, and the escape the deny closes for lane roles — starting a
sibling agent — is closed for it by `Bash(herdr agent:*)` instead.

### `scripts/selftest.mjs`: `const carried = JSON.parse(settingsArg(role)).permissions.deny;`

A role may run where `.claude/` belongs to the project rather than to a
worktree the runner made, so the deny must also travel with the
invocation. What each role carries there differs — the read-only roles
add their whole sandbox — so assert the invariant, not the exact payload.

### `scripts/selftest.mjs`: `const role = roleFor("supervisor");`

The one `yes` in docs/notifications-and-agent-scope.md's roles table. This
is asserted rather than left implicit so a later sweep that denies the skill
everywhere for symmetry fails here instead of silently blinding the one role
whose job is to look at panes.

### `scripts/selftest.mjs`: `for (const rule of [`

Reading a pane, yes. Starting an agent in one, closing a workspace, or
running the `afk` commands it proposes — no; the runner does those.

### `scripts/selftest.mjs`: `assert.equal(normalizeId(204), "204");`

Issue numbers arrive as `204` in a list and `"204"` as an object key, and
`.afk/state.json` keys, the integration queue and activeWorkers are all
object keys. One `204 !== "204"` strands a task: the scheduler finds no
state entry, seeds a second one, and the lane never reaches integration.

### `scripts/selftest.mjs`: `JSON.stringify({ type: "assistant", message: { content: [], usage: {} } }),`

A tool still awaiting its result is what the dashboard shows as active.

### `scripts/selftest.mjs`: `const stream = JSON.stringify({`

This is what the dashboard shows while a long check is still running.

### `scripts/selftest.mjs`: `const stream = [`

auto.mjs waits on this instead of blind-polling every 5 minutes.

### `scripts/selftest.mjs`: `const line = format("025", {`

Observed live: `five_hour NaN% used` in the dashboard, because
rate_limit_info carried status + resetsAt but no utilization.

### `scripts/selftest.mjs`: `const s = parseStream(`

A limit rejection can print plain text alongside the JSON events.

### `scripts/selftest.mjs`: `const withCommits = discardAttempt("abc123", ["deadbeef", "cafef00d"]);`

The expensive half of the self-commit fix. `git checkout -- .` leaves the
agent's commit on the branch, so the retry starts from the code that just
failed — and on a limit rejection the plan would carry a broken commit
forward for every later task.

### `scripts/selftest.mjs`: `assert.equal(discardAttempt("abc123", []), "git checkout -- .");`

The common case must stay cheap: no commit, no history rewrite.

### `scripts/selftest.mjs`: `assert.ok(!shouldSkipRustChecks([]));`

A skip must follow from positive evidence that no Rust moved. Anything else
— no diff, a git failure, a bad value — pays for the gates.

### `scripts/selftest.mjs`: `const skippedEntry = {`

`code: 0` would claim clippy passed when it never ran; `code: null` alone
would make every `code !== 0` reader call it a failure. Hence checkFailed().

### `scripts/selftest.mjs`: `const task = (id, dependsOn = [], extra = {}) => ({`

A DAG task carries id, title, dependsOn and scope — and deliberately NO
status: `.afk/state.json` owns lifecycle on its own.

### `scripts/selftest.mjs`: `const lane = taskWorktree("/Users/x/code/my-app", "204");`

Regression: worktrees under `.afk/worktrees/` are full copies of the repo,
so `eslint .` walked into a lane, found a bundled vendor file, and failed an
integration whose merge was perfect. Being gitignored does not help — these
tools do not read .gitignore.

### `scripts/selftest.mjs`: `assert.match(lane, /Users-x-code-my-app\/204\/my-app$/);`

`<id>/<repo>`: the lane sits in a private parent of its own, so a build
path written `../something` cannot be shared with a sibling lane.

### `scripts/selftest.mjs`: `assert.notEqual(lane, taskWorktree("/Users/x/other/my-app", "204"));`

Two checkouts of the same repo must never share a lane.

### `scripts/selftest.mjs`: `const repo = mkdtempSync(join(tmpdir(), "afk-role-cwd-"));`

docs/findings.md 3.2: `sandbox.allowWrite` only widens, so it cannot take
back Claude Code's default grant of the agent's own working directory. The
verifier ran at the project root and wrote the branch it was gating with a
shell redirect. The cap is therefore WHERE it runs, not what it is denied.

### `scripts/selftest.mjs`: `assert.equal(git(checkout, "branch", "--show-current").stdout.trim(), "");`

Detached: the review copy must not hold a ref anything else could move.

### `scripts/selftest.mjs`: `const listed = parseWorktrees(git(repo, "worktree", "list", "--porcelain").stdout, repo);`

A lane listing must not grow a review copy — it is not a task, and the
dashboard would show a running closeout as a leftover worktree.

### `scripts/selftest.mjs`: `const scratch = createRoleCwd({ root: repo, key: "supervise-lane_failed-4" });`

The supervisor's variant: no ref, just somewhere to be.

### `scripts/selftest.mjs`: `assert.deepEqual(pruneRoleCwds(repo), ["role-cwd-supervise-lane_failed-4"]);`

A run killed mid-review leaves its cwd behind, and these are keyed per
event, so nothing would ever reuse and clean it. A task worktree is kept on
restart because it may hold unverified work; this one never does.

### `scripts/selftest.mjs`: `test("repo-wide scope stays repo-wide, so an existing epic still fills every lane", () => {`

--- owns as a scheduling constraint (docs/wave-mode.md §6) ----------------

### `scripts/selftest.mjs`: `const tasks = ["1", "2", "3", "4", "5"].map((id) =>`

THE regression test for this feature. `epicToDag` hardcodes
`allowedPaths: ["**"]` for every task on the GitHub path (epic.mjs:127),
and `**` overlaps everything — so an owns filter WITHOUT the opt-out
serializes every epic that has ever run to a single lane, silently. Delete
the `repoWideScope` branch from `nextBuilderTasks` and this asserts
`["1"]`, not five.

### `scripts/selftest.mjs`: `const withLane = runtime(tasks, { activeWorkers: { 1: {} } });`

The same rule seen from a running lane: `1` holding `["**"]` must not be
read as owning the repo and blocking its siblings.

### `scripts/selftest.mjs`: `assert.equal(repoWideScope(task("7")), true);`

Absent and empty are repo-wide too — `normalizeDag` defaults `allowedPaths`
to `['**']`, and a raw `--dag=` may omit it entirely.

### `scripts/selftest.mjs`: `assert.equal(state.tasks["205"].lifecycle, "pending");`

Deferred, not failed, not marked, not retried: the filter is pure and
writes nothing, so the next tick reconsiders 205 from an untouched state.

### `scripts/selftest.mjs`: `delete state.activeWorkers["204"];`

The lane finishes. Nothing else had to happen for 205 to become startable —
no reset, no retry clock, no state edit by the filter.

### `scripts/selftest.mjs`: `const tasks = [`

`Sources/A/` and `Sources/B/` do not overlap, and neither do
`Sources/Feature` and `Sources/FeatureFlags` — a per-character prefix test
would serialize both pairs for no reason.

### `scripts/selftest.mjs`: `assert.deepEqual(`

Skipping 205 must not let the batch reach past the cap to backfill.

### `scripts/selftest.mjs`: `const tasks = ["204", "205", "206"].map((id) =>`

The deadlock this feature could have introduced: a filter that defers
everything with no lane running leaves the scheduler drained, and
`schedulerDone` would close the epic with work still pending. With no
active lane there is nothing claimed, so the first runnable task always
wins its scope however much its siblings overlap it.

### `scripts/selftest.mjs`: `assert.equal(schedulerDone(dagOf(tasks), state), false);`

And the run is not done, so the deferred pair is still reachable.

### `scripts/selftest.mjs`: `const tasks = [`

Without this the operator watching a run sees an idle lane and no reason.
`nextBuilderTasks` stays pure and silent; the batch carries the fact, and
`auto.mjs` is the only thing that prints.

### `scripts/selftest.mjs`: `const fresh = runtime(tasks);`

The batch's own picks claim scope too, and a task deferred by an earlier
pick must name that pick, not the running lane.

### `scripts/selftest.mjs`: `assert.deepEqual(`

An explicitly named task bypasses the filter, so it is never deferred and
never announced.

### `scripts/selftest.mjs`: `const deferral = {`

The tick loop runs constantly. A line per tick is a log nobody reads, which
is the same as not logging it at all.

### `scripts/selftest.mjs`: `let memo = first.announced;`

Ten more ticks with nothing changed: silence.

### `scripts/selftest.mjs`: `const moved = deferralAnnouncements(`

Losing to a DIFFERENT lane is a different fact, and says so.

### `scripts/selftest.mjs`: `const cleared = deferralAnnouncements([], moved.announced);`

The deferral clears — 205 started, or the lane freed. The memo forgets it,
so if it is deferred again later that is news and is announced again.

### `scripts/selftest.mjs`: `const pair = [deferral, { ...deferral, id: "207" }];`

Two lanes deferred at once are two lines, and each is debounced on its own.

### `scripts/selftest.mjs`: `assert.equal(shouldRetryBuilder(1, 1), true, "budget 1: the first failure retries");`

`agent.maxBuilderRetries` is retries AFTER the first attempt, and
`builderAttempt` counts attempts already made. The boundary is the whole
point: an off-by-one here either burns a lane's budget silently or retries
a doomed ticket forever, and it lived inside `runAuto`'s closure where
nothing could reach it.

### `scripts/selftest.mjs`: `assert.equal(agentConfig({}).maxBuilderRetries, 1);`

The default the runner ships, so a change to it fails here loudly.

### `scripts/selftest.mjs`: `const tasks = [`

`--task=` already bypasses `humanGated`: the operator is present and named
one task. Silently starting nothing would read as the runner being broken.

### `scripts/selftest.mjs`: `assert.equal(depthsOf([{ id: "70", dependsOn: ["999"] }]).get("70"), 0);`

A dependency on a task outside this epic's block is not a column.

### `scripts/selftest.mjs`: `const cyclic = depthsOf([`

`epic-spec.mjs` refuses a cyclic epic, so this is only about the malformed
state file: the guarantee is that it TERMINATES with finite columns, not
that the drawing means anything. A 5s poll that recursed would hang the page.

### `scripts/selftest.mjs`: `assert.deepEqual(merged.progress, { total: 3, passed: 1 });`

`passed` is finished tasks and nothing else: a busy lane is not a finished
one, and CONTEXT.md reserves "done" for a runtime hint.

### `scripts/selftest.mjs`: `assert.doesNotMatch(html, /dag-epic/);`

The epic is named once, in the header — never again as a node in its own
graph.

### `scripts/selftest.mjs`: `assert.doesNotMatch(html, />AFK Runner</);`

The header names the run. `AFK Runner` on every page of every project is
the string this replaced, and nothing should put it back.

### `scripts/selftest.mjs`: `const dag = dagOf([task("204")]);`

The dead-run-looks-live bug, one field further in: the badge said stale
while the meta line printed the last tool call of a process that is gone.

### `scripts/selftest.mjs`: `const dag = dagOf([task("204"), task("205"), task("206")]);`

`renderCloseout` marks `no-op` ✅ beside passed (scripts/auto.mjs), so an
epic whose supervisor rules one task a no-op must still read as complete.

### `scripts/selftest.mjs`: `assert.equal(merged.tasks[2].stage, 2);`

A task waiting on a person is past review, not queued behind the scheduler.

### `scripts/selftest.mjs`: `assert.match(html, /Waiting for you/);`

The gate has a phase of its own and leads the list; the stage mapping
above is the part with teeth, this is the part that cannot be unit-run.

### `scripts/selftest.mjs`: `const dag = dagOf([task("204"), task("205"), task("206")]);`

Regression: after the orchestrator died the dashboard kept claiming "8
worktree(s) running" alongside "0 builder(s)" — a dead run that looked live.

### `scripts/selftest.mjs`: `const ORCHESTRATOR_SPAWN_TIMEOUT_MS = 60_000;`

A real orchestrator start costs 6-10s: node startup, git plumbing, the
dashboard spawn, and `waitForHealth`'s poll. The three tests below spawned it
with a 10s cap, so they failed roughly one run in three on an idle machine and
worse under load — and the failure was `status: null` on a killed process,
which reads as a hang in the runner rather than a tight clock in the test.
This was flaky before any of the six-epic fixes landed; three separate agents
each blamed the others' in-flight edits for it. A test whose verdict depends
on machine load is the same false signal as a check that never runs.

### `scripts/selftest.mjs`: `writeFileSync(join(repo, "dag.json"), JSON.stringify({ tasks: [] }));`

The DAG is an input, not project state: it never enters the repo.

### `scripts/selftest.mjs`: `const repo = mkdtempSync(join(tmpdir(), "afk-base-branch-"));`

Regression: five `afk.mjs run` calls against a feature-branch checkout
exited instantly with the refusal visible only in a background log. The
guard now names the fix, and --base=<branch> makes the checked-out branch
the integration target instead of refusing.

### `scripts/selftest.mjs`: `const repo = mkdtempSync(join(tmpdir(), "afk-rollback-untracked-"));`

Regression: `git clean -fdq -e .afk` destroyed every untracked file in the
repo on a failed integration. Two real task specs were deleted twice, with
nothing in the log to say so.

### `scripts/selftest.mjs`: `const repo = mkdtempSync(join(tmpdir(), "afk-rollback-blind-"));`

A caller that cannot say what pre-existed must not guess. Recovery paths
pass no snapshot, so they take the conservative option.

### `scripts/selftest.mjs`: `const repo = mkdtempSync(join(tmpdir(), "afk-bootstrap-"));`

`git worktree add` copies tracked files only. A project whose build needs
installed dependencies or a gitignored credential file gets a lane that
cannot compile, and the error never names the missing file.

### `scripts/selftest.mjs`: `const reused = createTaskWorktree({ root: repo, id: "204", baseSha: base, setup });`

Idempotent: reuse and reset both re-apply without throwing on what is there.

### `scripts/selftest.mjs`: `const dag = dagOf([task("204"), task("205"), task("206"), task("207")]);`

Regression: `.afk/state.json` is the scheduler's source of truth, so a task
the state file had never heard of read as pending and got a full builder
launched at already-merged work — twice, on a real run. Seeding is what
stops that; with no status on a DAG task there is nothing left to adopt,
so a missing entry now genuinely means "never run".

### `scripts/selftest.mjs`: `const dag = dagOf([task("204")]);`

State is the sole owner of lifecycle, so reconciliation may only add.
In-flight work is the case that used to be at risk: a second opinion that
outranked `running` would have relaunched a live lane.

### `scripts/selftest.mjs`: `const dag = {`

docs/progress.md is the human-readable projection of a run. The DAG carries
no status, so a task with no state entry must render as pending rather than
as `undefined`.

### `scripts/selftest.mjs`: `const epicA = {`

`renderProgress` renders ONE epic, and the status flush used to
`atomicWrite` that over the whole file. Every epic therefore deleted every
earlier epic's table: epic #93 dropped ~146 lines of its predecessors and
its reflection predicted the recurrence in writing. The file is the
project's, not the run's.

### `scripts/selftest.mjs`: `const again = mergeProgress(second, epicB, { tasks: { 169: { lifecycle: "passed" } } });`

The same epic flushing again replaces its own section in place rather than
appending a second copy — a run flushes on every task verdict.

### `scripts/selftest.mjs`: `const dag = { tasks: [task("204")] };`

The `--dag=` seam carries no epic id, so there is no marker to key a
section on. Overwriting is the honest fallback: inventing an id would put
two different runs' tables under one heading.

### `scripts/selftest.mjs`: `const dag = { epic: { id: "203", title: "Stripe subscriptions" }, tasks: [task("204")] };`

The first cut of this searched forward for the NEXT epic's marker and, when
there wasn't one, took the rest of the file as the section. So the last
section on the page swallowed everything after it — which is the very bug
this function exists to fix, reintroduced at the tail. A section needs an
end, not a guess about where the next one starts.

### `scripts/selftest.mjs`: `const two = mergeProgress(withNotes, { epic: { id: "391" }, tasks: [task("169")] }, {});`

The same, with the human's note wedged BETWEEN two epics' sections.

### `scripts/selftest.mjs`: `const existing = "# Progress — an epic from before markers\n\n| ID | Task |\n| --- | --- |\n| 1 | old |\n";`

Real projects have an unmarked docs/progress.md written by every epic
before this existed. The first marked flush must sit below it.

### `scripts/selftest.mjs`: `const config = { requiredEnv: ["INFISICAL_TOKEN"] };`

Regression: an expired `claude` login made every builder exit non-zero in
under two seconds; the breaker read that as bad tickets and halted after
marking good work failed. Preflight now fails closed, to STDOUT, before the
first builder is spawned.

### `scripts/selftest.mjs`: `assert.equal(preflightLine("not authenticated", "claude"), "not authenticated — run 'claude auth login'");`

The failure this exists for: `afk-codex` refusing on a dead login and
telling the operator to run `claude auth login` — a CLI the run never
touched. The probe itself is the shared one; only the remedy differs.

### `scripts/selftest.mjs`: `assert.deepEqual(authCommands("codex").loginArgs, ["login"]);`

`codex auth login` is not a command. The verb shapes differ and are held
apart on the record, not assembled from the CLI name.

### `scripts/selftest.mjs`: `assert.equal(preflightLine("missing env INFISICAL_TOKEN", "codex"), "missing env INFISICAL_TOKEN");`

A missing secret is not an auth failure and gets no login attached.

### `scripts/selftest.mjs`: `const refusal = herdrRefusal({ backend: "codex", runtime: "herdr" });`

The herdr runtime types into a pane and reads the lane's report out of that
pane's scrollback. `codex exec --json` is a non-interactive pipe with
neither, so every lane would produce no report — minutes later, silently.
Refused instead, before the plan review (scripts/epic.mjs) and again before
the first lane (`runAuto`).

### `scripts/selftest.mjs`: `assert.match(`

Config-borne, not just flag-borne: `agent.runtime: herdr` in a committed
.afk-setup/config.yaml is the same run and must refuse the same way.

### `scripts/selftest.mjs`: `assert.equal(herdrRefusal({ backend: "codex", runtime: "direct", config: { agent: { runtime: "herdr" } } }), null);`

A flag beats the config, in both directions.

### `scripts/selftest.mjs`: `assert.equal(herdrRefusal({ backend: "claude", runtime: "herdr" }), null);`

Narrow on both axes. Claude keeps herdr; Codex keeps direct and the default.

### `scripts/selftest.mjs`: `assert.ok(`

Two unrelated tasks, both dead in well under two seconds: the environment,
not the tickets. The breaker reports this instead of blaming the tickets.

### `scripts/selftest.mjs`: `assert.ok(`

One task failing twice is a retry of the same ticket, not a wave.

### `scripts/selftest.mjs`: `assert.ok(`

A failure that took real work first is a ticket, not infra.

### `scripts/selftest.mjs`: `assert.ok(!looksLikeInfra([{ taskId: "204", durationMs: 100 }]));`

A single failure is not yet a pattern.

### `scripts/selftest.mjs`: `assert.ok(`

Slow, but nothing was spent: the same fault, and the breaker has to halt
under the infra label rather than "N tasks failed in a row".

### `scripts/selftest.mjs`: `assert.ok(`

One of each is still not uniform, so it stays a ticket problem.

### `scripts/selftest.mjs`: `assert.ok(neverReachedApi({ tokens: { input: 0, output: 0, cacheRead: 0 }, durationMs: 114_456 }));`

The slow half of the same problem. `looksLikeInfra` needs a cluster of
sub-second failures; these two lanes took 114 seconds each and were a
quarter-second apart, which is a fixed runtime deadline. Both were recorded
`blocked` — the ticket taking the blame for the harness — and both passed on
a clean retry.

### `scripts/selftest.mjs`: `assert.ok(!neverReachedApi({ tokens: { input: 1200, output: 0, cacheRead: 0 }, durationMs: 114_456 }));`

Real work happened, so a blocked lane means what it says.

### `scripts/selftest.mjs`: `assert.ok(!neverReachedApi({ durationMs: 90 }));`

Absent is NOT zero: only the herdr runtime reports tokens, and reading a
direct lane's silence as infra would relabel every honest refusal.

### `scripts/selftest.mjs`: `assert.ok(!neverReachedApi({ tokens: {}, durationMs: 114_711 }));`

And an empty bag is absent, not zero — a runtime that reported no counters
is silent, not proof that nothing was spent.

### `scripts/selftest.mjs`: `assert.ok(`

Epic 50 on gitproj-demo, lanes 45/46: zero tokens but a file landed on disk.
That is a metering gap, not an infra death — the file is proof the API was
reached, whatever the counters say.

### `scripts/selftest.mjs`: `assert.ok(`

Zero tokens AND no produced files is still the genuine infra death.

### `scripts/selftest.mjs`: `assert.ok(`

producedFiles absent falls through to the token logic unchanged.

### `scripts/selftest.mjs`: `writeFileSync(join(repo, ".claude", "settings.json"), '{"project":"settings"}\n');`

A TRACKED .claude/settings.json, because that is the shape that broke: the
project owns this directory and a lane must not be able to commit a change
to it — least of all a deletion.

### `scripts/selftest.mjs`: `const taskSpec = {`

A DAG task: issue-number id, specification text in `body`, no status.

### `scripts/selftest.mjs`: `runtime: "direct",`

Pinned, not defaulted. This test drives runBuilder against a fake
`claude` on PATH; under the herdr runtime it instead opens a REAL
herdr workspace named after its temp dir, and never closes it. That
is how 166 `afk-happy-*` spaces and 1.7GB of /tmp accumulated in the
operator's sidebar before anyone noticed.

### `scripts/selftest.mjs`: `priorAttempts: "Attempt 1 failed.\n  First failing check: test -f source.txt",`

Supplied rather than read off disk — `auto.mjs` owns the read, because
only the scheduler knows which attempt is starting. What is under test
here is the last link of that chain: a value handed to `runBuilder`
reaching the file the agent is actually given, which is exactly what
the ledger assertion below covers for its own channel.

### `scripts/selftest.mjs`: `assert.match(`

The ledger's read path, end to end: a finding tagged for this task has to
reach the file the agent is actually handed, not just the renderer.

### `scripts/selftest.mjs`: `assert.equal(`

The project's own .claude/ survives the lane, and the deletion is neither
committed nor counted as task output. Every lane of the first live epic
committed exactly this deletion; the merges hid it in the net diff.

### `scripts/selftest.mjs`: `const bystander = join(repo, "planning", "tasks", "scratch.md");`

Regression: an unrelated untracked file failed an integration whose merge
was correct and whose checks would have passed — and the rollback that
followed deleted the file. Both must now be non-events.

### `scripts/selftest.mjs`: `const repo = mkdtempSync(join(tmpdir(), "afk-escape-"));`

docs/findings.md 3.15, end to end through the real runBuilder. Measured
live: under bypass the `Write` tool reaches the main checkout and a SIBLING
lane, with no error and no recorded denial — so the runner has to see the
crossing itself or it is invisible until it surfaces as a merge conflict.

### `scripts/selftest.mjs`: `const sibling = createTaskWorktree({ root: repo, id: "302", baseSha: base });`

A real second lane, because that is the target the live probe reached and
the one that would surface as an inexplicable conflict rather than as
anything resembling a permissions event.

### `scripts/selftest.mjs`: `writeFileSync(`

The fake does its real work in-lane AND writes the sibling, reporting the
sibling write as a `Write` tool_use exactly as a live transcript carries
it. Both halves matter: a lane that only misbehaved would be caught by any
check, and this must be caught even though the ticket's own work is fine.

### `scripts/selftest.mjs`: `checks: ["test -f source.txt"],`

The checks PASS. An escape must fail the lane on its own, or it is
only caught when the ticket was going to fail anyway.

### `scripts/selftest.mjs`: `assert.deepEqual(`

Reported canonically — `git worktree list` speaks `/private/var` while
the runner's own lane path is the `/var` symlink, and the detector
resolves both so the comparison cannot silently miss.

### `scripts/selftest.mjs`: `assert.ok(built.verification.producedFiles.includes("source.txt"));`

The in-lane write is ordinary work and must not be reported as an escape.

### `scripts/selftest.mjs`: `assert.equal(git(lane.worktree, "rev-parse", "HEAD").stdout.trim(), base);`

Nothing was committed: the lane's own work stays uncommitted for a human
to look at, and the branch tip has not moved.

### `scripts/selftest.mjs`: `assert.equal(readFileSync(strayInSibling, "utf8"), "escaped\n");`

And the runner does NOT tidy up the foreign file. Removing it would erase
the evidence of the one thing this exists to surface.

### `scripts/selftest.mjs`: `const repo = mkdtempSync(join(tmpdir(), "afk-escape-429-"));`

Found in review, and it is the dangerous ordering: `rate_limited` routes
through auto.mjs's RETRY, which calls `resetTaskWorktree`. That would wipe
this lane while the file the builder wrote into another lane stayed exactly
where it is — the evidence destroyed and the escape kept. So the escape
has to be decided before the rate limit, not after.

### `scripts/selftest.mjs`: `test("a task that narrows nothing inherits defaultChecks at the DAG boundary", () => {`

--- the DAG boundary resolves the spec's optional fields --------------------
docs/epic-schema.md: "`checks` — optional narrowing. Absent means
`defaultChecks`." Nothing implemented that, and the two consumers disagreed
about what absent meant: worker.mjs threw on `task.checks.join()`, while
integrate.mjs's `task.checks ?? []` merged having run zero post-merge checks
and said nothing. These pin the resolution to one place.

### `scripts/selftest.mjs`: `assert.notEqual(dag.tasks[0].checks, config.defaultChecks);`

Resolved, not aliased: mutating the task must not edit the stack config.

### `scripts/selftest.mjs`: `const dag = normalizeDag({ tasks: [{ id: 204, dependsOn: [] }] }, { defaultChecks: ["npm test"] });`

`[]` would be the tempting default and is the wrong one: pathAllowed is
false for every file against an empty pattern list, so every changed file
would report out-of-scope — noise that looks like safety. v1 ships advisory
repo-wide scope (docs/epic-schema.md failure mode 2).

### `scripts/selftest.mjs`: `assert.throws(`

The alternative is a lane that builds, integrates and merges having run no
gate at all. Refuse at the boundary, naming the task, as loadConfig refuses
a missing .afk-setup/config.yaml.

### `scripts/selftest.mjs`: `assert.throws(() => normalizeDag({ tasks: [{ id: 209, dependsOn: [] }] }, {}), /Task 209/);`

Same refusal when the stack config omits defaultChecks entirely.

### `scripts/selftest.mjs`: `assert.throws(`

And when the task itself authors an empty narrowing.

### `scripts/selftest.mjs`: `const config = { defaultChecks: ["npm test"], baselineChecks: [] };`

The shape that would have shipped: no `checks` on the task and
`baselineChecks: []` in .afk-setup/config.yaml — exactly the example in
docs/epic-schema.md — merged with zero post-merge commands.

### `scripts/selftest.mjs`: `const wide = { defaultChecks: ["npm test"], baselineChecks: ["npm test", "npm run build"] };`

Baseline is unioned in, never substituted for, and never duplicated.

### `scripts/selftest.mjs`: `for (const task of normalizeDag(`

Every task a normalized DAG admits gates the merge.

### `scripts/selftest.mjs`: `assert.throws(() => postMergeChecks({ id: "204" }, config), TypeError);`

No boundary, no merge: integration refuses rather than silently gating on
nothing, so the unresolved task cannot reach a blessed merge.

### `scripts/selftest.mjs`: `const state = { tasks: { 204: { lifecycle: "passed" } } };`

One seam for "no state entry means pending" — the rule used to be retyped
in six files, so adding a lifecycle cost six edits and the copies could
drift while each still looked right alone.

### `scripts/selftest.mjs`: `assert.equal(schedulerLifecycleOf, lifecycleOf);`

The scheduler's re-export is the same function, not a second copy.

### `scripts/selftest.mjs`: `assert.equal(looksLikeAuthDeath("OAuth session expired"), true);`

Four files used to spell this regex out, each with a comment explaining
that the duplication was deliberate and that the copies must be changed
together. That is the shape docs/findings.md 6.2 names: when isolated
authors reach for the same literal, the shared code is missing, not the
duplication justified. The grep is the test — a fifth copy is the failure.

### `scripts/selftest.mjs`: `assert.equal(looksLikeAuthDeath(null), false);`

Never throws on the shapes callers actually pass when a stream is empty.

### `scripts/selftest.mjs`: `const bin = mkdtempSync(join(tmpdir(), "afk-notify-bin-"));`

A fake on PATH rather than a spawn seam: what matters is the argv the real
binary receives, and an injected function would let that drift.

### `scripts/selftest.mjs`: `assert.match(first, new RegExp('-sound\\n${NOTIFY_LEVELS.error.sound}'));`

A blocked lane is the event a human must act on, so it takes the two
things the sender actually controls: the alarming sound and the Do Not
Disturb override.

### `scripts/selftest.mjs`: `assert.match(first, /-group\nafk-lane-207/);`

Grouped by lane, so a lane that starts then blocks leaves ONE banner.

### `scripts/selftest.mjs`: `writeFileSync(log, "");`

Good news does not pierce Do Not Disturb, and does not sound like a
problem. Only the two events that stop the run are allowed to be loud.

### `scripts/selftest.mjs`: `assert.equal(NOTIFY_LEVELS.info, undefined,`

No quiet level exists, because macOS gives a sender no way to be quiet.
Anything the runner sends WILL interrupt, so nothing routine may be sent.

### `scripts/selftest.mjs`: `writeFileSync(log, "");`

No workspace, no click. A click that runs a failing command is worse than
a click that does nothing.

### `scripts/selftest.mjs`: `assert.deepEqual([...NOTIFY_ONLY].sort(), ["gate_reached", "lane_blocked", "orchestrator_fatal"]);`

The volume complaint was never about severity. Every event below `success`
already meant "something stopped", so the only knob that reduces banners is
which events send at all. Default: a blocked lane, a human gate, and a
dead orchestrator (#144).

### `scripts/selftest.mjs`: `writeFileSync(log, "");`

absent and empty both mean "never ran"; pick one.

### `scripts/selftest.mjs`: `for (const kind of ["lane_died", "auth_expired", "runner_stalled", "epic_ended", "lane_failed"]) {`

Suppression is a return value, not a thrown error and not a silent no-op:
the caller reporting a dead lane must still get an answer it can log.

### `scripts/selftest.mjs`: `for (const kind of ["lane_blocked", "gate_reached"]) {`

A declared event does not go out on its own any more: it waits for the
coalescing window so a five-lane burst leaves one banner. `flush` is what
the timer (and the exit hook) would have done.

### `scripts/selftest.mjs`: `assert.equal(notify({ title: "AFK runner", message: "unfiltered" }), "terminal-notifier");`

An UNDECLARED notification still delivers. notify() is the renderer, and
`afk notify` has to fire one of every severity whatever the policy
says — a test that the policy can silence proves nothing.

### `scripts/selftest.mjs`: `const bin = mkdtempSync(join(tmpdir(), "afk-notify-burst-"));`

The complaint this exists for: five lanes reaching a phase boundary
together, each correctly sending its own banner. Nothing there is a repeat,
so no allow-list and no notifier package reduces it — the only fix is the
runner making fewer calls.

### `scripts/selftest.mjs`: `for (const task of [207, 208, 209]) assert.match(sent, new RegExp('#${task} blocked'));`

Every lane is still named — a merged banner that hid which tickets are
waiting would trade a storm for a mystery.

### `scripts/selftest.mjs`: `assert.doesNotMatch(sent, /-execute/);`

Three lanes want three different panes, so the click cannot pick one.
`-activate` still raises the terminal; that is the honest offer.

### `scripts/selftest.mjs`: `writeFileSync(log, "");`

A LONE event is delivered as itself, click and all: coalescing must not
cost the one case that has somewhere to click to.

### `scripts/selftest.mjs`: `const bin = mkdtempSync(join(tmpdir(), "afk-notify-dedupe-"));`

A blocked lane notifies immediately; the supervisor reaches the same
conclusion a session later and asks to be heard about the same ticket.
Sharing the ticket's group makes those one event.

### `scripts/selftest.mjs`: `assert.equal(`

The supervisor, later, about the same ticket — dropped, not queued.

### `scripts/selftest.mjs`: `assert.equal(`

A DIFFERENT ticket is different news and still interrupts.

### `scripts/selftest.mjs`: `process.env.AFK_NOTIFY_REPEAT_MS = "0";`

The window can be turned off for a run that wants every report.

### `scripts/selftest.mjs`: `const bin = mkdtempSync(join(tmpdir(), "afk-notify-click-"));`

`-execute` is NOT run in the runner's shell. terminal-notifier hands it to
/bin/sh under launchd's PATH, where ~/.local/bin does not exist, so a bare
`herdr` silently resolved to nothing on every click. The fix is only real
if the command carries the absolute path, which is what this asserts.

### `scripts/selftest.mjs`: `const lane = await import('./runtime-herdr.mjs?click=${bin}');`

Imported after PATH is set: herdr is resolved once, at module load.

### `scripts/selftest.mjs`: `assert.match(argv, /-activate\ncom\.apple\.Terminal/);`

Focusing a workspace only changes what herdr draws. Raising the app is
the half that puts it in front of you, and terminal-notifier runs both —
the raise comes from notify() itself, so a lane gets it without asking.

### `scripts/selftest.mjs`: `assert.match(argv, /-group\nafk-lane-207/);`

Grouped on the TICKET. The builder lane and the `merge-207` integrator
lane are the same ticket to the human reading the banner.

### `scripts/selftest.mjs`: `writeFileSync(log, "");`

There is no severity knob. Every lane notification means the lane has
stopped and wants a human; a `level` here is how routine traffic got in.

### `scripts/selftest.mjs`: `writeFileSync(log, "");`

No workspace, no click.

### `scripts/selftest.mjs`: `const bare = mkdtempSync(join(tmpdir(), "afk-notify-nopath-"));`

herdr not on PATH at all — a cron or launchd run. The click must then be
ABSENT, not a bare `herdr` that dies in silence when clicked: this module
already holds that a failing click is worse than an inert notification, and
a bare-name fallback would rebuild the exact bug the absolute path fixes.

### `scripts/selftest.mjs`: `process.env.PATH = bare;`

terminal-notifier, but no herdr

### `scripts/selftest.mjs`: `const bin = mkdtempSync(join(tmpdir(), "afk-notify-raise-"));`

The heartbeat and the supervisor watch from outside a lane, so neither has
a pane to focus and neither ever attached a click. But half of "take me
there" needs no workspace at all: raising the window the runner was
launched from. That belongs to notify(), not to the lane notifier, so a
stall alert and a blocked lane both come to the front when clicked.

### `scripts/selftest.mjs`: `process.env.__CFBundleIdentifier = "com.googlecode.iterm2";`

No execute, no workspace — the shape heartbeat.mjs and auto.mjs send.

### `scripts/selftest.mjs`: `writeFileSync(log, "");`

A caller may still name the app; the env is only the default.

### `scripts/selftest.mjs`: `writeFileSync(log, "");`

Under cron or launchd there is no launching app and no window worth
raising, so the notification is inert rather than pointing at nothing.

### `scripts/selftest.mjs`: `const bin = mkdtempSync(join(tmpdir(), "afk-notify-none-"));`

terminal-notifier is a brew binary the runner may not assume. Both fakes
here are non-delivering, so this asserts the fallback ORDER and that a
failed notification is a return value, not an exception in the run that was
trying to report a problem.

### `scripts/selftest.mjs`: `const repo = mkdtempSync(join(tmpdir(), "afk-cfg-"));`

The shipped file looks exactly like this before anyone edits it. The YAML
parser calls a document with no content an error; loadConfig must not.

### `scripts/selftest.mjs`: `assert.ok(PROTECTED_PREFIXES.some((p) => ".afk-setup/config.yaml".startsWith(p)));`

The config says how a lane is verified and the prompts instruct the lane
itself. A builder that can edit either can rewrite its own rules.

### `scripts/selftest.mjs`: `assert.ok(isRunnerOwned(".afk/state.json"));`

`.afk/` is machine state and stays runner-owned, a separate rule.

### `scripts/selftest.mjs`: `test("finish refuses while the orchestrator still owns the run", () => {`

---------------------------------------------------------------------------
`afk finish` — the checklist that must refuse before it prunes anything.
---------------------------------------------------------------------------

### `scripts/selftest.mjs`: `assert.deepEqual(finishBlockers({ state, lockPid: 42, alive: () => false }), []);`

A lock left by a killed orchestrator must not wedge the command forever.

### `scripts/selftest.mjs`: `for (const lifecycle of ["pending", "running", "ready_to_integrate", "integrating"])`

`failed` and `blocked` have stopped for good. Landing the tasks that did
work is the operator's call, so those are reported, never blocking.

### `scripts/selftest.mjs`: `const state = {`

Otherwise the command that closes the epic is also the one that walks past
the gate a human was supposed to release.

### `scripts/selftest.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-finish-"));`

The destructive half. `git branch -d` is the whole safety property: an
unmerged lane is unlanded work, and it must survive the cleanup and be
named. The worktree path comes from `git worktree list`, so a lane outside
the usual root is really removed rather than reported removed.

### `scripts/test-helpers.mjs`: `import { spawn } from "node:child_process";`

> Fixture helpers shared by the test files. Test-only: nothing in the runner
> imports this.
>
> `writeConfig` exists because the project config moved to
> `.afk-setup/config.yaml`, and a test that hand-writes YAML would drift from
> the parser it must satisfy. Round-tripping through `toYamlSubset` means a
> fixture is wrong the same way production is wrong, or not at all.
>
> Deliberately NOT in `lib.mjs`: the runner has no config writer and must not
> grow one — a runner that rewrites its own config is how a failed run used to
> leave the tree dirty (see the note above `loadConfig`).

### `scripts/test-helpers.mjs`: `export const fixture = (relative) =>`

> Absolute path to a committed run artifact under `scripts/fixtures/gitproj-demo/`.
>
> These used to be read out of the playground repo's live `.afk/` tree, which
> meant `afk archive` silently turned the tests that read them into skips. They
> are committed now; see scripts/fixtures/README.md for each file's provenance.
> There is no existence guard on purpose — a missing fixture must fail loudly.

### `scripts/test-helpers.mjs`: `export const isolateEnv = (t, dir, overrides = {}) => {`

> Points the lanes readers at `dir` for one test: `AFK_TRANSCRIPTS_ROOT` and
> `AFK_LANES_CACHE` become paths under it, then `overrides` apply (`undefined`
> deletes a variable). Every variable touched is restored in `t.after`. A
> dashboard spawned with `...process.env` otherwise reads this machine's real
> transcripts and rewrites its real `~/.cache/afk/lanes-cache.json`.

### `scripts/test-helpers.mjs`: `export const holdGateLock = (path, { ms = null, holder = { project: "other-repo", epic: "928", kind: "baseline" }, budget } = {}) => {`

> Another epic's full gate, in its own process, holding the machine-wide gate
> lock (#178) at `path` for `ms` (until SIGTERM when null). A separate process because
> a holder with the waiter's own pid is never waited on.
> `held` resolves once the lock is taken; `exited` when the process ends.

### `scripts/test-helpers.mjs`: `const stop = async () => { child.kill("SIGKILL"); await exited; };`

> `stop` belongs in every test's `finally`: a holder left alive holds the
> test (and the suite) open, so a red would read as a hang.

### `scripts/epic-e2e.test.mjs`: `const fs = require('node:fs');`

Which agent am I? Decided by the CWD and the prompt's merge instruction, never by fuzzy text matching. An earlier draft sniffed for the word "contradiction" to spot the plan-reviewer, and the LEDGER's own prompt block contains that word — so lane 302 emitted a review instead of doing its work and was marked "produced no source change". Deterministic discriminators only.

### `scripts/epic-e2e.test.mjs`: `const segments = process.cwd().split(path.sep);`

A builder is the only agent whose cwd is a task worktree — since worktrees gained a private parent, \`<issue number>/<repo name>\`. The \`.git\` test is what keeps the reflector out: its workspace is \`.afk/reflect/<epic>/workspace\`, so its parent is bare digits too, and it is not a checkout.

### `scripts/epic-e2e.test.mjs`: `const reflection = input.match(/as \\\`(epic-[^\\\`]+\\.md)\\\`/)?.[1];`

The reflector is the only agent whose prompt names the file it must write, and the only one whose output is a document rather than a JSON block.

### `scripts/epic-e2e.test.mjs`: `const staged = fs.readdirSync('.').sort().join(',');`

Proves the staging: the runner copied these in, and the cwd is the only place this agent can read from.

### `scripts/epic-e2e.test.mjs`: `const fence = String.fromCharCode(96, 96, 96);`

Everything else reads and reports: plan-reviewer, verifier, supervisor. All three want a fenced JSON object and all three treat an empty one as clean. The report goes in the assistant message AND in \`result\`: scripts/agent-stats.mjs prefers the result field, so emitting the JSON only in the message left the reader seeing the literal string "done" and refusing the review.

### `scripts/herdr-handshake.test.mjs`: `const busy = ${JSON.stringify(busyPanes)};`

The lane's report lands only when it is actually prompted — that is the whole point of the handshake, so the fake models it rather than writing it at start.

### `scripts/herdr-handshake.test.mjs`: `const next = (kind) => {`

Every open hands back a pane herdr has never handed back before, so a test can tell "started in a fresh pane" from "retried into the same one".

### `scripts/herdr-handshake.test.mjs`: `if (prompts === ${JSON.stringify(reportOnPrompt)}) for (const at of [${JSON.stringify(join(worktree, ".afk-report.json"))}, ${JSON.stringify(join(dir, ".afk-report.json"))}])`

The report lands in whichever cwd the role runs in: the worktree for a lane, the project root for the integrator.

### `scripts/herdr-handshake.test.mjs`: `const slow = ${JSON.stringify(slowOpenMs)};`

A lane that will not answer: the fake blocks here so a test can prove the rebuild does not wait on it. The pid goes on disk so the test can reap this process once it has its answer, rather than the suite waiting out the sleep.

### `scripts/worker.test.mjs`: `const codex = argv.includes('--sandbox');`

Codex takes its workspace from --cd and nothing else; Claude takes it from the shell it was spawned in. So the fake refuses a Codex invocation that names no directory, and that refusal is what gives --cd teeth.

### `scripts/worker.test.mjs`: `fs.rmSync(path.resolve(dir, '.claude'), { recursive: true, force: true });`

What the herdr lane teardown used to do: remove the whole .claude/ directory, taking the project's own tracked settings.json with it.

### `scripts/test-helpers.mjs`: `process.on("SIGTERM", () => { lock.release(); process.exit(0); });`

SIGTERM is a clean release; SIGKILL is a crash that leaves the file.

### `scripts/epic-e2e.test.mjs`: `const branch = input.match(/Task branch: ([^\\n]+)/)?.[1];`

A merger is the only agent handed a branch to merge.

### `scripts/herdr-handshake.test.mjs`: `let trusted = [];`

What claude would read on launch: the folders trusted at this moment.

### `scripts/herdr-orphan-reap.test.mjs`: `if (argv[2] === 'wSTALE:p1') { process.stderr.write('{"error":{"code":"pane_not_found"}}'); process.exit(1); }`

The liveness probe on the dead orphan pane must fail; every other rename (label updates, the reused-pane clear) succeeds.

### `scripts/integration-merge.test.mjs`: `if (!addDirs.includes(gitDir)) {`

What the sandbox does when the metadata directory was not granted.

### `scripts/worker.test.mjs`: `fs.appendFileSync(process.env.AFK_FAKE_BROKER_PATH, process.env.AFK_FAKE_BROKER_LINES);`

What the permission broker does while the agent runs: append its rulings to broker.jsonl in the attempt's run directory.

### `scripts/test-fake-claude.mjs`: `export const fakeClaudeOnPath = () => {`

A test that starts a run without a fake `claude` starts the logged-in CLI and
spends real tokens (#36). The fake records the directory each call came from, so
a test asserts its own run reached the fake: a PATH change that bypasses it goes
red instead of quietly reaching the real CLI again.

### `scripts/selftest.mjs`: `process.env.TMPDIR = scratchDir("afk-selftest-");`

Every fixture this file makes lands under one directory that goes when the
process exits, so a run leaves nothing of its own in the temp directory.
