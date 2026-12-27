# 0029: Process execution, markdown and shared helpers

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/free-port.mjs`: `import { createServer } from 'node:net'`

Ask the OS for a free TCP port. For tests that spawn a server.

Every test file here used to derive its port from `process.pid`, with a
per-file base and modulus: `47000 + (process.pid % 900)`. Fourteen call sites
across eight files, and the ranges overlapped — `46900 + (pid % 90)` sits
inside `46000 + (pid % 1000)`, and three different formulas shared 47000.

`afk.mjs selftest` runs those files concurrently, in processes whose pids are
near-sequential, so their bases land a few ports apart. Three of the files
then walk upward from their base (`++portSeed` per test) straight onto a port
a neighbouring file is holding. The result reads as a flaky suite: one failure
per run, a different test each time, and every one of them passing in
isolation. Port 0 lets the kernel pick something nobody else has.

There is a race left — the port is released before the caller binds it — but
it is the narrow kind everyone lives with, not the systematic collision above.
Call this as late as possible before spawning.

### `scripts/lib.mjs`: `export const run = (command, options = {}) => {`

Non-login shell on purpose: macOS `path_helper` (sourced by /etc/profile for
login shells) rewrites PATH and can put a system Node ahead of the nvm Node
this process runs on, which breaks toolchains pinned to the project's Node.

A spawn that fails outright (EAGAIN under process pressure, ENOMEM, a
missing cwd) returns `stdout: null` with `error` set, and every caller that
reads `.stdout.trim()` then threw a TypeError that killed the scheduler
(#136, epic #841: `ledgerDirty`). Fail direction: soft. The result reads as a
failed command — empty output, non-zero status, the spawn error in `stderr`
so a caller that logs stderr logs the cause — never as a crash.

### `scripts/lib.mjs`: `const DRAIN_MS = 2_000;`

How QUIET the pipes must go before a finished command's result is handed back
regardless. A quiet period, not a deadline: every chunk pushes it out again.
Fail direction: a clipped tail is worse than nothing only in a bug report,
while a call that never returns is the six-hour stall itself — so the total
wait is capped by DRAIN_CEILING_MS below and then we resolve. This window only
ever ELAPSES when something still holds the write end of the pipe; an ordinary
command's `close` arrives in the same breath as its `exit` and clears it, so
nothing pays for it on the normal path.

### `scripts/lib.mjs`: `const DRAIN_CEILING_MS = 10_000;`

The hard cap the quiet period is measured against, so a grandchild writing
without pause cannot hold the call open forever — which is the stall DRAIN_MS
exists to bound, reintroduced by the re-arming.

### `scripts/lib.mjs`: `export const KILL_ESCALATION_MS = 5_000;`

How long a timed-out command gets to honour SIGTERM before the group is
SIGKILLed. Exported so the guard's own test can wait past it rather than
hard-coding a second copy of the number.

### `scripts/lib.mjs`: `const startedAt = Date.now();`

When and under what load the command started, carried on the result for
the gate events scripts/measure.mjs records (#181). Additive: no reader
of a result depends on these.

### `scripts/lib.mjs`: `detached: true,`

Its own process group, so a timeout can kill what the command FORKED
rather than only the `sh` that forked it. Every real check is a fork —
a pipeline, a background job, `npm test` — and so is the agent CLI,
which starts per-lane MCP servers. Signalling the `sh` pid alone left
all of them running.

### `scripts/lib.mjs`: `let rearmDrain = null;`

Set by the `exit` handler below, and null until then: while the drain
window is open, every chunk that arrives pushes it back out.

### `scripts/lib.mjs`: `const killGroup = (signal) => {`

The group may already be gone — the `sh` exited between the timer firing
and here, or the SIGKILL escalation lands after the SIGTERM worked. Fail
direction: swallow the ESRCH. A stray signal error is a nuisance; an
unhandled rejection out of a reaper takes the whole runner down.

Swallowing is NOT a licence to signal late. Once the child has exited and
Node has reaped it, the kernel is free to hand that pid to somebody else,
and `process.kill(-pid)` would then land on a stranger's process group —
it is not the harmless no-op `child.kill()` is after a reap. Every caller
of this must know the child is still running; see the escalation below.

### `scripts/lib.mjs`: `try {`

Belt and braces for a caller that overrode `detached` through `...rest`:
the group id would not exist and the line above would be a no-op.

### `scripts/lib.mjs`: `const groupAlive = () => {`

Is anything still IN the child's process group? The only honest question
once the leader has been reaped, and it is also what makes the escalation
below safe: a pid cannot be reissued while a process group of that id
still exists, so an answer of "yes" is an answer of "and it is ours".
ESRCH means the group is empty and the pid is free — never signal it.

### `scripts/lib.mjs`: `escalation = setTimeout(() => {`

PID REUSE is why this asks before it signals. On the ordinary
path SIGTERM works, `exit` fires and Node reaps the child — and
this used to fire five seconds later at a pid the kernel had
already reissued, hitting whatever group holds it now. Every lane
this runner spawns is `detached`, so that is most likely a healthy
sibling lane's.

Gating on `exited` alone closed that window and opened another:
the fork case this escalation was WRITTEN for is a leader `sh`
that dies at SIGTERM while the grandchildren it forked trap the
signal and carry on — so `exit` always fired first and the SIGKILL
never once landed on the processes still burning the machine.
`groupAlive` keeps both: an empty group is a freed pid and is left
alone, a live one cannot have been reissued and is still ours.

FAIL DIRECTION: signal only what the kernel confirms is there.
SIGKILLing a group that is no longer ours, silently, from a
reaper, is worse than a survivor that `lsof` and teardown.mjs can
still find — so anything short of a positive answer does nothing.

### `scripts/lib.mjs`: `escalation.unref();`

Unref'd, and deliberately NOT cleared by `exit` or by `finish`:
the case it exists for is precisely the one where the child has
exited and the promise has settled while the group lives on.

### `scripts/lib.mjs`: `child.stdout?.destroy();`

Stop reading. A grandchild we could not kill still holds the write end,
and a live pipe keeps the runner's event loop alive long after the
result was handed back — the orchestrator would refuse to exit at the
end of a run over a `sleep` nobody owns any more.

### `scripts/lib.mjs`: `child.on("exit", (status, signal) => {`

`exit`, not `close`. `close` waits for the stdio pipes to shut as well,
and a grandchild that inherited them holds them open forever: the timer
fired, the `sh` died, and the caller went on awaiting — the timeout could
not unblock a lane for exactly the checks it exists for.

### `scripts/lib.mjs`: `exited = true;`

Set BEFORE the drain window, because Node reaps the child here and the
pid stops being ours from this moment, not from `finish`.

### `scripts/lib.mjs`: `const ceiling = Date.now() + DRAIN_CEILING_MS;`

A BARE TIMER HERE LOST THE WHOLE OUTPUT, not a tail of it. It competes
with libuv's poll phase, and timers run FIRST in each turn of the loop:
a synchronous block longer than DRAIN_MS between this event and the next
poll — routine, since concurrent lanes run `spawnSync` git constantly —
means the timer expires before a single byte has been read, and `finish`
destroys pipes holding everything the command wrote. A reviewer's probe
lost all 23,893 bytes a grandchild produced, and `renderPriorAttempts`
then reports "It produced no output" — corrupting exactly the evidence
#70 exists to improve. The old `close`-based resolve could not do this.

So: hop through `setImmediate`, which runs in the check phase, straight
AFTER poll — anything the kernel already had for us has been read and
delivered by the time `finish` tears the streams down. And re-arm on
every chunk, so output arriving in bursts is collected rather than cut
at the first window, bounded by DRAIN_CEILING_MS.

### `scripts/lib.mjs`: `export const details = ({ summary, body, open = false }) => {`

Collapsible markdown. One helper, because four renderers need the same shape
and GitHub is unforgiving about it.

### `scripts/lib.mjs`: `export const details = ({ summary, body, open = false }) => {`

A `<details>` block whose SUMMARY carries the finding, not just a label.

An epic closeout runs to hundreds of lines — a 48-criterion table, two
findings lists, a task table — and the reader who needs one number scrolls
past all of it. Collapsing is only safe if the collapsed state still answers
the question, so every caller passes counts and a verdict in `summary`: a
reader who never expands anything must still be able to say what happened.

Two GitHub constraints are handled here rather than at each call site:
markdown inside `<details>` only renders when a BLANK LINE follows the
`</summary>`, and a nested `<details>` needs the same. Getting either wrong
shows the reader raw HTML, which is worse than not collapsing at all.

`open` exists for the blocks that must not be hidden — the must-fix list is
the whole point of a closeout, and a fix pass that fell over has to be
visible without a click.

### `scripts/lib.mjs`: `const GRAPH_STYLE = {`

The task DAG as a picture. GitHub renders exactly one diagram format in a
PR body or an issue comment — a ```mermaid fence — and strips inline SVG and
every HTML artifact, so this is the only visual channel the runner has.

### `scripts/lib.mjs`: `const GRAPH_STYLE = {`

How a lifecycle is drawn. Colours are GitHub's own light-mode status palette,
which is legible against both themes; the emoji carries the same information
for anyone reading the raw markdown, a colourblind reader, or a client that
renders the fence as text.

### `scripts/lib.mjs`: `awaiting_acceptance: { mark: "⏳", class: "wait" },`

The literal, not the import: `AWAITING_ACCEPTANCE` is owned by
scripts/scheduler.mjs, which imports this file. `ready` above already
spells its lifecycles the same way, for the same reason.

### `scripts/lib.mjs`: `const graphLabel = (text, limit = 44) => {`

Mermaid label text is not markdown and not HTML-escaped for us.

Three characters break the parse and one breaks it subtly: a double quote
ends the label, a backtick opens Mermaid's own code span, `#` begins an
entity code (`#quot;`) so `#666` can swallow the digits after it, and a
newline ends the statement. Everything else survives inside quotes.

### `scripts/lib.mjs`: `export const renderTaskGraph = (dag, state = {}) => {`

The epic's tasks and their edges as a Mermaid flowchart.

This REPLACES the tasks table rather than sitting above it — a diagram added
to a document that already had a table makes the document longer, which is
the opposite of the point. The table stays, collapsed, for the reader who
wants the dependency ids as text.

What the picture says that the table could not: which failure blocked which
sibling. Epic #665's table showed 666 failed and 669 blocked as two
independent rows; the edge between them is the whole story of that run.

Returns "" for an empty DAG, so a caller can push it unguarded.

@param {object} dag normalised DAG
@param {object} state runtime state

### `scripts/lib.mjs`: `export const renderTaskGraphSection = (dag, state = {}) => {`

The graph, expanded when it earns the space and folded when it does not.

Measured on GitHub (owner/gitproj-demo#63, 2026-09-19): a Mermaid fence
renders in a `viewscreen.githubusercontent.com` iframe that auto-sizes to its
content, and the height scales with fan-out — 198px for epic #671's two
tasks, 345px for #203's five, and **662px for #654's seven**, where one task
fans out to five. The table it replaced was nine lines. So on a wide epic the
picture costs about 450px more than the thing it replaced.

That trade is worth it exactly when there is a failure to trace: #665's
"666 failed, therefore 669 blocked" is one glance in the graph and two
unrelated rows in the table. It is not worth it when every task passed — a
662px picture of seven green boxes is the opposite of the brevity this whole
change is for.

So: expanded when anything did not pass, folded behind its own summary when
everything did. The reader who wants the clean epic's shape is one click away.

### `scripts/lib.mjs`: `for (const dep of task.dependsOn ?? [])`

An edge to a task outside this DAG would draw a phantom node with no
status, which reads as a task that never ran rather than one that is not
part of this epic. Cross-epic edges belong in the ticket, not here.

### `scripts/gh-rest.mjs`: `export const readReleases = ({ repo, exec = run, cwd }) =>`

REST rather than `gh release list`, which uses GraphQL, and a cloud session refuses
that. A caller with push access is also sent drafts, so `draft` is kept for the
reader to drop.

### `scripts/gh-rest.mjs`: `export const restList = ({ path, what, exec = run, cwd }) => {`

Pages are asked for by number rather than with `gh api --paginate`, whose next link points at
`/repositories/<id>/...`, a path a cloud session's proxy was never seen to allow. Fails CLOSED:
one unreadable page is an error, never a shorter list.
