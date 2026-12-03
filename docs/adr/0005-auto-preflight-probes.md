# ADR 0005: auth and host preflight probes (auto.mjs)

This record covers the preflight probes in `scripts/auto.mjs`: the per-backend login commands, the auth probe, the host probes, the herdr refusal and the `close --redo` refusal.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `export const AUTH_COMMANDS = {`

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

### scripts/auto.mjs: `codex: { cli: "codex", login: "codex login", logout: ["logout"], loginArgs: ["login"] },`

`codex login` and `codex logout` are top-level subcommands, not `auth`
verbs — `codex auth login` is not a command and would exit 2.

### scripts/auto.mjs: `export const authProbeAgent = (agent) => {`

The agent record for the preflight auth probe ("Reply with the single word:
OK"). It proves a login, nothing else, so on Claude it runs on the smallest
model with no skills and no MCP servers: on the project's own model it loaded
a full lane context and cost ~60k input tokens per run start. Codex is
returned untouched — its probe has no skill listing to shed.

Starts on `haiku`; `authProbeAgents` adds the lanes' own model as a retry.

### scripts/auto.mjs: `export const authProbeAgents = (agent) => {`

The probes to try, in order: haiku, then the lanes' configured model with the
same slim context. Haiku alone could refuse a valid run whose org allowlist
excludes haiku, and tell the operator to log in — the wrong remedy. So a
failed haiku probe falls back to the model the lanes will actually use, and
the run proceeds if either answers. The gap left open (haiku answers, the
lane model would not) fails at the first builder in seconds, which the infra
breaker (`looksLikeInfra`) already reports as the environment, not the
tickets; closing it would mean probing the lane model on every start.

### scripts/auto.mjs: `const AUTH_ERROR = /\b(?:401|unauthori[sz]ed|not (?:logged|signed) in|log ?in|authenticat\w*|invalid api key|oauth|token (?:has )?expired|credentials?)\b/i;`

What a CLI prints when the login itself is the problem.

### scripts/auto.mjs: `export const authProbeBlocker = (results) => {`

The preflight blocker for a set of failed probes, or null if one passed.
"not authenticated" (whose remedy is the login command) only when a probe's
output says so; any other failure is reported as itself, pointing at the
probe stream, so a model or network fault never sends anyone to log in.

### scripts/auto.mjs: `export const preflightLine = (blocker, backend = resolveBackend()) =>`

One preflight blocker, as the operator reads it.

Split out of `runAuto` so the remedy is checkable without standing up a run:
the whole failure this exists for is `afk-codex` telling an operator to run
`claude auth login`, and a string built inline in a 900-line function is a
string nothing asserts on.

### scripts/auto.mjs: `export const runAuthProbe = ({ root, afkDir, config }) => {`

The preflight auth probe: true, or the blocker text. Module-level so
`runAuto` and `afk preflight` run the same probe. Writes its prompt and
streams under `<afkDir>/preflight/`.

### scripts/auto.mjs: `const result = run(command, { cwd: root, timeout: 60_000 });`

A live login answers a trivial prompt in seconds; an expired one exits
non-zero almost immediately. Bound the wait so a hang cannot stall startup.

### scripts/auto.mjs: `try { stream = readFileSync(streamPath, "utf8").split("\n").filter((line) => !line.includes('"type":"system"')).join("\n"); } catch {}`

The init event lists tools and plugins whose names could match the
login pattern; only what came after it can describe the failure.

### scripts/auto.mjs: `export const PROBE_TIMEOUT_MS = 60_000;`

A project probe that hangs (a container runtime waiting on a socket) must
not stall startup forever; a minute is far past any healthy probe.

### scripts/auto.mjs: `export const lsofPortHolders = (port) => {`

The listeners on a TCP port, by `lsof`: `[{ pid, command }]`, or a string
when lsof could not answer. lsof exits 1 with no output for a free port;
anything else unparseable is reported, never read as free (fail closed —
see `portBlockers` in scheduler.mjs).

### scripts/auto.mjs: `export const hostProbes = ({ root, herdrStatus = null, portHolders = lsofPortHolders }) => ({`

The real seams for the host half of `preflightBlockers`. `herdrStatus` is
injectable because `herdr status server` exits 0 even when the server is
down — the blocker reads its `status:` line, not its exit code.

### scripts/auto.mjs: `ghAuthProbe: /github\.com/.test(run("git remote get-url origin", { cwd: root }).stdout ?? "")`

Only a checkout with a GitHub origin talks to GitHub through gh.

### scripts/auto.mjs: `export const readPackageJson = (root) => {`

The base checkout's package.json, or null when it has none or it is not JSON.

### scripts/auto.mjs: `export const macAutomationSession = ({ root, exec = run, stepMs = 30_000 } = {}) => {`

A short macOS agent-device session (#210): open TextEdit, take one
interactive snapshot, close. Each step carries a node-side timeout (macOS
has no `timeout` binary), so an unanswered permission prompt fails rather
than hangs. Pass = the snapshot printed at least one `@e` ref.

### scripts/auto.mjs: `launched = step("pgrep -x TextEdit").status !== 0;`

Quit TextEdit afterwards only if the probe launched it: The owner's own
windows are not ours to close.

### scripts/auto.mjs: `export const herdrRefusal = ({ backend = resolveBackend(), runtime, config = {} } = {}) => {`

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

### scripts/auto.mjs: `export const recordIntegratorModelCheck = (taskRuntime, check) => {`

Keep the integrator's model check on the task only while its LATEST attempt
switched, so the PR body (`renderModelSwitches`) names it. Every attempt
replaces the record: a clean or fast-forward retry clears an earlier switch,
because the merge that landed is the one the body describes.

### scripts/auto.mjs: `export const gateLostInfisicalSession = (verification) =>`

Whether a lane or integration gate went red on Infisical's "No valid login
session found" (#210). Read from every check's output, first runs included.

### scripts/auto.mjs: `export const redoCloseRefusal = ({ root, state, gateHolder = readGateHolder(), alive = processAlive }) => {`

Why `afk close --redo` must not run now, or null when it may (#213).

FAIL DIRECTION: CLOSED. A redo rewrites `close.verifier` and the fixer
report, which `afk merge` judges; one that raced a live lane or gate would
record a review of a head that is still moving. Refusing costs a relaunch.

@returns {string|null}
