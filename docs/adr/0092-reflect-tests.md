# Reflect tests

Decisions recorded in scripts/reflect.test.mjs. Each entry names the source file and the line of code the comment sat on, followed by the comment's own words.

## `scripts/reflect.test.mjs`: `import test from 'node:test';`

Where the reflection is written, what it is written from, and what "it ran"
means. The staging exists because of a measured failure — see epic #23.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

One folder holding a folder per project, not a top-level folder per
project: a wrong project name then costs a junk directory inside
docs/reflection/ rather than one beside docs/README.md. Forty-one of the
latter accumulated from test runs before anyone noticed.

## `scripts/reflect.test.mjs`: `assert.ok(!renderEvidence(evidence).includes('run.log'));`

A prompt naming a file the agent cannot open teaches it the list is
unreliable, and the next missing one gets invented around.

## `scripts/reflect.test.mjs`: `assert.ok(!renderEvidence(evidence).includes(root));`

Plain names, never the absolute source: the agent cannot read out of its cwd.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

Measured on epic #23: the reflector wrote nothing and said why in its own
final message — "reads are confined to <cwd>". `allowWrite` does not govern
reads, so widening the sandbox would not have helped; bringing the files in
does, and it narrows the role rather than widening it.

## `scripts/reflect.test.mjs`: `assert.ok(staged.includes('line 8999'));`

The tail, because a run's ending is what explains its ending.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

Without these the reflector cannot tell an infra death from a real failure:
`verification.json` carries `tokens` and `producedFiles`, and zero of both
means the agent never reached the API. Two reflections dead-ended on this,
one of them saying "that file is not in this workspace".

## `scripts/reflect.test.mjs`: `assert.ok(!renderEvidence(evidence).includes('stream.jsonl'));`

The transcript is deliberately absent: one lane's stream is bigger than the
reflector's whole context, and a reflection has already run out of room.

## `scripts/reflect.test.mjs`: `assert.ok(!renderEvidence(evidence).includes('TRUNCATED'));`

Nothing is truncated here, so nothing claims to be.

## `scripts/reflect.test.mjs`: `const workspace = reflectionWorkspace(root, '42');`

And they must actually LAND — a listed path the agent cannot open is worse
than no path at all.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

A reflection that silently sees ten of twenty lanes draws confident,
wrong conclusions about the run. The cap is fine; the silence is not.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

Lane directories sort lexicographically, so a plain prefix always dropped
the highest-numbered lanes — the end of the run, which is where the
failures are, and the same lanes every time.

## `scripts/reflect.test.mjs`: `const failed = lane >= 28;`

Every lane passed except the last two, which are past the cap's prefix.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

The line tail prepends a prose line. On a log that is correct; on a report
the agent is told to read as JSON it hands over a file that cannot parse.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

The quillnote waves 15-38 audit: every "What I would change in the runner"
item in a week of reflections was untracked prose, and none reached the
tracker. The reflector cannot file issues, so the guardrail is the count —
harvested here and said out loud where the operator reads REFLECT: lines.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

The document is the output. An agent that produced it and then fell over on
its way out has done the job, and discarding the file to punish the exit
code would cost the only artifact of the run.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

The root cause of the forty-one empty folders. `projectName` used to fall
back to `basename(root)`, so every test that closed an epic filed a
reflection under a temp directory's name — in the runner's own docs/.

## `scripts/reflect.test.mjs`: `assert.equal(existsSync(join(base, 'reflection')), false);`

Nothing was created. This is the assertion that matters: the failure mode
was empty directories, not bad documents.

## `scripts/reflect.test.mjs`: `const base = withRoots(t);`

Epic #23 closed three times: two failures that reflected on an empty
branch, then a success that reused the failure's reflection and filed
"produced no documentation at all" against a branch carrying both
documents. Existence is not the test; the commit is.

## `scripts/reflect.test.mjs`: `const bin = join(base, 'bin');`

`currentRepo` asks `gh`, not git, so the project's identity needs one on
PATH. Same shim the e2e fixture uses, for the same reason.

## `scripts/reflect.test.mjs`: `const config = { agent: { command: 'claude', model: 'x', timeoutMs: 1000 } };`

`roleAgent` refuses any command but "claude"; `runAgent` is stubbed below,
so nothing is ever spawned.

## `scripts/reflect.test.mjs`: `const first = await runReflector({`

First close: the agent writes, the runner places it and stamps the commit.

## `scripts/reflect.test.mjs`: `const again = await runReflector({`

Same commit, so the second close costs nothing.

## `scripts/reflect.test.mjs`: `execFileSync('sh', ['-c', 'echo two > ${join(root, 'b.txt')}']);`

The branch moves — a later run built what the earlier one failed to.

