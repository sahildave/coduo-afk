# 0300: Verifier decisions

Decisions recorded in `scripts/verifier.mjs` comments: how the epic verifier is prompted, run, parsed and gated.

Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/verifier.mjs`: `import { chmodSync, existsSync, readFileSync, rmSync } from "node:fs";`

scripts/verifier.mjs — the epic's closeout review, as a structured artifact.

docs/epic-schema.md, roles table: "`verifier` | once, at epic end | writes
nothing | Run `/code-review` over the integrated branch, check it against the
epic's acceptance criteria, produce the structured closeout."

The constraint that shapes every line below:

  THE VERIFIER CANNOT MARK THE EPIC COMPLETE.

So this module has no state transition in it. It produces a report; a caller
decides what the report means, in code, via `verifierDecision` — which returns
a *recommendation* and deliberately does not return a lifecycle. The report
schema has no `passed`, `approved` or `complete` field for the model to fill
in, and `verifierReportCounts` recomputes every number the recommendation
rests on from the arrays themselves rather than trusting a model-supplied
total. docs/epic-schema.md, "Rejected: librarian", argues the position: a gate
that can write to the thing it gates is honor-system.

Three seams, in dependence order:

  1. `extractAcceptanceCriteria` — pure. Child issue bodies in, criteria out.
  2. `parseVerifierOutput`       — pure. Agent text in, report out. Never throws.
  3. `runVerifier`               — the one impure function; `runAgent` injected.

and two consumers, both pure: `verifierDecision` (report → recommendation) and
`renderVerifierMarkdown` (report → the section the runner writes to the issue
and the PR).

## `scripts/verifier.mjs`: `const AXES = ["standards", "spec", "reach"];`

Standards and Spec are both diff-vs-document. Reach is the third comparison
neither makes — the diff against the rest of the codebase, against the call
graph, and against the OTHER lanes. scripts/reach.mjs carries the three
failures that bought it (#563, #365, #642). Appended rather than inserted:
`pickEnum`'s fallback below is `"spec"` by name, so order is only about how
the markdown renders.

## `scripts/verifier.mjs`: `` export const VERIFIER_JSON_SCHEMA = `{ ``

The JSON contract, as the agent is shown it. Kept as a string rather than a
JSON Schema object because it is prompt text, and because a validator is not
what makes this safe — `normalizeReport` below discards anything off-schema
whatever the model emits.

## `scripts/verifier.mjs`: `const HEADING_RE = /^(#{1,4})\s+(.+?)\s*$/;`

---------------------------------------------------------------------------
Seam 1 — acceptance criteria, extracted rather than assumed
---------------------------------------------------------------------------

Checked against the format that is actually written, not an imagined one:

- The EPIC body has no acceptance criteria. It is a `/to-spec` PRD, whose
  headings are Problem Statement / Solution / User Stories / Implementation
  Decisions / Testing Decisions / Out of Scope / Further Notes, plus the
  `afk:` block that `coduo-epic` appends. There is no such section to read,
  so "the epic's acceptance criteria" in docs/build-prompt.md is, taken
  literally, a format nobody writes.
- The CHILD issues do have them. PLANNER.md Part 4 mandates a fixed heading
  order for every child issue body, including `## Acceptance criteria`, "each
  line mechanically checkable by a test or a type/compile check".

So the epic's acceptance criteria are the union of its children's, which the
DAG already carries: `epicToDag` puts each child issue body on `task.body`.
The epic body is still scanned when one is supplied, because an epic that
happens to carry the heading should not have it ignored — but nothing depends
on it being there.

## `scripts/verifier.mjs`: `export const criteriaLinesIn = (body) => {`

The criteria lines under an `## Acceptance criteria` heading in one body.

Stops at the next heading of the same or higher level, so a `### Notes`
nested under the criteria section keeps its bullets in and a following
`## Allowed paths` does not. Non-bullet prose inside the section is ignored:
PLANNER.md requires one criterion per line, and a paragraph is a preamble.

"Per line" is per BULLET, not per physical line. A criterion that soft-wraps
used to lose everything after its first line, silently and with no marker:
epic #388's 384.2 reached the Spec axis ending at "an allow/deny" and the
fixer queued that half sentence as an item title. An indented continuation
line folds back into the bullet it belongs to. A BLANK line ends the fold,
which is what keeps the preamble rule above true — a paragraph separated
from the bullet is prose about the section, not the rest of the criterion.

@returns {string[]}

## `scripts/verifier.mjs`: `if (!/^\s/.test(line)) open = false;`

Indented, so it is inside the bullet's block per Markdown's own rule.
A flush-left paragraph is a preamble: still ignored as before, and it
ENDS the fold too, so a later indented line cannot be glued onto the
bullet above a paragraph the parser just said it was ignoring.

## `scripts/verifier.mjs`: `export const extractAcceptanceCriteria = (dag = {}, epicBody = null) => {`

Every acceptance criterion this epic can be checked against, with a stable id.
A `gate: after` task's criteria are not among them: see `gateChecklist`.

The id is `<taskId>.<n>` (`epic.<n>` for the epic body). Stable ids are what
let the model answer per criterion without echoing the text back, and what let
`normalizeReport` reject a verdict for a criterion nobody asked about.

@param {{tasks?: object[], epic?: object}} dag the in-memory DAG
@param {string|null} epicBody the epic issue body, if the caller has it
@returns {{id: string, taskId: string, source: string, text: string}[]}

## `scripts/verifier.mjs`: `export const gateChecklist = (dag = {}) =>`

A `gate: after` task's criteria: the human's checklist at the gate (#78).

Kept out of `extractAcceptanceCriteria`, so out of the review's counts, its
recommendation and the fixer's queue. They describe what a person does, which
a review can only call unknown or unmet, so judging them made every gated
epic's review `criteria-unmet`. No guard is lost: no agent builds a gate, and
the gate holds the epic until a person accepts it against this list.

@param {{tasks?: object[]}} dag the in-memory DAG; a task may carry `gateAfter` or a spec's `gate`
@returns {{id: string, taskId: string, source: string, text: string}[]}

## `scripts/verifier.mjs`: `` const FENCE_RE = /```[^\n]*\n([\s\S]*?)\n?```/g; ``

ANY info string, not just `json`. The old pattern only recognised ```` ```json ````
as an OPENER, so a ```` ```js ```` block earlier in the prose desynchronised the
pairing for the whole document: the js block's CLOSER was read as an opener,
the real report's opener was consumed as a closer, and the report itself was
never seen. `afk verify` then said "the verifier produced no fenced `json`
report block" about a review whose last 80 lines are exactly that.

Measured on epic #23, where every verifier run came back `unparseable` and
the reviews on disk each ended in a well-formed report block. The verifier
was doing its job the whole time and the runner was throwing the answer away.

`lastJsonBlock` below already tries each block and keeps the last that parses
as an object, so widening the opener costs nothing: a ```` ```js ```` block simply
fails JSON.parse and is skipped, which is what it was always meant to do.

## `scripts/verifier.mjs`: `export const lastJsonBlock = (text) => {`

The last fenced block in the text that parses as a JSON object.

Last, not first, because the prose half of the review legitimately quotes
JSON — a finding about a config file, a schema excerpt — and the contract the
prompt states is that the report block comes last. Parsing is attempted on
every fenced block from the end backwards, so an unlabelled fence or a stray
trailing snippet degrades to "try the next one up" rather than to a failure.

@returns {object|null}

## `scripts/verifier.mjs`: `}`

Not this one. A block that does not parse is not an error; it is prose.

## `scripts/verifier.mjs`: `const looksLikeReview = (block) =>`

A block that is a review: it carries a summary, findings or criteria. The
same line `parseVerifierOutput` draws when it calls a block "empty of both a
summary and findings".

## `scripts/verifier.mjs`: `const reportShaped = (block) =>`

A block in the report's shape, even an empty one (#74): the keys a report
carries, whatever their contents. Looser than `looksLikeReview`, which wants
content, because a clean review of an epic with no criteria has none.

## `scripts/verifier.mjs`: `const wholeJsonObject = (text) => {`

A dedicated report file may be the JSON object itself, with no Markdown.

## `scripts/verifier.mjs`: `` // `build` and `test` are ordinary English verbs, and a review OF this repo is ``

---------------------------------------------------------------------------
Gates that could not run
---------------------------------------------------------------------------

The verifier agent runs sandboxed, and in four separate live runs it said so
in prose — "`gh` is not available in this sandbox", "could not run lint",
"ast-grep returned 403" — then marked the criteria `met` from the runner's own
integration checks. `report.json` recorded `"status":"ok","problems":[]`, so
the closeout comment posted to the issue read as a clean review of gates that
never executed.

Two sources, in that order of trust. The block's own `skipped`/`gates` key is
the reliable one and the schema above now asks for it; the prose detector
below is the fallback for every report already on disk, written by an agent
that was never asked.

The detector is deliberately dumb: a fixed set of tool names, a fixed set of
negation phrases, and both must appear on the SAME line. It will miss skips
phrased any other way, which is the correct trade — a missed caveat leaves the
artifact exactly as bad as it is today, while a general-NLP guess would put
invented caveats onto an issue comment and teach the reader to ignore them.

## `scripts/verifier.mjs`: `const RUN_VERB = "(?:re-?)?(?:run|runs|ran|running|execute[sd]?|executing|invoke[sd]?|invoking)";`

`build` and `test` are ordinary English verbs, and a review OF this repo is
full of them — "cannot build the report", "one test is skipped". So those two
gates only count when the word reads as a COMMAND: backticked, or next to a
run/execute/invoke verb. `gh`, `lint`, `ast-grep` and `tsc` are already names
nobody writes by accident.

## `scripts/verifier.mjs`: `export const detectSkippedGates = (text) => {`

Gates the prose says did not run, as `{tool, reason}`.

Fenced blocks are stripped first: the report block legitimately contains the
word "tests" and a finding may quote a failing command, and neither is the
agent telling us a gate was skipped.

@returns {{tool: string, reason: string|null}[]}

## `scripts/verifier.mjs`: `export const RECOVERED_FINDINGS_CAP = 25;`

---------------------------------------------------------------------------
Findings recovered from prose, when no block arrived
---------------------------------------------------------------------------

Five atlas-workspace closeouts (#665, #790, #865, #878, #896) did real review
work in prose, emitted no block, and the runner kept none of it: every axis
rendered `(0)` / `_No findings._` and the fixer was handed nothing. #865's
prose held seven numbered findings.

FAIL DIRECTION: OPEN. A loosely parsed finding a human can dismiss beats a
real one nobody sees. What bounds "loosely" (two #149 reviews: a numbered
plan, a 400-line list and a bailing agent's asks all became fixer items, and
then reading only the final message recovered 28 findings from 70 archived
streams where reading everything had recovered 190):

  - the caller walks the messages backwards and takes the LAST one that
    yields any finding. Real verifiers keep numbered findings in the axis
    messages and close with a synthesis, or with "Report above."
  - a numbered line counts anywhere, and so does a paragraph that opens with
    a bold title ending in a full stop, or with `**→ Title**`. A bullet or a
    table row counts only under a heading that names findings, violations,
    deviations, issues or gaps (or in a table whose header does). An axis
    heading alone is not enough: criteria tables, files-changed tables and
    "Sources read" lists sit under those.
  - skipped: lines inside a fence; a criteria walk (a line opening with a
    verdict or a criterion id, a table row with a verdict cell, anything
    under a criteria heading); a request to the reader ("Grant Bash
    permission…", "Point me at…", anything ending in "?"); a clean result
    ("none found", "no findings", "npm test — 120 pass").
  - deduplicated on their words, and capped at RECOVERED_FINDINGS_CAP by the
    caller, which states the overflow in `problems`.

Every entry says it was recovered. Its severity is the one the line states
in lead position ("Blocker —", "**Major**:") or trailing ("— major.",
"(minor)"), else `unknown`. A mid-sentence word ("a minor refactor in #12")
is not a severity: the runner does not grade a finding the prose did not.

## `scripts/verifier.mjs`: `const VERDICT_LEAD_RE = /^[*_\s]*(?:(?:met|partial|unmet|unknown)\b|\d+\.\d+\b)/i;`

A criteria walk, not a defect: a line opening with a verdict word or with a
criterion id ("818.3 — ..."), and everything under a criteria heading.

## `scripts/verifier.mjs`: `const BOLD_PARAGRAPH_RE = /^\*\*(→\s*)?([^*]+?)\*\*\s*(.*)$/;`

A paragraph that opens with a bold title: `**→ Title.** detail` or
`**Title.** detail`. The full stop (or the arrow) is what tells it from a
bold pseudo-heading (`**Spec**`).

## `scripts/verifier.mjs`: `const lead = LEAD_SEVERITY_RE.exec(body);`

"Blocker — the webhook…", "**Major**: the token…": the lead is the
severity, not the title.

## `scripts/verifier.mjs`: `export const recoverFindingsFromProse = (text) => {`

Findings out of one message of a review that emitted no block, deduplicated
and uncapped (the caller walks the messages and caps).

The axis is the nearest heading that names one, and a sub-heading that names
none inherits its parent's (`## Standards` → `### Hard violations` is still
standards). A bold line on its own (`**Spec**`) is a heading below every `#`.

@returns {object[]} findings in the normalized shape, each `recovered: "prose"`

## `scripts/verifier.mjs`: `const pseudo = heading ? null : PSEUDO_HEADING_RE.exec(line);`

`**Summary.**` alone is a bold paragraph, not a heading: the full stop.

## `scripts/verifier.mjs`: `criteria: (CRITERIA_SECTION_RE.test(name) || Boolean(parent?.criteria))`

"## Criteria gaps" or "### Spec — unmet criteria" is a findings list.

## `scripts/verifier.mjs`: `if (!previousWasRow) tableIsFindings = cells.some((cell) => FINDINGS_HEADING_RE.test(cell));`

The first row of a table is its header; a header that names findings
makes the table a findings table under any heading (#865's spec
deviations were one, under `**Spec**`).

## `scripts/verifier.mjs`: `export const recoverUnwiredFromProse = (text) => {`

Unwired exports named in prose: a line that says a backticked symbol has no
caller. Same fail direction as `recoverFindingsFromProse`, and only used when
the runner computed no `unwired` list of its own.

## `scripts/verifier.mjs`: `const pickString = (value, fallback = null) =>`

The model's own declaration of un-run gates, from `skipped` or `gates`.

A `gates` list describes every gate, so an entry that says it RAN is dropped;
a `skipped` list is already only the un-run ones. An entry with no nameable
tool is dropped, because a reason with nothing attached to it is not a caveat
anyone can act on.

## `scripts/verifier.mjs`: `const declaresSkipped = (value) =>`

Did the block ANSWER the question, as opposed to leaving the key out?

`"skipped": []` is the declaration that matters most — every gate ran — and it
is indistinguishable from "absent" once the array is normalised, so presence
is read off the block itself rather than off the length of the result.

## `scripts/verifier.mjs`: `export const normalizeReport = (value, criteria = []) => {`

Coerce whatever the model emitted into the schema, dropping the rest.

Every criterion the runner asked about appears in the output exactly once,
whether or not the model answered it — an unanswered criterion is `unknown`,
which is what the report should say, rather than silently shrinking the list.
A verdict for a criterion id nobody asked about is dropped, because it is
either a hallucination or a stale id, and neither is evidence.

## `scripts/verifier.mjs`: `howToShowItFails: pickString(entry.howToShowItFails),`

Null on a report written before the field existed, and on a minor
finding, where it was never asked for. `verifierDecision` notes a
blocker or major that arrived without one.

## `scripts/verifier.mjs`: `seams: (Array.isArray(value?.seams) ? value.seams : [])`

`read` defaults to FALSE on anything the model left out or sent as
something other than `true`. A seam the report cannot positively say was
opened is a seam nobody read, and this fails that way on purpose: the
whole of #642 is that an unreviewed join reads as reviewed.

## `scripts/verifier.mjs`: `const RUNNER_ARTIFACT = /(?:\.afk-runs|\bruns)\/[\w.-]+\/[\w./-]*\.json\b/;`

A path under `.afk-runs/` (or the pre-rename `runs/`) ending in `.json` — a
runner artifact, not a source file. Both are matched so closeout evidence
committed before the rename still resolves.

## `scripts/verifier.mjs`: `export const artifactCommitAt = (root, relativePath) => {`

The commit a runner artifact describes, or null when it cannot say.

`resultingHead` first: an integration artifact records both the commit it
started from and the one it produced, and the second is what its checks
actually ran against.

## `scripts/verifier.mjs`: `export const changedPathsBetween = (root, from, to) => {`

The paths that changed between two commits, or null when git cannot say.

Null, never `[]`, on an unknown commit or a missing repo: an empty diff and
an unanswerable one mean opposite things to the caller below, and collapsing
them would read "I could not check" as "nothing changed".

## `scripts/verifier.mjs`: `const result = run(`

`--` because both arguments are SHAs read out of a JSON artifact: without
it a value that happens to name a path is resolved as one, git exits 0 with
an empty diff, and "I could not check" reads as "nothing changed".

`--no-renames` because rename detection reports only the DESTINATION, so a
source file moved into `runs/` or `.afk/` would be the whole diff and the
caveat would be suppressed on a commit that removed a source file. The
caller only ever asks "did a path outside the runner's own change", and for
that question both ends of a rename have to be named.

## `scripts/verifier.mjs`: `export const markStaleEvidence = (criteria, { head, artifactCommit, changedPaths }) =>`

Caveat a `met` whose evidence is a runner artifact from a different commit.

Epic #391's review sandbox could run none of its six gates, so for two
`check:all` criteria the artifact WAS the evidence —
`runs/169/integration-verification.json`, written at `2fdd0795`, against a
branch whose tip was `0517da3d`. Both rendered as a plain ✅. A tick resting
on a green suite from a commit ago is not the claim a reader takes it for,
and nothing on the report said which kind it was.

Three deliberate narrownesses, because a caveat on everything is a caveat on
nothing:

 - only `met`. An `unmet` already says the worst thing about itself.
 - only evidence naming a `.afk-runs/**.json` artifact. Ordinary evidence is a
   file, a symbol or a test name, with no commit to compare.
 - only when the artifact can be read AND names a commit. Unreadable is no
   evidence, and no evidence is not evidence — the rule the rest of this
   file holds.

The verdict is never rewritten. The reviewer judged; this says what the
judgement rests on. Downgrading to `unknown` would also inflate the not-met
count, which is the arithmetic epic #93 already got burned by.

A fourth narrowness, added after epic #389 caveated three criteria against a
branch that had not moved: the question is whether anything the REVIEWER read
changed between the artifact's commit and the head, not whether the two SHAs
differ. `flushStatuses` commits the epic's progress table, the integration
verification and the ledger immediately after every merge, so the artifact
commit is essentially never the head and a SHA comparison fires on every
epic. `changedPaths` answers the real question; when it cannot answer —
unknown commit, no repo, no seam injected — this falls back to the SHA
comparison, because an unanswerable question is not evidence of freshness.

@param {object[]} criteria normalized criteria
@param {{head: string|null, artifactCommit: (path: string) => string|null,
         changedPaths?: (from: string, to: string) => string[]|null}} lookup

## `scripts/verifier.mjs`: `export const verifierReportCounts = (report) => {`

Counts, recomputed from the arrays by this runner.

Never read off the model's own summary. The whole point of the structure is
that the numbers the decision rests on are the runner's arithmetic over the
model's observations, not the model's arithmetic over its own.

## `scripts/verifier.mjs`: `criteriaUnverified: (report?.criteria ?? []).filter((entry) => entry.unverified).length,`

Ticks that rest on a runner artifact from another commit. Counted beside
`criteria.met` rather than subtracted from it: the reviewer did judge
them met, and this says what that judgement rests on.

## `scripts/verifier.mjs`: `seams: (report?.seams ?? []).length,`

The Reach arithmetic, recomputed here for the same reason as every number
above it: `verifierDecision` blocks on these two, so a model-supplied
total would be a model deciding its own verdict.

## `scripts/verifier.mjs`: `export const parseVerifierOutput = ({`

The whole of "prose in, report out". Pure, total, and never throws.

`status` is about whether a report was OBTAINED, never about whether the epic
is good:

  ok           a schema-shaped block was found and normalised
  unparseable  the agent exited 0 and emitted no usable block
  agent_failed the agent process exited non-zero or timed out
  auth_failed  the transcript says the claude login expired

The raw text is kept on all four paths. An unparseable review still contains
a human-readable `/code-review`, and throwing it away to punish a formatting
miss would cost the human the only artifact that ran.

## `scripts/verifier.mjs`: `file = "",`

What the agent wrote to the scratch path the runner handed it, when it
wrote anything. The file is the channel; `text` is the fallback behind it.

## `scripts/verifier.mjs`: `problems.push(`

The same sentence scripts/auto.mjs prints when a builder dies this way.
One policy for auth death, not two: report it, name the fix, and let the
caller halt. This module halts nothing because it owns no loop.

## `scripts/verifier.mjs`: `const fileBlock = lastJsonBlock(file) ?? wholeJsonObject(file);`

The file first, the harvested prose second. A stale timer can wake an agent
after it answers and overwrite its final message; it cannot overwrite a file
the agent already closed. But a missing file must never cost a review that
ran — losing one to a transport is worse than reading one out of prose — so
this falls back rather than failing, and says which channel it used.
The scratch file is a dedicated machine channel, so a whole-file JSON
object is unambiguous. The transcript stays fenced-only because its prose
may quote arbitrary JSON that is not the final report.

## `scripts/verifier.mjs`: `const reportChannel = meta.reportPath ? (fileBlock ? "file" : "transcript") : null;`

Which channel the report came from is recorded either way, but only the
fallback is a `problem`: `problems` renders as ⚠️ in the markdown and is
copied wholesale into `verifierDecision`'s `blocking` on any non-ok run, so
filing the healthy path there put a warning on every clean review and a
spurious blocker on every failed one.

## `scripts/verifier.mjs`: `if (meta.root) {`

After normalizing, because it reads the verdicts the runner settled on
rather than whatever the model emitted. `meta.root` is absent in the pure
parse tests, where there is no checkout to resolve an artifact against.

## `scripts/verifier.mjs`: `if (Array.isArray(meta.unwired)) {`

Computed beats reported, and this one is not symmetrical with `skipped`
below: a declared empty `unwired` does NOT win. The model is asked for this
list by grep only as the fallback for a project that declares no
`reachReport`; where the runner set-diffed two knip payloads, that is the
answer, and `[]` — the easy answer, and the one #365 got away with — must
not be able to erase it. Same authority split as `verifierReportCounts`.

## `scripts/verifier.mjs`: `if (status === "unparseable") {`

No block, so nothing structured to keep but what the prose says. Only on
`unparseable`: an `agent_failed` or `auth_failed` transcript is a dying
session, not a finished review. A computed `unwired` still wins, as above.

## `scripts/verifier.mjs`: `const messages = reportMessages(String(raw ?? ""));`

The last message that yields findings, walking back from the end: see
`recoverFindingsFromProse`. A raw that is not a stream (the pure tests)
has no messages, and then the whole text is the one message.

## `scripts/verifier.mjs`: `if (Array.isArray(meta.seams)) {`

#142 names seams beside unwired: the files two or more lanes both wrote
are the runner's own evidence, and with no block nobody said they read
them — so they are unread, which is what `read: false` means (#642).

## `scripts/verifier.mjs`: `if (!declaresSkipped(block)) normalized.skipped = detectSkippedGates(text);`

Declared beats detected, INCLUDING a declared empty list. An agent that
answered the question is not second-guessed, and the fallback never doubles
a caveat it already made; it runs only when the key is absent entirely.

## `scripts/verifier.mjs`: `head: head ?? null,`

The commit this review actually looked at. `runVerifier`'s `reuse` path
compares it to the branch's current HEAD, because a review is valid for
the tree it read and for no other.

## `scripts/verifier.mjs`: `reportChannel,`

"file" — the agent wrote the scratch path the runner handed it;
"transcript" — nothing usable was there and the prose was harvested;
null — no scratch path was in play (the pure parse tests).

## `scripts/verifier.mjs`: `outstanding: meta.outstanding ?? [],`

What the epic still owed when this review ran. Empty on a complete epic;
populated when the review happened because the epic STOPPED — failed,
never-ran or parked on a human's acceptance. A review of a partial branch
is still worth having, but it must say so on its face.

## `scripts/verifier.mjs`: `/**`

---------------------------------------------------------------------------
Report → decision. In code. This is the whole authority split.
---------------------------------------------------------------------------

## `scripts/verifier.mjs`: `export const verifierDecision = (report) => {`

What the runner should do about a report — as a RECOMMENDATION, not a state.

This function deliberately returns no lifecycle, no `passed`, and no boolean
called `complete`. It returns one of four words plus the reasons behind it,
and the caller — today a human reading `afk verify`, later whatever Lane L
builds for epic close — decides what that word is worth. Making this return a
transition is exactly the design docs/epic-schema.md rejects, so the type is
the guard rail.

  inconclusive     no usable report; the review did not happen
  must-fix         blockers, or an explicit must-fix list
  criteria-unmet   the review is clean but stated criteria are not met
  clean            no blockers, no must-fix, no unmet criterion

`clean` never means "close the epic". `unknown` criteria are surfaced in
`notes` rather than folded into the recommendation, because "nobody checked"
is a fact for the human and not a verdict this function is entitled to take a
side on.

@returns {{recommendation: string, blocking: string[], notes: string[]}}

## `scripts/verifier.mjs`: `if (counts.unwired > 0) {`

The two Reach blockers, decided here rather than by the model. An export
this epic added with no non-test caller is #365 — a control wired to
nothing, which every other axis reads as delivered. A seam the review did
not open is #642 — a file two lanes both wrote that went through no review,
and "the reviewer forgot" and "the join is fine" must not collapse into one
outcome. Neither is left to `mustFix`, which is the model's own list.

## `scripts/verifier.mjs`: `if (report.skipped?.length) {`

Ahead of the criteria arithmetic, because it qualifies all of it: a `met`
resting on a gate that never ran is not the same claim as a `met` resting on
a gate that passed, and only this line tells the two apart.

## `scripts/verifier.mjs`: `if (counts.criteriaUnverified > 0) {`

Beside the skipped-gates note above, and for the same reason: this is the
other way a tick can be worth less than it looks.

## `scripts/verifier.mjs`: `const unshown = (report.findings ?? []).filter(`

A note, not a blocker: the finding may still be right, and a missing field
must not sink a verdict. It tells the human which findings to prove first.

## `scripts/verifier.mjs`: `const VERDICT_MARK = { met: "✅", partial: "🟡", unmet: "❌", unknown: "❓" };`

---------------------------------------------------------------------------
Report → markdown. Also in code, also token-free.
---------------------------------------------------------------------------

## `scripts/verifier.mjs`: `const SEVERITY_MARK = { blocker: "🔴", major: "🟠", minor: "⚪", unknown: "❔" };`

Severity's own marks, deliberately NOT reusing the verdict palette above: a
🟡 that means "partial criterion" in one line and "major finding" in the next
is worse than no colour at all. Red / orange / white reads as a ramp at a
glance, which is the whole job of a summary line nobody expands.

## `scripts/verifier.mjs`: `export const renderVerifierMarkdown = (report, { heading = "## Verifier" } = {}) => {`

The section the runner writes to the epic issue and the PR body.

Templating, deterministic, no tokens — docs/epic-schema.md, "Rejected:
librarian": "Rendering is templating, so the runner does it in code."

## `scripts/verifier.mjs`: `if (report.outstanding?.length) {`

The review runs whenever the epic stops, not only when it succeeds, so a
reader must be able to tell a review of the finished thing from a review of
whatever managed to integrate.

## `scripts/verifier.mjs`: `if (report.skipped?.length) {`

Above the summary, because a reader who stops after the first screen must
not leave believing every gate ran. `status` stays `ok` — a report WAS
obtained, which is all `status` has ever meant — so this is the only place
the qualification exists.

## `scripts/verifier.mjs`: `lines.push(`

Collapsed, but the headline is the summary line itself: a reader who
never clicks still learns the count and that verdicts rest on it. The
reasons are what fold away — they run to a paragraph each.

## `scripts/verifier.mjs`: `const tally = ["met", "partial", "unmet", "unknown"]`

A 48-row criteria table is the single longest thing in a closeout and the
reader who needs its verdict needs four numbers, not 48 rows.

## `scripts/verifier.mjs`: `const failing = report.criteria.filter((entry) => entry.verdict === "unmet" || entry.verdict === "partial");`

ALWAYS collapsed, including when something is unmet. The first cut opened
this section whenever a criterion was unmet or partial, which on a real
epic is nearly always — Lumina #203 has 36 criteria, 13 of them not met —
so the "collapsed" closeout rendered LONGER than the one it replaced
(140 visible lines against 115). Folding only the already-short documents
is not a brevity win, it is a no-op with extra markup.

What makes that safe is the summary: the ids of what is NOT met go on the
summary line, so the reader who never clicks still learns which criteria
to chase, which is the only thing the open table was giving them.

## `scripts/verifier.mjs`: `if (report.seams?.length || report.unwired?.length) {`

The Reach evidence, above the per-axis findings because both blocking
conditions live here and a reader who stops at the first screen must see
them. Rendered whenever either list is non-empty; an epic with one lane and
no new exports legitimately has neither.

## `scripts/verifier.mjs`: `` const unreviewed = report.status !== "ok" ? `unknown (review ${report.status})` : null; ``

A review that returned no block has no count to give. `(0)` and `_No
findings._` under a criteria table that says `unknown` was the same
document contradicting itself (#142): the count is unknown, and says so.

## `scripts/verifier.mjs`: `const bySeverity = ["blocker", "major", "minor", "unknown"]`

`unknown` is only ever a finding recovered from prose (#142).

## `scripts/verifier.mjs`: `summary: (unreviewed`

Same rule as the criteria above: folded always, with the blockers
NAMED on the summary line. A blocker that needs a click is hidden;
a blocker whose title is in the summary is not, and costs one line
instead of the whole list.

## `scripts/verifier.mjs`: `export const renderVerifierOutcome = (report, currentHead = null) => {`

The one-line report `afk verify` prints, matching the house `EPIC:` style.

`currentHead` is the branch's HEAD at render time, passed in rather than
resolved here so this stays a pure function. When it differs from the commit
the review actually read, the outcome says so on its face: `afk finish`
printed a report eight commits old on epic #391 and the operator quoted a
blocker that had been deleted hours earlier. Omit it and nothing changes.

## `scripts/verifier.mjs`: `export const verifierScratchReportPath = (epicId) =>`

Where the verifier agent is asked to write its fenced report.

Not under `.afk/`: the agent runs in a disposable detached checkout and the
project's own tree is outside every `allowWrite` entry its sandbox enforces
(scripts/roles.mjs, `verifier.permissions`). `/tmp` is one of the three paths
that profile does grant, and it is the same on every host the runner runs on
— `os.tmpdir()` on macOS is a per-user `/var/folders/**` path the sandbox
does not name. The runner copies the content back and removes the file.

Per RUN, not per epic. Whatever sits at this path becomes the verdict, so a
fixed `/tmp/afk-verifier/<epicId>/report.md` is a path any local user can
write and two runs of one epic id — which `afk epic --worktree` makes
ordinary — collide on. The uid segment keeps one user's runs out of another's
directory, the uuid keeps a run out of its own earlier one, and `runVerifier`
chmods the directory to 0700 and removes it when the review is parsed.

## `scripts/verifier.mjs`: `export const VERIFIER_REPORT_PATH_MARK = "@@AFK_REPORT_PATH@@";`

The mark `prompts/verifier.md` carries for that path. Not a `{{...}}`
template mark: the value set for this role's marks is assembled in
scripts/roles.mjs `verifierPrompt`, and `render` blanks any mark that set
does not name — so a `{{reportPath}}` would be erased before this module
could fill it. Substituted after `rolePrompt` returns, on the rendered text.

## `scripts/verifier.mjs`: `export const VERIFIER_PRIOR_FINDINGS_MARK = "@@AFK_PRIOR_FINDINGS@@";`

The reviewer's memory (#228): the previous review's findings and every fate
recorded with `afk fate`, filled the same way as the report path. A project
prompt without the mark gets the block appended.

## `scripts/verifier.mjs`: `export const renderPriorFindings = ({ previous = null, ledger = { fates: new Map(), problems: [] } }) => {`

The prior-findings section of the reviewer's prompt: each finding of the
last closeout review, and each fated one from the ledger, with its id, its
fate and the review it was fated at. Review stays whole-branch; this list
only stops a decided finding coming back unchanged. On #545 about six of 17
must-fix items were findings already decided.

## `scripts/verifier.mjs`: `export const readVerifierReport = (root, epicId) => {`

A previously written report, or null. This is what makes `runVerifier`
idempotent across a restart: `.afk/` outlives the process, so a caller that
closes an epic twice does not pay for two reviews.

## `scripts/verifier.mjs`: `export const verifierSettingsArg = (role, config = null) => settingsArg(role, config);`

The verifier's permission profile as a `--settings` payload.

Kept as a named export for this module's tests; `settingsArg` in
scripts/roles.mjs now renders the whole profile for any role whose sandbox
names no cwd, which is every read-only role. Lane H and Lane G had each
written this same workaround locally before that rule existed.

## `scripts/verifier.mjs`: `export const verifierAgent = (role, config) => ({`

The effective agent invocation. `roleAgent` deliberately does not know about
`permissions.bypassPermissions`; applying it here keeps the implementer's and
integrator's command lines byte-identical to what Lane F shipped, which was
the whole point of that refactor.

## `scripts/verifier.mjs`: `export const verifierSpawnPlan = ({ agent, cwd, reportPath = null, backend = undefined }) => {`

The filesystem boundary this role's Codex command needs, and the scratch
directory it must be able to write.

`prompts/verifier.md` tells the agent that the report path is writable and to
write it with a heredoc; nothing enforced that under Codex, where the role
renders to `--sandbox read-only` and can write nothing at all — so every
`afk-codex` closeout lost the file channel and fell back to harvesting the
final prose, which AGENTS.md records as the failure that reads as clean.

Two parts, and the second is what makes the first safe:

  - the scratch directory holding the report is passed as `--add-dir`, the
    one narrow path beyond the workspace this role needs.
  - the sandbox is `workspace-write` ONLY when the agent got its disposable
    checkout. That checkout is the cap (see below): it is thrown away when
    the review ends and nothing in it is ever committed, so writing there is
    exactly what Claude Code already grants this role by granting its cwd.
    Without the checkout the cwd is the project this role is gating, and the
    sandbox stays `read-only` — a lost report is recoverable, a verifier that
    edits the branch it is reviewing is not.

Claude's command builder ignores `addDirs`, so this changes nothing there.

## `scripts/verifier.mjs`: `const codex = (backend ?? agent.backend ?? DEFAULT_BACKEND) === "codex";`

Same source `buildAgentCommand` reads, so the plan and the command line
cannot disagree about which CLI is being built.

## `scripts/verifier.mjs`: `export const spawnVerifier = async ({ root, agent, promptPath, streamPath, epicId, branch = null, setup = null, reportPath = null, backend = undefined, resume = null, keepCwd = false }) => {`

Spawn the verifier agent. The default `runAgent` for `runVerifier`; every test
injects its own, so no test in this repo can reach a model.

## `scripts/verifier.mjs`: `const key = verifierCwdKey(epicId);`

The agent runs in a disposable checkout, not the project (scripts/worktree.mjs
`roleCwd`). Its cwd is the one directory Claude Code grants unconditionally,
so the cwd is what decides whether this role can write the branch it gates.
Resolved BEFORE the command is built, because Codex takes the same boundary
from `--cd` and would otherwise be pointed at the project it is reviewing.

## `scripts/verifier.mjs`: `const kept = resume && branch && existsSync(roleCwd(root, key)) ? roleCwd(root, key) : null;`

`resume` is the nudge (`runVerifier`). It runs in the checkout the first
session left behind (`keepCwd`), so the session resumes where it ran and
no `worktreeSetup` is paid twice. Recreated only if that checkout is gone.

## `scripts/verifier.mjs`: `process.stderr.write(`

Said out loud, because the review still runs and the reader deserves to
know it ran with the weaker cap. Silence here would be the exact failure
docs/findings.md keeps warning about: "nothing happened" read as "it held".

## `scripts/verifier.mjs`: `const reachReportAt = ({ root, key, ref, command, setup, timeout }) => {`

One run of the project's `reachReport` command, in a throwaway checkout of
`ref`, as a parsed knip payload — or `null`.

Why a checkout rather than the project root: the answer is a set-diff over
two commits, and the base payload can only be produced by a tree that IS the
base. The runner is the only participant that can make one. The closeout
reviewer cannot: it already runs in a disposable detached worktree whose
`node_modules` is a symlink into the main checkout, readable but outside the
sandbox's writable roots — every closeout on atlas-workspace since
2026-09-09 reports its tests skipped for exactly that (`EPERM` writing
`node_modules/.vite-temp`), and `git worktree add` from in there would write
to a `.git` it may not touch either. So this is the same shape as
`keptOutsideDeclaredPaths`: computed where the tooling exists, read later by
the axis.

`setup` is the project's own `worktreeSetup`, so the checkout gets whatever a
lane gets — on atlas-workspace that is the `node_modules` symlink the command
needs to resolve `knip` at all.

## `scripts/verifier.mjs`: `return parseKnipReport(run(command, { cwd, timeout, maxBuffer: 64 * 1024 * 1024 }).stdout);`

The status is deliberately ignored: knip exits non-zero whenever it finds
an unused export, which on a red baseline is every run. `parseKnipReport`
answering null is the only failure signal this needs.

## `scripts/verifier.mjs`: `removeRoleCwd({ root, key });`

Unconditionally, including the `createRoleCwd === null` path: a setup hook
that threw leaves the worktree added, and `removeRoleCwd` never throws.

## `scripts/verifier.mjs`: `const REACH_REPORT_TIMEOUT_MS = 10 * 60 * 1000;`

Two of these run per closeout, back to back, and each is a whole static
analysis of the project. Bounded well above knip's ~1 min on atlas-workspace
and well below the closeout review it sits inside, because the failure to
avoid is the six-hour stall, not a slow tool.

## `scripts/verifier.mjs`: `export const collectReach = ({ root, branch, baseBranch = "main", dag = { tasks: [] }, config = {} }) => {`

The Reach axis's evidence for one epic — the only impure thing in this axis.

Three of the four lists in scripts/reach.mjs are computable from artifacts the
runner already holds: the branch's own log, the git note each lane left, and
the `allowedPaths` on the DAG. The fourth, `newUnusedExports`, needs two runs
of a project-specific tool at two commits, so it is opt-in: a project that
sets `reachReport` in `.afk-setup/config.yaml` to a command printing a
`knip --reporter json` payload gets `unwired` computed here, and one that does
not gets `null` — which the prompt states as an absence, and Step 1c in
prompts/verifier.md then falls back to grep for.

The base is the MERGE-BASE, not the base branch's tip. A branch cut a week
ago is being compared against what it was cut from; anything merged into the
base since is neither this epic's doing nor its business, and reading the tip
would quietly excuse an export this epic added that landed on the base too.

**Never throws**, matching `runVerifier`'s own contract: a closeout must not
die because the log could not be read. `null` is the answer when it could
not, and the prompt renders that as an absence rather than as "none found".

## `scripts/verifier.mjs`: `if (files.length === 0) continue;`

No attributed files means this lane never committed, not that it
declared scope it did not use — every glob would be "untouched", which
is noise, not a finding.

## `scripts/verifier.mjs`: `const collectUnwired = ({ root, branch, baseBranch, dag, config }) => {`

`newUnusedExports` over the project's own tool at the merge-base and at head.

`null` on every path that is not a real answer — no command declared, no
merge-base, either payload missing. Only two payloads that both parsed can
produce a list, because a missing base reads as "knip found nothing there"
and would charge this epic with every unused export the repository already
had (495 of them on atlas-workspace).

## `scripts/verifier.mjs`: `// Waiting on a COMMAND: something is running and the agent means to come back.`

---------------------------------------------------------------------------
The one nudge, for a transcript that ended waiting or ended with no report
---------------------------------------------------------------------------

On #878 and #896 the verifier's last message was "The waiter is armed. I'll
pick up the test summary when it fires." and "Still running. I'll check again
when it finishes." Nothing wakes a `-p` session once it ends its turn, so the
runner harvested a promise as the final report. prompts/verifier.md asks for
the foreground; this is the harness-side half, for when that is not followed.

## `scripts/verifier.mjs`: `const WAITING_RE = new RegExp(`

Waiting on a COMMAND: something is running and the agent means to come back.

## `scripts/verifier.mjs`: `const NOT_WAITING_RE = /\bnothing (?:is )?(?:still )?running\b|\bwaiting (?:on|for) (?:a |the )?(?:human|person|reviewer|sign-?off)|\bsign-?off\b/i;`

Waiting on a PERSON, or saying nothing is running, is a finished review.

## `scripts/verifier.mjs`: `export const VERIFIER_NUDGE_TIMEOUT_MS = 10 * 60 * 1000;`

The nudge's own bound. The first session already did the review; the nudge
only has to re-run what it was waiting on and write the report, so it gets
ten minutes — or the role's own timeout, if that is shorter.

## `scripts/verifier.mjs`: `export const verifierNudge = (reportPath, { waiting = true } = {}) =>`

The nudge text, by cause. `waiting`: the session promised to come back to a
background command. Otherwise it finished and no report arrived by either
channel (#74: its heredoc to the report path was refused, and its final
message carried no block), so it asks for the block in the final message,
the channel no shell check can refuse.

## `scripts/verifier.mjs`: `export const runVerifier = async ({`

Run the epic's closeout review and write the structured report.

Idempotent in two senses. It writes only under `.afk/verifier/<epic>/`, so
calling it twice cannot corrupt anything; and with `reuse: true` it returns
the report already on disk without spawning an agent, so an epic-close that
happens twice across a restart costs one review.

`reuse` is keyed on the reviewed COMMIT, not on the file existing. Epic #23
closed three times: the first two failed and reviewed an empty branch, the
third built both tasks and merged them — and reused the first review, so "the
epic delivered nothing" was posted onto a pull request that had delivered
everything. A cached artifact is valid for the tree it described and for no
other; existence is not that test.

**Never throws.** A caller closing an epic must not die because a review did;
the failure arrives as `status` and `problems`, exactly as `parseVerifierOutput`
describes. That is the same contract scripts/pr.mjs holds for the draft PR,
and the opposite of `fetchEpic`, which aborts because the DAG is an input.

@param {object} args
@param {string} args.root project root
@param {object} args.config .afk-setup/config.yaml
@param {{tasks: object[], epic?: object, branch?: string}} args.dag in-memory DAG
@param {string|null} args.epicBody epic issue body, when the caller has it
@param {string} args.baseBranch the fixed point to review against
@param {string[]} args.outstanding what the epic still owed when this ran
@param {boolean} args.reuse return an existing report instead of re-reviewing
@param {Function} args.runAgent injected spawn seam
@returns {Promise<object>} the report

## `scripts/verifier.mjs`: `const gateIds = new Set(gateChecklist(dag).map((entry) => entry.id));`

One rule: the commit then must equal the commit now. Two consequences
worth naming, because both are deliberate —
  - a report written before `head` existed has null, a live checkout has
    a sha, so it does not match and is re-reviewed. Re-reviewing costs a
    session; trusting a stale review costs a wrong verdict on the thing a
    human is about to merge.
  - outside a git repository both sides are null, which matches. Nothing
    can have moved, so there is nothing to invalidate.
`reused` tells the caller no agent ran this time (the supervisor's cache
says the same), so nothing it recorded is announced again.
(#78) A report that still scores a `gate: after` task's criteria predates
that rule, and reusing it would bring back the criteria-unmet it fixed.

## `scripts/verifier.mjs`: `const reach = collectReach({ root, branch: featureBranch, baseBranch, dag, config });`

Held, not inlined into the prompt call: the same evidence goes to the model
as prose AND to `parseVerifierOutput` as the computed `unwired` list, and
collecting it twice would run the project's tool four times.

## `scripts/verifier.mjs`: `const derivedScratch = !scratchReportPath;`

A caller-supplied path is the caller's to clean up; only the one this
module derived is removed with its directory below.

## `scripts/verifier.mjs`: `const priorFindings = renderPriorFindings({ previous: readVerifierReport(root, epic.id), ledger: readFates(root, epic.id) });`

Read before this review overwrites the report it replaces.

## `scripts/verifier.mjs`: `rmSync(streamPath, { force: true });`

A stale transcript from a previous run would be read as this run's, and the
auth check below reads it. Remove it before the agent starts, not after.

## `scripts/verifier.mjs`: `rmSync(reportPath, { force: true });`

Same rule for the scratch report, and it matters more: a leftover file is a
whole previous verdict, and preferring the file over the prose would make
this run report the last run's review.

## `scripts/verifier.mjs`: `if (derivedScratch) chmodSync(dirname(reportPath), 0o700);`

The report becomes the verdict, so nobody else on the host gets to write it.

## `scripts/verifier.mjs`: `keepCwd: true,`

Kept for the nudge, if one is needed, and removed below if not.

## `scripts/verifier.mjs`: `reportPath,`

The path prompts/verifier.md tells the agent to write. Under Codex it
is only writable because the spawn grants it.

## `scripts/verifier.mjs`: `let nudge = null;`

One nudge, never two: a session that answers a nudge with another wait is
harvested as it stands. It resumes the SAME session, so the agent keeps
everything it already read; a stream with no session id to resume (Codex)
is harvested as it stands too, and the report says so. Fails open either
way — a review is never lost for want of a nudge.

## `scripts/verifier.mjs`: `const alreadyReported = (counts = looksLikeReview) => {`

A report already in hand, by either channel, is never nudged: the wait is
then chatter after the answer, and a nudge would buy a second session.

## `scripts/verifier.mjs`: `return [lastJsonBlock(scratch) ?? wholeJsonObject(scratch), lastJsonBlock(reportText(raw))].some(counts);`

A REVIEW, not any fenced JSON: a quoted verification.json parses too.

## `scripts/verifier.mjs`: `const waiting = endsWaiting(raw);`

A clean exit with no review in hand is nudged whether it ended waiting or
just stopped (#74): a nudge costs one turn, a lost report a wrong verdict.
A session that just stopped is nudged only when it left no report-SHAPED
block at all: an empty but well-formed report (no criteria, no findings,
no summary) is a clean review, and nudging it would buy a second session
over a good file. One that ended waiting keeps the stricter test it had.

## `scripts/verifier.mjs`: `if (waiting) nudge = { sent: false, waiting, reason: "no session id in the transcript to resume" };`

Recorded only for a wait, as before #74: a stream with no session id
(Codex) can never be resumed, so a stop without one is not a nudge
that failed, and the missing block is already a problem of its own.

## `scripts/verifier.mjs`: `const problem = timedOut`

A nudge that died adds nothing and must not take the first session's
review down with it: an auth death in its stream would otherwise turn
the whole report `auth_failed`. Its transcript stays on disk.

## `scripts/verifier.mjs`: `if (cwdHeld && runAgent === spawnVerifier && featureBranch) removeRoleCwd({ root, key: verifierCwdKey(epic.id) });`

The default spawn keeps its checkout for a nudge that did not happen.

## `scripts/verifier.mjs`: `let fileText = "";`

Copied back under `.afk/` before the scratch copy goes, so the artifact a
human reads is the one the agent actually handed over.

## `scripts/verifier.mjs`: `root,`

The project, for resolving a `.afk-runs/**.json` the review cited as
evidence. Not written into the report — only read while parsing.

## `scripts/verifier.mjs`: `reportPath,`

Present only here, never in the pure parse tests: it is what makes the
channel line say a path rather than "a file, somewhere".

## `scripts/verifier.mjs`: `unwired: reach?.unwired ?? null,`

The Reach axis's one computed list, when the project declared the
command that produces it. `null` leaves the model's grep in place.

## `scripts/verifier.mjs`: `seams: reach?.seams ?? null,`

Used only when no block arrived; see the `unparseable` branch.

## `scripts/verifier.mjs`: `report.modelCheck = modelCheck(raw);`

Which model(s) answered this review; scripts/model-check.mjs.

## `scripts/verifier.mjs`: `` const usage = `Usage: ``

---------------------------------------------------------------------------
CLI — `afk verify <issue>`
---------------------------------------------------------------------------

A hand-runnable surface, because there is no epic-close event to hang off yet.
It re-fetches the epic exactly the way `afk validate` does, so it needs no
local copy of the spec and inherits refuse-on-nonsense for free.

## `scripts/verifier.mjs`: `export const REPORT_LINE_BUDGET = 60;`

A closeout review is hundreds of lines, and printing it whole floods the
session that called `afk verify` for one verdict. The head carries the
verdict, so keep the head and say what was cut — naming the flag, because a
truncation the reader cannot undo is just a shorter report. `--json` is
exempt: that path is parsed, not read.

## `scripts/verifier.mjs`: `return report.status === "ok" ? 0 : 1;`

Exit code reports whether a REVIEW was obtained, never whether the epic is
good. `must-fix` exits 0: the review succeeded, and turning a finding into a
non-zero exit would be this module deciding an outcome it does not own.

## `scripts/verifier.mjs`: `if (isMainModule(import.meta.url)) {`

Not a top-level await: scripts/epic.mjs documents at length why one deadlocks
a dynamic import in this repo, and this file dynamically imports epic.mjs.
