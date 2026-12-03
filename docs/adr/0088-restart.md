# Restart

Decisions behind scripts/restart.mjs: resuming a run after the runner stops. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/restart.mjs`: `import { spawn } from "node:child_process";`

Opt-in auto-restart after an orchestrator fatal (#146).

Four epics in #144 died on a mid-run throw and every one resumed cleanly the
moment someone typed `afk epic <n>` again. `autoRestart: N` in
`.afk-setup/config.yaml` types it for them, at most N times per launch.

A restart is a NEW PROCESS running the same argv, never a second `runAuto` in
this one: `runAuto` installs signal and exit handlers on every call, so a
second call would stack a second set and the first set's `process.exit(130)`
would still fire (#146, "Where it has to live").

The old process is the hazard, not the new one (#136). After a fatal it has
already released its lock, but it can stay alive ~15 minutes, held open by
the dashboard child and herdr output. So the two never overlap: `runAuto`
takes its signal handlers off on a fatal, the old process spawns its
successor and exits within `EXIT_GRACE_MS` (`exitAfterFatal`), and the
successor waits for the old pid to be gone before it does anything at all
(`awaitPredecessor`).

## `scripts/restart.mjs`: `export const ATTEMPT_ENV = "AFK_RESTART_ATTEMPT";`

Set on a restarted process, and only on it: the attempt number (1-based), the
pid it replaces, and the directory its `.afk/` lives in (the epic worktree
under `--worktree`). `takeRestartEnv` removes all three before anything else
runs, so no check, builder or hook the restarted run spawns inherits them.

## `scripts/restart.mjs`: `export const EXIT_GRACE_MS = 2_000;`

How long a process that died on a fatal has left before it exits.

## `scripts/restart.mjs`: `export const PREDECESSOR_WAIT_MS = 60_000;`

How long a restart waits for the process it replaces to exit.

## `scripts/restart.mjs`: `export const restartBudget = (config) => {`

`autoRestart` from config: absent is 0 (off). Anything that is not a
non-negative integer throws, so `afk epic` refuses before it creates
anything — a typo must not silently switch the guard off, or on.

## `scripts/restart.mjs`: `export const normalizeFatal = (message) =>`

A fatal's message with everything that differs between two runs of the same
failure taken out, so "the same wall" compares equal: absolute and `~/`
paths, UUIDs, hex of seven characters or more with a digit in it (a commit
sha, a sha256), and then every run of digits —
timestamps, pids, ports, durations, positions, attempt numbers, temp-file
suffixes, task ids. What is left is the wording, error codes and config keys.

Deliberately coarse. Two faults that differ only in a number (task 401 vs
task 402) compare EQUAL, which stops the chain one restart early; the other
way round, a volatile number the list missed would let a repeating wall burn
the whole budget. Stopping early costs a relaunch by hand, which is the
direction this guard fails in.

## `scripts/restart.mjs`: `export const restartDecision = ({ budget, attempt, fatal, previous }) => {`

Whether to restart after `fatal`, as `{ restart: true }` or
`{ restart: false, reason }`. `attempt` is how many restarts this launch has
already made; `previous` is the fatal that caused the last one.

## `scripts/restart.mjs`: `export const restartLines = (state) => {`

What `afk status` says about restarts. While a fatal is on record, the
count; once a restarted run has got past its baseline (the fatal is
cleared), when it happened — "restarted after fatal (1 of 2)" with no fatal
under it read as a run still dead.

## `scripts/restart.mjs`: `export const recordStop = (root, reason, { notifyFatal = false, state = null, restart = undefined } = {}) => {`

Record why the restart chain stopped: `state.restart.stopped`, a log line,
and, when `notifyFatal`, the `orchestrator_fatal` notification — for a stop
nothing else has announced (a restarted run that refused to start).
Never throws; returns whether the record reached state.

## `scripts/restart.mjs`: `current.restart = { ...((restart === undefined ? current.restart : restart) ?? {}), stopped: { at, reason } };`

`restart`, when given, replaces the record first: a restart that never
ran must not be counted as one.

## `scripts/restart.mjs`: `export const restartAfterFatal = ({ root, config, fatal, attempt = 0, env = process.env, spawnChild = spawn }) => {`

Called by `afk epic` when `runAuto` threw a scheduler fatal (`error.fatal`).
Decides, records the decision in `.afk/state.json`, and on a restart spawns
the same argv detached. Returns the successor, or null.

The successor's stdin is closed and its stdout and stderr go to
`.afk/restart-<k>.log`, never to this process's: this process is about to
exit, and a pipe or terminal whose reader goes with it would kill the
successor with EPIPE or EIO on its first write, before it could log a line.

Fail direction: closed. Anything that makes the restart unsafe to reason
about — the lock still present, state unreadable or unwritable (a full disk
fails here) — is logged and the run stays stopped. The fatal has already
notified; one run too few is a relaunch by hand, one too many is two
orchestrators on one checkout.

## `scripts/restart.mjs`: `const stop = !decision.restart`

`runAuto`'s `finally` releases the lock before the throw reaches here, so
a lock that is still present belongs to something else.

## `scripts/restart.mjs`: `let child = null;`

From here until this process exits, a human's SIGINT/SIGTERM/SIGHUP means
"stop", and the successor runs in its own process group where a terminal's
Ctrl-C cannot reach it. So the signal is passed on, and the stop recorded.
Armed before anything is written or spawned: `runAuto` took its own
handlers off on the fatal, and the restart line below is the cue a human
(or a test) acts on.

## `scripts/restart.mjs`: `const before = state.restart;`

What the record goes back to if the successor never runs.

## `scripts/restart.mjs`: `let output;`

Fresh per restart: `a` would append a later launch's restart to an
earlier one's under the same name. Archived with the epic (archive.mjs).

## `scripts/restart.mjs`: `if (!child.pid) {`

A spawn that fails asynchronously (ENOENT, EAGAIN) returns a child with no
pid and reports on `error` a tick later. There is no pid to log.

## `scripts/restart.mjs`: `export const exitAfterFatal = () => {`

After any scheduler fatal, restart or not: exit within `EXIT_GRACE_MS`.

`process.exit()` here breaks the rule in epic.mjs and auto.mjs
(`process.exitCode`, never `process.exit()`, so a pipe is not truncated),
deliberately. Without it the process lingers ~15 minutes after a fatal (#136),
held open by the dashboard child and herdr output. What the rule protects is
safe by now: `agent-auto.log` is written with `appendFileSync`, so it is
complete, and a successor's output goes to a file, not this process's pipe.
The timer is unref'd, so a process with nothing holding it exits sooner.

## `scripts/restart.mjs`: `export const takeRestartEnv = (env = process.env) => {`

The restart context this process was started with, or null for a start a
human typed — and the variables removed from `env`, so nothing this run
spawns inherits them. A check that runs the runner's own tests would
otherwise run them as "a restarted run".

## `scripts/restart.mjs`: `export const awaitPredecessor = async ({ pid, waitMs = PREDECESSOR_WAIT_MS }) => {`

On a restarted process, wait for the one it replaces to exit before doing
anything. Resolves null when it is gone, or a refusal message when it is
still alive after `waitMs`. Fail direction: closed — a successor that starts
beside a live predecessor can race it for state.json and the checkout.

