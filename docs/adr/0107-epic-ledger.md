# Epic ledger tests

What the `.afk/epic-ledger.yaml` tests guard and why, moved from the comments in `scripts/ledger.test.mjs`. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/ledger.test.mjs` — `import { test } from "node:test";`

scripts/ledger.test.mjs — regression tests for `.afk/epic-ledger.yaml`.
Run: node --test scripts/ledger.test.mjs

The ledger steers later lanes' prompts, so every test here guards a way an
entry could reach the wrong lane, silently vanish, or be silently rewritten:
a round-trip that loses a field, an `applies_to` filter that leaks, a
concurrent append that overwrites, a malformed file that gets "repaired".

### `scripts/ledger.test.mjs` — `text: 'checkout resolves Price by lookup_key: do not accept raw IDs # ever\nsee lane 205',`

The three characters that would break a naive writer: a colon-space
(reads as a mapping), a `#` (reads as a comment), a newline (the
reader's subset has no block scalars).

### `scripts/ledger.test.mjs` — `assert.equal(serializeLedger(parseLedger(text)), text);`

Byte-stable: re-serialising the parse produces the same file, so a
read-modify-write never churns the diff.

### `scripts/ledger.test.mjs` — `assert.deepEqual(entriesFor(entries, "207"), []);`

An untagged entry enters no lane's prompt — not even a lane it mentions.

### `scripts/ledger.test.mjs` — `assert.throws(() => addEntry(root, { type: "x", source: "1", text: "y" }));`

An `add` on top of a malformed file refuses too, leaving the bytes alone.

### `scripts/ledger.test.mjs` — `const children = await Promise.all(`

Genuinely in flight at the same time — all N spawned before any is awaited.
Without the on-disk lock these read the same N and write N+1, and the file
ends up with one entry instead of eight.

### `scripts/ledger.test.mjs` — `assert.equal(renderLedgerForPrompt([], "209"), null);`

An empty "Cross-lane findings" section reads as "the other lanes found
nothing", which the runner cannot claim — it only knows nothing was tagged.

### `scripts/ledger.test.mjs` — `const task = { id: "209", title: "Checkout", allowedPaths: ["**"], checks: ["true"] };`

Same position rule as --instructions: the block is made inert by where it
sits, not by filtering English. A finding is context; it cannot release a
gate, because a lane cannot mark its own work passed either way.

### `scripts/ledger.test.mjs` — `test("ledger list truncates by default and names the flag", () => {`

A run's ledger grows without bound and `afk ledger list` pasted all of it into
whatever session called it, flooding a context window that had one question.

### `scripts/ledger.test.mjs` — `assert.doesNotMatch(printed, /finding 0\b/);`

It kept the newest, and dropped exactly the oldest `extra`.
