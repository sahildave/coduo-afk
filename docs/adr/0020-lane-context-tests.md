# ADR 0020: lane context, lane retries and transcript auth deaths (tests)

This record covers the reasoning behind the cases in `scripts/lane-context.test.mjs`, `scripts/lane-retry-defects.test.mjs` and `scripts/transcript-auth-death.test.mjs`.

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### scripts/lane-context.test.mjs: `import { execFileSync } from "node:child_process";`

The lane context trim: what a runner agent's first API call no longer carries.
One test (or group) per change, each written to fail with that change reverted.

### scripts/lane-context.test.mjs: `process.env.AFK_CONTEXT_HOME ??= mkdtempSync(join(tmpdir(), "afk-ctx-empty-home-"));`

Hermetic when run on its own too (`afk selftest` sets this for the suite): a
payload rendered without an explicit inventory reads an empty host, never the
operator's ~/.claude. Read lazily by roles.mjs, so setting it here is in time.

### scripts/lane-context.test.mjs: `const INVENTORY = {`

A host shaped like the measured one: plugins the lane names, plugins it does
not, a synced plugin, and loose skills on both sides of the role's lists.

### scripts/lane-context.test.mjs: `assert.equal(JSON.parse(roleAgent(roleFor("implementer"), CONFIG, "claude").settings).autoMemoryEnabled, false);`

And it reaches the agent record the runtimes read, not just the helper.

### scripts/lane-context.test.mjs: `test("a skill a kept skill tells the agent to load stays on, transitively, but never a denied one", () => {`

coduo-implement says "follow `/implement`"; atlas-tickets says "Read
`coduo-afk` first". Switching those off fails as silently as an unlisted name.

### scripts/lane-context.test.mjs: `test("a quoted Skill tool instruction is a reference", () => {`

`implement` says: call the Skill tool with "code-review". That is an instruction,
and the backtick and slash forms did not see it, so a repo listing `implement`
kept `code-review` only by luck of a longer chain.

### scripts/lane-context.test.mjs: `test("the closure stops two references from a kept skill", () => {`

A skill that merely mentions another is enough to chain: gitback's instruction
files kept 47 skills, through `setup-coduo-toolchain` to `setup-coduo-agents`
to every stack skill.

### scripts/lane-context.test.mjs: `test("the supervisor keeps herdr even when its project lists nothing", () => {`

docs/notifications-and-agent-scope.md: the supervisor is the one role that
reads panes. Its `denySkills: []` keeps the herdr deny off; this keeps the
trim from switching the skill off behind it.

### scripts/lane-context.test.mjs: `const fixtureHost = (base) => {`

A host laid out on disk: a home holding ~/.claude/CLAUDE.md and ~/CLAUDE.md,
a project under it with CLAUDE.md including AGENTS.md, loose skills, and an
installed plugin whose skills point at loose ones.

### scripts/lane-context.test.mjs: `test("skills the repo's instruction files name stay on, except a denied one; the operator's files keep none", () => {`

The repo's AGENTS.md says "/diagnosing-bugs first"; every role is handed it,
so a trim that switches that skill off contradicts the lane's own
instructions. ~/.claude/CLAUDE.md ("unslop") and ~/CLAUDE.md
("agent-device") no longer reach a lane (CLAUDE_CODE_DISABLE_CLAUDE_MDS), so
they no longer keep a skill on either (#173).

### scripts/lane-context.test.mjs: `test("loose skills a kept plugin's skills point at stay on", () => {`

pstack:blast-radius says "per the `unslop` rules"; pstack:show-me-your-work
names `graphify`. The plugin stays loaded whole, so what its skills point at
must too — and nothing they point at survives once the plugin is off.

### scripts/lane-context.test.mjs: `test("a kept plugin's root SKILL.md and commands/<name>.md count as its skills", () => {`

claude-reflect ships a ROOT SKILL.md and no skills/ dir; codex's `rescue` is
commands/rescue.md. Both are loaded with the plugin, so what they name stays.

### scripts/lane-context.test.mjs: `test("@-includes are followed to any depth", () => {`

The spec says @-includes are followed transitively; a depth cap silently
dropped the seventh file of a chain and the skill it names.

### scripts/lane-context.test.mjs: `` test("a synced plugin is inventoried under the `@synced` key Claude Code honours", () => { ``

figma ships from the operator's claude.ai account, not from any settings
file. Its manifest names marketplace "knowledge-work-plugins", but the key
Claude Code honours is `figma@synced` (measured: the former changes nothing).

### scripts/lane-context.test.mjs: `test("the fixer, reflector and supervisor payloads keep the skills their config lists", async () => {`

The fixer, reflector and supervisor build their own agent record and re-render
`settings`; without the project config they would switch off every skill
their `roles:` lists name.

### scripts/lane-context.test.mjs: `test("every role's payload names the role in env, for hooks outside the repo to skip lanes", () => {`

`--settings` env reaches hook processes (measured: a SessionStart hook echoed
it), on the herdr runtime too, where RUNNER_TASK_ID is never exported.

### scripts/lane-context.test.mjs: `const dir = mkdtempSync(join(tmpdir(), "afk-hostenv-"));`

A runner started from a Claude Desktop session passed CLAUDE_CODE_ENTRYPOINT
=claude-desktop and the rest to every lane, which then loaded the Desktop
tool set: a one-turn call opened at 43.4k instead of 29.7k (15 Nov).

### scripts/lane-context.test.mjs: `test("a failed haiku probe retries on the lane model and never blames the login for a model error", () => {`

An org whose allowlist excludes haiku must not be refused with "log in":
the probe retries on the lanes' own model, and only a login error says login.

### scripts/lane-context.test.mjs: `test("lanes that start together launch after the first lane's first response (and the run's auth probe is the cheap one)", async (t) => {`

Through the real scheduler: three ready lanes at maxParallel 3. The first
lane writes its first assistant turn 300 ms in; the other two must not start
until it has, and must be released by that response, not by the timeout.

### scripts/lane-context.test.mjs: `await new Promise((done) => setTimeout(done, 1_500));`

A real lane keeps working after its first turn; outlive the gate's poll.

### scripts/lane-context.test.mjs: `assert.match(readFileSync(join(base, "claude-argv.log"), "utf8"),`

The run's preflight auth probe is the one real `claude` call here.

### scripts/lane-context.test.mjs: `// harbour's AGENTS.md, lines 148-153: a push that touches screen inputs needs`

6. CLAUDE.md off; the repo's instruction files handed back once (#173)

### scripts/lane-context.test.mjs: `` const E2E_RULE = "Never push a change that touches screen inputs unless `pnpm test:e2e` passed on that exact tree."; ``

harbour's AGENTS.md, lines 148-153: a push that touches screen inputs needs
`pnpm test:e2e` to have passed on that exact tree. A rule like that is the
reason the repo's files are carried rather than dropped with the rest.

### scripts/lane-context.test.mjs: `const instructedRepo = (base) => {`

A real git repo under a fake home: AGENTS.md with the rule, a CLAUDE.md that
only points at it, a tracked nested CLAUDE.md, an untracked CLAUDE.local.md,
and the operator's two home files.

### scripts/lane-context.test.mjs: `test("a repo rule reaches an implementer lane on both runtimes, with CLAUDE.md off", () => {`

End to end, in a child process so roles.mjs reads a real project root and
home rather than the suite's empty AFK_CONTEXT_HOME: an implementer lane's
command, on both runtimes, hands claude the rule in its system prompt and
switches CLAUDE.md off. The direct command runs through a real shell against
a fake `claude` that prints its argv.

### scripts/lane-context.test.mjs: `execFileSync("bash", ["-c", direct], { cwd: project });`

bash, not sh: `exec -a` in the launch prefix is not POSIX, and dash rejects it.

### scripts/lane-retry-defects.test.mjs: `import { execFileSync } from "node:child_process";`

scripts/lane-retry-defects.test.mjs — #215: a lane that fails its own check
and is fixed by the builder's retry found a real defect, and owes a lesson
the same as one the post-merge check or the closeout fixer catches.

Drives the retry end to end: attempt 1 red on its own check, attempt 2 green,
a merge, and a closeout and PR body that list the defect. The retried
builder is asked for a lesson; one that gives none shows `Lesson: missing`.

### scripts/lane-retry-defects.test.mjs: `const builderWith = (firstOutput, lesson) => async ({ worktree, attempt }) => {`

Attempt 1 fails its own check on the code; attempt 2 passes it, with `lesson`.

### scripts/lane-retry-defects.test.mjs: `const runtime = { laneDefect: { command: CHECK, failedAttempt: 1 } };`

An infra path reset the attempts to 0; the next pass is attempt 1, not a retry.

### scripts/transcript-auth-death.test.mjs: `import test from 'node:test';`

The herdr transcript watcher declares a lane's login dead from its Claude
transcript. Epic #183 lost lanes #178 and #179 ~90s in: each had grepped the
runner's own source, the phrases came back inside a tool_result, and the
watcher read that as an expired login while `claude auth status` said
loggedIn. Only a line Claude Code wrote for a failed API call counts.

### scripts/transcript-auth-death.test.mjs: `const realAuthError = {`

Shape copied from real transcripts on disk (77 of 77 auth-error lines found
under ~/.claude/projects looked like this; trimmed to the fields that matter).

### scripts/transcript-auth-death.test.mjs: `const grepToolResult = {`

What lane #179 saw (transcript 56ccac76-..., line 218): its own grep output.

### scripts/transcript-auth-death.test.mjs: `assert.equal(transcriptShowsAuthDeath(JSON.stringify(realAuthError).slice(0, 40)), false);`

A slice can end mid-line while Claude Code is still writing it.

### scripts/transcript-auth-death.test.mjs: `const realLimitLine = {`

Shape copied from a real transcript on disk (Claude Code 2.1.234+): a herdr
lane writes no stream.jsonl, so this line is the only place its quota shows.
