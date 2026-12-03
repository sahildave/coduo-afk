# Tier router calibration

Decisions behind `scripts/jev-calibrate.mjs`, which calibrates the tier router (#294) against tickets whose outcome is known.

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/jev-calibrate.mjs`: `import { readFileSync, writeFileSync } from "node:fs";`

scripts/jev-calibrate.mjs — calibrate the tier router (#294) against tickets
whose outcome is already known.

  node scripts/jev-calibrate.mjs --issues <file> [--out <file>]

`<file>` is a JSON list of `{repo, number, outcome}`, outcome one of
`first_try`, `retried`, `needed_human`. Each issue body is fetched with `gh`,
asked the router's own questions (scripts/tier-router.mjs), and written as a
markdown table: ticket, answers, tier, outcome. Then the same run again with
every Score's levels presented in reverse, and the tickets whose tier
changed: an answer that follows the position of a level rather than its
meaning shows up there. Needs TYPESAFE_API_KEY and the network, so it runs
at the acceptance gate, never in a lane.

### `scripts/jev-calibrate.mjs`: `export const allAnswers = (answers) => {`

Every answer, not only the deciding ones: calibration reads them all.

### `scripts/jev-calibrate.mjs`: `const tierCell = (decision) => (decision.routerSkipped ? "skipped" : decision.tier);`

A skipped ask defaults to `critical` at runtime; in calibration it is no verdict.

### `scripts/jev-calibrate.mjs`: `export const calibrate = async ({ issues, key, exec = run, fetchImpl = fetch }) => {`

The calibration report as markdown. Pure apart from its two seams: `exec`
for `gh`, `fetchImpl` for Jev.
