# 0011: The fixer, mid-run defects and the fate ledger

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/defects.mjs`: `import { coerceLesson, parseLessonFlag, renderLesson } from "./fixer.mjs";`

Defects caught mid-run, and the lesson each one owes (#215).

The closeout fixer is not the only place a real defect is found. A post-merge
check that fails twice on the same merged tree found one; so did a human
whose hand fix came back through `afk salvage`. Neither used to be asked for
a lesson, so the same defect could ship again next epic. Each is recorded in
`.afk/state.json` under `midRunDefects` (the runner owns state), carries a
lesson of the exact `LESSON_FIELDS` shape the fixer's findings carry, and is
listed in the closeout and the PR body with that lesson or `Lesson: missing`.

### `scripts/defects.mjs`: `export const integrationDefectCheck = (verification) =>`

The failed post-merge check that is a real defect: it failed, was re-run on
the same merged tree, and failed again, and its first red was not read as
the environment. Fail direction: OPEN toward recording. A defect recorded in
error costs one `Lesson: none` line; a real one dropped costs the next epic.
Only a high-confidence environment reading (the same bar the gate rerun
uses) keeps one out.

### `scripts/defects.mjs`: `export const laneLacksCheck = (command, laneVerification) => {`

The command the lane's own gate never ran, or null. Unknown is not "lacks":
a lane with no recorded checks says nothing about which ones it skipped.

### `scripts/defects.mjs`: `export const recordIntegrationDefect = (state, { taskId, verification, laneVerification = null, at = new Date().toISOString() }) => {`

Record task `taskId`'s failed integration as a defect that needs a lesson.
One entry per task and command: a restart that re-reads the same failure
must not list it twice. Returns `{ defect, laneLacks }`, or null when the
failure was no defect (no re-run that stayed red, or the environment).

### `scripts/defects.mjs`: `export const laneDefectCheck = (verification) => {`

The lane check a failed builder attempt went red on that is a real defect,
or null. A retry that later passes fixed it, so the retried builder owes a
lesson. Not a defect: an expired login (the agent's or Infisical's), a red
the gate reading pins on the environment at high confidence, or an attempt
that died before any check went red. Fail direction: OPEN toward recording,
as `integrationDefectCheck` — a stray entry costs one `Lesson: none` line.

### `scripts/defects.mjs`: `export const noteLaneDefect = (taskRuntime, { verification, attempt }) => {`

Hold task `taskId`'s red lane check until a later attempt settles it. Only
the first one counts: it is the defect, later reds are attempts at its fix.

### `scripts/defects.mjs`: `export const recordLaneDefect = (state, { taskId, taskRuntime, verification, attempt, at = new Date().toISOString() }) => {`

The retry passed: the held lane defect becomes a mid-run defect, with the
lesson the retried builder reported or none. One entry per task and command.

### `scripts/defects.mjs`: `if (!(attempt > held.failedAttempt)) return null;`

An attempt count reset since the red (infra_failed, an expired login)
means this pass is a fresh run, not the retry that fixed it.

### `scripts/defects.mjs`: `export const lessonFromReport = (text) => {`

The lesson in a builder's closing report: its last `LESSON: <kind>:<fields>`
line, in the `--lesson` spelling `afk salvage` takes. Null when absent or
malformed — never repaired, so a bad one renders `Lesson: missing`.

### `scripts/defects.mjs`: `export const recordSalvageLesson = (state, { taskId, commit, lesson, at = new Date().toISOString() }) => {`

A salvage of `taskId` at `commit` with `lesson`. The lane's next commit fixed
whatever its open integration defects were, so each takes this lesson; with
none open, the hand fix is itself the defect found mid-run. The lesson must
already be a valid one — salvage refuses before it gets here otherwise.

### `scripts/defects.mjs`: `export const renderMidRunDefects = (state, { heading = "## Defects found mid-run" } = {}) => {`

Every defect found mid-run with its lesson, one bullet each, in the shape
the fixer's findings render. Empty when there were none, so a run without
one renders exactly as before.

### `scripts/fate.mjs`: `import { createHash } from "node:crypto";`

scripts/fate.mjs — `afk fate`, the closeout fates ledger (#228).

One fate per closeout finding: `accepted`, `fixed` or `dropped`, with a
reason and who decided (`owner` or `cos`). Two readers: the merge guard
(`must-fix-cleared`, `must-fix-count` in scripts/merge-guards.mjs), where a
finding the OWNER accepted or dropped no longer blocks, and the closeout
reviewer's prompt (scripts/verifier.mjs), which is told not to raise a
fated finding again unless the lines it names changed. On #545 nine reviews
raised 17 must-fix items, about six of them already decided.

The ledger is `.afk/fates/<epic>.jsonl` in the epic's checkout, append-only,
one JSON object per line; the latest line for a finding is its fate. A line
that does not parse is reported by every reader, never skipped.

An owner fate must cite the owner's own comment, which `afk fate` reads with
`gh` and refuses when it carries an agent's mark (#235 S3), and the merge
guard names every finding it waives, with who and where. A line appended by
hand with a forged citation is not caught; the guard's output shows it.

A finding's id is `CF-` and 8 hex of the hash of its normalised text, so the
same must-fix line raised by a later review has the same id. A reworded
line is a new finding: that is how a reviewer re-raises one whose lines
changed.

### `scripts/fate.mjs`: `export const readFates = (root, epicId) => {`

The ledger as `{ fates: Map<id, entry>, problems: string[] }`, the latest
entry per finding. No ledger is an empty map, not a problem.

### `scripts/fate.mjs`: `export const ownerCleared = (entry) => Boolean(entry && entry.by === "owner" && (entry.fate === "accepted" || entry.fate === "dropped")`

A fate that lifts the finding from the merge guard: the owner's accept or
drop, citing the comment where the owner said so (#235 S3). `afk fate`
checks that comment with `gh` before it writes the line; a line written by
hand with no citation does not count.

### `scripts/fate.mjs`: `export const ownerEvidence = async (reason, { gh = run, cwd = process.cwd() } = {}) => {`

The owner's own words behind `--by=owner`: the first GitHub comment URL in
the reason, read with `gh api`. It must be written by the repository's owner
(by login or `author_association: OWNER`) and carry no agent's mark, the
same test `afk land` applies (scripts/land.mjs `AGENT_MARK`). Returns
`{ evidence }` or `{ refusal }`.

### `scripts/fate.mjs`: `export const knownFindings = async (root, epicId) => {`

Every finding of the last closeout a fate can name: the review's must-fix
lines and finding titles, the fixer's items (whose `F<n>` ids are what its
PR comment shows), and whatever the ledger already holds.

### `scripts/fate.mjs`: `const VALUE_FLAGS = new Set(["epic", "finding", "reason", "by"]);`

`--name=value` and `--name value` alike, as the dispatcher forwards both.

### `scripts/fate.mjs`: `reviewHead: review?.head ?? state.epicClose?.verifier?.head ?? null,`

The review this fate answers: the reviewer diffs the finding's lines
against it before raising it again.

### `scripts/fate.test.mjs`: `import test from "node:test";`

`afk fate` and the reviewer's memory of it (#228).

The ledger is driven through the `afk` CLI, in a throwaway checkout with a
hand-written run state and closeout review. The reviewer is `runVerifier`
with an injected agent, so the prompt it would have been handed is read off
disk and no model runs.

### `scripts/fate.test.mjs`: `mkdirSync(join(root, "bin"), { recursive: true });`

A fake `gh` that answers `gh api <path>` from api/<path with / as _>.json.

### `scripts/fate.test.mjs`: `const ownerSaid = (root, id, comment) => writeJson(join(root, "api", 'repos_acme_app_issues_comments_${id}.json'), comment);`

Comment `id` on acme/app, as `gh api` returns it; its URL is what an owner fate cites.

### `scripts/fate.test.mjs`: `const byFlags = fate(root, '--epic=${EPIC}', "--finding=F1", "--accepted", "--reason", 'by design until v3, ${said(1)}', "--by", "owner");`

The flag forms the dispatcher registered, and the fixer's own item id.

### `scripts/fate.test.mjs`: `assert.throws(() => readFileSync(join(root, ".afk", "fates", '${EPIC}.jsonl')));`

Nothing was written by any refusal.

### `scripts/fate.test.mjs`: `assert.equal(fate(root, EPIC, id, "--fixed", "--reason=fixed in 1a2b3c").status, 0);`

Unattributed is the chief of staff's, never the owner's.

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

### `scripts/fixer.mjs`: `const FILE_LINE = /[\w./\\-]+\.[A-Za-z]\w*:\d+/;`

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

### `scripts/fixer.mjs`: `const unattemptedNote = (report) => {`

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

### `scripts/fixer.mjs`: `export const CLOSEOUT_GATE_VERSION = 1;`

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

### `scripts/fixer.mjs`: `const greenBaselineFor = ({ root, state, gate, head, commands }) => {`

(#150) The green baseline that already ran this gate's chain over this tree,
or null to run it. The baseline's own rule: the same commands, and a head that
differs only by `isBaselineInertPath` commits. Two things are stricter here.
A baseline that skipped a check does not count, since this is the full gate.
Nor does one with integrated merges since (`onlyIntegratedMergesSince`, which
a relaunch accepts): a merge is a product commit, and nothing later runs the
full chain over it. The record names the baseline's commit and time, with
`source: "baseline"`, so no reader takes it for a chain this gate ran.

FAIL DIRECTION: closed, toward running the checks. A gate that went red over
this tree after the baseline's green, or at a time neither record can order,
outweighs that green.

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

### `scripts/fixer.test.mjs`: `import test from 'node:test';`

The bounded fixer: what it is asked to fix, and what its silence means.

### `scripts/fixer.test.mjs`: `assert.deepEqual(fixerItems(review({`

`minor` on an already-merged, already-reviewed branch is tidying nobody
asked for. `unknown` is a gap in the REVIEW — there is nothing to fix, and
an agent guessing what "fixed" meant is worse than a human reading it.

### `scripts/fixer.test.mjs`: `assert.match(md, /2 needed no change/);`

The no-ops are still reported, just not counted.

### `scripts/fixer.test.mjs`: `test('a merged item keeps the must-fix title and carries the others as aliases', () => {`

---------------------------------------------------------------------------
Dedup must not lose the title the closeout ticks back off
---------------------------------------------------------------------------

scripts/verifier.mjs renders `report.mustFix` VERBATIM as `- [ ] <line>`, and
scripts/auto.mjs matches the fixed items back against those lines. A merge
that replaced the must-fix title with a finding's silently stopped the tick.

### `scripts/fixer.test.mjs`: `assert.equal(item.detail, 'the role object is shared');`

The richest DETAIL is what the fixer agent acts on, and it still survives.

### `scripts/fixer.test.mjs`: `const plain = normalizeFixerReport(`

An item that was never merged carries no aliases at all.

### `scripts/fixer.test.mjs`: `const items = fixerItems(review({`

`textKey` strips every path, so these key identically. Merging them loses
the second `- [ ]` line, which can then never tick.

### `scripts/fixer.test.mjs`: `assert.equal(fixerItems(review({ mustFix: ['narrow the deny list', 'narrow the deny list'] })).length, 1);`

Same words with no target on either side still merge.

### `scripts/fixer.test.mjs`: `assert.equal(fixerItems(review({`

A bare file and a file:line in the same file are still one defect.

### `scripts/fixer.test.mjs`: `assert.match(md, /1 restating another item/);`

Listed, not hidden — otherwise the count is lower than the list for no
visible reason.

### `scripts/fixer.test.mjs`: `const ring = dupeReport([`

and a longer ring, still one survivor

### `scripts/fixer.test.mjs`: `const fixedReport = (fixed) => {`

--- duplicateOf on the FIXED path -----------------------------------------
Epic 56 fixed both restatements, so there was no slot to declare them in and
"fixed 5 of 5" counted two defects as five.

### `scripts/fixer.test.mjs`: `for (const title of ['one', 'two', 'three']) assert.match(md, new RegExp('\\*\\*${title}\\*\\*'));`

Listed, not hidden: all three items still appear, and the restatement says
what it restates.

### `scripts/fixer.test.mjs`: `test('minor findings are counted as never queued, not silently dropped', () => {`

--- findings the pass never queued ----------------------------------------
Epic 56's verifier reported 6 minors. They cannot reach `deferred`, so the
run said "0 left for you" with six findings outstanding.

### `scripts/fixer.test.mjs`: `const report = {`

Epic #389's "four surfaces, four numbers". `renderFixerOutcome` and the
closeout markdown were repaired to use the partitions; `close.fixer` in
auto.mjs was not, so state.json — the surface a later tool reads — carried
`{fixed: 6, deferred: 4}` for the report the log line describes as "fixed 4
of 10; 2 left for you (1 needed no change, 3 restating another item); 3
minor finding(s) never queued", and omitted notQueued entirely.

### `scripts/fixer.test.mjs`: `const root = mkdtempSync(join(tmpdir(), 'afk-fixer-'));`

Epic #391 ran twice. The second close replayed the FIRST pass's report
verbatim — character-identical counts, `ranAt` two hours stale — over a
branch where the finding it described had already been reverted. The
verifier and the reflector both key `reuse` on the commit; this one keyed
it on the file existing, which is not the same test.

### `scripts/fixer.test.mjs`: `const pass = (label, report = verifierReport) => runFixer({`

The fixer COMMITS — prompts/fixer.md step 4 — so HEAD moves during a pass
that changed anything. A key read off the working HEAD therefore never
matches on the next start, which would turn a deliberately ONE-attempt
agent into one that re-runs on every restart. The identity that matters is
the REVIEW this pass answered, not the tree it left behind.

### `scripts/fixer.test.mjs`: `assert.notEqual(`

Same review: the close that happens twice across a restart costs one pass.
The fixer's own commit has moved HEAD by now, which must NOT count as the
branch having changed under it — it is this pass's own wake.

### `scripts/fixer.test.mjs`: `const fresh = await pass(`

A different review — epic #391's second close, after a human reverted the
refusal and the verifier read the branch again. The old report answered a
question nobody is asking any more.

### `scripts/fixer.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), 'afk-fixer-linked-'));`

Live smoke #45 let the fixer edit the epic worktree, then denied Git's
write to the per-worktree index.lock in the main checkout's .git directory.

### `scripts/fixer.test.mjs`: `test('an unparseable review queues its unwired entries and its prose-recovered findings', () => {`

---------------------------------------------------------------------------
#142 — an unparseable review still hands the fixer what it has
---------------------------------------------------------------------------

### `scripts/fixer.test.mjs`: `const items = fixerItems({`

#878: `StoredMarker` reached `unwired` and still reached nobody, because
the fixer took nothing from a review whose status was not `ok`.

### `scripts/fixer.test.mjs`: `test('an unknown criterion whose evidence is "mutation denied" is queued, check-only', () => {`

---------------------------------------------------------------------------
#143 — an unknown the verifier's SANDBOX could not settle goes to the fixer
---------------------------------------------------------------------------

### `scripts/fixer.test.mjs`: `const items = fixerItems(review({`

#760: 818.3, 819.11, 820.10 and 821.10 were fail-first criteria closed
`unknown` on "mutation denied in this session". The fixer, whose sandbox
can edit, ran that exact kind of check for other items and was never
handed these four.

### `scripts/fixer.test.mjs`: `test('never-queued minors render as one uncollapsed checklist, and none render nothing', () => {`

---------------------------------------------------------------------------
#145 — minors get a follow-up; a failed lane's criteria stay out of scope
---------------------------------------------------------------------------

### `scripts/fixer.test.mjs`: `const report = review({`

#803: task 809 failed twice on a leaked port; the fixer "fixed 14 of 17" by
hand-writing 809's whole UI on the run branch, out of every lane's scope.

### `scripts/fixer.test.mjs`: `const items = fixerItems({`

#142 names seams beside unwired: structured entries must reach the fixer
whether or not the review returned a block.

### `scripts/fixer.test.mjs`: `const table = [`

Every string the #149 review ran, with its route. The subject of a test
("human-readable", "phone-number", "sign-in", "Visual regression") is not
a person; "Permission denied (publickey)" and a rate limit are not the
review sandbox.

### `scripts/fixer.test.mjs`: `['No evidence found in the diff; the PR description doesn\'t mention it', true],`

Names no person and nothing out of reach: ambiguous, so queued (open).

### `scripts/fixer.test.mjs`: `['Could not run 'npm test': the review session is read-only.', true],`

The second review's twelve (/tmp/route149.mjs).

### `scripts/fixer.test.mjs`: `[null, false],`

No evidence at all is a criterion the review never answered, not one it
tried and was stopped on.

### `scripts/fixer.test.mjs`: `const lessonItems = [`

---------------------------------------------------------------------------
Every fix ends in a lesson (#153)
---------------------------------------------------------------------------

### `scripts/fixer.test.mjs`: `const kept = lessonPass([{ id: 'F1', detail: 'd', files: [], lesson: { ...RULE, line: 'stray' } }]);`

A good one keeps only its own class's fields.

### `scripts/fixer.test.mjs`: `assert.equal('noLessonsHome' in lessonPass(none, { noLessonsHome: 'yes' }), false);`

Only a literal `true` counts; anything else is absent.

### `scripts/fixer.test.mjs`: `assert.doesNotMatch(lessonMarkdown([{ id: 'F1', detail: 'd', files: [], lesson: RULE }], { noLessonsHome: true }), /setup-coduo-toolchain/);`

A rule lesson means a home exists after all, whatever the flag says.

### `scripts/fixer.test.mjs`: `assert.match(FIXER_JSON_SCHEMA, /"noLessonsHome": true/);`

The schema shows an unambiguous boolean, not a string that reads as prose
and coerces to nothing under `=== true`.

### `scripts/fixer.test.mjs`: `assert.equal(lessonPass([], { noLessonsHome: 'true' }).noLessonsHome, true);`

A model that copies the value as a string is coerced, not dropped silently.

### `scripts/fixer.test.mjs`: `assert.equal('noLessonsHome' in lessonPass([], { noLessonsHome: 'yes' }), false);`

Anything that is not a form of true stays absent and says nothing.

### `scripts/fixer.test.mjs`: `const md = lessonMarkdown([], { noLessonsHome: true });`

The spec condition is "no fixed entry has a rule lesson", which a pass that
fixed nothing satisfies. The notice used to sit inside `if (fixed.length)`.

### `scripts/fixer.test.mjs`: `const fixed = [`

F1 is the distinct fix with a non-rule lesson; F3 restates it but declares
its own rule. No DISTINCT fix produced a rule, so `lessonCounts.rule` is 0
and the notice must render — the guard and the count used to disagree.

### `scripts/fixer.test.mjs`: `assert.match(prompt, /end every rule's message with the PR or finding reference it came from/i);`

A rule has to say where it came from, or the next reader cannot find the defect it guards.

### `scripts/mid-run-defects.test.mjs`: `import { execFileSync } from "node:child_process";`

> scripts/mid-run-defects.test.mjs — #215: a defect caught before the closeout
> is owed a lesson, the same as one the closeout fixer fixes.
>
> The incident: a lane statically imported a desktop-only module, only the
> post-merge `build:web` caught it, the fix came back through `afk salvage`,
> and nothing asked what rule would have caught it. This drives that run end
> to end: integration red twice on a check the lane never ran, a hand fix, a
> salvage that refuses without a lesson, a relaunch that merges, a closeout
> and a PR body that list the defect with its lesson.

### `scripts/mid-run-defects.test.mjs`: `const LINT = "true";`

> The lane runs LINT only; integration runs LINT and BUILD, and BUILD is red
> until the lane's file says `fixed` — the desktop-only import, in miniature.

### `scripts/mid-run-defects.test.mjs`: `let state = stateOf(repo);`

> Red twice on the same merged tree, so a real defect, owed a lesson.

### `scripts/mid-run-defects.test.mjs`: `` assert.ok(logOf(repo).includes(`lane checks lack \`${BUILD}\``), logOf(repo)); ``

> The lane's own gate never ran the check that caught it, and the log says which.

### `scripts/mid-run-defects.test.mjs`: `const integrate = async ({ root, task, branch, attempt, onPid }) => {`

> The relaunch merges the fix, and the defect survives into the closeout.
> The merge itself is git's: this fixture has no merger to call, and the
> relaunch's job here is only to land the salvaged tip and keep the record.

### `scripts/mid-run-defects.test.mjs`: `const real = { command: "npm run build:web", passed: false, classification: "ticket", confidence: "medium" };`

> Unknown lane checks are not "lacks": no log line is owed.

### `scripts/fixer.mjs`: `export const fixerLandings = ({ root, config = {}, dag, state, report, gate, passBase }) => {`

Which `integration_failed` tasks the fix pass really landed (#20). The fixer
names a landing; the runner proves it in Git. The two cases this separates both
happened: a fixer that applied a task's whole builder commit as a new commit,
and a fixer that repaired only the check the task had failed on while its diff
of about 100 files never merged.

Fail direction: CLOSED. A task wrongly left `integration_failed` costs a human a
look or a rebuild. A task wrongly marked `passed` hides work that never merged
and starts the tasks that depend on it. So the claim must be the structured
`landed` field (a sentence can name both commits and say the work was not
applied), the fix gate must have passed over the commit, and an unreadable
answer from Git refuses.

### `scripts/fixer.mjs`: `const missing = built.filter((file) => differs.has(file) && !applied.has(file));`

A file counts as carried when it equals the builder's version or the landing
changed it. Patch equality would refuse a landing that resolved a conflict. This
does not prove that a file the pass changed holds all of the builder's lines;
the new review of the branch is what reads that.

### `scripts/fixer.mjs`: `const madeOnBranchSince = (root, sha, laneBase, tip) => {`

A landing can be on the branch before the pass that names it: the first claim had
no proof, or the run died before it recorded one. Refusing every such commit left
the task `integration_failed` for good (#157). An earlier commit gets no trust
from "this pass made it", so it must be a non-merge commit on the branch's own
first-parent line, made after the lane started. That leaves out another lane's
work and its merge. It is compared with its own parent, not the pass's base.

Fail direction: CLOSED. A landing an earlier pass split over several commits can
be refused; a person then looks.

### `scripts/fixer.mjs`: `const allPassed = (gate) => (gate.rerun?.passed`

scripts/wave-driver.mjs — the wave driver's DECISIONS, with no effects.

`docs/wave-mode.md` §4 is a loop of five judgments wrapped in git commands:
which tasks are runnable, how many of them fit in one wave, whether the wave
may be fast-forwarded onto the base branch, whether the remaining graph is
still worth the night, and what the morning reads. Every one of them is a
function of data here, and `scripts/wave.mjs` is the thin edge that fetches
the data and applies the result. `scripts/scheduler.mjs` is the house pattern
and the reason: the runner's hardest bugs were all in judgment, and a
judgment that needs a repo, a git history and an overnight agent run to
exercise gets exercised once, at 3am, by nobody.

The wave log (`tasks/.wave-log.json`, §3) is the only input that crosses a
wave boundary, because `.afk/` is archived wholesale at each one. Everything
below reads it and nothing below writes it.

### `scripts/fixer.mjs`: `const allPassed = (gate) => (gate.rerun?.passed`

(#77) A green that took one rerun is not "all exited 0" on the first try.

### `scripts/fixer.mjs`: `export const renderCloseoutGateLine = (gate) => {`

One sentence, rendered by both the orchestrator log (auto.mjs imports it from
here) and the digest below. `fixerStateRecord`'s comment is the reason it is
one function: every surface that phrased the fixer's numbers locally has
drifted from the others at least once.

It lives HERE and not in fixer.mjs so the arrow points the right way. This
module is the judgment layer and imports nothing on purpose (see the head of
this file); an import of fixer.mjs would drag lib, roles, verifier and
worktree behind it, and the reason these judgments are testable at all is
that exercising one needs no repo, no git history and no overnight run.

### `scripts/fixer.mjs`: `` return `closeout fix gated: **n/a** — the fix pass committed nothing, so it added nothing after the gates; the tip is ${at}.`; ``

Only what is known: the pass added nothing. NOT "the tip is the commit the
gates ran over" — true of a wave, and a claim about a commit this pass
never saw the moment anything else has touched the branch since.

### `scripts/fixer.mjs`: `const tipOnly = Boolean(gate.fixSha && gate.fixSha === gate.headBefore);`

Run over a tip the fix pass never moved: `integrationChecks` is lighter
than the full chain, so this was the epic's only full gate after the baseline.

### `scripts/fixer.mjs`: `if (gate.timedOut) {`

A BOUND FIRING IS NOT A RED CHECK, and saying so is the whole of ccae24b:
"it FAILED — exited non-zero" over a `baselineTimeoutMs` kill sends a
human looking for a broken assertion that does not exist. What a timeout
proves is that the tip is UNVERIFIED, not that it is broken — so the
sentence says which, and the status stays `failed` because a check that
did not pass is not a pass.

### `scripts/fixer.mjs`: `const greenIntegrationFor = ({ root, state, gate, head, commands, toolchain }) => {`

The last task to integrate runs the post-merge chain over the merge commit, and minutes later the closeout tip gate ran the same commands over the same tree (epic #160, 2026-12-27: task 15 passed its post-merge selftest at 12:59:58 and the tip gate spent the next 8.5 minutes repeating it). The gate now takes that green as its own. The worse error is calling an untested tree green, so every doubt re-runs the chain: a commit since that is not runner bookkeeping, a different or unreadable toolchain, a chain command the integration skipped, failed or passed only on its rerun, a command that ran longer there than `baselineTimeoutMs` (this gate would have killed it and called the tip unverified), or a red closeout gate newer than the integration. The record's toolchain is probed under the post-merge gate's own PATH (`postMergeEnv`, the runner's Node first), so a host whose PATH Node differs from the runner's never matches the closeout probe and always re-runs.

### `scripts/lib.mjs`: `export const greenIntegrationRecord = ({ taskId, headSha: sha, checks, checkReruns = [], toolchain, at = new Date().toISOString() }) => {`

A command that went red and then green on the post-merge gate's one rerun is good enough to pass the task, but it is left out of this record: the closeout gate is the second look at a flaky check, and reusing a rerun's green would remove it.
