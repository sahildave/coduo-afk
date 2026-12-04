import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearWorkerPid, recordWorkerPid } from "./scheduler.mjs";
import { run, runAsync } from "./lib.mjs";
import { teardownRecordedLanes } from "./teardown.mjs";
import { teardownWorktree } from "./worktree.mjs";

const pgrep = (tag) => String(spawnSync("pgrep", ["-f", tag], { encoding: "utf8" }).stdout ?? "");

test("a lane pid is present while it runs and cleared when it ends", () => {
  const state = { tasks: { 58: { lifecycle: "running" } }, activeWorkers: { 58: { taskId: "58", pid: null } } };
  recordWorkerPid(state, "58", 4242);
  assert.equal(state.tasks[58].pid, 4242);
  assert.equal(state.activeWorkers[58].pid, 4242);
  clearWorkerPid(state, "58");
  assert.equal("pid" in state.tasks[58], false);
  assert.equal("58" in state.activeWorkers, false);
});

test("shutdown signals every recorded lane pid, builders and integrator alike", () => {
  const signalled = [];
  const state = {
    activeWorkers: { 58: { taskId: "58", pid: 4101 }, 59: { taskId: "59", pid: 4102 } },
    activeIntegrator: { taskId: "57", pid: 4103 },
  };
  const fates = teardownRecordedLanes(state, {
    signalPid: (pid) => { signalled.push(pid); throw new Error("kill ESRCH"); },
    settleMs: 0,
  });
  assert.deepEqual(signalled, [4101, 4102, 4103]);
  assert.deepEqual(fates.map((row) => row.role), ["builder", "builder", "integrator"]);
  assert.deepEqual(fates.map((row) => row.fate), [
    "signal failed: kill ESRCH",
    "signal failed: kill ESRCH",
    "signal failed: kill ESRCH",
  ]);
});

test("a lane that honours SIGTERM is reported stopped, not still running", async () => {
  const tag = `afk-teardown-stopped-${process.pid}`;
  let pid = null;
  const call = runAsync(`exec node -e 'setTimeout(()=>{},60000)' ${tag}`, {
    onSpawn: (child) => { pid = child.pid; },
  });
  await new Promise((done) => setTimeout(done, 750));

  const fates = teardownRecordedLanes({ activeWorkers: { "01": { taskId: "task-01", pid } } });
  const survivors = pgrep(tag).trim().split("\n").filter(Boolean);
  run(`pkill -9 -f ${tag} || true`);
  assert.deepEqual(survivors, [], "fixture precondition: the lane really was stopped");
  assert.deepEqual(fates.map((row) => row.fate), ["stopped after SIGTERM"]);
  await call;
});

test("a lane that ignores SIGTERM is still reported as running", async () => {
  const tag = `afk-teardown-deaf-${process.pid}`;
  let pid = null;
  const call = runAsync(
    `exec node -e 'process.on("SIGTERM",()=>{});setTimeout(()=>{},60000)' ${tag}`,
    { onSpawn: (child) => { pid = child.pid; } },
  );
  await new Promise((done) => setTimeout(done, 750));

  const fates = teardownRecordedLanes({ activeWorkers: { "01": { taskId: "task-01", pid } } });
  run(`pkill -9 -f ${tag} || true`);
  assert.deepEqual(fates.map((row) => row.fate), ["still running after SIGTERM"]);
  await call;
});

test("the leader is signalled before its group, so a successful kill is never reported as a failure", async () => {
  const tag = `afk-teardown-order-${process.pid}`;
  const worktree = mkdtempSync(join(tmpdir(), "afk-teardown-order-"));
  let pid = null;
  const call = runAsync(`node -e 'setTimeout(()=>{},60000)' ${tag} & wait`, {
    cwd: worktree,
    onSpawn: (child) => { pid = child.pid; },
  });
  const settle = () => new Promise((done) => setTimeout(done, 1_000));
  await settle();

  const signalled = [];
  const real = process.kill;
  process.kill = function spy(target, signal) {
    if (signal !== 0) signalled.push(target);
    return real.call(process, target, signal);
  };
  let fates;
  try {
    fates = teardownRecordedLanes({ activeWorkers: { "01": { taskId: "task-01", pid, worktree } } });
  } finally {
    process.kill = real;
  }

  assert.deepEqual(
    signalled,
    [pid, -pid],
    "the group was signalled before the leader that lives inside it",
  );
  assert.equal(fates[0].fate.startsWith("signal failed"), false, fates[0].fate);
  run(`pkill -9 -f ${tag} || true`);
  rmSync(worktree, { recursive: true, force: true });
  await call;
});

test("tearing down a lane reaps the grandchildren it forked, not just its leader", async () => {
  const tag = `afk-teardown-test-${process.pid}`;
  const worktree = mkdtempSync(join(tmpdir(), "afk-teardown-reap-"));
  let pid = null;
  const call = runAsync(`node -e 'setTimeout(()=>{},60000)' ${tag} & wait`, {
    cwd: worktree,
    onSpawn: (child) => { pid = child.pid; },
  });
  const settle = () => new Promise((done) => setTimeout(done, 1_500));
  const survivors = () =>
    pgrep(tag)
      .trim().split("\n").filter(Boolean)
      .filter((row) => Number(row) !== pid);

  await settle();
  assert.equal(survivors().length, 1, "the forked grandchild should be running before teardown");

  teardownRecordedLanes({ activeWorkers: { "01": { taskId: "task-01", pid, worktree } } });
  await settle();

  const left = survivors();
  if (left.length) run(`pkill -9 -f ${tag} || true`);
  rmSync(worktree, { recursive: true, force: true });
  assert.deepEqual(left, [], `the lane's grandchildren outlived its teardown: ${left.join(", ")}`);
  await call;
});

test("a recorded pid recycled onto a stranger's group is not group-signalled (#95)", async () => {
  const tag = `afk-teardown-stranger-${process.pid}`;
  const strangerCwd = mkdtempSync(join(tmpdir(), "afk-teardown-stranger-"));
  const recordedWorktree = mkdtempSync(join(tmpdir(), "afk-teardown-lane-"));
  let pid = null;
  const call = runAsync(`node -e 'setTimeout(()=>{},60000)' ${tag} & wait`, {
    cwd: strangerCwd,
    onSpawn: (child) => { pid = child.pid; },
  });
  const settle = () => new Promise((done) => setTimeout(done, 1_500));
  const bystanders = () =>
    pgrep(tag)
      .trim().split("\n").filter(Boolean)
      .filter((row) => Number(row) !== pid);

  await settle();
  assert.equal(bystanders().length, 1, "the stranger's grandchild should be running before teardown");

  teardownRecordedLanes({ activeWorkers: { "01": { taskId: "task-01", pid, worktree: recordedWorktree } } });
  await settle();

  const left = bystanders();
  run(`pkill -9 -f ${tag} || true`);
  rmSync(strangerCwd, { recursive: true, force: true });
  rmSync(recordedWorktree, { recursive: true, force: true });
  assert.equal(left.length, 1, "a recycled-pid group signal reached and killed a stranger's process group member");
  await call;
});

test("a lane whose builder is killed still runs the project's teardown hook, in its worktree (#109)", async () => {
  const worktree = realpathSync(mkdtempSync(join(tmpdir(), "afk-teardown-hook-")));
  const log = join(worktree, "hook.log");
  const setup = { teardown: [`printf '%s' "$PWD" > hook.log; exit 3`] };
  const tag = `afk-teardown-hook-${process.pid}`;
  let pid = null;
  const call = runAsync(`exec node -e 'setTimeout(()=>{},60000)' ${tag}`, {
    onSpawn: (child) => { pid = child.pid; },
  });
  await new Promise((done) => setTimeout(done, 750));

  try {
    const fates = teardownRecordedLanes(
      { activeWorkers: { "01": { taskId: "task-01", pid, worktree } } },
      { teardown: (lane) => teardownWorktree({ worktree: lane.worktree, setup }) },
    );
    run(`pkill -9 -f ${tag} || true`);
    assert.equal(readFileSync(log, "utf8"), worktree, "the hook ran with the lane as $PWD");
    assert.deepEqual(fates.map((row) => row.fate), ["stopped after SIGTERM"]);
    assert.deepEqual(fates[0].teardown.map((hook) => hook.status), [3]);
  } finally {
    run(`pkill -9 -f ${tag} || true`);
    rmSync(worktree, { recursive: true, force: true });
    await call;
  }
});

test("a lane with no teardown hook configured is torn down exactly as before", () => {
  const fates = teardownRecordedLanes(
    { activeWorkers: { "01": { taskId: "task-01", pid: 4101 } } },
    { signalPid: () => { throw new Error("kill ESRCH"); }, settleMs: 0 },
  );
  assert.deepEqual(fates[0].teardown, []);
});
