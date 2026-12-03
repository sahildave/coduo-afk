# Epic bridge: from a GitHub epic to a running DAG

Decisions behind scripts/epic.mjs and its end-to-end tests: fetching and validating an epic, turning its `afk:` block into the DAG, the restart shape guard, gates and the epic CLI. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/epic-e2e.test.mjs`: `import test from "node:test";`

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

## `scripts/epic-e2e.test.mjs`: `const SPAWNED_CHILD_PORT = String(await freePort());`

One port for this file's spawned children, taken from the OS at load.
The call sites are synchronous `spawnSync` helpers, so the await is hoisted.

## `scripts/epic-e2e.test.mjs`: `const EPIC_BODY = [`

301 is human-gated, so a plain `afk epic` must run NOTHING until it is
released. 302 and 303 fan out from it. 303 carries `gate: after`, so the epic
cannot close until a human accepts it.

## `scripts/epic-e2e.test.mjs`: `const UNGATED_BODY = [`

The same epic with no gates at all, so a single `afk epic` invocation carries
it from empty branch to closed.

## `scripts/epic-e2e.test.mjs`: `const FAKE_CLAUDE = '#!/usr/bin/env node`

A builder that behaves: it writes the one file its ticket asks for. The
integrator branch is recognised by the merge instruction in its prompt, the
same way scripts/selftest.mjs's happy path does it.

## `scripts/epic-e2e.test.mjs`: `writeFileSync(`

`gh pr list` answers from a file the fake `pr create` writes, so "does the
PR already exist" behaves the way GitHub does across separate runs — which
is the property `ensureDraftPr` relies on instead of remembering a number.

## `scripts/epic-e2e.test.mjs`: `t.after(() => rmSync(fx.dir, { recursive: true, force: true }));`

Registered before the first assertion, never after the last: a test that
fails half way through must not leave a repo, a worktree tree and a herdr
workspace behind. That is exactly how 1.7GB of /tmp accumulated unnoticed
(docs/findings.md 3.7).

## `scripts/epic-e2e.test.mjs`: `assert.match(fx.git("branch", "--list").stdout, /feat\/300-e2e/, "the branch was created");`

The branch exists, but the gated root ran nothing and its dependants
cannot have started either.

## `scripts/epic-e2e.test.mjs`: `assert.equal(state.tasks["302"].lifecycle, "pending");`

302 and 303 were unblocked by 301 passing, but `--task=` narrows the run
to the released gate: they must not have been dragged in behind it.

## `scripts/epic-e2e.test.mjs`: `assert.equal(state.tasks["303"].lifecycle, "awaiting_acceptance");`

303 is `gate: after` — human work, never a lane. The moment the work it
gates lands it resolves to `awaiting_acceptance` rather than being
dispatched to a builder that cannot satisfy it.

## `scripts/epic-e2e.test.mjs`: `assert.notEqual(onBranch(fx, "file-303.txt").status, 0);`

Nothing built for 303, because nothing was asked of an agent.

## `scripts/epic-e2e.test.mjs`: `const committed = onBranch(fx, LEDGER_RELATIVE);`

The ledger is a BRANCH artifact, not just a working-tree file. `.afk/` is
gitignored in this fixture, which is the hostile half.

## `scripts/epic-e2e.test.mjs`: `const prompt302 = readFileSync(`

And it reached the lane it was tagged for, and no other.

## `scripts/epic-e2e.test.mjs`: `assert.equal(`

303 has no prompt to read: a `gate: after` task is never given a lane, so
`applies_to` narrowing is moot for it and the absence is the assertion.

## `scripts/epic-e2e.test.mjs`: `assert.equal(`

The review runs when the epic STOPS, and an epic parked on a human's
acceptance has stopped. It runs BEFORE the acceptance on purpose: that is
the only order in which it can inform the person doing the accepting.

## `scripts/epic-e2e.test.mjs`: `const created = ghCalls(fx).filter((call) => call.startsWith("pr create"));`

The regression this pins: the PR hook used to run ONLY at feature-branch
creation, where the branch is identical to its base and GitHub refuses to
open a PR. For an epic that finishes without a restart that was the only
attempt, so epic #3 closed having never opened a PR at all.

## `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

The exact shape that broke the first live epic (#3). The PR hook ran only at
feature-branch creation, where the branch is byte-identical to its base and
GitHub refuses to open a PR — it printed "it will be opened on the next run"
and there was no next run. Every gate here is absent on purpose: one
invocation goes from an empty branch to a closed epic, so if the PR is only
attempted at the start, it is never opened at all.

## `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

The point of the flag, end to end: the branch, `.afk/` and every merge move
into a worktree of the epic's own, and the checkout the operator is sitting
in is on the same branch, with the same content, as before the run.

## `scripts/epic-e2e.test.mjs`: `writeFileSync(join(fx.repo, "scratch.txt"), "mid-edit\n");`

A dirty checkout, because staying out of the operator's way is the promise:
the run must not refuse over it, and must not carry it onto the branch.

## `scripts/epic-e2e.test.mjs`: `assert.equal(fx.git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim(), "main", output);`

The checkout is exactly where it was.

## `scripts/epic-e2e.test.mjs`: `const privateParent = join(fx.epics, readdirSync(fx.epics)[0]);`

The run happened, in the epic's worktree.
In a private parent of its own, so a build path the project writes as
`../something` cannot be shared with a second epic running beside this one.

## `scripts/epic-e2e.test.mjs`: `assert.equal(onBranch(fx, "file-301.txt").status, 0, output);`

Both tasks' work is on the branch, merged in the worktree, visible from the
checkout — one repository, two places to stand.

## `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

The branch used to stay unpushed for the whole run: a human opening the PR
mid-epic saw "2 pending" and no commits, on a run that was half done. Two
lanes here, so a per-merge render is visible as a count — one render per
merge, then one more at the close.

The FIRST of those renders is what opens the PR. Branch creation has no
commits yet and GitHub will not open a PR on an empty diff, so before this
the epic's PR could not exist until the close.

## `scripts/epic-e2e.test.mjs`: `writeConfig(fx.repo, { maxParallel: 2, defaultChecks: ["true"], baselineChecks: [], agent: { command: "claude", timeoutMs: 30_000, runtime: "direct" }, pr: "each" });`

`pr: each` opts into the per-merge push that this test checks (#130).

## `scripts/epic-e2e.test.mjs`: `assert.match(renders[0], /^pr create/);`

Opened at the first merge, not at the close: everything after it is an edit.

## `scripts/epic-e2e.test.mjs`: `const remote = spawnSync("git", ["ls-remote", "--heads", "origin", BRANCH], {`

And the commits are actually on the remote, which is what CI would read.

## `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

The body is re-rendered from run state on every refresh and never read
back, so a closeout written there is overwritten with nothing to show it
existed. Five epic reflections reached that separately.

## `scripts/epic-e2e.test.mjs`: `assert.equal(comments.length, 2, 'expected the run account and the reflection:\n${ghCalls(fx).join("\n")}');`

Two: this one, and the reflection that follows it.

## `scripts/epic-e2e.test.mjs`: `assert.equal(ghCalls(fx).filter((call) => call.startsWith("issue comment")).length, 1);`

The issue comment still happens; the PR comment is additional, not a swap.

## `scripts/epic-e2e.test.mjs`: `const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));`

Reflections live in the RUNNER's repository, one folder per project, which
is where the operator already keeps them — not on the project's branch.
They are also their own comment: the run account above is about the CODE
and is read before merging, this is about the RUN and is read when the same
thing goes wrong again.

## `scripts/epic-e2e.test.mjs`: `const path = join(fx.reflections, "e2e", 'epic-${EPIC_NUMBER}.md');`

Written where the operator keeps them, under the REPO's name, not the
checkout's directory name — those differ once `--worktree` is in play.

## `scripts/epic-e2e.test.mjs`: `assert.match(written, /state\.json/, written);`

It read the evidence the runner staged, not the project — the run state and
the orchestrator log are there under their plain names.

## `scripts/epic-e2e.test.mjs`: `assert.equal(fx.git("status", "--porcelain").stdout.trim(), "", "the reflection dirtied the project");`

Nothing of it reached the project's branch or its working tree.

## `scripts/epic-e2e.test.mjs`: `const withFixtureEnv = async (fx, body) => {`

--- #292: per-task builder routing, in-process ------------------------------
runAuto against the fake fixture with the env the spawned runs get, and a
builder seam, so no test reaches a real provider or the real quota service.
The routing assignment is seeded into `.afk/state.json`, which is where the
router writes it.

## `scripts/epic-e2e.test.mjs`: `const routedRun = (fx, { maxParallel = 1, retries = 0, tasks, quotaProbe, builder, jevKey = null, jevFetch, jevTimeoutMs, providerQuotaProbe, routing }) => withFixtureEnv(fx, () => runAuto({`

`jevKey` defaults to none, so these runs never reach the real Jev even when
the shell running them holds a key; #294's tests pass a fake transport.

## `scripts/epic-e2e.test.mjs`: `for (const [label, maxParallel, tasks, expectedDuringWait] of [`

#292 defect 1. The quota read never answers while the test watches; only
after the window closes does the test release it. A waiting task keeps
winning its own pick, so the leak shows only when an EARLIER task becomes
runnable mid-wait: here 397's rate-limit retry comes due one second in.

## `scripts/epic-e2e.test.mjs`: `return { outcome: "rate_limited", verification: { rateLimited: true, agentExitCode: 1, producedFiles: [], checks: [] }, rateLimit: { resetsAt: (Date.now() - 29_500) / 1000 } };`

Due again after the runner's 1s minimum: inside 401's wait.

## `scripts/epic-e2e.test.mjs`: `test("a failed quota read sends that lane to Claude Opus and the next Codex lane reads again", { timeout: 120_000 }, async (t) => {`

#292 defect 2: a failed read decides that one lane; the next lane reads again.

## `scripts/epic-e2e.test.mjs`: `test("a retry whose worktree reset fails marks the lane infra_failed instead of throwing", { timeout: 120_000 }, async (t) => {`

A retry whose worktree reset throws something other than a full disk fails
that lane as infra; it does not kill the run.

## `scripts/epic-e2e.test.mjs`: `rmSync(worktree, { recursive: true, force: true });`

`git reset --hard` in a directory that is gone: the reset throws.

## `scripts/epic-e2e.test.mjs`: `for (const [label, failure, reason] of [`

#292: exhaustion or a dead login on a Codex lane is retried on Claude Opus
within the ordinary builder retry budget; both attempts' models are kept.

## `scripts/epic-e2e.test.mjs`: `const ROUTINE_ANSWERS = { sensitive: 0.05, format: 0.05, shared_interface: 0.1, unknown_cause: 0.05, pattern_named: 0.9, concrete_criteria: 0.9, scope: 0, scopeConfidence: 0.9 };`

--- #294: the tier router, in-process ---------------------------------------
A fake Jev that answers every ticket with one set of probabilities, and a
fake two-provider quota read. Nothing reaches the network.

## `scripts/epic.mjs`: `import { infisicalBlocker } from "./infisical.mjs";`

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

## `scripts/epic.mjs`: `const byIssueNumber = (a, b) => {`

Issue numbers sort numerically; anything else falls back to string order so a
non-numeric id can never crash the sort.

## `scripts/epic.mjs`: `export const epicToDag = (spec, issues, config, epic = {}) => {`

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

## `scripts/epic.mjs`: `const tasks = ids.map((id) => {`

A task whose resolved `checks` list is empty reaches integration and merges
having run nothing. Whether the list is empty because .afk-setup/config.yaml has no
`defaultChecks` key or because it sets an empty one is not a distinction
worth drawing — the lane is ungated either way. Same rule as `normalizeDag`
in scripts/auto.mjs, so the epic path and the `--dag=` path admit exactly
the same tasks. `config === null` means no .afk-setup/config.yaml was found at all,
which `afk validate` tolerates so it stays useful in an unconfigured repo.

## `scripts/epic.mjs`: `const checks = [`

Copied, not aliased: without the spread every defaulted task shares ONE
array with .afk-setup/config.yaml, so one downstream mutation would rewrite the
stack config and every other task's gate at once.

## `scripts/epic.mjs`: `allowedPaths: ["**"],`

v1 ships repo-wide advisory scope; derivation at admission is deferred.

## `scripts/epic.mjs`: `...(entry.gate === "after" ? { gateAfter: true } : {}),`

`gate: after` — the task runs and integrates unattended, and the EPIC
then waits for a human to accept it. Lane L owns everything downstream;
this line is the whole of the epic path's part in it.

## `scripts/epic.mjs`: `export const rootWidth = (dag) =>`

Tasks with no dependencies — the widest the run can ever be at tick one.

## `scripts/epic.mjs`: `export const effectiveMaxParallel = (config, spec, dag) => {`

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

## `scripts/epic.mjs`: `const shapeOf = (dag) =>`

---------------------------------------------------------------------------
Seam 2: the restart shape guard (docs/epic-schema.md failure mode 4)
---------------------------------------------------------------------------

## `scripts/epic.mjs`: `const shapeOf = (dag) =>`

Shape is ids, edges and gates. Deliberately NOT titles or bodies: a retitled
issue must not halt a six-hour run, and the spec text is not graph shape.
Reads a live DAG and the `dagShape` persisted in .afk/state.json identically.

## `scripts/epic.mjs`: `...(task.gateAfter ? { gateAfter: true } : {}),`

Key-only-when-true, deliberately: the hash of every graph without a
`gate: after` is byte-identical to what it was before this field
existed, so the upgrade itself refuses no in-flight run. Present so
that *removing* a gate mid-run is refused like any other shape change.

## `scripts/epic.mjs`: `export const graphShapeHash = (dag) =>`

A stable fingerprint of the graph's shape, recorded in `.afk/state.json` at
run start and recomputed from the re-fetched epic on every restart.
@returns {string} sha256 hex

## `scripts/epic.mjs`: `export const describeShapeChange = (before, after) => {`

Say what changed, in the terms a human debugs in. "task 207 is no longer in
the epic" beats "graph shape changed".
@returns {string[]} one line per structural change; empty when unchanged

## `scripts/epic.mjs`: `export const fetchEpic = ({ repo, number, exec = run }) => {`

Fetch the epic and its sub-issues in one `gh` call. Read-only by construction:
a GraphQL query, never a mutation.

## `scripts/epic.mjs`: `export const branchStatusOf = ({ root, branch, baseBranch = "main", exec = run }) => {`

Whether the feature branch already exists, and whether its history has
diverged from the base. A branch that is a descendant of the base is a
resumable run; one that is not is somebody else's work under the same name.

## `scripts/epic.mjs`: `const CRITERIA_HEADING = /^[ \t]*(?:#{1,6}[ \t]*|\*\*)(?:acceptance criteria|done when)\b/im;`

A ticket's acceptance criteria, as text, or null when it states none.

Both headings real tickets use: `## Acceptance criteria` from the
ticket-writing skill, and the `**Done when**` line the same skill ends its
phases with. Null rather than '' when neither is there, because "named in the
criteria" and "we cannot see any criteria" carry different weight — only the
first is worth refusing a whole epic over.

## `scripts/epic.mjs`: `return section.replace(/^\*+/, "").trim() ? section : null;`

A heading with nothing under it states no criteria as surely as a missing
one — the #29 guard keys on `=== null`, so a whitespace-only section has to
resolve to null or it slips straight through. The `**Done when**` form only
matches its opening `**`, so strip the dangling closing marker before asking
whether anything real is left.

## `scripts/epic.mjs`: `export const protectedPathsNamed = (text, protectedEdits = DEFAULT_PROTECTED_EDITS) => {`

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

## `scripts/epic.mjs`: `const keys = protectedEdits?.[path];`

A file the project lets builders edit is ordinary work, whatever the
revert list says. Same test as `allowedProtectedEdit`: an entry with no
keys grants nothing.

## `scripts/epic.mjs`: `export const escapeHatchBullets = (criteria) =>`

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

## `scripts/epic.mjs`: `const SOURCE_EXTENSION =`

---------------------------------------------------------------------------
The gate that measured a file no lane touched
---------------------------------------------------------------------------

Epic 56 on gitproj-demo ran four lanes. Every lane gate and every integration
gate — eight of them — was `node src/greet.js`, the project's `defaultChecks`.
No ticket in the epic touched `src/greet.js`. The board went green, over a
false README and a test asserting the wrong invariant, because the gate had no
relationship to the change. `defaultChecks` is a project-wide constant written
once and nothing has ever read it against what an epic actually modifies.

## `scripts/epic.mjs`: `const SOURCE_EXTENSION =`

A token is a path when it says so itself: it carries a `/`, or it ends in an
extension source files actually use. Nothing else — `npm`, `test`, `--fix` and
`1.0.0` are words, and treating a word as a filename would put a false "your
gate is broken" on every project that runs `npm test`.

## `scripts/epic.mjs`: `const BRANCH_SHAPED = /^(?:origin|upstream|refs|feat|feature|fix|hotfix|chore|salvage|afk)\//;`

A git ref, not a file: `feat/merge-search-into-palette`, `origin/feat/…`,
`salvage/664-c39db3bd`, `afk/task-12`. Branch names reach ticket prose
constantly, and every one used to become a claimed path.

## `scripts/epic.mjs`: `const WORD_SEGMENTS = /^(?:\d+|[A-Z][a-z]+)(?:\/(?:\d+|[A-Z][a-z]+))+$/;`

`401/403`, `Close/Reopen`, `Preview/Production`: a slash meaning "or" between
numbers or between capitalised words.

## `scripts/epic.mjs`: `const ALTERNATIVE_WORDS = new Set([`

The same "or" between lowercase words, which cannot be told from `src/lib` by
shape: `null/empty`, `local/staging/prod`, `read/write`. A token counts as one
only when EVERY segment is on this list, so `src/lib` and `tests/unit` pass.

## `scripts/epic.mjs`: `const SELF_CLOSING_TAGS = new Set(["br", "hr", "img", "input", "meta", "link", "wbr", "col", "area", "base", "embed", "source", "track", "param"]);`

A self-closing HTML tag's name: `<br/>` written without its `<`, in backticks.

## `scripts/epic.mjs`: `const LOWERCASE_PATH = /^[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;`

Lowercase only, so `projectId/board` is not a path and `src-tauri`,
`tests/unit` and `src/features/settings` are.

## `scripts/epic.mjs`: `export const checkPaths = (command) => {`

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
@returns {string[]} sorted, deduplicated

## `scripts/epic.mjs`: `if (!path || BRANCH_SHAPED.test('${path}/') || WORD_SEGMENTS.test(path)) continue;`

`${path}/`, so a bare `origin/` or `feat/` is a branch prefix too, not a
directory. After `@` it is a scoped package (`@tauri-apps/*`, `pnpm
--filter @app/web`); after `\` it is the inside of a regex (`\bcargo\b`).

## `scripts/epic.mjs`: `if (!base.startsWith(".") || base.slice(1).includes(".")) found.add(path);`

`.ts` on its own is an extension someone mentioned, not a file.

## `scripts/epic.mjs`: `if (token.endsWith("/") && before !== "<" && before !== "/" && !SELF_CLOSING_TAGS.has(path)`

Not after `/` either: then it is the tail of something longer, like
`/p/$projectId` or the regex `/^src\/lib/`.

## `scripts/epic.mjs`: `const pathsOverlap = (a, b) =>`

`a` and `b` name the same work when they are the same path or one contains the
other — `test/` gates `test/smoke.test.mjs`.

## `scripts/epic.mjs`: `const REPO_WIDE = new Set(["**", ".", "./", "/", "*"]);`

A claim that covers the whole repository. `**` is the runner's own repo-wide
advisory scope (scripts/auto.mjs `allowedPaths` defaults to it), and it is the
OPPOSITE of `[]`: empty means "no evidence", `**` means "everything". Reading
a glob as "claims nothing" is exactly how one lane silently swallows another's
files, so it gets its own branch below rather than falling through the
path-by-path comparison, where `**` matches no literal path at all.

## `scripts/epic.mjs`: `export const epicScopeClashes = (mine, others) => {`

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

## `scripts/epic.mjs`: `const shared = repoWide`

Under a repo-wide claim every path is shared, so the evidence worth
printing is what the other epic said it owns, not an intersection.

## `scripts/epic.mjs`: `export const epicModifiedPaths = (epic) => {`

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

## `scripts/epic.mjs`: `export const unrelatedChecks = (dag, modifiedPaths) => {`

The resolved check commands that name paths and reach none of the epic's work.

Judged per task over its WHOLE `checks` list — a task's own `checks:` override
`defaultChecks`, and a lane with a second gate that does reach the change is
not blind. Silent whenever there is nothing to go on: a command naming no
path, an epic naming no paths. A warning without evidence is worse than the
bug. Grouped by command, not by lane: eight identical gates are one fact.
@returns {{command: string, paths: string[], taskIds: string[]}[]}

## `scripts/epic.mjs`: `export const validateEpic = ({ epic, config, branchStatus, liveEpics = [], hasFeatureMap = true }) => {`

The whole of `afk validate`, as a pure function of a fetched epic.

Runs `validateEpicSpec` (Lane B's offline tier) and then the two checks it
deliberately could not make — every task key is a real OPEN sub-issue of this
epic, and `branch` does not already exist with divergent history.

@param {{number, title, body, children}} epic
@param {object|null} config .afk-setup/config.yaml, or null when absent
@param {(branch: string) => {exists: boolean, divergent?: boolean, sha?: string}} branchStatus
@returns {object} a report; `ok` is the exit decision

## `scripts/epic.mjs`: `warnings.push({`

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

## `scripts/epic.mjs`: `if (!hasFeatureMap) {`

Verifier Step 1d reads the feature map and skips without one, so no lane's
journeys get checked. A WARNING: most repos in this estate have none yet.

## `scripts/epic.mjs`: `for (const message of preflightConfigErrors(config))`

`preflight:` is a closed block (#180): an unknown key is a typo that would
otherwise run no probe. Checked here, offline — validate runs no probe.

## `scripts/epic.mjs`: `if (errors.length > 0) return report;`

Everything below reads the graph, which only holds together once the schema
does. Bailing here keeps a dangling reference from surfacing as a crash.

## `scripts/epic.mjs`: `const children = new Map(`

The two checks scripts/epic-spec.mjs is explicit about leaving to this layer.

## `scripts/epic.mjs`: `const criteria = child ? criteriaSection(child.body) : null;`

Two severities for one scan, and the split is the whole usability of it.
A protected path in the ACCEPTANCE CRITERIA is work no lane can do, so it
is a refusal while the fix is still a ticket edit. The same path in the
surrounding prose — "follow the conventions in AGENTS.md" — is an ordinary
thing for a ticket to say, and hard-failing an epic over a pointer is how
a validator becomes something people work around.

## `scripts/epic.mjs`: `if (child && criteria === null) {`

A child with NO criteria section is the other half of the same problem.
#169 passed every gate over a comment-only diff because its ticket named
nothing to check: with no criteria the closeout verifier is diff-only and
says so itself, reviewing the change against itself. Refusing here costs a
ticket edit; the alternative costs a full billed run.

## `scripts/epic.mjs`: `const hatches = criteria ? escapeHatchBullets(criteria) : [];`

The other half of #169, and the half that costs a whole billed run: a
criterion the lane can satisfy by choosing the cheap branch. A warning,
never an error — "returns 404 or 410" is a legitimate bullet, and the
check exists to put the pattern in front of the human who is standing
here now, not to arbitrate it.

## `scripts/epic.mjs`: `if (child) {`

A person asked for inside a lane, a whole suite named as a lane gate
(scripts/criteria-lints.mjs). Same error/warning split as above.

## `scripts/epic.mjs`: `const lints = epicLints({ epic, spec, config });`

User stories no child carries, and one-way doors crossed without a gate.

## `scripts/epic.mjs`: `report.forecast = buildForecast({ spec, config });`

The stop forecast (scripts/forecast.mjs): pure, offline, from the spec and
the config. `launchStatus` is read off the loaded config here, so the config
loader stays as it is.

## `scripts/epic.mjs`: `for (const entry of error.errors) {`

The membership errors above already named these; keep the bridge's own.

## `scripts/epic.mjs`: `const modified = epicModifiedPaths(epic);`

Needs the DAG, because `checks` is only resolved against `defaultChecks`
there. A warning, never an error: the path scan is a heuristic over prose,
and an epic whose tickets simply do not name their files should not be
refused over it.

## `scripts/epic.mjs`: `report.modifiedPaths = modified;`

Warn, at the one moment a human is present. Not a refusal: the path scan is
prose, two epics may legitimately share a file, and there is no override to
offer. Not a hold either — see the note above `epicScopeClashes` and
docs/failure-modes.md R17. `report.modifiedPaths` is published for the same
reason the other epic's paths were: the next epic to start reads it back out
of `.afk/state.json`.

## `scripts/epic.mjs`: `const effective = effectiveMaxParallel(config, spec, report.dag);`

The machine-derived half of the parallelism story, and it needs the DAG, so
it sits below the bridge. `MAX_PARALLEL_CEILING` in scripts/epic-spec.mjs is
a portable typo guard and deliberately knows nothing about this host; this is
the place that does. Warnings, never errors: over-subscribing is slow, not
wrong, and the operator may know something `cpus().length` does not.

## `scripts/epic.mjs`: `export const renderValidation = (report, { unattended = false } = {}) => {`

The human rendering of a validation report. `--json` prints the report itself.

## `scripts/epic.mjs`: `export const parseDelegateFlags = (flag, args) => {`

The delegation flags (#188), parsed. Pure, so the CLI and its test read the
same thing. Shape checks only: whether each id is a \`gate: after\` task is
\`mergeDelegations\`' question, asked once the DAG is known.

@param {(name: string) => string|null} flag
@param {string[]} args

## `scripts/epic.mjs`: `export const featureMapExists = (root) => {`

The map lives at docs/feature-map.md, or one per package one level down
(coduo-games: game-blocks/docs/feature-map.md).

## `scripts/epic.mjs`: `export const loadReport = ({ root, repo, number, baseBranch, bodyPath }) => {`

`--epic-body=<path>` substitutes a local file for the epic's body while still
fetching the real epic and its real sub-issues. It exists so `coduo-tickets`
(and this build's acceptance evidence) can check a block against live issue
numbers *before* writing it back to the epic. It never writes anything.

## `scripts/epic.mjs`: `liveEpics: liveEpics({ root, exclude: number }),`

Every OTHER epic running against this clone right now. Read here rather
than inside `validateEpic` so that function stays a pure function of a
fetched epic; this is the only caller that has a checkout to look at.

## `scripts/epic.mjs`: `const startedTasks = (root) => {`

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

## `scripts/epic.mjs`: `export const planReview = async ({ root, config, epic, report, instructions, runDir, quiet, repo }) => {`

`repo` names the carry-forward store (scripts/plan-review.mjs), which lives
outside the repository. A kept `needs_human` finding joins the stop forecast
here, after the review and before anything reads the forecast: the
`--unattended` check, the launch row and the hand-over to the Runner.

## `scripts/epic.mjs`: `const outcome =`

`--plan-review` is opt-in and nothing else turns it on, because plain
`afk validate` is the offline, token-free, auth-free acceptance path: it
must stay usable with no LLM at all, and must keep creating nothing inside
the repository. With the flag it starts one read-only agent and writes its
transcript to a throwaway directory outside the working tree.
`--unattended` does not turn it on: `afk epic` reviews at launch and refuses
there, and paying here as well ran the review twice per launch.
The carry-forward store it reads and writes is outside the repository too.

## `scripts/epic.mjs`: `const cliEpic = async ({`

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

## `scripts/epic.mjs`: `restart = null,`

`{ attempt, … }` on a process an auto-restart started (#146), else null.

## `scripts/epic.mjs`: `const explicit = explicitTaskId ? normalizeId(explicitTaskId) : null;`

A `--task=<id>` naming a task this epic does not have is a typo, and the
cheapest possible place to say so is here — before the plan review spends a
session and before anything is created. `runAuto` refuses it too, but only
after all of that has already happened.

## `scripts/epic.mjs`: `{ const checked = mergeDelegations({`

A delegation of a task that is not \`gate: after\`, or with no condition, is
refused here, before anything is created. \`runAuto\` asks again against
the delegations already in state, which only it can read.

## `scripts/epic.mjs`: `{ const { herdrRefusal } = await import("./auto.mjs");`

---------------------------------------------------------------------
Preflight. Everything here is free, offline and deterministic, and none of
it can be influenced by the plan review or the branch below — so it runs
FIRST. `runAuto` repeats both of these checks, but it is the last thing
this command reaches: three failed starts in one live epic meant three paid
plan-review sessions billed for a run that never scheduled a task, and a
dirty tree refused a run only after the feature branch had been created.
---------------------------------------------------------------------

## `scripts/epic.mjs`: `{ const { herdrRefusal } = await import("./auto.mjs");`

The FIRST thing in the preflight, because it is the cheapest refusal this
command has: Codex on the herdr runtime cannot work at all, and every line
below spends something — a paid plan-review session, a branch, a draft PR.
`runAuto` repeats it for the operator who ran `afk auto` directly.

## `scripts/epic.mjs`: `const { exitAfterFatal, restartAfterFatal, restartBudget } = await import("./restart.mjs");`

`autoRestart` is read now, so a typo refuses before anything is spent
rather than at the first fatal hours in (#146).

## `scripts/epic.mjs`: `const runRoot = useWorktree ? epicWorktree(root, report.epic.id) : root;`

With `--worktree` the run does not touch this checkout, so its state is the
operator's business and not this command's — that separation is the whole
point of the flag. What must be clean is the tree the integrator commits
into, which is the epic's own worktree: absent on a first run, and worth
checking on a restart into one left mid-edit.

## `scripts/epic.mjs`: `for (const found of sharedBuildPaths(root)) {`

A warning, never a refusal: a fixed build directory is legitimate for a
project that never runs two lanes, and this runner cannot tell. Every
worktree gets a private parent, so a one-level escape is already per-lane;
what is reported here is the remainder that still reaches shared ground.

## `scripts/epic.mjs`: `{ const { probeDashboardPort, resolveDashboardPort } = await import("./dashboard-process.mjs");`

The dashboard port, checked here rather than inside `runAuto`. The default
is derived from this checkout's path, so two checkouts of one project cannot
collide; a port held by another project is skipped rather than fatal. This
only proves a port is available — `runAuto` does the binding, deterministic
from the same root — but it makes the collision free instead of costing a
plan review, and it names the remedy on STDOUT rather than in a background
log nobody has opened yet.

## `scripts/epic.mjs`: `{ const outcome = await planReview({`

The semantic tier, and the last line before this command starts creating
things. Everything below it — the branch, the draft PR, `.afk/state.json`,
every worktree — is downstream, so a contradiction here costs one short
read-only session and leaves the repository exactly as it was. It re-runs on
restart for the same reason the DAG is re-fetched on restart: there is no
local copy of the spec, so there is nothing to trust a cached verdict about.

## `scripts/epic.mjs`: `if (unattended) {`

`--unattended`: every stop needs a recorded answer before anything is
created. Without the flag the forecast is printed and never refuses.

## `scripts/epic.mjs`: `const branch = report.branch;`

Create the feature branch. `afk validate` already refused a divergent one,
so this either creates it or checks out a descendant of the base.

## `scripts/epic.mjs`: `if (useWorktree) {`

Where the branch actually gets checked out. `--worktree` puts it in a
worktree of its own so this checkout keeps whatever you had open; without
the flag the run takes the checkout over, as it always has.

## `scripts/epic.mjs`: `const { prMode, PR_EACH, ensureDraftPr, persistPrDelivery, readRunState, renderPrOutcome } = await import("./pr.mjs");`

The epic's draft PR, opened here and nowhere else — feature-branch creation
is the only moment this runner is allowed to create something on GitHub, and
`afk validate` above returns long before this line. Create-or-update: on a
restart the PR already exists, and GitHub is asked for its number rather than
`.afk/state.json` remembering one. The body is rendered from state and the
DAG, one direction only; nothing ever reads it back. A failure here is a
warning, never a halt — see the header of scripts/pr.mjs.

Gated by `pr:` config — only `each` pushes at start. `once` defers to
epic close; `off` never pushes.

## `scripts/epic.mjs`: `const { runAuto } = await import("./auto.mjs");`

The DAG is handed over in memory. No spec file is written, ever.

## `scripts/epic.mjs`: `forecast: report.forecast,`

The stop forecast, with the epic's `stops:` answers, for the launch row.

## `scripts/epic.mjs`: `claimedPaths: report.modifiedPaths ?? [],`

Persisted into `.afk/state.json` so the NEXT epic started against this
clone can see what this one claims. Nothing else reads it back.

## `scripts/epic.mjs`: `epicBase: baseBranch,`

The epic's own base, not `main`. Without it the closeout review diffs the
feature branch against `main` by default rather than against the base the
epic actually stated, and every commit already on that base reads as new.

## `scripts/epic.mjs`: `if (error?.fatal) {`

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

## `scripts/epic.mjs`: `const main = async () => {`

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

## `scripts/epic.mjs`: `const rawNumber = positional.slice(1).find((arg) => /^#?\d+$/.test(arg));`

The issue number is the one positional that looks like an issue number, so a
space-form flag value (`--repo owner/name`) cannot be mistaken for it.

## `scripts/epic.mjs`: `const flag = (name) => {`

Both `--repo=o/n` and `--repo o/n`. The rest of the runner only accepts the
first, but a human (and the coduo-afk skill) types the second at least as
often, and silently falling back to the wrong repository is a nasty way to
learn the difference.

## `scripts/epic.mjs`: `const restartModule = mode === "epic" ? await import("./restart.mjs") : null;`

A restarted run (#146) takes its restart variables out of the environment
first, so nothing it spawns inherits them, and starts only once the
process it replaces is gone. `AFK_RESTART_WAIT_MS` is a test seam for the
60-second wait.

## `scripts/epic.mjs`: `if (restart && process.exitCode && !fatal) {`

A restarted run that stopped without reaching its scheduler — any refusal,
here or in `runAuto` — still carries its predecessor's fatal. Say so where
`afk status` and a human will see it, or status goes on reading
"restarted after fatal (1 of 2)" over a run that is not running.

## `scripts/epic.mjs`: `main().catch((error) => {`

`process.exitCode`, never `process.exit()`, for the reason scripts/auto.mjs
gives: this process has written a run's worth of lines to a pipe.

