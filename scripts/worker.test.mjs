import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeConfig } from "./test-helpers.mjs";
import { ticketPaths } from "./epic.mjs";
import { createTaskWorktree, readLaneVerification } from "./worktree.mjs";
import { foreignWrites, landedWrites, laneGrant, renderPriorAttempts, runBuilder } from "./worker.mjs";
import { roleAgent, roleFor } from "./roles.mjs";
import { builderRoute } from "./builder-routing.mjs";
import { laneAgentStartArgs } from "./runtime-herdr.mjs";

const WORKTREE = "/wt/lane-204";
const grant = laneGrant(WORKTREE, ["<cwd>", "/tmp", "/private/tmp", "/var/tmp"]);
const probe = (raw, deny = []) => foreignWrites(raw, WORKTREE, grant, deny);

const stream = (...calls) => calls.map((input, i) => JSON.stringify({
  type: "assistant",
  message: { content: [{ type: "tool_use", id: `t${i}`, name: input.name, input: input.input }] },
})).join("\n");

test("a write inside the lane is not foreign", () => {
  const raw = stream(
    { name: "Write", input: { file_path: `${WORKTREE}/src/app.ts`, content: "x" } },
    { name: "Edit", input: { file_path: `${WORKTREE}/README.md` } },
  );
  assert.deepEqual(probe(raw), []);
});

test("a write into the main checkout or a sibling lane is foreign", () => {
  const raw = stream(
    { name: "Write", input: { file_path: "/repo/afk-claude/.afk-probe.txt", content: "probe" } },
    { name: "Write", input: { file_path: "/wt/lane-207/src/other.ts", content: "probe" } },
  );
  const found = probe(raw);
  assert.deepEqual(found.map((w) => w.path),
    ["/repo/afk-claude/.afk-probe.txt", "/wt/lane-207/src/other.ts"]);
  assert.deepEqual([...new Set(found.map((w) => w.tool))], ["Write"]);
});

test("a lane whose name merely prefixes another is not inside it", () => {
  const raw = stream({ name: "Write", input: { file_path: "/wt/lane-2044/src/app.ts" } });
  assert.deepEqual(probe(raw).map((w) => w.path), ["/wt/lane-2044/src/app.ts"]);
  assert.deepEqual(probe(stream({ name: "Write", input: { file_path: WORKTREE } })), []);
});

test("every editing tool is covered, and the read tools are not", () => {
  const raw = stream(
    { name: "Write", input: { file_path: "/elsewhere/a.txt" } },
    { name: "Edit", input: { file_path: "/elsewhere/b.txt" } },
    { name: "MultiEdit", input: { file_path: "/elsewhere/c.txt" } },
    { name: "NotebookEdit", input: { notebook_path: "/elsewhere/d.ipynb" } },
    { name: "Read", input: { file_path: "/elsewhere/e.txt" } },
    { name: "Grep", input: { path: "/elsewhere" } },
  );
  assert.deepEqual(probe(raw).map((w) => w.path),
    ["/elsewhere/a.txt", "/elsewhere/b.txt", "/elsewhere/c.txt", "/elsewhere/d.ipynb"]);
});

test("the role's own allowWrite is the grant, so /tmp scratch is not an escape", () => {
  const raw = stream(
    { name: "Write", input: { file_path: "/tmp/scratch.txt" } },
    { name: "Write", input: { file_path: "/private/tmp/scratch.txt" } },
    { name: "Write", input: { file_path: "/var/tmp/scratch.txt" } },
    { name: "Write", input: { file_path: join(tmpdir(), "scratch.txt") } },
  );
  assert.deepEqual(probe(raw), []);
});

test("a relative path is resolved against the lane, not against the runner's cwd", () => {
  assert.deepEqual(probe(stream({ name: "Write", input: { file_path: "src/app.ts" } })), []);
  assert.deepEqual(
    probe(stream({ name: "Write", input: { file_path: "../lane-207/src/app.ts" } })).map((w) => w.path),
    ["/wt/lane-207/src/app.ts"],
  );
});

test("a malformed stream yields no findings rather than throwing", () => {
  for (const raw of ["", "not json", '{"type":"assistant"}', '{"type":"assistant","message":{}}'])
    assert.deepEqual(probe(raw), []);
  assert.deepEqual(probe(stream({ name: "Write", input: {} })), []);
});

test("the same path written twice is reported once", () => {
  const raw = stream(
    { name: "Write", input: { file_path: "/elsewhere/a.txt" } },
    { name: "Edit", input: { file_path: "/elsewhere/a.txt" } },
  );
  assert.deepEqual(probe(raw).map((w) => w.path), ["/elsewhere/a.txt"]);
});

test("laneGrant substitutes the worktree for CWD and keeps the literal entries", () => {
  assert.deepEqual(laneGrant("/wt/lane-1", ["<cwd>", "/tmp"]), ["/wt/lane-1", "/tmp", tmpdir()]);
  assert.deepEqual(laneGrant("/wt/lane-1", null), ["/wt/lane-1", tmpdir()]);
});

test("a refused write is an attempt, not grounds for halting an epic", () => {
  const raw = [
    JSON.stringify({ type: "assistant", message: { content: [
      { type: "tool_use", id: "t1", name: "Write", input: { file_path: "/elsewhere/blocked.txt" } },
      { type: "tool_use", id: "t2", name: "Write", input: { file_path: "/elsewhere/landed.txt" } },
    ] } }),
    JSON.stringify({ type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "t1", content: "<tool_use_error>operation not permitted</tool_use_error>" },
      { type: "tool_result", tool_use_id: "t2", content: "File created successfully at: /elsewhere/landed.txt" },
    ] } }),
  ].join("\n");
  const all = probe(raw);
  assert.deepEqual(all.map((w) => [w.path, w.refused]), [
    ["/elsewhere/blocked.txt", true],
    ["/elsewhere/landed.txt", false],
  ]);
  assert.deepEqual(landedWrites(all).map((w) => w.path), ["/elsewhere/landed.txt"]);
  const flagged = [
    JSON.stringify({ type: "assistant", message: { content: [
      { type: "tool_use", id: "t1", name: "Write", input: { file_path: "/elsewhere/x.txt" } }] } }),
    JSON.stringify({ type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "t1", is_error: true, content: "nope" }] } }),
  ].join("\n");
  assert.deepEqual(landedWrites(probe(flagged)), []);
});

test("a write with no result at all still counts as landed", () => {
  const all = probe(stream({ name: "Write", input: { file_path: "/elsewhere/a.txt" } }));
  assert.deepEqual(all.map((w) => w.refused), [false]);
  assert.equal(landedWrites(all).length, 1);
});

test("one write that landed outranks any number that were refused", () => {
  const raw = [
    JSON.stringify({ type: "assistant", message: { content: [
      { type: "tool_use", id: "t1", name: "Write", input: { file_path: "/elsewhere/a.txt" } }] } }),
    JSON.stringify({ type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "t1", is_error: true, content: "denied" }] } }),
    JSON.stringify({ type: "assistant", message: { content: [
      { type: "tool_use", id: "t2", name: "Write", input: { file_path: "/elsewhere/a.txt" } }] } }),
    JSON.stringify({ type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "t2", content: "File created successfully" }] } }),
  ].join("\n");
  assert.deepEqual(landedWrites(probe(raw)).map((w) => w.path), ["/elsewhere/a.txt"]);
});

test("the lane is passed explicitly, not read off the grant's first element", () => {
  const reordered = laneGrant(WORKTREE, ["/tmp", "<cwd>"]);
  assert.equal(reordered[0], "/tmp");
  assert.deepEqual(foreignWrites(stream({ name: "Write", input: { file_path: "src/app.ts" } }), WORKTREE, reordered), []);
  assert.deepEqual(
    foreignWrites(stream({ name: "Write", input: { file_path: "/wt/lane-207/x.ts" } }), WORKTREE, reordered).map((w) => w.path),
    ["/wt/lane-207/x.ts"],
  );
});

test("the main checkout and other lanes are foreign even when the grant covers them", () => {
  const wide = laneGrant(WORKTREE, ["<cwd>", "/wt"]);
  assert.deepEqual(foreignWrites(stream({ name: "Write", input: { file_path: "/wt/lane-207/x.ts" } }), WORKTREE, wide), []);
  assert.deepEqual(
    foreignWrites(stream({ name: "Write", input: { file_path: "/wt/lane-207/x.ts" } }), WORKTREE, wide, ["/wt/lane-207"])
      .map((w) => w.path),
    ["/wt/lane-207/x.ts"],
  );
  assert.deepEqual(foreignWrites(stream({ name: "Write", input: { file_path: "src/app.ts" } }), WORKTREE, wide, ["/wt"]), []);
});

const codexStream = (...events) => events.map((e) => JSON.stringify(e)).join("\n");

const fileChange = (paths, status = "completed") => ({
  type: "item.completed",
  item: { id: "fc1", type: "file_change", status, changes: paths.map((path) => ({ path, kind: "add" })) },
});

test("a Codex file_change outside the lane is foreign, and inside it is not", () => {
  assert.deepEqual(probe(codexStream(fileChange([`${WORKTREE}/src/app.ts`, "src/other.ts"]))), []);
  const found = probe(codexStream(fileChange(["/repo/afk-claude/.afk-probe.txt", "/wt/lane-207/src/other.ts"])));
  assert.deepEqual(found.map((w) => w.path),
    ["/repo/afk-claude/.afk-probe.txt", "/wt/lane-207/src/other.ts"]);
  assert.deepEqual([...new Set(found.map((w) => w.tool))], ["file_change"]);
  assert.deepEqual(landedWrites(found).length, 2);
});

test("a Codex file_change that failed is an attempt, and one that landed outranks it", () => {
  const refused = probe(codexStream(fileChange(["/elsewhere/a.txt"], "failed")));
  assert.deepEqual(refused.map((w) => w.refused), [true]);
  assert.deepEqual(landedWrites(refused), []);
  assert.deepEqual(
    landedWrites(probe(codexStream(
      fileChange(["/elsewhere/a.txt"], "failed"),
      fileChange(["/elsewhere/a.txt"]),
    ))).map((w) => w.path),
    ["/elsewhere/a.txt"],
  );
  for (const raw of [
    codexStream({ type: "item.completed", item: { type: "file_change" } }),
    codexStream({ type: "item.completed", item: { type: "file_change", changes: [{}, "", null] } }),
  ]) assert.deepEqual(probe(raw), []);
});

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
const codex = argv.includes('--sandbox');
const dir = codex ? flag('--cd') : process.cwd();
fs.writeFileSync(process.env.AFK_FAKE_ARGV, JSON.stringify(argv));
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  if (!dir) { process.stderr.write('a Codex invocation named no --cd\\n'); process.exit(2); }
  const targets = (process.env.AFK_FAKE_WRITE || 'source.txt').split(',');
  const written = targets.map((target) => {
    const full = path.resolve(dir, target);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'built\\n');
    return full;
  });
  if (process.env.AFK_FAKE_TOUCH_PROTECTED) {
    fs.rmSync(path.resolve(dir, '.claude'), { recursive: true, force: true });
  }
  if (process.env.AFK_FAKE_BROKER_PATH) {
    fs.appendFileSync(process.env.AFK_FAKE_BROKER_PATH, process.env.AFK_FAKE_BROKER_LINES);
  }
  if (process.env.AFK_FAKE_GIT_MV) {
    const [from, to] = process.env.AFK_FAKE_GIT_MV.split(',');
    fs.mkdirSync(path.dirname(path.resolve(dir, to)), { recursive: true });
    cp.spawnSync('git', ['mv', from, to], { cwd: dir });
  }
  if (process.env.AFK_FAKE_COMMIT) {
    cp.spawnSync('git', ['add', '-A'], { cwd: dir });
    cp.spawnSync('git', ['commit', '--no-verify', '-m', 'the builder committed its own work'], { cwd: dir });
  }
  const emit = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
  emit({ type: 'item.completed', item: { id: 'fc1', type: 'file_change', status: 'completed',
    changes: written.map((p) => ({ path: p, kind: 'add' })) } });
  if (process.env.AFK_FAKE_RATE_LIMIT === 'quota')
    emit({ type: 'turn.failed', error: { status: 429, message: "You've hit your usage limit. Try again at Oct 2." } });
  else if (process.env.AFK_FAKE_RATE_LIMIT === '429')
    emit({ type: 'turn.failed', error: { status: 429, message: 'Too Many Requests, retry in 2s' } });
  else if (process.env.AFK_FAKE_RATE_LIMIT === 'allowed_warning') {
    emit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: 1796605200, rateLimitType: 'seven_day', utilization: 0.84 } });
    emit({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 2.17,
      result: '## Done\\n- failures.ts maps each error kind to one line: capped -> rate limited' });
  } else if (process.env.AFK_FAKE_RATE_LIMIT)
    emit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rate_limit_type: 'session' } });
  emit({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'done' } });
  emit({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });
});
`;

const codexLane = () => {
  const repo = mkdtempSync(join(tmpdir(), "afk-codex-builder-"));
  const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "runner@example.test");
  git(repo, "config", "user.name", "Runner Test");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeFileSync(join(repo, "AGENTS.md"), "# Test worker rules\n");
  mkdirSync(join(repo, ".claude"), { recursive: true });
  writeFileSync(join(repo, ".claude", "settings.json"), '{"project":"settings"}\n');
  writeConfig(repo, { defaultChecks: [] });
  git(repo, "add", ".");
  git(repo, "commit", "-m", "base");
  const base = git(repo, "rev-parse", "HEAD").stdout.trim();

  const bin = mkdtempSync(join(tmpdir(), "afk-codex-bin-"));
  writeFileSync(join(bin, "codex"), FAKE_CODEX);
  chmodSync(join(bin, "codex"), 0o755);
  const argvPath = join(bin, "argv.json");

  const saved = {
    PATH: process.env.PATH,
    AFK_BACKEND: process.env.AFK_BACKEND,
    AFK_WORKTREE_ROOT: process.env.AFK_WORKTREE_ROOT,
    AFK_FAKE_ARGV: process.env.AFK_FAKE_ARGV,
    AFK_FAKE_WRITE: process.env.AFK_FAKE_WRITE,
    AFK_FAKE_TOUCH_PROTECTED: process.env.AFK_FAKE_TOUCH_PROTECTED,
    AFK_FAKE_COMMIT: process.env.AFK_FAKE_COMMIT,
    AFK_FAKE_GIT_MV: process.env.AFK_FAKE_GIT_MV,
    AFK_FAKE_RATE_LIMIT: process.env.AFK_FAKE_RATE_LIMIT,
    AFK_FAKE_BROKER_PATH: process.env.AFK_FAKE_BROKER_PATH,
    AFK_FAKE_BROKER_LINES: process.env.AFK_FAKE_BROKER_LINES,
  };
  const worktreeRoot = mkdtempSync(join(tmpdir(), "afk-codex-wt-"));
  process.env.PATH = `${bin}:${saved.PATH}`;
  process.env.AFK_BACKEND = "codex";
  process.env.AFK_WORKTREE_ROOT = worktreeRoot;
  process.env.AFK_FAKE_ARGV = argvPath;
  for (const knob of ["AFK_FAKE_WRITE", "AFK_FAKE_TOUCH_PROTECTED", "AFK_FAKE_COMMIT", "AFK_FAKE_GIT_MV", "AFK_FAKE_RATE_LIMIT", "AFK_FAKE_BROKER_PATH", "AFK_FAKE_BROKER_LINES"])
    delete process.env[knob];

  const lane = createTaskWorktree({ root: repo, id: "204", baseSha: base });
  const restore = () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    for (const dir of [repo, bin, worktreeRoot]) rmSync(dir, { recursive: true, force: true });
  };
  return { repo, git, base, lane, restore, argv: () => JSON.parse(readFileSync(argvPath, "utf8")) };
};

const CODEX_TASK = {
  id: "204",
  title: "Test",
  dependsOn: [],
  allowedPaths: ["source.txt"],
  checks: ["test -f source.txt"],
  body: "# 204 — Test\n\nCreate source.txt.\n",
};
const CODEX_CONFIG = {
  maxParallel: 1,
  defaultChecks: ["test -f source.txt"],
  agent: { command: "claude", model: "claude-opus-5", reasoningEffort: "low", timeoutMs: 20_000, runtime: "direct" },
};

test("a fake Codex builder completes the real happy path and commits the task branch", async () => {
  const { repo, git, base, lane, restore, argv } = codexLane();
  try {
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.outcome, "ready_to_integrate", JSON.stringify(built.verification?.checks));
    assert.deepEqual(built.verification.producedFiles, ["source.txt"]);
    assert.deepEqual(built.verification.checks.map((c) => c.code), [0]);
    assert.equal(git(lane.worktree, "status", "--porcelain").stdout, "");
    assert.equal(git(lane.worktree, "log", "-1", "--format=%s").stdout.trim(), "task 204: Test");

    const args = argv();
    assert.equal(args[args.indexOf("--cd") + 1], lane.worktree);
    assert.equal(args[args.indexOf("--sandbox") + 1], "workspace-write");
    assert.equal(args[args.indexOf("--model") + 1], "gpt-5.6-luna");
    assert.equal(args[args.indexOf("-c") + 1], "model_reasoning_effort=max");
    assert.equal(args.includes("--add-dir"), false, `a builder was granted ${args.join(" ")}`);
    for (const flag of ["--settings", "--permission-mode", "--effort", "--dangerously-skip-permissions"])
      assert.equal(args.includes(flag), false, `a Codex builder carried ${flag}`);

    const evidence = { backend: "codex", model: "gpt-5.6-luna", reasoningEffort: "max" };
    assert.deepEqual(built.verification.agent, evidence);
    assert.equal("tokens" in built.verification, false, "Codex telemetry is unavailable, not zero");
    assert.deepEqual(readLaneVerification(repo, "204", lane.branch).agent, evidence);
  } finally {
    restore();
  }
});

test("a builder's note carries a cut check output and says so, while verification.json keeps it whole", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    const noisy = `node -e "process.stdout.write('x'.repeat(1200000) + 'THE END')"`;
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: { ...CODEX_TASK, checks: [noisy, ...CODEX_TASK.checks] },
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.outcome, "ready_to_integrate");
    const [cut, short] = readLaneVerification(repo, "204", lane.branch).checks;
    assert.equal(cut.output.length, 4000);
    assert.match(cut.output, /THE END$/);
    assert.equal(cut.outputTrimmed, true);
    assert.equal("outputTrimmed" in short, false);
    const onDisk = JSON.parse(readFileSync(join(repo, ".afk", "runs", "204", "builder-1", "verification.json"), "utf8"));
    assert.equal(onDisk.checks[0].output.length, 1_200_007);
  } finally {
    restore();
  }
});

test("a protected file with a non-ASCII name is restored, not deleted, when a builder edits it", async () => {
  const { repo, git, lane, restore } = codexLane();
  const rules = "jeux/été/AGENTS.md";
  try {
    git(lane.worktree, "config", "core.quotePath", "true");
    mkdirSync(join(lane.worktree, "jeux/été"), { recursive: true });
    writeFileSync(join(lane.worktree, rules), "the project's rules\n");
    git(lane.worktree, "add", "-A");
    git(lane.worktree, "commit", "-m", "rules for one game");
    const baseSha = git(lane.worktree, "rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(lane.worktree, "source.txt"), "x\n");

    const built = await runBuilder({
      root: repo,
      config: { ...CODEX_CONFIG, agent: { ...CODEX_CONFIG.agent, runtime: "herdr" } },
      task: CODEX_TASK, worktree: lane.worktree, branch: lane.branch, baseSha, attempt: 1,
      runHerdr: async () => {
        writeFileSync(join(lane.worktree, rules), "the builder's rules\n");
        return { status: 0, timedOut: false, paneOutput: "done" };
      },
    });
    assert.deepEqual(built.verification.revertedProtected, [rules]);
    assert.equal(readFileSync(join(lane.worktree, rules), "utf8"), "the project's rules\n");
  } finally {
    restore();
  }
});

test("an unproven Herdr stop leaves the lane untouched for recovery", async () => {
  const { repo, git, base, lane, restore } = codexLane();
  try {
    const built = await runBuilder({
      root: repo,
      config: { ...CODEX_CONFIG, agent: { ...CODEX_CONFIG.agent, runtime: "herdr" } },
      task: CODEX_TASK,
      worktree: lane.worktree,
      branch: lane.branch,
      baseSha: base,
      attempt: 1,
      runHerdr: async () => {
        writeFileSync(join(lane.worktree, "source.txt"), "still running\n");
        git(lane.worktree, "add", "source.txt");
        git(lane.worktree, "commit", "-m", "agent commit still in flight");
        return { status: 1, timedOut: true, agentStillRunning: true, paneOutput: "still live" };
      },
    });
    assert.equal(built.outcome, "infra_failed");
    assert.equal(built.verification.agentStillRunning, true);
    assert.deepEqual(built.verification.producedFiles, ["source.txt"]);
    assert.notEqual(git(lane.worktree, "rev-parse", "HEAD").stdout.trim(), base, "builder commit was reset");
    assert.equal(readFileSync(join(lane.worktree, "source.txt"), "utf8"), "still running\n");
  } finally {
    restore();
  }
});

test("a Claude Herdr lane's transcript limit reaches the outcome with its reset time", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    process.env.AFK_BACKEND = "claude";
    const rateLimit = { status: "rejected", rateLimitType: "seven_day", resetsAt: 1788022800 };
    const built = await runBuilder({
      root: repo,
      config: { ...CODEX_CONFIG, agent: { ...CODEX_CONFIG.agent, runtime: "herdr" } },
      task: CODEX_TASK, worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
      backend: "claude",
      runHerdr: async () => ({ status: 1, timedOut: false, rateLimited: true, rateLimit }),
    });
    assert.equal(built.outcome, "rate_limited");
    assert.deepEqual(built.rateLimit, rateLimit);
    assert.equal(built.quotaRejected, undefined);
  } finally {
    restore();
  }
});

test("a Codex builder that writes outside its lane is stopped, not committed", async () => {
  const { repo, base, lane, restore, git } = codexLane();
  try {
    process.env.AFK_FAKE_WRITE = `source.txt,${join(repo, ".afk-probe.txt")}`;
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.outcome, "failed");
    assert.deepEqual(
      built.verification.wroteOutsideLane.map((w) => w.path),
      [realpathSync(repo) + "/.afk-probe.txt"],
    );
    assert.equal(built.commitSha, undefined);
    assert.equal(git(lane.worktree, "log", "-1", "--format=%s").stdout.trim(), "base");
    assert.equal(built.verification.agent.backend, "codex");
  } finally {
    restore();
  }
});

test("the same lane under Claude records claude, and asks for no Codex flag", async () => {
  const { repo, base, lane, restore, argv } = codexLane();
  try {
    process.env.AFK_BACKEND = "claude";
    writeFileSync(join(dirname(process.env.AFK_FAKE_ARGV), "claude"), FAKE_CODEX);
    chmodSync(join(dirname(process.env.AFK_FAKE_ARGV), "claude"), 0o755);
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.outcome, "ready_to_integrate", JSON.stringify(built.verification?.checks));
    assert.deepEqual(built.verification.producedFiles, ["source.txt"]);
    assert.deepEqual(built.verification.agent,
      { backend: "claude", model: "claude-opus-5-6", reasoningEffort: "low" });
    const args = argv();
    assert.equal(args.includes("--add-dir"), false);
    assert.equal(args.includes("--sandbox"), false);
    assert.ok(args.includes("--dangerously-skip-permissions"), args.join(" "));
  } finally {
    restore();
  }
});

test("an explicit builder backend overrides the process backend and renders Codex prompt sections", async () => {
  const { repo, base, lane, restore, argv } = codexLane();
  try {
    process.env.AFK_BACKEND = "claude";
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
      backend: "codex",
    });
    assert.equal(built.outcome, "ready_to_integrate", JSON.stringify(built.verification?.checks));
    assert.equal(built.verification.agent.backend, "codex");
    assert.match(readFileSync(join(repo, ".afk", "runs", "204", "builder-1", "prompt.md"), "utf8"), /Nobody reads your output until you exit/);
    assert.doesNotMatch(readFileSync(join(repo, ".afk", "runs", "204", "builder-1", "prompt.md"), "utf8"), /After each tool call you are shown/);
    assert.equal(argv()[argv().indexOf("--model") + 1], "gpt-5.6-luna");
    assert.equal(process.env.AFK_BACKEND, "claude", "the explicit lane did not mutate the primary backend");
  } finally {
    restore();
  }
});

test("a fake mixed run sends the selected builder to Codex and the other builder to Claude", async () => {
  const { repo, base, lane, restore, argv } = codexLane();
  const secondLane = createTaskWorktree({ root: repo, id: "205", baseSha: base });
  try {
    process.env.AFK_BACKEND = "claude";
    writeFileSync(join(dirname(process.env.AFK_FAKE_ARGV), "claude"), FAKE_CODEX);
    chmodSync(join(dirname(process.env.AFK_FAKE_ARGV), "claude"), 0o755);
    const selected = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
      backend: "codex",
    });
    const codexArgs = argv();
    const other = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: { ...CODEX_TASK, id: "205" },
      worktree: secondLane.worktree, branch: secondLane.branch, baseSha: base, attempt: 1,
      backend: "claude",
    });
    const claudeArgs = argv();
    assert.equal(selected.outcome, "ready_to_integrate");
    assert.equal(other.outcome, "ready_to_integrate");
    assert.equal(selected.verification.agent.backend, "codex");
    assert.equal(other.verification.agent.backend, "claude");
    assert.equal(codexArgs.includes("--sandbox"), true);
    assert.equal(claudeArgs.includes("--sandbox"), false);
    assert.equal(process.env.AFK_BACKEND, "claude", "mixed dispatch did not mutate the primary backend");
    for (const role of ["integrator", "plan-reviewer", "verifier", "fixer", "reflector", "supervisor"])
      assert.equal(roleAgent(roleFor(role), CODEX_CONFIG).backend, "claude", `${role} stays on the Claude primary`);
  } finally {
    restore();
  }
});

test("a fake mixed Herdr run launches the Codex-assigned task as a Codex agent in its lane and the other on Claude", async () => {
  const { repo, base, lane, restore } = codexLane();
  const secondLane = createTaskWorktree({ root: repo, id: "205", baseSha: base });
  try {
    process.env.AFK_BACKEND = "claude";
    const config = { ...CODEX_CONFIG, agent: { ...CODEX_CONFIG.agent, runtime: "herdr" } };
    const state = { builderRouting: { assignments: {
      204: { preferredBackend: "codex", model: "gpt-5.6-luna", reasoningEffort: "max", reason: "bounded edit" },
      205: { preferredBackend: "claude", model: "claude-opus-5-6", reasoningEffort: null, reason: "default" },
    } } };
    const launches = [];
    const runHerdr = async ({ role, worktree, agent, promptPath }) => {
      launches.push({
        role: role.name,
        worktree,
        args: laneAgentStartArgs({ name: "afk-x-1", pane: "w1:p1", agent, launchDir: dirname(promptPath), cwd: worktree }),
      });
      writeFileSync(join(worktree, "source.txt"), "built\n");
      return { status: 0, timedOut: false, report: { status: "done" }, paneOutput: "" };
    };
    const built = {};
    for (const [id, worktree, branch] of [["204", lane.worktree, lane.branch], ["205", secondLane.worktree, secondLane.branch]]) {
      const route = builderRoute(state.builderRouting.assignments[id]);
      built[id] = await runBuilder({
        root: repo, config, task: { ...CODEX_TASK, id }, worktree, branch, baseSha: base, attempt: 1,
        backend: route.backend, model: route.model, reasoningEffort: route.reasoningEffort, runHerdr,
      });
    }
    assert.equal(built["204"].outcome, "ready_to_integrate", JSON.stringify(built["204"].verification?.checks));
    assert.equal(built["205"].outcome, "ready_to_integrate", JSON.stringify(built["205"].verification?.checks));
    const [codexLaunch, claudeLaunch] = launches;
    assert.equal(codexLaunch.worktree, lane.worktree);
    assert.equal(codexLaunch.args[codexLaunch.args.indexOf("--kind") + 1], "codex");
    assert.equal(codexLaunch.args[codexLaunch.args.indexOf("--model") + 1], "gpt-5.6-luna");
    assert.equal(codexLaunch.args[codexLaunch.args.indexOf("--cd") + 1], lane.worktree, "the Codex agent runs in its own lane");
    assert.equal(claudeLaunch.worktree, secondLane.worktree);
    assert.equal(claudeLaunch.args[claudeLaunch.args.indexOf("--kind") + 1], "claude");
    assert.equal(claudeLaunch.args[claudeLaunch.args.indexOf("--model") + 1], "claude-opus-5-6");
    assert.deepEqual(built["204"].verification.agent, { backend: "codex", model: "gpt-5.6-luna", reasoningEffort: "max" });
    assert.equal(built["205"].verification.agent.backend, "claude");
    for (const role of ["plan-reviewer", "integrator", "verifier", "fixer"])
      assert.equal(roleAgent(roleFor(role), config).backend, "claude", `${role} stays on Claude in a mixed run`);
    assert.equal(process.env.AFK_BACKEND, "claude", "routing a lane never changes the run's backend");
  } finally {
    restore();
  }
});

test("a Codex lane's protected files are restored and its own commits removed", async () => {
  const { repo, git, base, lane, restore } = codexLane();
  try {
    process.env.AFK_FAKE_TOUCH_PROTECTED = "1";
    process.env.AFK_FAKE_COMMIT = "1";
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.outcome, "ready_to_integrate", JSON.stringify(built.verification?.checks));
    assert.equal(existsSync(join(lane.worktree, ".claude", "settings.json")), true,
      "the project's .claude/settings.json was restored");
    assert.ok(built.verification.revertedProtected.includes(".claude/settings.json"),
      JSON.stringify(built.verification.revertedProtected));
    assert.ok(!built.verification.producedFiles.some((f) => f.startsWith(".claude/")),
      "a protected revert is not task output");
    assert.equal(built.verification.builderCommitsRemoved.length, 1);
    assert.deepEqual(
      git(lane.worktree, "log", "--format=%s", `${base}..HEAD`).stdout.trim().split("\n"),
      ["task 204: Test"],
    );
    assert.equal(
      git(lane.worktree, "show", "--name-only", "--format=", "HEAD").stdout
        .split("\n").filter(Boolean).some((f) => f.startsWith(".claude/")),
      false,
    );
  } finally {
    restore();
  }
});

test("a Codex builder that escaped its lane fails even when it is also rate-limited", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    process.env.AFK_FAKE_WRITE = `source.txt,${join(repo, ".afk-probe.txt")}`;
    process.env.AFK_FAKE_RATE_LIMIT = "1";
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.verification.rateLimited, true, "fixture precondition: the limit was seen");
    assert.equal(built.outcome, "failed", "the escape outranks the limit");
    assert.equal(built.verification.wroteOutsideLane.length, 1);
  } finally {
    restore();
  }
});

test("a successful Claude run with an allowed_warning rate_limit_event is not rate limited", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    process.env.AFK_BACKEND = "claude";
    process.env.AFK_FAKE_RATE_LIMIT = "allowed_warning";
    writeFileSync(join(dirname(process.env.AFK_FAKE_ARGV), "claude"), FAKE_CODEX);
    chmodSync(join(dirname(process.env.AFK_FAKE_ARGV), "claude"), 0o755);
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.verification.rateLimited, false);
    assert.equal(built.outcome, "ready_to_integrate", JSON.stringify(built.verification?.checks));
  } finally {
    restore();
  }
});

test("only a Codex failure naming the quota is a confirmed quota rejection; a bare 429 is a throttle", async () => {
  for (const [knob, quotaRejected] of [["429", undefined], ["quota", true]]) {
    const { repo, base, lane, restore } = codexLane();
    try {
      process.env.AFK_FAKE_RATE_LIMIT = knob;
      const built = await runBuilder({
        root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
        worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
      });
      assert.equal(built.outcome, "rate_limited", knob);
      assert.equal(built.quotaRejected, quotaRejected, knob);
      assert.equal(built.verification.quotaRejected, quotaRejected, knob);
    } finally {
      restore();
    }
  }
});

const brokerLine = (behavior, subjects) =>
  JSON.stringify({ ts: "2026-09-24T00:00:00Z", task: "204", tool_name: "Bash", subjects, behavior, resolution: behavior === "allow" ? "ruled" : "timeout" });

test("the permission broker's decision log is folded into verification.json", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    const runDir = join(repo, ".afk", "runs", "204", "builder-1");
    process.env.AFK_FAKE_BROKER_PATH = join(runDir, "broker.jsonl");
    process.env.AFK_FAKE_BROKER_LINES = [
      brokerLine("allow", ["package.json"]),
      brokerLine("deny", ["src/secret.ts"]),
      brokerLine("deny", ["/etc/hosts", "src/secret.ts"]),
      "{ half-written",
    ].join("\n") + "\n";
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    const record = JSON.parse(readFileSync(join(runDir, "verification.json"), "utf8"));
    assert.equal(record.brokerDecisions?.allowed, 1);
    assert.equal(record.brokerDecisions?.denied, 2);
    assert.equal(record.brokerDecisions?.entries.length, 3, "a torn line is skipped, not fatal");
    assert.deepEqual(built.verification.brokerDecisions, record.brokerDecisions);
  } finally {
    restore();
  }
});

test("a stale broker.jsonl from a dead attempt in a reused run dir is not counted", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    const runDir = join(repo, ".afk", "runs", "204", "builder-1");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "broker.jsonl"), `${brokerLine("deny", ["src/stale.ts"])}\n`);
    process.env.AFK_FAKE_BROKER_PATH = join(runDir, "broker.jsonl");
    process.env.AFK_FAKE_BROKER_LINES = `${brokerLine("allow", ["package.json"])}\n`;
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.verification.brokerDecisions?.denied, 0, "the dead attempt's denial was counted");
    assert.equal(built.verification.brokerDecisions?.allowed, 1);
  } finally {
    restore();
  }
});

test("a reused run dir whose agent run throws leaves no stale verification.json to count", async () => {
  const { repo, base, lane, restore } = codexLane();
  let pid = null;
  try {
    const runDir = join(repo, ".afk", "runs", "204", "builder-1");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "verification.json"), JSON.stringify({
      taskId: "204", attempt: 1,
      brokerDecisions: { allowed: 0, denied: 1, entries: [{ behavior: "deny", subjects: ["src/stale.ts"] }] },
    }));
    await assert.rejects(
      runBuilder({
        root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
        worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
        onPid: (p) => { pid = p; throw new Error("agent launch blew up"); },
        say: () => {},
      }),
      /agent launch blew up/,
    );
    let leftover = null;
    try { leftover = JSON.parse(readFileSync(join(runDir, "verification.json"), "utf8")).brokerDecisions ?? null; } catch {}
    assert.equal(leftover?.denied ?? 0, 0, "a dead attempt's denials were counted after the retry threw");
  } finally {
    if (pid) try { process.kill(pid, "SIGKILL"); } catch {}
    restore();
  }
});

test("a lane with no broker log carries no brokerDecisions key", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal("brokerDecisions" in built.verification, false);
  } finally {
    restore();
  }
});

test("a check that never returns fails the attempt inside the configured timeout", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    const startedAt = Date.now();
    const built = await runBuilder({
      root: repo,
      config: { ...CODEX_CONFIG, checkTimeoutMs: 2_000 },
      task: { ...CODEX_TASK, checks: ["sleep 99999"] },
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    const elapsed = Date.now() - startedAt;
    assert.equal(built.outcome, "failed", JSON.stringify(built.verification?.checks));
    assert.ok(elapsed < 60_000, `the check was reaped after ${elapsed}ms, so nothing bounded it`);

    const [check] = built.verification.checks;
    assert.equal(check.command, "sleep 99999");
    assert.equal(check.timedOut, true);
    assert.equal(check.code, 124);
    assert.equal(check.timeoutMs, 2_000);
    assert.equal(
      JSON.parse(readFileSync(join(repo, ".afk", "runs", "204", "builder-1", "verification.json"), "utf8"))
        .checks[0].timedOut,
      true,
    );

    assert.match(
      renderPriorAttempts([built.verification]),
      /check timed out after 2s: sleep 99999/,
    );
  } finally {
    restore();
  }
});

test("a config with no checkTimeoutMs still runs its checks", async () => {
  const { repo, base, lane, restore } = codexLane();
  try {
    assert.equal("checkTimeoutMs" in CODEX_CONFIG, false, "fixture precondition");
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG, task: CODEX_TASK,
      worktree: lane.worktree, branch: lane.branch, baseSha: base, attempt: 1,
    });
    assert.equal(built.outcome, "ready_to_integrate", JSON.stringify(built.verification?.checks));
    assert.deepEqual(built.verification.checks.map((c) => c.code), [0]);
    assert.equal("timedOut" in built.verification.checks[0], false);
  } finally {
    restore();
  }
});

const XCODEBUILD = readFileSync(
  fileURLToPath(new URL("./fixtures/xcodebuild/failing-test.log", import.meta.url)),
  "utf8",
);

const xcodebuildAttempt = () => renderPriorAttempts([{
  attempt: 1,
  producedFiles: ["Sources/ClipDemo/ClipDemo.swift"],
  tokens: { input: 10, output: 10 },
  checks: [{ command: "xcodebuild test -scheme ClipDemo-Package -destination platform=macOS", code: 65, output: XCODEBUILD }],
}]);

test("the retry evidence from a real xcodebuild failure names the failing test", () => {
  assert.equal(XCODEBUILD.slice(0, 2_000).includes("error:"), false,
    "fixture precondition: the head really is noise");

  const text = xcodebuildAttempt();
  assert.match(text, /XCTAssertEqual failed: \("hello"\) is not equal to \("goodbye"\)/);
  assert.match(text, /Test Case '-\[ClipDemoTests\.ClipDemoTests testGreetingIsGoodbye\]' failed/);
  assert.match(text, /\*\* TEST FAILED \*\*/);
});

test("the clipped block stays bounded, so failure mode 5 stays closed", () => {
  const budget = 2_000;
  for (const [label, output] of [
    ["xcodebuild", XCODEBUILD],
    ["5MB of noise", "x".repeat(5_000_000)],
  ]) {
    const text = renderPriorAttempts([{
      attempt: 1, producedFiles: ["a.txt"], tokens: { input: 1, output: 1 },
      checks: [{ command: "npm test", code: 1, output }],
    }]);
    assert.ok(text.length < budget * 2,
      `${label}: expected a bounded block, got ${text.length} chars`);
    assert.match(text, /more chars/);
  }
});

const scopedLane = async ({ ticketPaths, write, body = CODEX_TASK.body, seed = null, move = null }) => {
  const { repo, git, base, lane, restore } = codexLane();
  try {
    let baseSha = base;
    if (seed) {
      mkdirSync(join(lane.worktree, "src", "b"), { recursive: true });
      writeFileSync(join(lane.worktree, seed), "before\n");
      git(lane.worktree, "add", "-A");
      git(lane.worktree, "commit", "-m", "seed");
      baseSha = git(lane.worktree, "rev-parse", "HEAD").stdout.trim();
    }
    process.env.AFK_FAKE_WRITE = write;
    if (move) process.env.AFK_FAKE_GIT_MV = move;
    const built = await runBuilder({
      root: repo, config: CODEX_CONFIG,
      task: { ...CODEX_TASK, body, allowedPaths: ["**"], ticketPaths, checks: ["true"] },
      worktree: lane.worktree, branch: lane.branch, baseSha, attempt: 1,
    });
    return { built, note: readLaneVerification(repo, "204", lane.branch) };
  } finally {
    restore();
  }
};

test("a lane that edits outside its ticket's Allowed paths lists the files, still passes and is queued for integration", async () => {
  const { built, note } = await scopedLane({
    ticketPaths: ticketPaths("## Allowed paths\n- `src/a/**`\n"),
    write: "src/a/in.js,src/b/x.js,src/b/new.js",
    seed: "src/b/x.js",
  });
  assert.deepEqual(built.verification.keptOutsideDeclaredPaths.toSorted(), ["src/b/new.js", "src/b/x.js"]);
  assert.deepEqual(built.verification.newFilesOutsideDeclaredPaths, ["src/b/new.js"]);
  assert.equal(built.outcome, "ready_to_integrate");
  assert.deepEqual(built.verification.checks.map((check) => check.code), [0]);
  assert.deepEqual(note.keptOutsideDeclaredPaths, built.verification.keptOutsideDeclaredPaths);
});

test("a lane that git-mvs a file out of a folder its ticket does not allow lists the old path", async () => {
  const { built } = await scopedLane({
    ticketPaths: ticketPaths("## Allowed paths\n- `src/a/**`\n"),
    write: "src/a/in.js",
    seed: "src/b/x.js",
    move: "src/b/x.js,src/a/x.js",
  });
  assert.deepEqual(built.verification.keptOutsideDeclaredPaths, ["src/b/x.js"]);
  assert.deepEqual(built.verification.newFilesOutsideDeclaredPaths, []);
  assert.equal(built.outcome, "ready_to_integrate");
});

test("a lane that git-mvs a protected file has it put back", async () => {
  const { built } = await scopedLane({ ticketPaths: ["**"], write: "src/a/in.js", move: "AGENTS.md,src/a/rules.md" });
  assert.deepEqual(built.verification.revertedProtected, ["AGENTS.md"]);
});

test("a lane that stays inside its ticket's Allowed paths records an empty list", async () => {
  const { built } = await scopedLane({ ticketPaths: ticketPaths("## Allowed paths\n- `src/a/**`\n"), write: "src/a/in.js" });
  assert.deepEqual(built.verification.keptOutsideDeclaredPaths, []);
});

test("a ticket with no Allowed paths section records null, not an empty list", async () => {
  const { built, note } = await scopedLane({ ticketPaths: ticketPaths(CODEX_TASK.body), write: "src/b/x.js" });
  assert.equal(built.verification.keptOutsideDeclaredPaths, null);
  assert.equal(note.keptOutsideDeclaredPaths, null);
  assert.equal(built.outcome, "ready_to_integrate");
});
