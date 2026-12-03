# Fixer decisions

Decisions recorded from the comments in `scripts/fixer.mjs`, the bounded fixer the verifier's report earns. Each entry names the source file and quotes the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were swept out.

### `scripts/fixer.mjs`: `import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";`

scripts/fixer.mjs — the bounded fixer the verifier's report earns.

docs/epic-schema.md, "Rejected: librarian", rejected an agent that RENDERS the
verifier's report (templating, so the runner does it in code) and named what
that forwent: "a bounded fixer — a fresh agent handed an explicit must-fix
list with its own retry limit. Must-fix items instead land on the epic
closeout for the human." This is that agent, and it is deliberately not the
rejected one:

  - it renders nothing and writes to no issue or pull request; the runner
    still owns every word that reaches GitHub.
  - it does not review its own work. The verifier judged, this fixes, and the
    two are separate agents with separate permissions — so the safety
    property the rejection protected ("a reviewer that can write to what it
    gates is honor-system") is intact. What it gates, it did not judge.
  - it is ADVISORY in the same sense the verifier is: it cannot change the
    epic's outcome, cannot mark anything passed, and cannot halt the run.

Bounded means bounded: ONE attempt. A fixer that retried would be a second
agent editing a merged branch nobody has read yet, and the failure mode it
protects against — a finding that is simply wrong — does not get better on a
second pass. What it cannot fix is `deferred` with a reason, which is exactly
the list that used to be the whole closeout.

### `scripts/fixer.mjs`: `/**`

---------------------------------------------------------------------------
Seam 1 — the work list, derived from the verifier's report
---------------------------------------------------------------------------

### `scripts/fixer.mjs`: `const FILE_LINE = /[\w./\\-]+\.[A-Za-z]\w*:\d+/;`

What this pass is asked to fix, as a numbered list with stable ids.

Three sources, in the order a human would work them: the must-fix list the
verifier wrote by hand, then its blocker and major findings, then the
acceptance criteria it could not call met. `minor` findings are left out on
purpose — this runs on a branch that is already merged and already reviewed,
and a pass that also tidies is a pass nobody can read the diff of.

`unknown` criteria are included ONLY as check-only items, and only when the
verifier's evidence says its sandbox could not run the check (#143) — see
`checkOnlyCriterion`. Every other `unknown` is a gap in the review that needs
a person or a device, and belongs in front of the human rather than in front
of an agent that would have to guess what "fixed" meant.

A task that never passed contributes no criteria at all (#145): its feature
is not on this branch, and a fix pass that builds it anyway writes a lane's
worth of unreviewed code outside any lane's scope. #803's fixer hand-wrote
task 809's whole UI that way and shipped a regression. The task's branch is
named in the closeout instead (`unpassedLanes`).

Pure, so the whole of "is there anything to do" is testable without a model.
`path/to/file.ext:123`, wherever it hides — a `file` field or the prose.

### `scripts/fixer.mjs`: `const FILE_REF = /[\w./\\-]+\.[A-Za-z]\w*(?::\d+)?/g;`

Any file-ish token, so the prose key is not split by where the path was quoted.

### `scripts/fixer.mjs`: `const compatibleTargets = (a, b) => {`

Two targets that can be the same defect: the same file, and at most one of
them pinned to a line. `a.ts:1` and `a.ts:9` are two defects; `a.ts` and
`a.ts:9` are one seen from a must-fix line and from a finding's `file` field.

### `scripts/fixer.mjs`: `const dedupeItems = (entries) => {`

Collapse the same defect reported by three sources into one item.

A defect routinely arrives as a must-fix line, a `major` finding and a
`partial` criterion, and counting it three times made "fixed 9 of 13" read as
three times the work it was. Two entries are the same defect when they name
the same `file:line` OR the same words with the paths stripped — either match
merges, because the must-fix line usually carries the location and the
criterion never does.

The survivor keeps the first non-null detail and file and the UNION of the
sources, so the prompt still says every place the defect was raised.

Its TITLE is the must-fix line whenever the defect was raised as one, however
much richer a finding's wording is. scripts/verifier.mjs renders
`report.mustFix` verbatim as `- [ ] <line>`, and scripts/auto.mjs ticks those
lines off by matching the fixed item's title against them — so the must-fix
title is the only one guaranteed to appear in the rendered markdown, and a
merge that replaced it silently stopped the closeout ticking. The titles it
displaced survive as `aliases`, which is what auto.mjs also matches on.

### `scripts/fixer.mjs`: `if (group && target && group.targets.size && ![...group.targets].some((t) => compatibleTargets(t, target)))`

`textKey` strips every path, so two must-fix lines about different places
in the code key identically. Merging them loses the second `- [ ]` line.

### `scripts/fixer.mjs`: `if (group.checkOnly && !entry.checkOnly) delete group.checkOnly;`

Check-only survives a merge only if every source was check-only: one
finding that needs a fix makes the whole item a fix.

### `scripts/fixer.mjs`: `const FIXABLE_SEVERITIES = new Set(["blocker", "major", "unknown"]);`

The only severities this pass is allowed to queue. See `fixerItems` for why.
`unknown` is only ever a finding recovered from the prose of a review that
returned no block (scripts/verifier.mjs, `recoverFindingsFromProse`): the
prose did not say how bad it is, and dropping it as if it said minor is the
failure #142 describes.

FAIL DIRECTION: OPEN. An ungraded finding is queued: a wrong one costs the
fixer one deferral with a reason, a dropped real one costs a defect nobody
is ever handed.

### `scripts/fixer.mjs`: `const FIXABLE_REVIEW = new Set(["ok", "unparseable"]);`

The review statuses the fix pass works from. `unparseable` is here because
its prose still carries findings and structured entries (#142); an
`agent_failed` or `auth_failed` transcript is a session that died.

### `scripts/fixer.mjs`: `const OUT_OF_REACH_RE = new RegExp(`

Evidence that names a person, or a thing the fixer cannot get to either.
Phrases, not bare nouns: the subject of a test ("human-readable",
"phone-number", "sign-in", "Visual regression") is not a person, and the
review's own sandbox ("the sandbox", "this sandbox") is exactly what the
fixer can get past — a vendor's sandbox is not.

### `scripts/fixer.mjs`: `const SECRET_NAME_RE = /\b[A-Z][A-Z0-9]*_(?:[A-Z0-9]+_)*(?:KEY|TOKEN|SECRET)\b/;`

A secret named in the evidence ("needs STAGING_API_KEY") is a credential.

### `scripts/fixer.mjs`: `export const checkOnlyCriterion = (criterion) => {`

An `unknown` criterion the fixer can settle by running its check (#143).

Every `unknown` the verifier gave a reason for is queued as check-only,
UNLESS that reason names a person or a thing the fixer cannot get either:
a sign-off, a device, TestFlight or an owner, production, a vendor's
sandbox, a signed build, credentials, staging, the network. A match there
wins over any mention of the review's own sandbox. An `unknown` with no
evidence at all is a criterion the review never answered (an unparseable
review leaves every one that way), and handing those to the fixer would be
asking it to do the review.

FAIL DIRECTION: OPEN. A wrong queue costs one fixer check that reports it
could not run; a wrong drop loses a teeth check nobody else will run. So
nothing has to prove it was the sandbox — only the drop needs words. Every
`unknown` left out is counted (`unqueuedUnknownCriteria`) on the outcome
line.

### `scripts/fixer.mjs`: `const LANDED = new Set(["passed", "no-op"]);`

Task lifecycles that put the task's work on the run branch.

### `scripts/fixer.mjs`: `export const neverQueuedFindings = (report) =>`

How many findings the severity filter above dropped on the floor.

Not queueing them is the policy and stays the policy; reporting `0 left for
you` while six of them are open is the defect. The number is derived from the
verifier's own report so it cannot drift from what was actually filtered.

### `scripts/fixer.mjs`: `export const unqueuedUnknownCriteria = (report, { skipTasks = [] } = {}) => {`

`unknown` criteria the fix pass was never handed: every `unknown` that is not
check-only, plus a check-only one whose task never passed. The #143 count,
printed next to the never-queued minors.

### `scripts/fixer.mjs`: `if (report.status === "ok") for (const line of report.mustFix ?? []) push("must-fix", line);`

Only an `ok` review has a must-fix list; an `unparseable` one wrote none.

### `scripts/fixer.mjs`: `if (report.status !== "ok") {`

On an `ok` review the verifier is told to put every unwired export in
`mustFix`, so these would restate it. On an `unparseable` one nothing did,
and #878's `StoredMarker` reached structure and still reached nobody.

### `scripts/fixer.mjs`: `for (const seam of report.seams ?? []) {`

Same for the files two or more lanes wrote: with no block, nobody said
they read the merged result (#642).

### `scripts/fixer.mjs`: `const pickString = (value, fallback = null) =>`

---------------------------------------------------------------------------
Seam 2 — prose in, report out. Pure, total, never throws.
---------------------------------------------------------------------------

### `scripts/fixer.mjs`: `const isNoLessonsHome = (value) =>`

The `noLessonsHome` flag, coerced fail-open (#155).

The schema shows a boolean, so a model that copies it verbatim emits `true`.
A model that stringifies its answer emits `"true"`, and the old `=== true`
test dropped that silently — the whole notice vanished with no trace. The flag
is advisory, so the safe error is to render the notice, not to swallow it:
accept the boolean and the string. Anything else stays absent and says nothing.

### `scripts/fixer.mjs`: `const NO_OP_REASONS = [`

Coerce the model's block into the schema, keyed by the ids the runner asked
about.

An item the model did not mention is `deferred` with "the fixer did not
report on this item" — not dropped, and never `fixed`. Silence is the one
answer that must not read as success, because the branch is about to be
presented to a human as reviewed and repaired.
Reasons that mean "there is nothing here for anyone to do".

Deliberately narrow. Everything unrecognised is `needs_human`, because a
defect miscounted as no-op vanishes from the only number the human reads,
while a no-op miscounted as work costs them one line of reading.

### `scripts/fixer.mjs`: `];`

"no permission" is NOT here: a fixer blocked from touching a file is the
clearest case of work that needs a human, not work that vanished.

### `scripts/fixer.mjs`: `const kindOf = (entry) => entry.kind ?? deferralKind(entry.reason);`

`kind` if the report carries one, else classify the reason here — a report
written before this field existed, or built by a caller, still counts right.

### `scripts/fixer.mjs`: `const reportIds = (report) =>`

The deferrals that are actually work for a human — the ONE definition of
"left for you". Exported because scripts/auto.mjs prints the same number on
the epic closeout minutes before the PR run account prints it here, and the
two were counting differently.
Every id this report actually carries. A `duplicateOf` naming anything else
is DANGLING and is ignored — a typo must never make a defect vanish from the
only number the human reads.

### `scripts/fixer.mjs`: `const isRestatement = (entry, byId, ids) => {`

True when this deferral is the same defect as another item in this report,
so counting it again would inflate "left for you".

Follows the chain, so F3 → F2 → F1 all collapse onto F1. In a CYCLE
(F1 → F4 → F1, which is what a pair of mutual restatements looks like)
exactly one member must survive: the LOWEST id in the cycle by string order
wins and every other member is a restatement. Deterministic, and it can
neither hang nor swallow both.

### `scripts/fixer.mjs`: `const declarantsById = (report) =>`

The deferrals in their three buckets, which together are all of them — so
`fixed` + these still sums to `items.length` however they are rendered.

`no_op` is decided FIRST: an item the branch already satisfies is not work
whether or not it also restates another one.
Every entry that can DECLARE a restatement, keyed by id — both branches.

A `duplicateOf` chain crosses them freely: epic 56 fixed F3 as a restatement
of a FIXED F1, and a deferral may equally point at something that was fixed.
One map, so the chain and cycle rules are the same wherever the entry sits.

### `scripts/fixer.mjs`: `export const partitionFixed = (report) => {`

The fixed entries split into the DISTINCT defects and the ones the fixer
declared restatements of another item.

Same machinery as `partitionDeferred`, because it is the same claim: epic 56
fixed five items that were two defects, said so in its prose ("Same README
change as F1") and had nowhere to say it in the schema, so the run reported
five fixes. Both are listed; only the distinct ones are counted.

### `scripts/fixer.mjs`: `export const LESSON_FIELDS = { rule: ["id", "file", "redOn"], standard: ["line"], none: ["reason"] };`

The fields each lesson class must carry, all non-empty strings (#153).

A lesson that is not exactly one of these is ABSENT, never repaired or
defaulted — the same rule `duplicateOf` follows. An invented lesson would
read as a guard the repo does not have; an absent one renders as
`Lesson: missing`, which is the truth.

### `scripts/fixer.mjs`: `export const lessonFlagUsage = () => Object.entries(LESSON_FIELDS)`

The command-line spelling of a lesson (#215), one per `LESSON_FIELDS` class:
`rule:<id>:<file>:<redOn>`, `standard:"<line>"`, `none:"<reason>"`. Quotes
the shell left in place are stripped. Anything else is null, through the same
`coerceLesson` a fixer report goes through — never a lesson guessed at.

### `scripts/fixer.mjs`: `...(item.aliases?.length ? { aliases: item.aliases } : {}),`

Carried so the closeout can tick a `- [ ]` line rendered from any of
the titles this item was merged from, not only the surviving one.

### `scripts/fixer.mjs`: `...(pickString(hit.duplicateOf) ? { duplicateOf: pickString(hit.duplicateOf) } : {}),`

Carried raw; whether it POINTS at anything is decided in
`partitionFixed`, exactly as it is for a deferral.

### `scripts/fixer.mjs`: `...(isNoLessonsHome(value?.noLessonsHome) ? { noLessonsHome: true } : {}),`

A boolean or the string "true" (#155); absent is the default, says nothing.

### `scripts/fixer.mjs`: `export const RAW_TAIL_BYTES = 8192;`

`status` answers whether a PASS HAPPENED, never whether the branch is good:

  ok            a schema-shaped block was found
  nothing_to_do the verifier found nothing this pass is allowed to fix
  unparseable   the agent exited 0 and emitted no usable block
  agent_failed  the agent exited non-zero or timed out

On every failing status every item is `deferred`, so the comment the runner
posts says "not fixed" rather than saying nothing. A fixer that fell over
silently would be indistinguishable from a clean branch.
The stream is already on disk; the report points at it.

It used to carry the whole session JSONL, which made a 200-line artifact
380KB of which ~97% was transcript — unreadable by `head`, `jq` or a human.
What debugging a parse failure actually needs is the END of the stream, so
that is what stays, bounded.

### `scripts/fixer.mjs`: `reviewHead,`

The commit the REVIEW this pass answered was written about — the reuse
key. See the note above `runFixer`'s `reuse` for why it is not `head`.

### `scripts/fixer.mjs`: `head,`

The commit the branch was on when this pass started, for reading the
report later. Never the reuse key: the fixer commits, so by the time the
report is written this is already the PREVIOUS commit.

### `scripts/fixer.mjs`: `...(notQueued ? { notQueued } : {}),`

Absent when nothing was dropped, so a report from before this field
existed and a report with nothing to report are byte-identical.

### `scripts/fixer.mjs`: `/**`

---------------------------------------------------------------------------
Seam 3 — rendering, in code, token-free
---------------------------------------------------------------------------

### `scripts/fixer.mjs`: `const unattemptedNote = (report) => {`

"N minor finding(s) never queued and still open; M unknown criteria never
queued and still unchecked", or null.

### `scripts/fixer.mjs`: `export const renderFixedFileTree = (report) => {`

The files the fix pass touched, as a shallow tree.

The fixer's commit is by construction the newest and least-reviewed code on
the branch — it lands AFTER every check in the run has passed — so "which
files did it touch" is the single most useful question about it, and it was
previously answerable only by reading a paren at the end of every bullet.
A tree answers it in one glance and shows the blast radius by directory.

Deliberately shallow: directories, then the files in each. A real tree of a
five-file change is taller than the list it replaces.

### `scripts/fixer.mjs`: `const lessonOf = (entry, report) => {`

The lesson a fixed entry is judged by: its own, or — for a restatement — the
lesson of the item it restates, found by following the chain to the entry
that is nobody's restatement. A primary that was deferred has no lesson to
lend, so the entry keeps its own.

### `scripts/fixer.mjs`: `export const lessonCounts = (report) => {`

How many DISTINCT fixes ended in a rule or a standard, for the closeout's
fix-pass summary. Restatements are left out: they carry their primary's
lesson, and counting it again would count one lesson twice. `reported` says
whether any fix carried a lesson at all — a report from before #153 did not,
and its summary line should read exactly as it did.

### `scripts/fixer.mjs`: `if (tree) lines.push("What this pass changed:", "", tree, "");`

Above the fold and never collapsed: this is the diff a human is about to
merge without having reviewed it.

### `scripts/fixer.mjs`: `lines.push(details({`

Every fixed item is listed. A restatement is marked as one and points at
what it restates, which is why the count above is lower than this list.

### `scripts/fixer.mjs`: `if (report.noLessonsHome && lessonCounts(report).rule === 0)`

Once, not per fix, and whether or not anything was fixed (#155): the notice
is about the run producing no rule, which is equally true of a pass that
fixed nothing but flagged the missing home. Its population is `lessonCounts`'
— DISTINCT fixes only — so it can never disagree with the count that says
how many rules the pass produced: a restatement's own rule lesson is not a
rule this pass produced, and must not silence the notice while the count is
zero.

### `scripts/fixer.mjs`: `if (noOp.length) {`

Collapsed, both of them: neither is work for anyone. The counts stay in
the summary so nothing is hidden, only folded — "0 left for you" hiding
five unqueued findings is the bug this whole section grew out of.

### `scripts/fixer.mjs`: `lines.push("", '**Not attempted — ${unattempted}.**', "");`

The findings this pass is not allowed to queue. Out of scope for the
agent, still open for the reader — the one thing "0 left for you" hid.

### `scripts/fixer.mjs`: `const unattempted = unattemptedNote(report);`

Appended to every completed status: "nothing to fix" and "0 left for you"
are both false while findings the pass never queued are open.

### `scripts/fixer.mjs`: `const { open, noOp, duplicates } = partitionDeferred(report);`

All four numbers, so the skimmed one-liner sums to the total the way the
markdown does: "fixed 1 of 3; 0 left for you" reads as arithmetic nobody
can check.

### `scripts/fixer.mjs`: `const restating = fixed.duplicates.length + duplicates.length;`

Restatements from BOTH branches are one number: the reader cares that N of
the items were the same defect said twice, not which bucket each sat in.

### `scripts/fixer.mjs`: `export const renderMinorsComment = (report) => {`

The never-queued minor findings as ONE uncollapsed checklist, for a comment
on the epic issue at close (#145), or null when there are none.

Not queueing them is the policy (`FIXABLE_SEVERITIES`) and stays the policy.
The gap was the record: #782 closed with five minors — stale link status
after unlink, an unmemoized `detectPlatform`, an edit outside a ticket's
allowed paths — whose only home was a collapsed `<details>` on a PR that
gets merged and forgotten. The epic issue outlives the PR, and a checklist
there is something a person can tick.

### `scripts/fixer.mjs`: `export const unpassedLanes = ({ root, dag, state }) =>`

Every task that did not land, with its retained branch and what its last
attempt's checks said (#145) — the other half of leaving its criteria out of
the fix pass. #803's task 809 failed twice on a leaked port with every other
check green; its branch was a near-green diff a human or a targeted
`afk reset` could have finished, and the closeout never named it.

Reads `.afk/runs/<id>/{builder,integration}-<n>/verification.json`, the
newest attempt of the stage that failed. Never throws: an unreadable record
is a lane with no checks to show, not a closeout that dies.

### `scripts/fixer.mjs`: `branch: record ? (pickString(record.branch) ?? state?.tasks?.[id]?.branch ?? taskBranch(id)) : null,`

No attempt on disk is a task that never started (a failed dependency
blocked it), and it has no branch worth naming.

### `scripts/fixer.mjs`: `export const fixerStateRecord = (report) => {`

The fix pass as `.afk/state.json` records it — the same numbers, in fields.

`close.fixer` used to be `{fixed: report.fixed.length, deferred:
report.deferred.length}`. Both renderers above had already been moved onto
the partitions and this one surface was missed, so state.json — the surface a
later tool reads, and the only one nobody proofreads — carried `{fixed: 6,
deferred: 4}` for the report the log line calls "fixed 4 of 10; 2 left for
you (1 needed no change, 3 restating another item)", and omitted `notQueued`
altogether. Epic #388's "`deferred: 0` while five findings were never
queued" is the same miss.

Every number comes from the partitions, never from a `.length` counted here:
each surface that recounted locally has drifted from the others at least
once. `restating` sums BOTH branches exactly as `renderFixerOutcome` does —
the reader cares that N items were one defect said twice, not which array
each sat in.

### `scripts/fixer.mjs`: `export const fixerDir = (root, epicId) => resolve(root, ".afk", "fixer", String(epicId ?? "epic"));`

---------------------------------------------------------------------------
Seam 4 — the one impure function
---------------------------------------------------------------------------

### `scripts/fixer.mjs`: `/**`

---------------------------------------------------------------------------
Seam 5 — the gate over the fix pass's own commit
---------------------------------------------------------------------------

### `scripts/fixer.mjs`: `export const CLOSEOUT_GATE_VERSION = 1;`

A wave runs lanes, passes their gates, integrates, reviews — and THEN the fix
pass commits. That commit lands after the gates that just passed, so nothing
in the wave ever ran a check over it. Normally the next wave's baseline closes
the gap by accident within minutes; the LAST wave of a run has no next wave,
and quillnote wave-34 (2026-09-04) shipped `18cdd44` as the branch tip while
its five gates had run two commits below it, at the merge. Running the chain
by hand afterwards passed, but that was a human choosing to check.

The irony the issue states is the reason this exists: the fix pass repairs the
most safety-relevant findings of the run, and its output was the least
verified code on the branch.

### `scripts/fixer.mjs`: `export const GATE_OUTPUT_BYTES = 4_000;`

The failing check's output, bounded exactly as the wave digest bounds a
failing lane's. A suite stops at its first failure and carrying the rest is
AGENTS.md failure mode 5.

### `scripts/fixer.mjs`: `export const writeCloseoutGate = (root, epicId, record) =>`

The one writer of `gate.json`. Exported because `auto.mjs`'s own catch has a
record to persist and no other way to reach the path — a second `resolve(...)`
there is the drift AGENTS.md warns about.

### `scripts/fixer.mjs`: `export const runCloseoutGate = async ({`

Re-run the project's check chain over whatever the fix pass committed.

Cheap by construction: the chain only runs when HEAD actually moved. Most
closeouts commit nothing (`nothing_to_do`, or a pass that only deferred), and
for those the tip is still the commit the wave's own gates ran over — so
there is nothing new to check and the record says so rather than buying a
second identical green per wave.

HEAD, not the fix report's status, is the question asked. An `agent_failed`
pass can still have committed before it died, and a report that says the pass
did not complete says nothing about the tree.

FAIL DIRECTION (AGENTS.md): OPEN, and this is the whole design constraint.
`runCloseoutFixer`'s contract is that the fix pass "never throws and never
changes the epic's outcome" — it is advisory precisely because the agent that
wrote the commit is not allowed to grade it. A red gate here therefore
records `failed`, loudly, in state, in the log and in the digest, and closes
the epic exactly as it would have. Letting it sink a close would hand the
fixer the lifecycle authority docs/epic-schema.md refuses it, and would give
the runner an incentive to skip the gate rather than pay for it. The worse
error is an ungated tip nobody can see; a gated-and-red tip is visible, which
is the entire point.

`reuse` keys on the resulting HEAD for the same reason the fixer keys on the
review: a close that happens twice across a restart must not re-run the chain
over a commit it already gated.

@param {object} args
@param {string} args.headBefore HEAD as it was before the fix pass started
@param {(args: {commands: string[], cwd: string}) => Promise<{ok: boolean, command?: string, result?: object}>} args.runChecks
  the chain runner, injected — `runBaselineChecks` in auto.mjs, which is the
  same chain `integrate.mjs` re-runs after a merge

### `scripts/fixer.mjs`: `force = false,`

Run the chain over the tip even when no fix commit moved it: the pre-review
gate, whose record the verifier cites instead of re-running the checks.

### `scripts/fixer.mjs`: `state = null,`

(#77) Where a rerun is recorded (`state.gateReruns`) and how it is saved;
null state records the rerun on the gate record only.

### `scripts/fixer.mjs`: `changedFiles = () => null,`

The epic's diff, read only when a command goes red (`classifyGateFailure`).

### `scripts/fixer.mjs`: `const integration = config?.integrationChecks;`

A lighter `integrationChecks` means no integration ran the full chain over
the tip, so an unmoved head is not "already gated" and this is the only
full gate after the baseline. Lighter = it lacks a baseline command; `[]`
counts. Without it, no commit means nothing to run.

### `scripts/fixer.mjs`: `if (tipUngated && existing?.status === "passed"`

A passed chain over this same list stays good across the runner's own
status commits, so a re-close does not pay the full chain again.

### `scripts/fixer.mjs`: `fixSha: null,`

The commit the checks below ran over, or null when none did. Named
separately from `head` so a reader never has to infer "was anything
gated?" from two shas being different.

### `scripts/fixer.mjs`: `timedOut: false,`

Whether the failure below is the BOUND firing rather than the check going
red. Carried because the outcome knows and the record used to throw it
away: `baselineTimeoutMs` killing a check printed "and it FAILED — exited
non-zero", which is verbatim the misdiagnosis ccae24b removed from the
other two check call sites, sending a reader to look for a broken
assertion that does not exist.

### `scripts/fixer.mjs`: `failureReading: null,`

(#77) `classifyGateFailure`'s reading of the red that stands, and the one
rerun it earned (the `state.gateReruns` entry), or null.

### `scripts/fixer.mjs`: `record.fixSha = head;`

A project with `baselineChecks: []` has opted out of a chain, so there
is nothing to run and the tip is genuinely ungated. Say that, rather
than reporting an empty pass as green.

### `scripts/fixer.mjs`: `const outcome = await withGateLock({ root, config, epic: id, kind: "fix", say }, async ({ lockWaitS }) => {`

(#178) A full gate: it waits for the machine-wide gate lock, and the
chain's own time bounds start once it holds it.

### `scripts/fixer.mjs`: `const after = commands.slice(commands.indexOf(first.command) + 1);`

(#77) The baseline's rerun (#179), for the red command alone: the
commands before it passed on this tree, and the ones after it never
ran, so they run now for the first time. Still under this lock.
FAIL DIRECTION: closed, as #179's — the green counts only when the
rerun passes on the same head, and at most one rerun per gate.

### `scripts/fixer.mjs`: `record.rerun.passed = again.ok || (again.command != null && again.command !== first.command);`

The runner stops at the first red and names it, so a red on a later
command means the rerun command itself went green.

### `scripts/fixer.mjs`: `record.rerun.passed = false;`

Not this tree's green, so not a rerun that passed either.

### `scripts/fixer.mjs`: `record.checks = [...commands];`

The chain as it was asked for, in order — never a per-command exit code
reconstructed here. The runner stops at the first failure and reports
only that one, and inventing zeroes for the rest would say a check ran
when it did not.

### `scripts/fixer.mjs`: `record.timedOut = outcome.result?.timedOut === true;`

A killed process has no exit status of its own, so the raw `status`
is null and renders as "non-zero". 124 is what `timeout(1)` reports
and what `checkResult` in lib.mjs already writes for the same event.

### `scripts/fixer.mjs`: `record.status = "unavailable";`

A chain that could not RUN is an ungated tip, and it has to reach the
disk like every other verdict: `readCloseoutGate` returning null is
rendered "n/a — no fix pass ran", which is a claim about a pass that
did run, over a commit nothing has checked (#78). Recorded here rather
than only in the caller's catch, because the caller's record never
reached `gate.json` at all.

### `scripts/fixer.mjs`: `if (record.rerun && record.rerun.passed == null) {`

A rerun that threw never finished: say so, or status reads it as
"rerunning" for good.

### `scripts/fixer.mjs`: `try {`

Best effort: a save that fails here (the throw may have been a full
disk) must not stop gate.json below from being written.

### `scripts/fixer.mjs`: `export const fixerAgent = (role, config) => ({`

The fixer runs in the PROJECT'S OWN CHECKOUT, not a disposable copy.

That is the whole difference from the verifier, and it is deliberate rather
than an oversight: its output is a commit on the integrated branch, so it has
to be standing in the checkout that holds it. The cap that matters here is
therefore the deny list (`git push`, `git merge`, `gh pr`, `gh issue`), not
the cwd — see the `fixer` role in scripts/roles.mjs.

### `scripts/fixer.mjs`: `const addDirs = agent.backend === "codex" ? (gitMetadataDirs(root) ?? []) : [];`

A linked worktree keeps index.lock in its per-worktree Git directory and
objects and refs in the shared common directory, both outside Codex's
workspace-write root. The fixer commits, so it needs the same narrow Git
metadata grant as the integrator. Claude ignores Codex add-dir flags, but
keeping the grant off that path makes the unchanged command explicit.

### `scripts/fixer.mjs`: `export const runFixer = async ({`

Run one bounded fix pass over the verifier's findings.

**Never throws**, for the same reason `runVerifier` does not: a caller
closing an epic must not die because a fix pass did. Returns null only when
there is no verifier report at all — there is nothing to fix from.

### `scripts/fixer.mjs`: `skipTasks = [],`

Ids of tasks that did not pass; their criteria are never queued (#145).
FAIL DIRECTION: CLOSED. A criterion of a lane that never landed is left
out even when it looks fixable: building that feature here writes a
lane's worth of code outside every lane's scope (#803). It is not lost —
the closeout names the task's retained branch and its last checks.

### `scripts/fixer.mjs`: `if (existing && review && (existing.reviewHead ?? null) === (review.head ?? null)) return existing;`

Same question the verifier and the reflector ask — "is this artifact
still about the thing in hand?" — but NOT the same key, and the
difference is the fixer's alone: it COMMITS (prompts/fixer.md step 4).
Keying on the working HEAD would compare a pre-fix sha against a tree the
pass itself moved, never match, and buy a second attempt at every restart
— for an agent this module gets exactly one attempt by design.

So the key is the REVIEW this pass answered. A fix pass is done when the
findings it was handed are the findings on the table; the verifier's
report is already commit-keyed, so a moved branch reaches here as a new
review and this correctly misses. Existence alone was the test until epic
#391 closed twice and the second close replayed the first pass's report —
identical counts, a two-hour-stale `ranAt` — over a branch where the
finding it described had been reverted.
