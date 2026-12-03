# 0407 Epic validation and its tests

This records the decisions pinned by the tests of epic validation: the `afk:` block parser and its refusals, the DAG bridge and restart shape guard, max_parallel, the criteria and ticket lints, checkPaths and scope clashes, and `afk stack lint`. The entries come from `scripts/epic.test.mjs`, `scripts/epic-spec.test.mjs`, `scripts/criteria-lints.test.mjs` and `scripts/stack-lint.test.mjs`. Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/epic.test.mjs`: `import test from "node:test";`

scripts/epic.test.mjs — the parser → DAG bridge and the restart shape guard.

Two seams, both pure, both TDD'd:
  1. epicToDag(spec, issues, config) — the only place the `afk:` block becomes
     something runAuto understands. Wave 1 shipped a parser with zero
     importers; this is what proves the two halves compose.
  2. graphShapeHash(dag) + describeShapeChange(before, after) — failure mode 4
     in docs/epic-schema.md. A child issue closed mid-run must stop the runner.

No network. The `owner/atlas-workspace#255` fixture below carries the real
issue numbers (#256–#261) and a hand-written `afk:` block; the epic itself has
no block and is never edited.

### `scripts/epic.test.mjs`: `const SPAWNED_CHILD_PORT = String(await freePort());`

One port for this file's spawned children, taken from the OS at load.
The call sites are synchronous `spawnSync` helpers, so the await is hoisted.

### `scripts/epic.test.mjs`: `const thrownBy = (fn) => {`

node:test's assert.throws returns undefined, and every assertion below is
about *which* task id the refusal names.

### `scripts/epic.test.mjs`: `` const spec = blockOf(`afk: ``

The two gates are opposites in when they stop the run: `before` holds the
task back until a human releases it, `after` runs the task unattended and
holds the EPIC back until a human accepts it. Conflating them would run a
gate: after task's work behind a gate that nothing releases.

### `scripts/epic.test.mjs`: `const plain = { tasks: [{ id: "204", dependsOn: [] }] };`

The field is written key-only-when-true so that adding it refuses no run
that was already in flight. Removing a gate mid-run must still be refused.

### `scripts/epic.test.mjs`: `const error = thrownBy(() => epicToDag(SPEC, ISSUES, { maxParallel: 2 }, EPIC));`

A task whose resolved checks list is empty merges having run nothing. A
missing `defaultChecks` key and an explicit empty one leave the lane
equally ungated, so both refuse — matching normalizeDag in auto.mjs.

### `scripts/epic.test.mjs`: `assert.equal(effectiveMaxParallel({ maxParallel: 5 }, { max_parallel: 3 }), 3);`

docs/epic-schema.md:53. Applied nowhere before this.

### `scripts/epic.test.mjs`: `const cores = cpus().length;`

Four independent roots against maxParallel 2 left a lane idling 34 minutes
waiting for a slot it never needed. The config value is a project-wide
default, not a per-epic decision; the epic's own max_parallel still is.

### `scripts/epic.test.mjs`: `assert.equal(effectiveMaxParallel({ maxParallel: 5 }, {}, roots(2)), 5);`

Never lowers: a config above the root width is left alone.

### `scripts/epic.test.mjs`: `assert.equal(effectiveMaxParallel({ maxParallel: 1 }, {}, roots(cores + 8)), cores);`

Never above this machine's cores.

### `scripts/epic.test.mjs`: `assert.equal(effectiveMaxParallel({ maxParallel: 5 }, { max_parallel: 2 }, roots(4)), 2);`

An explicit epic max_parallel is a deliberate lever and still wins.

### `scripts/epic.test.mjs`: `const before = shapeDag([`

A retitled issue must not halt a six-hour run.

### `scripts/epic.test.mjs`: `const live = shapeDag([`

.afk/state.json stores dagShape(dag), which carries `title` too. The restart
comparison hashes one against the other, so they must agree.

### `scripts/epic.test.mjs`: `` const withCriteria = (body) => `${body}\n\n## Acceptance criteria\n\n- The binding fires\n`; ``

---------------------------------------------------------------------------
The full validate path, against the real owner/atlas-workspace#255 shape
---------------------------------------------------------------------------

### `scripts/epic.test.mjs`: `` const withCriteria = (body) => `${body}\n\n## Acceptance criteria\n\n- The binding fires\n`; ``

Real epic, real open sub-issues. #255 carries no `afk:` block and is not
edited by this build; the block below is hand-written here so the full path
can be exercised against real issue numbers offline.

### `scripts/epic.test.mjs`: `children: [`

Every child states criteria, because a child that states none is now a
validation error in its own right — see `no_acceptance_criteria`.

### `scripts/epic.test.mjs`: `const flat = {`

The raise has to reach report.effectiveMaxParallel, because that is the only
value handed to runAuto (`config: { ...config, maxParallel: ... }`), and
maxParallel is read once at process start — it cannot be corrected mid-run.

### `scripts/epic.test.mjs`: `test("a criterion naming a path builders may edit is not unsatisfiable", () => {`

--- a ticket the runner would revert its way out of ------------------------
Epic #3's #18 required a new `scripts/test-judgement.ts` "added to the `test`
script in package.json". The builder did exactly that, the runner reverted the
wiring as a manifest edit, the OLD chain ran green and the task was marked
`passed` over a file that had never executed. `revertedProtected` recorded it
and nothing read it. The narrowed revert fixes the package.json case; every
other protected path is still an acceptance criterion no lane can satisfy, and
validate is where that costs nothing to find.

### `scripts/epic.test.mjs`: `assert.deepEqual(`

`package.json`'s `scripts` block is the motivating case and is now ALLOWED,
so the ticket that started all this validates clean.

### `scripts/epic.test.mjs`: `assert.deepEqual(`

Until a project narrows the allowance away, at which point it is back.

### `scripts/epic.test.mjs`: `assert.deepEqual(`

Prefixes count: `.afk-setup/` and `.claude/` are whole directories.

### `scripts/epic.test.mjs`: `assert.equal(criteriaSection("Just a paragraph about AGENTS.md.\n"), null);`

No section is not an empty section: the caller has to tell "named in the
criteria" from "we cannot see any criteria", because only the first blocks.

### `scripts/epic.test.mjs`: `assert.equal(criteriaSection("## Acceptance criteria\n\n"), null);`

Regression: the #29 guard fires on `criteria === null`, but a heading with
nothing under it returned "" (truthy), so a blank `## Acceptance criteria`
sailed straight through the guard meant to catch an unauditable ticket.

### `scripts/epic.test.mjs`: `assert.match(refusal.message, /protectedEdits/);`

Both remedies, because either can be the right one: rewrite the ticket, or
let builders make that edit.

### `scripts/epic.test.mjs`: `const epic = {`

"follow the conventions in AGENTS.md" is an ordinary thing for a ticket to
say, and hard-failing the whole epic over a pointer would make `afk validate`
something people work around. It still gets said out loud — the mention is
reported, the run is not stopped.

### `scripts/epic.test.mjs`: `test("a child with no acceptance criteria is a validation error", () => {`

--- a ticket with nothing to check against --------------------------------
#169 shipped a comment-only diff and passed every gate honestly, because its
child stated no criteria: with none, the closeout verifier says so itself and
reviews the diff against itself. Validation is the last moment that costs a
ticket edit rather than a billed run.

### `scripts/epic.test.mjs`: `assert.match(refusal.message, /Acceptance criteria/i);`

Both headings, so the fix is the message rather than a trip to the parser.

### `scripts/epic.test.mjs`: `const withBare = {`

A third child states nothing, so the assertion below is about a rule that
discriminates rather than a rule that never fires.

### `scripts/epic.test.mjs`: `const ESCAPE_HATCH =`

--- the `or` that let #169 pass -------------------------------------------
#169's criterion said duplication must be "accepted with a stated reason or
avoided by design". The lane took the second branch, shipped a comment-only
diff, and passed every gate honestly. A top-level `or` in a criteria bullet is
an escape hatch; it is put in front of a human, never used to refuse an epic.

### `scripts/epic.test.mjs`: `assert.ok(flagged.warnings.some((entry) => entry.code === "criterion_escape_hatch"));`

The bullet did fire the warning, so the two assertions above are about a
rule that ran and stayed out of the way rather than one that never ran.

### `scripts/epic.test.mjs`: `const bare = validateEpic({`

Control: the same bullet with the `or` outside the backticks does warn, so
this is a rule that discriminates rather than one that never fires.

### `scripts/epic.test.mjs`: `const report = validateEpic({`

The run-time half of a check whose setup-time half is prose. The step that
writes `roles:` fires on the repo already having `.afk-setup/` or `.afk/` —
which a repo being set up for the first time does not, by definition — so
the skip is silent and nothing downstream complains: a lane with no skill
grounding runs fine and merely invents names that fail as "no such skill".

A WARNING. Four repos in this estate run today in exactly this state
(NoteBoard1, quillnote, riverbend, trip-journal-demo), so refusing would
break four working repos to enforce a preference.

### `scripts/epic.test.mjs`: `const report = validateEpic({ epic: ATLAS_EPIC, config, branchStatus: noBranch, hasFeatureMap: false });`

Verifier Step 1d reads the feature map and skips without one, so a repo
with none runs every lane with no journey check at all (docs/headless-core.md).

### `scripts/epic.test.mjs`: `const repo = fixtureRepo({ maxParallel: 1, defaultChecks: ["npm test"] });`

Regression: scripts/run.mjs read the DAG straight off disk and called
`task.allowedPaths.join(' ')`, which is a TypeError on exactly the shape the
`afk:` block produces. It now goes through normalizeDag like the run does.

### `scripts/epic.test.mjs`: `const fakeClaudeBin = (() => {`

Every task in these fixtures is human-gated, so no builder ever spawns — but
runAuto's preflight still probes the login before it schedules anything. A
stub `claude` that exits 0 keeps these tests hermetic and offline. Under
`--runtime=herdr` the preflight also asks `herdr status server` (#180); the
stub answers that one call, so the result does not depend on whether this
host has a herdr server up.

### `scripts/epic.test.mjs`: `const runAutoIn = (repo, dag, extraArgs = []) => {`

Spawned rather than imported, as scripts/selftest.mjs does: runAuto starts a
dashboard and installs signal handlers, both of which belong to a process.

### `scripts/epic.test.mjs`: `PORT: SPAWNED_CHILD_PORT,`

Never 4041: a dashboard the developer already has open refuses the run.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo(RUN_CONFIG);`

docs/epic-schema.md failure mode 4. A closed child must stop the runner, not
silently orphan a lane.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo(RUN_CONFIG);`

A retitled issue must not halt a six-hour run.

### `scripts/epic.test.mjs`: `const second = runAutoIn(repo, dag);`

A restart that supplies nothing keeps them: the persisted string is truth.

### `scripts/epic.test.mjs`: `const third = runAutoIn(repo, dag, ["--instructions=Something else"]);`

A restart that supplies a different string is a mid-run spec change, and is
refused for the same reason a changed graph is.

### `scripts/epic.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-symlink-"));`

The bug: `import.meta.url === `file://${process.argv[1]}`` compares two
spellings of a path, and node resolves the main module's realpath while
argv[1] keeps whatever the caller typed. Through a symlink — macOS
`/tmp` → `/private/tmp` is the everyday one — the comparison fails, the CLI
block never runs, and the process exits 0 having printed nothing. That reads
as a command that did nothing rather than one that never started.

Fixed by `isMainModule` in scripts/lib.mjs, which realpaths both sides.
Asserted per file rather than once, because the guard is copied per file.

### `scripts/epic.test.mjs`: `const cores = cpus().length;`

MAX_PARALLEL_CEILING is a portable typo guard and knows nothing about the
host. This is the layer that does. A warning rather than an error, because
over-subscribing is slow, not wrong — and because a failure that depends on
the machine you validate on is unreproducible by design.

### `scripts/epic.test.mjs`: `assert.equal(over, undefined);`

The epic's own max_parallel capped it back under the core count, which is
exactly what effectiveMaxParallel is for; then there is nothing to warn about.

### `scripts/epic.test.mjs`: `test("a ledger entry is committed to the branch even with no task verdict behind it", () => {`

---------------------------------------------------------------------------
The ledger as a branch artifact
---------------------------------------------------------------------------

docs/findings.md 2.3: `afk ledger add` wrote a file nothing ever committed,
so "on the feature branch" was true of the working tree only. The fixture
gitignores `.afk/`, which is the hostile half — a plain `git add` refuses an
ignored path, and a plain `git status` cannot even see it.

### `scripts/epic.test.mjs`: `const log = spawnSync("git", ["log", "--oneline"], { cwd: repo, encoding: "utf8" }).stdout;`

Every task here is human-gated, so nothing passed and no status flush was
owed: the ledger is the only reason a commit exists at all.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo(RUN_CONFIG);`

The dirty check is `git status`, not "the file exists" — otherwise every
scheduler turn would try to commit and the run would be one empty commit
per tick.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo({`

docs/findings.md 3.4. runAuto used to publish the flag as
`process.env.AFK_RUNTIME` so worker.mjs and integrate.mjs could read it —
and every child process the runner spawns inherited it, including the
project's checks. In THIS repo the baseline check is its own selftest, whose
happy-path test calls runBuilder: under an inherited AFK_RUNTIME=herdr it
took the herdr path and failed, so `afk epic --runtime=herdr` could never
clear its own baseline. It read as a flaky test for weeks.

### `scripts/epic.test.mjs`: `const repo = fixtureRepo({`

docs/failure-modes.md R7 and R11. `runAuto`'s main loop had a `finally` and
no `catch`, so a throw exited the process with the reason on an uncaptured
stdout — and `agent-auto.log`, the file the runner exists to be read from
after you walk away, ended on a perfectly normal line. One run died that way
and was started again three hours later, identically, because the durable
log held no cause to act on.

`worktreeSetup.link` naming a missing path is the real shape of it: the
throw comes from the dispatch path, after the scheduler has logged a healthy
start.

### `scripts/epic.test.mjs`: `test("checkPaths keeps only tokens that look like paths, and finds nothing in a bare command", () => {`

---------------------------------------------------------------------------
The gate that measured a file no lane touched (epic 56, gitproj-demo)
---------------------------------------------------------------------------

### `scripts/epic.test.mjs`: `assert.deepEqual(checkPaths("npm test"), []);`

Silence is the default: `npm test` names no file, so nothing can be said
about what it covers. A warning on every project like that would be worse
than the bug it is chasing.

### `scripts/epic.test.mjs`: `assert.deepEqual(checkPaths("eslint --fix"), []);`

A bare filename with a source extension is a path; a bare word is not.

### `scripts/epic.test.mjs`: `assert.deepEqual(checkPaths("vitest run ./test/"), ["test"]);`

Globs and `./` prefixes normalise onto the directory they name.

### `scripts/epic.test.mjs`: `const noise = [`

Every string here reached a real epic's `claimedPaths` (#784, #896), where
`epicScopeClashes` compares it against every other live epic's claims: a
bare `p` overlaps any `p/…`.

### `scripts/epic.test.mjs`: `for (const word of noise) assert.deepEqual(checkPaths(word), [], word);`

And each noise string on its own, so no neighbour in the prose hides one.

### `scripts/epic.test.mjs`: `` assert.deepEqual(checkPaths("Owns `src-tauri/**` and `locales/*.json`."), ["locales", "src-tauri"]); ``

Across 62 real atlas-workspace bodies the first cut of the noise filter
dropped `locales/` 23 times and `src-tauri/` 17 times, and made
`unrelatedChecks` flag `vitest run test/unit/` as reaching nothing.

### `scripts/epic.test.mjs`: `` assert.deepEqual(checkPaths("a `<br/>` and a `/p/$projectId` link"), []); ``

The single-segment rule's other half: `<br/>` and `/p/$projectId` are the
same `x/` shape, and neither is followed by a glob or a closing backtick.

### `scripts/epic.test.mjs`: `` for (const text of ["`origin/`", "`feat/`", "`salvage/`", "`fix/`"]) { ``

Each of these is the single-segment `x/` shape before a backtick or a glob.

### `scripts/epic.test.mjs`: `assert.deepEqual(checkPaths("pnpm --filter @app/web test"), []);`

The same `@` rule in a check command, where it used to claim `app/web`.

### `scripts/epic.test.mjs`: `` assert.deepEqual(checkPaths("Everything in `scripts/` and `src-tauri/**`."), ["scripts", "src-tauri"]); ``

And the directories that shape exists for still count.

### `scripts/epic.test.mjs`: `const epic = {`

A task's `checks:` lives in the block. Counting the command it names as a
path the epic modifies would silence exactly the case this warning exists
for, so the block is cut out before the prose is read.

### `scripts/epic.test.mjs`: `assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["npm test"] }] }, modified), []);`

No path token: nothing is known about what the command covers.

### `scripts/epic.test.mjs`: `assert.deepEqual(`

One covering path in a list is enough; the gate reaches the change.

### `scripts/epic.test.mjs`: `assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["node src/greet.js"] }] }, []), []);`

No modified paths at all is no evidence, not evidence of nothing.

### `scripts/epic.test.mjs`: `const epic = {`

Epic 56 on gitproj-demo: four lanes, eight gates, every one of them
`node src/greet.js`, and no ticket touched src/greet.js. Everything passed
and the gate had no relationship to the change.

### `scripts/epic.test.mjs`: `const clashes = epicScopeClashes(["src/agents/list.tsx"], [{ id: "389", paths: ["**"] }]);`

The user's own note: a glob silently swallows a sibling's files. `[]` is no
evidence; `**` is the opposite of no evidence.

### `scripts/epic.test.mjs`: `assert.match(warning.message, /per file/i);`

The escape hatch, named the way `parallelism_raised` names `max_parallel`.

### `scripts/epic.test.mjs`: `const HERDR_EPIC = [`

--- Codex + herdr, refused before anything is spent ------------------------

The refusal itself is one exported function; what is worth an end-to-end test
is WHERE it lands. `afk-codex epic <n> --runtime=herdr` must exit non-zero
with no branch, no worktree and — the expensive one — no plan-review session.
Three failed starts on one live epic each paid for a plan review before the
run refused for a different reason; that is the cost this guards.

Offline: `gh` is a shell script on PATH ahead of the real one, and the agent
binaries are scripts that FAIL if anything ever runs them.

### `scripts/epic.test.mjs`: `for (const cli of ["claude", "codex"])`

Not a stub that answers — a tripwire. If any model call happens, the file
appears and the assertion below fails with the reason, rather than the run
quietly succeeding on a fake reply.

### `scripts/epic.test.mjs`: `for (const [backend, extra] of [["claude", ["--runtime=herdr"]], ["codex", ["--runtime=direct"]], ["codex", []]]) {`

The refusal is narrow on BOTH axes: it is about one backend and one
runtime, so neither of the other three combinations may be touched. Run
through the same CLI, and read how far each one got — a refusal for the
herdr reason is what must not appear.

### `scripts/epic.test.mjs`: `assert.match(said, /EPIC: dashboard port|plan review|VALIDATION|validation/i);`

It got past the runtime gate and into the real preflight, which is as
far as an offline fixture can go — the tripwire agents exit 1.

### `scripts/epic-spec.test.mjs`: `import { test } from "node:test";`

scripts/epic-spec.test.mjs — regression tests for the epic `afk:` block.
Run: node --test scripts/epic-spec.test.mjs
The block is a dependency graph, so every test here guards a silent
mis-schedule: a task id that stops matching, a dependency that points at
nothing, a cycle that deadlocks the ready queue, or a construct the parser
guessed at instead of refusing. Each test names the failure it prevents.

### `scripts/epic-spec.test.mjs`: `` const CANONICAL = ` ``

The shape docs/epic-schema.md runs its failure modes against:
204 → 205/206/207 → 208/209/210 → 211.

### `scripts/epic-spec.test.mjs`: `assert.equal(findEpicBlocks("# Epic\n\nno block here\n").length, 0);`

An epic missing its write-back step (coduo-tickets' easy-to-forget final
step) must refuse, not run zero tasks and report success.

### `scripts/epic-spec.test.mjs`: `hash: "feat/203#2",`

`#` only opens a comment after a space — otherwise a branch name loses
its tail and the run targets the wrong ref.

### `scripts/epic-spec.test.mjs`: `const error = errorFor("afk:\n  version: 1\n\ttasks: 1");`

Indentation is the whole structure here. A tab means guessing a width, and
a wrong guess reparents a task under the wrong key.

### `scripts/epic-spec.test.mjs`: `assert.match(`

Two `204:` entries would silently collapse to one task with one dep list.

### `scripts/epic-spec.test.mjs`: `assert.match(errorFor("afk:\n  version: 1\n  tasks:").message, /has no value/);`

`depends_on:` with nothing after it is null in YAML, which reads as "no
dependencies" — the exact silent mis-schedule this file exists to stop.

### `scripts/epic-spec.test.mjs`: `assert.throws(`

A sibling that dedents to a width no enclosing block uses would otherwise
be silently reparented — a task landing under the wrong parent.

### `scripts/epic-spec.test.mjs`: `const spec = parseEpicBlock(`

YAML hands back `204` (number) from depends_on and "204" (string) as a
mapping key. Unnormalised, `depends_on: [204]` matches no task key, the
dependency never resolves, and the task waits forever with no error.

### `scripts/epic-spec.test.mjs`: `const spec = parseEpicBlock(`

`007:` scalar-parsed would become 7 and quietly retarget another issue.

### `scripts/epic-spec.test.mjs`: `assert.deepEqual(`

Non-blocking: over-provisioning is a shape smell, not an error.

### `scripts/epic-spec.test.mjs`: `const self = minimal("", "    204:\n      depends_on: [204]");`

A self-edge is a cycle too, and reads as one.

### `scripts/epic-spec.test.mjs`: `assert.equal(byId["204"].blastRadius, 7);`

Failure mode 1: the root strands everything below it.

### `scripts/epic-spec.test.mjs`: `assert.match(toYamlSubset({ runtime: "herdr" }), /^runtime: herdr$/m);`

A word with no special meaning stays bare, or the config becomes unreadable.

### `scripts/epic-spec.test.mjs`: `const merged = { notes: "First plugin's note.\n\nSecond plugin's note." };`

`afk stack detect` joins one `notes` per plugin with a blank line between.
Emitted raw, the second line reparses as a key and the whole proposed
`roles:` block fails to load — it looked fine on screen.

### `scripts/epic-spec.test.mjs`: `assert.throws(() => toYamlSubset({ a: null }), /cannot render a:.*no null/);`

Loudly, at the point of writing. The alternative is text that looks like
YAML and throws at load, far from the code that produced it.

### `scripts/epic-spec.test.mjs`: `const config = { worktreeSetup: { link: [], copy: [], run: [] } };`

`worktreeSetup: { link: [], copy: [], run: [] }` is the shipped config.

### `scripts/criteria-lints.test.mjs`: `import test from "node:test";`

scripts/criteria-lints.test.mjs — the four ticket lints, driven through
`validateEpic` the way `afk validate` runs them. See docs/validate-lints.md.

### `scripts/criteria-lints.test.mjs`: `const HARBOUR_492 =`

harbour #492's acceptance-criteria line, verbatim from the ticket text.

### `scripts/criteria-lints.test.mjs`: `const epicOf = ({ children, stories = null, extra = [] }) => ({`

An epic of `children` (id → { body, gate }) with an optional user-stories
list and extra top-level block lines (`stops:`, `waivers:`).

### `scripts/criteria-lints.test.mjs`: `` const loose = ticket({ prose: ["Edit `src/db/schema.ts`."], prohibited: ["Do not touch `supabase/migrations/`."] }); ``

With no allowed-paths section, the body minus the prohibited section is scanned.

### `scripts/criteria-lints.test.mjs`: `assert.equal(doorHit("supabase/migrations", "supabase/migrations/001.sql"), true);`

A wildcard-free door is a directory too: a file inside it hits.

### `scripts/criteria-lints.test.mjs`: `const epic = epicOf({`

Snapshot taken from `validateEpic` at the base commit, before these lints.

### `scripts/stack-lint.test.mjs`: `import { test } from "node:test";`

scripts/stack-lint.test.mjs — `afk stack lint`, and the name resolution
`afk stack detect` now runs over its own proposal.

The property worth defending: a skill name that cannot load on this host is
REPORTED, and the report says which half failed. Five checkouts in this
estate hand agents eleven dead name-sites today, and nothing said so — the
config is committed, hand-edited, and had never been checked against a disk.

These tests move HOME, because the resolver reads the user's settings and the
`~/.agents/skills` store. `os.homedir()` follows $HOME on POSIX.

### `scripts/stack-lint.test.mjs`: `const installPath = join(home, ".claude", "plugins", "cache", key.split("@")[1], key.split("@")[0], "0.1.0");`

The version segment is deliberate: reading the plugin name off the cache
path gets "0.1.0", which is the mistake `installPath` exists to prevent.

### `scripts/stack-lint.test.mjs`: `for (const command of spec.commands ?? []) {`

The other two layouts a real plugin uses.

### `scripts/stack-lint.test.mjs`: `const elsewhere = mkdtempSync(join(tmpdir(), "afk-lint-other-"));`

The real case: `vercel@claude-plugins-official` is installed scope:project
against atlas-workspace, and four other repos name `vercel:*` skills.
"Is it installed" says yes on this host and is the wrong question.

### `scripts/stack-lint.test.mjs`: `const home = host({`

coduo-billing-infra names `stripe:explain-error`. The stripe plugin is
enabled there and installed user-scope — it simply has no skill by that
name. "Plugin missing" and "skill missing" need different fixes, so the
reason has to say which.

### `scripts/stack-lint.test.mjs`: `const home = host({`

`superwall@coduo-agents` is true in ~/.claude/settings.json and absent from
every repo's. A repo-only reading calls its skills dead.

### `scripts/stack-lint.test.mjs`: `const home = host({`

The repo wins on a key both scopes name — Claude Code's own precedence.

### `scripts/stack-lint.test.mjs`: `const home = host({ store: ["coduo-implement"] });`

harbour names a bare `vitest`. There is no such skill anywhere on this host.

### `scripts/stack-lint.test.mjs`: `const home = host();`

Four checkouts are in this state. "0 dead names" would read as healthy.

### `scripts/stack-lint.test.mjs`: `const home = host();`

The proposal is about to be pasted into a committed file. The catalogue it
comes from has shipped a name nothing can load before.

### `scripts/stack-lint.test.mjs`: `const home = host();`

voice-studio-website enables `react-doctor@coduo-agents`; nothing on this
host has ever installed it. "Install it" and "install it somewhere this
repo can see" are different fixes, so the reason has to tell them apart.

### `scripts/stack-lint.test.mjs`: `const home = host({`

Reproduced against the real cache before this was written: `codex` ships
skills/{codex-cli-runtime,...} AND commands/rescue.md, and both halves are
invocable. Knowing only the skills/ layout calls a working name dead, and a
false dead is the damaging direction — it makes a human delete a live entry.

### `scripts/stack-lint.test.mjs`: `const home = host({`

`claude-reflect` is exactly this shape: a root SKILL.md, a commands/ dir,
and no skills/ directory at all. It is healthy, not broken.

### `scripts/stack-lint.test.mjs`: `const home = host({`

Otherwise every name under a single-skill plugin resolves, and the branch
that was meant to stop false deads starts hiding real ones.

### `scripts/stack-lint.test.mjs`: `const home = host({`

coduo-swiftui-factory and quillnote each switch `pstack` off there and
nowhere else. A resolver reading two scopes reports it enabled.

### `scripts/stack-lint.test.mjs`: `const home = host();`

A half-deleted or half-synced store entry. Weakening this check to "the
directory exists" passed all ten of the first tests written here.

### `scripts/stack-lint.test.mjs`: `` test("`lint` exits non-zero on a dead name and zero on a clean one", async () => { ``

--- The CLI layer -----------------------------------------------------------

Everything above tests the module. None of it touches the verb split, the
`--json` branch or the exit code: inverting `process.exit(dead ? 1 : 0)` left
all fifteen green. A lint whose exit code is backwards reports success on
every broken repo and failure on every healthy one, and nothing would say so.

### `scripts/stack-lint.test.mjs`: `assert.match(run("--json", "lint").stdout, /"dead"/);`

A flag before the verb must not be read as the verb.

### `scripts/stack-lint.test.mjs`: `const home = host({`

`codex` ships eight commands; six carry `disable-model-invocation: true`
and are absent from a real session's skill list. Accepting commands/ in
3b88a86 made all eight resolve, so `codex:cancel` and `codex:transfer` —
the names most likely to be miscopied into an offer list — read alive.
Existence was the wrong test.

### `scripts/stack-lint.test.mjs`: `const home = host({ store: [] });`

A skill that DOCUMENTS the flag must not be mistaken for one that sets it.
Two shapes, and only the second pins the frontmatter parsing: an inline
mention is already excluded by the line-anchored match, but a fenced block
near the top puts the flag on a line of its own. A skill about authoring
skills is exactly where that happens.

### `scripts/stack-lint.test.mjs`: `const home = host({`

Two readings of "enabled" used to meet in one report and disagree.
coduo-swiftui-factory and quillnote each declare `pstack` in their committed
settings and switch it off in `settings.local.json`; detect proposed six
`pstack:*` skills and flagged all six dead, four lines apart in the same
output. A proposal that contradicts its own warning teaches the reader to
ignore one of them.

### `scripts/stack-lint.test.mjs`: `const home = host({`

The intersection must not become "propose nothing": the ordinary case is a
repo declaring a plugin that no later scope touches.

### `scripts/stack-lint.test.mjs`: `const home = host({`

The other half, and the reason `detect` does not simply use the three-scope
merge: `superwall` is on at user scope for every repo on this machine. It is
not any of their declarations, and proposing it everywhere is noise.
