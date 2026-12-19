# Every failure mode this runner has hit

One table, drawn from two documents that record failures in different formats:
`AGENTS.md`'s numbered "Failure modes this runner has already paid for" (1–9,
from a 24-task run against Lumina) and `docs/findings.md` sections 3
(correctness and safety, 3.1–3.16) and 6 (process findings, 6.1–6.5, from the
first live epic and twelve lanes).

This file is a projection, not a source. Both originals stay authoritative for
their own numbering and their own prose — nothing here is renumbered, and the
IDs below are the IDs those documents use. Where a row says OPEN, no code
guards it today.

## The numbering disagreement, stated

`docs/findings.md` 5.2 records it, and it is unresolved: **`docs/epic-schema.md`
calls infra-versus-bad-ticket failure mode 4. `AGENTS.md` calls it 7, and its
own #4 is a different failure (a hard quota retried as a soft rate limit, now
FIXED).** So a reference to "failure mode 4" means one thing in `epic-schema.md`
and another in `AGENTS.md`. Lane I addressed both readings and closed neither,
correctly declining to edit `AGENTS.md` on unwired code.

Nothing in this file picks a winner. When a document says "failure mode N",
check which document it means. `AGENTS.md`'s numbering is the one used below,
because it is the one the failure modes themselves are written under.

Two further naming traps worth knowing before reading the table: `AGENTS.md`'s
IDs are bare integers and `findings.md`'s are dotted (`3.4`), so they never
collide; and the two documents overlap in subject matter exactly once — a
session/quota limit killing a lane (`AGENTS.md` #4, `findings.md` 6.5) — where
they describe different halves of the same event and neither cross-references
the other.

## The table

| ID | What you would see | What was actually wrong | Where it is guarded now |
| --- | --- | --- | --- |
| A#1 | Untracked files across the repo gone after a failed integration — draft specs, scratch notes, un-added assets. Two task specs under `planning/tasks/` deleted twice, no warning. | `restoreMain` cleaned with `git clean -fdq -e .afk`; the only exclusion was `.afk`, so everything untracked anywhere was destroyed. | `scripts/integrate.mjs` — `runIntegration` snapshots the untracked list before the merger and `restoreMain` removes only what the merger wrote. Tests "rollback keeps untracked files it did not create" and "rollback with no snapshot removes only Git's own merge leftovers" in `scripts/selftest.mjs`. |
| A#2 | `integration_failed` on a merge whose conflicts were resolved and whose build exited 0. Reason visible only in `verification.json`. | The dirty-tree gate counted one unrelated untracked `.md` file in `planning/tasks/` as failure. | `scripts/integrate.mjs` — the dirty check subtracts the pre-existing untracked snapshot, and every rollback path carries a `failureReason` the runner log prints. Test "rollback restores main exactly and retains the task branch" in `scripts/selftest.mjs`. |
| A#3 | Already-merged work rebuilt from scratch, one wasted builder each time. | Two files claimed to own task status: the scheduler read `.afk/state.json`, and a task added later to `planning/manifest.json` had no state entry, so it defaulted to pending. | Fixed by removing the second opinion, not by reconciling it: the manifest is gone, the in-memory DAG carries no `status`, `.afk/state.json` is sole owner, and `reconcileWithDag` in `scripts/scheduler.mjs` only seeds absent entries. Tests "the DAG's task list is folded into runtime state on restart" and "reconciling never overwrites a lifecycle state already holds" in `scripts/selftest.mjs`. |
| A#4 | All three builders in a 5-minute retry loop against a limit that resets six days out (`try again at Aug 16th`); nothing in the log separates it from a transient limit. | `retryDelay` in `scripts/auto.mjs` falls back to `LIMIT_FALLBACK_MS` whenever the provider sends no machine-readable `resetsAt`, so a hard quota is retried as a soft rate limit. | **FIXED.** `parseResetTime` in `scripts/agent-stats.mjs` reads the reset out of the message text when `resetsAt` is absent. A reset past the 12h `LIMIT_TOTAL_MAX_MS` budget leaves the builder `infra_failed` (merger `integration_failed`) with "quota exhausted until <date>"; a nearer one times the retry to it. `scripts/quota-reset.test.mjs`. |
| A#5 | `Prompt is too long · the request is ~1,344,071 tokens (limit 1,000,000)`; both merge attempts die instantly, task and dependants blocked. The merge itself was minutes of hand work. | The merge prompt inlined a diff that included binary app-icon PNGs as blobs. No prompt-size guard existed. | `scripts/integrate.mjs` — plain `git diff` (a binary renders as one "Binary files differ" line) with a `--stat`-plus-branch-pointer fallback past `DIFF_CHAR_BUDGET`. |
| A#6 | An integration fails on the project's own checks (`eslint .` on a bundled vendor file) though the merge was perfect and the task's checks passed. | Worktrees lived in-repo at `.afk/worktrees/<id>`, so any check that walks the tree walked the lanes. Gitignoring does not help: eslint, ast-grep, prettier and vitest do not read `.gitignore`. | `scripts/worktree.mjs` — lanes live outside the project, under `~/code/worktrees/<repo>/lane/<name>` since #228 (older runs keep their recorded path), overridable with `AFK_WORKTREE_ROOT`. Test "task worktrees live outside the project" in `scripts/selftest.mjs`. |
| A#7 | Every task marching into the same wall; then, separately, good tickets marked `failed` when an expired `claude` login made each builder exit non-zero in under two seconds. | `MAX_CONSECUTIVE_FAILURES` stopped the plan but could not tell an infra fault from a bad ticket, so two unauthenticated processes tripped the breaker and the tickets took the blame. | `scripts/scheduler.mjs` / `scripts/auto.mjs` — `preflightBlockers` probes `claude` and `config.requiredEnv` before the first builder and fails to STDOUT; `looksLikeInfra` classifies a run of sub-second failures across unrelated tasks and leaves them `infra_failed`, not `failed`. (#214) When a check runs `infisical run` or `npm run infisical`, `preflightBlockers` probes the Infisical session too (`usesInfisical`, one detector shared with `scripts/infisical.mjs`); (#210) `scripts/infisical.mjs` probes it again before the baseline and each integration gate, and a gate red on "No valid login session found" is `infra_failed`. Tests "preflight catches a dead login or a missing secret before any builder spawns" and "a wave of near-instant uniform failures reads as infra, not bad tickets" in `scripts/selftest.mjs`. |
| A#8 | Five `afk.mjs run` invocations exit instantly on a feature-branch checkout; the refusal is only in a background log, so the work looks hung rather than rejected. | `auto.mjs` hard-required `HEAD` to be `main`, though `integrate.mjs` merges into whatever `HEAD` is. | `scripts/auto.mjs` — `--base=<branch>` makes the checked-out branch the integration target throughout, and the refusal names the flag. Test "--base lets the orchestrator run from a non-main branch" in `scripts/selftest.mjs`. |
| A#9 | A long vendoring or migration builder dies mid-thought. The diff survives on disk; the reasoning does not, and a successor re-derives it or re-introduces the bug a workaround fixed. | `agent.timeoutMs` bounds a task in wall-clock and nothing bounds it in tokens. | **OPEN.** The counters already exist — the last `usage` object in `.afk/agents/<id>.jsonl`. `AGENTS.md` #9 specifies the fix as a relay (`agent.contextRelayAt`, a `HANDOFF.md`, a fresh builder on the same worktree and branch), not a retry. Nothing implements it today; the skill that did by hand around the Agent tool is retired. |
| F3.1 | A CLI command that exits 0 with no output — reads as "did nothing", not "never started". Lane K lost a debugging cycle to it. | Every script gated its CLI block on a raw `import.meta.url === file://${process.argv[1]}` comparison, which fails silently through a symlinked path (macOS `/tmp` → `/private/tmp`). | `isMainModule` in `scripts/lib.mjs` compares `realpathSync` on both sides; every CLI block uses it, and `grep 'process.argv\[1\]'` returns only `lib.mjs`. |
| F3.2 | Nothing — that is the problem. `verifier` and `supervisor` can write the repository they gate, and the runner would not notice. | `sandbox.filesystem.allowWrite` only WIDENS what an agent may write; it cannot narrow. An empty `allowWrite: []` adds nothing rather than forbidding everything, and Claude Code's default grant of the session's working directory stands underneath it. The `Write`/`Edit` denials do hold, but `Bash` is allowed on both roles and a shell redirect walks around them. | **OPEN, and now measured rather than suspected.** `AFK_LIVE=1 node scripts/live-checks.mjs --check=sandbox` reproduces it — six adversarial sessions plus an unsandboxed control, opt-in so `afk selftest` stays hermetic; `scripts/live-checks.test.mjs` covers the pure half. `plan-reviewer` is genuinely read-only because it denies `Bash` as well. Three fix directions in `findings.md` 3.2 / 1.3; widening the sandbox is not one of them. Also settled here: `--permission-mode acceptEdits` under `-p` auto-denies and does not hang. |
| F3.3 | Nothing observable; it decided whether the herdr deny closed a live hole or a theoretical one. | Live hole. `HERDR_ENV=1` reaches a lane by two routes the runner does not control: the herdr server exports it into every pane it creates, and `worker.mjs` spawns with `{ ...process.env }` so a `--runtime=direct` lane inherits it from the operator's shell. `runtime-herdr.mjs` neither sets nor clears it, which is why neither route is visible in the runner's source. | **CLOSED by the existing deny.** `permissions.denySkills: ['herdr']` on every lane role, verified live to hold even under `--dangerously-skip-permissions`, and asserted on both delivery paths in `scripts/selftest.mjs`. Re-measurable with `AFK_LIVE=1 node scripts/live-checks.mjs --check=herdr-env`. Clearing `HERDR_ENV` in the spawn env was considered and rejected: it would cover only the direct runtime. |
| F3.4 | `afk epic --runtime=herdr` never clears its own baseline check, 100% of the time, while the same suite is green 20+ times from a shell. | `runAuto` published `--runtime` as `process.env.AFK_RUNTIME`, and an exported variable reaches every child process — including the project's own checks. Here the baseline check is this selftest, whose happy path calls `runBuilder` directly and took the herdr path under the inherited value. | The environment channel is deleted: `runAuto` sets the resolved runtime on the in-memory config and `worker.mjs` / `integrate.mjs` read `config.agent?.runtime`. `scripts/epic.test.mjs` runs a baseline check that fails if `AFK_RUNTIME` is set at all. |
| F3.5 | `afk epic` runs a paid plan review, creates the feature branch, writes `.afk/state.json`, attempts the draft PR — then exits 1 (or 0; it was not consistent) on `Dashboard port 4041 is already serving a different project`, leaving branch and state behind. Six concurrent checkouts on one machine, four of them lost to this in one night. | Two defects, one row. The port was a fixed constant, so with more than one checkout of a project a collision is the DEFAULT; and the check lived in `runAuto`, the last thing `afk epic` reaches, so it cost a paid review per attempt. | **CLOSED.** `scripts/dashboard-process.mjs` derives the default port from the checkout's absolute path and scans upward past a port held by another project, probing `/health` rather than `lsof` (which raced the check and still collided). An explicit `PORT=` still wins and is never scanned past. `cliEpic` runs the port probe AND the clean-tree check in its preflight, beside validation — `scripts/dashboard-port.test.mjs` asserts both refuse without the plan reviewer ever being invoked. |
| F3.6 | The merger reports 101,987,629 cache-read tokens as the lane's spend, the runner declares the login expired, integration fails twice and the epic closes incomplete — while `claude -p` answers fine. | `transcriptFile` picked the most recently modified `.jsonl` under the cwd slug. The merger's cwd is the repo root, which is where the operator's own Claude Code session writes, so the merger bound to a human's session and `looksLikeAuthDeath` matched a sentence in their conversation. | `transcriptFile` in `scripts/runtime-herdr.mjs` binds on content — it selects the transcript containing the lane's own prompt path. Accepted cost, stated in `findings.md`: an agent that dies before its first message now falls through to the idle-unreported deadline instead. |
| F3.7 | An unreadable herdr sidebar: **166 `afk-happy-*` workspaces and 1.7GB of `/tmp`**, plus an `agent_pane_busy` failure that burned the merger's one retry. | Downstream of F3.4 — under the leaked `AFK_RUNTIME=herdr` the happy-path test opened a real workspace per run and never closed it, and every `afk epic --runtime=herdr` attempt ran that baseline check. | The env leak is gone (F3.4) and the happy-path test in `scripts/selftest.mjs` pins `agent.runtime: "direct"`. Zero workspaces per suite run, asserted by inspection — a test that talks to a live herdr server would be the wrong trade. |
| F3.8 | Every row in the herdr epic panel starts with six dead characters (`Epic: `) and the label's cut lands mid-word. | `parentLabel` rendered the issue title verbatim into a fixed-width sidebar where every row is already an epic. | `parentLabel` in `scripts/runtime-herdr.mjs` strips the prefix and clips on a word boundary within 38 characters; `scripts/herdr-naming.test.mjs` covers it. Lane rows keep the `<epic>/#<task>` prefix because the agents panel is flat. |
| F3.9 | *"it will be opened on the next `afk epic` run, once a lane has integrated"* printed six times, and the epic closes having never opened a PR. Lane K's whole feature was unreachable in normal use. | `ensureDraftPr` ran only at feature-branch creation, when the branch is byte-identical to its base and GitHub refuses to open a PR. An epic that finishes without a restart has no next run. | `scripts/pr.mjs` — the PR is refreshed at close too, where the branch has commits and the verifier's report exists. Pinned by `scripts/epic-e2e.test.mjs`, whose second test is a gateless epic completing in one invocation, the exact shape that hid this. |
| F3.11 | Every lane commit deletes the tracked `.claude/settings.json`. The net branch diff looks clean because each merge restores it, so a human reviewing the PR would never see it. | `runHerdrRole` wrote `.claude/settings.local.json` as its permission preflight and tore down with `rmSync(<worktree>/.claude, {recursive: true})` — correct only when the runner created the directory. `git add -A` then committed the removal. | Two guards: `clearPreflight` in `scripts/runtime-herdr.mjs` removes only the file it wrote and the directory only if empty; `.claude/` joins `isProtectedPath` in `scripts/lib.mjs`, so any change there is reverted and reported under `revertedProtected`. Pinned in `scripts/selftest.mjs`'s happy path, whose fake builder deletes `.claude/` exactly as the teardown did. Since extended: the revert narrows by JSON key via `protectedEdits` (default `package.json: [scripts]`, so a builder can still wire its own tests into the gate), every reverted path becomes a `needsHumanAction` item on the runner log and in a committed `ACTION-REQUIRED.md`, and a reverted `package.json` or lockfile marks the lane `blocked` rather than letting its checks report a green they did not cover. `.claude/` deliberately does NOT block — no check command reads it, and the teardown produces this revert on every herdr lane. The two routes around this guard are closed as well: `afk validate` refuses a ticket whose acceptance criteria require editing a protected path builders hold no keys on (`unsatisfiable_criterion`), and warns where one is merely mentioned, and a lane that writes a `testScripts` file without registering it in `package.json`'s `scripts` block — no revert involved, which is how three epics shipped a dark suite — is reported as `unrunTestScripts` on the same three surfaces. |
| F3.12 | After a successful epic — three lanes built, three merges landed — the supervisor announces *"the epic closed with nothing merged... the merger never ran"*. True an hour earlier; now the opposite of the truth. | Not a model failure, a cache key. `eventSignature`'s material (taskId, timeouts, exit codes, failed checks) is null or absent for `onEpicEnded`, so every epic-ended event for one epic hashed identically and replayed the stored decision from a budget file that persists across runs. | `eventSignature` in `scripts/supervisor.mjs` includes `tally.status`, `tally.reason` and the passed count; `scripts/supervisor.test.mjs` covers it. The rule worth keeping: a cache key must contain the thing that makes the answer different. Guard: `runSupervisor` skips the cache lookup for `epic_ended`, so every epic end gets a fresh decision (the key still cannot see the head sha or verifier result); `scripts/supervisor.test.mjs` covers it. |
| F3.13 | Lane 8 "idle without a report" after 95 seconds: **exit code 0, zero tokens, empty output log, no transcript, nothing written**. Two dependants blocked, epic closed incomplete. | `herdr agent start` returns when the agent process exists, not when `claude` can read a prompt, so the pointer prompt was typed into a booting CLI and dropped. The preceding `agent_pane_busy` retry is the same race one step earlier. | `scripts/runtime-herdr.mjs` — `agent wait --until idle` before the prompt, `agent wait --until working` after it, and one re-send if the agent is still idle *and* has written no report (the report-file check is what stops a genuinely fast lane being prompted twice). `findings.md` calls this the failure mode the design is worst at: exit 0 with no output is indistinguishable from success at every layer that reads only an exit code. |
| F3.15 | A builder edits files in the project's MAIN checkout from inside its lane: a atlas-workspace lane (task 309, 2026-08-20) edited `src-tauri/mcp/src/acp/session.rs` there, a voice-studio lane (task 115, 2026-08-26) wrote 9 files there, and lanes wrote `~/.claude/projects/*/memory/`. | Lanes run under `--dangerously-skip-permissions`, which removes the layer that refused an out-of-directory `Write`, and the sandbox only governs `Bash`. The implementer had no `Edit(...)` deny at all; the integrator had an empty deny list. | **Partly closed, Claude backend only** (Codex ignores `--settings`). `scripts/roles.mjs` — the implementer carries a PreToolUse hook, `scripts/project-root-guard.mjs`, that refuses its file tools any path under the run's checkout or under this project's lanes directory after resolving symlinks, allowing only the lane's own worktree, which `runBuilder` names when it renders the settings (not the agent's cwd, which follows a `cd`); and `Edit` denies on `~/.claude`, `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gh`. The integrator gets the credential, `Task` and home `Edit` denies on its invocation. Both reach the agent on the direct and herdr runtimes through `--settings`. The guard is a hook and not an `Edit(<root>/**)` deny because Claude Code merges `Edit` denies into the sandbox's `denyWrite`: the first cut of this fix did that and refused sandboxed git the shared `<root>/.git` (`index.lock: Operation not permitted`). Tests "a lane builder's file tools are guarded off the run's checkout…", "no sandbox-bearing payload denies the project root or ~/.infisical", "the project-root guard denies the checkout and every other lane, and allows its own lane and scratch" in `scripts/selftest.mjs`, the root and lane checks in `scripts/unattended.test.mjs`, and the implementer rows of `AFK_LIVE=1 node scripts/live-checks.mjs --check=sandbox` (cwd and sibling blocked). Still open: the run's checkout is the epic worktree under `afk epic --worktree`, so the user's own checkout is not covered there; another epic's lanes, which live under a different lanes directory; and a `Bash` write to the checkout under `--runtime=direct`, where no sandbox is rendered (`foreignWrites` in `scripts/worker.mjs` still detects those). |
| F3.16 | Two builders dead zero-token ~31s after an `afk epic` restart, the breaker tripped; then, on the same run, the integrator's pinned pane hit it too and the epic auto-closed `incomplete` with **six of eight tasks never started**. | herdr does not tie pane lifetime to the parent process, so panes outlive a killed runner and answer `agent_pane_busy` forever — a fault the 2/4/8/16s ladder can only fail slower at. One layer up, `adoptLane`'s `paneAlive` probes with `pane rename`, which succeeds on a pane a stale agent is holding, so the registry kept handing back a pane `agent start` was always going to reject. | `scripts/runtime-herdr.mjs` — `agent_pane_busy` means abandon the pane, not wait: a builder closes its workspace and re-adopts, the integrator rebuilds the parent via `recreateParent`. Once per attempt and only on this fault, because a recovered lane loses its scrollback. Both incidents are pinned in `scripts/herdr-handshake.test.mjs`. Corrects 3.13's reading of `agent_pane_busy` as the same boot race. |
| F6.1 | A lane cut from a stale commit, in one case eight behind. **Four of eight lanes.** Lanes G, H and I each noticed independently and merged `main` in; Lane M reached for `git reset --hard` and the permission layer denied it, correctly. | Fresh worktrees do not start from current `main`, and nothing in the lane brief states the baseline, so a lane cannot tell its own regressions from inherited ones. | **OPEN.** Fix recorded in `findings.md` 6.1: state the exact baseline commit and expected test count in every lane brief, and have each lane assert its baseline before editing. |
| F6.2 | Two isolated lanes writing the same workaround, each with a paragraph explaining why — G and H on `settingsArg` carrying only skill denials; I would have been the third. | Duplicate work across lanes is the signal that a seam is missing in the shared code, not that the lanes are redundant. | **OPEN** as a practice — the specific `settingsArg` gap was fixed once at integration. Worth watching for deliberately at merge time; nothing automates the detection. |
| F6.3 | Lanes G, H and I each forced to edit the same roles test, and two of them conflicted there. | Lane F's test asserted `Object.keys(ROLES)` was *exactly* `["implementer", "integrator"]` — a fact about the world rather than an invariant. | Fixed in kind, not by a guard: `scripts/selftest.mjs` now tests "every role is a record, and the two that exist inherit the project agent". The general rule (do not encode the exact key list) is **OPEN** — nothing enforces it. |
| F6.4 | `docs/build-prompt.md` says "do not run two phases at once", which serializes lanes that do not actually conflict. | The real constraint is the file, not the phase. Splitting by exclusive file surface let F/J/K/E run together, then I/L/M, with two trivial additive conflicts across all of them. | **CLOSED by deletion** — `docs/build-prompt.md` carried the phase rule and no longer exists; the build it governed is over. The finding stands as evidence for the next one: split by exclusive file surface, not by phase. |
| F6.5 | Lanes M and N both die to `You've hit your session limit` with a full working tree of uncommitted work and no commit; the state is only visible via `git status` inside a worktree nobody would think to look in. | A session limit kills a lane mid-edit. Nothing was lost — what made recovery cheap was the dead lane's accurate last line and a suite that located the damage (N left `supervisorMode` computed and never read, producing two red tests from one cause). | **OPEN.** Ticket recorded in `findings.md` 6.5: a lane that dies should commit its tree as WIP so `git log` shows the state. Related to `AGENTS.md` #4 (FIXED), which covers the retry behaviour rather than the survival of the tree. |

`AGENTS.md` entries are prefixed `A`, `findings.md` entries `F`. Both keep their
source numbering exactly; the prefixes exist only so the two schemes can share
one table.

## What is deliberately not in the table

`findings.md` **3.10** ("The end-to-end walk now has a test") records a gap in
coverage rather than a failure with a symptom, so it has no "what you would see"
to put in a row. It is worth reading anyway: `scripts/epic-e2e.test.mjs` exists
because epic #3 failed five times on things every unit test was green about, and
three of its assertions were written by first reproducing a live bug and
watching them fail. It also names two traps that cost time while writing it —
the fake agent sniffed for the word "contradiction" to recognise the
plan-reviewer, which the ledger's own prompt block contains; and reporting
agents must put their JSON in `result` as well as the message, because
`agent-stats.mjs` prefers `result`.

Sections 1, 2, 4 and 5 of `findings.md` are out of scope here: 1 and 2 are
unbuilt or unwired work, 4 is decisions awaiting a human, and 5 is documentation
defects. The one exception is 5.2, the numbering disagreement, which is stated
above because it changes how the table itself is read.

---

# From the epic reflections — what recurred

Twelve epic reflections, written 19–21 August 2026 across three projects
(`voice-studio` #1–#6 and #47, `brightpath` #1 and #9 twice, `atlas-workspace`
#296 and #301), 2,600 lines of prose, plus the later reflections a row names
explicitly (`voice-studio` #68–#69, `atlas-workspace` #375). Read one at a time
each is a war story.
Read together, a dozen causes account for nearly all of it, and the ones that
cost the most are the ones that recurred.

Same rule as the table above: **this is a projection, not a source.** Unlike the
first table, whose sources are `AGENTS.md` and `findings.md`, this one projects
over a third set that is also in this repo — the twelve files under
`docs/<project>/reflection/`. They stay authoritative for their own detail;
nothing here is a new finding, and the value is the count.

Status is stated per row and was checked against the code, because several of
these were fixed *because of* the reflection that recorded them — including six
closed in the same change that added this section. A row's status is a claim
about the code, so it goes stale the way any comment does: check it before
acting on it.

Epic keys: `SC` = voice-studio, `SK` = brightpath, `GP` = atlas-workspace.

| # | What recurred | Epics | n | Status today |
| --- | --- | --- | --- | --- |
| R1 | **The only step that reads the code did not.** The closeout verifier was skipped because the epic closed incomplete (SC1, SC3, SC4×2, SC5×3, SC6), never ran because the epic never closed (SK9), or ran and had its report thrown away (SK9r2). Every time it *did* run, or was run by hand, it found something no check could: a data-loss bug, a bypassable feature gate, a recogniser-aborting mutex, a screen with no exit, two blockers on nine green lanes. | SC1 SC3 SC4 SC5 SC6 SK9 SK9r2 GP301 | 8 | **Closed.** `ensureCloseoutVerifier` runs because the epic *stopped*, and runs before acceptance; `runVerifier` now parses `reportText(raw)` — every message the agent emitted — so a post-answer message cannot replace the deliverable. `plan-review.mjs` and `supervisor.mjs` read the same way. |
| R2 | **Dashboard port 4041 was a constant.** With five checkouts on one machine a collision is the default, not the edge case. Cost ≥11 dead starts, ≥6 billed plan reviews, and three separate agents rediscovering it the same night. Exit code was 0 in SC6 and 1 in SC4, from one cause. | SC1(cause) SC2 SC3 SC4 SC5 SC6 | 5 | **Closed** — F3.5. Port derived from the checkout path, probed in `cliEpic`'s preflight before the plan review. |
| R3 | **`gate: after` was dispatched to a builder.** A ticket no agent can satisfy got a worktree and a lane, then landed `blocked` (SC1, SC3), `failed` (SC4) or `passed` (SC2, SC5) depending on which judgement the builder made — two identically-shaped device-acceptance tickets, opposite lifecycle states, same night. | SC1 SC2 SC3 SC4 SC5 | 5 | **Closed** — `auto.mjs` admits a `gate: after` task straight to `awaiting_acceptance`, no lane, no builder. |
| R4 | **A test that never runs is indistinguishable from a test that passes.** A lane wrote a suite and failed to register it (SC1×2, SC2), had the registration reverted as a protected path (SC3, SC5 — 380 dark assertions), worked around the revert with a `process.exit(1)` side-effect import (SC6), or wrote a timing budget whose only test is `#[ignore]`d (SK9r2). Both repos' `CODING_STANDARDS.md` already forbade it. | SC1 SC2 SC3 SC5 SC6 SK9r2 | 6 | **Mostly closed** — F3.11: `protectedEdits` permits `package.json`'s `scripts`, `unrunTestScripts` is reported, `afk validate` refuses an `unsatisfiable_criterion`. **Open:** a numeric criterion with no check that can fail on it. |
| R5 | **The plan reviewer was right and nothing acted on it.** `unsatisfied_criterion` predicted SC5's epic delivering the opposite of its purpose and SC3's two-readings bug, exactly, for free, before any token was spent. A `missing_dependency` read as a coordination note became GP301's two blockers. SK1's `scope_overlap` fix was never applied. | SC3 SC4 SC5 SC6 SK1 GP301 | 6 | **Half closed** — `unsatisfied_criterion` now always blocks while the tasks it names are pending. `scope_overlap` / `missing_dependency` stay advisory *by design*; GP301 is the case against that. **Open as policy.** |
| R6 | **The defect lives in the seam, and no lane can see a seam.** Lanes copied what the epic told them to share (SC1, four duplications), built a lock and an attempt cap with a deep link belonging to neither (SC4), added a third claimant to a single-owner mutex (SC5), shipped a modal with no way out (SC47), and shipped both halves of a join with the call never made (GP301, "may integrate in either order"). | SC1 SC4 SC5 SC47 GP301 SK1 | 6 | **Open, structural.** Per-lane checks cannot see seams by construction. R1's verifier is the only thing in the pipeline that can. |
| R7 | **A fatal that exits 0, or whose reason reaches no durable log.** The port collision (SC2, SC3, SC6), a stray `.claude/` blocking a worktree (SC47), the runner dying on a `git add` exit code with nothing logged anywhere (GP301) — and SK9, where the `linked_worktree_source` fatal went to an uncaptured stdout, so the same run was started again three hours later and died identically. | SC2 SC3 SC4 SC6 SC47 SK9 GP301 | 7 | **Closed.** Both halves: `runAuto`'s main loop has a `catch` that logs `AUTO: fatal — <stack>` before rethrowing, and every startup refusal goes through `refuse`, which writes stderr *and* the log. A log line at the end of a file nobody is reading was still silence, though: four atlas-workspace epics sat dead for 7 minutes to 2h13m (#144). The catch now also records `fatal: { at, message }` in state, which `afk status` and the dashboard print as "orchestrator exited at …", and fires an `orchestrator_fatal` notification that is on by default. ENOSPC in a lane and a failed post-merge worktree removal no longer reach this catch at all. |
| R8 | **Stale state outliving the thing it describes.** `blocked` with `blockedBy: 35` after #35 passed (SC5). `activeWorkers` ghosts surviving `afk reset`, consuming both slots (SK9). A months-dead epic-1 gate rendered as live (SK9, SK9r2). A ledger surviving a closed epic into the next one (GP296). A lane green on disk and `running` in state (GP301). | SC5 SK9 SK9r2 GP296 GP301 | 5 | **Half closed.** `reset` now frees the task's `activeWorkers` slot, and `deriveBlocked` already re-derives `blocked` every turn. **Open:** a merged-and-pruned epic still renders its last gate as live and the ledger still outlives the epic that wrote it (both were tracked in `docs/dx-proposals.md` 1.3 / 2.3, a file that no longer exists). |
| R9 | **The PR disagreed with the branch.** Frozen at creation for the whole acceptance window (SC2), rendered from run state while the remote was six commits behind so the table claimed code the diff did not contain (SC4), never pushed at all (SC5×2), never opened (SC6), stale for the entire middle of a six-hour run (GP301). | SC2 SC4 SC5 SC6 GP301 | 5 | **Closed** — `pr.mjs` pushes before rendering; the body is refreshed on entering `awaiting_acceptance` and at close. |
| R10 | **The first integration of every epic is a fast-forward**, by construction, and the integrator refused it — then retried the identical deterministic condition 60 seconds later. In SC4 it stranded four of five tasks on a merge-shape technicality. | SC4 SC5 SC47 | 3 | **Closed** — `integrate.mjs` creates the merge itself with `--no-ff`. |
| R11 | **Killing the runner does not kill its lanes.** Three agents still generating 41 minutes after a foreground start died at the tool timeout (SK1); six `claude` processes alive two hours after a crash, holding their herdr panes, invisible to `state.json` because their pids were never recorded (GP301). Found only by cwd (`lsof -a -p <pid> -d cwd`), never by argv. | SK1 SC47 GP301 | 3 | **Partly closed by #55.** Lane pids are written to run state, cleared on completion, and every signal or fatal path sends SIGTERM to each recorded pid and reports its verified fate. **Open by construction:** teardown can only reach a pid the runtime recorded; survivors with no pid are findable by cwd alone. Epic #841 (#136) was a case the teardown claim above does not cover: five builders outlived the fatal and were found by cwd. Why their recorded pids survived is not established. #144 does not fix that; it makes the death visible, so `afk status` now prints the fatal line and shows those rows as `running (orchestrator exited)` instead of `running`. |
| R12 | **A lane that never made an API call was blamed on its ticket.** Zero tokens, zero files, clean exit: 31s (SC6 #25), and 114,456 ms / 114,711 ms — 250 ms apart on a 900 s timeout — for SC47 #49 and #51, a fixed herdr deadline, not two flukes. | SC6 SC47 SK1 | 3 | **Closed.** `neverReachedApi` marks a zero-token lane `infra_failed` rather than `blocked`, leaves the ticket unmarked, and tells the breaker so — `looksLikeInfra` no longer needs the failure to be fast, only spent-nothing. Absent counters read as no evidence, so a direct-runtime lane that honestly refused its ticket is untouched. |
| R13 | **`runs/` is damned either way.** Gitignore it and `git add` exits 1, killing the runner mid-flush and blinding crash recovery into rebuilding four finished lanes (GP301, then GP296 hours later in a second checkout because the fix lived on a feature branch). Commit it and every reviewer that meets the repo calls it litter (SK9r2, SC5). | GP301 GP296 SK9r2 SC5 | 4 | **Closed, twice.** First by `runsIgnoredRefusal`, which refused a gitignored `.afk-runs/` at startup rather than `git add -f`-ing past it and leaving the crash sweep blind. Then by removing the reason (#106): the lane's verification record is a git note on its task commit (`refs/notes/afk-verification/<id>`) and the integration record stays under `.afk/runs/`, so nothing of the runner's is committed, staged or gated — the refusal is gone with it. Five more occurrences of the "litter" half had by then failed consumers' `format:check` at integration. |
| R14 | **The run used a different config than you meant.** An uncommitted `maxParallel` never reaches lane worktrees (SC1). A dirty `.afk-setup/` aborts the run *after* the branch and the paid review (SC2). An epic whose spec named its base four ways in prose still got `--base=main` (SC47). A fix committed mid-run was silently dropped by lane integration (SK1). | SC1 SC2 SC47 SK1 | 4 | **Partly open.** Clean-tree is now in `cliEpic`'s preflight; `base:` in the `afk:` block, and persisting the resolved base across restarts, are not. |
| R15 | **The repo's baseline was red before the run started.** `prettier --check` failing on `main`, then the runner's own unaligned `docs/progress.md` poisoning it for every future lane (SK1); `main` failing its own 4,650-test suite roughly once per run, shifting file each time, reported in words that read like the epic's fault (GP296). | SK1 GP296 | 2 | **Open.** The baseline failure message still does not name the base branch and its SHA. |
| R16 | **The run was narrower than the DAG.** GP375 ran `maxParallel=2` against three dependency-free roots, so 380 sat unstarted for 34 minutes of a 117-minute scheduler window. SC68 ran at 1 and spent 1,292s of builder time against a ~712s critical path. Both times a project-wide default sized a graph it had never seen. | GP375 SC68 | 2 | **Closed** — `effectiveMaxParallel` in `scripts/epic.mjs` raises the configured `maxParallel` to the DAG's root width, bounded by `cpus().length` and never below what the operator set, and `afk validate` warns `parallelism_raised` naming the configured value, the new one, the root width and the core cap. Holding it down is legitimate and the escape hatch is `max_parallel` in the epic's `afk:` block, which caps outright: every lane is a full agent session with its own bill, and lanes that touch the same file pay a conflict for the width — SC68's two roots both appended to `package.json`, which is why SC69 stayed serial on purpose. |
| R17 | **Two epics, one clone, one file.** `--worktree` lets two epics run at once against one checkout and nothing reconciles their scopes. GP388 and GP389 both claim `locales/en.json` — #388 owning the `agents.*` keys, #389 the `compose.*` keys — which is region-disjoint on paper and identical to the runner, because scope is enforced per FILE and never per key. Two lanes in two epics write that file on two branches; nothing warns, nothing holds, and it surfaces as a merge conflict at 3am. | GP388 GP389 | 1 | **Closed** — `liveEpics` in `scripts/worktree.mjs` enumerates every epic running against the clone (the main checkout plus every registered worktree under the epics base), liveness taken from `orchestratorPid` and nothing else so an unarchived `.afk/state.json` cannot block a new run forever, and `afk validate`/`afk epic` warn `epic_scope_clash` naming the other epic, its branch, the shared files and its root. A WARNING on purpose: the signal is `epicModifiedPaths`' prose scan, two epics may legitimately share a file, and there is no cross-epic scheduler to hold a lane against — holding at admission would either fire on every lane (`allowedPaths` is `**` for all of them) or deadlock with no arbiter to break it. `**` counts as claiming everything, never as claiming nothing. |
| R18 | **The merger's own merge came out with one parent.** Not R10: there the runner refused a merge git could only fast-forward. Here the branch needed a real merge, the merger agent ran, exited 0 and left a clean head holding the task tip — with one parent. The gate rejected it as "a fast-forward, not a real merge" before any check ran, and GP841's task 849 requeued behind two lanes for 27 minutes. | GP841 | 1 | **Closed** — `runIntegration` resets to `integrationBase`, redoes the merge with `--no-ff` and goes on to the checks, recording `redoneNoFf`. A redo that conflicts (the merger linearised a conflicting merge) is rolled back with that reason. Commits the merger added on top of the task are discarded; the head it left is kept as `redoneNoFf.singleParentHead` (#145). |

## The three shapes underneath the eighteen

**The cheap deterministic check runs after the expensive irreversible one.**
R2, R7, R13, R14 and SK9's runtime probe are all the same ordering defect: a
port, a `git check-ignore`, a `git rev-parse --git-common-dir`, a dirty-tree
test — each free, each deterministic, each discovered after a branch existed
and a plan review had been billed. Every one of them is a preflight that was
written somewhere else in the file. `afk validate` checks the DAG exhaustively
and the environment it is about to hand the DAG to not at all.

**Advisory output that is right and changes nothing is a gate that was never
built.** R1, R5 and the supervisor across nine epics. The supervisor diagnosed
the fast-forward, the poisoned baseline, the human gate, the prunable
checklist, and a verifier that was lying about its own report — correctly, every
time, into a log line. The plan reviewer predicted two of the worst outcomes in
the set before a token was spent. The system's most accurate components are the
ones wired to no consequence.

**`passed` means two commands exited zero.** R4 and R6 are the two ways that
bites: the check that never ran, and the defect that lives between the lanes
each check covers. Twelve epics produced six instances of the first and six of
the second, and in every single case the reading of the code — by the closeout
verifier, by a post-run `/code-review`, or by a human asking a sideways question
— is what found it. Nothing else ever did.

## AGENTS.md failure modes in full

Moved from `AGENTS.md`, which keeps the numbered list and stays the owner of these
numbers. Headings are demoted one level; the text is unchanged.

#### 1. A failed integration deletes the user's untracked files — FIXED

`restoreMain` used `git clean -fdq -e .afk`, whose only exclusion was `.afk`, so
**every untracked file anywhere in the repo was destroyed** — draft specs,
scratch notes, un-added assets. Two task spec files under `planning/tasks/` were
deleted twice with no warning.

`runIntegration` now snapshots the untracked file list before the merger starts
and passes it to `restoreMain`, which removes only what the merger itself wrote
and returns that list for the log. A caller that cannot supply a snapshot (the
crash-recovery paths) removes nothing but Git's own `.orig`/`.rej` leftovers.

#### 2. Unrelated untracked files fail an otherwise clean integration — FIXED

The gate treated any dirty tree as failure, so a merge whose conflicts were
resolved correctly and whose build exited 0 was marked `integration_failed`
because one unrelated untracked `.md` file sat in `planning/tasks/`. The reason
lived only in `verification.json`.

The dirty check now subtracts the pre-existing untracked snapshot, and every
rollback path carries a `failureReason` string that the runner log prints.

#### 3. Two files both claimed to know a task's status — FIXED, differently

The scheduler reads lifecycle from `.afk/state.json`, and a task added to
`planning/manifest.json` afterwards had no entry, so it defaulted to pending and
**already-merged work was rebuilt** — one wasted builder each time. The original
fix was `reconcileWithManifest`: seed absent tasks, adopt a manifest `passed`
over a state `pending`, log every disagreement, and let an in-flight lifecycle
outrank the manifest.

That fix patched a disagreement the design should never have permitted. The
manifest is gone, and with it the second opinion: the spec (the DAG, held in
memory) carries no `status` at all, and `.afk/state.json` is the sole owner of
lifecycle. Nothing can now disagree with state, so there is nothing to adopt.

What holds the property today is `reconcileWithDag`, which seeds a state entry
for every DAG task that has none and reports every state entry the DAG no longer
names. A missing entry now genuinely means "never run", rather than "possibly
already passed, ask the other file". The adoption branch was deleted rather than
ported: keeping it would have required inventing a second status source to adopt
from.

Held by "the DAG's task list is folded into runtime state on restart" and
"reconciling never overwrites a lifecycle state already holds" in
`scripts/selftest.mjs`.

#### 4. A hard quota is retried as if it were a soft rate limit — FIXED

`retryDelay` in `scripts/auto.mjs` fell back to `LIMIT_FALLBACK_MS` when the
provider sent no machine-readable `resetsAt`. Observed: a reply of
`You've hit your usage limit ... try again at Aug 16th` — six days out — put all
three builders into a 5-minute retry loop that could never succeed, bounded only
by the 12h `LIMIT_TOTAL_MAX_MS` cap.

`parseResetTime` in `scripts/agent-stats.mjs` now reads the reset out of the
message text when the structured field is absent ("try again at 5:04 PM",
"try again at Aug 16th", "resets 6:30am (Asia/Calcutta)"). A reset inside the
12h `LIMIT_TOTAL_MAX_MS` budget times the retry to it; one past it leaves the
builder `infra_failed` (the merger `integration_failed`) at once with "quota
exhausted until <date>". Held by
`scripts/quota-reset.test.mjs`.

#### 5. The merger agent has no prompt-size guard — FIXED

An integration whose diff included binary app-icon PNGs died with `Prompt is too
long · the request is ~1,344,071 tokens (limit 1,000,000)`. Both attempts failed
instantly and identically, then the task and every dependent was marked blocked.
The merge itself was trivial and completed by hand in minutes.

The merge prompt now uses a plain `git diff` — which renders a binary as one
"Binary files differ" line instead of the blob — and falls back to `--stat` plus
a pointer to the branch when the patch exceeds `DIFF_CHAR_BUDGET`.

#### 6. In-repo worktrees poison the project's own checks — FIXED

Task worktrees lived at `.afk/worktrees/<id>`. A worktree is a full copy of the
repo, so any check that walks the tree walked them too: `eslint .` descended into
a lane, found a bundled vendor file inside it, and failed an integration whose
merge was perfect and whose own checks had passed. Gitignoring `.afk/` does not
help — eslint, ast-grep, prettier and vitest do not read `.gitignore`, and no
runner-side configuration fixes this for every project's toolchain.

Lanes now live outside the project entirely, at
`~/.afk-claude/worktrees/<sanitised-project-path>/<id>/<repo>`, keyed by absolute path
so two checkouts of one repo never collide. `AFK_WORKTREE_ROOT` overrides it.
`.afk/` still holds state, logs, prompts, streams and recovery patches.

#### 7. Tasks failing back to back march the whole plan into the same wall — FIXED

A broken baseline or a bad shared dependency fails every task for a reason no
builder can fix from inside its own scope. `MAX_CONSECUTIVE_FAILURES` stops the
scheduler from starting new builders after two terminal failures with no
intervening pass; in-flight work still drains and integrates. Any single pass
resets the count, so unrelated failures across a long plan never false-alarm.

The breaker could not tell an infra fault from a bad ticket, though. An expired
`claude` login made every builder exit non-zero in under two seconds; the
scheduler read each as a *task* failure, so two unauthenticated processes tripped
the breaker and good tickets were marked failed for a fault no builder could fix.

Two guards now distinguish the two. A preflight (`preflightBlockers`) runs before
the first builder is spawned: it probes that `claude` answers a trivial prompt
and that every `config.requiredEnv` secret is present, and fails to STDOUT with
`AUTO: not authenticated` / `AUTO: missing env <NAME>` — not just the background
log, the same trap as the base-branch guard in #8. And when the breaker does
trip, `looksLikeInfra` classifies the cluster: a run of sub-second failures
across *unrelated* tasks (the worker now records each builder's `durationMs`) is
reported as suspected-infra and the tickets are left `infra_failed`, not `failed`
— unproven, not bad, and re-runnable once the environment is fixed. A genuine
run of bad tickets still halts and marks them as before.

The same split holds for a secret store's login (#210): when any check runs
`infisical run`, preflight (and each baseline and integration gate) probes the
session non-interactively and refuses with "Infisical login expired: run
`infisical login --domain=<domain>`, then rerun.", and a gate red on "No valid
login session found" is classified infra, not the ticket.

#### 8. The main-only guard refuses feature-branch checkouts, silently — FIXED

`auto.mjs` hard-required the current branch to be `main`, though nothing in the
merge logic does — `integrate.mjs` merges into whatever `HEAD` is. On a real
run, five `afk.mjs run` invocations against a feature-branch checkout exited
instantly with the refusal visible only in a background log; the work looked
hung, not rejected.

`--base=<branch>` now makes the checked-out branch the integration target
(branching, ancestry recovery, cleanliness checks and the merger prompt all
follow it), and the refusal message names the exact flag to pass.

#### 9. A builder that exhausts its context loses its reasoning, not its diff — OPEN

`agent.timeoutMs` bounds a task in wall-clock, and nothing bounds it in tokens.
A long vendoring or migration task can fill its context window and die
mid-thought. The diff survives on disk; what is lost is everything the builder
learned and never wrote down — which source files it deliberately skipped, why
a workaround exists, which trap it already hit and solved. A successor re-derives
all of it, or worse, re-introduces the bug that the workaround fixes.

The counters needed to see this coming are already being written. Each turn in
`.afk/agents/<id>.jsonl` carries a `usage` object, and
`input_tokens + cache_creation_input_tokens + cache_read_input_tokens` from the
**last** one is the live context size. Reading those numbers costs nothing and
does not require reading the transcript body.

Shape of the fix, if this is built into the runner:

- an `agent.contextRelayAt` fraction (0.45 is a reasonable default — a relay
  must leave the builder enough room to write a good handoff, which is itself
  expensive);
- the worker polls the counters and, on crossing, sends the builder a relay
  instruction rather than killing it;
- the builder brings the tree to a coherent state, commits, and writes
  `.afk-runs/<id>/HANDOFF.md`: acceptance criteria as done / in-progress /
  not-started, the exact next action, incomplete files by path, the current
  exported API, and every non-obvious decision;
- a fresh builder starts on the **same worktree and branch**, so the commits are
  inherited, with the handoff prepended to the original task prompt.

This is a relay, not a retry: the existing retry path deliberately starts from a
clean worktree with a fresh agent, which is right for a failed builder and wrong
for a full one.

Read the counters from inside the worker's existing supervision of its child, not
from a separate poller. The worker already owns the builder's PID and already
waits on it, so "has this builder finished?" is answerable directly. A poller
that infers liveness from the transcript instead has to guess a terminal marker,
and the retired `parallel-lanes` skill leaked nine such watchdogs doing exactly
that: it guessed `"type":"result"`, which the Agent tool's session JSONL never
writes, so the only exit path that could fire was a token threshold and every
lane that finished cleanly left its watcher polling — the oldest for six hours.
It orchestrated through the Agent tool and had no PID to hold. The runner does,
and must not throw that away.

Not built in yet. Until it is, a builder that runs out of context is lost work.
