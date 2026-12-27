# AGENTS.md — coduo-afk runner

coduo-afk is a package-free Node.js task runner. It schedules DAG tasks into
isolated Git worktrees, runs a fresh builder per task, verifies and commits task
branches, serializes fresh-agent merges into `main`, verifies again, and marks
tasks passed. See `README.md` for usage and `docs/epic-schema.md` for where the
task DAG comes from.

Three sources of truth, none overlapping: the epic and its child issues say WHAT
to build and in what order, `.afk-setup/config.yaml` says HOW this stack is verified,
and `.afk/state.json` says WHAT is happening right now. The runner reads the
config, receives the DAG in memory, and owns state.

The runner implementation lives here and never inside a consuming project. Each
project supplies its own `AGENTS.md` and `.afk-setup/config.yaml`.

This is the v2 runner; the epic `afk:` block schema is still version 1 and did
not change with it (`SPEC_VERSION` in `scripts/epic-spec.mjs` stays 1 —
`RUNNER_VERSION` in `scripts/lib.mjs` is the one that moved). `CHANGELOG.md` is
the breaking-change contract for consuming projects and takes precedence over any
description of runner behaviour written in a consuming project's own docs — over
those descriptions only, not over that project's coding standards or review rules.

## Launch status: pre-launch

**Status: pre-launch.** Set 2026-10-06. The owner changes this section, and
`launchStatus` in `.afk-setup/config.yaml`, on launch day; no agent does.

## Failure modes this runner has already paid for

Each one is now held by a test, except 9. Other docs cite these numbers, so keep them:
a bare "failure mode N" means this list.

1. A failed integration deletes the user's untracked files
2. Unrelated untracked files fail an otherwise clean integration
3. Two files both claimed to know a task's status
4. A hard quota is retried as if it were a soft rate limit
5. The merger agent has no prompt-size guard
6. In-repo worktrees poison the project's own checks
7. Tasks failing back to back march the whole plan into the same wall
8. The main-only guard refuses feature-branch checkouts, silently
9. A builder that exhausts its context loses its reasoning, not its diff (not built yet, #115)

Every guard says at the guard which error is worse and fails the safer way. A transport
failure fails open (a verifier that sends no report block has its prose harvested); a
judgment gate fails closed (the plan reviewer refuses an `unsatisfied_criterion` before a
branch exists). A guard that cannot say which way it fails is not finished.

## Working on this runner

- Run `node afk.mjs selftest` (no real agent calls) before and after any change to `scripts/`.
- No new code comments: `scripts/no-comments` fails when a file has more comment lines than
  `scripts/no-comments.baseline` allows, and a file not listed gets none. Say it in a name,
  a constant or a test, or in `docs/adr/` under ``### `path`: <code line>``; read a file's
  entries there before changing it (`grep -l scripts/foo.mjs docs/adr`). After deleting
  comments run `scripts/no-comments --update`, which only lowers the baseline. An ignored
  error is a bare `catch {}`.
- A test that needs a port takes one from `freePort()` in `scripts/free-port.mjs`; a
  synchronous `spawnSync` helper hoists one port to a module constant. The suite runs files
  concurrently, so computed ports collide.
- `scripts/live-checks.mjs` (opt-in, `AFK_LIVE=1`) checks that Claude Code honours the
  permission payload; re-run it after changing a role's `permissions`.
  `sandbox.filesystem.allowWrite` only ever widens, so it cannot deny a role its own working
  directory. What keeps `verifier` and `supervisor` off the repository is that neither runs
  there (`roleCwd` in `scripts/worktree.mjs`, `docs/permissions.md`), so never fix a red live
  check by widening the sandbox.
- A lane's verification lives as a git note on the task commit
  (`refs/notes/afk-verification/<id>`, `readLaneVerification`), never as a file on the branch.
  `auto.mjs` reads it on restart. A commit added on top has no note, so a restart continues the
  next builder from it (its patch saved under `.afk/recovery/`) or
  `afk salvage <id>` re-runs its checks and notes the new tip; never copy a note onto a commit
  it did not verify. Only `.afk-runs/<id>/ACTION-REQUIRED.md` reaches a branch, and
  `closeEpic` sweeps `.afk-runs/<id>/` and `.agents/evidence/<id>/` from the run branch after
  the verifier and fix gate read them; task branches are never swept. The Orchestrator then
  publishes the images as PR artifacts (`docs/closeout.md`, "What is still yours").
- A PR here carries its evidence in the Artifacts tab (`gh pr-artifact`, commands in
  `coduo-implement`'s `references/evidence.md`), never as committed images or HTML. This repo is
  public, so its artifacts are too.
- Provider-specific command strings live in `buildAgentCommand` and its neighbours in
  `scripts/lib.mjs`, so the runner and its self-tests cannot drift.
- A gate is green on the commands that ran. A command skipped on purpose goes on the gate event
  as `skipped`, never as missing.
- A file of appended JSON lines is read with `readJsonl`, never `JSON.parse` over the file.
- A number built from parts is null when any part is null (`allKnown`). A sum of costs never
  writes `costOf(...) ?? 0`; a cumulative series stays null from the first unpriced part.
- A report number that needs a value the measure rows lack adds it to the row writer
  (`scripts/measure.mjs`) rather than shipping an always-null number. A row-writer parameter
  with a `null` default is tested through its production caller.
- Calls to a rate-limited API (Jev) go through a bounded pool, never `Promise.all` over the
  list, and a skipped answer shows as `skipped`, not as its fallback value.
- A safety check ported for one backend is gated on that backend unless the ticket asks for it
  everywhere.
- A path matcher's tests cover every pattern shape the config accepts; a pattern with no
  wildcard is also a directory whose files match.
- A constant nothing reads is deleted, not exported for later.
- Once a run has passed preflight, a side surface (the dashboard) that fails to start is a
  warning, not an exit. A server's warm-up never does machine-sized synchronous work on the
  thread that answers its health check.
- A server listens on the host its health probe dials and prints that host in its URL, never
  `localhost` (on macOS a `::` bind coexists with `127.0.0.1:<port>`). The probe opens a fresh
  connection each time (`agent: false`).
- Making a component optional means giving every reader that took its presence as "the run is
  up" a signal of its own, clearing that signal on every exit (early refusals too), and
  teaching every reader of the old status the new one.
- Two readers of one question share one predicate. Read an object field by its parts; never
  `esc()` an object.
- A change that adds a validate error, config key, `afk:` key, flag, or a file the runner
  writes outside the repo adds its CHANGELOG.md line in the same change, even outside the
  ticket's allowed paths.
- A guardrail matching evidence against a list fails when the list is empty.
- A `run` that returns a file's bytes passes a `maxBuffer`, and its caller checks
  `result.error` before `status`.
- A change that rewrites another change's test file keeps every test the earlier ticket's
  criteria name.
- An `Edit(...)` or `Read(...)` deny on a sandboxed role also binds its `Bash`
  (`filesystem.denyWrite`/`denyRead`); check what the role's shell must reach first.
- A reader of a cos store event re-checks its payload against its writer's schema (the store
  checks only `ts` and `kind`). A hub section reads its files fail-soft and renders inside a
  try that prints one line, so one bad line never makes the page a 500.
- A span read from a log opens only on the Runner line that starts it, never on the first line
  in the reader's window.

## Before a merge

- Landing: finished work the owner asked for merges into main without asking again (owner's ruling, 2026-12-24), with `afk land <pr>`, once it is reviewed and has passed the checks this file and `.afk-setup/config.yaml` ask for before a merge. Stop and ask on a review blocker, a red check, an epic PR, production data, prices or billing, a path under `oneWayDoors` in `.afk-setup/config.yaml`, or a change to this line or the `land` key.
