# Teardown

Status: accepted (recorded 2026-12-03 from code comments)

The decisions behind `scripts/teardown.mjs`, moved out of its code comments. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

### `scripts/teardown.mjs` — `const recordedLaneStillOwns = (pid, worktree) => {`

Is the process at `pid` STILL the lane we recorded, or a stranger the kernel handed the pid to since?

A recorded pid outlives the process it named: run `afk wave stop` hours after a crash and that pid may have been recycled onto something unrelated. A bare SIGTERM to it kills one stranger; a `-pid` group signal kills a stranger's whole process GROUP (#95). The identity that survives the crash is the lane's cwd: `runAsync` starts every builder and integrator with `cwd` set to its worktree (`worker.mjs`), and `state.json` records that worktree. A recycled pid answers with a different cwd, so a live cwd that matches the recorded worktree is the one thing that says "and it is still ours".

`lsof -d cwd` is the portable read (macOS has no `/proc`), and it is the same cwd lookup the "find the survivors afterwards" complaint had to do by hand. Path comparison goes through `samePath` for the /var vs /private/var aliasing that makes a temp-dir worktree read as a mismatch otherwise.

FAIL DIRECTION: closed. Anything short of a proven cwd match — no recorded worktree, `lsof` absent or unreadable, an unparseable answer — reads as "not provably ours" and withholds the group signal. A leaked grandchild is a nuisance a human finds with `lsof`; SIGTERM to a stranger's group is the destructive error this exists to prevent.

### `scripts/teardown.mjs` — `const signalLaneGroup = (pid, worktree, signal = "SIGTERM") => {`

Signal a recorded lane: the leader itself first, then its process GROUP.

`runAsync` spawns every lane `detached`, so the pid recorded here is also a process-group id and the grandchildren a lane forked — a project's own test runner, a per-lane MCP server — are in that group. Signalling the bare pid reaches the leader alone and leaves them running, which is the long-standing "killing the wave driver does not kill its lanes" complaint: nothing records those pids, so they can only be found afterwards by cwd with `lsof`.

FAIL DIRECTION: closed on the leader, open on the group. The leader signal is delivered unguarded so that a pid which really is dead still raises, and `teardownRecordedLanes` reports it as `signal failed:` instead of claiming a stop it did not perform. Reporting a kill that did not happen is the worse error here: it is the one that sends a human away believing the machine is idle. The group kill is swallowed because it is best-effort — the group may already be gone (ESRCH), and a stale pid from an earlier runner could name a group that is no longer ours.

THE LEADER GOES FIRST BECAUSE IT IS IN THAT GROUP. Signalling the group first stopped the leader before the unguarded line was reached, so the ESRCH raised there meant the kill had WORKED — and a lane torn down correctly was reported `signal failed:`. That is the same false report the paragraph above forbids, running the other way.

THE GROUP SIGNAL IS GATED ON IDENTITY (#95). The leader signal stays unguarded — a dead pid must still raise so the fate reads honestly — but a `-pid` group signal is only sent when `recordedLaneStillOwns` proves the pid is the lane we recorded and not a recycled stranger. The identity is read BEFORE the leader signal, so a leader that honours SIGTERM in the same breath cannot turn the check into a false mismatch.

### `scripts/teardown.mjs` — `const laneRunning = (pid) => {`

Is `pid` a process that is still RUNNING, as opposed to merely signallable?

`pidAlive` asks `kill(pid, 0)`, and a lane is this process's own child: kill it and it becomes a ZOMBIE until the event loop reaps it, and a zombie answers signal 0 exactly as a healthy process does. `auto.mjs`'s shutdown handler calls `process.exit` before the loop ever gets that turn, so the probe below ran against every lane the runner had just killed successfully and reported all of them "still running after SIGTERM" — a deterministic inversion of the one thing this function is for. `ps` is asked for the process state because signal 0 cannot tell a corpse from a runner.

FAIL DIRECTION: unchanged, and stated at the guard — anything not PROVEN dead reads as alive. A `ps` that will not run, or a state line we cannot parse, keeps the old answer. Reporting a kill that did not happen is still the worse error: it is the one that sends a human away believing the machine is idle.

### `scripts/teardown.mjs` — `const SETTLE_MS = 1_000;`

How long a lane gets to act on SIGTERM before its fate is written down, and how often it is asked. `process.kill` returns as soon as the signal is QUEUED, so a lane that honours it perfectly is still running for the milliseconds it takes to unwind — and probing immediately reported that as having ignored the signal. Synchronous, because the only caller is a signal handler that calls `process.exit` next and cannot await anything.

### `scripts/teardown.mjs` — `export const teardownRecordedLanes = (`

`teardown` is the project's `worktreeSetup.teardown` hook, run in each lane's worktree AFTER the signal has settled (#109): the resource a lane's check created — a booted simulator — outlives the builder whether it exited, died or was just killed here, and this is the only path that reaches a lane the orchestrator is taking down. It runs for every recorded lane, a dead pid included: a builder that died an hour ago left its device booted too. Its result rides the fate row as `teardown`; it never changes `fate`.

### `scripts/teardown.mjs` — `export const stopProcessesUnder = (dirs, { selfPid = process.pid, settleMs = 3_000 } = {}) => {`

Stop every process whose cwd is inside `dirs`, except this process and its ancestors (the `afk epic` wrapper, the pane shell that launched it).

The recorded-pid teardown above only reaches lanes still in `state.activeWorkers`. A herdr lane's `claude` session, with its MCP and permission-broker children, outlives its lane: after the 2026-10-01 runs ended normally, five such sessions sat 5 to 9 hours in lane and epic worktrees. Nothing records their pids and their argv names no lane; the cwd is the only thing tying them to the run, so one `lsof -d cwd` over every process finds them.

SIGTERM, a settle of up to `settleMs`, then SIGKILL for survivors — an interactive pane shell ignores SIGTERM. Never throws: `lsof` or `ps` missing reads as "nothing found". Returns the pids signalled.

### `scripts/teardown.mjs` — `const listWorktrees = (git, root) => {`

Every worktree this repository has registered, with the branch each holds.

`git worktree list --porcelain` is the only reliable answer: a path can be registered while its directory is gone, which is exactly the state that makes a branch undeletable for no visible reason.

### `scripts/teardown.mjs` — `const samePath = (a, b) => {`

git prints resolved paths; a caller holds the path it was handed. On macOS those differ by /var vs /private/var for anything under the temp directory, and comparing them raw reports a removed worktree as still present.

### `scripts/teardown.mjs` — `export const removeWaveRefs = ({ git, root, branch = null, worktree = null, removeWorktree }) => {`

Remove a wave's worktree and then its branch, and VERIFY each removal.

The order — worktree, prune, branch — is not cosmetic. `git branch -D wave-NN` fails while any worktree still holds the branch, and its stderr goes to a log nobody reads, so a teardown that reported success left the branch behind at the base it was cut from. The next cut then adopted it, and a wave whose tasks all passed could not be fast-forwarded onto a base that had moved past it (quillnote wave-31, issue #74). Each step is re-read afterwards rather than trusted: `git worktree list` for the worktree, `show-ref` for the branch.

FAIL DIRECTION: reports, never throws, and never claims a removal it did not make. Throwing is worse — this runs at the end of a wave that already failed, where taking the night down costs more than a stale ref. Claiming falsely is worse still: the caller reads `branchGone` to decide whether it may cut, and a false "gone" is precisely how the stale branch got adopted.

@param {(cwd: string, command: string) => {status: number, stdout: string, stderr: string}} git @param {string|null} branch the branch to delete, or null to remove the worktree only
