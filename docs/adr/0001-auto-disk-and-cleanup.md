# ADR 0001: disk preflight and passed-lane cleanup (auto.mjs)

This record covers how `scripts/auto.mjs` decides whether there is disk to run on, treats a full disk, and finishes the cleanup of passed lanes.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `import { spawnSync } from "node:child_process";`

Continuous AFK task factory: parallel isolated builders, serialized integration.

### scripts/auto.mjs: `import { pidAlive as processAlive } from "./dashboard-data.mjs";`

Not the local `pidAlive` in runAuto (`kill -0` through a shell), which reads
EPERM as dead: this one reads it as alive, which is the question after a
signal that failed with EPERM.

### scripts/auto.mjs: `const MAX_CONSECUTIVE_FAILURES = 2;`

Tasks failing back to back point at a shared cause — a broken baseline, a bad
dependency — not at the tasks. Stop scheduling rather than marching the rest of
the plan into the same wall. A single pass resets the count, so unrelated
failures spread across a long plan never accumulate into a false alarm.

### scripts/auto.mjs: `export const DEFAULT_DISK_PER_LANE_BYTES = 2 * 1024 ** 3;`

Disk a lane is expected to need, and the free space below which a run is
refused outright (#144). Both are config (`diskPerLaneBytes`,
`diskFloorBytes`). The per-lane default suits a Node project with linked
`node_modules`; a stack whose lanes each build their own target dir sets it
from `du -sh` of one (atlas's Rust target measured 14 GB).

### scripts/auto.mjs: `export const diskPreflight = ({ freeBytes, maxParallel, perLaneBytes, floorBytes, path }) => {`

Is there room to run? Pure: the caller measures, this decides.

Fail direction: a warning below `maxParallel × perLane`, because the estimate
is rough and a run that would have fit must not be refused on a guess; a
refusal only below the floor, where `npm ci` and the state write itself start
failing with ENOSPC — three epics died exactly there (#865, #874). A free
space that cannot be measured is `ok`: a missing statfs must not block a run.

### scripts/auto.mjs: `export const diskConfig = (config) => {`

The two disk keys as numbers, or the refusal that names the bad one. A value
written as `14G` is `NaN`, and `NaN` comparisons are all false, so the check
used to pass silently with the guard switched off. Fail direction: closed. A
typo in a key that exists only to stop a run is not a reason to run.

### scripts/auto.mjs: `export const diskVerdict = ({ root, config, freeDisk = freeDiskBytes }) => {`

The disk preflight for `root` (#144): a refusal, a warning line, or neither.
One implementation for `runAuto` and `afk preflight` (#180), so they cannot drift.

### scripts/auto.mjs: `export const withRuntime = (config, runtime) => ({`

`config` with the runtime a run uses: the flag, then `agent.runtime`, then direct.

### scripts/auto.mjs: `export const freeDiskBytes = (path) => {`

Free bytes on the volume holding `path`, or its nearest existing ancestor. NaN if unmeasurable.

### scripts/auto.mjs: `export const isDiskFull = (error) =>`

Did this throw come from a full disk? `code` when node raised it itself; the
OS's own "no space left on device" text when it came through a child's stderr
(`npm ci` in a bootstrap). Not a bare `ENOSPC` anywhere in the text: a check
whose output merely names it (a test called "handles ENOSPC") would turn a
config fault every lane shares into one quiet lane failure.

### scripts/auto.mjs: `const diskFullLine = (error) => {`

The line of a disk-full error worth logging: the one that names the disk, not the command that ran.

### scripts/auto.mjs: `export const recordCleanup = (taskRuntime, cleanup) => {`

Write one `removeTaskWorktree` result onto a task's runtime record. The one
place the three cleanup sites (integration, the restart sweep, the retry
below) record it, so they cannot drift apart again.

### scripts/auto.mjs: `export const retryPassedCleanup = ({ state, root, baseBranch = "main", setup = null, skip = new Set(), remove = removeTaskWorktree }) => {`

Finish the cleanup of every `passed` task whose worktree removal did not take
(#144). `removeTaskWorktree` no longer throws after a merge, so a failed
removal is recorded as `worktreeRemoved: false` plus a `cleanupWarning` and
retried here on the next start. The worktree-list sweep in `runAuto` only sees
lanes git still lists; one whose registration was pruned while its directory
survived is visible only through state. Returns what it retried and what it
refused.

`skip` is the ids the sweep already handled this start, so one restart never
runs a lane's cleanup (and its `finish` hook) twice. A branch that still
exists and is NOT merged into `baseBranch` is left alone, the same guard the
sweep applies: `passed` in state with work ahead of base is a contradiction a
human resolves, and `rm -rf` would take any uncommitted file in that lane with
it. Fail direction: closed, a leftover directory over lost work.

### scripts/auto.mjs: `const known = branchState(root, task.branch);`

A branch check git could not answer is not "gone": that reading skipped
the ancestry check and rm -rf'd the lane. Unknown leaves it (closed).
