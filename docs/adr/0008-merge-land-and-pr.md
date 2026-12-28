# 0008: Merge, land, finish, review and the draft PR

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/finish.mjs`: `import { cpSync, readdirSync, readFileSync, rmSync } from 'node:fs';`

`afk finish` — the end-of-run checklist, in one place.

Everything it does is local and reversible. It does NOT merge the PR, and that is a design position rather than caution: the merge is the last human checkpoint in a run nobody watched, and every other irreversible boundary here is already advisory for the same reason — the closeout review marks nothing complete, and a `gate: after` needs a human `--accept`. A runner that landed its own work on main would be trusting the agents that wrote the code to also decide it ships. So this prints the merge command; you run it.

It reads the closeout review off disk and never spawns one. `afk verify` owns that and costs tokens; `finish` stays free and offline.

### `scripts/finish.mjs`: `const IN_FLIGHT = new Set(['pending', 'running', 'ready_to_integrate', 'integrating']);`

A lane that is still moving, or about to. Anything else has stopped for good — including `failed` and `blocked`, which are reported below as warnings rather than blockers: landing the tasks that worked is the operator's call.

### `scripts/finish.mjs`: `export const laneUntracked = (root, { list = listAfkWorktrees, untracked = untrackedIn } = {}) =>`

Untracked files sitting in a retained lane worktree — exactly what `pruneLanes` below deletes without ever naming.

A failed or blocked lane keeps its worktree deliberately, and a builder whose output is a document rather than code leaves it untracked there. One run's single most valuable artifact — a 138-line device-acceptance checklist, the thing the human needed in hand to close the epic — sat as `?? docs/acceptance/` in a lane, one routine `afk finish` from deletion, with nothing in `afk status` saying so (epic-4 §5). Retaining the worktree is not enough if the next documented command deletes it.

`list` and `untracked` are injected so this is testable without a repo, and exported so `afk status` can report the same lanes while the run is going.

### `scripts/finish.mjs`: `export const finishBlockers = ({ state, lockPid = null, alive = () => false, lanes = [] }) => {`

Why this run cannot be finished yet, in the order a human should fix them.

Pure so it can be tested without a repo. `lockPid` is null when no lock file exists; `alive` answers whether that pid is still running, because a lock left by a killed orchestrator must not wedge the command forever. `lanes` is `laneUntracked`'s answer, empty when the operator has said to discard it.

### `scripts/finish.mjs`: `for (const lane of lanes)`

Last, because it is the only blocker whose fix is "go and look at a file". A blocker rather than a warning: the very next thing this command does is delete these, so a line printed after the fact would be an obituary.

### `scripts/finish.mjs`: `export const pruneLanes = (root, taskIds = null, { setup = null } = {}) => {`

Remove every lane worktree and branch the run left behind.

`removeTaskWorktree` already runs on a passing task, so on a clean run this finds nothing. What it is for is the other endings: a failed or blocked lane keeps its worktree deliberately, and a branch whose delete was refused only left a warning in the log at the time.

The path comes from `git worktree list`, never from `taskWorktree()`. That is why this does not call `removeTaskWorktree`: that function reconstructs the path from the id, so a lane sitting anywhere else — an older layout, another `AFK_WORKTREE_ROOT` — is reported removed while it is still on disk.

Branches go with `git branch -d`, never `-D`. An unmerged lane refusing to delete is the correct outcome: that is unlanded work, and it is named in the output instead of being destroyed.

`taskIds` scopes the BRANCH pass. `git branch` answers for the repository, so once two epics run from two worktrees of one checkout it lists both epics' lanes — and this would try to delete a sibling epic's live branch, or at best report it as this run's problem. The worktree pass is already scoped by `listAfkWorktrees`. Null means "every `afk/task-*` branch", which is right for the one-epic-per-checkout case and is what a caller without run state gets.

`setup` is the project's `worktreeSetup`. Its `finish` hook runs in each worktree BEFORE the worktree is removed (#109): a device a lane's check created is the same kind of leftover as the worktree, and the project's hook needs the path as `$PWD` to name it — which it cannot be once the directory is gone. The hook's exit and output come back as `hooks`, one row per command per lane, for the caller to print; a hook that fails neither stops the next lane's nor keeps the worktree.

### `scripts/finish.mjs`: `const listed = run(`

Branch deletion is deliberately a second pass over `git branch`, not part of the loop above: it also catches a branch whose worktree was already gone, and a branch cannot be deleted while a worktree still holds it anyway.

### `scripts/finish.mjs`: `else kept.push('${branch} — ${deletion.stderr.trim().split('\n')[0] || 'not merged'}');`

First line only: git follows the refusal with two lines of advice, one of which is `git branch -D` — exactly the thing this must not encourage.

### `scripts/finish.mjs`: `const claims = pruneOrphanClaims();`

Repo folders under ~/code/worktrees left holding only a claim on a clone that has since been deleted. Returned apart from `removed`, which callers count as lanes.

### `scripts/finish.mjs`: `export const removeEpicWorktree = ({ root, epicId, setup = null, main = mainCheckout(root), now = Date.now, force = true }) => {`

Remove the epic's own worktree — `afk epic --worktree`'s checkout — and the `<slug>-<id>` directory the runner made to hold it, build output included.

Whoever creates the parent deletes it. Lanes already do (`removeTaskWorktree` removes `<id>/`); the epic's parent was left behind, and a project that builds one level outside its checkout (`target-dir = "../.atlas-target"`) left 15–18 GB in it per epic: three closed epics, 48 GB, each folder holding only the build directory once the checkout had been removed by hand.

`root` is the checkout `finish` runs in. Anything `ownedEpicParent` does not recognise as this epic's is `refused` and left alone — which is also the ordinary answer for a run in the main checkout.

Order matters: the `worktreeSetup.finish` hook runs first, so whatever it writes is inside the checks that follow. Then the folder is `kept`, named, and never forced when the checkout holds changes that are not the runner's own (`.afk/` and the `worktreeSetup` link/copy entries), when its HEAD is on no local branch, when `git worktree remove` fails, or when the parent holds anything but build caches once the checkout is gone. Ignored files do not block; the top-level ones that go with the folder are returned as `ignored` so the caller can print them.

The run's `.afk/` (state, logs, the closeout review) is copied to the main checkout's `.afk/archive/epic-<id>/` before the delete — the path `afk archive` uses — because the delete would otherwise take the only record of the run with it. A copy that fails keeps the worktree. The epic's branch is not touched: it is the PR.

Call it last. It deletes the process's own cwd; git runs from `main` after.

`force: false` is the merge verb's (scripts/merge.mjs): it has already checked `git status --porcelain` is empty, and asks git to refuse rather than override anything that appeared since.

### `scripts/finish.mjs`: `const contains = run("git for-each-ref --contains HEAD --format='%(refname)' refs/heads", { cwd: root });`

Fail direction: closed. Commits on no local branch (a detached HEAD) exist only in this checkout's reflog; removing it would orphan them. Not `git branch --contains`: it lists the detached HEAD itself as a branch.

### `scripts/finish.mjs`: `const isCache = (path) => existsSync(resolve(path, 'CACHEDIR.TAG'));`

Ignored files never block (every build leaves some), but a lost `.env.local` should at least be visible. Build caches and the runner's own entries are not worth naming. `-unormal` keeps an ignored directory to one line instead of one per file. Fail direction: open. This is a listing, not a guard; a failed read names nothing.

### `scripts/finish.mjs`: `cpSync(resolve(root, '.afk'), archived, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });`

Fail direction: closed. A collision throws rather than merging this run's record into another's.

### `scripts/finish.mjs`: `const remove = run('git worktree remove${force ? ' --force' : ''} ${shellQuote(root)}', { cwd: main });`

Fail direction: closed. A worktree git will not remove (locked, say) keeps its parent: git's refusal is the only word on why, and rm would override it.

### `scripts/finish.mjs`: `if (existsSync(parent)) {`

Fail direction: closed. Two clones can share one slug (/x/a-b and /x/a/b both make `x-a-b-<id>`), so the parent may hold another epic's checkout. Only build caches may remain beside ours; anything else keeps the parent.

### `scripts/finish.mjs`: `export const renderFinishHooks = (hooks) =>`

What `finish` prints for each `worktreeSetup.finish` hook it ran: the exit code, and the hook's own output — the runner does not know what the hook deleted or kept, so the hook's stdout is the only listing there is.

### `scripts/finish.mjs`: `export const branchHead = (root, branch) => {`

The commit the feature branch points at right now, or null when it cannot be resolved (no branch recorded, or the ref is gone). This is the other half of the staleness check in `renderVerifierOutcome`: the report knows which commit it read, and only the repository knows which one is current.

### `scripts/finish.mjs`: `export const renderCloseoutReview = (report, epicId, currentHead = null) =>`

What `finish` prints about the closeout review. Exported so the staleness path is testable without a repo or a run — `cli` below only supplies the arguments.

### `scripts/finish.mjs`: `const reaped = (await closeHerdrEpic(root, { lanes: true })) ?? { panes: 0, workspaces: 0 };`

The herdr side of pruning. A runner that closed the epic has already closed the integrator's workspace, so a clean run prints zeros; a runner that died before its close leaves that pane (and its broker) at the prompt until something closes it (#111). Lane workspaces go here too: a failed lane's pane was kept beside its retained worktree, and this is the command that prunes the worktree. The count is printed either way, so an orphan is visible here rather than in `ps`.

### `scripts/finish.mjs`: `if (process.argv.includes('--push')) {`

--push is the human's on-demand trigger and intentionally ignores the `pr:` config mode — a human who types `--push` has decided they want the push regardless of whether the run was configured to push automatically.

### `scripts/finish.mjs`: `const main = mainCheckout(root);`

Last: it deletes this process's cwd. Kept when a task did not pass, because rerunning `afk epic --worktree` resumes from this checkout and its `.afk/`.

### `scripts/finish.mjs`: `console.log('FINISH: retained epic worktree ${root} — state lists no tasks, so nothing shows the run finished.');`

Fail direction: closed. No tasks means nothing proves the run finished.

### `scripts/finish.mjs`: `if (isMainModule(import.meta.url)) {`

Not a top-level await: scripts/epic.mjs documents why one deadlocks a dynamic import in this repo. Same shape as verifier.mjs.

### `scripts/finish.test.mjs`: `import { execFileSync } from 'node:child_process';`

`afk finish` pruning, end to end against a real repo: the `worktreeSetup.finish`
hook reaches every lane worktree before it goes (#109).

### `scripts/finish.test.mjs`: `const setup = { finish: ['printf '%s\\n' "$PWD" >> ${JSON.stringify(log)}; echo kept nothing; exit 1'] };`

Exits 1 every time: the first lane's failure must not skip the second's
hook, and neither failure may keep a worktree or throw out of `finish`.

### `scripts/finish.test.mjs`: `assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').sort(), [...lanes].sort(), 'the hook saw each lane as $PWD');`

`base` is realpath'd, so git lists the lanes by the same path the hook saw.

### `scripts/finish.test.mjs`: `assert.deepEqual(renderFinishHooks(hooks), [`

Rendered with the hook's own output, since only the hook knows what it deleted.

### `scripts/finish.test.mjs`: `const { base, main, lanes } = fixture(t);`

Most worktrees are removed mid-run by `removeTaskWorktree`, the moment a
lane integrates. A hook that only ran under `afk finish` would meet the
failed lanes and miss the 14 devices for pruned worktrees the issue counted.

### `scripts/land.mjs`: `import { existsSync } from "node:fs";`

scripts/land.mjs — `afk land <pr>` (#228).

Merges a NON-epic pull request after five checks of its own, so one narrow, checked verb (with one allow line naming it) replaces a `gh pr merge` the auto-mode classifier refuses:

ci-green         every check on the PR concluded success, skipped or neutral, and at least one success, on the head or before the runner's status commits (`ciBeforeStatusCommits`); no check that ran passes only with `merge.ci: none` in config not-a-base-push  the PR's head is not its own base branch owner-approval   the repository owner approved the PR, or commented an explicit approval with no agent's mark, and no review since takes it back. With `land: { ownerApproval: delegated }` in .afk-setup/config.yaml the owner delegated non-epic merges: the approval is not required (an owner request for changes still fails it), and after the merge the PR gets a comment recording the delegation. land-pr-review   a comment carries `<!-- coduo-land-pr:reviewed <sha> -->` whose sha is a 7-40 hex prefix of the PR's current head, the same marker coduo-gate's require-review hook demands of a Bash `gh pr merge`. Delegation does not waive it: it replaces the owner's approval, not the review. merge-checks   the commit statuses `mergeChecks` lists, see `scripts/merge-checks.mjs` below.

An epic PR (it carries `prMarker`) is refused: `afk merge` owns those, with the full guardrails. `--dry-run` prints the checks and the merge it would run, and changes nothing. The merge itself is `gh pr merge --match-head-commit` at the head the checks read, so a push after the checks fails the merge.

Fail direction: closed. A `gh` call that fails, or an answer that does not parse, is a failed check.

### `scripts/land.mjs`: `export const AGENT_MARK = /<!-- afk:|Generated (?:with|by) \[Claude Code\]|claude\.ai\/code|claude\.com\/claude-code/i;`

The runner and Claude sessions post through `gh` (or the GitHub MCP) as the owner, so a comment by the owner's login is not on its own the owner's word. These are the marks they leave: the runner's `<!-- afk:` comments, Claude Code's footers ("Generated with" and this epic's "Generated by"), and a Claude session link. Exported: `afk fate --by=owner` applies the same test.

### `scripts/land.mjs`: `const APPROVAL = /^\s*(?:\/land|\/approve|lgtm|approved?\b|ship it|land it)/im;`

What counts as the owner saying "merge it" in a comment: a line that starts with one of these. Any other comment, a review listing findings included, is not an approval (#235 S1).

### `scripts/land.mjs`: `if (!Array.isArray(checks)) {`

`gh pr checks` exits non-zero while a check is pending or failed, with the JSON still on stdout; with none at all it says so on stderr.

### `scripts/land.mjs`: `if (config?.merge?.ci === "none" && noCheckRan(states)) {`

Zero checks pass only under `merge.ci: none`, the same key `afk merge` reads. All checks skipped or neutral
counts the same (2026-12-22), through `noCheckRan` in `scripts/merge-checks.mjs`.

### `scripts/land.mjs`: `const ownerApproval = (pr, owner, { delegated = false } = {}) => {`

The owner's approval, and nothing after it that takes it back (#235 S1, S2): an APPROVED review by the owner, or an owner comment (or COMMENTED review) with an explicit approval line, carrying no agent mark. Refused when the owner's latest review requests changes, or when any review that is not an approval came after the latest approval.

### `scripts/land.mjs`: `let config = {};`

Fail closed: a config that does not load could hide a misspelt delegation or a missing one, so refuse rather than guess either way.

### `scripts/land.test.mjs`: `import test from "node:test";`

> `afk land <pr>` (#228): merge a non-epic PR only after its own checks.
>
> Driven through the `afk` CLI with a fake `gh` on PATH. The fake answers from
> JSON files the test writes and logs every call, so a test can tell a merge
> that ran from one that did not. Nothing reaches GitHub.

### `scripts/land.test.mjs`: `const owner = (extra) => ({ author: { login: "owner" }, authorAssociation: "OWNER", ...extra });`

> Fix pass (#235 review S1, S2, S8)
> ---------------------------------------------------------------------------

### `scripts/land.test.mjs`: `[owner({ body: "LGTM\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_", createdAt: "2026-10-13T10:00:00Z" })],`

> The footer this epic's reviewer and coordinator post under the owner's login.

### `scripts/land.test.mjs`: `[owner({ body: "S1 (MUST-FIX): land.mjs counts an agent's comment as approval.", createdAt: "2026-10-13T10:00:00Z" })],`

> A comment from the owner that approves nothing: a review listing a MUST-FIX finding.

### `scripts/land.test.mjs`: `[{ ...PR, reviews: [{ author: { login: "reviewer" }, authorAssociation: "COLLABORATOR", state: "COMMENTED", body: "this leaks a token", submittedAt: "2026-10-13T11:00:00Z" }] }, /COMMENTED review by reviewer .*after/],`

> Approved by comment, then someone else's review that is not an approval.

### `scripts/land.test.mjs`: `const { land } = machine(t, { pr: { ...PR, comments: [], reviews: [`

> An approval after the later review stands.

### `scripts/land.test.mjs`: `test("with land.ownerApproval: delegated, a PR with no owner approval lands and the PR gets a comment saying why", (t) => {`

> Delegated landing: `land: { ownerApproval: delegated }` in the repo's config
> ---------------------------------------------------------------------------

### `scripts/land.test.mjs`: `test("with merge.ci: none, a PR with zero checks passes ci-green naming the config; a red or pending check still blocks", (t) => {`

> `merge.ci: none` (the key `afk merge` reads) also covers `afk land`.

### `scripts/merge-guards.mjs`: `import { createHash } from "node:crypto";`

> scripts/merge-guards.mjs — the merge guardrails (epic #186, #188).
>
> One evaluation of every guardrail an unattended merge or a delegated
> acceptance must clear. Two callers: the Runner at the `awaiting_acceptance`
> park and `afk epic <n> --accept=<id> --delegated` (scripts/auto.mjs), and the
> merge verb (#187). Neither may skip a guardrail; there is no flag for it.
>
> Each guardrail returns `{ name, status: "pass" | "fail" | "wait", evidence }`.
> `wait` is "not decided yet" (a CI check still running) and is never a pass.
>
> Fail direction: CLOSED, every one. A missing or unreadable input — no fixer
> report, a report that is not JSON, no closeout review, no one-way-door globs,
> a `gh` or `git` call that failed — is a `fail` naming the input, never a
> pass and never a throw. The cost of a wrong pass is a merge or a sign-off
> nobody gave; the cost of a wrong fail is a gate that waits for the owner.
>
> `gh` and `git` arrive as injectable runners, the `exec` pattern of
> `findEpicPr` in scripts/pr.mjs: `(command, options) => { status, stdout, stderr }`.

### `scripts/merge-guards.mjs`: `export const MAX_PIXEL_SHARE = 0.01;`

> The screenshot bar (docs/product/chief-of-staff/discussion.md): a baseline
> that moved by more than 1% of its pixels is a change a human looks at.

### `scripts/merge-guards.mjs`: `export const acceptanceRoot = (env = process.env) =>`

> Where walkthrough evidence lives; outside the repo and outside `.afk/`.

### `scripts/merge-guards.mjs`: `export const guardsPassed = (guards) => guards.length > 0 && guards.every((guard) => guard.status === "pass");`

> Every guardrail passed. A `wait` is not a pass.

### `scripts/merge-guards.mjs`: `export const doorGlobs = (config) => {`

> The project's one-way-door globs, read off the `oneWayDoors` key the sibling
> epic's lint declared (scripts/criteria-lints.mjs). Null when undeclared or
> malformed: the caller fails, because "no doors" cannot be told from "nobody
> said".

### `scripts/merge-guards.mjs`: `const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);`

> PNG: decode 8-bit RGB/RGBA, non-interlaced, with node:zlib only.
> ---------------------------------------------------------------------------

### `scripts/merge-guards.mjs`: `export const decodePng = (buffer) => {`

> @returns {{width: number, height: number, rgba: Buffer}}
> @throws on anything it does not support, by name

### `scripts/merge-guards.mjs`: `export const pngDifference = (before, after) => {`

> The share of pixels whose RGBA differs, 0..1. Different dimensions, or a
> side that will not decode, is `Infinity` — above any bar — with the reason.

### `scripts/merge-guards.mjs`: `export const DELEGATE_EVIDENCE = ["walkthrough"];`

> Delegation, recorded at launch
> ---------------------------------------------------------------------------

### `scripts/merge-guards.mjs`: `export const mergeDelegations = ({ dag, supplied = [], existing = {}, waiver = null, existingWaiver = null, inLane = null, at = new Date().toISOString() }) => {`

> Merge the delegations a launch supplies into the ones state holds. Pure.
> Additive, like `--instructions`: a new id is added, the same id with the
> same condition and evidence is a no-op, and the same id with anything
> different is refused — a restart cannot rewrite what the owner delegated.
>
> @param {{id: string, condition: string, evidence?: string|null}[]} supplied
> @returns {{ok: true, delegations: object, waiver: object|null, added: string[]} | {ok: false, reason: string}}

### `scripts/merge-guards.mjs`: `export const renderDelegations = (delegations = {}, waiver = null) => [`

> Delegations and the waiver as log lines, for the launch and `afk status`.

### `scripts/merge-guards.mjs`: `export const evaluateMergeGuards = (ctx) => {`

> The guardrails
> ---------------------------------------------------------------------------

### `scripts/merge-guards.mjs`: `export const evaluateMergeGuards = (ctx) => {`

> Evaluate every guardrail. Never throws: a guardrail that throws is a `fail`
> carrying the error.
>
> @param {object} ctx
> @param {string} ctx.root          the epic's checkout, on its branch
> @param {string} ctx.epicId
> @param {string|null} ctx.taskId   the gate being accepted, when there is one
> @param {object} ctx.state         parsed .afk/state.json
> @param {object} ctx.config        the loaded project config
> @param {string} [ctx.base]        the epic's base branch, fetched from `origin`
> @param {string|null} [ctx.repo]   owner/name; asked of `gh` when absent
> @param {object|null} [ctx.delegation] `state.delegations[taskId]`
> @returns {{name: string, status: "pass"|"fail"|"wait", evidence: string}[]}

### `scripts/merge-guards.mjs`: `export const evaluateGuard = (name, ctx) => {`

> One guardrail by name, with the same never-throw wrapper.

### `scripts/merge-guards.mjs`: `const withInputs = (ctx) => {`

> The inputs, read lazily and once, so a guardrail that never needs `gh` never
> calls it and a test scripts only what the guardrail under test reads.

### `scripts/merge-guards.mjs`: `baseRef: () => once("base", () => {`

> Fetched once; every guardrail that diffs against the base reads this ref.

### `scripts/merge-guards.mjs`: `fates: () => once("fates", () => {`

> The fates ledger (#228), read once. An unreadable line throws, so every
> guard that reads it fails closed naming the line.

### `scripts/merge-guards.mjs`: `const ownerWaiver = (fates, ...titles) => titles.flat().filter(Boolean).map((title) => fates.get(findingId(title))).find(ownerCleared) ?? null;`

> A finding the owner accepted or dropped with `afk fate` (#228), matched by
> any of the texts it was raised under.

### `scripts/merge-guards.mjs`: `` const waivedText = (waivers) => (waivers.length ? `; waived ${waivers.map(describeWaiver).join("; waived ")}` : ""); ``

> Every waiver, named in the guard's output so `afk merge` shows the owner each
> finding a fate lifted, who decided and where they said it (#235 S3).

### `scripts/merge-guards.mjs`: `const reviewAtHead = (c) => {`

> 1. The review read the head, or the head moved only by status commits.

### `scripts/merge-guards.mjs`: `const mustFixCleared = (c) => {`

> 2. No must-fix left open after the fixer, and its gate green at the head.

### `scripts/merge-guards.mjs`: `if (verifier.afterFixPass === true && (fixer.reviewHead ?? null) !== (verifier.head ?? null)) {`

> The re-review `afk close --redo` runs after the one fix pass (#235 S7): no
> fixer answers it, so its own must-fix lines are judged against the fates.
> Only a review close.mjs marked as that; any other mismatch is stale.

### `scripts/merge-guards.mjs`: `const mustFixCount = (c) => {`

> 3. Four or fewer must-fix items.

### `scripts/merge-guards.mjs`: `const mustFixOneWay = (c) => {`

> 4. No must-fix, fixed or open, touches a one-way door.

### `scripts/merge-guards.mjs`: `const ciGreen = (c) => {`

> 5. Every check on the PR concluded success, skipped or neutral, and at least one success.

A skipped check on a draft PR is a fail (2026-12-22). gitback's Depot workflows skip drafts and report
`check / check: completed/skipped` (seen on `28cd5ae7`), and `afk merge` runs `gh pr ready` only after the
guards pass, so CI that never ran read as green. The worse error is merging on CI that never ran, so any
skipped check on a draft fails, even one that is always skipped. The way out is `gh pr ready <n>`, which
the message names. On a ready PR a skipped check passes beside a success: gitback always has a skipped
"Mintlify Deployment". If every check is skipped or neutral, no check ran and the guard fails: after
`gh pr ready` the old skipped run stays listed until the new one registers. With `merge.ci: none` that case
is read as zero checks, in draft or not, so the recorded green gate at the head decides. The guard
never marks the PR ready itself: `--dry-run` writes nothing.

### `scripts/merge-guards.mjs`: `if (!Array.isArray(checks)) {`

> `gh pr checks` exits non-zero while a check is pending or failed, with the
> JSON still on stdout; with none at all it says so on stderr.

### `scripts/merge-guards.mjs`: `const trialMerge = (c) => {`

> 6. The base merges into the head without a conflict, in a throwaway worktree.

### `scripts/merge-guards.mjs`: `const oneWayDoorPaths = (c) => {`

> 7. No changed path behind a one-way door.

### `scripts/merge-guards.mjs`: `const launchStatus = (c) => {`

> 8. Pre-launch, or launched under the user-facing rule with a health probe.

The status comes from GitHub Releases over the changed paths, never from config
(`scripts/launch-status.mjs`, `docs/adr/0013-plan-review-and-stop-forecast.md`).

### `scripts/merge-guards.mjs`: `if (!facing.length) return pass(name, `${status}; no changed path is user-facing`);`

> (a) nothing a user sees changed.

### `scripts/merge-guards.mjs`: `const baselines = Array.isArray(merge.screenshotBaselines) ? merge.screenshotBaselines : [];`

> (b) every user-facing change is a screenshot baseline that moved by 1% or less.

### `scripts/merge-guards.mjs`: `` const show = (ref) => c.git(`git show ${shellQuote(`${ref}:${path}`)}`, { cwd: c.root, encoding: "buffer", maxBuffer: SCREENSHOT_MAX_BUFFER }); ``

> A real screenshot is well over spawnSync's 1 MB default buffer.

### `scripts/merge-guards.mjs`: `const waiver = c.waiver ?? c.state?.userFacingWaiver ?? null;`

> (c) a human waived it at launch.

### `scripts/merge-guards.mjs`: `const walkthrough = (c) => {`

> 9. The walkthrough evidence matches the gate's checklist, step for step.

### `scripts/merge-guards.test.mjs`: `import { test } from "node:test";`

The merge guardrails and delegated acceptance (#188).

No test here calls GitHub: `gh` is `fakeGh`, which throws on any command the
test did not script. `git` is real, against throwaway repositories with a
local bare `origin`, so `trial-merge` merges for real but never anywhere that
matters.

### `scripts/merge-guards.test.mjs`: `process.env.AFK_WORKTREE_ROOT ??= mkdtempSync(join(tmpdir(), "afk-guards-worktrees-"));`

Run on its own (`node --test scripts/merge-guards.test.mjs`), the runs below
would put lanes and role checkouts under the real ~/code/worktrees (#235 S6).
`afk selftest` sets both roots; this does the same when they are unset.

### `scripts/merge-guards.test.mjs`: `const encodePng = (width, height, pixel = () => [255, 255, 255, 255]) => {`

A PNG, filter 0, 8-bit RGBA. `pixel(x, y)` returns [r, g, b, a].

### `scripts/merge-guards.test.mjs`: `const makeRepo = ({ baseFiles = {}, headFiles = { "src/app.js": "export const app = 1;\n" }, mainAfter = null } = {}) => {`

A checkout on branch `feat` with a bare `origin` holding `main`. `baseFiles`
land on main, `headFiles` on feat, `mainAfter` on origin's main after feat
branched (the trial merge's other side).

### `scripts/merge-guards.test.mjs`: `const writeCloseout = (root, head, { mustFix = ["src/app.js returns the wrong value"], fixed = null, left = [], gate = "no_commit" } = {}) => {`

The review, the fixer's report and its gate, all at `head`.

### `scripts/merge-guards.test.mjs`: `const fakeGh = (script = []) => {`

A `gh` that answers only what the test scripted, and throws on anything else.

### `scripts/merge-guards.test.mjs`: `test("a missing fixer report, an unparseable one, no review, and no door globs each fail without throwing", () => {`

The four missing-input cases the ticket names: each fails the guardrail that
reads it, and none throws.

### `scripts/merge-guards.test.mjs`: `const all = evaluateMergeGuards({ root: fx.root, epicId: EPIC, state: {}, config: {}, gh: fakeGh() });`

And the whole evaluation, with every input missing, returns rather than
throws. `trial-merge` reads only git, which is present, so it may pass.

### `scripts/merge-guards.test.mjs`: `assert.equal(readFileSync(join(clash.root, "shared.txt"), "utf8"), "feature side\n");`

The checkout itself was never touched.

### `scripts/merge-guards.test.mjs`: `const noise = (moved) => encodePng(700, 700, (x, y) => {`

700×700 of noise deflates to about 2 MB; one pixel moves in the head.

### `scripts/merge-guards.test.mjs`: `const rgb = encodePng(2, 2, (x) => (x ? [10, 20, 30, 255] : [40, 50, 60, 255]));`

RGB (colour type 2) with a Paeth-filtered row, written by hand.

### `scripts/merge-guards.test.mjs`: `commit(fx.root, { "docs/progress.md": "# progress\n" }, "afk: update task status");`

A status commit does not stale the record.

### `scripts/merge-guards.test.mjs`: `writeWalkthrough(acceptRoot, fx.head);`

The head moved past more than status commits since the record.

### `scripts/merge-guards.test.mjs`: `writeWalkthrough(acceptRoot, git(fx.root, "rev-parse", "HEAD"), { steps: [] });`

A gate issue with no unticked checklist line fails, even with no steps.

### `scripts/merge-guards.test.mjs`: `const names = (delegation) => evaluateMergeGuards({ ...ctxFor(fx), delegation, gh: fakeGh() }).map((result) => result.name);`

Evaluated only when the delegation asks for it.

### `scripts/merge-guards.test.mjs`: `const fakeClaude = (() => {`

The wired half: runAuto against a real repository, every task pre-seeded so
no builder or merger runs. Same harness as epic-close.test.mjs.

### `scripts/merge-guards.test.mjs`: `try {`

`running` with no worker keeps the run from parking, so only the launch is under test.

### `scripts/merge-guards.test.mjs`: `await launch(root, { delegations: [{ id: GATE, condition: "CI green", evidence: null }], mergeGuards: oneWaits }, dag);`

The park: delegated, CI still running.

### `scripts/merge-guards.test.mjs`: `assert.equal(await launch(root, { accept: [GATE], acceptDelegated: true, mergeGuards: oneWaits }, dag), 1);`

Still waiting: refused, stays parked.

### `scripts/merge-guards.test.mjs`: `assert.equal(await launch(root, { accept: [GATE], acceptDelegated: true, mergeGuards: allPass() }, dag), 0);`

CI went green.

### `scripts/merge-guards.test.mjs`: `const afkCli = new URL("../afk.mjs", import.meta.url).pathname;`

---------------------------------------------------------------------------
The fates ledger (#228): a decided finding stays decided
---------------------------------------------------------------------------

### `scripts/merge-guards.test.mjs`: `const OWNER_SAID = "https://github.com/acme/app/pull/545#issuecomment-7";`

A fake `gh` that answers the one `gh api` call an owner fate makes: comment 7,
written by the owner, which the fate cites.

### `scripts/merge-guards.test.mjs`: `test("a #545-shaped history: a finding fated accepted and raised again does not block; an unfated must-fix still does", () => {`

#545: nine reviews raised 17 must-fix items, about six of them already
decided. Replayed here: The owner accepts one finding, the next review raises
it again beside a new one, and only the new one blocks `afk merge`.

### `scripts/merge-guards.test.mjs`: `writeCloseout(fx.root, fx.head, { mustFix: [ACCEPTED, COS], left: [ACCEPTED, COS] });`

Review 1, and the fix pass that left the accepted finding open.

### `scripts/merge-guards.test.mjs`: `assert.equal(afkIn(fx.root, "fate", EPIC, cosId, "--dropped", "--reason=cosmetic", "--by=cos").status, 0);`

A fate the chief of staff records is kept, but it is not the owner's call.

### `scripts/merge-guards.test.mjs`: `const head2 = commit(fx.root, { "src/app.js": "export const app = 2;\n" }, "later work");`

Review 2, at a later head: the accepted finding again, and a new one.

### `scripts/merge-guards.test.mjs`: `writeCloseout(fx.root, head2, { mustFix: [ACCEPTED], left: [ACCEPTED] });`

Review 3: only the accepted finding comes back. Nothing blocks.

### `scripts/merge-guards.test.mjs`: `` assert.match(cleared.evidence, new RegExp(`waived ${acceptedId} accepted by owner owner \\(${OWNER_SAID.replace(/[.?]/g, "\\$&")}\\)`)); ``

S3 (#235): every waiver is named, with who decided and where they said it.

### `scripts/merge-guards.test.mjs`: `writeCloseout(fx.root, head2, { mustFix: [COS], left: [COS] });`

A finding the chief of staff dropped still blocks: only the owner's fate counts.

### `scripts/merge-guards.test.mjs`: `writeCloseout(fx.root, head2, { mustFix: [ACCEPTED, "b", "c", "d", "e"] });`

The count guard skips owner-fated lines too: five raised, one accepted.

### `scripts/merge-guards.test.mjs`: `test("S3: an owner fate with no cited comment, appended by hand, does not unblock", () => {`

---------------------------------------------------------------------------
Fix pass (#235 review S3, S7)
---------------------------------------------------------------------------

### `scripts/merge-guards.test.mjs`: `const head2 = commit(fx.root, { "src/app.js": "export const app = 3;\n" }, "later work");`

The re-review `afk close --redo` runs after the pass: a new head, a new
review, and the fixer's report still answering the first review.

### `scripts/merge-guards.test.mjs`: `const stale = guard("must-fix-cleared", fx, { state: stateAt(head2) });`

Without the re-review mark, a stale fixer still answers nothing.

### `scripts/merge-checks.mjs`: `export const evaluateMergeChecks = ({ repo, number, head, gh = run, ciRunning = false }) => {`

The one implementation of `mergeChecks`. `afk land` and `afk merge` run it as the `merge-checks` guard, and coduo-gate's `gh pr merge` hook imports it from this checkout, so the three cannot disagree. Renaming the file or this export breaks that hook.

The config is read from the default branch on GitHub, never from the PR or the local checkout, so a PR cannot loosen its own rule. A config.yaml with no top-level `mergeChecks` is not parsed at all: an unrelated fault in another repo's config must not start refusing its merges.

Fail direction: closed. An answer that cannot be read refuses, because a wrong merge reaches users and a wrong refusal costs one retry.

A check that only needs time (pending, or missing with no `run` command) is a WAIT, like pending CI, so `afk merge --wait` polls it. Anything a person must act on, including a missing status that has a `run` command once CI has finished, is a FAIL. Neither verb starts the run.

### `scripts/merge-checks.mjs`: `const runBeforeStatusCommits = ({ head, prCommits, commitAt, runAt }) => {`

Accepting a gate adds a commit that changes only the progress table, and a paid run on the commit before it still describes the same code. When every status a check needs that is not green is missing from the head, this walks back one commit at a time and stops at the first commit that is not a runner status commit. The rule for one commit is `isStatusFlushCommit` with `isReviewInertChange` in scripts/lib.mjs, the same one the closeout review and the merge guards apply, so a commit that only deletes files under `.agents/evidence/` (the closeout sweep) is passed too (#151).

It asks GitHub, not git, because the coduo-gate hook and `afk land` may run with no clone that has the PR's commits. It reads each commit rather than one comparison, so a change that a later commit undoes, and a merge, are both seen. `prCommits` keeps it inside the PR.

Fail direction: toward a new run. A merge, a commit with no files or with 300 (GitHub's first page), and an unreadable answer all end the walk with nothing counted. The nearest commit with any red, pending or partial status ends it too, so an older green never hides a newer red. A pending one is a WAIT: that run will count, so naming the command would pay for a second.

`runAt` says what one commit has that ends the walk, or null to go on. `merge-checks` and `ci-green` each pass their own, so the walk and its limits exist once.

### `scripts/merge-checks.mjs`: `export const ciBeforeStatusCommits = ({ repo, number, headChecks, gh = run }) => {`

The `ci-green` side of the same rule, for `afk merge` and `afk land` (2026-12-23). habit-tracker starts its check by dispatch, so the commit `afk accept` adds has no checks, and `ci-green` asked for a second paid run on code that had not changed. Its status commits can also carry one skipped `Proof` check (`e68fc2d0`), so a commit on which no check ran (`noCheckRan`: none, or all skipped or neutral) counts as having none, on the head and on each status commit passed on the way. A red, running or successful check on the head decides alone.

The nearest earlier commit on which a check ran decides, and the caller judges its checks as it judges the head's. `gh pr checks` reads only the head, so this reads the commit's rollup and keeps the newest run per name, workflow and event, as `gh` does. A run with no start time counts as the newest, so a queued rerun is not hidden by an older green one.

Fail direction: closed. A failed call, an unknown commit or more than 100 checks counts nothing, and the refusal says why.

### `scripts/merge-checks.mjs`: `export const mergeChecksGuard = ({ review, ci, ...pr }) => {`

`ci` is the verb's own `ci-green` result. While it is a WAIT, a missing or failed status is a WAIT too, so `afk merge --wait` polls until CI ends. Kosho's smoke posts its statuses only when each half ends, about 21 minutes after the start, and never posts pending, so its check run is the only sign that it is going. Before this, `afk merge --wait` started after a smoke dispatch refused at once. An out of date branch, a partial run and an unreadable answer stay a FAIL, because waiting cannot fix them. The coduo-gate hook calls `evaluateMergeChecks` without `ciRunning`, so its answers do not depend on CI.

A failed status that `gh pr checks` lists makes `ci-green` a FAIL, not a WAIT, so a rerun over a red status still refuses until the new status replaces it.

Until the head is reviewed the guard is a WAIT that names no next step. The run it would name can cost money, and a fix from the review makes it void. A repo with no `mergeChecks` passes either way.

### `scripts/merge.mjs`: `import { randomUUID } from "node:crypto";`

`afk merge <epic>` — merge one epic's PR when every guardrail passes (#189).

The verb evaluates every guardrail in scripts/merge-guards.mjs (#188), plus four of its own (`epic-closed`, `pr-head`, `land-pr-review`, `merge-checks`), prints each as `PASS|FAIL|WAIT <name>: <evidence>`, and merges only when all pass: `gh pr ready` for a draft, then `gh pr merge <n> --<method> --match-head-commit <sha>`. After the merge it runs the project's health probe and, when the probe is green, lands the PR the `coduo-land-pr` way: closes the issues, deletes the remote branch, prunes the lanes and removes a clean epic worktree.

Fail direction: CLOSED. Any `fail` or `wait` is a refusal, posted once on the PR. There is no flag that skips a guardrail: no --force, no --admin, no --skip-*. One PR per call, one merge per machine at a time (`merge.lock` in the Runner's home), and nothing here ever reverts: a red probe prints the revert for a human.

Exit codes: 0 merged (or a dry run with every guardrail passing), 1 refused, 2 merged with a red health probe.

Two merge paths (#212). With no `merge.author` in .afk-setup/config.yaml the merge goes through `gh pr merge`, and is authored by whoever runs the verb. With one, the verb merges itself, for repos that deploy only one author's commits: `git merge --no-ff` of the guarded head sha into the fetched base, in a throwaway detached worktree, authored and committed as `merge.author` with one `Co-Authored-By:` trailer per `merge.coAuthors` entry, then a plain (never forced) push of the base. The guardrails and the head-sha check are the same on both paths; the local path re-reads the PR head and the remote branch head just before merging and refuses if either moved off the sha the guardrails ran on, and it merges that sha, never the branch name.

`gh` and `git` arrive as injectable runners, the `exec` pattern of `findEpicPr` in scripts/pr.mjs: `(command, options) => { status, stdout, stderr }`.

### `scripts/merge.mjs`: `export const verdictMarker = (epic) => '<!-- afk:merge-verdict ${epic} -->';`

The verb's refusal comments carry this, so it can find its own last one.

### `scripts/merge.mjs`: `export const mergeLockPath = () => resolve(`

--------------------------------------------------------------------------- The merge lock: one merge at a time on this machine ---------------------------------------------------------------------------

### `scripts/merge.mjs`: `export const mergeLockPath = () => resolve(`

`~/.afk-claude/merge.lock`, beside the gate lock.

### `scripts/merge.mjs`: `export const takeMergeLock = ({ path = mergeLockPath(), holder = {}, alive = pidAlive }) => {`

Take the lock, or name its live holder. A dead holder is taken over through the gate lock's breaker (`takeOver`), so two takers never both win. Created with `link(2)` from a complete temp file, as the gate lock is.

@returns {{release: Function} | {held: object}}

### `scripts/merge.mjs`: `export const epicClosedGuard = (state) => {`

Every task passed (or was a confirmed no-op), and every `gate: after` accepted.

### `scripts/merge.mjs`: `export const prHeadGuard = ({ pr, epic, branch, root, git }) => {`

The PR's head is the local and the remote branch head, and the PR is this epic's.

### `scripts/merge.mjs`: `const METHOD_QUERY = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:MERGED,first:5,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number mergeCommit{messageHeadline parents{totalCount}}}}}}";`

--------------------------------------------------------------------------- Merge method: what the repository's last five merged PRs used ---------------------------------------------------------------------------

### `scripts/merge.mjs`: `export const pickMergeMethod = ({ gh, repo, root }) => {`

Two parents is a merge commit; one parent with GitHub's "Title (#n)" headline is a squash; one parent otherwise is a rebase. The method most of the five used wins; a tie, or no answer, is a merge commit.

### `scripts/merge.mjs`: `export const mergeAuthor = (config) => {`

`{ name, email }` when this repo merges as a configured author, else null.

### `scripts/merge.mjs`: `export const localMergeMessage = ({ pr, branch, coAuthors = [] }) => '${[`

The local merge commit's message: GitHub's headline, then the trailers.

### `scripts/merge.mjs`: `export const mergeVerb = async ({`

@returns {Promise<number>} the exit code

### `scripts/merge.mjs`: `if (env.RUNNER_TASK_ID) {`

A lane does not merge the epic it is part of — the same rule `--accept` follows in scripts/auto.mjs. Checked before anything is called.

### `scripts/merge.mjs`: `const state = readJson(join(root, ".afk", "state.json"));`

The run state is the evidence every guardrail reads, and `afk finish` removes it — so the verb runs before finish, against the epic's run root.

### `scripts/merge.mjs`: `log('MERGE: .afk-setup/config.yaml did not load (${error.message}); the guardrails that read it will fail.');`

Fail closed: the guardrails that read config fail on an empty one.

### `scripts/merge.mjs`: `const evaluate = () => {`

One evaluation: the PR, every guardrail, the method. Reads only.

### `scripts/merge.mjs`: `for (const [id, delegation] of Object.entries(state.delegations ?? {})) {`

A delegated gate that needed walkthrough evidence is re-checked here, at the head being merged, one line per gate.

### `scripts/merge.mjs`: `function postVerdict({ pr, verdict, guards }) {`

One comment per distinct refusal: the same verdict and lines as the verb's own last comment on the PR is not posted again.

### `scripts/merge.mjs`: `} catch {}`

unreadable: post

### `scripts/merge.mjs`: `function localMerge({ pr, author }) {`

The configured-author path (#212). Throws, before anything is pushed, on a head that moved since the guardrails ran, a conflict or a rejected push.

### `scripts/merge.mjs`: `const current = JSON.parse(ghOk('gh pr view ${pr.number} --repo ${shellQuote(slug)} --json headRefOid', 're-read PR #${pr.number}'s head')).headRefOid;`

The same head-sha check `--match-head-commit` makes, made at merge time.

### `scripts/merge.mjs`: `gitOk('git push -q origin ${mergeSha}:${shellQuote('refs/heads/${base}')}', 'push ${base}');`

Never forced: a base that moved since the fetch rejects the push.

### `scripts/merge.mjs`: `function ghMerge({ pr }) {`

The gh path: GitHub merges, authored by whoever runs gh.

### `scripts/merge.mjs`: `let landed;`

The merge stands whatever happens from here: a landing step that throws is reported, never turned into a refusal.

### `scripts/merge.mjs`: `log("MERGE: no probe declared; pre-launch, so going on.");`

`launch-status` has already refused a launched project with no probe.

### `scripts/merge.mjs`: `function writeMeasureRow({ pr, mergeSha, mergedAt, delegatedGates, guards, probe }) {`

Fail direction: open. A measurement is never worth failing a merge that happened.

### `scripts/merge.mjs`: `function land({ pr, mergeSha }) {`

The `coduo-land-pr` steps, for this epic only. Touches no other checkout.

### `scripts/merge.mjs`: `function removeWorktreeIfClean() {`

Last: it deletes the run root. Only the epic's own `--worktree` checkout, only when `git status --porcelain` is empty, and never with force.

### `scripts/merge.test.mjs`: `import test from "node:test";`

scripts/merge.test.mjs — `afk merge`, the guarded merge (#189).

No test here calls GitHub: `gh` is `fakeGh`, which answers only the calls
the test scripted and throws on anything else, so a write nobody planned for
— a `pr merge` in a refusal test, say — fails the test instead of reaching
GitHub. `git` is real, against throwaway repositories with a local bare
`origin`, so `trial-merge`, `pr-head` and the branch delete run for real but
never anywhere that matters. The measure root, the merge lock and the
acceptance root are all temp directories.

### `scripts/merge.test.mjs`: `const READS = /^gh (issue view|pr list|pr view|pr checks|api graphql) /;`

The reads a dry run is allowed to make; anything else fails the test.

### `scripts/merge.test.mjs`: `const makeRun = ({`

A run root on branch `feat`, pushed to a bare `origin` that holds `main`,
with a closeout review, a fixer report and its gate at the head, and a run
state where every task passed and the one `gate: after` is accepted.

### `scripts/merge.test.mjs`: `const script = (fx, { checks = [{ name: "test", state: "SUCCESS" }], pr = {}, comments = [], omit = [] } = {}) => {`

Every read and write a full merge makes. `overrides` replace by pattern source.

### `scripts/merge.test.mjs`: `const third = fakeGh(script(fx, { checks: [{ name: "test", state: "PENDING" }], comments: earlier }));`

A different verdict is a new comment.

### `scripts/merge.test.mjs`: `const AUTHORED = {`

---------------------------------------------------------------------------
Merging as a configured author (#212)
---------------------------------------------------------------------------

### `scripts/pr.mjs`: `import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";`

scripts/pr.mjs — the epic's draft PR, as a rendered view of run state.

docs/build-prompt.md, Phase 4 Lane K: "Create the draft PR at feature-branch
creation. Its body is a rendered view of run state, never the datastore."

The direction of flow is the whole design, so it is worth saying twice:

  .afk/state.json + the in-memory DAG  ──render──▶  the PR body

and never the other way. Nothing in this file — or anywhere else — parses a PR
body back into run state. `findEpicPr` reads GitHub for exactly one fact, the
PR *number* for a branch, which is GitHub's own identifier and not run state;
that is what makes create-or-update idempotent across a restart without this
module ever persisting a PR id and calling it truth.

Two consequences follow from "view, not datastore", and both are deliberate:

  1. Every failure here degrades to a warning. A run whose PR could not be
     opened is a run missing a *display*, and nothing reads it, so nothing
     downstream is wrong. `fetchEpic` in scripts/epic.mjs aborts on a `gh`
     failure because the DAG it fetches is an input the run cannot proceed
     without; this is an output. Killing a six-hour run over a network blip in
     a cosmetic artifact is the trade nobody would make deliberately.
  2. A human editing the body loses the edit on the next render. Said in the
     body itself, so it is not a surprise.

`afk validate` never reaches this module. Validation is the acceptance path
and creates nothing; only feature-branch creation opens a PR.

### `scripts/pr.mjs`: `export const PR_OFF = "off";`

The `pr:` config knob — when the runner pushes to origin (#130).

### `scripts/pr.mjs`: `` export const prMarker = (epicId) => `<!-- afk:epic-pr ${epicId} -->`; ``

Marks the body as runner-owned. Written, never read for state — its only job
is to tell a human (and a future `afk`) that this text is generated.

### `scripts/pr.mjs`: `const LIFECYCLE_ORDER = [`

The order a human reads a run in, not alphabetical. `awaiting_acceptance`
leads because it is the only lifecycle the reader of this PR can personally
clear — everything else is the runner's job.

### `scripts/pr.mjs`: `const renderEpicStatus = (dag, state) => {`

The epic's own lifecycle, in one line, so the task table is safe to read alone.

Without it the table has no vocabulary for the gate: epic #2's PR #41 said
"4 tasks — 4 pending" while all four had merged, and even a correct table can
only say `passed` for a `gate: after` ticket — which on a device-acceptance
ticket reads as though the device pass happened. The epic-level truth
("awaiting_acceptance, task 32 needs a human") was in the body nowhere at all.

Derived from `state.epicClose` and the task lifecycles, so it costs no import
and keeps `renderPrBody` pure. `open` is the honest default for a state file
that has not reached a close record yet.

### `scripts/pr.mjs`: `export const renderModelSwitches = (state = {}, verifierReport = null) => {`

Every role run whose later replies came from a model other than the one its
session started on, as a section — or null when there were none, so a clean run adds no
heading. Read off the records the runner already keeps: each builder's and
integrator's `modelCheck` in state, and the closeout verifier's report. Above
the task table, because a lane that finished on a model it did not start on looks
exactly like one that did not. scripts/model-check.mjs.

### `scripts/pr.mjs`: `export const renderPrTitle = ({ epic = {}, branch = null }) => {`

The PR title. Stable across renders so a human's tab does not churn.

### `scripts/pr.mjs`: `export const renderPrBody = ({`

The PR body: a pure function of the DAG, `.afk/state.json`, and a timestamp.

Pure on purpose. It is the half of this module that can be tested exhaustively
without a process, which is why the `gh` half is kept as thin as it is.

@param {object} args
@param {{id?: string, title?: string|null}} args.epic
@param {string|null} args.branch feature branch
@param {string|null} args.baseBranch what it merges back into
@param {{tasks: object[], epic?: object}} args.dag the in-memory DAG
@param {object} args.state parsed .afk/state.json, or {} before the first run
@param {object|null} args.verifierReport `.afk/verifier/<epic>/report.json`, or
  null. Null is the normal case for most of a run's life — the verifier only
  has a report once the epic has been closed out — so an absent report renders
  no section at all, not an empty one. Passed in rather than read here so this
  function stays pure and testable without a filesystem.
@param {string} args.renderedAt ISO timestamp; injected so this stays pure
@returns {string} markdown

### `scripts/pr.mjs`: `renderTaskGraphSection(dag, state),`

The graph, then the table folded underneath it. GitHub renders a
```mermaid fence natively and strips inline SVG and every HTML artifact,
so this is the only picture a PR body can carry — and a dependency graph
is the one thing the table genuinely could not show.

### `scripts/pr.mjs`: `const defects = renderMidRunDefects(state);`

The closeout review, when one exists. Last, because it is the end of the
run and the progress table is what a human scans for mid-run.

Guarded on truthiness rather than handed straight to the renderer:
`renderVerifierMarkdown(null)` deliberately renders "_No verifier report._",
which is right for `afk verify --markdown` and wrong here — for most of a
run there is simply nothing to say, and a placeholder in the PR body reads
as a verifier that ran and found nothing rather than one that never ran.
(#215) Every defect caught mid-run with its lesson, or `Lesson: missing`.
Rendered mid-run too: a missing lesson is cheapest to supply while the
salvage that fixed it is fresh.

### `scripts/pr.mjs`: `export const readRunState = (root) => {`

---------------------------------------------------------------------------
The `gh` half. One seam: `exec`, defaulting to lib.mjs's `run`, exactly as
scripts/epic.mjs does for `fetchEpic` and `branchStatusOf`. Tests inject.
---------------------------------------------------------------------------

### `scripts/pr.mjs`: `export const readRunState = (root) => {`

Read `.afk/state.json` if it exists. Absent before the first run, and a
corrupt file is not worth failing a render over.

### `scripts/pr.mjs`: `export const findEpicPr = ({ repo, branch, exec = run, cwd }) => {`

The PR for a branch, asked of GitHub rather than remembered.

This is the create-or-update discriminator, and it deliberately holds no local
memory: GitHub owns the mapping branch → PR number, so a restart, a wiped
`.afk/`, or a PR opened by hand all resolve the same way.

REST has no MERGED state: a merged pull request is `closed` with a `merged_at`. `state` stays
OPEN, CLOSED or MERGED because `afk merge` and `afk land`'s guards read it too.

@returns {{number: number, state: string, isDraft: boolean}|null}

### `scripts/pr.mjs`: `export const ensureDraftPr = ({`

Push the branch, then create the epic's draft PR or re-render the body of the
one that exists.

**The push and the render are one step, and the push goes first.** This is not
housekeeping, it is the correctness property: the body describes commits, so a
body rendered ahead of the push describes commits the remote does not have.
Epic #4 closed with `origin/feat/4-daily-challenge-roulette` six commits
behind — including the merge commits for tasks #27 and #28 — while PR #43's
table claimed both had passed and its diff contained neither. The log line
`EPIC: refreshed draft PR #43 from run state` read as though something had
reached GitHub; nothing had. Keeping the push inside this function is what
makes the two atomic by construction, with no call site able to do one without
the other.

Called from `scripts/epic.mjs` at feature-branch creation and on every `afk
epic` restart, and from `closeEpic` in `scripts/auto.mjs` at epic close — the
same call does all three, because "does it exist" is a question for GitHub,
not for state. The close-time call is load-bearing: a run that starts, dies,
restarts onto the existing branch and completes (epic #6) reaches no other
path that can open a PR once commits exist.

**Never throws and never fails a run.** Every problem comes back as a warning
naming its fix, and the caller prints it and carries on. See the header.

@returns {{action: "created"|"updated"|"skipped"|"failed", number: number|null, warnings: string[], notes: string[], failure?: {step: string, message: string}}}

### `scripts/pr.mjs`: `const done = (action, number = null, failure = null) => ({`

(#179) `failure` names the step that refused and what it said, so a caller
can record a refused push as its own state instead of a log line.

### `scripts/pr.mjs`: `const ahead = git(`

--- push, before a single character of the body is rendered ------------

How many commits the branch carries that the base lacks. Two uses, in this
order: nothing to push when it is zero, and GitHub refuses a PR whose head
is identical to its base — which is exactly the state of a freshly
branched epic, and is a note rather than an error.

### `scripts/pr.mjs`: `const pushed = git(passedCommit`

Unconditional, not "only if the remote branch is missing". The old
condition pushed once at creation and never again, which is precisely
how a PR ends up describing six commits its diff does not contain. A
`git push` with nothing to send is a no-op.

`passedCommit` (2026-12-22): only the push after an integrated ticket (`pr: each`) passes it, because
integration has just run the project's checks on that tree. The push sends that commit, not the branch name,
and skips the hook. The push is queued, and the next ticket's merge can land on the branch before it runs; a
push by name would send that merge unchecked, and if its checks then failed, the local branch would be reset
behind origin and later pushes refused. `git push -u` sets no upstream when its source is a commit, so the
upstream is written to the config `-u` writes; `git branch --set-upstream-to` would fail in a single-branch clone. A commit origin's branch already contains is delivered, not a refused push. In a Linux cloud session a Mac-only hook refused
that push, and finished tickets stayed on a machine that can be reclaimed. Every other caller runs the hook:
the closeout tip can be red, a launch can hold an interrupted integration, and `afk finish --push` can carry
hand-made commits.

### `scripts/pr.mjs`: `const verifier =`

`.afk/verifier/<epic>/report.json` if the closeout has run, else null.
Read here rather than in `renderPrBody` so the renderer stays pure; the
`undefined` default distinguishes "nobody said" (look on disk) from an
explicit `null` (a caller that has already decided there is no report).

### `scripts/pr.mjs`: `if (commits === 0) {`

Nothing to open a PR against: the branch is identical to its base, which
is the state of a freshly branched epic. Not an error — it opens as soon
as a lane integrates, and at the latest when the epic closes.

### `scripts/pr.mjs`: `warnings.push(`

Anything unforeseen — `gh` missing from PATH, unparseable JSON, a thrown
exec — is still only a missing view. Never a dead run.

### `scripts/pr.mjs`: `export const DELIVERY_FAILURE_STEPS = new Set(["push", "create"]);`

(#179) Folds one `ensureDraftPr` outcome into `state.prDelivery`. Only a
refused push or a failed PR creation means the epic did not reach GitHub; a
failed body refresh on an open PR (step `edit`) leaves branch and PR there, so
it counts as delivered. A compare or thrown error says nothing either way and
leaves the record alone. Returns true when `state` changed.

### `scripts/pr.mjs`: `export const recordPrOpened = (state, outcome, mode) => {`

(#28) `createdAt` is on every outcome that saw an open PR, not only
`created`: the PR `afk epic` opens before `.afk/state.json` exists has nowhere
to be written, and the refresh after the next ticket reads the same time back.
`pr: each` only; why is in ADR 0025 under `prOpened`.

### `scripts/pr.mjs`: `export const persistPrDelivery = (root, outcome, { mode = PR_ONCE } = {}) => {`

`applyPrDelivery` for the callers outside `runAuto` (`afk finish --push`,
`afk epic`): re-reads `.afk/state.json` and writes it back only on a change.

### `scripts/pr.mjs`: `export const renderPrOutcome = (outcome) =>`

The one-line report `afk epic` prints. Kept here so the hook in
scripts/epic.mjs stays a call and a print.

### `scripts/pr.test.mjs`: `import test from "node:test";`

scripts/pr.test.mjs — the epic's draft PR.

Two things are under test, and the split matters:

  1. `renderPrBody` — pure. State and DAG in, markdown out. Exhaustively
     testable with no process, which is the point of keeping the `gh` half thin.
  2. `ensureDraftPr` — the `gh` half, driven entirely through its injected
     `exec` seam. **No test in this file touches the network.** Every `gh` and
     `git` invocation is either a recorded fake function or a fake `gh` script
     on PATH in a throwaway repo with a local bare remote.

The load-bearing property is direction: run state renders *into* the PR body
and never back out. `never asks GitHub for a PR body` below is what holds it.

### `scripts/pr.test.mjs`: `const SPAWNED_CHILD_PORT = String(await freePort());`

One port for this file's spawned children, taken from the OS at load.
The call sites are synchronous `spawnSync` helpers, so the await is hoisted.

### `scripts/pr.test.mjs`: `test("prMode defaults to once when absent", () => {`

---------------------------------------------------------------------------
prMode — the `pr:` config knob (#130)
---------------------------------------------------------------------------

### `scripts/pr.test.mjs`: `const fakeExec = (answers = []) => {`

Records every command and answers from a table of [matcher, result] pairs.
Anything unmatched succeeds silently, so a test only states what it cares about.

### `scripts/pr.test.mjs`: `assert.ok(exec.saw(/git push -u origin 'feat\/255-keymap'/), "pushed anyway");`

Was `!exec.saw(/git push/)` — "the branch was already on the remote". That
is exactly the assumption that let epic #4 close six commits behind: a
remote branch existing says nothing about it being current. The push is now
unconditional whenever the branch is ahead of its base.

### `scripts/pr.test.mjs`: `const first = ensure([`

The restart story: `.afk/` could be wiped entirely and the second call still
finds the same PR, because the branch → number mapping is GitHub's, not ours.

### `scripts/pr.test.mjs`: `const source = readFileSync(fileURLToPath(new URL("./pr.mjs", import.meta.url)), "utf8");`

And the module as a whole never reads one back.

### `scripts/pr.test.mjs`: `assert.match(outcome.notes[0], /at the latest when the epic closes/);`

Not "on the next run": since the close-time refresh, the PR opens as soon as
a lane integrates and at the latest when this epic closes. The old wording
sent an operator away to wait for a run that, for a single-run epic, was
never coming (docs/findings.md 3.9).

### `scripts/pr.test.mjs`: `test("an unauthenticated gh warns and names the fix; the run is not failed", () => {`

--- failure is always a warning, never a halt ------------------------------

### `scripts/pr.test.mjs`: `const EPIC_BODY = [`

---------------------------------------------------------------------------
End to end, offline: `afk validate` creates nothing; `afk epic` opens the PR
---------------------------------------------------------------------------

### `scripts/pr.test.mjs`: `nodes: [{ number: 256, title: "Parser", state: "OPEN", body: "spec\n\n## Acceptance criteria\n\n- The parser reads the block\n" }],`

A child without criteria is a `no_acceptance_criteria` error, so this
fixture states them or nothing here validates.

### `scripts/pr.test.mjs`: `const fixture = () => {`

A fake `gh` and a fake `claude`, both on PATH ahead of anything real. Nothing
in this fixture can reach the network: `gh` is a shell script, and `origin` is
a bare repository on the local filesystem.

### `scripts/pr.test.mjs`: `writeFileSync(`

`afk epic` runs the read-only plan-reviewer before it creates the branch
(scripts/plan-review.mjs), and a reviewer that returns nothing refuses the
run. So the fake agent emits the one thing that contract accepts as "clean":
an empty findings array. Still a shell script; still offline.

### `scripts/pr.test.mjs`: `const calls = ghCalls(fx);`

The proof, not the assertion: every `gh` invocation validate made, in full.

### `scripts/pr.test.mjs`: `assert.equal(fx.git("branch", "--list").stdout, before, "no branch was created");`

And nothing on disk moved either.

### `scripts/pr.test.mjs`: `writeConfig(fx.repo, { maxParallel: 1, defaultChecks: ["true"], pr: "each" });`

`pr: each` reproduces the old push-at-start behaviour this test checks.

### `scripts/pr.test.mjs`: `fx.git("checkout", "-b", "feat/255-keymap");`

A branch with a commit main lacks: the shape a real epic reaches after its
first lane integrates, and the only shape GitHub will open a PR for.

### `scripts/pr.test.mjs`: `assert.ok(`

The PR is opened before the run starts, not after it ends.

### `scripts/pr.test.mjs`: `assert.match(result.stdout, /AUTO: continuous scheduler started/);`

Regression, found by this test: scripts/auto.mjs imports scripts/epic.mjs,
so a top-level `await` in epic.mjs's CLI deadlocked the dynamic import back
into it — `afk epic` died with ERR_UNSETTLED_TOP_LEVEL_AWAIT (exit 13) and
runAuto never ran a line. Exit 0 with AUTO output is what proves it fixed.

### `scripts/pr.test.mjs`: `test("default config (pr: once) skips the start push, the run still starts", () => {`

---------------------------------------------------------------------------
`pr:` config — minimal pushes to origin (#130)
---------------------------------------------------------------------------

### `scripts/pr.test.mjs`: `test("'afk epic --task=' releases that one gate, having re-validated the epic", () => {`

---------------------------------------------------------------------------
`afk epic <id> --task=<id>` — releasing a human gate from the epic path
---------------------------------------------------------------------------

These live here rather than in epic.test.mjs because this is where the fake
`gh` and fake `claude` fixture is, and `cliEpic` cannot be exercised without
both. The gap they close: `afk epic` never passed `explicitTaskId` to
`runAuto`, so releasing a gate meant dumping `afk validate --json`'s `dag` key
to a temp file and running `afk run --task= --dag=` against it — a workaround
for the fact that the epic path deliberately writes no spec file to disk.

### `scripts/pr.test.mjs`: `assert.match(result.stdout, /Graph \(1 tasks\)/, output);`

Re-validated: the epic was fetched and its graph printed before anything ran.

### `scripts/pr.test.mjs`: `assert.match(output, /explicit task 256/, output);`

And handed to runAuto narrowed to the released task. Task 256 is `gate:
before` in this fixture, so without the flag the scheduler refuses to run it
at all — this line is only reachable when explicitTaskId arrives.

### `scripts/pr.test.mjs`: `assert.equal(fx.git("branch", "--list").stdout, before, "no branch");`

Refused before the plan review spends a session and before anything exists.

### `scripts/pr.test.mjs`: `const verifierFixture = () =>`

---------------------------------------------------------------------------
Seam 4 — the verifier's report, rendered into the body
---------------------------------------------------------------------------

Lane H built `renderVerifierMarkdown` and Lane K built this body; neither lane
owned both files, so the two halves shipped unconnected. The wiring is a data
change: a `verifierReport` argument and one `lines.push`. What needs testing
is not the markdown — verifier.test.mjs owns that — but the two ends of the
argument: absent renders nothing at all, and present reaches `gh` from disk.

### `scripts/pr.test.mjs`: `assert.equal(body({ verifierReport: null }), text);`

`renderVerifierMarkdown(null)` renders a placeholder on purpose, for
`afk verify --markdown`. The PR body must not inherit it: for most of a
run's life there is nothing to say, and a placeholder reads as a verifier
that ran and found nothing rather than one that never ran.

### `scripts/pr.test.mjs`: `assert.ok(text.endsWith("\n") && !text.includes("\n\n\n"));`

Still one trailing newline and no run of blank lines, like every other body.

### `scripts/pr.test.mjs`: `assert.equal(bodyWrittenTo(join(dir, "empty")), body());`

A root with no report writes exactly the body it always did.

### `scripts/review.mjs`: `import { existsSync, mkdtempSync, readFileSync } from 'node:fs';`

scripts/review.mjs — the plan reviewer and the ticket reviewer as verbs of their own, runnable at any time and not only inside `afk validate`/`afk epic`.

afk review plan <epic> [--repo=] [--base=]  the whole plan review, all five questions afk review ticket <issue> [--repo=]  only the fifth: does this issue contradict itself

Why these exist: on 2026-10-13 the chief of staff edited one ruling line of atlas#1237 mid-run. Two acceptance criteria still required the old behaviour, and the plan review passed the ticket twice, because nothing re-asked anything after an edit and no question compared a ticket with itself. `review ticket` is the cheap check to run right after such an edit; `review plan` is the full one, without a branch, a worktree or `afk epic`.

Both are read-only towards the repository: the transcript goes to a throwaway directory under $TMPDIR, as `afk validate --plan-review`'s does. `review plan` shares the carry-forward store under ~/.afk-claude/plan-review with `afk validate --plan-review` and `afk epic`, so a refusal found here is still raised by the next launch. `review ticket` keeps no store: it names no epic, and its whole purpose is to be rerun after the next edit.

Exit status: 0 when nothing refuses, 1 on a refusing finding, an unusable review, a dead login, or a plan whose deterministic tier fails.

### `scripts/review.mjs`: `export const renderTicketReview = (outcome, issue) => {`

The rendering for `review ticket`. Not `renderPlanReview`: that one ends a refusal with "No branch, worktree or pull request was created", which reads as though a launch had been attempted.

### `scripts/review.mjs`: `const readConfig = (root) => (existsSync(configPath(root)) ? loadConfig(root) : {});`

A ticket can be reviewed from any checkout; with no .afk-setup/config.yaml the reviewer runs on the agent defaults, as `afk validate` does.

### `scripts/review.mjs`: `export const reviewTicket = async ({ root, repo, number, exec, fetch = fetchEpic, config = readConfig(root) }) => {`

`afk review ticket <issue>`: one issue, one question. The issue is fetched with the same read-only GraphQL query `afk validate` uses for an epic; its sub-issues, if any, are ignored.

### `scripts/review.mjs`: `export const recordedBase = (root, number) => {`

The base the epic recorded at launch (`afk epic` writes `epicBase` into .afk/state.json), when this checkout's run state is this epic's; else `main`.

### `scripts/review.mjs`: `export const reviewPlan = async ({ root, repo, number, baseBranch = recordedBase(root, number) }) => {`

`afk review plan <epic>`: the deterministic tier (the plan review needs the DAG it builds), then the full plan review. The deterministic report prints only when it fails, since then it is the reason no review ran.

`branch_divergent` is a launch refusal: it protects a branch from being resumed as if it were this epic's. A review launches nothing, and mid-run the base moves under every epic as the others merge, so here it is a warning.

### `scripts/review.mjs`: `const at = args.indexOf('--repo');`

Both `--repo=o/n` and `--repo o/n`, as scripts/epic.mjs reads it.

### `scripts/review.test.mjs`: `import test from "node:test";`

scripts/review.test.mjs — the fifth plan-review question (`inconsistent_ticket`)
and the `afk review plan` / `afk review ticket` verbs.

No test here calls a real model or reaches the network. The fakes are the two
scripts/plan-review.test.mjs uses: the injected `exec` seam on `runPlanReview`,
and a fake `claude` and `gh` on PATH in a throwaway directory.

### `scripts/review.test.mjs`: `const RULING = "Ruling (owner, 2026-10-13): past 50 seats the account keeps working and each extra seat is billed; nothing is refused.";`

Modelled on atlas#1237 after the 2026-10-13 edit: The owner withdrew "refuse
past 50", the chief of staff changed the ruling line, and two acceptance
criteria still say the seat add "fails closed".

### `scripts/review.test.mjs`: `const stored = [{ ...inconsistent(), raisedAt: "2026-10-13T22:00:00.000Z" }];`

A store written before this rule, holding one, must not refuse either.

### `scripts/review.test.mjs`: `writeFileSync(`

The GraphQL query names the issue number; answer with that issue's file.

### `scripts/review.test.mjs`: `assert.equal(existsSync(join(fx.dir, "store", "owner-atlas", "1230.json")), false, "an inconsistent_ticket refusal is not carried to the next launch");`

A model-only claim refuses only when a fresh review raises it again: one
sample must not refuse every later launch, so nothing is stored for it.

### `scripts/review.test.mjs`: `const mainMovedOn = (fx) => {`

The normal multi-epic night: the epic's branch was cut, then another epic
merged into main. Base is no longer an ancestor of the branch, which refuses a
launch (branch_divergent) but must not stop a mid-run plan review.
