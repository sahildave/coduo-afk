# Herdr lanes: the start handshake and the phase demo

Decisions recorded in the comments of `scripts/herdr-handshake.test.mjs` and `scripts/herdr-phase-demo.mjs`, on starting an agent in a herdr pane and knowing it was prompted. Each entry is headed by the line of code the comment sat on, followed by the comment's own words.

## `scripts/herdr-handshake.test.mjs`

### `import test from "node:test";`

> scripts/herdr-handshake.test.mjs — the order in which a lane is started and
> then told what to do.
>
> `herdr agent start` returns when the agent PROCESS exists, not when claude can
> read a prompt. Prompting on the next line dropped the keystrokes into a
> booting CLI: the agent sat there having been told nothing, wrote no report and
> was killed 90s later as "idle without a report" — with exit code 0, zero
> tokens and an empty log, which is indistinguishable from success to anything
> that only reads an exit code. Epic #7's lane 8 died exactly that way and took
> both its dependants with it (docs/findings.md 3.13).
>
> No live herdr: a fake `herdr` on PATH records every invocation and answers
> with the shapes runtime-herdr.mjs reads.

### `process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "afk-handshake-claude-"));`

> Lanes here write workspace trust into Claude Code's global config; keep it
> out of the real ~/.claude.json.

### `const fixture = ({ status = "working", busyPanes = [], liveBusy = false, unknownBusy = false, stopOnCtrlC = true, slowOpenMs = 0, reportOnPrompt = 1, …`

> `status` is what `herdr agent get` reports after the first prompt: "working"
> is an agent that heard us, "idle" is one that did not.
> `reportOnPrompt` is the prompt (1-based) on which the fake agent writes its
> done report; 0 means it never does, as an agent that ends on a text-only turn.
> `workingFromPrompt` (1-based, 0 = never) makes `agent wait` report the agent
> busy from that prompt on, as one that keeps working until its deadline.

### `const ROLE = roleFor("implementer");`

> The real record, not a stub: it carries the permission profile the preflight
> renders, and a stub that drifts from it would test nothing.

### `const DONE_AGENT = { model: "claude-opus-5", settings: null, timeoutMs: 30_000 };`

> A lane that is allowed to reach its report, so a recovery test can assert the
> whole run survives rather than only that the calls were made.

### `const runLane = async (fx, role = ROLE, agent = { model: "claude-opus-5", settings: null }, extra = {}) => {`

> `timeoutMs` is the completion deadline; the order-of-calls tests do not need
> the poll loop to run at all, so they leave it unset.

### `test("a lane's worktree is trusted before its agent starts", async () => {`

> Every lane is a fresh worktree, and an interactive claude in an untrusted
> folder stops at the trust dialog: `agent start` never saw it ready, and
> gitsu-tools#1 filed every lane as an infra failure (2026-11-12). The worktree
> must be trusted before the agent launches, and the rest of the config kept.

### `test("an agent that needs a second pair of interrupts is still proven stopped", async () => {`

> #295 live run: a Claude agent still running a command when the lane ends
> spends the first Ctrl-C interrupting that command and the second only arms
> "press again to exit". It is still running after one pair, so one pair and a
> 5 s wait halted the epic with "agent is still running" on a lane that was done.

### `test("a Claude lane that reports done stays done when its stop cannot be proven", async () => {`

> #292 closeout: the stop check came with the Codex port (#293). A Claude lane
> whose report says done returned status 0 on main whatever its pane did next,
> and still must; only a Codex lane halts on an unproven stop.

### `test("a lane whose pane is held by a stale agent moves to a fresh one", async () => {`

> A pane held by an agent that outlived the orchestrator that started it never
> frees itself, so the boot-race backoff just failed slower — four retries, ~30s,
> then a zero-token lane failure that the supervisor reads as a shared infra
> cause and trips the circuit breaker on. Both incidents in issue #18 killed an
> epic that way, one of them with six tasks that had never started.

### `test("a lane still starts, and says so, when trust cannot be written", async () => {`

> Trust is a convenience for the dialog, not a reason to lose the lane: if the
> config cannot be written, the lane still launches and the log says why it may
> stop at the dialog.

### `test("the integrator's project root is trusted before its agent starts", async () => {`

> The integrator runs claude at the project root, which in a repo nobody has
> opened Claude Code in is just as untrusted as a fresh lane worktree.

### `test("the integrator rebuilds its parent workspace when that pane is held", async () => {`

> The integrator's pane is pinned to the one main checkout, so it has no
> alternate worktree to retry into: before this, a busy pane there took the
> whole epic down (auto-closed incomplete) rather than one merge.

### `const parentFixture = (options = {}) => {`

> Epic #27's lane 37: `parent workspace <id> rebuilt for the integrator` was
> followed one line later by `lane 37 agent process died`. The lane workspaces
> are grouped under the parent, so giving the parent up reaped a builder that
> had already written its files and spent 12k output tokens — for a reason with
> nothing to do with its ticket. Two such deaths tripped the circuit breaker on
> a ticket that then passed in three minutes, untouched.

### `test("a wedged lane does not deadlock the parent rebuild", { timeout: 8_000 }, async () => {`

> The degradation is rebuild-and-re-adopt, never wait-forever: a wedged lane
> plus a wedged parent must not deadlock integration, which is the worse error.

### `const fx = parentFixture({ slowOpenMs: 120_000 });`

> Longer than this test can possibly take: a rebuild that waits on the lane
> fails on the test timeout, and only a bounded one gets to the assertions.

### `const checklistLane = async ({ reportOnPrompt, checklist, workingFromPrompt = 0, agent = DONE_AGENT, idleUnreportedMs = 0 }) => {`

> Opus 5.5 ends some turns with a progress note and no tool call. The pane goes
> idle, no report arrives, and the lane used to be handed to the verifier as
> finished with half its checklist open. The checklist is the implementer's own
> record of what is left, so the runner reads it and sends the agent back.

### `test("a lane whose only open item is the Report phase is not continued", async () => {`

> The terminal phase is ticked by reporting, which is the text a healthy lane
> ends on. An open `Report` alone is a finished lane, not an unfinished one.

### `test("a continued lane that runs out its deadline is handed on as it was before", async () => {`

> A continuation must never make the outcome worse than not sending it: the
> old idle path handed the lane on as status 0, so running out the deadline
> after a continuation does too.

### `const { result, prompts } = await checklistLane({`

> Floor is min(5 min, a quarter of the budget) = 3s. Idle fires 9s into the
> poll loop, which starts a second or so after the clock: under 3s left, and
> still before the 12s deadline so the handoff path is the one exercised.

## `scripts/herdr-phase-demo.mjs`

### `import { execFile } from 'node:child_process';`

> Live phase-DX demo: one real claude agent in a visible herdr pane, walking
> the 7-phase lane script and reporting each phase via scripts/report.mjs.
> Proves the sidebar row ("N/7 · Phase") updates while the agent works —
> no AFK scheduler, no worktree, no config.
>
>   node scripts/herdr-phase-demo.mjs [--model sonnet] [--keep]
>
> Costs real tokens (a tiny task). Workspace closes at the end unless --keep.

### `'--label', 'DEMO/#000 · fizzbuzz', '--no-focus');`

> Same shape a real lane gets from the DAG's epic: <epic>/#<ticket>.

### `for (let wait = 2000; ; wait *= 2) {`

> A fresh workspace's shell is not an interactive prompt yet; agent start
> rejects instantly until it is (slice-1 lesson). Retry with backoff.
> --strict-mcp-config with an empty config: outside a project the global
> MCP servers load (and one needs auth), which pushes claude past herdr's
> readiness timeout and the start silently retries forever. The demo needs
> no MCP at all, so skip them and start in seconds.
