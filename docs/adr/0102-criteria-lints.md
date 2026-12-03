# Ticket criteria lints

The ticket lints `afk validate` runs (`scripts/criteria-lints.mjs`), moved from its comments. The user-facing account of each lint is `docs/validate-lints.md`; these are the code-level decisions. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/criteria-lints.mjs` — `import { checkPaths, criteriaSection } from "./epic.mjs";`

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

### `scripts/criteria-lints.mjs` — `const lines = (text) =>`

Trimmed, without the list marker or checkbox, so a message quotes the words.

### `scripts/criteria-lints.mjs` — `const without = (body, section) =>`

The body with one section cut out. `split/join` rather than an index, the
same way `epicModifiedPaths` cuts the `afk:` block out of the epic body.

### `scripts/criteria-lints.mjs` — `export const sectionNamed = (body, name) => {`

A `##`-style section's text by heading, up to the next heading of any level,
or null when the body has no such heading.

### `scripts/criteria-lints.mjs` — `export const humanLines = (text) => lines(text).filter((line) => HUMAN_PHRASES.test(line));`

The lines of `text` that hand a decision or an approval to a person.

### `scripts/criteria-lints.mjs` — `const NARROWED = /(?:^|[\s''"(])[\w./-]*(?:\.spec\.|\.test\.)[\w./-]*|(?:^|[\s''"(./])e2e\/[\w./-]+/i;`

A line naming one test file is about that file, whatever else it says.

### `scripts/criteria-lints.mjs` — `const baselineOnly = (config) => {`

The commands only the integrator's baseline runs: in `baselineChecks`, not in
`defaultChecks`. A command in both is a lane gate already and naming it is fine.

### `scripts/criteria-lints.mjs` — `applies: (task) => !task?.gate,`

A gated task's approval is what its gate is for.

### `scripts/criteria-lints.mjs` — `export const childLints = ({ id, body, task, config = null }) => {`

The line lints for one child. Errors for lines in its acceptance criteria,
one warning per lint for the same lines anywhere else in the body — a ticket
that describes a pattern would otherwise bury the report.
@param {{id: string, body: string, task: object, config: object|null}} input
@returns {{errors: object[], warnings: object[]}}

### `scripts/criteria-lints.mjs` — `export const citedStories = (body) => {`

The story numbers a child's `## User stories` section cites, or null when it
has no such section. `1–4, 7`, hyphen or en dash. An issue reference (`#190`,
`epic 190`, `issue 190`, `task 204`, `PR 198`) is not a story number.

### `scripts/criteria-lints.mjs` — `const text = section.replace(`

A reference and its whole list or range: "epics 190 and 191", "PRs 198, 199",
"task 204–206", "issue: 12". `[ \t]`, not `\s`: a reference never eats the next line.

### `scripts/criteria-lints.mjs` — `export const namedPaths = (body) => {`

The paths a task names: its `## Allowed paths` section, or, when it has none,
its whole body minus the `## Prohibited` section. A path a ticket forbids is
not one it will touch.

### `scripts/criteria-lints.mjs` — `export const doorHit = (glob, path) => {`

Does `path` hit the door glob `glob`? When the glob matches it, or when one
side's literal prefix contains the other's: `supabase/migrations/**` named in
a ticket reaches the scanner as `supabase/migrations`, which is the door's
own directory.

### `scripts/criteria-lints.mjs` — `if (door === named || door.startsWith('${named}/')) return true;`

The path covers the door: `src` or `src/billing` against `src/billing/**`.

### `scripts/criteria-lints.mjs` — `if (wildcard === -1) return named.startsWith('${door}/');`

The path sits inside a wildcard-free door: `supabase/migrations/001.sql`
against `supabase/migrations`.

### `scripts/criteria-lints.mjs` — `return wildcard > 0 && named.startsWith(glob.slice(0, wildcard));`

The path sits inside a globbed door's literal prefix: `.github/workflows/deploy`
against `.github/workflows/deploy*.yml`. Character-wise on purpose, so
`scripts/purge-` is inside `scripts/purge-*` and `scripts/build.mjs` is not.

### `scripts/criteria-lints.mjs` — `if (doors !== undefined && doors !== null) {`

Fails closed: a malformed `oneWayDoors` is an error, not "no doors", since
reading it as empty would let every path behind a door through ungated.

### `scripts/criteria-lints.mjs` — `export const epicLints = ({ epic, spec, config = null }) => {`

The epic-wide lints: user-story coverage and one-way doors.
@param {{epic: object, spec: object, config: object|null}} input `spec` has
  already passed `validateEpicSpec`
@returns {{errors: object[], warnings: object[]}}
