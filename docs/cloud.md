# Running an epic in a Claude Code cloud session

`node afk.mjs epic <n>` runs in an Anthropic-hosted cloud session with no special mode. The runner
reads and writes GitHub through REST only, because the session's GitHub proxy refuses GraphQL.
You merge the pull request on github.com.

## Set up the environment once

1. In the environment's **Setup script** box, paste the contents of
   [`scripts/cloud-setup.sh`](../scripts/cloud-setup.sh). It installs `bubblewrap` and `socat`, which
   the lanes' sandbox needs, and `lsof`, which the runner uses to check ports and stop leftover
   processes.
2. Add the environment variable `BASH_MAX_TIMEOUT_MS=43200000`. Without it a background command stops
   after 2 hours at most.
3. If the project's checks go through `npm run infisical`, add the environment variable
   `INFISICAL_WRAPPED=1`. It runs those checks without secrets, provided the project's wrapper script
   honours it. A check that needs a real secret is then not proven in the cloud. A check that calls
   `infisical run` directly still needs a login.
4. Set `max_parallel: 2` in the epic's `afk:` block. The machine has 4 CPUs and about 15 GB of memory.
   That is enough on its own: it caps `maxParallel` from `.afk-setup/config.yaml`, so a project you
   also run on a Mac keeps its higher number there.
5. If the project has Playwright browser tests, allow `cdn.playwright.dev` in the environment's network
   access. It is not among the default allowed hosts. Keep the default list on as well: it covers the
   package managers and `storage.googleapis.com`, where the Chromium download redirects.
6. If the project is a Tauri app:
   - Add this line to the setup script. Gitsu's Rust lint passed with these packages on Linux.

     ```bash
     apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev pkg-config
     ```

   - Start with `max_parallel: 1` instead of 2. A full Rust test build of Gitsu reached 16 GB, and the
     machine has a 30 GB disk.
   - Add `CARGO_INCREMENTAL=0` and `CARGO_PROFILE_DEV_DEBUG=0`. With them Gitsu's build folder was
     4.3 GB and memory peaked at about 12 GB. Without them the build ran out of memory in a 9 GB container.
   - Add `NODE_OPTIONS=--max-old-space-size=4096` if the web build stops with no error. Node gives itself
     2 GB on a machine with less than about 15 GB of memory, and Gitsu's web build needs more.
   - If the crate compiles Swift with Xcode, as Habitlet's does, it cannot build on Linux. Skip its
     Rust checks there and run tickets that touch it on a Mac.
7. Set `pr: each` in the project's `.afk-setup/config.yaml`. The run then pushes the epic's branch after
   every ticket it integrates. The default, `once`, pushes only when the epic ends or when every task has
   passed and only acceptance is left. A run that stops at a `gate: before` task has pushed nothing, so
   its finished tickets are lost if the machine is reclaimed.
   With `pr: each`, work since the last finished ticket exists only on the cloud machine, so a reclaimed
   machine costs the tickets being built then and the ones built but still waiting to be integrated.
   The work of an attempt that already failed is pushed to `refs/afk/attempts/` when it is saved; if that
   push is refused, the log says so and the work stays on the machine. Work that failed the project's secret
   scan is never pushed, and the log says so. The runner knows the scan by a scanner in the check's command
   (`gitleaks`, `trufflehog`, …), by a name such as `secrets:scan` or `check-secrets`, or by the finding a
   scanner prints, so give the scan its own entry in `defaultChecks` under such a name. The push after a ticket skips the project's
   pre-push hook, so a Mac-only hook cannot stop it. The closeout push runs the hook: if the hook refuses,
   the epic shows `not_delivered` and closeout commits stay on the machine (`docs/runbook.md`, section 12).

## Start a run

For a scheduled task, run `afk cloud <n> --environment=env_…` in the project's checkout on your machine.
It prints the JSON body for the `RemoteTrigger` tool's `create`, with the repositories and a brief that
covers the steps below. It starts nothing.

A scheduled task attaches only its own repositories, not the environment's list. So list every other
repository the project's runs need in its `.afk-setup/config.yaml`, once, instead of typing `--also`
each time:

```yaml
cloud:
  repositories: [acme/api, acme/shared-kits]
```

`afk cloud` attaches the project, then the marketplace, then these, then whatever `--also=owner/name,…`
adds for this run only. It reads the list from the checkout you run it in, and only when that checkout's
`origin` is the project; with `--repo` naming another project, pass that project's list with `--also`. Add `--at=<UTC time>` to start the run at a set time, and
`--note="…"` for what only this run needs to know, such as an answer already given for a gate. By hand:

1. Attach two repositories to the session, always: the project, on its base branch, and the plugin
   marketplace `sahildave/coduo-agents-marketplace`. Attach those in the project's `cloud.repositories`
   too. The marketplace is private, so the run can
   read it only when it is attached, and without it the run finds none of the skills.
   - A session with several repositories attached starts in the home folder, with the checkouts side by
     side (`/home/user/<repo>`), and runs no repository's hooks. So the project's own setup (`npm ci`,
     skills) does not run. Ask Claude to go into the project and run it first: the project's setup
     script if it has one (`scripts/cloud-setup.sh` in Gitsu), then whatever `worktreeSetup` in
     `.afk-setup/config.yaml` links or copies and the fresh clone lacks (such as `node_modules`), then
     `worktreeSetup.run`.
     Repositories attached to the environment count too.
   - Ask Claude to install, at user scope, each plugin that the project's `.claude/settings.json` enables
     from `coduo-agents`. If `claude plugin marketplace list` does not show `coduo-agents`, add it by the
     path of the attached checkout. Adding it by its GitHub name fails there with a settings conflict.
   - Then ask Claude to load the `coduo-afk` skill with the Skill tool. If it is not available, the run
     goes on without it. Its check-in, `afk start` and Mac steps are for a run on a Mac; this page wins.
2. Ask Claude to clone the runner, the public repository `sahildave/coduo-afk`, inside the session
   but outside the project's checkout.
3. Ask Claude to run `node <path to coduo-afk>/afk.mjs epic <n> --runtime=direct` from the project
   with the Bash tool, with `run_in_background: true` and `timeout: 43200000`.
   - `--runtime=direct` is needed because no herdr server runs in the cloud: preflight refuses a
     project whose config sets `agent.runtime: herdr`.
   - If the project's base branch is not `main`, add `--base=<branch>`. The default is `main`.
4. Ask Claude to arm a check-in right after the launch: `sleep 3000` with the Bash tool, with
   `run_in_background: true` and `timeout: 3600000` (the default timeout would stop it after 10 minutes).
   - When it fires, Claude reads `afk status` and the last 40 lines of `.afk/agent-auto.log`, posts at most
     five lines (time and tally, builders in flight, what changed), and arms it again.
   - It stops when the epic closes, when the run parks on a gate it reported, when it stops on a refusal,
     or the run has ended and you are not relaunching it. After a relaunch Claude arms it again, with
     only one sleep at a time.
   - Why 50 minutes: a one-hour prompt cache is then still warm, so the check-in re-reads the conversation
     cheaply and restarts the hour. After a longer gap the whole conversation is processed again at full
     price. Do not poll in between: each check-in adds to what is re-read.
   - The session still wakes at once when the launch command ends.

Never use `afk start` here. It detaches the run, and an idle session's machine pauses after about
5 minutes and loses detached processes.

## Watch a run

The run starts its dashboard as it does on a Mac, but nobody can open the cloud machine's `127.0.0.1`. So the
dashboard process also writes what it shows to `/mnt/project-files/afk-dashboard/`, the folder every
session of the claude.ai project shares: `<checkout>-<epic>.json` every 15 seconds and
`<checkout>-<epic>.logs.json` every 45. One claude.ai page reads them. No model takes part, and the page
says how old the last report is, so a paused machine never looks like a running one.

The page is made once for each claude.ai project and then shows every later run, one tab each:

1. Ask Claude to run `node <path to coduo-afk>/scripts/cloud-dashboard.mjs --page=<file.html>` and publish
   the file as an artifact.
2. Ask Claude to declare the `files` capability on it, with the project's id: `{"files": {"project": "chan_…"}}`.
3. Open the page and allow it to read the project's files.

To see several projects' runs at once, make one more page that embeds each project's page with the input
`{"view": "summary"}`. An embedded page given that input shows one line per run from the last day (epic,
tickets done, live or quiet, and anything waiting for you) instead of the full dashboard, sizes itself to fit,
and sends the same lines to the page around it as `{runs: [...]}`. Each project's page still reads only its own
project's files, so nothing else has to change.

Publish it again only when `scripts/dashboard.html` or `scripts/cloud-dashboard.*` changes. For a run that an older runner
started, run `afk dashboard` from an updated runner in the run's checkout, with another `PORT`; it only
reads. `AFK_DASHBOARD_MIRROR=` (empty) turns the copy off.

## If something stops

- **The runner hit a fatal error and restarted itself.** The new process is detached. Run `afk ps` to
  find its pid, then hold the session open with `tail --pid=<pid> -f /dev/null` as a background
  command with the same timeout.
- **The machine was reclaimed.** It comes back as a fresh clone, without `.afk/state.json` or local
  branches. With `pr: each`, the epic's branch on GitHub holds every ticket that was integrated and
  pushed. To continue from it, rerun with `--take-over`:

  ```bash
  node <path to coduo-afk>/afk.mjs epic <n> --runtime=direct --take-over
  ```

  - Pass `--base=<branch>` again if the first run had it.
  - Use it only when the other machine is gone or its run is stopped. The runner cannot check that, so
    without the flag `afk epic` refuses to start. If both do run, the second to push is refused.
  - It keeps a ticket only if the branch's progress table says it finished and the runner's own commits
    confirm it. It prints which tickets it keeps and which it builds again.
  - Lost with the old machine: work that was not pushed, each ticket's checks, logs and cost, gate
    delegations, the `--waive-user-facing` reason and `--instructions`. Pass those flags again if you
    used them.
  - A ticket that had failed a check starts from that attempt's saved work and must pass all its checks.
    It prints which tickets do. This also works if the machine was lost before any ticket was pushed.
  - A `gate: after` task needs your acceptance again, even if you had given it.
  - Later reruns in the same session do not need the flag.
- **You want to start the epic over instead.** This also applies when nothing was pushed, neither a
  branch nor saved work, and then you only do step 2.
  1. Delete the remote branch from your Mac. This discards its commits, and GitHub closes its pull
     request. The cloud session's proxy refuses branch deletion.
  2. Run the epic again.
  3. Once the run has pushed, open a pull request for the branch by hand. The runner sees the closed
     one and opens no other.

## Finish

The saved attempts can stay on origin after a cloud run: `afk finish` and `afk merge` delete them, but
the proxy refuses branch deletion and may refuse this too. They are not branches and trigger nothing. To remove them, run this on your Mac:

```bash
git ls-remote origin 'refs/afk/attempts/epic-<n>/*' | cut -f2 | xargs git push origin --delete
```

Read the pull request and merge it on github.com. `afk merge` needs the run's `.afk/` folder, which
is only on the cloud machine, and `afk land` refuses an epic's pull request.

Accept a `gate: after` task in the same session with `afk epic <n> --accept=<id>`. A delegated gate
cannot release itself here, because its checks read CI and the ticket through GraphQL. It stays
waiting until you accept it.

## Proven on epic #120

- A run of about 3 hours, 12:16 to 15:18 UTC on 2026-12-21, with no machine restart.
- REST reads and writes through the proxy: pushing the branch, opening the draft pull request, and
  commenting on the pull request and the epic.

## Known limit

The proxy refuses the commit status that records a passed baseline (403). The run goes on, and other
machines run the baseline again.
