# Lifecycle lookup and the progress tables

How a task's lifecycle is read and how `docs/progress/` tables are rendered, merged and placed (`scripts/lib.mjs`).

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/lib.mjs`: `export const lifecycleOf = (task, state) =>`

The one seam for "what lifecycle is this task in".

A DAG task carries no status, so `.afk/state.json` is the sole owner and a
task state has never heard of has never run. That single rule used to be
retyped in six files — scheduler, lib, status, heartbeat, dashboard — so
adding a lifecycle or changing the default cost six edits and the copies were
free to drift apart while every one of them still looked right on its own.

Takes a task record or a bare id, because the callers are split between the
two and a seam only one half can reach is not a seam. Re-exported by
`scripts/scheduler.mjs`; lives here because lib.mjs is the layer everything
already imports, and lib.mjs importing the scheduler would invert that.

### `scripts/lib.mjs`: `const routingCells = (id, state) => {`

(#294) The tier router's columns for one task: its tier, the model its
latest builder attempt actually ran on, and the Jev answers that decided the
tier with the Score's confidence. Null for a run the router never touched,
so a table from before routing keeps its four columns.

### `scripts/lib.mjs`: `export const renderProgress = (dag, state = {}) => {`

The DAG supplies the shape, `.afk/state.json` the lifecycle — the same split
the rest of the runner uses.

### `scripts/lib.mjs`: `const PROGRESS_OPEN = (id) => '<!-- afk:progress:${id} -->';`

A section is DELIMITED, not guessed at. The first cut of this took a section
to run from its marker to the next epic's marker, which meant the last section
on the page owned everything after it — so a human's note at the bottom of the
file was deleted by the next status flush. That is the bug this whole function
exists to fix, one scope smaller. An explicit end marker is the only version
where "the runner rewrites its own section and nothing else" is true.

### `scripts/lib.mjs`: `export const mergeProgress = (existing, dag, state = {}) => {`

This epic's progress table, merged into the project's progress file.

`renderProgress` renders ONE epic and the status flush used to `atomicWrite`
the result over the whole of `docs/progress.md` — so every epic silently
deleted every earlier epic's table. Epic #93 lost ~146 lines that way and its
reflection predicted the recurrence, correctly: no ticket owns the file, and
every run's status commits touch it.

Each epic gets a section between its own open and close markers, replaced
exactly between them on re-flush and appended when new. Content the runner did
not write is never touched, wherever it sits: above the sections, between two
of them, or below the last one.

A section whose close marker has been removed by hand is left alone and a
fresh one is appended, so the file grows a visible duplicate rather than
losing text. That is deliberate: the only other option is to guess where the
section ended, and guessing is what deleted the human's note in the first cut.

A run with no epic id (the `--dag=` seam) has nothing to key a section on and
keeps the whole-file behaviour. Inventing an id would file two unrelated runs
under one heading, which is worse than overwriting on a surface that has only
ever held one run's table.

### `scripts/lib.mjs`: `if (start === -1 || end === -1) {`

No section of ours yet — including a whole file written before markers
existed, which is every consuming project's today. It keeps its content and
this epic's table goes below it.

### `scripts/lib.mjs`: `export const PROGRESS_FILE = "docs/progress.md";`

Where an epic's table lives. One file per epic, because a SHARED file is a
merge conflict per epic by construction: two branches that both appended a
section collide textually even though the marker scheme guarantees they have
nothing to disagree about. Five conflicts across three repos in one morning
(#122), zero of them real.

The markers above stay. They are what keeps an EXISTING single-file
`docs/progress.md` — every consuming project's today — safe when a run
rewrites its own section, and a run with NO epic id still lands there.
That is `afk auto --dag=<file>` over a hand-written DAG, and nothing else: a
wave is NOT epic-less, whatever the shape of its id suggests. `wave-loader.mjs`
stamps `epic: { id: waveId }` and `wave.mjs` re-stamps it per wave, so
`wave-01` writes `docs/progress/wave-01.md` like any other run.

Both paths are exported because four separate lists have to name them —
`BOOKKEEPING_FILES`, `PROTECTED_*`, `isStatusFlushPath` and wave.mjs's
evidence archive — and a literal copied into each is how the old path fell
out of three of them at once. `PROGRESS_DIR` carries its trailing slash
because its commonest use is a `startsWith` prefix; `resolve()` drops it for
the two filesystem callers.

### `scripts/lib.mjs`: `export const progressPath = (dag) => {`

An id that is not a plain filename keeps the whole-file path rather than
building one out of it: an id is a GitHub issue number or a wave id, and a
`/` or a `..` in one would write outside `docs/`. FAIL DIRECTION: open, onto
the shared file — which is the collision this whole change exists to stop, so
two runs landing there is a bug report, not a quiet success. Writing outside
`docs/` is the worse of the two failures, which is why it fails this way.

### `scripts/lib.mjs`: `return /^[A-Za-z0-9_-]+$/.test(String(id)) ? '${PROGRESS_DIR}${id}.md' : PROGRESS_FILE;`

No dot in the class: it is what would let `.` through as `docs/progress/..md`
and it buys nothing — an issue number has none.

### `scripts/lib.mjs`: `export const writeProgress = (root, dag, state = {}) => {`

The write behind `flushStatuses`' staged file list: it pushes what this
returns, so the path a run commits and the path this computes cannot drift.
Merged rather than overwritten because the destination may already hold a
section — the per-epic file on a re-flush, or the project's pre-existing
shared file on the epic-less seam.
