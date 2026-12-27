# 0027: CLI entry points, argv and runner identity

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `afk-codex.mjs`: `import { isMainModule } from "./scripts/lib.mjs";`

AFK Codex — the same runner, resolved against the Codex backend.

There is no dispatcher here on purpose. `main` in afk.mjs owns the command
table, the accepted-flag table and the manual, and this file's whole job is
to say which backend the operator picked by choosing this executable over
`afk`. Copying the dispatcher would produce two of them, and the second one
silently stops gaining commands the day it is copied.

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

### `afk.mjs`: `export const suiteConcurrency = (cores) => Math.max(2, Math.min(3, cores - 1), Math.floor(cores / 2));`

Cap file-level parallelism at half the cores: 26 of the 39 files spawn
child processes, so at the default (one file per core) the suite over-
subscribes and tests with tight deadlines (herdr 8s, fixer 10s) lose
whichever one is scheduled during a load spike — the #98 flake.

A host with four or five cores runs three (#154). At two, the suite left half of a
four-core host idle and took 575 to 680s, so the closeout fix gate killed a green
suite at the 600s `baselineTimeoutMs` default.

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

### `scripts/argv.test.mjs`: `import test from "node:test";`

scripts/argv.test.mjs — the runner refuses a flag it does not know.

`afk.mjs` used to split argv into a command and an opaque tail and hand the
tail to the subcommand script verbatim, so `--worktreee`, `--bas=main` and
`--jsonn` all ran happily with the operator's intent silently dropped. The
parser lives in lib.mjs and the accepted-flag table beside the dispatch table
in afk.mjs, so the enforcement point is one place for every subcommand.

Nothing here reaches a model or the network: the end-to-end case dies in
argv parsing, before afk.mjs spawns anything.

### `scripts/argv.test.mjs`: `const HELP_TEXT_FLAGS = {`

Transcribed by hand from afk.mjs's own help text, which is the contract this
table is derived from: a flag in the table with no help text is a flag no
operator can discover, and fails here.

Hand transcription only ever catches drift between the table and this copy of
it, which is why it covered three subcommands and missed `afk notify`, whose
docs named a `--test` flag no script had ever read. `every accepted flag is
discoverable` below reads HELP_SECTIONS itself and covers all of them.

### `scripts/argv.test.mjs`: `const documentedFlags = (command) =>`

The flags in HELP_SECTIONS[command], as an operator reading `afk <cmd> --help`
would find them. Prose in one section can name another command's flag, so this
is used in one direction only: table -> help text.

The other direction is covered by `synopsisFlags` below, narrowly. Running it
over the whole section would trip on those prose mentions; running it over the
SYNOPSIS lines only — `  <command> <verb> [--flag]`, the left column an
operator reads as "this is what I may type" — does not. `afk stack manifest
--write` shipped documented and refused because nothing checked this way.

### `scripts/argv.test.mjs`: `const synopsisFlags = (command) =>`

The flags in a section's SYNOPSIS lines: those starting with two spaces and
the command's own name, which is where this manual puts the usage line.

### `scripts/argv.test.mjs`: `const refusal = (argv, command) => {`

`assert.throws` reports only that something threw, so the message — the whole
point of failing loud — goes unread. Catch it instead.

### `scripts/argv.test.mjs`: `assert.match(message, /--worktree\b/);`

And the accepted set is printed, because "unknown flag" without the list is
a puzzle the operator has to leave the terminal to solve.

### `scripts/argv.test.mjs`: `assert.match(refusal(["--bas=main"], "epic"), /--bas\b/);`

A value-form typo is the same mistake and gets the same treatment.

### `scripts/argv.test.mjs`: `assert.doesNotThrow(`

Regression: epic.mjs's cliEpic reads flag("epic-body") (epic.mjs:1211) to run
an epic from a local body file, but the accepted-flag table omitted it, so the
new fail-loud parser refused a working command. The bug this epic shipped in
the very command that added the parser.

### `scripts/argv.test.mjs`: `test("every accepted flag is discoverable in its subcommand's help text", () => {`

The drift guard over ALL of COMMAND_FLAGS, not the three transcribed above.
Two subcommands are exempt, and each says why in afk.mjs:
  selftest forwards node's own --test arguments (`null`, not a list);
  start forwards its tail to `afk epic` verbatim, so its contract is epic's
  accepted set, not a list of its own — asserted as that below.

### `scripts/argv.test.mjs`: `const run = parseArgv(["--task=33", "33.1"], COMMAND_FLAGS.run, { command: "run" });`

A task id reaches the script it was typed for, untouched.

### `scripts/argv.test.mjs`: `` assert.doesNotMatch(`${result.stdout}${result.stderr}`, /VALIDATE:/); ``

It refused before spawning the subcommand, so nothing downstream ran.

### `scripts/argv.test.mjs`: `const runAfkAt = (cwd, ...argv) =>`

The cheapest possible invocation should answer the commonest question. Bare
`afk` used to print the ~170-line manual; the question a supervising agent
actually has is "what is happening in this run", and `status` answers it in a
dozen lines.

### `scripts/argv.test.mjs`: `test("a refused command explains itself on stdout", () => {`

A supervising agent reads stdout. A refusal on stderr reads as a command that
declined with no reason given.

### `scripts/argv.test.mjs`: `test("a subcommand help prints only that subcommand", () => {`

Discovering one flag on `afk verify` used to cost the whole ~170-line manual,
which a supervising agent pays for in context every time it asks.

### `scripts/argv.test.mjs`: `test("every dispatched subcommand has a help section", () => {`

A subcommand added to the dispatch table without usage text is one no
operator can discover. `afk <command> --help` exits non-zero on it.

### `scripts/argv.test.mjs`: `test("verify report output truncates by default", () => {`

The same bound on `afk verify`, whose report is hundreds of lines and used to
be pasted whole into the session that asked for one verdict.

### `scripts/argv.test.mjs`: `assert.equal(truncateReport("short\nreport"), "short\nreport");`

A report already inside the budget is passed through untouched.

### `scripts/argv.test.mjs`: `const runCodex = (...argv) =>`

`afk-codex` selects the Codex backend by BEING a second executable, and does
nothing else. If it ever grows a dispatch table of its own, the two drift:
the copy stops gaining commands the day it is made, and the flag enforcement
this whole file exists for covers only one of them.

### `scripts/argv.test.mjs`: `assert.equal(runCodex("help").stdout, runAfk("help").stdout);`

Same manual, byte for byte: both executables read one HELP_SECTIONS.

### `scripts/argv.test.mjs`: `const selftest = runCodex("selftest", "--help");`

`selftest` is dispatched — the subcommand `afk-codex selftest` would run.
Asserted through `--help`, which is answered by the shared dispatcher
before anything is spawned, so this costs no test run.

### `scripts/argv.test.mjs`: `const refused = runCodex("validate", "27", "--jsonn");`

And the same flag enforcement, on stdout, for the same reason.

### `scripts/argv.test.mjs`: `for (const command of Object.keys(HELP_SECTIONS)) {`

The direction the older guard deliberately does not run, narrowed to the
synopsis so prose cannot trip it. `afk stack manifest --write` shipped
documented in the manual and REFUSED by the flag table, and the suite was
green: a verb that cannot be invoked is the exact failure this branch
exists to stop, arriving in the fix for it.

### `scripts/argv.test.mjs`: `if (accepted === null || accepted === undefined) continue;`

`null` means "forward anything" — selftest's tail is node's own argv.

### `scripts/lib.mjs`: `import { parseYamlSubset } from "./epic-spec.mjs";`

The config is YAML; `epic-spec.mjs` imports nothing, so this cannot cycle.

### `scripts/lib.mjs`: `export const runnerRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");`

Where the runner itself is installed, as opposed to the project it is run
against. `root` is the project; this is the checkout holding `prompts/`,
`plugin-roles.yaml` and `scripts/`. Kept here because three modules need it
and three copies of the same `fileURLToPath` dance is how they drift.

### `scripts/lib.mjs`: `export const RUNNER_VERSION = "2.0.0";`

The version of THIS RUNNER — the orchestrator, its report shapes, its config
semantics and its CLI. Deliberately NOT `SPEC_VERSION` in epic-spec.mjs, which
versions the `afk:` block inside an epic issue body and is a different thing on
a different clock. v2 changed how the runner reads `maxParallel` and what it
writes into its reports; it changed nothing about the block an epic author
types, so every version-1 epic still validates. Bumping the two together would
refuse every existing epic in every repo for no reason. See CHANGELOG.md.

### `scripts/lib.mjs`: `export const isMainModule = (metaUrl) => {`

Is this module the file `node` was actually invoked with?

Every CLI in this repo used to gate its argument parsing on
``import.meta.url === `file://${process.argv[1]}` ``. That looks equivalent
and is not: it compares two *spellings of a path*, and a script reached
through a symlink is spelled two ways. macOS `/tmp` → `/private/tmp` is the
everyday case — `node /tmp/checkout/scripts/epic.mjs epic 255` loads the
module, fails the string comparison, never runs the CLI block, and exits 0
having printed nothing. That reads as a command that did nothing rather than
one that never started, which is a debugging cycle every time.

`realpathSync` on both sides compares the file, not the route taken to it.

Returns false rather than throwing in the two cases where there is no
comparison to make: no `argv[1]` at all (`node -e`, `node --eval`), and a path
that cannot be resolved. Neither can be the entry point, and a helper that
throws while deciding whether to start a CLI is worse than the bug it fixes.

@param {string} metaUrl the caller's `import.meta.url`

### `scripts/lib.mjs`: `export const currentRepo = (root) => {`

`owner/name` for the checkout at `root`, or null when `gh` cannot say.

One definition, because three files needed it and two had already grown their
own copy (docs/findings.md 5.4 is the same lesson about AUTH_ERROR_RE).

### `scripts/lib.mjs`: `export const die = (message) => {`

Stdout, not stderr: a supervising agent reads stdout, and a refusal it never
sees is a command that declined with no reason. Exit 1 is unchanged.

### `scripts/lib.mjs`: `export const parseArgv = (argv, accepted, { command = "" } = {}) => {`

Parse a subcommand's argv tail against the flags that subcommand accepts, and
refuse anything else by name.

The runner used to forward argv to a subcommand script verbatim, so a typo
reached a script that never looked for it and was silently ignored:
`--worktreee`, `--bas=main` and `--jsonn` all ran happily, the operator's
intent dropped, the only evidence the result being wrong. This is the same
class of silence as a wrong base branch, and the fix is the same shape — fail
loud, naming both the flag typed and the flags that exist.

Value binding stays with each script, deliberately. `--repo owner/name` and
`--repo=owner/name` are both live in this runner, and the space form is
ambiguous with a positional (`afk epic --worktree 27`); every script already
resolves that ambiguity its own way, and re-deciding it here would change
behaviour this parser exists only to guard. So a space-form value stays in
`positional` and `flags` records the flag as `true`.

@param {string[]} argv          the argv tail, command word already removed
@param {Iterable<string>} accepted  flag names WITHOUT the leading `--`
@param {{command?: string}} [options]  the subcommand's name, for the message
@returns {{flags: Record<string, string|true>, positional: string[]}}

### `scripts/lib.mjs`: `if (!arg.startsWith("--")) {`

Only `--name` is a flag here. A bare `-` or `-v` is left to the script:
this runner has no short options, and treating one as a flag would refuse
arguments that work today.

### `scripts/root-flag.test.mjs`: `import test from "node:test";`

scripts/root-flag.test.mjs — `afk reset|salvage --root=<epic checkout>` runs
against that checkout, so an Orchestrator never needs `cd <epic> && afk ...`.
A `cd` outside its working directories sends the whole command to the
auto-mode classifier, which refused `afk salvage 548` on 2026-10-12; a bare
`afk ... --root=` matches the Orchestrator profile's `Bash(afk:*)`.

### `scripts/root-flag.test.mjs`: `assert.match(r.stdout, /task 548 is passed; there is nothing to salvage/, r.stdout + r.stderr);`

Only the state under --root knows task 548; the current directory has none.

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

### `scripts/start.test.mjs`: `import test from "node:test";`

scripts/start.test.mjs — `afk start`, the one-terminal-per-epic launcher.

**No test here spawns a real `claude` session or a real orchestrator.** The
two things that would are seams on `startCommand`: `openSession` and
`spawnEpic`, both injected. The one test that spawns a real process is
`the orchestrator outlives the process that started it`, which is the whole
point of the command and cannot be faked — it runs a throwaway Node script as
the stand-in orchestrator and asserts on the process table after its parent
has exited.

### `scripts/start.test.mjs`: `const fakeSpawn = (calls, { alive = () => true, reports = null } = {}) => (options) => {`

A `spawnEpic` that pretends the orchestrator started and stayed up. `reports`
is what that orchestrator writes to `.afk/state.json` once it is up — written
at spawn time, after `startCommand` has taken its launch timestamp, exactly
as a real run does.

### `scripts/start.test.mjs`: `writeFileSync(join(root, ".afk", "orchestrator.lock"), "999999999\n");`

A pid that cannot exist: exceeds every platform's pid_max.

### `scripts/start.test.mjs`: `dashboard: { port: 4137, pid: 9, startedAt: new Date().toISOString() },`

The port the dashboard layer resolved — not one this command chose.

### `scripts/start.test.mjs`: `const outcome = await awaitRun({`

And with no fresh report, the wait times out as "pending" rather than
printing the old port as if the new run had claimed it.

### `scripts/start.test.mjs`: `const skippedReport = () => ({`

A run whose dashboard failed to start carries on without one (#277). It
reports that in `dashboardSkipped`, and `afk start` must read it as started:
not wait out its 120 s as STILL STARTING, and not call a run that has since
finished "exited before it reported a dashboard ... It refused or failed".

### `scripts/start.test.mjs`: `writeFileSync(`

Stands in for epic.mjs: records that it ran, then stays up long enough to
be observed after its parent is gone.

### `scripts/start.test.mjs`: `assert.notEqual(pgid(pid), pgid(process.pid));`

And it is in its own process group, so the terminal's SIGHUP misses it.

### `scripts/start.test.mjs`: `const deadline = Date.now() + 10_000;`

The parent exits without waiting, so the orphan may still be booting Node.
Give it a deadline rather than reading the marker on the first tick.

### `scripts/start.test.mjs`: `test("the session CLI is the one the entry point selected", () => {`

--- the two entry points ---------------------------------------------------

`afk start` and `afk-codex start` are this same file. Which CLI it checks for
and opens is the whole difference, and it arrives in `AFK_BACKEND` — set by
afk.mjs on every subcommand it spawns. Before this, `afk-codex start` refused
on a missing `claude` and then opened a Claude session to watch a Codex run.

### `scripts/start.test.mjs`: `assert.equal(sessionCli(undefined), "claude");`

Absent means Claude, like every other backend read in this runner.

### `scripts/start.test.mjs`: `onPath: (command) => { calls.push(command); return command === "codex"; },`

The recorded argument is what makes this a real assertion: a check that
only counted calls would pass with `claude` hardcoded.

### `scripts/cloud.mjs`: ``console.error(`CLOUD: ${error.message}`);``

`afk cloud` refuses on stderr, unlike the dispatcher and `afk start`. Its stdout is the
JSON body an agent passes on, so nothing but that body may reach it. It reads
the repository from the git remote, not through `currentRepo` in lib.mjs,
because that one calls the GitHub API and this verb calls none.
