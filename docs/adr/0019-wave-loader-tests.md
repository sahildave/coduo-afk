# ADR 0019: the wave loader's refusal table (wave-loader.test.mjs)

This record covers the reasoning behind the cases in `scripts/wave-loader.test.mjs`, the test table for the wave-mode task-directory loader.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/wave-loader.test.mjs: `import test from "node:test";`

scripts/wave-loader.test.mjs — the refusal table IS the test table.

`docs/wave-mode.md` §1 lists fourteen conditions that refuse a task
directory, and `scripts/fixtures/wave/` holds one directory per condition:
`accepted/`, plus a copy of it broken in exactly one way and named for the
code that break must produce. A code with no fixture is a code nobody has
ever seen fire.

Nothing here reaches a model, git or the network — the loader is pure, which
is the property that makes this table cheap enough to be complete.

### scripts/wave-loader.test.mjs: `const DEFAULT_CHECKS = ["swift test"];`

The project the fixtures are written against: `task-02` and `task-03` carry
no `checks:` of their own, so the directory only loads when a `defaultChecks`
falls through to them.

### scripts/wave-loader.test.mjs: `assert.deepEqual(byId["task-01-model"].checks, ["swift build"]);`

`checks` on the task wins; absent falls through to the project's.

### scripts/wave-loader.test.mjs: `assert.deepEqual(byId["task-02-picker"].allowedPaths, [`

`owns` becomes `allowedPaths`, verbatim.

### scripts/wave-loader.test.mjs: `assert.equal(byId["task-02-picker"].gateAfter, true);`

`gate:` maps to the two flags the runner already reads, key-only-when-true.

### scripts/wave-loader.test.mjs: `assert.equal(byId["task-01-model"].title, "The repository model");`

The title is the first `# ` heading; the body is the file from it down,
verbatim — the heading line included, the frontmatter not.

### scripts/wave-loader.test.mjs: `test("GOAL.md's body reaches the DAG, so the reviewer's criterion audit has something to check", () => {`

§2: "GOAL.md becomes the epic body handed to the plan reviewer — the thing a
wave is checked against." A title alone does not keep that guarantee, and the
consequence is not cosmetic: `auditFindings` DROPS every
`unsatisfied_criterion` whose quoted criterion does not appear verbatim in
the epic body, so an empty body means no criterion finding can ever survive
the audit — the one class that predicts a green run producing the wrong
artifact is silently disabled while the review still reports itself clean.

### scripts/wave-loader.test.mjs: `assert.ok(dag.epic.body.startsWith("# Repo picker\n"));`

From the first heading down, verbatim, exactly like a task's own `body`.

### scripts/wave-loader.test.mjs: `const criterion = "A scaffold nobody cares about.";`

The check the audit actually performs, run here against the real quote.

### scripts/wave-loader.test.mjs: `test("the loader's output is something normalizeDag accepts unchanged", () => {`

The reason the loader is worth having at all: its output feeds
`afk auto --dag=` with nothing in between.

### scripts/wave-loader.test.mjs: `test("slug ids survive normalizeId, so the runner needs no change for them", () => {`

Verified rather than assumed (`docs/wave-mode.md` §2 asserts it): slug ids
need no runner change because `normalizeId` is `String(id)`.

### scripts/wave-loader.test.mjs: `const TABLE = [`

One row per code in §1's table, plus the two codes this loader adds for
conditions that table does not name (`bad_shape`, `missing_goal` — see the
header of wave-loader.mjs). `expect` is the FULL set of codes the fixture
must produce: a break that also trips a second guard is a fixture that is
broken in two ways, and the point of the table is one break per row.

### scripts/wave-loader.test.mjs: `["duplicate_id", ["duplicate_id", "id_mismatch"]],`

The one row that cannot be a single break. `id_mismatch` pins `id` to the
filename stem and a directory cannot hold two files with one stem, so on
the filesystem path a duplicate id ALWAYS arrives with a mismatch attached.
The guard is still load-bearing: `loadWaveDag` takes its files as an
argument, and a caller that is not a directory can hand it two of anything.

### scripts/wave-loader.test.mjs: `` assert.ok(refusal.file, `${fixture}: a refusal with no file: ${refusal.message}`); ``

Every refusal names the offending file. Without it an operator reading
a 3am log has a code and no place to go.

### scripts/wave-loader.test.mjs: `test("duplicate_id fires on its own when the ids collide without a stem mismatch", () => {`

The half of `duplicate_id` the fixture cannot isolate, driven straight at the
pure core: two files, one id, both stems matching. The guard fires alone.

### scripts/wave-loader.test.mjs: `const rootClaim = (owns) => {`

`owns_root` has more spellings than one fixture can carry, and the fixture
table is one break per directory. The rest are driven at the pure core.

The hole this closes: `.` normalises to the empty key, which is the whole
repository. No refusal caught it, so a task could claim the repo, race every
sibling, and load without complaint.

### scripts/wave-loader.test.mjs: `test("owns_root leaves a path that normalises to a real subdirectory alone", () => {`

A repo-relative path that is not the root still loads: a guard that refuses
`docs/picker.md` because it once had a `..` in it is worse than the hole.

### scripts/wave-loader.test.mjs: `` test("owns_escape still owns the entries that leave the repo, and keeps a leading `/`", () => { ``

The two are different problems and must keep the code that names each
accurately: escaping the root is not claiming it. A leading `/` is the input
both descriptions fit — absolute, and normalising to nothing — and
`owns_escape`, the older and more specific reading, keeps it, so no one break
ever produces two codes.

### scripts/wave-loader.test.mjs: `test("one malformed file refuses the whole directory", () => {`

A malformed file refuses the WHOLE directory, not just itself. The break in
`unknown_key/` is in one of three files; nothing loads.

### scripts/wave-loader.test.mjs: `assert.equal(ownsOverlap("Sources/Feature/", "Sources/Feature/View.swift"), true);`

§1's own examples.

### scripts/wave-loader.test.mjs: `assert.equal(ownsOverlap("Sources/Feature", "Sources/Feature/"), true);`

The trailing slash is punctuation, not meaning.

### scripts/wave-loader.test.mjs: `assert.equal(ownsOverlap("Sources/Feature", "Sources/FeatureFlags"), false);`

A shared string prefix that is not a shared directory is NOT a collision:
a raw startsWith would refuse a pair that never touches one file.

### scripts/wave-loader.test.mjs: `assert.equal(ownsOverlap("./docs/picker.md", "docs/picker.md"), true);`

Two spellings of one file are one claim. Without this, a pair that races
for the same bytes loads clean and surfaces as a 3am merge conflict.

### scripts/wave-loader.test.mjs: `assert.equal(ownsOverlap("./docs/picker.md", "docs/other.md"), false);`

And a normalisation that is too eager is just as wrong.

### scripts/wave-loader.test.mjs: `assert.equal(load("accepted").ok, true);`

The accepted fixture already relies on it: task-02 owns
`Sources/Model/Repository.swift`, inside task-01's `Sources/Model/`, and
depends on task-01. Loading it proves the direct case.

### scripts/wave-loader.test.mjs: `const goal = "# Chain\n";`

The transitive case, which a direct-edge check would refuse: c → b → a,
and a and c share a path with no edge between them.

### scripts/wave-loader.test.mjs: `const broken = loadWaveDag({`

Break only the transitive edge and the same pair collides.

### scripts/wave-loader.test.mjs: `const refused = load("accepted", { defaultChecks: [] });`

§2's guarantee is that any graph this PRINTS is one `normalizeDag` accepts,
and `normalizeDag` throws on a task with no checks. So an empty fallback
refuses here rather than emitting a graph the runner would reject later —
`afk validate`'s tolerance of a missing config is deliberately not copied.

### scripts/wave-loader.test.mjs: `assert.equal(`

The task that carries its own `checks:` is not implicated.

### scripts/wave-loader.test.mjs: `const { dag } = load("accepted", { waveId: "wave-03" });`

And whatever this DOES print survives normalizeDag, for every fixture that
loads at all — the property, not one example of it.

### scripts/wave-loader.test.mjs: `` for (const task of dag.tasks) assert.ok(task.checks.length > 0, `${task.id} has no checks`); ``

The runner's own .afk-setup/config.yaml supplies the fallback checks, so
the two tasks without their own still resolve to something.

### scripts/wave-loader.test.mjs: `assert.equal(result.stderr, "", result.stderr);`

Refusals go to stdout: a supervising agent reads stdout, and a decline it
cannot see is a command that failed for no stated reason.

### scripts/wave-loader.test.mjs: `` test("`afk wave validate` refuses a task that claims the whole repository", () => { ``

The refusal table is the contract `coduo-tasks` authors read, and a refusal
only exists if the CLI they run actually prints it and exits non-zero.

### scripts/wave-loader.test.mjs: `` test("`--json` stays parseable in a repo with no .afk-setup/config.yaml", () => { ``

The note about a missing config is friendly on the human stream and a syntax
error on the parsed one.

### scripts/wave-loader.test.mjs: `` test("`afk wave run` refuses with a reason rather than printing usage", () => { ``

The driver has landed (docs/wave-mode.md §4), so `run` no longer refuses by
name. What it must still never do is print usage and exit as if the verb were
a typo: its refusals name what is missing. Its own behaviour is covered in
scripts/wave-driver.test.mjs.

### scripts/wave-loader.test.mjs: `` /** A copy of the `accepted` fixture with `names` moved into `tasks-done/`. */ ``

The todo/done split (§1, "the split is status, not membership")

The interaction that makes this load-bearing rather than cosmetic: the driver
files a passed task's file under `tasks-done/` when its wave merged, and a
loader scoped to `tasks-todo/` alone would then read `blocked_by:
[task-01-model]` on a task whose dependency is no longer in the directory it
can see. That is `dangling_edge`, which refuses the WHOLE directory — so a
run that had merged two waves could never be resumed, which is the exact
failure the wave log exists to prevent.

### scripts/wave-loader.test.mjs: `const splitFixture = (names) => {`

A copy of the `accepted` fixture with `names` moved into `tasks-done/`.

### scripts/wave-loader.test.mjs: `const dir = splitFixture(["task-01-model.md"]);`

task-01-model is task-02-picker's `blocked_by`. Filing it is exactly the
move that would strand the dependent behind a dangling edge.

### scripts/wave-loader.test.mjs: `const dir = splitFixture(["task-01-model.md", "task-03-docs.md"]);`

`waveFrontier` slices the cap in DAG order and `docs/wave-mode.md` §4 leans
on that order being "stable across runs". Todo-then-done concatenation
would reorder the graph every time a file moved.

### scripts/wave-loader.test.mjs: `const dir = splitFixture(["task-01-model.md", "task-02-picker.md", "task-03-docs.md"]);`

Git does not track an empty directory, so `tasks-todo/` stops existing once
the last file leaves it. A loader that required it would refuse the
directory of a run that finished.

### scripts/wave-loader.test.mjs: `const dir = splitFixture([]);`

The corruption the driver refuses to repair by deleting: `x.md and x.md
both claim id x` would send an operator hunting a file that does not exist.
