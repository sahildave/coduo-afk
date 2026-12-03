# Agent invocation: backends, command lines and lane clocks

How `scripts/lib.mjs` builds the Claude and Codex command lines, which agent config keys mean what, and the checklist and time-budget mechanisms around a lane.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/lib.mjs`: `export const looksLikeAuthDeath = (text) =>`

Does this text say the agent's login died?

One policy, one home. Three call sites recognise auth death and each used to
carry its own copy of this regex with a "if either changes, change both"
comment: the herdr runtime scanning a live transcript, the plan reviewer
scanning a finished `-p` run, and the supervisor's deterministic prior. The
copies were justified as "not coupling three layers", but the thing they were
avoiding coupling *is* the shared fact — what a dead session looks like — and
three copies of a fact is how two of them go stale.

Deliberately not exported as a bare regex: a caller could then attach flags
or read `lastIndex` and make one site's scan depend on another's.

@param {string} text transcript, stdout or stderr

### `scripts/lib.mjs`: `const DEFAULT_AGENT = {`

--- agent invocation config ------------------------------------------------
Overridable per project via the `agent` block in .afk-setup/config.yaml.

### `scripts/lib.mjs`: `maxBuilderRetries: 1,`

Retries AFTER the first attempt, so `1` is the two-attempt behaviour every
epic has always had. Raising it is what buys grounded retries
(docs/wave-mode.md §5): attempt 2 and later carry the prior attempts'
failure evidence, which is worth nothing at the default.

### `scripts/lib.mjs`: `const CODEX_DEFAULT_AGENT = {`

The Codex backend's defaults. Deliberately a second record rather than a
patch over DEFAULT_AGENT: the two providers share no flag, and a merged
record is how a Claude model or a `--permission-mode` ends up on a Codex
command line. The per-role model and effort come from `CODEX_ROLE_TIERS` in
scripts/roles.mjs; these are what a role-less caller (the self-tests) gets.

### `scripts/lib.mjs`: `sandbox: "workspace-write",`

Codex's OS-level sandbox is the runtime filesystem boundary, the way the
`--settings` profile is Claude's. `roleAgent` narrows it per role.

### `scripts/lib.mjs`: `approvalPolicy: "never",`

An AFK run is unattended: the agent must never stop to ask a human.

### `scripts/lib.mjs`: `export const BACKEND_ENV = "AFK_BACKEND";`

Which backend this process is running. Set by the executable — `afk` is
Claude, `afk-codex` is Codex — and carried to every subcommand the dispatcher
spawns in the environment, because those scripts are shared by both.

### `scripts/lib.mjs`: `export const resolveBackend = (name = process.env[BACKEND_ENV]) => {`

Fail CLOSED on a backend nobody implements. An unrecognised name must stop
here, before a command is built: the alternative is silently falling back to
Claude and running a whole epic on the provider the operator did not pick.

### `scripts/lib.mjs`: `const CODEX_MODEL_RE = /^gpt-[a-z0-9][a-z0-9.-]*$/i;`

A Codex model name, and nothing else. The pattern's real job is to refuse a
Claude model: `.afk-setup/config.yaml` is shared by both executables, so
`agent.model: claude-opus-5` is the normal contents of a working config and
must never be read as a Codex model.

### `scripts/lib.mjs`: `export const codexOverrides = (spec, where) => {`

The `codex:` sub-block of an `agent:` or `roles.<name>:` entry — the only
place a project may pin Codex's own model and effort. Validated here so a
typo refuses at config load, not at 3am with a lane already dispatched.

### `scripts/lib.mjs`: `const BACKEND_NEUTRAL_AGENT_KEYS = ["timeoutMs", "runtime", "maxBuilderRetries"];`

The keys of an `agent:` block that mean the same thing whoever runs the
agent. Everything else in that block is Claude's (model, effort,
permissionMode, bypassPermissions, command) and is dropped under Codex —
which is what keeps an existing Claude-only config loading for `afk-codex`
instead of refusing, and keeps its values off the Codex command line.

### `scripts/lib.mjs`: `if (agent.command !== SUPPORTED_COMMANDS[resolved])`

Under Codex the command is the backend's, never the config's — a project's
`agent.command: claude` is a Claude-only config that must still load. This
check therefore bites on the Claude path, where the key IS read from the
config, and is an invariant on the other.

### `scripts/lib.mjs`: `if (!Number.isInteger(agent.maxBuilderRetries) || agent.maxBuilderRetries < 0)`

Fails CLOSED, at load time. A quoted `"2"` or a typo'd `2.5` would compare
against an attempt counter by JS coercion and silently give the run a
different retry budget than the operator wrote — a wrong number nobody sees
until 3am is worse than a refusal before the branch is cut.

### `scripts/lib.mjs`: `export const shellQuote = (value) =>`

Keep values supplied by the config as data when the runner builds its
shell command. In particular, model names and paths must not be able to
break out of their argument boundaries.

### `scripts/lib.mjs`: `export const agentProcessName = (taskId) => 'agent-${taskId}';`

Name a spawned worker after the task it is running, so the OS process list,
`ps`, and any log scraper can tell which ticket each agent belongs to — the
two worktree lanes on this machine otherwise show up as identical processes.

### `scripts/lib.mjs`: `const launchPrefix = (nodeBin, taskId, processName) => {`

The shell preamble. `exec -a <name>` sets argv[0] to
the task label without changing which binary runs; RUNNER_TASK_ID carries the
same id into the agent's own environment for hooks or tooling that prefer to
read it there. With no taskId the prefix degrades to just the PATH export, so
callers that do not name their run (e.g. self-tests) still work unchanged.

`exec -a` is a bash builtin flag, not POSIX, and every caller runs this
command under `sh -c`. On macOS /bin/sh is bash and accepts it; on Linux
/bin/sh is usually dash, which reads `-a` as the program to run and exits 127
before any agent starts. So the naming exec happens inside bash, reached by
`exec` (same pid, no extra process): bash's $0 is the label, "$@" the agent's
argv, and the redirections that follow apply to the outer exec and are
inherited.

The runner's own node directory is APPENDED to PATH, so an agent started from
a bare environment (launchd, cron) still finds a `node` for its hooks and its
`#!/usr/bin/env node` shebang. Appended, not prepended: npm installs `claude`
next to `node`, so a prepended node directory silently replaced whichever
`claude` the caller's PATH resolves (the one preflight checked, a newer native
install, a test's fake) with the copy that happens to sit beside node.

### `scripts/lib.mjs`: `export const headSha = (root) => {`

The commit an artifact was produced against, or null.

Every "reuse the report we already have" path needs this. A cached artifact
is only valid for the tree it described, and existence is not that test:
epic #23 reused a review of a branch that had since gained both of the
commits it was reviewing FOR, and posted "the epic delivered nothing" onto a
pull request that had delivered everything.

### `scripts/lib.mjs`: `export const buildAgentCommand = (agent, paths) =>`

The agent invocation, for whichever backend built the `agent` record.

`agentConfig` stamps `backend` onto every record it returns, so the
dispatcher's choice of executable reaches this builder through the config and
not through a flag every caller would have to thread. A record with no
`backend` is Claude's — the auth probe and a handful of tests assemble one by
hand — and a record naming a backend nobody implements refuses here.

### `scripts/lib.mjs`: `const codexAgentCommand = (agent, paths) => {`

Codex's non-interactive JSONL interface. `codex exec` reads the prompt from
stdin and `--json` emits one JSON object per line, the same shape the stream
parser already reads. `--ask-for-approval` is a GLOBAL flag and must precede
the `exec` subcommand. The model and the effort are re-validated here rather
than trusted from the record: the roles that need extra keys assemble their
agent by spreading over `roleAgent`'s result, so this is the last point that
sees the value before it becomes a command line.

### `scripts/lib.mjs`: `const effort = shellQuote(`

Reasoning effort is a Codex config override, not a flag: `-c key=value`
parses the value as TOML and falls back to a literal string.

### `scripts/lib.mjs`: `const dir = cwd ? shellQuote(cwd) : '"$PWD"';`

The working directory is named on the command line, always. Every caller
already runs this string with the lane worktree as the shell's cwd, so
`"$PWD"` IS that worktree — and a caller that knows the directory as data
(herdr, the tests) passes it and gets it quoted literally. `--cd` with no
value at all would leave the boundary implicit, which is what makes a lane
agent's stray edit land in the wrong checkout.

### `scripts/lib.mjs`: `const extraDirs = [...new Set(addDirs.filter(Boolean))]`

Narrow writable paths beyond the workspace, supplied only by call sites
that need them. The verifier gets its scratch report directory. The
integrator and fixer get the Git metadata directories they must write when
committing from a linked worktree. Keeping these off role and agent records
prevents lane builders from inheriting any external writable path.

### `scripts/lib.mjs`: `const DROP_HOST_SESSION_ENV =`

Claude Code's non-interactive JSONL interface, assembled in one place so the
runner and its self-tests cannot drift apart. `-p` with no prompt argument
reads the task prompt from stdin, and `--output-format stream-json` emits
one JSON object per line. `--verbose` is required by the CLI for streaming
JSON under `-p`. Byte-for-byte what it was before the backend split.
The launching Claude session's own variables. A runner started from a Claude
Desktop session (CLAUDE_CODE_ENTRYPOINT=claude-desktop and ~30 more) handed
them to every lane, which then loaded the Desktop tool set: the same one-turn
call opened at 43.4k with them and 29.7k without (15 Nov). Auth and provider
variables stay, and the runner's own come through `--settings` env.

### `scripts/lib.mjs`: `const settings = agent.settings`

`agent.settings` is the role's permission profile as a JSON string (see
`roleAgent` in scripts/roles.mjs). It is NOT a per-role flag on this
builder — this builder is shared by every role and only forwards whatever
profile the role handed it. Absent (self-tests, the auth probe) it adds
nothing.

### `scripts/lib.mjs`: `const resume = agent.resume ? ' --resume ${shellQuote(agent.resume)}' : "";`

Only the closeout verifier's one nudge sets it (scripts/verifier.mjs,
`runVerifier`: a clean exit with no report, waiting or not, #74); every
other command line is unchanged.

### `scripts/lib.mjs`: `const append = agent.appendSystemPrompt`

The standing instruction for unattended roles (`roleAgent`). One quoted
word however many apostrophes the paragraph carries.

### `scripts/lib.mjs`: `const isolate = ' --strict-mcp-config --no-chrome${agent.disableSlashCommands ? " --disable-slash-commands" : ""}';`

Every runner agent loads only the MCP servers its own command line names
(none, on this runtime), and no Claude-in-Chrome. The operator's servers —
a dozen on the measured host, several needing interactive auth — added tool
definitions and instructions to every lane's first call, and no role uses
them. `--disable-slash-commands` drops every skill: only the auth probe,
whose one-word reply needs none, sets it.

### `scripts/lib.mjs`: `export const buildHerdrAgentStartArgs = ({`

Native arguments for an interactive Herdr agent.

Herdr owns the `agent start` wrapper, but the words after `--` belong to the
provider. Keep that split beside `buildAgentCommand` so direct and
interactive launches cannot quietly grow different model, effort or
sandbox rules. Claude's long payloads still go to files in the attempt
directory. Codex receives only its native flags and the explicit worktree.

### `scripts/lib.mjs`: `"-c", "check_for_update_on_startup=false",`

Codex's interactive "Update available" prompt holds the agent at
startup; herdr then reports it blocked and the lane never runs.

### `scripts/lib.mjs`: `export const MAX_CHECKLIST_CONTINUATIONS = 2;`

A lane that stops on a text-only turn is not necessarily done: Opus 5.5 ends
some turns with a progress note. The implementer keeps a checklist (its
`@@AFK_CHECKLIST_PATH@@`), so an idle lane with unticked items is sent back to
them. Capped, so a lane that is genuinely stuck still ends and gets reviewed.

### `scripts/lib.mjs`: `export const openChecklistItems = (text) =>`

Unticked Markdown task items (`- [ ] x`, `* [ ] x`, `1. [ ] x`), in order.
Anything else in the file — prose, headings, ticked items — is not work owed.

### `scripts/lib.mjs`: `export const readOpenChecklistItems = (path, terminalPhase = null) => {`

The open items at `path` that are worth sending the agent back for, or []
when there is no checklist to read. A missing or unreadable file keeps the old
behaviour: the lane is not continued. The role's terminal phase (`Report`) is
left out: it is ticked by writing the report, which is the text a healthy lane
ends on, so an open `Report` alone is a finished lane.

### `scripts/lib.mjs`: `export const continuationFloorMs = (timeoutMs) => Math.min(5 * 60_000, timeoutMs / 4);`

Below this much budget a continuation is not worth sending: the agent would
need the time to finish the item AND run the checks and report, and one that
is killed mid-way throws the lane's work away. Five minutes covers a normal
check run; a quarter of the budget keeps a short lane from never qualifying.

### `scripts/lib.mjs`: `export const TIME_BUDGET_FILE = "time-budget";`

The lane's clock (Opus 5.5 paces itself to a stated budget). Builder and fixer
lanes are killed at `agent.timeoutMs` with their work thrown away, so the
agent is shown "elapsed <N>s / <budget>s" after every tool call, by a
PostToolUse hook reading a start time written here at spawn. Added to the
role's own `--settings`, which Claude reads on both runtimes. Codex has no
hooks and is returned untouched.
