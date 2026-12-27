# 0003: Preflight probes and the baseline

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/auto.mjs`: `label = "baseline check",`

The same chain runs at two moments — before the first lane, and over the
closeout fix pass's commit — and a heartbeat saying "baseline" during the
second sends the reader to the wrong end of the run.

### `scripts/auto.mjs`: `skip = () => null,`

(#176 W3) A reason to skip `command`, or null to run it. Only the start's
baseline passes one; the closeout fix gate runs every check.

### `scripts/auto.mjs`: `const ran = [];`

Every command that ran, with its timing, for the gate event (#181).

### `scripts/auto.mjs`: `skipped.push({ command, skipped: true, code: null, reason });`

The lane skip's record shape: `code: null`, never 0 (`checkFailed`).

### `scripts/sweep.mjs`: `export const isBaselineInertPath = (file) =>`

The paths the baseline skip treats as changing nothing a check reads (#176
W2): the runner's status commits, plus the paths its own closeout sweep
deletes (`ARTEFACT_PREFIXES`, `.agents/evidence/` among them). The sweep lands
after the fix gate went green, so without this it defeated the skip on every
relaunch after a close.

A separate predicate, NOT a wider `isStatusFlushPath`: that one also decides
whether a branch carries "no work" and may be deleted (`branchWorkAheadOf` in
wave.mjs) and whether evidence is stale (`markStaleEvidence` in verifier.mjs),
and an evidence-only branch is somebody's work.

### `scripts/auto.mjs`: `export const baselineRustSkipReason = (root, greenHead, head) => {`

Why a baseline at `head` may skip its Rust checks, or null to run them (#176
W3). Only when the diff from `greenHead` — the head the same command list last
went green at — names no Rust-relevant path (`baselineRustRelevant`). Fails
toward running: no green head, a diff git could not produce, or an empty one.

### `scripts/auto.mjs`: `const scriptsAfter = scriptsAt(head) ?? (changed.includes("package.json") ? null : {});`

`package.json` absent at both ends is a project with no scripts to name.

### `scripts/auto.mjs`: `export const onlyIntegratedMergesSince = (root, recorded, head, merges, inert = isBaselineInertPath, exec = run) => {`

The task ids whose integration merges are all that lie between `recorded`
and `head` besides `inert`-only commits, or null when anything else does
(#223). `merges` maps a passed task's `integratedHead` to its id. Walks the
first-parent line, so a task branch's own commits ride in under its merge.
Fails closed, toward running the baseline: no sha, `recorded` not on
`head`'s first-parent line, a git call that failed, a merge no passed task
recorded, or no merge at all (that case is `onlyStatusFlushSince`'s).

### `scripts/auto.mjs`: `export const closeoutFixerSkips = (dag, state) => [`

The files the epic's branch changed since it left `epicBase`, repo-relative,
or null when git cannot say (#223). Read for a red baseline only, so a
timeout in the epic's own test stays a code red. Tries the local base, then
`origin/<base>`.

The tasks whose criteria the closeout fix pass never queues: lanes that did
not land (#145), and every `gate: after` task (#78), whose criteria are the
human's checklist, even in a review saved before they were left out of it.

### `scripts/auto.mjs`: `export { onlyStatusFlushSince, sameGreenBaseline };`

`onlyStatusFlushSince` moved to scripts/lib.mjs (#188) so the merge guardrails
share the review-at-head test with `--accept`; `sameGreenBaseline` followed (#150)
so the closeout fix gate shares the baseline's rule. Both are re-exported for
their callers.

### `scripts/lib.mjs`: `export const sameGreenBaseline = (record, { headSha: sha, commands, toolchain }, isCurrent = (a, b) => a === b) =>`

May this start skip the baseline? Only when the last green baseline ran at
this head — or at a commit the head differs from only by the runner's status
commits (`isCurrent`, `onlyStatusFlushSince` in `runAuto`) — with this same
command list, in order, and the same toolchain. Anything else runs it: no
record (a cold start), no sha (not a git checkout), a real commit since, a
changed check list, or a tool version that changed or could not be read. Fails
toward running the checks, which costs minutes; skipping wrongly would start
lanes on a base nobody verified (#145).

### `scripts/auto.mjs`: `const baselineKey = { headSha: headSha(root), commands: baselineChecks, toolchain };`

The gate runs on every start, cold ones included — an unverified baseline is
exactly the case it exists to catch. A plan whose first task bootstraps the
toolchain opts out explicitly with `"baselineChecks": []`.

The one exception is a start at the exact commit, with the exact commands,
that already went green: epic #760 paid ~28 of 160 minutes for three
baselines, the last two over the same head. The tree was refused above if
it was dirty, so the head names what the checks would read.

The toolchain is in the key because an Xcode 27.0 → 27.1 upgrade skipped the
baseline as unchanged, changed 55 snapshot renders, and first showed as builder
failures 40 minutes later (#75, from #45).

### `scripts/toolchain.mjs`: `export const toolchainVersions = ({ cwd, exec = run }) => {`

The versions the checks themselves would get: the same shell, `PATH` and
directory, never `process.version`. A tool that is not installed is left out. A
probe that hangs makes the whole answer null, which matches nothing and records
nothing: a needless baseline costs minutes, a wrong skip starts lanes on a broken
base. Read before the checks run, so an upgrade during a gate is not credited to it.

### `scripts/epic.mjs`: `export const withCommittedBaselineTimeout = ({ config, runRoot, branch, say = console.log }) => {`

The config is read before the epic branch is checked out, and under `--worktree`
from a checkout that never leaves `main`. So an owner who raised the timeout on the
epic branch saw the relaunch die at the old 600 s (#153). Only this key is taken
from the branch: the rest of the config has already been validated, reviewed and
used to build the worktree. A branch config that cannot be read keeps the
checkout's value and says so; the wrong bound costs one launch, a refusal would too.

### `scripts/auto.mjs`: `const fixGate = readCloseoutGate(root, normalizeId(dag.epic?.id ?? null));`

Two records can say this command list went green at a head: the last
baseline's, and a passed closeout fix gate's (#176 W2), which runs the same
list over the fixer's commit. The gate's is read from `gate.json`, the one
record its own head-keyed reuse already reads, never copied into state.
Either may be followed by the runner's own commits: status flushes, and the
closeout's artefact sweep (`isBaselineInertPath`).

### `scripts/auto.mjs`: `.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));`

Newest first: the Rust skip below diffs from the latest green.

### `scripts/auto.mjs`: `const integratedMerges = new Map(Object.entries(state.tasks ?? {})`

(#223) Or by integrated task merges: each passed its own integration gate
on the merged tree, so a relaunch after them need not re-gate the whole of
it. The merge commit is the one `integratedHead` recorded, nothing else.

### `scripts/auto.mjs`: `const rustSkip = baselineSkipped ? null : baselineRustSkipReason(root, greens[0]?.headSha, baselineKey.headSha);`

(#176 W3) Rust checks are skipped when nothing Rust-relevant changed since
the latest green for this same list. Computed once, only for a baseline that
runs; no green record means every check runs.

### `scripts/auto.mjs`: `const runBaselineGate = baselineGate ?? (() => withGateLock(`

(#178) One full gate at a time on the machine. The lock is taken outside
`recordGate`, so the event's load reading and the per-command time bounds
both start once the gate actually runs, not while it waits.

### `scripts/auto.mjs`: `async ({ lockWaitS }) => {`

(#223) Then a quiet host, the same for a first launch, a relaunch and the
environment rerun below: the lock cannot hold back another epic's lanes.

### `scripts/auto.mjs`: `if (!baselineFailure.ok) {`

(#179) A red the deterministic reading pins on the environment — a held
port, a service not up yet — reruns the whole gate once, through the gate
lock like any gate, instead of halting for a human who would rerun it and
see it pass. Every red check must read that way (#75): with one real red among
them the rerun cannot go green. Anything else halts below exactly as before. The rerun changes
nothing in the tree, and its green counts only for the head that went red.

### `scripts/baseline-report.mjs`: `export const renderRedBaseline = ({ gate, headSha, timeoutMs }) => {`

One message for the whole gate, every red check's line first: shareling #684 took
five launches to show four red checks, one per launch (#75). The sha ties the red to
a tree.

Why it failed, not just that it did. This gate halts the whole run
before a single lane starts, and a bare "baseline check failed" sends
the operator to re-run it by hand — where it often passes, because the
orchestrator that was loading the machine has just exited.

### `scripts/baseline-report.mjs`: `` if (result?.timedOut) return `AUTO: baseline check ${exitWords(result, timeoutMs)} (baselineTimeoutMs): ${command}`; ``

A killed check's tail is whatever it printed last, which is not the cause.

### `scripts/auto.mjs`: `export const AUTH_COMMANDS = {`

Run a task DAG to completion.

`config` is `.afk-setup/config.yaml` (how this stack is verified); `dag` is the spec,
held in memory for the lifetime of this call and never written to disk. The
lifecycle of every task lives in `.afk/state.json` and nowhere else.

Returns the process exit code: 0 when the scheduler drained normally, 1 when
it refused to start or halted on a shared cause. An epic that closes
`incomplete` or `completed_with_findings` still exits 0: the exit code says
whether the RUNNER failed, and findings are content, not a runner fault.

`accept` is the human's release of `gate: after` tasks — a list of ids, from
the CLI and from nowhere else. `verify` and `commentOnEpic` are the two impure
seams of the closeout, injected so the self-tests can close an epic without a
live login or a GitHub round-trip (the same seam style as `interactive`).

How an operator of each backend logs in, and what the runner calls the thing
they log into. One record, because three places used to hardcode `claude`:
preflight, the mid-run refresh offer, and the two breaker messages that tell
a human why the run stopped. Under `afk-codex` all three named a CLI the
operator had not run, which is the failure this ticket exists for — a
refusal that names the wrong remedy is worse than one that names none.

### `scripts/auto.mjs`: `codex: { cli: "codex", login: "codex login", logout: ["logout"], loginArgs: ["login"] },`

`codex login` and `codex logout` are top-level subcommands, not `auth`
verbs — `codex auth login` is not a command and would exit 2.

### `scripts/auto.mjs`: `export const authProbeAgent = (agent) => {`

The agent record for the preflight auth probe ("Reply with the single word:
OK"). It proves a login, nothing else, so on Claude it runs on the smallest
model with no skills and no MCP servers: on the project's own model it loaded
a full lane context and cost ~60k input tokens per run start. Codex is
returned untouched — its probe has no skill listing to shed.

Starts on `haiku`; `authProbeAgents` adds the lanes' own model as a retry.

### `scripts/auto.mjs`: `export const authProbeAgents = (agent) => {`

The probes to try, in order: haiku, then the lanes' configured model with the
same slim context. Haiku alone could refuse a valid run whose org allowlist
excludes haiku, and tell the operator to log in — the wrong remedy. So a
failed haiku probe falls back to the model the lanes will actually use, and
the run proceeds if either answers. The gap left open (haiku answers, the
lane model would not) fails at the first builder in seconds, which the infra
breaker (`looksLikeInfra`) already reports as the environment, not the
tickets; closing it would mean probing the lane model on every start.

### `scripts/auto.mjs`: `const AUTH_ERROR = /\b(?:401|unauthori[sz]ed|not (?:logged|signed) in|log ?in|authenticat\w*|invalid api key|oauth|token (?:has )?expired|credentials?)\b/i;`

What a CLI prints when the login itself is the problem.

### `scripts/auto.mjs`: `export const authProbeBlocker = (results) => {`

The preflight blocker for a set of failed probes, or null if one passed.
"not authenticated" (whose remedy is the login command) only when a probe's
output says so; any other failure is reported as itself, pointing at the
probe stream, so a model or network fault never sends anyone to log in.

### `scripts/auto.mjs`: `export const preflightLine = (blocker, backend = resolveBackend()) =>`

One preflight blocker, as the operator reads it.

Split out of `runAuto` so the remedy is checkable without standing up a run:
the whole failure this exists for is `afk-codex` telling an operator to run
`claude auth login`, and a string built inline in a 900-line function is a
string nothing asserts on.

### `scripts/auto.mjs`: `export const runAuthProbe = ({ root, afkDir, config }) => {`

The preflight auth probe: true, or the blocker text. Module-level so
`runAuto` and `afk preflight` run the same probe. Writes its prompt and
streams under `<afkDir>/preflight/`.

### `scripts/auto.mjs`: `const result = run(command, { cwd: root, timeout: AUTH_PROBE_TIMEOUT_MS });`

A live login answers a trivial prompt in seconds; an expired one exits
non-zero almost immediately. Bound the wait so a hang cannot stall startup.

### `scripts/auto.mjs`: `try { stream = readFileSync(streamPath, "utf8").split("\n").filter((line) => !line.includes('"type":"system"')).join("\n"); } catch {}`

The init event lists tools and plugins whose names could match the
login pattern; only what came after it can describe the failure.

### `scripts/auto.mjs`: `export const PROBE_TIMEOUT_MS = 60_000;`

A project probe that hangs (a container runtime waiting on a socket) must
not stall startup forever; a minute is far past any healthy probe.

### `scripts/auto.mjs`: `export const lsofPortHolders = (port) => {`

The listeners on a TCP port, by `lsof`: `[{ pid, command }]`, or a string
when lsof could not answer. lsof exits 1 with no output for a free port;
anything else unparseable is reported, never read as free (fail closed —
see `portBlockers` in scheduler.mjs).

### `scripts/auto.mjs`: `export const hostProbes = ({ root, herdrStatus = null, portHolders = lsofPortHolders }) => ({`

The real seams for the host half of `preflightBlockers`. `herdrStatus` is
injectable because `herdr status server` exits 0 even when the server is
down — the blocker reads its `status:` line, not its exit code.

### `scripts/auto.mjs`: `ghAuthProbe: GITHUB_ORIGIN.test(run("git remote get-url origin", { cwd: root }).stdout ?? "")`

Only a checkout with a GitHub origin talks to GitHub through gh. The probe reads the repo over
REST, which is what the run needs. `gh auth status` exits 1 in a cloud session where `gh api`
works, and exits 0 for a login that cannot see this repo.

### `scripts/auto.mjs`: `export const readPackageJson = (root) => {`

The base checkout's package.json, or null when it has none or it is not JSON.

### `scripts/auto.mjs`: `export const macAutomationSession = ({ root, exec = run, stepMs = 30_000 } = {}) => {`

A short macOS agent-device session (#210): open TextEdit, take one
interactive snapshot, close. Each step carries a node-side timeout (macOS
has no `timeout` binary), so an unanswered permission prompt fails rather
than hangs. Pass = the snapshot printed at least one `@e` ref.

### `scripts/auto.mjs`: `launched = step("pgrep -x TextEdit").status !== 0;`

Quit TextEdit afterwards only if the probe launched it: The owner's own
windows are not ours to close.

### `scripts/auto.mjs`: `export const herdrRefusal = ({ backend = resolveBackend(), runtime, config = {} } = {}) => {`

Codex plus `runtime: herdr` is refused, and it is refused EARLY.

The herdr runtime drives an INTERACTIVE agent in a pane: it types a pointer
prompt, watches the scrollback for a phase walk, and reads the lane's report
out of the pane. `codex exec --json` is a non-interactive pipe with none of
that — it has no pane to type into and no scrollback to read — so a lane
dispatched this way produces no report at all, minutes later, with nothing
anywhere saying why. `/Users/dev/code/projects/afk-codex` commit
ca06f8d is the run that established this.

Returns the refusal string, or null when the combination is fine. A caller
that gets a string must print it and exit non-zero BEFORE it spends a model
call — that is the whole value of the check.

### `scripts/auto.mjs`: `export const recordIntegratorModelCheck = (taskRuntime, check) => {`

Keep the integrator's model check on the task only while its LATEST attempt
switched, so the PR body (`renderModelSwitches`) names it. Every attempt
replaces the record: a clean or fast-forward retry clears an earlier switch,
because the merge that landed is the one the body describes.

### `scripts/auto.mjs`: `export const gateLostInfisicalSession = (verification) =>`

Whether a lane or integration gate went red on Infisical's "No valid login
session found" (#210). Read from every check's output, first runs included.

### `scripts/auto.mjs`: `export const redoCloseRefusal = ({ root, state, gateHolder = readGateHolder(), alive = processAlive }) => {`

Why `afk close --redo` must not run now, or null when it may (#213).

FAIL DIRECTION: CLOSED. A redo rewrites `close.verifier` and the fixer
report, which `afk merge` judges; one that raced a live lane or gate would
record a review of a head that is still moving. Refusing costs a relaunch.

@returns {string|null}

### `scripts/baseline.test.mjs`: `import * as auto from "./auto.mjs";`

Namespaces, so a missing export fails its own test rather than the file.

### `scripts/baseline.test.mjs`: `process.setMaxListeners(60);`

---------------------------------------------------------------------------
#145: a restart over the same head and the same commands skips the baseline.
Epic #760 paid for three full baselines across three launches, ~28 of 160
minutes, and nothing had been committed between the second and the third.
---------------------------------------------------------------------------

### `scripts/baseline.test.mjs`: `const baselineRepo = ({ pendingStatusUpdates, rust = false } = {}) => {`

A repo whose only task already passed, and a baseline command that counts
its own runs in a file OUTSIDE the repo, so running it leaves the tree clean.

### `scripts/baseline.test.mjs`: `const rustCounter = '${counter}-rust';`

Spelled like a project's npm script, so `isRustCheck` reads it as Rust.

### `scripts/baseline.test.mjs`: `const chainRuns = () => count(counter);`

Every run of the chain, from any gate. The closeout's pre-review gate (#59)
runs the same commands over the tip, so this is not a baseline count.

### `scripts/baseline.test.mjs`: `const baselines = () => {`

The baseline's own runs, as the gate events record them: the closeout's
gates are `kind: "fix"`, so they never count here.

### `scripts/baseline.test.mjs`: `const ISOLATED = ["AFK_GATE_LOCK_DIR", "AFK_TRANSCRIPTS_ROOT", "AFK_LANES_CACHE", "AFK_COS_ROOT"];`

A solo `node --test` run gets no isolation from `afk.mjs selftest`, so the
machine-wide state a start touches is moved to temp paths here: the gate lock
(a real epic's gate would hold this test up), and the transcripts and lanes
cache the dashboard's warm-up reads and rewrites, and the chief of staff
store, where a run without a dashboard records its root for the hub (#279).

### `scripts/baseline.test.mjs`: `hostLoad: () => 0,`

A quiet host unless a test says otherwise: the real load is not this suite's.

### `scripts/baseline.test.mjs`: `const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });`

Something that is not a dashboard holds the port on 127.0.0.1: /health
answers 404, so the probe calls it free, and the spawned dashboard, bound
to the same 127.0.0.1, fails to bind and exits 98. The port was named, so
there is no walk: the start fails as a bind failure, not a /health timeout.

### `scripts/baseline.test.mjs`: `const snapshot = join(fx.repo, "state-mid-run.json");`

The baseline also snapshots state.json mid-run: the run clears its
dashboard fields when it ends, and the snapshot is what `afk start` saw.

### `scripts/baseline.test.mjs`: `const midRun = JSON.parse(readFileSync(snapshot, "utf8"));`

The signal `afk start` reads as "the run is up" when no dashboard is.

### `scripts/baseline.test.mjs`: `const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });`

The same 127.0.0.1 squatter as above, so the dashboard start fails and the
run records dashboardSkipped. Then the gate's Infisical probe refuses.

### `scripts/baseline.test.mjs`: `preflightProbeOverrides: { infisicalProbe: () => ({ status: 0 }) },`

Live at preflight, gone by the baseline gate.

### `scripts/baseline.test.mjs`: `const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });`

The same 127.0.0.1 squatter, so the run records dashboardSkipped; then the
baseline gate throws instead of returning a verdict.

### `scripts/baseline.test.mjs`: `const record = join(cos, "no-dashboard.json");`

As the dashboard-start test copies state.json: what the hub read mid-run.

### `scripts/baseline.test.mjs`: `const fx = baselineRepo({ pendingStatusUpdates: { 204: "passed" } });`

#760's actual pattern: every run that decides anything ends by committing
the progress table, so the next start's head is never the head that went
green. Keyed on the sha alone, the skip never fired.

### `scripts/baseline.test.mjs`: `rmSync(closeoutGatePath(fx.repo, "203"));`

The closeout's pre-review gate (#59) left a green record at the flushed
head. Drop it, so the only green is the baseline's from before the flush:
#760's shape, a run that stopped before its closeout.

### `scripts/baseline.test.mjs`: `assert.equal(fx.state().lastGreenBaseline.headSha, fx.head());`

Same head as the green record, one more command: handed to this start
directly, because committing the config would move the head too.

### `scripts/baseline.test.mjs`: `fx.git("mv", "src/app.js", ".afk/app.js");`

`git log --name-only` names only a rename's destination, so moving a
source file under `.afk/` read as a status commit.

### `scripts/baseline.test.mjs`: `const commitFile = (fx, path, text) => {`

---------------------------------------------------------------------------
#176 W2: a green closeout fix gate counts as a green baseline. It runs the
same command list over the fixer's commit and used to record nothing the
next start read, so a relaunch re-ran the whole baseline over a tree the
gate had just passed. Read from `gate.json` itself — the record the fixer
already keys its own reuse on — not copied into a second record.
---------------------------------------------------------------------------

### `scripts/baseline.test.mjs`: `const passFixGate = async (fx, path = "src/fixed.js") => {`

The fixer's commit, then its gate, exactly as the closeout runs them.

### `scripts/baseline.test.mjs`: `const fx = baselineRepo();`

The baseline skip widens it with the sweep's paths; branch deletion and
stale evidence (wave.mjs, verifier.mjs) read `isStatusFlushPath` directly
and must not see `.agents/evidence/` as bookkeeping.

### `scripts/baseline.test.mjs`: `test("a baseline skips the Rust checks only when nothing Rust-relevant changed since the last green (#176 W3)", async () => {`

---------------------------------------------------------------------------
#176 W3: a baseline skips the Rust checks when nothing Rust-relevant changed
since the last green baseline. Lanes already did; baselines never did.
---------------------------------------------------------------------------

### `scripts/baseline.test.mjs`: `assert.equal(await start(fx.repo), 0);`

No prior green: everything runs.

### `scripts/baseline.test.mjs`: `commitFile(fx, "src/app.js", "export {};\n");`

A frontend-only commit: the Rust check is recorded as skipped, with why.

### `scripts/baseline.test.mjs`: `commitFile(fx, ".cargo/config.toml", "[build]\n");`

`.cargo/config.toml` is Rust-relevant though `isRustPath` does not list it.

### `scripts/baseline.test.mjs`: `const logPath = join(fx.repo, ".afk", "agent-auto.log");`

Released ~1.2s after the baseline is seen waiting: the start's own setup
takes seconds, so a timed holder can be gone before the baseline begins.

### `scripts/baseline.test.mjs`: `const relaunchThatRuns = async (fx) => {`

---------------------------------------------------------------------------
#223: a relaunch's baseline waits like a first launch, and skips over merges
---------------------------------------------------------------------------

### `scripts/baseline.test.mjs`: `const relaunchThatRuns = async (fx) => {`

Green once, then a real commit, so the next start is a relaunch that must run.

### `scripts/baseline.test.mjs`: `const integrateTask = (fx, id) => {`

A task branch merged `--no-ff` onto the head, as `runIntegration` lands one.

### `scripts/baseline.test.mjs`: `mkdirSync(join(fx.repo, "docs", "progress"), { recursive: true });`

And a runner status commit on top, as `flushStatuses` writes one.

### `scripts/baseline.test.mjs`: `assert.equal(await start(fx.repo), 0);`

Merged, but state names no integration for it: not the runner's merge.

### `scripts/infisical.mjs`: `import { spawnSync } from "node:child_process";`

The Infisical session probe (#210).

A check that runs `infisical run` with an expired session turns a gate red
in a way that reads exactly like a test failure, and without a session the
CLI can open an interactive login prompt that hangs the gate. So when any
configured check calls `infisical run`, the session is probed before the
first builder and again before each baseline and integration gate.

Fail direction: CLOSED for the probe. A probe that cannot confirm a session
(non-zero, killed at its bound, did not start) refuses the run, because the
alternative is a gate that hangs or spends a lane's one reset on a login.
Repos whose checks never call `infisical run` are never probed at all.

### `scripts/infisical.mjs`: `export const INFISICAL_NO_SESSION = /No valid login session found/i;`

What Infisical prints when no session exists. A gate whose output carries it
failed on the login, not the code.

### `scripts/infisical.mjs`: `export const needsInfisicalLogin = (command, env = {}) =>`

One detector for both probes: preflight (`usesInfisical` in scheduler.mjs)
and the mid-run gate probe below. Atlas's `npm run infisical -- -- …` gate
counts; `npm run infisical:sync` does not.

With `INFISICAL_WRAPPED=1` the project's wrapper runs its command bare, so an
`npm run infisical` gate needs no login. The CLI ignores the variable, so a
direct `infisical run` always needs one. Only the probes pass `env`; without
it the question is whether a gate goes through Infisical at all, which is what
`gatesUseInfisical` in auto.mjs asks before it blames a red gate on the login.

### `scripts/infisical.mjs`: `export const infisicalDomain = (config, dag = null, env = process.env) => {`

The domain for the login remedy: a `--domain` on a check, else
`INFISICAL_API_URL`/`INFISICAL_DOMAIN`, else a placeholder the operator fills.

### `scripts/infisical.mjs`: `export const probeInfisicalSession = ({ env = process.env, cwd = process.cwd(), timeoutMs = INFISICAL_PROBE_TIMEOUT_MS } = {}) => {`

Probe the session non-interactively: `infisical user get token` with stdin
closed and a short bound, killed if it waits on a prompt. True on exit 0.

### `scripts/infisical.mjs`: `export const infisicalBlocker = ({ config, dag = null, env = process.env, cwd = process.cwd(), probe = probeInfisicalSession } = {}) => {`

The preflight blocker line, or null: null when no check runs `infisical run`
(the probe is skipped) or when the session answers.

### `scripts/model-check.mjs`: `const SYNTHETIC = /^<.*>$/;`

scripts/model-check.mjs — did a role's session stay on the model it started on?

Anthropic moves a message its bio/cyber safeguards flag to an older model and
lets the session carry on there. Nothing fails: the lane finishes, its checks
may pass, and the only trace is the `model` field on the assistant messages in
`stream.jsonl`. That is a change WITHIN one session, so the session is
compared against itself: the model its `system/init` event names against the
model on each top-level assistant turn. The configured model is not an input —
aliases, provider ids and CLI defaults all resolve before init is written.

Assumption, not yet observed: init records the model the session STARTED on
and is never rewritten when the safeguard later moves it. As of 2026-09-23 no
stream on the author's machine shows a switch at all (356 streams across 11
projects: every top-level turn equals its init model, and no id carries a
`[1m]` suffix on either side), so the switch fixture in the tests encodes this
assumption rather than a captured stream. If a real switch ever rewrites
init, this reads `match`; revisit then.

Fail direction: this never fails a lane. The work continued legitimately on
another model, so the finding is a fact for a human, recorded and logged, not
a verdict. No init model or no assistant turns is "unknown" and raises
nothing, because a herdr pane, a Codex stream and a fast-forward merge all
legitimately carry none.

Pure. Callers own reading the stream and writing the record.

### `scripts/model-check.mjs`: `const SYNTHETIC = /^<.*>$/;`

Claude Code emits `"model":"<synthetic>"` on assistant messages it makes up
itself (an API error rendered as a turn, an interrupted request). They were
served by no model at all, so they are evidence of nothing.

### `scripts/model-check.mjs`: `export const observedModels = (raw) => {`

The model a session started on, and the models that served its top-level
assistant turns, counted.

Sub-agent turns (`parent_tool_use_id` set) are left out: a sub-agent runs on
whatever model its own definition names, so a different id there is a choice,
not a switch.

@param {string} raw stream.jsonl text
@returns {{ started: string|null, counts: Record<string, number> }}

### `scripts/model-check.mjs`: `try { event = JSON.parse(line); } catch { continue; }`

A lane killed mid-write leaves a truncated last line; skip it, never throw.

### `scripts/model-check.mjs`: `export const modelCheck = (raw) => {`

The record a role's run carries: the model it started on, what answered, and
whether any reply came from another model.

`status` is:
  - `match`    every counted turn came from the model named at init;
  - `switched` at least one came from another — the alarm;
  - `unknown`  no init model, or no top-level assistant turns. No alarm.

@param {string} raw stream.jsonl text

### `scripts/model-check.mjs`: `export const modelSwitchLine = (label, check) => {`

The one log line for a switch, or null when there is nothing to say. Shared so
every role's alarm reads the same and is greppable as `MODEL SWITCH`.

### `scripts/model-check.test.mjs`: `import test from 'node:test';`

scripts/model-check.test.mjs — the Opus 5.5 lane hardening:

1. a role silently moved to another model is recorded, logged and surfaced; 2./3. the implementer's checklist lives in scratch outside the lane, is copied back under .afk/runs/, and is named to the supervisor; 4. a verifier finding says how to show it fails, and that reaches the fixer.

### `scripts/model-check.test.mjs`: `const init = (model) => JSON.stringify({ type: 'system', subtype: 'init', model });`

--- fixtures: stream.jsonl lines in the shape `claude -p --output-format stream-json` writes them (checked against real lane streams) -------------

### `scripts/model-check.test.mjs`: `const raw = stream(`

No real stream on this machine shows a safeguard switch yet; this fixture encodes the assumption stated in scripts/model-check.mjs (init keeps the starting model, later turns carry the fallback model).

### `scripts/model-check.test.mjs`: `for (const raw of [`

A herdr pane, a Codex stream and a fast-forward merge all look like this.

### `scripts/model-check.test.mjs`: `said('claude-haiku-4-5', { parent_tool_use_id: 'toolu_1' }),`

A sub-agent runs on its own definition's model; that is a choice.

### `scripts/model-check.test.mjs`: `const fakeLane = (answeredOn) => {`

A lane and a fake `claude` that reads its prompt from stdin, keeps a checklist at the scratch path the prompt names, makes one edit, and answers on the model `answeredOn` — the forced mismatch.

### `scripts/model-check.test.mjs`: `assert.equal(built.outcome, 'ready_to_integrate');`

Not failed: the work continued legitimately.

### `scripts/model-check.test.mjs`: `const note = readLaneVerification(fixture.repo, '301', built.commitSha);`

The copy restart and integration read back, off the task commit.

### `scripts/model-check.test.mjs`: `assert.equal(built.verification.checklistPath, join(runDir, 'checklist.md'));`

Copied back under .afk/runs/, and the scratch removed.

### `scripts/model-check.test.mjs`: `assert.equal(git(fixture.repo, 'show', '--name-only', '--format=', built.commitSha).stdout.trim(), 'feature.txt');`

Nothing of it rode the branch.

### `scripts/model-check.test.mjs`: `const evidence = supervisorEvidence('lane_failed', { taskId: '301', verification: built.verification });`

And the supervisor is told where it is, for every lane event.

### `scripts/model-check.test.mjs`: `writeFileSync(join(fixture.bin, 'herdr'), '#!/bin/sh\necho "herdr: no server" >&2\nexit 1\n');`

A herdr that fails every call: `runHerdrRole` throws before any agent runs.

### `scripts/model-check.test.mjs`: `const clean = renderPrBody({ epic: { id: '9' }, dag: { tasks: [{ id: '302', title: 'b', dependsOn: [] }] }, state: { tasks: { 302: state.tasks[302] } }, renderedAt: 'T' });`

A clean run leaves no trace in the body, not even a blank line (the body's own blank-line collapse sees to it; this pins that it stays so).

### `scripts/model-check.test.mjs`: `const merged = fixerItems({ status: 'ok', findings: [withProof], mustFix: ['no auth check'], criteria: [] });`

A must-fix line restating the same finding keeps the reproduction.

### `scripts/model-check.test.mjs`: `assert.match(prompt, /local, non-interactive command that terminates/);`

Bounded: only a local command that ends by itself, never a server or a human harness.

### `scripts/model-check.test.mjs`: `recordIntegratorModelCheck(taskRuntime, { ...switched, observed: { 'claude-opus-5-5': 1 }, status: 'match' });`

The retry stayed on the model it started on: the PR must not name a switch the merge that landed never had.

### `scripts/model-check.test.mjs`: `recordIntegratorModelCheck(taskRuntime, switched);`

A fast-forward retry (no agent, `unknown`) replaces it too.

### `scripts/model-check.test.mjs`: `recordIntegratorModelCheck(taskRuntime, switched);`

And a second switch replaces the first rather than keeping the stale one.

### `scripts/preflight.mjs`: `import { existsSync } from "node:fs";`

`afk preflight`: the run's preflight, on demand (#180).

The same probes `runAuto` runs before it spawns a lane — the agent login,
`requiredEnv`, the project's `preflight.probes`, the herdr server under the
herdr runtime, the ports the checkout's gates bind, and the disk floor — so
an Orchestrator can run it before a launch and before a relaunch. Exits 1 on
any blocker. It reports and stops: nothing is fixed, nothing is killed.

Unlike `afk validate`, this is not offline: it runs project commands and one
trivial agent prompt, and writes the auth probe's files under .afk/preflight/.

`--baseline` adds the Runner's baseline gate, run ahead of the launch: every
`baselineChecks` command on the base branch, in a throwaway worktree. Before
harbour#583 the base was checked by hand with `test:e2e` alone, green, while
`test:db` was red on `main` too; the gate ran all of them and the epic
launched five times. A hand-picked subset proves less than it seems.

### `scripts/preflight.mjs`: `export const runPreflight = ({`

Every preflight line for `root`, and whether any of them blocks. Seams are
the ones `runAuto` takes, so a test can drive this without a login.

### `scripts/preflight.mjs`: `export const runBaselinePreflight = async ({`

Run every baseline command on `base` in a throwaway detached worktree, the
way the Runner's baseline gate runs them: the same command list, the same
`runBaselineChecks` (bounded by `baselineTimeoutMs`, process-group kill), the
same Infisical session probe first, under the machine-wide gate lock and
after a quiet host. One deliberate difference, toward reporting more: it skips
nothing (the gate's Rust skip and green-head reuse key on a run's own history).

The worktree is made as a read-only role's is (`createRoleCwd`), with the
project's `worktreeSetup` applied, so `node_modules` links in as in a lane.
It sits beside the lane root, not in it (`baselineCwd`): an epic that resumes in
the same checkout prunes `role-cwd-*`, and one that ends stops every process
under the lane root, and either would turn a running check red. It is removed
however the run ends; what a SIGKILL leaves, the next check sweeps.

### `scripts/preflight.mjs`: `const infisical = infisicalBlocker({ config, env, cwd: root, ...(infisicalProbe ? { probe: infisicalProbe } : {}) });`

Fail CLOSED, as the gate does: an `infisical run` check without a session
can sit on an interactive login prompt.

### `scripts/preflight.mjs`: `const made = makeCwd({ root, cwd, ref: tip ?? base, setup: config?.worktreeSetup ?? null, onError: (message) => { makeError = message; } });`

Removed in `finally` even when this answers null: a worktreeSetup step
that threw leaves the `git worktree add` behind (verifier's reachReportAt).

### `scripts/preflight.mjs`: `` : `PREFLIGHT: baseline red — ${failed} of ${results.length} baselineChecks command(s) failed on a clean worktree of ${at} (gitignored files not listed in worktreeSetup.copy are absent).`); ``

What was proven, and no more: the Runner's gate runs in the epic's own
checkout, whose gitignored files (.env, generated code, caches) a fresh
worktree lacks unless worktreeSetup brings them in. A red here can be
that gap, so it does not claim the gate would halt.

### `scripts/preflight.mjs`: `const permissions = flags.cos ? permissionsProbe() : null;`

`--cos`: the verbs a chief-of-staff run plans must have standing allow
lines (#227). Checked first, and alone outside a configured checkout: the
chief of staff runs from no particular repo.

### `scripts/preflight.mjs`: `let tasks = [];`

`--epic=<n>` reads the child tickets, which the UI checks key on (#210).

### `scripts/preflight.mjs`: `console.log(renderPreflight(report));`

STDOUT for everything, blockers included: an Orchestrator reads stdout.

### `scripts/preflight.mjs`: `let baseline = null;`

`--baseline`: run whatever the probes above said, so one call reports
every fault there is.

### `scripts/preflight.test.mjs`: `import { execFileSync, spawnSync } from "node:child_process";`

scripts/preflight.test.mjs — the host probes a run makes before any lane (#180).

harbour #246 needed six launches for four host faults, and a Playwright
`webServer` timed out 13 times on a port another process already held. Each
was found by a failing gate or a dead lane, after a plan review and often a
baseline had been paid for. These tests hold the preflight that finds them
first: a project's own probe commands, the herdr server under the herdr
runtime, and the ports the epic checkout's gates bind.

The harness (`makeRepo`, `fakeClaude`, `runIn`) is copied from
orchestrator-death.test.mjs; the delta is a builder seam that only counts.

### `scripts/preflight.test.mjs`: `const fakeClaude = (() => {`

The auth probe is the only agent anything here spawns through PATH.

### `scripts/preflight.test.mjs`: `const countingBuilder = () => {`

A builder that only counts. A `blocked` outcome ends the lane without a
merger; "spawned" is the count, and that is all these tests ask.

### `scripts/preflight.test.mjs`: `const seen = join(base, "ports-arg.txt");`

The ports command gets the checkout path as its last argument, the way
Harbour derives its ports from a hash of the path.

### `scripts/preflight.test.mjs`: `let probed = 0;`

`herdr status server` exits 0 when the server is down; only the status line says so.

### `scripts/preflight.test.mjs`: `const { calls, builder } = countingBuilder();`

And the run itself refuses on it, before any lane.

### `scripts/preflight.test.mjs`: `const stubInfisical = (t, { loggedIn }) => {`

The Infisical session (#210)

### `scripts/preflight.test.mjs`: `const stubInfisical = (t, { loggedIn }) => {`

A stub `infisical` on PATH: `user get token` answers as a CLI with no
session does, and every call is counted, so "skipped" is checkable.

### `scripts/preflight.test.mjs`: `` assert.match(log, /AUTO: Infisical login expired or missing: .*Run `infisical login`, then rerun\./); ``

The preflight probe is #214's (`hostProbes`), one call, one line.

### `scripts/preflight.test.mjs`: `const code = await runIn(repo, { dag: DAG, explicitTaskId: "401", builder,`

Live at preflight (#214's probe), gone by the gate.

### `scripts/preflight.test.mjs`: `const { repo } = makeRepo(t, BASE);`

Epic #292 lane #293: afk-claude's selftest went red on cancelled tests,
and its own Infisical tests print the phrase in their TAP output.

### `scripts/preflight.test.mjs`: `const INFISICAL = { ...BASE, defaultChecks: ["infisical run -- npm test"] };`

Owner checks (#210): the Infisical login and macOS automation, probed
automatically from what the config and the tickets use. Probes are stubbed;
no test runs the real infisical or agent-device.

### `scripts/preflight.test.mjs`: `assert.deepEqual(preflightBlockers({ ...args, tasks: [TASK] }), []);`

Skipped: no UI ticket, a non-darwin host, or switched off in config.

### `scripts/preflight.test.mjs`: `if (/pgrep/.test(command)) return { status: 1, stdout: "" };`

TextEdit not running before the probe

### `scripts/preflight.test.mjs`: `` assert.match(missing.stdout, /^ {2}"Running `afk cos stop` .*",?$/m); ``

The exact lines to add, as JSON strings ready to paste.

### `scripts/preflight.test.mjs`: `mkdirSync(join(home, ".afk-claude", "orchestrators"), { recursive: true });`

The owner's file counts as well as the user's settings.

### `scripts/preflight.test.mjs`: `const fakeBaseline = ({ red = {} } = {}) => {`

--- `afk preflight --baseline`: the whole baseline gate, ahead of a launch ---

Before harbour#583 the base was checked by hand with `test:e2e` alone, green,
while `test:db` was red on `main` too. The gate ran every command and the
epic launched five times. These hold the preflight that runs them all.

### `scripts/preflight.test.mjs`: `git(repo, "checkout", "-qb", "feat/x");`

The checkout sits on a feature branch: the baseline must read `main`, not it.

### `scripts/scheduler.mjs`: `export const supabaseJourneyBlockers = ({ config, root }) => {`

A repo with `supabase/config.toml` whose `*Checks` command runs `journeys`
without `supabase start` in that same command is refused. 2026-12-05: Stories
epic #14 launched with such a gate and failed integration twice, because the
journeys called a local Supabase nobody started. It is a static read of the
config, so `afk preflight` and the launch preflight `afk epic` runs both refuse
before a branch exists. It fails closed: a gate that cannot pass costs a whole
integration, and the fix is one line in the config.

### `scripts/baseline-record.mjs`: `export const sharedGreenBaseline = ({ root, sha, commands, exec = run, now = Date.now(), say = () => {} }) => {`

The green record used to live in one epic's `.afk/state.json`, so a new epic never saw it. The shared
record is a commit status, because every machine that can run an epic can already read it through
`gh api`. The lookup is by commit, not by files: in 74 recorded baselines only 2 had files already
checked green, because a merge makes a commit nobody tested. Checking `main` after a merge is what
makes the lookup hit.

Fails toward running. A wrong run costs minutes; a wrong skip starts lanes on a broken base.

### `scripts/baseline-record.mjs`: `export const BASELINE_GREEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;`

The machine's tools move under an unchanged commit, and the recorded versions (`toolchainVersions`) cover
only three of them.

### `scripts/baseline-record.mjs`: `export const baselineState = ({ results, skipped = [] }) => {`

Null writes nothing. A run with a skipped command did not run the list. A timeout or a killed check
says nothing about the commit. A red command is proof even when another command timed out.

### `scripts/baseline-record.mjs`: `const whyNotRecordable = ({ root, sha, exec }) => {`

`merge.ci: none` in `scripts/merge-guards.mjs` depends on a PR head having zero checks, and a commit
status is a check. So only commits on the default branch at origin get one, and not while that commit
heads an open PR. An epic based on another branch still runs its baseline, and records nothing.

### `scripts/auto.mjs`: `const greenWhileWaiting = lockWaitS ? findSharedGreen() : null;`

An epic started right after a merge waits for the gate lock while the check of `main` holds it. It
then uses that result instead of running the same list on the same commit again.

### `scripts/auto.mjs`: `if (!greenRecord && baselineChecks.length) {`

A shared green says nothing about this machine's Infisical session, so the check still runs then.

### `scripts/preflight.mjs`: `const recordedSince = ({ root, sha, commands, since, exec }) => {`

Checks from several quick merges queue on the gate lock, and each reads the branch's tip only once it
holds the lock. The first to run tests the newest commit. The rest find a result newer than their own
start and stop. A check asked for later runs again, so a person can always retest a commit.

### `scripts/main-check.mjs`: `export const greenGateFor = ({ root, sha, commands, toolchain, now = Date.now() }) => {`

The latest full gate over these files decides, so a red after a green does not count as green. Lane and
integration gates are left out: only the baseline and the closeout fix gate run the whole list alone.

A gate counts only if its event says the checkout was `clean`. The event names the committed tree, so a
gate that passed with a file nobody committed says nothing about the merged commit. An event without
the field does not count. This fails toward running the check again. The same goes for an event from
another toolchain, or from before events named theirs.

### `scripts/preflight.mjs`: `const fetchOriginBase = ({ root, base }) => {`

For an `origin/<branch>` base the config comes from the fetched commit. After a merge that changes the
checks, the checkout still holds the old list: it would report a false red, and write a status whose hash
the next epic rejects. The commit and its config are read again once the lock is held, because another
merge can land during the wait. Only `gateLock` comes from the read before the lock.

### `scripts/auto.mjs`: `if (result.status === 0 && !result.timedOut) continue;`

A command can catch the timeout's SIGTERM and exit 0. It did not finish, so it did not pass.
