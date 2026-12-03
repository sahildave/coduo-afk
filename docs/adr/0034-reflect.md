# The epic reflection

Decisions behind `scripts/reflect.mjs`: where reflections live, which evidence is copied into the reflector's workspace, and when a reflection is reused.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/reflect.mjs`: `import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";`

scripts/reflect.mjs — the run's reflection, written where the operator keeps them.

docs/epic-schema.md, "Rejected: librarian", named one artifact it deliberately
did not build: "the *codebase explanation* ... which is genuine judgment and
would need an agent." This is the run-shaped half of that. It is not a render
of anything — the closeout, the verifier report and the fix pass are all
already rendered in code — it is a reading of what happened, which is the one
output on this path that a template cannot produce.

**Where it runs, and why the evidence is copied rather than pointed at**

Reflections live in the RUNNER's repository, one folder per project, which is
where the operator already keeps them:

  <runner>/docs/<project>/reflection/epic-<id>.md

The agent does not run there and never touches that folder. It runs in a
scratch workspace under `.afk/reflect/<epic>/workspace/`, the runner COPIES
the run's artifacts into it first, and the runner moves the finished document
out afterwards.

That indirection is not tidiness, it is the fix for a measured failure. The
first live run of this role (epic #23) produced nothing, and said why in its
own final message: "All five evidence files are outside the session's allowed
directory, and every read path is refused... reads are confined to
<cwd>". The cwd-as-cap lever from docs/findings.md 3.2 caps READS as well as
writes whenever `bypassPermissions` is off — which the verifier never notices,
because its cwd is a checkout of the very branch it reviews and everything it
needs is already inside. This role's evidence is somewhere else entirely.

The options were: turn on bypass (throws away the cap), widen the sandbox
(`allowWrite` does not govern reads, so it would not have helped), or bring
the evidence to the agent. The third keeps the cap exactly as strong and
makes it stronger by accident: the agent now cannot reach the project OR the
runner's repository, only a directory of copies.

It does NOT commit. The file lands in a different repository from the one the
run touched, and committing there on a project's behalf would put a runner's
history in someone else's hands. The runner names the path; the operator
commits it.

### `scripts/reflect.mjs`: `export const projectName = (root) => {`

The project's name as the reflections folder spells it, or NULL.

From the GitHub repo, never the directory. Two reasons, and the second is the
one that cost something:

  1. with `--worktree` the run's root is `~/.afk-claude/epics/<slug>-<id>/<repo>`
     and its basename is not a project name at all.
  2. it used to fall back to `basename(root)`, which is a project name only
     when the checkout happens to be named after its repo. Under a test it is
     a temp directory, so every test that closed an epic created a folder in
     the runner's own `docs/`: forty-one of them, all empty, all named
     `afk-epic-close-<random>` and `afk-gate-lifecycle-<random>`.

Null rather than a guess. An epic comes from a GitHub issue, so a checkout
with no GitHub remote cannot have run one, and a reflection about it would be
a document nobody asked for filed under a name nobody chose. `runReflector`
skips, and says so.

### `scripts/reflect.mjs`: `export const reflectionsRoot = () => (process.env.AFK_REFLECTIONS_ROOT`

Where reflections are kept: ONE folder, with a folder per project inside it.

  <runner>/docs/reflection/<project>/epic-<id>.md

Not `docs/<project>/reflection/`, which is what this shipped as first. That
layout put a top-level directory in the runner's `docs/` for every project
that ever ran — and, because a project's name falls back to a directory
basename, for every TEST that ever ran too: forty-one empty
`docs/afk-epic-close-<random>/reflection/` folders accumulated before anyone
looked. One container means the blast radius of a wrong project name is a
junk folder inside `docs/reflection/`, not a junk folder beside `README.md`.

`AFK_REFLECTIONS_ROOT` overrides the root — for an operator who keeps them
elsewhere, and, load-bearing, for the tests.

### `scripts/reflect.mjs`: `const RUN_REPORTS = ["verification.json", "integration-verification.json"];`

The per-lane run directories, as evidence entries.

`.afk/runs/<lane>/{builder,integration}-<n>/verification.json` is the file
that carries `tokens` and `producedFiles`, and that pair is the only way to
tell an infra death — zero tokens, no files, the agent never reached the API
— from a lane that genuinely failed its ticket. Leaving it out is why the
reflector's own first reflection could not name the blocking command, and why
epic #23's regenerated one stopped mid-diagnosis of four timeout deaths with
"that file is not in this workspace".

ONLY those named reports. `stream.jsonl` sits in the same directory and is
deliberately excluded: one lane's transcript is larger than the reflector's
whole context, a previous reflection has already run out of room, and the
verification report is the summary of the transcript anyway. `report.md` and
`changed-files.txt` are not written under `runs/` by this runner, so there is
nothing to include.

### `scripts/reflect.mjs`: `const MAX_RUN_REPORTS = 24;`

Twenty lanes with a builder and an integration report each is forty files.
The reflector has one context; twenty-four is roughly a dozen full lanes and
is the point past which the reading gets thinner, not richer. When the cap
bites it is SAID (see the `TRUNCATED` prefix below) — a reflection that
silently sees ten of twenty lanes draws confident, wrong conclusions.

### `scripts/reflect.mjs`: `const reportIsNotable = (source) => {`

Did this report record something a reflection would want to read? Cheap: the
file is already on disk and is a few KB of JSON. An unreadable one counts as
notable — evidence nobody can parse is itself the story.

### `scripts/reflect.mjs`: `|| (report.passed === undefined && !report.tokens)`

Zero tokens on a builder report: the agent never reached the API, so it
is infra, not the ticket. Only builder reports carry `tokens` at all —
an integration report has `passed` and is judged on that.

### `scripts/reflect.mjs`: `for (const dir of [laneDir, ...listDirs(laneDir).map((a) => resolve(laneDir, a))]) {`

The lane directory itself as well as its attempt subdirectories: the
integration report is copied up to the lane root.

### `scripts/reflect.mjs`: `let kept = found;`

Lane directories sort lexicographically, so a plain prefix drops the
highest-numbered lanes — the END of the run, where the failures are, and
the same lanes every time. Order by what the reflection is actually about
instead: a lane with a failing report outranks one that passed, and only
the passing tail is at risk of being dropped.

### `scripts/reflect.mjs`: `export const reflectionEvidence = (root, epicId) => {`

The artifacts the reflection is written from, as (source, local name, why).

Absent files are dropped rather than listed: a prompt naming a file the agent
cannot open teaches it that the list is unreliable, and the next missing one
gets invented around instead of reported.

### `scripts/reflect.mjs`: `const LOG_TAIL_LINES = 4000;`

A run log can be enormous and the agent has one context. The tail is the part
that matters — a run's ending explains its ending — and the truncation is
stated in the file so the agent knows it is reading a tail, not a whole.

### `scripts/reflect.mjs`: `export const stageEvidence = (evidence, workspace) => {`

Copy the evidence into the agent's workspace, because it cannot read out of
it. Returns what actually landed, which is what the prompt then names.

### `scripts/reflect.mjs`: `const body = !entry.name.endsWith(".json") && lines.length > LOG_TAIL_LINES`

JSON evidence is exempt: there is no line tail of a JSON document that
is still a JSON document, and the prose prefix would hand the agent a
`verification.json` it is told to parse and cannot. It stays small on
its own — every report is written with `JSON.stringify(x, null, 2)`, so
a check's captured output is one escaped string on one line however
much it printed, and the line count is structural.

### `scripts/reflect.mjs`: `}`

A file that vanished between listing and copying is simply not evidence.

### `scripts/reflect.mjs`: `export const reflectionOutcome = ({ root, epicId, status = 0, timedOut = false }) => {`

Whether the reflection landed. Deliberately thin: the artifact is a document
for a human, so there is no schema to score and no structured block to parse.
The only mechanical question is whether the file exists and has content.

Read from the WORKSPACE, which is where the agent could write. Placing it in
the reflections folder is the runner's move, and only happens if this passes.

### `scripts/reflect.mjs`: `untrackedProposals = (text.match(/^\s*-\s+untracked\b/gim) ?? []).length;`

The prompt requires every runner-change proposal to open with a tracker
disposition bullet; the untracked ones are the audit's finding — a week
of proposals that existed only as prose. Counting them here is the only
mechanical link between the document and the tracker.

### `scripts/reflect.mjs`: `export const reflectorAgent = (role, config) => ({`

`acceptEdits`, not `default` and not bypass.

The verifier and supervisor run on `default` because they write nothing, so a
prompt is a hang that never comes. This role's whole output is one file, and
`acceptEdits` accepts edits inside the working directory and refuses them
outside it — which is exactly the boundary this role's cwd was chosen to
draw. Bypass would remove the layer docs/findings.md 3.2 measured as the one
actually doing the refusing, for a role whose only reason to exist is to
write in one directory.

### `scripts/reflect.mjs`: `export const runReflector = async ({`

Write the epic's reflection. **Never throws**, same contract as the verifier
and the fixer: a caller closing an epic must not die because a document did.

`reuse: true` returns the existing file untouched, so a close that happens
twice across a restart costs one reflection and cannot overwrite one the
operator has since edited — but only while the branch has not moved.

That qualifier is the whole of epic #23's third bug. It closed three times:
two failures that reflected on an empty branch, then a success that reused
the failure's reflection and filed "produced no documentation at all" against
a branch carrying both documents. A stamp file next to the reflection records
which commit it was written about; a different HEAD means a different run,
and a different run deserves its own reading.

### `scripts/reflect.mjs`: `if (!project) {`

No repo, no reflection. See `projectName` — this is the guard that stops a
run with no GitHub identity from naming a folder after a temp directory.

### `scripts/reflect.mjs`: `const stampPath = resolve(root, ".afk", "reflect", String(epicId), "head");`

The stamp lives beside the run's own artifacts, never beside the document:
`docs/reflection/` is the operator's folder and a sha file in it is litter.

### `scripts/reflect.mjs`: `if (`

Same rule as the verifier's `reuse`: the commit then must equal the commit
now. Both null (no repository) matches, since nothing can have moved.

### `scripts/reflect.mjs`: `rmSync(workspace, { recursive: true, force: true });`

Fresh every time. A leftover draft from a previous attempt sitting in the
workspace would be read back below as this attempt's answer.

### `scripts/reflect.mjs`: `let raw = "";`

Which model(s) answered; scripts/model-check.mjs. An unreadable stream is
"unknown", never a reason to lose the reflection.

### `scripts/reflect.mjs`: `try {`

The runner does the placing, not the agent. It could not reach this folder
even if it tried, which is the point — and it means a half-written draft
never appears in the operator's docs under a name that implies it is done.
