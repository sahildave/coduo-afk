# Can `afk` run an epic's lanes on a Linux cloud box?

Tested 2026-12-02 on a Claude Code cloud session (environment "AFK Claude"): Ubuntu 24.04,
x86_64, 4 cores, 15 GB, running as root, on the default branch at runner 2.0.0.

## Answer

**Works with these changes.** The lane machinery runs on Linux today: a one-task DAG went
through preflight, a builder in a worktree, the lane gate, integration, the post-merge gate,
closeout and the supervisor in 29 seconds, with real `claude-opus-5-5` calls and no code
change. What does not run here is the GitHub half. `afk validate` and `afk epic` read the epic
with `gh api graphql`, and open the pull request with `gh pr`; a cloud session's `gh` serves
REST only. That is the one blocker, and it is a transport gap, not a missing login.

Two more things passed in silence and must be fixed before a run is trusted:

- The builder loaded **no coduo skills**. The config names them unqualified
  (`coduo-implement`), this box has them only as plugin skills (`coduo:coduo-implement`), so
  the lane trim switched the plugin off.
- The lane **sandbox was not enforced**. `bubblewrap` and `socat` are not installed, and
  Claude Code then runs the lane unsandboxed with one warning line.

Both are fixed from the environment and the project config, and both fixes are proven below.

**Recommendation:** make the runner's GitHub calls REST-only behind one seam (a small epic),
add two lines to the setup script, and make the first cloud epic a throwaway on a headless
repo. Keep merging on the Mac for now.

## Findings

| Need | State on this box | Evidence | Fix and size |
| --- | --- | --- | --- |
| Node 20+ | Present | `v22.23.5` | None |
| `git` worktrees | Work | Lane worktree created, merged, removed; `git worktree list` shows only the checkout afterwards | None |
| `claude` CLI, logged in for spawned lanes | Works | `claude auth status`: `"loggedIn": true, "authMethod": "oauth_token"`. The runner's own auth probe answered `OK` on `claude-haiku-5-5`; builder and supervisor ran on `claude-opus-5-5` | None. No Claude key to add |
| `--dangerously-skip-permissions` as root | Works here | `IS_SANDBOX=1` is set by the environment; builder init shows `permissionMode: bypassPermissions` | None while the environment sets it |
| `gh` signed in (`gh auth status`) | **Fails** | `PREFLIGHT: gh is not logged in` … `The token in GH_TOKEN is invalid.` REST works: `gh api user` answers | Probe with `gh api user`. A few lines |
| Epic read (`gh api graphql`) | **Blocked** | `VALIDATE: gh could not read sahildave/coduo-afk#29: gh: GitHub GraphQL is not available from Claude Code sessions; use the REST API` | Read the issue and `issues/<n>/sub_issues` over REST (`fetchEpic`, `scripts/epic.mjs`). Small |
| Repo name (`gh repo view`) | **Blocked** | `EPIC: cannot tell which repository this is. Pass --repo=<owner/name>.` | Parse `git remote get-url origin` (`currentRepo`, `scripts/lib.mjs`). A few lines; `--repo=` works today |
| Draft PR, PR and issue comments (`gh pr …`, `gh issue …`) | **Blocked** | `gh pr list` and `gh issue view` both return `HTTP 403: GitHub GraphQL is not available` | REST forms in `scripts/pr.mjs` and the close path. Medium, about ten call sites |
| `afk merge`, `afk land` (`gh pr merge`, `gh pr checks`) | Blocked, same cause | Same 403 | Leave on the Mac; port later |
| Push of the epic branch `feat/<n>-…` | **Not tested** | This session may push only its own branch, so I did not try another | Check on the first throwaway run |
| Plugins and skills | Installed, but **not reaching the lane** | Builder init: no `coduo` plugin, no `Skill` call. Rendered lane settings: `"coduo@coduo-skills": false` | Name skills `coduo:coduo-implement`, `coduo:karpathy-guidelines` in the project config. Proven: next run loaded `coduo` and called both skills |
| Lane sandbox (`bwrap`, `socat`) | **Missing, fails open** | `Sandbox disabled: … bubblewrap (bwrap) not installed, socat not installed`; a sandboxed probe wrote `/root/afk-sandbox-probe` | `apt-get install -y bubblewrap socat`. Proven: same probe then got `Read-only file system`, and a lane still passed |
| `.afk-setup/config.yaml` | Read fine | Checks ran as configured (`node --test`) | None. Warning seen: `maxParallel 6 exceeds this machine's 4 cores` |
| Jev key (`TYPESAFE_API_KEY`) | Missing; run continues | `tier router skipped: no TYPESAFE_API_KEY in the runner's environment` | Optional. Add as an environment variable if routing is wanted |
| `~/.local/bin/afk` wrapper and data-repo paths | Not on this box, not in the repo | `ls ~/.local/bin` has no `afk` | `ln -s` in the setup script. The data paths the code reads are `AFK_MEASURE_ROOT`, `AFK_REFLECTIONS_ROOT`, `AFK_COS_ROOT`; I could not see what the Mac wrapper sets |
| Infisical | CLI missing; `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET` are set | `which infisical` is empty | Only for projects whose checks call `infisical run`. The probe is `infisical user get token`, a user login; a machine identity is untested |
| Notifications | No-op | `notify: success delivered via failed.` (tries `terminal-notifier`, then `osascript`) | Fails soft. A cloud run needs another channel if you want a ping; not blocking |
| `launchd` agents (`afk hub`, cos check-in) | Mac only | `scripts/launchd/*.mjs` shell out to `launchctl` | Skip in the cloud |
| `lsof`, `pgrep`, `pkill`, `shasum`, `tmux` | Present | `which` finds all five | None |
| macOS automation probe | Skipped off macOS by design | `platform === 'darwin'` in `scripts/scheduler.mjs` | None |
| herdr runtime | Not installed | `which herdr` is empty | Not needed; `direct` is the default |
| The repo's own tests | 2126 of 2132 pass | `# pass 2126`, `# fail 6` before; `# fail 5`, `# skipped 1` after the fix in this PR | See below |

## What ran

`node afk.mjs --help` and `--version` print normally (`afk-claude 2.0.0`, spec version 1).

**Tests.** `node afk.mjs selftest` took 4m30s. Six failed, none from the runner's logic:

| Test | Cause | State |
| --- | --- | --- |
| `dashboard-port`: a process on `::` | This kernel has no IPv6: `listen EAFNOSUPPORT: address family not supported ::` | Fixed here: the test skips when `::` cannot be bound |
| `measure`, `progress-path`, `sweep`, `orchestrator-death` (one each) | They make a path unwritable with `chmod`, or expect `EPERM` from signalling pid 1. Root ignores both | Pass as a non-root user |
| `live-checks`: the sibling target | The suite's home is under `os.tmpdir()`, which is `/tmp` here | Passes with `TMPDIR` outside `/tmp` |

Run as `nobody` with `TMPDIR=/var/tmp/…`, those six files gave `# pass 137`, `# fail 1`, the
one failure being the IPv6 test. This matters for one case only: `selftest` is this repo's own
`defaultChecks`, so an epic **on coduo-afk itself** has a red baseline on a root cloud box.

**`afk validate` on a real epic.** Blocked as shipped (table above). To see the validator
itself work, I put a throwaway `gh` shim on `PATH` that answers the one GraphQL query from the
two REST endpoints. With it, `afk validate 29 --repo=sahildave/coduo-afk` ran to a verdict:

```
Epic #29 — Strict sandbox mode for builder lanes
Branch: feat/205-strict-sandbox-builders
Graph (2 tasks):
206: depth 0, blast radius 1 of 2
207: depth 1, blast radius 0 of 2
...
Errors (2):
  ✗ [206] task 206: #206 is not a sub-issue of epic #29 (its sub-issues are none)
  ✗ [207] task 207: #207 is not a sub-issue of epic #29 (its sub-issues are none)
VALIDATE: refused. Nothing was created.
```

The refusal is true of that epic (it has no sub-issues), so REST carries everything the
validator needs. The shim was not committed.

**The smallest real lane.** `afk epic` cannot start here, so I used the `--dag=` seam in a
scratch repo with no GitHub remote: two files, one task ("add `farewell()` beside `greet()`"),
`node --test` as the gate.

```
AUTO: dashboard started at http://127.0.0.1:4422 (pid 2762).
AUTO: tier router skipped: no TYPESAFE_API_KEY in the runner's environment; ...
AUTO: continuous scheduler started (maxParallel=1).
AUTO: builder 1 attempt 1 started at 8302b9bf in …/worktrees/…/1/hello
AUTO: builder 1 passed worktree checks and committed 71d62202; queued for integration.
AUTO: integrator 1 attempt 1 started from 8302b9bf.
AUTO: 1 integrated and passed post-merge verification; worktree removed and branch deleted.
AUTO: closeout tip `ce283442…` gated: **yes** — … all exited 0.
AUTO: verifier did not run — this run has no epic id (the `--dag=` seam), ...
AUTO: epic closed — completed: every task passed or was a confirmed no-op
AUTO: supervisor (onEpicEnded) — `done` (medium), recommends `leave`.
```

Three runs, all exit 0: as shipped (no skills, no sandbox), with plugin-qualified skill names
(builder called `coduo:coduo-implement` and `coduo:karpathy-guidelines`), and with the sandbox
installed as well. A builder cost about $0.10 to $0.16 and took 9 to 15 seconds. `afk status`
afterwards shows task 1 `passed` and `epic: closed (completed)`.

Not exercised: the merger agent (the merge was a fast-forward, so the runner made the commit
itself), the plan reviewer, the closeout verifier and fixer (all need an epic id), a retry, a
human gate, and more than one lane at once.

## Shortest path to a first unattended cloud run

1. **Setup script** (environment "AFK Claude", which already installs the two plugins). Add:

   ```bash
   apt-get update && apt-get install -y bubblewrap socat
   ```
   ```bash
   mkdir -p ~/.local/bin && if [ -d coduo-afk ]; then ln -sf "$PWD/coduo-afk/afk.mjs" ~/.local/bin/afk; fi
   ```

   The first line I ran here and saw work. The second I did not run. Attach `coduo-afk` to the
   session beside the project repo.

2. **Secrets, by name.** None is required for a headless epic.
   - Claude: nothing. Lanes use the session's own login.
   - GitHub: nothing. The session's access is enough once the calls are REST.
   - `TYPESAFE_API_KEY`: optional, for the tier router.
   - `INFISICAL_CLIENT_ID` and `INFISICAL_CLIENT_SECRET`: already set; needed only when a
     project's checks call `infisical run`, and that path also needs the CLI and a probe that
     accepts a machine identity.

3. **Project config.** In each project's `.afk-setup/config.yaml`, name plugin skills with
   their plugin (`coduo:coduo-implement`), and set `maxParallel` to the box's cores or fewer.

4. **Code changes in the runner.** `afk.mjs` itself needs none; they are in `scripts/`.
   - GitHub over REST: `fetchEpic`, `currentRepo`, the `gh auth status` probe, and the PR and
     comment calls in `scripts/pr.mjs` and the close path. This is the only blocking change.
   - Refuse at preflight when a role renders a sandbox and the host cannot enforce it. Today it
     fails open in silence, against this repo's own fail-direction rule. Small.
   - Resolve an unqualified skill name against enabled plugins in `scripts/lane-context.mjs`,
     or refuse a name that resolves to nothing. Today the lane just runs without it. Small.
   - Optional: make the four root-only tests skip under root, so this repo's own epics can
     gate in the cloud.

5. **First run.** A throwaway two-task epic on a headless repo, started from a cloud session
   that runs `afk epic <n>` and stays alive for the run. That run answers the open questions:
   whether the epic branch can be pushed, and how long a session container lasts with a run in
   flight (it is reclaimed after inactivity).

## Headless epics and Mac epics

**Headless epics can move to the cloud:** anything whose checks are Node, Rust, Python or
other Linux-native commands and whose tickets need no device. coduo-afk itself is one.

**These stay on the Mac:**

- any ticket naming `agent-device`, `XCUITest` or `xcodebuild test` (the runner already keys
  its macOS automation probe on these);
- any project whose checks or `roles.verifier.gates` call `xcodebuild` or `xcrun simctl`;
- runs on the `herdr` runtime, and anything relying on desktop notifications, the `launchd`
  hub or the cos check-in agent.
