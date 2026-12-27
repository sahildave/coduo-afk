import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAuto } from "./auto.mjs";
import { freePort } from "./free-port.mjs";
import { ledgerPath, readLedger } from "./ledger.mjs";
import * as supervisor from "./supervisor.mjs";
import { readConfig, writeConfig } from "./test-helpers.mjs";

const PORT = String(await freePort());
const FAILED_BUILD = { outcome: "failed", verification: { agentExitCode: 1, durationMs: 400_000, producedFiles: [], checks: [], tokens: { input: 1, output: 1 } } };
const MALFORMED_ARGS = { finding: "keymap imports @tauri-apps directly", task: "14" };
const CORRECT_ARGS = { type: "gotcha", source: "14", text: "keymap must not import @tauri-apps", appliesTo: ["15"] };
const ledgerAction = (args) => ({ command: "ledger", args, why: "so 15 does not repeat it" });
const verdictWith = (...actions) => ({
  classification: "unclear",
  confidence: "medium",
  recommendation: "retry-clean",
  reasoning: "`@/lib/keymap` carries a direct @tauri-apps import",
  answer: "Task 14's own change is the cause, not the environment.",
  actions,
});

const answering = (...answers) => {
  const sessions = [];
  const runAgent = async ({ promptPath, streamPath, agent }) => {
    const answer = answers[sessions.length];
    sessions.push({ prompt: readFileSync(promptPath, "utf8"), timeoutMs: agent.timeoutMs });
    assert.ok(answer, "the supervisor started a session the test did not expect");
    if (answer instanceof Error) throw answer;
    writeFileSync(streamPath, `${JSON.stringify({ type: "result", subtype: "success", result: `\`\`\`json\n${JSON.stringify(answer)}\n\`\`\`` })}\n`);
    return { status: 0, timedOut: false };
  };
  return { sessions, runAgent };
};

const makeRepo = (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-supervisor-ledger-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  mkdirSync(repo);
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "claude"), 0o755);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(repo, { maxParallel: 2, defaultChecks: ["true"], baselineChecks: [], agent: { maxBuilderRetries: 0 } });
  git("add", ".");
  git("commit", "-qm", "base");
  return { dir, repo, bin, git };
};

const runLane = async ({ dir, repo, bin }, { runAgent, epic = { id: "203", title: "Keymap" }, tasks = ["14"], builder = async () => FAILED_BUILD, ...rest }) => {
  const overrides = { PATH: `${bin}:${process.env.PATH}`, PORT, AFK_BACKEND: "claude", AFK_WORKTREE_ROOT: join(dir, "worktrees") };
  const previous = Object.fromEntries(Object.keys(overrides).map((name) => [name, process.env[name]]));
  Object.assign(process.env, overrides);
  const comments = [];
  try {
    await runAuto({
      root: repo,
      config: readConfig(repo),
      dag: { ...(epic ? { epic } : {}), branch: "main", tasks: tasks.map((id) => ({ id, title: `task ${id}`, dependsOn: [], checks: ["true"], allowedPaths: [`${id}.txt`] })) },
      interactive: false,
      notify: () => {},
      builder,
      verify: async () => ({ version: 1, status: "ok", summary: "", criteria: [], findings: [], mustFix: [], problems: [], artifacts: {} }),
      commentOnEpic: () => ({ status: 0 }),
      commentOnIssue: ({ number, path }) => {
        comments.push({ number, body: readFileSync(path, "utf8") });
        return { status: 0 };
      },
      supervisor: {
        ...supervisor,
        onLaneFailed: (context) => supervisor.onLaneFailed({ ...context, runAgent }),
        onEpicEnded: async () => null,
      },
      ...rest,
    });
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
  return { comments, log: readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8") };
};

test("a malformed ledger action is corrected on the one re-prompt and its entry is recorded and committed", { timeout: 60_000 }, async (t) => {
  const fx = makeRepo(t);
  const { sessions, runAgent } = answering(verdictWith(ledgerAction(MALFORMED_ARGS)), verdictWith(ledgerAction(CORRECT_ARGS)));
  const { comments, log } = await runLane(fx, { runAgent });

  const [entry, ...others] = readLedger(fx.repo).entries;
  assert.ok(entry, `no ledger entry was recorded:\n${log}`);
  assert.deepEqual(others, []);
  assert.deepEqual([entry.type, entry.source, entry.applies_to, entry.text], ["gotcha", "14", ["15"], CORRECT_ARGS.text]);
  assert.match(fx.git("show", "HEAD:.afk/epic-ledger.yaml"), /keymap must not import/);
  assert.equal(sessions.length, 2);
  assert.match(sessions[1].prompt, /`ledger` was proposed without the arguments it needs/);
  assert.match(sessions[1].prompt, /"type".*"source".*"text"/);
  assert.ok(sessions[1].prompt.includes(JSON.stringify(MALFORMED_ARGS)), "the re-prompt shows what was proposed");
  assert.deepEqual(comments, []);
  assert.match(log, /supervisor says: Task 14's own change is the cause/);
});

test("a second malformed attempt is logged with its arguments and the answer goes on the task's issue", { timeout: 60_000 }, async (t) => {
  const fx = makeRepo(t);
  const second = { type: "gotcha", note: "still no source" };
  const { sessions, runAgent } = answering(verdictWith(ledgerAction(MALFORMED_ARGS)), verdictWith(ledgerAction(second)));
  const { comments, log } = await runLane(fx, { runAgent });

  assert.equal(sessions.length, 2, "one re-prompt, never two");
  assert.ok(log.split("\n").some((line) => /WARN supervisor asked for `ledger` — refused/.test(line) && line.includes(JSON.stringify(second))), log);
  assert.deepEqual(comments.map(({ number }) => number), ["14"]);
  const [{ body }] = comments;
  assert.match(body, /Task 14's own change is the cause/);
  assert.match(body, /`unclear`.*recommends `retry-clean`/);
  assert.ok(body.includes(JSON.stringify(second)));
  assert.doesNotMatch(body.replace(/^ {4}.*$/gm, ""), /@[\w-]/, "prose must not ping a GitHub account");
  assert.equal(existsSync(ledgerPath(fx.repo)), false);
});

test("a run with no epic posts nothing: its task ids are not issue numbers", { timeout: 60_000 }, async (t) => {
  const { runAgent } = answering(verdictWith(ledgerAction({})), verdictWith(ledgerAction({})));
  const { comments, log } = await runLane(makeRepo(t), { runAgent, epic: null });
  assert.deepEqual(comments, []);
  assert.match(log, /answer has no issue to go on/);
});

test("a comment GitHub refuses costs one log line", { timeout: 60_000 }, async (t) => {
  const { runAgent } = answering(verdictWith(ledgerAction({})), verdictWith(ledgerAction({})));
  const { log } = await runLane(makeRepo(t), { runAgent, commentOnIssue: () => ({ status: 1, stderr: "HTTP 403" }) });
  assert.match(log, /WARN could not post the supervisor's answer on issue #14 — HTTP 403/);
});

test("a ledger file that cannot be written sends the answer to the issue instead", { timeout: 60_000 }, async (t) => {
  const fx = makeRepo(t);
  mkdirSync(join(fx.repo, ".afk"));
  writeFileSync(ledgerPath(fx.repo), "not a ledger\n");
  const { runAgent } = answering(verdictWith(ledgerAction(CORRECT_ARGS)));
  const { comments, log } = await runLane(fx, { runAgent });
  assert.match(log, /WARN could not record the supervisor's ledger entry/);
  assert.deepEqual(comments.map(({ number }) => number), ["14"]);
  assert.equal(readFileSync(ledgerPath(fx.repo), "utf8"), "not a ledger\n");
});

test("the ledger is not touched while an integration has the checkout", { timeout: 60_000 }, async (t) => {
  const fx = makeRepo(t);
  let judged;
  const supervisorAnswered = new Promise((done) => { judged = done; });
  let integrationStarted;
  const integrating = new Promise((done) => { integrationStarted = done; });
  const scripted = answering(verdictWith(ledgerAction(CORRECT_ARGS)));
  let seenDuringIntegration = null;
  await runLane(fx, {
    tasks: ["14", "15"],
    runAgent: async (session) => {
      const result = await scripted.runAgent(session);
      judged();
      return result;
    },
    builder: async ({ task, worktree }) => {
      if (task.id === "14") {
        await integrating;
        return FAILED_BUILD;
      }
      writeFileSync(join(worktree, "15.txt"), "x\n");
      execFileSync("git", ["add", "-A"], { cwd: worktree });
      execFileSync("git", ["commit", "-qm", "15"], { cwd: worktree });
      return { outcome: "ready_to_integrate", commitSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: worktree, encoding: "utf8" }).trim(), verification: { checks: [] } };
    },
    integrate: async ({ root, branch, onPid }) => {
      const integrationBase = fx.git("rev-parse", "HEAD").trim();
      onPid(null, integrationBase);
      integrationStarted();
      await supervisorAnswered;
      await new Promise((done) => setTimeout(done, 300));
      seenDuringIntegration = existsSync(ledgerPath(root));
      fx.git("merge", "-q", "--no-ff", "--no-edit", branch);
      return { outcome: "passed", integrationBase, head: fx.git("rev-parse", "HEAD").trim(), verification: { checks: [] } };
    },
  });
  assert.equal(seenDuringIntegration, false, "a dirty ledger fails the integration's clean-tree check");
  assert.equal(readLedger(fx.repo).entries.length, 1, "and it is written once the checkout is free");
});

const judge = async (t, ...answers) => {
  const root = mkdtempSync(join(tmpdir(), "afk-supervisor-reissue-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripted = answering(...answers);
  const decision = await supervisor.onLaneFailed({ root, config: {}, taskId: "14", verification: FAILED_BUILD.verification, runAgent: scripted.runAgent });
  return { root, decision, sessions: scripted.sessions, ...supervisor.supervisorCommands(decision) };
};

test("the re-prompt keeps the first verdict and its good actions, and takes only the corrected ones", async (t) => {
  const status = { command: "status", args: {} };
  const { decision, commands, refused, sessions, root } = await judge(t,
    verdictWith(status, ledgerAction({})),
    { ...verdictWith(ledgerAction(CORRECT_ARGS), { command: "reset", args: { taskIds: ["99"] } }), classification: "infra", recommendation: "halt", wake: true });
  assert.deepEqual(commands.map(({ argv }) => argv[0]), ["status", "ledger"]);
  assert.deepEqual(refused, []);
  assert.deepEqual([decision.classification, decision.recommendation, decision.wake], ["unclear", "retry-clean", false]);
  assert.equal(supervisor.readBudget(root).calls, 2, "both sessions count against the run's budget");
  assert.ok(sessions[1].timeoutMs <= supervisor.SUPERVISOR_RETRY_TIMEOUT_MS);
  assert.ok(existsSync(decision.artifacts.retryPrompt));
});

test("a re-prompt that dies or drops the action leaves the first refusal and its arguments", async (t) => {
  for (const second of [new Error("claude is gone"), verdictWith()]) {
    const { decision, refused } = await judge(t, verdictWith(ledgerAction(MALFORMED_ARGS)), second);
    assert.equal(decision.status, "ok");
    assert.equal(decision.answer, verdictWith().answer);
    assert.deepEqual(refused.map(({ command, args }) => [command, args]), [["ledger", MALFORMED_ARGS]]);
  }
});

test("arguments written outside `args` are reported as they were proposed", async (t) => {
  const misplaced = { command: "ledger", type: "gotcha", text: "written beside args" };
  const { refused } = await judge(t, verdictWith(misplaced), verdictWith(misplaced));
  assert.deepEqual(refused[0].args, { type: "gotcha", text: "written beside args" });
});

test("only a refusal the supervisor can correct costs a second session", async (t) => {
  for (const action of [
    { command: "pass", args: { taskId: "14" } },
    { command: "run", args: { taskId: "14" } },
    { command: "run", args: {} },
    { command: "reset", args: {} },
    ledgerAction(CORRECT_ARGS),
  ]) {
    const { sessions } = await judge(t, verdictWith(action));
    assert.equal(sessions.length, 1, action.command);
  }
});

test("the last session of the run's budget is not followed by a re-prompt", async (t) => {
  const previous = process.env.AFK_SUPERVISOR_MAX_CALLS;
  process.env.AFK_SUPERVISOR_MAX_CALLS = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.AFK_SUPERVISOR_MAX_CALLS;
    else process.env.AFK_SUPERVISOR_MAX_CALLS = previous;
  });
  const { sessions, refused } = await judge(t, verdictWith(ledgerAction({})));
  assert.equal(sessions.length, 1);
  assert.equal(refused.length, 1);
});

test("a ledger action the ledger itself would reject is refused before it is queued", () => {
  for (const args of [{ ...CORRECT_ARGS, type: "API shape" }, { ...CORRECT_ARGS, text: "  " }, { ...CORRECT_ARGS, text: "a\u0001b" }, { ...CORRECT_ARGS, source: "-x" }]) {
    const { commands, refused } = supervisor.supervisorCommands({ actions: [ledgerAction(args)] });
    assert.deepEqual(commands, [], JSON.stringify(args));
    assert.equal(refused[0].malformed, true);
  }
});

test("the issue comment clips the proposed arguments, so a long one cannot push it past GitHub's limit", () => {
  const body = supervisor.renderUnrecordedVerdict(
    { event: "lane_blocked", classification: "ticket", confidence: "high", recommendation: "leave" },
    [{ command: "ledger", why: "no type", args: { text: "x".repeat(100_000) } }],
  );
  assert.ok(body.length < 5_000, `comment is ${body.length} chars`);
});
