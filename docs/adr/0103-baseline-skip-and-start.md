# Baseline skips and `afk start`

When a start skips or narrows its baseline gate (#145, #176, #223) and how `afk start` behaves when the dashboard cannot start, moved from the comments in `scripts/baseline.test.mjs`. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/baseline.test.mjs` — `import * as auto from "./auto.mjs";`

Namespaces, so a missing export fails its own test rather than the file.

### `scripts/baseline.test.mjs` — `process.setMaxListeners(60);`

---------------------------------------------------------------------------
#145: a restart over the same head and the same commands skips the baseline.
Epic #760 paid for three full baselines across three launches, ~28 of 160
minutes, and nothing had been committed between the second and the third.
---------------------------------------------------------------------------

### `scripts/baseline.test.mjs` — `const baselineRepo = ({ pendingStatusUpdates, rust = false } = {}) => {`

A repo whose only task already passed, and a baseline command that counts
its own runs in a file OUTSIDE the repo, so running it leaves the tree clean.

### `scripts/baseline.test.mjs` — `const rustCounter = '${counter}-rust';`

Spelled like a project's npm script, so `isRustCheck` reads it as Rust.

### `scripts/baseline.test.mjs` — `const chainRuns = () => count(counter);`

Every run of the chain, from any gate. The closeout's pre-review gate (#59)
runs the same commands over the tip, so this is not a baseline count.

### `scripts/baseline.test.mjs` — `const baselines = () => {`

The baseline's own runs, as the gate events record them: the closeout's
gates are `kind: "fix"`, so they never count here.

### `scripts/baseline.test.mjs` — `const ISOLATED = ["AFK_GATE_LOCK_DIR", "AFK_TRANSCRIPTS_ROOT", "AFK_LANES_CACHE", "AFK_COS_ROOT"];`

A solo `node --test` run gets no isolation from `afk.mjs selftest`, so the
machine-wide state a start touches is moved to temp paths here: the gate lock
(a real epic's gate would hold this test up), and the transcripts and lanes
cache the dashboard's warm-up reads and rewrites, and the chief of staff
store, where a run without a dashboard records its root for the hub (#279).

### `scripts/baseline.test.mjs` — `hostLoad: () => 0,`

A quiet host unless a test says otherwise: the real load is not this suite's.

### `scripts/baseline.test.mjs` — `const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });`

Something that is not a dashboard holds the port on 127.0.0.1: /health
answers 404, so the probe calls it free, and the spawned dashboard, bound
to the same 127.0.0.1, fails to bind and exits 98. The port was named, so
there is no walk: the start fails as a bind failure, not a /health timeout.

### `scripts/baseline.test.mjs` — `const snapshot = join(fx.repo, "state-mid-run.json");`

The baseline also snapshots state.json mid-run: the run clears its
dashboard fields when it ends, and the snapshot is what `afk start` saw.

### `scripts/baseline.test.mjs` — `const midRun = JSON.parse(readFileSync(snapshot, "utf8"));`

The signal `afk start` reads as "the run is up" when no dashboard is.

### `scripts/baseline.test.mjs` — `const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });`

The same 127.0.0.1 squatter as above, so the dashboard start fails and the
run records dashboardSkipped. Then the gate's Infisical probe refuses.

### `scripts/baseline.test.mjs` — `preflightProbeOverrides: { infisicalProbe: () => ({ status: 0 }) },`

Live at preflight, gone by the baseline gate.

### `scripts/baseline.test.mjs` — `const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });`

The same 127.0.0.1 squatter, so the run records dashboardSkipped; then the
baseline gate throws instead of returning a verdict.

### `scripts/baseline.test.mjs` — `const record = join(cos, "no-dashboard.json");`

As the dashboard-start test copies state.json: what the hub read mid-run.

### `scripts/baseline.test.mjs` — `const fx = baselineRepo({ pendingStatusUpdates: { 204: "passed" } });`

#760's actual pattern: every run that decides anything ends by committing
the progress table, so the next start's head is never the head that went
green. Keyed on the sha alone, the skip never fired.

### `scripts/baseline.test.mjs` — `rmSync(closeoutGatePath(fx.repo, "203"));`

The closeout's pre-review gate (#59) left a green record at the flushed
head. Drop it, so the only green is the baseline's from before the flush:
#760's shape, a run that stopped before its closeout.

### `scripts/baseline.test.mjs` — `assert.equal(fx.state().lastGreenBaseline.headSha, fx.head());`

Same head as the green record, one more command: handed to this start
directly, because committing the config would move the head too.

### `scripts/baseline.test.mjs` — `fx.git("mv", "src/app.js", ".afk/app.js");`

`git log --name-only` names only a rename's destination, so moving a
source file under `.afk/` read as a status commit.

### `scripts/baseline.test.mjs` — `const commitFile = (fx, path, text) => {`

---------------------------------------------------------------------------
#176 W2: a green closeout fix gate counts as a green baseline. It runs the
same command list over the fixer's commit and used to record nothing the
next start read, so a relaunch re-ran the whole baseline over a tree the
gate had just passed. Read from `gate.json` itself — the record the fixer
already keys its own reuse on — not copied into a second record.
---------------------------------------------------------------------------

### `scripts/baseline.test.mjs` — `const passFixGate = async (fx, path = "src/fixed.js") => {`

The fixer's commit, then its gate, exactly as the closeout runs them.

### `scripts/baseline.test.mjs` — `const fx = baselineRepo();`

The baseline skip widens it with the sweep's paths; branch deletion and
stale evidence (wave.mjs, verifier.mjs) read `isStatusFlushPath` directly
and must not see `.agents/evidence/` as bookkeeping.

### `scripts/baseline.test.mjs` — `test("a baseline skips the Rust checks only when nothing Rust-relevant changed since the last green (#176 W3)", async () => {`

---------------------------------------------------------------------------
#176 W3: a baseline skips the Rust checks when nothing Rust-relevant changed
since the last green baseline. Lanes already did; baselines never did.
---------------------------------------------------------------------------

### `scripts/baseline.test.mjs` — `assert.equal(await start(fx.repo), 0);`

No prior green: everything runs.

### `scripts/baseline.test.mjs` — `commitFile(fx, "src/app.js", "export {};\n");`

A frontend-only commit: the Rust check is recorded as skipped, with why.

### `scripts/baseline.test.mjs` — `commitFile(fx, ".cargo/config.toml", "[build]\n");`

`.cargo/config.toml` is Rust-relevant though `isRustPath` does not list it.

### `scripts/baseline.test.mjs` — `const logPath = join(fx.repo, ".afk", "agent-auto.log");`

Released ~1.2s after the baseline is seen waiting: the start's own setup
takes seconds, so a timed holder can be gone before the baseline begins.

### `scripts/baseline.test.mjs` — `const relaunchThatRuns = async (fx) => {`

---------------------------------------------------------------------------
#223: a relaunch's baseline waits like a first launch, and skips over merges
---------------------------------------------------------------------------

### `scripts/baseline.test.mjs` — `const relaunchThatRuns = async (fx) => {`

Green once, then a real commit, so the next start is a relaunch that must run.

### `scripts/baseline.test.mjs` — `const integrateTask = (fx, id) => {`

A task branch merged `--no-ff` onto the head, as `runIntegration` lands one.

### `scripts/baseline.test.mjs` — `mkdirSync(join(fx.repo, "docs", "progress"), { recursive: true });`

And a runner status commit on top, as `flushStatuses` writes one.

### `scripts/baseline.test.mjs` — `assert.equal(await start(fx.repo), 0);`

Merged, but state names no integration for it: not the runner's merge.
