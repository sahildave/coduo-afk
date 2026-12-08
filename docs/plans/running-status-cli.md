# `afk ps`: what is running right now, and is it alive?

Status: debated with Fable 5 (two rounds, all points settled) and implemented in `scripts/ps.mjs`. The sections below are the plan as first written; **What the debate changed** at the end overrides them where they differ.

## Why

On 2026-12-08 the chief of staff ran `pgrep -fl "afk epic 80"`, got nothing, and told
the owner factory epic #80's runner had exited. It was alive: pid 98184 runs
`node …/afk.mjs epic 80 --base=main --worktree`, and its child pid 98187
(`scripts/epic.mjs epic 80 …`) is the orchestrator that `.afk/state.json` records as
`orchestratorPid`. The log's last line was a closeout fix gate that hit its 600 s bound,
which read like an exit, while the closeout verifier (`agent-verify-80`, pid 30040, a
child of 98187) was still writing `.afk/verifier/80/stream.jsonl`.

The pattern failed twice over: the wrapper's command line says `afk.mjs epic 80`, not
`afk epic 80`, and the log tail looked final. The `coduo-afk` skill already gave the right
pattern (`pgrep -f "afk.mjs epic 232"`) and warned that "afk epic" never appears; the agent
deviated from it. A pattern any agent can get wrong is the bug: the skills still tell agents
to `pgrep` (`pgrep -f "afk.mjs epic 232"`, `pgrep -f agent-fix-232`).

## What the runner already records

| Record | Where | Liveness key |
|---|---|---|
| Every root an `afk auto`/`afk epic` ever started | `~/.afk-claude/cos/started-roots.json` (`AFK_COS_ROOT`) | none, it is a list of roots |
| The orchestrator | `<root>/.afk/state.json` `orchestratorPid`, `startedAt`, `recoveredAt`, `updatedAt` | pid |
| Lanes | `state.activeWorkers[id]` `{pid, attempt, worktree}` | pid (null while starting) |
| The integrator | `state.activeIntegrator` `{taskId, pid}` | pid |
| Closeout | `state.epicClose` `{lifecycle, verifier, fixGate, …}`, `.afk/verifier/<n>/stream.jsonl`, `.afk/fixer/<n>/gate.json` | none: the verifier and fixer pids are not recorded |
| The gate lock | `~/.afk-claude/gate.lock` `{pid, pidStartedAt, project, epic, kind, since}` (`AFK_GATE_LOCK_DIR`) | pid + start time |
| A gate waiting on the lock | `<root>/.afk/gate-wait.json` `{pid, kind, holder}` | pid |
| The dashboard | `state.dashboard` `{pid, port}` | pid |
| CoS background processes | `process` events in the open run's `events.jsonl` (`afk cos run`) `{pid, startedAt, owner, purpose, ttlMin, cmd, log}` | pid + start time |
| The runner log | `<root>/.afk/agent-auto.log` | mtime only |

Every agent process the runner spawns sets argv0 to a role name (`scripts/roles.mjs`
`processName`): `agent-verify-<epic>`, `agent-fix-<epic>`, `agent-plan-review-<epic>`,
the builder and merger names, and so on. Gate commands (`check-factory`, `xcodebuild`,
`swift test`) run as descendants of the orchestrator.

So the answer to "is it alive" is already on disk for the orchestrator, lanes, the
integrator, the gate lock and every CoS process. Phase is derivable from state plus the
orchestrator's process tree. Nothing new has to be recorded for the main cases.

## Decision: a new verb, `afk ps`

Not an extension of `afk status`: `status` reads one checkout's `.afk/` from the cwd and
prints its task table, and the incident question is machine-wide ("is #80 alive?" from
the main checkout). Not an extension of `afk cos checkin`: that one appends a check-in
event, notifies, and calls `gh`, `vercel-deploys-left` and `herdr` (slow, with side
effects). `afk ps` is read-only, offline and fast, safe to run from any agent at any time.

`afk status` and `afk cos checkin` stay as they are. The skills point at `afk ps` for the
liveness question.

## What `afk ps` prints

```
afk ps [--epic=<n>] [--json]
```

Machine-wide: every root in `started-roots.json`, plus the cwd if it has `.afk/state.json`.

1. **Runs.** One block per root whose orchestrator is alive, or whose orchestrator died
   with the epic not closed and its state written in the last 24 h. With `--epic=<n>`,
   the matching run always prints, alive or dead, so "is #80 alive?" always gets an
   answer; no match prints `no run recorded for #<n>` and exits 1.
   ```
   coduo-swiftui-factory#80  ALIVE  pid 98187 (up 1h45m)  ~/code/worktrees/…/epic/80/…
     phase: closeout review (agent-verify-80, pid 30040, 25m)
     log: 25m ago: AUTO: closeout tip `af89c9d4` gated: yes, and it TIMED OUT …
     processes:
       30040  25m  agent-verify-80
        6805  1h43m dashboard-server.mjs
   ```
   A dead run: `DEAD  pid 98187 recorded, not running (state written 3h ago)`.
2. **Gate lock.** Holder `project#epic`, kind, pid, alive or dead, since and for how long,
   or `free`. A dead holder prints `stale` (the next gate takes it over).
3. **CoS processes.** Every `process` event in the open CoS run: pid, purpose, owner, age
   against its TTL, `alive`, `gone`, `overdue` (alive past its TTL) or `pid reused`.

Exit 0 when it read everything; 1 only when `--epic` names no recorded run.

### Liveness

By recorded pid only: `kill -0` (EPERM counts as alive, as `pidAlive` already does) and a
start-time check where one is recorded (`pidReused` in `gate-lock.mjs` for the gate lock;
the same check for CoS processes). The orchestrator has no recorded start time; a pid whose
process started after the state's last `updatedAt` is reported as reused, not alive.
No `pgrep`, no command-line match decides liveness.

### Phase

From state, in order:

- `activeIntegrator` → `integration #<task>`
- `activeWorkers` → `lanes #a, #b`
- `epicClose.lifecycle === "open"` with every task passed → `closeout`, refined by the
  orchestrator's live descendants: an `agent-verify-*` child is `closeout review`, an
  `agent-fix-*` child is `closeout fix`, any other gate command is `closeout gate`
- tasks waiting on a human gate → `waiting on a human gate`
- otherwise `idle`

"For how long" is the elapsed time of the process that defines the phase. The process
list under a run is every descendant of the orchestrator pid (one `ps -axo
pid,ppid,etime,args` call, walked by ppid), so lanes and their gate commands show up by
their own names. The walk starts from the recorded pid; it never searches by pattern.

## Cut from the MVP (before the debate)

- **Simulators a run booted.** The runner does not record them, and `agent-device`/
  `xcrun simctl list` already answer it. Not a liveness question.
- **Per-lane gate command timings from `phases.jsonl`.** The process tree already shows
  what runs and for how long.
- **Herdr panes and Orchestrator idle times.** `afk cos checkin` already reports those.
- **Recording the verifier/fixer pids in state.** The tree walk finds them by role name
  under a recorded pid; a new state field is a schema change for no new answer.
- **Wave mode.** Waves have their own records (`docs/wave-mode.md`); out of scope.

## Tests (fail first)

`scripts/ps.test.mjs`, pure functions with injected `alive`, `processes` and `now`:

- a run whose `orchestratorPid` is alive prints `ALIVE`, even when the log's last line is
  a gate timeout (the incident)
- a run whose pid is dead prints `DEAD` with the state age
- a pid whose process started after `updatedAt` prints as reused, not alive
- phase: integrator, lanes, closeout review from an `agent-verify-*` descendant
- descendants are found by ppid from the recorded pid, not by name
- gate lock: free, held by a live pid, stale
- CoS processes: alive within TTL, overdue, gone
- `--epic=<n>` with no match exits 1

## Skill edits (in the store, after this merges)

- `coduo-afk` SKILL.md Phase 3 step 1: `pgrep -f "afk.mjs epic 232"` → `afk ps --epic=232`.
- `coduo-afk` SKILL.md closeout step 1: `pgrep -f agent-fix-232` → `afk ps --epic=232`
  shows `closeout fix`.
- `coduo-chief-of-staff` SKILL.md check-in: add `afk ps` before reading logs, with the
  rule "never call a run dead from a log tail or `pgrep`; `afk ps` decides".

## What the debate changed

Fable 5 reviewed the plan read-only against the code and the live #80 run. Every point
settled in two rounds.

| Point | Where it landed | Evidence |
|---|---|---|
| New verb, not `status --all` or `cos checkin` | agreed | `status.mjs:74` is cwd-only and takes no flags; `cos/checkin.mjs` calls `gh`, `herdr`, `vercel-deploys-left`, notifies and appends an event |
| `afk heartbeat` already answers liveness per checkout | I conceded the omission | `heartbeat.mjs:44-59` is cwd-only, notifies, exits 1, and falls back to `pgrep -f 'afk.mjs auto'`. `afk ps` reuses `pidAlive` instead of writing a fifth reader |
| The non-alive state | I conceded | Every orderly exit nulls the pid (`auto.mjs:1434,1466,1477,1510,3348`); 3 of 3 non-live recorded roots on this machine had `orchestratorPid: null`, none a dead pid. Three states now: ALIVE, EXITED (pid null, reason from state, state's age), DEAD (pid recorded, not running, or reused) |
| Lanes always show as descendants | I conceded | Under herdr the lane agent is herdr's child (`runtime-herdr.mjs:611`). The process list is the ppid walk plus every recorded lane, integrator and dashboard pid |
| Pid-reuse rule (start after `updatedAt`) | agreed, low value | A live orchestrator always starts before its first `saveState`; restarts set `recoveredAt` first. Kept because the start time comes from the same `ps` call, with the 3 s tolerance |
| argv0 role names and parentage | agreed | live `agent-verify-80` (30040) and `agent-fix-80` (84839) both had ppid 98187; argv0 comes from `exec -a` (`lib.mjs:604`) |
| `started-roots.json` coverage | agreed | covers codex and main-checkout runs; misses only the plan-review window (next row) |
| `--epic` right after launch | Fable conceded my rebuttal, with two amendments | Plan review runs before any state or root is written (`epic.mjs:866`, `auto.mjs:1398,1498`). Rather than keep `pgrep` for that window, the skill's `nohup` launch writes `$!` to `launch-<n>.pid` and `kill -0` on it decides until state exists. Amendments: EXITED right after a relaunch means the old state, so it prints the state's age; `--epic` prints every root with that number (three projects have an epic #1) |
| 24 h window | agreed, narrowed | applies only to DEAD runs; EXITED runs print only under `--epic` |
| CoS processes section | I conceded, cut | 0 `process` events in the open run; `afk cos stop` and the handoff already read that register |
| Simulators, `phases.jsonl`, herdr panes, new state fields, wave mode | agreed, cut | — |

Folded in after the debate, at the chief of staff's ruling: `afk cos checkin` reads the same
liveness. ALIVE is never stalled, DEAD always is, and a run with no recorded pid (EXITED, or
no state) keeps the old log-age rule. Each check-in run records `liveness`.
