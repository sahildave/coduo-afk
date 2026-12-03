# ADR 0023: plan review, status and Jev calibration (tests)

This record covers the reasoning behind the cases in `scripts/review.test.mjs`, `scripts/status.test.mjs` and `scripts/jev-calibrate.test.mjs`.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/review.test.mjs: `import test from "node:test";`

scripts/review.test.mjs — the fifth plan-review question (`inconsistent_ticket`)
and the `afk review plan` / `afk review ticket` verbs.

No test here calls a real model or reaches the network. The fakes are the two
scripts/plan-review.test.mjs uses: the injected `exec` seam on `runPlanReview`,
and a fake `claude` and `gh` on PATH in a throwaway directory.

### scripts/review.test.mjs: `const RULING = "Ruling (owner, 2026-10-13): past 50 seats the account keeps working and each extra seat is billed; nothing is refused.";`

Modelled on atlas#1237 after the 2026-10-13 edit: The owner withdrew "refuse
past 50", the chief of staff changed the ruling line, and two acceptance
criteria still say the seat add "fails closed".

### scripts/review.test.mjs: `const stored = [{ ...inconsistent(), raisedAt: "2026-10-13T22:00:00.000Z" }];`

A store written before this rule, holding one, must not refuse either.

### scripts/review.test.mjs: `writeFileSync(`

The GraphQL query names the issue number; answer with that issue's file.

### scripts/review.test.mjs: `assert.equal(existsSync(join(fx.dir, "store", "owner-atlas", "1230.json")), false, "an inconsistent_ticket refusal is not carried to the next launch");`

A model-only claim refuses only when a fresh review raises it again: one
sample must not refuse every later launch, so nothing is stored for it.

### scripts/review.test.mjs: `const mainMovedOn = (fx) => {`

The normal multi-epic night: the epic's branch was cut, then another epic
merged into main. Base is no longer an ancestor of the branch, which refuses a
launch (branch_divergent) but must not stop a mid-run plan review.

### scripts/status.test.mjs: `import { execFileSync } from "node:child_process";`

The place a human learns a task is gated is `afk status`, and until now it was
the one place that would not tell them how to ungate it: `pending (gated)` and
nothing else, with the release verb several screens down in `afk help`. The
runner holds every value the command needs, so a placeholder is not an option
— these tests pin the literal `afk epic 296 --task=260`.

The third test is the one that keeps the other two honest. `scripts/status.mjs`
used to be a top-level script that read `.afk/state.json` and printed at import
time, so there was nothing to call; if the extraction ever regresses, importing
the module talks and this test says so.

### scripts/status.test.mjs: `assert.deepEqual(`

A gated task whose dependencies have not passed is not ready, and a command
that would be refused is worse than no command.

### scripts/status.test.mjs: `const status = resolve(here, "status.mjs");`

A child process, because this file has already imported the module: an
in-process re-import is served from the cache and would prove nothing.

### scripts/status.test.mjs: `test("afk status prints a builder routing row per task with preferred and actual model", () => {`

\#292: one routing row per task — preferred backend/model, the backend/model
the latest attempt ACTUALLY ran on (after a fallback too), and why.

### scripts/status.test.mjs: `assert.match(out, /#401: .* · attempts codex\/gpt-5\.6-luna \(rate_limited\), claude\/claude-opus-5-5\n/);`

\#295: an escalated task shows every attempt, not only the last one.

### scripts/status.test.mjs: `const statusOf = (state) => {`

\#294: the tier, the Jev answers that decided it and the Jev version per task,
"router skipped: <reason>" for a ticket that fell back, and a run with no key
says once why the router was skipped.

### scripts/jev-calibrate.test.mjs: `import test from "node:test";`

The calibration command (#294), run offline: a faked `gh` and a faked Jev.
The real run happens at the acceptance gate, because lanes have no network.

### scripts/jev-calibrate.test.mjs: `const fakeJev = () => {`

501 is a small, well-specified ticket whose scope Jev reads by MEANING: it
picks "one file and its test" wherever that level sits. 502's answer follows
the POSITION instead: it always picks the first level, so reversing the list
flips it from scope 0 to scope 2 — exactly what the diff is there to show.
