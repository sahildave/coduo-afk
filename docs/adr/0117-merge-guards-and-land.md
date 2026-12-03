# Merge guardrails and `afk land`

Decisions recorded in the comments of `scripts/merge-guards.mjs` (the guardrails an unattended merge must pass) and `scripts/land.test.mjs` (what counts as the owner’s approval when landing a PR). Each entry is headed by the line of code the comment sat on, followed by the comment's own words.

## `scripts/merge-guards.mjs`

### `import { createHash } from "node:crypto";`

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

### `export const MAX_PIXEL_SHARE = 0.01;`

> The screenshot bar (docs/product/chief-of-staff/discussion.md): a baseline
> that moved by more than 1% of its pixels is a change a human looks at.

### `export const acceptanceRoot = (env = process.env) =>`

> Where walkthrough evidence lives; outside the repo and outside `.afk/`.

### `export const guardsPassed = (guards) => guards.length > 0 && guards.every((guard) => guard.status === "pass");`

> Every guardrail passed. A `wait` is not a pass.

### `export const doorGlobs = (config) => {`

> The project's one-way-door globs, read off the `oneWayDoors` key the sibling
> epic's lint declared (scripts/criteria-lints.mjs). Null when undeclared or
> malformed: the caller fails, because "no doors" cannot be told from "nobody
> said".

### `const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);`

> PNG: decode 8-bit RGB/RGBA, non-interlaced, with node:zlib only.
> ---------------------------------------------------------------------------

### `export const decodePng = (buffer) => {`

> @returns {{width: number, height: number, rgba: Buffer}}
> @throws on anything it does not support, by name

### `export const pngDifference = (before, after) => {`

> The share of pixels whose RGBA differs, 0..1. Different dimensions, or a
> side that will not decode, is `Infinity` — above any bar — with the reason.

### `export const DELEGATE_EVIDENCE = ["walkthrough"];`

> Delegation, recorded at launch
> ---------------------------------------------------------------------------

### `export const mergeDelegations = ({ dag, supplied = [], existing = {}, waiver = null, existingWaiver = null, inLane = null, at = new Date().toISOString…`

> Merge the delegations a launch supplies into the ones state holds. Pure.
> Additive, like `--instructions`: a new id is added, the same id with the
> same condition and evidence is a no-op, and the same id with anything
> different is refused — a restart cannot rewrite what the owner delegated.
>
> @param {{id: string, condition: string, evidence?: string|null}[]} supplied
> @returns {{ok: true, delegations: object, waiver: object|null, added: string[]} | {ok: false, reason: string}}

### `export const renderDelegations = (delegations = {}, waiver = null) => [`

> Delegations and the waiver as log lines, for the launch and `afk status`.

### `/**`

> The guardrails
> ---------------------------------------------------------------------------

### `export const evaluateMergeGuards = (ctx) => {`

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

### `export const evaluateGuard = (name, ctx) => {`

> One guardrail by name, with the same never-throw wrapper.

### `const withInputs = (ctx) => {`

> The inputs, read lazily and once, so a guardrail that never needs `gh` never
> calls it and a test scripts only what the guardrail under test reads.

### `baseRef: () => once("base", () => {`

> Fetched once; every guardrail that diffs against the base reads this ref.

### `fates: () => once("fates", () => {`

> The fates ledger (#228), read once. An unreadable line throws, so every
> guard that reads it fails closed naming the line.

### `const ownerWaiver = (fates, ...titles) => titles.flat().filter(Boolean).map((title) => fates.get(findingId(title))).find(ownerCleared) ?? null;`

> A finding the owner accepted or dropped with `afk fate` (#228), matched by
> any of the texts it was raised under.

### `` const waivedText = (waivers) => (waivers.length ? `; waived ${waivers.map(describeWaiver).join("; waived ")}` : ""); ``

> Every waiver, named in the guard's output so `afk merge` shows the owner each
> finding a fate lifted, who decided and where they said it (#235 S3).

### `const reviewAtHead = (c) => {`

> 1. The review read the head, or the head moved only by status commits.

### `const mustFixCleared = (c) => {`

> 2. No must-fix left open after the fixer, and its gate green at the head.

### `if (verifier.afterFixPass === true && (fixer.reviewHead ?? null) !== (verifier.head ?? null)) {`

> The re-review `afk close --redo` runs after the one fix pass (#235 S7): no
> fixer answers it, so its own must-fix lines are judged against the fates.
> Only a review close.mjs marked as that; any other mismatch is stale.

### `const mustFixCount = (c) => {`

> 3. Four or fewer must-fix items.

### `const mustFixOneWay = (c) => {`

> 4. No must-fix, fixed or open, touches a one-way door.

### `const ciGreen = (c) => {`

> 5. Every check on the PR concluded success, skipped or neutral.

### `if (!Array.isArray(checks)) {`

> `gh pr checks` exits non-zero while a check is pending or failed, with the
> JSON still on stdout; with none at all it says so on stderr.

### `const trialMerge = (c) => {`

> 6. The base merges into the head without a conflict, in a throwaway worktree.

### `const oneWayDoorPaths = (c) => {`

> 7. No changed path behind a one-way door.

### `const launchStatus = (c) => {`

> 8. Pre-launch, or launched under the user-facing rule with a health probe.

### `if (!facing.length) return pass(name, "launched; no changed path is user-facing");`

> (a) nothing a user sees changed.

### `const baselines = Array.isArray(merge.screenshotBaselines) ? merge.screenshotBaselines : [];`

> (b) every user-facing change is a screenshot baseline that moved by 1% or less.

### `` const show = (ref) => c.git(`git show ${shellQuote(`${ref}:${path}`)}`, { cwd: c.root, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }); ``

> A real screenshot is well over spawnSync's 1 MB default buffer.

### `const waiver = c.waiver ?? c.state?.userFacingWaiver ?? null;`

> (c) a human waived it at launch.

### `const walkthrough = (c) => {`

> 9. The walkthrough evidence matches the gate's checklist, step for step.

## `scripts/land.test.mjs`

### `import test from "node:test";`

> `afk land <pr>` (#228): merge a non-epic PR only after its own checks.
>
> Driven through the `afk` CLI with a fake `gh` on PATH. The fake answers from
> JSON files the test writes and logs every call, so a test can tell a merge
> that ran from one that did not. Nothing reaches GitHub.

### `const owner = (extra) => ({ author: { login: "owner" }, authorAssociation: "OWNER", ...extra });`

> Fix pass (#235 review S1, S2, S8)
> ---------------------------------------------------------------------------

### `[owner({ body: "LGTM\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_", createdAt: "2026-10-13T10:00:00Z" })],`

> The footer this epic's reviewer and coordinator post under the owner's login.

### `[owner({ body: "S1 (MUST-FIX): land.mjs counts an agent's comment as approval.", createdAt: "2026-10-13T10:00:00Z" })],`

> A comment from the owner that approves nothing: a review listing a MUST-FIX finding.

### `[{ ...PR, reviews: [{ author: { login: "reviewer" }, authorAssociation: "COLLABORATOR", state: "COMMENTED", body: "this leaks a token", submittedAt: "…`

> Approved by comment, then someone else's review that is not an approval.

### `const { land } = machine(t, { pr: { ...PR, comments: [], reviews: [`

> An approval after the later review stands.

### `test("with land.ownerApproval: delegated, a PR with no owner approval lands and the PR gets a comment saying why", (t) => {`

> Delegated landing: `land: { ownerApproval: delegated }` in the repo's config
> ---------------------------------------------------------------------------

### `test("with merge.ci: none, a PR with zero checks passes ci-green naming the config; a red or pending check still blocks", (t) => {`

> `merge.ci: none` (the key `afk merge` reads) also covers `afk land`.
