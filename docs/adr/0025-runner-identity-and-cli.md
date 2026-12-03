# Runner identity, entry points and argv

Where the runner lives, which version it reports, how a CLI decides it was invoked directly, and how subcommand argv is checked (`scripts/lib.mjs`).

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/lib.mjs`: `import { parseYamlSubset } from "./epic-spec.mjs";`

The config is YAML; `epic-spec.mjs` imports nothing, so this cannot cycle.

### `scripts/lib.mjs`: `export const runnerRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");`

Where the runner itself is installed, as opposed to the project it is run
against. `root` is the project; this is the checkout holding `prompts/`,
`plugin-roles.yaml` and `scripts/`. Kept here because three modules need it
and three copies of the same `fileURLToPath` dance is how they drift.

### `scripts/lib.mjs`: `export const RUNNER_VERSION = "2.0.0";`

The version of THIS RUNNER — the orchestrator, its report shapes, its config
semantics and its CLI. Deliberately NOT `SPEC_VERSION` in epic-spec.mjs, which
versions the `afk:` block inside an epic issue body and is a different thing on
a different clock. v2 changed how the runner reads `maxParallel` and what it
writes into its reports; it changed nothing about the block an epic author
types, so every version-1 epic still validates. Bumping the two together would
refuse every existing epic in every repo for no reason. See CHANGELOG.md.

### `scripts/lib.mjs`: `export const isMainModule = (metaUrl) => {`

Is this module the file `node` was actually invoked with?

Every CLI in this repo used to gate its argument parsing on
``import.meta.url === `file://${process.argv[1]}` ``. That looks equivalent
and is not: it compares two *spellings of a path*, and a script reached
through a symlink is spelled two ways. macOS `/tmp` → `/private/tmp` is the
everyday case — `node /tmp/checkout/scripts/epic.mjs epic 255` loads the
module, fails the string comparison, never runs the CLI block, and exits 0
having printed nothing. That reads as a command that did nothing rather than
one that never started, which is a debugging cycle every time.

`realpathSync` on both sides compares the file, not the route taken to it.

Returns false rather than throwing in the two cases where there is no
comparison to make: no `argv[1]` at all (`node -e`, `node --eval`), and a path
that cannot be resolved. Neither can be the entry point, and a helper that
throws while deciding whether to start a CLI is worse than the bug it fixes.

@param {string} metaUrl the caller's `import.meta.url`

### `scripts/lib.mjs`: `export const currentRepo = (root) => {`

`owner/name` for the checkout at `root`, or null when `gh` cannot say.

One definition, because three files needed it and two had already grown their
own copy (docs/findings.md 5.4 is the same lesson about AUTH_ERROR_RE).

### `scripts/lib.mjs`: `export const die = (message) => {`

Stdout, not stderr: a supervising agent reads stdout, and a refusal it never
sees is a command that declined with no reason. Exit 1 is unchanged.

### `scripts/lib.mjs`: `export const parseArgv = (argv, accepted, { command = "" } = {}) => {`

Parse a subcommand's argv tail against the flags that subcommand accepts, and
refuse anything else by name.

The runner used to forward argv to a subcommand script verbatim, so a typo
reached a script that never looked for it and was silently ignored:
`--worktreee`, `--bas=main` and `--jsonn` all ran happily, the operator's
intent dropped, the only evidence the result being wrong. This is the same
class of silence as a wrong base branch, and the fix is the same shape — fail
loud, naming both the flag typed and the flags that exist.

Value binding stays with each script, deliberately. `--repo owner/name` and
`--repo=owner/name` are both live in this runner, and the space form is
ambiguous with a positional (`afk epic --worktree 27`); every script already
resolves that ambiguity its own way, and re-deciding it here would change
behaviour this parser exists only to guard. So a space-form value stays in
`positional` and `flags` records the flag as `true`.

@param {string[]} argv          the argv tail, command word already removed
@param {Iterable<string>} accepted  flag names WITHOUT the leading `--`
@param {{command?: string}} [options]  the subcommand's name, for the message
@returns {{flags: Record<string, string|true>, positional: string[]}}

### `scripts/lib.mjs`: `if (!arg.startsWith("--")) {`

Only `--name` is a flag here. A bare `-` or `-v` is left to the script:
this runner has no short options, and treating one as a flag would refuse
arguments that work today.
