# 0017: Agent roles, prompts and agent invocation

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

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

### `scripts/lib.mjs`: `if (agent.appendSystemPrompt) atomicWrite(appendPath, agent.appendSystemPrompt);`

The whole direct command is one `sh -c` argument, and Linux refuses any single
argument of 131,072 bytes or more (`E2BIG`), whatever the total allowance.
A ticket whose paths cover many apps inlines every app's AGENTS.md: about
194,500 bytes for three builders of coduo-swiftui-apps epic 211. macOS has no
such limit, so only cloud runs failed. The text goes to
`<stream file>.system-prompt.md` (`.jsonl` dropped) beside the stream file,
so two running agents never share one: each builder attempt, plan-review retry,
checklist continuation and verifier nudge has its own. A later closeout pass
reuses its role's folder and overwrites the file, as it does the stream.

`--settings` stays inline. It holds deny rules, plugin and skill switches and
hook paths, never instruction text: about 7,600 bytes for the largest role on
a host with 246 loose skills switched off, so reaching the limit would take
several thousand skills. Codex gets its prompt on stdin and its command is
under 400 bytes.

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

### `scripts/lib.mjs`: `export const openChecklistLine = (items) => {`

The log names the items because a count cannot be checked afterwards: three
epics closed with items open and no record of which (#108). The log line is cut
to stay one line; `openChecklistItems` in `verification.json` keeps them whole.

### `scripts/lib.mjs`: `export const continuationFloorMs = (timeoutMs) => Math.min(NORMAL_CHECK_RUN_MS, timeoutMs / 4);`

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

### `scripts/prompts.mjs`: `import { existsSync, readFileSync } from "node:fs";`

Role prompts as files (docs/epic-schema.md "Roles").

A prompt used to be a JavaScript template literal inside `roles.mjs`, which
made every project share one wording and made a one-sentence change an
exercise in escaping `\n`. A prompt is now a Markdown file:

  <runner>/prompts/<role>.md              the default, shipped here
  <project>/.afk-setup/prompts/<role>.md  the project's override, optional

The override wins whole; there is no merge. A project that wants one changed
sentence copies the default and edits it, which is the only rule a human can
hold in their head — a per-section merge would mean reasoning about a
three-way diff to answer "what did the agent actually read".

`.afk-setup/` is committed and `.afk/` is gitignored machine state. That line
is why the override lives where it does: a prompt has to reach a fresh clone.

## The template language, and why it is this small

  {{name}}            the value, or "" when absent
  {{#name}}...{{/name}}   the body, only when `name` is present

"Present" is `isBlank` below, not JS truthiness: `0` is present, `[]` is not.
An empty list has to read as absent or a role with no configured skills gets
a heading with nothing under it.

Sections DO NOT NEST. One `{{#a}}` may not contain another, and `loadPrompt`
refuses a template that tries — the single-pass replace would otherwise leave
the inner markup in the text an agent reads, silently. No prompt has ever
wanted a nested section; the check is here so a future one fails loudly.

There are no loops, no filters and no expressions. Every list the prompts
need — acceptance criteria, task tables, ledger notes — is already formatted
by the code that knows its shape, and arrives as one string. A template
language is a thing you debug at 2am; this one has two features and no
evaluation order to be wrong about.

### `scripts/prompts.mjs`: `const SECTION = /\{\{#([\w.]+)\}\}\n?([\s\S]*?)\{\{\/\1\}\}\n?/g;`

Sections must be resolved before bare placeholders. A section body may hold
`{{name}}` marks of its own, and a bare pass first would fill them inside a
section that then gets dropped — wasted, but also wrong the other way round:
a value containing `{{#x}}` would be read as markup on the second pass.

### `scripts/prompts.mjs`: `export const findsNestedSection = (template) => {`

Load a role's template: the project's override if it has one, else the
shipped default.

`requires` is the role's own list of patterns the template must still match
after an override replaces it. It is not style policing. Two roles are parsed
by taking the LAST fenced `json` block of their output; an override that
drops that instruction produces an agent whose report cannot be read, and the
failure surfaces minutes later as "no block" with no hint at the cause. This
turns that into one error at load time, naming the file.

### `scripts/prompts.mjs`: `export const findsNestedSection = (template) => {`

One `{{#a}}` inside another. Found by walking the open/close marks in order:
a second open before the first closes is a nest.

### `scripts/prompts.mjs`: `const override = overridePromptPath(role, projectRoot || root);`

The runner is invoked from the project root, so `root` is the project even
though the agent it is building a prompt for will run somewhere else.

### `scripts/prompts.test.mjs`: `import { test } from "node:test";`

scripts/prompts.test.mjs — the prompt template loader and its two guards.

The failures these prevent are both silent-at-write-time and expensive at
read-time: an override that a project never actually gets, and an override
that strips the one instruction the output parser depends on.

### `scripts/prompts.test.mjs`: `assert.equal(render("x{{missing}}y", {}), "xy");`

A prompt that says `{{ledgerNotes}}` to an agent is worse than one that
says nothing: the agent tries to interpret it.

### `scripts/prompts.test.mjs`: `const template = "head\n{{#extra}}\n\n{{extra}}\n{{/extra}}\n\ntail";`

The markers sit on their own lines and vanish with the section, so the
blank line that separates a block from its neighbour is written INSIDE the
body. That is the convention every shipped template follows.

### `scripts/prompts.test.mjs`: `assert.equal(render(template, { extra: [] }), "head\n\ntail");`

An empty list is absent, so a role with no skills gets no empty heading.

### `scripts/prompts.test.mjs`: `const out = render("{{note}}", { note: "{{#evil}}dropped{{/evil}}" });`

A ledger note or a human's custom instruction is free-form text from
outside the runner. If placeholders were filled first, a note containing
`{{#x}}` would be read as template markup on the second pass.

### `scripts/prompts.test.mjs`: `const dir = project({ "verifier.md": "Review the branch. Emit some JSON somewhere." });`

verifier.mjs and supervisor.mjs both parse the LAST fenced `json` block.
Without this, the override is accepted, the run proceeds, and the failure
arrives minutes later as an unparseable report with no cause attached.

### `scripts/prompts.test.mjs`: `const dir = project({ "implementer.md": "Build {{task.id}}. No phase walk here." });`

Not a re-declared pattern: this goes through implementerPrompt, so it fails
if the guard is ever detached from the role that needs it. Under the
`direct` runtime the prompt file is the only place a lane hears its phase
walk — herdr's pointer prompt does not exist there.

### `scripts/prompts.test.mjs`: `const dir = project({ "implementer.md": "Build {{task.id}}. Phases: {{phases}}." });`

The guard is on the mark, not on the sentence: a project may reword the
prose around it however it likes.

### `scripts/prompts.test.mjs`: `const requires = [{ pattern: /LAST thing in your final message/, why: "the parser needs it last" }];`

The guard is only worth having if the default it defends passes it.

### `scripts/prompts.test.mjs`: `test("a role with no configured skills gets no skills paragraph at all", () => {`

---------------------------------------------------------------------------
The skills join: .afk-setup/config.yaml `roles:` → the prompt's {{skills}}
---------------------------------------------------------------------------

### `scripts/prompts.test.mjs`: `assert.equal(skillsFor({}, "implementer"), null);`

Not an empty heading: a prompt that says "these skills are installed:"
and then nothing reads as a bug to the agent.

### `scripts/prompts.test.mjs`: `const text = skillsFor(`

The whole point of two lists: `implement` is not optional, a design skill
on a backend ticket is. One list would force one register for both.

### `scripts/prompts.test.mjs`: `assert.ok(prompt.indexOf("Builder rules:") < prompt.indexOf("shadcn"));`

Still after the builder rules, and still before the sentence that says
those rules win. That order is what keeps injected context inert.

### `scripts/prompts.test.mjs`: `assert.throws(`

`herdr` lets an agent start sibling agents in other panes, which breaks
one-ticket-one-agent. The deny rule is rendered into the agent's own
settings, so a grant here would only ever produce a skill that fails to
load — silently, mid-run.

### `scripts/prompts.test.mjs`: `assert.match(skillsFor({ roles: { supervisor: { offer: ["herdr"] } } }, "supervisor"), /herdr/);`

The supervisor is the one role that keeps it, so the same config is legal there.

### `scripts/prompts.test.mjs`: `assert.throws(() => skillsFor({ roles: { implementor: {} } }, "implementor"), /Unknown role/);`

A typo in a hand-edited config would otherwise mean "no skills", silently.

### `scripts/prompts.test.mjs`: `const dir = project({ "implementer.md": "{{#a}}A{{#b}}B{{/b}}{{/a}}" });`

The renderer is single-pass, so the inner markup would survive into the
text an agent reads. Silent, and it looks like a prompt-authoring bug.

### `scripts/prompts.test.mjs`: `assert.equal(render("{{#n}}n={{n}}{{/n}}", { n: 0 }), "n=0");`

`isBlank`, not truthiness. A role with no skills must get no heading; a
legitimate 0 must still print.

### `scripts/prompts.test.mjs`: `const rendered = (role, values = {}) => rolePrompt(roleFor(role), {}, values);`

---------------------------------------------------------------------------
Lessons: a repeat finding is a rule's gap, an edit to a rule is a loosening
---------------------------------------------------------------------------

### `scripts/prompts.test.mjs`: `const prompt = rendered("verifier");`

A lesson rule that a later diff quietly weakens stops catching the thing it
was written for, and every gate stays green. The verifier is the only
reader that sees the diff, so the rule has to be in its prompt.

### `scripts/prompts.test.mjs`: `const prompt = rendered("verifier");`

Two halves of one instruction: without the first the review re-litigates
what the linter already holds; without the second a repeat is dropped as
"the lint covers it" when the lint demonstrably did not.

### `scripts/prompts.test.mjs`: `const prompt = rendered("verifier");`

verifier.mjs validates `axis` against the three values the rules list; a
fourth would be discarded by the parser.

### `scripts/roles.mjs`: `import { agentConfig, agentProcessName, codexOverrides, mergerProcessName, resolveBackend, root, shellQuote } from './lib.mjs';`

Roles as data (docs/epic-schema.md "Roles").

A role is the whole description of one kind of agent this runner starts:

  { prompt, model, permissions, phases, pane, timeoutMs }

plus two runner-facing labels (`processName`, `laneKey`). Nothing about a
role lives in `worker.mjs` or `integrate.mjs` any more — those files pick a
role and run it. Adding `plan-reviewer`, `verifier` or `supervisor` is
therefore a new entry in `ROLES`, not a new branch in the runner.

Two roles exist today and only two: `implementer` is what the runner used to
call the builder, `integrator` is what it used to call the merger.

Field notes, because the defaults are load-bearing:

- A `null` `model` or `timeoutMs` means "inherit the project's `agent` block
  in .afk-setup/config.yaml". `integrator` keeps `model: null` and inherits
  the senior default; `implementer` and `reflector` pin their own tier
  (claude-opus-5-6 and claude-sonnet-5-6) rather than inheriting the claude-opus-5-6
  senior default, so those two no longer inherit `agent.model` — a project that
  wants them on the global model sets `roles.<name>.model` to override the
  pin. Every role's pin is still beaten by that per-role `roles:` override.
- `permissions` is a profile, not a flag. It is rendered two ways:
  `preflightSettings()` for the `.claude/settings.local.json` the runner
  writes into a worktree it owns, and `settingsArg()` for the invocation
  itself. A read-only role gets its `filesystem.allowWrite` cap from
  `permissions.sandbox`, never from an argument to `buildAgentCommand` —
  that builder is shared by every role (docs/notifications-and-agent-scope.md
  §2 argues this at length).
- `pane` is where a herdr run puts the agent: `lane` = the task's own
  worktree workspace, `parent` = the repo workspace's root pane.

### `scripts/roles.mjs`: `import { planReviewPrompt } from './plan-review.mjs';`

`plan-reviewer`'s prompt and its whole runner live in scripts/plan-review.mjs,
which imports this file back for `roleFor`/`preflightSettings`. That cycle is
fine as long as nothing here *reads* the binding while plan-review.mjs is
still evaluating — hence the arrow wrapper on `prompt` below rather than a
direct reference, which throws a TDZ ReferenceError when epic.mjs is the entry.

### `scripts/roles.mjs`: `export const CWD = '<cwd>';`

Substituted for the agent's own working directory when a sandbox profile is
rendered. A role cannot know its worktree path; it can say "my own cwd".

### `scripts/roles.mjs`: `const LANE_PHASES = ['Resolve', 'Context', 'Plan', 'Implement', 'Test', 'Self-check', 'Report'];`

The phase walk a lane agent follows, mirrored into its visible checklist and
into report.mjs. Both of today's roles walk the same one; a role is free to
carry a different list.

### `scripts/roles.mjs`: `const phaseLine = (roleName) => roleFor(roleName).phases.join(' → ');`

A role's own phase walk, as the sentence a prompt's `{{phases}}` mark renders.
Read from the role record so the prompt file and the herdr pointer prompt
(scripts/runtime-herdr.mjs `pointerPrompt`) cannot drift apart. Safe despite
`ROLES` being declared below: this runs when a prompt is rendered, never
while the module is still evaluating.

### `scripts/roles.mjs`: `export const implementerPrompt = ({`

The task specification is `task.body` — held in memory, never read off disk.
It used to be `planning/tasks/<id>.md` inside the worktree, which meant the
spec could be edited by the very agent it was instructing.

`ledgerNotes` is the rendered `.afk/epic-ledger.yaml` entries tagged for this
task — the one-way cross-lane channel (docs/epic-schema.md, "Communication").
It sits in the same position, and is inert for the same reason: a lane cannot
mark its own work passed, so a finding from another lane can add context and
cannot release a gate.

`customInstructions` is the epic-wide, additive-only string from `afk epic
--instructions=`. It is placed BEFORE the sentence that says the builder
rules override any instruction, so that sentence governs it. It is
deliberately not content-filtered here: gates are enforced in the report API
and a lane cannot mark its own work passed, so the string is made inert by
position rather than by a regex over free-form English.

### `scripts/roles.mjs`: `const REQUIRES_LAST_JSON_BLOCK = [`

Patterns an override must still match. Not style policing: `verifier` and
`supervisor` are parsed by taking the LAST fenced `json` block of the
agent's output, so an override that drops that instruction produces a report
the runner cannot read, minutes later, with no hint at the cause.

### `scripts/roles.mjs`: `const REQUIRES_PHASES = [`

Same idea, for the mark that carries the role's phase walk. The walk is not
decoration: under the `direct` runtime the prompt file is the ONLY place an
agent is told it, since `pointerPrompt` (scripts/runtime-herdr.mjs) exists
only in a herdr pane. An override that drops `{{phases}}` therefore produces
a lane that plans nothing and reports no progress, and nothing anywhere says
why. A project that genuinely wants no phase walk can render the mark and
ignore it in prose; it cannot delete it by accident.

### `scripts/roles.mjs`: `const backendSections = (backend) => ({`

What a prompt may promise depends on the backend. Under Claude the role gets
the standing instruction on its system prompt and the elapsed-time hook
(lib.mjs `withTimeBudget`); Codex gets neither, so its prompt carries the
short no-offer line instead and no budget line.

### `scripts/roles.mjs`: `phases: phaseLine('implementer'),`

Rendered into the prompt file as well as the herdr pointer prompt, because
that pointer only exists under the herdr runtime — a direct run would
otherwise get no phase walk at all.

### `scripts/roles.mjs`: `customInstructions,`

Placed AFTER the builder rules, and that position is the whole of its
safety: the closing sentence says the rules override any instruction, so
it governs this string. Deliberately not content-filtered — gates are
enforced in the report API and a lane cannot mark its own work passed, so
the string is made inert by position rather than by a regex over English.

### `scripts/roles.mjs`: `ledgerNotes,`

The rendered `.afk/epic-ledger.yaml` entries tagged for this task: the
one-way cross-lane channel (docs/epic-schema.md, "Communication"). Inert
for the same reason and in the same position.

### `scripts/roles.mjs`: `priorAttempts,`

Why the previous attempts on this ticket died, rendered by
`renderPriorAttempts` (scripts/worker.mjs). Absent on attempt 1 and absent
whenever every prior attempt never reached the API, so the section is a
fact about this ticket or it is not there at all.

### `scripts/roles.mjs`: `const renderReachBlock = (reach) => {`

The Reach axis's three runner-computed lists, as prompt text.

Absence is stated, never rendered as an empty section: a heading with nothing
under it reads as "no seams", and "nobody computed the seams" is a different
fact. Same rule the verifier's `skipped` list follows.

### `scripts/roles.mjs`: `const unwired = reach.unwired;`

`null` and `[]` are different facts, and the third branch below is the one
that matters: a project that declares no `reachReport` command had nobody
look, which must not read as an epic that wired everything it exported.

### `scripts/roles.mjs`: `export const verifierPrompt = ({`

The verifier's prompt (Lane H).

The hard part of this role is that `/code-review` returns **prose** — two
sub-agent reports under `## Standards` and `## Spec`, aggregated by the skill.
A structured closeout cannot be recovered from that by regex without inventing
a grammar the skill never promised. So this prompt does not parse prose: it
asks for the prose review *and* a machine-readable restatement of it, and the
runner reads only the restatement. Structure by contract, not by parsing.

Three properties are load-bearing and are stated to the agent as rules:
the JSON block is LAST (enforced by `REQUIRES_LAST_JSON_BLOCK` above); there
is no `passed`/`approved`/`complete` field, because this role has no
authority to decide any of those; and a criterion with no evidence is
`unknown`, never `met` — "I could not check" and "it works" must not
collapse into one value.

### `scripts/roles.mjs`: `ticketBlock: [`

The issue bodies, inline. The role denies `gh` (write verbs and read verbs
alike — the deny is verb-shaped) and its sandbox names no network host, so
every closeout that went looking for "the originating issue" reported gh as
a skipped gate. The runner already holds the text; hand it over.

### `scripts/roles.mjs`: `reachBlock: renderReachBlock(reach),`

The Reach axis's evidence, computed by the runner rather than discovered by
the model (`collectReach` in scripts/verifier.mjs, over scripts/reach.mjs).
Every line here is a list a script produces in under a second; the reviewer
reads it. `null` when the runner could not compute it — and that says so
out loud rather than rendering an empty section that reads as "clean".

### `scripts/roles.mjs`: `gateBlock: renderGateBlock(gate),`

The runner's own gate over this tip, cited rather than re-run: the review
sandbox cannot bind ports, write `.build` or reach the network. Blank when
no gate ran, and the section around it in the template renders nothing.

### `scripts/roles.mjs`: `export const fixerPrompt = ({`

The fixer's prompt. Its list is the runner's arithmetic over the verifier's
report (`fixerItems` in scripts/fixer.mjs), rendered here; the model is never
asked to decide what counts as a must-fix.

### `scripts/roles.mjs`: `export const reflectorPrompt = ({`

The reflector's prompt. It gets absolute paths rather than content: the run
log alone can be megabytes, and a prompt that inlined it would spend the
window on routine lines before the agent reached the interesting one.

### `scripts/roles.mjs`: `export const supervisorPrompt = ({`

The supervisor's prompt (Lane I).

One template for six events, because the *shape* of the judgment is identical
every time — here is what happened, here is what the runner already concluded
deterministically, disagree only with evidence — and six near-identical
templates would drift.

Two properties are load-bearing and are stated as rules, not hints:

- the runner's own deterministic reading (`prior`) is shown to the model, and
  a `locked` prior may not be overturned. An observed expired login is a fact;
  a model that argues it away is wrong, and the runner discards the argument
  (`mergeDecision` in scripts/supervisor.mjs enforces this, not this text).
- `actions` names `afk` commands only, from a fixed list. The model does not
  run them and cannot run them — `Bash(afk:*)` is denied to this role below.
  It proposes; the runner executes, in code, from an allowlist.

### `scripts/roles.mjs`: `locked: Boolean(prior?.locked),`

Two names rather than one negated section: the template language has no
`{{^name}}`, and adding one to express a single either/or is more machinery
than the two booleans it would replace.

### `scripts/roles.mjs`: `model: 'claude-opus-5-6',`

The build role is pinned to the same model as the senior default
(`DEFAULT_AGENT` is claude-opus-5-6), but as its own pin: a project that
lowers `agent.model` does not drag the builder down with it. Unlike the
null default, this does NOT inherit a project's
`agent.model` — a repo that wants its builder on the global model sets
`roles.implementer.model` back to it in .afk-setup/config.yaml.

### `scripts/roles.mjs`: `'plan-reviewer': {`

The semantic tier of validation. Runs once, inside `afk epic`, only if the
deterministic tier passed, and BEFORE the feature branch exists — so a
contradiction costs one short session and leaves nothing behind.
scripts/plan-review.mjs is the whole of it; this record is its profile.

### `scripts/roles.mjs`: `prompt: (input) => planReviewPrompt(input),`

Lazy on purpose: see the import comment at the top of this file.

### `scripts/roles.mjs`: `phases: ['Read', 'Review', 'Report'],`

One read of the tickets and one report. It never touches a worktree, so
the lane phase walk would be a lie in the herdr sidebar.

### `scripts/roles.mjs`: `timeoutMs: PLAN_REVIEW_TIMEOUT_MS,`

Pinned rather than inherited: this is a single bounded judgment over text
already in its prompt, and it stands between the human and the run
starting. Fifteen minutes of it is a hang, not a deep think.

### `scripts/roles.mjs`: `verifier: {`

--- verifier (Lane H) ----------------------------------------------------
Self-contained addition. Nothing above this entry is reordered or altered.
Everything that *runs* this role — the JSON contract, the parser, the
decision function, the markdown renderer and the CLI — lives in
scripts/verifier.mjs; only the data lives here.

### `scripts/roles.mjs`: `requiredSkills: ['code-review'],`

prompts/verifier.md tells it to run `/code-review` whatever the project's
`roles:` block says, so the skill trim must never switch it off.

### `scripts/roles.mjs`: `phases: ['Resolve', 'Diff', 'Review', 'Criteria', 'Report'],`

Not LANE_PHASES: this role implements nothing and tests nothing.

### `scripts/roles.mjs`: `fixer: {`

--- supervisor (Lane I) --------------------------------------------------
Self-contained addition. Nothing above this entry is reordered or altered.
Everything that *runs* this role — the six event entry points, the
deterministic prior, the parser, the merge rule, the action allowlist and
the CLI — lives in scripts/supervisor.mjs; only the data lives here.
The bounded fixer docs/epic-schema.md named as the thing "Rejected:
librarian" forwent. It is not that librarian: it renders nothing, writes to
no issue or PR, and — the property the rejection was protecting — it did
not produce the review it is acting on. The verifier judged; this one only
changes code, and cannot judge whether the change was enough.

### `scripts/roles.mjs`: `reflector: {`

The run-shaped half of the "codebase explanation" docs/epic-schema.md left
out of "Rejected: librarian" as genuine judgment needing an agent. It reads
the run and writes ONE document, in the RUNNER's repository, where the
operator already keeps them.

### `scripts/roles.mjs`: `model: 'claude-sonnet-5-6',`

Report-writing, not senior-dev work: pinned to Sonnet 5.6 rather than the
claude-opus-5-6 senior default, but at high effort — the retrospective is
the one place a cheaper model earns its reasoning back. A repo overrides
either via `roles.reflector.model` / `.reasoningEffort` in
.afk-setup/config.yaml.

### `scripts/roles.mjs`: `phases: ['Read', 'Reconstruct', 'Sort', 'Write', 'Report'],`

`Sort` is its own phase because it is the step that decides whether this
document is worth reading later: one-off, or a shape that will bite again.

### `scripts/roles.mjs`: `phases: ['Read', 'Judge', 'Answer'],`

Not LANE_PHASES: it implements nothing, tests nothing and reports on a
run rather than on a diff.

### `scripts/roles.mjs`: `timeoutMs: SUPERVISOR_TIMEOUT_MS,`

Pinned, and short. This fires while a run is in flight; every second of it
is a second the scheduler's next decision waits behind. A supervisor still
thinking after three minutes has failed to be a *short* session, which is
the property docs/epic-schema.md asks of it ("event-driven, not
resident"). Deliberately not `model`-pinned: a cheaper model is the
obvious next economy but no model id has been measured on this judgment,
and guessing one here would be an unverified behaviour change.

### `scripts/roles.mjs`: `export const skillsFor = (config, roleName) => {`

The skills a role is given, as the paragraph the prompt's `{{skills}}` mark
renders (docs/epic-schema.md "Roles"). Data in, text out; nothing here
decides which skills a project has.

  roles:
    implementer:
      always: [implement]     a RULE — the agent applies each one
      offer:  [shadcn]        a CHOICE — only when the task needs it

The list exists because a model that is not told which skills are installed
invents plausible names, and an invented name fails silently as "no such
skill". It is not a restriction; `offer` deliberately leaves the judgment
with the agent, which is why there is no per-ticket signal to maintain.

Written by `setup-coduo-agents` from the repo's enabled plugins, and safe to
hand-edit — `.afk-setup/config.yaml` is committed and human-owned.

### `scripts/roles.mjs`: `const check = (list, field) => (list ?? []).map((skill) => {`

A config that grants a skill the ROLE denies is a contradiction, and the
deny rule wins — it is rendered into the agent's own settings, so the
grant would only ever produce an agent told to use a skill that fails.
Refuse it here, where the file that says it can be named.

### `scripts/roles.mjs`: `const notes = typeof spec.notes === 'string' ? spec.notes.trim() : '';`

`notes` is prose for a stack that has no skill — which is most of them.
Without it a project on Expo, Supabase or Stripe gets nothing from its
stack at all, and the whole `roles:` block would only serve the few
stacks that happen to ship a plugin.

### `scripts/roles.mjs`: `export const rolePrompt = (role, config, input) =>`

Build a role's prompt with its configured skills already resolved. Every
caller goes through here rather than `role.prompt` directly, so a new role
gets the `{{skills}}` join for free and none of them can forget it.

### `scripts/roles.mjs`: `let unattended = null;`

The effective agent invocation for a role: the project's `agent` block with
the role's own overrides applied, plus the role's permission profile — as a
`--settings` payload under Claude, as a `--sandbox` mode under Codex. This is
the object `buildAgentCommand` and the herdr runtime take; they never see the
role itself, so a role stays data.

### `scripts/roles.mjs`: `let unattended = null;`

Read on first use rather than at import: roles.mjs is imported by every
entry point, and most of them never build an agent.

### `scripts/roles.mjs`: `let host = null;`

The runner's own rules about the host machine (simulators), for every Claude
role. Lanes no longer load the operator's home CLAUDE.md, so the few of its
rules that lanes must keep ride here instead.

### `scripts/roles.mjs`: `const repoInstructionsMemo = new Map();`

The repo's instruction files (AGENTS.md, CLAUDE.md, nested ones, their
includes), read once per process per scope (ADR 0005, `laneInstructionPlan`),
so two lanes with different "Allowed paths" get different blocks. Claude Code's own CLAUDE.md loading is off
for every runner agent (`laneContextSettings`), so this is how a rule the repo
makes mandatory reaches a role. Same `AFK_CONTEXT_HOME` switch as the
inventory, so the self-test suite never reads a real repo's files by accident.

### `scripts/roles.mjs`: `const appendedSystemPrompt = (role, scope) => {`

What a Claude role gets through `--append-system-prompt-file`: the standing
instruction for an unattended role, then the host rules and the repo's
instruction files for every role, scoped to `scope`. It logs one `ROLES:` line
on stderr naming the files inlined and pointed to; stderr, because `afk verify
--json` prints its report on stdout.

### `scripts/roles.mjs`: `const agent = agentConfig(config, backend ?? resolveBackend());`

`backend` is normally left to the environment the executable set, and is an
argument only so a test can name it without mutating process.env.

### `scripts/roles.mjs`: `if (agent.backend === 'codex') return codexRoleAgent(role, agent, config);`

Which backend is not a per-role choice: it is which executable the operator
ran, and it decides the whole shape of what follows. Claude's model,
effort, settings payload and bypass flag are read ONLY on the Claude path.

### `scripts/roles.mjs`: `const override = config?.roles?.[role.name] ?? {};`

Per-role model/effort from the human-owned `roles:` block, overriding the
record's own default (`implementer`, `reflector` pin model/effort; the rest
leave them null), which in turn overrides the global `agent` block.
`skillsFor` already reads this same
`config.roles[name]` map for skills; these two keys ride alongside it, so a
project pins "senior architect on the plan, mid-level on the build" in the
committed config without touching this file.

### `scripts/roles.mjs`: `appendSystemPrompt: appendedSystemPrompt(role),`

`unattended` roles work a task through with nobody reading along, so they
get the standing instruction about how turns end (prompts/_unattended.md).
Single-answer roles do not: their one JSON reply IS the end of the turn.
Every role gets the host rules and the repo's instruction files after it.
