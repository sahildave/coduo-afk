# ADR 0004: rendering the epic closeout (auto.mjs)

This record covers the closeout document `scripts/auto.mjs` renders in code: the stage header, the salvage block, the supervisor log bound and the fixer numbers.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/auto.mjs: `const tickFixedMustFix = (markdown, fixReport) => {`

Tick the must-fix items the fix pass repaired in this same run.

`renderVerifierMarkdown` renders the review as the verifier left it, which is
always BEFORE the fixer ran — so without this a closeout posts blockers as
unticked to-dos that were repaired a minute earlier. Deferred items are left
exactly as they are: they really are still outstanding.

Matching is by title, not by id or by position: a fixer item built from a
must-fix line carries that line verbatim as its title (`fixerItems` in
scripts/fixer.mjs), and a title survives the ids being renumbered by dedup.
Anything absent, off-shape or from a fix pass that fell over reconciles to
nothing and the markdown is returned untouched.

### scripts/auto.mjs: `for (const key of [entry.title, ...(Array.isArray(entry.aliases) ? entry.aliases : [])])`

Titles AND aliases: dedup merges a must-fix line with the finding that
raised the same defect, and the displaced titles ride along as `aliases`
(scripts/fixer.mjs). An entry from an older report has none, and works.

### scripts/auto.mjs: `` return `- [x] ${text} — fixed in this run${entry.detail ? `: ${entry.detail}` : ""}`; ``

The LINE's own text, not the item's title: the two differ when the match
was on an alias, and the rendered line is what the human is reading.

### scripts/auto.mjs: `export const SUPERVISOR_LOG_MAX = 200;`

The epic closeout, rendered in code.

docs/epic-schema.md, "Rejected: librarian": the verifier produces a structured
report and the RUNNER renders it, because a gate that can write to the thing
it gates is honor-system. So this is templating — deterministic, token-free,
and pure, which is why it takes the report rather than fetching one.

@param {object} dag normalised DAG
@param {object} state runtime state, after the close has been recorded
@param {object|null} report the verifier's report, or null when it did not run
@param {object|null} fixReport the closeout fix pass, or null/omitted when none ran

Bound on `state.supervisorLog`. One record per judged event, each a few
hundred bytes; a long epic makes tens, so 200 holds every observation of any
run seen so far and caps the file at well under a megabyte. Overflow drops
the OLDEST and `runAuto` says so — see `appendSupervisorObservation`.

### scripts/auto.mjs: `export const appendSupervisorObservation = (existing, record, cap = SUPERVISOR_LOG_MAX) => {`

Append one supervisor observation to the run's log.

`state.supervisor` used to be a single object, so each judgment overwrote the
last. Epic 62 produced two `salvage` verdicts, one per failed lane, and then
an `epic_ended` verdict; the two salvage records were gone before anyone
could read them. This is the append-only side of that fix — the caller still
writes `state.supervisor` for readers that expect the latest as an object.

Returns `dropped` rather than trimming silently: an observation lost to a cap
is exactly the kind of thing this fix exists to stop happening quietly.

@param {Array|undefined} existing `state.supervisorLog`
@param {object|null} record a `supervisorRecord`, or null when there is none
@returns {{list: Array, dropped: number}}

### scripts/auto.mjs: `export const salvageLines = (state) => {`

The salvage block, as plain lines, for the halt message and the closeout.
Empty when the supervisor never recommended salvaging anything.

A `salvage` recommendation means "this lane's work is worth keeping and a
human should look at it". The work is uncommitted in a worktree whose path
nobody can guess, so without this the recommendation named evidence that only
a manual `git status` in the right directory would ever find. Reporting it is
the whole fix: the runner does not commit, integrate or open a PR for work
that failed its gate.

@param {object} state runtime state
@returns {string[]}

### scripts/auto.mjs: `export const taskTally = (dag, state = {}) => {`

The three closeout stages, as the first thing a human reads.

A closeout is long and its three agents run in sequence, so the interesting
failure is almost always "stage N never ran because stage N-1 produced
nothing usable" — and that was invisible. Epic #671 (2026-09-18) closed
`completed` with a closeout whose verifier returned `unparseable`, whose nine
criteria were therefore all `unknown`, and whose fixer consequently never ran
at all (`fixerItems` returns `[]` on any status but `ok`). Every one of those
facts was somewhere in the document; none was above the fold, and the
document opened by saying every task passed and every gate was accepted.

So this is a ledger of what actually executed, never a verdict on the code.
Each row answers one question: did this stage run, and if it did, what did it
leave behind. The `did not run` rows are the ones this exists for — a stage
that was skipped reads identically to a stage that found nothing, unless
something says so.

Pure, and takes the reports rather than reading them, exactly as
`renderCloseout` does.

@param {object} close `state.epicClose` after the close has been recorded
@param {object|null} report the verifier's report, or null when none exists
@param {object|null} fixReport the fix pass's report, or null when none ran

"4 tasks — 2 passed, 1 failed, 1 blocked", for a `<summary>` line.

A collapsed section is only safe if the collapsed state answers the question,
so the summary carries the tally the table would have shown.

### scripts/auto.mjs: `const recovered = report.status === "unparseable"`

The 671 shape. `status` says whether a REPORT was obtained, so a failing
status means there is no review here at all — however much prose the
document goes on to quote.
Unless the prose gave something back (#142): then the fixer row below
reports a pass over it, and "nothing below was reviewed" would be the
closeout contradicting itself.

### scripts/auto.mjs: `if (!fixReport) {`

Null is two different events and the reader needs to know which: a review
that produced no work list, or a pass that was never attempted.

### scripts/auto.mjs: `const gate = close.fixGate ?? null;`

The gate only re-runs when the fix pass moved HEAD, so `no_commit` is the
common case and is not a failure — but it does mean the tip carries no
check run of its own, which is the thing worth saying out loud.

### scripts/auto.mjs: `const over = gate.fixSha && gate.fixSha === gate.headBefore ? "the tip" : "the fix commit";`

No fix commit, but `integrationChecks` is lighter, so the tip was gated anyway.

### scripts/auto.mjs: `export const renderCloseout = (dag, state, report, fixReport) => {`

Neither report is defaulted: a nullish one is handled below, and an arity of 4
is what tells a caller (and a probe) that this renders a RECONCILED closeout.

### scripts/auto.mjs: `renderStageHeader(close, report, fixReport),`

What executed, before anything it concluded. See `renderStageHeader`.

### scripts/auto.mjs: `renderTaskGraphSection(dag, state),`

The graph REPLACES the table as the default view rather than joining it:
a picture added above a table makes a long document longer. What the
picture carries and the table cannot is which failure blocked which
sibling — #665's 666 and 669 were two unremarkable rows and one edge.

### scripts/auto.mjs: `const ticked = Boolean(accepted) && accepted.by !== "delegate";`

The criteria the closeout review left out (#78), as the human's checklist.
Ticked only for a person's acceptance: a delegate accepts on a
condition, which says nothing about each check being done.

### scripts/auto.mjs: `const salvage = salvageLines(state);`

Before the verifier block: a human reading a closeout for what to do next
must not have to scroll past a review to learn that finished work is
sitting in a worktree nobody will visit.

### scripts/auto.mjs: `const unpassed = renderUnpassedLanes(close.unpassedLanes);`

Same reason, one step on: a task that never passed had its criteria kept
out of the fix pass, so its retained branch is named here (#145).

### scripts/auto.mjs: `const defects = renderMidRunDefects(state);`

(#215) Defects caught before the closeout, each with its lesson or
`Lesson: missing`, beside the fixer's own findings.

### scripts/auto.mjs: `if (report && fixReport?.status === "ok" && Array.isArray(fixReport.fixed)) {`

One line so the reader knows a fix pass happened at all — the deferrals and
what each change was live in the PR run account, not here.

### scripts/auto.mjs: `const fixed = partitionFixed(fixReport);`

Every number here comes from fixer.mjs's own partitions, never from a
length counted locally: `renderFixerOutcome` posts the same numbers from
the same report minutes later, and each time this line recomputed one it
drifted — no-ops made it say "4 left for you" against "1", and
`fixed.length` counted five restatements of two defects as five fixes.

### scripts/auto.mjs: `const restating = fixed.duplicates.length + duplicates.length;`

Restatements from both branches are one number, as in `renderFixerOutcome`.

### scripts/auto.mjs: `const lessons = lessonCounts(fixReport);`

Absent on a report from before lessons existed, so that line is unchanged.

### scripts/auto.mjs: `` + `${fixReport.notQueued ? `; ${fixReport.notQueued} minor finding(s) never queued and still open` : ""}._`, ``

"0 left for you" is false while findings the pass never queued are open.

### scripts/auto.mjs: `const checkOnlyIds = new Set((fixReport.items ?? []).filter((item) => item.checkOnly).map((item) => item.id));`

The fixer's own word on a criterion the verifier left `unknown`, as the
fixer's claim on its own line; the verdict above stays the verifier's.
