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

Found running this runner against a real project (Lumina, 24 tasks). Before changing
the file a failure mode names, read its write-up. Eight are fixed and held by a test;
one is open.

**Fail direction.** Every guard here names which error is worse and fails the
safer way — and says so at the guard, so the choice is visible in review instead
of re-decided from scratch. A transport failure fails **open**: the verifier
report channel falls back to harvested prose when the agent's report file is
missing, because a lost report must not sink a real verdict. A judgment gate
fails **closed**: the plan reviewer refuses an epic on an `unsatisfied_criterion`
before a branch exists, because the cheap moment to stop bad work is before it
runs. A new guard that cannot say which way it fails is not finished.

**Numbering.** This document is the single owner of failure-mode numbers. A bare
"failure mode N" anywhere in the repo means the N in the list below; a reference
to any other document's list must say so ("this document's failure mode 4").

Full write-ups, with the fix and the test that holds each, are in `docs/failure-modes.md`
under "AGENTS.md failure modes in full".

1. A failed integration deletes the user's untracked files — FIXED
2. Unrelated untracked files fail an otherwise clean integration — FIXED
3. Two files both claimed to know a task's status — FIXED, differently
4. A hard quota is retried as if it were a soft rate limit — FIXED
5. The merger agent has no prompt-size guard — FIXED
6. In-repo worktrees poison the project's own checks — FIXED
7. Tasks failing back to back march the whole plan into the same wall — FIXED
8. The main-only guard refuses feature-branch checkouts, silently — FIXED
9. A builder that exhausts its context loses its reasoning, not its diff — OPEN

## Working on this runner

- `node afk.mjs selftest` exercises the runner without making real agent calls.
  Run it before and after any change to `scripts/`.
- No new code comments. `scripts/no-comments` (run by `scripts/no-comments.test.mjs`)
  fails when a file has more comment lines than `scripts/no-comments.baseline` allows;
  a file not listed gets none. Say it in the code (a name, a constant, a test) or in a
  record under `docs/adr/`, where the swept comments now live, grouped by subject, each
  under ``### `path`: <code line>``: before changing a file, read its entries
  (`grep -l scripts/foo.mjs docs/adr`). After deleting comments run `scripts/no-comments --update`, which only lowers
  the baseline; `--show <file>` prints a file's comment lines. An ignored error is a
  bare `catch {}`; the reason, if any, lives in `docs/adr`.
- A test that needs a port takes one from `freePort()` in `scripts/free-port.mjs`,
  which binds 0 and lets the kernel choose. Fourteen call sites used to compute
  one from `process.pid` with a per-file base and modulus; the ranges overlapped,
  and three files walked upward from their base onto a neighbour's port. The
  suite runs files concurrently, so it read as flake — one failure per run, a
  different test each time, every one passing in isolation. Three reds in four
  runs became zero in four. Where the call site is a synchronous `spawnSync`
  helper, hoist one port to a module-level constant: the collision was between
  files, never within one.
- What the suite structurally cannot check — whether Claude Code HONOURS the
  permission payload the runner builds — lives in `scripts/live-checks.mjs`,
  opt-in behind `AFK_LIVE=1` so the suite stays hermetic and offline. Re-run it
  after any change to a role's `permissions` block. `sandbox.filesystem.allowWrite`
  only ever WIDENS, so it can never deny a role its own working directory: what
  keeps `verifier` and `supervisor` off the repository they judge is that
  neither runs there (`roleCwd` in `scripts/worktree.mjs`; `docs/findings.md`
  1.3 and 3.2, and `docs/permissions.md` for the whole model). If this check
  goes red, do not make it pass by widening the sandbox.
- A lane's `verification.json` is INPUT, not build output, and it lives as a git
  note on the task commit (`refs/notes/afk-verification/<id>`, `readLaneVerification`
  in `scripts/worktree.mjs`), never as a file on the branch. `auto.mjs` reads it back
  on restart to decide whether a committed lane is safe to integrate. It used to be
  committed as `.afk-runs/<id>/verification.json`, which put runner bookkeeping under
  the consumer's `format:check` at integration on five epics across two repos (#106).
  What still reaches a branch under `.afk-runs/<id>/` is `ACTION-REQUIRED.md`, and
  `closeEpic` removes this epic's `.afk-runs/<id>/` and `.agents/evidence/<id>/` from
  the RUN branch in one final commit, after the verifier and the fix gate have read
  them (`scripts/sweep.mjs`). Task branches are never swept: an `incomplete` close
  leaves failed lanes alive and their salvage path still reads the note off them.
  The pre-rename `runs/` path is still recognised on read for history from before
  the move. A commit added on top of the builder's has no note, so the restart path
  rebuilds the lane; `afk salvage <id>` (`scripts/salvage.mjs`) re-runs the lane's
  checks at the new tip and attaches a fresh note there. Never copy the builder's
  note onto a commit it did not verify.
- Generated or provider-specific command strings belong in `buildAgentCommand`
  and its neighbours in `scripts/lib.mjs`, so the runner and its self-tests
  cannot drift apart.
- A gate is green on the commands that ran. A command it skipped on purpose (the
  #176 W3 Rust skip) goes on the gate event as `skipped`, and is never counted as
  a command that is missing (#177 F1).
- A file written by appending JSON lines is read as JSON lines (`readJsonl`),
  never with `JSON.parse` over the whole file: one line parses, two do not (#177 F2).
- A number built from several parts is null when any part is null (`allKnown`).
  Dropping the null parts and summing the rest reads unknown as zero (#177 F3).
- A sum of costs never writes `costOf(...) ?? 0`: an unpriced part makes the sum null, and a cumulative series stays null from that point on. The spend buckets in `collectUsage` read an unpriced message as $0 and drew a curve that understated the run (#273 F1).
- If a report number needs a value the measure rows do not hold, add the value to
  the row writer (`scripts/measure.mjs`). Do not ship the number as always null (#177 F4).
- A row-writer parameter added with a `null` default is tested through its production
  caller, not by passing the value by hand: `buildMergeRow` gained `state`, its test
  supplied it, and `merge.mjs` never did, so every real merge row was null (#292 F1).
- A batch of calls to a rate-limited API (Jev) runs through a bounded pool, never
  `Promise.all` over the whole list, and a skipped answer shows as `skipped` in any
  table a human reads, not as its fallback value: `jev-calibrate` sent 2xN requests
  at once and printed a 429 as `critical` (#292 F2).
- A safety check ported for one backend is gated on that backend unless the ticket
  asks for it everywhere. The Codex stop check ran on every Herdr lane, so a Claude
  lane that reported done but could not be proven stopped halted the epic, where
  main returned it as done (#292 closeout).
- A path matcher's tests cover every pattern shape the config accepts. A door or
  scope with no wildcard is a directory too, and a file inside it must match;
  `doorHit` failed open on `supabase/migrations/001.sql` (#190 F1).
- A constant nothing reads is deleted, not exported for later (#190 F3).
- Once a run has passed preflight, a side surface (the dashboard) that fails to
  start is a warning, not an exit. A server's startup warm-up never does
  synchronous work sized by the machine (a scan of every transcript) on the
  thread that answers its health check.
- A server listens on the host its health probe dials. On macOS a `::` bind
  succeeds beside another process on `127.0.0.1:<port>`, so the probe reached
  that process and a taken port read as a `/health` timeout (#277). Its printed
  URL names that same host, never `localhost`: `localhost` resolves to ::1 first,
  and with a process on `::` at the port a `localhost` link opened that process.
  The probe opens a fresh connection each time (`agent: false`): a kept-alive
  socket to that process outlived the dashboard's bind (#277).
- Making a component optional means finding every reader that took its
  presence as "the run is up" and giving them a signal of their own: `afk start`
  and the hub both keyed on `state.dashboard` (#277). Every exit clears that
  signal, early refusals included (the Infisical refusal left it set, so a dead
  run read as up), and every reader of the old status learns the new one (the
  check-in's stall check knew only "running") (#277).
- Two readers of one question share one predicate. The hub kept its own copy
  of "has an open gate" and missed the `gate: before` gates the check-in's
  `openGates` counts; clearing `state.dashboard` also dropped closed runs from
  `listRuns`, so the artifact's 24 h closed card worked only in a test that
  hand-built `closedAt` (#273). A drawer reads an object field by its parts:
  `esc(run.fatal)` printed `[object Object]` on the artifact (#273).
- A change that adds a validate error, a config key, an `afk:` key, a flag or a
  file the runner writes outside the repo adds its CHANGELOG.md line in the same
  change, even when CHANGELOG.md is outside the ticket's allowed paths (#190 F4).
- A guardrail that matches evidence against a list fails when the list is empty.
  Zero steps matching zero checklist lines is no evidence; `walkthrough` passed a
  gate issue with no `- [ ]` line (#186 F1).
- A `run` that returns a file's bytes passes a `maxBuffer`, and its caller checks
  `result.error` before it reads `status`. The 1 MB default reported every real
  screenshot as "a new baseline" (#186 F2).
- A ticket that rewrites another ticket's test file keeps every test the earlier
  ticket's criteria name. #189 replaced `scripts/merge.test.mjs` and dropped #187's
  no-PR test and its read allowlist (#186 F5).
- An `Edit(...)` or `Read(...)` deny on a role that renders a sandbox also binds
  its sandboxed `Bash`: Claude Code merges them into `filesystem.denyWrite` and
  `denyRead`. Check what the role's shell must reach before adding one. A
  project-root `Edit` deny broke git in every linked worktree, and a
  `~/.infisical` `Read` deny broke offline `infisical run` (#204).
- A reader of a cos store event re-checks its payload against the schema its
  writer used; the store checks only `ts` and `kind`. A hub section reads its
  files fail-soft and renders inside a try that prints one line, so one bad
  line never turns the page into a 500 (#269).
- A span read from a log opens only on the Runner line that starts it, never on
  the first line in the reader's window: a log adopted mid-epic otherwise draws
  a span that never closes (#269).
