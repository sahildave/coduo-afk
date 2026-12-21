# Running an epic in a Claude Code cloud session

`node afk.mjs epic <n>` runs in an Anthropic-hosted cloud session with no special mode. The runner
reads and writes GitHub through REST only, because the session's GitHub proxy refuses GraphQL.
Merging stays on your Mac.

## Set up the environment once

1. In the environment's **Setup script** box, paste the contents of
   [`scripts/cloud-setup.sh`](../scripts/cloud-setup.sh). It installs `bubblewrap` and `socat`, which
   the lanes' sandbox needs, and `lsof`, which the runner uses to check ports and stop leftover
   processes.
2. Add the environment variable `BASH_MAX_TIMEOUT_MS=43200000`. Without it a background command stops
   after 2 hours at most.
3. In the project's `.afk-setup/config.yaml`, set `maxParallel: 2`. The machine has 4 CPUs and about
   15 GB of memory. If the epic's `afk:` block has no `max_parallel`, the runner may raise the number,
   so set `max_parallel: 2` there too.

## Start a run

1. Have the runner and the project checked out in the session, with the project on its base branch.
2. Ask Claude to run `node <path to coduo-afk>/afk.mjs epic <n>` from the project with the Bash tool,
   with `run_in_background: true` and `timeout: 43200000`.
3. Wait. The session wakes when the command ends. Do not poll: each wake re-reads the conversation
   from cache.

Never use `afk start` here. It detaches the run, and an idle session's machine pauses after about
5 minutes and loses detached processes.

## If something stops

- **The runner hit a fatal error and restarted itself.** The new process is detached. Run `afk ps` to
  find its pid, then hold the session open with `tail --pid=<pid> -f /dev/null` as a background
  command with the same timeout.
- **The machine was reclaimed.** It comes back as a fresh clone, without `.afk/state.json` or local
  branches. If the epic's branch had reached GitHub, `afk epic` refuses to start: it would rebuild
  finished tickets and its push would be rejected. To start over, delete the remote branch from your
  Mac (the proxy refuses branch deletion), then run the epic again.

## Finish

Merge from your Mac with `afk merge` or `afk land`. Accept a `gate: after` task with
`--accept=<id> --delegated` from your Mac too: that check reads CI through GraphQL.

## Not proven yet

- Runs longer than 25 minutes.
- REST writes (opening the pull request, posting comments) through the proxy. Reads are confirmed.
