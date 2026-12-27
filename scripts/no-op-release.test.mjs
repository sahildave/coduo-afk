import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCloseout, runAuto } from "./auto.mjs";
import { freePort } from "./free-port.mjs";
import * as supervisor from "./supervisor.mjs";
import { laneVerificationRef } from "./worktree.mjs";
import { readConfig, writeConfig } from "./test-helpers.mjs";

const PORT = String(await freePort());
const AFK = fileURLToPath(new URL("../afk.mjs", import.meta.url));
const EVIDENCE = "https://github.com/coduo/riverbend/pull/216";
const NO_CHANGE = {
  outcome: "blocked",
  verification: { agentExitCode: 0, durationMs: 400_000, blocked: true, producedFiles: [], checks: [], tokens: { input: 1, output: 1 } },
};
const RIVERBEND_166 = {
  classification: "no-op-ticket",
  confidence: "high",
  recommendation: "wake-human",
  reasoning: "riverbend#216 already shipped the change",
  answer: "Already done by riverbend#216.",
  wake: true,
  actions: [],
};
const DAG = {
  epic: { id: "145", title: "Riverbend" },
  branch: "main",
  tasks: [
    { id: "166", title: "task 166", dependsOn: [], checks: ["true"], allowedPaths: ["166.txt"] },
    { id: "170", title: "task 170", dependsOn: ["166"], checks: ["true"], allowedPaths: ["170.txt"] },
  ],
};

const makeRepo = (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-no-op-")));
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

const readState = (repo) => JSON.parse(readFileSync(join(repo, ".afk/state.json"), "utf8"));

const runEpic = async ({ dir, repo, bin, git }, { verdict, ...rest }) => {
  const overrides = { PATH: `${bin}:${process.env.PATH}`, PORT, AFK_BACKEND: "claude", AFK_WORKTREE_ROOT: join(dir, "worktrees"), AFK_GATE_LOCK_DIR: join(dir, "gate-lock") };
  const previous = Object.fromEntries(Object.keys(overrides).map((name) => [name, process.env[name]]));
  Object.assign(process.env, overrides);
  const built = [];
  const notes = [];
  try {
    await runAuto({
      root: repo,
      config: readConfig(repo),
      dag: structuredClone(DAG),
      interactive: false,
      notify: (title) => notes.push(title),
      builder: async ({ task, worktree }) => {
        built.push(task.id);
        if (task.id === "166") return NO_CHANGE;
        writeFileSync(join(worktree, `${task.id}.txt`), "x\n");
        execFileSync("git", ["add", "-A"], { cwd: worktree });
        execFileSync("git", ["commit", "-qm", task.id], { cwd: worktree });
        return { outcome: "ready_to_integrate", commitSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: worktree, encoding: "utf8" }).trim(), verification: { checks: [] } };
      },
      integrate: async ({ branch, onPid }) => {
        const integrationBase = git("rev-parse", "HEAD").trim();
        onPid(null, integrationBase);
        git("merge", "-q", "--no-ff", "--no-edit", branch);
        return { outcome: "passed", integrationBase, head: git("rev-parse", "HEAD").trim(), verification: { checks: [] } };
      },
      verify: async () => ({ version: 1, status: "ok", summary: "", criteria: [], findings: [], mustFix: [], problems: [], artifacts: {} }),
      commentOnEpic: () => ({ status: 0 }),
      commentOnIssue: () => ({ status: 0 }),
      supervisor: {
        ...supervisor,
        onLaneBlocked: (context) => supervisor.onLaneBlocked({
          ...context,
          runAgent: async ({ streamPath }) => {
            writeFileSync(streamPath, `${JSON.stringify({ type: "result", subtype: "success", result: `\`\`\`json\n${JSON.stringify(verdict)}\n\`\`\`` })}\n`);
            return { status: 0, timedOut: false };
          },
        }),
        onEpicEnded: async () => null,
      },
      ...rest,
    });
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
  return { built, notes };
};

const lifecycles = (state) => Object.fromEntries(Object.entries(state.tasks).map(([id, task]) => [id, task.lifecycle]));

test("the riverbend#166 verdict (no-op-ticket, high, wake-human) ends 166 no-op and returns 170 to pending", { timeout: 60_000 }, async (t) => {
  const fx = makeRepo(t);
  const { notes } = await runEpic(fx, { verdict: RIVERBEND_166, explicitTaskId: "166" });
  const state = readState(fx.repo);
  assert.deepEqual(lifecycles(state), { 166: "no-op", 170: "pending" });
  assert.equal(state.tasks["170"].blockedBy, undefined);
  assert.ok(notes.some((title) => /#166 needed no change/.test(title)), notes.join("\n"));
  assert.ok(!notes.some((title) => /#166 is blocked/.test(title)), "a released task is not announced as blocked");
});

test("a verdict below high confidence leaves the lane blocked", { timeout: 60_000 }, async (t) => {
  const fx = makeRepo(t);
  await runEpic(fx, { verdict: { ...RIVERBEND_166, confidence: "medium" } });
  assert.deepEqual(lifecycles(readState(fx.repo)), { 166: "blocked", 170: "blocked" });
});

test("a human marks the blocked task no-op with evidence, and the relaunch builds its dependant", { timeout: 60_000 }, async (t) => {
  const fx = makeRepo(t);
  await runEpic(fx, { verdict: { ...RIVERBEND_166, confidence: "medium" } });

  const marked = spawnSync(process.execPath, [AFK, "reset", "--no-op", "166", `--evidence=${EVIDENCE}`], { cwd: fx.repo, encoding: "utf8" });
  assert.equal(marked.status, 0, marked.stdout + marked.stderr);
  const state = readState(fx.repo);
  assert.deepEqual(lifecycles(state), { 166: "no-op", 170: "pending" });
  assert.equal(state.tasks["166"].noOp.evidence, EVIDENCE);
  assert.ok(Date.parse(state.tasks["166"].noOp.at));

  const { built } = await runEpic(fx, { verdict: RIVERBEND_166 });
  assert.deepEqual(built, ["170"], "the no-op task is not built again");
  const after = readState(fx.repo);
  assert.deepEqual(lifecycles(after), { 166: "no-op", 170: "passed" });
  assert.equal(after.tasks["166"].noOp.evidence, EVIDENCE, "the evidence survives the relaunch");
  assert.match(fx.git("log", "--format=%s"), /^afk: update task status \(.*\b166 no-op\b/m, "--take-over reads the ruling from this commit");
  assert.ok(renderCloseout(DAG, after, null, null).includes(`| no-op, evidence: <${EVIDENCE}> |`));
});

for (const [name, verified] of [["unverified", false], ["verified", true]]) {
  test(`a no-op ruling on a failed merge survives the relaunch when its retained lane is ${name}`, { timeout: 60_000 }, async (t) => {
    const fx = makeRepo(t);
    await runEpic(fx, {
      explicitTaskId: "166",
      builder: async ({ task, worktree }) => {
        writeFileSync(join(worktree, `${task.id}.txt`), "x\n");
        execFileSync("git", ["add", "-A"], { cwd: worktree });
        execFileSync("git", ["commit", "-qm", task.id], { cwd: worktree });
        const commitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: worktree, encoding: "utf8" }).trim();
        return { outcome: "ready_to_integrate", commitSha, verification: { checks: [] } };
      },
      integrate: async ({ onPid }) => {
        const integrationBase = fx.git("rev-parse", "HEAD").trim();
        onPid(null, integrationBase);
        return { outcome: "integration_failed", integrationBase, verification: { checks: [] } };
      },
    });
    assert.equal(readState(fx.repo).tasks["166"].lifecycle, "integration_failed");
    const lane = fx.git("rev-parse", "afk/task-166").trim();
    if (verified) {
      const note = JSON.stringify({ agentExitCode: 0, producedFiles: ["166.txt"], checks: [{ command: "true", code: 0 }] });
      fx.git("notes", `--ref=${laneVerificationRef("166")}`, "add", "-f", "-m", note, lane);
    }

    const marked = spawnSync(process.execPath, [AFK, "reset", "--no-op", "166", `--evidence=${EVIDENCE}`], { cwd: fx.repo, encoding: "utf8" });
    assert.equal(marked.status, 0, marked.stdout + marked.stderr);

    const { built } = await runEpic(fx, {});
    const after = readState(fx.repo);
    assert.deepEqual(built, ["170"], "the no-op task is not built again");
    assert.deepEqual(lifecycles(after), { 166: "no-op", 170: "passed" });
    assert.equal(after.tasks["166"].noOp.evidence, EVIDENCE);
    assert.equal(fx.git("rev-parse", "afk/task-166").trim(), lane, "the retained lane is kept");
    assert.ok(!fx.git("ls-tree", "--name-only", "HEAD").split("\n").includes("166.txt"), "the retained lane is not merged");
  });
}

const resetIn = (t, tasks, args, { dag = DAG, locked = false } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-no-op-reset-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".afk"));
  const path = join(dir, ".afk/state.json");
  const before = JSON.stringify({ tasks, dag });
  writeFileSync(path, before);
  if (locked) writeFileSync(join(dir, ".afk/orchestrator.lock"), "1");
  const result = spawnSync(process.execPath, [AFK, "reset", ...args], { cwd: dir, encoding: "utf8" });
  const after = readFileSync(path, "utf8");
  return { status: result.status, output: result.stdout + result.stderr, untouched: before === after, state: JSON.parse(after) };
};

test("afk reset --no-op refuses without changing state", (t) => {
  const blocked = { 166: { lifecycle: "blocked" }, 170: { lifecycle: "blocked", blockedBy: "166" } };
  const evidence = `--evidence=${EVIDENCE}`;
  const gateDag = { tasks: [{ id: "166", dependsOn: [], gateAfter: true }] };
  for (const [name, tasks, args, reason, options] of [
    ["no evidence", blocked, ["--no-op", "166"], /--evidence=<url>/],
    ["empty evidence", blocked, ["--no-op", "166", "--evidence="], /--evidence=<url>/],
    ["evidence that is no link", blocked, ["--no-op", "166", "--evidence=trust-me"], /--evidence=<url>/],
    ["evidence without --no-op", blocked, ["166", evidence], /--no-op/],
    ["--no-op with a value", blocked, ["--no-op=166", evidence], /--no-op <task-id>/],
    ["two tasks", blocked, ["--no-op", "166", "170", evidence], /one task/],
    ["all", blocked, ["--no-op", "all", evidence], /Unknown task: all/],
    ["an unknown task", blocked, ["--no-op", "999", evidence], /Unknown task: 999/],
    ["a passed task", { 166: { lifecycle: "passed" } }, ["--no-op", "166", evidence], /already passed/],
    ["verified work", { 166: { lifecycle: "ready_to_integrate" } }, ["--no-op", "166", evidence], /waiting to be merged/],
    ["an acceptance gate", { 166: { lifecycle: "pending" } }, ["--no-op", "166", evidence], /--accept=166/, { dag: gateDag }],
    ["a live run", blocked, ["--no-op", "166", evidence], /Stop it first/, { locked: true }],
  ]) {
    const result = resetIn(t, tasks, args, options);
    assert.notEqual(result.status, 0, `${name}: ${result.output}`);
    assert.match(result.output, reason, name);
    assert.ok(result.untouched, name);
  }
});

test("a plain reset takes the no-op ruling and its evidence back", (t) => {
  const noOp = { at: "2026-10-16T08:00:00.000Z", evidence: EVIDENCE };
  const { status, output, state } = resetIn(t, { 166: { lifecycle: "no-op", noOp } }, ["166"]);
  assert.equal(status, 0, output);
  assert.equal(state.tasks["166"].lifecycle, "pending");
  assert.equal(state.tasks["166"].noOp, undefined);
});

test("the supervisor's prompt names the no-op path", () => {
  const prompt = readFileSync(new URL("../prompts/supervisor.md", import.meta.url), "utf8");
  assert.match(prompt, /marks the task `no-op` and releases its dependants/);
  assert.match(prompt, /afk reset --no-op <id> --evidence=<url>/);
});
