# The hub and the chief of staff CLI

Decisions recorded in the comments of `scripts/cos.mjs` (`afk cos`), `scripts/hub/threads.mjs` (what happens to each hub comment thread) and `scripts/hub/targets.mjs` (who the hub can send to, and when). Each entry is headed by the line of code the comment sat on, followed by the comment's own words.

## `scripts/hub/threads.mjs`

### `import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";`

> scripts/hub/threads.mjs — `afk hub threads`: what the chief of staff does
> with each comment thread on the hub artifact (#274).
>
> Input is the JSON the chief of staff writes from what `ArtifactComments
> read` showed: `{threads: [{id, status, activated, anchor, comments: [{by,
> at, sentToClaude, text}]}]}`. Output is one action per thread, as JSON
> lines. Rules, first match wins:
>   1. not activated                         skip (not sent to Claude)
>   2. resolved, or Claude spoke last        skip
>   3. last owner-side comment not the owner's  refuse
>   4. `thread <id>` already in relays.log   reply-only (the relay went)
>   5. by anchor: an Orchestrator's ask      answer-and-relay
>                 the chief of staff's ask   recorded (reply-only once it is)
>                 a run or gate card         relay to orch-<epic>
>                 #cos, #report, no anchor   cos
>                 a card not in --snapshot   ask-which-epic
>      A Respond from the hub artifact (a body starting `# Re: afk hub`,
>      sent as one thread on #cos) is a `cos` action whatever its anchor,
>      with its answers split out (`respondOf`, below); an answer to the
>      chief of staff's own ask is recorded (`routeThreads`, `record`).
>
> Fail direction: CLOSED. A thread whose author is not exactly the owner is
> refused, never relayed; a lost relay is a re-read away, a relayed stranger
> is not undoable. Each acted-on thread (anything but skip) is appended to
> `<cos root>/hub-threads.jsonl`, which is how the epic's Outcome is read.

### `const utcMs = (at) => {`

> The read shows comment times in UTC with no zone ("2026-10-19T07:33").

### `export const localAt = (at) => {`

> A comment time as the machine's local `HH:MM TZ`, the relay's `--at`.

### `` const relaySession = (threadId) => `afk hub artifact, thread ${threadId}`; ``

> The relay's --session. formatRelay (orchestrator-herdr.mjs) stores it in
> relays.log quoted, `in "<session>" at`, ahead of the owner's verbatim words.

### `try { texts.push(String(JSON.parse(line).text ?? "")); } catch { texts.push(line.replace(/\\"/g, '"')); }`

> A line that does not parse (a truncated append) still counts by its raw
> text, quotes unescaped, so rule 4's session match sees it. Fail
> direction: CLOSED. A bad line reads as relayed, so the thread is
> reply-only; a missed relay is a re-read away, a double relay is not.

### `const RESPOND = /^# Re: afk hub\s*\n/;`

> A Respond sent from the hub artifact (artifact-draw.mjs `buildResponse`).

### `export const respondOf = (text, { threadId, at }) => {`

> One Respond body, split. `items`: each answered `[ask:cos:<id>]`, as the
> queue item a local-hub Respond leaves for `afk hub queue cos` — a Respond
> holding that one decision, its `>` lines verbatim — so the chief of staff
> records and relays it the same way. Printed, never written to the inbox,
> except an answer to the chief of staff's own ask, which `routeThreads`
> records (status `recorded`): nothing else closes that ask.
> `gates`: each gate line, reported to the chief of staff only. Fail
> direction: CLOSED. Nothing here accepts a gate or carries a command that
> would; an owner's "accept" is a report the chief of staff acts on under
> its own delegation. Every item and gate carries `words`: the entry's `>`
> lines, prefix stripped, joined with `\n`, else `""`; a `from` entry drops
> its first `>` line, the option label. `unanswered`: the
> keys sent with no answer.
> `comments`: the `## Comments` lines, verbatim. A decision key of any other
> shape is not split; the whole body is still on the cos action's thread.

### `const quoted = lines.filter((line) => QUOTE.test(line)).map((line) => line.replace(QUOTE, ""));`

> A `from` entry's first `>` line is the option label buildResponse adds, not the owner's words.

### `export const routeThread = (thread, { asks = [], cards = null, relayed = [] } = {}) => {`

> The action for one thread. `asks` are the store's ask events; `cards` is
> the set of card ids the snapshot draws, or null with no snapshot; `relayed`
> the relays.log text fields.

### `` if (relayed.some((text) => text.includes(`"${relaySession(thread.id)}"`))) return { ...base, commentAt, action: "reply-only" }; ``

> The session with both its quotes, so thread 1 never matches thread 12.
> Owner words that quote a whole session still match: a lost relay (CLOSED).

### `export const routeThreads = ({ threads, snapshot = null, env = process.env }) => {`

> Every thread's action, and the log lines appended for the acted-on ones.
> `snapshot` is the parsed `afk hub snapshot` document, or null.

### `const record = (ask, text) => {`

> The owner's answer to the chief of staff's own ask, recorded as the local
> hub records a Respond (send.mjs `send`: `storeItem` {target cos, via
> respond}), so the ask closes as it does there (page.mjs `answers`). Marked
> read by cos at once: this output is the chief of staff reading it, and a
> queued copy would come back from `afk hub queue cos`. Fail direction:
> CLOSED, at most once. An ask already answered is never recorded again; the
> later words are still printed for the chief of staff, while a second
> record would be a second answer to one question.

## `scripts/hub/targets.mjs`

### `import { execFile } from "node:child_process";`

> scripts/hub/targets.mjs — who the hub can send to, and whether each is warm (#229).
>
> The targets are the chief of staff (`cos`) and every Orchestrator with a
> profile in ~/.afk-claude/orchestrators (the names `orchestrator-herdr.mjs
> start` writes, `orch-<epic>` by convention). Each one's state comes from
> `herdr agent list` and the age of its transcript's last write, the same
> reading the cold guard makes:
>
>   warm <N>m    idle under the cache window: the relay may send it now
>   cold <N>m    idle at or past the window: never messaged, queued instead
>   no session   not in herdr, herdr is down, or no transcript to age
>
> The window is the cold guard's 55 minutes. A machine whose sessions run on
> usage credits (a 5-minute cache) sets AFK_USAGE_CREDITS=1. An unknown age is
> never warm: the hub queues rather than guess.
>
> `cos` is warm only when a herdr agent is named `cos`. A Desktop chief of
> staff has no herdr agent, so it always reads `no session` and a comment to
> it always queues; it reads `afk hub queue cos` when it starts. Intended.
>
> herdr is asked asynchronously and its answer cached for a few seconds, so
> a slow herdr never stalls the hub and a burst of requests asks once.

### `export const listTargets = async (env = process.env, { now = Date.now() } = {}) => {`

> `[{name, state, ageMin, warm}]`, `cos` first, then Orchestrators by name.

### `export const targetState = async (name, env = process.env) =>`

> One target's state; a name with no profile and no session is `no session`.

## `scripts/cos.mjs`

### `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";`

> scripts/cos.mjs — `afk cos`, the chief of staff's CLI (#227).
>
>   afk cos start --mode=day|night [<epic>...]   open a run, install the check-in
>   afk cos log --kind=<kind> "<text>"           append a note, decision, grant,
>                                                comment or owner_intervention
>   afk cos ask --id=<slug> --title="<question>" [--why="<context>"]
>       --option="<value>|<label>|<detail>"... [--rec=<value>]
>                                                post a question to the hub
>   afk cos ask --id=<slug> --title="<question>" --from=orch-<n> [--option=...]...
>                                                an Orchestrator asks the chief of staff
>   afk cos answer --id=<slug> "<text>"          close an ask, recording the answer
>   afk cos report --file=<path.md> [--append]   store the morning report as report.md
>   afk cos plan --file=<plan.json>              store tonight's planned rows; the hub
>                                                draws them as "Tonight's plan"
>   afk cos run --ttl=<min> --purpose="<why>" -- <cmd>...
>                                                start a registered background process
>   afk cos checkin                              one check-in (launchd runs this)
>   afk cos handoff <session> [--notes-file=<path>] | --auto <session>
>                                                the derived handoff (scripts/cos-handoff.mjs)
>   afk cos stop                                 kill the register, unload the
>                                                check-in, close the run
>
> The only writer of the store (scripts/cos/store.mjs). Everything prints to
> STDOUT, refusals included: a supervising session reads stdout.

### `export const parseCos = (argv) => {`

> `--name=value` and `--name value` both; everything after `--` is the command.

### `export const parseEpicRef = (value) => {`

> `<project>#<n>`, `<owner>/<repo>#<n>` or a bare `<n>` -> { project, epic }, or null.

### `let peers = [];`

> Adopt runs already going: a CoS started later registers them, nothing more.

### `run.meta.epicRefs = positional.map(parseEpicRef).filter(Boolean);`

> createRun (store.mjs) keeps `epics` as given; `epicRefs` is the normalised form the hub matches on.

### `const hubArtifactLine = (env) => {`

> Saved machine-wide by `afk hub artifact --url`, so every run prints it.

### `const SESSION = /^[A-Za-z0-9][\w.-]{0,63}$/;`

> A question for the owner, rendered on the hub as a gate-style ask (#245).
> The answer comes back through the hub's Respond, as `[ask:cos:<id>]`.
> With `--from=orch-<n>` it is an Orchestrator's question to the chief of
> staff instead: options are optional (such a question is often open-ended),
> `afk cos checkin` prints it first, and `afk cos answer` closes it.

### `const answer = ({ flags, positional }, env) => {`

> Closes an ask and records the answer. Delivering it into the asking
> session is the chief of staff's relay, not this verb's. Like `report`, it
> works on the newest run after `afk cos stop`: an ask left open at the stop
> can still be closed.

### `const report = ({ flags }, env) => {`

> The morning report, as report.md in the open run's store, or the newest
> run's when none is open: the report is appended to after `afk cos stop`.
> The file is written inside the store lock, with the `report` event.

### `const append = flags.append === true && existsSync(path);`

> An append with no report yet is the report: an addendum heading on top
> would turn its whole text into an addendum.

### `const plan = ({ flags }, env) => {`

> Tonight's planned rows (scripts/hub/plan.mjs has the schema), stored whole
> as a `plan` event in the open run; a later plan replaces it on the hub.

### `const closed = (events) => events.some((event) => event.kind === "stop");`

> Registered only while the run is still open, checked under the store lock:
> a `stop` that landed after the spawn has already read the register, so a
> process appended behind it would never be killed.

### `const now = nowMs(env);`

> First, before anything else: an Orchestrator waiting on the chief of
> staff has ended its turn, so every other source reads it as idle.

### `const agent = uninstall({ home: homedir() });`

> Unload first and always: a check-in left behind by a crashed run is the
> timer that woke a session cold at 06:53 on 2026-10-13.

### `const outcome = { killed: [], gone: [], refused: [], survived: [] };`

> Kill, then close the run under the lock only if the register did not
> grow meanwhile; a `cos run` that registered during the kills is killed on
> the next pass rather than left behind a closed run.
