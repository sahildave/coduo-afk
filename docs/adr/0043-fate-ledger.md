# The fate ledger: what the tests pin

Decisions recorded in `scripts/fate.test.mjs` about `afk fate` and the reviewer's memory of it (#228).

Each entry names the source file and the line of code the comment sat on, then the comment's own words.

### `scripts/fate.test.mjs`: `import test from "node:test";`

`afk fate` and the reviewer's memory of it (#228).

The ledger is driven through the `afk` CLI, in a throwaway checkout with a
hand-written run state and closeout review. The reviewer is `runVerifier`
with an injected agent, so the prompt it would have been handed is read off
disk and no model runs.

### `scripts/fate.test.mjs`: `mkdirSync(join(root, "bin"), { recursive: true });`

A fake `gh` that answers `gh api <path>` from api/<path with / as _>.json.

### `scripts/fate.test.mjs`: `const ownerSaid = (root, id, comment) => writeJson(join(root, "api", 'repos_acme_app_issues_comments_${id}.json'), comment);`

Comment `id` on acme/app, as `gh api` returns it; its URL is what an owner fate cites.

### `scripts/fate.test.mjs`: `const byFlags = fate(root, '--epic=${EPIC}', "--finding=F1", "--accepted", "--reason", 'by design until v3, ${said(1)}', "--by", "owner");`

The flag forms the dispatcher registered, and the fixer's own item id.

### `scripts/fate.test.mjs`: `assert.throws(() => readFileSync(join(root, ".afk", "fates", '${EPIC}.jsonl')));`

Nothing was written by any refusal.

### `scripts/fate.test.mjs`: `assert.equal(fate(root, EPIC, id, "--fixed", "--reason=fixed in 1a2b3c").status, 0);`

Unattributed is the chief of staff's, never the owner's.
