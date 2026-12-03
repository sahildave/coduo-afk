# ADR 0006: runAuto options and test seams (auto.mjs)

This record covers the options `runAuto` in `scripts/auto.mjs` takes, including its test seams and the notification policy wired through them.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `claimedPaths = [],`

The paths this epic's tickets name, from `epicModifiedPaths` at validate
time. Written to state so a concurrently-starting epic can find them — see
`liveEpics` in scripts/worktree.mjs. Never read by this run.

### scripts/auto.mjs: `acceptForce = false,`

`--force` beside `--accept`: accept without a closeout review at the
branch head. Typed by a person, like `accept` itself.

### scripts/auto.mjs: `acceptDelegated = false,`

`--delegated` beside `--accept` (#188): the delegate's acceptance, taken
only for a gate delegated at launch and only when every merge guardrail
passes. Refused with `--force`: no flag skips a guardrail on this path.

### scripts/auto.mjs: `delegations = [],`

`--delegate=<id> --delegate-condition=…` from the launch, as
`[{ id, condition, evidence }]`, and `--waive-user-facing=<reason>`.
Persisted additively into state, like `customInstructions`.

### scripts/auto.mjs: `mergeGuards = null,`

Test seam: the guardrail evaluator. Null means scripts/merge-guards.mjs's.

### scripts/auto.mjs: `autoRestarted = false,`

True on a process `afk epic` re-launched after a fatal (#146,
scripts/restart.mjs). Only decides whether this run keeps the restart
record it inherits; the restart itself is decided outside `runAuto`.

### scripts/auto.mjs: `forecast = null,`

The stop forecast `afk epic` built with the epic's `stops:` answers, which
the DAG does not carry. Only the launch row reads it.

### scripts/auto.mjs: `redoClose = false,`

`afk close --redo` (#213): re-run the closeout verifier and the fix pass
with its gate at the head of an already-closed epic, keeping the earlier
records in `close.redos`. Refused by `redoCloseRefusal`.

### scripts/auto.mjs: `gateHolder = undefined,`

Test seam for `redoCloseRefusal`: the gate-lock holder. Undefined reads it.

### scripts/auto.mjs: `fixAgent = null,`

The fix pass's agent, injected for the same reason `verify` is: a self-test
that closes an epic must be able to produce the fixer's COMMIT — the thing
the gate below it is about — without an agent call. Null means the real one.

### scripts/auto.mjs: `dagPath = null,`

The path the DAG was read from, when there was one. Only the supervisor's
`run` action needs it (`afk run --task=… --dag=…`); `afk epic` hands the
DAG over in memory and passes nothing, which correctly makes that one
proposal unrenderable rather than wrong.

### scripts/auto.mjs: `freeDisk = freeDiskBytes,`

Test seams for #144: the free-space probe the disk preflight reads, and the
builder and integrator, so a test can make either throw ENOSPC the way a
full disk does mid-record-write without filling a disk.

### scripts/auto.mjs: `hostLoad = undefined,`

Test seams for #223: the 1-minute load a baseline waits under the
threshold for, and how often it reads it. Undefined means the real ones.

### scripts/auto.mjs: `herdrStatus = null,`

Test seam for #180: `herdr status server`, which a test cannot stand up.
Null means the real one (see `hostProbes`).

### scripts/auto.mjs: `infisicalProbe = null,`

Test seam for #210: the Infisical session probe. Null means the real one
(`probeInfisicalSession`), which runs only when a check calls `infisical run`.

### scripts/auto.mjs: `baselineGate = null,`

Test seam for #279: replaces the whole baseline gate, so a test can make it
throw. Null means the real one (`runBaselineGate`).

### scripts/auto.mjs: `preflightProbeOverrides = {},`

Test seam (#210): replaces the real infisical / agent-device probes.

### scripts/auto.mjs: `quotaProbe = () => checkCodexQuota(),`

Test seam (#292): the Codex quota read a Codex-routed dispatch waits on.

### scripts/auto.mjs: `jevKey = process.env.TYPESAFE_API_KEY,`

Test seams (#294): the tier router's key and transport, and the
two-provider quota read a `routine` lane chooses its provider from.

### scripts/auto.mjs: `supervisor = null,`

Test seams for the advisory supervisor. `supervisor` is the module (a
loader, so a missing or broken module is a null, not a crash) and `notify`
is the EXISTING desktop notifier, adapted to (title, message). Neither is
ever on the scheduler's critical path — see `observe` below.

### scripts/auto.mjs: `notify = (title, message, event = null, taskId = null) => notifyDesktop({`

The supervisor only asks to be heard when it set `wake`, so anything
reaching here is by definition worth a sound. `epic_ended` is the one that
is good news rather than a problem.

### scripts/auto.mjs: `` group: taskId ? `afk-lane-${taskId}` : event === "orchestrator_fatal" ? "afk-orchestrator-fatal" : "afk-supervisor", ``

The TICKET's group when the opinion is about a ticket, which is the same
group the lane's own banner used. A blocked lane says so, and 40s later
the supervisor finishes judging that same lane and wants to say it too —
both correct, both about #207, and the second one interrupts a human who
is already looking. One group makes them one event, and the repeat window
in lib.mjs drops the follow-up.

A fatal is never "the same thing" as a supervisor opinion: sharing its
group let a `gate_reached` banner from minutes earlier dedupe the one
notification that says the run is dead (#144).

### scripts/auto.mjs: `kind: event ?? "supervisor",`

The supervisor's own event name IS the policy key, so a supervisor
opinion about a blocked lane and the lane's own banner are one filter
decision. `wake` only says the supervisor wants to be heard; NOTIFY_ONLY
in lib.mjs decides whether that reaches the desktop.

### scripts/auto.mjs: `{ const refusal = herdrRefusal({ runtime, config });`

--runtime=herdr runs builders as interactive agents in herdr panes. Resolved
once here and carried on the IN-MEMORY config. Nothing writes .afk-setup/config.yaml
back, so a per-run flag still cannot be persisted into the committed file —
which is the property the old `process.env.AFK_RUNTIME` channel existed for.

It must NOT be process.env: the runner spawns the project's own checks as
child processes, and an exported variable reaches every one of them. This
repo's baseline check is its own selftest, whose happy-path test calls
runBuilder — under an inherited AFK_RUNTIME=herdr it took the herdr path and
failed, so `afk epic --runtime=herdr` could never get past its own baseline.
docs/findings.md 3.4 carried that as an unreproducible flake; it was this,
and it was deterministic all along.
The backstop for `afk auto` invoked directly. `cliEpic` refuses this before
the plan review, which is the moment that matters; this one catches the
operator who skipped that command, and it still lands before any lane is
dispatched.
