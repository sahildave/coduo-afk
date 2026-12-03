# Hub and chief-of-staff tooling

Status: accepted (recorded 2026-12-03 from code comments)

The decisions behind `afk hub` (its LaunchAgent, HTTP server, send path and page) and the chief-of-staff helpers (`cos/permissions.mjs`, `cos-handoff.mjs`), moved out of code comments. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

### `scripts/launchd/hub.mjs` — `import { spawnSync } from "node:child_process";`

scripts/launchd/hub.mjs — the user LaunchAgent that keeps `afk hub` on 4099 (#229).

Beside the check-in's agent (cos-checkin.mjs), with the same shape. The differences: the hub is a server, so it starts at load and launchd restarts it when it exits (RunAtLoad, KeepAlive), throttled to once every 30 s so a port held by something else is retried, not hammered. It is installed once per machine (`afk hub install`), not per run: the hub runs between runs.

### `scripts/launchd/hub.mjs` — `export const install = ({ node, afk, port, env, logPath, home = homedir() }) => {`

Write and load the agent, replacing any earlier one. Throws on failure.

### `scripts/launchd/hub.mjs` — `export const uninstall = ({ home = homedir() } = {}) => {`

Unload and delete the agent. Never throws.

### `scripts/hub/send.mjs` — `import { spawn } from "node:child_process";`

scripts/hub/send.mjs — store, then relay or queue, one hub request (#229).

The order is the contract: the item is appended to the store before anything else, so a crash at any later point loses nothing. Then, only when the target is warm, it goes through `orchestrator-herdr relay`, the cold- guarded path every owner message to an Orchestrator takes, as a verbatim quote with the hub as its session. `delivered` is logged only when the relay exits 0. Anything else (a cold or absent target, a relay that fails or times out, the cold guard refusing) is logged `queued`, and the session reads it with `afk hub queue <target>` when it next starts.

### `scripts/hub/send.mjs` — `const clock = (date) =>`

`16:28 GMT+5:30`: the relay's `--at` (when the owner said it).

### `scripts/hub/send.mjs` — `const relay = (target, text, session, at, env) => new Promise((resolve) => {`

Its own process group, so a timeout kills `herdr agent prompt` with it and the prompt cannot land after the item is logged queued (#236 H3).

### `scripts/hub/send.mjs` — `export const send = async (fields, env = process.env) => {`

Send one item. `fields` is `{target, anchor, text}` for a comment or `{target, verdict, text, via: "respond"}` for a response. Returns what the page shows: `{id, steps, state, ageMin}`.

### `scripts/cos/permissions.mjs` — `import { readFileSync } from "node:fs";`

scripts/cos/permissions.mjs — does every `afk` verb a chief-of-staff run plans have a standing allow line? (#227)

The classifier refused merges, salvage and kills the owner had already approved in chat; the refusals surfaced at 3am. This finds the missing lines before the run starts. It reads `~/.claude/settings.json` `autoMode.allow` and `~/.afk-claude/orchestrators/owner-settings.json` (its `autoMode.allow` and `permissions.allow`), and writes neither: both are the owner's.

A line names a verb when it contains the verb not followed by another word: "Running `afk cos stop`" names `afk cos stop` but not `afk cos`, and `Bash(afk cos:*)` names `afk cos`.

### `scripts/cos/permissions.mjs` — `export const COS_VERBS = [`

The verbs a supervised run uses that the classifier has refused or would: the CoS's own CLI, the kill in `cos stop`, and the merge in `afk land` (epic #226, Out of Scope: The owner adds these lines himself).

### `scripts/cos/permissions.mjs` — `export const standingAllowLines = (home = homedir()) => {`

The allow entries that count, from both files under `home`.

### `scripts/cos/permissions.mjs` — `export const permissionsProbe = ({ verbs = COS_VERBS, home = homedir() } = {}) => {`

`{ ok, missing: [{verb, line}] }` for `verbs` against the standing lines.

### `scripts/hub/server.mjs` — `import { randomUUID } from "node:crypto";`

scripts/hub/server.mjs — the hub's HTTP surface (#229). Plain `node:http`, bound to 127.0.0.1 only.

GET  /            the page (scripts/hub/page.mjs) GET  /favicon.ico the coduo.co icon (icon.png, served as image/png) GET  /runs.json   the run list the page is drawn from GET  /usage.html, /lanes.html, /usage, /lanes, /lanes/compare the AFK spending and AFK lanes views (scripts/machine-views.mjs) GET  /targets     [{name, state}], state `warm Nm | cold Nm | no session` POST /comment     {target, anchor: {run, field}, quote?, text} POST /respond     {target, verdict, markdown}

Any page in the browser can POST to localhost, so every POST must carry the token this process put in its page (`x-afk-hub-token`), an `Origin`, when sent, that is this hub, and a `Host` that is this hub (a DNS-rebound name is refused). The Host check runs on every request, GETs included, so a DNS-rebound page cannot read the page or its token (#236 H2). The token is new on every start: a page left open across a restart is told to reload. GETs send no CORS header, so another origin can trigger them but never read them.

### `scripts/hub/server.mjs` — `export const hostRefusal = (req, { port }) =>`

Why any request is refused for its Host, or null.

### `scripts/hub/server.mjs` — `export const refusal = (req, { token, port }) => {`

Why a POST is refused, or null.

### `scripts/hub/server.mjs` — `const parseSend = (path, body) => {`

The fields to store for a POST body, or a string saying why it is refused.

### `scripts/hub/server.mjs` — `res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=86400" });`

icon.png is coduo-website app/icon.ico: a PNG despite that name.

### `scripts/hub/server.mjs` — `} else if (req.method === "GET" && path === "/targets") {`

/usage.html, /lanes.html and their JSON: the AFK spending and AFK lanes tabs, served from the modules the dashboard uses.

### `scripts/hub/server.mjs` — `server.listen(port, "127.0.0.1", () => { resolveStranded(env); resolve({ server, token }); });`

Only after the port is ours: a second `afk hub` that fails to bind must not queue the running hub's in-flight items.

### `scripts/cos-handoff.mjs` — `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";`

scripts/cos-handoff.mjs — `afk cos handoff <session>`, the derived handoff (#229).

node scripts/cos-handoff.mjs <session> [--notes-file=<path>] Render the handoff (scripts/cos/handoff.mjs), write it to <run>/handoffs/<session>-<time>.md, append a `handoff` event naming the file, and print it. The file is the `--prompt-file` of the restart line the cold guard prints. Notes: at most 8000 characters.

node scripts/cos-handoff.mjs --auto <session> The end-of-turn hook (a Claude Code Stop hook; it reads the hook's JSON on stdin). Writes the handoff only when the session's context is at least 150k tokens AND work is open; otherwise prints why it skipped. Never blocks the turn: exit 0 either way. There is no idle timer; nothing writes a handoff between turns.

Context is read from the transcript's last assistant message: input plus cache-read plus cache-creation tokens, the size of the next call's prompt. The 150k threshold is the epic's measured break-even (PR #172: a fresh session pays 41-54k on its first call and 51-73k exploring before its first edit, so below about 120k one cold re-send is cheaper than a restart).

### `scripts/cos-handoff.mjs` — `export const contextTokens = (transcriptPath) => {`

Tokens in the prompt of the transcript's last assistant call, or null.

### `scripts/hub/page.js` — `const anchorOf = (node) => ({ run: node?.closest("[data-run]")?.dataset.run ?? null, field: node?.closest("[data-field]")?.dataset.field ?? "page" });`

HUB: the anchor is run id plus a stable field key, from the markup, not the words

### `scripts/hub/page.js` — `const post = async (path, body) => {`

every failure says what did not happen and what to do next; what was typed stays on the page

### `scripts/hub/page.js` — `function targetPicker(name, prefer = null) {`

target picker: pills styled like the verdict, a dot per session state (warm / cold / none)

### `scripts/hub/page.js` — `const asks = $$("fieldset.ask");`

decisions: the needs-you items. Open until an option is picked or, for an Orchestrator's ask (no options, a textarea), words are written. A pre-checked recommendation is a value but not the owner's choice: `chosen` is set only by The owner's own change, and only a chosen ask reads "answered".

### `scripts/hub/page.js` — `const inResponse = (a) => !(queued(a) && !chosen(a));`

an Orchestrator's ask whose answer is already queued, and nothing new written: not part of this response

### `scripts/hub/page.js` — `const recNote = (a) => (!free(a) && !todo(a) ? ' (recommended: ${labelOf(a)})' : "");`

what the response says for an ask the owner has not chosen: an untouched recommendation is not sent as his answer

### `scripts/hub/page.js` — `let pop = null, popReturn = null;`

comments: on any selected words

### `scripts/hub/page.js` — `const allComments = () => (S.note.trim() ? [...S.comments, { anchor: { run: null, field: "page" }, quote: "", text: S.note.trim() }] : S.comments);`

the response: one markdown block the agent can apply without guessing the Respond modal's own comment box: the keyboard path to a comment, anchored on the page

### `scripts/hub/page.js` — `if (!chosen(a)) L.push('   → **no answer**${recNote(a)}');`

an Orchestrator's ask: The owner's words, verbatim, for the chief of staff to relay

### `scripts/hub/page.js` — `const open = left.length > 0;`

verdict only while a decision is still unanswered; Send goes to the hub with a picked target

### `scripts/hub/page.js` — `const target = targetPicker("ve-target", asks.some((a) => free(a) && chosen(a)) ? "cos" : null);`

An answer to an Orchestrator's ask is for the chief of staff to record and relay.

### `scripts/hub/page.js` — `setTimeout(() => location.reload(), 1500);`

reload so the page shows what the hub now holds (a queued card, an answered ask gone) and a sent answer is never sent twice

### `scripts/hub/page.js` — `asks.forEach((a, k) => { const q = $(".ask-q", a); if (q) { q.id ||= 'ask-q-${k}'; a.setAttribute("aria-describedby", q.id); } });`

a screen reader hears the question when it enters the options, not only the legend

### `scripts/hub/page.js` — `for (const a of asks) for (const kind of ["change", "input", "click"]) a.addEventListener(kind, (e) => { if (kind === "click" && !e.target.matches("input")) return; a.dataset.touched = "1"; refresh(); });`

"click" too: a click on the pre-checked recommendation fires no change, and it is the owner choosing it

### `scripts/hub/page.js` — `const copyByCommand = (text) => {`

HUB: a morning-report card's Copy prompt; the button sits in a <summary>, so the click must not toggle the card a browser that denies the Clipboard API (an embedded pane, no permission) still copies a selected textarea on the click's gesture

### `scripts/hub/page.js` — `const shown = b.closest("details")?.querySelector("textarea.prompt-text") ?? h("textarea", { class: "prompt-text", readonly: true, rows: "8", "aria-label": 'Prompt for ${epic}' });`

the prompt lives only in data-prompt: show it, selected, so it can be copied by hand

### `scripts/hub/page.js` — `const tabs = $$('.hub-tabs [role="tab"]');`

HUB (#243): tabs. Overview is the hub page; a run's tab frames its dashboard, loaded on first open. The open tab lives in the URL hash so the minute reload, and a bookmark, come back to it.

### `scripts/hub/page.js` — `if (key === "overview" && current !== "overview" && Date.now() - loadedAt > 60_000) { location.reload(); return; }`

Back on an Overview older than its reload interval: fetch a fresh one.

### `scripts/hub/page.js` — `setInterval(() => { if (current === "overview" && !dialog.open && !pop && getSelection().isCollapsed && !asks.some(chosen) && !S.note.trim() && !document.activeElement?.matches(":focus-visible")) location.reload(); }, 60_000);`

HUB: the page is a snapshot; reload it once a minute while nobody is mid-comment. Not while a run's tab is open: that would restart its dashboard frame. nor while a keyboard user is on the page (a reload drops their focus back to the top), nor over an unsent Respond comment

### `scripts/hub/page.js` — `setInterval(async () => {`

A run's dashboard can stop after the page loaded. While its tab is open, check /runs.json each minute; once the run is gone or not answering, reload, and the hash brings back its tab, now showing that state instead of a dead frame.

### `scripts/hub/page.js` — `if (current === "overview" || open.classList.contains("pin") || !$("iframe", document.getElementById(open.getAttribute("aria-controls")))) return;`

the pinned spending and lanes tabs have no run behind them

### `scripts/hub/page.js` — `(() => {`

scripts/hub/page.js — the afk hub page runtime (#229). scripts/hub/page.mjs inlines it.

Copied from visual-explainer's plan renderer, plan/plan.js, at https://github.com/owner/visual-explainer commit 9fa6a59 (branch feat/send-to-agent): `h`, the toast, queued text-selection comments (the selection button and the comment popover), the decision state, the Respond modal with its target pills, the verdict shown only while a decision is open, and the response markdown. Changes from the fork, all for the hub:

- a comment is anchored on `{run, field}` from the nearest `data-run` and `data-field`, never on DOM text; the selected words travel as `quote`;
- the popover can Queue (the fork's Save) or Send now (`POST /comment`);
- every POST carries the page's token header, and a 403 says to reload;
- a decision is open until one of its options is picked (the hub has no defaults to keep), and comments sent with a response leave the queue;
- no Glimpse or clipboard path for the response: the hub page is always served over http (the one clipboard write is a report card's Copy prompt);
- the last send's steps also show in `.ve-last`, until the page reloads 1.5 s after a send to show what the hub now holds.
- a target pill names its state in words (warm 2m, cold 121m, no session), so the dot is never the only cue.
- a pre-checked recommendation is not an answer: an ask reads "answered" only once the owner picks or types; an Orchestrator's ask is answered in The owner's words (a textarea), sent to the chief of staff verbatim.
