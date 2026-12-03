# Path scope, the porcelain parser and protected or bookkeeping paths

How the runner matches `allowedPaths`, parses `git status`, undoes a failed attempt, and which paths are runner-owned, protected or status-flush only (`scripts/lib.mjs`).

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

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

### `scripts/lib.mjs`: `export const parseStatusPaths = (porcelain, { includeUntracked = true } = {}) =>`

Parse `git status --porcelain` into paths. Never `.trim()` the whole output
before splitting: the first line of an unstaged modification starts with a
space (` M path`), and trimming the blob eats it, so the first path loses its
first character (`agent-auto.log` → `gent-auto.log`) and then looks
out-of-scope. Split first, strip the fixed 2-char status field per line.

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

### `scripts/lib.mjs`: `export const onlyStatusFlushSince = (root, recorded, head, inert = isStatusFlushPath, exec = run) => {`

Does `head` still hold what `recorded` held, for anyone who does not read the
runner's own bookkeeping? True when they are the same commit, or when every
commit between them touches only `isStatusFlushPath` paths. `flushStatuses`
commits the progress table after every verdict, so a strict sha comparison
says "moved" after every run that decided anything — the same trap
`markStaleEvidence` in verifier.mjs already steps around.

`--no-renames`, because `--name-only` otherwise names only a rename's
destination, and moving `src/a.js` into `.afk/` would read as bookkeeping.

Fails closed, toward "moved": no sha on either side, `recorded` not an
ancestor of `head`, a `git log` that could not run, or a commit whose paths it
did not list (a merge lists none).

`exec` is the git runner, injectable like `findEpicPr`'s in scripts/pr.mjs.

### `scripts/lib.mjs`: `export const reviewIsCurrentAt = (root, verifier, head, exec = run) => Boolean(verifier && !verifier.skipped`

Is the stored closeout review still a review of this branch? Yes when it
read the head, or a commit the head differs from only by the runner's own
status commits. Without the second half, accepting a gate (which commits
the progress table) made every review stale the moment it was signed over.

The one test both `--accept` (scripts/auto.mjs) and the `review-at-head`
merge guardrail (scripts/merge-guards.mjs) apply. Fails closed: no review, a
review that did not run (`skipped`), or no head reads as "not current".

@param {object|null} verifier `state.epicClose.verifier`
