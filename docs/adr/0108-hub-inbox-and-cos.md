# Hub inbox, ask auto-close and the chief-of-staff handoff

Decisions behind the hub inbox (`scripts/hub/inbox.mjs`), `afk cos checkin` closing finished asks, and the derived `afk cos handoff`, moved out of code comments. Each entry names the file and the code line the comment sat on, followed by the comment's own words.


### `scripts/cos-handoff.test.mjs` — `import test from "node:test";`

scripts/cos-handoff.test.mjs — the derived handoff (#229). A fixture store,
fixture checkouts and a fixture `/peers` list; the handoff must name every
pointer a fresh session needs, as literal values, and nothing it would have
to search for. Fakes for herdr on PATH; no real store, session or dashboard.

### `scripts/cos-handoff.test.mjs` — `const repo = (name, epic, state) => {`

Two epic checkouts. 226 has a gate open and a git head; 300 is on a deploy cap.

### `scripts/cos-handoff.test.mjs` — `assert.doesNotMatch(out, /\bgrep\b|\bsearch\b|look (for|up|through)|find (the|out)|explore/i);`

Pointers, not instructions to go looking.

### `scripts/cos-handoff.test.mjs` — `const transcriptAt = (home, tokens) => {`

The Stop hook: Claude Code hands it {session_id, transcript_path} on stdin.

### `scripts/cos-handoff.test.mjs` — `assert.match(done.handoff(["--auto", "cos"], transcriptAt(done.home, 200_000)).stdout, /HANDOFF: wrote /);`

Finished epics, but a queued comment is still open work: written.

### `scripts/cos-handoff.test.mjs` — `test("'afk cos handoff' routes to the derived handoff with its flags", async (t) => {`

The same handoff through the operator's command, `afk cos handoff`: afk.mjs
checks the flags, scripts/cos.mjs routes the verb, and both flags arrive.

### `scripts/cos-handoff.test.mjs` — `const spaced = viaAfk(["cos", "--notes-file", notes]);`

The space form of --notes-file carries the notes too.

### `scripts/cos-handoff.test.mjs` — `const auto = viaAfk(["--auto", "cos"], transcriptAt(f.home, 149_999));`

The Stop-hook form: --auto, with the hook's JSON on stdin.

### `scripts/ask-autoclose.test.mjs` — `import test from "node:test";`

scripts/ask-autoclose.test.mjs — `afk cos checkin` closes an ask whose epic
finished: an `answer` event marked `auto`, which the hub already reads as closed.

### `scripts/ask-autoclose.test.mjs` — `const machine = (prState) => {`

A temp machine with a fake gh whose PR state is `prState`, and one peer run (sticky-notes #33).

### `scripts/ask-autoclose.test.mjs` — `const ask = (id, epic) => appendFileSync(file, '${JSON.stringify({ ts: new Date().toISOString(), kind: "ask", id, title: 'Q ${id}', why: "", options: [], rec: null, from: "orch-33", ...(epic ? { epic } : {}) })}\n');`

Asks are written as events, with the `epic` field the ask verb records.

### `scripts/hub/inbox.mjs` — `import { randomUUID } from "node:crypto";`

scripts/hub/inbox.mjs — comments and responses sent from the hub (#229).

They live in the store root, under `inbox/` (`<AFK_COS_ROOT>/inbox/events.jsonl`),
not in a run's directory: a comment queued for an Orchestrator must outlive
the chief-of-staff run it was sent during, and the hub must take one when no
run is open at all. The directory has no `run.json`, so `openRun` never
mistakes it for a run. Appends go through the store's locked `appendEvent`.

Every item is a run of `comment` events sharing one UUID `id`. The first,
`status: "stored"`, carries the payload and is written before anything else
happens. Later ones carry only `{id, status}`: `delivered` (the relay
succeeded), `queued` (the target was cold, absent, or the relay failed),
`read` (the session acknowledged it). The last status wins.

An item can be left at `stored` if the hub dies mid-relay (#236 H1). It is
never lost: a hub that starts writes `queued` for every such item
(`resolveStranded`), and every reader treats one older than the relay
timeout plus a minute as queued. Either way the note says it may already
have arrived: a duplicate is the right trade against a silent loss.

### `scripts/hub/inbox.mjs` — `export const storeItem = (fields, env = process.env) =>`

Store a new item first. Returns the stored event, `id` included.

### `scripts/hub/inbox.mjs` — `export const queueComment = (fields, env = process.env) => {`

Store and queue in one call, for a target that is not warm.

### `scripts/hub/inbox.mjs` — `export const readItems = (env = process.env) => {`

Every item, folded to `{...stored payload, status, statusAt}`, plus flagged lines.

### `scripts/hub/inbox.mjs` — `export const resolveStranded = (env = process.env) => {`

Queue every item still at `stored`. Only a hub that has just bound its port
calls this: no relay of its own is in flight, and it is the only relayer.

### `scripts/hub/inbox.mjs` — `export const queueFor = (target, env = process.env) =>`

The items a target has not acknowledged and was never delivered.
