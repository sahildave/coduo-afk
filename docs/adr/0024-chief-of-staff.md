# 0024: The chief of staff

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/ask-autoclose.test.mjs`: `import test from "node:test";`

scripts/ask-autoclose.test.mjs — `afk cos checkin` closes an ask whose epic
finished: an `answer` event marked `auto`, which the hub already reads as closed.

### `scripts/ask-autoclose.test.mjs`: `const machine = (prState) => {`

A temp machine with a fake gh whose PR state is `prState`, and one peer run (sticky-notes #33).

### `scripts/ask-autoclose.test.mjs`: `const ask = (id, epic) => appendFileSync(file, '${JSON.stringify({ ts: new Date().toISOString(), kind: "ask", id, title: 'Q ${id}', why: "", options: [], rec: null, from: "orch-33", ...(epic ? { epic } : {}) })}\n');`

Asks are written as events, with the `epic` field the ask verb records.

### `scripts/cos-epic-refs.test.mjs`: `import test from "node:test";`

scripts/cos-epic-refs.test.mjs — `afk cos ask --epic` and `start owner/repo#n`
store normalised epic refs. Temp HOME and AFK_COS_ROOT, fake launchctl.

### `scripts/cos-epic-refs.test.mjs`: `const sh = (args) => new Promise((done) => {`

Async spawn: the fake hub lives in this process and must keep answering.

### `scripts/cos-handoff.mjs`: `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";`

scripts/cos-handoff.mjs — `afk cos handoff <session>`, the derived handoff (#229).

node scripts/cos-handoff.mjs <session> [--notes-file=<path>] Render the handoff (scripts/cos/handoff.mjs), write it to <run>/handoffs/<session>-<time>.md, append a `handoff` event naming the file, and print it. The file is the `--prompt-file` of the restart line the cold guard prints. Notes: at most 8000 characters.

node scripts/cos-handoff.mjs --auto <session> The end-of-turn hook (a Claude Code Stop hook; it reads the hook's JSON on stdin). Writes the handoff only when the session's context is at least 150k tokens AND work is open; otherwise prints why it skipped. Never blocks the turn: exit 0 either way. There is no idle timer; nothing writes a handoff between turns.

Context is read from the transcript's last assistant message: input plus cache-read plus cache-creation tokens, the size of the next call's prompt. The 150k threshold is the epic's measured break-even (PR #172: a fresh session pays 41-54k on its first call and 51-73k exploring before its first edit, so below about 120k one cold re-send is cheaper than a restart).

### `scripts/cos-handoff.mjs`: `export const contextTokens = (transcriptPath) => {`

Tokens in the prompt of the transcript's last assistant call, or null.

### `scripts/cos-handoff.mjs`: `try { hook = JSON.parse(readStdin() || "{}"); } catch {}`

no hook input

### `scripts/cos-handoff.test.mjs`: `import test from "node:test";`

scripts/cos-handoff.test.mjs — the derived handoff (#229). A fixture store,
fixture checkouts and a fixture `/peers` list; the handoff must name every
pointer a fresh session needs, as literal values, and nothing it would have
to search for. Fakes for herdr on PATH; no real store, session or dashboard.

### `scripts/cos-handoff.test.mjs`: `const repo = (name, epic, state) => {`

Two epic checkouts. 226 has a gate open and a git head; 300 is on a deploy cap.

### `scripts/cos-handoff.test.mjs`: `assert.doesNotMatch(out, /\bgrep\b|\bsearch\b|look (for|up|through)|find (the|out)|explore/i);`

Pointers, not instructions to go looking.

### `scripts/cos-handoff.test.mjs`: `const transcriptAt = (home, tokens) => {`

The Stop hook: Claude Code hands it {session_id, transcript_path} on stdin.

### `scripts/cos-handoff.test.mjs`: `assert.match(done.handoff(["--auto", "cos"], transcriptAt(done.home, 200_000)).stdout, /HANDOFF: wrote /);`

Finished epics, but a queued comment is still open work: written.

### `scripts/cos-handoff.test.mjs`: `test("'afk cos handoff' routes to the derived handoff with its flags", async (t) => {`

The same handoff through the operator's command, `afk cos handoff`: afk.mjs
checks the flags, scripts/cos.mjs routes the verb, and both flags arrive.

### `scripts/cos-handoff.test.mjs`: `const spaced = viaAfk(["cos", "--notes-file", notes]);`

The space form of --notes-file carries the notes too.

### `scripts/cos-handoff.test.mjs`: `const auto = viaAfk(["--auto", "cos"], transcriptAt(f.home, 149_999));`

The Stop-hook form: --auto, with the hook's JSON on stdin.

### `scripts/cos.mjs`: `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";`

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

### `scripts/cos.mjs`: `export const parseCos = (argv) => {`

> `--name=value` and `--name value` both; everything after `--` is the command.

### `scripts/cos.mjs`: `export const parseEpicRef = (value) => {`

> `<project>#<n>`, `<owner>/<repo>#<n>` or a bare `<n>` -> { project, epic }, or null.

### `scripts/cos.mjs`: `let peers = [];`

> Adopt runs already going: a CoS started later registers them, nothing more.

### `scripts/cos.mjs`: `run.meta.epicRefs = positional.map(parseEpicRef).filter(Boolean);`

> createRun (store.mjs) keeps `epics` as given; `epicRefs` is the normalised form the hub matches on.

### `scripts/cos.mjs`: `const hubArtifactLine = (env) => {`

> Saved machine-wide by `afk hub artifact --url`, so every run prints it.

### `scripts/cos.mjs`: `const SESSION = /^[A-Za-z0-9][\w.-]{0,63}$/;`

> A question for the owner, rendered on the hub as a gate-style ask (#245).
> The answer comes back through the hub's Respond, as `[ask:cos:<id>]`.
> With `--from=orch-<n>` it is an Orchestrator's question to the chief of
> staff instead: options are optional (such a question is often open-ended),
> `afk cos checkin` prints it first, and `afk cos answer` closes it.

### `scripts/cos.mjs`: `const answer = ({ flags, positional }, env) => {`

> Closes an ask and records the answer. Delivering it into the asking
> session is the chief of staff's relay, not this verb's. Like `report`, it
> works on the newest run after `afk cos stop`: an ask left open at the stop
> can still be closed.

### `scripts/cos.mjs`: `const report = ({ flags }, env) => {`

> The morning report, as report.md in the open run's store, or the newest
> run's when none is open: the report is appended to after `afk cos stop`.
> The file is written inside the store lock, with the `report` event.

### `scripts/cos.mjs`: `const append = flags.append === true && existsSync(path);`

> An append with no report yet is the report: an addendum heading on top
> would turn its whole text into an addendum.

### `scripts/cos.mjs`: `const plan = ({ flags }, env) => {`

> Tonight's planned rows (scripts/hub/plan.mjs has the schema), stored whole
> as a `plan` event in the open run; a later plan replaces it on the hub.

### `scripts/cos.mjs`: `const closed = (events) => events.some((event) => event.kind === "stop");`

> Registered only while the run is still open, checked under the store lock:
> a `stop` that landed after the spawn has already read the register, so a
> process appended behind it would never be killed.

### `scripts/cos.mjs`: `const now = nowMs(env);`

> First, before anything else: an Orchestrator waiting on the chief of
> staff has ended its turn, so every other source reads it as idle.

### `scripts/cos.mjs`: `const agent = uninstall({ home: homedir() });`

> Unload first and always: a check-in left behind by a crashed run is the
> timer that woke a session cold at 06:53 on 2026-10-13.

### `scripts/cos.mjs`: `const outcome = { killed: [], gone: [], refused: [], survived: [] };`

> Kill, then close the run under the lock only if the register did not
> grow meanwhile; a `cos run` that registered during the kills is killed on
> the next pass rather than left behind a closed run.

### `scripts/cos.test.mjs`: `import test from "node:test";`

scripts/cos.test.mjs — `afk cos`: the store, the register, the check-in and
the stop summary (#227). Every test drives the `afk` CLI against a temporary
HOME and AFK_COS_ROOT, with fakes for launchctl, herdr, gh,
vercel-deploys-left and terminal-notifier on PATH. Nothing real is touched.

### `scripts/cos.test.mjs`: `const stat = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();`

A killed child of a non-reaping pid 1 lingers as a zombie: dead, not alive.

### `scripts/cos.test.mjs`: `test("store: 20 concurrent 'afk cos log' calls never interleave a line", async () => {`

Passes without the lock too (one O_APPEND line does not interleave on Linux);
the next test is the one that proves the lock is honoured.

### `scripts/cos.test.mjs`: `const texts = Array.from({ length: 20 }, (_, i) => String.fromCharCode(97 + i).repeat(8_000));`

Long lines, so an unlocked writer would have room to interleave.

### `scripts/cos.test.mjs`: `writeFileSync(lock, JSON.stringify({ pid: process.pid, token: "held" }));`

Held by this live test process: the append must wait.

### `scripts/cos.test.mjs`: `writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 7, token: "dead" }));`

Held by a pid that no longer exists: taken over, not waited on.

### `scripts/cos.test.mjs`: `writeFileSync(join(m.runDir(), "events.lock"), JSON.stringify({`

A live pid (this test) whose recorded start is an hour before its real one:
the writer that held the lock died and its pid went to another process.

### `scripts/cos.test.mjs`: `const path = join(m.runDir(), "events.jsonl");`

The recorded process started an hour before the live one: a reused pid.

### `scripts/cos.test.mjs`: `writeFileSync(lock, JSON.stringify({ pid: process.pid, token: "held" }));`

Hold the store lock, start `cos run`, and close the run while it waits:
exactly what a `cos stop` landing between its spawn and its append does.

### `scripts/cos.test.mjs`: `await new Promise((done) => setTimeout(done, 3_000));`

Let stop read the (empty) register and block on the lock.

### `scripts/cos.test.mjs`: `const fixtureRuns = (m) => {`

Five runs: one at a gate, one finished, one stalled, one with a red Vercel
deploy, one healthy. Each is a checkout with its own .afk/state.json.

### `scripts/cos.test.mjs`: `test("check-in: a \"no dashboard\" run whose log stopped moving raises the stall trigger", () => {`

#277: a run whose dashboard failed to start is listed "no dashboard", not
"running". It is a live run all the same, and a log that stopped moving is a
stall, which the check-in only checked for "running".

### `scripts/cos.test.mjs`: `test("check-in: a run the store knows whose dashboard does not answer is counted and flagged not_answering, once", async () => {`

The hub demo, scenario 3: atlas#1232's dashboard died after the night
began. The hub listed it (from the store's roots) as not answering; the
check-in read only the sweep, counted 2 runs, and never said a word.

### `scripts/cos.test.mjs`: `assert.equal(event.runs.find((run) => run.epic === "304").deploy, "red");`

Unknown is not a cap: a red deploy stays red.

### `scripts/cos.test.mjs`: `test("'afk fate', 'afk land' and 'afk hub' are built and registered with their flags", () => {`

`fate` (#228), `land` (#228) and `hub` (#229) are built; their own test files
cover them. Here only the dispatcher's side: each is registered with the flags
#227 gave it, and none still says "not built yet". Every call takes a path
that exits before the script does any work: `--help` and an unknown flag are
answered by afk.mjs itself, and the usage paths stop before `gh` or a port.
A bare `afk hub` would serve on the real 4099 and never exit.

### `scripts/cos.test.mjs`: `const refused = run(verb, ...(verb === "hub" ? ["--port=0"] : []), "--not-a-flag");`

`--port=0` makes hub.mjs refuse before it listens, should afk.mjs ever
stop refusing the unknown flag first.

### `scripts/cos.test.mjs`: `test("report: --file stores report.md in the open run, a second call replaces it, --append adds an Addendum heading", () => {`

cos-night-2026-10-13: the morning report lived only in chat, and an
Orchestrator waiting on the chief of staff read as idle for 67 minutes.

### `scripts/cos.test.mjs`: `assert.equal(m.cos("stop").status, 0);`

After stop the run is closed; an addendum still lands in it, the most recent run.

### `scripts/cos.test.mjs`: `test("parseReport: a heading may put a colon, dash or bracket after the epic, or an owner/ prefix before the repo", async () => {`

Fable review of feat/cos-report-hub: a heading with a colon after the epic
or an owner prefix fell into the summary, so its epic got no card.

### `scripts/cos.test.mjs`: `assert.equal(JSON.parse(readFileSync(join(m.env.AFK_COS_ROOT, "hub-artifact.json"), "utf8")).url, url);`

Machine-wide, beside the runs, not inside one.

### `scripts/cos/checkin.mjs`: `import { spawnSync } from "node:child_process";`

scripts/cos/checkin.mjs — the check-in, with no model and no session
messages (#227).

It reads: every run the hub lists (`listRuns`: the `/peers` sweep, which the
AFK_COS_PEERS file stands in for in tests, plus each checkout the store knows
whose dashboard the sweep missed), each run's .afk/state.json and
agent-auto.log age, the machine gate lock, each Orchestrator's transcript age
(herdr agent list), each run's PR and its Vercel check (`gh pr view`), and
`vercel-deploys-left`. It appends one `checkin` event and notifies through
the runner's notify path only on a stall, an open gate, a red deploy, a
finished run or a dashboard not answering, and only when that trigger is new
since the last check-in.

Fail direction: OPEN for every input. A source that cannot be read is
recorded as `unknown` and the check-in still writes its event; a check-in
that dies on one bad source leaves the whole picture blank.

### `scripts/cos/checkin.mjs`: `export const STALL_MIN = 55;`

heartbeat.mjs's default: the builder timeout (45 min) plus 10.

### `scripts/cos/checkin.mjs`: `const peers = (env) => listRuns(env);`

The hub's run list (`listRuns`): the sweep, plus every checkout the store has
seen whose dashboard the sweep did not find, probed on its recorded port and
listed as `not answering` when nothing answers. The check-in and the hub
therefore count the same runs.

### `scripts/cos/checkin.mjs`: `export { openGates };`

`openGates` lives in runs.mjs, which this module imports; re-exported so its callers are unchanged.

### `scripts/cos/checkin.mjs`: `export const deploysLeft = () => {`

A number, or `unknown` when the tool is missing, fails or prints no number.

### `scripts/cos/checkin.mjs`: `const live = isLive(peer);`

"no dashboard" is a live run whose dashboard failed to start (#277): it can
stall exactly like a "running" one.

### `scripts/cos/checkin.mjs`: `if (deploy === "red" && left === 0) deploy = "deploy_cap";`

A red build on a capped day is the cap, not the code (story 15).

### `scripts/cos/checkin.mjs`: `...(run.status === "not answering" && !run.finished ? [{ kind: "not_answering", epic: run.epic, root: run.root }] : []),`

A closed epic's dashboard is expected to stop; any other is not.

### `scripts/cos/checkin.mjs`: `export const closeFinishedAsks = (run, runs, env) => {`

An ask that names its epic (`epic: {project, epic}`) closes by itself once
that epic's PR is merged or closed, or its run closed: an `answer` event, which
every reader of open asks already honours, marked `auto`. Idempotent: an
ask with an answer is skipped, so a second check-in appends nothing.

### `scripts/cos/handoff.mjs`: `import { spawnSync } from "node:child_process";`

scripts/cos/handoff.mjs — render a handoff from the store and `/peers` (#229).

A handoff is what a fresh session needs to carry on a cold one's work:
pointers and state, every one a literal value, nothing the reader has to go
and find. Per epic: the Orchestrator and its cache state, the dashboard, the
state.json path, the PR, the head sha, the Vercel state, the open gates and
one next action. Then the pending relays (with the commands that read and
acknowledge them), the register, and the events tail. The model adds at
most NOTES_MAX characters (about 2k tokens) of its own notes; everything
else is derived here.

Sources, all read only: the open run (run.json, events.jsonl), the hub's
inbox, `listRuns` (the `/peers` sweep and its state.json fallback), each
checkout's .afk/state.json, `git rev-parse` in each checkout, and herdr's
agent list for the Orchestrators' idle age.

### `scripts/cos/handoff.mjs`: `const nextAction = (epic) => {`

One next action, the first that applies.

### `scripts/cos/handoff.mjs`: `export const buildHandoff = async ({ run, session, notes = "", env = process.env, now = new Date() }) => {`

Gather the handoff for `session` from the open `run`. Returns
`{ text, openWork }`; `openWork` is false when every epic has closed, nothing
is queued and no registered process is alive.

### `scripts/cos/register.mjs`: `import { spawn, spawnSync } from "node:child_process";`

scripts/cos/register.mjs — the process register (#227).

`afk cos run` is the only way the chief of staff starts a poller or timer,
so every one of them is in the store as a `process` event: pid, the pid's
start time read back from `ps`, owner, purpose, TTL, command and log file.
`afk cos stop` kills each one and checks it is gone.

The register covers operating-system processes only. A session stops its
own Monitors and sub-agents before it calls `afk cos stop`.

Fail direction: a pid whose start time no longer matches the recorded one
(gate-lock.mjs's reuse check) is NOT killed. Killing an unrelated process
that inherited the pid is worse than leaving an orphan, which the summary
names.

### `scripts/cos/register.mjs`: `const START_TOLERANCE_MS = 3_000;`

`ps` reports start time to the second (gate-lock.mjs START_TOLERANCE_MS).

### `scripts/cos/register.mjs`: `export const alive = (pid) => {`

`kill -0` says alive, and a zombie (killed, not yet reaped by a pid 1 that
does not reap) is not.

### `scripts/cos/register.mjs`: `export const startProcess = ({ cmd, dir, ttlMin, purpose, owner, env = process.env }) => {`

Start `cmd` detached, in its own process group, and describe it for the store.

### `scripts/cos/register.mjs`: `export const groupMembers = (pgid, sinceMs) => {`

The live members of process group `pgid` that started no earlier than
`sinceMs` (less the `ps` tolerance): `[{ pid, startedMs }]`. The time filter
is what keeps a reused pgid's unrelated processes out.

### `scripts/cos/register.mjs`: `export const stopProcesses = (registered) => {`

Stop every registered process and every member of its process group (it
was started detached, so its pid is the group id). A leader that exited
can leave children running in the group; they are found and killed too.
Returns `{ killed, gone, refused, survived }` as lists of
`{ pid, purpose, members?, reason? }`.

### `scripts/cos/register.mjs`: `result.gone.push({ pid, purpose });`

A dead leader with no start time: its group's members cannot be told
from a reused pgid's, so none are touched.

### `scripts/cos/register.mjs`: `const targets = () => groupMembers(pid, recorded).map((member) => member.pid);`

Members only, each by its own pid: a signal to the whole group could
reach a process that joined a reused pgid.

### `scripts/cos/report.mjs`: `import { existsSync, readFileSync } from "node:fs";`

scripts/cos/report.mjs — the morning report and the Orchestrators' open
questions (cos-night-2026-10-13).

The report is `report.md` in a run's store directory, written only by
`afk cos report`. Text before the first `## <repo>#<epic>` heading is the
summary; each such heading opens that epic's section. `--append` adds a
`## Addendum <ISO time>` heading and the new text, so a section the addendum
repeats (`## atlas#1232` again) joins the same card, after the addendum line.

An Orchestrator's question is an `ask` event with `from`; it is open until
an `answer` event names its id.

### `scripts/cos/report.mjs`: `const EPIC_HEADING = /^##\s+(?:[A-Za-z0-9][\w.-]*\/)?([A-Za-z0-9][\w.-]*)#(\d+)(?!\w)/;`

`## atlas#1232`, `## atlas#1232: parked at #1238`, `## atlas#1232 — done`,
or with an owner: `## owner/atlas#1232` (the repo is the part after the
slash). Anything but a word character may follow the number. A space before
the `#` (`## riverbend #72`) is no section: it reads like prose ("Advisor
trial #2"), so it is reported as a stray heading instead of guessed at.

### `scripts/cos/report.mjs`: `export const parseReport = (text) => {`

`{ summary, sections: [{ key, repo, epic, text }] }`, sections in the order
their first heading appears. A `##` heading that names no epic ("Advisor
trial") goes back to the summary. An addendum runs to the next addendum;
its heading leads every section it repeats, and shows in the summary only
when the addendum has summary text. Headings inside a code fence are text.
`stray` lists the `##` lines outside a fence that name `#<digits>` but opened
no section, so `afk cos report` can warn about them.

### `scripts/cos/report.mjs`: `let addendum = null;`

The addendum heading in force, and whether the summary has shown it yet:
an addendum that only repeats epic sections adds nothing to the summary.

### `scripts/cos/report.mjs`: `try { meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")); } catch {  }`

a run with no readable run.json still has its report

### `scripts/cos/report.mjs`: `export const epicRoot = ({ meta, events }, { repo, epic }) => {`

The checkout of `<repo>#<epic>` as this run recorded it: its adopted list
and its check-in rows, matched on the epic number. The section's repo is a
GitHub name and the row's project is the clone's directory, which differ
(atlas vs atlas-workspace), so a root counts only when its project, or
the checkout's origin remote, names the repo, even when it is the only one.
Null when no root matches, or several do; the caller says so rather than guess.

### `scripts/cos/store.mjs`: `import { randomUUID } from "node:crypto";`

scripts/cos/store.mjs — the chief of staff's central store (#227).

One directory per run under `~/.afk-claude/cos/<run>/` (root overridable by
AFK_COS_ROOT): `run.json`, written once when the run opens, and
`events.jsonl`, append-only. `afk cos` is the only writer. A run is open from
its `run.json` until its first `stop` event.

Appends take a per-run lock in the style of gate-lock.mjs: the lock file is
published with link(2) from a fully written temp file, and a holder whose
pid is dead is removed through gate-lock's breaker (`takeOver`), so a
crashed writer never wedges the store.

Fail direction: CLOSED for writes (an append that cannot take the lock in
10 s throws; a lost event is worse than a failed command) and LOUD for reads
(a hand-edited line is returned in `flagged` and printed by every reader,
never skipped silently).

### `scripts/cos/store.mjs`: `export const LOG_KINDS = ["note", "decision", "grant", "comment", "owner_intervention"];`

The kinds a person or a session may write with `afk cos log`. The rest are
written by the verb that owns them.

### `scripts/cos/store.mjs`: `export const nowMs = (env = process.env) => {`

The clock. AFK_COS_NOW (an ISO time) is the tests' fake.

### `scripts/cos/store.mjs`: `const START_TOLERANCE_MS = 3_000;`

gate-lock.mjs's reuse check: `ps` reports start time to the second. A holder
with no recorded start time reads as the same process, so it is waited on.

### `scripts/cos/store.mjs`: `export const appendEvent = (dir, kind, fields = {}, env = process.env, { unless = null } = {}) => {`

Append one event, stamped by this process's clock. Returns the event, or
null when `unless(events)`, read under the lock, says not to append: the
one way a writer can act on the store as it is at the moment of writing.
`fields` may be a function of those same events.

### `scripts/cos/store.mjs`: `export const readEvents = (dir) => {`

Every event of a run, plus every line that is not one. A bad line stays in
the file and in `flagged`; callers print `flagLines(flagged)`.

### `scripts/cos/store.mjs`: `export const openRun = ({ root = cosRoot() } = {}) => {`

The open run: the newest run with no `stop` event. Returns
`{ id, dir, meta, events, flagged }` or null.

### `scripts/cos/store.mjs`: `export const newestRun = ({ root = cosRoot() } = {}) => {`

The newest run, open or closed: `{ id, dir, meta, events, flagged }` or
null. `afk cos report` writes here when no run is open, because the report
is also appended to after `afk cos stop`.

### `scripts/cos/store.mjs`: `export const createRun = ({ root = cosRoot(), mode, epics = [], adopted = [], env = process.env }) => {`

Open a new run. `run.json` is written once and never rewritten.

### `scripts/launchd/cos-checkin.mjs`: `import { spawnSync } from "node:child_process";`

scripts/launchd/cos-checkin.mjs — the user LaunchAgent that runs
`afk cos checkin` on the run's cadence (#227).

launchd, never a Desktop scheduled task: a scheduled task is a Claude
session, and the check-in must run with no model and survive every session.
`install` writes the plist and bootstraps it; `uninstall` boots it out and
deletes the plist. Both shell out to `launchctl` on PATH, which tests fake.

### `scripts/launchd/cos-checkin.mjs`: `export const renderPlist = ({ mode, node, afk, env, logPath }) => {`

The plist. The environment carries PATH (launchd's is bare) and the store root.

### `scripts/launchd/cos-checkin.mjs`: `export const install = ({ mode, node, afk, env, logPath, home = homedir() }) => {`

Write and load the agent, replacing any leftover one. Throws on failure.

### `scripts/launchd/cos-checkin.mjs`: `if (existsSync(path)) launchctl("bootout", '${domain()}/${LABEL}');`

A leftover agent from a run that died is replaced, not doubled.

### `scripts/launchd/cos-checkin.mjs`: `export const uninstall = ({ home = homedir() } = {}) => {`

Unload and delete the agent. Returns what it did, never throws.
