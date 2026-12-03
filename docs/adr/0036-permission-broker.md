# The permission broker

Decisions behind `scripts/permission-broker.mjs`, the MCP permission-prompt tool that rules on a lane's classifier escalations from the ticket text instead of a human (incident #53).

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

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

### `scripts/permission-broker.mjs`: `const sentences = corpus.split(/[\n;]+|[.!?]\s+/);`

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

### `scripts/permission-broker.mjs`: `} catch {  }`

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
