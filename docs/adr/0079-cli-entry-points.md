# CLI entry point decisions

Decisions recorded from the comments in the runner's command-line entry points (`afk.mjs`, `scripts/start.mjs`, `scripts/run.mjs`) and their tests. Each entry names the source file and quotes the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were swept out.

### `scripts/run.mjs`: `import { spawnSync } from 'node:child_process';`

Explicit one-task entry point, including human-gated tasks. It deliberately
uses the same worktree → builder → integration pipeline as auto.mjs.

### `scripts/run.mjs`: `let dag;`

Route the file through the same DAG boundary the run itself uses. Reading it
raw was a bug: `checks` and `allowedPaths` are legally absent on a task, so
`task.allowedPaths.join(' ')` died with a TypeError on exactly the DAG shape
the `afk:` block produces. normalizeDag resolves both and refuses an
ungateable task by id, so --dry-run now predicts what the run would do.

### `afk.mjs`: `import { BACKEND_ENV, RUNNER_VERSION, isMainModule, parseArgv, resolveBackend } from "./scripts/lib.mjs";`

Every command now pays for lib.mjs, because every command is argv-checked
before it is spawned. `SPEC_VERSION` stays dynamic below: only `version`
needs it.

### `afk.mjs`: `review: ["review.mjs"],`

The plan reviewer and the ticket reviewer on their own; `plan`/`ticket`
ride in as the first positional, as `wave`'s verbs do.

### `afk.mjs`: `wave: ["wave.mjs"],`

`wave` is a verb group, not a command: the sub-verb rides in as the first
positional, so `wave.mjs` owns the `validate`/`run` split and the flag
table below stays one entry.

### `afk.mjs`: `cos: ["cos.mjs"],`

The chief of staff's CLI (#226), with the closeout's `fate` and `land`
and the machine-wide `hub`.

### `afk.mjs`: `export const COMMAND_FLAGS = {`

The flags each subcommand accepts, beside the dispatch table because one
enforcement point covers every subcommand and a table per script is how the
enforcement rots. Derived from the help text below: a flag here with no help
text is a flag no operator can discover, and scripts/argv.test.mjs fails on
the drift for the commands it covers. `null` means "forward anything", and
exists for `selftest` alone, whose tail is node's own `--test` arguments.

### `afk.mjs`: `start: ["repo", "base", "runtime", "worktree", "instructions", "task", "accept", "force", "delegate", "delegate-condition", "delegate-evidence", "delegated", "waive-user-facing", "epic-body", "unattended"],`

`start` forwards its tail to `afk epic` verbatim, so its accepted set is
epic's; anything else would refuse in the child process, after the detach.

### `afk.mjs`: `auto: ["dag", "base", "task", "runtime", "instructions", "accept", "force", "epic-base", "refresh-auth"],`

The dev/test entry points. `auto` and `run` take flags the help text
summarises rather than lists (`--instructions=`, `--epic-base=`,
`--refresh-auth`, `--dry-run`): they are read by scripts/auto.mjs and
scripts/run.mjs today, and refusing them here would break working commands.

### `afk.mjs`: `const ROOT_AS_CWD = new Set(["reset", "salvage"]);`

Commands whose `--root=<path>` is handled here: the script runs with that
directory as its cwd, so an Orchestrator runs `afk salvage 548 --root=<epic
checkout>` bare instead of `cd <epic> && afk ...`. A cd outside its working
directories takes the command out of allow-rule matching and to the auto-mode
classifier, which refused `afk salvage 548` on 2026-10-12. `afk merge` reads
its own --root and is not listed.

### `afk.mjs`: `const DASHDASH_TAIL = new Set(["cos"]);`

Commands whose tail after `--` is another program's argv (`afk cos run --ttl=5
--purpose=x -- sleep 60`): only the part before `--` is checked against the
flag table, and the script receives everything.

### `afk.mjs`: `export const HELP_SECTIONS = {`

Per-subcommand usage, keyed by `commands` above. `afk verify --help` prints
this one section; the manual is ~170 lines and discovering one flag used to
cost all of them, which a supervising agent pays for in context every time.
A key here with no entry is a subcommand no operator can discover, and
scripts/argv.test.mjs fails on it.

### `afk.mjs`: `export const fullHelp = () =>`

`afk help` stays the whole manual: the index does not stop being useful
because the sections became addressable.

### `afk.mjs`: `const EXECUTABLES = { claude: "afk-claude", codex: "afk-codex" };`

The executables' names, keyed by the backend each one selects. Both are this
same file: `afk` is the Claude entry point, `afk-codex.mjs` imports `main`
below and passes the other backend. There is one dispatch table, one flag
table and one manual, because a copied dispatcher is two that drift.

### `afk.mjs`: `export const main = async (argv, { backend } = {}) => {`

The dispatcher. The backend is chosen ONCE, by the executable the operator
ran — `afk` passes nothing (Claude), `afk-codex` passes "codex" — and rides
into every subcommand this spawns in `AFK_BACKEND`, where `resolveBackend`
reads it back. That env var is the single source of truth: an omitted
`backend` here falls through to it, so a nested `afk.mjs` — a wave's `auto`,
say — inherits the parent's choice instead of silently resetting to Claude.

### `afk.mjs`: `const selectedBackend = resolveBackend(backend);`

Resolve against AFK_BACKEND when the caller passed nothing, and fail here —
before anything is spawned — on a backend nobody implements.

### `afk.mjs`: `const [command = "status", ...args] = argv;`

Bare `afk` runs `status`, not `help`: the commonest question about a run is
"what is happening", and the manual is ~170 lines of context that answers
it with something else. `help`, `--help` and `-h` still print the manual.

### `afk.mjs`: `if (command === "version" || command === "--version" || command === "-v") {`

Both versions, always, because they are two clocks and reading one as the other
is the mistake this command exists to prevent: the RUNNER is 2.x, the `afk:`
block schema an epic author types is still version 1. `SPEC_VERSION` is
imported dynamically so no other command pays for epic-spec.mjs.

### `afk.mjs`: `if (!selected) {`

Refusals go to STDOUT, like `afk start`'s: a supervising agent reads stdout,
and a decline it cannot see is a command that failed for no stated reason.
The exit status is unchanged — only the channel moves.

### `afk.mjs`: `if (args.includes("--help") || args.includes("-h")) {`

`afk <command> --help` prints that command's section and nothing else, and
is answered here rather than by the subcommand script: every script would
otherwise need its own flag, and the ones that have none would print the
manual or nothing. Checked before the flag table, which does not list
`--help` for anybody.

### `afk.mjs`: `if (!section) {`

A dispatched command with no usage text is undiscoverable. Say so and
exit non-zero rather than printing an empty help that reads as success.

### `afk.mjs`: `const acceptedFlags = COMMAND_FLAGS[command];`

Fail loud on a flag this subcommand does not know, BEFORE anything is
spawned: a typo forwarded verbatim is silently ignored by the script that
receives it, and the run proceeds with the operator's intent dropped.

### `afk.mjs`: `const script = SUBCOMMAND_SCRIPTS[command]?.[args[0]] ?? defaultScript;`

`afk measure backfill` writes rows (measure.mjs); `dashboard` and `report`
read them back (measure-report.mjs). One verb group, two scripts.

### `afk.mjs`: `const scriptsDir = resolve(here, "scripts");`

`afk selftest` runs the whole suite: the main harness plus every
scripts/*.test.mjs file, so a new test file is picked up by adding the file.

### `afk.mjs`: `const suiteWorktrees = testFiles`

Lane worktrees live outside the repo (see worktree.mjs `worktreeRoot`), so a
test that builds a throwaway repo in $TMPDIR still writes lanes into the real
~/.afk-claude/worktrees. Removing the temp repo does not remove them, and they
are keyed by a path that will never exist again — thousands of orphans built up
this way. Point the whole suite at one directory the suite itself deletes.

### `afk.mjs`: `const env = { ...process.env, [BACKEND_ENV]: selectedBackend };`

The backend travels to the subcommand in the environment: every script
under scripts/ is shared by both executables, and this is the one channel
that reaches them all without a flag on each.

### `afk.mjs`: `if (env.COMPACT_ADVISER_DISABLE === undefined) env.COMPACT_ADVISER_DISABLE = "1";`

Unattended lanes have no human to read a "run /compact" hint, and their
transcripts (private-repo code) should not ship to TypeSafe. Disable the
compact-adviser plugin for the runner and every lane it spawns
(worker.mjs inherits this env verbatim). Only defaulted, so an explicit
COMPACT_ADVISER_DISABLE in the launch environment still wins.

### `afk.mjs`: `env.AFK_TEST_HOME = join(suiteWorktrees, "home");`

A test that clears both overrides to measure the default layout, or a
child that drops them, falls back to the home's ~/code/worktrees.
worktree.mjs swaps the real home for this one under the test runner.

### `afk.mjs`: `env.AFK_MEASURE_ROOT = join(suiteWorktrees, "measure");`

A test that reaches a launch or close must not append a row to the
runner's real docs/measure (scripts/measure.mjs).

### `afk.mjs`: `env.AFK_PLAN_REVIEW_STORE = join(suiteWorktrees, "plan-review");`

The plan reviewer's carry-forward store (scripts/plan-review.mjs) lives
under ~/.afk-claude; a test's refusing finding must not reach the real
one, nor carry into another test's review.

### `afk.mjs`: `env.AFK_CONTEXT_HOME = join(suiteWorktrees, "context-home");`

The lane context trim reads the host's plugins, skills and CLAUDE.md
files (scripts/lane-context.mjs). Under the suite that host is an empty
directory, so no assertion depends on what this machine has installed.

### `afk.mjs`: `env.AFK_GATE_LOCK_DIR = join(suiteWorktrees, "gate-lock");`

The machine-wide gate lock (scripts/gate-lock.mjs) lives in the runner's
home. A suite gate must neither wait on a real epic's gate nor hold one up.

### `afk.mjs`: `env.AFK_TRANSCRIPTS_ROOT = join(suiteWorktrees, "transcripts");`

Every dashboard a suite test starts warms its lanes view by reading the
Claude transcripts (scripts/usage.mjs) and rewriting the lanes cache
(scripts/lanes.mjs). Not this machine's ~15k transcripts, nor its cache.
The directory need not exist: a missing root scans as empty.

### `afk.mjs`: `env.AFK_COS_ROOT = join(suiteWorktrees, "cos");`

The chief of staff's store (scripts/cos/store.mjs): a suite test must
never open, read or close a real run.

### `afk.mjs`: `env.AFK_QUIET_HOST_LOAD = "off";`

Nor wait for the host to quiet (#223): the suite's own parallel files are
the load. A test that exercises the wait sets its own threshold.

### `afk.mjs`: `env.AFK_MAX_LANES_MACHINE = "off";`

Nor count or gate lanes machine-wide: the suite's parallel runners would
count each other's lanes. (AFK_GATE_LOCK_DIR above already keeps the
lanes directory off ~/.afk-claude.)

### `afk.mjs`: `delete env[BACKEND_ENV];`

The self-test suite asserts BOTH backends explicitly, so it must not be
reconfigured by whichever executable launched it — otherwise
`afk-codex selftest` would fail every Claude command assertion, and the
Claude backend would go untested exactly when it was changed.

### `afk.mjs`: `delete env.RUNNER_TASK_ID;`

A lane or fixer running the suite carries its own RUNNER_TASK_ID, which
trips auto.mjs's "--accept inside a lane" refusal in every test that
spawns the runner. The suite is not a lane; its children must not be one.

### `afk.mjs`: `delete env.TYPESAFE_API_KEY;`

The tier router (#294) asks Jev about every ticket when this key is set,
so a suite run on a machine that has it would reach the real service
and route every test's lanes. The suite stays offline; a test that
exercises the router passes its own key and a fake transport.

### `afk.mjs`: `["--test", '--test-concurrency=${Math.max(2, Math.floor(availableParallelism() / 2))}', ...testFiles, ...args]`

Cap file-level parallelism at half the cores: 26 of the 39 files spawn
child processes, so at the default (one file per core) the suite over-
subscribes and tests with tight deadlines (herdr 8s, fixer 10s) lose
whichever one is scheduled during a load spike — the #98 flake.

### `scripts/start.mjs`: `import { spawn, spawnSync } from "node:child_process";`

scripts/start.mjs — one terminal, one epic.

`afk start <issue>` is the one-terminal-per-epic workflow as a command: it
starts the epic's orchestrator so that it OUTLIVES this terminal, waits until
the run has told it what it actually got, prints the run's identity, and then
drops the human into an interactive `claude` session in the same checkout so
there is always an agent to ask about the run.

Three decisions worth stating, each from a run that went wrong:

 1. **The orchestrator is spawned detached, not inherited.** `afk epic <n>`
    IS the orchestrator — epic.mjs calls `runAuto` in-process, there is no
    second hop — so a multi-hour run started from inside a Claude session is
    a child of that session and dies with it (epic-5 §7). `detached: true`
    puts it in its own process group (POSIX `setsid`), so the terminal's
    SIGHUP on close does not reach it, and `unref()` lets THIS process exit
    without waiting. Assumption: POSIX. No `nohup`, no `screen`, no daemon.

 2. **The dashboard port is read back, never chosen here.** Four of six
    agents in one night lost time to a fixed default port colliding across
    concurrent checkouts. Whatever resolves the port — the `PORT` env var,
    derivation from the checkout, auto-selection on collision — lives in
    scripts/dashboard-process.mjs and is recorded by scripts/auto.mjs at
    `.afk/state.json` → `dashboard.port`. This file reads that field and
    reports it. It never probes, guesses, or runs `lsof` (epic-4 §1: `lsof`
    raced the check and collided anyway).

 3. **A refusal is printed on STDOUT, here, before anything is spawned.**
    AGENTS.md failure modes #7 and #8: a refusal that only reaches a
    background log reads as a hang, not a rejection.

The session is NOT handed a prompt. The run is already going by the time the
session opens, so a prompt that invoked the `coduo-afk` skill's start verb
would try to start it twice; and the skill lives outside this repo, so
depending on its verbs would make this command break when the skill moves.
The identity block names the commands instead.

### `scripts/start.mjs`: `export const SESSION_CLI = { claude: "claude", codex: "codex" };`

Which CLI this entry point checks for and opens.

`afk start` and `afk-codex start` are the same file; the executable the
operator ran is the whole difference, and it reaches here in `AFK_BACKEND`
(afk.mjs sets it on every subcommand it spawns). Before this, both refused on
a missing `claude` and both opened a `claude` session — so an operator with
only Codex installed could not start a Codex run at all, and one with both
got a Claude session watching a Codex epic.

The interactive session is the CLI's bare invocation for both backends:
`claude` and `codex` each open a TUI in the current directory with no
arguments. This is NOT `codex exec` — that is the non-interactive lane
invocation and belongs in lib.mjs, not here.

### `scripts/start.mjs`: `export const parseStartArgs = (argv) => {`

The issue number, and everything else forwarded verbatim to `afk epic`.
Forwarding rather than re-declaring each flag means `afk start` does not
drift when `afk epic` grows one.

### `scripts/start.mjs`: `const isFlagValue = (index) =>`

A bare `--repo owner/name` puts a non-flag token in the argument list that
is a VALUE, not the issue. epic.mjs guards the same case the same way.

### `scripts/start.mjs`: `export const readRunIdentity = (root, since = 0) => {`

What the run says about itself. Only fields the orchestrator has actually
written are returned; `.afk/state.json` survives between runs, so a
`dashboard` block older than this launch is a PREVIOUS run's port and is
dropped rather than printed as this one's.

### `scripts/start.mjs`: `const skipped = state.dashboardSkipped ?? null;`

A run whose dashboard failed to start carries on without one and says
so here; for `afk start` that is as much "started" as a dashboard is.

### `scripts/start.mjs`: `export const spawnOrchestrator = ({`

Start `afk epic <issue>` as a process this one does not own. Returns the pid
and a liveness probe; the caller polls, it never waits on the child.

### `scripts/start.mjs`: `export const awaitRun = async ({`

Poll until the run reports its dashboard (or that it is carrying on without
one), dies, or runs out of patience.
Validation, branch creation and the draft PR all happen before the dashboard
starts, so this is minutes-scale, not seconds-scale.

### `scripts/start.mjs`: `if (!alive()) return { status: "died", ...identity };`

Liveness is checked AFTER the read, so an orchestrator that reported and
then exited is reported as ready rather than as a death.

### `scripts/start.mjs`: `export const renderIdentity = ({ issue, root, pid, logPath, run, cli = sessionCli() }) => {`

The block the human reads. Named commands, not a claim of success.

### `scripts/start.mjs`: `if (!onPath(cli)) {`

Both refusals come before the spawn on purpose: starting a multi-hour run
and THEN discovering there is no session to watch it from is the worse
half of both failures.

### `scripts/start.mjs`: `startCommand({ argv: process.argv.slice(2) }).then((code) => {`

No top-level `await`: it would leave this module's evaluation pending for
the life of the CLI, which is the deadlock epic.mjs documents at its own
entry point. `process.exitCode`, never `process.exit()` — this process has
written the identity block to a pipe.

### `scripts/finish.test.mjs`: `import { execFileSync } from 'node:child_process';`

`afk finish` pruning, end to end against a real repo: the `worktreeSetup.finish`
hook reaches every lane worktree before it goes (#109).

### `scripts/finish.test.mjs`: `const setup = { finish: ['printf '%s\\n' "$PWD" >> ${JSON.stringify(log)}; echo kept nothing; exit 1'] };`

Exits 1 every time: the first lane's failure must not skip the second's
hook, and neither failure may keep a worktree or throw out of `finish`.

### `scripts/finish.test.mjs`: `assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').sort(), [...lanes].sort(), 'the hook saw each lane as $PWD');`

`base` is realpath'd, so git lists the lanes by the same path the hook saw.

### `scripts/finish.test.mjs`: `assert.deepEqual(renderFinishHooks(hooks), [`

Rendered with the hook's own output, since only the hook knows what it deleted.

### `scripts/finish.test.mjs`: `const { base, main, lanes } = fixture(t);`

Most worktrees are removed mid-run by `removeTaskWorktree`, the moment a
lane integrates. A hook that only ran under `afk finish` would meet the
failed lanes and miss the 14 devices for pruned worktrees the issue counted.
