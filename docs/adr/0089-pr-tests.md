# PR flow tests

Decisions recorded in scripts/pr.test.mjs: what the PR flow tests pin and why their fixtures look the way they do. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/pr.test.mjs`: `import test from "node:test";`

scripts/pr.test.mjs — the epic's draft PR.

Two things are under test, and the split matters:

  1. `renderPrBody` — pure. State and DAG in, markdown out. Exhaustively
     testable with no process, which is the point of keeping the `gh` half thin.
  2. `ensureDraftPr` — the `gh` half, driven entirely through its injected
     `exec` seam. **No test in this file touches the network.** Every `gh` and
     `git` invocation is either a recorded fake function or a fake `gh` script
     on PATH in a throwaway repo with a local bare remote.

The load-bearing property is direction: run state renders *into* the PR body
and never back out. `never asks GitHub for a PR body` below is what holds it.

## `scripts/pr.test.mjs`: `const SPAWNED_CHILD_PORT = String(await freePort());`

One port for this file's spawned children, taken from the OS at load.
The call sites are synchronous `spawnSync` helpers, so the await is hoisted.

## `scripts/pr.test.mjs`: `test("prMode defaults to once when absent", () => {`

---------------------------------------------------------------------------
prMode — the `pr:` config knob (#130)
---------------------------------------------------------------------------

## `scripts/pr.test.mjs`: `const fakeExec = (answers = []) => {`

Records every command and answers from a table of [matcher, result] pairs.
Anything unmatched succeeds silently, so a test only states what it cares about.

## `scripts/pr.test.mjs`: `assert.ok(exec.saw(/git push -u origin 'feat\/255-keymap'/), "pushed anyway");`

Was `!exec.saw(/git push/)` — "the branch was already on the remote". That
is exactly the assumption that let epic #4 close six commits behind: a
remote branch existing says nothing about it being current. The push is now
unconditional whenever the branch is ahead of its base.

## `scripts/pr.test.mjs`: `const first = ensure([`

The restart story: `.afk/` could be wiped entirely and the second call still
finds the same PR, because the branch → number mapping is GitHub's, not ours.

## `scripts/pr.test.mjs`: `const source = readFileSync(fileURLToPath(new URL("./pr.mjs", import.meta.url)), "utf8");`

And the module as a whole never reads one back.

## `scripts/pr.test.mjs`: `assert.match(outcome.notes[0], /at the latest when the epic closes/);`

Not "on the next run": since the close-time refresh, the PR opens as soon as
a lane integrates and at the latest when this epic closes. The old wording
sent an operator away to wait for a run that, for a single-run epic, was
never coming (docs/findings.md 3.9).

## `scripts/pr.test.mjs`: `test("an unauthenticated gh warns and names the fix; the run is not failed", () => {`

--- failure is always a warning, never a halt ------------------------------

## `scripts/pr.test.mjs`: `const EPIC_BODY = [`

---------------------------------------------------------------------------
End to end, offline: `afk validate` creates nothing; `afk epic` opens the PR
---------------------------------------------------------------------------

## `scripts/pr.test.mjs`: `nodes: [{ number: 256, title: "Parser", state: "OPEN", body: "spec\n\n## Acceptance criteria\n\n- The parser reads the block\n" }],`

A child without criteria is a `no_acceptance_criteria` error, so this
fixture states them or nothing here validates.

## `scripts/pr.test.mjs`: `const fixture = () => {`

A fake `gh` and a fake `claude`, both on PATH ahead of anything real. Nothing
in this fixture can reach the network: `gh` is a shell script, and `origin` is
a bare repository on the local filesystem.

## `scripts/pr.test.mjs`: `writeFileSync(`

`afk epic` runs the read-only plan-reviewer before it creates the branch
(scripts/plan-review.mjs), and a reviewer that returns nothing refuses the
run. So the fake agent emits the one thing that contract accepts as "clean":
an empty findings array. Still a shell script; still offline.

## `scripts/pr.test.mjs`: `const calls = ghCalls(fx);`

The proof, not the assertion: every `gh` invocation validate made, in full.

## `scripts/pr.test.mjs`: `assert.equal(fx.git("branch", "--list").stdout, before, "no branch was created");`

And nothing on disk moved either.

## `scripts/pr.test.mjs`: `writeConfig(fx.repo, { maxParallel: 1, defaultChecks: ["true"], pr: "each" });`

`pr: each` reproduces the old push-at-start behaviour this test checks.

## `scripts/pr.test.mjs`: `fx.git("checkout", "-b", "feat/255-keymap");`

A branch with a commit main lacks: the shape a real epic reaches after its
first lane integrates, and the only shape GitHub will open a PR for.

## `scripts/pr.test.mjs`: `assert.ok(`

The PR is opened before the run starts, not after it ends.

## `scripts/pr.test.mjs`: `assert.match(result.stdout, /AUTO: continuous scheduler started/);`

Regression, found by this test: scripts/auto.mjs imports scripts/epic.mjs,
so a top-level `await` in epic.mjs's CLI deadlocked the dynamic import back
into it — `afk epic` died with ERR_UNSETTLED_TOP_LEVEL_AWAIT (exit 13) and
runAuto never ran a line. Exit 0 with AUTO output is what proves it fixed.

## `scripts/pr.test.mjs`: `test("default config (pr: once) skips the start push, the run still starts", () => {`

---------------------------------------------------------------------------
`pr:` config — minimal pushes to origin (#130)
---------------------------------------------------------------------------

## `scripts/pr.test.mjs`: `test("'afk epic --task=' releases that one gate, having re-validated the epic", () => {`

---------------------------------------------------------------------------
`afk epic <id> --task=<id>` — releasing a human gate from the epic path
---------------------------------------------------------------------------

These live here rather than in epic.test.mjs because this is where the fake
`gh` and fake `claude` fixture is, and `cliEpic` cannot be exercised without
both. The gap they close: `afk epic` never passed `explicitTaskId` to
`runAuto`, so releasing a gate meant dumping `afk validate --json`'s `dag` key
to a temp file and running `afk run --task= --dag=` against it — a workaround
for the fact that the epic path deliberately writes no spec file to disk.

## `scripts/pr.test.mjs`: `assert.match(result.stdout, /Graph \(1 tasks\)/, output);`

Re-validated: the epic was fetched and its graph printed before anything ran.

## `scripts/pr.test.mjs`: `assert.match(output, /explicit task 256/, output);`

And handed to runAuto narrowed to the released task. Task 256 is `gate:
before` in this fixture, so without the flag the scheduler refuses to run it
at all — this line is only reachable when explicitTaskId arrives.

## `scripts/pr.test.mjs`: `assert.equal(fx.git("branch", "--list").stdout, before, "no branch");`

Refused before the plan review spends a session and before anything exists.

## `scripts/pr.test.mjs`: `const verifierFixture = () =>`

---------------------------------------------------------------------------
Seam 4 — the verifier's report, rendered into the body
---------------------------------------------------------------------------

Lane H built `renderVerifierMarkdown` and Lane K built this body; neither lane
owned both files, so the two halves shipped unconnected. The wiring is a data
change: a `verifierReport` argument and one `lines.push`. What needs testing
is not the markdown — verifier.test.mjs owns that — but the two ends of the
argument: absent renders nothing at all, and present reaches `gh` from disk.

## `scripts/pr.test.mjs`: `assert.equal(body({ verifierReport: null }), text);`

`renderVerifierMarkdown(null)` renders a placeholder on purpose, for
`afk verify --markdown`. The PR body must not inherit it: for most of a
run's life there is nothing to say, and a placeholder reads as a verifier
that ran and found nothing rather than one that never ran.

## `scripts/pr.test.mjs`: `assert.ok(text.endsWith("\n") && !text.includes("\n\n\n"));`

Still one trailing newline and no run of blank lines, like every other body.

## `scripts/pr.test.mjs`: `assert.equal(bodyWrittenTo(join(dir, "empty")), body());`

A root with no report writes exactly the body it always did.

