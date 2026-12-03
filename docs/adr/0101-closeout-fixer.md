# The bounded closeout fixer

What the closeout fixer is asked to fix, how its items are deduplicated and counted, when its report is reused, and the lesson every fix ends in, moved from the comments in `scripts/fixer.test.mjs`. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/fixer.test.mjs` — `import test from 'node:test';`

The bounded fixer: what it is asked to fix, and what its silence means.

### `scripts/fixer.test.mjs` — `assert.deepEqual(fixerItems(review({`

`minor` on an already-merged, already-reviewed branch is tidying nobody
asked for. `unknown` is a gap in the REVIEW — there is nothing to fix, and
an agent guessing what "fixed" meant is worse than a human reading it.

### `scripts/fixer.test.mjs` — `assert.match(md, /2 needed no change/);`

The no-ops are still reported, just not counted.

### `scripts/fixer.test.mjs` — `test('a merged item keeps the must-fix title and carries the others as aliases', () => {`

---------------------------------------------------------------------------
Dedup must not lose the title the closeout ticks back off
---------------------------------------------------------------------------

scripts/verifier.mjs renders `report.mustFix` VERBATIM as `- [ ] <line>`, and
scripts/auto.mjs matches the fixed items back against those lines. A merge
that replaced the must-fix title with a finding's silently stopped the tick.

### `scripts/fixer.test.mjs` — `assert.equal(item.detail, 'the role object is shared');`

The richest DETAIL is what the fixer agent acts on, and it still survives.

### `scripts/fixer.test.mjs` — `const plain = normalizeFixerReport(`

An item that was never merged carries no aliases at all.

### `scripts/fixer.test.mjs` — `const items = fixerItems(review({`

`textKey` strips every path, so these key identically. Merging them loses
the second `- [ ]` line, which can then never tick.

### `scripts/fixer.test.mjs` — `assert.equal(fixerItems(review({ mustFix: ['narrow the deny list', 'narrow the deny list'] })).length, 1);`

Same words with no target on either side still merge.

### `scripts/fixer.test.mjs` — `assert.equal(fixerItems(review({`

A bare file and a file:line in the same file are still one defect.

### `scripts/fixer.test.mjs` — `assert.match(md, /1 restating another item/);`

Listed, not hidden — otherwise the count is lower than the list for no
visible reason.

### `scripts/fixer.test.mjs` — `const ring = dupeReport([`

and a longer ring, still one survivor

### `scripts/fixer.test.mjs` — `const fixedReport = (fixed) => {`

--- duplicateOf on the FIXED path -----------------------------------------
Epic 56 fixed both restatements, so there was no slot to declare them in and
"fixed 5 of 5" counted two defects as five.

### `scripts/fixer.test.mjs` — `for (const title of ['one', 'two', 'three']) assert.match(md, new RegExp('\\*\\*${title}\\*\\*'));`

Listed, not hidden: all three items still appear, and the restatement says
what it restates.

### `scripts/fixer.test.mjs` — `test('minor findings are counted as never queued, not silently dropped', () => {`

--- findings the pass never queued ----------------------------------------
Epic 56's verifier reported 6 minors. They cannot reach `deferred`, so the
run said "0 left for you" with six findings outstanding.

### `scripts/fixer.test.mjs` — `const report = {`

Epic #389's "four surfaces, four numbers". `renderFixerOutcome` and the
closeout markdown were repaired to use the partitions; `close.fixer` in
auto.mjs was not, so state.json — the surface a later tool reads — carried
`{fixed: 6, deferred: 4}` for the report the log line describes as "fixed 4
of 10; 2 left for you (1 needed no change, 3 restating another item); 3
minor finding(s) never queued", and omitted notQueued entirely.

### `scripts/fixer.test.mjs` — `const root = mkdtempSync(join(tmpdir(), 'afk-fixer-'));`

Epic #391 ran twice. The second close replayed the FIRST pass's report
verbatim — character-identical counts, `ranAt` two hours stale — over a
branch where the finding it described had already been reverted. The
verifier and the reflector both key `reuse` on the commit; this one keyed
it on the file existing, which is not the same test.

### `scripts/fixer.test.mjs` — `const pass = (label, report = verifierReport) => runFixer({`

The fixer COMMITS — prompts/fixer.md step 4 — so HEAD moves during a pass
that changed anything. A key read off the working HEAD therefore never
matches on the next start, which would turn a deliberately ONE-attempt
agent into one that re-runs on every restart. The identity that matters is
the REVIEW this pass answered, not the tree it left behind.

### `scripts/fixer.test.mjs` — `assert.notEqual(`

Same review: the close that happens twice across a restart costs one pass.
The fixer's own commit has moved HEAD by now, which must NOT count as the
branch having changed under it — it is this pass's own wake.

### `scripts/fixer.test.mjs` — `const fresh = await pass(`

A different review — epic #391's second close, after a human reverted the
refusal and the verifier read the branch again. The old report answered a
question nobody is asking any more.

### `scripts/fixer.test.mjs` — `const dir = mkdtempSync(join(tmpdir(), 'afk-fixer-linked-'));`

Live smoke #45 let the fixer edit the epic worktree, then denied Git's
write to the per-worktree index.lock in the main checkout's .git directory.

### `scripts/fixer.test.mjs` — `test('an unparseable review queues its unwired entries and its prose-recovered findings', () => {`

---------------------------------------------------------------------------
#142 — an unparseable review still hands the fixer what it has
---------------------------------------------------------------------------

### `scripts/fixer.test.mjs` — `const items = fixerItems({`

#878: `StoredMarker` reached `unwired` and still reached nobody, because
the fixer took nothing from a review whose status was not `ok`.

### `scripts/fixer.test.mjs` — `test('an unknown criterion whose evidence is "mutation denied" is queued, check-only', () => {`

---------------------------------------------------------------------------
#143 — an unknown the verifier's SANDBOX could not settle goes to the fixer
---------------------------------------------------------------------------

### `scripts/fixer.test.mjs` — `const items = fixerItems(review({`

#760: 818.3, 819.11, 820.10 and 821.10 were fail-first criteria closed
`unknown` on "mutation denied in this session". The fixer, whose sandbox
can edit, ran that exact kind of check for other items and was never
handed these four.

### `scripts/fixer.test.mjs` — `test('never-queued minors render as one uncollapsed checklist, and none render nothing', () => {`

---------------------------------------------------------------------------
#145 — minors get a follow-up; a failed lane's criteria stay out of scope
---------------------------------------------------------------------------

### `scripts/fixer.test.mjs` — `const report = review({`

#803: task 809 failed twice on a leaked port; the fixer "fixed 14 of 17" by
hand-writing 809's whole UI on the run branch, out of every lane's scope.

### `scripts/fixer.test.mjs` — `const items = fixerItems({`

#142 names seams beside unwired: structured entries must reach the fixer
whether or not the review returned a block.

### `scripts/fixer.test.mjs` — `const table = [`

Every string the #149 review ran, with its route. The subject of a test
("human-readable", "phone-number", "sign-in", "Visual regression") is not
a person; "Permission denied (publickey)" and a rate limit are not the
review sandbox.

### `scripts/fixer.test.mjs` — `['No evidence found in the diff; the PR description doesn\'t mention it', true],`

Names no person and nothing out of reach: ambiguous, so queued (open).

### `scripts/fixer.test.mjs` — `['Could not run 'npm test': the review session is read-only.', true],`

The second review's twelve (/tmp/route149.mjs).

### `scripts/fixer.test.mjs` — `[null, false],`

No evidence at all is a criterion the review never answered, not one it
tried and was stopped on.

### `scripts/fixer.test.mjs` — `const lessonItems = [`

---------------------------------------------------------------------------
Every fix ends in a lesson (#153)
---------------------------------------------------------------------------

### `scripts/fixer.test.mjs` — `const kept = lessonPass([{ id: 'F1', detail: 'd', files: [], lesson: { ...RULE, line: 'stray' } }]);`

A good one keeps only its own class's fields.

### `scripts/fixer.test.mjs` — `assert.equal('noLessonsHome' in lessonPass(none, { noLessonsHome: 'yes' }), false);`

Only a literal `true` counts; anything else is absent.

### `scripts/fixer.test.mjs` — `assert.doesNotMatch(lessonMarkdown([{ id: 'F1', detail: 'd', files: [], lesson: RULE }], { noLessonsHome: true }), /setup-coduo-toolchain/);`

A rule lesson means a home exists after all, whatever the flag says.

### `scripts/fixer.test.mjs` — `assert.match(FIXER_JSON_SCHEMA, /"noLessonsHome": true/);`

The schema shows an unambiguous boolean, not a string that reads as prose
and coerces to nothing under `=== true`.

### `scripts/fixer.test.mjs` — `assert.equal(lessonPass([], { noLessonsHome: 'true' }).noLessonsHome, true);`

A model that copies the value as a string is coerced, not dropped silently.

### `scripts/fixer.test.mjs` — `assert.equal('noLessonsHome' in lessonPass([], { noLessonsHome: 'yes' }), false);`

Anything that is not a form of true stays absent and says nothing.

### `scripts/fixer.test.mjs` — `const md = lessonMarkdown([], { noLessonsHome: true });`

The spec condition is "no fixed entry has a rule lesson", which a pass that
fixed nothing satisfies. The notice used to sit inside `if (fixed.length)`.

### `scripts/fixer.test.mjs` — `const fixed = [`

F1 is the distinct fix with a non-rule lesson; F3 restates it but declares
its own rule. No DISTINCT fix produced a rule, so `lessonCounts.rule` is 0
and the notice must render — the guard and the count used to disagree.

### `scripts/fixer.test.mjs` — `assert.match(prompt, /end every rule's message with the PR or finding reference it came from/i);`

A rule has to say where it came from, or the next reader cannot find the defect it guards.
