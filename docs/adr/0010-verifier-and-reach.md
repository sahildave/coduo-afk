# 0010: The verifier and the Reach axis

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/reach.mjs`: `import { globToRegExp } from "./lib.mjs";`

scripts/reach.mjs — the Reach axis, as four lists a script produces.

The verifier's other two axes are both diff-vs-document: Standards reads the
diff against the project's coding standards, Spec reads the diff against the
ticket. Three real failure classes walked past both, because each needs a
comparison neither axis makes:

  diff-vs-codebase   atlas-workspace #563. The criteria named three files,
                     the diff covered three files, Spec passed. The version
                     guard actually needed five. Nothing compared the
                     mechanism the diff introduced against every other site
                     that mechanism has to cover.
  call-graph         #365. The spec said add a toggle; a toggle existed, was
                     persisted and was unit-tested, and its resolver had zero
                     non-test callers. A control wired to nothing satisfies a
                     diff-vs-document review exactly.
  lane-vs-lane       #642. Every lane matched its own spec. Three lanes wrote
                     outside their declared paths and two shared files, and
                     no axis reads two lanes at once.

Each is a list, and each list is cheap. So the model is not asked to discover
them: this module computes them and the reviewer reads them. Every function
here is pure — text or objects in, arrays out, no IO and no network, in the
same style as scripts/epic.mjs. The caller supplies the `git log` output, the
verification records and the knip payloads.

### `scripts/reach.mjs`: `const TASK_SUBJECT = /^(?:Merge )?task (\d+)(?::|$)/;`

The two commit subjects the runner writes, and the only two files are
attributed through. `scripts/worker.mjs` commits a lane as
`task <id>: <title>`; `scripts/integrate.mjs` merges it as
`Merge task <id>: <title>` (the title is omitted when the task has none).

### `scripts/reach.mjs`: `const endsFileBlock = (line, next) =>`

Is this line the next commit's subject rather than another file path?

`git log --format=%s --name-only` writes `subject`, a blank line, then the
file list — and then the NEXT subject with no separator at all. A commit with
no file list (a merge) is a bare subject line. So the end of a file block is
genuinely ambiguous in that output, and this is where the ambiguity is
resolved, with two rules and a named fail direction:

  1. a line whose successor is blank is a subject, because only a subject is
     ever followed by the blank that introduces a file list;
  2. a line that reads as a merge subject is a subject. Merges are the only
     commits `--name-only` prints no files for, so they are the only case
     rule 1 cannot see.

Fail direction: a subject this misses is absorbed as a file path, which can
only invent a seam if two DIFFERENT tasks absorb the byte-identical subject.
The opposite error — reading a real path as a subject — would drop files out
of attribution and hide a seam, which is the failure this axis exists to
catch. So the rules stay narrow.

### `scripts/reach.mjs`: `export const filesByTask = (logText) => {`

Every file each task wrote on this branch, as `taskId → files`.

The one place the log is attributed. `seamFiles` reads it, and so does the
caller that needs a lane's REAL surface to compare against its declared one
— two attribution mechanisms over one log is two answers to "which lane
wrote this".

@param {string} logText output of
  `git log --format=%s --name-only <base>..<head>`
@returns {Map<string, string[]>} task id → files, both in first-seen order
  (a Map, not an object: numeric-looking object keys reorder themselves, and
  the order the log attributed the lanes in is the order the seam list shows)

### `scripts/reach.mjs`: `const lines = String(logText ?? "").replace(TRAILING_NEWLINES, "").split("\n");`

The trailing newline goes first, and it is not cosmetic: it would make the
last file of the last commit a line "followed by a blank", which is rule 1
in `endsFileBlock` — so the final file of every real transcript was read as
the next commit's subject and dropped. Caught by the #625 fixture, whose
last line is `scripts/release/updater-asset-name.test.mjs`.

### `scripts/reach.mjs`: `if (lines[i] !== "") continue;`

No blank after the subject means this commit listed no files at all.

### `scripts/reach.mjs`: `export const seamFiles = (logText) => {`

Files written by two or more distinct tasks on one branch — the lane-vs-lane
list (#642).

@param {string} logText the same `git log` output `filesByTask` reads
@returns {{file: string, tasks: string[]}[]} one entry per shared file, task
  ids in the order the log first attributed them

### `scripts/reach.mjs`: `export const undeclaredWrites = (verifications) =>`

The lanes that kept an edit outside their declared paths.

`keptOutsideDeclaredPaths` is written by `scripts/worker.mjs` and read by
`scripts/supervisor.mjs`, and lives as a git note on the task commit
(`refs/notes/afk-verification/<id>`) until the task branch is deleted, and in
`state.tasks[id].taskVerification` after that. Until #3 the worker compared
against `**`, so it was always empty and #642 shipped three out-of-scope lanes
with every gate green. Now `[]` means checked and inside, and `null` means the
ticket declares no paths (`scopeUnchecked`).

@param {Record<string, object>} verifications taskId → verification record
@returns {{taskId: string, paths: string[]}[]}

### `scripts/reach.mjs`: `const unclaimedNewFiles = (dag, verifications) => {`

A new file no ticket allows is the one no later task can carry an edge to (#3).
A ticket with no Allowed paths claims nothing here: read as `**`, one such ticket
would hide every unowned file in the epic.

### `scripts/reach.mjs`: `const LISTED_PATHS_MAX = 25;`

The closeout is posted as one GitHub comment, which GitHub refuses above 65,536
characters. A lane that commits a generated folder must not cost the epic its
whole closeout. The full list stays in `verification.json`. The closeout reviewer's
prompt (`renderReachBlock`) uses the same cap, so it cannot fill that agent's context.

### `scripts/reach.mjs`: `export const untouchedAllowed = (allowedPaths, changedFiles) =>`

Declared globs no changed file matches — scope a lane claimed and never used.

Advisory on its own: a ticket that claims a file it turns out not to need has
done nothing wrong. It earns its place beside the seam list because the two
together say where a lane's real surface differs from its declared one, which
is the question #642's closeout could not answer from any artifact.

Uses the runner's own `globToRegExp` (scripts/lib.mjs), the same matcher the
worker's scope check runs, so "in scope" means one thing in this repo.

@param {string[]} allowedPaths the task's declared globs
@param {string[]} changedFiles every file the task actually changed
@returns {string[]} the globs nothing matched

### `scripts/reach.mjs`: `export const newUnusedExports = (baseReport, headReport) => {`

Unused exports present at head and absent at base — the call-graph list
(#365), as a ratchet.

A ratchet because the baseline is red: atlas-workspace reports 58 unused
exports on `main` before any epic runs, so an absolute count says nothing and
a gate on it would never be green. What an epic is answerable for is what it
ADDED — an export this branch introduced that nothing calls is the shape of a
control wired to nothing, which is exactly #365.

Both payloads are `knip --reporter json`:
`{ issues: [{ file, exports: [{name, line, col}], types: [...] }] }`.

@returns {{file: string, symbol: string}[]} sorted, new-in-head only

### `scripts/reach.mjs`: `export const parseKnipReport = (text) => {`

A `knip --reporter json` payload out of a command's raw stdout, or `null`.

Two facts about that stdout, both measured rather than assumed:

  - it is not JSON from byte zero. knip loads the project's configs
    in-process and anything they log lands ahead of the report —
    atlas-workspace prints six `[stripe-catalog]` lines, which is the only
    thing `scripts/fixtures/README.md` records removing from the two
    committed payloads. So the report starts at the first `{`.
  - the command's EXIT CODE says nothing. knip exits non-zero whenever it
    finds an unused export, which on a red baseline is always. The caller
    reads this function's answer, never the status.

`null`, not `{}`, when there is no report: an empty payload would read as
"knip found nothing", which turns every pre-existing unused export on the
branch into a new finding. Absence has to stay distinguishable from zero.

Copied from atlas-workspace' `scripts/knip-ratchet.mjs` `parseKnipReport`,
which is the working reference; the delta is that this answers `null` where
that throws, because `collectReach` must never take a closeout down with it.

### `scripts/reach.test.mjs`: `import test from "node:test";`

scripts/reach.test.mjs — the four Reach lists, against real artifacts.

Every case below is built from output a real tool produced against a real
repository, for the reason scripts/fixtures/README.md gives: an invented
fixture agrees with whoever invented it. The two `git log` transcripts and
the two `knip` payloads under `scripts/fixtures/atlas-workspace/` were
captured byte-for-byte on 2026-09-19 from `owner/atlas-workspace`.

The one exception is the positive case for `undeclaredWrites`, and it is
flagged where it appears: no AFK run has ever recorded a non-empty
`keptOutsideDeclaredPaths`, which is itself the finding this list exists for.

### `scripts/reach.test.mjs`: `assert.deepEqual(seamFiles(fixture("epic-625", "git-log-name-only.txt")), []);`

Epic #625: task 626 owns `scripts/release/**`, task 627 owns the docs and
`scripts/prepare-release.js`. Disjoint, and the axis must say so.

### `scripts/reach.test.mjs`: `const attributed = seamFiles(`

`fix(654): close the epic's three pending closeout items` is the first
commit in the #654 transcript and touches `locales/en.json`, which no lane
wrote. A parser that let a file block leak across its subject would put it
under whichever task came next.

### `scripts/reach.test.mjs`: `assert.deepEqual(`

Positive half, so this case cannot pass over a function that returns
nothing: the appended second write by 657 makes a real seam of a file that
661 wrote, and it has to appear.

### `scripts/reach.test.mjs`: `const log = [`

The hard line in the real transcript: `Merge task 626: …` sits directly
under the last file of task 627's block, with no blank line between them,
because `--name-only` prints no file list for a merge.

### `scripts/reach.test.mjs`: `const byTask = filesByTask(fixture("epic-625", "git-log-name-only.txt"));`

The whole branch, attributed. Task 626 owns the release scripts, 627 the
docs and the workflow — and `docs/progress.md`, written by three `afk:
update task status` commits, belongs to neither.

### `scripts/reach.test.mjs`: `const verification = JSON.parse(`

The committed gitproj-demo artifact, unedited: `keptOutsideDeclaredPaths`
is `[]`, recorded before #3, when the worker checked against `**`.

### `scripts/reach.test.mjs`: `const verifications = {`

CONSTRUCTED, and deliberately so: across every run artifact on this machine
— 69 `verification.json` files and the live git notes on atlas-workspace —
not one records a non-empty `keptOutsideDeclaredPaths`. The field's shape is
taken from scripts/worker.mjs:600, where it is `changed.filter(...)`, a
plain array of repository-relative paths; the paths below are real files
from epic #654's own transcript.

### `scripts/reach.test.mjs`: `assert.deepEqual(untouchedAllowed(["src/*.ts"], ["src/features/a.ts"]), ["src/*.ts"]);`

`*` does not cross a separator and `**` does — the property scripts/lib.mjs
`globToRegExp` exists to hold. A second matcher here would let the verifier
and the worker disagree about what "in scope" means.

### `scripts/reach.test.mjs`: `assert.deepEqual(`

Both payloads are `knip --reporter json --include exports,types`, run on
2026-09-19: base at `2ac213f2` (the commit #654 was cut from) and head at
`7c3d048b` (the branch tip). 495 unused exports at base, 496 at head — the
ratchet is the whole point, an absolute count says nothing.

`FieldKindIcon` is real and is exactly the #365 shape: `grep -rn
FieldKindIcon src/` on that tree returns its own `export function` line and
nothing else.

### `scripts/reach.test.mjs`: `assert.deepEqual(newUnusedExports(base, base), []);`

Head equal to base: 495 pre-existing unused exports, none of them this
epic's business. A gate on the absolute number would be red forever.

### `scripts/reach.test.mjs`: `assert.deepEqual(newUnusedExports(base, { issues: [] }), []);`

And a branch that DELETED unused exports reports nothing either — this list
only ever names what head added.

### `scripts/reach.test.mjs`: `const base = { issues: [] };`

knip splits the two into `exports` and `types`; both are an export nothing
imports, and the real payload carries 24 of the second kind.

### `scripts/reach.test.mjs`: `const noisy = '[stripe-catalog] No Stripe credentials\n${fixture("epic-654", "knip-head.json")}';`

Not hypothetical. knip loads this repo's configs in-process and `landing`'s
Stripe catalogue logs while it does, so the `--reporter json` stream starts
with six of these lines — scripts/fixtures/README.md records them as the
only thing removed from the two committed payloads. `JSON.parse` on the raw
stdout throws, which would silently cost the runner the whole list.

### `scripts/reach.test.mjs`: `assert.equal(parseKnipReport("Error: Cannot find module 'knip'"), null);`

The caller is `collectReach`, whose contract is that a closeout must not die
because a list could not be computed. A command that printed a stack trace,
or nothing at all, is an ABSENT list — never an exception, and never `{}`,
which would read as "knip found nothing" and turn every pre-existing unused
export on the branch into a new finding.

### `scripts/verifier.mjs`: `import { chmodSync, existsSync, readFileSync, rmSync } from "node:fs";`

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

### `scripts/verifier.mjs`: `const AXES = ["standards", "spec", "reach"];`

Standards and Spec are both diff-vs-document. Reach is the third comparison
neither makes — the diff against the rest of the codebase, against the call
graph, and against the OTHER lanes. scripts/reach.mjs carries the three
failures that bought it (#563, #365, #642). Appended rather than inserted:
`pickEnum`'s fallback below is `"spec"` by name, so order is only about how
the markdown renders.

### `scripts/verifier.mjs`: `` export const VERIFIER_JSON_SCHEMA = `{ ``

The JSON contract, as the agent is shown it. Kept as a string rather than a
JSON Schema object because it is prompt text, and because a validator is not
what makes this safe — `normalizeReport` below discards anything off-schema
whatever the model emits.

### `scripts/verifier.mjs`: `const HEADING_RE = /^(#{1,4})\s+(.+?)\s*$/;`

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

### `scripts/verifier.mjs`: `export const criteriaLinesIn = (body) => {`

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

### `scripts/verifier.mjs`: `if (!INDENTED.test(line)) bulletAcceptsContinuation = false;`

Indented, so it is inside the bullet's block per Markdown's own rule.
A flush-left paragraph is a preamble: still ignored as before, and it
ENDS the fold too, so a later indented line cannot be glued onto the
bullet above a paragraph the parser just said it was ignoring.

### `scripts/verifier.mjs`: `export const extractAcceptanceCriteria = (dag = {}, epicBody = null) => {`

Every acceptance criterion this epic can be checked against, with a stable id.
A `gate: after` task's criteria are not among them: see `gateChecklist`.

The id is `<taskId>.<n>` (`epic.<n>` for the epic body). Stable ids are what
let the model answer per criterion without echoing the text back, and what let
`normalizeReport` reject a verdict for a criterion nobody asked about.

@param {{tasks?: object[], epic?: object}} dag the in-memory DAG
@param {string|null} epicBody the epic issue body, if the caller has it
@returns {{id: string, taskId: string, source: string, text: string}[]}

### `scripts/verifier.mjs`: `export const gateChecklist = (dag = {}) =>`

A `gate: after` task's criteria: the human's checklist at the gate (#78).

Kept out of `extractAcceptanceCriteria`, so out of the review's counts, its
recommendation and the fixer's queue. They describe what a person does, which
a review can only call unknown or unmet, so judging them made every gated
epic's review `criteria-unmet`. No guard is lost: no agent builds a gate, and
the gate holds the epic until a person accepts it against this list.

@param {{tasks?: object[]}} dag the in-memory DAG; a task may carry `gateAfter` or a spec's `gate`
@returns {{id: string, taskId: string, source: string, text: string}[]}

### `scripts/verifier.mjs`: `` const FENCE_RE = /```[^\n]*\n([\s\S]*?)\n?```/g; ``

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

### `scripts/verifier.mjs`: `export const lastJsonBlock = (text, accepts = () => true) => {`

The last fenced block in the text that parses as a JSON object.

Last, not first, because the prose half of the review legitimately quotes
JSON — a finding about a config file, a schema excerpt — and the contract the
prompt states is that the report block comes last. Parsing is attempted on
every fenced block from the end backwards, so an unlabelled fence or a stray
trailing snippet degrades to "try the next one up" rather than to a failure.

@returns {object|null}

### `scripts/verifier.mjs`: `}`

Not this one. A block that does not parse is not an error; it is prose.

### `scripts/verifier.mjs`: `const looksLikeReview = (block) =>`

A block that is a review: it carries a summary, findings or criteria. The
same line `parseVerifierOutput` draws when it calls a block "empty of both a
summary and findings".

### `scripts/verifier.mjs`: `const reportShaped = (block) =>`

A block in the report's shape, even an empty one (#74): the keys a report
carries, whatever their contents. Looser than `looksLikeReview`, which wants
content, because a clean review of an epic with no criteria has none.

### `scripts/verifier.mjs`: `const lastReportBlock = (text) => lastJsonBlock(text, reportShaped) ?? lastJsonBlock(text);`

The report in the agent's messages: the last block in the report's shape, so a
later message with an unrelated JSON object, even `{}`, does not replace it.
With no such block the last object of any shape is used, as before. The parser
and the nudge check both read through here, so they agree on what was reported.

### `scripts/verifier.mjs`: `const wholeJsonObject = (text) => {`

A dedicated report file may be the JSON object itself, with no Markdown.

### `scripts/verifier.mjs`: `const RUN_VERB = "(?:re-?)?(?:run|runs|ran|running|execute[sd]?|executing|invoke[sd]?|invoking)";`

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

### `scripts/verifier.mjs`: `const RUN_VERB = "(?:re-?)?(?:run|runs|ran|running|execute[sd]?|executing|invoke[sd]?|invoking)";`

`build` and `test` are ordinary English verbs, and a review OF this repo is
full of them — "cannot build the report", "one test is skipped". So those two
gates only count when the word reads as a COMMAND: backticked, or next to a
run/execute/invoke verb. `gh`, `lint`, `ast-grep` and `tsc` are already names
nobody writes by accident.

### `scripts/verifier.mjs`: `export const detectSkippedGates = (text) => {`

Gates the prose says did not run, as `{tool, reason}`.

Fenced blocks are stripped first: the report block legitimately contains the
word "tests" and a finding may quote a failing command, and neither is the
agent telling us a gate was skipped.

@returns {{tool: string, reason: string|null}[]}

### `scripts/verifier.mjs`: `export const RECOVERED_FINDINGS_CAP = 25;`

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

### `scripts/verifier.mjs`: `const VERDICT_LEAD_RE = /^[*_\s]*(?:(?:met|partial|unmet|unknown)\b|\d+\.\d+\b)/i;`

A criteria walk, not a defect: a line opening with a verdict word or with a
criterion id ("818.3 — ..."), and everything under a criteria heading.

### `scripts/verifier.mjs`: `const BOLD_PARAGRAPH_RE = /^\*\*(→\s*)?([^*]+?)\*\*\s*(.*)$/;`

A paragraph that opens with a bold title: `**→ Title.** detail` or
`**Title.** detail`. The full stop (or the arrow) is what tells it from a
bold pseudo-heading (`**Spec**`).

### `scripts/verifier.mjs`: `const lead = LEAD_SEVERITY_RE.exec(body);`

"Blocker — the webhook…", "**Major**: the token…": the lead is the
severity, not the title.

### `scripts/verifier.mjs`: `export const recoverFindingsFromProse = (text) => {`

Findings out of one message of a review that emitted no block, deduplicated
and uncapped (the caller walks the messages and caps).

The axis is the nearest heading that names one, and a sub-heading that names
none inherits its parent's (`## Standards` → `### Hard violations` is still
standards). A bold line on its own (`**Spec**`) is a heading below every `#`.

@returns {object[]} findings in the normalized shape, each `recovered: "prose"`

### `scripts/verifier.mjs`: `const pseudo = heading ? null : PSEUDO_HEADING_RE.exec(line);`

`**Summary.**` alone is a bold paragraph, not a heading: the full stop.

### `scripts/verifier.mjs`: `criteria: (CRITERIA_SECTION_RE.test(name) || Boolean(parent?.criteria))`

"## Criteria gaps" or "### Spec — unmet criteria" is a findings list.

### `scripts/verifier.mjs`: `if (!previousWasRow) tableIsFindings = cells.some((cell) => FINDINGS_HEADING_RE.test(cell));`

The first row of a table is its header; a header that names findings
makes the table a findings table under any heading (#865's spec
deviations were one, under `**Spec**`).

### `scripts/verifier.mjs`: `export const recoverUnwiredFromProse = (text) => {`

Unwired exports named in prose: a line that says a backticked symbol has no
caller. Same fail direction as `recoverFindingsFromProse`, and only used when
the runner computed no `unwired` list of its own.

### `scripts/verifier.mjs`: `const pickString = (value, fallback = null) =>`

The model's own declaration of un-run gates, from `skipped` or `gates`.

A `gates` list describes every gate, so an entry that says it RAN is dropped;
a `skipped` list is already only the un-run ones. An entry with no nameable
tool is dropped, because a reason with nothing attached to it is not a caveat
anyone can act on.

### `scripts/verifier.mjs`: `const declaresSkipped = (value) =>`

Did the block ANSWER the question, as opposed to leaving the key out?

`"skipped": []` is the declaration that matters most — every gate ran — and it
is indistinguishable from "absent" once the array is normalised, so presence
is read off the block itself rather than off the length of the result.

### `scripts/verifier.mjs`: `export const normalizeReport = (value, criteria = []) => {`

Coerce whatever the model emitted into the schema, dropping the rest.

Every criterion the runner asked about appears in the output exactly once,
whether or not the model answered it — an unanswered criterion is `unknown`,
which is what the report should say, rather than silently shrinking the list.
A verdict for a criterion id nobody asked about is dropped, because it is
either a hallucination or a stale id, and neither is evidence.

### `scripts/verifier.mjs`: `howToShowItFails: pickString(entry.howToShowItFails),`

Null on a report written before the field existed, and on a minor
finding, where it was never asked for. `verifierDecision` notes a
blocker or major that arrived without one.

### `scripts/verifier.mjs`: `seams: (Array.isArray(value?.seams) ? value.seams : [])`

`read` defaults to FALSE on anything the model left out or sent as
something other than `true`. A seam the report cannot positively say was
opened is a seam nobody read, and this fails that way on purpose: the
whole of #642 is that an unreviewed join reads as reviewed.

### `scripts/verifier.mjs`: `const RUNNER_ARTIFACT = /(?:\.afk-runs|\bruns)\/[\w.-]+\/[\w./-]*\.json\b/;`

A path under `.afk-runs/` (or the pre-rename `runs/`) ending in `.json` — a
runner artifact, not a source file. Both are matched so closeout evidence
committed before the rename still resolves.

### `scripts/verifier.mjs`: `export const artifactCommitAt = (root, relativePath) => {`

The commit a runner artifact describes, or null when it cannot say.

`resultingHead` first: an integration artifact records both the commit it
started from and the one it produced, and the second is what its checks
actually ran against.

### `scripts/verifier.mjs`: `export const changedPathsBetween = (root, from, to) => {`

The paths that changed between two commits, or null when git cannot say.

Null, never `[]`, on an unknown commit or a missing repo: an empty diff and
an unanswerable one mean opposite things to the caller below, and collapsing
them would read "I could not check" as "nothing changed".

### `scripts/verifier.mjs`: `const result = run(`

`--` because both arguments are SHAs read out of a JSON artifact: without
it a value that happens to name a path is resolved as one, git exits 0 with
an empty diff, and "I could not check" reads as "nothing changed".

`--no-renames` because rename detection reports only the DESTINATION, so a
source file moved into `runs/` or `.afk/` would be the whole diff and the
caveat would be suppressed on a commit that removed a source file. The
caller only ever asks "did a path outside the runner's own change", and for
that question both ends of a rename have to be named.

### `scripts/verifier.mjs`: `export const markStaleEvidence = (criteria, { head, artifactCommit, changedPaths }) =>`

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

### `scripts/verifier.mjs`: `export const verifierReportCounts = (report) => {`

Counts, recomputed from the arrays by this runner.

Never read off the model's own summary. The whole point of the structure is
that the numbers the decision rests on are the runner's arithmetic over the
model's observations, not the model's arithmetic over its own.

### `scripts/verifier.mjs`: `criteriaUnverified: (report?.criteria ?? []).filter((entry) => entry.unverified).length,`

Ticks that rest on a runner artifact from another commit. Counted beside
`criteria.met` rather than subtracted from it: the reviewer did judge
them met, and this says what that judgement rests on.

### `scripts/verifier.mjs`: `seams: (report?.seams ?? []).length,`

The Reach arithmetic, recomputed here for the same reason as every number
above it: `verifierDecision` blocks on these two, so a model-supplied
total would be a model deciding its own verdict.

### `scripts/verifier.mjs`: `export const findingsOnlyInProse = (text, report) => {`

(coduo-afk#109) What the review says in prose and leaves out of its JSON. A
prose line restates a reported finding when at least half of its longer words
are in that finding and, if it names a file, the finding names the same file.
The same rule broken in a second file is therefore a second finding.

It is a word match and it errs toward listing: a section label or a "no
violation" line can appear. A person dismisses that in a second, and nobody can
dismiss a finding they never saw. For the same reason the lines are listed and
counted only. They never become structured findings and never reach the fixer.

### `scripts/verifier.mjs`: `export const parseVerifierOutput = ({`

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

### `scripts/verifier.mjs`: `file = "",`

What the agent wrote to the scratch path the runner handed it, when it
wrote anything. The messages (`text`) are the normal channel (#90). A file is
optional, and is read first when it holds a JSON object.

### `scripts/verifier.mjs`: `problems.push(`

The same sentence scripts/auto.mjs prints when a builder dies this way.
One policy for auth death, not two: report it, name the fix, and let the
caller halt. This module halts nothing because it owns no loop.

### `scripts/verifier.mjs`: `const fileBlock = lastJsonBlock(file) ?? wholeJsonObject(file);`

The messages are the normal channel (#90): the built-in prompt asks for no
file, because the shell check refuses a heredoc that holds JSON. A file at the
scratch path is still read first when one is there, for a project prompt that
asks for one. A stale timer that wakes the agent after it answers does not
lose the report: every message is read and the last report-shaped block wins,
so only a later block in the report's own shape could displace it.
The scratch file is a dedicated machine channel, so a whole-file JSON
object is unambiguous. The transcript stays fenced-only because its prose
may quote arbitrary JSON that is not the final report.

### `scripts/verifier.mjs`: `const reportChannel = meta.reportPath ? (fileBlock ? "file" : "transcript") : null;`

Which channel the report came from is recorded either way, but only a file
that is present and unusable is a `problem` (#90). A missing file is the normal
path: `file` is null then, and "" for a file that is empty or cannot be read.
`problems` renders as ⚠️ in the markdown and is
copied wholesale into `verifierDecision`'s `blocking` on any non-ok run, so
filing the healthy path there put a warning on every clean review and a
spurious blocker on every failed one.

### `scripts/verifier.mjs`: `if (meta.root) {`

After normalizing, because it reads the verdicts the runner settled on
rather than whatever the model emitted. `meta.root` is absent in the pure
parse tests, where there is no checkout to resolve an artifact against.

### `scripts/verifier.mjs`: `if (Array.isArray(meta.unwired)) {`

Computed beats reported, and this one is not symmetrical with `skipped`
below: a declared empty `unwired` does NOT win. The model is asked for this
list by grep only as the fallback for a project that declares no
`reachReport`; where the runner set-diffed two knip payloads, that is the
answer, and `[]` — the easy answer, and the one #365 got away with — must
not be able to erase it. Same authority split as `verifierReportCounts`.

### `scripts/verifier.mjs`: `if (status === "unparseable") {`

No block, so nothing structured to keep but what the prose says. Only on
`unparseable`: an `agent_failed` or `auth_failed` transcript is a dying
session, not a finished review. A computed `unwired` still wins, as above.

### `scripts/verifier.mjs`: `const messages = reportMessages(String(raw ?? ""));`

The last message that yields findings, walking back from the end: see
`recoverFindingsFromProse`. A raw that is not a stream (the pure tests)
has no messages, and then the whole text is the one message.

### `scripts/verifier.mjs`: `if (Array.isArray(meta.seams)) {`

#142 names seams beside unwired: the files two or more lanes both wrote
are the runner's own evidence, and with no block nobody said they read
them — so they are unread, which is what `read: false` means (#642).

### `scripts/verifier.mjs`: `if (!declaresSkipped(block)) normalized.skipped = detectSkippedGates(text);`

Declared beats detected, INCLUDING a declared empty list. An agent that
answered the question is not second-guessed, and the fallback never doubles
a caveat it already made; it runs only when the key is absent entirely.

### `scripts/verifier.mjs`: `head: head ?? null,`

The commit this review actually looked at. `runVerifier`'s `reuse` path
compares it to the branch's current HEAD, because a review is valid for
the tree it read and for no other.

### `scripts/verifier.mjs`: `reportChannel,`

"file" — the agent wrote the scratch path the runner handed it;
"transcript" — the agent's messages, the normal path;
null — no scratch path was in play (the pure parse tests).

### `scripts/verifier.mjs`: `outstanding: meta.outstanding ?? [],`

What the epic still owed when this review ran. Empty on a complete epic;
populated when the review happened because the epic STOPPED — failed,
never-ran or parked on a human's acceptance. A review of a partial branch
is still worth having, but it must say so on its face.

### `scripts/verifier.mjs`: `export const verifierDecision = (report) => {`

---------------------------------------------------------------------------
Report → decision. In code. This is the whole authority split.
---------------------------------------------------------------------------

### `scripts/verifier.mjs`: `export const verifierDecision = (report) => {`

What the runner should do about a report — as a RECOMMENDATION, not a state.

This function deliberately returns no lifecycle, no `passed`, and no boolean
called `complete`. It returns one of four words plus the reasons behind it,
and the caller — today a human reading `afk verify`, later whatever Lane L
builds for epic close — decides what that word is worth. Making this return a
transition is exactly the design docs/epic-schema.md rejects, so the type is
the guard rail.

  inconclusive     no usable report, or `/code-review` is listed in `skipped`:
                   the review did not run
  must-fix         blockers, or an explicit must-fix list
  criteria-unmet   the review is clean but stated criteria are not met
  clean            `/code-review` ran; no blockers, no must-fix, no unmet criterion

A skipped `/code-review` ranks below `must-fix` and `criteria-unmet`: a problem
found by hand is still a problem.

`clean` never means "close the epic". `unknown` criteria are surfaced in
`notes` rather than folded into the recommendation, because "nobody checked"
is a fact for the human and not a verdict this function is entitled to take a
side on.

The word above is `judgement`. `recommendation` is the same word, except when a
usable report lists a skipped gate: then it is `unverified`, because two of the three
wave-29's "disputed" lines were the review reporting its own blindness. Code that
branches reads `judgement` (`judgementOf` for a state record, which may predate
the field); text for a person goes through `recommendationWords`. A caller that
branched on `recommendation` would drop a must-fix the moment lint could not run.
An unusable report stays `inconclusive`: there is no verdict to qualify.

The review marker (`closeoutReviewMarker`) also reads `judgement`, so a skipped
gate alone does not withhold it, as before; its text says `unverified`. The worse
error would be refusing every merge in a project whose build cannot run in the
sandbox, when the fix gate has already run those checks outside it.

@returns {{recommendation: string, judgement: string, skippedGates: string[],
          blocking: string[], notes: string[]}}

### `scripts/verifier.mjs`: `if (counts.unwired > 0) {`

The two Reach blockers, decided here rather than by the model. An export
this epic added with no non-test caller is #365 — a control wired to
nothing, which every other axis reads as delivered. A seam the review did
not open is #642 — a file two lanes both wrote that went through no review,
and "the reviewer forgot" and "the join is fine" must not collapse into one
outcome. Neither is left to `mustFix`, which is the model's own list.

### `scripts/verifier.mjs`: `if (report.skipped?.length) {`

Ahead of the criteria arithmetic, because it qualifies all of it: a `met`
resting on a gate that never ran is not the same claim as a `met` resting on
a gate that passed, and only this line tells the two apart.

### `scripts/verifier.mjs`: `if (counts.criteriaUnverified > 0) {`

Beside the skipped-gates note above, and for the same reason: this is the
other way a tick can be worth less than it looks.

### `scripts/verifier.mjs`: `const unshown = (report.findings ?? []).filter(`

A note, not a blocker: the finding may still be right, and a missing field
must not sink a verdict. It tells the human which findings to prove first.

### `scripts/verifier.mjs`: `const VERDICT_MARK = { met: "✅", partial: "🟡", unmet: "❌", unknown: "❓" };`

---------------------------------------------------------------------------
Report → markdown. Also in code, also token-free.
---------------------------------------------------------------------------

### `scripts/verifier.mjs`: `const SEVERITY_MARK = { blocker: "🔴", major: "🟠", minor: "⚪", unknown: "❔" };`

Severity's own marks, deliberately NOT reusing the verdict palette above: a
🟡 that means "partial criterion" in one line and "major finding" in the next
is worse than no colour at all. Red / orange / white reads as a ramp at a
glance, which is the whole job of a summary line nobody expands.

### `scripts/verifier.mjs`: `export const renderVerifierMarkdown = (report, { heading = "## Verifier" } = {}) => {`

The section the runner writes to the epic issue and the PR body.

Templating, deterministic, no tokens — docs/epic-schema.md, "Rejected:
librarian": "Rendering is templating, so the runner does it in code."

### `scripts/verifier.mjs`: `if (report.outstanding?.length) {`

The review runs whenever the epic stops, not only when it succeeds, so a
reader must be able to tell a review of the finished thing from a review of
whatever managed to integrate.

### `scripts/verifier.mjs`: `if (report.skipped?.length) {`

Above the summary, because a reader who stops after the first screen must
not leave believing every gate ran. `status` stays `ok` — a report WAS
obtained, which is all `status` has ever meant — so this is the only place
the qualification exists.

### `scripts/verifier.mjs`: `lines.push(`

Collapsed, but the headline is the summary line itself: a reader who
never clicks still learns the count and that verdicts rest on it. The
reasons are what fold away — they run to a paragraph each.

### `scripts/verifier.mjs`: `const tally = ["met", "partial", "unmet", "unknown"]`

A 48-row criteria table is the single longest thing in a closeout and the
reader who needs its verdict needs four numbers, not 48 rows.

### `scripts/verifier.mjs`: `const failing = report.criteria.filter((entry) => entry.verdict === "unmet" || entry.verdict === "partial");`

ALWAYS collapsed, including when something is unmet. The first cut opened
this section whenever a criterion was unmet or partial, which on a real
epic is nearly always — Lumina #203 has 36 criteria, 13 of them not met —
so the "collapsed" closeout rendered LONGER than the one it replaced
(140 visible lines against 115). Folding only the already-short documents
is not a brevity win, it is a no-op with extra markup.

What makes that safe is the summary: the ids of what is NOT met go on the
summary line, so the reader who never clicks still learns which criteria
to chase, which is the only thing the open table was giving them.

### `scripts/verifier.mjs`: `if (report.seams?.length || report.unwired?.length) {`

The Reach evidence, above the per-axis findings because both blocking
conditions live here and a reader who stops at the first screen must see
them. Rendered whenever either list is non-empty; an epic with one lane and
no new exports legitimately has neither.

### `scripts/verifier.mjs`: `` const unreviewed = report.status !== "ok" ? `unknown (review ${report.status})` : null; ``

A review that returned no block has no count to give. `(0)` and `_No
findings._` under a criteria table that says `unknown` was the same
document contradicting itself (#142): the count is unknown, and says so.

### `scripts/verifier.mjs`: `const bySeverity = ["blocker", "major", "minor", "unknown"]`

`unknown` is only ever a finding recovered from prose (#142).

### `scripts/verifier.mjs`: `summary: (unreviewed`

Same rule as the criteria above: folded always, with the blockers
NAMED on the summary line. A blocker that needs a click is hidden;
a blocker whose title is in the summary is not, and costs one line
instead of the whole list.

### `scripts/verifier.mjs`: `export const renderVerifierOutcome = (report, currentHead = null) => {`

The one-line report `afk verify` prints, matching the house `EPIC:` style.

`currentHead` is the branch's HEAD at render time, passed in rather than
resolved here so this stays a pure function. When it differs from the commit
the review actually read, the outcome says so on its face: `afk finish`
printed a report eight commits old on epic #391 and the operator quoted a
blocker that had been deleted hours earlier. Omit it and nothing changes.

### `scripts/verifier.mjs`: `export const verifierScratchReportPath = (epicId) =>`

Where the runner looks for a report file. The built-in prompt does not ask for
one (#90); a project's own prompt can, through the mark below.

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

### `scripts/verifier.mjs`: `export const VERIFIER_REPORT_PATH_MARK = "@@AFK_REPORT_PATH@@";`

The mark a project's own `.afk-setup/prompts/verifier.md` can carry for that
path; the built-in prompt no longer does (#90). Not a `{{...}}`
template mark: the value set for this role's marks is assembled in
scripts/roles.mjs `verifierPrompt`, and `render` blanks any mark that set
does not name — so a `{{reportPath}}` would be erased before this module
could fill it. Substituted after `rolePrompt` returns, on the rendered text.

### `scripts/verifier.mjs`: `export const VERIFIER_PRIOR_FINDINGS_MARK = "@@AFK_PRIOR_FINDINGS@@";`

The reviewer's memory (#228): the previous review's findings and every fate
recorded with `afk fate`, filled the same way as the report path. A project
prompt without the mark gets the block appended.

### `scripts/verifier.mjs`: `export const renderPriorFindings = ({ previous = null, ledger = { fates: new Map(), problems: [] } }) => {`

The prior-findings section of the reviewer's prompt: each finding of the
last closeout review, and each fated one from the ledger, with its id, its
fate and the review it was fated at. Review stays whole-branch; this list
only stops a decided finding coming back unchanged. On #545 about six of 17
must-fix items were findings already decided.

### `scripts/verifier.mjs`: `export const readVerifierReport = (root, epicId) => {`

A previously written report, or null. This is what makes `runVerifier`
idempotent across a restart: `.afk/` outlives the process, so a caller that
closes an epic twice does not pay for two reviews.

### `scripts/verifier.mjs`: `export const verifierSettingsArg = (role, config = null) => settingsArg(role, config);`

The verifier's permission profile as a `--settings` payload.

Kept as a named export for this module's tests; `settingsArg` in
scripts/roles.mjs now renders the whole profile for any role whose sandbox
names no cwd, which is every read-only role. Lane H and Lane G had each
written this same workaround locally before that rule existed.

### `scripts/verifier.mjs`: `export const verifierAgent = (role, config) => ({`

The effective agent invocation. `roleAgent` deliberately does not know about
`permissions.bypassPermissions`; applying it here keeps the implementer's and
integrator's command lines byte-identical to what Lane F shipped, which was
the whole point of that refactor.

### `scripts/verifier.mjs`: `export const verifierSpawnPlan = ({ agent, cwd, reportPath = null, backend = undefined }) => {`

The filesystem boundary this role's Codex command needs, and the scratch
directory it must be able to write.

A project's own prompt may still ask for the report file, and under Codex the
role renders to `--sandbox read-only` and can write nothing at all. The built-in
prompt asks for no file (#90).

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

### `scripts/verifier.mjs`: `const codex = (backend ?? agent.backend ?? DEFAULT_BACKEND) === "codex";`

Same source `buildAgentCommand` reads, so the plan and the command line
cannot disagree about which CLI is being built.

### `scripts/verifier.mjs`: `export const spawnVerifier = async ({ root, agent, promptPath, streamPath, epicId, branch = null, setup = null, reportPath = null, backend = undefined, resume = null, keepCwd = false }) => {`

Spawn the verifier agent. The default `runAgent` for `runVerifier`; every test
injects its own, so no test in this repo can reach a model.

### `scripts/verifier.mjs`: `const emptyGitTemplateBeside = (reportPath) => {`

`git clone` copies sample hooks from its template directory into the new
repository. With an empty one, a dependency clone in the review checkout has no
hook files to write (#38). Emptied before each session,
because the nudge reuses the same scratch directory.

### `scripts/verifier.mjs`: `const holdsSameCode = (root, laneCommit, reviewedHead) =>`

A lane's record counts as "at the reviewed head" when nothing but the runner's
status files differs between the commit it noted and that head. Comparing the two
shas would never match: every integration is a `--no-ff` merge, so the head is
never a lane's own commit, and the list would be empty for every epic. Content is
also the rule `markStaleEvidence` settled on. When git cannot answer, the record is
left out: a missing line costs a second look, a false one is a proof of nothing.

In an epic whose lanes ran in parallel, a lane's tree rarely equals the merged
one, so the list is often empty there. The gate record covers that case.

### `scripts/verifier.mjs`: `const key = verifierCwdKey(epicId);`

The agent runs in a disposable checkout, not the project (scripts/worktree.mjs
`roleCwd`). Its cwd is the one directory Claude Code grants unconditionally,
so the cwd is what decides whether this role can write the branch it gates.
Resolved BEFORE the command is built, because Codex takes the same boundary
from `--cd` and would otherwise be pointed at the project it is reviewing.

### `scripts/verifier.mjs`: `const kept = resume && branch && existsSync(roleCwd(root, key)) ? roleCwd(root, key) : null;`

`resume` is the nudge (`runVerifier`). It runs in the checkout the first
session left behind (`keepCwd`), so the session resumes where it ran and
no `worktreeSetup` is paid twice. Recreated only if that checkout is gone.

### `scripts/verifier.mjs`: `process.stderr.write(`

Said out loud, because the review still runs and the reader deserves to
know it ran with the weaker cap. Silence here would be the exact failure
docs/findings.md keeps warning about: "nothing happened" read as "it held".

### `scripts/verifier.mjs`: `const reachReportAt = ({ root, key, ref, command, setup, timeout }) => {`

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

### `scripts/verifier.mjs`: `return parseKnipReport(run(command, { cwd, timeout, maxBuffer: 64 * 1024 * 1024 }).stdout);`

The status is deliberately ignored: knip exits non-zero whenever it finds
an unused export, which on a red baseline is every run. `parseKnipReport`
answering null is the only failure signal this needs.

### `scripts/verifier.mjs`: `removeRoleCwd({ root, key });`

Unconditionally, including the `createRoleCwd === null` path: a setup hook
that threw leaves the worktree added, and `removeRoleCwd` never throws.

### `scripts/verifier.mjs`: `const REACH_REPORT_TIMEOUT_MS = 10 * 60 * 1000;`

Two of these run per closeout, back to back, and each is a whole static
analysis of the project. Bounded well above knip's ~1 min on atlas-workspace
and well below the closeout review it sits inside, because the failure to
avoid is the six-hour stall, not a slow tool.

### `scripts/verifier.mjs`: `const integratedVerifications = (root) => {`

Deleting an integrated lane's branch drops its note (`dropLaneVerification`), so
at closeout the notes of every passed task are gone and state holds the only copy.
Fails open to no records.

### `scripts/verifier.mjs`: `export const collectReach = ({ root, branch, baseBranch = "main", dag = { tasks: [] }, config = {} }) => {`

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

### `scripts/verifier.mjs`: `if (files.length === 0) continue;`

No attributed files means this lane never committed, not that it
declared scope it did not use — every glob would be "untouched", which
is noise, not a finding.

### `scripts/verifier.mjs`: `const collectUnwired = ({ root, branch, baseBranch, dag, config }) => {`

`newUnusedExports` over the project's own tool at the merge-base and at head.

`null` on every path that is not a real answer — no command declared, no
merge-base, either payload missing. Only two payloads that both parsed can
produce a list, because a missing base reads as "knip found nothing there"
and would charge this epic with every unused export the repository already
had (495 of them on atlas-workspace).

### `scripts/verifier.mjs`: `const WAITING_RE = new RegExp(`

---------------------------------------------------------------------------
The one nudge, for a transcript that ended waiting or ended with no report
---------------------------------------------------------------------------

On #878 and #896 the verifier's last message was "The waiter is armed. I'll
pick up the test summary when it fires." and "Still running. I'll check again
when it finishes." Nothing wakes a `-p` session once it ends its turn, so the
runner harvested a promise as the final report. prompts/verifier.md asks for
the foreground; this is the harness-side half, for when that is not followed.

### `scripts/verifier.mjs`: `const WAITING_RE = new RegExp(`

Waiting on a COMMAND: something is running and the agent means to come back.

### `scripts/verifier.mjs`: `const NOT_WAITING_RE = /\bnothing (?:is )?(?:still )?running\b|\bwaiting (?:on|for) (?:a |the )?(?:human|person|reviewer|sign-?off)|\bsign-?off\b/i;`

Waiting on a PERSON, or saying nothing is running, is a finished review.

### `scripts/verifier.mjs`: `export const VERIFIER_NUDGE_TIMEOUT_MS = 10 * 60 * 1000;`

The nudge's own bound. The first session already did the review; the nudge
only has to re-run what it was waiting on and write the report, so it gets
ten minutes — or the role's own timeout, if that is shorter.

### `scripts/verifier.mjs`: `export const verifierNudge = ({ waiting = true } = {}) =>`

The nudge text, by cause. `waiting`: the session promised to come back to a
background command. Otherwise it finished and no report arrived (#74). Both
ask for the block in the final message, the channel no shell check can refuse,
and neither asks for a file (#90).

### `scripts/verifier.mjs`: `export const runVerifier = async ({`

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

### `scripts/verifier.mjs`: `const gateIds = new Set(gateChecklist(dag).map((entry) => entry.id));`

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

### `scripts/verifier.mjs`: `const reach = collectReach({ root, branch: featureBranch, baseBranch, dag, config });`

Held, not inlined into the prompt call: the same evidence goes to the model
as prose AND to `parseVerifierOutput` as the computed `unwired` list, and
collecting it twice would run the project's tool four times.

### `scripts/verifier.mjs`: `const derivedScratch = !scratchReportPath;`

A caller-supplied path is the caller's to clean up; only the one this
module derived is removed with its directory below.

### `scripts/verifier.mjs`: `const priorFindings = renderPriorFindings({ previous: readVerifierReport(root, epic.id), ledger: readFates(root, epic.id) });`

Read before this review overwrites the report it replaces.

### `scripts/verifier.mjs`: `rmSync(streamPath, { force: true });`

A stale transcript from a previous run would be read as this run's, and the
auth check below reads it. Remove it before the agent starts, not after.

### `scripts/verifier.mjs`: `rmSync(reportPath, { force: true });`

Same rule for the scratch report, and it matters more: a leftover file is a
whole previous verdict, and preferring the file over the prose would make
this run report the last run's review.

### `scripts/verifier.mjs`: `if (derivedScratch) chmodSync(dirname(reportPath), OWNER_ONLY_DIR_MODE);`

The report becomes the verdict, so nobody else on the host gets to write it.

### `scripts/verifier.mjs`: `keepCwd: true,`

Kept for the nudge, if one is needed, and removed below if not.

### `scripts/verifier.mjs`: `reportPath,`

The path a project's own prompt may tell the agent to write. Under Codex it
is only writable because the spawn grants it.

### `scripts/verifier.mjs`: `let nudge = null;`

One nudge, never two: a session that answers a nudge with another wait is
harvested as it stands. It resumes the SAME session, so the agent keeps
everything it already read; a stream with no session id to resume (Codex)
is harvested as it stands too, and the report says so. Fails open either
way — a review is never lost for want of a nudge.

### `scripts/verifier.mjs`: `const alreadyReported = (counts = looksLikeReview) => {`

A report already in hand, by either channel, is never nudged: the wait is
then chatter after the answer, and a nudge would buy a second session.

### `scripts/verifier.mjs`: `return [lastJsonBlock(scratch) ?? wholeJsonObject(scratch), lastReportBlock(reportText(raw))].some(counts);`

A REVIEW, not any fenced JSON: a quoted verification.json parses too.

### `scripts/verifier.mjs`: `const waiting = endsWaiting(raw);`

A clean exit with no review in hand is nudged whether it ended waiting or
just stopped (#74): a nudge costs one turn, a lost report a wrong verdict.
A session that just stopped is nudged only when it left no report-SHAPED
block at all: an empty but well-formed report (no criteria, no findings,
no summary) is a clean review, and nudging it would buy a second session
over a good file. One that ended waiting keeps the stricter test it had.

### `scripts/verifier.mjs`: `if (waiting) nudge = { sent: false, waiting, reason: "no session id in the transcript to resume" };`

Recorded only for a wait, as before #74: a stream with no session id
(Codex) can never be resumed, so a stop without one is not a nudge
that failed, and the missing block is already a problem of its own.

### `scripts/verifier.mjs`: `const problem = timedOut`

A nudge that died adds nothing and must not take the first session's
review down with it: an auth death in its stream would otherwise turn
the whole report `auth_failed`. Its transcript stays on disk.

### `scripts/verifier.mjs`: `if (cwdHeld && runAgent === spawnVerifier && featureBranch) removeRoleCwd({ root, key: verifierCwdKey(epic.id) });`

The default spawn keeps its checkout for a nudge that did not happen.

### `scripts/verifier.mjs`: `let fileText = null;`

Copied back under `.afk/` before the scratch copy goes, so the artifact a
human reads is the one the agent actually handed over.

### `scripts/verifier.mjs`: `root,`

The project, for resolving a `.afk-runs/**.json` the review cited as
evidence. Not written into the report — only read while parsing.

### `scripts/verifier.mjs`: `reportPath,`

Present only here, never in the pure parse tests: it is what makes the
channel line say a path rather than "a file, somewhere".

### `scripts/verifier.mjs`: `unwired: reach?.unwired ?? null,`

The Reach axis's one computed list, when the project declared the
command that produces it. `null` leaves the model's grep in place.

### `scripts/verifier.mjs`: `seams: reach?.seams ?? null,`

Used only when no block arrived; see the `unparseable` branch.

### `scripts/verifier.mjs`: `report.modelCheck = modelCheck(raw);`

Which model(s) answered this review; scripts/model-check.mjs.

### `scripts/verifier.mjs`: `` const usage = `Usage: ``

---------------------------------------------------------------------------
CLI — `afk verify <issue>`
---------------------------------------------------------------------------

A hand-runnable surface, because there is no epic-close event to hang off yet.
It re-fetches the epic exactly the way `afk validate` does, so it needs no
local copy of the spec and inherits refuse-on-nonsense for free.

### `scripts/verifier.mjs`: `export const REPORT_LINE_BUDGET = 60;`

A closeout review is hundreds of lines, and printing it whole floods the
session that called `afk verify` for one verdict. The head carries the
verdict, so keep the head and say what was cut — naming the flag, because a
truncation the reader cannot undo is just a shorter report. `--json` is
exempt: that path is parsed, not read.

### `scripts/verifier.mjs`: `return report.status === "ok" ? 0 : 1;`

Exit code reports whether a REVIEW was obtained, never whether the epic is
good. `must-fix` exits 0: the review succeeded, and turning a finding into a
non-zero exit would be this module deciding an outcome it does not own.

### `scripts/verifier.mjs`: `if (isMainModule(import.meta.url)) {`

Not a top-level await: scripts/epic.mjs documents at length why one deadlocks
a dynamic import in this repo, and this file dynamically imports epic.mjs.

### `scripts/verifier.test.mjs`: `import test from "node:test";`

scripts/verifier.test.mjs — the epic's closeout review.

*No test in this file reaches a model or the network.** Three layers, all offline:

1. the pure functions (extraction, parsing, counting, decision, rendering) take strings and return values, and touch no process at all; 2. `runVerifier` takes its agent spawn as an injected `runAgent`, so every test here supplies its own and the real `claude` is never built into a command line, let alone executed; 3. one end-to-end test puts a fake `claude` shell script on PATH ahead of anything real, in a throwaway directory, following the fixture pattern in scripts/pr.test.mjs and scripts/epic.test.mjs.

The property most worth holding is the authority split: the verifier produces a report and cannot mark the epic complete. "the schema has no field for a verdict" and "the decision is the runner's arithmetic" below are what hold it.

### `scripts/verifier.test.mjs`: `const CHILD_BODY = '## Objective`

A child issue body in the exact shape PLANNER.md Part 4 mandates. The whole question "are acceptance criteria machine-extractable today" is answered by whether this parses, so the fixture is the real heading set, in order.

### `scripts/verifier.test.mjs`: `assert.equal(CRITERIA[1].text, "a duplicate binding throws 'DuplicateBinding'");`

Every bullet dialect PLANNER.md's template invites: dash, task checkbox, and an ordered list.

### `scripts/verifier.test.mjs`: `const epicBody = [`

The honest finding behind this lane's design: `coduo-epic` produces a `/to-spec` PRD, whose headings are Problem Statement / Solution / User Stories / Implementation Decisions / Testing Decisions / Out of Scope / Further Notes, plus the `afk:` block. No acceptance-criteria section exists to read, so "the epic's acceptance criteria" means its children's.

### `scripts/verifier.test.mjs`: `const withCriteria = extractAcceptanceCriteria(`

But an epic that does carry the heading is not ignored.

### `scripts/verifier.test.mjs`: `const body = [`

Epic #388's criterion 384.2 reached the Spec axis as "…rather than an allow/deny" and the fixer queued that half sentence as the item title. The parser read one criterion per LINE, so the continuation was non-bullet prose and was dropped, silently, on every ticket written with a soft wrap.

### `scripts/verifier.test.mjs`: `const body = [`

Without this, an indented line AFTER an intervening preamble paragraph was glued onto the bullet above the paragraph — a criterion assembled from two sides of prose the parser had just declared it was ignoring.

### `scripts/verifier.test.mjs`: `const report = parsed({`

The authority split, enforced at the boundary: even if the model claims the epic is done, nothing downstream can read that claim.

### `scripts/verifier.test.mjs`: `const report = parsed({`

One auth-death policy, not two: scripts/auto.mjs halts the loop and prints `claude auth login`. This module owns no loop, so it reports and stops.

### `scripts/verifier.test.mjs`: `test("a skipped gate the model declares is kept in the report", () => {`

--- gates that could not run -----------------------------------------------

Four separate live runs produced the same artifact: a review whose prose says `gh` was denied and lint/tests could not run, whose criteria are all `met` anyway, and whose report.json reads `"status":"ok","problems":[]`. The prose caveat never reached the structured artifact, so the closeout comment posted to the issue described a clean review of gates that never executed.

### `scripts/verifier.test.mjs`: `const report = parsed({`

Every report on disk today was written by an agent that was never asked for the field, so the fallback is what makes those reviews readable.

### `scripts/verifier.test.mjs`: `assert.deepEqual(parsed().skipped, []);`

And the JSON block itself is not scanned as prose: a finding that quotes the word "tests" inside the report block must not invent a skip.

### `scripts/verifier.test.mjs`: `const report = parsed({`

The schema asks for `"skipped": []` when every gate ran, and that is the one declaration that matters: an agent saying "nothing was skipped" must not be overridden by a guess at its own prose.

### `scripts/verifier.test.mjs`: `test("the prose detector does not fire on review prose about gates", () => {`

The detector's boundary, pinned from both sides. This repo's subject matter IS gates, lanes and skipping, so a review OF it is the hardest input the detector sees: every false positive here was produced by a real self-review, and a caveat that is usually wrong is worse than no caveat at all.

### `scripts/verifier.test.mjs`: `test("the decision is the runner's arithmetic over the model's observations", () => {`

--------------------------------------------------------------------------- Report → decision. In code, by arithmetic. ---------------------------------------------------------------------------

### `scripts/verifier.test.mjs`: `assert.deepEqual(report.counts.criteria, { met: 2, partial: 0, unmet: 1, unknown: 0 });`

The model claimed nothing about totals; these are recomputed here.

### `scripts/verifier.test.mjs`: `const source = readFileSync(`

And the whole module contains no lifecycle write.

### `scripts/verifier.test.mjs`: `const CLEAN_BLOCK = {`

--------------------------------------------------------------------------- The Reach axis (scripts/reach.mjs carries the three failures it was built for) ---------------------------------------------------------------------------

### `scripts/verifier.test.mjs`: `const report = parsed({`

#365: the spec said add a toggle, a toggle existed and was tested, and its resolver had zero non-test callers. The model here reports a clean review with an empty `mustFix` — and the runner still blocks.

### `scripts/verifier.test.mjs`: `const unread = parsed({`

#642: two lanes wrote one file and every gate was green. `read: false` and `read: true` must not collapse into one outcome.

### `scripts/verifier.test.mjs`: `for (const value of [undefined, null, "yes", 1]) {`

Fails closed on purpose: the whole of #642 is an unreviewed join reading as reviewed, so anything other than an explicit `true` is "nobody opened it".

### `scripts/verifier.test.mjs`: `const prompt = rolePrompt(roleFor("verifier"), null, {`

`render` blanks any mark the role's value set does not name, so a `{{reachBlock}}` nobody supplied is erased silently — the trap `VERIFIER_REPORT_PATH_MARK` exists to dodge. This is the test that the wiring in roles.mjs is present at all.

### `scripts/verifier.test.mjs`: `const withList = rolePrompt(roleFor("verifier"), null, {`

The list is a set-diff the runner already made. Handing the model the same question by grep AND the answer invites it to argue with the answer, so the prompt has to say which one this is.

### `scripts/verifier.test.mjs`: `const empty = rolePrompt(roleFor("verifier"), null, {`

An epic that wired everything it exported: a stated zero, which is a real finding and not the same sentence as the absence below.

### `scripts/verifier.test.mjs`: `const absent = rolePrompt(roleFor("verifier"), null, {`

And a project that declares no `reachReport` gets the grep fallback named, because "the runner did not look" must not render as "nothing was found".

### `scripts/verifier.test.mjs`: `const prompt = rolePrompt(roleFor("verifier"), null, {`

"nobody computed the seams" and "there are no seams" are different facts, and a blank section is read as the second.

### `scripts/verifier.test.mjs`: `test("the rendering is deterministic and states that it is advisory", () => {`

--------------------------------------------------------------------------- Report → markdown. Templating, deterministic, token-free. ---------------------------------------------------------------------------

### `scripts/verifier.test.mjs`: `test("a collapsed section still says what it contains", () => {`

The collapsed state has to answer the question on its own, or collapsing has just hidden the review. Every `<summary>` carries its own counts, and the two things a human opens a closeout FOR — an unmet criterion and a blocker — are rendered `<details open>` so they need no click.

### `scripts/verifier.test.mjs`: `for (const block of markdown.split("<details").slice(1))`

GitHub renders nothing inside <details> without the blank line after </summary>; losing it shows the reader raw HTML.

### `scripts/verifier.test.mjs`: `const blockFor = (markdown, needle) => {`

The `<details>` that owns a given summary line, so the assertion is about that block's own `open` and not whichever one happened to be nearby.

### `scripts/verifier.test.mjs`: `test("every section folds, including the ones with unmet criteria", () => {`

Folding is only a win if it folds the LONG documents, and the long ones are exactly the ones with unmet criteria and blockers. An earlier cut opened any section containing either, which on Lumina #203 (36 criteria, 13 not met) opened everything and rendered 140 visible lines against the old 115 — worse than not folding at all. So everything folds, and the summary carries what the open table was for: which criteria to chase, and the blocker titles.

### `scripts/verifier.test.mjs`: `const spec = markdown.split("\n").find((line) => line.includes("Spec — 1 finding"));`

The fixture's blocker is on the Spec axis; Standards carries the minor.

### `scripts/verifier.test.mjs`: `const reviewedAt = (head) =>`

--- a review that predates the branch's current HEAD -----------------------

`afk finish` prints whatever report is on disk. On epic #391 that report was eight commits old and the operator quoted a blocker deleted hours earlier. The report always knew which commit it read; nothing compared it to the one the branch is on now.

### `scripts/verifier.test.mjs`: `assert.deepEqual(settings.permissions.deny, preflightSettings(role, null).permissions.deny);`

The cap is untouched: the same deny list, the same writable paths.

### `scripts/verifier.test.mjs`: `const agent = verifierAgent(role, { ...config, agent: { model: "claude-opus-5" } });`

And it reaches the invocation, which is the only place a read-only role's profile travels.

### `scripts/verifier.test.mjs`: `const streamWith = (text) => '${JSON.stringify({ type: "result", result: text })}\n';`

One `result` line is all `finalText` needs; the real stream is far larger, and reproducing it here would test agent-stats.mjs rather than this module.

### `scripts/verifier.test.mjs`: `const root = workspace();`

The wiring, not the pure reading (scripts/model-check.test.mjs has that): a verifier whose session starts on one model and answers on another.

### `scripts/verifier.test.mjs`: `await runVerifier({ root, config: {}, dag: DAG, runAgent });`

Written before #78: task 256's criteria were scored like a built task's.

### `scripts/verifier.test.mjs`: `assert.equal(readVerifierReport(root, "255").status, "ok");`

A fresh process would read it exactly this way — nothing is held in memory.

### `scripts/verifier.test.mjs`: `assert.equal(reused.reused, true);`

Says so, so the caller does not re-announce what that earlier session recorded.

### `scripts/verifier.test.mjs`: `await runVerifier({ root, config: {}, dag: DAG, runAgent });`

Without --reuse it re-reviews, so the unit stays independently re-runnable.

### `scripts/verifier.test.mjs`: `assert.match(prompt, /### Epic #255\n\n## Goal\nOne keymap parser\./);`

The epic body and every child body, verbatim — the sections the criteria extractor does not lift (Objective, Read first) are what the Spec axis of /code-review reads, and what it used to reach for gh to fetch.

### `scripts/verifier.test.mjs`: `const report = await runVerifier({`

Second run: the agent writes nothing at all. Without the pre-run removal the old transcript would be parsed as a fresh clean review.

### `scripts/verifier.test.mjs`: `const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });`

A real repository on a real branch, because the verifier no longer runs in the project: it runs in a disposable detached checkout of the branch it is reviewing (scripts/worktree.mjs `roleCwd`, docs/findings.md 3.2), and a bare directory would silently exercise the fallback instead of the fix.

### `scripts/verifier.test.mjs`: `const review = agentText({`

The fake agent records its own argv — which is how the read-only profile reaching the real invocation is proved without a real model — and emits a single `result` line carrying a schema-shaped review.

### `scripts/verifier.test.mjs`: `writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 97\n", { mode: 0o755 });`

A `gh` that answers nothing: the CLI is given --repo, and this test drives runVerifier directly, so any `gh` call at all would be a bug worth failing on.

### `scripts/verifier.test.mjs`: `const argv = readFileSync(seen, "utf8").trim();`

The read-only profile actually reached the process that ran.

### `scripts/verifier.test.mjs`: `const settings = JSON.parse(/--settings (\{.*\}) --append-system-prompt-file \S+\.system-prompt\.md/.exec(argv)?.[1] ?? "{}");`

The standing instruction (prompts/_unattended.md) follows the profile.

### `scripts/verifier.test.mjs`: `const agentCwd = readFileSync(seenCwd, "utf8").trim();`

Where it ran is the cap that matters: not the project, and gone afterwards. `allowWrite` cannot take back the default grant of the agent's own cwd, so a verifier at the project root can write the branch it is gating.

### `scripts/verifier.test.mjs`: `assert.deepEqual(`

Nothing was created in the project it reviewed but `.afk/`.

### `scripts/verifier.test.mjs`: `const root = workspace();`

docs/failure-modes.md R1. `runVerifier` harvested the agent's FINAL message. A review finished, then two stale wait timers re-woke the agent, and the throwaway line it emitted in reply replaced the deliverable: the runner recorded `inconclusive`, rendered `0 of 37 acceptance criteria met` — zero findings on both axes — and posted that to the epic issue as if it were a clean review. The real report, a full criteria array and five must-fix items, was sitting in the transcript one file away.

An empty report is not obviously wrong, which is what makes this worse than a parsing bug: `0 of N` reads as bad news rather than as NO news. Anything that can wake an agent after it answers can overwrite the answer, so the fix is to stop treating the last message as the deliverable.

### `scripts/verifier.test.mjs`: `assert.match(`

And the transcript kept for a human holds the review, not just the chatter.

### `scripts/verifier.test.mjs`: `const reviewed = parseVerifierOutput({ head: "aaaa1111", text: "'''json\n{}\n'''" });`

Epic #23: the epic closed three times. The first two failed and reviewed an empty branch; the third built both tasks, merged them, and REUSED the first review — so "the epic delivered nothing" was posted onto a pull request that had delivered everything. Existence is not the test; the commit is.

### `scripts/verifier.test.mjs`: `const legacy = parseVerifierOutput({ text: "'''json\n{}\n'''" });`

And a report written before this field existed must never satisfy the check: re-reviewing costs a session, trusting a stale review costs a wrong verdict on the thing a human is about to merge.

### `scripts/verifier.test.mjs`: `const review = [`

Epic #23, every run: the verifier's review ended in a well-formed report block and the runner said "the verifier produced no fenced `json` report block" about it. The opener pattern only recognised ```json, so a ```js block earlier in the prose desynchronised the pairing for the whole document — its CLOSER became an opener, and the report's opener was consumed as a closer.

### `scripts/verifier.test.mjs`: `assert.equal(lastJsonBlock("'''js\nconst x = 1;\n'''"), null);`

Nothing parseable at all is still null, not a throw.

### `scripts/verifier.test.mjs`: `const marked = markStaleEvidence(`

Epic #391 marked two `check:all` criteria met on the strength of `runs/169/integration-verification.json` at 2fdd0795 — a commit that predated the branch tip 0517da3d. The review sandbox could run none of its six gates, so this artifact WAS the evidence, and it described a different tree. A tick that rests on that is not the same claim as a tick that rests on a gate, and only this tells them apart.

### `scripts/verifier.test.mjs`: `for (const evidence of ["src/services/query-keys.ts:42", "the scope test in issue-reference-cache.test.ts", null]) {`

The overwhelmingly common case: a file, a symbol, a test name. There is no commit to compare and inventing one would caveat every criterion in the report — noise that would train a reader to skip the column.

### `scripts/verifier.test.mjs`: `const marked = markStaleEvidence(staleCriteria("runs/169/verification.json"), {`

The house rule everywhere else in this file: no evidence is not evidence.

### `scripts/verifier.test.mjs`: `const marked = markStaleEvidence(staleCriteria("runs/19/integration-verification.json"), {`

`flushStatuses` commits docs/progress.md, runs/<id>/integration-verification.json and the ledger immediately after EVERY merge, so the artifact commit is essentially never the head. Comparing SHAs caveated three criteria on epic #389 against a branch whose source tree had not moved at all.

### `scripts/verifier.test.mjs`: `for (const changedPaths of [() => null, undefined]) {`

An unknown commit or no repo at all. An unanswerable question is not evidence of freshness, so the old, noisier behaviour is what it degrades to — never a silent tick.

### `scripts/verifier.test.mjs`: `const scratchPath = (root) => join(root, "scratch-report.md");`

--------------------------------------------------------------------------- The report in the messages, with an optional FILE read first ---------------------------------------------------------------------------

docs/failure-modes.md R1 again, one layer lower. "a report followed by post-answer chatter is still the report" above fixed the harvest by reading the whole transcript instead of the final message. It did not change the fact that the verdict travels as prose: anything that could wake an agent after it answered could still overwrite the answer, and an empty report reads as clean.

So the runner handed the agent a writable scratch path and asked for the fenced block to be written there as well. The shell check refused that heredoc on most closeouts, so since #90 the messages are the channel and the built-in prompt asks for no file. The last report-shaped block in them wins, so a later unrelated JSON block does not overwrite the answer. A file is still read first if one is present, and is a `problem` only when it is present and unusable.

### `scripts/verifier.test.mjs`: `const root = workspace();`

The normal path since #90: with nothing at the scratch path, the review comes back and nothing is a problem.

### `scripts/verifier.test.mjs`: `writeFileSync(scratch, agentText(fileBlock, "written by the agent\n"));`

The agent writes the file, then a stale timer overwrites its final message with something else entirely. The file wins.

### `scripts/verifier.test.mjs`: `assert.match(report.prose, /from the chatter/);`

And the prose the human reads is still the transcript, not the file.

### `scripts/verifier.test.mjs`: `const root = workspace();`

Live Codex smoke #45 wrote the dedicated scratch report as a plain JSON object. The content was valid, but the parser only searched for fenced blocks and silently fell back to the transcript.

### `scripts/verifier.test.mjs`: `assert.deepEqual(fromMessages.problems, [], "a healthy review has nothing to warn about");`

Neither healthy channel is a problem: `problems` renders as ⚠️ and becomes `verifierDecision`'s `blocking` list on a non-ok run, so a line filed there for the channel that worked warned on every clean review and blocked on every failed one.

### `scripts/verifier.test.mjs`: `test("the derived scratch report path is unique per run", () => {`

The scratch path is where the verdict comes from, so it must not be a fixed location shared by every run and every user on the host: two runs of one epic id — ordinary under `afk epic --worktree` — would otherwise read each other's report, and any local user could write one.

### `scripts/verifier.test.mjs`: `test("a Codex verifier can write the report path its prompt names", () => {`

A project's own prompt may ask for the report file. Under Codex the role renders to `--sandbox read-only`, so that write fails unless the spawn grants it. These pin the grant.

### `scripts/verifier.test.mjs`: `assert.equal(plan.agent.sandbox, "workspace-write");`

The disposable checkout is the cap, so writing inside it is what Claude Code already grants by granting the cwd. The scratch directory is the one path beyond it.

### `scripts/verifier.test.mjs`: `const plan = verifierSpawnPlan({`

The fallback cwd is the project this role is gating (`spawnVerifier` says so on stderr). A lost report is recoverable; a verifier that can edit the branch it is reviewing is not.

### `scripts/verifier.test.mjs`: `const allowed = new Set(["ok", "unparseable", "agent_failed", "auth_failed"]);`

`ok` / `unparseable` / `agent_failed` / `auth_failed` covers every failure a transport can have: the file was there or it was not, and the fallback behind it already has a name for every way it can come back empty. A fifth value would mean every consumer's `status !== "ok"` branch is now wrong.

### `scripts/verifier.test.mjs`: `let handed = null;`

Through the injected seam, not by guessing the path: whatever `runVerifier` hands `runAgent` is what the real agent is launched with.

### `scripts/verifier.test.mjs`: `test("a project that names no host gets no network key at all", () => {`

--------------------------------------------------------------------------- Network egress — opt-in by host, and the destructive deny that rides with it ---------------------------------------------------------------------------

Granting the reviewer network access is what turns `supabase db reset` from "could not start a local stack" into "dropped the developer's database". The cwd cap is a filesystem cap; it protects nothing about a local Postgres. So the two land together and these tests hold them together.

### `scripts/verifier.test.mjs`: `const config = { roles: { verifier: { network: ["eu.infisical.com", "fonts.googleapis.com"] } } };`

The key name is load-bearing and was wrong once: an earlier cut wrote `network.allow`, which the runtime does not read, so the payload would have been accepted in silence with every gate as denied as before.

### `scripts/verifier.test.mjs`: `const config = { roles: { verifier: { gates: ["supabase"] } } };`

Deny outranks allow in Claude Code, so listing `supabase` as a gate grants `supabase start` and still cannot grant `supabase db reset`.

### `scripts/verifier.test.mjs`: `test("collectReach computes unwired from the project's reachReport at both commits", () => {`

--------------------------------------------------------------------------- The Reach axis's `unwired` list — computed, not asked of the model ---------------------------------------------------------------------------

### `scripts/verifier.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-reach-"));`

A real repository and two real commits, because the whole mechanic is that the runner can produce the base payload and the review sandbox cannot: the command has to run in a checkout of the merge-base, which needs a second worktree. `cat` stands in for `knip --production --reporter json` so the test stays offline; what it exercises is the two checkouts, not knip.

### `scripts/verifier.test.mjs`: `assert.deepEqual(reach.unwired, [`

The ratchet: `alreadyDead` is unused at BOTH commits and must not appear.

### `scripts/verifier.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-reach-off-"));`

Absence, not `[]`. An empty list renders as "this epic wired everything it exported", which is a claim no project without the command has earned.

### `scripts/verifier.test.mjs`: `const broken = collectReach({`

A command that cannot produce a payload is the same answer, not a crash.

### `scripts/verifier.test.mjs`: `const report = parseVerifierOutput({`

The authority split, applied to this list. The model is asked for `unwired` by grep as a fallback, and a model that answered `[]` — the easy answer, and the one #365 got away with — must not be able to erase a set-diff the runner computed from two knip payloads.

### `scripts/verifier.test.mjs`: `const PROSE_ONLY = [`

--------------------------------------------------------------------------- #142 — a review with no block still reaches the record ---------------------------------------------------------------------------

Five atlas-workspace closeouts reviewed in prose, emitted no block, and the runner kept none of it. #865's prose held seven numbered findings; the record said `findingsTotal: 0` and every axis rendered `(0)` / `_No findings._`.

### `scripts/verifier.test.mjs`: `const computed = parsed({ text: PROSE_ONLY, raw: PROSE_ONLY, meta: { unwired: [{ symbol: "Real", file: "a.ts" }] } });`

A list the runner computed still wins over anything read out of prose.

### `scripts/verifier.test.mjs`: `const initLine = (session) => '${JSON.stringify({ type: "system", subtype: "init", session_id: session, model: "claude-opus-5" })}\n';`

A transcript that ended on a promise to look later. #878: "The waiter is armed. I'll pick up the test summary when it fires." #896: "Still running. I'll check again when it finishes." Both were harvested as the review.

### `scripts/verifier.test.mjs`: `test("a session that finishes with prose and no report is nudged once for the block", async () => {`

#74: the closeout that read 0 of 47 met, all unknown. Its heredoc to the report path was refused, and it finished with prose and no block, so no wait was ever said and no nudge was sent.

### `scripts/verifier.test.mjs`: `const root = workspace();`

Codex streams carry no session id. A stop without one is not a nudge that failed, and its missing block is already reported as a problem of its own.

### `scripts/verifier.test.mjs`: `const root = workspace();`

A clean review of an epic with no criteria: no summary, no findings, no criteria, and still the review. Nudging it buys a second session over it.

### `scripts/verifier.test.mjs`: `const messages = (raw) =>`

Everything the agent said, as `runVerifier` hands it to the parser.

### `scripts/verifier.test.mjs`: `const raw = transcriptOf([`

A bailing verifier's numbered asks became fixer items.

### `scripts/verifier.test.mjs`: `const S865 = '## Standards`

/tmp/s865.mjs from the #149 review: #865's real layout. Sub-headings under `## Standards` stay standards, a bold pseudo-heading switches axis, and the spec deviations were a markdown table.

### `scripts/verifier.test.mjs`: `const ok = parsed({ meta: { seams: [{ file: "src/shared.ts", tasks: ["657", "661"] }] } });`

An `ok` review keeps the seams its block reported.

### `scripts/verifier.test.mjs`: `["The waiter is armed. I'll pick up the test summary when it fires.", true],`

#878 and #896, verbatim.

### `scripts/verifier.test.mjs`: `["Report written to /tmp/x/report.json. Every gate ran in the foreground; nothing is still running.", false],`

Finished reviews that mention running or waiting.

### `scripts/verifier.test.mjs`: `return '${initLine("sess-f")}${channel === "transcript" ? assistantLine(agentText()) : ""}${streamWith("Still running. I'll check again when it finishes.")}';`

The #149 review's case: a valid report file, then a closing line that the old pattern read as a wait.

### `scripts/verifier.test.mjs`: `writeFileSync(join(bin, "claude"), "#!/bin/sh\nls -a\n");`

Prints its working directory's listing into the stream, which is how this test sees which checkout the agent ran in.

### `scripts/verifier.test.mjs`: `assert.match(readFileSync(args.streamPath, "utf8"), /left-by-session-one/, "the nudge ran in the same checkout");`

Recreating the checkout (`createRoleCwd`) removes it first, marker and all.

### `scripts/verifier.test.mjs`: `const raw = transcriptOf(`

/tmp/ra149.mjs: findings in one message, then "Report above."

### `scripts/verifier.test.mjs`: `const raw = transcriptOf(`

The dominant real shape: numbered findings in the axis messages, then a closing synthesis of `**→ Title.** detail` paragraphs.

### `scripts/verifier.test.mjs`: `test("bullets and table rows count only under a findings heading, and never a verdict row or a clean result", async () => {`

/tmp/over149.mjs and /tmp/sev149.mjs from the second review.

### `scripts/verifier.test.mjs`: `const root = workspace();`

A verifier that quotes a lane's verification.json and then waits: the quoted block is not a review, and the nudge is what returns the blocker.
