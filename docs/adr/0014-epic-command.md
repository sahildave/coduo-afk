# 0014: The epic command

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/epic-e2e.test.mjs`: `import test from "node:test";`

scripts/epic-e2e.test.mjs — the whole epic lifecycle, offline, through the
real `afk epic` CLI.

Every other test file takes one seam. This one takes the WALK: validate →
branch → a `gate: before` that actually blocks → release it → parallel lanes →
serialized integration → a ledger entry that survives as a branch artifact →
a `gate: after` that holds the epic open → acceptance → verifier → closeout →
draft PR. It exists because the first live epic (#3) failed five times in a
row on things every unit test was green about: an env variable leaking into a
check, a transcript bound by recency, and a PR that could never open.

Nothing here touches the network or a model. `gh` and `claude` are shell
scripts on PATH ahead of the real ones, `origin` is a bare repo on disk, and
the worktree root is a temp directory.

### `scripts/epic-e2e.test.mjs`: `const SPAWNED_CHILD_PORT = String(await freePort());`

One port for this file's spawned children, taken from the OS at load.
The call sites are synchronous `spawnSync` helpers, so the await is hoisted.

### `scripts/epic-e2e.test.mjs`: `const EPIC_BODY = [`

301 is human-gated, so a plain `afk epic` must run NOTHING until it is
released. 302 and 303 fan out from it. 303 carries `gate: after`, so the epic
cannot close until a human accepts it.

### `scripts/epic-e2e.test.mjs`: `const UNGATED_BODY = [`

The same epic with no gates at all, so a single `afk epic` invocation carries
it from empty branch to closed.

### `scripts/epic-e2e.test.mjs`: `const FAKE_CLAUDE = '#!/usr/bin/env node`

A builder that behaves: it writes the one file its ticket asks for. The
integrator branch is recognised by the merge instruction in its prompt, the
same way scripts/selftest.mjs's happy path does it.

### `scripts/epic-e2e.test.mjs`: `writeFileSync(`

The fake pull request list answers from a file the fake create call writes, so "does the
PR already exist" behaves the way GitHub does across separate runs — which
is the property `ensureDraftPr` relies on instead of remembering a number.

### `scripts/epic-e2e.test.mjs`: `t.after(() => rmSync(fx.dir, { recursive: true, force: true }));`

Registered before the first assertion, never after the last: a test that
fails half way through must not leave a repo, a worktree tree and a herdr
workspace behind. That is exactly how 1.7GB of /tmp accumulated unnoticed
(docs/findings.md 3.7).

### `scripts/epic-e2e.test.mjs`: `assert.match(fx.git("branch", "--list").stdout, /feat\/300-e2e/, "the branch was created");`

The branch exists, but the gated root ran nothing and its dependants
cannot have started either.

### `scripts/epic-e2e.test.mjs`: `assert.equal(state.tasks["302"].lifecycle, "pending");`

302 and 303 were unblocked by 301 passing, but `--task=` narrows the run
to the released gate: they must not have been dragged in behind it.

### `scripts/epic-e2e.test.mjs`: `assert.equal(state.tasks["303"].lifecycle, "awaiting_acceptance");`

303 is `gate: after` — human work, never a lane. The moment the work it
gates lands it resolves to `awaiting_acceptance` rather than being
dispatched to a builder that cannot satisfy it.

### `scripts/epic-e2e.test.mjs`: `assert.notEqual(onBranch(fx, "file-303.txt").status, 0);`

Nothing built for 303, because nothing was asked of an agent.

### `scripts/epic-e2e.test.mjs`: `const committed = onBranch(fx, LEDGER_RELATIVE);`

The ledger is a BRANCH artifact, not just a working-tree file. `.afk/` is
gitignored in this fixture, which is the hostile half.

### `scripts/epic-e2e.test.mjs`: `const prompt302 = readFileSync(`

And it reached the lane it was tagged for, and no other.

### `scripts/epic-e2e.test.mjs`: `assert.equal(`

303 has no prompt to read: a `gate: after` task is never given a lane, so
`applies_to` narrowing is moot for it and the absence is the assertion.

### `scripts/epic-e2e.test.mjs`: `assert.equal(`

The review runs when the epic STOPS, and an epic parked on a human's
acceptance has stopped. It runs BEFORE the acceptance on purpose: that is
the only order in which it can inform the person doing the accepting.

### `scripts/epic-e2e.test.mjs`: `const created = ghCalls(fx).filter(isPrCreate);`

The regression this pins: the PR hook used to run ONLY at feature-branch
creation, where the branch is identical to its base and GitHub refuses to
open a PR. For an epic that finishes without a restart that was the only
attempt, so epic #3 closed having never opened a PR at all.

### `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

The exact shape that broke the first live epic (#3). The PR hook ran only at
feature-branch creation, where the branch is byte-identical to its base and
GitHub refuses to open a PR — it printed "it will be opened on the next run"
and there was no next run. Every gate here is absent on purpose: one
invocation goes from an empty branch to a closed epic, so if the PR is only
attempted at the start, it is never opened at all.

### `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

The point of the flag, end to end: the branch, `.afk/` and every merge move
into a worktree of the epic's own, and the checkout the operator is sitting
in is on the same branch, with the same content, as before the run.

### `scripts/epic-e2e.test.mjs`: `writeFileSync(join(fx.repo, "scratch.txt"), "mid-edit\n");`

A dirty checkout, because staying out of the operator's way is the promise:
the run must not refuse over it, and must not carry it onto the branch.

### `scripts/epic-e2e.test.mjs`: `assert.equal(fx.git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim(), "main", output);`

The checkout is exactly where it was.

### `scripts/epic-e2e.test.mjs`: `const privateParent = join(fx.epics, readdirSync(fx.epics)[0]);`

The run happened, in the epic's worktree.
In a private parent of its own, so a build path the project writes as
`../something` cannot be shared with a second epic running beside this one.

### `scripts/epic-e2e.test.mjs`: `assert.equal(onBranch(fx, "file-301.txt").status, 0, output);`

Both tasks' work is on the branch, merged in the worktree, visible from the
checkout — one repository, two places to stand.

### `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

The branch used to stay unpushed for the whole run: a human opening the PR
mid-epic saw "2 pending" and no commits, on a run that was half done. Two
lanes here, so a per-merge render is visible as a count — one render per
merge, then one more at the close.

The FIRST of those renders is what opens the PR. Branch creation has no
commits yet and GitHub will not open a PR on an empty diff, so before this
the epic's PR could not exist until the close.

### `scripts/epic-e2e.test.mjs`: `writeConfig(fx.repo, { maxParallel: 2, defaultChecks: ["true"], baselineChecks: [], agent: { command: "claude", timeoutMs: 30_000, runtime: "direct" }, pr: "each" });`

`pr: each` opts into the per-merge push that this test checks (#130).

### `scripts/epic-e2e.test.mjs`: `assert.ok(isPrCreate(renders[0]), renders[0]);`

Opened at the first merge, not at the close: everything after it is an edit.

### `scripts/epic-e2e.test.mjs`: `const remote = spawnSync("git", ["ls-remote", "--heads", "origin", BRANCH], {`

And the commits are actually on the remote, which is what CI would read.

### `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

The body is re-rendered from run state on every refresh and never read
back, so a closeout written there is overwritten with nothing to show it
existed. Five epic reflections reached that separately.

### `scripts/epic-e2e.test.mjs`: `assert.equal(comments.length, 2, 'expected the run account and the reflection:\n${ghCalls(fx).join("\n")}');`

Two: this one, and the reflection that follows it.

### `scripts/epic-e2e.test.mjs`: `assert.equal(ghCalls(fx).filter((call) => commentedIssue(call) === String(EPIC_NUMBER)).length, 1);`

The issue comment still happens; the PR comment is additional, not a swap.

### `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

Reflections live in the RUNNER's repository, one folder per project, which
is where the operator already keeps them — not on the project's branch.
They are also their own comment: the run account above is about the CODE
and is read before merging, this is about the RUN and is read when the same
thing goes wrong again.

### `scripts/epic-e2e.test.mjs`: `const path = join(fx.reflections, "e2e", 'epic-${EPIC_NUMBER}.md');`

Written where the operator keeps them, under the REPO's name, not the
checkout's directory name — those differ once `--worktree` is in play.

### `scripts/epic-e2e.test.mjs`: `assert.match(written, /state\.json/, written);`

It read the evidence the runner staged, not the project — the run state and
the orchestrator log are there under their plain names.

### `scripts/epic-e2e.test.mjs`: `assert.equal(fx.git("status", "--porcelain").stdout.trim(), "", "the reflection dirtied the project");`

Nothing of it reached the project's branch or its working tree.

### `scripts/epic-e2e.test.mjs`: `const withFixtureEnv = async (fx, body) => {`

--- #292: per-task builder routing, in-process ------------------------------
runAuto against the fake fixture with the env the spawned runs get, and a
builder seam, so no test reaches a real provider or the real quota service.
The routing assignment is seeded into `.afk/state.json`, which is where the
router writes it.

### `scripts/epic-e2e.test.mjs`: `const routedRun = (fx, { maxParallel = 1, retries = 0, tasks, quotaProbe, builder, jevKey = null, jevFetch, jevTimeoutMs, providerQuotaProbe, routing }) => withFixtureEnv(fx, () => runAuto({`

`jevKey` defaults to none, so these runs never reach the real Jev even when
the shell running them holds a key; #294's tests pass a fake transport.

### `scripts/epic-e2e.test.mjs`: `for (const [label, maxParallel, tasks, expectedDuringWait] of [`

#292 defect 1. The quota read never answers while the test watches; only
after the window closes does the test release it. A waiting task keeps
winning its own pick, so the leak shows only when an EARLIER task becomes
runnable mid-wait: here 397's rate-limit retry comes due one second in.

### `scripts/epic-e2e.test.mjs`: `return { outcome: "rate_limited", verification: { rateLimited: true, agentExitCode: 1, producedFiles: [], checks: [] }, rateLimit: { resetsAt: (Date.now() - 29_500) / 1000 } };`

Due again after the runner's 1s minimum: inside 401's wait.

### `scripts/epic-e2e.test.mjs`: `test("a failed quota read sends that lane to Claude Opus and the next Codex lane reads again", { timeout: 120_000 }, async (t) => {`

#292 defect 2: a failed read decides that one lane; the next lane reads again.

### `scripts/epic-e2e.test.mjs`: `test("a retry whose worktree reset fails marks the lane infra_failed instead of throwing", { timeout: 120_000 }, async (t) => {`

A retry whose worktree reset throws something other than a full disk fails
that lane as infra; it does not kill the run.

### `scripts/epic-e2e.test.mjs`: `rmSync(worktree, { recursive: true, force: true });`

`git reset --hard` in a directory that is gone: the reset throws.

### `scripts/epic-e2e.test.mjs`: `for (const [label, failure, reason] of [`

#292: exhaustion or a dead login on a Codex lane is retried on Claude Opus
within the ordinary builder retry budget; both attempts' models are kept.

### `scripts/epic-e2e.test.mjs`: `const ROUTINE_ANSWERS = { sensitive: 0.05, format: 0.05, shared_interface: 0.1, unknown_cause: 0.05, pattern_named: 0.9, concrete_criteria: 0.9, scope: 0, scopeConfidence: 0.9 };`

--- #294: the tier router, in-process ---------------------------------------
A fake Jev that answers every ticket with one set of probabilities, and a
fake two-provider quota read. Nothing reaches the network.

### `scripts/epic.mjs`: `import { infisicalBlocker } from "./infisical.mjs";`

scripts/epic.mjs — the bridge from a GitHub epic to a running DAG.

  afk validate <id>   fetch, parse, validate, print. Creates NOTHING.
  afk epic <id>       the same, then branch, draft PR, state, and runAuto.
  afk epic <id> --task=<t>   the same, releasing one human gate and running
                             only that task. See cliEpic for why it re-validates.

scripts/epic-spec.mjs is pure and offline: it parses the `afk:` block, checks
the schema, and does the graph math. This file owns everything that needs a
process — `gh` for the epic and its sub-issues, `git` for the branch — plus
the map→array translation into the DAG shape declared in scripts/lib.mjs.

docs/epic-schema.md, "No local copy of the spec": the DAG is fetched at start
and held in memory. Nothing here writes a spec file, and `afk validate` writes
nothing at all — it is the acceptance path and must stay side-effect-free.

### `scripts/epic.mjs`: `const byIssueNumber = (a, b) => {`

Issue numbers sort numerically; anything else falls back to string order so a
non-numeric id can never crash the sort.

### `scripts/epic.mjs`: `export const epicToDag = (spec, issues, config, epic = {}) => {`

Turn a parsed `afk:` block plus its child issues into the in-memory DAG that
`runAuto` takes.

The block is a mapping keyed by issue number and carries dependencies only;
`title` and `body` come from the child issues, because docs/epic-schema.md
keeps the specification text on the issue and out of the block.

  tasks: { "204": {...} }  →  tasks: [{ id: "204", ... }]
  depends_on               →  dependsOn
  gate: before             →  humanGated: true

`checks` falls back to `config.defaultChecks`; `allowedPaths` is repo-wide
advisory scope until derivation at admission lands (docs/deferred.md).

@param {object} spec parseEpicBlock output
@param {{number: number|string, title: string, state: string, body: string}[]} issues child issues
@param {object|null} config .afk-setup/config.yaml, or null when the project has none
@param {{number: number|string, title: string}} epic
@returns {{epic: object, branch: string, tasks: object[]}}
@throws {EpicBridgeError} carrying every problem at once, each naming a task id

### `scripts/epic.mjs`: `const tasks = ids.map((id) => {`

A task whose resolved `checks` list is empty reaches integration and merges
having run nothing. Whether the list is empty because .afk-setup/config.yaml has no
`defaultChecks` key or because it sets an empty one is not a distinction
worth drawing — the lane is ungated either way. Same rule as `normalizeDag`
in scripts/auto.mjs, so the epic path and the `--dag=` path admit exactly
the same tasks. `config === null` means no .afk-setup/config.yaml was found at all,
which `afk validate` tolerates so it stays useful in an unconfigured repo.

### `scripts/epic.mjs`: `const withLaneChecks = (checks, spec) => [...new Set([...(checks ?? []), ...(spec.laneChecks ?? [])])];`

Copied, not aliased: without the spread every defaulted task shares ONE
array with .afk-setup/config.yaml, so one downstream mutation would rewrite the
stack config and every other task's gate at once.

### `scripts/epic.mjs`: `allowedPaths: ["**"],`

v1 ships repo-wide advisory scope; derivation at admission is deferred.

### `scripts/epic.mjs`: `...(entry.gate === "after" ? { gateAfter: true } : {}),`

`gate: after` — the task runs and integrates unattended, and the EPIC
then waits for a human to accept it. Lane L owns everything downstream;
this line is the whole of the epic path's part in it.

### `scripts/epic.mjs`: `export const rootWidth = (dag) =>`

Tasks with no dependencies — the widest the run can ever be at tick one.

### `scripts/epic.mjs`: `export const effectiveMaxParallel = (config, spec, dag) => {`

The epic's `max_parallel` caps `.afk-setup/config.yaml`'s `maxParallel`; it never
raises it (docs/epic-schema.md:53).

With a DAG, the CONFIG value is also raised toward the root width. That value is
a project-wide default, and a default below the number of tasks that are ready
at tick one just makes a root task queue behind a slot it never needed: one run
idled a root for 34 minutes, another took 1,292s against a ~712s critical path.
The raise is bounded by this machine's cores — the same ceiling `over_subscribed`
warns about below — and never lowers a config the operator set high. An epic's
own `max_parallel` is a deliberate per-epic lever and is still the last word.
@returns {number|null} null when there is no config to cap

### `scripts/epic.mjs`: `const shapeOf = (dag) =>`

---------------------------------------------------------------------------
Seam 2: the restart shape guard (docs/epic-schema.md failure mode 4)
---------------------------------------------------------------------------

### `scripts/epic.mjs`: `const shapeOf = (dag) =>`

Shape is ids, edges and gates. Deliberately NOT titles or bodies: a retitled
issue must not halt a six-hour run, and the spec text is not graph shape.
Reads a live DAG and the `dagShape` persisted in .afk/state.json identically.

### `scripts/epic.mjs`: `...(task.gateAfter ? { gateAfter: true } : {}),`

Key-only-when-true, deliberately: the hash of every graph without a
`gate: after` is byte-identical to what it was before this field
existed, so the upgrade itself refuses no in-flight run. Present so
that *removing* a gate mid-run is refused like any other shape change.

### `scripts/epic.mjs`: `export const graphShapeHash = (dag) =>`

A stable fingerprint of the graph's shape, recorded in `.afk/state.json` at
run start and recomputed from the re-fetched epic on every restart.
@returns {string} sha256 hex

### `scripts/epic.mjs`: `export const addedTasksOnly = ({ recorded, recordedHash, current }) => {`

The ids a changed graph adds, or null when it changes anything else. The recorded
tasks, read out of the new graph, must still hash to what the run recorded, so a
lost task, a changed edge or a changed gate on any of them gives null. A new task
may depend on anything; a recorded task may not start to depend on a new one.

Fails closed. A wrong refusal costs a human one look; a wrong acceptance builds on
a passed task whose inputs changed. So a recorded graph that is missing, or that
does not match its own hash, is null too: against no graph at all, every task
would read as added.

### `scripts/epic.mjs`: `export const describeShapeChange = (before, after) => {`

Say what changed, in the terms a human debugs in. "task 207 is no longer in
the epic" beats "graph shape changed".
@returns {string[]} one line per structural change; empty when unchanged

### `scripts/epic.mjs`: `export const fetchEpic = ({ repo, number, exec = run }) => {`

Fetch the epic and every page of its sub-issues, over REST. Read-only: only `gh api` GETs.
A Claude Code cloud session's GitHub proxy answers 403 to GraphQL, which `gh issue view`
uses too, so the run path has REST calls only, on every machine. Callers still get upper-case
states and a string body. A sub-issue page that cannot be read throws: a short list would
read as "the epic does not own this ticket". REST answers an issue read with a pull request
of the same number, so that is refused by name.

### `scripts/epic.mjs`: `export const branchStatusOf = ({ root, branch, baseBranch = "main", exec = run }) => {`

Whether the feature branch already exists, and whether its history has
diverged from the base. A branch that is a descendant of the base is a
resumable run; one that is not is somebody else's work under the same name.

### `scripts/epic.mjs`: `const CRITERIA_HEADING = /^[ \t]*(?:#{1,6}[ \t]*|\*\*)(?:acceptance criteria|done when)\b/im;`

A ticket's acceptance criteria, as text, or null when it states none.

Both headings real tickets use: `## Acceptance criteria` from the
ticket-writing skill, and the `**Done when**` line the same skill ends its
phases with. Null rather than '' when neither is there, because "named in the
criteria" and "we cannot see any criteria" carry different weight — only the
first is worth refusing a whole epic over.

### `scripts/epic.mjs`: `return section.replace(DANGLING_BOLD_CLOSER, "").trim() ? section : null;`

A heading with nothing under it states no criteria as surely as a missing
one — the #29 guard keys on `=== null`, so a whitespace-only section has to
resolve to null or it slips straight through. The `**Done when**` form only
matches its opening `**`, so strip the dangling closing marker before asking
whether anything real is left.

### `scripts/epic.mjs`: `export const protectedPathsNamed = (text, protectedEdits = DEFAULT_PROTECTED_EDITS) => {`

The protected paths a piece of ticket text names, and no builder may edit.

Epic #3's #18 required a new test script "added to the `test` script in
`package.json`". The builder did exactly that; the runner reverted it as a
manifest edit; the old chain ran green and the task was marked `passed` over a
file that had never executed. `revertedProtected` recorded the fact and
nothing read it — so the criterion was unsatisfiable, silently, at the one
moment fixing it was still free.

A path is only unsatisfiable when `protectedEdits` grants the builder NO keys
on it. `package.json` now carries `[scripts]`, so the ticket that started this
validates clean; a lockfile, `AGENTS.md` or anything under `.afk-setup/` still
cannot be done by a lane at all.

### `scripts/epic.mjs`: `const keys = protectedEdits?.[path];`

A file the project lets builders edit is ordinary work, whatever the
revert list says. Same test as `allowedProtectedEdit`: an entry with no
keys grants nothing.

### `scripts/epic.mjs`: `export const escapeHatchBullets = (criteria) =>`

The criteria bullets that hand a builder a choice of what to do.

#169's criterion said duplication must be "accepted with a stated reason **or**
avoided by design". The lane took the second branch, shipped a comment-only
diff plus a test pinning the bug as correct, and passed every gate honestly.
An `or` at the top level of a bullet is an escape hatch and a well-behaved
agent will use it.

Narrow on purpose. Only top-level bullets — an `or` in an indented sub-bullet
is elaborating a parent that already said what to do — and inline code is
stripped first, so a bullet about `a or b` as a token is not a finding. The
result can only ever be a warning: "returns 404 or 410" is a legitimate
criterion and no epic should be stranded over one.

### `scripts/epic.mjs`: `const SOURCE_EXTENSION =`

---------------------------------------------------------------------------
The gate that measured a file no lane touched
---------------------------------------------------------------------------

Epic 56 on gitproj-demo ran four lanes. Every lane gate and every integration
gate — eight of them — was `node src/greet.js`, the project's `defaultChecks`.
No ticket in the epic touched `src/greet.js`. The board went green, over a
false README and a test asserting the wrong invariant, because the gate had no
relationship to the change. `defaultChecks` is a project-wide constant written
once and nothing has ever read it against what an epic actually modifies.

### `scripts/epic.mjs`: `const SOURCE_EXTENSION =`

A token is a path when it says so itself: it carries a `/`, or it ends in an
extension source files actually use. Nothing else — `npm`, `test`, `--fix` and
`1.0.0` are words, and treating a word as a filename would put a false "your
gate is broken" on every project that runs `npm test`.

### `scripts/epic.mjs`: `const BRANCH_SHAPED = /^(?:origin|upstream|refs|feat|feature|fix|hotfix|chore|salvage|afk)\//;`

A git ref, not a file: `feat/merge-search-into-palette`, `origin/feat/…`,
`salvage/664-c39db3bd`, `afk/task-12`. Branch names reach ticket prose
constantly, and every one used to become a claimed path.

### `scripts/epic.mjs`: `const WORD_SEGMENTS = /^(?:\d+|[A-Z][a-z]+)(?:\/(?:\d+|[A-Z][a-z]+))+$/;`

`401/403`, `Close/Reopen`, `Preview/Production`: a slash meaning "or" between
numbers or between capitalised words.

### `scripts/epic.mjs`: `const ALTERNATIVE_WORDS = new Set([`

The same "or" between lowercase words, which cannot be told from `src/lib` by
shape: `null/empty`, `local/staging/prod`, `read/write`. A token counts as one
only when EVERY segment is on this list, so `src/lib` and `tests/unit` pass.

### `scripts/epic.mjs`: `const SELF_CLOSING_TAGS = new Set(["br", "hr", "img", "input", "meta", "link", "wbr", "col", "area", "base", "embed", "source", "track", "param"]);`

A self-closing HTML tag's name: `<br/>` written without its `<`, in backticks.

### `scripts/epic.mjs`: `const LOWERCASE_PATH = /^[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;`

Lowercase only, so `projectId/board` is not a path and `src-tauri`,
`tests/unit` and `src/features/settings` are.

### `scripts/epic.mjs`: `export const checkPaths = (command, { declared = false } = {}) => {`

The paths a check command names, as far as they can be known from its text.

A shell command's real read set is undecidable from here — `npm test` names
nothing at all — so this returns [] rather than guessing, and every caller
treats [] as "no evidence" rather than "covers nothing".

Prose goes through here too (`epicModifiedPaths`), and prose uses `/` for
"or" as often as for a directory. Every path this keeps can clash with
another epic's in `epicScopeClashes`, where `p` overlaps any `p/…`, so a
token without a source extension is kept only when its shape says directory:

 - `./x`, always;
 - a single segment written `x/` and followed by a glob or a closing
   backtick (`src-tauri/**`, `locales/*.json`, `` `scripts/` ``), and not
   preceded by `<` — so `<br/>` gives no `br` and `/p/$projectId` no `p`;
 - two or more lowercase segments (`src/lib`, `tests/unit`) that are not all
   "or" words (`null/empty`, `local/staging/prod`).

Branch-shaped refs, all-number or all-capitalised segments and a bare `.ts`
never count. What still slips through is a mixed-case directory named
without a slash; that fails toward silence, which the callers read as "no
evidence" (#145).

`declared` is for a ticket's "Allowed paths" section (`ticketPaths`), which is
a list of paths and not prose. There a `.swift` file counts, and so does a
folder with capitals written as a glob (`apps/Reader/**`) or alone in
backticks. `View+Extras.swift` keeps its whole name. An unquoted path counts when it stands alone and ends in
`/` or a file extension, or starts lowercase and has a capital
(`apps/CalmReader`): a missed path narrows the closeout fix pass to the rest of
the list and sets a good fix aside. `and/or` and `Preview/Production` count
neither quoted nor unquoted. Without it a Swift builder got its own app's AGENTS.md as a
pointer. Other callers do not pass it: landing's one-way-door check and the
epic clash check read prose, and their answers stay as they were.
@returns {string[]} sorted, deduplicated

### `scripts/epic.mjs`: `const splitCutPatterns = (text) => {`

`checkPaths` stops at `[`, `(`, `$` and `*`, so `src/app/[id]/page.tsx` gave
`src/app` and `src/**/*.test.ts` gave `src`: the ticket allowed the whole folder and a
stray edit there was recorded as inside. These paths are taken out of the text first
and kept as written; `globToRegExp` reads brackets literally. A token with any other
character in it (a URL, a list in one pair of backticks) still goes to `checkPaths`.

### `scripts/epic.mjs`: `const leadingRootNames = (text) =>`

`Dockerfile` has no slash and no known extension, so nothing about its shape says
path. Its place does: quoted, at the start of a line in a list of paths. Later in the
line it is prose (`` for the `Button` component ``).

### `scripts/epic.mjs`: `const withZeroDepth = (pattern) => {`

`globToRegExp` wants a folder for `**/`, so `src/**/*.test.ts` alone would list
`src/a.test.ts` as a stray. The shorter pattern is added here because changing the
matcher would also change what the config's globs mean.

### `scripts/epic.mjs`: `const expandBraces = (text) =>`

A backticked `apps/{calendar,email}/web/**` in "Allowed paths" becomes one path
per alternative. Read as it stood it gave `web`, which names no app, so the
builders of coduo-swiftui-apps #213 and #215 lost their apps' rules.

### `scripts/epic.mjs`: `if (!path || BRANCH_SHAPED.test('${path}/')) continue;`

`${path}/`, so a bare `origin/` or `feat/` is a branch prefix too, not a
directory. After `@` it is a scoped package (`@tauri-apps/*`, `pnpm
--filter @app/web`); after `\` it is the inside of a regex (`\bcargo\b`).

### `scripts/epic.mjs`: `if (!base.startsWith(".") || base.slice(1).includes(".")) found.add(path);`

`.ts` on its own is an extension someone mentioned, not a file.

### `scripts/epic.mjs`: `if (token.endsWith("/") && before !== "<" && before !== "/" && !SELF_CLOSING_TAGS.has(path)`

Not after `/` either: then it is the tail of something longer, like
`/p/$projectId` or the regex `/^src\/lib/`.

### `scripts/epic.mjs`: `const pathsOverlap = (a, b) =>`

`a` and `b` name the same work when they are the same path or one contains the
other — `test/` gates `test/smoke.test.mjs`.

### `scripts/epic.mjs`: `const REPO_WIDE = new Set(["**", ".", "./", "/", "*"]);`

A claim that covers the whole repository. `**` is the runner's own repo-wide
advisory scope (scripts/auto.mjs `allowedPaths` defaults to it), and it is the
OPPOSITE of `[]`: empty means "no evidence", `**` means "everything". Reading
a glob as "claims nothing" is exactly how one lane silently swallows another's
files, so it gets its own branch below rather than falling through the
path-by-path comparison, where `**` matches no literal path at all.

### `scripts/epic.mjs`: `export const epicScopeClashes = (mine, others) => {`

Files this epic and a concurrently-running epic on the same clone both claim.

`afk epic --worktree` lets two epics run at once against one clone and nothing
reconciles their scopes. The runner enforces scope per FILE and never per
region inside it, so two epics that both name `locales/en.json` — #388 owning
`agents.*` and #389 owning `compose.*`, disjoint on paper — put two lanes on
two branches editing one file, and the first thing that notices is the merge.

Empty on either side is silent: prose is a heuristic and an epic whose tickets
simply do not name their files must not be nagged, the same rule
`unrelatedChecks` follows. A repo-wide claim is not empty and clashes with
everything.

@param {string[]} mine this epic's claimed paths
@param {{id: string, branch?: string, root?: string, paths: string[]}[]} others
@returns {{id, branch, root, paths: string[], repoWide: boolean}[]}

### `scripts/epic.mjs`: `const shared = repoWide`

Under a repo-wide claim every path is shared, so the evidence worth
printing is what the other epic said it owns, not an intersection.

### `scripts/epic.mjs`: `export const epicModifiedPaths = (epic) => {`

The paths this epic says it will modify, in the only form available at
validate time: prose.

`allowed_paths` is derived at ADMISSION against the live tree
(docs/epic-schema.md:109) and does not exist yet here, so the signal is the
union of path tokens named in the epic body and in every child issue body —
the same token scan `protectedPathsNamed` already trusts for a hard error.
The epic's own `afk:` block is cut out first: a task's `checks:` command lives
there, and counting the file it gates as a file the epic modifies would
silence exactly the case this exists for.

Prose over-names as often as it under-names. For `unrelatedChecks` an extra
path only makes the check quieter; for `epicScopeClashes` it is a false
clash, which is why `checkPaths` drops tokens that do not say they are paths.
@returns {string[]} sorted, deduplicated; empty means "no evidence"

### `scripts/epic.mjs`: `export const unrelatedChecks = (dag, modifiedPaths) => {`

The resolved check commands that name paths and reach none of the epic's work.

Judged per task over its WHOLE `checks` list — a task's own `checks:` override
`defaultChecks`, and a lane with a second gate that does reach the change is
not blind. Silent whenever there is nothing to go on: a command naming no
path, an epic naming no paths. A warning without evidence is worse than the
bug. Grouped by command, not by lane: eight identical gates are one fact.
@returns {{command: string, paths: string[], taskIds: string[]}[]}

### `scripts/epic.mjs`: `export const validateEpic = ({ epic, config, branchStatus, liveEpics = [], hasFeatureMap = true }) => {`

The whole of `afk validate`, as a pure function of a fetched epic.

Runs `validateEpicSpec` (Lane B's offline tier) and then the two checks it
deliberately could not make — every task key is a real OPEN sub-issue of this
epic, and `branch` does not already exist with divergent history.

@param {{number, title, body, children}} epic
@param {object|null} config .afk-setup/config.yaml, or null when absent
@param {(branch: string) => {exists: boolean, divergent?: boolean, sha?: string}} branchStatus
@returns {object} a report; `ok` is the exit decision

### `scripts/epic.mjs`: `warnings.push({`

The run-time half of a check whose setup-time half is prose. `roles:` is
written once, by hand, at setup — and setup can skip that step silently:
the step fires on the repo already having `.afk-setup/` or `.afk/`, which
a repo being set up for the first time does not, by definition. Nothing
downstream then complains, because a lane with no skill grounding runs
perfectly well and merely invents plausible skill names that fail as "no
such skill".

A WARNING, never a refusal. Four repos in this estate run today with a
config and no `roles:` key — NoteBoard1, quillnote, riverbend,
trip-journal-demo — and refusing would break four working repos to
enforce a preference.

### `scripts/epic.mjs`: `if (!hasFeatureMap) {`

Verifier Step 1d reads the feature map and skips without one, so no lane's
journeys get checked. A WARNING: most repos in this estate have none yet.

### `scripts/epic.mjs`: `for (const message of preflightConfigErrors(config))`

`preflight:` is a closed block (#180): an unknown key is a typo that would
otherwise run no probe. Checked here, offline — validate runs no probe.

### `scripts/epic.mjs`: `if (errors.length > 0) return report;`

Everything below reads the graph, which only holds together once the schema
does. Bailing here keeps a dangling reference from surfacing as a crash.

### `scripts/epic.mjs`: `const children = new Map(`

The two checks scripts/epic-spec.mjs is explicit about leaving to this layer.

### `scripts/epic.mjs`: `const criteria = child ? criteriaSection(child.body) : null;`

Two severities for one scan, and the split is the whole usability of it.
A protected path in the ACCEPTANCE CRITERIA is work no lane can do, so it
is a refusal while the fix is still a ticket edit. The same path in the
surrounding prose — "follow the conventions in AGENTS.md" — is an ordinary
thing for a ticket to say, and hard-failing an epic over a pointer is how
a validator becomes something people work around.

### `scripts/epic.mjs`: `if (child && criteria === null) {`

A child with NO criteria section is the other half of the same problem.
#169 passed every gate over a comment-only diff because its ticket named
nothing to check: with no criteria the closeout verifier is diff-only and
says so itself, reviewing the change against itself. Refusing here costs a
ticket edit; the alternative costs a full billed run.

### `scripts/epic.mjs`: `const hatches = criteria ? escapeHatchBullets(criteria) : [];`

The other half of #169, and the half that costs a whole billed run: a
criterion the lane can satisfy by choosing the cheap branch. A warning,
never an error — "returns 404 or 410" is a legitimate bullet, and the
check exists to put the pattern in front of the human who is standing
here now, not to arbitrate it.

### `scripts/epic.mjs`: `if (child) {`

A person asked for inside a lane, a whole suite named as a lane gate
(scripts/criteria-lints.mjs). Same error/warning split as above.

### `scripts/epic.mjs`: `const lints = epicLints({ epic, spec, config });`

User stories no child carries, and one-way doors crossed without a gate.

### `scripts/epic.mjs`: `report.forecast = buildForecast({ spec, launch });`

The stop forecast (scripts/forecast.mjs): pure, from the spec and the launch
status. The releases are read here, after the spec has parsed, so an epic refused
earlier costs no call. The deprecated `launchStatus` key is only compared, so
the config loader stays as it is.

### `scripts/epic.mjs`: `for (const entry of error.errors) {`

The membership errors above already named these; keep the bridge's own.

### `scripts/epic.mjs`: `const modified = epicModifiedPaths(epic);`

Needs the DAG, because `checks` is only resolved against `defaultChecks`
there. A warning, never an error: the path scan is a heuristic over prose,
and an epic whose tickets simply do not name their files should not be
refused over it.

### `scripts/epic.mjs`: `report.modifiedPaths = modified;`

Warn, at the one moment a human is present. Not a refusal: the path scan is
prose, two epics may legitimately share a file, and there is no override to
offer. Not a hold either — see the note above `epicScopeClashes` and
docs/failure-modes.md R17. `report.modifiedPaths` is published for the same
reason the other epic's paths were: the next epic to start reads it back out
of `.afk/state.json`.

### `scripts/epic.mjs`: `const effective = effectiveMaxParallel(config, spec, report.dag);`

The machine-derived half of the parallelism story, and it needs the DAG, so
it sits below the bridge. `MAX_PARALLEL_CEILING` in scripts/epic-spec.mjs is
a portable typo guard and deliberately knows nothing about this host; this is
the place that does. Warnings, never errors: over-subscribing is slow, not
wrong, and the operator may know something `cpus().length` does not.

### `scripts/epic.mjs`: `export const renderValidation = (report, { unattended = false } = {}) => {`

The human rendering of a validation report. `--json` prints the report itself.

### `scripts/epic.mjs`: `export const parseDelegateFlags = (flag, args) => {`

The delegation flags (#188), parsed. Pure, so the CLI and its test read the
same thing. Shape checks only: whether each id is a \`gate: after\` task is
\`mergeDelegations\`' question, asked once the DAG is known.

@param {(name: string) => string|null} flag
@param {string[]} args

### `scripts/epic.mjs`: `export const featureMapExists = (root) => {`

The map lives at docs/feature-map.md, or one per package one level down
(coduo-games: game-blocks/docs/feature-map.md).

### `scripts/epic.mjs`: `export const loadReport = ({ root, repo, number, baseBranch, bodyPath, takeOver = false }) => {`

`--epic-body=<path>` substitutes a local file for the epic's body while still
fetching the real epic and its real sub-issues. It exists so `coduo-tickets`
(and this build's acceptance evidence) can check a block against live issue
numbers *before* writing it back to the epic. It never writes anything.

### `scripts/epic.mjs`: `liveEpics: liveEpics({ root, exclude: number }),`

Every OTHER epic running against this clone right now. Read here rather
than inside `validateEpic` so that function stays a pure function of a
fetched epic; this is the only caller that has a checkout to look at.

### `scripts/epic.mjs`: `const startedTasks = (root) => {`

The semantic tier (docs/epic-schema.md, "Validation"). One read-only agent
session, and the last thing that can refuse a run for free.

It runs only when the deterministic tier passed — a report whose graph did not
even resolve gives a reviewer nothing to be semantic about, and paying tokens
to be told again about a cycle is the definition of an expensive "no".

`runDir` is where the prompt and the transcript land. `afk epic` owns `.afk/`
so it puts them there; `afk validate --plan-review` must leave the repository
untouched, so it uses a directory outside it.

`started` is the one thing the reviewer's verdict needs that the DAG does not
carry: an `unsatisfied_criterion` blocks while the repair is still free, and
the repair — putting the criterion back on the task — stops being available
once that task has run. The DAG holds shape only, so the lifecycles come from
`.afk/state.json`, the same split the rest of the runner uses. A fresh epic has
no state file and every task is pending, which is exactly right.

### `scripts/epic.mjs`: `export const planReview = async ({ root, runRoot = root, started = startedTasks(runRoot), config, epic, report, instructions, runDir, quiet, repo, exec }) => {`

`repo` names the carry-forward store (scripts/plan-review.mjs), which lives
outside the repository. A kept `needs_human` finding joins the stop forecast
here, after the review and before anything reads the forecast: the
`--unattended` check, the launch row and the hand-over to the Runner.

### `scripts/epic.mjs`: `const outcome =`

`--plan-review` is opt-in and nothing else turns it on, because plain
`afk validate` is the offline, token-free, auth-free acceptance path: it
must stay usable with no LLM at all, and must keep creating nothing inside
the repository. With the flag it starts one read-only agent and writes its
transcript to a throwaway directory outside the working tree.
`--unattended` does not turn it on: `afk epic` reviews at launch and refuses
there, and paying here as well ran the review twice per launch.
The carry-forward store it reads and writes is outside the repository too.

### `scripts/epic.mjs`: `const cliEpic = async ({`

`afk epic <id>` — and, with `--task=<id>`, the release of one human gate.

Releasing a gate re-validates the epic. Deliberately, and by taking exactly
the same path as a plain restart.** The reasoning, since it is the one design
call here:

  1. There is no choice about re-*fetching*. docs/epic-schema.md, "No local
     copy of the spec": the DAG lives in memory for the life of a process and
     is never written to disk. A release is a new process, so the only place
     it can get a DAG to hand `runAuto` is GitHub. That is precisely why
     releasing a gate needed the `afk validate --json` → temp file → `afk run
     --dag=` workaround this flag removes.
  2. Given the fetch, validating it is free — scripts/epic-spec.mjs is pure
     and offline — and it buys the failure-mode-4 guard: `runAuto` compares
     `graphShapeHash` against `.afk/state.json` and refuses when the graph
     moved. So a child issue closed while the human was deciding stops the
     release instead of resuming into a stale shape. The workaround this
     replaces had that property too, by accident; this has it by construction.
  3. Everything else below — plan review, branch, draft PR — runs unchanged,
     because a release IS a restart with one task released, and a second path
     with weaker guarantees is how the two drift apart. The cost is one short
     read-only plan-review session per release, which is a human-paced action.
     Recorded so it is a known price and not a surprise: a plan review that
     refuses will refuse the release too.

The gate itself is released inside the scheduler, not here: `explicitTaskId`
is the only thing that makes `runnableTasks` ignore `humanGated`
(scripts/scheduler.mjs), and it also narrows the run to that one task.

### `scripts/epic.mjs`: `restart = null,`

`{ attempt, … }` on a process an auto-restart started (#146), else null.

### `scripts/epic.mjs`: `const explicit = explicitTaskId ? normalizeId(explicitTaskId) : null;`

A `--task=<id>` naming a task this epic does not have is a typo, and the
cheapest possible place to say so is here — before the plan review spends a
session and before anything is created. `runAuto` refuses it too, but only
after all of that has already happened.

### `scripts/epic.mjs`: `{ const checked = mergeDelegations({`

A delegation of a task that is not \`gate: after\`, or with no condition, is
refused here, before anything is created. \`runAuto\` asks again against
the delegations already in state, which only it can read.

### `scripts/epic.mjs`: `{ const { herdrRefusal } = await import("./auto.mjs");`

---------------------------------------------------------------------
Preflight. Everything here is free, offline and deterministic, and none of
it can be influenced by the plan review or the branch below — so it runs
FIRST. `runAuto` repeats both of these checks, but it is the last thing
this command reaches: three failed starts in one live epic meant three paid
plan-review sessions billed for a run that never scheduled a task, and a
dirty tree refused a run only after the feature branch had been created.
---------------------------------------------------------------------

### `scripts/epic.mjs`: `{ const { herdrRefusal } = await import("./auto.mjs");`

The FIRST thing in the preflight, because it is the cheapest refusal this
command has: Codex on the herdr runtime cannot work at all, and every line
below spends something — a paid plan-review session, a branch, a draft PR.
`runAuto` repeats it for the operator who ran `afk auto` directly.

### `scripts/epic.mjs`: `const { exitAfterFatal, restartAfterFatal, restartBudget } = await import("./restart.mjs");`

`autoRestart` is read now, so a typo refuses before anything is spent
rather than at the first fatal hours in (#146).

### `scripts/epic.mjs`: `const runRoot = useWorktree ? epicWorktree(root, report.epic.id) : root;`

With `--worktree` the run does not touch this checkout, so its state is the
operator's business and not this command's — that separation is the whole
point of the flag. What must be clean is the tree the integrator commits
into, which is the epic's own worktree: absent on a first run, and worth
checking on a restart into one left mid-edit.

### `scripts/epic.mjs`: `const elsewhere = pr === PR_OFF || takenOver ? null : branchElsewhere({ root, branch: report.branch, epicId: report.epic.id, savedStateRerun });`

Starting on an epic branch that origin has and this clone lacks would cut a new branch from
the base and end in a rejected push, so it is always refused. Asked before the plan review, so
the refusal costs nothing.

The missing branch says nothing about the run, so the message goes by the saved state, read
from this checkout and from the epic's own worktree. State here (the PR merged on github.com
and the local branch deleted): fetch the branch and rerun. State in the epic's worktree: check
the branch out there too, or `createEpicWorktree` refuses the detached worktree. No state here: the runner cannot
tell a run that never started from one that ran elsewhere or lost its state, so it names each
case with its own way out. Fetching is wrong for the last two, because without the state the
finished tickets are built again. Lost state is what `--take-over` is for. Deleting the remote
branch is offered only for lost state, because it discards the commits.

With `pr: off` the runner never pushes the branch, so origin is not asked.

A failed origin lookup fails CLOSED. The worse error is hours of paid lanes on a branch that
cannot be pushed; a wrong refusal costs one rerun, and the same command has just read the epic
from GitHub. A repo with no `origin` has nowhere for the branch to be, so it starts.

### `scripts/epic.mjs`: `if (takeOver && stateRoot) {`

`--take-over` continues an epic whose machine is gone, in a clone with no saved run state. The
runner cannot see whether the other machine is alive: a quiet branch may be a long build. So it
never continues on its own, and the owner says it with a flag typed for that one run. A config key
or an environment variable would stay set and answer for the next epic too.

Nothing claims the branch on origin. If the other machine does come back, no push is forced, so
whichever machine pushes second is refused and reports its delivery as failed. No commit is lost.

With saved state here the flag does nothing, because the state knows more than the branch does. It
must not refuse either: an auto-restart reruns the same command line.

### `scripts/epic.mjs`: `const baseMayHaveMoved = takeOver || tookOverHere(root, number);`

A fresh clone has today's base, and the epic's branch was cut from an older one, so
`branch_divergent` would refuse the first rerun of nearly every taken-over run, an `--accept`
included. The check stops a run from resuming a branch that is not this epic's; here the progress
file has already shown that it is. Runs that were not taken over are checked as before.

### `scripts/take-over.mjs`: `export const keptTasks = ({ dag, progress, recorded }) => {`

A ticket is kept only when its row in `docs/progress/<epic>.md` and the runner's own commits agree.
The row alone is not enough, because a builder can edit that file. The worse error is keeping a
ticket nobody built, since its dependants are then built on nothing, so every doubt means "build it
again", which costs one lane.

What each row needs:

- `passed`: a merge on the branch's first-parent line that brings in the runner's `task <id>:`
  commit, or that the runner titled `Merge task <id>`. A merger agent words its own merge, so the
  lane's commit is read too. A lane finished by hand and merged by a merger agent may have neither,
  and is built again.
- `no-op`: nothing was merged, so the runner's `afk: update task status` commit must say it. A lane
  cannot write one: its commits are replaced by one `task <id>:` commit, off the first-parent line.
- `awaiting_acceptance`, and an accepted `gate: after`: never kept. Who accepted, and against which
  review, was only in the old state. The task starts pending, resolves to `awaiting_acceptance`
  once its dependencies pass, and the owner accepts it again.
- A `gate: before` ticket is kept if it was merged, because a person released it to be built. If
  not, it waits for its release as before.

The last thing recorded counts: a ticket merged once, then reset and failed, is not kept.

`integratedHead` is not rebuilt, so the baseline runs again. Changes to the epic's graph since the
first launch are not noticed, because the old graph was in the old state.

### `scripts/take-over.mjs`: `const savedWork = ({ root, dag, head, tasks, exec }) => {`

A ticket that is built again starts from its newest saved attempt that failed a check (ADR 0005).
The attempt keeps its own base commit, so that base must bring in nothing the taken-over
branch lacks except the runner's own status files. Otherwise the lane would carry in another ticket's
merge that never reached origin and is about to be built again. Such work is named, not used.

A failed fetch is printed and the take-over goes on. The work stays on origin, and refusing would
also block the finished tickets.

### `scripts/take-over.mjs`: `const neverPushed = ({ root, branch, exec }) =>`

The epic branch first reaches origin when a ticket is integrated, so a machine lost during the first
ticket leaves only saved attempts. The take-over then starts from the base branch. Only a definite
"no such branch" from origin counts, and only when this clone has no branch of that name either.

### `scripts/auto.mjs`: `if (!loaded && takenOver) saveState(state);`

Saved before the later refusals (`--accept`, `--task`). The epic's branch is already in this clone
by then, and without state a plain rerun would build the finished tickets again.

### `scripts/epic.mjs`: `for (const found of sharedBuildPaths(root)) {`

A warning, never a refusal: a fixed build directory is legitimate for a
project that never runs two lanes, and this runner cannot tell. Every
worktree gets a private parent, so a one-level escape is already per-lane;
what is reported here is the remainder that still reaches shared ground.

### `scripts/epic.mjs`: `{ const { probeDashboardPort, resolveDashboardPort } = await import("./dashboard-process.mjs");`

The dashboard port, checked here rather than inside `runAuto`. The default
is derived from this checkout's path, so two checkouts of one project cannot
collide; a port held by another project is skipped rather than fatal. This
only proves a port is available — `runAuto` does the binding, deterministic
from the same root — but it makes the collision free instead of costing a
plan review, and it names the remedy on STDOUT rather than in a background
log nobody has opened yet.

### `scripts/epic.mjs`: `{ const outcome = await planReview({`

The semantic tier, and the last line before this command starts creating
things. Everything below it — the branch, the draft PR, `.afk/state.json`,
every worktree — is downstream, so a contradiction here costs one short
read-only session and leaves the repository exactly as it was. It re-runs on
restart for the same reason the DAG is re-fetched on restart: there is no
local copy of the spec, so there is nothing to trust a cached verdict about.

### `scripts/epic.mjs`: `if (unattended) {`

`--unattended`: every stop needs a recorded answer before anything is
created. Without the flag the forecast is printed and never refuses.

### `scripts/epic.mjs`: `const branch = report.branch;`

Create the feature branch. `afk validate` already refused a divergent one,
so this either creates it or checks out a descendant of the base.

### `scripts/epic.mjs`: `if (useWorktree) {`

Where the branch actually gets checked out. `--worktree` puts it in a
worktree of its own so this checkout keeps whatever you had open; without
the flag the run takes the checkout over, as it always has.

`worktreeSetup` then comes from the epic worktree's branch, and the run gets the same value, so
the lanes and the epic worktree are never set up from two configs. Every other key still comes
from the launching checkout, which is the config the epic was validated against.

### `scripts/epic.mjs`: `const { prMode, PR_EACH, ensureDraftPr, persistPrDelivery, readRunState, renderPrOutcome } = await import("./pr.mjs");`

The epic's draft PR, opened here and nowhere else — feature-branch creation
is the only moment this runner is allowed to create something on GitHub, and
`afk validate` above returns long before this line. Create-or-update: on a
restart the PR already exists, and GitHub is asked for its number rather than
`.afk/state.json` remembering one. The body is rendered from state and the
DAG, one direction only; nothing ever reads it back. A failure here is a
warning, never a halt — see the header of scripts/pr.mjs.

Gated by `pr:` config — only `each` pushes at start. `once` defers to
epic close; `off` never pushes.

### `scripts/epic.mjs`: `const { initialRunState, runAuto } = await import("./auto.mjs");`

The DAG is handed over in memory. No spec file is written, ever.

### `scripts/epic.mjs`: `forecast: report.forecast,`

The stop forecast, with the epic's `stops:` answers, for the launch row.

### `scripts/epic.mjs`: `claimedPaths: report.modifiedPaths ?? [],`

Persisted into `.afk/state.json` so the NEXT epic started against this
clone can see what this one claims. Nothing else reads it back.

### `scripts/epic.mjs`: `epicBase: baseBranch,`

The epic's own base, not `main`. Without it the closeout review diffs the
feature branch against `main` by default rather than against the base the
epic actually stated, and every commit already on that base reads as new.

### `scripts/epic.mjs`: `if (error?.fatal) {`

Only a scheduler fatal is restarted (#146). Every refusal — preflight,
disk floor, dirty tree, auth — returns 1 above and never reaches here,
and a throw before the scheduler started carries no `fatal`.
After ANY scheduler fatal, restart or not, this process exits within a
bounded grace rather than lingering as #136's did — by `process.exit()`,
against the rule at the bottom of this file. `exitAfterFatal` says why
that is safe here: the log is appended synchronously, and a successor
writes to its own file, not to this process's pipe.
The original fatal stays the error this process reports, whatever the
restart does, and the bounded exit is armed even if it throws.

### `scripts/epic.mjs`: `const main = async () => {`

Deliberately an async function called without `await`, not a top-level await.

scripts/auto.mjs imports `describeShapeChange` and `graphShapeHash` from this
file, so `epic.mjs → (dynamic) auto.mjs → epic.mjs` is an import cycle. A
top-level `await` here leaves this module's evaluation *pending* for as long
as the CLI is running, and ES module evaluation of auto.mjs then waits on it
forever: `afk epic <id>` printed its validation, created the branch, and died
with ERR_UNSETTLED_TOP_LEVEL_AWAIT (exit 13) without runAuto ever executing a
line. Returning from module evaluation immediately breaks the deadlock: by the
time the dynamic import runs, this module is fully evaluated and the cycle is
already satisfied.

Found by Lane K while proving the draft-PR hook runs before the handover; the
hook was the first thing to observe anything downstream of it.

### `scripts/epic.mjs`: `const rawNumber = positional.slice(1).find((arg) => ISSUE_NUMBER_ARG.test(arg));`

The issue number is the one positional that looks like an issue number, so a
space-form flag value (`--repo owner/name`) cannot be mistaken for it.

### `scripts/epic.mjs`: `const flag = (name) => {`

Both `--repo=o/n` and `--repo o/n`. The rest of the runner only accepts the
first, but a human (and the coduo-afk skill) types the second at least as
often, and silently falling back to the wrong repository is a nasty way to
learn the difference.

### `scripts/epic.mjs`: `const restartModule = mode === "epic" ? await import("./restart.mjs") : null;`

A restarted run (#146) takes its restart variables out of the environment
first, so nothing it spawns inherits them, and starts only once the
process it replaces is gone. `AFK_RESTART_WAIT_MS` is a test seam for the
60-second wait.

### `scripts/epic.mjs`: `if (restart && process.exitCode && !fatal) {`

A restarted run that stopped without reaching its scheduler — any refusal,
here or in `runAuto` — still carries its predecessor's fatal. Say so where
`afk status` and a human will see it, or status goes on reading
"restarted after fatal (1 of 2)" over a run that is not running.

### `scripts/epic.mjs`: `main().catch((error) => {`

`process.exitCode`, never `process.exit()`, for the reason scripts/auto.mjs
gives: this process has written a run's worth of lines to a pipe.

### `scripts/epic.test.mjs`: `import test from "node:test";`

scripts/epic.test.mjs — the parser → DAG bridge and the restart shape guard.

Two seams, both pure, both TDD'd:
  1. epicToDag(spec, issues, config) — the only place the `afk:` block becomes
     something runAuto understands. Wave 1 shipped a parser with zero
     importers; this is what proves the two halves compose.
  2. graphShapeHash(dag) + describeShapeChange(before, after) — failure mode 4
     in docs/epic-schema.md. A child issue closed mid-run must stop the runner.

No network. The `owner/atlas-workspace#255` fixture below carries the real
issue numbers (#256–#261) and a hand-written `afk:` block; the epic itself has
no block and is never edited.

### `scripts/epic.test.mjs`: `const SPAWNED_CHILD_PORT = String(await freePort());`

One port for this file's spawned children, taken from the OS at load.
The call sites are synchronous `spawnSync` helpers, so the await is hoisted.

### `scripts/epic.test.mjs`: `const thrownBy = (fn) => {`

node:test's assert.throws returns undefined, and every assertion below is
about *which* task id the refusal names.

### `scripts/epic.test.mjs`: `` const spec = blockOf(`afk: ``

The two gates are opposites in when they stop the run: `before` holds the
task back until a human releases it, `after` runs the task unattended and
holds the EPIC back until a human accepts it. Conflating them would run a
gate: after task's work behind a gate that nothing releases.

### `scripts/epic.test.mjs`: `const plain = { tasks: [{ id: "204", dependsOn: [] }] };`

The field is written key-only-when-true so that adding it refuses no run
that was already in flight. Removing a gate mid-run must still be refused.

### `scripts/epic.test.mjs`: `const error = thrownBy(() => epicToDag(SPEC, ISSUES, { maxParallel: 2 }, EPIC));`

A task whose resolved checks list is empty merges having run nothing. A
missing `defaultChecks` key and an explicit empty one leave the lane
equally ungated, so both refuse — matching normalizeDag in auto.mjs.

### `scripts/epic.test.mjs`: `assert.equal(effectiveMaxParallel({ maxParallel: 5 }, { max_parallel: 3 }), 3);`

docs/epic-schema.md:53. Applied nowhere before this.

### `scripts/epic.test.mjs`: `const cores = cpus().length;`

Four independent roots against maxParallel 2 left a lane idling 34 minutes
waiting for a slot it never needed. The config value is a project-wide
default, not a per-epic decision; the epic's own max_parallel still is.

### `scripts/epic.test.mjs`: `assert.equal(effectiveMaxParallel({ maxParallel: 5 }, {}, roots(2)), 5);`

Never lowers: a config above the root width is left alone.

### `scripts/epic.test.mjs`: `assert.equal(effectiveMaxParallel({ maxParallel: 1 }, {}, roots(cores + 8)), cores);`

Never above this machine's cores.

### `scripts/epic.test.mjs`: `assert.equal(effectiveMaxParallel({ maxParallel: 5 }, { max_parallel: 2 }, roots(4)), 2);`

An explicit epic max_parallel is a deliberate lever and still wins.

### `scripts/epic.test.mjs`: `const before = shapeDag([`

A retitled issue must not halt a six-hour run.

### `scripts/epic.test.mjs`: `const live = shapeDag([`

.afk/state.json stores dagShape(dag), which carries `title` too. The restart
comparison hashes one against the other, so they must agree.

### `scripts/epic.test.mjs`: `` const withCriteria = (body) => `${body}\n\n## Acceptance criteria\n\n- The binding fires\n`; ``

---------------------------------------------------------------------------
The full validate path, against the real owner/atlas-workspace#255 shape
---------------------------------------------------------------------------

### `scripts/epic.test.mjs`: `` const withCriteria = (body) => `${body}\n\n## Acceptance criteria\n\n- The binding fires\n`; ``

Real epic, real open sub-issues. #255 carries no `afk:` block and is not
edited by this build; the block below is hand-written here so the full path
can be exercised against real issue numbers offline.

### `scripts/epic.test.mjs`: `children: [`

Every child states criteria, because a child that states none is now a
validation error in its own right — see `no_acceptance_criteria`.

### `scripts/epic.test.mjs`: `const flat = {`

The raise has to reach report.effectiveMaxParallel, because that is the only
value handed to runAuto (`config: { ...config, maxParallel: ... }`), and
maxParallel is read once at process start — it cannot be corrected mid-run.

### `scripts/epic.test.mjs`: `test("a criterion naming a path builders may edit is not unsatisfiable", () => {`

--- a ticket the runner would revert its way out of ------------------------
Epic #3's #18 required a new `scripts/test-judgement.ts` "added to the `test`
script in package.json". The builder did exactly that, the runner reverted the
wiring as a manifest edit, the OLD chain ran green and the task was marked
`passed` over a file that had never executed. `revertedProtected` recorded it
and nothing read it. The narrowed revert fixes the package.json case; every
other protected path is still an acceptance criterion no lane can satisfy, and
validate is where that costs nothing to find.

### `scripts/epic.test.mjs`: `assert.deepEqual(`

`package.json`'s `scripts` block is the motivating case and is now ALLOWED,
so the ticket that started all this validates clean.

### `scripts/epic.test.mjs`: `assert.deepEqual(`

Until a project narrows the allowance away, at which point it is back.

### `scripts/epic.test.mjs`: `assert.deepEqual(`

Prefixes count: `.afk-setup/` and `.claude/` are whole directories.

### `scripts/epic.test.mjs`: `assert.equal(criteriaSection("Just a paragraph about AGENTS.md.\n"), null);`

No section is not an empty section: the caller has to tell "named in the
criteria" from "we cannot see any criteria", because only the first blocks.

### `scripts/epic.test.mjs`: `assert.equal(criteriaSection("## Acceptance criteria\n\n"), null);`

Regression: the #29 guard fires on `criteria === null`, but a heading with
nothing under it returned "" (truthy), so a blank `## Acceptance criteria`
sailed straight through the guard meant to catch an unauditable ticket.

### `scripts/epic.test.mjs`: `assert.match(refusal.message, /protectedEdits/);`

Both remedies, because either can be the right one: rewrite the ticket, or
let builders make that edit.

### `scripts/epic.test.mjs`: `const epic = {`

"follow the conventions in AGENTS.md" is an ordinary thing for a ticket to
say, and hard-failing the whole epic over a pointer would make `afk validate`
something people work around. It still gets said out loud — the mention is
reported, the run is not stopped.

### `scripts/epic.test.mjs`: `test("a child with no acceptance criteria is a validation error", () => {`

--- a ticket with nothing to check against --------------------------------
#169 shipped a comment-only diff and passed every gate honestly, because its
child stated no criteria: with none, the closeout verifier says so itself and
reviews the diff against itself. Validation is the last moment that costs a
ticket edit rather than a billed run.

### `scripts/epic.test.mjs`: `assert.match(refusal.message, /Acceptance criteria/i);`

Both headings, so the fix is the message rather than a trip to the parser.

### `scripts/epic.test.mjs`: `const withBare = {`

A third child states nothing, so the assertion below is about a rule that
discriminates rather than a rule that never fires.

### `scripts/epic.test.mjs`: `const ESCAPE_HATCH =`

--- the `or` that let #169 pass -------------------------------------------
#169's criterion said duplication must be "accepted with a stated reason or
avoided by design". The lane took the second branch, shipped a comment-only
diff, and passed every gate honestly. A top-level `or` in a criteria bullet is
an escape hatch; it is put in front of a human, never used to refuse an epic.

### `scripts/epic.test.mjs`: `assert.ok(flagged.warnings.some((entry) => entry.code === "criterion_escape_hatch"));`

The bullet did fire the warning, so the two assertions above are about a
rule that ran and stayed out of the way rather than one that never ran.

### `scripts/epic.test.mjs`: `const bare = validateEpic({`

Control: the same bullet with the `or` outside the backticks does warn, so
this is a rule that discriminates rather than one that never fires.

### `scripts/epic.test.mjs`: `const report = validateEpic({`

The run-time half of a check whose setup-time half is prose. The step that
writes `roles:` fires on the repo already having `.afk-setup/` or `.afk/` —
which a repo being set up for the first time does not, by definition — so
the skip is silent and nothing downstream complains: a lane with no skill
grounding runs fine and merely invents names that fail as "no such skill".

A WARNING. Four repos in this estate run today in exactly this state
(NoteBoard1, quillnote, riverbend, trip-journal-demo), so refusing would
break four working repos to enforce a preference.

### `scripts/epic.test.mjs`: `const report = validateEpic({ epic: ATLAS_EPIC, config, branchStatus: noBranch, hasFeatureMap: false });`

Verifier Step 1d reads the feature map and skips without one, so a repo
with none runs every lane with no journey check at all (docs/headless-core.md).

### `scripts/epic.test.mjs`: `const repo = fixtureRepo({ maxParallel: 1, defaultChecks: ["npm test"] });`

Regression: scripts/run.mjs read the DAG straight off disk and called
`task.allowedPaths.join(' ')`, which is a TypeError on exactly the shape the
`afk:` block produces. It now goes through normalizeDag like the run does.

### `scripts/epic.test.mjs`: `const fakeClaudeBin = (() => {`

Every task in these fixtures is human-gated, so no builder ever spawns — but
runAuto's preflight still probes the login before it schedules anything. A
stub `claude` that exits 0 keeps these tests hermetic and offline. Under
`--runtime=herdr` the preflight also asks `herdr status server` (#180); the
stub answers that one call, so the result does not depend on whether this
host has a herdr server up.

### `scripts/epic.test.mjs`: `const runAutoIn = (repo, dag, extraArgs = []) => {`

Spawned rather than imported, as scripts/selftest.mjs does: runAuto starts a
dashboard and installs signal handlers, both of which belong to a process.

### `scripts/epic.test.mjs`: `PORT: SPAWNED_CHILD_PORT,`

Never 4041: a dashboard the developer already has open refuses the run.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo(RUN_CONFIG);`

docs/epic-schema.md failure mode 4. A closed child must stop the runner, not
silently orphan a lane.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo(RUN_CONFIG);`

A retitled issue must not halt a six-hour run.

### `scripts/epic.test.mjs`: `const second = runAutoIn(repo, dag);`

A restart that supplies nothing keeps them: the persisted string is truth.

### `scripts/epic.test.mjs`: `const third = runAutoIn(repo, dag, ["--instructions=Something else"]);`

A restart that supplies a different string is a mid-run spec change, and is
refused for the same reason a changed graph is.

### `scripts/epic.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-symlink-"));`

The bug: `import.meta.url === `file://${process.argv[1]}`` compares two
spellings of a path, and node resolves the main module's realpath while
argv[1] keeps whatever the caller typed. Through a symlink — macOS
`/tmp` → `/private/tmp` is the everyday one — the comparison fails, the CLI
block never runs, and the process exits 0 having printed nothing. That reads
as a command that did nothing rather than one that never started.

Fixed by `isMainModule` in scripts/lib.mjs, which realpaths both sides.
Asserted per file rather than once, because the guard is copied per file.

### `scripts/epic.test.mjs`: `const cores = cpus().length;`

MAX_PARALLEL_CEILING is a portable typo guard and knows nothing about the
host. This is the layer that does. A warning rather than an error, because
over-subscribing is slow, not wrong — and because a failure that depends on
the machine you validate on is unreproducible by design.

### `scripts/epic.test.mjs`: `assert.equal(over, undefined);`

The epic's own max_parallel capped it back under the core count, which is
exactly what effectiveMaxParallel is for; then there is nothing to warn about.

### `scripts/epic.test.mjs`: `test("a ledger entry is committed to the branch even with no task verdict behind it", () => {`

---------------------------------------------------------------------------
The ledger as a branch artifact
---------------------------------------------------------------------------

docs/findings.md 2.3: `afk ledger add` wrote a file nothing ever committed,
so "on the feature branch" was true of the working tree only. The fixture
gitignores `.afk/`, which is the hostile half — a plain `git add` refuses an
ignored path, and a plain `git status` cannot even see it.

### `scripts/epic.test.mjs`: `const log = spawnSync("git", ["log", "--oneline"], { cwd: repo, encoding: "utf8" }).stdout;`

Every task here is human-gated, so nothing passed and no status flush was
owed: the ledger is the only reason a commit exists at all.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo(RUN_CONFIG);`

The dirty check is `git status`, not "the file exists" — otherwise every
scheduler turn would try to commit and the run would be one empty commit
per tick.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo({`

docs/findings.md 3.4. runAuto used to publish the flag as
`process.env.AFK_RUNTIME` so worker.mjs and integrate.mjs could read it —
and every child process the runner spawns inherited it, including the
project's checks. In THIS repo the baseline check is its own selftest, whose
happy-path test calls runBuilder: under an inherited AFK_RUNTIME=herdr it
took the herdr path and failed, so `afk epic --runtime=herdr` could never
clear its own baseline. It read as a flaky test for weeks.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo({`

docs/failure-modes.md R7 and R11. `runAuto`'s main loop had a `finally` and
no `catch`, so a throw exited the process with the reason on an uncaptured
stdout — and `agent-auto.log`, the file the runner exists to be read from
after you walk away, ended on a perfectly normal line. One run died that way
and was started again three hours later, identically, because the durable
log held no cause to act on.

`worktreeSetup.link` naming a missing path is the real shape of it: the
throw comes from the dispatch path, after the scheduler has logged a healthy
start.

### `scripts/epic.test.mjs`: `test("checkPaths keeps only tokens that look like paths, and finds nothing in a bare command", () => {`

---------------------------------------------------------------------------
The gate that measured a file no lane touched (epic 56, gitproj-demo)
---------------------------------------------------------------------------

### `scripts/epic.test.mjs`: `assert.deepEqual(checkPaths("npm test"), []);`

Silence is the default: `npm test` names no file, so nothing can be said
about what it covers. A warning on every project like that would be worse
than the bug it is chasing.

### `scripts/epic.test.mjs`: `assert.deepEqual(checkPaths("eslint --fix"), []);`

A bare filename with a source extension is a path; a bare word is not.

### `scripts/epic.test.mjs`: `assert.deepEqual(checkPaths("vitest run ./test/"), ["test"]);`

Globs and `./` prefixes normalise onto the directory they name.

### `scripts/epic.test.mjs`: `const noise = [`

Every string here reached a real epic's `claimedPaths` (#784, #896), where
`epicScopeClashes` compares it against every other live epic's claims: a
bare `p` overlaps any `p/…`.

### `scripts/epic.test.mjs`: `for (const word of noise) assert.deepEqual(checkPaths(word), [], word);`

And each noise string on its own, so no neighbour in the prose hides one.

### `scripts/epic.test.mjs`: `` assert.deepEqual(checkPaths("Owns `src-tauri/**` and `locales/*.json`."), ["locales", "src-tauri"]); ``

Across 62 real atlas-workspace bodies the first cut of the noise filter
dropped `locales/` 23 times and `src-tauri/` 17 times, and made
`unrelatedChecks` flag `vitest run test/unit/` as reaching nothing.

### `scripts/epic.test.mjs`: `` assert.deepEqual(checkPaths("a `<br/>` and a `/p/$projectId` link"), []); ``

The single-segment rule's other half: `<br/>` and `/p/$projectId` are the
same `x/` shape, and neither is followed by a glob or a closing backtick.

### `scripts/epic.test.mjs`: `` for (const text of ["`origin/`", "`feat/`", "`salvage/`", "`fix/`"]) { ``

Each of these is the single-segment `x/` shape before a backtick or a glob.

### `scripts/epic.test.mjs`: `assert.deepEqual(checkPaths("pnpm --filter @app/web test"), []);`

The same `@` rule in a check command, where it used to claim `app/web`.

### `scripts/epic.test.mjs`: `` assert.deepEqual(checkPaths("Everything in `scripts/` and `src-tauri/**`."), ["scripts", "src-tauri"]); ``

And the directories that shape exists for still count.

### `scripts/epic.test.mjs`: `const epic = {`

A task's `checks:` lives in the block. Counting the command it names as a
path the epic modifies would silence exactly the case this warning exists
for, so the block is cut out before the prose is read.

### `scripts/epic.test.mjs`: `assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["npm test"] }] }, modified), []);`

No path token: nothing is known about what the command covers.

### `scripts/epic.test.mjs`: `assert.deepEqual(`

One covering path in a list is enough; the gate reaches the change.

### `scripts/epic.test.mjs`: `assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["node src/greet.js"] }] }, []), []);`

No modified paths at all is no evidence, not evidence of nothing.

### `scripts/epic.test.mjs`: `const epic = {`

Epic 56 on gitproj-demo: four lanes, eight gates, every one of them
`node src/greet.js`, and no ticket touched src/greet.js. Everything passed
and the gate had no relationship to the change.

### `scripts/epic.test.mjs`: `const clashes = epicScopeClashes(["src/agents/list.tsx"], [{ id: "389", paths: ["**"] }]);`

The user's own note: a glob silently swallows a sibling's files. `[]` is no
evidence; `**` is the opposite of no evidence.

### `scripts/epic.test.mjs`: `assert.match(warning.message, /per file/i);`

The escape hatch, named the way `parallelism_raised` names `max_parallel`.

### `scripts/epic.test.mjs`: `const HERDR_EPIC = [`

--- Codex + herdr, refused before anything is spent ------------------------

The refusal itself is one exported function; what is worth an end-to-end test
is WHERE it lands. `afk-codex epic <n> --runtime=herdr` must exit non-zero
with no branch, no worktree and — the expensive one — no plan-review session.
Three failed starts on one live epic each paid for a plan review before the
run refused for a different reason; that is the cost this guards.

Offline: `gh` is a shell script on PATH ahead of the real one, and the agent
binaries are scripts that FAIL if anything ever runs them.

### `scripts/epic.test.mjs`: `for (const cli of ["claude", "codex"])`

Not a stub that answers — a tripwire. If any model call happens, the file
appears and the assertion below fails with the reason, rather than the run
quietly succeeding on a fake reply.

### `scripts/epic.test.mjs`: `for (const [backend, extra] of [["claude", ["--runtime=herdr"]], ["codex", ["--runtime=direct"]], ["codex", []]]) {`

The refusal is narrow on BOTH axes: it is about one backend and one
runtime, so neither of the other three combinations may be touched. Run
through the same CLI, and read how far each one got — a refusal for the
herdr reason is what must not appear.

### `scripts/epic.test.mjs`: `assert.match(said, /EPIC: dashboard port|plan review|VALIDATION|validation/i);`

It got past the runtime gate and into the real preflight, which is as
far as an offline fixture can go — the tripwire agents exit 1.

### `scripts/ledger.mjs`: `import { existsSync, mkdirSync, readFileSync, rmdirSync, statSync } from "node:fs";`

scripts/ledger.mjs — `.afk/epic-ledger.yaml`, the one-way cross-lane channel.

docs/epic-schema.md ("Communication"): lanes cannot talk to each other. The ledger is the only channel and it is one-way — a lane records a finding, and only entries tagged `applies_to: [<task>]` enter a *later* lane's prompt.

Two properties this file exists to guarantee:

1. THE RUNNER MUTATES THE LEDGER, NEVER AN AGENT. `afk ledger add` is a deterministic append: the caller supplies three strings and a tag list, and this module does the YAML. There is deliberately no command that hands an LLM the file to rewrite, and no `--set`/`--edit`/`--remove` path. The file lives under `.afk/`, which is a RUNNER_PREFIX (scripts/lib.mjs), so a lane that writes it directly has its change reverted by run.mjs.

2. A KILL NEVER LEAVES A HALF-WRITTEN LEDGER. Every mutation is read → validate → serialise → atomicWrite (temp file + rename) under an exclusive `mkdir` lock, so two lanes appending at the same instant produce two entries rather than one lost update.

No YAML dependency and no second YAML implementation: this reads through `parseYamlSubset` from scripts/epic-spec.mjs. That subset has no block scalars and no mappings-inside-sequences, which is why the on-disk shape is a MAPPING of entries keyed by id rather than the more obvious list of mappings, and why `text` is always emitted as a double-quoted scalar with `\n` escapes. The alternative was widening the epic-block parser, and that parser guards the dependency graph — not a thing to loosen for a log file.

### `scripts/ledger.mjs`: `const TYPE_RE = /^[a-z][a-z0-9-]*$/;`

A vocabulary, not an enum. `--type` is refused when it is not a slug, so `--type="oh no"` cannot become a key nobody can filter on, but the supervisor may coin `interface-contract` without a schema change here.

### `scripts/ledger.mjs`: `const SOURCE_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;`

Task ids are GitHub issue numbers; `source` may also name a role (`verifier`, `supervisor`), so it is the looser of the two.

### `scripts/ledger.mjs`: `const quote = (value, field) => {`

Everything the reader's subset accepts as a double-quoted scalar, and nothing else. Control characters other than \n and \t are refused rather than escaped, because the reader has no `\uXXXX` escape and would fail on its own output.

### `scripts/ledger.mjs`: `export const serializeLedger = (ledger) => {`

Render a ledger to the exact on-disk text. Deterministic: same input, same bytes, so a round-trip through `parseLedger` is byte-stable.

### `scripts/ledger.mjs`: `throw new LedgerError(`

The reader's subset has no `{}` flow mapping and refuses a key with no value, so an empty ledger has no representation. It also has no reason to exist: the file is created by the first `add`.

### `scripts/ledger.mjs`: `export const parseLedger = (text, { path = LEDGER_RELATIVE } = {}) => {`

@returns {{version: number, entries: object[]}} entries in file order, each `{ id, type, source, applies_to: string[], created_at, text }`. @throws {LedgerError} on anything malformed. Never repairs, never guesses.

### `scripts/ledger.mjs`: `export const readLedger = (root = process.cwd()) => {`

Read the ledger from disk. A missing file is not an error — it is an empty ledger, because the file is created by the first `add`.

### `scripts/ledger.mjs`: `export const entriesFor = (entries, taskId) => {`

The entries a lane's prompt should carry.

`applies_to: []` means "recorded, but targeted at no lane": entries enter a prompt only when the task is named explicitly. An untargeted entry going to every lane is how a note about #205's checkout ends up steering an unrelated lane's design.

### `scripts/ledger.mjs`: `export const renderLedgerForPrompt = (entries, taskId) => {`

The ledger block for one lane's prompt, or null when it has nothing to carry.

Null rather than an empty heading, for the reason the PR body renders no verifier section when there is no report: an empty "Cross-lane findings" heading reads as "the other lanes found nothing", which is a claim the runner cannot make — it only knows nothing was *tagged for this task*.

`source` is on every line because provenance is the whole value of a note a lane cannot verify itself: "#205 found this" is actionable, an anonymous assertion in a prompt is just an instruction.

@param {object[]} entries the WHOLE ledger; filtering happens here @param {string} taskId the lane about to start @returns {string|null} markdown, or null when nothing is tagged for this task

### `scripts/ledger.mjs`: `export const filterEntries = (entries, { appliesTo, type, source } = {}) => {`

`entriesFor` plus the two secondary axes, for `afk ledger list`.

### `scripts/ledger.mjs`: `const LOCK_TIMEOUT_MS = 10_000;`

`mkdir` is the one filesystem primitive that is atomic and exclusive on every platform this runs on, so it is the lock. Two `afk ledger add` processes racing would otherwise both read N entries and both write N+1, losing one.

### `scripts/ledger.mjs`: `mkdirSync(dirname(path), { recursive: true });`

`.afk/` may not exist on the first `add`; the lock lives beside the file, so its directory has to exist before the lock can be taken (not after, or the first two concurrent adds both skip the lock).

### `scripts/ledger.mjs`: `export const addEntry = (`

Append one entry. The only mutation this module offers: no update, no delete, no wholesale rewrite.

@param {object} options @param {string} options.type      required, slug (`constraint`, `gotcha`, …) @param {string} options.source    required, the task id or role that found it @param {string} options.text      required, the finding itself @param {string[]} [options.appliesTo]  task ids this entry should reach @returns {object} the entry as written

### `scripts/ledger.mjs`: `export const LIST_BUDGET = 20;`

A run's ledger grows without bound, and `afk ledger list` pastes all of it into whatever session asked. Print the newest entries and say what was held back: a truncation that does not name its flag is indistinguishable from an empty ledger. `--json` is never truncated — that path is parsed, not read.

### `scripts/ledger.mjs`: `...(withheld`

Above the entries, because the ones it stands for are the older ones that would have been printed there.

### `scripts/ledger.test.mjs`: `import { test } from "node:test";`

scripts/ledger.test.mjs — regression tests for `.afk/epic-ledger.yaml`.
Run: node --test scripts/ledger.test.mjs

The ledger steers later lanes' prompts, so every test here guards a way an
entry could reach the wrong lane, silently vanish, or be silently rewritten:
a round-trip that loses a field, an `applies_to` filter that leaks, a
concurrent append that overwrites, a malformed file that gets "repaired".

### `scripts/ledger.test.mjs`: `text: 'checkout resolves Price by lookup_key: do not accept raw IDs # ever\nsee lane 205',`

The three characters that would break a naive writer: a colon-space
(reads as a mapping), a `#` (reads as a comment), a newline (the
reader's subset has no block scalars).

### `scripts/ledger.test.mjs`: `assert.equal(serializeLedger(parseLedger(text)), text);`

Byte-stable: re-serialising the parse produces the same file, so a
read-modify-write never churns the diff.

### `scripts/ledger.test.mjs`: `assert.deepEqual(entriesFor(entries, "207"), []);`

An untagged entry enters no lane's prompt — not even a lane it mentions.

### `scripts/ledger.test.mjs`: `assert.throws(() => addEntry(root, { type: "x", source: "1", text: "y" }));`

An `add` on top of a malformed file refuses too, leaving the bytes alone.

### `scripts/ledger.test.mjs`: `const children = await Promise.all(`

Genuinely in flight at the same time — all N spawned before any is awaited.
Without the on-disk lock these read the same N and write N+1, and the file
ends up with one entry instead of eight.

### `scripts/ledger.test.mjs`: `assert.equal(renderLedgerForPrompt([], "209"), null);`

An empty "Cross-lane findings" section reads as "the other lanes found
nothing", which the runner cannot claim — it only knows nothing was tagged.

### `scripts/ledger.test.mjs`: `const task = { id: "209", title: "Checkout", allowedPaths: ["**"], checks: ["true"] };`

Same position rule as --instructions: the block is made inert by where it
sits, not by filtering English. A finding is context; it cannot release a
gate, because a lane cannot mark its own work passed either way.

### `scripts/ledger.test.mjs`: `test("ledger list truncates by default and names the flag", () => {`

A run's ledger grows without bound and `afk ledger list` pasted all of it into
whatever session called it, flooding a context window that had one question.

### `scripts/ledger.test.mjs`: `assert.doesNotMatch(printed, /finding 0\b/);`

It kept the newest, and dropped exactly the oldest `extra`.
