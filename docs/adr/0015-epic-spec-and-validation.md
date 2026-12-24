# 0015: The epic spec, config and validation

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/criteria-lints.mjs`: `import { checkPaths, criteriaSection } from "./epic.mjs";`

scripts/criteria-lints.mjs — the ticket lints `afk validate` runs over every
child and once over the epic. Pure and offline: text in, findings out, in the
shape the validate report already uses (`code`, `taskId`, `message`).

Four rules that lived only in prose and kept breaking runs (docs/validate-lints.md):

  human_in_criteria        a lane told to wait for a person
  whole_suite_in_criteria  a lane told to run the integrator's whole suite
  story_not_cited          an epic user story no child carries
  one_way_door_ungated     a lane touching a path that cannot be taken back

The severity split is `protectedPathsNamed`'s: a line inside the ticket's
acceptance criteria binds the lane, so it is an error; the same line anywhere
else in the body may be context, so it is a warning.

### `scripts/criteria-lints.mjs`: `const lines = (text) =>`

Trimmed, without the list marker or checkbox, so a message quotes the words.

### `scripts/criteria-lints.mjs`: `const without = (body, section) =>`

The body with one section cut out. `split/join` rather than an index, the
same way `epicModifiedPaths` cuts the `afk:` block out of the epic body.

### `scripts/criteria-lints.mjs`: `export const sectionNamed = (body, name) => {`

A `##`-style section's text by heading, up to the next heading of any level,
or null when the body has no such heading.

### `scripts/criteria-lints.mjs`: `export const humanLines = (text) => lines(text).filter((line) => HUMAN_PHRASES.test(line));`

The lines of `text` that hand a decision or an approval to a person.

### `scripts/criteria-lints.mjs`: `const NARROWED = /(?:^|[\s''"(])[\w./-]*(?:\.spec\.|\.test\.)[\w./-]*|(?:^|[\s''"(./])e2e\/[\w./-]+/i;`

A line naming one test file is about that file, whatever else it says.

### `scripts/criteria-lints.mjs`: `const baselineOnly = (config) => {`

The commands only the integrator's baseline runs: in `baselineChecks`, not in
`defaultChecks`. A command in both is a lane gate already and naming it is fine.

### `scripts/criteria-lints.mjs`: `applies: (task) => !task?.gate,`

A gated task's approval is what its gate is for.

### `scripts/criteria-lints.mjs`: `export const childLints = ({ id, body, task, config = null }) => {`

The line lints for one child. Errors for lines in its acceptance criteria,
one warning per lint for the same lines anywhere else in the body — a ticket
that describes a pattern would otherwise bury the report.
@param {{id: string, body: string, task: object, config: object|null}} input
@returns {{errors: object[], warnings: object[]}}

### `scripts/criteria-lints.mjs`: `export const citedStories = (body) => {`

The story numbers a child's `## User stories` section cites, or null when it
has no such section. `1–4, 7`, hyphen or en dash. An issue reference (`#190`,
`epic 190`, `issue 190`, `task 204`, `PR 198`) is not a story number.

### `scripts/criteria-lints.mjs`: `const text = section.replace(`

A reference and its whole list or range: "epics 190 and 191", "PRs 198, 199",
"task 204–206", "issue: 12". `[ \t]`, not `\s`: a reference never eats the next line.

### `scripts/criteria-lints.mjs`: `export const namedPaths = (body) => {`

The paths a task names: its `## Allowed paths` section, or, when it has none,
its whole body minus the `## Prohibited` section. A path a ticket forbids is
not one it will touch.

### `scripts/criteria-lints.mjs`: `export const doorHit = (glob, path) => {`

Does `path` hit the door glob `glob`? When the glob matches it, or when one
side's literal prefix contains the other's: `supabase/migrations/**` named in
a ticket reaches the scanner as `supabase/migrations`, which is the door's
own directory.

### `scripts/criteria-lints.mjs`: `if (door === named || door.startsWith('${named}/')) return true;`

The path covers the door: `src` or `src/billing` against `src/billing/**`.

### `scripts/criteria-lints.mjs`: `if (wildcard === -1) return named.startsWith('${door}/');`

The path sits inside a wildcard-free door: `supabase/migrations/001.sql`
against `supabase/migrations`.

### `scripts/criteria-lints.mjs`: `return wildcard > 0 && named.startsWith(glob.slice(0, wildcard));`

The path sits inside a globbed door's literal prefix: `.github/workflows/deploy`
against `.github/workflows/deploy*.yml`. Character-wise on purpose, so
`scripts/purge-` is inside `scripts/purge-*` and `scripts/build.mjs` is not.

### `scripts/criteria-lints.mjs`: `if (doors !== undefined && doors !== null) {`

Fails closed: a malformed `oneWayDoors` is an error, not "no doors", since
reading it as empty would let every path behind a door through ungated.

### `scripts/criteria-lints.mjs`: `export const epicLints = ({ epic, spec, config = null }) => {`

The epic-wide lints: user-story coverage and one-way doors.
@param {{epic: object, spec: object, config: object|null}} input `spec` has
  already passed `validateEpicSpec`
@returns {{errors: object[], warnings: object[]}}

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

### `scripts/epic-spec.mjs`: `import { validateStops } from "./forecast.mjs";`

scripts/epic-spec.mjs — the `afk:` block on a GitHub epic: extract, parse,
validate, and measure. See docs/epic-schema.md ("Spec lives on the epic").

Self-contained on purpose: this runner ships with no package.json, so there is
no YAML library to reach for. What is here is a *strict subset* parser, not a
small YAML. Every construct outside the subset is refused by line number
rather than guessed at, because this block is a dependency graph — a parser
that quietly misreads `depends_on` schedules work in the wrong order and the
run looks healthy the whole time.

Deliberately NOT here: checking that a task key is a real open issue whose
parent is the epic, and checking whether `branch` already exists with
divergent history. Both need `gh` and `git`; docs/epic-schema.md lists them
under the same deterministic tier, but they belong to the layer that owns
those processes. Everything in this file is pure and offline.

### `scripts/epic-spec.mjs`: `const NULLISH = new Set(["null", "Null", "NULL", "~"]);`

---------------------------------------------------------------------------
YAML subset parser
---------------------------------------------------------------------------

Accepted: block mappings nested by space indentation; block sequences
(`- 204`) either indented under their key or at the key's own indent; inline
flow sequences (`[204, 205]`, `[]`); scalars — integers, floats, `true`/
`false`, single- and double-quoted strings, bare strings; `#` comments (whole
line, or trailing after a space); blank lines.

Refused, each naming its line: tabs in indentation, anchors/aliases (`&`/`*`),
tags (`!`), block scalars (`|`/`>`), flow mappings (`{}`), nested flow
collections, document markers (`---`/`...`), duplicate keys, mappings inside
block sequences, a key with no value (implicit null), inconsistent
indentation, unterminated quotes or flow lists, and unknown escapes.

### `scripts/epic-spec.mjs`: `const stripTrailingComment = (text) => {`

Only valid on text already known to hold no quotes. YAML needs the space
before `#`, otherwise `feat/203#2` would lose its tail.

### `scripts/epic-spec.mjs`: `const splitKey = (line) => {`

Keys keep their raw source text: `007:` must stay "007" and fail id
validation loudly, not become the number 7 and quietly retarget a task.

### `scripts/epic-spec.mjs`: `if (!isListItem(line)) break;`

a sibling mapping key ends the sequence

### `scripts/epic-spec.mjs`: `if (MAPPING_IN_LIST_ITEM.test(item)) {`

`key: value` inside a list item is a mapping in a sequence — the one YAML
shape this subset does not model, so it must be refused rather than
silently kept as the scalar string "key: value". Every exclusion in the
character class buys something: `"` and `'` keep a quoted scalar
(`- "note: see 204"`) a scalar, `[` keeps a flow sequence from reading as
a key, and `\s` keeps the key one token. The trailing `( |$)` is the
load-bearing part: a colon only opens a mapping when a space or the end
of the item follows it, so `- https://example.com` stays a URL instead of
being refused as a mapping called `https`.

### `scripts/epic-spec.mjs`: `map[key] = parseScalar(rest, line.lineNo);`

Scalar first: `key: |` or `key: &anchor` followed by an indented block
should report the construct it refuses, not the indentation it caused.

### `scripts/epic-spec.mjs`: `export const parseYamlSubset = (text, { lineOffset = 0 } = {}) => {`

Parse the strict YAML subset. `lineOffset` shifts reported line numbers so an
extracted fenced block can name lines in the original issue body.
@returns {object} a plain object/array/scalar tree
@throws {EpicSpecError}

### `scripts/epic-spec.mjs`: `export const findEpicBlocks = (issueBody) => {`

Every fenced block in a markdown body whose info string is empty/yaml/yml and
whose content declares a top-level `afk:` key.
@returns {{content: string, lineOffset: number, fenceLine: number}[]}

### `scripts/epic-spec.mjs`: `(label === "" || label === "yaml" || label === "yml") &&`

Matched on `afk:` in any form, not just a bare key: `afk: {…}` should
reach the parser and get "flow mapping is outside the subset", not the
misleading "there is no afk: block".

### `scripts/epic-spec.mjs`: `const normalizeSpec = (afk) => {`

Ids normalise to strings at the parse boundary. YAML hands back `204` as a
number from `depends_on` and "204" as a mapping key; that mismatch makes a
dependency look satisfied-by-nobody and strands the task with no error.

### `scripts/epic-spec.mjs`: `export const parseEpicBlock = (issueBody) => {`

Extract and parse the epic's `afk:` block.
@param {string} issueBody the epic issue body
@returns {object} the value of `afk:`, with task ids normalised to strings
@throws {EpicSpecError} when there is no such block, more than one, or the
  YAML falls outside the accepted subset

### `scripts/epic-spec.mjs`: `export const MIN_WAIVER_REASON = 10;`

`waivers:` maps a task id to why it may cross a one-way door without
`gate: before` (scripts/criteria-lints.mjs). Long enough to be a reason.

### `scripts/epic-spec.mjs`: `export const MAX_PARALLEL_CEILING = 32;`

A TYPO GUARD, not a capacity plan. This was flagged as an invented number, and
the resolution is to say plainly what it is rather than to derive it:

A validator must be machine-independent. Derive this from `os.cpus()` and the
same epic passes `afk validate` on a workstation and fails on a laptop, which
makes the spec unportable and the failure unreproducible — for a number that
is not the real limit anyway. The real capacity limit is applied downstream by
`effectiveMaxParallel` (scripts/epic.mjs), which takes the MINIMUM of this
epic's `max_parallel` and the machine's own `.afk-setup/config.yaml` `maxParallel`.
So a 32 here never means 32 lanes run; it means "a hand-typed number past this
is a slip, not an intention".

The machine-derived advice does exist, where the machine is actually known:
`afk validate` warns when the effective parallelism exceeds the host's cores.

### `scripts/epic-spec.mjs`: `export const DEEP_GRAPH_DEPTH = 3;`

Failure mode 1: depth amplifies a single failure. Past this, say so.

### `scripts/epic-spec.mjs`: `const INLINE_LIST_WIDTH = 78;`

Where an inline list stops being more readable than a block one. 78 so the
line still fits an 80-column terminal with a `# ` comment prefix, which is
how every optional key in the shipped config is written.

### `scripts/epic-spec.mjs`: `const FLOW_SAFE = /^[\w.:@/+-]+$/;`

Items that MAY render inline: no space, comma, bracket, quote or `#`.
`needsQuote` still has the final say — see the call site.

### `scripts/epic-spec.mjs`: `const findCycles = (ids, edges) => {`

DFS over dependency edges; a hit on a node already on the stack yields the
real cycle path. "a cycle exists" is not actionable on an eight-task graph.

### `scripts/epic-spec.mjs`: `if (!edges.has(next)) continue;`

dangling; reported separately

### `scripts/epic-spec.mjs`: `const key = [...path.slice(0, -1)].sort().join(",");`

Sorted so every rotation of one cycle collapses to one key. The DFS
reaches a 3-cycle from all three of its nodes and reports it as
a→b→c→a, b→c→a→b, c→a→b→c — three "errors" for one broken edge set,
which reads as three separate problems to fix. Drop the repeated
head (`slice(0, -1)`) first, or it weights one member twice.

### `scripts/epic-spec.mjs`: `depths.set(id, 0);`

guard: a cycle would otherwise recurse forever

### `scripts/epic-spec.mjs`: `export const validateEpicSpec = (spec) => {`

Deterministic validation of a parsed `afk:` block. Pure and offline — it does
not know whether a task id is a real open issue or whether `branch` exists.
@param {object} spec the object from `parseEpicBlock`
@returns {{ok: boolean, errors: {code: string, taskId: string|null, message: string}[],
           warnings: {code: string, taskId: string|null, message: string}[]}}

### `scripts/epic-spec.mjs`: `if (Object.hasOwn(task, "depends_on")) {`

`depends_on` may be omitted; absent means "no dependencies", which shows
up immediately as the task running in the first wave. The dangerous
default is the other direction, so nothing is inferred here.

### `scripts/epic-spec.mjs`: `const stops = validateStops(spec);`

`stops:` — the recorded answer per human stop (scripts/forecast.mjs). It is
a record, not graph shape: it never reaches the DAG or the shape hash.

### `scripts/epic-spec.mjs`: `export const graphMetrics = (spec) => {`

Pure graph math over `depends_on` — no agent, no tokens. Validate first;
this throws rather than guess on a graph that does not hold together.

depth = longest dependency chain from a root to this task.
blastRadius = how many tasks are stranded if this one fails, i.e. the size of
  its transitive dependent set, excluding itself (failure mode 1).

@param {object} spec the object from `parseEpicBlock`
@returns {{total: number, rows: {id: string, depth: number, blastRadius: number,
           total: number, dependsOn: string[], dependents: string[]}[]}}
@throws {EpicSpecError} on a dangling reference or a cycle

### `scripts/epic-spec.mjs`: `export const formatGraphMetrics = (metrics) =>`

Render `graphMetrics` output as the line docs/epic-schema.md quotes:
`204: depth 0, blast radius 7 of 8`.
@param {{rows: {id: string, depth: number, blastRadius: number, total: number}[]}} metrics
@returns {string} one line per task, newline-joined, no trailing newline

### `scripts/epic-spec.mjs`: `const YAML_RESERVED = new Set(["true", "false", "null", "~", "yes", "no", "on", "off"]);`

The inverse of `parseYamlSubset` over the shapes it can read, and it REFUSES
the rest rather than emitting text that parser would reject. Needed because
`afk stack detect` proposes a `roles:` block for a human to paste or a skill
to merge, and hand-built YAML strings drift from the parser they must satisfy.

The contract is one-directional and worth stating exactly: everything this
emits, `parseYamlSubset` reads back identically. It is NOT total over every
JS value — the subset has no `null`, no empty mapping, and no mapping inside
a list, so a tree containing one throws here, naming the path. That is the
whole point: the alternative is a `roles:` block that looks fine on screen
and fails at load, which is exactly what a multi-plugin `notes` join did
before this refusal existed.

Bare strings are the common case and stay unquoted. A string is quoted only
when leaving it bare would change its meaning on the way back in: empty,
leading/trailing space, a leading indicator character, an inline `#`, a `: `
that would read as a mapping, or a word the parser resolves to a scalar.

### `scripts/epic-spec.mjs`: `if (value === null || value === undefined) {`

`null` is not in the subset. Emitting the bare word would parse back as an
error, and emitting `""` would silently change the value.

### `scripts/epic-spec.mjs`: `export const toYamlSubset = (value, indent = 0, path = "") => {`

Render a tree as the strict YAML subset `parseYamlSubset` accepts.
@param {object|Array|string|number|boolean|null} value
@returns {string} newline-terminated YAML, or "" for an empty tree

### `scripts/epic-spec.mjs`: `if (isPlainObject(item) || Array.isArray(item)) {`

`parseSequence` rejects a mapping inside a block list, in either
spelling, so there is nothing correct to emit here.

### `scripts/epic-spec.mjs`: `if (Array.isArray(child)`

A short list of plain words goes inline. Block style is correct but
unreadable for `always: [implement, karpathy-guidelines]`, and this
file is edited by hand. Restricted to items that cannot contain a
delimiter, so the flow form round-trips without quoting rules.
`needsQuote` still governs: without it `["true"]` renders as
`[true]` and parses back as a boolean.

### `scripts/epic-spec.mjs`: `const childIndent = Array.isArray(child) ? indent : indent + 2;`

A sequence sits at the parent's own indent; the parser reads a `- `
at the key's column as that key's list.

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

### `scripts/lib.mjs`: `export const configPath = (projectRoot = root) =>`

The three sources of truth, none overlapping (docs/epic-schema.md):

  the epic + its children   WHAT to build, and in what order   (spec)
  .afk-setup/config.yaml    HOW this stack is verified         (stack)
  .afk/state.json           WHAT is happening right now        (runtime)

`.afk-setup/` is human-edited and committed; `.afk/` is machine state and
gitignored. Nothing crosses that line, which is why `.afk/` needs no
negation rule in a project's `.gitignore`.

The config is YAML rather than JSON because the shipped file carries every
optional key commented out, and JSON has no comments. It is parsed by
`parseYamlSubset` — the same hand-written parser the epic block uses, so the
runner stays dependency-free.

The runner only ever READS it — there is deliberately no `saveConfig`,
because a runner that rewrites its own config is how a failed run used to
leave the tree dirty.

The spec reaches the runner as an in-memory DAG, never as a file the runner
loads:

  { epic, branch, tasks: [
      { id, title, dependsOn, checks, allowedPaths, humanGated, body } ] }

`id` is the GitHub issue number, always as a STRING (see normalizeId).
`body` is the task's specification text — what used to be read out of
`planning/tasks/<id>.md`. Task records carry NO `status`: `.afk/state.json`
is the sole owner of lifecycle, so the spec and the run cannot disagree.

`epic` is `{ id, title }`, not a bare string. `scripts/runtime-herdr.mjs`
keys every visible herdr name off `epic.id` and degrades to the pre-epic
naming when it is absent — so a bare string does not throw, it just quietly
gives every lane the wrong name. `title` is a display label only.

`checks` and `allowedPaths` are OPTIONAL ON INPUT and RESOLVED AT THE
BOUNDARY: `normalizeDag` in `scripts/auto.mjs` fills `checks` from
`config.defaultChecks` and `allowedPaths` from `['**']` (repo-wide advisory
scope; v1 derives nothing — docs/epic-schema.md failure mode 2). Producers
of a DAG may omit them; every consumer past that boundary may assume both
are present and non-empty arrays. Nothing else in the runner is allowed to
re-guess a default, because the two call sites that did guessed differently
and one of them merged with no gate at all.

### `scripts/lib.mjs`: `const blank = text.split("\n").every((line) => {`

A file that is nothing but comments is a project taking every default —
which is what the shipped config looks like before anyone edits it.
`parseYamlSubset` calls a document with no content an error; here it is not.

### `scripts/lib.mjs`: `export const validateLandConfig = (config) => {`

The `land:` block: what `afk land` (scripts/land.mjs) reads. One key.

  ownerApproval   `required` (default): the owner's own approval on the PR.
                  `delegated`: the owner delegated non-epic merges for this
                  repo, so `afk land` skips that check (an owner request for
                  changes still blocks) and records the delegation on the PR.

@throws {Error} naming the key and what was wrong with it

### `scripts/lib.mjs`: `export const validateMergeChecksConfig = (config) => {`

The `mergeChecks:` block, read by scripts/merge-checks.mjs. A mapping by name, because `parseYamlSubset` refuses a mapping inside a block list. An unknown key in a check is an error: a misspelt `path:` would make the check apply to every PR.

### `scripts/lib.mjs`: `export const MERGE_CONFIG_KEYS = ["userFacing", "screenshotBaselines", "ci", "healthProbe", "author", "coAuthors"];`

The `merge:` block (#188): what the merge guardrails in
scripts/merge-guards.mjs read. Every key is optional; an unknown key is an
error, like every other block, because a misspelt `userFacng:` read as "not
declared" would change what a delegate may merge.

  userFacing           globs of paths a user sees
  screenshotBaselines  globs of the PNG baselines that cover them
  ci                   `required` (default) or `none`
  healthProbe          a shell command; exit 0 means healthy
  author               `{ name, email }`: `afk merge` merges locally as this
                       author instead of through `gh pr merge` (#212)
  coAuthors            `Name <email>` strings, one `Co-Authored-By:` trailer
                       each on that merge commit; needs `author`

@throws {Error} naming the key and what was wrong with it

### `scripts/lib.mjs`: `export const normalizeId = (id) => (id === null || id === undefined ? null : String(id));`

Task ids are strings, everywhere, from the DAG boundary inward.

The id is a GitHub issue number, so JSON and YAML hand it over as the number
`204` in a `tasks:` list but as the string `"204"` when it is an object key —
and `.afk/state.json` keys, `state.integrationQueue` entries and
`activeWorkers` keys are all object keys. One `204 !== "204"` is enough to
strand a task: the scheduler finds no state entry, seeds a second one, and
the lane never reaches integration. Normalise once, on the way in.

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

### `scripts/version.test.mjs`: `import { execFileSync } from "node:child_process";`

The version command exists to keep two clocks apart, so the test's job is to
prove they ARE apart: a runner version that moved to 2.x and an `afk:` block
spec version that did not. A test asserting only "prints something" would pass
just as happily on the bug this guards — the two bumped together, refusing
every version-1 epic in every consuming repo.

### `scripts/version.test.mjs`: `const claudeEnv = (() => {`

Drop any AFK_BACKEND the developer's shell exported: `afk` now honours it
(that is what the inheritance test below proves), so these Claude-expecting
assertions must pin the env rather than inherit it. Node stringifies an
`undefined` env value, so the key is deleted, not set to "undefined".

### `scripts/version.test.mjs`: `assert.equal(SPEC_VERSION, 1);`

Not `!== RUNNER_VERSION`: the point is the exact value. The `afk:` block
schema did not change on the v2 branch, so an epic written for v1 must
still validate. See CHANGELOG.md, "The runner is v2; the epic spec is not".

### `scripts/version.test.mjs`: `test("'afk-codex --version' exits 0 and names the Codex executable", () => {`

The second executable prints its own name and the same two clocks. Both
versions are the runner's, not a backend's: `afk-codex` is this runner
resolved against Codex, not a fork of it, and a divergent version number
would be the first sign that it had become one.

### `scripts/version.test.mjs`: `test("'afk' with AFK_BACKEND=codex inherited resolves the Codex backend", () => {`

AFK_BACKEND is the single source of backend selection. A nested `afk.mjs`
(a wave's `auto`, say) passes no backend to `main`, so it must inherit the
parent's choice from the environment rather than resetting to Claude — this
is the reset that made `afk-codex wave run` refuse a valid Codex login (#68).
The version line names the resolved executable, so it reads that inheritance
directly, and fails on the pre-fix hardcoded `backend = DEFAULT_BACKEND`.
