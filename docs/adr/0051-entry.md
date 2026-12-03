# 0305: Entry points, hooks and helpers

Decisions recorded in the Codex entry point, the project-root guard hook, the free-port helper and the Infisical wrapper.

Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `afk-codex.mjs`: `import { isMainModule } from "./scripts/lib.mjs";`

AFK Codex — the same runner, resolved against the Codex backend.

There is no dispatcher here on purpose. `main` in afk.mjs owns the command
table, the accepted-flag table and the manual, and this file's whole job is
to say which backend the operator picked by choosing this executable over
`afk`. Copying the dispatcher would produce two of them, and the second one
silently stops gaining commands the day it is copied.

## `scripts/free-port.mjs`: `import { createServer } from 'node:net'`

Ask the OS for a free TCP port. For tests that spawn a server.

Every test file here used to derive its port from `process.pid`, with a
per-file base and modulus: `47000 + (process.pid % 900)`. Fourteen call sites
across eight files, and the ranges overlapped — `46900 + (pid % 90)` sits
inside `46000 + (pid % 1000)`, and three different formulas shared 47000.

`afk.mjs selftest` runs those files concurrently, in processes whose pids are
near-sequential, so their bases land a few ports apart. Three of the files
then walk upward from their base (`++portSeed` per test) straight onto a port
a neighbouring file is holding. The result reads as a flaky suite: one failure
per run, a different test each time, and every one of them passing in
isolation. Port 0 lets the kernel pick something nobody else has.

There is a race left — the port is released before the caller binds it — but
it is the narrow kind everyone lives with, not the systematic collision above.
Call this as late as possible before spawning.

## `scripts/project-root-guard.mjs`: `import { realpathSync } from 'node:fs';`

PreToolUse hook on Write|Edit|MultiEdit|NotebookEdit: a lane's file tools may
write only the lane's own worktree, never the project's checkout or another
lane (roles.mjs `guardProjectRoot`).

  node project-root-guard.mjs <project root> <lanes dir> <own lane>

A hook, not an `Edit(<root>/**)` deny rule: Claude Code merges Edit deny rules
into the sandbox's `filesystem.denyWrite`, which would also refuse sandboxed
Bash the shared `<root>/.git` a linked worktree writes its index and objects
to. A hook decision binds the file tools only. Bash stays capped by the
sandbox's own allowWrite, which already excludes the root except its `.git`.

Order: the own lane is allowed first, so a lane placed inside the project
(AFK_WORKTREE_ROOT) can still write itself; then anything else under the
lanes dir is a sibling and denied; then the checkout is denied; everything
else (/tmp, scratch) is allowed.

The own lane comes from the command line, fixed when the runner renders the
settings, and not from the event's `cwd` or this process's cwd: both follow
the agent's `cd`, so a builder that stepped into /tmp would lose its own lane
and one that stepped into a sibling would gain that sibling.

Fail direction: input with no target path is allowed — there is nothing to
guard. With no own lane given, every lane is denied: refusing a lane its own
files is loud and recoverable, a write into a sibling is a silent merge
conflict. A path that does not exist yet is judged by its nearest existing
parent, so a new file through a symlinked directory is still caught.

## `scripts/infisical.mjs`: `import { spawnSync } from "node:child_process";`

The Infisical session probe (#210).

A check that runs `infisical run` with an expired session turns a gate red
in a way that reads exactly like a test failure, and without a session the
CLI can open an interactive login prompt that hangs the gate. So when any
configured check calls `infisical run`, the session is probed before the
first builder and again before each baseline and integration gate.

Fail direction: CLOSED for the probe. A probe that cannot confirm a session
(non-zero, killed at its bound, did not start) refuses the run, because the
alternative is a gate that hangs or spends a lane's one reset on a login.
Repos whose checks never call `infisical run` are never probed at all.

## `scripts/infisical.mjs`: `export const INFISICAL_NO_SESSION = /No valid login session found/i;`

What Infisical prints when no session exists. A gate whose output carries it
failed on the login, not the code.

## `scripts/infisical.mjs`: `export const USES_INFISICAL_RUN = /\binfisical\s+run\b|\bnpm\s+run\s+infisical(?![\w:-])/;`

One detector for both probes: preflight (`usesInfisical` in scheduler.mjs)
and the mid-run gate probe below. Atlas's `npm run infisical -- -- …` gate
counts; `npm run infisical:sync` does not.

## `scripts/infisical.mjs`: `export const infisicalDomain = (config, dag = null, env = process.env) => {`

The domain for the login remedy: a `--domain` on a check, else
`INFISICAL_API_URL`/`INFISICAL_DOMAIN`, else a placeholder the operator fills.

## `scripts/infisical.mjs`: `export const probeInfisicalSession = ({ env = process.env, cwd = process.cwd(), timeoutMs = INFISICAL_PROBE_TIMEOUT_MS } = {}) => {`

Probe the session non-interactively: `infisical user get token` with stdin
closed and a short bound, killed if it waits on a prompt. True on exit 0.

## `scripts/infisical.mjs`: `export const infisicalBlocker = ({ config, dag = null, env = process.env, cwd = process.cwd(), probe = probeInfisicalSession } = {}) => {`

The preflight blocker line, or null: null when no check runs `infisical run`
(the probe is skipped) or when the session answers.
