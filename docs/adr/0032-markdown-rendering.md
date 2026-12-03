# Collapsible markdown and the task graph

How `details()` and the Mermaid task graph in `scripts/lib.mjs` render for GitHub.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/lib.mjs`: `export const details = ({ summary, body, open = false }) => {`

Collapsible markdown. One helper, because four renderers need the same shape
and GitHub is unforgiving about it.

### `scripts/lib.mjs`: `export const details = ({ summary, body, open = false }) => {`

A `<details>` block whose SUMMARY carries the finding, not just a label.

An epic closeout runs to hundreds of lines — a 48-criterion table, two
findings lists, a task table — and the reader who needs one number scrolls
past all of it. Collapsing is only safe if the collapsed state still answers
the question, so every caller passes counts and a verdict in `summary`: a
reader who never expands anything must still be able to say what happened.

Two GitHub constraints are handled here rather than at each call site:
markdown inside `<details>` only renders when a BLANK LINE follows the
`</summary>`, and a nested `<details>` needs the same. Getting either wrong
shows the reader raw HTML, which is worse than not collapsing at all.

`open` exists for the blocks that must not be hidden — the must-fix list is
the whole point of a closeout, and a fix pass that fell over has to be
visible without a click.

### `scripts/lib.mjs`: `const GRAPH_STYLE = {`

The task DAG as a picture. GitHub renders exactly one diagram format in a
PR body or an issue comment — a ```mermaid fence — and strips inline SVG and
every HTML artifact, so this is the only visual channel the runner has.

### `scripts/lib.mjs`: `const GRAPH_STYLE = {`

How a lifecycle is drawn. Colours are GitHub's own light-mode status palette,
which is legible against both themes; the emoji carries the same information
for anyone reading the raw markdown, a colourblind reader, or a client that
renders the fence as text.

### `scripts/lib.mjs`: `awaiting_acceptance: { mark: "⏳", class: "wait" },`

The literal, not the import: `AWAITING_ACCEPTANCE` is owned by
scripts/scheduler.mjs, which imports this file. `ready` above already
spells its lifecycles the same way, for the same reason.

### `scripts/lib.mjs`: `const graphLabel = (text, limit = 44) => {`

Mermaid label text is not markdown and not HTML-escaped for us.

Three characters break the parse and one breaks it subtly: a double quote
ends the label, a backtick opens Mermaid's own code span, `#` begins an
entity code (`#quot;`) so `#666` can swallow the digits after it, and a
newline ends the statement. Everything else survives inside quotes.

### `scripts/lib.mjs`: `export const renderTaskGraph = (dag, state = {}) => {`

The epic's tasks and their edges as a Mermaid flowchart.

This REPLACES the tasks table rather than sitting above it — a diagram added
to a document that already had a table makes the document longer, which is
the opposite of the point. The table stays, collapsed, for the reader who
wants the dependency ids as text.

What the picture says that the table could not: which failure blocked which
sibling. Epic #665's table showed 666 failed and 669 blocked as two
independent rows; the edge between them is the whole story of that run.

Returns "" for an empty DAG, so a caller can push it unguarded.

@param {object} dag normalised DAG
@param {object} state runtime state

### `scripts/lib.mjs`: `export const renderTaskGraphSection = (dag, state = {}) => {`

The graph, expanded when it earns the space and folded when it does not.

Measured on GitHub (owner/gitproj-demo#63, 2026-09-19): a Mermaid fence
renders in a `viewscreen.githubusercontent.com` iframe that auto-sizes to its
content, and the height scales with fan-out — 198px for epic #671's two
tasks, 345px for #203's five, and **662px for #654's seven**, where one task
fans out to five. The table it replaced was nine lines. So on a wide epic the
picture costs about 450px more than the thing it replaced.

That trade is worth it exactly when there is a failure to trace: #665's
"666 failed, therefore 669 blocked" is one glance in the graph and two
unrelated rows in the table. It is not worth it when every task passed — a
662px picture of seven green boxes is the opposite of the brevity this whole
change is for.

So: expanded when anything did not pass, folded behind its own summary when
everything did. The reader who wants the clean epic's shape is one click away.

### `scripts/lib.mjs`: `for (const dep of task.dependsOn ?? [])`

An edge to a task outside this DAG would draw a phantom node with no
status, which reads as a task that never ran rather than one that is not
part of this epic. Cross-epic edges belong in the ticket, not here.
