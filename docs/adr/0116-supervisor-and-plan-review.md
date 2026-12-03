# The supervisor and the plan review

Decisions recorded in the comments of `scripts/supervisor.test.mjs` and `scripts/plan-review.test.mjs`: what the supervisor may see, run and cache, and how plan-review findings are audited against the DAG. Each entry is headed by the line of code the comment sat on, followed by the comment's own words.

## `scripts/supervisor.test.mjs`

### `import test from "node:test";`

> scripts/supervisor.test.mjs — judgment at the events, and none of the loop.
>
> **No test in this file reaches a model, `gh`, or `herdr`.** Four layers:
>
>   1. the pure functions (evidence, prior, parsing, merge, action rendering)
>      take plain objects and return values, and touch no process at all;
>   2. `runSupervisor` takes its agent spawn as an injected `runAgent`, so every
>      test here supplies its own and the real `claude` is never built into a
>      command line, let alone executed;
>   3. the tests that must NOT spawn assert it by handing in a `runAgent` that
>      fails the test if it is ever called;
>   4. one end-to-end test puts a fake `claude` on PATH ahead of anything real,
>      in a throwaway directory, and a `gh` and a `herdr` that exit non-zero, so
>      any call to either would fail the test loudly rather than reach a network.
>
> The two properties most worth holding are the authority split — it proposes
> `afk` commands and cannot express a lifecycle transition — and the fallback:
> a supervisor that is down, slow or unauthenticated costs the run nothing.

### `const VERIFICATION = {`

> A worker verification.json for a lane that failed a check after real work.
> The shape is copied from scripts/worker.mjs, not imagined.

### `test("every event has a classification set and a recommendation set", () => {`

> The contract itself
> ---------------------------------------------------------------------------

### `const forbidden = /^(pass|passed|fail|failed|integrate|schedule|start|queue|close)$/;`

> The specification's "does not own": the ready queue, slot accounting,
> integration serialization, and the passed/failed transitions. If any of
> these words becomes expressible, the split has quietly moved.

### `assert.deepEqual(SUPERVISOR_ACTIONS.reset({ taskIds: ["207"] }), ["reset", "207"]);`

> `reset` and `run` are the two that touch a task at all, and both are
> literally what a human types: `afk reset 207`, `afk run --task=204`.

### `test("evidence carries only the first failing check, tail-clipped", () => {`

> Evidence
> ---------------------------------------------------------------------------

### `test("a clipped check output keeps its tail, where the assertion is", () => {`

> The test above passed for as long as the clip was head-ONLY: a uniform
> "x".repeat(50_000) fixture cannot tell the two ends apart, and `/more chars/`
> matches either. So this one marks both ends. A test runner prints the
> assertion, the diff and the summary LAST; losing the tail loses the finding.

### `test("an observed expired login is infra, locked, and halts", () => {`

> The deterministic prior — what the runner concludes before any model runs
> ---------------------------------------------------------------------------

### `const prior = supervisorPrior(`

> scheduler.neverReachedApi, imported rather than restated: counters that
> exist and are all zero, and nothing written. A builder that spent nothing
> and produced nothing never got as far as the ticket, so the ticket cannot
> be what failed.

### `const prior = supervisorPrior(`

> Both conditions hold at once. The order matters because the two reasons are
> different halts: an expired login says every later lane dies the same way,
> and a dead harness says this one never started. The specific fact wins.

### `const prior = supervisorPrior(`

> Exactly the breaker's own reading (scheduler.looksLikeInfra), reused rather
> than reimplemented — a second opinion here would be a second source of truth.

### `const prior = supervisorPrior(`

> AGENTS.md failure mode 4, the one still OPEN. The runner can see that a
> limit was hit; it cannot see whether the reset is in five minutes or six
> days, because the provider says so in prose. That sentence is the judgment.

### `const timedOut = supervisorEvidence("lane_failed", laneContext({`

> #70's criterion. `swift test` exited 124 — read as "a bad ticket, a broken
> baseline or a flake" — is the misdiagnosis: the check never returned and
> was killed, so the causes are a different set, and 124 is the runner's own
> code rather than anything the command reported.

### `const parsed = (over = {}) => {`

> Parsing and merging
> ---------------------------------------------------------------------------

### `const decision = normalizeDecision(`

> "unclear" is not a legal answer to "how did the epic end", so a constant
> fallback would emit a value outside the event's own enum.

### `test("allowlisted actions render to afk argv", () => {`

> Actions — "the same `afk` commands a human would"
> ---------------------------------------------------------------------------

### `test("the module contains no state mutation and no queue ownership", () => {`

> Structural: it cannot mutate state and it does not own the queue
> ---------------------------------------------------------------------------

### `const source = readFileSync(fileURLToPath(new URL("./supervisor.mjs", import.meta.url)), "utf8")`

> The technique is Lane H's, in scripts/verifier.test.mjs. The list is longer
> here because this role is the one with a plausible reason to reach for them.
> Comment lines are stripped first: this file argues about state at length and
> the assertion is about what it DOES, not what it says.

### `assert.doesNotMatch(source, /state\.json/);`

> It is handed a run snapshot by the caller; it never opens `.afk/state.json`.

### `assert.doesNotMatch(source, /setInterval|setTimeout/);`

> No timer, no polling — docs/build-prompt.md states this as a requirement of
> the design, not a preference.

### `assert.doesNotMatch(source, /spawnSync|execFile/);`

> And it never spawns an `afk` command itself: it renders argv, the runner runs it.

### `test("the supervisor is the ONE role that keeps the herdr skill", () => {`

> The role record
> ---------------------------------------------------------------------------

### `for (const [name, role] of Object.entries(ROLES)) {`

> docs/notifications-and-agent-scope.md, roles table: implementer no,
> integrator no, plan-reviewer no, verifier no, supervisor YES — "Reading
> panes is how it answers 'what is 207 doing'".

### `assert.ok(deny.includes("Bash(herdr agent:*)"));`

> It may read a pane. It may not start an agent in one, or close a workspace —
> that would be scheduling, which it does not own.

### `assert.ok(deny.includes("Bash(afk:*)"));`

> And it may not run the commands it proposes. The runner runs them.

### `assert.deepEqual(settings.sandbox.filesystem.allowWrite, ["/tmp", "/private/tmp", "/var/tmp"]);`

> A sandbox naming no cwd renders the whole profile onto the invocation —
> roles.mjs `settingsArg`. Not re-rendered here; that workaround is retired.

### `test("a locked prior spends no session at all", async () => {`

> Running it — always with an injected spawn
> ---------------------------------------------------------------------------

### `const root = tempRoot();`

> #489's end-of-epic text still said "flaky email test" after that task
> passed: the tally's counts matched an earlier end, so its judgment replayed.

### `await onLaneFailed({`

> A materially different failure is a different question and is paid for.

### `const ended = (tally) => eventSignature({ event: "onEpicEnded", tally });`

> The signature is a CACHE KEY: an identical one replays the earlier decision
> verbatim instead of paying for a session. `onEpicEnded` carries no taskId,
> no failed check and no timeout, so the outcome is the only thing telling the
> two apart. Without it the first live epic's successful close replayed the
> failed run's decision and announced "the epic closed with nothing merged"
> over a run that merged everything.

### `assert.equal(good, ended({ status: "completed", reason: "every task passed", passed: ["4", "5", "6"] }));`

> Same outcome twice IS the same question, which is what the cache is for.

### `const tally = { status: "completed", reason: "every task passed", passed: ["4", "5", "6"] };`

> The fix above made two OUTCOMES of one epic distinct and left two EPICS
> with one outcome identical, which is the same bug one level up. Epic #12
> closed with #7's exact shape — three tasks passed, nothing failed, same
> reason — replayed #7's cached decision, and the runner announced "Epic 7 is
> genuinely done" at the close of #12. Measured on a live run, not imagined.

### `assert.equal(`

> A --dag= run carries no epic, and two of those still cache against each
> other exactly as before.

### `test("end to end against a fake claude: the read-only profile reaches the process", () => {`

> End to end, offline
> ---------------------------------------------------------------------------

### `writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 97\n", { mode: 0o755 });`

> A `gh` and a `herdr` that fail loudly. This test drives runSupervisor
> directly and neither should be reached; if one is, the run fails here rather
> than in a place where it might have reached a network.

### `` assert.match(result.stdout, /SUPERVISE: lane_failed — `quota`/); ``

> The judgment a regex could not make: prose "Aug 16th" became a timestamp,
> and a soft-looking rate limit was called a hard quota. AGENTS.md failure
> mode 4.

### `const agentCwd = readFileSync(seenCwd, "utf8").trim();`

> Where it ran is the cap that matters. `allowWrite` only widens, so it cannot
> take back Claude Code's default grant of the agent's own cwd — a supervisor
> at the project root writes the run it is advising on, through a Bash
> redirect no deny rule can name (docs/findings.md 3.2). So it runs in a
> scratch directory, and that directory does not outlive the session.

### `const supervisorRuns = spawnSync("ls", [resolve(repo, ".afk", "supervisor")], { encoding: "utf8" })`

> ... and it was told where the project is, since its cwd is no longer there.

## `scripts/plan-review.test.mjs`

### `import test from "node:test";`

> scripts/plan-review.test.mjs — the semantic tier of validation.
>
> **No test in this file calls a real model or reaches the network.** There are
> two ways an agent is faked here and no third:
>
>   1. the injected `exec` seam on `runPlanReview`, which returns a canned exit
>      code and writes a canned JSONL transcript where the real command would;
>   2. a fake `claude` and a fake `gh` on PATH ahead of anything real, in a
>      throwaway git repo — the same fixture shape scripts/pr.test.mjs uses.
>
> The property under test is the one the whole role exists for: a contradiction
> aborts before any branch or worktree exists. `an epic whose plan review finds
> a contradiction creates nothing` at the bottom is what holds it, and it
> asserts on the repository's state, not on a log line.

### `const DAG = {`

> 204 → 205 → 208, and 206 parallel to 205. 208 reaches 206 only through 205.

### `test("the prompt carries the epic body, every child body, the edges and the graph math", () => {`

> Seam 1 — the prompt: what the reviewer is actually given
> ---------------------------------------------------------------------------

### `test("a clean review is an empty findings array, not silence", () => {`

> Seam 2 — the output contract
> ---------------------------------------------------------------------------

### `const audit = (findings, epicBody = EPIC_BODY) =>`

> Seam 3 — the audit: code refutes what the graph can refute
> ---------------------------------------------------------------------------

### `const { kept, dropped } = audit([finding({ tasks: ["208", "204"] })]);`

> 208 → 205 → 204. The reviewer only read `depends_on: 205` and missed 204.

### `const { kept, dropped } = audit([finding({ tasks: ["208", "206"] })]);`

> 208 does not reach 206 at all: 206 is a sibling of 205, not an ancestor.

### `const { kept, dropped } = audit([humanFinding({ evidence: "Create the Price table." })]);`

> The sentence is #204's, not #206's.

### `test("the abort set is exactly the three kinds nothing downstream recovers from", () => {`

> Seam 4 — the verdict, decided in code
> ---------------------------------------------------------------------------

### `test("the role's rendered settings permit no write anywhere and deny the write tools", () => {`

> Seam 5 — read-only enforcement, as rendered onto the invocation
> ---------------------------------------------------------------------------

### `// A fake agent: writes the transcript the real command would have written, then`

> Seam 6 — runPlanReview, driven entirely through its injected `exec`
> ---------------------------------------------------------------------------

### `const fakeAgent = (turns) => {`

> A fake agent: writes the transcript the real command would have written, then
> returns an exit code. Nothing spawns; nothing resolves a hostname.

### `const EPIC_YAML = [`

> Seam 7 — end to end: a contradiction aborts before anything exists
> ---------------------------------------------------------------------------

### `{ number: 204, title: "Schema", state: "OPEN", body: schemaBody },`

> The criteria sections are load-bearing: a child that states none
> is a `no_acceptance_criteria` error and this epic never validates.

### `const fixture = (reviewOutput, epic = {}) => {`

> `claude` here is a shell script that ignores its prompt and prints one
> stream-json line. It cannot reach a model; `gh` is a shell script too, and
> `origin` never exists. The whole fixture is a directory under $TMPDIR.

### `writeFileSync(`

> The transcript is `cat`ed from a file, never interpolated into the script:
> a review report contains ``` fences, and a backtick inside a double-quoted
> shell string is command substitution.

### `` const env = { ...process.env, PATH: `${fx.bin}:${process.env.PATH}`, AFK_PLAN_REVIEW_STORE: join(fx.dir, "store") }; ``

> The outer runner may have an explicit dashboard PORT. These fixtures are
> separate projects and must use their own derived ports, especially when
> the suite runs as an active epic's baseline check and that port is bound.
> Each fixture has its own carry-forward store, outside its repository.

### `assert.equal(fx.git("branch", "--list").stdout, branchesBefore, "no feature branch");`

> The assertion that matters is the repository's, not the log's.

### `afk(fx, ["epic", "203", "--repo=owner/afk"]);`

> The run itself will not get far — `claude` is a stub and there is no
> remote — but the branch is the first thing downstream of the review, and its
> existence is what proves the gate opened rather than silently held.

### `` const NEEDS_HUMAN_BODY = `Create the Price table.\n\nAsk the owner to paste the live Stripe secret key into Infisical before running the migration.\n\… ``

> Seam 8 — needs_human: a forecast stop, never a refusal of its own
> ---------------------------------------------------------------------------
