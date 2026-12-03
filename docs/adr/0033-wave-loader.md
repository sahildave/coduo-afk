# The markdown wave loader

Decisions behind `scripts/wave-loader.mjs`: the refusal codes, how `owns` claims are normalised and compared, and how the todo/done split reaches the DAG.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/wave-loader.mjs`: `import { existsSync, readFileSync, readdirSync } from "node:fs";`

The markdown task loader — `docs/wave-mode.md` §1 and §2.

A directory of markdown task files in, the DAG JSON `normalizeDag` already
accepts out, or a list of refusals. **Pure**: `loadWaveDag` takes the files as
text and touches no filesystem, no git and no network, so the refusal table in
§1 can be a fixture table one directory per code. `readWaveDirectory` is the
only thing here that reads a disk, and it does nothing but read.

Refusals, never warnings, and a malformed file refuses the WHOLE directory:
a warning at 3am is a warning nobody reads, and a directory that half-loads
schedules a graph the author never wrote.

**Codes beyond the fourteen in the spec**

§1's table names fourteen conditions. Two more are reachable and unnamed
there, so they are named here rather than squeezed into a code that means
something else:

  `bad_shape`    — the frontmatter is not the strict YAML subset, or a key's
                   value is off-shape: `status` that is not `ready-for-agent`,
                   `gate` that is not `before`/`after`, a list key holding a
                   scalar. Reporting these as `missing_key` would send the
                   author looking for an absent key that is right there.
  `missing_goal` — no `GOAL.md`. §2 makes it the epic body the plan reviewer
                   checks the wave against; without it review compares tasks
                   to tasks, which is the failure that section exists to stop.

Fail direction (AGENTS.md, "Fail direction"): every guard here fails
*closed**. This runs before a branch exists, which is the cheap moment to
stop bad work, and the cost of a wrong refusal is one edit to a markdown file.

### `scripts/wave-loader.mjs`: `export const FRONTMATTER_KEYS = [...REQUIRED_KEYS, ...OPTIONAL_KEYS];`

The closed set: anything else is `unknown_key`.

### `scripts/wave-loader.mjs`: `export const TASK_STATUS = "ready-for-agent";`

The only `status` a task file may carry. §1: the executor is the runner's `implementer` role.

### `scripts/wave-loader.mjs`: `const CRITERIA = /^##[ \t]+Acceptance criteria[ \t]*$/im;`

§1's `no_criteria`, which the closeout verifier depends on existing.

### `scripts/wave-loader.mjs`: `const ownKey = (path) => {`

Two spellings of one file are one claim, and collision has to see that or a
pair that races is admitted: `Sources/Feature/` and `Sources/Feature`,
`./docs/x.md` and `docs/x.md`, `a/../b` and `b`. Normalised by hand rather
than through `node:path` because this stays pure — there is no root to
resolve against, and `path.normalize` is platform-dependent about separators.
`..` is resolved rather than refused here; a path that escapes the root is
already a separate refusal.

### `scripts/wave-loader.mjs`: `export const ownsOverlap = (left, right) => {`

§1: collision is directory-prefix aware. `Sources/Feature/` and
`Sources/Feature/View.swift` collide; `Sources/A/` and `Sources/B/` do not.

The comparison is per SEGMENT, not per character, and it is `lib.mjs`'s
`ownsOverlap`: the scheduler's `owns` filter asks the same question of the
same claims, and two answers to one question is how a directory loads clean
and races anyway. Normalisation stays here — `ownKey` is about the two
spellings of one path a markdown author types, which the scheduler never
sees, and `lib`'s half is about the region a pattern covers.

The two halves disagree in exactly one place, and this is where that is
decided: a claim that normalises to the empty key (`.`, `a/..`, `""` — the
whole repo) makes `lib.ownsOverlap` fail CLOSED and answer "overlaps
everything". Held at the loader's own direction instead, which is that such
a claim collides with nothing.

That claim is now `owns_root`, so no ACCEPTED directory can reach here with
an empty key — but the divergence is still load-bearing, because a REFUSED
one can. The loader collects every problem in one pass rather than stopping
at the first, so the collision loop below still runs over a directory whose
`owns_root` already fired. Deferring to `lib`'s fail-closed answer there
would report one break as two codes, and send an author who typed `.` off
hunting a collision with a sibling that is not the mistake they made. One
break, one code, which is what makes the fixture table readable.

### `scripts/wave-loader.mjs`: `const ownsEscapes = (path) => {`

Absolute, or climbing out of the repo root with `..`. Walked segment by
segment rather than resolved against a real path, because the loader is pure
and has no root to resolve against — and because `a/../../b` escapes even
though it never starts with `..`.

### `scripts/wave-loader.mjs`: `const claimsRepoRoot = (path) => ownKey(path) === "";`

Claims the repository itself: an entry that normalises away to nothing (`.`,
`./`, `""`, `a/..`). §1's other `owns` codes all read the entry as typed;
this one reads what it MEANS, which is every file in the repo. Such a task
races every sibling — and `owns_collision` cannot say so, because a claim on
everything overlaps each sibling individually and the author would get one
refusal per pair naming paths they never wrote.

`owns_glob`'s neighbour, deliberately: `**` is the same claim spelled with a
glob, and that one `owns_glob` already refuses.

### `scripts/wave-loader.mjs`: `const transitiveDeps = (tasks) => {`

Every id each task transitively depends on. A fixpoint rather than a DFS on
purpose: it terminates on a cyclic graph, so `owns_collision` is still
reported for a directory that also has a `cycle` and the author fixes both in
one pass instead of two.

### `scripts/wave-loader.mjs`: `const findCycles = (tasks) => {`

DFS over dependency edges, reporting the real cycle path — "a cycle exists"
is not actionable on an eight-task graph. Same shape as `findCycles` in
epic-spec.mjs, over `dependsOn` instead of `depends_on`.

### `scripts/wave-loader.mjs`: `if (!edges.has(next)) continue;`

dangling; reported separately

### `scripts/wave-loader.mjs`: `const key = [...path.slice(0, -1)].sort().join(",");`

Sorted so every rotation of one cycle collapses to one key: a 3-cycle
is reached from all three of its nodes and would otherwise read as
three separate problems to fix.

### `scripts/wave-loader.mjs`: `const readTaskFile = ({ name, text, status }, fail) => {`

Parse one task file. Collects every problem in it rather than throwing on the
first: an author who fixes one key per run of the loader fixes six keys in six
runs, and the whole point of a load-time refusal is that it is cheap.

### `scripts/wave-loader.mjs`: `at("owns_empty", "owns", '${name}: \'owns\' is absent — a task with no owned paths claims nothing, and collision checking has nothing to check');`

Absent is BOTH `missing_key` (reported above) and `owns_empty`: §1 defines
`owns_empty` as "`owns` is absent or empty", and an author reading a bare
`missing_key` learns nothing about why this key in particular is fatal.

### `scripts/wave-loader.mjs`: `if (ownsEscapes(path)) {`

Escape is asked first, and `owns_root` is its `else`. `/` is the one
entry both descriptions fit — absolute, and normalising to nothing —
and `owns_escape` is the older and the more specific reading of it, so
it keeps that input rather than the two codes both firing on one break.
Neither subsumes the other: leaving the repo root and claiming it are
different mistakes with different fixes.

### `scripts/wave-loader.mjs`: `if (!CRITERIA.test(split.rest)) {`

Tested against the whole file below the frontmatter, not against `body`: a
file with no `# ` heading has an empty body, and checking `body` would
report `no_criteria` on top of `no_title` for one missing `#`, sending the
author to add a section that is already there.

### `scripts/wave-loader.mjs`: `at("no_criteria", null, '${name}: no \'## Acceptance criteria\' section — without one the closeout verifier reviews the diff against itself');`

Load-bearing, not pedantic: a task with no criteria section makes the
closeout verifier diff-only, and it then reviews the code against itself.

### `scripts/wave-loader.mjs`: `status: status === "done" ? "done" : "todo",`

Which of the two directories the file was read from. STATUS, NOT
MEMBERSHIP: it never reaches the DAG, so a task's edges resolve across
the split and the graph is byte-identical whichever side each file sits
on. It exists for two things only — the `duplicate_id` message, which is
unreadable when both spellings are the same basename, and the human
rendering of `afk wave validate`.

### `scripts/wave-loader.mjs`: `export const loadWaveDag = ({ goal, files, waveId = "wave", defaultChecks = [] }) => {`

The pure core. Directory contents in; the §2 DAG out, or the refusals.

@param {object} input
@param {string|null} input.goal `GOAL.md`'s text, or null when it is absent
@param {{name: string, text: string}[]} input.files `tasks-todo/*.md`
@param {string} [input.waveId] the wave's id and branch. The driver supplies
  `wave-NN`; `afk wave validate` has no wave number and validates the whole
  directory, so it leaves this at `wave`.
@param {string[]} [input.defaultChecks] the project's `defaultChecks`, or `[]`
  when there is no `.afk-setup/config.yaml` at all. Whether the list is empty
  because the config has no key, because it sets an empty one, or because
  there is no config, is not a distinction worth drawing — the lane is
  ungateable either way, the same rule `epicToDag` and `normalizeDag` apply.
  `afk validate` tolerates a missing config so it stays useful in an unwired
  repo; this deliberately does not, because §2's guarantee is that any graph
  this PRINTS is one `normalizeDag` accepts, and `normalizeDag` throws on a
  task with no checks.
@returns {{ok: true, dag: object}|{ok: false, refusals: object[]}}

### `scripts/wave-loader.mjs`: `message: 'tasks-${task.status}/${task.file} and tasks-${first.status}/${first.file} both claim id \'${task.id}\'',`

The directory is named because the two files may be the same basename
on either side of the todo/done split, and "x.md and x.md both claim
id x" sends an operator hunting a second file that does not exist.

### `scripts/wave-loader.mjs`: `message: '${file}: dependency cycle: ${cycle.join(" → ")}',`

The file leads, like every other refusal: a cycle is the one problem
that belongs to several files at once, and an operator still has to
open one of them first.

### `scripts/wave-loader.mjs`: `const reach = transitiveDeps(tasks);`

--- cross-file: owns -----------------------------------------------------
Two tasks may share a path when one transitively depends on the other: that
is a sequencing decision the author made, not a mistake.

### `scripts/wave-loader.mjs`: `const done = tasks.filter((task) => task.status === "done").map((task) => task.id);`

Alongside the DAG, never inside its enumerable shape: the graph must not
change when a file moves, but the wave driver still needs the filesystem's
done bit when it cuts a resumed frontier. Non-enumerable keeps JSON output,
plan review and the existing graph-equality contract unchanged.

### `scripts/wave-loader.mjs`: `epic: { id: waveId, title: goalHeading[1], body: goal.slice(goalHeading.index) },`

`body` is the half of §2's guarantee the title alone does not keep:
GOAL.md is what the plan reviewer checks a wave AGAINST, and
`auditFindings` drops any `unsatisfied_criterion` whose quote does not
appear verbatim in the epic body — so a DAG carrying only the title
makes every criterion finding undroppable-in-reverse: none can ever be
kept, and the one class of finding that predicts a green run producing
the wrong artifact is silently disabled. Sliced from the heading down,
verbatim, exactly like a task's own `body`.

### `scripts/wave-loader.mjs`: `checks: [...(task.checks ?? fallback)],`

Resolved here rather than left to `normalizeDag`, so `--dag=` and the
driver see the same commands this printed.

### `scripts/wave-loader.mjs`: `export const readWaveDirectory = (dir, options = {}) => {`

The filesystem edge. Reads, and does nothing else — no git, no writes.

BOTH SIDES OF THE SPLIT. `tasks-done/` is where the driver files a task's
file once the wave that passed it merged (§1), and the two directories are
one graph: a `blocked_by` edge naming a task whose file has moved must keep
resolving, or the first merged wave would make the directory unloadable with
a `dangling_edge` for every dependent — and a run that had merged two waves
could then never be resumed, which is the failure the wave log exists to
prevent. The split is STATUS, not membership.

Merged and sorted as ONE list rather than todo-then-done, so the DAG's task
order — which is what `waveFrontier`'s cap slices, and what makes a replayed
wave pick the same tasks as the one it replaces — does not shift as files
move between the directories.

Either side may be absent. `tasks-done/` does not exist until the first wave
merges, and `tasks-todo/` stops existing once the last file leaves it, since
git does not track an empty directory. Only the absence of both is a
directory that is not a wave directory.

@throws {Error} when the directory itself is not a wave directory

### `scripts/wave-loader.mjs`: `export const renderWaveDag = (dag, done = []) => {`

The accepted graph, for a human.

`done` is the ids already filed under `tasks-done/`. Marked rather than
hidden: they are still in the graph and still satisfy their dependents' edges
— a `validate` that printed seven tasks with five of them long since merged,
and said nothing about it, would tell an operator the same untruth the file
tree told before it started moving anything.
