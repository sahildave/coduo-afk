# 0413 What a retried builder is told

This records the decisions pinned by `scripts/grounded-retry.test.mjs`: what a retried builder is told about the attempt that died before it (docs/wave-mode.md §5). Each entry names the line of code it explains, followed by the words that sat above or beside it.

### `scripts/grounded-retry.test.mjs`: `import test from "node:test";`

scripts/grounded-retry.test.mjs — what a retried builder is told about the
attempt that died before it (docs/wave-mode.md §5).

Until this landed, a retry re-ran an identical prompt in a clean worktree:
the evidence existed — `verification.json`, written per attempt precisely so a
retry could not overwrite it — and nothing read it. The two things worth
holding here are the two ways this goes wrong rather than merely useless:
carrying every failing check (the 1.3M-token prompt of AGENTS.md failure mode
5), and grounding a retry on an attempt that never reached the API, which
hands a model an infra error as if it were its own mistake.

### `scripts/grounded-retry.test.mjs`: `const text = renderPriorAttempts([verification({`

The 2,000-char window is orientation. The whole output is already on disk
in that attempt's verification.json; before this, nothing told the
successor the file existed, so the clip read as the end of the evidence.

### `scripts/grounded-retry.test.mjs`: `const text = renderPriorAttempts([verification({`

Noise discipline: the line only earns its place when something was cut.

### `scripts/grounded-retry.test.mjs`: `const text = renderPriorAttempts([verification({`

The whole prompt-size guard. A suite stops at its first failure anyway, so
the later entries are noise that costs tokens the retry needs for the work.

### `scripts/grounded-retry.test.mjs`: `const skipped = renderPriorAttempts([verification({`

A skipped check is not a failing one (`checkFailed`, scripts/lib.mjs).

### `scripts/grounded-retry.test.mjs`: `assert.equal(`

Zero tokens AND no produced files: the herdr kill / expired login shape.
Its failure says nothing about the ticket, so there is nothing to ground on
and the section must be absent rather than empty.

### `scripts/grounded-retry.test.mjs`: `const text = renderPriorAttempts([verification({`

Epic 50 on gitproj-demo: all-zero counters and `src/cli.js` written. Files
are proof the API was reached whatever the counters say, so this attempt
still grounds the retry.

### `scripts/grounded-retry.test.mjs`: `assert.ok(grounded.indexOf("Builder rules:") < grounded.indexOf("Earlier attempts"));`

Placed after the builder rules, whose closing sentence overrides anything
an earlier attempt's output might read as an instruction.

### `scripts/grounded-retry.test.mjs`: `assert.throws(() => agentConfig({ agent: { maxBuilderRetries: "2" } }), /maxBuilderRetries/);`

`"2"` compares against the attempt counter by JS coercion and quietly gives
the run a budget the operator did not write.
