# Worktrees, lanes and lane admission

Decisions behind scripts/worktree.mjs, its tests and scripts/lane-admission.mjs: lane worktrees, role working directories, verification notes and admitting lanes. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/lane-admission.mjs`: `import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';`

scripts/lane-admission.mjs — a machine-wide cap on live lanes, across every epic.

`maxParallel` caps lanes per epic; three epics on one Mac at 3 started 9 and
nothing counted them or looked at memory. Each live lane writes one small file
in `~/.afk-claude/lanes/` (pid, start time, project, epic, task). A runner
counts the files of other runners whose pid is alive and not reused (the same
check the gate lock uses), and removes the ones that are not.

Admission also closes while macOS memory pressure is warn or critical, and
reopens only after 3 clean readings in a row. Load average is not a signal:
a busy desktop sits over the core count with no lanes running, and the gate
has its own quiet-host wait (gate-lock.mjs).

Fail direction: OPEN. An unreadable sysctl, an unwritable lanes directory or
a non-darwin host admits lanes as before: a slow machine beats a stalled epic.

## `scripts/lane-admission.mjs`: `export const maxLanesMachine = (config, env = process.env) => {`

The machine lane cap, or null for no cap and no admission check at all.
`AFK_MAX_LANES_MACHINE` (a number, or `off`) wins over `maxLanesMachine` in
`.afk-setup/config.yaml` (a number, or `false`); the default is 8. `afk
selftest` sets it `off` so the suite never reads or writes the real machine.

## `scripts/lane-admission.mjs`: `export const memoryPressureLevel = () => {`

macOS memory pressure: 1 normal, 2 warn, 4 critical. null when unreadable.

## `scripts/lane-admission.mjs`: `export const registerLane = ({ dir = lanesDir(), project, epic = null, taskId }) => {`

Write this runner's lane file; returns its path, or null if it cannot be written.

## `scripts/lane-admission.mjs`: `export const countOtherLanes = ({ dir = lanesDir(), alive = pidAlive, startedAt = processStartedMs } = {}) => {`

Lanes of OTHER live runners; files of dead or pid-reused runners are removed.

## `scripts/lane-admission.mjs`: `export const createLaneAdmission = ({`

Admission for one runner. `machineSlots(ownLanes)` is how many more lanes the
machine will take now: Infinity when off, 0 while closed. Readings and the
lane count are refreshed at most every `refreshMs`.

## `scripts/worktree.test.mjs`: `import { execFileSync, spawnSync } from 'node:child_process';`

Lane bookkeeping that has to stay correct once two epics share one repo:
which lanes are OURS, and which checkout herdr must be pointed at.

## `scripts/worktree.test.mjs`: `const fixture = (t) => {`

A repo with a main checkout, an epic worktree, and a lane in each.

## `scripts/worktree.test.mjs`: `const useRoots = (t, base) => {`

Point the lane (and epic) roots at a directory this test owns.

Restores rather than deletes: `scripts/selftest.mjs` sets AFK_WORKTREE_ROOT
once for the whole run so tests never write real worktrees into the home
directory, and it runs every test file in ONE process. A `delete` here would
unset it for everything that follows.

## `scripts/worktree.test.mjs`: `assert.equal(foreignLane('/repos/thing', '/repos/thing/.afk/worktrees/42'), false);`

The stray `pruneLanes` exists to catch: an older layout, or a different
AFK_WORKTREE_ROOT than the one in force now.

## `scripts/worktree.test.mjs`: `assert.deepEqual(`

git lists all four from either checkout; the filter is what differs.

## `scripts/worktree.test.mjs`: `git(main, 'branch', 'afk/task-3');`

The sibling's branch with its worktree already gone — the case `git branch`
would happily delete if the second pass were not scoped.

## `scripts/worktree.test.mjs`: `test('two epics of one checkout do not share the directory above their worktrees', (t) => {`

--- private parents --------------------------------------------------------
A build path written relative to the checkout and escaping it — cargo's
`target-dir = "../.atlas-target"` is the live case — resolves to ONE directory
when the worktrees are siblings. Two cargo runs then share a build lock.

## `scripts/worktree.test.mjs`: `assert.equal(foreignLane(main, taskWorktree(main, '204')), false);`

Still one lane root per checkout, so `pruneRoleCwds` and `foreignLane` hold.

## `scripts/worktree.test.mjs`: `const flat = dirname(epicWorktree(main, '23'));`

What is on disk from a run started by an earlier version: the checkout IS
the directory the new layout would use as a private parent.

## `scripts/worktree.test.mjs`: `const root = realpathSync(mkdtempSync(join(tmpdir(), 'afk-cargo-')));`

A `target-dir` outside `[build]` is a different setting entirely.

## `scripts/worktree.test.mjs`: `const writeState = (root, state) => {`

---------------------------------------------------------------------------
Two epics, one clone, one file (docs/failure-modes.md R17)
---------------------------------------------------------------------------

## `scripts/worktree.test.mjs`: `const concurrentEpic = (t, { pid = process.pid, claimedPaths = ['locales/en.json'] } = {}) => {`

The fixture plus a second epic worktree under the epics base, holding state.

## `scripts/worktree.test.mjs`: `const { main } = concurrentEpic(t, { pid: null });`

`orchestratorPid: null` is what runAuto writes on the way out. A state file
that outlived its run must not block a new epic forever.

## `scripts/worktree.test.mjs`: `const FINISH = join(dirname(new URL(import.meta.url).pathname), 'finish.mjs');`

--- the epic's own directory at `afk finish` ------------------------------
Whoever creates the parent deletes it. Three closed epics left 48 GB behind in
`~/.afk-claude/epics/<slug>-<id>/.atlas-target`: finish pruned the lanes and
nothing ever removed the epic's own folder or what cargo built beside it.

## `scripts/worktree.test.mjs`: `const finishedEpic = (t, { lifecycle = 'passed', tasks = null } = {}) => {`

An epic worktree as `afk epic --worktree` leaves it: run state inside, build output beside.

## `scripts/worktree.test.mjs`: `assert.equal(git(main, 'branch', '--list', 'feat/7-thing').trim(), 'feat/7-thing');`

The branch is the PR; the run's record survives in the main checkout.

## `scripts/worktree.test.mjs`: `mkdirSync(join(parent, 'b'));`

/x/a-b and /x/a/b slug to the same folder; the other clone's checkout sits beside ours.

## `scripts/worktree.test.mjs`: `const withDefaults = (home, code) => {`

---------------------------------------------------------------------------
One worktree root (#228): ~/code/worktrees/<repo>/<kind>/<name>
---------------------------------------------------------------------------

## `scripts/worktree.test.mjs`: `const withDefaults = (home, code) => {`

Run `code` against worktree.mjs in a child process whose HOME is `home` and
whose environment carries neither override, so the defaults are what is
measured. A child, not this process: the suite sets both overrides for every
file, and this file runs in one process.

## `scripts/worktree.test.mjs`: `assert.deepEqual(readdirSync(dirname(out.epic)), ['atlas']);`

The private-parent rule: nothing else shares the folder above a worktree.

## `scripts/worktree.test.mjs`: `const cloneAt = (home, name) => {`

A clone at `<home>/src/<name>` with one commit.

## `scripts/worktree.test.mjs`: `mkdirSync(join(base, 'busy'), { recursive: true });`

An orphan claim with something else in the folder: not the runner's to delete.

## `scripts/worktree.test.mjs`: `mkdirSync(join(base, 'twin'), { recursive: true });`

An orphan claim whose name a second clone holds as `<name>-<hash>`: deleting
it would move that clone's lanes to `<name>` mid-run.

## `scripts/worktree.test.mjs`: `assert.deepEqual(readdirSync(join(base, 'gone')), ['.afk-repo']);`

The lane's parents are gone; the claim stays while its clone exists.

## `scripts/worktree.test.mjs`: `rmSync(gone, { recursive: true, force: true });`

The clone is deleted; the end-of-run sweep finds its claim orphaned.

## `scripts/worktree.test.mjs`: `const home = realpathSync(mkdtempSync(join(tmpdir(), 'afk-wt-home-')));`

The clone moves (same name, new path): its claim names a git directory that
is gone, and the run's state.json still records the lane under `<name>/`.
Removing that last lane reaches tidyRepoFolder's orphan-claim branch.

## `scripts/worktree.test.mjs`: `const home = realpathSync(mkdtempSync(join(tmpdir(), 'afk-wt-home-')));`

The race: the check reads one `.afk-repo`; before the delete another tool
writes into the folder. Simulated by writing the entry as the check reads
the claim file, the last read before the delete.

## `scripts/worktree.test.mjs`: `const testHome = realpathSync(mkdtempSync(join(tmpdir(), 'afk-test-home-')));`

HOME is the real user's here, as in any test that never moves it; the
roots must still land in the test home, never the real ~/code/worktrees.

## `scripts/worktree.test.mjs`: `const slug = main.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');`

The epic and its lane, where the runner put them before #228.

## `scripts/worktree.test.mjs`: `assert.equal(out.lanesRoot, dirname(dirname(oldLane)));`

S4 (#235): the whole run stays on the root it started on, so the end-of-run
sweep and the write guard, which take worktreeRoot, cover every lane of it.

## `scripts/worktree.test.mjs`: `assert.equal(existsSync(dirname(oldLane)), false);`

Removing the old-root lane takes its private parent with it.

## `scripts/worktree.test.mjs`: `test('two repos that share a directory name get their own folders under ~/code/worktrees', (t) => {`

S5 (#235): two repositories cloned under the same directory name.

## `scripts/worktree.test.mjs`: `createTaskWorktree({ root: main, id: '9', baseSha: sha, setup: {} });`

reuse path: no duplicate lines

## `scripts/worktree.mjs`: `import { pidAlive } from './dashboard-data.mjs';`

One definition of "is that pid still there", shared with the dashboard: a
`running` lane and a live epic are the same question asked twice.

## `scripts/worktree.mjs`: `export const taskBranch = (id) => 'afk/task-${id}';`

`id` is the GitHub issue number as a string (lib.mjs normalizeId), so a lane
for issue 204 is `afk/task-204` on disk, in `git worktree list`, and in
`.afk/runs/`. Issue numbers are unique per repo, so lanes no longer collide
across runs the way the old `001`/`002` numbering could.

## `scripts/worktree.mjs`: `export const laneVerificationRef = (id) => 'refs/notes/afk-verification/${id}';`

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
the same second would lose one note, and a lost note is a lane rebuilt on the
next restart. Deleted with the branch (`removeTaskWorktree`, `pruneLanes`);
an unmerged branch keeps its note, because that is its salvage record.

The note is read off the branch TIP. Nothing in the runner adds a commit to
a task branch after the builder's — keep it that way, or attach the note to
the new tip too: a verified lane whose note sits on an ancestor is rebuilt.
A human's fix on top is the case `afk salvage` (scripts/salvage.mjs) covers:
it re-runs the checks at the new tip and attaches a fresh note there.

## `scripts/worktree.mjs`: `export const attachLaneVerification = ({ worktree, id, file }) => {`

Attach `file` (the lane's verification.json) to HEAD in `worktree`. Null on success, else the reason.

## `scripts/worktree.mjs`: `export const readLaneVerification = (root, id, branch) => {`

The verification attached to `branch`'s tip, or null when there is none or it does not parse.

## `scripts/worktree.mjs`: `export const dropLaneVerification = (root, id) => {`

Forget a task's notes ref. Best-effort: a ref that is already gone is the outcome wanted.

## `scripts/worktree.mjs`: `export const gitMetadataDirs = (root) => {`

Every directory a checkout writes Git metadata into, absolute and deduped.
A plain checkout has one. A linked worktree has a per-worktree directory for
index.lock and a shared common directory for objects and refs.

## `scripts/worktree.mjs`: `const worktreeBase = () => (process.env.AFK_WORKTREE_ROOT`

Canonical, for the same reason `worktreeRoot` canonicalises the project path:
`foreignLane` compares a lane path against this base, and on macOS a base of
`/var/folders/...` realpaths to `/private/var/folders/...` while the lane paths
built on top of it do not (they name directories that may not exist yet, so
`realpath` falls through). The prefix test then failed for EVERY lane, which
reads as "no lane is foreign" — and that is the branch where `pruneLanes`
force-removes a sibling epic's live lanes.

## `scripts/worktree.mjs`: `const codeWorktrees = () => resolve(rootHome(), 'code', 'worktrees');`

One worktree root (#228): `~/code/worktrees/<repo>/<kind>/<name>`, with kinds
`epic`, `lane`, `session` and `manual`, so cleaning up a repo is one folder.
The runner makes the first two. `AFK_WORKTREE_ROOT` and `AFK_EPIC_ROOT` still
override them, keeping the layout they always had (the suite sets both).

The roots before #228 stay readable: a run whose `.afk/state.json` recorded a
lane there, or an epic worktree already standing there, keeps its path. Only
new runs and new lanes use the new root.

## `scripts/worktree.mjs`: `const rootHome = () => {`

The home the roots above hang off: `$HOME`, except that a test never gets the
real user's. Every test that builds a throwaway repo in $TMPDIR and makes a
lane without an override claimed a folder in the real `~/code/worktrees`
pointing at a repo that was gone a second later — about ten per suite run,
sixty found by hand on 2026-10-15. Node's test runner marks every file it
runs, and every child that inherits its environment, with NODE_TEST_CONTEXT;
there the real home is swapped for `AFK_TEST_HOME` (`afk selftest` sets one per
run and deletes it) or a shared folder under $TMPDIR for a file run on its own.
A test that points HOME somewhere else of its own (the #228 layout tests) keeps it.

## `scripts/worktree.mjs`: `let real = null;`

Fail direction: closed. With no passwd entry (a bare container) there is no
telling whether HOME is the real one, so the test home is used: a test that
moved HOME and now fails is loud, a test that wrote into a real home is not.

## `scripts/worktree.mjs`: `const commonDir = (root) => {`

The repository's name: the main checkout's directory, read from the shared
git directory so an epic worktree names the same repo as its clone. A
directory that is not a checkout names itself.

## `scripts/worktree.mjs`: `const HASH_HEX = 6;`

The folder name a second clone of `name` gets: `<name>-<first 6 hex of the
sha1 of its git directory>`. `isHashedName` is its inverse; both read this.

## `scripts/worktree.mjs`: `const repoName = (root) => {`

Two repositories cloned under one directory name (`~/work/app`, `~/side/app`)
must not share `~/code/worktrees/app` (#235 S5): the second would adopt the
first one's epic and lanes, and its end-of-run sweep would stop them. The
first clone to make a worktree there writes its git directory into
`<folder>/.afk-repo` and keeps the plain name; any other clone gets
`<name>-<6 hex of its git directory>`. Deterministic, and readable for the
usual one clone per name. Read-only: only `claimRepo`, called when a
worktree is created, writes the claim.

## `scripts/worktree.mjs`: `try { claim = readFileSync(resolve(codeWorktrees(), name, REPO_CLAIM), 'utf8').trim(); } catch { claim = null; }`

unclaimed

## `scripts/worktree.mjs`: `const claimRepo = (root) => {`

Write this clone's claim on its folder under the new root, when it has none. Default layout only.

## `scripts/worktree.mjs`: `const laneKey = (root) => {`

The folder this checkout's lanes go in under `lane/`: the epic id when the
checkout is an epic worktree in the new root (`epic/<id>/<name>`), else the
checkout's path slug. Per checkout, never shared, because the end-of-run
sweep stops every process under it and `foreignLane` reads "ours" as "inside
it" — a `lane/` folder shared by two epics would let one stop the other's lanes.

## `scripts/worktree.mjs`: `export const worktreeRoot = (root) => (process.env.AFK_WORKTREE_ROOT`

Where this project's task worktrees live — deliberately OUTSIDE the project.

They used to sit in `.afk/worktrees/`, and a worktree is a full copy of the
repo, so any project check that walks the tree walked them too. `eslint .`
found a bundled vendor file inside a lane and failed an integration whose
merge was perfect; `.afk/` being gitignored does not help, because these tools
do not read .gitignore. Nothing a runner can configure fixes that for every
project — so the copies go somewhere the project's own tools will never look.

Keyed by the project's absolute path, so two checkouts of the same repo never
share a lane. `.afk/` still holds state, logs, prompts and streams.

## `scripts/worktree.mjs`: `slugOf(root),`

Canonical, so one checkout has exactly ONE slug. `/var/...` and its
realpath `/private/var/...` are the same directory and used to slugify to
two lane roots, which only stayed harmless while nothing compared them.

## `scripts/worktree.mjs`: `const legacyWorktreeRoot = (root) => resolve(legacyLaneBase(), slugOf(root));`

Where this checkout's lanes were before #228, for a run that recorded them there.

## `scripts/worktree.mjs`: `const legacyRun = (root) => {`

True when `.afk/state.json` records a lane under the pre-#228 root: that run
keeps ALL its lanes there (#235 S4), so the end-of-run sweep and the write
guard, which both take `worktreeRoot`, cover every lane of it.

## `scripts/worktree.mjs`: `const checkoutName = (root) => realpath(root).split('/').filter(Boolean).pop()`

The checkout's own directory name, reused as the name of every worktree of it.

A worktree named after the repository is what a project's own tooling expects
to be sitting in, and it makes `~/.afk-claude/epics/<slug>-388/my-app` read as
a checkout rather than as a numbered slot.

## `scripts/worktree.mjs`: `const privately = (parent, root) => {`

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

## `scripts/worktree.mjs`: `const recordedLane = (root, id) => {`

The lane path a run already recorded in `.afk/state.json`, while that lane
still stands, so a run started before #228 keeps its lanes where they are.
Default layout only: under an override the path is the one it always was.

## `scripts/worktree.mjs`: `export const roleCwd = (root, key) => resolve(worktreeRoot(root), 'role-cwd-${key}');`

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

## `scripts/worktree.mjs`: `export const branchState = (root, branch) => {`

`present`, `absent`, or `unknown` when git could not answer. `show-ref
--verify --quiet` exits 1 for a missing ref and nothing else does; a spawn
that failed (#136) or a git error (128) is NOT evidence the branch is gone.
Callers that would delete something on `absent` must treat `unknown` as
"leave it": fail closed.

## `scripts/worktree.mjs`: `export const bootstrapWorktree = ({ root, worktree, setup }) => {`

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

## `scripts/worktree.mjs`: `try { lstatSync(target); continue; } catch {}`

lstat, not existsSync: a symlink to a since-removed target reports false
and we would then try to create one that is already there.

## `scripts/worktree.mjs`: `export const HOOK_TIMEOUT_MS = 60_000;`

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

## `scripts/worktree.mjs`: `export const hookFailureLines = (taskId, hooks) =>`

The log lines for the hooks that did not exit 0 — a hook's failure is said, never acted on.

## `scripts/worktree.mjs`: `const epicLayouts = (root, epicId) => {`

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

## `scripts/worktree.mjs`: `export const isEpicCheckout = (root) => {`

True when `root` is a checkout `afk epic --worktree` made: strictly inside
the epics base. The main checkout, or any hand-made worktree, is false — the
end-of-run process sweep includes `root` only when this holds, because a
human's shells and editors live in the main checkout.

## `scripts/worktree.mjs`: `export const ownedEpicParent = ({ root, main, epicId }) => {`

The directory `epicWorktree` put this epic's checkout in — `<base>/<slug>-<id>`,
the private parent that also collects whatever the project builds just outside
its checkout (`../.atlas-target`, 15–18 GB per epic) — or null when `root` is
not that checkout.

This is the guard in front of a recursive delete, so it answers yes only for
the exact path the runner would create for this epic from this clone, and
only for a parent strictly inside the epics base. A checkout anywhere else —
the main checkout, a hand-made worktree, another epic's — gets null. Fail
direction: closed. A missed cleanup costs disk; a wrong one costs a checkout.

`main` is the clone's main checkout (`mainCheckout` in runtime-herdr.mjs). In
the flat layout the checkout IS the parent, and that is what is returned.

## `scripts/worktree.mjs`: `export const createEpicWorktree = ({ root, branch, epicId, setup }) => {`

The epic's own worktree, checked out on `branch`. Idempotent: a restart finds
the worktree from the first run and reuses it.

Refuses a worktree sitting on the wrong branch rather than moving it. That
directory holds a run's `.afk/` — its state, its logs, its verifier report —
and switching its branch underneath would strand all of it against work it
does not describe.

## `scripts/worktree.mjs`: `const LANE_EXCLUDES = ['.afk-report.json', '.pnpm-store/'];`

The lane heartbeat (`.afk-report.json`) is written into whatever directory the
lane is in, and `git add -A` would commit it. Exact-path bookkeeping filters
miss it, so exclude it per repo. The exclude file lives in the common git dir,
shared by every worktree; append only the lines still missing.

## `scripts/worktree.mjs`: `excludeLaneArtifacts(worktree);`

Bootstrap is idempotent, and a reused lane may have been cleaned since —
`resetTaskWorktree`'s `git clean -fdq` removes copied files and symlinks
alike, so re-running it here is what keeps a retried task buildable.

## `scripts/worktree.mjs`: `if (root && setup) bootstrapWorktree({ root, worktree, setup });`

The clean above spares gitignored paths, so a linked `node_modules` normally
survives — but nothing guarantees a project's setup entries are ignored.
Re-applying costs nothing and a retry into an unbuildable lane costs a run.

## `scripts/worktree.mjs`: `const hooks = teardownWorktree({ worktree, setup, hook: 'finish' });`

The project's `finish` hook, while the directory is still there to be
`$PWD`. This is where a PASSED lane's worktree goes — mid-run, at
integration — so without this the hook at `afk finish` would only ever
meet the failed lanes' worktrees, and the 14 devices for long-pruned
worktrees (#109) were exactly the passed ones.

## `scripts/worktree.mjs`: `const warnings = [];`

Never throws. Every caller reaches here AFTER the merge has passed and been
recorded, so a throw cannot undo anything: it only killed the scheduler and
left the merged task without `worktreeRemoved` (#144, epic #790:
`Directory not empty` after all nine checks passed). Fail direction: open.
A lane directory left on disk costs space and a log line; a dead
orchestrator costs every lane still running. `removed: false` is what
reconcile retries on the next start (`retryPassedCleanup` in auto.mjs).

## `scripts/worktree.mjs`: `const parent = basename(dirname(worktree)) === String(id) ? dirname(worktree) : resolve(worktreeRoot(root), String(id));`

The lane's private parent goes with it: it exists only to hold this lane and
whatever the project's build configuration pointed just outside the checkout.
In the pre-nesting layout this IS the worktree, so the call is a no-op there.
Taken from the lane's own path, so a lane recorded under the pre-#228 root
takes its parent with it too.

## `scripts/worktree.mjs`: `if (!process.env.AFK_WORKTREE_ROOT) tidyRepoFolder(dirname(parent));`

And the folders above it, once this was their last lane: `lane/<key>/`,
then `lane/`. Default layout only, where both are the runner's own; an
override's base is the caller's to clean.

## `scripts/worktree.mjs`: `if (remove.status !== 0) git(root, 'worktree prune');`

After the rm fallback git still lists the worktree, and `branch -d` refuses
a branch checked out there. Prune drops entries whose directory is gone.

## `scripts/worktree.mjs`: `const branchNow = branchState(root, branch);`

A branch that is already gone (a retried cleanup whose first pass deleted
it) counts as deleted: `branchDeleted` answers "is it gone", and a retry
must not flip a true back to false with a "not found" warning.
`unknown` (git could not answer) is never read as gone.

## `scripts/worktree.mjs`: `const rmdirIfEmpty = (dir) => {`

Remove `dir` if it is an empty directory: `rmdir`, which the kernel refuses for any other. Never throws.

## `scripts/worktree.mjs`: `const removeClaimFolder = (folder) => {`

Remove a folder `orphanClaim` approved: unlink the claim, then `rmdir`. Never
a recursive delete, so a folder that gained an entry after the check (another
tool's worktree, a file) is kept with that entry. Never throws.

## `scripts/worktree.mjs`: `try { unlinkSync(resolve(folder, REPO_CLAIM)); } catch { return rmdirIfEmpty(folder); }`

already gone

## `scripts/worktree.mjs`: `const orphanClaim = (folder) => {`

A repo folder under `~/code/worktrees` that is only a stale claim: it holds
`.afk-repo` and nothing else, and the git directory that file names is gone.
A folder holding anything else, or a claim whose git directory still stands
(a live clone that has no worktree right now), is not one.

## `scripts/worktree.mjs`: `const name = basename(folder);`

A second clone of the same name lives in `<name>-<hash>` only while this
claim stands (`repoName`). Deleting it would move that clone's lanes and
epic to `<name>` mid-run, so the claim stays while such a folder exists.

## `scripts/worktree.mjs`: `const tidyRepoFolder = (laneKeyDir) => {`

After a lane is removed from `<repo>/lane/<key>/<id>`: drop `<key>/` and then
`lane/` when each is empty, and `<repo>/` when only an orphan claim is left.
Fail direction: closed. Nothing is deleted recursively: every folder goes by
`rmdir`, which the kernel refuses for a non-empty one, and a claim file only
when `orphanClaim` says so (`removeClaimFolder`).

## `scripts/worktree.mjs`: `export const pruneOrphanClaims = () => {`

Remove every repo folder under `~/code/worktrees` that is only an orphan
claim (`orphanClaim`). The end-of-run sweep (`pruneLanes`) calls it: lane
removal cannot catch these itself, because a lane is removed through git while
the claim's git directory still exists. The claim goes stale when the clone is
deleted later. Default layout only: under `AFK_WORKTREE_ROOT` claims do not
live there, and it returns nothing. Never throws.

@returns {string[]} the folders removed

## `scripts/worktree.mjs`: `export const createRoleCwd = ({ root, key, ref = null, setup = null, onError = null }) => {`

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

## `scripts/worktree.mjs`: `const fail = (message) => {`

`onError` hears why the answer is null; callers that pass none see no change.

## `scripts/worktree.mjs`: `export const removeRoleCwd = ({ root, key }) => {`

Remove a role cwd. Never throws — the run it belongs to is already over.

## `scripts/worktree.mjs`: `git(root, 'worktree prune');`

`git worktree remove` on a directory git does not know about leaves the
administrative entry behind when the directory was deleted by hand.

## `scripts/worktree.mjs`: `export const pruneRoleCwds = (root) => {`

Remove every role cwd left behind by a killed run.

A task worktree is deliberately retained across a restart — it may hold
unverified work. A role cwd never does: it exists for one short read-only
session and is written by nobody the runner reads back. A crash mid-review
would otherwise leave a detached worktree that `git worktree list` keeps
reporting forever, since these are keyed per event and never reused.

@returns {string[]} the paths removed

## `scripts/worktree.mjs`: `export const foreignLane = (root, path) => {`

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

## `scripts/worktree.mjs`: `const pairs = process.env.AFK_WORKTREE_ROOT`

Each shared base beside the folder that is ours in it: the override's, or
the new root and the pre-#228 base (#228).

## `scripts/worktree.mjs`: `const levelsAbove = (root, path) => {`

How many levels above `root` a resolved path sits; 0 when it is inside it.

## `scripts/worktree.mjs`: `export const sharedBuildPaths = (root) => {`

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

## `scripts/worktree.mjs`: `const name = ['.cargo/config.toml', '.cargo/config'].find((entry) => existsSync(resolve(root, entry)));`

Cargo reads `config.toml` and ignores the extension-less `config` when both
are present, so the first one that exists is the one in force.

## `scripts/worktree.mjs`: `if (isAbsolute(value) || levelsAbove(root, resolved) >= 2)`

Absolute is shared however deep it is: it does not move with the worktree.

## `scripts/worktree.mjs`: `export const liveEpics = ({ root, exclude = null, alive = pidAlive }) => {`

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

## `scripts/worktree.mjs`: `paths: state.claimedPaths ?? [],`

Absent on a state file written before this existed, which reads as "no
evidence" and stays silent — the same rule `unrelatedChecks` follows.

