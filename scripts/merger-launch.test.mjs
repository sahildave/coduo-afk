import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import { runAuto } from "./auto.mjs";
import { freePort } from "./free-port.mjs";
import { runIntegration } from "./integrate.mjs";
import { readConfig, writeConfig } from "./test-helpers.mjs";
import { attachLaneVerification } from "./worktree.mjs";

process.setMaxListeners(60);
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "afk-launch-claude-"));

const NO_WAIT = [0, 0];
const TASK = { id: "500", title: "Lane", dependsOn: [], body: "" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
const commitFile = (cwd, name) => {
  writeFileSync(join(cwd, name), `${name}\n`);
  git(cwd, "add", name);
  git(cwd, "commit", "-qm", name);
};

const MERGES = 'git merge -q --no-ff --no-edit "$(git for-each-ref --format="%(refname:short)" "refs/heads/*/task-500" "refs/heads/task-500" | head -1)" && echo "{}"';

const fixture = (t, { merger = "exit 1", herdr = null, runtime = "direct" } = {}) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-launch-")));
  const repo = join(base, "repo");
  const bin = join(base, "bin");
  const launches = join(base, "launches");
  mkdirSync(repo);
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), `#!/bin/bash\n[ "$RUNNER_TASK_ID" = 500 ] || exit 0\necho x >> '${launches}'\nN=$(wc -l < '${launches}')\n${merger}\n`);
  chmodSync(join(bin, "claude"), 0o755);
  if (herdr) {
    writeFileSync(join(bin, "herdr"), herdr(base, repo));
    chmodSync(join(bin, "herdr"), 0o755);
  }
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t.t");
  git(repo, "config", "user.name", "t");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(repo, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [], agent: { runtime, timeoutMs: 30_000 } });
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  const saved = { PATH: process.env.PATH, AFK_WORKTREE_ROOT: process.env.AFK_WORKTREE_ROOT };
  process.env.PATH = `${bin}:${saved.PATH}`;
  process.env.AFK_WORKTREE_ROOT = join(base, "lanes");
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(base, { recursive: true, force: true });
  });
  return { base, repo, launched: () => (existsSync(launches) ? readFileSync(launches, "utf8").trim().split("\n").length : 0) };
};

const integrateOnce = async (repo, runtime = "direct", delays = NO_WAIT) => {
  git(repo, "checkout", "-q", "-b", "afk/task-500");
  commitFile(repo, "lane.txt");
  git(repo, "checkout", "-q", "main");
  commitFile(repo, "other.txt");
  const before = git(repo, "rev-parse", "HEAD").trim();
  const said = [];
  const config = readConfig(repo);
  const result = await runIntegration({
    root: repo,
    config: { ...config, agent: { ...config.agent, runtime, timeoutMs: 30_000 } },
    say: (line) => said.push(line),
    task: { ...TASK, checks: ["true"] },
    branch: "afk/task-500",
    baseSha: before,
    attempt: 1,
    launchRetryDelaysMs: delays,
  });
  const runDir = join(repo, ".afk", "runs", "500", "integration-1");
  return {
    result, said, before,
    record: JSON.parse(readFileSync(join(runDir, "verification.json"), "utf8")),
    output: readFileSync(join(runDir, "agent-output.log"), "utf8"),
  };
};

test("a merger that exits 1 with no output is a launch failure, launched again a bounded number of times", async (t) => {
  const { repo, launched } = fixture(t);
  const { result, said, before, record, output } = await integrateOnce(repo);
  assert.equal(result.outcome, "launch_failed");
  assert.equal(result.failureReason, "merger never started: exited 1 with no output");
  assert.equal(launched(), 3, "one launch and two retries");
  assert.equal(record.launchFailed, true);
  assert.equal(record.mergerExitCode, 1);
  assert.deepEqual(record.launchFailures.map(({ exitCode, stderr }) => [exitCode, stderr]), [[1, ""], [1, ""], [1, ""]]);
  assert.equal(said.filter((line) => /merger never started: exited 1 with no output/.test(line)).length, 2);
  assert.match(output, /merger never started/, "the output log is no longer a 0-byte file");
  assert.equal(git(repo, "rev-parse", "HEAD").trim(), before);
});

test("the direct runtime keeps the stderr of a merger that never started", async (t) => {
  const { repo } = fixture(t, { merger: "echo 'warming up' >&2; echo 'claude: cannot open config' >&2; exit 7" });
  const { result, record, output } = await integrateOnce(repo);
  assert.equal(result.failureReason, "merger never started: exited 7: claude: cannot open config");
  assert.equal(record.launchFailures[0].exitCode, 7);
  assert.equal(record.launchFailures[0].stderr, "warming up\nclaude: cannot open config\n");
  assert.match(output, /warming up/);
});

test("a merger that starts on the second launch merges, and the record keeps the first launch", async (t) => {
  const { repo, launched } = fixture(t, { merger: `[ "$N" -eq 1 ] && exit 1\n${MERGES}` });
  const { result, record } = await integrateOnce(repo);
  assert.equal(result.outcome, "passed", result.failureReason);
  assert.equal(launched(), 2);
  assert.equal(record.launchFailed, undefined);
  assert.deepEqual(record.launchFailures.map(({ exitCode }) => exitCode), [1]);
});

test("a merger that wrote a stream and then failed is a failed integration, launched once", async (t) => {
  const { repo, launched } = fixture(t, { merger: 'echo \'{"type":"system","subtype":"init"}\'; exit 1' });
  const { result, record } = await integrateOnce(repo);
  assert.equal(result.outcome, "integration_failed");
  assert.equal(result.failureReason, "merger exited 1");
  assert.equal(launched(), 1);
  assert.equal(record.launchFailures, undefined);
});

test("a usage limit printed only on stderr is still a rate limit, not a launch failure", async (t) => {
  const { repo, launched } = fixture(t, { merger: "echo 'usage limit reached' >&2; exit 1" });
  const { result } = await integrateOnce(repo);
  assert.equal(result.outcome, "rate_limited");
  assert.equal(launched(), 1);
});

const fakeHerdr = (mode) => (base, repo) => `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const pair = args.slice(0, 2).join(" ");
const mode = ${JSON.stringify(mode)};
const flag = (name) => ${JSON.stringify(base)} + "/" + name;
const out = (result) => { process.stdout.write(JSON.stringify({ result })); process.exit(0); };
const fail = (text) => { process.stderr.write(text); process.exit(1); };
if (mode === "server-down") fail("server is not running");
if (pair === "workspace list") out({ workspaces: [] });
if (pair === "workspace create") out({ workspace: { workspace_id: "w1" }, root_pane: { pane_id: "w1:p1" } });
if (pair === "agent start") { fs.appendFileSync(flag("names"), args[2] + "\\n"); out({ agent: { pid: 0 } }); }
if (pair === "pane read") out({ text: "$ " + "claude\\nSegmentation fault\\n$ ".repeat(fs.existsSync(flag("names")) ? fs.readFileSync(flag("names"), "utf8").trim().split("\\n").length : 0) });
if (pair === "agent prompt") {
  if (mode === "refuses-prompt") { fs.writeFileSync(flag("gone"), "1"); fail("prompt refused: pane closed"); }
  if (mode === "dies") fs.writeFileSync(flag("gone"), "1");
  if (mode === "reports-then-dies") {
    fs.writeFileSync(${JSON.stringify(repo)} + "/.afk-report.json", JSON.stringify({ status: "working", phase: "Merge" }));
    fs.writeFileSync(flag("gone"), "1");
  }
  out({});
}
if ((pair === "agent wait" || pair === "agent get") && fs.existsSync(flag("gone"))) fail("agent_not_found");
if (pair === "agent wait" || pair === "agent get") out({ agent: { status: "idle" } });
out({});
`;

for (const [mode, error] of [
  ["refuses-prompt", /prompt refused: pane closed/],
  ["dies", /the agent process died before it did anything/],
]) {
  test(`herdr: a merger that ${mode} is a launch failure with the herdr error and the pane text`, async (t) => {
    const { repo, base } = fixture(t, { herdr: fakeHerdr(mode) });
    const { result, record, output } = await integrateOnce(repo, "herdr", [0]);
    assert.equal(result.outcome, "launch_failed", result.failureReason);
    assert.match(result.failureReason, /^merger never started: exited 1: /);
    assert.match(result.failureReason, error);
    assert.equal(record.launchFailures.length, 2);
    assert.equal(record.launchFailures[0].exitCode, 1);
    assert.match(record.launchFailures[0].herdrError, error);
    assert.match(record.launchFailures[0].paneText, /Segmentation fault/);
    assert.match(output, /Segmentation fault/);
    const names = readFileSync(join(base, "names"), "utf8").trim().split("\n");
    assert.equal(new Set(names).size, 2, "each launch has its own agent name, so a stale one cannot block it");
  });
}

test("herdr: a server that is down is a launch failure, not a crash of the run", async (t) => {
  const { repo } = fixture(t, { herdr: fakeHerdr("server-down") });
  const { result, record } = await integrateOnce(repo, "herdr", []);
  assert.equal(result.outcome, "launch_failed");
  assert.match(result.failureReason, /server is not running/);
  assert.equal(record.launchFailures[0].paneText, null);
});

test("herdr: a merger that reported a phase and then died ran, so it is a failed integration", async (t) => {
  const { repo } = fixture(t, { herdr: fakeHerdr("reports-then-dies") });
  const { result } = await integrateOnce(repo, "herdr", [0]);
  assert.equal(result.outcome, "integration_failed");
  assert.equal(result.failureReason, "merger exited 1");
});

const runIn = async (repo, args = {}) => {
  const previousPort = process.env.PORT;
  process.env.PORT = String(await freePort());
  try {
    return await runAuto({
      config: readConfig(repo), root: repo, interactive: false,
      dag: { epic: { id: "9", title: "Epic" }, branch: "main", tasks: [TASK] },
      builder: async ({ worktree }) => {
        commitFile(worktree, "lane.txt");
        commitFile(repo, "other.txt");
        const note = join(repo, ".afk", "lane-note.json");
        writeFileSync(note, JSON.stringify({ agentExitCode: 0, producedFiles: ["lane.txt"], checks: [] }));
        assert.equal(attachLaneVerification({ worktree, id: "500", file: note }), null);
        return { outcome: "ready_to_integrate", commitSha: git(worktree, "rev-parse", "HEAD").trim(), verification: { checks: [] } };
      },
      integrate: (input) => runIntegration({ ...input, launchRetryDelaysMs: NO_WAIT }),
      ...args,
    });
  } finally {
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
  }
};
const stateOf = (repo) => JSON.parse(readFileSync(join(repo, ".afk", "state.json"), "utf8"));
const logOf = (repo) => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");

test("a merger that never starts spends no attempt, leaves the epic open, and a restart merges the lane", async (t) => {
  const { repo, base } = fixture(t, { merger: `[ -e "$(dirname "$0")/../fixed" ] || exit 1\n${MERGES}` });
  const code = await runIn(repo);
  const first = stateOf(repo);
  assert.equal(first.tasks[500].lifecycle, "ready_to_integrate", logOf(repo));
  assert.equal(first.tasks[500].integrationAttempt, 0);
  assert.match(first.tasks[500].mergerLaunchFailure.reason, /merger never started/);
  assert.equal(first.epicClose.lifecycle, "open");
  assert.equal(code, 1, "a run that ends with a parked lane is not done");
  assert.match(logOf(repo), /merger never started: exited 1 with no output/);
  assert.match(logOf(repo), /500 parked because the merger never started/);
  assert.doesNotMatch(logOf(repo), /integration_failed|tasks failed in a row|never reached the API/);

  writeFileSync(join(base, "fixed"), "");
  await runIn(repo, { explicitTaskId: "500", builder: async () => assert.fail("the lane must not be rebuilt") });
  const second = stateOf(repo);
  assert.equal(second.tasks[500].lifecycle, "passed", logOf(repo));
  assert.equal(second.tasks[500].integrationAttempt, 1);
  assert.equal(second.tasks[500].mergerLaunchFailure, undefined);
});

test("a merger that ran and failed spends its attempts and fails the task, as before", async (t) => {
  const { repo, launched } = fixture(t, { merger: "echo '{}'; exit 1" });
  await runIn(repo, { explicitTaskId: "500" });
  assert.equal(stateOf(repo).tasks[500].lifecycle, "integration_failed", logOf(repo));
  assert.equal(stateOf(repo).tasks[500].integrationAttempt, 2);
  assert.equal(launched(), 2);
});
