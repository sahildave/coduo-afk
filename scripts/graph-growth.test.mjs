import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import { runAuto } from "./auto.mjs";
import { graphShapeHash } from "./epic.mjs";
import { freePort } from "./free-port.mjs";
import { readConfig, writeConfig } from "./test-helpers.mjs";

process.setMaxListeners(60);

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const fakeClaude = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-growth-bin-"));
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "claude"), 0o755);
  return bin;
})();

const task = (id, dependsOn = [], extra = {}) => ({ id, title: `Task ${id}`, body: "", dependsOn, ...extra });
const dagOf = (...tasks) => ({ epic: { id: "109", title: "Growing epic" }, branch: "main", tasks });

const FIRST = task("110");
const SECOND = task("111", ["110"]);
const WAITING = task("112", ["110"], { humanGated: true });
const ADDED = task("124", ["110", "111"]);
const STARTED = dagOf(FIRST, SECOND, WAITING);

const makeRepo = (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-growth-")));
  const repo = join(base, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t.t");
  git(repo, "config", "user.name", "t");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(repo, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] });
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  const before = process.env.AFK_WORKTREE_ROOT;
  process.env.AFK_WORKTREE_ROOT = join(base, "lanes");
  t.after(() => {
    if (before === undefined) delete process.env.AFK_WORKTREE_ROOT;
    else process.env.AFK_WORKTREE_ROOT = before;
    rmSync(base, { recursive: true, force: true });
  });
  return repo;
};

const statePath = (repo) => join(repo, ".afk", "state.json");
const stateOf = (repo) => JSON.parse(readFileSync(statePath(repo), "utf8"));
const logOf = (repo) => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");
const lifecycles = (state) => Object.fromEntries(Object.entries(state.tasks).map(([id, { lifecycle }]) => [id, lifecycle]));

const launch = async (repo, dag) => {
  const built = [];
  const previousPath = process.env.PATH;
  const previousPort = process.env.PORT;
  process.env.PATH = `${fakeClaude}:${previousPath}`;
  process.env.PORT = String(await freePort());
  try {
    const code = await runAuto({
      config: readConfig(repo),
      root: repo,
      interactive: false,
      dag,
      verify: async () => null,
      commentOnEpic: () => ({ status: 0 }),
      builder: async ({ task: { id }, worktree }) => {
        built.push(id);
        writeFileSync(join(worktree, `${id}.txt`), `${id}\n`);
        git(worktree, "add", `${id}.txt`);
        git(worktree, "commit", "-qm", `task ${id}`);
        return {
          outcome: "ready_to_integrate",
          commitSha: git(worktree, "rev-parse", "HEAD"),
          verification: { checks: [{ command: "true", code: 0 }] },
        };
      },
    });
    return { code, built };
  } finally {
    process.env.PATH = previousPath;
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
  }
};

const startedRun = async (t) => {
  const repo = makeRepo(t);
  const { built } = await launch(repo, STARTED);
  assert.deepEqual(built.sort(), ["110", "111"], "fixture precondition: both were built");
  assert.deepEqual(lifecycles(stateOf(repo)), { 110: "passed", 111: "passed", 112: "pending" });
  assert.equal(git(repo, "branch", "--list", "afk/task-*"), "", "fixture precondition: the passed lanes' branches are gone");
  return repo;
};

test("a task added on top of two passed tasks is seeded and built alone at the next launch", async (t) => {
  const repo = await startedRun(t);
  const before = stateOf(repo);
  const grown = dagOf(FIRST, SECOND, WAITING, ADDED);

  const { code, built } = await launch(repo, grown);

  assert.equal(code, 0, logOf(repo));
  assert.deepEqual(built, ["124"]);
  const after = stateOf(repo);
  assert.deepEqual(lifecycles(after), { 110: "passed", 111: "passed", 112: "pending", 124: "passed" });
  assert.deepEqual(after.tasks["110"], before.tasks["110"]);
  assert.deepEqual(after.tasks["111"], before.tasks["111"]);
  assert.equal(after.graphShapeHash, graphShapeHash(grown));
  assert.match(logOf(repo), /accepting the epic's new graph: it only adds task\(s\) 124/);
});

test("a graph that adds a task and also changes a recorded one is refused, and state is left alone", async (t) => {
  const repo = await startedRun(t);
  const recorded = readFileSync(statePath(repo), "utf8");
  const refused = {
    "a new edge into a passed task": [dagOf(FIRST, task("111", ["110", "124"]), WAITING, task("124")), /task 111 now depends on 110, 124 \(was 110\)/],
    "an edge between passed tasks removed": [dagOf(FIRST, task("111"), WAITING, ADDED), /task 111 now depends on nothing \(was 110\)/],
    "an edge out of a passed task removed": [dagOf(FIRST, SECOND, task("112", [], { humanGated: true }), ADDED), /task 112 now depends on nothing \(was 110\)/],
    "an edge out of a passed task added": [dagOf(FIRST, SECOND, task("112", ["110", "111"], { humanGated: true }), ADDED), /task 112 now depends on 110, 111 \(was 110\)/],
    "a passed task removed": [dagOf(FIRST, WAITING, task("124", ["110"])), /task 111 is no longer in the epic/],
    "a gate removed": [dagOf(FIRST, SECOND, task("112", ["110"]), ADDED), /task 112 is no longer human-gated/],
    "a review gate added": [dagOf(FIRST, task("111", ["110"], { gateAfter: true }), WAITING, ADDED), /task 111 now waits for acceptance/],
  };
  for (const [change, [dag, reason]] of Object.entries(refused)) {
    const { code, built } = await launch(repo, dag);
    assert.equal(code, 1, change);
    assert.deepEqual(built, [], change);
    assert.match(logOf(repo), reason, change);
    assert.equal(readFileSync(statePath(repo), "utf8"), recorded, change);
  }
});

test("a grown graph is refused when the recorded one is missing or is not the one its hash was taken from", async (t) => {
  const repo = await startedRun(t);
  const recorded = stateOf(repo);
  for (const dag of [undefined, dagOf(FIRST)]) {
    writeFileSync(statePath(repo), JSON.stringify({ ...recorded, dag }));
    const { code, built } = await launch(repo, dagOf(FIRST, SECOND, WAITING, ADDED));
    assert.equal(code, 1);
    assert.deepEqual(built, []);
    assert.match(logOf(repo), /is missing or does not match its own hash/);
    rmSync(join(repo, ".afk", "agent-auto.log"));
  }
});

test("a task added to an epic whose closeout already ran is refused, and state is left alone", async (t) => {
  const repo = await startedRun(t);
  const recorded = stateOf(repo);
  for (const lifecycle of ["closed", "awaiting_acceptance"]) {
    const closed = JSON.stringify({ ...recorded, epicClose: { ...recorded.epicClose, lifecycle } });
    writeFileSync(statePath(repo), closed);
    const { code, built } = await launch(repo, dagOf(FIRST, SECOND, WAITING, ADDED));
    assert.equal(code, 1, lifecycle);
    assert.deepEqual(built, [], lifecycle);
    assert.match(logOf(repo), /adds task\(s\) 124, but this run's epic is already/, lifecycle);
    assert.equal(readFileSync(statePath(repo), "utf8"), closed, lifecycle);
  }
});
