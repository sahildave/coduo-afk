# Chief of staff: registration and check-in

Decisions behind scripts/cos/register.mjs and scripts/launchd/cos-checkin.mjs. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/launchd/cos-checkin.mjs`: `import { spawnSync } from "node:child_process";`

scripts/launchd/cos-checkin.mjs — the user LaunchAgent that runs
`afk cos checkin` on the run's cadence (#227).

launchd, never a Desktop scheduled task: a scheduled task is a Claude
session, and the check-in must run with no model and survive every session.
`install` writes the plist and bootstraps it; `uninstall` boots it out and
deletes the plist. Both shell out to `launchctl` on PATH, which tests fake.

## `scripts/launchd/cos-checkin.mjs`: `export const renderPlist = ({ mode, node, afk, env, logPath }) => {`

The plist. The environment carries PATH (launchd's is bare) and the store root.

## `scripts/launchd/cos-checkin.mjs`: `export const install = ({ mode, node, afk, env, logPath, home = homedir() }) => {`

Write and load the agent, replacing any leftover one. Throws on failure.

## `scripts/launchd/cos-checkin.mjs`: `if (existsSync(path)) launchctl("bootout", '${domain()}/${LABEL}');`

A leftover agent from a run that died is replaced, not doubled.

## `scripts/launchd/cos-checkin.mjs`: `export const uninstall = ({ home = homedir() } = {}) => {`

Unload and delete the agent. Returns what it did, never throws.

## `scripts/cos/register.mjs`: `import { spawn, spawnSync } from "node:child_process";`

scripts/cos/register.mjs — the process register (#227).

`afk cos run` is the only way the chief of staff starts a poller or timer,
so every one of them is in the store as a `process` event: pid, the pid's
start time read back from `ps`, owner, purpose, TTL, command and log file.
`afk cos stop` kills each one and checks it is gone.

The register covers operating-system processes only. A session stops its
own Monitors and sub-agents before it calls `afk cos stop`.

Fail direction: a pid whose start time no longer matches the recorded one
(gate-lock.mjs's reuse check) is NOT killed. Killing an unrelated process
that inherited the pid is worse than leaving an orphan, which the summary
names.

## `scripts/cos/register.mjs`: `const START_TOLERANCE_MS = 3_000;`

`ps` reports start time to the second (gate-lock.mjs START_TOLERANCE_MS).

## `scripts/cos/register.mjs`: `export const alive = (pid) => {`

`kill -0` says alive, and a zombie (killed, not yet reaped by a pid 1 that
does not reap) is not.

## `scripts/cos/register.mjs`: `export const startProcess = ({ cmd, dir, ttlMin, purpose, owner, env = process.env }) => {`

Start `cmd` detached, in its own process group, and describe it for the store.

## `scripts/cos/register.mjs`: `export const groupMembers = (pgid, sinceMs) => {`

The live members of process group `pgid` that started no earlier than
`sinceMs` (less the `ps` tolerance): `[{ pid, startedMs }]`. The time filter
is what keeps a reused pgid's unrelated processes out.

## `scripts/cos/register.mjs`: `export const stopProcesses = (registered) => {`

Stop every registered process and every member of its process group (it
was started detached, so its pid is the group id). A leader that exited
can leave children running in the group; they are found and killed too.
Returns `{ killed, gone, refused, survived }` as lists of
`{ pid, purpose, members?, reason? }`.

## `scripts/cos/register.mjs`: `result.gone.push({ pid, purpose });`

A dead leader with no start time: its group's members cannot be told
from a reused pgid's, so none are touched.

## `scripts/cos/register.mjs`: `const targets = () => groupMembers(pid, recorded).map((member) => member.pid);`

Members only, each by its own pid: a signal to the whole group could
reach a process that joined a reused pgid.

