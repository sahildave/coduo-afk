# 0405 Sweeping an epic's run artefacts

This records the decisions behind `scripts/sweep.mjs` and its tests: what an epic's run artefacts are, when they are removed, and how a failed sweep puts them back. Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/sweep.mjs`: `import { run, shellQuote } from "./lib.mjs";`

scripts/sweep.mjs — remove an epic's own run artefacts once nothing reads them.

After the Futari v2 wave merged, Lumina's `main` carried 318 run-artefact
files (about 20 MB): `.afk-runs/<id>/*.json` for 44 lanes and
`.agents/evidence/<id>/` with 135 PNGs. Half the repo by file count, nothing
reads any of it once the epic is closed. Since #106 the runner commits no
verification record there at all — a lane's rides its commit as a git note
(`readLaneVerification`) — so what this sweeps is `ACTION-REQUIRED.md`, the
evidence directory, and whatever epics from before #106 left tracked.

Two ordering constraints, both load-bearing:

  - This runs AFTER the closeout verifier and the fix gate, never before. The
    verifier resolves `.afk-runs/**.json` paths the review cites as evidence
    off the RUN branch's working tree, so a review run after the sweep finds
    nothing to resolve — which is also why `afk verify` on a closed epic
    reads a branch with no evidence on it. This only ever commits to the run
    branch; task branches are never touched, and a task branch still alive
    on an `incomplete` close (a `failed` or `blocked` lane) keeps its note
    and its salvage path.
  - Scoped to THIS epic's ids, never a blanket `rm -r .afk-runs`. A sibling
    epic can be live in the same repo (`afk epic --worktree`), and its
    `ACTION-REQUIRED.md` and evidence are its own to sweep at its own close.

`.agents/evidence/` is not written by the runner; it is the coduo-implement
skill's output. That skill hotlinks evidence by commit sha
(`raw.githubusercontent.com/<owner>/<repo>/<sha>/.agents/evidence/<id>/…`),
so a sha-keyed URL keeps resolving after the path leaves the tree and the
sweep breaks no PR-body image. Branch-keyed URLs already 404 once the merged
branch is deleted, so there is nothing to preserve there either.

### `scripts/sweep.mjs`: `export const ARTEFACT_PREFIXES = [".afk-runs/", ".agents/evidence/"];`

The prefixes an epic's artefacts live under, keyed by task id.

### `scripts/sweep.mjs`: `export const sweepRunArtefacts = ({ root, epicId, ids }) => {`

Remove the tracked artefacts for `ids` from the working tree and the index,
and commit the removal on the current branch — one commit, only those paths.

Idempotent: a path with nothing tracked under it is skipped
(`--ignore-unmatch`), and a sweep with nothing to remove commits nothing. So a
close that re-enters after a crash costs no second commit. Untracked files
under a swept directory are left alone: they were never on the branch.

Never throws: a sweep that cannot run leaves the artefacts where they were,
which is the state every epic closed in before this existed. That includes
a commit that fails AFTER `git rm` — the removal is put back, because a
staged deletion left behind is absorbed by the next un-pathspec'd
`flushStatuses` commit under a subject that says nothing about it.

@param {{root: string, epicId: string|null, ids: string[]}} args
@returns {{removed: string[], commit: string|null, problem: string|null}}

### `scripts/sweep.mjs`: `const commit = run(`

Pathspec-limited to the files just removed, so anything else already
staged is neither swept up into this commit nor disturbed. The FILES, not
the directories: `git commit -- <dir>/` refuses a directory nothing is
tracked under, and a lane that wrote `.afk-runs/<id>/` but no evidence is
the common case.

### `scripts/sweep.mjs`: `` run(`git checkout -q HEAD -- ${pathspec}`, { cwd: root }); ``

Index and working tree both, from HEAD: the artefacts go back to exactly
where they were before this ran.

### `scripts/sweep.test.mjs`: `import test from "node:test";`

scripts/sweep.test.mjs — the closeout sweep over an epic's run artefacts (#110).

### `scripts/sweep.test.mjs`: `const seedRepo = (t) => {`

A run branch as the closeout finds it: this epic's lane artefacts alongside a
sibling epic's (`afk epic --worktree` allows two live in one repo).

### `scripts/sweep.test.mjs`: `const root = seedRepo(t);`

Reviewer-demonstrated: with the object store read-only, `git rm` succeeds
and `git commit` fails, leaving `D .afk-runs/204/...` staged for the next
un-pathspec'd `flushStatuses` commit to absorb under the wrong subject.

### `scripts/sweep.test.mjs`: `chmodSync(objects, 0o755);`

Before the assertions: `seedRepo`'s cleanup hook runs first and cannot
remove a read-only object store.
