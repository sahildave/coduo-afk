# Chief of staff: check-in, handoff and the morning report

Decisions behind `scripts/cos/` (check-in, handoff, report) and the tests that pin `afk cos`.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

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

### `scripts/cos-epic-refs.test.mjs`: `import test from "node:test";`

scripts/cos-epic-refs.test.mjs — `afk cos ask --epic` and `start owner/repo#n`
store normalised epic refs. Temp HOME and AFK_COS_ROOT, fake launchctl.

### `scripts/cos-epic-refs.test.mjs`: `const sh = (args) => new Promise((done) => {`

Async spawn: the fake hub lives in this process and must keep answering.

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
