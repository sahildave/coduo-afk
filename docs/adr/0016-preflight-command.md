# ADR 0016: `afk preflight` and its tests

This record covers `afk preflight` in `scripts/preflight.mjs` (the on-demand preflight and its `--baseline` gate) and the reasoning behind the cases in `scripts/preflight.test.mjs`.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/preflight.mjs: `import { existsSync } from "node:fs";`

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

### scripts/preflight.mjs: `export const runPreflight = ({`

Every preflight line for `root`, and whether any of them blocks. Seams are
the ones `runAuto` takes, so a test can drive this without a login.

### scripts/preflight.mjs: `export const runBaselinePreflight = async ({`

Run every baseline command on `base` in a throwaway detached worktree, the
way the Runner's baseline gate runs them: the same command list, the same
`runBaselineChecks` (bounded by `baselineTimeoutMs`, process-group kill), the
same Infisical session probe first, under the machine-wide gate lock and
after a quiet host. Two deliberate differences, both toward reporting more:
it does not stop at the first red (each command runs on its own, so a red
`test:db` cannot hide behind a red `test:e2e`), and it skips nothing (the
gate's Rust skip and green-head reuse key on a run's own history).

The worktree is the one a read-only role gets (`createRoleCwd`), with the
project's `worktreeSetup` applied, so `node_modules` links in as in a lane.
It is removed however the run ends; a SIGKILL leaves a `role-cwd-*` that the
next run's `pruneRoleCwds` sweeps.

### scripts/preflight.mjs: `const infisical = infisicalBlocker({ config, env, cwd: root, ...(infisicalProbe ? { probe: infisicalProbe } : {}) });`

Fail CLOSED, as the gate does: an `infisical run` check without a session
can sit on an interactive login prompt.

### scripts/preflight.mjs: `const cwd = makeCwd({ root, key, ref: base, setup: config?.worktreeSetup ?? null, onError: (message) => { makeError = message; } });`

Removed in `finally` even when this answers null: a worktreeSetup step
that threw leaves the `git worktree add` behind (verifier's reachReportAt).

### scripts/preflight.mjs: `` : `PREFLIGHT: baseline red — ${failed} of ${results.length} baselineChecks command(s) failed on a clean worktree of ${at} (gitignored files not listed in worktreeSetup.copy are absent).`); ``

What was proven, and no more: the Runner's gate runs in the epic's own
checkout, whose gitignored files (.env, generated code, caches) a fresh
worktree lacks unless worktreeSetup brings them in. A red here can be
that gap, so it does not claim the gate would halt.

### scripts/preflight.mjs: `const permissions = flags.cos ? permissionsProbe() : null;`

`--cos`: the verbs a chief-of-staff run plans must have standing allow
lines (#227). Checked first, and alone outside a configured checkout: the
chief of staff runs from no particular repo.

### scripts/preflight.mjs: `let tasks = [];`

`--epic=<n>` reads the child tickets, which the UI checks key on (#210).

### scripts/preflight.mjs: `console.log(renderPreflight(report));`

STDOUT for everything, blockers included: an Orchestrator reads stdout.

### scripts/preflight.mjs: `let baseline = null;`

`--baseline`: run whatever the probes above said, so one call reports
every fault there is.

### scripts/preflight.test.mjs: `import { execFileSync, spawnSync } from "node:child_process";`

scripts/preflight.test.mjs — the host probes a run makes before any lane (#180).

harbour #246 needed six launches for four host faults, and a Playwright
`webServer` timed out 13 times on a port another process already held. Each
was found by a failing gate or a dead lane, after a plan review and often a
baseline had been paid for. These tests hold the preflight that finds them
first: a project's own probe commands, the herdr server under the herdr
runtime, and the ports the epic checkout's gates bind.

The harness (`makeRepo`, `fakeClaude`, `runIn`) is copied from
orchestrator-death.test.mjs; the delta is a builder seam that only counts.

### scripts/preflight.test.mjs: `const fakeClaude = (() => {`

The auth probe is the only agent anything here spawns through PATH.

### scripts/preflight.test.mjs: `const countingBuilder = () => {`

A builder that only counts. A `blocked` outcome ends the lane without a
merger; "spawned" is the count, and that is all these tests ask.

### scripts/preflight.test.mjs: `const seen = join(base, "ports-arg.txt");`

The ports command gets the checkout path as its last argument, the way
Harbour derives its ports from a hash of the path.

### scripts/preflight.test.mjs: `let probed = 0;`

`herdr status server` exits 0 when the server is down; only the status line says so.

### scripts/preflight.test.mjs: `const { calls, builder } = countingBuilder();`

And the run itself refuses on it, before any lane.

### scripts/preflight.test.mjs: `` // A stub `infisical` on PATH: `user get token` answers as a CLI with no ``

The Infisical session (#210)

### scripts/preflight.test.mjs: `const stubInfisical = (t, { loggedIn }) => {`

A stub `infisical` on PATH: `user get token` answers as a CLI with no
session does, and every call is counted, so "skipped" is checkable.

### scripts/preflight.test.mjs: `` assert.match(log, /AUTO: Infisical login expired or missing: .*Run `infisical login`, then rerun\./); ``

The preflight probe is #214's (`hostProbes`), one call, one line.

### scripts/preflight.test.mjs: `const code = await runIn(repo, { dag: DAG, explicitTaskId: "401", builder,`

Live at preflight (#214's probe), gone by the gate.

### scripts/preflight.test.mjs: `const { repo } = makeRepo(t, BASE);`

Epic #292 lane #293: afk-claude's selftest went red on cancelled tests,
and its own Infisical tests print the phrase in their TAP output.

### scripts/preflight.test.mjs: `const INFISICAL = { ...BASE, defaultChecks: ["infisical run -- npm test"] };`

Owner checks (#210): the Infisical login and macOS automation, probed
automatically from what the config and the tickets use. Probes are stubbed;
no test runs the real infisical or agent-device.

### scripts/preflight.test.mjs: `assert.deepEqual(preflightBlockers({ ...args, tasks: [TASK] }), []);`

Skipped: no UI ticket, a non-darwin host, or switched off in config.

### scripts/preflight.test.mjs: `if (/pgrep/.test(command)) return { status: 1, stdout: "" }; // TextEdit not running before the probe`

TextEdit not running before the probe

### scripts/preflight.test.mjs: `` assert.match(missing.stdout, /^ {2}"Running `afk cos stop` .*",?$/m); ``

The exact lines to add, as JSON strings ready to paste.

### scripts/preflight.test.mjs: `mkdirSync(join(home, ".afk-claude", "orchestrators"), { recursive: true });`

The owner's file counts as well as the user's settings.

### scripts/preflight.test.mjs: `const fakeBaseline = ({ red = {} } = {}) => {`

--- `afk preflight --baseline`: the whole baseline gate, ahead of a launch ---

Before harbour#583 the base was checked by hand with `test:e2e` alone, green,
while `test:db` was red on `main` too. The gate ran every command and the
epic launched five times. These hold the preflight that runs them all.

### scripts/preflight.test.mjs: `git(repo, "checkout", "-qb", "feat/x");`

The checkout sits on a feature branch: the baseline must read `main`, not it.
