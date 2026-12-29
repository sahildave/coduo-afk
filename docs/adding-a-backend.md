# Adding an agent backend

A backend is the agent CLI that does the work inside a lane. The runner ships two:
Claude Code (`claude`) and OpenAI Codex (`codex`). This guide says what the runner
needs from any agent CLI, so that a person or an agent can add a third one without
reading the whole runner first.

It is written to be handed to an agent: "read `docs/adding-a-backend.md` and add
`<your CLI>` as a backend". Nothing here is specific to one model vendor. Where a
section names Claude or Codex, it is describing what exists so you can copy the shape.

Read [`glossary.md`](glossary.md) first if lane, role, worktree or gate are new words.

## What the runner does with a backend

Each time a role runs, the runner starts one fresh process of the agent CLI in
that role's working directory: the lane's own worktree for a builder, and a
directory the runner picks for the reviewing roles. It writes the prompt to a file
and feeds it on stdin, sends the CLI's output to a file, waits for the process to
exit or kills it at the timeout, then reads that file back. Everything the runner
knows about the run comes from four things: the exit code, the output file, the
state of the worktree afterwards, and a few files the prompt asked the agent to
write. The agent never talks to the runner while it works.

The runner, not the agent, owns Git history, the checks, the merge and the retry.
A backend only has to do the work and say what it did.

## The contract

A CLI can be a backend when it meets every item marked **required**. The other
items each switch on one runner feature; without them the backend still works and
the feature stays off for it.

| # | The runner needs | Required | Claude Code | Codex |
|---|---|---|---|---|
| 1 | A non-interactive mode: one prompt in, the process exits when the turn is over | yes | `claude -p` | `codex exec` |
| 2 | The prompt read from **stdin** | yes | yes | yes |
| 3 | Machine-readable output, one JSON event per line, with the final message recoverable | yes | `--output-format stream-json --verbose` | `--json` |
| 4 | A model and a reasoning effort chosen on the command line | yes | `--model`, `--effort` | `--model`, `-c model_reasoning_effort=` |
| 5 | No approval prompts, and no hang when an action is refused | yes | `--dangerously-skip-permissions` or `--permission-mode` | `--ask-for-approval never` |
| 6 | A write boundary the CLI enforces: read-only for reviewers, the worktree for writers | yes | a `--settings` permission profile and a guard hook | `--sandbox read-only` or `workspace-write` |
| 7 | A login check that needs no terminal, and a login command to print | yes | a one-word probe prompt; `claude auth login` | the same probe; `codex login` |
| 8 | Failures that can be told apart: usage limit, throttle, not logged in, anything else | yes | stream events and text | `turn.failed` messages |
| 9 | Token usage and the model actually used, in the output | no | yes | yes |
| 10 | Resume of a finished session by id | no | `--resume <id>` | not used |
| 11 | A hook after each tool call | no | carries the time budget line | not used |
| 12 | A quota reading before launch, for a lane assigned to it by hand | no | not read | `quota-axi --provider codex` |
| 13 | An interactive session for `afk start` and the herdr runtime | no | yes | `afk start`; a whole run on herdr is refused |

Notes on the items that most often go wrong:

- **2, stdin.** A lane prompt can reach 200,000 bytes and Linux caps one
  command-line argument at 131,072. `scripts/direct-launch-length.test.mjs` pins
  this. A CLI that only takes the prompt as an argument cannot be a backend as it
  stands; look for a streaming input mode before giving up.
- **3, the output file.** stderr is merged into the same file (`2>&1`), so the
  parser must skip lines that are not JSON. The final assistant message is the
  lane's report: the role prompts ask for it under fixed headings, and some roles
  end it with a fenced JSON block that the runner parses (`lastJsonBlock`).
- **5, refusals.** Some CLIs answer a refused action by carrying on and exiting 0.
  The runner must be able to see that an action was refused, in the output file,
  or a blocked lane looks like a finished one.
- **6, the boundary.** This is the item to measure, not to read about. Run the CLI
  in a scratch directory and ask it to write inside, to write outside with its file
  tool, and to write outside with a shell command. A boundary that covers shell
  commands and not the file tool is not a boundary. The runner also checks for
  outside writes after the lane, from the tool calls in the output
  (`foreignWrites` in `scripts/worker.mjs`), but that check reports an escape; it
  does not prevent one.
- **8, failures.** A usage limit means wait until a reset time; a throttle means
  retry soon; a login failure means stop every lane and ask for a login. They need
  opposite responses, so matching on "error" is not enough. Do not classify from
  the agent's own prose: an agent that quotes an old error message has not failed.

## What the runner gives the agent

The same for every backend, and none of it depends on the vendor:

- A builder's working directory is the lane's own Git worktree. The agent edits
  files there and does not commit; the runner commits.
- The prompt is one rendered file: the role's rules from `prompts/<role>.md`, the
  ticket, the checks to run, earlier attempts, and the project's own instructions.
  A section of a prompt can be switched per backend (`backendSections` in
  `scripts/roles.mjs`), for example the time-budget paragraph that only makes
  sense where item 11 exists.
- When the process belongs to a task: `RUNNER_TASK_ID` in the environment, and a
  process name of `agent-<task id>` so that `ps` shows which lane it is.
- For the builder, a scratch checklist path outside the worktree, which the
  prompt tells the agent to keep up to date from its shell.
- Skills are offered by name in the prompt. Claude Code loads them from its
  plugins. A backend with no plugin system gets the names and the project's
  `AGENTS.md`, which is how Codex runs today.

The agent CLI must not inherit the host session's own environment. A lane started
from inside a Claude Code session would otherwise see that session's variables;
`DROP_HOST_SESSION_ENV` in `scripts/lib.mjs` clears them for Claude. Check what
your CLI reads from the environment and clear the same way.

## Where a backend lives in the code

Search for the existing two names; every place that says `codex` is a place a new
backend has to answer. As of this writing:

| What | Where |
|---|---|
| The list of backends, and the check that refuses an unknown one | `BACKENDS`, `resolveBackend` in `scripts/lib.mjs` |
| Default model, effort, timeout | `DEFAULT_AGENT`, `CODEX_DEFAULT_AGENT` in `scripts/lib.mjs` |
| The command line | `claudeAgentCommand`, `codexAgentCommand`, `buildAgentCommand` in `scripts/lib.mjs` |
| Model and effort validation | `codexModel`, `codexReasoningEffort` in `scripts/lib.mjs` |
| Which model each role runs on | `CODEX_ROLE_TIERS`, `codexRoleAgent`, `roleAgent` in `scripts/roles.mjs` |
| The write boundary per role | `settingsArg` (Claude), `codexSandbox` (Codex) in `scripts/roles.mjs` |
| Reading the output file | `parseStream`, `sessionIdOf` in `scripts/agent-stats.mjs` |
| Telling failures apart | `codexTerminalFailure` in `scripts/runtime-herdr.mjs`; the `rateLimited` and `authFailure` block in `scripts/worker.mjs` |
| Outside-write detection | `foreignWrites` in `scripts/worker.mjs` |
| Login probe and login command | `AUTH_COMMANDS`, `runAuthProbe` in `scripts/auto.mjs`; `codexAuthStatus` in `scripts/live-checks.mjs` |
| Quota and routing between backends | `routingTiers`, `checkProviderQuotas` in `scripts/builder-routing.mjs` |
| The CLI `afk start` opens | `SESSION_CLI` in `scripts/start.mjs` |
| Choosing the backend | `AFK_BACKEND`, set by the executable (`afk`, `afk-codex`); see the root `README.md`, "Two entry points" |

### The trap: "not Codex" means Claude

Searching for `codex` does not find everything. Many branches test for one
backend and treat every other name as the other one, so a third name does not
fail: it silently runs as Claude. Before a third backend can exist, each of these
has to become a lookup that throws on a name it does not know:

- `buildAgentCommand` and `agentConfig` in `scripts/lib.mjs`, and `roleAgent` in
  `scripts/roles.mjs`, build the Claude command for anything that is not Codex.
- `builderRoute` in `scripts/builder-routing.mjs` turns any preferred backend
  that is not Codex into Claude, and `tierEntry` there validates the model name
  only for Codex.
- `backendSections` in `scripts/roles.mjs` gives the time-budget paragraph to
  anything that is not Codex, while `withTimeBudget` in `scripts/lib.mjs` adds the
  hook only for Claude.
- The same pattern is in `scripts/runtime-herdr.mjs`, `scripts/verifier.mjs`,
  `scripts/fixer.mjs` and `scripts/worker.mjs`.

Three readers parse the output file by format, each with a branch per backend:
`parseStream`, the failure classifier, and `foreignWrites`. The last one matters
most: an output format it does not recognise reports no outside writes, which
reads as "nothing escaped".

Routing between backends needs item 12. `tierDispatch` skips any backend whose
quota read did not come back allowed, and the quota command names its providers
(`PROVIDER_QUOTA_COMMAND`). A backend with no quota reading can be the backend
for a whole run and can never be picked by routing.

Two rules already in the code are worth keeping for any new backend:

- **No tier, no run.** A role with no model tier for a backend refuses to start
  (`codexRoleAgent`). Give a new backend a tier for the builder only, and add the
  reviewing roles one at a time as each is proven. That is how a backend fails
  closed without any extra mechanism.
- **A model name never crosses backends.** `agent.model` in a project's config
  names a Claude model and must never reach another CLI's command line. Each
  backend validates its own model names and reads its own keys
  (`agent.codex`, `roles.<role>.codex`).

Read the ADR entries for a file before changing it:
`grep -l scripts/roles.mjs docs/adr`.

## How to prove a backend

A backend is accepted on captured bytes, not on its documentation.

1. **Fixtures.** Save what the real CLI writes for a successful turn, a turn with
   tool calls, a usage limit, a throttle and a login failure, with stderr left in.
   Put them in `scripts/fixtures/<backend>/` with a README that gives the CLI
   version, the date, and which files were captured and which assembled by hand.
   `scripts/fixtures/codex/README.md` is the model.
2. **Parser tests** that read those fixtures: final message, tool count, usage,
   and each failure kind. Include one fixture where the agent's prose quotes an
   old error, which must classify as no failure.
3. **A live check**, opt-in and outside `afk selftest`, because it spends tokens:
   `AFK_LIVE=1 node scripts/live-checks.mjs --check=<backend>`. It must check that
   the CLI is on `PATH` and logged in, that a trivial prompt answers in the shape
   the parser expects, and that the read-only boundary refuses a write the
   writing boundary allows. A run that measured nothing is a failure.
4. **Command-line tests** that pin the exact command for a builder and a reviewer,
   and that a 200,000 byte prompt launches.
5. `node afk.mjs selftest` green before and after.
6. The root `README.md` table under "Two entry points", `docs/first-hour.md` and
   `docs/permissions.md` gain a column or a section for the new backend.

## What a backend does not need to bring

A new backend runs on the direct runtime and reports usage from its output file.
The herdr runtime, the transcript views, the usage price table, the orchestrator
skill, the Chief of Staff and `afk cloud` are built on Claude Code and stay there.

## Antigravity: not tested

Nobody has run Google's Antigravity CLI (`agy`) under this runner. This section
separates what its documentation says from what has to be measured, so that an
agent working in Antigravity can pick it up. Sources: the
[headless mode docs](https://antigravity.google/docs/cli/headless/) as read on
2026-12-28, and the public verification notes in
[firstmate](https://github.com/kunchenguid/firstmate/blob/main/docs/verification/agy.md),
which drives `agy` in a terminal pane and not headless.

What the documentation says, against the contract:

| # | Item | Documented | State |
|---|---|---|---|
| 1 | Non-interactive mode | `agy -p` | documented |
| 2 | Prompt on stdin | `--input-format text` "reads prompts on stdin"; `--input-format stream-json` takes one `{"event":"user","message":{"content":"…"}}` per line, and a `-p` prompt is dropped in that mode | **measure**, with a 200,000 byte prompt, and that the process exits when stdin ends |
| 3 | JSON events | `--output-format stream-json`: `init`, `step_update`, `result`; `result` holds `status`, `response`, `usage`, `conversation_id` | documented; capture fixtures |
| 4 | Model and effort | `--model`, `--effort`; `agy models` lists the valid names | documented |
| 5 | No prompts | an "auto" execution mode set with `--mode` or the `agentMode` setting (the page does not show the flag's values); an action it may not take is "soft-denied: the run continues, exits 0" with a notice on stderr | **measure** whether a refusal is visible in the output file |
| 6 | Write boundary | `--sandbox` is described only as "terminal sandbox restrictions". Auto mode says outside-workspace writes need approval | **measure**; firstmate saw a worker with permissions skipped write outside its worktree |
| 7 | Login | cached interactive sign-in only; a headless run without it exits with an error | documented; no headless login, so no cloud runs |
| 8 | Failures | `status` is one of `SUCCESS`, `ERROR`, `CANCELED`, `INTERRUPTED`, `INVALID`, `WAITING`, `RUNNING`, with an `error` string | **measure** the limit, throttle and login texts |
| 9 | Usage and model | usage in `result.usage` and per step; `init.model` appears only when `--model` was passed, so it echoes the request | documented; **measure** whether the model actually used is reported |
| 10 | Resume | `--conversation <id>`, `--continue` | **measure**; firstmate lists it as unproven |
| 11 | Hooks | a project-level `.agents/hooks.json` | **measure** whether hooks run under `-p` |
| 12 | Quota | firstmate maps `agy` to a `quota-axi` provider of the same name | **measure** |

Other things to check before trusting it:

- **Folder trust.** In the CLI's terminal UI an untrusted folder ran its turn in
  the CLI's own scratch directory. If a headless run does the same and exits 0, a
  lane "succeeds" with an empty worktree. Find out, and find out whether
  registering trust writes one user-level file that parallel lanes would race on.
- **Do not skip permissions.** Start from the auto mode with `--sandbox` and treat
  any refusal notice as a failed lane. `--dangerously-skip-permissions` removes the
  only boundary the documentation describes.
- **Environment.** firstmate records that the CLI does not clear an inherited
  `CLAUDECODE` variable, so clear the host session's variables at launch.
- **Terms of use.** Check that your Antigravity plan allows another program to
  launch the CLI before running lanes on it.

Until items 2, 5, 6 and 8 and the folder-trust question are measured and pass,
Antigravity should not run unattended lanes. When they do pass, it starts with
the builder role only, as the backend for a whole run.
