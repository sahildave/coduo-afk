# 0020: The herdr runtime and the orchestrator

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/herdr-demo-worker.sh`: `if [ "$1" = "merge" ]; then`

Mock worker for the herdr slice-0 demo (scripts/herdr-demo.mjs).
Runs inside a herdr pane; HERDR_PANE_ID is set by herdr itself.
The completion sentinel lives in this file, not the invocation line,
so `pane wait-output` cannot match the echoed command text.

### `scripts/herdr-demo.mjs`: `import { execFile } from "node:child_process";`

Slice-0 demo: drive a mock task DAG through visible herdr workspaces.
No real agents, no worktrees, no API cost — this only proves the pane
plumbing: workspace-per-task, live progress titles, completion detection
via an output sentinel, and a serialized integrator pane.

  node scripts/herdr-demo.mjs        run the demo (open herdr to watch)

Workspaces are left open for inspection; close commands print at the end.

### `scripts/herdr-demo.mjs`: `const PANES = process.argv.includes("--panes");`

--panes: one shared workspace with a pane per task, instead of a
workspace per task. Same scheduling, different layout for comparison.

### `scripts/herdr-demo.mjs`: `async function waitFor(paneId, regex, timeoutMs) {`

Herdr `pane wait-output` has no default timeout; always bound it ourselves.

### `scripts/herdr-demo.mjs`: `await herdr(`

Note: herdr 0.8.0 requires the pane ID before the options here,
despite what `--help` prints.

### `scripts/herdr-demo.mjs`: `let integrator;`

Integration is serialized: each merge chains onto the previous one.

### `scripts/herdr-handshake.test.mjs`: `import test from "node:test";`

> scripts/herdr-handshake.test.mjs — the order in which a lane is started and
> then told what to do.
>
> `herdr agent start` returns when the agent PROCESS exists, not when claude can
> read a prompt. Prompting on the next line dropped the keystrokes into a
> booting CLI: the agent sat there having been told nothing, wrote no report and
> was killed 90s later as "idle without a report" — with exit code 0, zero
> tokens and an empty log, which is indistinguishable from success to anything
> that only reads an exit code. Epic #7's lane 8 died exactly that way and took
> both its dependants with it (docs/findings.md 3.13).
>
> No live herdr: a fake `herdr` on PATH records every invocation and answers
> with the shapes runtime-herdr.mjs reads.

### `scripts/herdr-handshake.test.mjs`: `process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "afk-handshake-claude-"));`

> Lanes here write workspace trust into Claude Code's global config; keep it
> out of the real ~/.claude.json.

### `scripts/herdr-handshake.test.mjs`: `const fixture = ({ status = "working", busyPanes = [], liveBusy = false, unknownBusy = false, stopOnCtrlC = true, slowOpenMs = 0, reportOnPrompt = 1, reportStatus = "done", workingFromPrompt = 0 } = {}) => {`

> `status` is what `herdr agent get` reports after the first prompt: "working"
> is an agent that heard us, "idle" is one that did not.
> `reportOnPrompt` is the prompt (1-based) on which the fake agent writes its
> done report; 0 means it never does, as an agent that ends on a text-only turn.
> `workingFromPrompt` (1-based, 0 = never) makes `agent wait` report the agent
> busy from that prompt on, as one that keeps working until its deadline.

### `scripts/herdr-handshake.test.mjs`: `const ROLE = roleFor("implementer");`

> The real record, not a stub: it carries the permission profile the preflight
> renders, and a stub that drifts from it would test nothing.

### `scripts/herdr-handshake.test.mjs`: `const DONE_AGENT = { model: "claude-opus-5", settings: null, timeoutMs: 30_000 };`

> A lane that is allowed to reach its report, so a recovery test can assert the
> whole run survives rather than only that the calls were made.

### `scripts/herdr-handshake.test.mjs`: `const runLane = async (fx, role = ROLE, agent = { model: "claude-opus-5", settings: null }, extra = {}) => {`

> `timeoutMs` is the completion deadline; the order-of-calls tests do not need
> the poll loop to run at all, so they leave it unset.

### `scripts/herdr-handshake.test.mjs`: `test("a lane's worktree is trusted before its agent starts", async () => {`

> Every lane is a fresh worktree, and an interactive claude in an untrusted
> folder stops at the trust dialog: `agent start` never saw it ready, and
> gitsu-tools#1 filed every lane as an infra failure (2026-11-12). The worktree
> must be trusted before the agent launches, and the rest of the config kept.

### `scripts/herdr-handshake.test.mjs`: `test("an agent that needs a second pair of interrupts is still proven stopped", async () => {`

> #295 live run: a Claude agent still running a command when the lane ends
> spends the first Ctrl-C interrupting that command and the second only arms
> "press again to exit". It is still running after one pair, so one pair and a
> 5 s wait halted the epic with "agent is still running" on a lane that was done.

### `scripts/herdr-handshake.test.mjs`: `test("a Claude lane that reports done stays done when its stop cannot be proven", async () => {`

> #292 closeout: the stop check came with the Codex port (#293). A Claude lane
> whose report says done returned status 0 on main whatever its pane did next,
> and still must; only a Codex lane halts on an unproven stop.

### `scripts/herdr-handshake.test.mjs`: `test("a lane whose pane is held by a stale agent moves to a fresh one", async () => {`

> A pane held by an agent that outlived the orchestrator that started it never
> frees itself, so the boot-race backoff just failed slower — four retries, ~30s,
> then a zero-token lane failure that the supervisor reads as a shared infra
> cause and trips the circuit breaker on. Both incidents in issue #18 killed an
> epic that way, one of them with six tasks that had never started.

### `scripts/herdr-handshake.test.mjs`: `test("a lane still starts, and says so, when trust cannot be written", async () => {`

> Trust is a convenience for the dialog, not a reason to lose the lane: if the
> config cannot be written, the lane still launches and the log says why it may
> stop at the dialog.

### `scripts/herdr-handshake.test.mjs`: `test("the integrator's project root is trusted before its agent starts", async () => {`

> The integrator runs claude at the project root, which in a repo nobody has
> opened Claude Code in is just as untrusted as a fresh lane worktree.

### `scripts/herdr-handshake.test.mjs`: `test("the integrator rebuilds its parent workspace when that pane is held", async () => {`

> The integrator's pane is pinned to the one main checkout, so it has no
> alternate worktree to retry into: before this, a busy pane there took the
> whole epic down (auto-closed incomplete) rather than one merge.

### `scripts/herdr-handshake.test.mjs`: `const parentFixture = (options = {}) => {`

> Epic #27's lane 37: `parent workspace <id> rebuilt for the integrator` was
> followed one line later by `lane 37 agent process died`. The lane workspaces
> are grouped under the parent, so giving the parent up reaped a builder that
> had already written its files and spent 12k output tokens — for a reason with
> nothing to do with its ticket. Two such deaths tripped the circuit breaker on
> a ticket that then passed in three minutes, untouched.

### `scripts/herdr-handshake.test.mjs`: `test("a wedged lane does not deadlock the parent rebuild", { timeout: 8_000 }, async () => {`

> The degradation is rebuild-and-re-adopt, never wait-forever: a wedged lane
> plus a wedged parent must not deadlock integration, which is the worse error.

### `scripts/herdr-handshake.test.mjs`: `const fx = parentFixture({ slowOpenMs: 120_000 });`

> Longer than this test can possibly take: a rebuild that waits on the lane
> fails on the test timeout, and only a bounded one gets to the assertions.

### `scripts/herdr-handshake.test.mjs`: `const checklistLane = async ({ reportOnPrompt, checklist, workingFromPrompt = 0, agent = DONE_AGENT, idleUnreportedMs = 0 }) => {`

> Opus 5.5 ends some turns with a progress note and no tool call. The pane goes
> idle, no report arrives, and the lane used to be handed to the verifier as
> finished with half its checklist open. The checklist is the implementer's own
> record of what is left, so the runner reads it and sends the agent back.

### `scripts/herdr-handshake.test.mjs`: `test("a lane whose only open item is the Report phase is not continued", async () => {`

> The terminal phase is ticked by reporting, which is the text a healthy lane
> ends on. An open `Report` alone is a finished lane, not an unfinished one.

### `scripts/herdr-handshake.test.mjs`: `test("a continued lane that runs out its deadline is handed on as it was before", async () => {`

> A continuation must never make the outcome worse than not sending it: the
> old idle path handed the lane on as status 0, so running out the deadline
> after a continuation does too.

### `scripts/herdr-handshake.test.mjs`: `const { result, prompts } = await checklistLane({`

> Floor is min(5 min, a quarter of the budget) = 3s. Idle fires 9s into the
> poll loop, which starts a second or so after the clock: under 3s left, and
> still before the 12s deadline so the handoff path is the one exercised.

### `scripts/herdr-launch-length.test.mjs`: `import test from "node:test";`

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

### `scripts/herdr-launch-length.test.mjs`: `const SAFE_LINE = 1024;`

Well under the ~3,150 characters the pane was seen to keep.

### `scripts/herdr-launch-length.test.mjs`: `` const HOSTILE = `Don't stop. "Quoted" and 'single', a $HOME, a \`tick\`, a \\ backslash,\nand a second line; & | > < * ? ! ~ #end`; ``

Every shell-hostile character a system prompt could carry.

### `scripts/herdr-launch-length.test.mjs`: `` const typedLine = (argv) => `claude ${argv.slice(argv.indexOf("--") + 1).map(shellQuote).join(" ")}`; ``

The words after `--` are what herdr hands to the pane's shell.

### `scripts/herdr-launch-length.test.mjs`: `assert.equal(after("--model"), agent.model);`

The short flags are untouched.

### `scripts/herdr-naming.test.mjs`: `import test from "node:test";`

scripts/herdr-naming.test.mjs — the two things the operator's sidebar depends
on: which transcript belongs to a lane, and what a row is called.

Both were found by the first live epic run (docs/findings.md 3.6, 3.7).

### `scripts/herdr-naming.test.mjs`: `process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "afk-test-claude-"));`

Lanes write workspace trust into Claude Code's global config; keep it out of
the real ~/.claude.json.

### `scripts/herdr-naming.test.mjs`: `const testHome = mkdtempSync(join(tmpdir(), "afk-herdr-home-"));`

The transcript probe is intentionally hermetic: the runtime reads the
process home, and this test must not write into a user's real Claude data.

### `scripts/herdr-naming.test.mjs`: `const cwd = mkdtempSync(join(tmpdir(), "afk-transcript-"));`

The merger runs with cwd = the repo root, which is exactly where a HUMAN's
Claude Code session in that repo writes its transcript. Newest-file-wins
bound the merger to the operator's own session: it reported their tokens as
the lane's, then read the word "auth" out of their conversation and declared
the login dead, failing an integration whose merge was never attempted.

### `scripts/herdr-naming.test.mjs`: `writeFileSync(human, JSON.stringify({ text: "we should fix the auth death path" }) + "\n");`

Written second, so it is strictly newer than the lane's own transcript.

### `scripts/herdr-naming.test.mjs`: `assert.equal(transcriptFile(cwd, 0, '${cwd}/.afk/runs/9/builder-1/prompt.md'), null);`

And a lane whose agent has not spoken yet binds to NOTHING rather than
adopting whichever session happens to be active in the same directory.

### `scripts/herdr-naming.test.mjs`: `const full = "#3 · throwaway run to validate afk epic end to end";`

Clipped between words: what survives must end exactly where a word ends in
the untruncated string, never part-way through one.

### `scripts/herdr-orphan-reap.test.mjs`: `import test from "node:test";`

scripts/herdr-orphan-reap.test.mjs — a retry must free its own previous
attempt's orphaned herdr agent name before re-claiming it (issue #100).

Under `runtime: herdr`, when attempt 1 fails, the agent name `afk-<task>` is
not released — the pane's process died but the workspace lingers idle, still
holding the name. Attempt 2's `agent start` then fails `agent_name_taken` and
the lane is recorded failed for a reason belonging to neither the ticket nor
attempt 1. The human workaround is `herdr workspace close <id>`, read off the
error's candidate list (`… pane_id=w130:p1 workspace_id=w130 …`). This proves
the runtime does that itself: reap the stale workspace, then re-claim.

No live herdr: a fake `herdr` on PATH records every invocation and answers
with the shapes runtime-herdr.mjs reads.

### `scripts/herdr-orphan-reap.test.mjs`: `process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "afk-test-claude-"));`

Lanes write workspace trust into Claude Code's global config; keep it out of
the real ~/.claude.json.

### `scripts/herdr-orphan-reap.test.mjs`: `test("orphanFromNameTaken returns null when no workspace is named", () => {`

A name collision herdr reports without a workspace to close is not reapable —
closing nothing is right, and inventing a target is worse.

### `scripts/herdr-orphan-reap.test.mjs`: `test("reapTarget never targets our own workspace", () => {`

THE CATASTROPHIC GUARD: a collision naming our own workspace must never be
reaped — closing it kills the lane we are starting. Without the guard this
would return the workspace and the caller would close it out from under itself.

### `scripts/herdr-orphan-reap.test.mjs`: `const fixture = () => {`

The orphan holding the name is workspace `wSTALE`, pane `wSTALE:p1`. The fake
fails `agent start` with `agent_name_taken` (naming wSTALE) until that
workspace is closed; `pane rename wSTALE:p1 --clear` — the runtime's
liveness probe — fails, marking the orphan dead. So the ONLY way to a green
start is to close wSTALE first.

### `scripts/herdr-orphan-reap.test.mjs`: `const reaped = join(dir, "reaped");`

written once `workspace close wSTALE` runs

### `scripts/herdr-orphan-reap.test.mjs`: `test("a retry reaps its own orphaned agent name before re-claiming it", { timeout: 90_000 }, async () => {`

On HEAD (no reap): `agent start` keeps failing `agent_name_taken`, the backoff
ladder exhausts (~30s of 2/4/8/16s sleeps) and the lane is recorded failed to
start — for a reason belonging to a previous attempt. With the fix: the orphan
workspace is closed and the second start succeeds. Timeout is generous so the
red run reaches its assertion rather than tripping the test harness.

### `scripts/herdr-orphan-reap.test.mjs`: `const close = list.findIndex((c) => c === "workspace close wSTALE");`

The reap must precede the successful re-claim, not follow it.

### `scripts/herdr-phase-demo.mjs`: `import { execFile } from 'node:child_process';`

> Live phase-DX demo: one real claude agent in a visible herdr pane, walking
> the 7-phase lane script and reporting each phase via scripts/report.mjs.
> Proves the sidebar row ("N/7 · Phase") updates while the agent works —
> no AFK scheduler, no worktree, no config.
>
>   node scripts/herdr-phase-demo.mjs [--model sonnet] [--keep]
>
> Costs real tokens (a tiny task). Workspace closes at the end unless --keep.

### `scripts/herdr-phase-demo.mjs`: `'--label', 'DEMO/#000 · fizzbuzz', '--no-focus');`

> Same shape a real lane gets from the DAG's epic: <epic>/#<ticket>.

### `scripts/herdr-phase-demo.mjs`: `for (let wait = 2000; ; wait *= 2) {`

> A fresh workspace's shell is not an interactive prompt yet; agent start
> rejects instantly until it is (slice-1 lesson). Retry with backoff.
> --strict-mcp-config with an empty config: outside a project the global
> MCP servers load (and one needs auth), which pushes claude past herdr's
> readiness timeout and the start silently retries forever. The demo needs
> no MCP at all, so skip them and start in seconds.

### `scripts/orchestrator-herdr.mjs`: `import { execFile } from 'node:child_process';`

Start, read, message, restart and stop an Orchestrator session in herdr (#208).

An Orchestrator is a full interactive `claude`, the same kind of process a
herdr lane runs (runtime-herdr.mjs `laneAgentStartArgs`), not a sub-agent.
Delta from the lane argv: no --dangerously-skip-permissions (the Orchestrator
runs in auto mode with the profile below, like a Desktop session), no
--strict-mcp-config/--no-chrome (it keeps the operator's session tools), and
--name plus --remote-control so it shows in the Claude Desktop sidebar.

  node scripts/orchestrator-herdr.mjs start   <name> --cwd <checkout> --prompt-file <launch-line.md> [--model opus]
  node scripts/orchestrator-herdr.mjs restart <name> --cwd <checkout> --prompt-file <launch-line.md> [--model opus]
  node scripts/orchestrator-herdr.mjs read    <name> [--lines 80]
  node scripts/orchestrator-herdr.mjs prompt  <name> <text>
  node scripts/orchestrator-herdr.mjs relay   <name> --said <verbatim> --at <HH:MM TZ> --session <title>
  node scripts/orchestrator-herdr.mjs relay   <name> --decided <text>
  node scripts/orchestrator-herdr.mjs stop    <name>

A `prompt` arrives as typed user input, and the Orchestrator's auto-mode
classifier cannot tell it from the owner. So an owner decision travels only
through `relay`, in one of two fixed shapes, logged before it is sent: a
verbatim quote with its session and time, or a decision the chief of staff
made itself, labelled as not the owner's. `prompt` stays for scheduling.

### `scripts/orchestrator-herdr.mjs`: `export const ORCHESTRATOR_SETTINGS = {`

The Orchestrator profile: what it needs without a person approving each call.
It runs the afk runner and starts its own herdr lanes. Auto mode's classifier
still rules on everything else.

### `scripts/orchestrator-herdr.mjs`: `export const orchestratorProfile = (owner) => {`

The owner's own additions to the profile: extra allow rules and an `autoMode`
block (the classifier reads `autoMode` from a --settings file, not from
project settings). Only the owner writes owner-settings.json; this script
only reads it, so no agent widens its own permissions through a start.

### `scripts/orchestrator-herdr.mjs`: `const settingsFile = (name) => {`

One file per Orchestrator: a new start must never rewrite the profile a
running Orchestrator was started with.

### `scripts/orchestrator-herdr.mjs`: `export const formatRelay = ({ said, decided, at, session }) => {`

The two shapes an owner decision may take on its way to an Orchestrator.
A quote with no session or time is refused: it is the shape a laundered
permission takes.

### `scripts/orchestrator-herdr.mjs`: `export const markSuggestion = (ansi) => ansi`

A plain screen read drops styling, so Claude Code's greyed (SGR 2) prompt
suggestion after ❯ reads as text the owner typed. Mark it, then strip ANSI.
2026-10-12: two suggestions were reported to the owner as his unsent drafts.

### `scripts/orchestrator-herdr.mjs`: `export const transcriptAgeMin = (sessionId, now = Date.now()) => {`

Minutes since the Orchestrator's transcript last changed: its cache is 1 h
(5 min on usage credits), and a message past that re-sends it all cold.

### `scripts/orchestrator-herdr.mjs`: `export const COLD_AFTER_MIN = 55;`

The cold guard (#227): at or past this idle age a message re-sends the
whole transcript cold (a 1-hour main-session cache, with 5 minutes of
margin). No override flag, by the owner's ruling: "I will never pass this".

### `scripts/orchestrator-herdr.mjs`: `const coldRefusal = async (name) => {`

The refusal for a cold Orchestrator, or null when it may be messaged. An
unknown age (no session, no transcript, or not in herdr's list) is refused
too: the guard fails closed, because a cold re-send is the error it exists
to prevent and an unknown age may be one.

### `scripts/orchestrator-herdr.mjs`: `if (/agent_not_found/.test(err.message)) return null;`

Only a real not-found means "no agent"; herdr being down must not read as stopped.

### `scripts/orchestrator-herdr.mjs`: `if (/agent_name_taken/.test(err.message) || wait > 16_000) {`

A workspace's shell needs a moment before agent start accepts it.

### `scripts/orchestrator-herdr.mjs`: `try {`

`agent start` returns when the process exists, not when claude reads input.
The launch line carries the authorizations, so a failed wait or prompt is fatal
and the workspace is closed rather than left holding the name.

### `scripts/orchestrator-herdr.mjs`: `const startOpts = () => {`

Reads the launch line up front, so a bad path fails before restart stops anything.

### `scripts/orchestrator-herdr.mjs`: `const run = openRun();`

The start gate (#227): an Orchestrator starts only under an open chief
of staff run, so the run's store and check-in exist before it does. A
solo `afk epic` never comes through here.

### `scripts/orchestrator-herdr.test.mjs`: `import test from "node:test";`

scripts/orchestrator-herdr.test.mjs — the argv that starts an Orchestrator in
a herdr pane (#208). Nothing here talks to herdr or a model.

### `scripts/orchestrator-herdr.test.mjs`: `assert.throws(`

No <name>: main must run and fail with the usage error, not exit 0 silently.

### `scripts/orchestrator-herdr.test.mjs`: `const runWithFakeHerdr = async (argv, env = {}) => {`

A fake `herdr` on PATH that logs each call, so main's ordering is testable.

### `scripts/orchestrator-herdr.test.mjs`: `const cosRoot = join(dir, "cos");`

The chief of staff's store lives in this temp home; an open run is opened
through the store module, as `afk cos start` would leave it.

### `scripts/orchestrator-herdr.test.mjs`: `import { formatRelay, markSuggestion, orchestratorProfile } from "./orchestrator-herdr.mjs";`

--- Chief-of-staff command over Orchestrators (2026-10-12) ---

### `scripts/orchestrator-herdr.test.mjs`: `const ansi = "  done.\r\n❯ \x1b[0m\x1b[2mgo with salvage if the fixer gate is green\x1b[0m\r\n";`

`herdr agent read --format ansi` of an idle Orchestrator: the input line is ❯ + a dim (SGR 2) suggestion.

### `scripts/orchestrator-herdr.test.mjs`: `assert.match(markSuggestion("❯ \x1b[0mmerge it\x1b[0m"), /❯ merge it/);`

Text the user really typed is not dim, and stays.

### `scripts/orchestrator-herdr.test.mjs`: `assert.throws(() => formatRelay({ said: "x", at: "13:14 IST" }), /--session/);`

A quote with no source is the laundering shape.

### `scripts/orchestrator-herdr.test.mjs`: `assert.ok(!existsSync(join(settingsArg, "..", "settings.json")));`

The shared profile the running Orchestrators were started with is never rewritten.

### `scripts/orchestrator-herdr.test.mjs`: `test("cold guard: a prompt to a session idle 56 min exits non-zero with the restart line; at 54 min it is delivered", async () => {`

--- Cold guard and start gate (#227) ---

### `scripts/orchestrator-herdr.test.mjs`: `for (const argv of [["prompt", "o", "status?"], ["relay", "o", "--decided", "salvage 548"]]) {`

No transcript under ~/.claude/projects: the age cannot be read.

### `scripts/orchestrator-lag.mjs`: `import { existsSync, readFileSync, readdirSync } from "node:fs";`

scripts/orchestrator-lag.mjs — how long after a lane finishes, fails or gets
stuck the Orchestrator tells the owner about it.

Lane events come from the runner's log (`.afk/agent-auto.log`, or
`.afk/archive/<run>/agent-auto.log`). The Orchestrator is the interactive
Claude session whose first user message says "You are the Orchestrator for
this epic"; it mentions a lane when an assistant text block (what the owner
reads, not a tool call or thinking) names the task at or after the event.

  afk orchestrator-lag --project=<repo-path> [--epic=<id>] [--json]

`AFK_TRANSCRIPTS_ROOT` moves the transcript root (the tests set it).

### `scripts/orchestrator-lag.mjs`: `export const LANE_EVENTS = [`

One pattern per lane outcome the owner wants to hear about, taken from the
runner's `say(` lines in scripts/auto.mjs. Retries ("failed; retrying") and
rate-limit waits are not here: the lane is still working.

### `scripts/orchestrator-lag.mjs`: `const RETRY = /^AUTO: builder (\S+) (?:failed(?: — .*)?; retrying with a fresh agent|attempt \d+ started)/;`

A timeout or a silent exit followed by a retry is not an event: the lane is still working.

### `scripts/orchestrator-lag.mjs`: `export const mentions = (text, task) => {`

A one- or two-digit id ("2", "42") is everywhere in prose, so only `#42` counts for it.

### `scripts/orchestrator-lag.mjs`: `export const orchestratorTranscripts = (repo, root = transcriptsRoot()) => {`

Orchestrator transcripts of a repo, by epic id: sessions in its Claude Code project folders.

### `scripts/orchestrator-lag.mjs`: `export const lagRows = (events, texts) => events.map((event) => {`

One row per event: first mention at or after it, lag in minutes, missed when late or never.

### `scripts/orchestrator-lag.mjs`: `export const runsOf = (repo, epics = []) => {`

The runs of a repo: each archived run's log, the live one, and each named epic's worktree run.

### `scripts/orchestrator-lag.mjs`: `export const epicLag = ({ log, repo, epic, root = transcriptsRoot() }) => {`

One run's lag for the close row: `{ events, mentioned, missed, medianLagMin }`, or null with no log or no Orchestrator transcript.

### `scripts/orchestrator-lag.test.mjs`: `writeFileSync(join(folder, "other.jsonl"), [`

Not an Orchestrator: a session in the same folder that names every lane.

### `scripts/orchestrator-lag.test.mjs`: `assert.equal(byTask["635"].mentionedAt, "2026-11-12T13:24:00.000Z");`

In time: 4 minutes after the commit. The 12:50 mention predates it.

### `scripts/orchestrator-lag.test.mjs`: `assert.equal(byTask["636"].lagMin, 40);`

Late: the 14:05 tool call and thinking name 636 but do not count; text at 14:40 is 40 min on.

### `scripts/orchestrator-lag.test.mjs`: `assert.equal(byTask["637"].mentionedAt, null);`

Never: only the non-Orchestrator session named 637 and 638.

### `scripts/runtime-herdr.mjs`: `import { execFile } from 'node:child_process';`

Herdr runtime: run builders (and the merger) as interactive claude sessions
inside herdr panes instead of headless subprocesses. AFK still owns
scheduling, worktrees, verification, and integration; herdr is execution +
visibility.

Completion is layered (docs/herdr-plan.md): herdr agent state is only the
wake-up signal; the authoritative signal is the report file the agent
writes via scripts/report.mjs; the verifier remains the truth. Herdr waits
are always bounded — the CLI itself can wait forever.

The session transcript claude writes under ~/.claude/projects/<cwd-slug>/
is polled as a side channel: per-lane token spend, a second freshness
signal, and fast detection of auth death (an expired OAuth session shows
up there long before any timeout would fire).

### `scripts/runtime-herdr.mjs`: `const TRANSCRIPT_EVERY_TICKS = 6;`

~30s

### `scripts/runtime-herdr.mjs`: `const IDLE_UNREPORTED_MS = 90_000;`

An idle agent that never reported: give it time to type the report command,
then fall through to verification — the branch is the truth anyway.

### `scripts/runtime-herdr.mjs`: `const BLOCKED_EXTRA_MS = 45 * 60_000;`

blocked is a human gate, not a failure; extend the deadline once, loudly.

### `scripts/runtime-herdr.mjs`: `const detail = (err.stderr || err.stdout || '').trim().slice(0, 300);`

execFile buries herdr's JSON error on stderr; surface it.

### `scripts/runtime-herdr.mjs`: `const herdrBin = (() => {`

terminal-notifier does not run a click's `-execute` in the runner's shell: it
hands it to /bin/sh with launchd's PATH (/usr/bin:/bin:/usr/sbin:/sbin).
`herdr` lives in ~/.local/bin, which is not on it, so a bare `herdr` in the
command resolved to nothing and every click since this shipped did nothing,
silently — a failing click is indistinguishable from an inert one. Resolve
the same binary `exec('herdr', ...)` above would find, once.

### `scripts/runtime-herdr.mjs`: `return null;`

Deliberately null, not a bare 'herdr'. Falling back to the bare name would
rebuild the exact command this exists to replace, and ship a click that
dies in silence — which the rest of this file already calls worse than a
click that does nothing.

### `scripts/runtime-herdr.mjs`: `const isShellToken = (value) => /^[A-Za-z0-9._-]+$/.test(String(value ?? ''));`

The workspace id is interpolated into a shell string, never into a
filesystem path, so the bar is "cannot end the command", not "is a real id".

### `scripts/runtime-herdr.mjs`: `export const laneClick = (workspaceId) =>`

The extra half of a LANE click: focus the workspace that raised it.

Raising the terminal is not here — `notify()` in lib.mjs does that for every
notification the runner sends, because every one of them means "come and
look". This is the part only a lane can offer: which workspace to land in
once the window is up. A click with only the raise leaves you in herdr but
on whatever workspace you left it on.

Null when there is nothing safe to attach: a `--runtime=direct` lane has no
workspace, and an unresolvable herdr has no command worth shipping.

### `scripts/runtime-herdr.mjs`: `export const notify = (message, {`

A lane notification, clickable straight into the pane that raised it.

`workspaceId` is optional and the click is attached only when it is present:
a `--runtime=direct` lane has no workspace, and `herdr workspace focus
undefined` on click is worse than an inert notification.

`taskId` is the TICKET number, not the lane key. A task is worked by two
lanes in sequence — the builder (`15`) and the integrator (`merge-15`) — and
keying the group on the lane meant one ticket could leave two live
notifications. Grouping on the ticket keeps the invariant the group exists
for: one ticket, one notification, saying the latest thing.

### `scripts/runtime-herdr.mjs`: `kind = null,`

The event name, not a severity. `NOTIFY_ONLY` in lib.mjs decides which of
these still interrupts; by default only `lane_blocked` does.

### `scripts/runtime-herdr.mjs`: `level: 'error',`

Not a parameter. Every lane notification means the lane has stopped and
wants a human, so there is no severity to choose — and a `level` knob
here is how the routine traffic got in the first time.

### `scripts/runtime-herdr.mjs`: `const epicOf = (root) => {`

--- naming: the epic is what the operator recognises in the sidebar --------
Optional `epic: { id, title }` on the DAG, which the orchestrator records in
`.afk/state.json`. Every visible name derives from it, so a glance at the
agent panel answers "which epic, which ticket". Read per call (cheap, and
state is rewritten constantly during a run); absent epic falls back to the
pre-epic naming.

### `scripts/runtime-herdr.mjs`: `const cleanTitle = (title) =>`

The sidebar is narrow, so every wasted character costs a real word of the
ticket name. An epic issue is conventionally titled "Epic: <thing>", and
inside a panel where every row IS an epic that prefix says nothing — drop it.

### `scripts/runtime-herdr.mjs`: `const LABEL_BUDGET = 38;`

Truncate on a word boundary. Left to herdr the cut lands mid-word at whatever
the pane width happens to be; doing it here means the operator always sees
whole words and a predictable ellipsis.

### `scripts/runtime-herdr.mjs`: `return clip('${epic ? '${epic.id}/' : ''}#${task.id} · ${cleanTitle(task.title)}');`

The epic prefix stays: the agents panel is flat, so a bare `#4` there does
not say which run it belongs to.

### `scripts/runtime-herdr.mjs`: `let registryTurn = Promise.resolve();`

Parallel lanes adopt concurrently; serialize read-modify-write on the
registry file so one lane's save cannot clobber another's.

### `scripts/runtime-herdr.mjs`: `export const mainCheckout = (root) => {`

The repo's MAIN checkout, which is `root` unless `root` is a linked worktree.

herdr refuses `worktree open` whenever the source it resolves is a linked
worktree — `{"code":"linked_worktree_source","message":"New and open worktree
actions start from the repo parent workspace."}`. Measured: the refusal is
about the SOURCE, not the lane. The identical lane path opens fine from a
main-checkout source and is refused from a linked-worktree one, whichever
worktree the lane itself was created in. That single rule cost six lanes on
brightpath #9 (docs/reflection/brightpath/epic-9.md), and it is why an epic
could not run from its own worktree.

`--git-common-dir` is absolute from a linked worktree and `.git` from the
main checkout, so resolve it against `root` before taking the parent. A bare
or unreadable repo falls back to `root`: herdr will refuse as before, which
is no worse than today and better than guessing a path that does not exist.

### `scripts/runtime-herdr.mjs`: `return false;`

Listing is a compatibility probe. If it is unavailable, the create path
below preserves the pre-list behaviour and lets Herdr report its error.

### `scripts/runtime-herdr.mjs`: `const expected = resolve(root);`

FAIL CLOSED: a matching label is not identity. Herdr's workspace list is
session-wide, so inspect each candidate's panes and adopt only one rooted
in this checkout. Refusing an ambiguous or unreadable candidate costs a
sibling workspace; adopting another repository sends the merger to the
wrong tree.

### `scripts/runtime-herdr.mjs`: `if (registry.parentWorkspaceId && !registry.parentPaneId) {`

Registries written before parentPaneId existed cannot host the merger;
rebuild the parent workspace once.

### `scripts/runtime-herdr.mjs`: `if (!await adoptExistingParent(root, registry)) await createParent(root, registry);`

The registry is disposable launch state. Herdr survives a driver
restart, so adopt the exact-label workspace before creating a sibling.

### `scripts/runtime-herdr.mjs`: `else try {`

A workspace opened before the epic was named (or under the previous epic)
keeps its old label otherwise — relabel is idempotent and cheap.

### `scripts/runtime-herdr.mjs`: `const adoptLane = ({ root, task, worktree }) => withRegistry(root, async (registry) => {`

Adopt an AFK-created worktree as a herdr workspace grouped under the repo
workspace. Retries reuse the lane's existing pane (scrollback is evidence).

### `scripts/runtime-herdr.mjs`: `if (existing.workspaceId) try {`

The sidebar row shows the workspace label, not the pane title: a retry
must relabel both or it keeps the name it was opened under.

### `scripts/runtime-herdr.mjs`: `const open = async () => herdr('worktree', 'open', '--path', worktree,`

`--cwd` names the SOURCE herdr resolves the repo from, not the group the
lane lands in — sidebar grouping comes from the repo herdr resolves, and
every lane of this repo resolves to the same one. It must be the main
checkout: an epic running from its own worktree would otherwise hand herdr
a linked worktree and be refused. (`--workspace` and `--cwd` are mutually
exclusive in herdr 0.8, so this replaces the id rather than joining it.)

### `scripts/runtime-herdr.mjs`: `try { await ensureParentWorkspace(root, registry); } catch {}`

The parent workspace hosts the integrator, not the lanes. Ensure it exists
and carries this epic's label while we are here, but never fail a lane over
it — `parentPane` builds it on demand if this did not.

### `scripts/runtime-herdr.mjs`: `worktree,`

What a parent rebuild needs to re-open this lane somewhere safe. The ids
alone do not say which worktree the pane belongs to.

### `scripts/runtime-herdr.mjs`: `const LANE_RESCUE_MS = 10_000;`

A lane rescue is a courtesy, not a gate: a lane that will not answer must not
be able to hold integration hostage, so the whole rescue runs under one
budget and the rebuild continues when it expires. Rebuild-and-re-adopt, never
wait-forever — a stalled integration is the worse error.

### `scripts/runtime-herdr.mjs`: `const readoptLanes = async (root, registry, rescueMs) => {`

Re-open every live lane against the parent workspace we have just built, so
that closing the old one cannot take a working builder with it.

Epic #27's lane 37: `parent workspace <id> rebuilt for the integrator` was
followed one line later by `lane 37 agent process died`. Lane workspaces are
grouped under the parent, so the rebuild reaped a builder that had already
written its files and spent 12k output tokens. Two of those tripped the
circuit breaker on a ticket that then passed in three minutes, untouched.

Never throws: a failed rescue is a lane we were going to lose anyway.

WHAT THE TESTS PROVE, AND WHAT THEY DO NOT. The two cases in
scripts/herdr-handshake.test.mjs prove the ordering — the replacement parent
is built and the live lanes re-opened onto it BEFORE the old workspace is
closed — and the non-blocking degradation: a lane that never answers expires
against `rescueMs` and the rebuild continues. Both assert against a recorded
`herdr` command sequence from a fake binary on PATH. They do NOT prove that a
real herdr session's lane panes survive an integrator rebuild: nothing on this
branch drives a live herdr. That needs a live run under `--runtime=herdr` with
a lane mid-flight, and it remains a human check after this branch merges.

### `scripts/runtime-herdr.mjs`: `.filter(([, lane]) => lane?.paneId && lane?.worktree);`

A registry written before lanes recorded their worktree cannot be
re-adopted — there is nothing to re-open. Old runs lose what they lost.

### `scripts/runtime-herdr.mjs`: `if (workspaceId && paneId) registry.tasks[id] = { ...lane, workspaceId, paneId };`

Only adopt ids herdr actually handed back: half a lane in the
registry is worse than the one we already had.

### `scripts/runtime-herdr.mjs`: `export const recreateParent = (root, say, { rescueMs = LANE_RESCUE_MS } = {}) =>`

Give up the parent workspace entirely and build a new one. `parentPane`
keeps a pane that merely *exists*; this is for a pane that exists and cannot
host an agent, where the only way forward is a pane we have never used.

Order matters and is the whole fix: build the replacement, move the live
lanes onto it, and only then close the workspace they used to hang from.

### `scripts/runtime-herdr.mjs`: `const interruptPane = async (paneId) => {`

Return a pane's agent to the shell prompt. Interrupt twice: once to stop
work, once to exit. True when both keystrokes were delivered; a pane herdr
cannot reach is reported, not thrown.

### `scripts/runtime-herdr.mjs`: `const stopAgent = async (name, pane) => {`

Stop the recorded agent and prove that Herdr released it.

A pane that accepted Ctrl-C is not necessarily free yet. Resetting its
worktree or starting a replacement while the old process is still alive is
how two agents end up writing one lane. Unknown liveness fails closed and
leaves the pane in place for diagnosis.

### `scripts/runtime-herdr.mjs`: `await interruptPane(pane);`

A Claude agent still running a command spends the first Ctrl-C on that
command and the second only arms "press again to exit", so one pair
does not stop it (#295). Send another pair while it is still live.

### `scripts/runtime-herdr.mjs`: `export const closeHerdrEpic = (root, { lanes = false } = {}) => withRegistry(root, async (registry) => {`

Close what this epic opened in herdr: the parent workspace hosting the
integrator, and — with `lanes` — any lane workspace `closeHerdrLane` never
reached.

Issue #111. `closeHerdrLane` runs at integration, and the only thing that
returned the integrator's pane to the shell prompt was the NEXT integrator to
reuse it (`interruptPane` above). The epic's last integrator has no
successor, so its claude TUI sat at its prompt forever — one orphan (with
its permission broker, ~420 MB) per closed epic, and the parent workspace
stayed in the sidebar with it. Interrupt it the same way, then close the
workspace.

Lane workspaces are closed only when asked. A failed or blocked lane keeps
its pane beside its retained worktree (auto.mjs, task cleanup) so a human can
read what happened; `afk finish` is where that worktree is pruned, so it is
also where the pane goes. The epic close leaves them.

Never throws: a reap that fails leaves exactly what every epic before it
left, and the counts say so. Returns `{ panes, workspaces }` — what was
actually interrupted and closed, not what was attempted — so `afk finish`
can print it and an orphan is visible rather than discovered in `ps`. Null
when there was no registry: nothing herdr-side belongs to this run.

### `scripts/runtime-herdr.mjs`: `if (Object.keys(registry.tasks ?? {}).length) saveRegistry(root, registry);`

Ids of panes that no longer exist must not survive for a restart to adopt:
the next integrator would be handed a closed pane. Lanes left open keep
their entries, so a retry after `afk reset` still finds its scrollback.

### `scripts/runtime-herdr.mjs`: `const SCROLLBACK_LINES = 2000;`

--- scrollback: the only output channel this runtime has -------------------
A herdr agent draws into a terminal; nothing writes `stream.jsonl`. So
`agent-output.log` was EMPTY for every lane of every herdr run, and when four
lanes crashed mid-work (epic-6 §3) `verification.json` could say `agentDied`
and a token count and nothing whatsoever about WHY. The retry then replaced
the pane and the reason was gone for good — two lanes died one second apart
and a third at 31s having spent zero tokens, and none of that is now
diagnosable. The recovery was right; the diagnosis has to survive it.

### `scripts/runtime-herdr.mjs`: `export const paneText = (response) =>`

`herdr pane read` answers in plain text; `herdr()` only parses JSON.

### `scripts/runtime-herdr.mjs`: `export const readPaneOutput = async (paneId) => {`

This pane's recent scrollback, or null.

Never throws and never fails a lane: a missing diagnosis is bad, and losing
an otherwise-complete lane to a failed diagnostic read is worse.

### `scripts/runtime-herdr.mjs`: `const settingsPath = (worktree) => resolve(worktree, '.claude', 'settings.local.json');`

--- permission preflight ---------------------------------------------------
The role owns the profile (scripts/roles.mjs); this only renders it to the
highest-precedence scope claude has — `.claude/settings.local.json` in the
agent's own directory. bypassPermissions stays, capped by the layers that
enforce in every mode: kernel-level sandbox writes limited to the worktree,
deny rules on credential paths, and the skill denies the role carries.
Written per worktree, removed before the produced-files scan so it never
counts as task output. The integrator runs at the project root, where
`.claude/` is the project's — it gets no file here, and carries its profile
on the invocation instead (`roleAgent`/`settings`).

### `scripts/runtime-herdr.mjs`: `const clearPreflight = (worktree) => {`

Undo `writePreflight`, and nothing else.

This used to be `rmSync(<worktree>/.claude, { recursive: true })`, which is
correct only when the runner created that directory. A project that TRACKS
`.claude/settings.json` — this repo does — had it deleted out of every lane,
and `git add -A` duly committed the deletion. It survived review because the
merges restored it, so the net branch diff looked clean; the first live epic's
closeout verifier caught it in the individual commits.

So: remove the one file, then remove the directory only if it is now empty.

### `scripts/runtime-herdr.mjs`: `const claudeConfigPath = () => resolve(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');`

--- workspace trust --------------------------------------------------------
An interactive `claude` in a folder it has not trusted stops at "Quick safety
check: Is this a project you created or one you trust?", so `herdr agent
start` timed out with `agent_not_ready` and the lane was filed as an infra
failure (gitsu-tools#1, 2026-11-12). `claude -p` skips the dialog, which is
why the direct runtime never hit it. Trusting a parent folder does not help:
inside a git repo Claude Code reads trust at the repo's own root only, and
every lane worktree is its own root.

Claude Code has no flag, env var or setting that skips the dialog in an
interactive session (checked against 2.1.322 `--help` and the docs), and its
own "not trusted" message names the record to set instead:
`projects[<path>].hasTrustDialogAccepted: true` in its global config. So the
runner sets exactly that key for the lane's worktree, and nothing else.
The file is rewritten by every running claude; read-modify-rename keeps the
window to one read, and mode 0600 is kept because the file holds the login.

### `scripts/runtime-herdr.mjs`: `if (error.code !== 'ENOENT') throw new Error('${path} is unreadable (${error.message})');`

An unreadable config is not ours to replace: leave it, and let the lane
meet the dialog rather than wipe the user's login.

### `scripts/runtime-herdr.mjs`: `const trustOrWarn = (dir, key, say) => {`

Fail direction: open. A lane that cannot be trusted still launches — it may
stop at the dialog, which herdr reports as agent_not_ready — because losing a
lane to a config write is worse than one that might stall. The log names the
cause so that agent_not_ready is not a mystery.

### `scripts/runtime-herdr.mjs`: `export const phaseLogPath = (runDir) => resolve(runDir, 'phases.jsonl');`

--- the phase walk, kept ---------------------------------------------------
`.afk-report.json` is OVERWRITTEN at every phase, so the walk a lane actually
took — Resolve at 22:07, Implement at 22:19, Test at 22:41 — existed only in
the pane title, for as long as the pane lived. The poll below reads that file
every 5s anyway, so appending each new phase costs one line and gives the
dashboard (and a post-mortem) the timings the pane used to keep to itself.
Sampled, not hooked: two phases inside one poll interval collapse to the
later one, which is why `step`/`total` are recorded — a gap in the numbers
says a phase went by too fast to see rather than never happening.

One file per attempt, beside that attempt's prompt: a retry gets its own walk
rather than appending to the one it is replacing.

### `scripts/runtime-herdr.mjs`: `export const recordPhase = (runDir, report, last) => {`

Append `report` to the attempt's phase log if it is a new phase or status.
@returns the key recorded, so the caller can carry it to the next tick.

### `scripts/runtime-herdr.mjs`: `return last;`

A phase we could not write is a lost timestamp, never a failed lane.

### `scripts/runtime-herdr.mjs`: `export const transcriptFile = (cwd, since, marker) => {`

--- session transcript side channel ---------------------------------------
`marker` is the lane's own prompt path, which appears verbatim in the first
message this agent sends. Newest-file-wins is NOT enough: the MERGER runs with
cwd = the repo root, and `~/.claude/projects/<root-slug>/` is exactly where a
human's own Claude Code session in that repo writes its transcript. On the
first live epic run the merger bound to the operator's session, reported its
101M cache-read tokens as the lane's, and then read the word "auth" out of the
human's conversation and declared the login dead — killing an integration whose
merge had not been attempted. Bind by content, never by recency.

### `scripts/runtime-herdr.mjs`: `return null;`

No file carries this lane's prompt yet: the agent has not spoken. Reporting
nothing is right — the alternative is reporting someone else's session.

### `scripts/runtime-herdr.mjs`: `export const transcriptShowsAuthDeath = (slice) =>`

Auth death in a lane's transcript is only a line Claude Code itself wrote for a
failed API call: `isApiErrorMessage: true` (with `error: "authentication_failed"`
on the real ones). The phrases also show up whenever the lane reads or quotes
code that names them — a tool_result from grepping this runner, an assistant
message citing it — and matching those killed live lanes of epic #183 (#178,
#179) as an expired login while `claude auth status` said loggedIn.

### `scripts/runtime-herdr.mjs`: `export const transcriptLimit = (slice) => {`

A usage limit in a lane's transcript is, like auth death, only a line Claude
Code wrote for a failed API call (`error: "rate_limit"`); a herdr lane has no
stream.jsonl, so this is where its quota and reset time show. The text ("weekly
limit · resets Aug 30 at 1am") is not matched: quoted text must not trip it,
and parseResetTime mis-reads that form. Claude Code never resumes after one.

### `scripts/runtime-herdr.mjs`: `const end = text.lastIndexOf('\n') + 1;`

Complete lines only: a line still being written is read whole next scan,
or a split auth-error line would parse as two fragments and be missed.

### `scripts/runtime-herdr.mjs`: `const pointerPrompt = (promptPath, phases) =>`

The phase walk a lane follows comes from the role (`role.phases`). The agent
mirrors it twice: as the checklist its prompt file directs (the implementer's
is a scratch file, the other roles' a visible plan in the pane), and via
report.mjs (deterministic state for AFK and the herdr sidebar). The scheduler
never parses the checklist — report.mjs is the only signal.

### `scripts/runtime-herdr.mjs`: `export const laneAgentStartArgs = (input) => buildHerdrAgentStartArgs(input);`

The full `herdr agent start` argv for a lane, returned not run, so a test can
assert its shape without spawning herdr. `broker` is the permission-broker
fragment (scripts/permission-broker.mjs `permissionBrokerArgs`) appended after
the role's own `--settings`: it is ADDITIVE — the deny-rule settings stand,
and the broker only adds where classifier escalations go (incident #53). Kept
here in the lane-spawn region rather than inlined so the wiring has one name.

herdr TYPES `claude <argv>` into the pane's shell, and a long typed line is
cut: at ~4,800 characters the pane kept ~3,150, stopping inside the quoted
standing instruction, so zsh sat in its continuation prompt and `claude`
never started (#161). So every payload is written to a file in `launchDir`
(the attempt's run dir) and the pane only ever sees its path: `--settings`
and `--mcp-config` take a file as readily as a string, and the standing
instruction has `--append-system-prompt-file`. Those writes are the one side
effect; the argv is still returned rather than run.
Keep the public seam used by the Herdr tests and callers, while the provider
split itself lives beside buildAgentCommand in lib.mjs.

### `scripts/runtime-herdr.mjs`: `const QUOTA_TEXT = /you(?:'|’)ve hit your usage limit|usage limit reached|quota exceeded|insufficient_quota/i;`

Three different facts (#292, defect 3). Exhaustion is a message that NAMES a
quota or usage limit, and only that sends the lane to Claude. A bare 429 or
"too many requests" is a transient throttle and keeps the ordinary
rate-limit wait. An auth failure is a dead login, also sent to Claude.

### `scripts/runtime-herdr.mjs`: `const atLineStart = (re) => new RegExp('(?:^|\\n)\\s*(?:error:\\s*)?(?:${re.source})', 'im');`

Pane text has no event structure, so a failure must START a line (after an
optional "Error:"). Prose that quotes an old error mid-sentence never does.

### `scripts/runtime-herdr.mjs`: `export const codexTerminalFailure = (text) => {`

Classify a Codex failure as 'quota', 'auth', 'rate-limit' or null, from
either a `codex exec --json` stream or an interactive pane's text.

In a stream only the provider's own failure events (`turn.failed`, `error`)
count; an `agent_message` quoting historical error text is the agent's
prose, not a failure. Non-JSON lines (pane text, CLI stderr) count only
when the failure starts the line.

### `scripts/runtime-herdr.mjs`: `export const orphanFromNameTaken = (message) => {`

A retry can inherit its own previous attempt's still-registered agent name.
herdr does not free `afk-<task>` when that attempt's pane process dies (and
the 32-char cap on agentLabel drops the attempt suffix, so attempt 2 asks for
the exact name attempt 1 orphaned), so `agent start` fails `agent_name_taken`.
The error names the workspace still holding the name in its candidate list
(`… pane_id=w130:p1 workspace_id=w130 …`) — the same fact the human reads off
it before running `herdr workspace close w130`. Parse it so the runtime can
reap that workspace and re-claim the name, exactly as the human workaround
does. Null when the message is not a name collision or carries no workspace.

### `scripts/runtime-herdr.mjs`: `export const reapTarget = (message, ourWorkspace) => {`

The orphan a start may reap to free its name, or null. A collision naming our
OWN workspace is never reapable — closing it would kill the very lane we are
starting — so this guard is the catastrophic one and lives in its own testable
seam. Liveness is checked at the call site (it needs a herdr probe): a live
holder is real work, not an orphan, and is left to fail rather than killed.

### `scripts/runtime-herdr.mjs`: `const runHerdrAgent = async ({ role, key, taskId, cwd, paneId, workspaceId, agent, promptPath, say, onPid, attempt, recoverPane = null, checklistPath = null, idleUnreportedMs = IDLE_UNREPORTED_MS }) => {`

Core lifecycle shared by builder and merger lanes. Returns the shape
worker.mjs/integrate.mjs get from runAsync, extended with tokens and
failure-cause flags: { status, timedOut, tokens, authFailure?, agentDied? }.

### `scripts/runtime-herdr.mjs`: `const finish = (result) => {`

`paneId` is the pane this lane ENDED on, which `recoverPane` may have
moved. The caller reads its scrollback, so it has to be told where to look
rather than reusing the id it passed in.

### `scripts/runtime-herdr.mjs`: `const finishStopped = async (result) => {`

FAIL DIRECTION: closed for Codex lanes, whose stop check #293 added. A
Claude lane that finished (status 0) stays finished whatever the stop
proves, as on main; its failures still fail closed.

### `scripts/runtime-herdr.mjs`: `await interruptPane(pane);`

A reused pane may still host a previous agent; return it to the shell
prompt first.

### `scripts/runtime-herdr.mjs`: `const broker = backend === 'claude'`

A freshly opened workspace's shell needs a moment before it counts as an
interactive prompt; agent start rejects instantly until then. Retry with
backoff instead of failing the lane on a race we caused ourselves.
The lane's rendered prompt file carries the ticket body and the ledger
notes, which is the context the broker rules from; the task id names the
lane. Both are already in scope here, so the wiring needs nothing from the
callers in worker.mjs/integrate.mjs.

### `scripts/runtime-herdr.mjs`: `if (backend === 'claude') trustOrWarn(cwd, key, say);`

Every try, not once: a running claude can write its config back over
the entry while this loop backs off.

### `scripts/runtime-herdr.mjs`: `if (recoverPane && !recovered && /agent_pane_busy/.test(err.message)) {`

agent_pane_busy is not the boot race the backoff above is for: the
pane is held by an agent that outlived the orchestrator that started
it (herdr does not tie pane lifetime to the parent process), so it
never frees itself and waiting only fails slower. Give the pane up
and start in one we have never used. This costs the lane's
scrollback, which retries otherwise keep as evidence — hence only
this fault, and only once.

### `scripts/runtime-herdr.mjs`: `unsafePriorAgent = true;`

Fail closed: refusing to launch does not prove the previous
writer stopped. Keep worker reset/teardown blocked as well.

### `scripts/runtime-herdr.mjs`: `wait = LADDER_RESTART_MS;`

the doubling below restores the full 2s ladder

### `scripts/runtime-herdr.mjs`: `const orphan = reaped ? null : reapTarget(err.message, workspace);`

agent_name_taken: a stale orphan from a previous attempt still holds
this lane's name (issue #100). Free it the way the human does — close
the workspace the error names — then re-claim, once. Guard against
reaping our own workspace, and never close a pane that is still alive:
a live holder is real work, not an orphan, and losing it is the worse
error, so leave the start to fail rather than kill it.

### `scripts/runtime-herdr.mjs`: `wait = LADDER_RESTART_MS;`

the doubling below restores the full 2s ladder

### `scripts/runtime-herdr.mjs`: `const prompt = pointerPrompt(promptPath, role.phases);`

No notification here, deliberately. A lane starting needs nothing from a
human, and a ticket starts twice (builder, then integrator) — grouping
could dedupe the Notification Centre entry but not the banner or the
sound, so an epic still interrupted once per lane per role for news the
dashboard and the pane titles already carry. The runner notifies when it
wants you, and otherwise stays quiet.
`agent start` returns when the PROCESS exists, not when claude is ready to
read a prompt. Sending it immediately drops the keystrokes into a CLI that
is still booting: the agent then sits at its prompt having been told
nothing, writes no report, and 90 seconds later the lane is "idle without
a report" with an exit code of 0 and no transcript. Epic #7's lane 8 died
exactly that way and took both its dependants with it
(docs/findings.md 3.13).

### `scripts/runtime-herdr.mjs`: `try {`

Confirm it landed. An agent that accepted a prompt leaves idle; one that
is still idle with no report never heard us, and one more send costs a
second against a lane that would otherwise burn its whole deadline doing
nothing. Guarded on the report file so a lane that genuinely finished in
under 20s is never prompted twice.

### `scripts/runtime-herdr.mjs`: `const runDir = dirname(promptPath);`

The attempt's own directory, which is where its prompt was rendered. Taken
from the prompt rather than rebuilt from ids so it cannot drift from what
worker.mjs and integrate.mjs already chose.

### `scripts/runtime-herdr.mjs`: `if (AGENT_GONE.test(err.message)) {`

The alias is cleared when the process exits: a vanished agent means
the claude process died. Fail fast instead of waiting out the clock.

### `scripts/runtime-herdr.mjs`: `const worthIt = continuations < MAX_CHECKLIST_CONTINUATIONS`

Idle is a report, not proof of done (lib.mjs `openChecklistItems`).
Open items and budget left: send the agent back and restart the clock.

### `scripts/runtime-herdr.mjs`: `if (continuations) {`

Before a continuation this lane was idle, and idle is handed on as status 0.
A continuation that runs out the clock must not turn that into a timeout.

### `scripts/runtime-herdr.mjs`: `export const runHerdrRole = async ({ role, root, task, worktree, agent, promptPath, attempt, say = console.log, onPid = () => {}, checklistPath = null, idleUnreportedMs = IDLE_UNREPORTED_MS }) => {`

Run one role in herdr. `role.pane` decides where: a `lane` role gets the
task's own worktree workspace and a runner-owned permission preflight; a
`parent` role runs in the repo workspace's root pane, where `.claude/` is
the project's and the profile rides on the invocation instead.

Returns the shape worker.mjs/integrate.mjs get from runAsync, extended with
tokens and failure-cause flags.

### `scripts/runtime-herdr.mjs`: `recoverPane: async () => {`

Drop the registry entry first, or `adoptLane` reuses the pane we are
running away from.

### `scripts/runtime-herdr.mjs`: `return {`

Read here, not later: `auto.mjs` closes this lane's workspace on retry and
on cleanup, and `adoptLane` hands the pane to the next attempt. Once
either happens the reason this lane stopped is unrecoverable.

### `scripts/runtime-herdr.mjs`: `const paneId = await parentPane(root, say);`

The parent pane runs beside its lanes, and serialized integration means
one agent at a time there by design.

### `scripts/runtime-herdr.mjs`: `try { await herdr('pane', 'rename', paneId, agentLabel(key, attempt)); } catch {}`

The parent workspace keeps the stable epic label for restart adoption;
give the reused merger pane the task-bearing agent name instead.

### `scripts/runtime-herdr.mjs`: `recoverPane: () => recreateParent(root, say),`

The integrator has no second worktree to fall back to, so a busy parent
pane used to be fatal to the whole epic rather than to one merge.

### `scripts/runtime-herdr.mjs`: `return {`

The parent pane is reused by every merge, so a failed integration's output
is overwritten by the next one rather than destroyed with the pane. Same
capture, same reason.
