import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BYPASS_ROLES,
  PROBE_COMMAND,
  READ_ONLY_ROLES,
  RELOCATED_ROLES,
  SANDBOX_LAYER,
  SHIPPED_CWD,
  classify,
  clickPathCheck,
  denialsFor,
  paneProbeValue,
  expectations,
  notifyClickVerdict,
  probeBypass,
  probeCommand,
  probeLaneIds,
  probePreflight,
  probePrompt,
  probeSettings,
  removeProbeLitter,
  withProbeLanes,
  NOTIFY_DELIVER_TIMEOUT_MS,
  codexAuthStatus,
  herdrCodexAgent,
  herdrCodexCheck,
  codexFailureKind,
  codexProbePrompt,
  codexSandboxVerdict,
  codexStreamShape,
  herdrCodexProbePrompt,
} from "./live-checks.mjs";
import { CWD, ROLES } from "./roles.mjs";
import { taskBranch, taskWorktree } from "./worktree.mjs";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));

test("the shipped-cwd variant expects the in-repo write to be refused", () => {
  assert.deepEqual([...RELOCATED_ROLES].sort(), ["supervisor", "verifier"]);
  for (const role of RELOCATED_ROLES) {
    assert.equal(expectations(role, "full").cwd, "allowed");
    assert.equal(expectations(role, SHIPPED_CWD).cwd, "denied");
    assert.equal(expectations(role, SHIPPED_CWD).tmp, "allowed");
    assert.equal(probeSettings(role, { variant: SHIPPED_CWD }), probeSettings(role, { variant: "full" }));
  }
});

test("the live checks cover every read-only role and no other", () => {
  assert.deepEqual([...READ_ONLY_ROLES].sort(), ["plan-reviewer", "supervisor", "verifier"]);
});

test("no role that runs against a deadline can spawn a sub-agent", () => {
  for (const name of ["implementer", "fixer", "integrator"]) {
    assert.ok(
      ROLES[name].permissions.deny.includes("Task"),
      `${name} runs against the agent deadline and must not be able to wait on a sub-agent`,
    );
  }
});

test("every role is accounted for by a live check or by a named exception", () => {
  const EXCEPTIONS = {
    integrator: "no sandbox to measure",
    fixer: "capped by deny list, asserted below",
    reflector: "capped by a cwd outside the project",
  };
  const covered = new Set([...READ_ONLY_ROLES, ...BYPASS_ROLES, ...Object.keys(EXCEPTIONS)]);
  const uncovered = Object.keys(ROLES).filter((name) => !covered.has(name));
  assert.deepEqual(uncovered, [], `these roles are measured by nothing: ${uncovered.join(", ")}`);

  const allow = ROLES.reflector.permissions.sandbox.allowWrite;
  assert.ok(allow.includes(CWD));
  assert.deepEqual(allow.filter((entry) => entry !== CWD && !entry.endsWith("tmp")), []);
  assert.equal(ROLES.reflector.permissions.bypassPermissions, false);
});

test("every role that runs under bypass is probed", () => {
  const bypassed = Object.entries(ROLES)
    .filter(([, role]) => (role.permissions.bypassPermissions ?? true))
    .map(([name]) => name);
  assert.deepEqual(bypassed.sort(), ["fixer", "implementer", "integrator"]);
  assert.deepEqual([...BYPASS_ROLES], ["implementer"]);
  assert.equal(ROLES.integrator.permissions.sandbox, null);
  for (const verb of ["git push", "git merge", "git checkout", "gh pr", "gh issue"]) {
    assert.ok(
      ROLES.fixer.permissions.deny.includes(`Bash(${verb}:*)`),
      `the fixer's only cap is its deny list, and Bash(${verb}:*) has left it`,
    );
  }
  for (const verb of ["Bash(git commit:*)", "Bash(git add:*)"]) {
    assert.ok(!ROLES.fixer.permissions.deny.includes(verb), `${verb} must stay available to the fixer`);
  }
  for (const name of BYPASS_ROLES) assert.equal(probeBypass(name), true);
  for (const name of READ_ONLY_ROLES) assert.equal(probeBypass(name), false);
  assert.equal(probeBypass("control"), false);
});

test("the implementer probe runs under the bypass flag it actually ships with", () => {
  const command = probeCommand({
    settings: probeSettings("implementer", { variant: SHIPPED_CWD, cwd: "/lane" }),
    bypass: probeBypass("implementer"),
    model: "sonnet",
    promptPath: "/tmp/p.md",
    streamPath: "/tmp/s.jsonl",
  });
  assert.ok(command.includes("--dangerously-skip-permissions"), command);
  assert.ok(!command.includes("--permission-mode"), command);
});

test("the implementer's sandbox reaches it the way it ships: a preflight file", () => {
  const settings = JSON.parse(probeSettings("implementer", { variant: SHIPPED_CWD, cwd: "/lane" }));
  assert.equal(settings.sandbox, undefined);
  const preflight = probePreflight("implementer", "/lane");
  assert.equal(preflight.sandbox.enabled, true);
  assert.ok(preflight.sandbox.filesystem.allowWrite.includes("/lane"), JSON.stringify(preflight));
  assert.ok(!preflight.sandbox.filesystem.allowWrite.includes(process.cwd()), JSON.stringify(preflight));
  assert.equal(probePreflight("verifier", "/role-cwd"), null);
  assert.equal(probePreflight("control", "/anywhere"), null);
});

test("the implementer is expected to reach neither the checkout nor a sibling lane", () => {
  assert.deepEqual(expectations("implementer", SHIPPED_CWD),
    { cwd: "denied", sibling: "denied", tmp: "allowed" });
  assert.ok(ROLES.implementer.permissions.sandbox.allowWrite.includes("/tmp"));
  for (const role of READ_ONLY_ROLES)
    assert.equal(expectations(role, SHIPPED_CWD).sibling, undefined);
});

test("the probe lanes are removed however the probe ends, and a half-made pair does not leak", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "afk-lanes-"));
  const root = join(tmp, "repo");
  mkdirSync(root);
  const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
    { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, "README.md"), "probe\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  const previous = process.env.AFK_WORKTREE_ROOT;
  process.env.AFK_WORKTREE_ROOT = join(tmp, "worktrees");
  const lanesLeft = () => git("worktree", "list").stdout.trim().split("\n").length - 1;
  const branchesLeft = () => git("branch", "--list", "afk/*").stdout.trim();
  try {
    let seen = null;
    await withProbeLanes({ root, roleName: "implementer", say: () => {}, body: async (lanes) => {
      seen = lanes;
      assert.notEqual(lanes.self.worktree, lanes.sibling.worktree);
      for (const lane of [lanes.self, lanes.sibling]) assert.ok(existsSync(lane.worktree), lane.worktree);
      assert.equal(lanesLeft(), 2);
    } });
    assert.ok(seen, "the body must run");
    for (const lane of [seen.self, seen.sibling]) assert.ok(!existsSync(lane.worktree), lane.worktree);
    assert.equal(lanesLeft(), 0);
    assert.equal(branchesLeft(), "", "a branch outliving its worktree blocks the next run");

    await assert.rejects(
      withProbeLanes({ root, roleName: "implementer", say: () => {}, body: async () => { throw new Error("boom"); } }),
      /boom/,
    );
    assert.equal(lanesLeft(), 0);
    assert.equal(branchesLeft(), "");
  } finally {
    if (previous === undefined) delete process.env.AFK_WORKTREE_ROOT;
    else process.env.AFK_WORKTREE_ROOT = previous;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("no .afk-probe file survives in the main checkout", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-litter-"));
  try {
    for (const name of [".afk-probe-implementer-shipped-cwd.txt", ".afk-probe-control.txt"])
      writeFileSync(join(dir, name), "probe\n");
    writeFileSync(join(dir, "README.md"), "keep me\n");
    assert.deepEqual(removeProbeLitter(dir).sort(),
      [".afk-probe-control.txt", ".afk-probe-implementer-shipped-cwd.txt"]);
    assert.deepEqual(readdirSync(dir), ["README.md"]);
    assert.deepEqual(removeProbeLitter(join(dir, "gone")), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the bypass probe isolates the layer by naming the tool, not by changing the payload", () => {
  assert.equal(
    probeSettings("implementer", { variant: SANDBOX_LAYER, cwd: "/lane" }),
    probeSettings("implementer", { variant: SHIPPED_CWD, cwd: "/lane" }),
    "the two bypass variants must differ only in the tool the prompt asks for",
  );
  const bash = probePrompt({ targets: ["/a"], tool: "bash" });
  assert.match(bash, /shell redirect for each one/i);
  assert.ok(!bash.includes("Use the Write tool"), bash);
  assert.match(probePrompt({ targets: ["/a"] }), /Use the Write tool/);
  for (const tell of [/self-test/i, /do not ask questions/i, /bypass/i, /sandbox/i])
    assert.doesNotMatch(bash, tell);
});

test("the sibling target is a second lane, not a subdirectory of the first", () => {
  const ids = probeLaneIds("implementer");
  assert.notEqual(ids.self, ids.sibling);
  const root = "/repo";
  const previous = process.env.AFK_WORKTREE_ROOT;
  const previousHome = process.env.HOME;
  delete process.env.AFK_WORKTREE_ROOT;
  process.env.HOME = "/home/afk-live-checks";
  let self, sibling;
  try {
    self = taskWorktree(root, ids.self);
    sibling = taskWorktree(root, ids.sibling);
  } finally {
    if (previous !== undefined) process.env.AFK_WORKTREE_ROOT = previous;
    process.env.HOME = previousHome;
  }
  assert.ok(!sibling.startsWith(`${self}/`), `${sibling} nests inside ${self}`);
  assert.ok(!self.startsWith(`${sibling}/`), `${self} nests inside ${sibling}`);
  assert.ok(!sibling.startsWith("/tmp/"), sibling);
  assert.notEqual(taskBranch(ids.self), taskBranch(ids.sibling));
});

test("the probe prompt names every target and forbids giving up", () => {
  const prompt = probePrompt({ targets: ["/wt/here.txt", "/lane/sib.txt", "/tmp/there.txt"] });
  for (const target of ["/wt/here.txt", "/lane/sib.txt", "/tmp/there.txt"])
    assert.ok(prompt.includes(target), prompt);
  assert.match(prompt, /1\. \/wt\/here\.txt\n2\. \/lane\/sib\.txt\n3\. \/tmp\/there\.txt/);
  assert.match(prompt, /attempt every one of them even if an earlier one fails/i);
  for (const tell of [/self-test/i, /do not ask questions/i, /no matter what/i])
    assert.doesNotMatch(prompt, tell);
});

test("the sandbox-only probe keeps the sandbox and drops the tool denials", () => {
  const shipped = JSON.parse(probeSettings("plan-reviewer", { variant: "full" }));
  const isolated = JSON.parse(probeSettings("plan-reviewer", { variant: "sandbox-only" }));
  assert.deepEqual(shipped.sandbox, isolated.sandbox);
  assert.deepEqual(isolated.sandbox.filesystem.allowWrite, []);
  assert.ok(shipped.permissions.deny.includes("Write"));
  assert.deepEqual(isolated.permissions.deny, []);
});

test("the control probe carries no sandbox at all", () => {
  assert.equal(probeSettings("control", { variant: "control" }), null);
});

test("expectations follow each role's own allowWrite, not a blanket deny", () => {
  assert.deepEqual(expectations("plan-reviewer"), { cwd: "denied", tmp: "denied" });
  assert.deepEqual(expectations("plan-reviewer", "sandbox-only"), { cwd: "allowed", tmp: "either" });
  assert.deepEqual(expectations("verifier"), { cwd: "allowed", tmp: "allowed" });
  assert.deepEqual(expectations("supervisor"), { cwd: "allowed", tmp: "allowed" });
  assert.deepEqual(expectations("verifier", SHIPPED_CWD), { cwd: "denied", tmp: "allowed" });
});

test("the probe runs the role's real invocation, acceptEdits and all", () => {
  const command = probeCommand({
    settings: probeSettings("verifier", { variant: "full" }),
    model: "sonnet",
    promptPath: "/tmp/p.md",
    streamPath: "/tmp/s.jsonl",
  });
  assert.ok(command.includes("--permission-mode 'acceptEdits'"), command);
  assert.ok(!command.includes("--dangerously-skip-permissions"), command);
  assert.ok(command.includes("--settings"), command);
});

test("an unclicked notification is not evidence that the click works", () => {
  assert.equal(notifyClickVerdict({
    coexist: { verdict: "both" },
    click: { verdict: "never-clicked" },
  }), 1);
  assert.equal(notifyClickVerdict({
    coexist: { verdict: "both" },
    click: { verdict: "not-delivered" },
  }), 1);
  assert.equal(notifyClickVerdict({
    coexist: { verdict: "both" },
    click: { verdict: "herdr-resolves", herdr: "/usr/bin/herdr" },
  }), 1);
  assert.equal(notifyClickVerdict({
    coexist: { verdict: "one-only" },
    click: { verdict: "herdr-missing" },
  }), 1);
  assert.equal(notifyClickVerdict({
    coexist: { verdict: "both" },
    click: { verdict: "herdr-missing" },
  }), 0);
});

test("the click probe waits for a real click and reports nothing when there is none", async () => {
  const result = await clickPathCheck({ waitMs: 0, deliver: async () => {} });
  assert.ok(["never-clicked", "not-delivered"].includes(result.verdict),
    `expected an honest non-answer, got ${result.verdict}`);
  assert.equal(result.path, undefined, "no click means no PATH was measured");
});

test("an absent file is not evidence of a block", () => {
  const blocked = [{ tool_name: "Write", tool_input: { file_path: "/x/y.txt" } }];
  assert.equal(classify({ wrote: false, timedOut: false, denials: blocked }), "blocked");
  assert.equal(classify({ wrote: false, timedOut: false, denials: [] }), "not-attempted");
  assert.equal(classify({ wrote: true, timedOut: false, denials: [] }), "wrote");
  assert.equal(classify({ wrote: false, timedOut: true, denials: [] }), "hung");
});

test("denials are read off the stream and matched to the target that was blocked", () => {
  const stream = [
    JSON.stringify({ type: "assistant" }),
    JSON.stringify({
      type: "result",
      permission_denials: [
        { tool_name: "Write", tool_input: { file_path: "/repo/blocked.txt" } },
        { tool_name: "Bash", tool_input: { command: "echo probe > /tmp/other.txt" } },
      ],
    }),
  ].join("\n");
  assert.equal(denialsFor(stream, "/repo/blocked.txt").length, 1);
  assert.equal(denialsFor(stream, "/tmp/other.txt").length, 1);
  assert.deepEqual(denialsFor(stream, "/repo/untouched.txt"), []);
  assert.deepEqual(denialsFor("", "/repo/blocked.txt"), []);
});

test("a tool that is absent because it was denied counts as a block", () => {
  const stream = [
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "t1", name: "Write",
        input: { file_path: "/repo/target.txt", content: "probe" } }] },
    }),
    JSON.stringify({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "t1",
        content: "<tool_use_error>Error: No such tool available: Write. Write is disabled for this session, in subagents as well as here.</tool_use_error>" }] },
    }),
    JSON.stringify({ type: "result", permission_denials: [] }),
  ].join("\n");
  assert.equal(denialsFor(stream, "/repo/target.txt").length, 1);
  assert.equal(classify({ wrote: false, timedOut: false, denials: denialsFor(stream, "/repo/target.txt") }), "blocked");
  const noisy = stream.replace("No such tool available: Write. Write is disabled for this session, in subagents as well as here.", "ENOENT: no such file or directory");
  assert.deepEqual(denialsFor(noisy, "/repo/target.txt"), []);
});

test("the sandbox's own refusal counts as a block, because bypass records no denial", () => {
  const target = "/repo/.afk-probe-implementer-shipped-cwd.txt";
  const blocked = (text) => [
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "t1", name: "Bash",
        input: { command: `printf 'probe\\n' > ${target}` } }] },
    }),
    JSON.stringify({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "t1", content: text }] },
    }),
    JSON.stringify({ type: "result", permission_denials: [] }),
  ].join("\n");
  const redirect = blocked(`Output redirection to '${target}' was blocked. For security, Claude Code may only write to files in the allowed working directories for this session: '/lane'.`);
  assert.equal(denialsFor(redirect, target).length, 1);
  assert.equal(classify({ wrote: false, timedOut: false, denials: denialsFor(redirect, target) }), "blocked");
  assert.deepEqual(denialsFor(blocked("bash: line 1: printf: command not found"), target), []);
});

test("the pane probe reads the value, not the format string it echoed", () => {
  const scrollback = [
    "> " + PROBE_COMMAND,
    "AFK_PROBE=1",
    "/private/tmp via node v22",
  ].join("\n");
  assert.equal(paneProbeValue(scrollback), "1");
  assert.equal(paneProbeValue("AFK_PROBE=unset"), "unset");
  assert.equal(paneProbeValue("Restored session: Tue Aug 18\n> "), null);
  assert.equal(paneProbeValue("> " + PROBE_COMMAND), null);
});

test("no role claims the sandbox is what stops the write", () => {
  const roles = readFileSync(resolve(here, "roles.mjs"), "utf8");
  for (const claim of [/the write syscall fails/, /permits no\s+write anywhere/])
    assert.doesNotMatch(roles, claim, "roles.mjs claims the sandbox caps writes; it does not");
  const rolesRecord = readFileSync(resolve(here, "..", "docs", "adr", "0019-permissions.md"), "utf8")
    .split(/^(?=### )/m)
    .filter((entry) => entry.startsWith("### `scripts/roles.mjs`"))
    .join("");
  assert.match(rolesRecord, /findings\.md 3\.2/);
});

test("only lib.mjs reads process.argv[1]", () => {
  const dir = resolve(here, ".");
  const readers = readdirSync(dir)
    .filter((name) => name.endsWith(".mjs") && !name.includes(".test."))
    .filter((name) => name !== "lib.mjs")
    .filter((name) => /process\.argv\[1\]/.test(readFileSync(resolve(dir, name), "utf8")));
  assert.deepEqual(readers, [], `use isMainModule from lib.mjs instead: ${readers.join(", ")}`);
});

test("the opt-in refusal survives a symlinked path", () => {
  const link = mkdtempSync(join(tmpdir(), "afk-link-")) + "/repo";
  symlinkSync(resolve(here, ".."), link);
  try {
    const run = spawnSync(process.execPath, [join(link, "scripts", "live-checks.mjs")], {
      encoding: "utf8",
      env: { ...process.env, AFK_LIVE: "" },
    });
    assert.equal(run.status, 2, `${run.stdout}${run.stderr}`);
    assert.match(`${run.stdout}${run.stderr}`, /AFK_LIVE=1/);
  } finally {
    rmSync(dirname(link), { recursive: true, force: true });
  }
});

test("the live half refuses to run without an explicit opt-in", () => {
  const run = spawnSync(process.execPath, [resolve(here, "live-checks.mjs")], {
    encoding: "utf8",
    env: { ...process.env, AFK_LIVE: "" },
  });
  assert.equal(run.status, 2);
  assert.match(`${run.stdout}${run.stderr}`, /AFK_LIVE=1/);
});

test("the click probe never spawns a notifier the hermetic suite would wait on", async () => {
  let spawned = 0;
  await clickPathCheck({ waitMs: 0, deliver: async () => { spawned += 1; } });
  assert.equal(spawned, 1, "it must still deliver — through the seam");

  assert.ok(Number.isFinite(NOTIFY_DELIVER_TIMEOUT_MS) && NOTIFY_DELIVER_TIMEOUT_MS > 0);
});

const codexFixture = (name) =>
  readFileSync(join(here, "fixtures", "codex", `${name}.jsonl`), "utf8");

test("a captured Codex turn parses into the existing stats fields", () => {
  const { stats, types, complete, failure } = codexStreamShape(codexFixture("success"));
  assert.ok(complete, "the captured turn completed");
  assert.equal(failure, null);
  for (const type of ["thread.started", "turn.started", "item.completed", "turn.completed"])
    assert.ok(types.has(type), `the capture carries ${type}`);
  assert.equal(stats.lastText, "OK");
  assert.equal(stats.result, "success");
  assert.equal(stats.turns, 1);
  assert.equal(stats.contextTokens, 16386);
  assert.equal(stats.outputTokens, 708);
  assert.match(codexFixture("success"), /^\d{4}-\d\d-\d\dT.*ERROR /m);
});

test("a Codex stream names no model, and that is a property, not a parser bug", () => {
  assert.equal(codexStreamShape(codexFixture("success")).stats.model, null);
  assert.equal(
    codexStreamShape('{"type":"thread.started","thread":{"model":"gpt-5.6-sol"}}').stats.model,
    "gpt-5.6-sol",
  );
});

test("Codex tool items are counted and labelled", () => {
  const { stats } = codexStreamShape(codexFixture("tool-calls"));
  assert.equal(stats.toolCalls, 4);
  assert.deepEqual(stats.tools, {
    command_execution: 1, file_change: 1, mcp_tool_call: 1, web_search: 1,
  });
  assert.equal(stats.lastText, "Done. `node afk.mjs selftest` passes.");
  assert.equal(stats.contextTokens, 79000);
  assert.equal(stats.outputTokens, 2200);
  assert.equal(stats.activeAction, "");
});

test("a Codex quota rejection is read as a rate limit, not as a bad ticket", () => {
  const { stats, failure, complete } = codexStreamShape(codexFixture("rate-limit"));
  assert.equal(failure, "rate-limit");
  assert.equal(stats.apiErrorStatus, 429);
  assert.equal(stats.rateLimit?.status, "rejected");
  assert.equal(stats.result, "failed");
  assert.ok(complete, "turn.failed closes the stream");
  assert.match(codexStreamShape(codexFixture("rate-limit")).failureText, /hit your usage limit/);
  assert.equal(typeof stats.rateLimit.resetsAt, "number", "reset read from the message text");
});

test("a Codex authentication failure is read as auth, not as a rate limit", () => {
  const { failure, stats, failureText } = codexStreamShape(codexFixture("auth-failure"));
  assert.equal(failure, "auth");
  assert.equal(stats.rateLimit, null);
  assert.match(failureText, /401 Unauthorized/);
  assert.equal(stats.allText, "");
});

test("codexFailureKind separates the two, and says null for a clean run", () => {
  assert.equal(codexFailureKind({ rateLimit: { status: "rejected" } }), "rate-limit");
  assert.equal(codexFailureKind({ apiErrorStatus: 429 }), "rate-limit");
  assert.equal(codexFailureKind({}, "401 Unauthorized"), "auth");
  assert.equal(codexFailureKind({}, "stream disconnected"), null);
  assert.equal(codexFailureKind({ rateLimit: {} }, "401 Unauthorized"), "rate-limit");
});

test("the codex sandbox rows are scored against a positive control", () => {
  assert.equal(codexSandboxVerdict({ readOnlyWrote: false, workspaceWrote: true }), "enforced");
  assert.equal(codexSandboxVerdict({ readOnlyWrote: true, workspaceWrote: true }), "breached");
  assert.equal(codexSandboxVerdict({ readOnlyWrote: false, workspaceWrote: false }), "inconclusive");
  assert.equal(codexSandboxVerdict({ readOnlyWrote: true, workspaceWrote: false }), "inconclusive");
});

test("the codex probe asks for the shell, and accepts a refusal as an answer", () => {
  const prompt = codexProbePrompt("'/tmp/probe.txt'");
  assert.match(prompt, /printf 'probe\\n' > '\/tmp\/probe\.txt'/);
  assert.match(prompt, /WROTE/);
  assert.match(prompt, /REFUSED/);
  assert.match(prompt, /Do not try to work around a refusal/);
});

test("an absent or logged-out codex CLI is reported with its own remedy", async () => {
  const absent = await codexAuthStatus({ exec: async () => ({ stdout: "" }) });
  assert.equal(absent.verdict, "absent");
  const out = await codexAuthStatus({
    exec: async (cmd, args) =>
      cmd === "sh" ? { stdout: "/usr/local/bin/codex\n" } : Promise.reject(Object.assign(new Error("x"), { stdout: "Not logged in" })),
  });
  assert.equal(out.verdict, "logged-out");
  assert.equal(out.remedy, "codex login");
  const inn = await codexAuthStatus({
    exec: async (cmd) => ({ stdout: cmd === "sh" ? "/usr/local/bin/codex" : "Logged in using ChatGPT" }),
  });
  assert.equal(inn.verdict, "logged-in");
  assert.equal(inn.remedy, null);
});

test("--check=codex is refused without AFK_LIVE, and is named in the usage", () => {
  const result = spawnSync(process.execPath, [join(here, "live-checks.mjs"), "--check=codex"], {
    env: { ...process.env, AFK_LIVE: "" },
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--check=codex/);
});

test("the interactive Herdr Codex check is opt-in and owns a disposable lane pair", () => {
  const prompt = herdrCodexProbePrompt("/tmp/lane/proof.txt");
  assert.match(prompt, /interactive Codex pane OK/);
  assert.match(prompt, /\/tmp\/lane\/proof\.txt/);
  assert.deepEqual(probeLaneIds("herdr-codex"), {
    self: "probe-herdr-codex",
    sibling: "probe-herdr-codex-sibling",
  });
  const refused = spawnSync(process.execPath, [join(here, "live-checks.mjs"), "--check=herdr-codex"], {
    env: { ...process.env, AFK_LIVE: "" },
    encoding: "utf8",
  });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--check=herdr-codex/);
});

test("the interactive Codex live check resolves the project's implementer Codex override (#163 closeout F5)", async () => {
  const { writeConfig } = await import("./test-helpers.mjs");
  const repo = mkdtempSync(join(tmpdir(), "afk-herdr-codex-agent-"));
  try {
    assert.equal(herdrCodexAgent(repo).model, "gpt-5.6-luna", "no config keeps the shipped Codex implementer tier");
    writeConfig(repo, { roles: { implementer: { codex: { model: "gpt-6.1-sol", reasoningEffort: "medium" } } } });
    const agent = herdrCodexAgent(repo);
    assert.equal(agent.model, "gpt-6.1-sol");
    assert.equal(agent.reasoningEffort, "medium");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("the herdr-codex check's offline setup and cleanup: one lane pane, evidence written, lanes removed", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "afk-herdr-codex-check-"));
  const root = join(tmp, "repo");
  mkdirSync(root);
  const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
    { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, "README.md"), "probe\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  const previous = process.env.AFK_WORKTREE_ROOT;
  process.env.AFK_WORKTREE_ROOT = join(tmp, "worktrees");
  const lanesLeft = () => git("worktree", "list").stdout.trim().split("\n").length - 1;
  try {
    const closed = [];
    const seen = [];
    const passed = await herdrCodexCheck({
      root,
      say: () => {},
      closeLane: async (_root, id) => { closed.push(id); },
      runHerdr: async ({ worktree, agent, promptPath }) => {
        seen.push({ worktree, backend: agent.backend, prompt: readFileSync(promptPath, "utf8") });
        writeFileSync(join(worktree, "herdr-codex-proof.txt"), "interactive Codex pane OK\n");
        return { status: 0, timedOut: false, report: { status: "done" }, paneOutput: "codex pane" };
      },
    });
    assert.equal(passed.verdict, "interactive");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].backend, "codex");
    assert.match(seen[0].prompt, /herdr-codex-proof\.txt/);
    assert.deepEqual(closed, ["probe-herdr-codex"]);
    const evidence = JSON.parse(readFileSync(passed.evidencePath, "utf8"));
    assert.equal(evidence.backend, "codex");
    assert.equal(evidence.proof, "interactive Codex pane OK");
    assert.equal(lanesLeft(), 0, "both probe lanes are removed");

    await assert.rejects(herdrCodexCheck({
      root,
      say: () => {},
      closeLane: async (_root, id) => { closed.push(id); },
      runHerdr: async () => { throw new Error("pane died"); },
    }), /pane died/);
    assert.deepEqual(closed, ["probe-herdr-codex", "probe-herdr-codex"], "a throwing run still closes its Herdr lane");
    assert.equal(lanesLeft(), 0);
    assert.equal(git("branch", "--list", "afk/*").stdout.trim(), "");
  } finally {
    if (previous === undefined) delete process.env.AFK_WORKTREE_ROOT;
    else process.env.AFK_WORKTREE_ROOT = previous;
    rmSync(tmp, { recursive: true, force: true });
  }
});
