# ADR 0002: the baseline gate and when it may be skipped (auto.mjs)

This record covers the baseline check chain `scripts/auto.mjs` runs before the first lane and over the closeout fix commit, and the rules for skipping all or part of it.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `label = "baseline check",`

The same chain runs at two moments — before the first lane, and over the
closeout fix pass's commit — and a heartbeat saying "baseline" during the
second sends the reader to the wrong end of the run.

### scripts/auto.mjs: `skip = () => null,`

(#176 W3) A reason to skip `command`, or null to run it. Only the start's
baseline passes one; the closeout fix gate runs every check.

### scripts/auto.mjs: `const ran = [];`

Every command that ran, with its timing, for the gate event (#181).

### scripts/auto.mjs: `skipped.push({ command, skipped: true, code: null, reason });`

The lane skip's record shape: `code: null`, never 0 (`checkFailed`).

### scripts/auto.mjs: `export const isBaselineInertPath = (file) =>`

The paths the baseline skip treats as changing nothing a check reads (#176
W2): the runner's status commits, plus the paths its own closeout sweep
deletes (`ARTEFACT_PREFIXES`, `.agents/evidence/` among them). The sweep lands
after the fix gate went green, so without this it defeated the skip on every
relaunch after a close.

A separate predicate, NOT a wider `isStatusFlushPath`: that one also decides
whether a branch carries "no work" and may be deleted (`branchWorkAheadOf` in
wave.mjs) and whether evidence is stale (`markStaleEvidence` in verifier.mjs),
and an evidence-only branch is somebody's work.

### scripts/auto.mjs: `export const baselineRustSkipReason = (root, greenHead, head) => {`

Why a baseline at `head` may skip its Rust checks, or null to run them (#176
W3). Only when the diff from `greenHead` — the head the same command list last
went green at — names no Rust-relevant path (`baselineRustRelevant`). Fails
toward running: no green head, a diff git could not produce, or an empty one.

### scripts/auto.mjs: `const scriptsAfter = scriptsAt(head) ?? (changed.includes("package.json") ? null : {});`

`package.json` absent at both ends is a project with no scripts to name.

### scripts/auto.mjs: `export const onlyIntegratedMergesSince = (root, recorded, head, merges, inert = isBaselineInertPath, exec = run) => {`

The task ids whose integration merges are all that lie between `recorded`
and `head` besides `inert`-only commits, or null when anything else does
(#223). `merges` maps a passed task's `integratedHead` to its id. Walks the
first-parent line, so a task branch's own commits ride in under its merge.
Fails closed, toward running the baseline: no sha, `recorded` not on
`head`'s first-parent line, a git call that failed, a merge no passed task
recorded, or no merge at all (that case is `onlyStatusFlushSince`'s).

### scripts/auto.mjs: `export const closeoutFixerSkips = (dag, state) => [`

The files the epic's branch changed since it left `epicBase`, repo-relative,
or null when git cannot say (#223). Read for a red baseline only, so a
timeout in the epic's own test stays a code red. Tries the local base, then
`origin/<base>`.

The tasks whose criteria the closeout fix pass never queues: lanes that did
not land (#145), and every `gate: after` task (#78), whose criteria are the
human's checklist, even in a review saved before they were left out of it.

### scripts/auto.mjs: `export { onlyStatusFlushSince };`

`onlyStatusFlushSince` moved to scripts/lib.mjs (#188) so the merge guardrails
share the review-at-head test with `--accept`; re-exported for its callers.

### scripts/auto.mjs: `export const sameGreenBaseline = (record, { headSha: sha, commands }, isCurrent = (a, b) => a === b) =>`

May this start skip the baseline? Only when the last green baseline ran at
this head — or at a commit the head differs from only by the runner's status
commits (`isCurrent`, `onlyStatusFlushSince` in `runAuto`) — with this same
command list, in order. Anything else runs it: no record (a cold start), no
sha (not a git checkout), a real commit since, or a changed check list. Fails
toward running the checks, which costs minutes; skipping wrongly would start
lanes on a base nobody verified (#145).

### scripts/auto.mjs: `const baselineKey = { headSha: headSha(root), commands: baselineChecks };`

The gate runs on every start, cold ones included — an unverified baseline is
exactly the case it exists to catch. A plan whose first task bootstraps the
toolchain opts out explicitly with `"baselineChecks": []`.

The one exception is a start at the exact commit, with the exact commands,
that already went green: epic #760 paid ~28 of 160 minutes for three
baselines, the last two over the same head. The tree was refused above if
it was dirty, so the head names what the checks would read.

### scripts/auto.mjs: `const fixGate = readCloseoutGate(root, normalizeId(dag.epic?.id ?? null));`

Two records can say this command list went green at a head: the last
baseline's, and a passed closeout fix gate's (#176 W2), which runs the same
list over the fixer's commit. The gate's is read from `gate.json`, the one
record its own head-keyed reuse already reads, never copied into state.
Either may be followed by the runner's own commits: status flushes, and the
closeout's artefact sweep (`isBaselineInertPath`).

### scripts/auto.mjs: `.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));`

Newest first: the Rust skip below diffs from the latest green.

### scripts/auto.mjs: `const integratedMerges = new Map(Object.entries(state.tasks ?? {})`

(#223) Or by integrated task merges: each passed its own integration gate
on the merged tree, so a relaunch after them need not re-gate the whole of
it. The merge commit is the one `integratedHead` recorded, nothing else.

### scripts/auto.mjs: `const rustSkip = baselineSkipped ? null : baselineRustSkipReason(root, greens[0]?.headSha, baselineKey.headSha);`

(#176 W3) Rust checks are skipped when nothing Rust-relevant changed since
the latest green for this same list. Computed once, only for a baseline that
runs; no green record means every check runs.

### scripts/auto.mjs: `const runBaselineGate = baselineGate ?? (() => withGateLock(`

(#178) One full gate at a time on the machine. The lock is taken outside
`recordGate`, so the event's load reading and the per-command time bounds
both start once the gate actually runs, not while it waits.

### scripts/auto.mjs: `async ({ lockWaitS }) => {`

(#223) Then a quiet host, the same for a first launch, a relaunch and the
environment rerun below: the lock cannot hold back another epic's lanes.

### scripts/auto.mjs: `if (!baselineFailure.ok) {`

(#179) A red the deterministic reading pins on the environment — a held
port, a service not up yet — reruns the whole gate once, through the gate
lock like any gate, instead of halting for a human who would rerun it and
see it pass. Anything else halts below exactly as before. The rerun changes
nothing in the tree, and its green counts only for the head that went red.

### scripts/auto.mjs: `` const { failures, tail } = baselineExcerpt(`${baseline.stdout ?? ""}${baseline.stderr ?? ""}`); ``

Why it failed, not just that it did. This gate halts the whole run
before a single lane starts, and a bare "baseline check failed" sends
the operator to re-run it by hand — where it often passes, because the
orchestrator that was loading the machine has just exited.

### scripts/auto.mjs: `say(baseline.timedOut`

A killed check's tail is whatever it printed last, which is not the cause.
