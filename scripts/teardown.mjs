import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { pidAlive } from "./dashboard-data.mjs";
import { shellQuote } from "./lib.mjs";

export const recordedLanePids = (state) => {
  const rows = Object.values(state?.activeWorkers ?? {})
    .filter((lane) => Number(lane?.pid) > 0)
    .map((lane) => ({ pid: Number(lane.pid), taskId: String(lane.taskId), role: "builder", worktree: lane.worktree ?? null }));
  const integrator = state?.activeIntegrator;
  if (Number(integrator?.pid) > 0)
    rows.push({ pid: Number(integrator.pid), taskId: String(integrator.taskId), role: "integrator", worktree: integrator.worktree ?? null });
  return [...new Map(rows.map((row) => [row.pid, row])).values()];
};

const recordedLaneStillOwns = (pid, worktree) => {
  if (!worktree) return false;
  const result = spawnSync("lsof", ["-a", "-d", "cwd", "-p", String(pid), "-Fn"], { encoding: "utf8" });
  if (result.status !== 0) return false;
  const cwd = String(result.stdout ?? "").split("\n").find((line) => line.startsWith("n"))?.slice(1);
  return cwd ? samePath(cwd, worktree) : false;
};

const signalLaneGroup = (pid, worktree, signal = "SIGTERM") => {
  const groupIsOurs = recordedLaneStillOwns(pid, worktree);
  process.kill(pid, signal);
  if (!groupIsOurs) return;
  try { process.kill(-pid, signal); } catch { /* group gone, or never ours */ }
};

const laneRunning = (pid) => {
  if (!pidAlive(pid)) return false;
  const state = spawnSync("ps", ["-o", "state=", "-p", String(pid)], { encoding: "utf8" });
  return !(state.status === 0 && /^\s*Z/.test(String(state.stdout ?? "")));
};

const SETTLE_MS = 1_000;
const SETTLE_STEP_MS = 50;
const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

export const teardownRecordedLanes = (
  state,
  { signalPid = signalLaneGroup, alive = laneRunning, settleMs = SETTLE_MS, teardown = null } = {},
) => recordedLanePids(state).map((lane) => {
  let signalError = null;
  try { signalPid(lane.pid, lane.worktree); } catch (error) { signalError = error; }
  const deadline = Date.now() + settleMs;
  let stillAlive = true;
  for (;;) {
    try { stillAlive = alive(lane.pid); } catch { stillAlive = true; }
    if (!stillAlive || Date.now() >= deadline) break;
    sleepSync(SETTLE_STEP_MS);
  }
  let hooks = [];
  if (teardown) try { hooks = teardown(lane) ?? []; } catch (error) { hooks = [{ command: "teardown", status: null, output: error.message }]; }
  return {
    ...lane,
    fate: signalError
      ? `signal failed: ${signalError.message}`
      : stillAlive ? "still running after SIGTERM" : "stopped after SIGTERM",
    teardown: hooks,
  };
});

const processCwds = () => {
  const out = String(spawnSync("lsof", ["-d", "cwd", "-Fpn"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout ?? "");
  const rows = [];
  let pid = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid) rows.push({ pid, cwd: line.slice(1) });
  }
  return rows;
};

const ancestorsOf = (pid) => {
  const parent = new Map();
  const out = String(spawnSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).stdout ?? "");
  for (const line of out.split("\n")) {
    const [child, ppid] = line.trim().split(/\s+/).map(Number);
    if (child) parent.set(child, ppid);
  }
  const chain = new Set([pid]);
  for (let at = parent.get(pid); at && !chain.has(at); at = parent.get(at)) chain.add(at);
  return chain;
};

export const stopProcessesUnder = (dirs, { selfPid = process.pid, settleMs = 3_000 } = {}) => {
  const real = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  const roots = dirs.filter(Boolean).map(real);
  if (!roots.length) return [];
  const spared = ancestorsOf(selfPid);
  const pids = [...new Set(processCwds()
    .filter(({ pid, cwd }) => !spared.has(pid) && roots.some((dir) => cwd === dir || cwd.startsWith(`${dir}/`)))
    .map(({ pid }) => pid))];
  const send = (pid, signal) => { try { process.kill(pid, signal); } catch { /* already gone */ } };
  for (const pid of pids) send(pid, "SIGTERM");
  const deadline = Date.now() + settleMs;
  let left = pids;
  while (left.length && Date.now() < deadline) {
    sleepSync(SETTLE_STEP_MS);
    left = left.filter(laneRunning);
  }
  for (const pid of left) send(pid, "SIGKILL");
  return pids;
};

const listWorktrees = (git, root) => {
  const rows = [];
  for (const line of String(git(root, "worktree list --porcelain").stdout ?? "").split("\n")) {
    if (line.startsWith("worktree ")) rows.push({ path: line.slice("worktree ".length).trim(), branch: null });
    else if (line.startsWith("branch ") && rows.length) rows[rows.length - 1].branch = line.slice("branch ".length).trim();
  }
  return rows;
};

const samePath = (a, b) => {
  const real = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  return real(a) === real(b);
};

export const removeWaveRefs = ({ git, root, branch = null, worktree = null, removeWorktree }) => {
  const ref = branch ? `refs/heads/${branch}` : null;
  const targets = new Set(worktree ? [worktree] : []);
  if (ref) for (const row of listWorktrees(git, root)) if (row.branch === ref) targets.add(row.path);

  const notes = [];
  for (const path of targets) {
    try { removeWorktree({ root, worktree: path, id: branch }); }
    catch (error) { notes.push(`could not remove worktree ${path}: ${error.message}`); }
  }
  git(root, "worktree prune");
  const registered = listWorktrees(git, root);
  const held = [...targets].filter((path) => registered.some((row) => samePath(row.path, path)));
  if (held.length) notes.push(`still registered as a worktree: ${held.join(", ")}`);

  let branchGone = true;
  if (branch) {
    const removal = git(root, `branch -D ${shellQuote(branch)}`);
    branchGone = git(root, `show-ref --verify --quiet ${shellQuote(ref)}`).status !== 0;
    if (!branchGone)
      notes.push(`\`git branch -D ${branch}\` did not remove it: ${(removal.stderr || removal.stdout || "").trim() || "it reported no error"}`);
  }
  return { worktreeGone: held.length === 0, branchGone, notes };
};
