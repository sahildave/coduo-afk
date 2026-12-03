# Timeout outcomes: what the tests pin

Decisions recorded in `scripts/timeout-outcome.test.mjs` about a builder killed at its deadline after doing real work (#73).

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/timeout-outcome.test.mjs`: `import { test } from "node:test";`

#73: a builder killed at agent.timeoutMs after doing real work must read as its
own event, not as a plain builder failure — otherwise a correct ticket is marked
DEAD after three timeouts and the operator is sent to the ticket instead of
raising the deadline. These lock the classification (`timedOutWithWork`) and the
operator-facing label (`timeoutOutcome`) that carry that distinction.
