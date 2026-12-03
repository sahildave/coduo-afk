# Checks: Rust skipping, timeouts and failure reasons

How the check gate in `scripts/lib.mjs` decides what to skip, how long a check may run, and how a failing check is described.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/lib.mjs`: `export const isRustPath = (file) =>`

--- Rust gate skipping -----------------------------------------------------
The three Rust checks (`rust:fmt:check`, `rust:clippy`, `rust:test`) are the
runner's CPU spike — several minutes each — and on a frontend-only ticket they
prove only that no Rust changed. Skip them when the run's change set contains
no Rust, and NEVER skip anything else.

### `scripts/lib.mjs`: `export const isRustPath = (file) =>`

Rust-relevant: anything under src-tauri/, plus a Cargo manifest or lockfile
wherever it lives (a workspace member can carry its own).

### `scripts/lib.mjs`: `export const isRustCheck = (command) =>`

Matched on the command text, not on an index into task.checks: projects spell
the gates as npm scripts, and a task may list them in any order.

### `scripts/lib.mjs`: `export const shouldSkipRustChecks = (changedFiles) =>`

Fail SAFE toward running. A change set that is not an array, is empty, or is
unknown for any reason means "run the checks" — a skipped gate must only ever
follow from positive evidence that nothing Rust was touched.

### `scripts/lib.mjs`: `const rustScriptEntries = (scripts) =>`

The baseline's wider notion of Rust-relevant (#176 W3). A baseline skips the
Rust checks over the diff from the last green baseline, so it also counts what
changes a Rust build without being Rust source: cargo's own config, the
toolchain pin, any file a `rust:*` package script names (a sidecar build
script), and the text of the `rust:*` scripts themselves. `scriptsBefore` and
`scriptsAfter` are `package.json`'s `scripts` at each end; null when it could
not be read, which fails toward running when `package.json` is in the diff.

Deliberately NOT folded into `isRustPath`: lanes keep their own narrower skip,
and integration runs every check either way, which is the backstop for what
both lists miss — a file reached only through a script's own imports.

### `scripts/lib.mjs`: `const rustScriptPaths = (scripts) => new Set(rustScriptEntries(scripts)`

Every token a `rust:*` script carries, as a repo-relative path. Over-inclusive
on purpose — a token that is not a file never matches a changed path.

### `scripts/lib.mjs`: `export const checkFailed = (check) => !check.skipped && check.code !== 0;`

A skipped check is recorded with `skipped: true` and `code: null` — never
`code: 0`, which would claim clippy passed when it never ran. Anything looking
for failures must go through this, because `null !== 0` is true.

### `scripts/lib.mjs`: `export const DEFAULT_CHECK_TIMEOUT_MS = 30 * 60_000;`

A check with no timeout can hang a lane until a human wakes up. quillnote v1
lost six hours to exactly this: a closeout-authored test ran NSAppleScript
under `swift test`, macOS raised a TCC consent dialog, and the suite sat
behind a GUI prompt nobody was there to click. `runAsync` has always
supported a timeout; neither check call site passed one.

30 minutes, matching the factory config's `agent.timeoutMs`. Deliberately not
10: a cold `xcodebuild` lane pays for a full Swift compile before the first
test runs, and a bound that kills honest work is a bound an operator turns
off.

### `scripts/lib.mjs`: `export const checkTimeoutMs = (config = {}) => {`

Fail SAFE toward a bound. Anything that is not a positive number — key
absent, a typo, a string, an explicit 0 — takes the default rather than
being passed through, because `runAsync` reads 0 as "arm no timer at all",
which is the hang this exists to stop. A project that genuinely wants a
longer check sets a bigger number.

### `scripts/lib.mjs`: `export const CHECK_TIMEOUT_EXIT_CODE = 124;`

What `timeout(1)` reports for a command it killed, borrowed here because the
runner IS the timeout wrapper. A killed process has no exit status of its own
(`runAsync` resolves `status: null` on SIGTERM), and recording that null would
hide the timeout from every reader that asks `code !== 0` and excludes null to
skip a skipped check — supervisor.mjs does exactly that. So the timeout reads
as a failure to everything, and `timedOut` says which kind of failure it was.

### `scripts/lib.mjs`: `export const checkResult = (command, result, timeoutMs) => ({`

One record shape for both check call sites — the builder's in worker.mjs and
the post-merge gate's in integrate.mjs. They ran the same three lines
separately and drifted: only one of them ever grew a timeout.

### `scripts/lib.mjs`: `...(result.startedAt ? { startedAt: result.startedAt, durationMs: result.durationMs, load1: result.load1 } : {}),`

Timing for scripts/measure.mjs (#181); absent from a result built by hand.

### `scripts/lib.mjs`: `export const checkFailureReason = (check) =>`

A timed-out check must not read as a red one. `check failed: swift test` sends
a human, a retry lane and the closeout looking for a broken assertion; the
bound that fired is the thing they need to see instead.

### `scripts/lib.mjs`: `export const builderFailureReason = (verification) => {`

The first red check of a builder attempt, for the retry and give-up log lines
(#79). Null when no check was red: a builder that died or stopped before its
checks ran gets no reason rather than a guessed one, since a named check sends
the reader to that check.

### `scripts/lib.mjs`: `export const baselineExcerpt = (output) => {`

What a red baseline prints: the lines that name a failure, then a blind tail.
A suite that fails one test of 73 buries the name far above its summary, which
a tail alone cannot show. TAP prints `not ok`; swiftlint's serious violations,
the Swift compiler and XCTest print `<path>:<line>: error:` (#79). `not ok`
lines come first, so a run of compiler errors cannot push a failing test's
name out of the cap.
