# ADR 0017: `afk close --redo` (close.mjs)

This record covers `afk close --redo` in `scripts/close.mjs`: why it exists, the one-fix-pass rule and the review-only redo.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/close.mjs: `import { existsSync, readFileSync } from "node:fs";`

scripts/close.mjs — `afk close --redo <epic>` (#213).

A closed epic's closeout review and fix pass are read by `afk merge`
(`review-at-head`, `must-fix-cleared`), and a relaunch leaves a closed
closeout untouched, so one later commit on the branch made the merge
unpassable for good. This re-runs the closeout through `runAuto`'s own
close path (`redoClose`), so the verifier, the fix pass and its gate are the
ones a close runs, at the branch's current head. The earlier records are
kept in `state.epicClose.redos` (#140). Refused by `redoCloseRefusal`.

One fix pass per epic (#228): once a pass has run, a redo re-reviews the head
and runs no fixer (#235 S7). What that review still raises gets a fate with
`afk fate`, and `must-fix-cleared` judges the re-review against the fates.

### scripts/close.mjs: `export const fixPassRan = (close) =>`

The fix pass this closeout already had, or null. A pass counts when the
fixer had items to work on, whatever its outcome; `nothing_to_do` spawned no
agent. Earlier redos count too: their records are in `epicClose.redos`.

### scripts/close.mjs: `const loadEpicDefault = async ({ repo, number, config }) => {`

The epic and its DAG from GitHub, as `afk epic` reads them.

### scripts/close.mjs: `export const gateDefault = async ({ root, config, number, state = null, saveState = () => {}, epicBase = null }) => {`

The redo after the one fix pass: the closeout review again, at the current
head, and no fixer. The superseded review goes onto `epicClose.redos` with its
report copied beside it, as `runAuto`'s own redo does; the fixer's record and
report stay as the pass left them, so the next redo is review-only too.

The runner's checks over the current head, run here because the verifier's
prompt says the runner ran them and the verifier must not. Never throws: a
gate that could not run is an `unavailable` record the prompt says so about.

### scripts/close.mjs: `changedFiles: () => epicChangedFiles(root, epicBase ?? "main"),`

(#223) The epic's diff, so a timeout in a test the epic touched reads as
the ticket and is not rerun, as on the runAuto path.

### scripts/close.mjs: `afterFixPass: true,`

Read by `must-fix-cleared`: no fixer answers this review.

### scripts/close.mjs: `const why = redoCloseRefusal({ root, state });`

Before the GitHub fetch: a refusal should cost nothing. STDOUT, like every
refusal a supervising agent has to read.

### scripts/close.mjs: `const pass = fixPassRan(state?.epicClose);`

One closeout fix pass per epic (#228). On #545 "one last pass" ran four
times and each re-review raised findings already decided; what is left
after the first pass gets a fate, not another pass.
