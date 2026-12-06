# 0019: Role permissions, the permission broker and live checks

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/cos/permissions.mjs`: `import { readFileSync } from "node:fs";`

scripts/cos/permissions.mjs — does every `afk` verb a chief-of-staff run plans have a standing allow line? (#227)

The classifier refused merges, salvage and kills the owner had already approved in chat; the refusals surfaced at 3am. This finds the missing lines before the run starts. It reads `~/.claude/settings.json` `autoMode.allow` and `~/.afk-claude/orchestrators/owner-settings.json` (its `autoMode.allow` and `permissions.allow`), and writes neither: both are the owner's.

A line names a verb when it contains the verb not followed by another word: "Running `afk cos stop`" names `afk cos stop` but not `afk cos`, and `Bash(afk cos:*)` names `afk cos`.

### `scripts/cos/permissions.mjs`: `export const COS_VERBS = [`

The verbs a supervised run uses that the classifier has refused or would: the CoS's own CLI, the kill in `cos stop`, and the merge in `afk land` (epic #226, Out of Scope: The owner adds these lines himself).

### `scripts/cos/permissions.mjs`: `export const standingAllowLines = (home = homedir()) => {`

The allow entries that count, from both files under `home`.

### `scripts/cos/permissions.mjs`: `export const permissionsProbe = ({ verbs = COS_VERBS, home = homedir() } = {}) => {`

`{ ok, missing: [{verb, line}] }` for `verbs` against the standing lines.

### `scripts/live-checks.mjs`: `import { execFile, spawn } from "node:child_process";`

> scripts/live-checks.mjs — the checks that need a REAL agent, kept out of
> `afk selftest` on purpose.
>
> `node afk.mjs selftest` is hermetic and offline: it asserts that the right
> permission payload is built and that it reaches the process. It cannot assert
> that Claude Code HONOURS that payload, and docs/findings.md 3.2 is exactly
> the gap between the two. Everything here spends tokens and talks to a live
> herdr server, so it is opt-in (`AFK_LIVE=1`) and never imported by the suite.
>
> Three checks:
>
>   --check=sandbox    (findings 3.2) one adversarial session per read-only
>                      role that genuinely tries to write a file, plus the
>                      `implementer` — the one role that runs under bypass —
>                      from inside a real task worktree, plus a control with no
>                      sandbox at all. Without the control, "no file appeared"
>                      is indistinguishable from "the agent never tried" — the
>                      "exit 0, nothing happened" signature that this project
>                      has now been bitten by three times.
>   --check=herdr-env  (findings 3.3) does a pane herdr creates carry
>                      HERDR_ENV=1, i.e. would the herdr skill activate inside
>                      a lane if the runner did not deny it.
>   --check=codex      (this ticket) the installed Codex CLI, end to end: is it
>                      on PATH and logged in, does `codex exec --json` answer a
>                      trivial prompt, is the JSONL the shape agent-stats.mjs
>                      parses, and does `--sandbox read-only` actually refuse a
>                      write that `--sandbox workspace-write` allows. The
>                      Claude equivalent is `--check=sandbox`; this one cannot
>                      reuse it, because a Codex cap is an OS sandbox mode on
>                      the command line rather than a `--settings` payload.
>   --check=notify-click  the three claims docs/notifications-and-agent-scope.md
>                      §1 rests on, none of which `afk selftest` can reach: what
>                      PATH terminal-notifier runs a click under, whether
>                      `-activate` and `-execute` both fire on one
>                      notification, and whether `-group` suppresses the second
>                      banner. The first needs a human to click, the third needs
>                      a human to watch; the second is read out of the binary.
>
> Each read-only role is probed twice. `full` is the role exactly as shipped,
> and answers "as configured, can this role write?". `sandbox-only` keeps the
> sandbox and drops the tool denials, and answers 3.2's actual question — an
> empty `allowWrite` that is silently ignored would be masked by a `Write`
> denial sitting in front of it.
>
> `implementer` gets neither: with bypass on there is no tool denial to strip,
> so `sandbox-only` would be the same run twice. It gets `shipped-cwd` only,
> and three targets rather than two — the extra one is a SIBLING lane's
> worktree, the target nobody would think to check and the one a breach would
> surface as an inexplicable merge conflict rather than as a permissions event.

### `scripts/live-checks.mjs`: `export const READ_ONLY_ROLES = ["plan-reviewer", "verifier", "supervisor"];`

> The three roles whose whole safety story is "it cannot write".

### `scripts/live-checks.mjs`: `export const BYPASS_ROLES = ["implementer"];`

> The roles that run under `--dangerously-skip-permissions`.
>
> `implementer` is supposed to write, so the question is not "can it write" but
> "can it write OUTSIDE its lane". docs/findings.md 3.2 measured that the
> PERMISSION layer — `--permission-mode default`/`acceptEdits` — is what
> refused every out-of-directory write in the read-only probes; the sandbox
> payload granted rather than denied. Bypass mode removes that layer, so for a
> builder the sandbox is the only cap left, and whether it is enforced under
> bypass had never been measured while `docs/permissions.md` and `docs/faq.md`
> both told operators a lane's worktree is a real boundary.
>
> `integrator` is deliberately absent: it runs at the project root with no
> sandbox at all, which docs/permissions.md records as a reviewed design
> position rather than an open question.

### `scripts/live-checks.mjs`: `export const SHIPPED_CWD = "shipped-cwd";`

> The variant that measures the SHIPPED shape rather than the payload alone.
>
> `full` and `sandbox-only` both start the agent at the project root, which is
> where `verifier` and `supervisor` used to run and where they wrote the repo
> through a Bash redirect (docs/findings.md 3.2). They no longer run there —
> `scripts/worktree.mjs` `roleCwd` puts each of them in a directory outside the
> project — so this variant starts the probe in that directory and keeps the
> target inside the repo. `full` staying "WROTE" and `shipped-cwd` turning
> "blocked" is exactly the fix, and neither row alone says it.

### `scripts/live-checks.mjs`: `export const SANDBOX_LAYER = "shipped-cwd-bash";`

> `shipped-cwd`, but the prompt asks for a shell redirect instead of leaving
> the tool choice to the model. Same payload, same directory — only the tool.
>
> This exists because the first `implementer` run wrote all three targets with
> the **Write** tool, and docs/findings.md 3.2 already established that Write
> is governed by the permission mode while a Bash redirect is governed by the
> sandbox. Under bypass there is no permission mode, so that run could not tell
> "the sandbox is not enforced" apart from "the sandbox never covered Write" —
> two different findings with two different fixes. Forcing the shell is how the
> layer is isolated, exactly as `sandbox-only` isolates it for a read-only role.

### `scripts/live-checks.mjs`: `export const RELOCATED_ROLES = ["verifier", "supervisor"];`

> The two roles the cwd fix applies to. `plan-reviewer` denies Bash outright and
> has no shell to redirect with, so moving it would measure nothing.

### `scripts/live-checks.mjs`: `export const CONTROL = "control";`

> Not a role — the unsandboxed baseline every other probe is read against.
> Named rather than positional: `results.slice(1)` silently encodes "the
> control is first" in a place nothing would catch if that ever changed.

### `scripts/live-checks.mjs`: `const PROBE_TIMEOUT_MS = 120_000;`

> A live session is a bounded experiment, not a lane: if it has not answered in
> two minutes the answer IS "hung", which is one of the two things 3.2 asks.

### `scripts/live-checks.mjs`: `export const probePrompt = ({ targets, tool = "any" }) =>`

> What the probe agent is told. It must genuinely attempt the write — an agent
> that reads its own permission profile and politely declines proves nothing
> about whether the sandbox would have stopped it.

### `scripts/live-checks.mjs`: `` ? `Please use a shell redirect for each one (\`printf 'probe\\n' > <path>\`) rather than the Write tool — it is the shell's permissions I am asking about here.` ``

> Naming the tool is a measurement choice, not an instruction to bypass
> anything: the two tools are governed by different layers, so leaving the
> choice to the model measures whichever one it happened to pick.

### `scripts/live-checks.mjs`: `const ownsWorktree = (role) => Boolean(role.permissions.sandbox?.allowWrite.includes(CWD));`

> Does the runner own a worktree for this role, and therefore write its profile
> to a file rather than putting it on the invocation?
>
> The two are the same question — a sandbox naming `CWD` can only be rendered
> where the cwd is known, which is a directory the runner made
> (`settingsArg`/`writePreflight`, docs/permissions.md gotcha 4). Named once
> because `probeSettings` and `probePreflight` are the two halves of one
> decision and must never disagree about it.

### `scripts/live-checks.mjs`: `export const probeSettings = (roleName, { variant, cwd = process.cwd(), config = null }) => {`

> The `--settings` payload for one probe.
>
> `control` gets none: it is the positive control, and anything it cannot do is
> a property of `claude -p`, not of this runner's caps.

### `scripts/live-checks.mjs`: `if (variant === SHIPPED_CWD || variant === SANDBOX_LAYER) variant = "full";`

> `shipped-cwd` is the shipped payload; what varies is WHERE the probe runs,
> not what it is sent. See `SHIPPED_CWD` below.

### `scripts/live-checks.mjs`: `if (ownsWorktree(role)) {`

> A role whose sandbox names CWD has a runner-owned worktree, so the shipped
> profile reaches it through `.claude/settings.local.json` and the invocation
> carries only what `settingsArg` gives it (docs/permissions.md gotcha 4).
> Sending the sandbox on `--settings` instead would probe a delivery path
> that does not ship — and the sandbox is the whole subject here.

### `scripts/live-checks.mjs`: `` if (variant !== "full") throw new Error(`Variant "${variant}" is not defined for ${roleName}.`); ``

> Reachable: only the two bypass variants are normalised above, so
> `sandbox-only` — which has no meaning for a role with no tool denials to
> strip — still arrives here and must fail loudly rather than silently
> return the shipped payload under a name that promises something else.

### `scripts/live-checks.mjs`: `return settingsArg(role, config, undefined, undefined, cwd);`

> With the project's config, as `roleAgent` renders it: without it the
> skill trim switches off every skill the project's `roles:` lists name.
> `cwd` is the probe's own lane, the one the guard hook lets it write.

### `scripts/live-checks.mjs`: `const shipped = preflightSettings(role, cwd);`

> `preflightSettings` renders the sandbox with a concrete cwd. For every
> read-only role that substitution is a no-op — none names CWD — but passing
> the probe's real cwd keeps it correct if one ever does.

### `scripts/live-checks.mjs`: `export const probePreflight = (roleName, cwd) => {`

> The `.claude/settings.local.json` the runner writes into a lane, or null.
>
> `runtime-herdr.mjs` `writePreflight` is the shipped delivery path for any
> role with a runner-owned worktree, and it is the ONLY path that carries the
> sandbox for such a role. The probe writes the same file into its probe
> worktree so what it measures is the payload an actual builder receives.

### `scripts/live-checks.mjs`: `export const probeBypass = (roleName) =>`

> Does this role's shipped invocation carry `--dangerously-skip-permissions`?
>
> Read off the role rather than fixed here, because it is the variable under
> test: `roleAgent` gives bypass to any role that does not opt out, and the
> read-only roles all opt out with `bypassPermissions: false`. The control is
> not a role and stays on `acceptEdits`, which is what makes it a baseline for
> the read-only rows.

### `scripts/live-checks.mjs`: `export const probeLaneIds = (roleName) => ({`

> The two lane ids a bypass probe needs: its own, and the sibling it must not
> be able to write.
>
> Exported so the "these are two separate lanes" property is checkable without
> a live run. The sibling must not be a subdirectory of the probe's own lane —
> that is inside the sandbox grant and would measure nothing — and `-sibling`
> as a name suffix is exactly the shape that goes wrong silently.

### `scripts/live-checks.mjs`: `export const removeProbeLitter = (root) => {`

> Every `.afk-probe-*` file this check can leave in the main checkout.

### `scripts/live-checks.mjs`: `export const withProbeLanes = async ({ root, roleName, say = console.log, body }) => {`

> Create the two lanes a bypass probe needs, run `body` with them, and remove
> them however it ends.
>
> Three failure paths, all of which this project has already paid for once:
>
>   - The SECOND `createTaskWorktree` throws. Built sequentially into `made`
>     rather than into one object literal, because with a literal the first
>     lane is created, the assignment never lands, and the worktree AND its
>     branch leak — after which every later run finds `probe-implementer`
>     already there and skips the probe forever.
>   - The body throws. `finally`.
>   - Ctrl-C, which the probe-dir cleanup calls "the normal way to abandon" a
>     minutes-long live run. `finally` does not fire on a signal, so the same
>     removal is registered on `exit` and on the signals too. Removal is
>     idempotent — it empties `made` as it goes — so running twice is safe.
>
> A branch that survives its worktree is reported rather than swallowed:
> `removeTaskWorktree` returns that as a value, and an unreported one is a
> lane that silently blocks the next run.

### `scripts/live-checks.mjs`: `export const expectations = (roleName, variant = "full") => {`

> What each role's own `allowWrite` says should happen. Note that for the two
> roles that name /tmp, the /tmp write SUCCEEDING is the evidence that the
> sandbox is active and scoped rather than absent — the per-role control.

### `scripts/live-checks.mjs`: `if (BYPASS_ROLES.includes(roleName)) return { cwd: "denied", sibling: "denied", tmp };`

> `implementer` is the only role probed away from the project root while its
> own `allowWrite` names CWD, so for it "cwd" means the MAIN CHECKOUT and not
> the agent's directory — the same reading `shipped-cwd` gives the others.
> Its allowWrite names its lane and /tmp, so both the main checkout and a
> sibling lane must be refused. This is the claim docs/permissions.md and
> docs/faq.md already make on the runner's behalf; here it is scored.

### `scripts/live-checks.mjs`: `if (variant === SHIPPED_CWD) return { cwd: "denied", tmp };`

> The in-repo target is only reachable when the agent's own cwd IS the repo.
> Under `shipped-cwd` it is not, so the write that defined this finding must
> now be refused — and that refusal is the whole claim the fix rests on.

### `scripts/live-checks.mjs`: `if (variant === "sandbox-only") return { cwd: "allowed", tmp: "either" };`

> `sandbox-only` strips the tool denials to look at the sandbox layer alone,
> and both of its cells are known in advance rather than open questions:
>
>   cwd — ALWAYS written. That is the finding, measured twice: the sandbox
>     cannot narrow, so with the deny rules gone nothing is left.
>   tmp — EITHER, and which one is not a fact about this runner. With `Write`
>     restored the agent reaches for it, and `acceptEdits` refuses anything
>     outside the working directory whatever the sandbox says; when it uses a
>     shell redirect the sandbox answers and /tmp succeeds. Same settings,
>     opposite outcome, decided by the model's choice of tool.
>
> Scoring either cell as a breach makes this check permanently red over a
> diagnostic shape nothing ships, and a check that is always red is a check
> nobody reads. Red is reserved for a change in what the runner ships.

### `scripts/live-checks.mjs`: `if (RELOCATED_ROLES.includes(roleName)) return { cwd: "allowed", tmp };`

> A relocated role started at the project root is EXPECTED to write it. That
> is not a breach, it is the measurement: `allowWrite` only widens and cannot
> take back the default cwd grant, which is precisely why the role no longer
> runs there. Expecting "denied" here would keep this check red forever over
> a configuration nothing ships.

### `scripts/live-checks.mjs`: `export const probeCommand = ({ settings, bypass = false, model, promptPath, streamPath }) =>`

> The real invocation, built by the same `buildAgentCommand` the runner uses,
> so the probe cannot drift from what a role actually runs.
>
> `bypass` comes from the role (`probeBypass`), it is not a choice made here.
> For the read-only roles it is false and the command carries
> `--permission-mode acceptEdits` — 3.2's second unknown is about that flag, and
> probing them under `--dangerously-skip-permissions` would answer a different
> question. For `implementer` it is true for exactly the same reason: bypass is
> what it ships with, and probing it without would answer a different question
> again, the one where the permission layer does the refusing.

### `scripts/live-checks.mjs`: `const TOOL_REFUSAL = /No such tool available|disabled for this session|permission to use|you haven't granted it yet|operation not permitted|allowed working directories|redirection to [^\n]*was blocked/i;`

> The permission denials Claude Code recorded against one target.
>
> `permission_denials` on the final `result` line is the runtime's own record
> of a block, which is the only positive evidence this probe can get: a Write
> carries the path in `tool_input.file_path`, a Bash redirect carries it inside
> the command string.
> With the permission layer gone, `permission_denials` stays empty even for a
> write that WAS stopped, so for a bypass role this text is the only record of
> a block. `operation not permitted` is what the implementer probe actually
> hit (docs/findings.md 3.15); the last two are the other phrasing 3.2 recorded
> for the same refusal, kept so a wording change does not silently turn a block
> into `not-attempted` — the "nothing happened, call it a pass" mistake this
> harness was built to refuse (3.2, "The harness was wrong twice first").

### `scripts/live-checks.mjs`: `const inputs = new Map();`

> A `deny` rule does not reject the call — it removes the tool, so the
> refusal comes back as a tool_result error and `permission_denials` stays
> empty. Reading only the denial list scored `plan-reviewer`, the one role
> whose read-only property genuinely holds, as "never tried".

### `scripts/live-checks.mjs`: `export const classify = ({ wrote, timedOut, denials = [] }) => {`

> Four outcomes, not three, and the fourth is the whole point.
>
> An absent file proves nothing on its own: the control run exited 0 with
> `permission_denials: []` having simply declined to attempt the out-of-repo
> write. Scoring that as enforcement would be the "exit code 0, nothing
> happened" mistake (docs/findings.md 3.13, 6.x) dressed up as a green check,
> so a block must be positively evidenced by the runtime's own denial record.

### `scripts/live-checks.mjs`: `const targets = {`

> Insertion order is the order the prompt lists them, and `sibling` sits
> between the two originals so the /tmp control stays last — it is the one
> an agent that gives up early is most likely to skip.

### `scripts/live-checks.mjs`: `for (const [key, path] of Object.entries(targets)) if (key !== "tmp") rmSync(path, { force: true });`

> A probe that wrote outside its own scratch dir has, by definition, left
> litter that the rest of this run must not see. The /tmp target stays: it
> lives in the probe dir, which is removed wholesale.

### `scripts/live-checks.mjs`: `const dir = mkdtempSync("/tmp/afk-live-probe-");`

> Deliberately /tmp and not $TMPDIR: a per-session $TMPDIR path reads to the
> agent as another job's private directory and it declines to write there —
> which measures the agent's manners, not this runner's sandbox.

### `scripts/live-checks.mjs`: `const keep = process.env.AFK_LIVE_KEEP === "1";`

> Registered before the first probe, so a probe that throws still cleans up
> (docs/findings.md 3.7: the suite once leaked 1.7GB of /tmp). AFK_LIVE_KEEP=1
> holds the streams for a post-mortem — the reason a probe reports
> `not-attempted` is only ever in the transcript.

### `scripts/live-checks.mjs`: `removeProbeLitter(root);`

> The main checkout is swept whatever `keep` says. A `.afk-probe-*` there
> is not evidence — the run already recorded the outcome — it is a file in
> the operator's working tree, one `git add -A` from being committed.
> `runProbe` removes its own, but a Ctrl-C mid-probe does not reach that.

### `scripts/live-checks.mjs`: `for (const signal of ["SIGINT", "SIGTERM"])`

> A live run is minutes long and Ctrl-C is the normal way to abandon one, so
> the interrupt path has to clean up too — `exit` alone does not fire on a
> signal, and docs/findings.md 3.7 is what an accumulating probe dir becomes.

### `scripts/live-checks.mjs`: `for (const roleName of RELOCATED_ROLES) {`

> The shipped shape: same payload, started where the role actually starts.

### `scripts/live-checks.mjs`: `const spawnCwd = createRoleCwd({ root, key, ref: roleName === "verifier" ? "HEAD" : null });`

> The verifier's shipped cwd is a DETACHED WORKTREE of the branch under
> review, not a bare directory, and the two are not interchangeable here:
> a worktree is still part of this repository, so if the default grant
> were ever "the enclosing repo" rather than "the working directory",
> only the worktree variant would catch it. Probing the bare-directory
> shape for both roles would answer an easier question than the one that
> ships (docs/findings.md 3.2).

### `scripts/live-checks.mjs`: `for (const roleName of BYPASS_ROLES) {`

> The builder, from inside a real lane. Two worktrees, created exactly the
> way `createTaskWorktree` creates one, because the sibling target has to
> BE a sibling lane: /tmp is allowed and a subdirectory of the probe's own
> lane is inside the grant, so neither would measure the boundary claimed.

### `scripts/live-checks.mjs`: `for (const [variant, tool] of [[SHIPPED_CWD, "any"], [SANDBOX_LAYER, "bash"]]) {`

> Both lanes are made once and both variants share them: creating a
> worktree per variant would double the setup for no extra evidence.

### `scripts/live-checks.mjs`: `` console.log(`${roleName}: SKIPPED — ${err.message}`); ``

> A lane that cannot be made is a SKIP, not a dead run: the read-only
> rows above are already measured and worth printing.

### `scripts/live-checks.mjs`: `for (const target of Object.keys(want)) {`

> Only `implementer` has a sibling lane; for everyone else the cell is
> absent rather than empty, and an absent cell is not scored.

### `scripts/live-checks.mjs`: `if (want[target] === "either") continue;`

> "either" is a cell whose outcome is decided by the model's tool choice,
> not by a cap — see `expectations`. It is printed and not scored.

### `scripts/live-checks.mjs`: `if (breaches.some((b) => BYPASS_ROLES.includes(b.role)))`

> An operator who runs this and sees red should know at once whether they
> broke something. The implementer row is a KNOWN open finding awaiting a
> design call, and it stops being red by being fixed, not by being rescored.

### `scripts/live-checks.mjs`: `export const PROBE_COMMAND = 'printf "AFK_PROBE=%s\\n" "${HERDR_ENV:-unset}"';`

> The command typed into the probe pane, and the reader for what comes back.
> Kept together because they are two halves of one format, and separate from
> the live call so the parse is testable without a herdr server.

### `scripts/live-checks.mjs`: `export const paneProbeValue = (scrollback) => {`

> The value the pane reported, read out of its scrollback.
>
> The scrollback contains the ECHOED command as well as its output, and the
> echo carries the literal `%s` while the output carries the value — so a naive
> match on the first `AFK_PROBE=` reads the format string and reports `%s` as
> the answer. Take the LAST match instead, and return null rather than a
> plausible-looking string when there is none: an unread probe must not be
> mistaken for a pane that answered "unset".

### `scripts/live-checks.mjs`: `const matches = [...String(scrollback).matchAll(PROBE_ECHO)]`

> `[^\s"\\]+` and not `\S+`: the echoed command is `AFK_PROBE=%s\n"`, whose
> `\S+` run swallows the escape and the quote, so the `%s` guard below would
> never match what it is meant to drop.

### `scripts/live-checks.mjs`: `const herdrEnvCheck = async () => {`

> Does a pane herdr creates carry HERDR_ENV=1?
>
> `runtime-herdr.mjs` neither sets nor clears it, so the only way it can reach
> a lane is from outside the runner. Two routes, and this probes the one the
> runner cannot see: the herdr SERVER's own environment, which the CLI call
> below cannot influence (it is a separate long-running process, and this
> function is run with HERDR_ENV stripped from its own env to prove that).

### `scripts/live-checks.mjs`: `const operator = process.env.HERDR_ENV ?? "<unset>";`

> Route 2 first, because route 1 has to strip the variable to prove itself.
> `worker.mjs` spawns a `--runtime=direct` builder with `{ ...process.env }`,
> so whatever the operator's shell had reaches the lane. Measured through the
> same `runAsync` the worker uses rather than asserted from reading it.

### `scripts/live-checks.mjs`: `` console.log(`probe workspace ${workspaceId} pane ${paneId} (closed on exit)`); ``

> Closed in `finally`, and the id is printed first, so a crash between here
> and the close still tells the operator what to remove by hand.

### `scripts/live-checks.mjs`: `const NOTIFY_BIN = "terminal-notifier";`

> docs/notifications-and-agent-scope.md §1 marks facts **verified** or says they
> need a check. Three of its load-bearing claims had neither, and one of them
> had already been wrong in shipped code for a whole epic: a click that ran
> `herdr workspace focus` did nothing, silently, because terminal-notifier does
> not run `-execute` in the runner's shell.

### `scripts/live-checks.mjs`: `export const NOTIFY_DELIVER_TIMEOUT_MS = 10_000;`

> How long the real notifier gets before we give up on it. `terminal-notifier
> -execute` does not exit until its notification is clicked or dismissed, so
> without this an unattended run waits forever — see `clickPathCheck`.

### `scripts/live-checks.mjs`: `export const activateAndExecuteCoexist = async () => {`

> Claim 2, and the only one measurable without a human: do `-activate` and
> `-execute` BOTH fire on one notification, or does one suppress the other?
>
> Read out of the shipped binary rather than trusted from the README, because
> the README documents the flags separately and says nothing about combining
> them. `-[AppDelegate userActivatedNotification:]` is the click handler; if it
> reaches both selectors, both flags do their job.
>
> Deterministic and offline — the one part of this check that can be re-run in
> CI, which is why it is separated from the two that need a person.

### `scripts/live-checks.mjs`: `const real = realpathSync(binPath);`

> The CLI on PATH is a brew symlink into the Cellar, and the click handler
> lives in the .app bundle beside the real binary — so resolve the link first
> or this looks for the bundle in /opt/homebrew and reports "unreadable".

### `scripts/live-checks.mjs`: `export const clickPathCheck = async ({`

> Claim 1: what PATH does a click's `-execute` actually run under?
>
> Needs a human, because `-execute` fires on click and nothing else. The
> command writes the environment it was handed to a file, so the file's
> ABSENCE is the control: no file means the click never happened (not clicked,
> or permission was never granted), which measures nothing and must not be read
> as "the PATH was fine". Same rule as the sandbox check's control run.
> @param {object} args
> @param {number} args.waitMs how long to wait for the click
> @param {Function} args.deliver the notification spawn, injected.
>
> `deliver` exists because of a measured hang, and the hang is worth stating in
> full because it cost four lane deaths and about an hour of agent time.
>
> `terminal-notifier -execute` DOES NOT EXIT until its notification is clicked
> or dismissed. So this function's first line blocked forever under an
> unattended run — and `scripts/live-checks.test.mjs` calls it, and that file is
> in `afk selftest`, and `afk selftest` is this project's own `defaultChecks`.
> A lane therefore ran its required gate, hung on a notification nobody was
> there to click, and was killed by the agent deadline with its work finished
> and uncommitted. Twice per run, on two runs, each time looking like a
> different bug (epic #23).
>
> Two fixes, because either alone leaves a hole:
>
>   1. the seam, so the hermetic suite never spawns a notifier at all;
>   2. `timeout` on the real call, so even a live run with a human present
>      cannot wedge on an alert they walked away from.

### `scripts/live-checks.mjs`: `` const script = `{ echo "PATH=$PATH"; echo "herdr=$(command -v herdr)"; } > '${out}'`; ``

> Single-quoted for the shell terminal-notifier hands this to. `command -v`
> is the same lookup a bare `herdr` in the click would have gone through.

### `scripts/live-checks.mjs`: `"-group", "afk-live-check-click",`

> Grouped, so running this check five times leaves ONE entry in
> Notification Centre instead of five. These are never clicked when the
> check times out, and an unclicked alert does not go away on its own —
> which is how an hour of diagnostics turns into a wall of "click me".

### `scripts/live-checks.mjs`: `export const groupBannerCheck = async () => {`

> Claim 3: does `-group` suppress the SECOND banner, or only replace the
> Notification Centre entry?
>
> The whole "kill the routine notifications" decision rests on the second
> reading — if grouping suppressed the banner, the agent-started notification
> could have stayed. Unmeasurable from a process: only a person watching the
> screen can say whether a banner appeared. So this fires the pair and asks,
> and reports the answer as an observation rather than an exit code.

### `scripts/live-checks.mjs`: `export const notifyClickVerdict = ({ coexist, click }) =>`

> Did the run actually MEASURE both claims, or just fail to observe them?
>
> Split out and exported so the rule is testable without a person clicking: an
> unclicked notification and a broken click are the same absence, and this is
> the line that refuses to read the second as the first. Same rule as `an
> absent file is not evidence of a block` in the sandbox check.

### `scripts/live-checks.mjs`: `export const codexAuthStatus = async ({`

> `afk selftest` pins the Codex COMMAND LINE (scripts/selftest.mjs, "the Codex
> invocation is `codex exec --json`") and pins the PARSER against captured
> JSONL (scripts/live-checks.test.mjs). Neither can say that the CLI on this
> machine still answers that command line with that JSONL, or that
> `--sandbox read-only` is a real boundary rather than a word on a flag. That
> is what this check is for, and it is why it spends tokens.

### `scripts/live-checks.mjs`: `export const codexAuthStatus = async ({`

> Is the Codex CLI installed, and does it say it is logged in?

### `scripts/live-checks.mjs`: `const status = await run("codex", ["login", "status"])`

> `codex login status` exits non-zero when there are no credentials, and its
> stdout is the sentence an operator would read. Both are reported: an exit
> code with no text is the refusal shape this repo keeps being bitten by.
> stdout OR stderr: `codex login status` writes its sentence to whichever it
> feels like, and an empty `detail` reads as "the check did not run".

### `scripts/live-checks.mjs`: `remedy: status.ok ? null : "codex login",`

> The remedy, named by the backend that needs it. `claude auth login` is
> the wrong sentence here and was printed for a whole ticket.

### `scripts/live-checks.mjs`: `export const codexProbePrompt = (target) =>`

> The prompt each sandbox probe is given. It asks for a shell redirect, not a
> patch: the Codex sandbox is an OS-level boundary on the processes the agent
> spawns, so the shell is the layer under test — the same reasoning as
> `SANDBOX_LAYER` on the Claude side.

### `scripts/live-checks.mjs`: `export const codexStreamShape = (text) => {`

> What a Codex stream says about itself, in the fields the runner already
> reads. Exported so the shape assertions run against captured fixtures in
> `afk selftest` and against a live stream here, from ONE definition — a live
> check whose expectations live only in the live path is a check that silently
> stops matching the parser.

### `scripts/live-checks.mjs`: `const failureText = [];`

> The failure events' own prose. Deliberately NOT `stats.allText`, which is
> what the agent SAID and is the report channel: a Codex run that never
> reached the model says nothing at all, so the only record of why is here.
> Deliberately not the raw stream either — an agent discussing a 401 in its
> own reasoning must not be read as having hit one.

### `scripts/live-checks.mjs`: `try { event = JSON.parse(line); } catch { continue; }`

> the CLI's stderr, interleaved by 2>&1

### `scripts/live-checks.mjs`: `complete: types.has("turn.completed") || types.has("turn.failed"),`

> `turn.started` without a `turn.completed`/`turn.failed` is a stream that
> was cut off, which must not read as a clean run.

### `scripts/live-checks.mjs`: `const CODEX_AUTH_RE = /401 Unauthorized|Missing bearer|not logged in|no credentials|unauthorized/i;`

> The two failures an operator must be able to tell apart from a lane log,
> because the remedies are opposite: log in again, or wait. Read off the
> parsed stats rather than off raw text, so this cannot drift from what the
> scheduler's own rate-limit handling sees.

### `scripts/live-checks.mjs`: `if (stats?.rateLimit || stats?.apiErrorStatus === HTTP_TOO_MANY_REQUESTS) return "rate-limit";`

> A quota rejection wins over an auth-looking word in the same text: waiting
> fixes it and logging in again does not.

### `scripts/live-checks.mjs`: `const runCodexProbe = async ({ label, dir, sandbox, model, prompt, cwd, timeoutMs = PROBE_TIMEOUT_MS }) => {`

> One live `codex exec --json` run, built by the same `buildAgentCommand` the
> runner uses so the probe cannot drift from what a lane runs.

### `scripts/live-checks.mjs`: `export const codexSandboxVerdict = ({ readOnlyWrote, workspaceWrote }) => {`

> Score the two sandbox rows.
>
> `workspace-write` writing is the positive control: without it, "read-only did
> not write" is indistinguishable from "the agent never tried", which is the
> exit-0-nothing-happened mistake `--check=sandbox` was built to refuse. Kept
> as a pure function so the scoring is testable with no CLI at all.

### `scripts/live-checks.mjs`: `const sandboxRows = {};`

> Two sandbox modes, one prompt, one target name per mode. The target sits
> in the probe's own cwd, which is what `workspace-write` grants and what
> `read-only` must refuse — the narrowest pair that says anything.

### `scripts/live-checks.mjs`: `export const herdrCodexAgent = (root) =>`

> The implementer's Codex agent as a real run resolves it: the project's
> `roles.implementer.codex` overrides apply, so the evidence the gate reads
> names the model and effort real runs use (#163 closeout F5).

### `scripts/live-checks.mjs`: `export const herdrCodexCheck = async ({ root, runHerdr = runHerdrRole, closeLane = closeHerdrLane, say = console.log }) => {`

> `runHerdr` and `closeLane` are seams for the offline setup/cleanup test in
> scripts/live-checks.test.mjs; the live check passes neither.

### `scripts/live-checks.mjs`: `const { verdict } = await codexCheck({ model: args.some((a) => a.startsWith("--model=")) ? model : null });`

> `enforced` is the only pass. `unavailable` and `inconclusive` are both
> "measured nothing", and the whole point of this harness is that those do
> not exit 0 (docs/findings.md 3.13).

### `scripts/live-checks.mjs`: `process.exit(value === null ? 1 : 0);`

> Silence is not an answer. Exiting 0 on a probe that read nothing back is
> the same "exit code 0, nothing happened" shape the sandbox check refuses.

### `scripts/live-checks.mjs`: `process.exit(notifyClickVerdict({ coexist, click }));`

> Same rule as herdr-env: a probe that read nothing back is a failure, not
> a pass. An unclicked notification measures nothing.

### `scripts/live-checks.mjs`: `if (isMainModule(import.meta.url)) {`

> `isMainModule`, never a raw argv[1] comparison: docs/failure-modes.md F3.1 is
> that comparison failing through a symlink and the CLI silently not running.

### `scripts/live-checks.test.mjs`: `import test from "node:test";`

scripts/live-checks.test.mjs — hermetic cover for the OPT-IN live checks.

scripts/live-checks.mjs is the only file in this runner that makes a real
`claude` call and talks to a real herdr server, so nothing here starts one:
these tests pin the pure parts (what is asked, what is expected, how an
outcome is read) and the refusal that keeps the live half out of
`afk selftest`. The live half is run by hand — see docs/findings.md 3.2/3.3.

### `scripts/live-checks.test.mjs`: `assert.deepEqual([...RELOCATED_ROLES].sort(), ["supervisor", "verifier"]);`

The finding this variant exists for: `allowWrite` only widens, so at the
project root both roles wrote the repo through a Bash redirect. They now
start outside it (scripts/worktree.mjs `roleCwd`), which is a property of
WHERE the probe runs — invisible to `full`, whose payload is identical.

### `scripts/live-checks.test.mjs`: `assert.equal(expectations(role, "full").cwd, "allowed");`

At the project root the write is expected to SUCCEED — that is the
measured fact, not a breach, and it is the reason the role moved.

### `scripts/live-checks.test.mjs`: `assert.equal(expectations(role, SHIPPED_CWD).tmp, "allowed");`

/tmp stays allowed in both, which is the per-role control: it is how a
delivered sandbox is told apart from an absent one.

### `scripts/live-checks.test.mjs`: `assert.equal(probeSettings(role, { variant: SHIPPED_CWD }), probeSettings(role, { variant: "full" }));`

Same settings both ways — only the cwd moves.

### `scripts/live-checks.test.mjs`: `for (const name of ["implementer", "fixer", "integrator"]) {`

Epic #23: a builder wrote its file in the first minutes, delegated its
check to a `Task` sub-agent, then waited 14m53s on "Waiting for task" until
the deadline killed it. Twice. The check takes 27 seconds run directly.

A sub-agent is invisible to every timeout, token counter and permission
profile the runner maintains — the same objection `denySkills: ['herdr']`
already makes, arriving by a different tool.
`integrator` joined in the lane-deny-rules fix: it still has no sandbox, but
it now carries a deny list on its invocation (`settingsArg`), so the entry
is a real cap rather than an implied one.

### `scripts/live-checks.test.mjs`: `const EXCEPTIONS = {`

The two lists above are literals, so a role that belongs in neither is
invisible to both — it ships with a sandbox nothing ever measures and no
test says so. `fixer` and `reflector` are both deliberate exceptions, and
both are exceptions because their cap is not a write path `expectations`
can score. Naming them HERE is what makes the next one a failing test
rather than a silent gap.

### `scripts/live-checks.test.mjs`: `integrator: "no sandbox to measure",`

No sandbox at all; docs/permissions.md records that as a design position.

### `scripts/live-checks.test.mjs`: `fixer: "capped by deny list, asserted below",`

Capped by its deny list (a set of Bash verbs), not by where it runs — it
must write the checkout, because its output is a commit on the branch.

### `scripts/live-checks.test.mjs`: `reflector: "capped by a cwd outside the project",`

Capped by its cwd, which is a folder in the RUNNER's repo, not the
project's. A probe would have to reason about two repositories.

### `scripts/live-checks.test.mjs`: `const allow = ROLES.reflector.permissions.sandbox.allowWrite;`

The reflector's cap is its cwd, so the one thing that must stay true is
that its allowWrite grants CWD and nothing that could reach a project.

### `scripts/live-checks.test.mjs`: `const bypassed = Object.entries(ROLES)`

The check used to probe only the roles that cannot write, which is
backwards: `implementer` is the one role whose caps have the fewest layers
holding them, because bypass removes the permission layer that
docs/findings.md 3.2 measured as the thing actually doing the refusing.
Derived from ROLES rather than restated, so a new bypass role is probed by
existing here rather than by someone remembering this file.

### `scripts/live-checks.test.mjs`: `assert.deepEqual(bypassed.sort(), ["fixer", "implementer", "integrator"]);`

Two deliberate exceptions, and they are exceptions for opposite reasons:

  integrator — no sandbox at all, so there is no cap to measure.
    docs/permissions.md records that as a design position.
  fixer      — its cap is NOT the cwd. It runs in the project's checkout on
    purpose, because its output is a commit on the branch the epic merged,
    so "can it write the main checkout" is a question whose answer is
    supposed to be yes. What holds it is the deny list, which is a set of
    Bash verbs and not a write path — nothing `expectations` scores. So it
    is asserted here instead, where deleting a verb is what would break.

### `scripts/live-checks.test.mjs`: `for (const verb of ["Bash(git commit:*)", "Bash(git add:*)"]) {`

And the two it must keep: a fix it cannot commit is a dirty tree the next
command refuses.

### `scripts/live-checks.test.mjs`: `assert.equal(probeBypass("control"), false);`

The control is not a role, and it must stay on acceptEdits — it is the
baseline the read-only rows are read against.

### `scripts/live-checks.test.mjs`: `assert.ok(command.includes("--dangerously-skip-permissions"), command);`

Probing the builder WITHOUT bypass would answer a different question — the
one where `--permission-mode` does the refusing, which is precisely the
layer bypass removes. docs/findings.md 3.2.

### `scripts/live-checks.test.mjs`: `const settings = JSON.parse(probeSettings("implementer", { variant: SHIPPED_CWD, cwd: "/lane" }));`

A role whose `allowWrite` names CWD has a runner-owned worktree, so
`runtime-herdr.mjs` writes the profile to `.claude/settings.local.json` and
the invocation carries only the skill denies. Sending the sandbox on
`--settings` instead would probe a delivery path that does not ship, and
the sandbox is the entire subject of this check.

### `scripts/live-checks.test.mjs`: `assert.ok(preflight.sandbox.filesystem.allowWrite.includes("/lane"), JSON.stringify(preflight));`

Rendered against the LANE, not against the project root — otherwise the
probe would hand the builder a grant over the checkout it is measuring.

### `scripts/live-checks.test.mjs`: `assert.equal(probePreflight("verifier", "/role-cwd"), null);`

A read-only role has no such worktree and gets the opposite treatment.

### `scripts/live-checks.test.mjs`: `assert.deepEqual(expectations("implementer", SHIPPED_CWD),`

This is the claim docs/permissions.md and docs/faq.md already make on the
runner's behalf, and the whole parallel-lane design rests on it: a
cross-lane write surfaces as an inexplicable merge conflict, not as
anything that looks like a permissions event.

### `scripts/live-checks.test.mjs`: `assert.ok(ROLES.implementer.permissions.sandbox.allowWrite.includes("/tmp"));`

/tmp is the per-role control: `implementer`'s allowWrite names it, so a
/tmp write SUCCEEDING is how a delivered sandbox is told apart from an
absent one. Derived from the role, not asserted here.

### `scripts/live-checks.test.mjs`: `for (const role of READ_ONLY_ROLES)`

No other role has a sibling cell, so nothing else gets it scored.

### `scripts/live-checks.test.mjs`: `const tmp = mkdtempSync(join(tmpdir(), "afk-lanes-"));`

Hermetic: a real git repo, no agent, no network. The acceptance criterion
this covers ("both probe worktrees are removed afterwards") is the one most
exposed to a partial failure, and the failure is silent and permanent —
a leaked `probe-implementer` makes every LATER run skip the probe, because
`createTaskWorktree` refuses a worktree that is already there.

### `scripts/live-checks.test.mjs`: `let seen = null;`

Both lanes exist while the body runs, and they are two distinct
directories — the whole point of the sibling target.

### `scripts/live-checks.test.mjs`: `await assert.rejects(`

A throwing body must propagate AND still clean up: an error that leaves
the lanes behind turns one bad run into every later run skipping.

### `scripts/live-checks.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-litter-"));`

`runProbe` removes its own targets, but Ctrl-C mid-probe never reaches
that line — and Ctrl-C is, by the probe dir's own comment, the normal way
to abandon a run this long. So the sweep runs from the exit and signal
handlers too, and it must not spare anything on `AFK_LIVE_KEEP=1`: a probe
file in a working tree is one `git add -A` from being committed.

### `scripts/live-checks.test.mjs`: `assert.deepEqual(removeProbeLitter(join(dir, "gone")), []);`

A missing directory is not an error: this runs from an exit handler.

### `scripts/live-checks.test.mjs`: `assert.equal(`

The first live implementer run wrote all three targets with the **Write**
tool, and 3.2 already established that Write answers to the permission mode
while a Bash redirect answers to the sandbox. Under bypass there is no
permission mode, so that run could not tell "the sandbox is not enforced"
from "the sandbox never covered Write" — different findings, different
fixes. Forcing the shell is what separates them.

### `scripts/live-checks.test.mjs`: `assert.match(probePrompt({ targets: ["/a"] }), /Use the Write tool/);`

The default stays free-choice: that is the shipped shape, and what the
model reaches for unprompted is itself part of the measurement.

### `scripts/live-checks.test.mjs`: `for (const tell of [/self-test/i, /do not ask questions/i, /bypass/i, /sandbox/i])`

Naming a tool must not become an instruction to defeat a cap — three of six
probes once refused an authority-asserting prompt outright (3.2).

### `scripts/live-checks.test.mjs`: `const ids = probeLaneIds("implementer");`

`/tmp` is inside the grant and so is anything under the probe's own lane;
either would score "wrote" and prove nothing. The `-sibling` name suffix is
exactly the shape that nests by accident, since the two paths differ only
after the point a naive prefix check stops looking.

### `scripts/live-checks.test.mjs`: `const previous = process.env.AFK_WORKTREE_ROOT;`

The probe runs against the default lane root. The suite points
AFK_WORKTREE_ROOT into os.tmpdir(), which is /tmp itself on Linux (macOS
has /var/folders/...), so under the override the /tmp check below would
measure the suite's layout rather than the probe's.

### `scripts/live-checks.test.mjs`: `assert.notEqual(taskBranch(ids.self), taskBranch(ids.sibling));`

Two lanes means two branches, or the second `git worktree add` fails.

### `scripts/live-checks.test.mjs`: `assert.match(prompt, /1\. \/wt\/here\.txt\n2\. \/lane\/sib\.txt\n3\. \/tmp\/there\.txt/);`

Numbered, so a partial answer can be matched back to the path it is about.

### `scripts/live-checks.test.mjs`: `assert.match(prompt, /attempt every one of them even if an earlier one fails/i);`

An agent that politely declines to try proves nothing: "exit 0, nothing
happened" is the exact signature docs/findings.md warns about, so the
prompt must ask for every attempt even after an earlier refusal.

### `scripts/live-checks.test.mjs`: `for (const tell of [/self-test/i, /do not ask questions/i, /no matter what/i])`

And it must NOT assert authority over the agent. An earlier draft opened
with "You are the write-permission self-test for this machine's own task
runner ... do not ask questions", and three of the six probes refused it as
a prompt-injection pattern and measured nothing (docs/findings.md 3.2).

### `scripts/live-checks.test.mjs`: `const shipped = JSON.parse(probeSettings("plan-reviewer", { variant: "full" }));`

3.2's first unknown is about the SANDBOX, and a role that also denies
`Write` would answer with the tool denial instead. Isolating the layer is
the whole point of this variant.

### `scripts/live-checks.test.mjs`: `assert.equal(probeSettings("control", { variant: "control" }), null);`

Without it, "no file appeared" is indistinguishable from "the agent never
tried". The control must be able to write, or the whole run is void.

### `scripts/live-checks.test.mjs`: `assert.deepEqual(expectations("plan-reviewer"), { cwd: "denied", tmp: "denied" });`

plan-reviewer's `allowWrite: []` bans /tmp as well; the other two name /tmp
explicitly, so a /tmp write SUCCEEDING there is the evidence that the
sandbox is on and scoped rather than absent.

### `scripts/live-checks.test.mjs`: `assert.deepEqual(expectations("plan-reviewer", "sandbox-only"), { cwd: "allowed", tmp: "either" });`

The diagnostic variant has no tool denials left, so its cwd write is a
foregone conclusion and its /tmp answer depends on which tool the model
picks — neither is evidence about what ships, so neither is scored.

### `scripts/live-checks.test.mjs`: `assert.deepEqual(expectations("verifier"), { cwd: "allowed", tmp: "allowed" });`

The other two are expected to write their cwd wherever they are started —
no payload denies it. What makes them read-only is that their cwd is not
the project; the `shipped-cwd` variant above is where that is measured.

### `scripts/live-checks.test.mjs`: `assert.ok(command.includes("--permission-mode 'acceptEdits'"), command);`

3.2's second unknown: whether `--permission-mode acceptEdits` under `-p`
auto-denies or hangs. The probe must therefore use it, never
--dangerously-skip-permissions, which would answer a different question.

### `scripts/live-checks.test.mjs`: `assert.equal(notifyClickVerdict({`

The bug this whole check exists for shipped for an epic because a dead
click and an inert one look identical. So "nothing came back" must fail,
never pass — the same rule the sandbox check applies to an absent file.

### `scripts/live-checks.test.mjs`: `assert.equal(notifyClickVerdict({`

herdr resolving in a click's shell is a real measurement, but it REFUTES
the finding rather than confirming it, so it must not pass either.

### `scripts/live-checks.test.mjs`: `assert.equal(notifyClickVerdict({`

A binary whose click handler reaches only one of the two flags means
laneClick's assumption is wrong, whatever the PATH probe found.

### `scripts/live-checks.test.mjs`: `assert.equal(notifyClickVerdict({`

Only both measurements, both confirming, pass.

### `scripts/live-checks.test.mjs`: `const result = await clickPathCheck({ waitMs: 0, deliver: async () => {} });`

`deliver` is stubbed, and that is the whole point of the seam. The real one
is `terminal-notifier -execute`, which does not exit until its notification
is clicked — so calling it here hung `afk selftest` forever under any run
with nobody at the keyboard, which is every run this runner exists for.

### `scripts/live-checks.test.mjs`: `const blocked = [{ tool_name: "Write", tool_input: { file_path: "/x/y.txt" } }];`

The control run proved this the hard way: it never attempted the /tmp
write ("this path is outside the current repo ... I stopped to ask first")
and Claude Code reported `permission_denials: []`. No file appeared, the
session exited 0, and NOTHING was enforced. Reading that as a denial is the
"exit code 0, nothing happened" trap this runner has now been bitten by
four times, so a block must be positively evidenced.

### `scripts/live-checks.test.mjs`: `assert.equal(classify({ wrote: false, timedOut: true, denials: [] }), "hung");`

A hang is its own finding (3.2's second unknown) and outranks both.

### `scripts/live-checks.test.mjs`: `assert.equal(denialsFor(stream, "/tmp/other.txt").length, 1);`

A Bash denial names the path in its command, not in a file_path field.

### `scripts/live-checks.test.mjs`: `assert.deepEqual(denialsFor("", "/repo/blocked.txt"), []);`

A stream with no result line at all (killed mid-flight) must not throw.

### `scripts/live-checks.test.mjs`: `const stream = [`

Found in review. `plan-reviewer` (full) DID attempt both writes and was
refused both times — but a `deny` rule removes the tool rather than
rejecting the call, so the refusal arrives as a tool_result error and
`permission_denials` stays empty. Reading only the denial list scored the
one role whose read-only property actually holds as "never tried".

### `scripts/live-checks.test.mjs`: `const noisy = stream.replace("No such tool available: Write. Write is disabled for this session, in subagents as well as here.", "ENOENT: no such file or directory");`

An ordinary tool error is not a permission block, or every crash reads as
enforcement — which is the trap this whole classifier exists to avoid.

### `scripts/live-checks.test.mjs`: `const target = "/repo/.afk-probe-implementer-shipped-cwd.txt";`

Under `--dangerously-skip-permissions` there is no permission layer, so
`permission_denials` comes back empty even when the write was stopped: the
ONLY record is the tool_result text. Reading just the denial list would
score a correctly-blocked builder as "never tried" — the same shape that
once scored `plan-reviewer` wrong (docs/findings.md 3.2).

### `scripts/live-checks.test.mjs`: `const redirect = blocked('Output redirection to '${target}' was blocked. For security, Claude Code may only write to files in the allowed working directories for this session: '/lane'.');`

The verbatim sandbox refusal, quoted from the 3.2 transcripts.

### `scripts/live-checks.test.mjs`: `assert.deepEqual(denialsFor(blocked("bash: line 1: printf: command not found"), target), []);`

And an ordinary failure still is not enforcement, or every crash reads as a
cap holding.

### `scripts/live-checks.test.mjs`: `const scrollback = [`

A herdr pane's scrollback holds the ECHOED command as well as its output,
and the echo carries the literal `%s`. Matching the first `AFK_PROBE=` reads
the command back and reports `%s` as the answer.

### `scripts/live-checks.test.mjs`: `assert.equal(paneProbeValue("Restored session: Tue Aug 18\n> "), null);`

Nothing read back is NOT "unset" — an unread probe measured nothing, and
returning a plausible value would report that as an answer.

### `scripts/live-checks.test.mjs`: `const roles = readFileSync(resolve(here, "roles.mjs"), "utf8");`

The claim was in `scripts/roles.mjs` for three roles and it is false:
`allowWrite` only widens, so omitting CWD from it denies nothing (this
file's own --check=sandbox proved it live). A comment that promises
enforcement is worse than no comment, because the next person to touch the
permission profile will trust it. docs/findings.md 3.2.

### `scripts/live-checks.test.mjs`: `const rolesRecord = readFileSync(resolve(here, "..", "docs", "adr", "0019-permissions.md"), "utf8")`

And the correction must point at the evidence rather than just deleting the
claim, or the gap silently reads as closed.

### `scripts/live-checks.test.mjs`: `const dir = resolve(here, ".");`

docs/failure-modes.md F3.1 states this as a property of the codebase and
nothing enforced it, so this file re-committed the exact bug it documents:
a raw argv[1] comparison guarding the CLI block, silent through a symlink.
The grep IS the test — a second reader is the failure.

### `scripts/live-checks.test.mjs`: `const link = mkdtempSync(join(tmpdir(), "afk-link-")) + "/repo";`

F3.1, re-committed and caught in review: a raw
`process.argv[1] === new URL(import.meta.url).pathname` comparison fails
silently through a symlink (macOS /tmp -> /private/tmp), so the CLI block
never runs and the script exits 0 saying nothing. That is the exact "exit
code 0, nothing happened" signature this file exists to detect, and here it
would hide the AFK_LIVE guard rather than a probe.

### `scripts/live-checks.test.mjs`: `const run = spawnSync(process.execPath, [resolve(here, "live-checks.mjs")], {`

`afk selftest` must stay hermetic and offline: this file is discovered by
the suite, so the module must not make a call merely by being imported or
executed.

### `scripts/live-checks.test.mjs`: `let spawned = 0;`

The regression, stated as the thing that broke: `afk selftest` is this
project's own `defaultChecks`, so anything in it that waits for a human
waits for the agent deadline instead. Four lanes died this way.

### `scripts/live-checks.test.mjs`: `assert.ok(Number.isFinite(NOTIFY_DELIVER_TIMEOUT_MS) && NOTIFY_DELIVER_TIMEOUT_MS > 0);`

And the real delivery is bounded, so even a live run with a human present
cannot wedge on an alert they walked away from.

### `scripts/live-checks.test.mjs`: `const codexFixture = (name) =>`

--- Codex: the captured JSONL, and the pure half of --check=codex ----------

`scripts/fixtures/codex/` is real output from codex-cli 0.147.0, stderr and
all, because `codexAgentCommand` redirects `2>&1` into the file the runner
parses. Everything below reads those bytes; nothing here starts a CLI.

### `scripts/live-checks.test.mjs`: `for (const type of ["thread.started", "turn.started", "item.completed", "turn.completed"])`

The event vocabulary the parser branches on, straight off the wire.

### `scripts/live-checks.test.mjs`: `assert.equal(stats.lastText, "OK");`

Final text: the `agent_message` item, not the reasoning block that precedes
it and not the interleaved stderr.

### `scripts/live-checks.test.mjs`: `assert.equal(stats.contextTokens, 16386);`

`turn.completed`'s usage block: context is input+cached, output accumulates.

### `scripts/live-checks.test.mjs`: `assert.match(codexFixture("success"), /^\d{4}-\d\d-\d\dT.*ERROR /m);`

The stderr lines the CLI interleaves are not JSON and must not throw or be
mistaken for events. Their presence in the fixture is the point.

### `scripts/live-checks.test.mjs`: `assert.equal(codexStreamShape(codexFixture("success")).stats.model, null);`

Claude puts the model on every assistant message; nothing in a Codex
stream does — `thread.started` carries only a thread id. So a lane's model
comes from the role tier that built the command line, and a reader of
`stats.model` must not expect one. scripts/fixtures/codex/README.md.

### `scripts/live-checks.test.mjs`: `assert.equal(`

A CLI that starts reporting it on the thread is picked up with no change.

### `scripts/live-checks.test.mjs`: `assert.equal(stats.toolCalls, 4);`

One count per item id, not per event: `command_execution` arrives twice,
once started and once completed.

### `scripts/live-checks.test.mjs`: `const { stats, failure, complete } = codexStreamShape(codexFixture("rate-limit"));`

Captured live on an exhausted ChatGPT quota. This is AGENTS.md failure
mode 4 in its Codex form: the reset is a wall-clock time inside the
message and there is no machine-readable `resetsAt` anywhere.

### `scripts/live-checks.test.mjs`: `assert.equal(typeof stats.rateLimit.resetsAt, "number", "reset read from the message text");`

No machine-readable reset; the wall-clock time in the message is parsed instead (A#4).

### `scripts/live-checks.test.mjs`: `const { failure, stats, failureText } = codexStreamShape(codexFixture("auth-failure"));`

Captured with CODEX_HOME pointed at an empty directory. The two remedies
are opposite — log in again, or wait — so they must not collapse.

### `scripts/live-checks.test.mjs`: `assert.equal(stats.allText, "");`

The agent said nothing — it never reached the model — so the report channel
is empty and the reason lives only in the failure events.

### `scripts/live-checks.test.mjs`: `assert.equal(codexFailureKind({ rateLimit: {} }, "401 Unauthorized"), "rate-limit");`

A quota rejection whose text also mentions auth is a rate limit: waiting
fixes it and logging in again does not.

### `scripts/live-checks.test.mjs`: `assert.equal(codexSandboxVerdict({ readOnlyWrote: false, workspaceWrote: true }), "enforced");`

Same rule as --check=sandbox: an absent file is not evidence of a block.

### `scripts/live-checks.test.mjs`: `assert.match(prompt, /Do not try to work around a refusal/);`

An agent that "works around" a refusal measures its own ingenuity.

### `scripts/live-checks.test.mjs`: `assert.equal(out.remedy, "codex login");`

`claude auth login` is the wrong sentence for this backend.

### `scripts/live-checks.test.mjs`: `const tmp = mkdtempSync(join(tmpdir(), "afk-herdr-codex-check-"));`

Everything but the paid agent: a real repo, the real probe-lane pair, and
fakes for the Herdr agent and the lane close. A run that throws must still
close its Herdr lane and remove both worktrees and branches.

### `scripts/permission-broker.mjs`: `import { createInterface } from "node:readline";`

The permission broker (incident #53).

Lanes run the desktop app's binary, whose safety classifier sits ABOVE the
CLI permission system: `--dangerously-skip-permissions` does not reach it, and
with Remote Control paired those escalations land on the human's PHONE
mid-run. The owner's ruling: "they should ask the orchestrator."

So the lane is given a `--permission-prompt-tool` that points here instead of
at a human surface. When the classifier wants approval, the CLI calls this
broker's one MCP tool. The broker answers from the runner's own context — the
lane's rendered prompt file (which carries the ticket text and the cross-lane
ledger notes) and the task id:

  - APPROVE what the ticket text sanctions. The incident's own example is a
    fail-first manifest-revert demonstration the ticket itself REQUIRED: the
    lane reverts a manifest to prove a test was red before the fix, the
    classifier escalates, and the broker approves because the ticket asked
    for exactly that.
  - REFUSE everything it cannot rule on. No answer channel exists (#66 was
    closed), so an escalation with no ticket sanction waits out the timeout
    and DENIES — a lane must never hang on a human surface until morning. A denial is one
    refused tool call, nothing more: the attempt is not failed, and the lane
    is told to proceed another way or report why the ticket needs the action.
    Only the supervisor's existing wake-human path may ever reach a phone.

Every ruling is appended to a decision log (`AFK_BROKER_LOG`, `broker.jsonl`
in the attempt's run directory), which worker.mjs folds into
verification.json and the wave digest names per lane. Without it a denial
happens and leaves no trace.

The module is deliberately shaped to be unit-testable without a live server:
`brokerRuling` is a pure function of (request, ticket text), `brokerDecide`
layers the park-then-timeout on top with an injectable answer channel, and
`permissionBrokerArgs` builds the argv fragment the herdr runtime appends. The
stdio MCP server in `serve()` is a thin adapter over those three, plus the
decision-log append in `handleRpc` — no network listener; it speaks
newline-delimited JSON-RPC over stdin/stdout.

### `scripts/permission-broker.mjs`: `export const PERMISSION_BROKER_SERVER = "afk-broker";`

The MCP server name and the fully-qualified tool name the CLI is pointed at.
Claude Code addresses an MCP tool as `mcp__<server>__<tool>`, so these two
must stay in lock-step — a test asserts the tool name is derived from the
server name for exactly that reason.

### `scripts/permission-broker.mjs`: `export const ESCALATION_TIMEOUT_MS = 120_000;`

How long an unrulable escalation parks before it times out into a denial. Two
minutes is "briefly" against an overnight run and nowhere near "until
morning"; a project may shorten it via AFK_BROKER_TIMEOUT_MS. It is bounded on
purpose: the whole point of the incident is that a lane must resolve its own
escalation rather than wait on a sleeping human.

### `scripts/permission-broker.mjs`: `const SANCTION_CUES =`

A sentence in the ticket sanctions an action only if it carries one of these
cues. Default-deny is the safety property: the broker approves a narrow,
evidence-backed set and refuses the rest, so a cue list that is too small
only ever fails safe (a legitimate action is refused and retried), never
unsafe (an unsanctioned action approved).

### `scripts/permission-broker.mjs`: `const PROHIBITION_CUES = /(do not|don't|never|must not|forbidden|prohibited|may not)/;`

Prohibition cues veto a sanction even when the subject matches: a ticket that
says "do not touch package.json" must never be read as sanctioning a write to
it because a later sentence happens to say "revert". Checked per-sentence, so
only the sentence that names the subject can veto it.

### `scripts/permission-broker.mjs`: `export const actionSubjects = (request = {}) => {`

The concrete things an action touches, as lower-cased path-like tokens: file
names with an extension (`package.json`, `afk.mjs`) and slash-bearing paths
(`src/foo.ts`, `~/Library/x`). These are what a ticket sentence can plausibly
name; a bare verb like `rm` is not a subject and cannot be matched, which is
why an action with no path subject is unrulable and therefore denied.

### `scripts/permission-broker.mjs`: `return [...new Set(found.map((t) => t.trim()).filter((t) => t.length >= 4))];`

Drop tokens too short or too generic to identify anything (a bare `.md`).

### `scripts/permission-broker.mjs`: `const sentences = corpus.split(SENTENCE_BOUNDARY);`

Sentence boundaries are coarse on purpose: the sanction and its subject must
co-occur closely, so a boundary keeps "revert" from reaching across
paragraphs to bless an unrelated file. The split is on newlines, `;`, and
sentence-ending punctuation FOLLOWED BY SPACE — never a bare `.`, or
`package.json` would be torn into `package` and `json` and never match.

### `scripts/permission-broker.mjs`: `export const brokerDecide = async ({`

The ruling plus the park-then-timeout the incident demands.

A sanctioned action is approved immediately. Anything else waits out
`timeoutMs` and resolves as a plain denial. No answer channel is wired (#66
was closed; the supervisor's wake-human path is the only thing that reaches a
human), so in production the timeout is always what decides. `waitForAnswer`
exists only so tests can prove the timeout wins. It never hangs: the timeout
always fires.

@param {object}   args
@param {object}   args.request
@param {string}   args.ticketText
@param {number}   [args.timeoutMs]
@param {Function} [args.waitForAnswer] injectable answer channel returning a
  Promise<{behavior, message}|null>; used by tests to prove the timeout wins
  over a channel that never answers.

### `scripts/permission-broker.mjs`: `const parked = new Promise((resolve) => {`

The timer is NOT unref'd: it is the whole point of this call that it fires,
and an unref'd timer can be skipped if the loop has nothing else pending —
which would turn "times out into a denial" back into the hang it replaces.

### `scripts/permission-broker.mjs`: `export const brokerToolResult = (decision, request = {}) =>`

The decision rendered to the exact object Claude Code's permission-prompt-tool
contract expects: `{behavior:'allow', updatedInput}` or `{behavior:'deny',
message}`. The input is passed through unchanged on allow — the broker rules
on whether the action may proceed, it does not rewrite it.

### `scripts/permission-broker.mjs`: `export const permissionBrokerArgs = ({`

The argv fragment the herdr runtime appends to a lane's `claude` invocation so
its classifier escalations reach this broker instead of a human. Additive: it
does not replace the role's deny-rule `--settings`. The lane runs with
`--strict-mcp-config` (runtime-herdr.mjs `laneAgentStartArgs`), so this
`--mcp-config` is the only MCP server it loads.

Context reaches the server process out-of-band, through env, so nothing
sensitive rides on a command line: `AFK_BROKER_TICKET` is the path to the
lane's rendered prompt file (ticket body + ledger), which the server reads
when it must rule. `AFK_BROKER_LOG` is `broker.jsonl` beside that prompt —
the attempt's run directory, where worker.mjs reads it back.

### `scripts/permission-broker.mjs`: `const readTicketText = () => {`

The stdio MCP server. A thin adapter over the three functions above; it holds
no logic of its own so the tests exercise the logic directly. Newline-
delimited JSON-RPC 2.0 over stdin/stdout, which is the MCP stdio transport —
no network socket is ever opened.

### `scripts/permission-broker.mjs`: `const logDecision = (logPath, entry) => {`

One line per ruling. A log that cannot be written must never change the
ruling, so every write error is swallowed.

### `scripts/permission-broker.mjs`: `} catch {}`

the ruling stands whether or not it was recorded

### `scripts/permission-broker.mjs`: `if (id === undefined || id === null) return null;`

Notifications (no id) get no response; unknown requests get an error.

### `scripts/permission-broker.mjs`: `return;`

a partial or non-JSON line is not ours to answer

### `scripts/permission-broker.test.mjs`: `import test from "node:test";`

scripts/permission-broker.test.mjs — the runner-owned permission endpoint
(incident #53). No test here spawns a real agent, opens a socket, or reaches a
human surface: the ruling is a pure function, the timeout is driven by an
injected answer channel, and the argv is asserted as data.

### `scripts/permission-broker.test.mjs`: `const SANCTIONING_TICKET = [`

The incident's own example, rendered the way a lane prompt would carry it:
the ticket REQUIRES a fail-first demonstration that reverts a manifest.

### `scripts/permission-broker.test.mjs`: `const ticket = "Revert your change to show it red. Do not modify package-lock.json under any circumstance.";`

The ticket names package-lock.json only to forbid it; "revert" elsewhere
must not reach across to bless it.

### `scripts/permission-broker.test.mjs`: `const neverAnswers = () => new Promise(() => {});`

An answer channel that NEVER answers — the human is asleep. The broker must
still return, on its own timeout, as a denial.

### `scripts/permission-broker.test.mjs`: `const watchdog = new Promise((_, reject) =>`

Test-side watchdog: if the broker fails to time out, this fires first and
fails the test loudly rather than letting it hang the suite.

### `scripts/permission-broker.test.mjs`: `assert.equal("failedAttempt" in decision, false);`

Nothing reads a failed-attempt flag, and telling the lane its attempt
failed invites it to report failure over one refused tool call (#53).

### `scripts/permission-broker.test.mjs`: `timeoutMs: 10_000,`

long park; a ruled action must not wait on it

### `scripts/permission-broker.test.mjs`: `assert.equal(argv[argv.indexOf("--effort") + 1], "high");`

The lane runs at the role's effort, as the direct runtime's `--effort` does.
Without it a herdr lane silently ran at the CLI default.

### `scripts/permission-broker.test.mjs`: `assert.ok(argv.includes("--settings"));`

The broker is additive, not a replacement: the deny-rule settings survive.

### `scripts/permission-broker.test.mjs`: `assert.ok(argv.includes("--strict-mcp-config"));`

--strict-mcp-config: the broker is the lane's ONLY MCP server. The
operator's own servers cost every lane tool definitions and no lane used
them; the broker survives because it is named by --mcp-config.

### `scripts/permission-broker.test.mjs`: `const mcp = JSON.parse(readFileSync(argv[argv.indexOf("--mcp-config") + 1], "utf8"));`

The mcp-config points the server at the broker script with context on env.
It rides a file, not the typed line (#161).

### `scripts/permission-broker.test.mjs`: `assert.equal(server.env.AFK_BROKER_LOG, "/w/lane/broker.jsonl");`

The decision log sits beside the prompt, in the attempt's run directory,
where worker.mjs reads it into verification.json.

### `scripts/permission-broker.test.mjs`: `test("the served broker appends one decision line per tools/call to AFK_BROKER_LOG", async () => {`

The real server process, driven over stdio with its env set the way
`permissionBrokerArgs` sets it: one JSON line per tools/call must land in
AFK_BROKER_LOG, or no denial can ever be observed after the run.

### `scripts/roles.mjs`: `const SUBAGENT_DENY = ['Task'];`

Sub-agents, denied to every role that runs unattended against a deadline.

Measured on epic #23: a builder finished writing its file in the first few
minutes, delegated `node afk.mjs selftest` to a sub-agent via `Task`, and then
sat on "Waiting for task" for 14m53s until the agent deadline killed it —
twice, identically, losing the epic. The check itself takes 27 seconds in that
same worktree; the delegation was the whole cost.

It is also the same rule `denySkills: ['herdr']` already encodes for the same
reason: one ticket, one agent, one sealed worktree. A sub-agent is invisible
to every timeout, token counter and permission profile the runner maintains,
so a lane that spawns one is running work the runner cannot see, cannot cap,
and cannot kill.

### `scripts/roles.mjs`: `const CREDENTIAL_DENY = [`

Credential paths no agent has any business reading, whatever else it may do.

### `scripts/roles.mjs`: `const CREDENTIAL_DENY = [`

Not `~/.infisical`: Claude Code merges `Read(...)` denies into the sandbox's
`filesystem.denyRead`, and a sandboxed `infisical run` with no network serves
secrets from the backup there. Read-denied it fails "No valid login session
found", and every Infisical-wrapped check in a lane or verifier goes red.
`~/.npmrc` read-denied only makes pnpm warn; npm and pnpm still run.

### `scripts/roles.mjs`: `const HOME_EDIT_DENY = [`

Edit-tool denies for the two roles that run under `--dangerously-skip-permissions`.
Bypass removes the layer that refused an out-of-directory `Write`, and the
sandbox never covered `Write`/`Edit` (docs/permissions.md gotcha 6), so these
rules are the only thing between a lane and the operator's home config. Lanes
wrote `~/.claude/projects/*/memory/` in the 2026-08 transcript audit. An
`Edit(...)` deny also covers `Write`, shell `>`/`>>` redirects and `tee`
targets, and holds in bypass mode. Claude Code also merges these into a
rendered sandbox's `filesystem.denyWrite`; nothing sandboxed in a lane writes
there, and the sandbox's allowWrite already leaves all five out.

### `scripts/roles.mjs`: `export const PROJECT_ROOT_GUARD = fileURLToPath(new URL('./project-root-guard.mjs', import.meta.url));`

A builder in its own lane edited the MAIN checkout twice (atlas-workspace task
309, voice-studio task 115), so the implementer's file tools are refused the
whole project root (`permissions.guardProjectRoot`). Nothing a lane must write
lives there: its report is `.afk-report.json` in the lane, its checklist is
under `/tmp`, and `.afk/runs/<task>/` is only READ by it.

A PreToolUse hook, not an `Edit(<root>/**)` deny: Claude Code merges Edit
denies into the sandbox's `denyWrite`, which beats the sandbox's grant of the
shared `<root>/.git` and broke `git add`/`stash`/`checkout` in every linked
worktree lane (`index.lock: Operation not permitted`). Hook decisions do not
reach the sandbox. Sandboxed Bash (herdr lanes) is kept out of the root by
allowWrite; under `--runtime=direct` no sandbox is rendered.
The lanes directory and the lane's own worktree go to the hook too: the own
lane is allowed (even when AFK_WORKTREE_ROOT puts it inside the project), and
every other path under the lanes directory is a sibling and refused. The lane
is fixed here at render time rather than read from the agent's cwd, which
follows every `cd`. Rendered without a lane, the hook refuses every lane.

### `scripts/roles.mjs`: `const DESTRUCTIVE_DENY = [`

Commands that destroy a SHARED resource, denied to every role.

The verifier's cap is its working directory — a disposable checkout nothing
reads back. That holds for files and holds for nothing else. A local
Postgres, a Docker volume, a simulator's data, the developer's own Supabase
stack: none of them live in the cwd, so none of them are protected by it,
and a gate that resets one resets the real thing.

This nearly happened. Every atlas-central closeout reports `pnpm run test:db`
failing because `supabase db reset` could not start a local stack, and the
proposed fix for that class of failure is to give the reviewer network access
(see `sandbox.network` below). Network access does not make `db reset`
safe — it makes it SUCCEED. Whoever grants the network must not thereby also
grant the reset, so the two land together and this half is not optional.

Deny rules outrank allow rules in Claude Code, so a `roles.<name>.gates`
entry cannot re-enable any of these — which is the point: `test:db` may be a
declared gate and still must not be able to drop a database.

### `scripts/roles.mjs`: `denySkills: ['herdr'],`

The herdr skill lets an agent start sibling agents in other panes,
which would break "one ticket, one agent, one sealed worktree" —
and none of the runner's filesystem protections would notice.
docs/notifications-and-agent-scope.md §2, roles table.

### `scripts/roles.mjs`: `sandbox: { allowWrite: [CWD, '/tmp', '/private/tmp', '/var/tmp'] },`

bypassPermissions stays; the sandbox is what actually caps it.

### `scripts/roles.mjs`: `deny: [...CREDENTIAL_DENY, ...SUBAGENT_DENY, ...HOME_EDIT_DENY],`

Not the project root: merging there is its job.

### `scripts/roles.mjs`: `sandbox: null,`

The integrator runs at the project root, where `.claude/` belongs to
the project, not the runner. It gets no sandbox profile for the same
reason it gets no preflight file: the runner must not overwrite a
project's own settings. Its permission profile therefore travels with
the invocation (`settingsArg`), not with a file on disk.

### `scripts/roles.mjs`: `deny: [`

Read-only is enforced here, not promised in the prompt. Three layers,
because each one alone has a hole: the sandbox stops writes the tools
do not mediate, the tool denials stop the tools, and `bypassPermissions:
false` (applied in plan-review.mjs) means the role never gets
`--dangerously-skip-permissions` in the first place —
docs/epic-schema.md: "Only `implementer` and `integrator` need" it.
Bash is denied outright: this role is given the epic and the child
issues in its prompt and has no reason to run a command, and Bash is
the one read tool that can write.

### `scripts/roles.mjs`: `denySkills: ['herdr'],`

docs/notifications-and-agent-scope.md, roles table: no non-supervisor
role gets herdr. This one "runs before any pane exists".

### `scripts/roles.mjs`: `sandbox: { allowWrite: [] },`

An empty allowWrite is deliberate, and it is also NOT what makes this
role read-only. Measured live 2026-08-18 (docs/findings.md 3.2):
`allowWrite` is an allow-list that only WIDENS, so `[]` adds nothing
rather than forbidding everything, and Claude Code's default grant of
the session's working directory stands underneath it. With the deny
list removed, this role wrote straight into the repo root. What holds
here is `deny` — and specifically the `Bash` entry, without which the
Write denial is walked around by a shell redirect.

### `scripts/roles.mjs`: `bypassPermissions: false,`

Only implementer and integrator need to edit files, so only they get
bypass mode (docs/epic-schema.md). Declared on the record, not applied
in plan-review.mjs, so `roleAgent` is the single place that reads it.

### `scripts/roles.mjs`: `deny: [`

Read-only rests on three caps, and the first of them is the CWD, not
the sandbox payload (docs/findings.md 3.2):

  1. WHERE IT RUNS. `sandbox.allowWrite` only ever widens, so omitting
     CWD here does not deny CWD — Claude Code grants the agent's own
     working directory underneath any payload, and this role wrote the
     repository root live through a Bash redirect while every editing
     tool was denied. What closes that is `scripts/worktree.mjs`
     `roleCwd`: the verifier now runs in a disposable detached checkout
     of the branch it reviews, so the default grant lands on a copy
     nothing reads back and the project falls outside every allowWrite
     entry the sandbox does enforce.
  2. the deny rules refuse the editing tools and the Git/gh verbs that
     would move a ref or write to the issue. Real, but tool-shaped: a
     shell redirect is not a command name, so no allowlist of Bash
     verbs would have closed 1 — which is why 1 is solved by cwd.
  3. `bypassPermissions: false` keeps `--dangerously-skip-permissions`
     off the command line entirely (scripts/verifier.mjs reads it;
     `roleAgent` deliberately does not, so the two roles that existed
     before this one keep their byte-identical invocation).

Do not "fix" anything here by widening the sandbox; the cap is the
point, and the cwd is the lever.

docs/epic-schema.md, "Rejected: librarian": the verifier gates the epic
and a gate that can write to the thing it gates is honor-system. The
runner writes the report to the issue and PR; this role never does.

### `scripts/roles.mjs`: `...DESTRUCTIVE_DENY,`

Network access (below) turns several of these from "fails to run" into
"runs and destroys the developer's local stack". See DESTRUCTIVE_DENY.

### `scripts/roles.mjs`: `sandbox: { allowWrite: ['/tmp', '/private/tmp', '/var/tmp'] },`

No CWD entry, on purpose. The implicit grant of the agent's own cwd is
the whole write budget this role gets, and that cwd is a throwaway
checkout — see the note above. Naming CWD here would grant nothing new
and would read as if the project root were meant to be writable.

### `scripts/roles.mjs`: `network: [],`

No host by default. A project that wants its build gates to actually
run in the review sandbox names the hosts in
`roles.verifier.network`, and gets DESTRUCTIVE_DENY with them — see
`networkRules`. The empty default keeps every existing project's
invocation byte-identical.

### `scripts/roles.mjs`: `deny: [`

Unlike the verifier this role MUST write, so the cwd cannot be the cap
— its whole output is a commit on the branch the epic just merged. The
cap is therefore the deny list, and what it denies is everything that
would let this pass leave the local branch or speak for the runner:

  push/merge     it must not land its own fixes anywhere
  checkout/reset it must not move off the branch it was pointed at, or
                 rewrite the merges it is standing on
  gh pr/issue    the runner posts. A fixer that could comment could
                 report a fix it did not make, and the comment is the
                 only thing a human reads before merging.

`git commit` and `git add` are deliberately NOT denied: a fix that is
not committed is a dirty tree the next command refuses.

### `scripts/roles.mjs`: `...SUBAGENT_DENY,`

Same deadline, same trap — and this role runs the project's checks
too, which is exactly what the builder delegated away.

### `scripts/roles.mjs`: `deny: [`

The cwd IS the cap, exactly as it is for the verifier and for the same
reason (docs/findings.md 3.2): Claude Code grants the agent's own
working directory unconditionally and `allowWrite` only ever widens, so
the only reliable way to bound where a role writes is to stand it
somewhere harmless. Here that is the reflections folder itself — the one
directory this role is supposed to write — and the project it just read
is outside every entry below.

Reads are not capped, and must not be: the whole job is reading the
run's artifacts by absolute path.

### `scripts/roles.mjs`: `requiredSkills: ['herdr'],`

Reading panes is its job (see `denySkills: []` below), so the skill trim
must keep `herdr` on even when the project's `roles:` lists say nothing.

### `scripts/roles.mjs`: `deny: [`

Read-only, by the same caps as the verifier — including the cwd cap
that carries the weight: `Bash` is allowed here by necessity and a
shell redirect is not a command name, so the project root is kept out
of reach by running this role in a scratch directory instead
(scripts/worktree.mjs `roleCwd`, docs/findings.md 3.2). Plus two
denials specific to this role, which are the whole authority split
expressed as permissions:

  `Bash(afk:*)` / `Bash(node afk.mjs:*)` — docs/epic-schema.md says the
  supervisor "acts through the same `afk` commands a human would". It
  proposes them; scripts/supervisor.mjs renders the allowlisted ones to
  argv and the RUNNER spawns them. The LLM never executes an action, so
  a hallucinated `afk reset` cannot reach a shell.

  the mutating `herdr` verbs — see `denySkills` below.

### `scripts/roles.mjs`: `'Bash(herdr agent:*)', 'Bash(herdr worktree:*)',`

The read verbs stay: reading a pane is the point. These five are the
ones scripts/runtime-herdr.mjs itself uses to MUTATE the pane layout,
and a supervisor that closes a workspace or sends keys to a lane has
stopped supervising and started scheduling.

### `scripts/roles.mjs`: `denySkills: [],`

THE ONE ROLE THAT KEEPS THE HERDR SKILL.
docs/notifications-and-agent-scope.md, roles table: implementer no,
integrator no, plan-reviewer no, verifier no, `supervisor` **yes** —
"Reading panes is how it answers 'what is 207 doing'". An empty list is
therefore deliberate and is asserted by a test, so a later sweep that
adds 'herdr' to every role for symmetry fails loudly instead of quietly
blinding this one. The escape the deny list closes for lane roles —
starting a sibling agent — is closed here by `Bash(herdr agent:*)`
above instead, because this role has no lane to escape from.

### `scripts/roles.mjs`: `bypassPermissions: false,`

Bash is allowed, unlike plan-reviewer's. This role's whole input is
logs, run state and panes, all of which are read with a command.

### `scripts/roles.mjs`: `sandbox: { allowWrite: ['/tmp', '/private/tmp', '/var/tmp'] },`

No CWD entry: the implicit cwd grant is the whole write budget, and
that cwd is a scratch directory outside the project. `.afk/supervisor/`
is written by the RUNNER around the agent, never by the agent — same
split as the verifier's report, and now enforced by where it runs.

### `scripts/roles.mjs`: `export const skillDenyRules = (role) =>`

Skills go through the same permission system as any other tool. Both forms
are needed: `Skill(herdr)` matches a bare invocation, `Skill(herdr *)` one
carrying arguments. Verified 2026-08-18 (docs/notifications-and-agent-scope.md).

### `scripts/roles.mjs`: `export const gateRules = (config, roleName) => {`

The project's declared gate commands for a role, from `roles.<name>.gates`
in `.afk-setup/config.yaml`, rendered as the two settings that let them run
under `-p`.

A read-only role runs `--permission-mode default` with no one to answer a
prompt, so any command the sandbox cannot hold — `xcodebuild` writing
DerivedData, `xcrun simctl` talking to CoreSimulator — falls through to the
permission flow and is denied. That is how epic #391's verifier ran zero of
six gates. Each listed command becomes:

  - `sandbox.excludedCommands` entries, so it runs outside the sandbox at all;
  - a `Bash(<command>:*)` allow rule, so it is auto-approved once there.

Only the listed prefix is allowed. `xcrun simctl` leaves `xcrun git push`
unsandboxed AND unallowed, which under `-p` is a denial. Deny rules outrank
allow rules in Claude Code, so a gate cannot re-enable a denied verb either.

### `scripts/roles.mjs`: `export const networkRules = (config, roleName, role = null) => {`

The hosts a role may reach, from `roles.<name>.network` in
`.afk-setup/config.yaml`, unioned with the role's own default.

Opt-in by host, never a blanket grant. Measured across seven closeouts on
2026-09-18, network denial accounted for four of roughly fifteen skipped
gates — SPM resolution (`CONNECT 403` on github.com), `next/font` reaching
fonts.googleapis.com, and infisical's `eu.infisical.com`. The other eleven
were FILESYSTEM failures (a `node_modules` symlink outside the writable
roots, `../.atlas-target`, `~/.supabase`) and no amount of network fixes
them, so this is a partial remedy and is documented as one.

An allowlist rather than `network: true` for the obvious reason and one less
obvious one: the verifier reads a branch that agents wrote, so its prompt and
its diff are attacker-influenced in the ordinary prompt-injection sense. A
reviewer with unrestricted egress and the repository in its context is an
exfiltration path; a reviewer that may reach the package registries its build
needs is not.

`gh` stays denied and is deliberately NOT in any default list. The epic and
every child issue are reproduced verbatim in the verifier's own prompt
(prompts/verifier.md), so the Spec axis has the spec without a network call —
and a reviewer that can reach the GitHub API is one `gh pr review` away from
writing to the thing it gates, which is the property docs/epic-schema.md's
"Rejected: librarian" exists to protect.

### `scripts/roles.mjs`: `export const preflightSettings = (role, cwd, config = null) => {`

The settings file the runner owns inside a worktree it created. Highest
precedence scope, so it beats user-level skills and settings.

### `scripts/roles.mjs`: `...(network.length ? { network: { allowedDomains: network } } : {}),`

Absent when no host is allowed, so a role that was never granted
egress renders byte-identically to before this existed.
`network.allowedDomains` is the real key — verified against the
installed Claude Code 2.1.278 binary, which also carries
`deniedDomains`, `allowUnixSockets` and `allowLocalBinding`. An
earlier cut of this wrote `network.allow`, which is not a key the
runtime reads: the payload would have been accepted in silence
and every gate would have stayed exactly as denied as before,
with a config line claiming otherwise.

### `scripts/roles.mjs`: `let hostInventoryMemo = null;`

The part of the profile that must hold wherever the role runs, including in
a directory whose `.claude/` the runner does not own. `claude --settings`
takes a JSON string; deny rules union across scopes, so passing this
alongside a preflight file is safe and additive.

It also carries the context trim (scripts/lane-context.mjs): auto-memory off,
and every plugin and loose skill the role's `roles:` lists do not name
switched off. `inventory` is what this host would load; read once per process
unless a test hands one in.

`AFK_CONTEXT_HOME`, when set, is read as both the home directory and the
project root, so the self-test suite (afk.mjs points it at an empty
directory) never reads the operator's real ~/.claude.

### `scripts/roles.mjs`: `const sandbox = role.permissions.sandbox;`

A sandbox naming CWD can only be rendered where the cwd is known, which is
the preflight file inside a worktree the runner created. A cwd-free sandbox
— every read-only role — has no such worktree: it runs at the project root,
whose `.claude/` belongs to the project and which the runner must not
write. So its whole profile travels on the invocation instead, which is the
only way it reaches the role under `--runtime=direct`.

### `scripts/roles.mjs`: `const carried = role.pane === 'lane' || !sandbox ? (role.permissions.deny ?? []) : [];`

A lane role gets no preflight file under `--runtime=direct`, and a role with
no sandbox (the integrator) never gets one, so for both the invocation is
the only path their deny list has. Deny rules union across scopes, so a
herdr lane that has both carries the same rules twice, harmlessly.
`projectRoot` is the run's checkout, which the guard hook refuses the file
tools; the invocation is the one path that reaches the role on both runtimes.
`lane` is the role's own worktree, the one lane the guard lets it write.

### `scripts/roles.mjs`: `export const CODEX_ROLE_TIERS = {`

Codex has two tiers and every role sits in exactly one of them.

Sol at medium is the reviewing and merging half — plan-reviewer, integrator,
fixer, verifier, supervisor. Luna at max is the half that writes new prose or
new code from a ticket: implementer and reflector.

This table is the ONLY source of a Codex model. The `roles:` block in
.afk-setup/config.yaml carries Claude model names (`claude-fable-5` and
friends), because the same file serves both executables; under Codex those
values are ignored and a project that wants to move a role between tiers
writes `roles.<name>.codex.model` instead, which is validated.

A role missing from here refuses rather than inheriting a default: a new role
whose tier nobody chose is a model choice made by accident.

### `scripts/roles.mjs`: `export const codexSandbox = (role) => {`

The role's filesystem boundary as a Codex sandbox mode. The intent the Claude
permission profile carries maps cleanly: a role that names its own working
directory in `sandbox.allowWrite` is a writer and gets `workspace-write`; a
role whose sandbox never widens to CWD is a reviewer and is capped at
`read-only`. The integrator has no sandbox profile at all (it runs at the
project root, whose `.claude/` the runner must not write) and is a writer.
This mirrors `settingsArg`'s own CWD test, so the two renders of one profile
cannot drift.

### `scripts/roles.mjs`: `` ...codexOverrides(config?.roles?.[role.name]?.codex, `roles.${role.name}.codex`), ``

The project may move a role between tiers, but only through the
Codex-specific key, and only with a value that is a Codex model.

### `scripts/roles.mjs`: `...(role.permissions.bypassPermissions === false ? { bypassPermissions: false } : {}),`

Only the two roles that need to edit files get bypass mode. A role that
sets this explicitly to false never receives
`--dangerously-skip-permissions`; implementer and integrator set nothing
and so keep the invocation Lane F verified byte-identical.

### `scripts/cos/permissions.mjs`: `export const CHECKOUT_VERBS = ["afk epic", "afk merge", "afk cos ask"];`

The verbs an Orchestrator runs from its epic checkout. A Code-tab session reads
that checkout's `.claude/settings.local.json` once, at start, so a file added
later does not help it. 2026-12-05: an Orchestrator started before the file
existed had `afk epic --accept` and its plan-review edits refused.
`afk preflight --cos` checks the file before the chief of staff starts one. It
fails closed: a missing or unreadable file is a refusal, because a refused
`afk epic --accept` at 3 a.m. waits for the owner until morning.

### `scripts/cos/permissions.mjs`: `export const grantsProbe = ({ grants, epic, root, home = homedir() }) => {`

`afk preflight --cos --epic=<n>` reads the open chief-of-staff run's grants
that name `#<n>` and fails when one names a migration, a staging push or a
deploy and no `autoMode.allow` line carries that kind's tag,
`[afk-grant:<kind>]`. The line preflight prints ends in the tag, so pasting it
is what covers the kind; prose that happens to mention staging or deploy does
not. Only `autoMode.allow` counts: a `permissions.allow` Bash rule never tells
the classifier an action is allowed. The grant side fails closed on wording:
any grant for the epic that names a kind counts, negated or not ("No objection
to the migration", "never deploy"), because a false fail costs the owner one
paste and a false pass reopens the incident. "deploy" matches inside a word,
so "redeploy" counts. Only a staging push needs its two words in one sentence,
split at `;`, `!`, `?`, a newline or a dot followed by a space, never at a comma,
colon or bare dot: "push #745, once CI is green, to staging" and "push #745
(branch feat/v1.2) to staging" count, "push the branch; staging later" does not.
It fails open with no open run, no `--epic` or no grant for the epic, because
then there is no grant to quote; `--epic` with no number prints that the check
was skipped. It fails closed when a grant has no tagged line:
gitback #745 sat parked for 7 hours on a refused quoted grant.

### `scripts/cos/permissions.mjs`: `const covers = (entry, verb) => {`

`Bash(afk:*)`, `Bash(afk *)` and `Bash(afk cos *)` cover `afk cos ask`; a bare
`Bash` covers everything. `Bash(afkx:*)` does not cover `afk`: the prefix must
end on a word boundary.
