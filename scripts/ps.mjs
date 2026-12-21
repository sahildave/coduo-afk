import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { cosRoot } from "./cos/store.mjs";
import { pidAlive } from "./dashboard-data.mjs";
import { gateLockPath, pidReused, readGateHolder } from "./gate-lock.mjs";
import { isMainModule, parseArgv } from "./lib.mjs";

const START_TOLERANCE_MS = 3_000;
const RECENT_DEAD_MS = 24 * 60 * 60 * 1000;
const INTERPRETERS = new Set(["node", "bash", "sh", "zsh", "python", "python3"]);

const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
};

export const etimeSeconds = (etime) => {
  const [days, clock] = String(etime).includes("-") ? String(etime).split("-") : [0, String(etime)];
  const parts = clock.split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  const [h, m, s] = parts;
  return Number(days) * 86400 + h * 3600 + m * 60 + s;
};

export const parseProcesses = (text) =>
  String(text).split("\n").map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, ppid, etime, args]) => ({ pid: Number(pid), ppid: Number(ppid), etimeS: etimeSeconds(etime), args }));

export const snapshotProcesses = () =>
  parseProcesses(spawnSync("ps", ["-axo", "pid=,ppid=,etime=,args="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).stdout ?? "");

export const shortCommand = (args) => {
  const tokens = String(args).split(/\s+/).filter(Boolean);
  const head = basename(tokens[0] ?? "?");
  if (head.startsWith("agent-")) return head;
  if (String(args).includes("/.claude/shell-snapshots/")) return "agent shell";
  if (INTERPRETERS.has(head)) {
    const rest = tokens.slice(1).filter((token) => !token.startsWith("-"));
    if (rest.length) return [basename(rest[0]), ...rest.slice(1)].join(" ").slice(0, 80);
  }
  return [head, ...tokens.slice(1)].join(" ").slice(0, 80);
};

export const duration = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d${Math.floor((s % 86400) / 3600)}h`;
};

const descendants = (processes, rootPid) => {
  const found = [];
  const queue = [Number(rootPid)];
  while (queue.length) {
    const parent = queue.shift();
    for (const child of processes.filter((p) => p.ppid === parent)) {
      if (found.some((p) => p.pid === child.pid)) continue;
      found.push(child);
      queue.push(child.pid);
    }
  }
  return found;
};

export const epicOf = (state) => {
  const epic = state?.dag?.epic ?? state?.epic ?? null;
  const id = epic && typeof epic === "object" ? epic.id : epic;
  return id == null ? null : String(id);
};

const recordedRoles = (state) => [
  ...Object.entries(state.activeWorkers ?? {}).map(([id, worker]) => ({ pid: worker?.pid, role: `lane #${id}` })),
  ...(state.activeIntegrator ? [{ pid: state.activeIntegrator.pid, role: `integrator #${state.activeIntegrator.taskId}` }] : []),
  ...(state.dashboard?.pid ? [{ pid: state.dashboard.pid, role: "dashboard" }] : []),
].filter((entry) => Number.isInteger(Number(entry.pid)) && Number(entry.pid) > 0);

export const phaseOf = (state, tree) => {
  if (state.activeIntegrator) {
    const pid = Number(state.activeIntegrator.pid) || null;
    return { label: `integration #${state.activeIntegrator.taskId}`, pid, forS: tree.find((p) => p.pid === pid)?.etimeS ?? null };
  }
  const lanes = Object.keys(state.activeWorkers ?? {});
  if (lanes.length) {
    const pids = lanes.map((id) => Number(state.activeWorkers[id]?.pid)).filter(Boolean);
    const oldest = tree.filter((p) => pids.includes(p.pid)).sort((a, b) => b.etimeS - a.etimeS)[0];
    return { label: `lanes ${lanes.map((id) => `#${id}`).join(", ")}`, pid: oldest?.pid ?? null, forS: oldest?.etimeS ?? null };
  }
  const close = state.epicClose?.lifecycle;
  if (close === "closed") return { label: "closed", pid: null, forS: null };
  const verify = tree.find((p) => shortCommand(p.args).startsWith("agent-verify-"));
  if (verify) return { label: `closeout review (${shortCommand(verify.args)})`, pid: verify.pid, forS: verify.etimeS };
  const fix = tree.find((p) => shortCommand(p.args).startsWith("agent-fix-"));
  if (fix) return { label: `closeout fix (${shortCommand(fix.args)})`, pid: fix.pid, forS: fix.etimeS };
  const tasks = state.dag?.tasks ?? [];
  const allPassed = tasks.length > 0 && tasks.every((task) => state.tasks?.[task.id]?.lifecycle === "passed");
  if (close === "open" && allPassed) {
    const dashboard = Number(state.dashboard?.pid);
    const gate = tree.filter((p) => p.pid !== dashboard).sort((a, b) => b.etimeS - a.etimeS)[0];
    if (gate) return { label: `closeout gate (${shortCommand(gate.args)})`, pid: gate.pid, forS: gate.etimeS };
    return { label: "closeout", pid: null, forS: null };
  }
  return { label: "idle", pid: null, forS: null };
};

const exitReason = (state) => {
  if (state.epicClose?.lifecycle === "closed") return "epic closed";
  if (state.fatal) return `fatal: ${state.fatal.message ?? state.fatal}`;
  const waiting = (lifecycle) => Object.entries(state.tasks ?? {}).filter(([, task]) => task?.lifecycle === lifecycle).map(([id]) => `#${id}`);
  const accept = waiting("awaiting_acceptance");
  if (accept.length) return `awaiting acceptance ${accept.join(", ")}`;
  const gated = (state.dag?.tasks ?? []).filter((task) => task.humanGated && state.tasks?.[task.id]?.lifecycle !== "passed").map((task) => `#${task.id}`);
  if (gated.length) return `waiting on human gate ${gated.join(", ")}`;
  return "stopped";
};

const lastLogLine = (root, now) => {
  const path = join(root, ".afk", "agent-auto.log");
  try {
    const lines = readFileSync(path, "utf8").split("\n").filter((line) => line.trim());
    const line = (lines.at(-1) ?? "").replace(/^\[[^\]]+\]\s*/, "").slice(0, 160);
    return { line, ageS: Math.round((now - statSync(path).mtimeMs) / 1000) };
  } catch {
    return null;
  }
};

export const readRun = (root, { alive = pidAlive, processes = snapshotProcesses(), now = Date.now() } = {}) => {
  const state = readJson(join(root, ".afk", "state.json"));
  if (!state) return null;
  const updatedMs = Date.parse(state.updatedAt ?? "");
  const run = {
    root,
    project: basename(root),
    epic: epicOf(state),
    branch: state.dag?.branch ?? state.branch ?? null,
    pid: Number(state.orchestratorPid) || null,
    stateAgeS: Number.isFinite(updatedMs) ? Math.round((now - updatedMs) / 1000) : null,
    log: lastLogLine(root, now),
  };
  if (!run.pid) return { ...run, status: "EXITED", reason: exitReason(state) };
  const own = processes.find((p) => p.pid === run.pid);
  if (!alive(run.pid)) return { ...run, status: "DEAD", reason: "not running" };
  if (own && Number.isFinite(updatedMs) && now - own.etimeS * 1000 > updatedMs + START_TOLERANCE_MS) {
    return { ...run, status: "DEAD", reason: `pid ${run.pid} reused by another process (${shortCommand(own.args)})` };
  }
  const tree = descendants(processes, run.pid);
  const roles = recordedRoles(state);
  const listed = [...tree];
  for (const { pid } of roles) {
    const process = processes.find((p) => p.pid === Number(pid));
    if (process && !listed.some((p) => p.pid === process.pid)) listed.push(process);
  }
  return {
    ...run,
    status: "ALIVE",
    upS: own?.etimeS ?? null,
    phase: phaseOf(state, listed),
    processes: listed.map((p) => ({
      pid: p.pid,
      forS: p.etimeS,
      command: shortCommand(p.args),
      role: roles.find((entry) => Number(entry.pid) === p.pid)?.role ?? null,
    })),
  };
};

export const gateLockReport = (holder, { alive = pidAlive, processes = snapshotProcesses(), now = Date.now() } = {}) => {
  if (!holder) return { status: "free" };
  const since = Date.parse(holder.since ?? "");
  const report = {
    project: holder.project ?? null,
    epic: holder.epic ?? null,
    kind: holder.kind ?? "gate",
    pid: Number(holder.pid) || null,
    since: holder.since ?? null,
    forS: Number.isFinite(since) ? Math.round((now - since) / 1000) : null,
  };
  const startedAt = (pid) => {
    const process = processes.find((p) => p.pid === Number(pid));
    return process ? now - process.etimeS * 1000 : null;
  };
  const live = alive(report.pid) && !pidReused(holder, startedAt);
  return { ...report, status: live ? "held" : "stale" };
};

const tilde = (path) => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path);

const runLines = (run) => {
  const name = `${run.project}#${run.epic ?? "?"}`;
  const written = run.stateAgeS == null ? "" : `state written ${duration(run.stateAgeS)} ago`;
  if (run.status === "EXITED") return [`${name}  EXITED  ${run.reason}, ${written}  ${tilde(run.root)}`];
  if (run.status === "DEAD") {
    const why = run.reason === "not running" ? `pid ${run.pid} recorded, not running` : run.reason;
    return [`${name}  DEAD  ${why} (${written})  ${tilde(run.root)}`];
  }
  const phase = run.phase;
  const lines = [
    `${name}  ALIVE  pid ${run.pid}${run.upS == null ? "" : ` (up ${duration(run.upS)})`}  ${tilde(run.root)}`,
    `  phase: ${phase.label}${phase.pid ? `, pid ${phase.pid}` : ""}${phase.forS == null ? "" : `, for ${duration(phase.forS)}`}`,
  ];
  if (run.log) lines.push(`  log ${duration(run.log.ageS)} ago: ${run.log.line}`);
  if (run.processes.length) {
    lines.push("  processes:");
    for (const p of run.processes) lines.push(`    ${String(p.pid).padStart(6)}  ${duration(p.forS).padStart(6)}  ${p.role ? `${p.role}: ` : ""}${p.command}`);
  }
  return lines;
};

const gateLines = (lock) => {
  if (lock.status === "free") return ["gate lock: free"];
  const who = `${lock.project ?? "?"}${lock.epic == null ? "" : `#${lock.epic}`}`;
  const held = `${who} (${lock.kind} gate, pid ${lock.pid}${lock.forS == null ? "" : `, for ${duration(lock.forS)}`}, since ${lock.since ?? "unknown"})`;
  return lock.status === "held"
    ? [`gate lock: held by ${held}`]
    : [`gate lock: stale, held by ${held}, pid not running; the next gate takes it over`];
};

export const renderReport = ({ runs, gateLock }) => [
  ...(runs.length ? runs.flatMap(runLines) : ["no live run"]),
  "",
  ...gateLines(gateLock),
];

const knownRoots = (cwd, env) => {
  const started = readJson(join(cosRoot(env), "started-roots.json"));
  const roots = Array.isArray(started) ? started.filter((root) => typeof root === "string") : [];
  return [...new Set([resolve(cwd), ...roots.map((root) => resolve(root))])];
};

export const collect = ({ epic = null, cwd = process.cwd(), env = process.env } = {}) => {
  const now = Date.now();
  const processes = snapshotProcesses();
  const deps = { alive: pidAlive, processes, now };
  const runs = knownRoots(cwd, env).map((root) => readRun(root, deps)).filter(Boolean)
    .filter((run) => (epic == null
      ? run.status === "ALIVE" || (run.status === "DEAD" && run.stateAgeS != null && run.stateAgeS * 1000 < RECENT_DEAD_MS)
      : run.epic === String(epic)));
  return { runs, gateLock: gateLockReport(readGateHolder(gateLockPath()), deps) };
};

const main = () => {
  let parsed;
  try { parsed = parseArgv(process.argv.slice(2), ["epic", "json"], { command: "ps" }); } catch (error) {
    console.log(`afk: ${error.message}`);
    return 1;
  }
  const epic = parsed.flags.epic ?? parsed.positional[0] ?? null;
  if (epic === true) {
    console.log("afk ps: --epic needs a number, e.g. --epic=80.");
    return 1;
  }
  const report = collect({ epic });
  if (parsed.flags.json) console.log(JSON.stringify(report, null, 2));
  else if (epic != null && report.runs.length === 0) {
    console.log(`no state recorded for #${epic} yet: a run still in plan review has none. Check the pid your launch recorded with kill -0.`);
    console.log(["", ...gateLines(report.gateLock)].join("\n"));
  } else console.log(renderReport(report).join("\n"));
  return epic != null && report.runs.length === 0 ? 1 : 0;
};

if (isMainModule(import.meta.url)) process.exitCode = main();
