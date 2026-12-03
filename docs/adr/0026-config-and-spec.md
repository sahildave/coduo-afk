# Config, the spec DAG and task ids

How `.afk-setup/config.yaml` is read and validated, what shape the spec DAG takes at the runner boundary, and why task ids are strings (`scripts/lib.mjs`).

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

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
