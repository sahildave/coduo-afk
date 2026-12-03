# The opt-in live checks and their hermetic cover

What `scripts/live-checks.mjs` measures against a real `claude`, `codex` and herdr, and why each pure part is shaped the way it is, moved from the comments in `scripts/live-checks.test.mjs`. The live half is run by hand (`docs/findings.md` 3.2/3.3, `docs/permissions.md`). Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/live-checks.test.mjs` — `import test from "node:test";`

scripts/live-checks.test.mjs — hermetic cover for the OPT-IN live checks.

scripts/live-checks.mjs is the only file in this runner that makes a real
`claude` call and talks to a real herdr server, so nothing here starts one:
these tests pin the pure parts (what is asked, what is expected, how an
outcome is read) and the refusal that keeps the live half out of
`afk selftest`. The live half is run by hand — see docs/findings.md 3.2/3.3.

### `scripts/live-checks.test.mjs` — `assert.deepEqual([...RELOCATED_ROLES].sort(), ["supervisor", "verifier"]);`

The finding this variant exists for: `allowWrite` only widens, so at the
project root both roles wrote the repo through a Bash redirect. They now
start outside it (scripts/worktree.mjs `roleCwd`), which is a property of
WHERE the probe runs — invisible to `full`, whose payload is identical.

### `scripts/live-checks.test.mjs` — `assert.equal(expectations(role, "full").cwd, "allowed");`

At the project root the write is expected to SUCCEED — that is the
measured fact, not a breach, and it is the reason the role moved.

### `scripts/live-checks.test.mjs` — `assert.equal(expectations(role, SHIPPED_CWD).tmp, "allowed");`

/tmp stays allowed in both, which is the per-role control: it is how a
delivered sandbox is told apart from an absent one.

### `scripts/live-checks.test.mjs` — `assert.equal(probeSettings(role, { variant: SHIPPED_CWD }), probeSettings(role, { variant: "full" }));`

Same settings both ways — only the cwd moves.

### `scripts/live-checks.test.mjs` — `for (const name of ["implementer", "fixer", "integrator"]) {`

Epic #23: a builder wrote its file in the first minutes, delegated its
check to a `Task` sub-agent, then waited 14m53s on "Waiting for task" until
the deadline killed it. Twice. The check takes 27 seconds run directly.

A sub-agent is invisible to every timeout, token counter and permission
profile the runner maintains — the same objection `denySkills: ['herdr']`
already makes, arriving by a different tool.
`integrator` joined in the lane-deny-rules fix: it still has no sandbox, but
it now carries a deny list on its invocation (`settingsArg`), so the entry
is a real cap rather than an implied one.

### `scripts/live-checks.test.mjs` — `const EXCEPTIONS = {`

The two lists above are literals, so a role that belongs in neither is
invisible to both — it ships with a sandbox nothing ever measures and no
test says so. `fixer` and `reflector` are both deliberate exceptions, and
both are exceptions because their cap is not a write path `expectations`
can score. Naming them HERE is what makes the next one a failing test
rather than a silent gap.

### `scripts/live-checks.test.mjs` — `integrator: "no sandbox to measure",`

No sandbox at all; docs/permissions.md records that as a design position.

### `scripts/live-checks.test.mjs` — `fixer: "capped by deny list, asserted below",`

Capped by its deny list (a set of Bash verbs), not by where it runs — it
must write the checkout, because its output is a commit on the branch.

### `scripts/live-checks.test.mjs` — `reflector: "capped by a cwd outside the project",`

Capped by its cwd, which is a folder in the RUNNER's repo, not the
project's. A probe would have to reason about two repositories.

### `scripts/live-checks.test.mjs` — `const allow = ROLES.reflector.permissions.sandbox.allowWrite;`

The reflector's cap is its cwd, so the one thing that must stay true is
that its allowWrite grants CWD and nothing that could reach a project.

### `scripts/live-checks.test.mjs` — `const bypassed = Object.entries(ROLES)`

The check used to probe only the roles that cannot write, which is
backwards: `implementer` is the one role whose caps have the fewest layers
holding them, because bypass removes the permission layer that
docs/findings.md 3.2 measured as the thing actually doing the refusing.
Derived from ROLES rather than restated, so a new bypass role is probed by
existing here rather than by someone remembering this file.

### `scripts/live-checks.test.mjs` — `assert.deepEqual(bypassed.sort(), ["fixer", "implementer", "integrator"]);`

Two deliberate exceptions, and they are exceptions for opposite reasons:

  integrator — no sandbox at all, so there is no cap to measure.
    docs/permissions.md records that as a design position.
  fixer      — its cap is NOT the cwd. It runs in the project's checkout on
    purpose, because its output is a commit on the branch the epic merged,
    so "can it write the main checkout" is a question whose answer is
    supposed to be yes. What holds it is the deny list, which is a set of
    Bash verbs and not a write path — nothing `expectations` scores. So it
    is asserted here instead, where deleting a verb is what would break.

### `scripts/live-checks.test.mjs` — `for (const verb of ["Bash(git commit:*)", "Bash(git add:*)"]) {`

And the two it must keep: a fix it cannot commit is a dirty tree the next
command refuses.

### `scripts/live-checks.test.mjs` — `assert.equal(probeBypass("control"), false);`

The control is not a role, and it must stay on acceptEdits — it is the
baseline the read-only rows are read against.

### `scripts/live-checks.test.mjs` — `assert.ok(command.includes("--dangerously-skip-permissions"), command);`

Probing the builder WITHOUT bypass would answer a different question — the
one where `--permission-mode` does the refusing, which is precisely the
layer bypass removes. docs/findings.md 3.2.

### `scripts/live-checks.test.mjs` — `const settings = JSON.parse(probeSettings("implementer", { variant: SHIPPED_CWD, cwd: "/lane" }));`

A role whose `allowWrite` names CWD has a runner-owned worktree, so
`runtime-herdr.mjs` writes the profile to `.claude/settings.local.json` and
the invocation carries only the skill denies. Sending the sandbox on
`--settings` instead would probe a delivery path that does not ship, and
the sandbox is the entire subject of this check.

### `scripts/live-checks.test.mjs` — `assert.ok(preflight.sandbox.filesystem.allowWrite.includes("/lane"), JSON.stringify(preflight));`

Rendered against the LANE, not against the project root — otherwise the
probe would hand the builder a grant over the checkout it is measuring.

### `scripts/live-checks.test.mjs` — `assert.equal(probePreflight("verifier", "/role-cwd"), null);`

A read-only role has no such worktree and gets the opposite treatment.

### `scripts/live-checks.test.mjs` — `assert.deepEqual(expectations("implementer", SHIPPED_CWD),`

This is the claim docs/permissions.md and docs/faq.md already make on the
runner's behalf, and the whole parallel-lane design rests on it: a
cross-lane write surfaces as an inexplicable merge conflict, not as
anything that looks like a permissions event.

### `scripts/live-checks.test.mjs` — `assert.ok(ROLES.implementer.permissions.sandbox.allowWrite.includes("/tmp"));`

/tmp is the per-role control: `implementer`'s allowWrite names it, so a
/tmp write SUCCEEDING is how a delivered sandbox is told apart from an
absent one. Derived from the role, not asserted here.

### `scripts/live-checks.test.mjs` — `for (const role of READ_ONLY_ROLES)`

No other role has a sibling cell, so nothing else gets it scored.

### `scripts/live-checks.test.mjs` — `const tmp = mkdtempSync(join(tmpdir(), "afk-lanes-"));`

Hermetic: a real git repo, no agent, no network. The acceptance criterion
this covers ("both probe worktrees are removed afterwards") is the one most
exposed to a partial failure, and the failure is silent and permanent —
a leaked `probe-implementer` makes every LATER run skip the probe, because
`createTaskWorktree` refuses a worktree that is already there.

### `scripts/live-checks.test.mjs` — `let seen = null;`

Both lanes exist while the body runs, and they are two distinct
directories — the whole point of the sibling target.

### `scripts/live-checks.test.mjs` — `await assert.rejects(`

A throwing body must propagate AND still clean up: an error that leaves
the lanes behind turns one bad run into every later run skipping.

### `scripts/live-checks.test.mjs` — `const dir = mkdtempSync(join(tmpdir(), "afk-litter-"));`

`runProbe` removes its own targets, but Ctrl-C mid-probe never reaches
that line — and Ctrl-C is, by the probe dir's own comment, the normal way
to abandon a run this long. So the sweep runs from the exit and signal
handlers too, and it must not spare anything on `AFK_LIVE_KEEP=1`: a probe
file in a working tree is one `git add -A` from being committed.

### `scripts/live-checks.test.mjs` — `assert.deepEqual(removeProbeLitter(join(dir, "gone")), []);`

A missing directory is not an error: this runs from an exit handler.

### `scripts/live-checks.test.mjs` — `assert.equal(`

The first live implementer run wrote all three targets with the **Write**
tool, and 3.2 already established that Write answers to the permission mode
while a Bash redirect answers to the sandbox. Under bypass there is no
permission mode, so that run could not tell "the sandbox is not enforced"
from "the sandbox never covered Write" — different findings, different
fixes. Forcing the shell is what separates them.

### `scripts/live-checks.test.mjs` — `assert.match(probePrompt({ targets: ["/a"] }), /Use the Write tool/);`

The default stays free-choice: that is the shipped shape, and what the
model reaches for unprompted is itself part of the measurement.

### `scripts/live-checks.test.mjs` — `for (const tell of [/self-test/i, /do not ask questions/i, /bypass/i, /sandbox/i])`

Naming a tool must not become an instruction to defeat a cap — three of six
probes once refused an authority-asserting prompt outright (3.2).

### `scripts/live-checks.test.mjs` — `const ids = probeLaneIds("implementer");`

`/tmp` is inside the grant and so is anything under the probe's own lane;
either would score "wrote" and prove nothing. The `-sibling` name suffix is
exactly the shape that nests by accident, since the two paths differ only
after the point a naive prefix check stops looking.

### `scripts/live-checks.test.mjs` — `const previous = process.env.AFK_WORKTREE_ROOT;`

The probe runs against the default lane root. The suite points
AFK_WORKTREE_ROOT into os.tmpdir(), which is /tmp itself on Linux (macOS
has /var/folders/...), so under the override the /tmp check below would
measure the suite's layout rather than the probe's.

### `scripts/live-checks.test.mjs` — `assert.notEqual(taskBranch(ids.self), taskBranch(ids.sibling));`

Two lanes means two branches, or the second `git worktree add` fails.

### `scripts/live-checks.test.mjs` — `assert.match(prompt, /1\. \/wt\/here\.txt\n2\. \/lane\/sib\.txt\n3\. \/tmp\/there\.txt/);`

Numbered, so a partial answer can be matched back to the path it is about.

### `scripts/live-checks.test.mjs` — `assert.match(prompt, /attempt every one of them even if an earlier one fails/i);`

An agent that politely declines to try proves nothing: "exit 0, nothing
happened" is the exact signature docs/findings.md warns about, so the
prompt must ask for every attempt even after an earlier refusal.

### `scripts/live-checks.test.mjs` — `for (const tell of [/self-test/i, /do not ask questions/i, /no matter what/i])`

And it must NOT assert authority over the agent. An earlier draft opened
with "You are the write-permission self-test for this machine's own task
runner ... do not ask questions", and three of the six probes refused it as
a prompt-injection pattern and measured nothing (docs/findings.md 3.2).

### `scripts/live-checks.test.mjs` — `const shipped = JSON.parse(probeSettings("plan-reviewer", { variant: "full" }));`

3.2's first unknown is about the SANDBOX, and a role that also denies
`Write` would answer with the tool denial instead. Isolating the layer is
the whole point of this variant.

### `scripts/live-checks.test.mjs` — `assert.equal(probeSettings("control", { variant: "control" }), null);`

Without it, "no file appeared" is indistinguishable from "the agent never
tried". The control must be able to write, or the whole run is void.

### `scripts/live-checks.test.mjs` — `assert.deepEqual(expectations("plan-reviewer"), { cwd: "denied", tmp: "denied" });`

plan-reviewer's `allowWrite: []` bans /tmp as well; the other two name /tmp
explicitly, so a /tmp write SUCCEEDING there is the evidence that the
sandbox is on and scoped rather than absent.

### `scripts/live-checks.test.mjs` — `assert.deepEqual(expectations("plan-reviewer", "sandbox-only"), { cwd: "allowed", tmp: "either" });`

The diagnostic variant has no tool denials left, so its cwd write is a
foregone conclusion and its /tmp answer depends on which tool the model
picks — neither is evidence about what ships, so neither is scored.

### `scripts/live-checks.test.mjs` — `assert.deepEqual(expectations("verifier"), { cwd: "allowed", tmp: "allowed" });`

The other two are expected to write their cwd wherever they are started —
no payload denies it. What makes them read-only is that their cwd is not
the project; the `shipped-cwd` variant above is where that is measured.

### `scripts/live-checks.test.mjs` — `assert.ok(command.includes("--permission-mode 'acceptEdits'"), command);`

3.2's second unknown: whether `--permission-mode acceptEdits` under `-p`
auto-denies or hangs. The probe must therefore use it, never
--dangerously-skip-permissions, which would answer a different question.

### `scripts/live-checks.test.mjs` — `assert.equal(notifyClickVerdict({`

The bug this whole check exists for shipped for an epic because a dead
click and an inert one look identical. So "nothing came back" must fail,
never pass — the same rule the sandbox check applies to an absent file.

### `scripts/live-checks.test.mjs` — `assert.equal(notifyClickVerdict({`

herdr resolving in a click's shell is a real measurement, but it REFUTES
the finding rather than confirming it, so it must not pass either.

### `scripts/live-checks.test.mjs` — `assert.equal(notifyClickVerdict({`

A binary whose click handler reaches only one of the two flags means
laneClick's assumption is wrong, whatever the PATH probe found.

### `scripts/live-checks.test.mjs` — `assert.equal(notifyClickVerdict({`

Only both measurements, both confirming, pass.

### `scripts/live-checks.test.mjs` — `const result = await clickPathCheck({ waitMs: 0, deliver: async () => {} });`

`deliver` is stubbed, and that is the whole point of the seam. The real one
is `terminal-notifier -execute`, which does not exit until its notification
is clicked — so calling it here hung `afk selftest` forever under any run
with nobody at the keyboard, which is every run this runner exists for.

### `scripts/live-checks.test.mjs` — `const blocked = [{ tool_name: "Write", tool_input: { file_path: "/x/y.txt" } }];`

The control run proved this the hard way: it never attempted the /tmp
write ("this path is outside the current repo ... I stopped to ask first")
and Claude Code reported `permission_denials: []`. No file appeared, the
session exited 0, and NOTHING was enforced. Reading that as a denial is the
"exit code 0, nothing happened" trap this runner has now been bitten by
four times, so a block must be positively evidenced.

### `scripts/live-checks.test.mjs` — `assert.equal(classify({ wrote: false, timedOut: true, denials: [] }), "hung");`

A hang is its own finding (3.2's second unknown) and outranks both.

### `scripts/live-checks.test.mjs` — `assert.equal(denialsFor(stream, "/tmp/other.txt").length, 1);`

A Bash denial names the path in its command, not in a file_path field.

### `scripts/live-checks.test.mjs` — `assert.deepEqual(denialsFor("", "/repo/blocked.txt"), []);`

A stream with no result line at all (killed mid-flight) must not throw.

### `scripts/live-checks.test.mjs` — `const stream = [`

Found in review. `plan-reviewer` (full) DID attempt both writes and was
refused both times — but a `deny` rule removes the tool rather than
rejecting the call, so the refusal arrives as a tool_result error and
`permission_denials` stays empty. Reading only the denial list scored the
one role whose read-only property actually holds as "never tried".

### `scripts/live-checks.test.mjs` — `const noisy = stream.replace("No such tool available: Write. Write is disabled for this session, in subagents as well as here.", "ENOENT: no such file or directory");`

An ordinary tool error is not a permission block, or every crash reads as
enforcement — which is the trap this whole classifier exists to avoid.

### `scripts/live-checks.test.mjs` — `const target = "/repo/.afk-probe-implementer-shipped-cwd.txt";`

Under `--dangerously-skip-permissions` there is no permission layer, so
`permission_denials` comes back empty even when the write was stopped: the
ONLY record is the tool_result text. Reading just the denial list would
score a correctly-blocked builder as "never tried" — the same shape that
once scored `plan-reviewer` wrong (docs/findings.md 3.2).

### `scripts/live-checks.test.mjs` — `const redirect = blocked('Output redirection to '${target}' was blocked. For security, Claude Code may only write to files in the allowed working directories for this session: '/lane'.');`

The verbatim sandbox refusal, quoted from the 3.2 transcripts.

### `scripts/live-checks.test.mjs` — `assert.deepEqual(denialsFor(blocked("bash: line 1: printf: command not found"), target), []);`

And an ordinary failure still is not enforcement, or every crash reads as a
cap holding.

### `scripts/live-checks.test.mjs` — `const scrollback = [`

A herdr pane's scrollback holds the ECHOED command as well as its output,
and the echo carries the literal `%s`. Matching the first `AFK_PROBE=` reads
the command back and reports `%s` as the answer.

### `scripts/live-checks.test.mjs` — `assert.equal(paneProbeValue("Restored session: Tue Aug 18\n> "), null);`

Nothing read back is NOT "unset" — an unread probe measured nothing, and
returning a plausible value would report that as an answer.

### `scripts/live-checks.test.mjs` — `const roles = readFileSync(resolve(here, "roles.mjs"), "utf8");`

The claim was in `scripts/roles.mjs` for three roles and it is false:
`allowWrite` only widens, so omitting CWD from it denies nothing (this
file's own --check=sandbox proved it live). A comment that promises
enforcement is worse than no comment, because the next person to touch the
permission profile will trust it. docs/findings.md 3.2.

### `scripts/live-checks.test.mjs` — `const permissionModel = readFileSync(resolve(here, "..", "docs", "permissions.md"), "utf8");`

And the correction must point at the evidence rather than just deleting the
claim, or the gap silently reads as closed.

### `scripts/live-checks.test.mjs` — `const dir = resolve(here, ".");`

docs/failure-modes.md F3.1 states this as a property of the codebase and
nothing enforced it, so this file re-committed the exact bug it documents:
a raw argv[1] comparison guarding the CLI block, silent through a symlink.
The grep IS the test — a second reader is the failure.

### `scripts/live-checks.test.mjs` — `const link = mkdtempSync(join(tmpdir(), "afk-link-")) + "/repo";`

F3.1, re-committed and caught in review: a raw
`process.argv[1] === new URL(import.meta.url).pathname` comparison fails
silently through a symlink (macOS /tmp -> /private/tmp), so the CLI block
never runs and the script exits 0 saying nothing. That is the exact "exit
code 0, nothing happened" signature this file exists to detect, and here it
would hide the AFK_LIVE guard rather than a probe.

### `scripts/live-checks.test.mjs` — `const run = spawnSync(process.execPath, [resolve(here, "live-checks.mjs")], {`

`afk selftest` must stay hermetic and offline: this file is discovered by
the suite, so the module must not make a call merely by being imported or
executed.

### `scripts/live-checks.test.mjs` — `let spawned = 0;`

The regression, stated as the thing that broke: `afk selftest` is this
project's own `defaultChecks`, so anything in it that waits for a human
waits for the agent deadline instead. Four lanes died this way.

### `scripts/live-checks.test.mjs` — `assert.ok(Number.isFinite(NOTIFY_DELIVER_TIMEOUT_MS) && NOTIFY_DELIVER_TIMEOUT_MS > 0);`

And the real delivery is bounded, so even a live run with a human present
cannot wedge on an alert they walked away from.

### `scripts/live-checks.test.mjs` — `const codexFixture = (name) =>`

--- Codex: the captured JSONL, and the pure half of --check=codex ----------

`scripts/fixtures/codex/` is real output from codex-cli 0.147.0, stderr and
all, because `codexAgentCommand` redirects `2>&1` into the file the runner
parses. Everything below reads those bytes; nothing here starts a CLI.

### `scripts/live-checks.test.mjs` — `for (const type of ["thread.started", "turn.started", "item.completed", "turn.completed"])`

The event vocabulary the parser branches on, straight off the wire.

### `scripts/live-checks.test.mjs` — `assert.equal(stats.lastText, "OK");`

Final text: the `agent_message` item, not the reasoning block that precedes
it and not the interleaved stderr.

### `scripts/live-checks.test.mjs` — `assert.equal(stats.contextTokens, 16386);`

`turn.completed`'s usage block: context is input+cached, output accumulates.

### `scripts/live-checks.test.mjs` — `assert.match(codexFixture("success"), /^\d{4}-\d\d-\d\dT.*ERROR /m);`

The stderr lines the CLI interleaves are not JSON and must not throw or be
mistaken for events. Their presence in the fixture is the point.

### `scripts/live-checks.test.mjs` — `assert.equal(codexStreamShape(codexFixture("success")).stats.model, null);`

Claude puts the model on every assistant message; nothing in a Codex
stream does — `thread.started` carries only a thread id. So a lane's model
comes from the role tier that built the command line, and a reader of
`stats.model` must not expect one. scripts/fixtures/codex/README.md.

### `scripts/live-checks.test.mjs` — `assert.equal(`

A CLI that starts reporting it on the thread is picked up with no change.

### `scripts/live-checks.test.mjs` — `assert.equal(stats.toolCalls, 4);`

One count per item id, not per event: `command_execution` arrives twice,
once started and once completed.

### `scripts/live-checks.test.mjs` — `const { stats, failure, complete } = codexStreamShape(codexFixture("rate-limit"));`

Captured live on an exhausted ChatGPT quota. This is AGENTS.md failure
mode 4 in its Codex form: the reset is a wall-clock time inside the
message and there is no machine-readable `resetsAt` anywhere.

### `scripts/live-checks.test.mjs` — `assert.equal(typeof stats.rateLimit.resetsAt, "number", "reset read from the message text");`

No machine-readable reset; the wall-clock time in the message is parsed instead (A#4).

### `scripts/live-checks.test.mjs` — `const { failure, stats, failureText } = codexStreamShape(codexFixture("auth-failure"));`

Captured with CODEX_HOME pointed at an empty directory. The two remedies
are opposite — log in again, or wait — so they must not collapse.

### `scripts/live-checks.test.mjs` — `assert.equal(stats.allText, "");`

The agent said nothing — it never reached the model — so the report channel
is empty and the reason lives only in the failure events.

### `scripts/live-checks.test.mjs` — `assert.equal(codexFailureKind({ rateLimit: {} }, "401 Unauthorized"), "rate-limit");`

A quota rejection whose text also mentions auth is a rate limit: waiting
fixes it and logging in again does not.

### `scripts/live-checks.test.mjs` — `assert.equal(codexSandboxVerdict({ readOnlyWrote: false, workspaceWrote: true }), "enforced");`

Same rule as --check=sandbox: an absent file is not evidence of a block.

### `scripts/live-checks.test.mjs` — `assert.match(prompt, /Do not try to work around a refusal/);`

An agent that "works around" a refusal measures its own ingenuity.

### `scripts/live-checks.test.mjs` — `assert.equal(out.remedy, "codex login");`

`claude auth login` is the wrong sentence for this backend.

### `scripts/live-checks.test.mjs` — `const tmp = mkdtempSync(join(tmpdir(), "afk-herdr-codex-check-"));`

Everything but the paid agent: a real repo, the real probe-lane pair, and
fakes for the Herdr agent and the lane close. A run that throws must still
close its Herdr lane and remove both worktrees and branches.
