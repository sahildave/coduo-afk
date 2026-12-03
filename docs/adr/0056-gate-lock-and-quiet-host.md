# 0404 The machine-wide gate lock and the quiet-host wait

This records the decisions behind `scripts/gate-lock.mjs`: one full gate at a time across every epic on a machine, how a dead holder's lock is taken over, and the wait for a quiet host before a baseline. Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/gate-lock.mjs`: `import {`

scripts/gate-lock.mjs — one full gate at a time across every epic on the machine (#178).

A baseline, an integration's post-merge checks and a closeout fix gate are
each a whole-machine load spike, and two epics ran them at the same time by
construction: harbour #489's e2e went red at host load 12 and passed 248/248
on a quiet host. This is a lock, not a scheduler — it reads no load and asks
no model. Lane checks (`defaultChecks` inside a lane) never take it.

The lock is one file, `~/.afk-claude/gate.lock`, holding the holder's pid,
project, epic, gate kind and start time. It is created with `link(2)` from a
fully written temp file, so it either exists complete or not at all. A holder
whose pid is dead (crashed, SIGKILLed), or whose pid now belongs to a process
that started later (a reused pid), is taken over by the next waiter.

Fail direction: OPEN. A gate that cannot take the lock for a reason other
than another live holder (an unwritable home, say) runs anyway, which is the
pre-#178 behaviour: an overlapping gate is slow, a gate that never runs stops
the epic.

### `scripts/gate-lock.mjs`: `export const GATE_HEARTBEAT_MS = 30_000;`

The baseline's heartbeat interval (`BASELINE_HEARTBEAT_MS` in auto.mjs is
this value). A waiting gate speaks at the same cadence as a running one.

### `scripts/gate-lock.mjs`: `export const gateLockDir = () => (process.env.AFK_GATE_LOCK_DIR`

Where the lock lives: the runner's home, shared by every epic and repo.

### `scripts/gate-lock.mjs`: `export const gateLockEnabled = (config) => config?.gateLock !== false;`

`gateLock: false` in `.afk-setup/config.yaml` turns the lock off. Default on.

### `scripts/gate-lock.mjs`: `export const gateWaitPath = (root) => resolve(root, '.afk', 'gate-wait.json');`

The project's marker that it is waiting, read by `afk status`.

### `scripts/gate-lock.mjs`: `export const processStartedMs = (pid) => {`

When `pid` started, in ms, from `ps`; null when it cannot be read.

### `scripts/gate-lock.mjs`: `const result = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });`

`lstart` follows the locale, and Date.parse reads only the C one.

### `scripts/gate-lock.mjs`: `const START_TOLERANCE_MS = 3_000;`

`ps` reports a start time to the second; the holder's own estimate is ms.

### `scripts/gate-lock.mjs`: `export const pidReused = (holder, startedAt) => {`

Is the live `pid` a different process from the one that wrote the lock? A
crashed holder's pid can be reused by an unrelated process, and a pid check
alone would then wait behind it forever. Unknown either way reads as the
same process: the wait goes on, as before.

### `scripts/gate-lock.mjs`: `export const describeHolder = (holder) => {`

"<project> #<epic> (<kind>, since <iso>)" — who a waiter is waiting on.

### `scripts/gate-lock.mjs`: `const tryCreate = (path, record) => {`

Create the lock file atomically, or return false if one is already there.

### `scripts/gate-lock.mjs`: `const BREAKER_STALE_MS = 10_000;`

A breaker is held for one read and one unlink. One older than this was left
by a process that died holding it. Removing a stale breaker is a stat then
an rm, so this bound assumes no pause of 10 s between the two.

### `scripts/gate-lock.mjs`: `export const takeOver = (path, dead, between = () => {}) => {`

Remove a lock whose holder is dead. Only the process holding the breaker
(`<lock>.break`, created exclusively) may remove the lock, and it removes it
only while it still carries the dead holder's token. Nothing else ever
removes a lock but its own holder, so between that read and the unlink the
file cannot be replaced: a live lock that replaced the dead one is never
moved or deleted, whoever else is creating or taking over at the time.
`between` is a test seam, run between the read and the unlink. Returns
whether this call held the breaker; false means another taker holds it.

### `scripts/gate-lock.mjs`: `export const acquireGateLock = async ({`

Wait for the gate lock, then take it. Resolves to `{ release, waitedMs }`.

`onWait(holder)` is called once on entry when the lock is held and then every
`heartbeatMs`, with the current holder. A holder with this process's own pid
is not waited on: the orchestrator never nests two gates, so that would be a
deadlock, and running is the open direction.

### `scripts/gate-lock.mjs`: `let checkedToken = null;`

A holder's start time never changes, so each holder is read by `ps` once.

### `scripts/gate-lock.mjs`: `const retry = async (dead) => { if (!takeOver(path, dead)) await sleep(Math.min(pollMs, 50)); };`

A takeover blocked by another's breaker yields before retrying, or the
waiter spins (and runs `ps` every pass) until that breaker is freed.

### `scripts/gate-lock.mjs`: `if (!current) { await retry({}); continue; }`

Gone (released between our link and our read) or unreadable. `link`
only ever publishes a complete file, so unreadable means corrupt.

### `scripts/gate-lock.mjs`: `const onExit = () => release();`

A normal exit or an uncaught throw still releases. A SIGKILL cannot run
this; the next waiter's pid check covers that.

### `scripts/gate-lock.mjs`: `if (readGateHolder(path)?.token === token) {`

Only ever our own lock: a holder that was taken over (we were presumed
dead) must not delete its successor's file.

### `scripts/gate-lock.mjs`: `export const withGateLock = async ({`

Run `gate({ lockWaitS })` holding the machine-wide gate lock.

The gate's own time bounds are armed inside `gate`, so the wait is never
counted against them. The lock is released however `gate` ends, including a
throw and a per-command timeout kill. While waiting, `.afk/gate-wait.json`
names the holder for `afk status`.

### `scripts/gate-lock.mjs`: `export const QUIET_HOST_LOAD = 20;`

---------------------------------------------------------------------------
A quiet host before a baseline (#223)
---------------------------------------------------------------------------

The lock above stops two full gates overlapping; it cannot stop another
epic's lanes. harbour #545's relaunch baseline ran while atlas #1184's lane
vitest pushed the 1-minute load from 4.5 to 24, and went red on timeouts that
passed alone. So a baseline, and the one rerun an environment red earns,
waits for the load to fall under a threshold after it holds the lock.

### `scripts/gate-lock.mjs`: `export const QUIET_HOST_MAX_WAIT_MS = 30 * 60_000;`

A bound on the wait, not on the gate: past it the gate runs anyway.

### `scripts/gate-lock.mjs`: `export const quietHostLoad = (config, env = process.env) => {`

The 1-minute load a baseline waits under, or null for no wait.
`AFK_QUIET_HOST_LOAD` (a number, or `off`) wins over `quietHostLoad` in
`.afk-setup/config.yaml` (a number, or `false`); the default is 20. `afk
selftest` sets it `off`: the suite's own parallel files are the load.

### `scripts/gate-lock.mjs`: `export const waitForQuietHost = async ({`

Wait until the 1-minute load is under `threshold`. Resolves to the seconds
waited. Says so once on entry and every `heartbeatMs` while it waits.

Fail direction: OPEN. A host that never quiets runs the gate after
`maxWaitMs`, and a load that cannot be read counts as quiet: a slow gate is
the pre-#223 behaviour, a gate that never runs stops the epic.

### `scripts/gate-lock.mjs`: `export const gateWaitLine = (root, alive = pidAlive) => {`

The `afk status` line for a project waiting on another's gate, or null.

### `scripts/gate-lock.mjs`: `if (Date.now() - statSync(breaker).mtimeMs > BREAKER_STALE_MS) rmSync(breaker, { force: true });`

gone already

### `scripts/gate-lock.mjs`: `try { unlinkSync(path); } catch {`

already gone

### `scripts/gate-lock.mjs`: `` writeFileSync(waitPath, `${JSON.stringify({ pid: process.pid, kind, holder })}\n`); ``

the status line is a convenience; the wait itself goes on
