# Defects found mid-run and their lessons

Decisions behind `scripts/defects.mjs`: which mid-run failures count as defects that owe a lesson (#215), and how they are recorded.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/defects.mjs`: `import { coerceLesson, parseLessonFlag, renderLesson } from "./fixer.mjs";`

Defects caught mid-run, and the lesson each one owes (#215).

The closeout fixer is not the only place a real defect is found. A post-merge
check that fails twice on the same merged tree found one; so did a human
whose hand fix came back through `afk salvage`. Neither used to be asked for
a lesson, so the same defect could ship again next epic. Each is recorded in
`.afk/state.json` under `midRunDefects` (the runner owns state), carries a
lesson of the exact `LESSON_FIELDS` shape the fixer's findings carry, and is
listed in the closeout and the PR body with that lesson or `Lesson: missing`.

### `scripts/defects.mjs`: `export const integrationDefectCheck = (verification) =>`

The failed post-merge check that is a real defect: it failed, was re-run on
the same merged tree, and failed again, and its first red was not read as
the environment. Fail direction: OPEN toward recording. A defect recorded in
error costs one `Lesson: none` line; a real one dropped costs the next epic.
Only a high-confidence environment reading (the same bar the gate rerun
uses) keeps one out.

### `scripts/defects.mjs`: `export const laneLacksCheck = (command, laneVerification) => {`

The command the lane's own gate never ran, or null. Unknown is not "lacks":
a lane with no recorded checks says nothing about which ones it skipped.

### `scripts/defects.mjs`: `export const recordIntegrationDefect = (state, { taskId, verification, laneVerification = null, at = new Date().toISOString() }) => {`

Record task `taskId`'s failed integration as a defect that needs a lesson.
One entry per task and command: a restart that re-reads the same failure
must not list it twice. Returns `{ defect, laneLacks }`, or null when the
failure was no defect (no re-run that stayed red, or the environment).

### `scripts/defects.mjs`: `export const laneDefectCheck = (verification) => {`

The lane check a failed builder attempt went red on that is a real defect,
or null. A retry that later passes fixed it, so the retried builder owes a
lesson. Not a defect: an expired login (the agent's or Infisical's), a red
the gate reading pins on the environment at high confidence, or an attempt
that died before any check went red. Fail direction: OPEN toward recording,
as `integrationDefectCheck` — a stray entry costs one `Lesson: none` line.

### `scripts/defects.mjs`: `export const noteLaneDefect = (taskRuntime, { verification, attempt }) => {`

Hold task `taskId`'s red lane check until a later attempt settles it. Only
the first one counts: it is the defect, later reds are attempts at its fix.

### `scripts/defects.mjs`: `export const recordLaneDefect = (state, { taskId, taskRuntime, verification, attempt, at = new Date().toISOString() }) => {`

The retry passed: the held lane defect becomes a mid-run defect, with the
lesson the retried builder reported or none. One entry per task and command.

### `scripts/defects.mjs`: `if (!(attempt > held.failedAttempt)) return null;`

An attempt count reset since the red (infra_failed, an expired login)
means this pass is a fresh run, not the retry that fixed it.

### `scripts/defects.mjs`: `export const lessonFromReport = (text) => {`

The lesson in a builder's closing report: its last `LESSON: <kind>:<fields>`
line, in the `--lesson` spelling `afk salvage` takes. Null when absent or
malformed — never repaired, so a bad one renders `Lesson: missing`.

### `scripts/defects.mjs`: `export const recordSalvageLesson = (state, { taskId, commit, lesson, at = new Date().toISOString() }) => {`

A salvage of `taskId` at `commit` with `lesson`. The lane's next commit fixed
whatever its open integration defects were, so each takes this lesson; with
none open, the hand fix is itself the defect found mid-run. The lesson must
already be a valid one — salvage refuses before it gets here otherwise.

### `scripts/defects.mjs`: `export const renderMidRunDefects = (state, { heading = "## Defects found mid-run" } = {}) => {`

Every defect found mid-run with its lesson, one bullet each, in the shape
the fixer's findings render. Empty when there were none, so a run without
one renders exactly as before.
