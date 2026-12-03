# The epic `afk:` block: YAML subset, validation and graph shape

Decisions in `scripts/epic-spec.mjs`, which extracts, parses, validates and measures the `afk:` block on a GitHub epic, moved from its comments. The user-facing schema is `docs/epic-schema.md`. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/epic-spec.mjs` — `import { validateStops } from "./forecast.mjs";`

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

### `scripts/epic-spec.mjs` — `const NULLISH = new Set(["null", "Null", "NULL", "~"]);`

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

### `scripts/epic-spec.mjs` — `const stripTrailingComment = (text) => {`

Only valid on text already known to hold no quotes. YAML needs the space
before `#`, otherwise `feat/203#2` would lose its tail.

### `scripts/epic-spec.mjs` — `const splitKey = (line) => {`

Keys keep their raw source text: `007:` must stay "007" and fail id
validation loudly, not become the number 7 and quietly retarget a task.

### `scripts/epic-spec.mjs` — `if (!isListItem(line)) break;`

a sibling mapping key ends the sequence

### `scripts/epic-spec.mjs` — `if (/^[^\s"'[]*:( |$)/.test(item)) {`

`key: value` inside a list item is a mapping in a sequence — the one YAML
shape this subset does not model, so it must be refused rather than
silently kept as the scalar string "key: value". Every exclusion in the
character class buys something: `"` and `'` keep a quoted scalar
(`- "note: see 204"`) a scalar, `[` keeps a flow sequence from reading as
a key, and `\s` keeps the key one token. The trailing `( |$)` is the
load-bearing part: a colon only opens a mapping when a space or the end
of the item follows it, so `- https://example.com` stays a URL instead of
being refused as a mapping called `https`.

### `scripts/epic-spec.mjs` — `map[key] = parseScalar(rest, line.lineNo);`

Scalar first: `key: |` or `key: &anchor` followed by an indented block
should report the construct it refuses, not the indentation it caused.

### `scripts/epic-spec.mjs` — `export const parseYamlSubset = (text, { lineOffset = 0 } = {}) => {`

Parse the strict YAML subset. `lineOffset` shifts reported line numbers so an
extracted fenced block can name lines in the original issue body.
@returns {object} a plain object/array/scalar tree
@throws {EpicSpecError}

### `scripts/epic-spec.mjs` — `export const findEpicBlocks = (issueBody) => {`

Every fenced block in a markdown body whose info string is empty/yaml/yml and
whose content declares a top-level `afk:` key.
@returns {{content: string, lineOffset: number, fenceLine: number}[]}

### `scripts/epic-spec.mjs` — `(label === "" || label === "yaml" || label === "yml") &&`

Matched on `afk:` in any form, not just a bare key: `afk: {…}` should
reach the parser and get "flow mapping is outside the subset", not the
misleading "there is no afk: block".

### `scripts/epic-spec.mjs` — `const normalizeSpec = (afk) => {`

Ids normalise to strings at the parse boundary. YAML hands back `204` as a
number from `depends_on` and "204" as a mapping key; that mismatch makes a
dependency look satisfied-by-nobody and strands the task with no error.

### `scripts/epic-spec.mjs` — `export const parseEpicBlock = (issueBody) => {`

Extract and parse the epic's `afk:` block.
@param {string} issueBody the epic issue body
@returns {object} the value of `afk:`, with task ids normalised to strings
@throws {EpicSpecError} when there is no such block, more than one, or the
  YAML falls outside the accepted subset

### `scripts/epic-spec.mjs` — `export const MIN_WAIVER_REASON = 10;`

`waivers:` maps a task id to why it may cross a one-way door without
`gate: before` (scripts/criteria-lints.mjs). Long enough to be a reason.

### `scripts/epic-spec.mjs` — `export const MAX_PARALLEL_CEILING = 32;`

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

### `scripts/epic-spec.mjs` — `export const DEEP_GRAPH_DEPTH = 3;`

Failure mode 1: depth amplifies a single failure. Past this, say so.

### `scripts/epic-spec.mjs` — `const INLINE_LIST_WIDTH = 78;`

Where an inline list stops being more readable than a block one. 78 so the
line still fits an 80-column terminal with a `# ` comment prefix, which is
how every optional key in the shipped config is written.

### `scripts/epic-spec.mjs` — `const FLOW_SAFE = /^[\w.:@/+-]+$/;`

Items that MAY render inline: no space, comma, bracket, quote or `#`.
`needsQuote` still has the final say — see the call site.

### `scripts/epic-spec.mjs` — `const findCycles = (ids, edges) => {`

DFS over dependency edges; a hit on a node already on the stack yields the
real cycle path. "a cycle exists" is not actionable on an eight-task graph.

### `scripts/epic-spec.mjs` — `if (!edges.has(next)) continue;`

dangling; reported separately

### `scripts/epic-spec.mjs` — `const key = [...path.slice(0, -1)].sort().join(",");`

Sorted so every rotation of one cycle collapses to one key. The DFS
reaches a 3-cycle from all three of its nodes and reports it as
a→b→c→a, b→c→a→b, c→a→b→c — three "errors" for one broken edge set,
which reads as three separate problems to fix. Drop the repeated
head (`slice(0, -1)`) first, or it weights one member twice.

### `scripts/epic-spec.mjs` — `depths.set(id, 0);`

guard: a cycle would otherwise recurse forever

### `scripts/epic-spec.mjs` — `export const validateEpicSpec = (spec) => {`

Deterministic validation of a parsed `afk:` block. Pure and offline — it does
not know whether a task id is a real open issue or whether `branch` exists.
@param {object} spec the object from `parseEpicBlock`
@returns {{ok: boolean, errors: {code: string, taskId: string|null, message: string}[],
           warnings: {code: string, taskId: string|null, message: string}[]}}

### `scripts/epic-spec.mjs` — `if (Object.hasOwn(task, "depends_on")) {`

`depends_on` may be omitted; absent means "no dependencies", which shows
up immediately as the task running in the first wave. The dangerous
default is the other direction, so nothing is inferred here.

### `scripts/epic-spec.mjs` — `const stops = validateStops(spec);`

`stops:` — the recorded answer per human stop (scripts/forecast.mjs). It is
a record, not graph shape: it never reaches the DAG or the shape hash.

### `scripts/epic-spec.mjs` — `export const graphMetrics = (spec) => {`

Pure graph math over `depends_on` — no agent, no tokens. Validate first;
this throws rather than guess on a graph that does not hold together.

depth = longest dependency chain from a root to this task.
blastRadius = how many tasks are stranded if this one fails, i.e. the size of
  its transitive dependent set, excluding itself (failure mode 1).

@param {object} spec the object from `parseEpicBlock`
@returns {{total: number, rows: {id: string, depth: number, blastRadius: number,
           total: number, dependsOn: string[], dependents: string[]}[]}}
@throws {EpicSpecError} on a dangling reference or a cycle

### `scripts/epic-spec.mjs` — `export const formatGraphMetrics = (metrics) =>`

Render `graphMetrics` output as the line docs/epic-schema.md quotes:
`204: depth 0, blast radius 7 of 8`.
@param {{rows: {id: string, depth: number, blastRadius: number, total: number}[]}} metrics
@returns {string} one line per task, newline-joined, no trailing newline

### `scripts/epic-spec.mjs` — `const YAML_RESERVED = new Set(["true", "false", "null", "~", "yes", "no", "on", "off"]);`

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

### `scripts/epic-spec.mjs` — `if (value === null || value === undefined) {`

`null` is not in the subset. Emitting the bare word would parse back as an
error, and emitting `""` would silently change the value.

### `scripts/epic-spec.mjs` — `export const toYamlSubset = (value, indent = 0, path = "") => {`

Render a tree as the strict YAML subset `parseYamlSubset` accepts.
@param {object|Array|string|number|boolean|null} value
@returns {string} newline-terminated YAML, or "" for an empty tree

### `scripts/epic-spec.mjs` — `if (isPlainObject(item) || Array.isArray(item)) {`

`parseSequence` rejects a mapping inside a block list, in either
spelling, so there is nothing correct to emit here.

### `scripts/epic-spec.mjs` — `if (Array.isArray(child)`

A short list of plain words goes inline. Block style is correct but
unreadable for `always: [implement, karpathy-guidelines]`, and this
file is edited by hand. Restricted to items that cannot contain a
delimiter, so the flow form round-trips without quoting rules.
`needsQuote` still governs: without it `["true"]` renders as
`[true]` and parses back as a boolean.

### `scripts/epic-spec.mjs` — `const childIndent = Array.isArray(child) ? indent : indent + 2;`

A sequence sits at the parent's own indent; the parser reads a `- `
at the key's column as that key's list.
