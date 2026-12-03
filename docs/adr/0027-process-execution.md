# Running commands: shells, process groups, timeouts and output drain

Why `run` and `runAsync` in `scripts/lib.mjs` spawn, kill, reap and drain the way they do.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/lib.mjs`: `export const run = (command, options = {}) => {`

Non-login shell on purpose: macOS `path_helper` (sourced by /etc/profile for
login shells) rewrites PATH and can put a system Node ahead of the nvm Node
this process runs on, which breaks toolchains pinned to the project's Node.

A spawn that fails outright (EAGAIN under process pressure, ENOMEM, a
missing cwd) returns `stdout: null` with `error` set, and every caller that
reads `.stdout.trim()` then threw a TypeError that killed the scheduler
(#136, epic #841: `ledgerDirty`). Fail direction: soft. The result reads as a
failed command — empty output, non-zero status, the spawn error in `stderr`
so a caller that logs stderr logs the cause — never as a crash.

### `scripts/lib.mjs`: `const DRAIN_MS = 2_000;`

How QUIET the pipes must go before a finished command's result is handed back
regardless. A quiet period, not a deadline: every chunk pushes it out again.
Fail direction: a clipped tail is worse than nothing only in a bug report,
while a call that never returns is the six-hour stall itself — so the total
wait is capped by DRAIN_CEILING_MS below and then we resolve. This window only
ever ELAPSES when something still holds the write end of the pipe; an ordinary
command's `close` arrives in the same breath as its `exit` and clears it, so
nothing pays for it on the normal path.

### `scripts/lib.mjs`: `const DRAIN_CEILING_MS = 10_000;`

The hard cap the quiet period is measured against, so a grandchild writing
without pause cannot hold the call open forever — which is the stall DRAIN_MS
exists to bound, reintroduced by the re-arming.

### `scripts/lib.mjs`: `export const KILL_ESCALATION_MS = 5_000;`

How long a timed-out command gets to honour SIGTERM before the group is
SIGKILLed. Exported so the guard's own test can wait past it rather than
hard-coding a second copy of the number.

### `scripts/lib.mjs`: `const startedAt = Date.now();`

When and under what load the command started, carried on the result for
the gate events scripts/measure.mjs records (#181). Additive: no reader
of a result depends on these.

### `scripts/lib.mjs`: `detached: true,`

Its own process group, so a timeout can kill what the command FORKED
rather than only the `sh` that forked it. Every real check is a fork —
a pipeline, a background job, `npm test` — and so is the agent CLI,
which starts per-lane MCP servers. Signalling the `sh` pid alone left
all of them running.

### `scripts/lib.mjs`: `let rearmDrain = null;`

Set by the `exit` handler below, and null until then: while the drain
window is open, every chunk that arrives pushes it back out.

### `scripts/lib.mjs`: `const killGroup = (signal) => {`

The group may already be gone — the `sh` exited between the timer firing
and here, or the SIGKILL escalation lands after the SIGTERM worked. Fail
direction: swallow the ESRCH. A stray signal error is a nuisance; an
unhandled rejection out of a reaper takes the whole runner down.

Swallowing is NOT a licence to signal late. Once the child has exited and
Node has reaped it, the kernel is free to hand that pid to somebody else,
and `process.kill(-pid)` would then land on a stranger's process group —
it is not the harmless no-op `child.kill()` is after a reap. Every caller
of this must know the child is still running; see the escalation below.

### `scripts/lib.mjs`: `try {`

Belt and braces for a caller that overrode `detached` through `...rest`:
the group id would not exist and the line above would be a no-op.

### `scripts/lib.mjs`: `const groupAlive = () => {`

Is anything still IN the child's process group? The only honest question
once the leader has been reaped, and it is also what makes the escalation
below safe: a pid cannot be reissued while a process group of that id
still exists, so an answer of "yes" is an answer of "and it is ours".
ESRCH means the group is empty and the pid is free — never signal it.

### `scripts/lib.mjs`: `escalation = setTimeout(() => {`

PID REUSE is why this asks before it signals. On the ordinary
path SIGTERM works, `exit` fires and Node reaps the child — and
this used to fire five seconds later at a pid the kernel had
already reissued, hitting whatever group holds it now. Every lane
this runner spawns is `detached`, so that is most likely a healthy
sibling lane's.

Gating on `exited` alone closed that window and opened another:
the fork case this escalation was WRITTEN for is a leader `sh`
that dies at SIGTERM while the grandchildren it forked trap the
signal and carry on — so `exit` always fired first and the SIGKILL
never once landed on the processes still burning the machine.
`groupAlive` keeps both: an empty group is a freed pid and is left
alone, a live one cannot have been reissued and is still ours.

FAIL DIRECTION: signal only what the kernel confirms is there.
SIGKILLing a group that is no longer ours, silently, from a
reaper, is worse than a survivor that `lsof` and teardown.mjs can
still find — so anything short of a positive answer does nothing.

### `scripts/lib.mjs`: `escalation.unref();`

Unref'd, and deliberately NOT cleared by `exit` or by `finish`:
the case it exists for is precisely the one where the child has
exited and the promise has settled while the group lives on.

### `scripts/lib.mjs`: `child.stdout?.destroy();`

Stop reading. A grandchild we could not kill still holds the write end,
and a live pipe keeps the runner's event loop alive long after the
result was handed back — the orchestrator would refuse to exit at the
end of a run over a `sleep` nobody owns any more.

### `scripts/lib.mjs`: `child.on("exit", (status, signal) => {`

`exit`, not `close`. `close` waits for the stdio pipes to shut as well,
and a grandchild that inherited them holds them open forever: the timer
fired, the `sh` died, and the caller went on awaiting — the timeout could
not unblock a lane for exactly the checks it exists for.

### `scripts/lib.mjs`: `exited = true;`

Set BEFORE the drain window, because Node reaps the child here and the
pid stops being ours from this moment, not from `finish`.

### `scripts/lib.mjs`: `const ceiling = Date.now() + DRAIN_CEILING_MS;`

A BARE TIMER HERE LOST THE WHOLE OUTPUT, not a tail of it. It competes
with libuv's poll phase, and timers run FIRST in each turn of the loop:
a synchronous block longer than DRAIN_MS between this event and the next
poll — routine, since concurrent lanes run `spawnSync` git constantly —
means the timer expires before a single byte has been read, and `finish`
destroys pipes holding everything the command wrote. A reviewer's probe
lost all 23,893 bytes a grandchild produced, and `renderPriorAttempts`
then reports "It produced no output" — corrupting exactly the evidence
#70 exists to improve. The old `close`-based resolve could not do this.

So: hop through `setImmediate`, which runs in the check phase, straight
AFTER poll — anything the kernel already had for us has been read and
delivered by the time `finish` tears the streams down. And re-arm on
every chunk, so output arriving in bursts is collected rather than cut
at the first window, bounded by DRAIN_CEILING_MS.
