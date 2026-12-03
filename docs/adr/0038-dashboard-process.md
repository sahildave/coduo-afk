# The dashboard process: host, ports, discovery and startup

Decisions behind `scripts/dashboard-process.mjs` and its tests: which host the dashboard binds and links, how its port is derived and scanned, and how a failed start is reported.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/dashboard-process.mjs`: `const samePath = (a, b) => {`

Two spellings of one checkout must compare equal. `resolve` alone does not
do that on macOS, where a temp path arrives as both `/var/...` and
`/private/var/...`; the same trap `isMainModule` in scripts/lib.mjs exists
for. A mismatch here reads as "another project holds this port" and sends the
scan off looking for a port that was never taken.

### `scripts/dashboard-process.mjs`: `export const DASHBOARD_HOST = "127.0.0.1";`

The host the dashboard binds and this probe dials, and so the only host a
printed link may name. `localhost` resolves to ::1 first, and a process that
listens on `::` at the same port (Node's default with no host, e.g. a Next
dev server) shares the port with a 127.0.0.1 bind on macOS: a `localhost`
link opened that process instead of the dashboard.

### `scripts/dashboard-process.mjs`: `const health = (port) =>`

`agent: false`: a fresh connection per probe. The default agent keeps sockets
alive, so a probe that once reached a `::` squatter at this port kept reusing
that socket after the dashboard bound 127.0.0.1, and the start timed out.

### `scripts/dashboard-process.mjs`: `export const EXIT_PORT_IN_USE = 98;`

The exit code of a dashboard whose port someone else bound first. It is the
one start failure that sends the scan to the next port; every other one is
reported as itself.

### `scripts/dashboard-process.mjs`: `const PORT_RANGE_START = 4100;`

The port the dashboard binds, and why it is not a constant.

One machine routinely holds several checkouts of the same project — six ran
concurrently the night this was written — and a fixed 4041 makes a collision
the DEFAULT rather than an edge case. Four of six runs died on it, each
diagnosed cold. So the default is derived from the checkout's absolute path:
two checkouts of one repo cannot pick the same port, and one checkout picks
the same port on every run, which keeps a bookmarked dashboard URL valid.

### `scripts/dashboard-process.mjs`: `export const HUB_PORT = 4099;`

One fixed URL for "show me every run on this machine", deliberately just
BELOW the derived range: no checkout can ever hash onto it, so claiming it
cannot take a port some run needs. The hub (`afk hub`, kept up by launchd via
`afk hub install`) owns it; each dashboard serves only its own derived port.

### `scripts/dashboard-process.mjs`: `const SCAN_ATTEMPTS = 20;`

How far to scan upward from the derived port before giving up. Only applies
when the port was derived; an explicit `PORT=` is honoured exactly.

### `scripts/dashboard-process.mjs`: `export const discoverDashboards = async ({`

Every dashboard listening in the derived range, probed concurrently.

Discovery needs no registry and no broadcast: the range is fixed, the probe
is the same `/health` the port scan already trusts, and a file of "running
dashboards" would go stale the first time one was killed with -9. The probe
IS the truth.

The one thing it cannot see is a dashboard started with an explicit `PORT=`
outside 4100-4499. That is the documented escape hatch for a machine whose
range is congested, and a run that took it is reachable only by its own URL.

`probe` is injected so this is testable without binding 400 sockets.

### `scripts/dashboard-process.mjs`: `return found.sort(`

By project, then port: the order a person reads them in, and stable across
polls so tabs do not reshuffle under the cursor.

### `scripts/dashboard-process.mjs`: `const conflictMessage = (root, conflicts) =>`

One conflict keeps the original wording — that is the `PORT=<n>` case, where
the caller named the port and wants to know who has it. A whole exhausted
window is a different report, and both name the remedy in the message itself:
a diagnosis only a background log can see is not a diagnosis.

### `scripts/dashboard-process.mjs`: `export const probeDashboardPort = async ({`

Find the port this checkout should use, starting at `port` and scanning
upward. A port already serving THIS root is returned for reuse; a port
serving another project is skipped. The probe is the runner's own `/health`
endpoint and never `lsof` — `lsof` reports a free port and loses the race to
whoever binds it next, which is exactly how epic 4 collided three times.

Throws with the remedy in the message when the whole window is taken.

### `scripts/dashboard-process.mjs`: `const logged = (message) => Object.assign(new Error(message), { logPath });`

An error whose message already names the log carries it as `logPath`, so
the caller adds the path only when the message lacks it.

### `scripts/dashboard-process.mjs`: `if (!conflicts.length) throw error;`

The scan window is exhausted by live dashboards; fold in any port we
failed to bind so the message names every port that was tried.

### `scripts/dashboard-process.mjs`: `const exitCode = child.exitCode;`

Read before the kill below, which would make every child look exited.

### `scripts/dashboard-process.mjs`: `if (exitCode === null)`

Alive and silent is not a port conflict: the dashboard bound the port and
never answered. Walking on would only start the same slow server again.

### `scripts/dashboard-process.mjs`: `if (exitCode !== EXIT_PORT_IN_USE)`

Died for any reason but a taken port: say so, rather than blame a port.

### `scripts/dashboard-process.mjs`: `if (explicit)`

A health probe can lose the same race `lsof` loses: the port answered
nothing a moment ago and someone bound it in the gap. That is a reason to
move up, not to die — unless the caller named the port itself.

### `scripts/dashboard-launcher.test.mjs`: `import test from "node:test";`

scripts/dashboard-launcher.test.mjs — `./dashboard` opens the dashboard on
its own port (PORT, else the port derived from the caller's cwd), replaces a
stale server from another checkout there, and never touches the hub port.
Every test points AFK_HUB_PORT at a free port, so no run of this file (old
launcher or new) can reach the real hub on 4099.

### `scripts/dashboard-launcher.test.mjs`: `const checkout = (t) => {`

A checkout dir holding the launcher, the real dashboard-process.mjs it asks
for the derived port, and a stub server that reports the PORT it was given.
The fake `open` records the URL it was asked to open.

### `scripts/dashboard-launcher.test.mjs`: `let cwd; let derived;`

A caller dir whose derived port is free, so the launcher cannot touch a real dashboard.
