# Runner version and epic spec version

Why the runner version and the `afk:` block spec version are separate clocks, and how backend selection reaches the version line. Moved from the comments in `scripts/version.test.mjs`; each entry names the code line the comment sat on.


### `scripts/version.test.mjs` — `import { execFileSync } from "node:child_process";`

The version command exists to keep two clocks apart, so the test's job is to
prove they ARE apart: a runner version that moved to 2.x and an `afk:` block
spec version that did not. A test asserting only "prints something" would pass
just as happily on the bug this guards — the two bumped together, refusing
every version-1 epic in every consuming repo.

### `scripts/version.test.mjs` — `const claudeEnv = (() => {`

Drop any AFK_BACKEND the developer's shell exported: `afk` now honours it
(that is what the inheritance test below proves), so these Claude-expecting
assertions must pin the env rather than inherit it. Node stringifies an
`undefined` env value, so the key is deleted, not set to "undefined".

### `scripts/version.test.mjs` — `assert.equal(SPEC_VERSION, 1);`

Not `!== RUNNER_VERSION`: the point is the exact value. The `afk:` block
schema did not change on the v2 branch, so an epic written for v1 must
still validate. See CHANGELOG.md, "The runner is v2; the epic spec is not".

### `scripts/version.test.mjs` — `test("'afk-codex --version' exits 0 and names the Codex executable", () => {`

The second executable prints its own name and the same two clocks. Both
versions are the runner's, not a backend's: `afk-codex` is this runner
resolved against Codex, not a fork of it, and a divergent version number
would be the first sign that it had become one.

### `scripts/version.test.mjs` — `test("'afk' with AFK_BACKEND=codex inherited resolves the Codex backend", () => {`

AFK_BACKEND is the single source of backend selection. A nested `afk.mjs`
(a wave's `auto`, say) passes no backend to `main`, so it must inherit the
parent's choice from the environment rather than resetting to Claude — this
is the reset that made `afk-codex wave run` refuse a valid Codex login (#68).
The version line names the resolved executable, so it reads that inheritance
directly, and fails on the pre-fix hardcoded `backend = DEFAULT_BACKEND`.
