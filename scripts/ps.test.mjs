import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";

import { etimeSeconds, gateLockReport, parseProcesses, phaseOf, readRun, renderReport, shortCommand } from "./ps.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const NOW = Date.parse("2026-12-08T13:30:00Z");

const PS_80 = [
  "98184     1    01:48:00 node /x/coduo-afk/afk.mjs epic 80 --base=main --worktree",
  "98187 98184    01:47:56 /usr/bin/node /x/coduo-afk/scripts/epic.mjs epic 80 --base=main --worktree",
  " 6805 98187    01:45:40 /usr/bin/node /x/coduo-afk/scripts/dashboard-server.mjs",
  "30040 98187       27:27 agent-verify-80 -p --output-format stream-json --verbose",
  "30100 30040       02:00 /bin/zsh -c rg foo",
  "  500     1  3-01:00:00 /sbin/launchd-helper",
].join("\n");

const closeoutState = (overrides = {}) => ({
  orchestratorPid: 98187,
  startedAt: "2026-12-08T10:14:45.419Z",
  updatedAt: "2026-12-08T13:02:10.315Z",
  activeWorkers: {},
  activeIntegrator: null,
  dashboard: { pid: 6805, port: 4436 },
  epicClose: { lifecycle: "open" },
  dag: { epic: { id: "80" }, branch: "feat/80", tasks: [{ id: "81", dependsOn: [] }, { id: "82", dependsOn: [] }] },
  tasks: { 81: { lifecycle: "passed" }, 82: { lifecycle: "passed" } },
  ...overrides,
});

const makeRoot = (state, log = "") => {
  const root = mkdtempSync(join(tmpdir(), "afk-ps-"));
  mkdirSync(join(root, ".afk"), { recursive: true });
  writeFileSync(join(root, ".afk", "state.json"), JSON.stringify(state));
  if (log) {
    writeFileSync(join(root, ".afk", "agent-auto.log"), log);
    const at = new Date(NOW - 25 * 60_000);
    utimesSync(join(root, ".afk", "agent-auto.log"), at, at);
  }
  return root;
};

const deps = (alivePids, ps = PS_80) => ({
  alive: (pid) => alivePids.includes(Number(pid)),
  processes: parseProcesses(ps),
  now: NOW,
});

test("etime parses mm:ss, hh:mm:ss and d-hh:mm:ss", () => {
  assert.equal(etimeSeconds("27:27"), 27 * 60 + 27);
  assert.equal(etimeSeconds("01:45:40"), 3600 + 45 * 60 + 40);
  assert.equal(etimeSeconds("3-01:00:00"), 3 * 86400 + 3600);
});

test("the incident: a live orchestrator whose log ends on a gate timeout is ALIVE in closeout review", () => {
  const root = makeRoot(closeoutState(), "AUTO: closeout tip `af89c9d4` gated: **yes**, and it TIMED OUT\n");
  try {
    const run = readRun(root, deps([98187, 6805, 30040, 30100]));
    assert.equal(run.status, "ALIVE");
    assert.equal(run.pid, 98187);
    assert.equal(run.epic, "80");
    assert.match(run.phase.label, /^closeout review/);
    assert.equal(run.phase.pid, 30040);
    assert.equal(run.phase.forS, 27 * 60 + 27);
    assert.match(run.log.line, /TIMED OUT/);
    assert.equal(run.log.ageS, 25 * 60);
    const text = renderReport({ runs: [run], gateLock: { status: "free" } }).join("\n");
    assert.match(text, /#80\s+ALIVE\s+pid 98187/);
    assert.match(text, /closeout review/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("descendants come from a ppid walk from the recorded pid, grandchildren included, strangers excluded", () => {
  const root = makeRoot(closeoutState());
  try {
    const run = readRun(root, deps([98187, 6805, 30040, 30100]));
    const pids = run.processes.map((p) => p.pid).sort((a, b) => a - b);
    assert.deepEqual(pids, [6805, 30040, 30100]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a recorded lane pid outside the orchestrator's tree (herdr) still prints, and names the phase", () => {
  const ps = `${PS_80}\n77001     1       05:00 agent-82 -p --output-format stream-json`;
  const state = closeoutState({
    activeWorkers: { 82: { taskId: "82", pid: 77001 } },
    tasks: { 81: { lifecycle: "passed" }, 82: { lifecycle: "running" } },
    epicClose: { lifecycle: "open" },
  });
  const root = makeRoot(state);
  try {
    const run = readRun(root, deps([98187, 77001], ps));
    assert.ok(run.processes.some((p) => p.pid === 77001 && p.role === "lane #82"));
    assert.equal(run.phase.label, "lanes #82");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("phase: integrator first, then lanes, then closeout fix, then waiting", () => {
  const procs = parseProcesses(PS_80);
  const tree = [];
  assert.equal(phaseOf(closeoutState({ activeIntegrator: { taskId: "81", pid: 1 }, activeWorkers: { 82: { pid: 2 } } }), tree).label, "integration #81");
  assert.equal(phaseOf(closeoutState({ activeWorkers: { 82: { pid: 2 }, 83: { pid: null } } }), tree).label, "lanes #82, #83");
  const fix = parseProcesses("84839 98187 03:00 agent-fix-80 -p");
  assert.equal(phaseOf(closeoutState(), fix).label, "closeout fix (agent-fix-80)");
  const gate = parseProcesses("90000 98187 03:00 /bin/bash ./scripts/check-factory");
  assert.match(phaseOf(closeoutState(), gate).label, /^closeout gate/);
  assert.equal(phaseOf(closeoutState({ epicClose: { lifecycle: "closed" } }), procs.slice(0, 0)).label, "closed");
});

test("EXITED: an orderly exit nulls the pid; the reason comes from state", () => {
  const root = makeRoot(closeoutState({ orchestratorPid: null, epicClose: { lifecycle: "closed" } }));
  try {
    const run = readRun(root, deps([]));
    assert.equal(run.status, "EXITED");
    assert.equal(run.reason, "epic closed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("DEAD: a recorded pid that no longer runs, with the state's age", () => {
  const root = makeRoot(closeoutState());
  try {
    const run = readRun(root, deps([], "  500     1  3-01:00:00 /sbin/launchd-helper"));
    assert.equal(run.status, "DEAD");
    assert.equal(run.stateAgeS, Math.round((NOW - Date.parse("2026-12-08T13:02:10.315Z")) / 1000));
    assert.match(renderReport({ runs: [run], gateLock: { status: "free" } }).join("\n"), /DEAD\s+pid 98187 recorded, not running/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a pid that started after the state's last write is reused, not alive", () => {
  const root = makeRoot(closeoutState({ updatedAt: "2026-12-08T13:20:00Z" }));
  try {
    const run = readRun(root, deps([98187], "98187     1       05:00 /usr/bin/python3 other.py"));
    assert.equal(run.status, "DEAD");
    assert.match(run.reason, /reused/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("gate lock: free, held by a live pid, stale", () => {
  assert.equal(gateLockReport(null, deps([])).status, "free");
  const holder = { pid: 98187, project: "coduo-swiftui-factory", epic: "80", kind: "fix", since: "2026-12-08T12:52:10Z" };
  const held = gateLockReport(holder, deps([98187]));
  assert.equal(held.status, "held");
  assert.equal(held.forS, Math.round((NOW - Date.parse(holder.since)) / 1000));
  assert.match(renderReport({ runs: [], gateLock: held }).join("\n"), /gate lock: held by coduo-swiftui-factory#80 \(fix gate, pid 98187/);
  assert.equal(gateLockReport(holder, deps([])).status, "stale");
});

test("--epic with no recorded run says state is not written yet and exits 1", () => {
  const cos = mkdtempSync(join(tmpdir(), "afk-ps-cos-"));
  const lock = mkdtempSync(join(tmpdir(), "afk-ps-lock-"));
  const cwd = mkdtempSync(join(tmpdir(), "afk-ps-cwd-"));
  try {
    writeFileSync(join(cos, "started-roots.json"), "[]");
    const result = spawnSync(process.execPath, [resolve(here, "ps.mjs"), "--epic=999"], {
      cwd, encoding: "utf8", env: { ...process.env, AFK_COS_ROOT: cos, AFK_GATE_LOCK_DIR: lock },
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /no state recorded for #999 yet/);
  } finally {
    for (const dir of [cos, lock, cwd]) rmSync(dir, { recursive: true, force: true });
  }
});

test("--epic finds an EXITED run through started-roots.json; --json prints the report", () => {
  const cos = mkdtempSync(join(tmpdir(), "afk-ps-cos-"));
  const lock = mkdtempSync(join(tmpdir(), "afk-ps-lock-"));
  const root = makeRoot(closeoutState({ orchestratorPid: null, dag: { epic: { id: "42" }, tasks: [] }, tasks: {} }));
  try {
    writeFileSync(join(cos, "started-roots.json"), JSON.stringify([root]));
    const out = execFileSync(process.execPath, [resolve(here, "ps.mjs"), "--epic=42", "--json"], {
      cwd: tmpdir(), encoding: "utf8", env: { ...process.env, AFK_COS_ROOT: cos, AFK_GATE_LOCK_DIR: lock },
    });
    const report = JSON.parse(out);
    assert.equal(report.runs.length, 1);
    assert.equal(report.runs[0].status, "EXITED");
    assert.equal(report.gateLock.status, "free");
  } finally {
    for (const dir of [cos, lock, root]) rmSync(dir, { recursive: true, force: true });
  }
});

test("without --epic, EXITED runs are left out and only live or recently dead runs print", () => {
  const cos = mkdtempSync(join(tmpdir(), "afk-ps-cos-"));
  const lock = mkdtempSync(join(tmpdir(), "afk-ps-lock-"));
  const exited = makeRoot(closeoutState({ orchestratorPid: null, dag: { epic: { id: "7" }, tasks: [] }, tasks: {} }));
  try {
    writeFileSync(join(cos, "started-roots.json"), JSON.stringify([exited]));
    const out = execFileSync(process.execPath, [resolve(here, "ps.mjs")], {
      cwd: tmpdir(), encoding: "utf8", env: { ...process.env, AFK_COS_ROOT: cos, AFK_GATE_LOCK_DIR: lock },
    });
    assert.doesNotMatch(out, /#7/);
    assert.match(out, /no live run/);
    assert.match(out, /gate lock: free/);
  } finally {
    for (const dir of [cos, lock, exited]) rmSync(dir, { recursive: true, force: true });
  }
});

test("EXITED prints the state's age so an old run does not read as this one", () => {
  const root = makeRoot(closeoutState({ orchestratorPid: null, epicClose: { lifecycle: "open" } }));
  try {
    const run = readRun(root, deps([]));
    assert.match(renderReport({ runs: [run], gateLock: { status: "free" } }).join("\n"), /EXITED\s+.*state written 28m ago/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--epic prints every recorded root with that epic number, across projects", () => {
  const cos = mkdtempSync(join(tmpdir(), "afk-ps-cos-"));
  const lock = mkdtempSync(join(tmpdir(), "afk-ps-lock-"));
  const one = makeRoot(closeoutState({ orchestratorPid: null, dag: { epic: { id: "1" }, tasks: [] }, tasks: {} }));
  const two = makeRoot(closeoutState({ orchestratorPid: null, dag: { epic: { id: "1" }, tasks: [] }, tasks: {} }));
  try {
    writeFileSync(join(cos, "started-roots.json"), JSON.stringify([one, two]));
    const report = JSON.parse(execFileSync(process.execPath, [resolve(here, "ps.mjs"), "--epic=1", "--json"], {
      cwd: tmpdir(), encoding: "utf8", env: { ...process.env, AFK_COS_ROOT: cos, AFK_GATE_LOCK_DIR: lock },
    }));
    assert.equal(report.runs.length, 2);
  } finally {
    for (const dir of [cos, lock, one, two]) rmSync(dir, { recursive: true, force: true });
  }
});

test("process names: role argv0, script under an interpreter, an agent's tool shell", () => {
  assert.equal(shortCommand("agent-fix-80 -p --output-format stream-json"), "agent-fix-80");
  assert.equal(shortCommand("/bin/bash ./scripts/check-factory"), "check-factory");
  assert.equal(shortCommand("/bin/zsh -c source /Users/x/.claude/shell-snapshots/snapshot-zsh-1.sh 2>/dev/null || true && eval 'x'"), "agent shell");
});
