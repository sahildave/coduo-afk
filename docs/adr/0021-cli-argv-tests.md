# ADR 0021: the CLI dispatcher, herdr launch length and the herdr demo worker

This record covers the reasoning behind the cases in `scripts/argv.test.mjs` and `scripts/herdr-launch-length.test.mjs`, and the herdr demo worker script `scripts/herdr-demo-worker.sh`.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/argv.test.mjs: `import test from "node:test";`

scripts/argv.test.mjs — the runner refuses a flag it does not know.

`afk.mjs` used to split argv into a command and an opaque tail and hand the
tail to the subcommand script verbatim, so `--worktreee`, `--bas=main` and
`--jsonn` all ran happily with the operator's intent silently dropped. The
parser lives in lib.mjs and the accepted-flag table beside the dispatch table
in afk.mjs, so the enforcement point is one place for every subcommand.

Nothing here reaches a model or the network: the end-to-end case dies in
argv parsing, before afk.mjs spawns anything.

### scripts/argv.test.mjs: `const HELP_TEXT_FLAGS = {`

Transcribed by hand from afk.mjs's own help text, which is the contract this
table is derived from: a flag in the table with no help text is a flag no
operator can discover, and fails here.

Hand transcription only ever catches drift between the table and this copy of
it, which is why it covered three subcommands and missed `afk notify`, whose
docs named a `--test` flag no script had ever read. `every accepted flag is
discoverable` below reads HELP_SECTIONS itself and covers all of them.

### scripts/argv.test.mjs: `const documentedFlags = (command) =>`

The flags in HELP_SECTIONS[command], as an operator reading `afk <cmd> --help`
would find them. Prose in one section can name another command's flag, so this
is used in one direction only: table -> help text.

The other direction is covered by `synopsisFlags` below, narrowly. Running it
over the whole section would trip on those prose mentions; running it over the
SYNOPSIS lines only — `  <command> <verb> [--flag]`, the left column an
operator reads as "this is what I may type" — does not. `afk stack manifest
--write` shipped documented and refused because nothing checked this way.

### scripts/argv.test.mjs: `const synopsisFlags = (command) =>`

The flags in a section's SYNOPSIS lines: those starting with two spaces and
the command's own name, which is where this manual puts the usage line.

### scripts/argv.test.mjs: `const refusal = (argv, command) => {`

`assert.throws` reports only that something threw, so the message — the whole
point of failing loud — goes unread. Catch it instead.

### scripts/argv.test.mjs: `assert.match(message, /--worktree\b/);`

And the accepted set is printed, because "unknown flag" without the list is
a puzzle the operator has to leave the terminal to solve.

### scripts/argv.test.mjs: `assert.match(refusal(["--bas=main"], "epic"), /--bas\b/);`

A value-form typo is the same mistake and gets the same treatment.

### scripts/argv.test.mjs: `assert.doesNotThrow(`

Regression: epic.mjs's cliEpic reads flag("epic-body") (epic.mjs:1211) to run
an epic from a local body file, but the accepted-flag table omitted it, so the
new fail-loud parser refused a working command. The bug this epic shipped in
the very command that added the parser.

### scripts/argv.test.mjs: `test("every accepted flag is discoverable in its subcommand's help text", () => {`

The drift guard over ALL of COMMAND_FLAGS, not the three transcribed above.
Two subcommands are exempt, and each says why in afk.mjs:
  selftest forwards node's own --test arguments (`null`, not a list);
  start forwards its tail to `afk epic` verbatim, so its contract is epic's
  accepted set, not a list of its own — asserted as that below.

### scripts/argv.test.mjs: `const run = parseArgv(["--task=33", "33.1"], COMMAND_FLAGS.run, { command: "run" });`

A task id reaches the script it was typed for, untouched.

### scripts/argv.test.mjs: `` assert.doesNotMatch(`${result.stdout}${result.stderr}`, /VALIDATE:/); ``

It refused before spawning the subcommand, so nothing downstream ran.

### scripts/argv.test.mjs: `const runAfkAt = (cwd, ...argv) =>`

The cheapest possible invocation should answer the commonest question. Bare
`afk` used to print the ~170-line manual; the question a supervising agent
actually has is "what is happening in this run", and `status` answers it in a
dozen lines.

### scripts/argv.test.mjs: `test("a refused command explains itself on stdout", () => {`

A supervising agent reads stdout. A refusal on stderr reads as a command that
declined with no reason given.

### scripts/argv.test.mjs: `test("a subcommand help prints only that subcommand", () => {`

Discovering one flag on `afk verify` used to cost the whole ~170-line manual,
which a supervising agent pays for in context every time it asks.

### scripts/argv.test.mjs: `test("every dispatched subcommand has a help section", () => {`

A subcommand added to the dispatch table without usage text is one no
operator can discover. `afk <command> --help` exits non-zero on it.

### scripts/argv.test.mjs: `test("verify report output truncates by default", () => {`

The same bound on `afk verify`, whose report is hundreds of lines and used to
be pasted whole into the session that asked for one verdict.

### scripts/argv.test.mjs: `assert.equal(truncateReport("short\nreport"), "short\nreport");`

A report already inside the budget is passed through untouched.

### scripts/argv.test.mjs: `const runCodex = (...argv) =>`

`afk-codex` selects the Codex backend by BEING a second executable, and does
nothing else. If it ever grows a dispatch table of its own, the two drift:
the copy stops gaining commands the day it is made, and the flag enforcement
this whole file exists for covers only one of them.

### scripts/argv.test.mjs: `assert.equal(runCodex("help").stdout, runAfk("help").stdout);`

Same manual, byte for byte: both executables read one HELP_SECTIONS.

### scripts/argv.test.mjs: `const selftest = runCodex("selftest", "--help");`

`selftest` is dispatched — the subcommand `afk-codex selftest` would run.
Asserted through `--help`, which is answered by the shared dispatcher
before anything is spawned, so this costs no test run.

### scripts/argv.test.mjs: `const refused = runCodex("validate", "27", "--jsonn");`

And the same flag enforcement, on stdout, for the same reason.

### scripts/argv.test.mjs: `for (const command of Object.keys(HELP_SECTIONS)) {`

The direction the older guard deliberately does not run, narrowed to the
synopsis so prose cannot trip it. `afk stack manifest --write` shipped
documented in the manual and REFUSED by the flag table, and the suite was
green: a verb that cannot be invoked is the exact failure this branch
exists to stop, arriving in the fix for it.

### scripts/argv.test.mjs: `if (accepted === null || accepted === undefined) continue;`

`null` means "forward anything" — selftest's tail is node's own argv.

### scripts/herdr-launch-length.test.mjs: `import test from "node:test";`

scripts/herdr-launch-length.test.mjs — what a herdr lane types into its pane
(#161).

`herdr agent start --kind claude -- <argv>` types `claude <argv>` into the
pane's shell. Once the standing instruction rode `--append-system-prompt`,
that line was ~4,800 characters; the pane cut it at ~3,150, mid single-quote,
zsh sat in its continuation prompt, and `claude` never started. Every lane
failed with 0 tokens. So the payloads (settings JSON, the standing
instruction, the broker's MCP config) go into files in the lane's run dir and
the pane only ever sees their paths.

Nothing here talks to herdr or a model: the typed line is reconstructed from
the argv exactly as herdr quotes it, and a real `sh` runs it against a fake
`claude` that prints its argv.

### scripts/herdr-launch-length.test.mjs: `const SAFE_LINE = 1024;`

Well under the ~3,150 characters the pane was seen to keep.

### scripts/herdr-launch-length.test.mjs: `` const HOSTILE = `Don't stop. "Quoted" and 'single', a $HOME, a \`tick\`, a \\ backslash,\nand a second line; & | > < * ? ! ~ #end`; ``

Every shell-hostile character a system prompt could carry.

### scripts/herdr-launch-length.test.mjs: `` const typedLine = (argv) => `claude ${argv.slice(argv.indexOf("--") + 1).map(shellQuote).join(" ")}`; ``

The words after `--` are what herdr hands to the pane's shell.

### scripts/herdr-launch-length.test.mjs: `assert.equal(after("--model"), agent.model);`

The short flags are untouched.

### scripts/herdr-demo-worker.sh: `if [ "$1" = "merge" ]; then`

Mock worker for the herdr slice-0 demo (scripts/herdr-demo.mjs).
Runs inside a herdr pane; HERDR_PANE_ID is set by herdr itself.
The completion sentinel lives in this file, not the invocation line,
so `pane wait-output` cannot match the echoed command text.
