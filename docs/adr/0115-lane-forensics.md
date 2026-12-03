# Lane forensics: what a failed or reverted lane leaves for a human

Decisions recorded in the comments of `scripts/lane-forensics.test.mjs`: protected-path reverts, test files no gate runs, a crashed lane’s diagnosis and a failed lane’s untracked artifacts. Each entry is headed by the line of code the comment sat on, followed by the comment's own words.

## `scripts/lane-forensics.test.mjs`

### `import test from 'node:test';`

> scripts/lane-forensics.test.mjs — the three things a lane must not lose.
>
> Every case here is a live epic's post-mortem, not a hypothetical:
>
>   1. Four of six epics shipped a green run over a test file that never
>      executed. The builder wrote `scripts/test-<area>.ts`, wired it into
>      `package.json`'s `test` script exactly as the project's own
>      CODING_STANDARDS.md requires, and the runner reverted the wiring as a
>      "dependency manifest" edit. The old suite chain then ran and reported
>      green. 380 assertions were dark for a whole epic. A check that does not
>      run is indistinguishable from a check that passes.
>   2. Under `--runtime=herdr` the agent draws into a terminal pane and writes
>      no stream, so `agent-output.log` was empty for every lane. Four lanes
>      crashed and the retry replaced their panes; why they died is gone.
>   3. A failed lane's untracked files — one run's only real deliverable among
>      them — sit in a worktree that `afk finish` prunes without naming them.

### `import { DEFAULT_PROTECTED_EDITS, isProtectedPath, MANIFEST_FILES, PROTECTED_FILES } from './lib.mjs';`

> Lives in lib.mjs because `afk validate` reads it too — the worker's revert and
> validate's refusal must not drift about what a builder may touch.

### `assert.equal(`

> The bundled case matters most: a builder that wires its test in AND adds a
> dependency must not smuggle the dependency through on the back of the part
> it was allowed to do.

### `assert.equal(editsOnlyKeys(manifest(), '{ not json', ['scripts']), false);`

> The revert is the safe answer. A manifest a builder mangled into invalid
> JSON is the last thing to wave through on the grounds that we cannot tell.

### `assert.deepEqual(DEFAULT_PROTECTED_EDITS, { 'package.json': ['scripts'] });`

> The default reaches a project that never edits its config; the config can
> widen or narrow it, and a file with no entry — every lockfile — is reverted
> whole as before.

### `assert.match(item, /WITHOUT that edit/);`

> The two things the epics needed said out loud: the checks did not cover it,
> and here is where to change the rule.

### `const scriptsOf = (test) => JSON.stringify({ name: 'app', scripts: { test } }, null, 2);`

> Epics 1, 2 and 5 shipped a dead suite with no revert in sight — the builder
> simply never appended its new `scripts/test-<area>.ts` to the `test` chain,
> which the project's own CODING_STANDARDS.md required and each child issue
> asked for. Two independent lanes broke it the same way and every gate stayed
> green. The revert fix above cannot see this one: there is nothing to record.

### `assert.deepEqual(`

> Wired in, by either the path or the bare file name, and it is not flagged.

### `assert.deepEqual(`

> Anywhere in the `scripts` block counts, not only the `test` key: a project
> is free to chain its suites through a script of its own, and flagging a
> registered file would be the false positive that gets this switched off.

### `const read = (file) => (file === 'scripts/test-alignment.ts' ? "import './test-fillers.ts';\n" : '');`

> Epic 6's lane chained `scripts/test-fillers.ts` into `scripts/test-alignment.ts`
> with a side-effect import, because it could not edit package.json. The file
> DOES run. Accusing it of being dark — and advising the human to drop it —
> would be the false positive that gets this switched off, so the files the
> manifest names are read and what they import counts as registration.

### `assert.deepEqual(unregisteredTestScripts(['scripts/test-x.ts'], scriptsOf('node --test scripts/')), []);`

> `node --test scripts/` runs every file in there, so no entry will ever name
> one and every lane would be accused. A directory named as a directory counts
> as registration for everything under it.

### `assert.deepEqual(`

> A file path that merely starts with the directory is not the directory.

### `assert.deepEqual(DEFAULT_TEST_SCRIPTS, ['scripts/test-*']);`

> `scripts/test-*` is the convention that REQUIRES registration. A glob-
> discovered suite (`*.test.mjs`, which this very repo uses) is picked up by
> the runner without an entry, so flagging it would cry wolf on every lane.

### `assert.deepEqual(`

> Per project, like `protectedEdits`: a repo that keeps its suites elsewhere
> says so and gets the same check over its own layout.

### `const produced = ['scripts/test-judgement.ts'];`

> Fail toward silence. "No package.json" is every non-node project, and a
> mangled one is already the revert's problem — neither is evidence that a
> test file is dark, and a warning nobody can act on trains people to ignore
> the ones that matter.

### `assert.match(item, /test/);`

> Where to fix it, on the surface the builder could not reach for itself.

### `const laneWith = (edit) => {`

> A repo with a `package.json`, and a fake `claude` that makes exactly the edit
> the test names before writing its test file.

### `assert.match(`

> The wiring is on the branch, so the gate the next lane runs is the NEW
> chain. This is the whole point: an unrun test file is a green lie.

### `assert.equal(built.verification.needsHumanAction.length, 2);`

> 1. the verification, as an action rather than a bare path. Two items: this
> fixture's builder also leaves its test file out of the chain, which is the
> other half of the same failure and reported alongside.

### `assert.equal(said.filter((line) => /NEEDS A HUMAN/.test(line)).length, 1);`

> 2. the orchestrator log, which is where a human looks during a run;

### `` const committed = git(fixture.repo, 'show', `${built.commitSha}:.afk-runs/204/ACTION-REQUIRED.md`); ``

> 3. the task branch, so a `passed` cannot be merged as an unqualified one.

### `const fixture = laneWith('');`

> No revert, nothing to record, every gate green: the lane simply wrote the
> file and left the chain alone. Advisory, so the lane still integrates — the
> checks that DID run still ran, and blocking here would strand work over a
> file a human can wire in from the branch.

### `assert.deepEqual(checksInvalidatedBy(['package.json']), ['package.json']);`

> The distinction the gate rests on: does a check command read this file?
> The manifest and its lockfiles decide what the checks run and what they run
> against, so a revert there makes the lane's green cover nothing.

### `assert.deepEqual(`

> Everything else on the protected list is agent instruction, runner
> bookkeeping or editor config. `.claude/` matters most: the herdr teardown
> produces that revert on EVERY lane (F3.11), so blocking on it would block
> every herdr run there is — and `scripts/selftest.mjs`'s happy path pins
> exactly that lane as `ready_to_integrate`.

### `assert.deepEqual(checksInvalidatedBy(['.claude/settings.json', 'package.json']), ['package.json']);`

> Mixed: the manifest is named, the noise is not.

### `const fixture = laneWith("pkg.dependencies.sneaky = '^9.9.9';");`

> The failure this exists for: the checks ran the OLD chain, reported green,
> and the task was marked `passed` with 380 assertions never executed.

### `assert.ok(built.commitSha);`

> Committed anyway, and the branch kept: a human arriving at a blocked lane
> needs the work, the verification and ACTION-REQUIRED.md to read — and the
> restart path needs the verification on the commit to refuse integrating it.

### `const fixture = laneWith("pkg.scripts.test += ' && bun run scripts/test-judgement.ts';");`

> The restart path: `afk auto` finds a committed task branch it has no
> `ready_to_integrate` for and asks the branch whether it may integrate.
> That record used to be `.afk-runs/204/verification.json`, committed on the
> branch — and read by the consumer's own `format:check` at the next
> integration. Now it is a note on the task commit.

### `git(fixture.repo, 'update-ref', '-d', 'refs/notes/afk-verification/204');`

> Remove the read-back source and the same lane is no longer trusted: this
> is what a restart does with it — recovery patch and rebuild, not a merge.

### `const fixture = laneWith("fs.mkdirSync('.claude', { recursive: true }); fs.writeFileSync('.claude/settings.json', '{}');");`

> `.claude/` is reverted, reported as a human action item, and does not stop
> the lane. Both halves of the distinction in one lane.

### `const auto = readFileSync(new URL('./auto.mjs', import.meta.url), 'utf8');`

> Item 2, and the reason it is a test rather than a glance: `runBuilder`
> defaults `say` to `console.log`, so the omission is invisible — the line
> still prints, it just never reaches `.afk/agent-auto.log`, and a diagnosis
> only one surface can see is not a diagnosis (AGENTS.md #7, #8).

### `assert.equal(agentOutputText('', 'Error: connection reset\n$ '), 'Error: connection reset\n$ ');`

> The herdr runtime writes no stream at all, so `raw` is '' for every lane —
> which is why every herdr `agent-output.log` was empty and four crashed
> lanes left nothing to read.

### `const stream = JSON.stringify({ type: 'result', subtype: 'success', result: 'built it' });`

> A runtime that DID write its stream still wins: the structured transcript
> is better evidence than a terminal redraw.

### `assert.equal(agentOutputText('', null), '');`

> And nothing anywhere is an empty file, never a crash.

### `assert.equal(paneText('  agent crashed  '), '  agent crashed  ');`

> `herdr()` parses JSON when it can and hands back the raw string when it
> cannot, and `pane read --format text` is the second case.

### `assert.match(blocker, /\/wt\/33\/docs\/acceptance\/device-checklist\.md/);`

> By path, absolute, because the operator has to go and get the file.

### `assert.deepEqual(finishBlockers({ state: { tasks: {} }, lanes: [] }), []);`

> `--discard-untracked` passes no lanes, which is the whole opt-out: the
> blocker must never be able to wedge the command permanently.

### `const repo = mkdtempSync(join(tmpdir(), 'afk-status-'));`

> `afk finish` blocks on these, but it is the command that DELETES them, so
> by the time it speaks the operator is at the point of loss. The 138-line
> device-acceptance checklist survived only because a supervisor mentioned it.

### `` assert.match(status.stdout, new RegExp(`${lane.worktree}/docs/acceptance/device-checklist\\.md`)); ``

> Absolute, because the reader's next move is to open it.

### `const blockers = finishBlockers({`

> Order is the contract of this function: stop the orchestrator, then finish
> the tasks, then release the gates, and only then go and rescue a file.

### `test('every protected dependency manifest also invalidates a green when reverted', () => {`

> 4. The two lists that have to agree about dependency manifests.
>
> `PROTECTED_FILES` decides what a lane's edit gets reverted; `CHECK_INPUT_FILES`
> decides whether that revert invalidates the lane's green. They were written
> out separately and drifted — `bun.lock`, bun's newer TEXT lockfile, was on
> neither, so in the two repos that use it a builder could move a dependency
> and nothing reverted or noticed. Adding it to the protected list ALONE would
> have been worse than leaving it: the lockfile reverted, the green standing,
> and the checks having run against a tree the manifest no longer describes,
> which is precisely the lie the protected list exists to prevent.
> ---------------------------------------------------------------------------

### `test('every protected dependency manifest also invalidates a green when reverted', () => {`

> 4. The two lists that have to agree about dependency manifests.
>
> `PROTECTED_FILES` decides what a lane's edit gets reverted; `CHECK_INPUT_FILES`
> decides whether that revert invalidates the lane's green. They were written
> out separately and drifted — `bun.lock`, bun's newer TEXT lockfile, was on
> neither, so in the two repos that use it a builder could move a dependency
> and nothing reverted or noticed. Adding it to the protected list ALONE would
> have been worse than leaving it: the lockfile reverted, the green standing,
> and the checks having run against a tree the manifest no longer describes,
> which is precisely the lie the protected list exists to prevent.
> ---------------------------------------------------------------------------

### `for (const file of MANIFEST_FILES) {`

> The drift guard. One set now, imported by both sites; this asserts the
> relationship rather than the membership, so a manifest added later cannot
> land on one list only.

### `assert.equal(isProtectedPath('bun.lock'), true);`

> docs-evalapp and voice-studio are on `bun.lock`. `bun.lockb` was covered
> and its text replacement was not, which is the whole bug.

### `assert.equal(isProtectedPath('AGENTS.md'), true);`

> The relationship is one-directional. `.claude/`, AGENTS.md and the progress
> tables are reverted routinely (herdr's teardown produces the first on every
> lane); treating those reverts as green-invalidating would block every herdr
> lane there is.

### `const fixture = laneWith("pkg.scripts.lint = 'eslint .';");`

> The revert baseline used to be read AFTER the agent ran and nowhere else,
> so everything a `worktreeSetup.run` hook wrote looked like the builder's
> work. With a lockfile protected that is not a mis-blame, it is a REVERT:
> the file goes back to baseSha and the lane's installed tree no longer
> matches its manifest — and the lane's green is invalidated for an edit no
> agent made. Bun is clean today; a bun release that rewrites the lockfile on
> install would do this to every lane in two repos.
>
> Make it fail first: revert the post-bootstrap snapshot in runBuilder and
> this test goes red while the rest of the file stays green.

### `writeFileSync(join(fixture.lane.worktree, 'bun.lock'), '# rewritten by bun install\n');`

> Stand in for the hook: dirty a protected manifest in the lane BEFORE the
> builder is invoked, which is exactly where bootstrapWorktree's `run` writes.

### `});`

> THE HAZARD THIS LEAVES OPEN, recorded here because §21 asked for it in the
> test rather than only in the code: the subtraction is by PATH. An agent
> edit to a file the hook also dirtied is masked — the path is in the
> bootstrap snapshot, so the agent's change to it is neither reverted nor
> counted. Accepted: the alternative is hashing every bootstrapped path on
> every lane, which costs more than the case is worth. If a lane ever ships a
> dependency change that nothing reverted, this is the first place to look.
> No assertion on needsHumanAction: the shared fixture's fake agent writes an
> unwired test file, which raises an unrelated item of its own.

### `const fixture = laneWith("pkg.dependencies.sneaky = '^9.9.9';");`

> The subtraction must not become a blanket exemption: the fake agent below
> moves a dependency, which is the case the protected list exists for.
