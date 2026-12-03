# What the verifier tests pin

Status: accepted (recorded 2026-12-03 from code comments)

Why the cases in `scripts/verifier.test.mjs` exist, moved out of its code comments. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

### `scripts/verifier.test.mjs` — `import test from "node:test";`

scripts/verifier.test.mjs — the epic's closeout review.

*No test in this file reaches a model or the network.** Three layers, all offline:

1. the pure functions (extraction, parsing, counting, decision, rendering) take strings and return values, and touch no process at all; 2. `runVerifier` takes its agent spawn as an injected `runAgent`, so every test here supplies its own and the real `claude` is never built into a command line, let alone executed; 3. one end-to-end test puts a fake `claude` shell script on PATH ahead of anything real, in a throwaway directory, following the fixture pattern in scripts/pr.test.mjs and scripts/epic.test.mjs.

The property most worth holding is the authority split: the verifier produces a report and cannot mark the epic complete. "the schema has no field for a verdict" and "the decision is the runner's arithmetic" below are what hold it.

### `scripts/verifier.test.mjs` — `const CHILD_BODY = '## Objective`

A child issue body in the exact shape PLANNER.md Part 4 mandates. The whole question "are acceptance criteria machine-extractable today" is answered by whether this parses, so the fixture is the real heading set, in order.

### `scripts/verifier.test.mjs` — `assert.equal(CRITERIA[1].text, "a duplicate binding throws 'DuplicateBinding'");`

Every bullet dialect PLANNER.md's template invites: dash, task checkbox, and an ordered list.

### `scripts/verifier.test.mjs` — `const epicBody = [`

The honest finding behind this lane's design: `coduo-epic` produces a `/to-spec` PRD, whose headings are Problem Statement / Solution / User Stories / Implementation Decisions / Testing Decisions / Out of Scope / Further Notes, plus the `afk:` block. No acceptance-criteria section exists to read, so "the epic's acceptance criteria" means its children's.

### `scripts/verifier.test.mjs` — `const withCriteria = extractAcceptanceCriteria(`

But an epic that does carry the heading is not ignored.

### `scripts/verifier.test.mjs` — `const body = [`

Epic #388's criterion 384.2 reached the Spec axis as "…rather than an allow/deny" and the fixer queued that half sentence as the item title. The parser read one criterion per LINE, so the continuation was non-bullet prose and was dropped, silently, on every ticket written with a soft wrap.

### `scripts/verifier.test.mjs` — `const body = [`

Without this, an indented line AFTER an intervening preamble paragraph was glued onto the bullet above the paragraph — a criterion assembled from two sides of prose the parser had just declared it was ignoring.

### `scripts/verifier.test.mjs` — `const report = parsed({`

The authority split, enforced at the boundary: even if the model claims the epic is done, nothing downstream can read that claim.

### `scripts/verifier.test.mjs` — `const report = parsed({`

One auth-death policy, not two: scripts/auto.mjs halts the loop and prints `claude auth login`. This module owns no loop, so it reports and stops.

### `scripts/verifier.test.mjs` — `test("a skipped gate the model declares is kept in the report", () => {`

--- gates that could not run -----------------------------------------------

Four separate live runs produced the same artifact: a review whose prose says `gh` was denied and lint/tests could not run, whose criteria are all `met` anyway, and whose report.json reads `"status":"ok","problems":[]`. The prose caveat never reached the structured artifact, so the closeout comment posted to the issue described a clean review of gates that never executed.

### `scripts/verifier.test.mjs` — `const report = parsed({`

Every report on disk today was written by an agent that was never asked for the field, so the fallback is what makes those reviews readable.

### `scripts/verifier.test.mjs` — `assert.deepEqual(parsed().skipped, []);`

And the JSON block itself is not scanned as prose: a finding that quotes the word "tests" inside the report block must not invent a skip.

### `scripts/verifier.test.mjs` — `const report = parsed({`

The schema asks for `"skipped": []` when every gate ran, and that is the one declaration that matters: an agent saying "nothing was skipped" must not be overridden by a guess at its own prose.

### `scripts/verifier.test.mjs` — `test("the prose detector does not fire on review prose about gates", () => {`

The detector's boundary, pinned from both sides. This repo's subject matter IS gates, lanes and skipping, so a review OF it is the hardest input the detector sees: every false positive here was produced by a real self-review, and a caveat that is usually wrong is worse than no caveat at all.

### `scripts/verifier.test.mjs` — `test("the decision is the runner's arithmetic over the model's observations", () => {`

--------------------------------------------------------------------------- Report → decision. In code, by arithmetic. ---------------------------------------------------------------------------

### `scripts/verifier.test.mjs` — `assert.deepEqual(report.counts.criteria, { met: 2, partial: 0, unmet: 1, unknown: 0 });`

The model claimed nothing about totals; these are recomputed here.

### `scripts/verifier.test.mjs` — `const source = readFileSync(`

And the whole module contains no lifecycle write.

### `scripts/verifier.test.mjs` — `const CLEAN_BLOCK = {`

--------------------------------------------------------------------------- The Reach axis (scripts/reach.mjs carries the three failures it was built for) ---------------------------------------------------------------------------

### `scripts/verifier.test.mjs` — `const report = parsed({`

#365: the spec said add a toggle, a toggle existed and was tested, and its resolver had zero non-test callers. The model here reports a clean review with an empty `mustFix` — and the runner still blocks.

### `scripts/verifier.test.mjs` — `const unread = parsed({`

#642: two lanes wrote one file and every gate was green. `read: false` and `read: true` must not collapse into one outcome.

### `scripts/verifier.test.mjs` — `for (const value of [undefined, null, "yes", 1]) {`

Fails closed on purpose: the whole of #642 is an unreviewed join reading as reviewed, so anything other than an explicit `true` is "nobody opened it".

### `scripts/verifier.test.mjs` — `const prompt = rolePrompt(roleFor("verifier"), null, {`

`render` blanks any mark the role's value set does not name, so a `{{reachBlock}}` nobody supplied is erased silently — the trap `VERIFIER_REPORT_PATH_MARK` exists to dodge. This is the test that the wiring in roles.mjs is present at all.

### `scripts/verifier.test.mjs` — `const withList = rolePrompt(roleFor("verifier"), null, {`

The list is a set-diff the runner already made. Handing the model the same question by grep AND the answer invites it to argue with the answer, so the prompt has to say which one this is.

### `scripts/verifier.test.mjs` — `const empty = rolePrompt(roleFor("verifier"), null, {`

An epic that wired everything it exported: a stated zero, which is a real finding and not the same sentence as the absence below.

### `scripts/verifier.test.mjs` — `const absent = rolePrompt(roleFor("verifier"), null, {`

And a project that declares no `reachReport` gets the grep fallback named, because "the runner did not look" must not render as "nothing was found".

### `scripts/verifier.test.mjs` — `const prompt = rolePrompt(roleFor("verifier"), null, {`

"nobody computed the seams" and "there are no seams" are different facts, and a blank section is read as the second.

### `scripts/verifier.test.mjs` — `test("the rendering is deterministic and states that it is advisory", () => {`

--------------------------------------------------------------------------- Report → markdown. Templating, deterministic, token-free. ---------------------------------------------------------------------------

### `scripts/verifier.test.mjs` — `test("a collapsed section still says what it contains", () => {`

The collapsed state has to answer the question on its own, or collapsing has just hidden the review. Every `<summary>` carries its own counts, and the two things a human opens a closeout FOR — an unmet criterion and a blocker — are rendered `<details open>` so they need no click.

### `scripts/verifier.test.mjs` — `for (const block of markdown.split("<details").slice(1))`

GitHub renders nothing inside <details> without the blank line after </summary>; losing it shows the reader raw HTML.

### `scripts/verifier.test.mjs` — `const blockFor = (markdown, needle) => {`

The `<details>` that owns a given summary line, so the assertion is about that block's own `open` and not whichever one happened to be nearby.

### `scripts/verifier.test.mjs` — `test("every section folds, including the ones with unmet criteria", () => {`

Folding is only a win if it folds the LONG documents, and the long ones are exactly the ones with unmet criteria and blockers. An earlier cut opened any section containing either, which on Lumina #203 (36 criteria, 13 not met) opened everything and rendered 140 visible lines against the old 115 — worse than not folding at all. So everything folds, and the summary carries what the open table was for: which criteria to chase, and the blocker titles.

### `scripts/verifier.test.mjs` — `const spec = markdown.split("\n").find((line) => line.includes("Spec — 1 finding"));`

The fixture's blocker is on the Spec axis; Standards carries the minor.

### `scripts/verifier.test.mjs` — `const reviewedAt = (head) =>`

--- a review that predates the branch's current HEAD -----------------------

`afk finish` prints whatever report is on disk. On epic #391 that report was eight commits old and the operator quoted a blocker deleted hours earlier. The report always knew which commit it read; nothing compared it to the one the branch is on now.

### `scripts/verifier.test.mjs` — `assert.deepEqual(settings.permissions.deny, preflightSettings(role, null).permissions.deny);`

The cap is untouched: the same deny list, the same writable paths.

### `scripts/verifier.test.mjs` — `const agent = verifierAgent(role, { ...config, agent: { model: "claude-opus-5" } });`

And it reaches the invocation, which is the only place a read-only role's profile travels.

### `scripts/verifier.test.mjs` — `const streamWith = (text) => '${JSON.stringify({ type: "result", result: text })}\n';`

One `result` line is all `finalText` needs; the real stream is far larger, and reproducing it here would test agent-stats.mjs rather than this module.

### `scripts/verifier.test.mjs` — `const root = workspace();`

The wiring, not the pure reading (scripts/model-check.test.mjs has that): a verifier whose session starts on one model and answers on another.

### `scripts/verifier.test.mjs` — `await runVerifier({ root, config: {}, dag: DAG, runAgent });`

Written before #78: task 256's criteria were scored like a built task's.

### `scripts/verifier.test.mjs` — `assert.equal(readVerifierReport(root, "255").status, "ok");`

A fresh process would read it exactly this way — nothing is held in memory.

### `scripts/verifier.test.mjs` — `assert.equal(reused.reused, true);`

Says so, so the caller does not re-announce what that earlier session recorded.

### `scripts/verifier.test.mjs` — `await runVerifier({ root, config: {}, dag: DAG, runAgent });`

Without --reuse it re-reviews, so the unit stays independently re-runnable.

### `scripts/verifier.test.mjs` — `assert.match(prompt, /### Epic #255\n\n## Goal\nOne keymap parser\./);`

The epic body and every child body, verbatim — the sections the criteria extractor does not lift (Objective, Read first) are what the Spec axis of /code-review reads, and what it used to reach for gh to fetch.

### `scripts/verifier.test.mjs` — `const report = await runVerifier({`

Second run: the agent writes nothing at all. Without the pre-run removal the old transcript would be parsed as a fresh clean review.

### `scripts/verifier.test.mjs` — `const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });`

A real repository on a real branch, because the verifier no longer runs in the project: it runs in a disposable detached checkout of the branch it is reviewing (scripts/worktree.mjs `roleCwd`, docs/findings.md 3.2), and a bare directory would silently exercise the fallback instead of the fix.

### `scripts/verifier.test.mjs` — `const review = agentText({`

The fake agent records its own argv — which is how the read-only profile reaching the real invocation is proved without a real model — and emits a single `result` line carrying a schema-shaped review.

### `scripts/verifier.test.mjs` — `writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 97\n", { mode: 0o755 });`

A `gh` that answers nothing: the CLI is given --repo, and this test drives runVerifier directly, so any `gh` call at all would be a bug worth failing on.

### `scripts/verifier.test.mjs` — `const argv = readFileSync(seen, "utf8").trim();`

The read-only profile actually reached the process that ran.

### `scripts/verifier.test.mjs` — `const settings = JSON.parse(/--settings (\{.*\}) --append-system-prompt A standing instruction/.exec(argv)?.[1] ?? "{}");`

The standing instruction (prompts/_unattended.md) follows the profile.

### `scripts/verifier.test.mjs` — `const agentCwd = readFileSync(seenCwd, "utf8").trim();`

Where it ran is the cap that matters: not the project, and gone afterwards. `allowWrite` cannot take back the default grant of the agent's own cwd, so a verifier at the project root can write the branch it is gating.

### `scripts/verifier.test.mjs` — `assert.deepEqual(`

Nothing was created in the project it reviewed but `.afk/`.

### `scripts/verifier.test.mjs` — `const root = workspace();`

docs/failure-modes.md R1. `runVerifier` harvested the agent's FINAL message. A review finished, then two stale wait timers re-woke the agent, and the throwaway line it emitted in reply replaced the deliverable: the runner recorded `inconclusive`, rendered `0 of 37 acceptance criteria met` — zero findings on both axes — and posted that to the epic issue as if it were a clean review. The real report, a full criteria array and five must-fix items, was sitting in the transcript one file away.

An empty report is not obviously wrong, which is what makes this worse than a parsing bug: `0 of N` reads as bad news rather than as NO news. Anything that can wake an agent after it answers can overwrite the answer, so the fix is to stop treating the last message as the deliverable.

### `scripts/verifier.test.mjs` — `assert.match(`

And the transcript kept for a human holds the review, not just the chatter.

### `scripts/verifier.test.mjs` — `const reviewed = parseVerifierOutput({ head: "aaaa1111", text: "'''json\n{}\n'''" });`

Epic #23: the epic closed three times. The first two failed and reviewed an empty branch; the third built both tasks, merged them, and REUSED the first review — so "the epic delivered nothing" was posted onto a pull request that had delivered everything. Existence is not the test; the commit is.

### `scripts/verifier.test.mjs` — `const legacy = parseVerifierOutput({ text: "'''json\n{}\n'''" });`

And a report written before this field existed must never satisfy the check: re-reviewing costs a session, trusting a stale review costs a wrong verdict on the thing a human is about to merge.

### `scripts/verifier.test.mjs` — `const review = [`

Epic #23, every run: the verifier's review ended in a well-formed report block and the runner said "the verifier produced no fenced `json` report block" about it. The opener pattern only recognised ```json, so a ```js block earlier in the prose desynchronised the pairing for the whole document — its CLOSER became an opener, and the report's opener was consumed as a closer.

### `scripts/verifier.test.mjs` — `assert.equal(lastJsonBlock("'''js\nconst x = 1;\n'''"), null);`

Nothing parseable at all is still null, not a throw.

### `scripts/verifier.test.mjs` — `const marked = markStaleEvidence(`

Epic #391 marked two `check:all` criteria met on the strength of `runs/169/integration-verification.json` at 2fdd0795 — a commit that predated the branch tip 0517da3d. The review sandbox could run none of its six gates, so this artifact WAS the evidence, and it described a different tree. A tick that rests on that is not the same claim as a tick that rests on a gate, and only this tells them apart.

### `scripts/verifier.test.mjs` — `for (const evidence of ["src/services/query-keys.ts:42", "the scope test in issue-reference-cache.test.ts", null]) {`

The overwhelmingly common case: a file, a symbol, a test name. There is no commit to compare and inventing one would caveat every criterion in the report — noise that would train a reader to skip the column.

### `scripts/verifier.test.mjs` — `const marked = markStaleEvidence(staleCriteria("runs/169/verification.json"), {`

The house rule everywhere else in this file: no evidence is not evidence.

### `scripts/verifier.test.mjs` — `const marked = markStaleEvidence(staleCriteria("runs/19/integration-verification.json"), {`

`flushStatuses` commits docs/progress.md, runs/<id>/integration-verification.json and the ledger immediately after EVERY merge, so the artifact commit is essentially never the head. Comparing SHAs caveated three criteria on epic #389 against a branch whose source tree had not moved at all.

### `scripts/verifier.test.mjs` — `for (const changedPaths of [() => null, undefined]) {`

An unknown commit or no repo at all. An unanswerable question is not evidence of freshness, so the old, noisier behaviour is what it degrades to — never a silent tick.

### `scripts/verifier.test.mjs` — `const scratchPath = (root) => join(root, "scratch-report.md");`

--------------------------------------------------------------------------- The report as a FILE, with the harvested prose as the fallback ---------------------------------------------------------------------------

docs/failure-modes.md R1 again, one layer lower. "a report followed by post-answer chatter is still the report" above fixed the harvest by reading the whole transcript instead of the final message. It did not change the fact that the verdict travels as prose: anything that can wake an agent after it answers can still overwrite the answer, and an empty report reads as clean.

So the runner now hands the agent a writable scratch path and asks for the fenced block to be written there as well. The file is the channel; the prose is the fallback, because losing a review to a missing file would be worse than reading one out of prose. Which channel actually carried it is recorded in `problems`, so a fallback is visible rather than silent.

### `scripts/verifier.test.mjs` — `const root = workspace();`

The fail-open guarantee, and the reason this test was written before the prompt asked for a file at all: with nothing at the scratch path, the review still has to come back.

### `scripts/verifier.test.mjs` — `writeFileSync(scratch, agentText(fileBlock, "written by the agent\n"));`

The agent writes the file, then a stale timer overwrites its final message with something else entirely. The file wins.

### `scripts/verifier.test.mjs` — `assert.match(report.prose, /from the chatter/);`

And the prose the human reads is still the transcript, not the file.

### `scripts/verifier.test.mjs` — `const root = workspace();`

Live Codex smoke #45 wrote the dedicated scratch report as a plain JSON object. The content was valid, but the parser only searched for fenced blocks and silently fell back to the transcript.

### `scripts/verifier.test.mjs` — `assert.equal(named(fallback).length, 1, JSON.stringify(fallback.problems));`

The fallback is a degradation and says so. The healthy path is NOT a problem: `problems` renders as ⚠️ and becomes `verifierDecision`'s `blocking` list on a non-ok run, so a line filed there for the channel that worked warned on every clean review and blocked on every failed one.

### `scripts/verifier.test.mjs` — `test("the derived scratch report path is unique per run", () => {`

The scratch path is where the verdict comes from, so it must not be a fixed location shared by every run and every user on the host: two runs of one epic id — ordinary under `afk epic --worktree` — would otherwise read each other's report, and any local user could write one.

### `scripts/verifier.test.mjs` — `test("a Codex verifier can write the report path its prompt names", () => {`

prompts/verifier.md tells the agent that the scratch report path is writable and to write it with a heredoc. Under Codex nothing enforced that: the role renders to `--sandbox read-only`, the heredoc fails, and the review silently degrades to harvesting the final prose — the outcome AGENTS.md records as "an empty report reads as clean". These pin the enforcement.

### `scripts/verifier.test.mjs` — `assert.equal(plan.agent.sandbox, "workspace-write");`

The disposable checkout is the cap, so writing inside it is what Claude Code already grants by granting the cwd. The scratch directory is the one path beyond it.

### `scripts/verifier.test.mjs` — `const plan = verifierSpawnPlan({`

The fallback cwd is the project this role is gating (`spawnVerifier` says so on stderr). A lost report is recoverable; a verifier that can edit the branch it is reviewing is not.

### `scripts/verifier.test.mjs` — `const allowed = new Set(["ok", "unparseable", "agent_failed", "auth_failed"]);`

`ok` / `unparseable` / `agent_failed` / `auth_failed` covers every failure a transport can have: the file was there or it was not, and the fallback behind it already has a name for every way it can come back empty. A fifth value would mean every consumer's `status !== "ok"` branch is now wrong.

### `scripts/verifier.test.mjs` — `let handed = null;`

Through the injected seam, not by guessing the path: whatever `runVerifier` hands `runAgent` is what the real agent is launched with.

### `scripts/verifier.test.mjs` — `test("a project that names no host gets no network key at all", () => {`

--------------------------------------------------------------------------- Network egress — opt-in by host, and the destructive deny that rides with it ---------------------------------------------------------------------------

Granting the reviewer network access is what turns `supabase db reset` from "could not start a local stack" into "dropped the developer's database". The cwd cap is a filesystem cap; it protects nothing about a local Postgres. So the two land together and these tests hold them together.

### `scripts/verifier.test.mjs` — `const config = { roles: { verifier: { network: ["eu.infisical.com", "fonts.googleapis.com"] } } };`

The key name is load-bearing and was wrong once: an earlier cut wrote `network.allow`, which the runtime does not read, so the payload would have been accepted in silence with every gate as denied as before.

### `scripts/verifier.test.mjs` — `const config = { roles: { verifier: { gates: ["supabase"] } } };`

Deny outranks allow in Claude Code, so listing `supabase` as a gate grants `supabase start` and still cannot grant `supabase db reset`.

### `scripts/verifier.test.mjs` — `test("collectReach computes unwired from the project's reachReport at both commits", () => {`

--------------------------------------------------------------------------- The Reach axis's `unwired` list — computed, not asked of the model ---------------------------------------------------------------------------

### `scripts/verifier.test.mjs` — `const dir = mkdtempSync(join(tmpdir(), "afk-reach-"));`

A real repository and two real commits, because the whole mechanic is that the runner can produce the base payload and the review sandbox cannot: the command has to run in a checkout of the merge-base, which needs a second worktree. `cat` stands in for `knip --production --reporter json` so the test stays offline; what it exercises is the two checkouts, not knip.

### `scripts/verifier.test.mjs` — `assert.deepEqual(reach.unwired, [`

The ratchet: `alreadyDead` is unused at BOTH commits and must not appear.

### `scripts/verifier.test.mjs` — `const dir = mkdtempSync(join(tmpdir(), "afk-reach-off-"));`

Absence, not `[]`. An empty list renders as "this epic wired everything it exported", which is a claim no project without the command has earned.

### `scripts/verifier.test.mjs` — `const broken = collectReach({`

A command that cannot produce a payload is the same answer, not a crash.

### `scripts/verifier.test.mjs` — `const report = parseVerifierOutput({`

The authority split, applied to this list. The model is asked for `unwired` by grep as a fallback, and a model that answered `[]` — the easy answer, and the one #365 got away with — must not be able to erase a set-diff the runner computed from two knip payloads.

### `scripts/verifier.test.mjs` — `const PROSE_ONLY = [`

--------------------------------------------------------------------------- #142 — a review with no block still reaches the record ---------------------------------------------------------------------------

Five atlas-workspace closeouts reviewed in prose, emitted no block, and the runner kept none of it. #865's prose held seven numbered findings; the record said `findingsTotal: 0` and every axis rendered `(0)` / `_No findings._`.

### `scripts/verifier.test.mjs` — `const computed = parsed({ text: PROSE_ONLY, raw: PROSE_ONLY, meta: { unwired: [{ symbol: "Real", file: "a.ts" }] } });`

A list the runner computed still wins over anything read out of prose.

### `scripts/verifier.test.mjs` — `const initLine = (session) => '${JSON.stringify({ type: "system", subtype: "init", session_id: session, model: "claude-opus-5" })}\n';`

A transcript that ended on a promise to look later. #878: "The waiter is armed. I'll pick up the test summary when it fires." #896: "Still running. I'll check again when it finishes." Both were harvested as the review.

### `scripts/verifier.test.mjs` — `test("a session that finishes with prose and no report is nudged once for the block", async () => {`

#74: the closeout that read 0 of 47 met, all unknown. Its heredoc to the report path was refused, and it finished with prose and no block, so no wait was ever said and no nudge was sent.

### `scripts/verifier.test.mjs` — `const root = workspace();`

Codex streams carry no session id. A stop without one is not a nudge that failed, and its missing block is already reported as a problem of its own.

### `scripts/verifier.test.mjs` — `const root = workspace();`

A clean review of an epic with no criteria: no summary, no findings, no criteria, and still the review. Nudging it buys a second session over it.

### `scripts/verifier.test.mjs` — `const messages = (raw) =>`

Everything the agent said, as `runVerifier` hands it to the parser.

### `scripts/verifier.test.mjs` — `const raw = transcriptOf([`

A bailing verifier's numbered asks became fixer items.

### `scripts/verifier.test.mjs` — `const S865 = '## Standards`

/tmp/s865.mjs from the #149 review: #865's real layout. Sub-headings under `## Standards` stay standards, a bold pseudo-heading switches axis, and the spec deviations were a markdown table.

### `scripts/verifier.test.mjs` — `const ok = parsed({ meta: { seams: [{ file: "src/shared.ts", tasks: ["657", "661"] }] } });`

An `ok` review keeps the seams its block reported.

### `scripts/verifier.test.mjs` — `["The waiter is armed. I'll pick up the test summary when it fires.", true],`

#878 and #896, verbatim.

### `scripts/verifier.test.mjs` — `["Report written to /tmp/x/report.json. Every gate ran in the foreground; nothing is still running.", false],`

Finished reviews that mention running or waiting.

### `scripts/verifier.test.mjs` — `return '${initLine("sess-f")}${channel === "transcript" ? assistantLine(agentText()) : ""}${streamWith("Still running. I'll check again when it finishes.")}';`

The #149 review's case: a valid report file, then a closing line that the old pattern read as a wait.

### `scripts/verifier.test.mjs` — `writeFileSync(join(bin, "claude"), "#!/bin/sh\nls -a\n");`

Prints its working directory's listing into the stream, which is how this test sees which checkout the agent ran in.

### `scripts/verifier.test.mjs` — `assert.match(readFileSync(args.streamPath, "utf8"), /left-by-session-one/, "the nudge ran in the same checkout");`

Recreating the checkout (`createRoleCwd`) removes it first, marker and all.

### `scripts/verifier.test.mjs` — `const raw = transcriptOf(`

/tmp/ra149.mjs: findings in one message, then "Report above."

### `scripts/verifier.test.mjs` — `const raw = transcriptOf(`

The dominant real shape: numbered findings in the axis messages, then a closing synthesis of `**→ Title.** detail` paragraphs.

### `scripts/verifier.test.mjs` — `test("bullets and table rows count only under a findings heading, and never a verdict row or a clean result", async () => {`

/tmp/over149.mjs and /tmp/sev149.mjs from the second review.

### `scripts/verifier.test.mjs` — `const root = workspace();`

A verifier that quotes a lane's verification.json and then waits: the quoted block is not a review, and the nudge is what returns the blocker.
