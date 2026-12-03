# 0406 Machine-wide views and the measure-report fixture

This records the decisions behind `scripts/machine-views.mjs` (the machine-wide usage and lanes pages) and the known numbers in `scripts/measure-report.fixture.mjs`. Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/machine-views.mjs`: `import { readFileSync } from "node:fs";`

scripts/machine-views.mjs — the two machine-wide pages, AFK spending
(usage.html) and AFK lanes (lanes.html), and the JSON they fetch. They read
Claude Code transcripts on this machine and need no run, so the dashboard
server and the hub serve them through this one function.

  GET /usage.html, /lanes.html   the pages (`?embed=1` hides their nav links)
  GET /usage[?all=1]             token usage and cost (scripts/usage.mjs)
  GET /lanes[?days=N&project=]   context and tool calls per lane (scripts/lanes.mjs)
  GET /lanes/compare             the codemap-removal routine's table
  GET /lanes/opening[?days=N]    opening context per day, by session type

### `scripts/machine-views.mjs`: `const lanesModule = JSON.stringify(new URL("./lanes.mjs", import.meta.url).href);`

The lanes reports read every transcript on a cold cache (~7s on 2,268 files,
23s on ~15k). On the request thread that read is synchronous, and every
other request, /health included, waited behind it. So each runs in a worker
and the request is answered when it finishes; the worker loads the disk cache
the dashboard's warm-up writes, and writes back what it read.

### `scripts/machine-views.mjs`: `export const serveMachineView = (req, res) => {`

Answers the request and returns true when it is one of the machine views.

### `scripts/machine-views.mjs`: `answer(res, 200, { ...usageReport({ month: q.get("all") !== "1" }), insights: insightsReport() });`

`insights` (trailing 30 days, plus last week's Claude Code share) is the
same whichever period is asked for.

### `scripts/measure-report.fixture.mjs`: `import { mkdirSync, writeFileSync } from "node:fs";`

scripts/measure-report.fixture.mjs — a docs/measure folder whose numbers are
known, for scripts/measure-report.test.mjs (#182).

Dates are relative to `now`, so the two 7-day windows of `afk measure
report` always hold the same epics:

  earlier window  alpha #101 (10 days ago), alpha #102 (9 days ago)
  latest window   beta #201 (3 days ago), alpha #202 (1 day ago, null fields)
  outside both    alpha #50 (30 days ago)

`node scripts/measure-report.fixture.mjs <dir>` writes it to <dir>, for a
hand run with AFK_MEASURE_ROOT=<dir>.

### `scripts/measure-report.fixture.mjs`: `close("alpha", "101", 10, now, {`

times 2+1+1 = 4, parked 3h, share 2/4, cleared 2+1 = 3, cost (100+300)/2

### `scripts/measure-report.fixture.mjs`: `close("alpha", "102", 9, now, {`

times 0, parked 0h, share 2/2, cleared 2, cost 400

### `scripts/measure-report.fixture.mjs`: `close("alpha", "202", 1, now, {`

Every field the rows may leave null, left null. Only the share is known.

### `scripts/measure-report.fixture.mjs`: `close("beta", "201", 3, now, {`

times 1, parked unknown (the still-parked null stop makes it a gap), share 1/4, cleared 1, cost 150

### `scripts/measure-report.fixture.mjs`: `export const FIXTURE_EXPECTED = {`

The report on this fixture, number by number: [earlier, latest, change, direction].
