# 0006: Worktrees, scope, sweep and teardown

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/cross-checkout.test.mjs`: `import { test } from "node:test";`

scripts/cross-checkout.test.mjs — every assertion in this suite that reads a
checkout OTHER than this repo's.

They live together on purpose. Each one can only be right where the thing it
reads exists, so each is guarded by a presence check and SKIPS OUT LOUD
elsewhere — and a suite that reaches outside its own repo should be auditable
in one place rather than through `existsSync` guards scattered across files.

The rule for anything added here: assert where the fix is possible, print
what was skipped everywhere else, and never fail a partner's machine for
lacking a checkout they were never expected to have.

### `scripts/cross-checkout.test.mjs`: `const { manifest, unverified } = buildSkillManifest();`

Regenerate and diff. Only meaningful where a plugin source exists; the
deterministic half of this check — every catalogue name is IN the manifest
— lives in stack.test.mjs and runs everywhere.

### `scripts/cross-checkout.test.mjs`: `if (!existsSync(MARKETPLACE)) {`

The tripwire for a PARTIAL edit. coduo-afk Phase S.1 delegated to
`setup-coduo-agents`, which was slash-only, so the delegation could never
fire. Phase S is gone and the skill is model-invocable; a copy of either
that still names Phase S is half of that change, and half of it routes a
setup request at a phase that no longer exists.

### `scripts/cross-checkout.test.mjs`: `const path = skill("setup-coduo-agents");`

The other half of the same change, and the one that failed silently for
months: a slash-only skill is absent from every agent's skill list, so a
pointer at it from anywhere resolves to nothing.

### `scripts/lane-sweep.test.mjs`: `import test from "node:test";`

scripts/lane-sweep.test.mjs — a run that stops takes its lane processes with it.

After the 2026-10-01 overnight runs ended normally, five lane `claude`
sessions (each with an MCP and a permission-broker child) stayed alive 5 to 9
hours in lane and epic worktrees. Their argv names no lane; only the cwd ties
them to the run. Fakes only: a `sleep` with its cwd inside a fake lane
worktree, and one outside every worktree that must survive.

### `scripts/lane-sweep.test.mjs`: `const closedRepo = () => {`

A repo whose only task already passed, so the run goes straight to close.

### `scripts/lane-sweep.test.mjs`: `const endedWithin = (child, ms) => new Promise((done) => {`

Resolves with the signal that ended the child, or null if it is still alive
after `ms`. The child is ours, so `exit` fires once it is reaped.

### `scripts/lane-sweep.test.mjs`: `const stubborn = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1e6)"], { cwd: lane, stdio: "ignore" });`

An interactive pane shell ignores SIGTERM; it has to be escalated.

### `scripts/lib.mjs`: `export const globToRegExp = (pattern) =>`

Glob subset: `**` crosses directory separators, `*` and `?` do not.
Tokenised in ONE pass on purpose. Doing it as sequential replaces —
`**`→`.*` then `*`→`[^/]*` — rewrites the `*` inside the just-inserted `.*`
into `.[^/]*`, which both stops `**` crossing `/` and requires a character
after the slash. `app/theme/**` would then silently exclude every file in a
subdirectory, plus the collapsed untracked-directory entry (`app/theme/`),
so in-scope work would be reverted as out-of-scope and never committed.

### `scripts/lib.mjs`: `export const ownScope = (pattern) => {`

The directory an `allowedPaths` entry cannot claim outside of: its longest
leading run of glob-free segments. `src-tauri/**` claims `src-tauri`;
`app/screens/*` claims `app/screens`; `**` and `tsconfig.*.json` claim the
whole repo and answer `""`.

`pathAllowed` answers "is this FILE in scope"; this answers "what region does
this PATTERN cover", which is the question you have to ask when comparing two
scopes with no file in hand. A trailing slash is punctuation, not meaning:
`Sources/Feature/` and `Sources/Feature` are one claim.

### `scripts/lib.mjs`: `export const ownsOverlap = (left, right) => {`

Could two scope claims touch the same file? Directory-prefix aware, per
SEGMENT and not per character: `Sources/Feature` and `Sources/FeatureFlags`
share a string prefix and share no file, and a raw `startsWith` would call
that a collision.

Fails **closed**: a claim that resolves to the whole repo (`""`) overlaps
everything, because the honest answer to "does repo-wide touch `src/a.ts`" is
yes. Callers for whom repo-wide means "unconstrained" — the scheduler's
`["**"]` opt-out — must drop those claims before they get here, not hope this
function guesses.

### `scripts/lib.mjs`: `export const parseStatusPaths = (porcelainZ, { includeUntracked = true } = {}) =>`

Parse `git status --porcelain -z` into paths. The input must be the `-z` form:
without it git quotes and octal-escapes any name with non-ASCII bytes, and the
escaped text matches no file when it is used as a pathspec or compared with a
real name. A selftest fails when a module that uses this parser runs
`git status --porcelain` without `-z`. In that form a rename or copy is two
records, the new path and then the original, and only the new path is returned.

Never `.trim()` the output before splitting: the first record of an unstaged
modification starts with a space (` M path`), and trimming the blob eats it, so
the first path loses its first character (`agent-auto.log` → `gent-auto.log`)
and then looks out-of-scope. Names are not trimmed either; a space can be part of one.

THE ONLY PORCELAIN PARSER. `dirtyBlockers` grew a second one that dropped the
`??` lines this keeps but mangled a rename into the literal `old -> new`,
which then reached `git stash push -- <pathspec>` and matched no file — so a
human renaming a task file mid-wave stranded the wave. `includeUntracked` is
the one thing that differed and it is a flag, not a fork.

### `scripts/lib.mjs`: `export const dirtyTreeLines = (dirty, prefix, note = "") => {`

Why a dirty tree refuses a run, in the words a human needs.

Two callers: `cliEpic`'s hoisted preflight, which is the path an operator
actually takes, and `runAuto`'s backstop for `afk auto` invoked directly.
Shared rather than duplicated because they diverged once already — the
backstop kept saying "unrelated work" about a `.afk-setup/` edit long after
the preflight learned better, and whichever one a given operator hit decided
whether they got the real reason.

Returns the lines to print, in order, `prefix`ed with the caller's own tag.
`note` is the one thing the two callers do not share: `cliEpic` can promise
nothing was created, because it refuses before the branch; `runAuto` cannot.

### `scripts/lib.mjs`: `export const discardAttempt = (headBefore, agentCommits = []) =>`

How to undo a failed attempt.

`git checkout -- .` only reaches the working tree. An agent can commit its
own work, so an attempt that failed or was limit-rejected would leave that
commit on the branch, and the retry would then run on top of the very code
that just failed. When the agent committed, reset to where HEAD stood before
it ran; otherwise keep the cheaper worktree-only discard.

`headBefore` must be a resolved sha from before the agent started — passing a
ref that has since moved would reset away more than the attempt.

### `scripts/lib.mjs`: `export const RUNNER_PREFIXES = [".agent-locks/", ".afk/"];`

Files the runner itself owns. Agents may not touch them (run.mjs reverts
them); the orchestrator commits its own bookkeeping files alongside a task.
Runner implementation lives outside the project. A project's own scripts/
directory is ordinary task code and must not be mistaken for runner-owned.

### `scripts/lib.mjs`: `export const BOOKKEEPING_PREFIXES = [".afk-runs/", "runs/", PROGRESS_DIR];`

`.afk-runs/` is where a lane's `ACTION-REQUIRED.md` rides its branch (the
verification record itself is a git note since #106); the bare `runs/` is
kept so branches and history from before the rename are still classified as
runner-owned, not as an agent's stray edit.

### `scripts/lib.mjs`: `export const PROTECTED_PREFIXES = [".afk-setup/", PROGRESS_DIR];`

Committed, and never an agent's to edit. Two different owners, one rule:
`.afk-setup/` is the HUMAN's — the config that says how this stack is verified
and the prompt overrides that instruct the very agents this guards — and
`docs/progress/` is the RUNNER's, the status tables `flushStatuses` writes. A
lane has no business in either, and #122 moved the tables out of a single
file, so a prefix is what keeps them covered. `.afk/` is RUNNER_PREFIXES.

### `scripts/lib.mjs`: `export const MANIFEST_FILES = new Set([`

The dependency manifests. Exported as their own set because TWO lists have to
agree about them and used not to: `PROTECTED_FILES` decides what a lane's edit
gets reverted, and `CHECK_INPUT_FILES` in worker.mjs decides whether that
revert invalidates the lane's green. A file on the first list and not the
second produces exactly the lie the first list exists to prevent — the
manifest is restored and the green still stands, though the checks ran against
a tree it no longer describes. `bun.lock` was on NEITHER: bun's newer text
lockfile, unprotected, in two repos (docs-evalapp, voice-studio).

`scripts/lane-forensics.test.mjs` asserts the two sets cannot drift again.

### `scripts/lib.mjs`: `export const isProtectedPath = (file) =>`

`planning/` stays protected even though the runner no longer keeps task files
there: it costs nothing, and a consuming project may still hold planning
documents a builder has no business rewriting.
`.claude/` is the PROJECT's — its settings, its skills, its permission rules.
A builder has no business rewriting the configuration that governs builders,
and the runner's own `.claude/settings.local.json` preflight is cleaned up by
runtime-herdr rather than committed. This entry is defence in depth: the herdr
runtime once deleted the whole directory on lane teardown and every lane
committed the deletion of a tracked `.claude/settings.json` (docs/findings.md
3.11). That cause is fixed; this makes the class of bug non-committable.

`AGENTS.md` and `.afk-setup/` are protected at any depth, not only at the root.
A repository with several apps gives each app its own (`game-blocks/AGENTS.md`,
`apps/notes/.afk-setup/`), and a root-only match let a lane rewrite an app's
rules and keep the edit. The match is on whole path parts, so
`docs/AGENTS.md.example` stays ordinary work. A lane also cannot add the first
`AGENTS.md` of a new app: the owner writes the rules that govern lanes. The
other entries stay root-only.

Lives here rather than in worker.mjs because two callers need the same list:
the worker reverts these paths after a lane runs, and `afk validate` refuses a
ticket whose acceptance criteria require editing one before the lane starts.

### `scripts/lib.mjs`: `export const DEFAULT_PROTECTED_EDITS = { "package.json": ["scripts"] };`

--- protected-path edits a builder may legitimately make -------------------
The revert stops a builder rewriting dependency manifests, lockfiles and the
human-owned config. It was also reverting the one edit a builder MUST make to
wire its own tests into the gate: `package.json`'s `scripts` block. Four of
six live epics shipped a green run over a test file that never executed
because of it — the builder wrote the file, wired it in, the runner silently
undid the wiring, and the OLD suite chain reported green.

So the rule narrows by JSON key, not by file: an edit that touches ONLY the
named top-level keys of a protected JSON file survives; one that also moves
`dependencies`, `devDependencies`, a version or any other key is reverted
exactly as before. Lockfiles have no entry in this map and stay whole.

Configurable per project, in `.afk-setup/config.yaml`, because the protected
list above has no other config surface at all:

  protectedEdits:
    package.json: [scripts]

The default below applies when the config says nothing, so the fix reaches a
project that never edits its config.

### `scripts/lib.mjs`: `export const isStatusFlushPath = (f) =>`

Covers the paths `flushStatuses` (scripts/auto.mjs) stages after every merge:
the progress table, the integration verification behind each verdict, and the
ledger under `.afk/`. Kept here rather than beside `flushStatuses` because
`markStaleEvidence` in verifier.mjs is the other reader and must not import
the orchestrator; `flushStatuses` carries a pointer back to this list.

A deliberate SUPERSET on the prefixes, not the exact filenames. All of
`.afk-runs/**` (and the pre-rename `runs/**`) and `.afk/**`: history from
before #106 carries `verification.json` and `integration-verification.json`
under them, a lane still commits `ACTION-REQUIRED.md` there, and a commit
whose whole diff is runner artifacts is a commit that changed nothing a
reviewer read either way. Naming the files would leave the caveat firing on
those.

And deliberately NARROWER than `isBookkeeping`, which also admits
`.afk-setup/config.yaml` — a config edit changes HOW the gates run, so a
commit carrying one is not a commit that changed nothing a reviewer read.

### `scripts/lib.mjs`: `export const isReviewInertChange = (path, deleted) =>`

The changes a closeout review, a fix gate or a CI run survives: the runner's
status paths, plus a DELETION under `.agents/evidence/` (#151). The closeout's
own sweep makes that deletion after the review, and it cost three clean epics
their review marker and a second full review. Evidence added or edited after a
review is still a change, because a reviewer reads it.

Fails toward "changed", so toward one more review: `deleted` must be exactly
true, and a rename counts as no deletion.

Not a wider `isStatusFlushPath`, for the reason `isBaselineInertPath` gives
(0003): that list also decides whether a branch carries work.

### `scripts/lib.mjs`: `export const isStatusFlushCommit = (changes, inert = isStatusFlushPath) =>`

The rule for one commit, given its changes, each `{ path, deleted }`. `onlyStatusFlushSince` applies it to
a local `git log`, and scripts/merge-checks.mjs to commits read from GitHub, so
the two cannot disagree. An empty list is not a status commit: a merge lists
none.

### `scripts/lib.mjs`: `export const onlyStatusFlushSince = (root, recorded, head, inert = isStatusFlushPath, exec = run) => {`

Does `head` still hold what `recorded` held, for anyone who does not read the
runner's own bookkeeping? True when they are the same commit, or when every
commit between them makes only changes `inert` admits (by default,
`isStatusFlushPath` paths). `flushStatuses`
commits the progress table after every verdict, so a strict sha comparison
says "moved" after every run that decided anything — the same trap
`markStaleEvidence` in verifier.mjs already steps around.

`--no-renames`, because `--name-status` otherwise reports a rename as one
entry, and moving `src/a.js` into `.afk/` would read as bookkeeping.
`core.quotePath=false`, because git otherwise quotes a screenshot name with a
non-ASCII letter and the prefix no longer matches.

Fails closed, toward "moved": no sha on either side, `recorded` not an
ancestor of `head`, a `git log` that could not run, or a commit whose paths it
did not list (a merge lists none).

`exec` is the git runner, injectable like `findEpicPr`'s in scripts/pr.mjs.

### `scripts/lib.mjs`: `export const reviewIsCurrentAt = (root, verifier, head, exec = run) => Boolean(verifier && !verifier.skipped`

Is the stored closeout review still a review of this branch? Yes when it
read the head, or a commit the head differs from only by the runner's own
status commits and evidence sweep (`isReviewInertChange`). Without the second half, accepting a gate (which commits
the progress table) made every review stale the moment it was signed over.

The one test both `--accept` (scripts/auto.mjs) and the `review-at-head`
merge guardrail (scripts/merge-guards.mjs) apply. Fails closed: no review, a
review that did not run (`skipped`), or no head reads as "not current".

@param {object|null} verifier `state.epicClose.verifier`

### `scripts/project-root-guard.mjs`: `import { realpathSync } from 'node:fs';`

PreToolUse hook on Write|Edit|MultiEdit|NotebookEdit: a lane's file tools may
write only the lane's own worktree, never the project's checkout or another
lane (roles.mjs `guardProjectRoot`).

  node project-root-guard.mjs <project root> <lanes dir> <own lane>

A hook, not an `Edit(<root>/**)` deny rule: Claude Code merges Edit deny rules
into the sandbox's `filesystem.denyWrite`, which would also refuse sandboxed
Bash the shared `<root>/.git` a linked worktree writes its index and objects
to. A hook decision binds the file tools only. Bash stays capped by the
sandbox's own allowWrite, which already excludes the root except its `.git`.

Order: the own lane is allowed first, so a lane placed inside the project
(AFK_WORKTREE_ROOT) can still write itself; then anything else under the
lanes dir is a sibling and denied; then the checkout is denied; everything
else (/tmp, scratch) is allowed.

The own lane comes from the command line, fixed when the runner renders the
settings, and not from the event's `cwd` or this process's cwd: both follow
the agent's `cd`, so a builder that stepped into /tmp would lose its own lane
and one that stepped into a sibling would gain that sibling.

Fail direction: input with no target path is allowed — there is nothing to
guard. With no own lane given, every lane is denied: refusing a lane its own
files is loud and recoverable, a write into a sibling is a silent merge
conflict. A path that does not exist yet is judged by its nearest existing
parent, so a new file through a symlinked directory is still caught.

### `scripts/sweep.mjs`: `import { run, shellQuote } from "./lib.mjs";`

scripts/sweep.mjs — remove an epic's own run artefacts at close.

After the Futari v2 wave merged, Lumina's `main` carried 318 run-artefact
files (about 20 MB): `.afk-runs/<id>/*.json` for 44 lanes and
`.agents/evidence/<id>/` with 135 PNGs. Half the repo by file count, and
nothing reads any of it from `main`. Since #106 the runner commits no
verification record there at all — a lane's rides its commit as a git note
(`readLaneVerification`) — so what this sweeps is `ACTION-REQUIRED.md`, the
evidence directory, and whatever epics from before #106 left tracked.

Two ordering constraints, both load-bearing:

  - This runs AFTER the closeout verifier and the fix gate, never before. The
    verifier resolves `.afk-runs/**.json` paths the review cites as evidence
    off the RUN branch's working tree, so a review run after the sweep finds
    nothing to resolve — which is also why `afk verify` on a closed epic
    reads a branch with no evidence on it. This only ever commits to the run
    branch; task branches are never touched, and a task branch still alive
    on an `incomplete` close (a `failed` or `blocked` lane) keeps its note
    and its salvage path.
  - Scoped to THIS epic's ids, never a blanket `rm -r .afk-runs`. A sibling
    epic can be live in the same repo (`afk epic --worktree`), and its
    `ACTION-REQUIRED.md` and evidence are its own to sweep at its own close.

`.agents/evidence/` is not written by the runner; it is the coduo-implement
skill's output. Since 2026-12-22 the images reach the reader as PR artifacts:
the Orchestrator reads them from the commit before the sweep and uploads them
(`docs/closeout.md`, "What is still yours"), so the sweep breaks nothing on the
PR. PRs from before that date hotlink evidence by commit sha, and a sha-keyed
URL keeps resolving after the path leaves the tree.

### `scripts/sweep.mjs`: `export const ARTEFACT_PREFIXES = [".afk-runs/", EVIDENCE_PREFIX];`

The prefixes an epic's artefacts live under, keyed by task id.

### `scripts/sweep.mjs`: `const evidenceCommittedAfter = ({ root, reviewHead }) => {`

Evidence committed after the closeout review's head is the closeout fixer's,
and no review has read it. One close deleted fifteen such files 25 seconds
after they were written, one of them the only record of an unmet criterion
(#13). So they stay on the branch, and the sweep line names them.

FAIL DIRECTION: closed. If git cannot compare the review's head with the tip,
nothing is swept and the reason is logged: leftover files are clutter, a
deleted record is lost from the tree the owner reads. With no review head at
all (the review never ran) everything is swept as before, because the fixer
does not run without a review.

### `scripts/sweep.mjs`: `export const sweepRunArtefacts = ({ root, epicId, ids, reviewHead = null }) => {`

Remove the tracked artefacts for `ids` from the working tree and the index,
and commit the removal on the current branch — one commit, only those paths.

Idempotent: only tracked files are removed, and a sweep with nothing to remove commits nothing. So a
close that re-enters after a crash costs no second commit. Untracked files
under a swept directory are left alone: they were never on the branch.

Never throws: a sweep that cannot run leaves the artefacts where they were,
which is the state every epic closed in before this existed. That includes
a commit that fails AFTER `git rm` — the removal is put back, because a
staged deletion left behind is absorbed by the next un-pathspec'd
`flushStatuses` commit under a subject that says nothing about it.

@param {{root: string, epicId: string|null, ids: string[], reviewHead?: string|null}} args
@returns {{removed: string[], commit: string|null, problem: string|null, kept?: string[]}}

### `scripts/sweep.mjs`: `const commit = run(`

Pathspec-limited to the files just removed, so anything else already
staged is neither swept up into this commit nor disturbed. The FILES, not
the directories: `git commit -- <dir>/` refuses a directory nothing is
tracked under, and a lane that wrote `.afk-runs/<id>/` but no evidence is
the common case. `--literal-pathspecs`, because a file named `*.md` would
otherwise take a kept file with it.

### `scripts/sweep.mjs`: `` run(`git --literal-pathspecs checkout -q HEAD -- ${pathspec}`, { cwd: root }); ``

Index and working tree both, from HEAD: the artefacts go back to exactly
where they were before this ran.

### `scripts/sweep.test.mjs`: `import test from "node:test";`

scripts/sweep.test.mjs — the closeout sweep over an epic's run artefacts (#110).

### `scripts/sweep.test.mjs`: `const seedRepo = (t) => {`

A run branch as the closeout finds it: this epic's lane artefacts alongside a
sibling epic's (`afk epic --worktree` allows two live in one repo).

### `scripts/sweep.test.mjs`: `const root = seedRepo(t);`

Reviewer-demonstrated: with the object store read-only, `git rm` succeeds
and `git commit` fails, leaving `D .afk-runs/204/...` staged for the next
un-pathspec'd `flushStatuses` commit to absorb under the wrong subject.

### `scripts/sweep.test.mjs`: `chmodSync(objects, 0o755);`

Before the assertions: `seedRepo`'s cleanup hook runs first and cannot
remove a read-only object store.

### `scripts/teardown.mjs`: `const recordedLaneStillOwns = (pid, worktree) => {`

Is the process at `pid` STILL the lane we recorded, or a stranger the kernel handed the pid to since?

A recorded pid outlives the process it named: run `afk wave stop` hours after a crash and that pid may have been recycled onto something unrelated. A bare SIGTERM to it kills one stranger; a `-pid` group signal kills a stranger's whole process GROUP (#95). The identity that survives the crash is the lane's cwd: `runAsync` starts every builder and integrator with `cwd` set to its worktree (`worker.mjs`), and `state.json` records that worktree. A recycled pid answers with a different cwd, so a live cwd that matches the recorded worktree is the one thing that says "and it is still ours".

`lsof -d cwd` is the portable read (macOS has no `/proc`), and it is the same cwd lookup the "find the survivors afterwards" complaint had to do by hand. Path comparison goes through `samePath` for the /var vs /private/var aliasing that makes a temp-dir worktree read as a mismatch otherwise.

FAIL DIRECTION: closed. Anything short of a proven cwd match — no recorded worktree, `lsof` absent or unreadable, an unparseable answer — reads as "not provably ours" and withholds the group signal. A leaked grandchild is a nuisance a human finds with `lsof`; SIGTERM to a stranger's group is the destructive error this exists to prevent.

### `scripts/teardown.mjs`: `const signalLaneGroup = (pid, worktree, signal = "SIGTERM") => {`

Signal a recorded lane: the leader itself first, then its process GROUP.

`runAsync` spawns every lane `detached`, so the pid recorded here is also a process-group id and the grandchildren a lane forked — a project's own test runner, a per-lane MCP server — are in that group. Signalling the bare pid reaches the leader alone and leaves them running, which is the long-standing "killing the wave driver does not kill its lanes" complaint: nothing records those pids, so they can only be found afterwards by cwd with `lsof`.

FAIL DIRECTION: closed on the leader, open on the group. The leader signal is delivered unguarded so that a pid which really is dead still raises, and `teardownRecordedLanes` reports it as `signal failed:` instead of claiming a stop it did not perform. Reporting a kill that did not happen is the worse error here: it is the one that sends a human away believing the machine is idle. The group kill is swallowed because it is best-effort — the group may already be gone (ESRCH), and a stale pid from an earlier runner could name a group that is no longer ours.

THE LEADER GOES FIRST BECAUSE IT IS IN THAT GROUP. Signalling the group first stopped the leader before the unguarded line was reached, so the ESRCH raised there meant the kill had WORKED — and a lane torn down correctly was reported `signal failed:`. That is the same false report the paragraph above forbids, running the other way.

THE GROUP SIGNAL IS GATED ON IDENTITY (#95). The leader signal stays unguarded — a dead pid must still raise so the fate reads honestly — but a `-pid` group signal is only sent when `recordedLaneStillOwns` proves the pid is the lane we recorded and not a recycled stranger. The identity is read BEFORE the leader signal, so a leader that honours SIGTERM in the same breath cannot turn the check into a false mismatch.

### `scripts/teardown.mjs`: `try { process.kill(-pid, signal); } catch {}`

group gone, or never ours

### `scripts/teardown.mjs`: `const laneRunning = (pid) => {`

Is `pid` a process that is still RUNNING, as opposed to merely signallable?

`pidAlive` asks `kill(pid, 0)`, and a lane is this process's own child: kill it and it becomes a ZOMBIE until the event loop reaps it, and a zombie answers signal 0 exactly as a healthy process does. `auto.mjs`'s shutdown handler calls `process.exit` before the loop ever gets that turn, so the probe below ran against every lane the runner had just killed successfully and reported all of them "still running after SIGTERM" — a deterministic inversion of the one thing this function is for. `ps` is asked for the process state because signal 0 cannot tell a corpse from a runner.

FAIL DIRECTION: unchanged, and stated at the guard — anything not PROVEN dead reads as alive. A `ps` that will not run, or a state line we cannot parse, keeps the old answer. Reporting a kill that did not happen is still the worse error: it is the one that sends a human away believing the machine is idle.

### `scripts/teardown.mjs`: `const SETTLE_MS = 1_000;`

How long a lane gets to act on SIGTERM before its fate is written down, and how often it is asked. `process.kill` returns as soon as the signal is QUEUED, so a lane that honours it perfectly is still running for the milliseconds it takes to unwind — and probing immediately reported that as having ignored the signal. Synchronous, because the only caller is a signal handler that calls `process.exit` next and cannot await anything.

### `scripts/teardown.mjs`: `export const teardownRecordedLanes = (`

`teardown` is the project's `worktreeSetup.teardown` hook, run in each lane's worktree AFTER the signal has settled (#109): the resource a lane's check created — a booted simulator — outlives the builder whether it exited, died or was just killed here, and this is the only path that reaches a lane the orchestrator is taking down. It runs for every recorded lane, a dead pid included: a builder that died an hour ago left its device booted too. Its result rides the fate row as `teardown`; it never changes `fate`.

### `scripts/teardown.mjs`: `export const stopProcessesUnder = (dirs, { selfPid = process.pid, settleMs = 3_000 } = {}) => {`

Stop every process whose cwd is inside `dirs`, except this process and its ancestors (the `afk epic` wrapper, the pane shell that launched it).

The recorded-pid teardown above only reaches lanes still in `state.activeWorkers`. A herdr lane's `claude` session, with its MCP and permission-broker children, outlives its lane: after the 2026-10-01 runs ended normally, five such sessions sat 5 to 9 hours in lane and epic worktrees. Nothing records their pids and their argv names no lane; the cwd is the only thing tying them to the run, so one `lsof -d cwd` over every process finds them.

SIGTERM, a settle of up to `settleMs`, then SIGKILL for survivors — an interactive pane shell ignores SIGTERM. Never throws: `lsof` or `ps` missing reads as "nothing found". Returns the pids signalled.

### `scripts/teardown.mjs`: `const listWorktrees = (git, root) => {`

Every worktree this repository has registered, with the branch each holds.

`git worktree list --porcelain` is the only reliable answer: a path can be registered while its directory is gone, which is exactly the state that makes a branch undeletable for no visible reason.

### `scripts/teardown.mjs`: `const samePath = (a, b) => {`

git prints resolved paths; a caller holds the path it was handed. On macOS those differ by /var vs /private/var for anything under the temp directory, and comparing them raw reports a removed worktree as still present.

### `scripts/teardown.mjs`: `export const removeWaveRefs = ({ git, root, branch = null, worktree = null, removeWorktree }) => {`

Remove a wave's worktree and then its branch, and VERIFY each removal.

The order — worktree, prune, branch — is not cosmetic. `git branch -D wave-NN` fails while any worktree still holds the branch, and its stderr goes to a log nobody reads, so a teardown that reported success left the branch behind at the base it was cut from. The next cut then adopted it, and a wave whose tasks all passed could not be fast-forwarded onto a base that had moved past it (quillnote wave-31, issue #74). Each step is re-read afterwards rather than trusted: `git worktree list` for the worktree, `show-ref` for the branch.

FAIL DIRECTION: reports, never throws, and never claims a removal it did not make. Throwing is worse — this runs at the end of a wave that already failed, where taking the night down costs more than a stale ref. Claiming falsely is worse still: the caller reads `branchGone` to decide whether it may cut, and a false "gone" is precisely how the stale branch got adopted.

@param {(cwd: string, command: string) => {status: number, stdout: string, stderr: string}} git @param {string|null} branch the branch to delete, or null to remove the worktree only

### `scripts/teardown.test.mjs`: `const pgrep = (tag) => String(spawnSync("pgrep", ["-f", tag], { encoding: "utf8" }).stdout ?? "");`

The pids whose command line carries `tag`. Run directly, not through `sh -c`:
that wrapper's own argv carries the tag, and while BSD pgrep (macOS) leaves out
its ancestors by default, procps pgrep (Linux) leaves out only itself, so a
wrapped call counted its own shell as a survivor.

### `scripts/teardown.test.mjs`: `const signalled = [];`

What this can honestly check is WHICH pids get signalled. The fate strings
it used to assert came out of its own `alive` stub and were true of
nothing; they are checked against real processes in the two tests below.

### `scripts/teardown.test.mjs`: `assert.deepEqual(fates.map((row) => row.fate), [`

A signal that raised is reported as one, and outranks any liveness probe:
a stop this never made must never read as one it did.

### `scripts/teardown.test.mjs`: `` const tag = `afk-teardown-stopped-${process.pid}`; ``

THE INVERSION, against a real process. A lane is this process's own child,
so killing it leaves a ZOMBIE until the event loop reaps it — and
`kill(pid, 0)` cannot tell a zombie from a runner, while `auto.mjs`'s
shutdown handler calls `process.exit` before the loop ever gets that turn.
Every lane the runner killed correctly was therefore reported "still
running after SIGTERM", which is the report that sends a human hunting for
processes that are already gone.

### `scripts/teardown.test.mjs`: `` const call = runAsync(`exec node -e 'setTimeout(()=>{},60000)' ${tag}`, { ``

`exec`, as the runner's own agent launch does (lib.mjs `launchPrefix`): the
recorded pid must BE the lane. bash execs a lone command implicitly; dash,
Linux's /bin/sh, forks it and leaves `sh` as the recorded pid.

### `scripts/teardown.test.mjs`: `` const tag = `afk-teardown-deaf-${process.pid}`; ``

The control on the test above: the settle must not turn every fate into
"stopped". This lane traps SIGTERM and carries on, which is the case the
string exists for and the one a human has to go and find by hand.

### `scripts/teardown.test.mjs`: `` const tag = `afk-teardown-order-${process.pid}`; ``

The leader is IN the group it leads. Signalling the group first could stop
it before the unguarded `process.kill(pid)` ran, and the ESRCH that raised
there meant the kill had WORKED — but `signalError` outranks the `alive()`
probe in `teardownRecordedLanes`, so a lane stopped correctly came back as
`signal failed: kill ESRCH`. That is the false report this function's own
comment forbids, in the opposite direction.

### `scripts/teardown.test.mjs`: `const worktree = mkdtempSync(join(tmpdir(), "afk-teardown-order-"));`

The lane runs in its worktree, which is the identity the group signal is
now gated on (#95): record it and spawn there so the gate reads the pid as
still ours and the group is signalled.

### `scripts/teardown.test.mjs`: `const signalled = [];`

Signal 0 excluded: that is `pidAlive`'s liveness probe, not a teardown.

### `scripts/teardown.test.mjs`: `test("tearing down a lane reaps the grandchildren it forked, not just its leader", async () => {`

A REAL lane, forked, so this fails against a bare `process.kill(pid)`. The
mock above cannot catch it: it asserts which pid was signalled, and the
defect is about which processes that signal reaches. quillnote had to find
these survivors afterwards by cwd with `lsof`, because nothing records them.

### `scripts/teardown.test.mjs`: `const worktree = mkdtempSync(join(tmpdir(), "afk-teardown-reap-"));`

The recorded worktree is the cwd the group signal is gated on (#95); run
the lane there so the gate reads the pid as still ours.

### `scripts/teardown.test.mjs`: `` const call = runAsync(`node -e 'setTimeout(()=>{},60000)' ${tag} & wait`, { ``

`& wait` makes sh fork rather than exec, so the node below is a distinct
pid in the lane's group — the shape of any project test runner or MCP server.

### `scripts/teardown.test.mjs`: `const survivors = () =>`

The lane's own `sh` carries the tag in its command line too, so subtract it:
this test is about the processes BELOW the pid teardown was handed.

### `scripts/teardown.test.mjs`: `` if (left.length) run(`pkill -9 -f ${tag} || true`); ``

Reap before asserting: a failure here must not leak a 60s node into the
rest of the suite, where it would poison the next test's pgrep.

### `scripts/teardown.test.mjs`: `test("a recorded pid recycled onto a stranger's group is not group-signalled (#95)", async () => {`

The wrong-process kill (#95). A recorded pid outlives the lane it named; run
hours after a crash it may be recycled onto an unrelated process. Before the
identity gate, `-pid` SIGTERM'd that stranger's whole process GROUP. Here the
"recycled" pid is a REAL detached group leader with a bystander grandchild, in
a cwd that is NOT the recorded worktree — so the gate must withhold the group
signal and the bystander must survive.

### `scripts/teardown.test.mjs`: `const strangerCwd = mkdtempSync(join(tmpdir(), "afk-teardown-stranger-"));`

The stranger runs somewhere the lane never did; the lane's recorded
worktree is a DIFFERENT directory the recycled pid has no connection to.

### `scripts/teardown.test.mjs`: `` const call = runAsync(`node -e 'setTimeout(()=>{},60000)' ${tag} & wait`, { ``

A detached group leader (`& wait` forks) with a grandchild in its group —
the shape a recycled pid landing on any real process group would have. Its
pgid equals its pid, so a pgid==pid identity check would wave it through;
only the cwd tells it apart from our lane.

### `scripts/teardown.test.mjs`: `teardownRecordedLanes({ activeWorkers: { "01": { taskId: "task-01", pid, worktree: recordedWorktree } } });`

The recorded lane points at this pid but names a worktree that is not the
stranger's cwd: the pid is no longer ours, so its group must be spared.

### `scripts/teardown.test.mjs`: `` run(`pkill -9 -f ${tag} || true`); ``

Reap everything before asserting so neither branch leaks a 60s node.

### `scripts/teardown.test.mjs`: `assert.equal(left.length, 1, "a recycled-pid group signal reached and killed a stranger's process group member");`

The group signal must have been WITHHELD, so the stranger's grandchild is
still running. On HEAD the ungated `-pid` killed it and this is empty.

### `scripts/teardown.test.mjs`: `const worktree = realpathSync(mkdtempSync(join(tmpdir(), "afk-teardown-hook-")));`

The simulator a lane's check booted does not know the builder is dead. The
hook is the only thing that reaches it on this path, so it has to run
after the kill, in the lane's own worktree, and it must not be able to
change the fate the kill earned.

### `scripts/teardown.test.mjs`: `` const call = runAsync(`exec node -e 'setTimeout(()=>{},60000)' ${tag}`, { ``

`exec`, as the runner's own agent launch does (lib.mjs `launchPrefix`): the
recorded pid must BE the lane. bash execs a lone command implicitly; dash,
Linux's /bin/sh, forks it and leaves `sh` as the recorded pid.

### `scripts/teardown.test.mjs`: `assert.deepEqual(fates[0].teardown.map((hook) => hook.status), [3]);`

A hook that exits non-zero is reported on the row and decides nothing.

### `scripts/worktree.mjs`: `import { pidAlive } from './dashboard-data.mjs';`

One definition of "is that pid still there", shared with the dashboard: a
`running` lane and a live epic are the same question asked twice.

### `scripts/worktree.mjs`: `export const taskBranch = (id) => 'afk/task-${id}';`

`id` is the GitHub issue number as a string (lib.mjs normalizeId), so a lane
for issue 204 is `afk/task-204` on disk, in `git worktree list`, and in
`.afk/runs/`. Issue numbers are unique per repo, so lanes no longer collide
across runs the way the old `001`/`002` numbering could.

### `scripts/worktree.mjs`: `export const laneVerificationRef = (id) => 'refs/notes/afk-verification/${id}';`

Where a lane's `verification.json` lives once the lane has committed: a git
note on the task commit, under a per-task notes ref — NOT a file on the
branch.

It used to be committed as `.afk-runs/<id>/verification.json`, so the crash
sweep could `git show` it back off the branch. That put runner bookkeeping in
the consumer's history and under its own gates: five epics across two repos
failed `format:check` at integration on a JSON file no human wrote, and the
fix was `rm -f` by hand each time (#106). A note is attached to the exact
commit the checks verified, is visible from every worktree of the repo, is
never in any tree a gate reads, and needs no gitignore rule either way.

One ref per task rather than one shared `refs/notes/afk` because lanes commit
concurrently and `git notes add` takes a lock on its ref: two lanes landing in
the same second would lose one note, and a lost note is a lane re-checked on the
next restart. Deleted with the branch (`removeTaskWorktree`, `pruneLanes`);
an unmerged branch keeps its note, because that is its salvage record.

The note is read off the branch TIP. Nothing in the runner adds a commit to
a task branch after the builder's — keep it that way, or attach the note to
the new tip too: a verified lane whose note sits on an ancestor goes through a builder and its checks again.
A human's fix on top is the case `afk salvage` (scripts/salvage.mjs) covers:
it re-runs the checks at the new tip and attaches a fresh note there.

### `scripts/worktree.mjs`: `const NOTE_MAX_BYTES = 256 * 1024 * 1024;`

Node stops a `spawnSync` at 1 MiB of output unless told otherwise. A note holding
a full `xcodebuild test` log is larger, so it read back as no note: the restart
rebuilt a verified lane and salvage refused its own record. New notes are cut on
write; this bound is for the notes written before that.

### `scripts/worktree.mjs`: `export const attachLaneVerification = ({ worktree, id, verification }) => {`

Attach the lane's record to HEAD in `worktree`. Null on success, else the reason.
The note keeps the last 4000 characters of each check's output, with
`outputTrimmed: true` on a check that was cut (`compactVerification`, the same cut
state gets). The run folder's JSON file keeps the output whole.

### `scripts/worktree.mjs`: `export const readLaneNote = (root, id, rev) => {`

The one reader of these notes. `unreadable` is null when there is simply no note,
and names the reason when git holds one that could not be read or parsed. Every
caller fails closed on it: the restart rebuilds, salvage refuses with the reason,
and `collectReach` lists the lane as unknown instead of as having nothing to report.

### `scripts/worktree.mjs`: `export const readLaneVerification = (root, id, branch) => {`

The verification attached to `branch`'s tip, or null when there is none or it does not parse.

### `scripts/worktree.mjs`: `export const dropLaneVerification = (root, id) => {`

Forget a task's notes ref. Best-effort: a ref that is already gone is the outcome wanted.

### `scripts/worktree.mjs`: `export const gitMetadataDirs = (root) => {`

Every directory a checkout writes Git metadata into, absolute and deduped.
A plain checkout has one. A linked worktree has a per-worktree directory for
index.lock and a shared common directory for objects and refs.

### `scripts/worktree.mjs`: `const worktreeBase = () => (process.env.AFK_WORKTREE_ROOT`

Canonical, for the same reason `worktreeRoot` canonicalises the project path:
`foreignLane` compares a lane path against this base, and on macOS a base of
`/var/folders/...` realpaths to `/private/var/folders/...` while the lane paths
built on top of it do not (they name directories that may not exist yet, so
`realpath` falls through). The prefix test then failed for EVERY lane, which
reads as "no lane is foreign" — and that is the branch where `pruneLanes`
force-removes a sibling epic's live lanes.

### `scripts/worktree.mjs`: `const codeWorktrees = () => resolve(rootHome(), 'code', 'worktrees');`

One worktree root (#228): `~/code/worktrees/<repo>/<kind>/<name>`, with kinds
`epic`, `lane`, `session` and `manual`, so cleaning up a repo is one folder.
The runner makes the first two. `AFK_WORKTREE_ROOT` and `AFK_EPIC_ROOT` still
override them, keeping the layout they always had (the suite sets both).

The roots before #228 stay readable: a run whose `.afk/state.json` recorded a
lane there, or an epic worktree already standing there, keeps its path. Only
new runs and new lanes use the new root.

### `scripts/worktree.mjs`: `const rootHome = () => {`

The home the roots above hang off: `$HOME`, except that a test never gets the
real user's. Every test that builds a throwaway repo in $TMPDIR and makes a
lane without an override claimed a folder in the real `~/code/worktrees`
pointing at a repo that was gone a second later — about ten per suite run,
sixty found by hand on 2026-10-15. Node's test runner marks every file it
runs, and every child that inherits its environment, with NODE_TEST_CONTEXT;
there the real home is swapped for `AFK_TEST_HOME` (`afk selftest` sets one per
run and deletes it) or a shared folder under $TMPDIR for a file run on its own.
A test that points HOME somewhere else of its own (the #228 layout tests) keeps it.

### `scripts/worktree.mjs`: `let real = null;`

Fail direction: closed. With no passwd entry (a bare container) there is no
telling whether HOME is the real one, so the test home is used: a test that
moved HOME and now fails is loud, a test that wrote into a real home is not.

### `scripts/worktree.mjs`: `const commonDir = (root) => {`

The repository's name: the main checkout's directory, read from the shared
git directory so an epic worktree names the same repo as its clone. A
directory that is not a checkout names itself.

### `scripts/worktree.mjs`: `const HASH_HEX = 6;`

The folder name a second clone of `name` gets: `<name>-<first 6 hex of the
sha1 of its git directory>`. `isHashedName` is its inverse; both read this.

### `scripts/worktree.mjs`: `const repoName = (root) => {`

Two repositories cloned under one directory name (`~/work/app`, `~/side/app`)
must not share `~/code/worktrees/app` (#235 S5): the second would adopt the
first one's epic and lanes, and its end-of-run sweep would stop them. The
first clone to make a worktree there writes its git directory into
`<folder>/.afk-repo` and keeps the plain name; any other clone gets
`<name>-<6 hex of its git directory>`. Deterministic, and readable for the
usual one clone per name. Read-only: only `claimRepo`, called when a
worktree is created, writes the claim.

### `scripts/worktree.mjs`: `try { claim = readFileSync(resolve(codeWorktrees(), name, REPO_CLAIM), 'utf8').trim(); } catch {}`

unclaimed

### `scripts/worktree.mjs`: `const claimRepo = (root) => {`

Write this clone's claim on its folder under the new root, when it has none. Default layout only.

### `scripts/worktree.mjs`: `const laneKey = (root) => {`

The folder this checkout's lanes go in under `lane/`: the epic id when the
checkout is an epic worktree in the new root (`epic/<id>/<name>`), else the
checkout's path slug. Per checkout, never shared, because the end-of-run
sweep stops every process under it and `foreignLane` reads "ours" as "inside
it" — a `lane/` folder shared by two epics would let one stop the other's lanes.

### `scripts/worktree.mjs`: `export const worktreeRoot = (root) => (process.env.AFK_WORKTREE_ROOT`

Where this project's task worktrees live — deliberately OUTSIDE the project.

They used to sit in `.afk/worktrees/`, and a worktree is a full copy of the
repo, so any project check that walks the tree walked them too. `eslint .`
found a bundled vendor file inside a lane and failed an integration whose
merge was perfect; `.afk/` being gitignored does not help, because these tools
do not read .gitignore. Nothing a runner can configure fixes that for every
project — so the copies go somewhere the project's own tools will never look.

Keyed by the project's absolute path, so two checkouts of the same repo never
share a lane. `.afk/` still holds state, logs, prompts and streams.

### `scripts/worktree.mjs`: `slugOf(root),`

Canonical, so one checkout has exactly ONE slug. `/var/...` and its
realpath `/private/var/...` are the same directory and used to slugify to
two lane roots, which only stayed harmless while nothing compared them.

### `scripts/worktree.mjs`: `const legacyWorktreeRoot = (root) => resolve(legacyLaneBase(), slugOf(root));`

Where this checkout's lanes were before #228, for a run that recorded them there.

### `scripts/worktree.mjs`: `const legacyRun = (root) => {`

True when `.afk/state.json` records a lane under the pre-#228 root: that run
keeps ALL its lanes there (#235 S4), so the end-of-run sweep and the write
guard, which both take `worktreeRoot`, cover every lane of it.

### `scripts/worktree.mjs`: `const checkoutName = (root) => realpath(root).split('/').filter(Boolean).pop()`

The checkout's own directory name, reused as the name of every worktree of it.

A worktree named after the repository is what a project's own tooling expects
to be sitting in, and it makes `~/.afk-claude/epics/<slug>-388/my-app` read as
a checkout rather than as a numbered slot.

### `scripts/worktree.mjs`: `const privately = (parent, root) => {`

A worktree gets a PRIVATE PARENT directory: `<parent>/<checkout name>`.

Build configuration is routinely written as a path relative to the checkout
that escapes it — cargo's `target-dir = "../.atlas-target"`, a tsconfig
`outDir`, sccache, a shared `.venv`. Put two worktrees side by side under one
parent and every one of those resolves to the SAME directory, so two lanes (or
two epics) share a build lock and can hand each other the other's binary. The
runner cannot know which tools a project uses, and a shared build cache
between lanes is exactly the failure `worktreeSetup.link` is warned about —
this is the same failure arriving through a relative path.

One level of nesting makes `../X` private, which is the form these settings
take in practice. It is NOT a general defence: `../../X`, or an absolute path,
still reaches shared ground. `sharedBuildPaths` below reports what it can of
the remainder.

Falls back to the parent itself when that parent is already a checkout — a
worktree created by an earlier version, mid-epic, which must keep working
where it stands rather than be silently abandoned.

### `scripts/worktree.mjs`: `const recordedLane = (root, id) => {`

The lane path a run already recorded in `.afk/state.json`, while that lane
still stands, so a run started before #228 keeps its lanes where they are.
Default layout only: under an override the path is the one it always was.

### `scripts/worktree.mjs`: `export const roleCwd = (root, key) => resolve(worktreeRoot(root), 'role-cwd-${key}');`

Where a read-only role runs — NOT the project checkout (docs/findings.md 3.2).

`sandbox.filesystem.allowWrite` only ever widens, so it cannot take away
Claude Code's default grant of the agent's own working directory. Measured
live: `verifier` and `supervisor` deny the editing tools and then write the
repository root anyway with a shell redirect, which makes a gate that can
write the thing it gates. No list of denied Bash verbs closes that — a
redirect is not a command name.

So the fix is the cwd, not the sandbox: give these roles a directory they are
allowed to write, somewhere the project is not. The default grant then covers
scratch space and the repository root falls outside every allowWrite entry,
which is what the sandbox does enforce.

`verifier` gets a detached worktree of the branch it is reviewing, because
`/code-review` and `git diff` need to run inside a checkout; corrupting that
copy costs nothing and it is removed when the agent exits. `supervisor` reads
logs and run state by absolute path, so it gets a bare directory.

### `scripts/worktree.mjs`: `export const branchState = (root, branch) => {`

`present`, `absent`, or `unknown` when git could not answer. `show-ref
--verify --quiet` exits 1 for a missing ref and nothing else does; a spawn
that failed (#136) or a git error (128) is NOT evidence the branch is gone.
Callers that would delete something on `absent` must treat `unknown` as
"leave it": fail closed.

### `scripts/worktree.mjs`: `export const bootstrapWorktree = ({ root, worktree, setup }) => {`

Make a fresh worktree buildable.

`git worktree add` copies tracked files and nothing else, so a project whose
build needs installed dependencies or a gitignored credential file gets a lane
that cannot compile — and the error names the symptom, never the missing file.
Declare the gap in `.afk-setup/config.yaml`:

  worktreeSetup:
    link: [node_modules, src-tauri/target]
    copy: [.infisical.json]
    run:  [npm run codegen]
    teardown: [xcrun simctl shutdown "lumina-lane-$(printf %s "$PWD" | shasum | cut -c1-8)" || true]
    finish:   [xcrun simctl delete   "lumina-lane-$(printf %s "$PWD" | shasum | cut -c1-8)" || true]

`link` symlinks to the main checkout, which is why heavy build caches belong
there and anything a task might write belongs in `copy`. A missing source
throws by name: failing here beats failing 20 minutes into a builder with an
error that does not say why. `teardown` and `finish` are the other end of
the lane's life — `teardownWorktree` below.

### `scripts/worktree.mjs`: `try { lstatSync(target); continue; } catch {}`

lstat, not existsSync: a symlink to a since-removed target reports false
and we would then try to create one that is already there.

### `scripts/worktree.mjs`: `export const HOOK_TIMEOUT_MS = 60_000;`

Run the project's `worktreeSetup.teardown` (or `.finish`) commands in a lane
once the runner is done with it.

A check command can create a resource the runner has no record of — Lumina's
boots a simulator named after a hash of `$PWD` so parallel lanes do not share
one — and nothing the runner did afterwards could reach it: 21 devices,
27 GB, 14 of them for worktrees long since pruned (#109). The project knows
the resource; the runner knows when the lane is finished. This is the seam:
the same `sh -c` in the same cwd as `worktreeSetup.run`, so the hook can
derive the name the check derived.

`teardown` runs after a lane's checks — pass, fail, a builder that died or
was killed — and after the integration checkout's post-merge checks.
`finish` runs once per lane worktree just before it is removed — at
integration for a passed lane (`removeTaskWorktree`), at `afk finish` for a
retained one (`pruneLanes`).

Never throws and never decides anything: a hook's exit code is returned for
the caller to log, and a hook that fails must not turn a passed lane into a
failed one or stop the hooks after it. A worktree whose directory is already
gone is reported rather than run — the hook's contract is `$PWD`, and there
is no honest `$PWD` to give it.

Bounded, because one caller is the orchestrator's signal handler: a hook
that hangs (`simctl` waiting on CoreSimulatorService) would otherwise hold
the exit open with the lanes already dead. A timed-out hook reads
`status: null` with the reason; the next hook still runs.

### `scripts/worktree.mjs`: `export const hookFailureLines = (taskId, hooks) =>`

The log lines for the hooks that did not exit 0 — a hook's failure is said, never acted on.

### `scripts/worktree.mjs`: `const epicLayouts = (root, epicId) => {`

Where an epic runs when it is not run in the main checkout.

`afk epic --worktree` exists so the checkout you work in stays yours: the
feature branch, `.afk/`, the dashboard and the integrator all move into a
worktree of their own, and two epics can therefore run at once against one
clone. Everything downstream is already keyed by root — the orchestrator
lock, `worktreeRoot`, the dashboard port — so a second root is a second run
with nothing shared.

A directory of its own, NOT under `worktreeBase()`: lane pruning and the
foreign-lane test both reason about what lives there, and an epic root is
neither a lane nor foreign. `AFK_EPIC_ROOT` overrides it, as
`AFK_WORKTREE_ROOT` does for lanes.


Each place an epic worktree of this clone can be, as `{ base, parent }`: the
override's `<base>/<slug>-<id>`, or by default the new `~/code/worktrees/
<repo>/epic/<id>` (#228) and then the pre-#228 `~/.afk-claude/epics/<slug>-<id>`,
which only a run already standing there still uses.

### `scripts/worktree.mjs`: `export const isEpicCheckout = (root) => {`

True when `root` is a checkout `afk epic --worktree` made: strictly inside
the epics base. The main checkout, or any hand-made worktree, is false — the
end-of-run process sweep includes `root` only when this holds, because a
human's shells and editors live in the main checkout.

### `scripts/worktree.mjs`: `export const ownedEpicParent = ({ root, main, epicId }) => {`

The directory `epicWorktree` put this epic's checkout in — `<base>/<slug>-<id>`,
the private parent that also collects whatever the project builds just outside
its checkout (`../.atlas-target`, 15–18 GB per epic) — or null when `root` is
not that checkout.

This is the guard in front of a recursive delete, so it answers yes only for
the exact path the runner would create for this epic from this clone, and
only for a parent strictly inside the epics base. A checkout anywhere else —
the main checkout, a hand-made worktree, another epic's — gets null. Fail
direction: closed. A missed cleanup costs disk; a wrong one costs a checkout.

`main` is the clone's main checkout (`mainCheckout` in lib.mjs). In
the flat layout the checkout IS the parent, and that is what is returned.

### `scripts/worktree.mjs`: `const epicWorktreeSetup = ({ root, worktree }) => {`

The epic worktree is set up by the `worktreeSetup` of the branch checked out in it, read after
the checkout. The launching checkout can be on another branch: Riverbend's epic #42 was
launched from `main` with `--base` on a branch that added `npm ci --prefix web`, so nothing
was installed and every integration failed on a missing package. `createEpicWorktree` takes no
setup from its caller, so no caller can pass the wrong one.

A branch with no config file (a project that does not track `.afk-setup/`) falls back to the
launching checkout's: a worktree with no setup is the worse error, and it shows only at the
first integration. A config that is there and does not load stops the launch, named by its full
path, because the file to fix is not the one in the launching checkout.

### `scripts/worktree.mjs`: `export const createEpicWorktree = ({ root, branch, epicId }) => {`

The epic's own worktree, checked out on `branch`. Idempotent: a restart finds
the worktree from the first run and reuses it.

Refuses a worktree sitting on the wrong branch rather than moving it. That
directory holds a run's `.afk/` — its state, its logs, its verifier report —
and switching its branch underneath would strand all of it against work it
does not describe.

### `scripts/worktree.mjs`: `const LANE_EXCLUDES = ['.afk-report.json', '.pnpm-store/'];`

The lane heartbeat (`.afk-report.json`) is written into whatever directory the
lane is in, and `git add -A` would commit it. Exact-path bookkeeping filters
miss it, so exclude it per repo. The exclude file lives in the common git dir,
shared by every worktree; append only the lines still missing.

### `scripts/worktree.mjs`: `excludeLaneArtifacts(worktree);`

Bootstrap is idempotent, and a reused lane may have been cleaned since —
`resetTaskWorktree`'s `git clean -fdq` removes copied files and symlinks
alike, so re-running it here is what keeps a retried task buildable.

### `scripts/worktree.mjs`: `if (root && setup) bootstrapWorktree({ root, worktree, setup });`

The clean above spares gitignored paths, so a linked `node_modules` normally
survives — but nothing guarantees a project's setup entries are ignored.
Re-applying costs nothing and a retry into an unbuildable lane costs a run.

### `scripts/worktree.mjs`: `const hooks = teardownWorktree({ worktree, setup, hook: 'finish' });`

The project's `finish` hook, while the directory is still there to be
`$PWD`. This is where a PASSED lane's worktree goes — mid-run, at
integration — so without this the hook at `afk finish` would only ever
meet the failed lanes' worktrees, and the 14 devices for long-pruned
worktrees (#109) were exactly the passed ones.

### `scripts/worktree.mjs`: `const warnings = [];`

Never throws. Every caller reaches here AFTER the merge has passed and been
recorded, so a throw cannot undo anything: it only killed the scheduler and
left the merged task without `worktreeRemoved` (#144, epic #790:
`Directory not empty` after all nine checks passed). Fail direction: open.
A lane directory left on disk costs space and a log line; a dead
orchestrator costs every lane still running. `removed: false` is what
reconcile retries on the next start (`retryPassedCleanup` in auto.mjs).

### `scripts/worktree.mjs`: `const parent = basename(dirname(worktree)) === String(id) ? dirname(worktree) : resolve(worktreeRoot(root), String(id));`

The lane's private parent goes with it: it exists only to hold this lane and
whatever the project's build configuration pointed just outside the checkout.
In the pre-nesting layout this IS the worktree, so the call is a no-op there.
Taken from the lane's own path, so a lane recorded under the pre-#228 root
takes its parent with it too.

### `scripts/worktree.mjs`: `if (!process.env.AFK_WORKTREE_ROOT) tidyRepoFolder(dirname(parent));`

And the folders above it, once this was their last lane: `lane/<key>/`,
then `lane/`. Default layout only, where both are the runner's own; an
override's base is the caller's to clean.

### `scripts/worktree.mjs`: `if (remove.status !== 0) git(root, 'worktree prune');`

After the rm fallback git still lists the worktree, and `branch -d` refuses
a branch checked out there. Prune drops entries whose directory is gone.

### `scripts/worktree.mjs`: `const branchNow = branchState(root, branch);`

A branch that is already gone (a retried cleanup whose first pass deleted
it) counts as deleted: `branchDeleted` answers "is it gone", and a retry
must not flip a true back to false with a "not found" warning.
`unknown` (git could not answer) is never read as gone.

### `scripts/worktree.mjs`: `const rmdirIfEmpty = (dir) => {`

Remove `dir` if it is an empty directory: `rmdir`, which the kernel refuses for any other. Never throws.

### `scripts/worktree.mjs`: `const removeClaimFolder = (folder) => {`

Remove a folder `orphanClaim` approved: unlink the claim, then `rmdir`. Never
a recursive delete, so a folder that gained an entry after the check (another
tool's worktree, a file) is kept with that entry. Never throws.

### `scripts/worktree.mjs`: `try { unlinkSync(resolve(folder, REPO_CLAIM)); } catch {}`

already gone

### `scripts/worktree.mjs`: `const orphanClaim = (folder) => {`

A repo folder under `~/code/worktrees` that is only a stale claim: it holds
`.afk-repo` and nothing else, and the git directory that file names is gone.
A folder holding anything else, or a claim whose git directory still stands
(a live clone that has no worktree right now), is not one.

### `scripts/worktree.mjs`: `const name = basename(folder);`

A second clone of the same name lives in `<name>-<hash>` only while this
claim stands (`repoName`). Deleting it would move that clone's lanes and
epic to `<name>` mid-run, so the claim stays while such a folder exists.

### `scripts/worktree.mjs`: `const tidyRepoFolder = (laneKeyDir) => {`

After a lane is removed from `<repo>/lane/<key>/<id>`: drop `<key>/` and then
`lane/` when each is empty, and `<repo>/` when only an orphan claim is left.
Fail direction: closed. Nothing is deleted recursively: every folder goes by
`rmdir`, which the kernel refuses for a non-empty one, and a claim file only
when `orphanClaim` says so (`removeClaimFolder`).

### `scripts/worktree.mjs`: `export const pruneOrphanClaims = () => {`

Remove every repo folder under `~/code/worktrees` that is only an orphan
claim (`orphanClaim`). The end-of-run sweep (`pruneLanes`) calls it: lane
removal cannot catch these itself, because a lane is removed through git while
the claim's git directory still exists. The claim goes stale when the clone is
deleted later. Default layout only: under `AFK_WORKTREE_ROOT` claims do not
live there, and it returns nothing. Never throws.

@returns {string[]} the folders removed

### `scripts/worktree.mjs`: `export const createRoleCwd = ({ root, key, cwd = roleCwd(root, key), ref = null, setup = null, onError = null }) => {`

Create the cwd a read-only role runs in, and return its path.

With `ref`, it is a detached worktree of that ref — a real checkout the agent
may write and cannot damage, because nothing reads it back and nothing merges
it. Without one, a plain empty directory.

`setup` is the project's `worktreeSetup`, applied exactly as a lane's is: a
`git worktree add` copies tracked files and nothing else, so a role that runs
the stack's gates gets a checkout with no `node_modules` and every gate dies
at "Cannot find package" — with the npm registry network-denied in the review
sandbox, it cannot install its way out. Passing the same `link: [node_modules]`
the lanes use symlinks the deps in for free: no install, no copy, works
offline. A bare empty dir (no `ref`) needs nothing and ignores `setup`.

Never throws: a closeout review must not die because a scratch directory
could not be made. On failure the caller is handed `null` and falls back to
the project root, which is what this code did before the fix — degraded, not
broken, and said out loud by the caller rather than silently.

### `scripts/worktree.mjs`: `const fail = (message) => {`

`onError` hears why the answer is null; callers that pass none see no change.

### `scripts/worktree.mjs`: `export const removeRoleCwd = ({ root, key }) => {`

Remove a role cwd. Never throws — the run it belongs to is already over.

### `scripts/worktree.mjs`: `git(root, 'worktree prune');`

`git worktree remove` on a directory git does not know about leaves the
administrative entry behind when the directory was deleted by hand.

### `scripts/worktree.mjs`: `export const pruneRoleCwds = (root) => {`

Remove every role cwd left behind by a killed run.

A task worktree is deliberately retained across a restart — it may hold
unverified work. A role cwd never does: it exists for one short read-only
session and is written by nobody the runner reads back. A crash mid-review
would otherwise leave a detached worktree that `git worktree list` keeps
reporting forever, since these are keyed per event and never reused.

@returns {string[]} the paths removed

### `scripts/worktree.mjs`: `export const foreignLane = (root, path) => {`

A lane worktree that belongs to a DIFFERENT checkout of this repo.

`git worktree list` answers for the whole repository, not for the checkout it
was run from, so two epics running concurrently — one per worktree, which is
the point of running an epic outside the main checkout — each see the other's
lanes. `pruneLanes` has no DAG to filter against and would `git worktree
remove --force` a sibling epic's live lanes.

Stated as an EXCLUSION on purpose. `worktreeRoot` is per-checkout, so an
inclusion test would also drop lanes sitting outside it — an older layout, a
changed `AFK_WORKTREE_ROOT` — and those are exactly the strays `pruneLanes`
exists to catch (it reads `git worktree list` rather than reconstructing
paths for that reason). A lane is foreign only when it sits under the shared
base beside ours, in another checkout's slug.

### `scripts/worktree.mjs`: `const pairs = process.env.AFK_WORKTREE_ROOT`

Each shared base beside the folder that is ours in it: the override's, or
the new root and the pre-#228 base (#228).

### `scripts/worktree.mjs`: `const levelsAbove = (root, path) => {`

How many levels above `root` a resolved path sits; 0 when it is inside it.

### `scripts/worktree.mjs`: `export const sharedBuildPaths = (root) => {`

Build configuration that reaches a directory the worktrees SHARE.

The private parent (`privately` above) already makes a one-level escape —
`target-dir = "../target"`, the form these settings almost always take — land
inside the worktree's own parent. What it cannot cover is a path that climbs
two levels or is absolute: those resolve to the same directory from every
worktree, and two concurrent cargo runs then block on one build lock and can
hand each other a binary the other compiled.

Deliberately ONE case, cargo's `build.target-dir`. It is the case that was
actually observed, its resolution rule is documented (a relative path in
`.cargo/config.toml` is relative to the parent of `.cargo/`), and it is
parseable with a line reader. The same exposure exists for tsconfig `outDir`,
Gradle, sccache and a shared `.venv`, and there is no honest cheap check for
those — a project's real build path may come from a script, an env var or an
extends chain, and a check that guessed would cry wolf on the majority of
repos that are fine. So this reports what it can prove and stays quiet about
the rest, and it WARNS rather than refuses: pointing a cache at a fixed
directory is legitimate for a project that never runs two lanes.

@returns {{file: string, key: string, value: string, resolved: string}[]}

### `scripts/worktree.mjs`: `const name = ['.cargo/config.toml', '.cargo/config'].find((entry) => existsSync(resolve(root, entry)));`

Cargo reads `config.toml` and ignores the extension-less `config` when both
are present, so the first one that exists is the one in force.

### `scripts/worktree.mjs`: `if (isAbsolute(value) || levelsAbove(root, resolved) >= 2)`

Absolute is shared however deep it is: it does not move with the worktree.

### `scripts/worktree.mjs`: `export const liveEpics = ({ root, exclude = null, alive = pidAlive }) => {`

Every epic running RIGHT NOW against this clone, other than `exclude`.

`--worktree` lets two epics run at once against one clone, and each one owns a
`.afk/state.json` under its own root. Nothing merges their scopes: the runner
enforces scope per FILE, so two epics that both name `locales/en.json` — even
for disjoint keys inside it — collide at integration and nobody is told until
the merge. This is what tells the second epic the first one is there.

The candidate roots are the main checkout plus every registered worktree
sitting under the epics base. `git worktree list` answers for the whole
repository (the same property `foreignLane` reasons about), so one call from
any checkout sees them all, and a directory git no longer knows about is not a
candidate at all.

Liveness is the recorded pid and nothing else.** A state file outlives its
run: `runAuto` nulls `orchestratorPid` on the way out, and a crash leaves a pid
nothing answers to. Either way the epic is dead, and a dead epic must not hold
up a new one forever — that would be worse than the collision. An ABSENT pid
reads as dead for the same reason: no evidence is not evidence.

@param {string} args.root any checkout of the clone
@param {string|number|null} args.exclude the epic being started, by id
@returns {{id: string, branch: string|null, root: string, paths: string[]}[]}

### `scripts/worktree.mjs`: `paths: state.claimedPaths ?? [],`

Absent on a state file written before this existed, which reads as "no
evidence" and stays silent — the same rule `unrelatedChecks` follows.

### `scripts/worktree.test.mjs`: `import { execFileSync, spawnSync } from 'node:child_process';`

Lane bookkeeping that has to stay correct once two epics share one repo:
which lanes are OURS, and which checkout herdr must be pointed at.

### `scripts/worktree.test.mjs`: `const fixture = (t) => {`

A repo with a main checkout, an epic worktree, and a lane in each.

### `scripts/worktree.test.mjs`: `const useRoots = (t, base) => {`

Point the lane (and epic) roots at a directory this test owns.

Restores rather than deletes: `scripts/selftest.mjs` sets AFK_WORKTREE_ROOT
once for the whole run so tests never write real worktrees into the home
directory, and it runs every test file in ONE process. A `delete` here would
unset it for everything that follows.

### `scripts/worktree.test.mjs`: `assert.equal(foreignLane('/repos/thing', '/repos/thing/.afk/worktrees/42'), false);`

The stray `pruneLanes` exists to catch: an older layout, or a different
AFK_WORKTREE_ROOT than the one in force now.

### `scripts/worktree.test.mjs`: `assert.deepEqual(`

git lists all four from either checkout; the filter is what differs.

### `scripts/worktree.test.mjs`: `git(main, 'branch', 'afk/task-3');`

The sibling's branch with its worktree already gone — the case `git branch`
would happily delete if the second pass were not scoped.

### `scripts/worktree.test.mjs`: `test('two epics of one checkout do not share the directory above their worktrees', (t) => {`

--- private parents --------------------------------------------------------
A build path written relative to the checkout and escaping it — cargo's
`target-dir = "../.atlas-target"` is the live case — resolves to ONE directory
when the worktrees are siblings. Two cargo runs then share a build lock.

### `scripts/worktree.test.mjs`: `assert.equal(foreignLane(main, taskWorktree(main, '204')), false);`

Still one lane root per checkout, so `pruneRoleCwds` and `foreignLane` hold.

### `scripts/worktree.test.mjs`: `const flat = dirname(epicWorktree(main, '23'));`

What is on disk from a run started by an earlier version: the checkout IS
the directory the new layout would use as a private parent.

### `scripts/worktree.test.mjs`: `const root = realpathSync(mkdtempSync(join(tmpdir(), 'afk-cargo-')));`

A `target-dir` outside `[build]` is a different setting entirely.

### `scripts/worktree.test.mjs`: `const writeState = (root, state) => {`

---------------------------------------------------------------------------
Two epics, one clone, one file (docs/failure-modes.md R17)
---------------------------------------------------------------------------

### `scripts/worktree.test.mjs`: `const concurrentEpic = (t, { pid = process.pid, claimedPaths = ['locales/en.json'] } = {}) => {`

The fixture plus a second epic worktree under the epics base, holding state.

### `scripts/worktree.test.mjs`: `const { main } = concurrentEpic(t, { pid: null });`

`orchestratorPid: null` is what runAuto writes on the way out. A state file
that outlived its run must not block a new epic forever.

### `scripts/worktree.test.mjs`: `const FINISH = join(dirname(new URL(import.meta.url).pathname), 'finish.mjs');`

--- the epic's own directory at `afk finish` ------------------------------
Whoever creates the parent deletes it. Three closed epics left 48 GB behind in
`~/.afk-claude/epics/<slug>-<id>/.atlas-target`: finish pruned the lanes and
nothing ever removed the epic's own folder or what cargo built beside it.

### `scripts/worktree.test.mjs`: `const finishedEpic = (t, { lifecycle = 'passed', tasks = null } = {}) => {`

An epic worktree as `afk epic --worktree` leaves it: run state inside, build output beside.

### `scripts/worktree.test.mjs`: `assert.equal(git(main, 'branch', '--list', 'feat/7-thing').trim(), 'feat/7-thing');`

The branch is the PR; the run's record survives in the main checkout.

### `scripts/worktree.test.mjs`: `mkdirSync(join(parent, 'b'));`

/x/a-b and /x/a/b slug to the same folder; the other clone's checkout sits beside ours.

### `scripts/worktree.test.mjs`: `const withDefaults = (home, code) => {`

---------------------------------------------------------------------------
One worktree root (#228): ~/code/worktrees/<repo>/<kind>/<name>
---------------------------------------------------------------------------

### `scripts/worktree.test.mjs`: `const withDefaults = (home, code) => {`

Run `code` against worktree.mjs in a child process whose HOME is `home` and
whose environment carries neither override, so the defaults are what is
measured. A child, not this process: the suite sets both overrides for every
file, and this file runs in one process.

### `scripts/worktree.test.mjs`: `assert.deepEqual(readdirSync(dirname(out.epic)), ['atlas']);`

The private-parent rule: nothing else shares the folder above a worktree.

### `scripts/worktree.test.mjs`: `const cloneAt = (home, name) => {`

A clone at `<home>/src/<name>` with one commit.

### `scripts/worktree.test.mjs`: `mkdirSync(join(base, 'busy'), { recursive: true });`

An orphan claim with something else in the folder: not the runner's to delete.

### `scripts/worktree.test.mjs`: `mkdirSync(join(base, 'twin'), { recursive: true });`

An orphan claim whose name a second clone holds as `<name>-<hash>`: deleting
it would move that clone's lanes to `<name>` mid-run.

### `scripts/worktree.test.mjs`: `assert.deepEqual(readdirSync(join(base, 'gone')), ['.afk-repo']);`

The lane's parents are gone; the claim stays while its clone exists.

### `scripts/worktree.test.mjs`: `rmSync(gone, { recursive: true, force: true });`

The clone is deleted; the end-of-run sweep finds its claim orphaned.

### `scripts/worktree.test.mjs`: `const home = realpathSync(mkdtempSync(join(tmpdir(), 'afk-wt-home-')));`

The clone moves (same name, new path): its claim names a git directory that
is gone, and the run's state.json still records the lane under `<name>/`.
Removing that last lane reaches tidyRepoFolder's orphan-claim branch.

### `scripts/worktree.test.mjs`: `const home = realpathSync(mkdtempSync(join(tmpdir(), 'afk-wt-home-')));`

The race: the check reads one `.afk-repo`; before the delete another tool
writes into the folder. Simulated by writing the entry as the check reads
the claim file, the last read before the delete.

### `scripts/worktree.test.mjs`: `const testHome = realpathSync(mkdtempSync(join(tmpdir(), 'afk-test-home-')));`

HOME is the real user's here, as in any test that never moves it; the
roots must still land in the test home, never the real ~/code/worktrees.

### `scripts/worktree.test.mjs`: `const slug = main.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');`

The epic and its lane, where the runner put them before #228.

### `scripts/worktree.test.mjs`: `assert.equal(out.lanesRoot, dirname(dirname(oldLane)));`

S4 (#235): the whole run stays on the root it started on, so the end-of-run
sweep and the write guard, which take worktreeRoot, cover every lane of it.

### `scripts/worktree.test.mjs`: `assert.equal(existsSync(dirname(oldLane)), false);`

Removing the old-root lane takes its private parent with it.

### `scripts/worktree.test.mjs`: `test('two repos that share a directory name get their own folders under ~/code/worktrees', (t) => {`

S5 (#235): two repositories cloned under the same directory name.

### `scripts/worktree.test.mjs`: `createTaskWorktree({ root: main, id: '9', baseSha: sha, setup: {} });`

reuse path: no duplicate lines

### `scripts/lib.mjs`: `export const outsideTicketPaths = (files, task) => {`

Checks against `ticketPaths`, never the epic path's `allowedPaths`, which is always
`**` (#3). A task with no `ticketPaths` (a `--dag=` file) uses its own
`allowedPaths`. Null when nothing narrower than `**` is declared: not checked is
not the same as clean.

FAIL DIRECTION: advisory, and it prefers a file listed by mistake to one missed: a
reader can dismiss a listed file, but cannot see an edit nobody listed. So
`ticketPaths` keeps a glob or a bracketed path as written, never its folder.

### `scripts/worker.mjs`: `const statusPaths = (cwd) =>`

`--no-renames`, because `parseStatusPaths` keeps only a rename's new name: an
uncommitted `git mv` out of a folder the ticket does not allow, or of a protected
file, would otherwise leave no trace of the file it removed.

### `scripts/worker.mjs`: `const unrunTests = unregisteredTestScripts(`

Only files that still exist: the old name of a moved test is in `produced`, and
nothing should run it.

### `scripts/worker.mjs`: `const filesNotAt = (cwd, sha, files) => {`

Lists the whole tree rather than passing the paths, because Linux refuses a single
argument of 128 KB. Null when git cannot answer, which the closeout prints as "could
not be read"; it never fails the lane.
