# ADR 0011: the advisory supervisor (auto.mjs)

This record covers how `scripts/auto.mjs` consults the advisory supervisor and keeps it off the critical path.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `const SUPERVISOR_WALL_MS = 240_000;`

The supervisor — advisory, off the critical path

scripts/supervisor.mjs judges six events. It OBSERVES; it does not own the
queue, and nothing below may let it. Three properties hold that line:

 1. **Never on the critical path.** `observe` captures its context
    synchronously — at the exact moment the event fires, after the
    lifecycle assignment it observes — and then returns. The judgment runs
    on a serialized chain that the scheduler loop never awaits, so no
    builder start, integration dequeue or `schedulerDone` test ever waits
    behind a model session. The chain is drained once, after the loop.
 2. **Bounded.** `runSupervisor` bounds its own agent at the supervisor
    role's 180s `timeoutMs` (SIGTERM, then SIGKILL 5s later). That bound
    depends on the child's stdio reaching EOF, which an orphaned
    grandchild can delay indefinitely, so `observe` puts an outer wall
    clock over the whole call. On expiry the observation is abandoned; the
    child is already condemned and nothing waits for it.
 3. **Never fatal.** The module is loaded lazily through a catch, every
    call is wrapped, and the chain swallows rejections. A supervisor that
    is absent, throws, hangs, or is unauthenticated costs the run exactly
    one log line and nothing else.

Proposed commands are PRINTED, never executed — see docs and the report.
Executing them would put gate release (`afk run`) and worktree destruction
(`afk reset`) under an LLM's discretion, which is the authority split this
whole design exists to keep.

### scripts/auto.mjs: `const supervisorMode =`

"off" fires nothing at all; "never" still produces the runner's own
deterministic reading and its notification, for free, with no session;
"auto" (the default) and "always" are `shouldConsult`'s own vocabulary.

### scripts/auto.mjs: `const runSnapshot = () => {`

A compact projection of run state, not the state file: `evidence` is
JSON-stringified whole into the prompt, and `taskVerification` blobs would
reproduce the oversized-prompt failure the evidence budget exists to avoid.

### scripts/auto.mjs: `const recordSalvage = (decision) => {`

The evidence behind a `salvage` recommendation, captured at the moment it
is made. The worktree of a FAILED lane is retained on purpose (see
`finishIntegration`: only `passed` calls `removeTaskWorktree`), and a
terminal failure is the only lane failure the supervisor observes, so the
retry path's `resetTaskWorktree` can never have wiped what is recorded
here. Reading it is a `git status` in a directory nobody would think to
look in; this is what makes it findable.

### scripts/auto.mjs: `try {`

Never fatal, and never silent: a lane whose status cannot be read is
still worth naming by path.

### scripts/auto.mjs: `paths = changedPaths(worktree).filter((file) => !isBookkeeping(file, config));`

`runs/` and the rest of `isBookkeeping` is the runner's own output, not
the lane's — the same filter `runBuilder` uses for `producedFiles`.
Listing it here would bury the two files a human came to look at.

### scripts/auto.mjs: `if (supervisorMode === "off") return supervisorChain;`

"off" is the only mode that fires nothing. The other three are
`shouldConsult`'s vocabulary and are handed straight through, so "never"
still yields the runner's own deterministic reading without a session.

### scripts/auto.mjs: `` if (!decision.reused) sayModelSwitch(`supervisor (${event})`, decision.modelCheck); ``

A cached decision is an earlier session's answer; its switch was logged then.

### scripts/auto.mjs: `for (const entry of commands) {`

Advisory only. These are printed for a human to run, never spawned.

### scripts/auto.mjs: `const record = supervisorRecord(decision, commands, {`

And onto the surface a human actually types. The log line above is the
only place two epics' correct diagnoses ever appeared, and neither human
saw one while it still mattered.

### scripts/auto.mjs: `runLifecycles: taskId ? null : runSnapshot()?.tasks ?? null,`

(#179) A run-wide note expires on any task's move (`supervisorAdvice`).

### scripts/auto.mjs: `state.supervisor = record;`

Two keys, deliberately. `state.supervisor` stays the LATEST record as
an object because `supervisorAdvice` (scripts/scheduler.mjs, via `afk
status`) reads it that way and shows one live diagnosis — turning it
into an array would silently break the one surface an operator types.
`state.supervisorLog` is the append-only history that fix exists for.

### scripts/auto.mjs: `const salvaged = decision.recommendation === "salvage" && recordSalvage(decision);`

A `salvage` verdict names work that exists only as uncommitted files in
a lane worktree. Record what and where, now, while the supervisor is
still holding the reason. Never commits, never integrates, never opens
a PR — the lane failed its gate and that judgment is a human's.

### scripts/auto.mjs: `try {`

Includes an unimportable module, a thrown entry point and a notifier
that blew up. None of them is the run's problem.

### scripts/auto.mjs: `} catch {`

Even the log line is optional.
