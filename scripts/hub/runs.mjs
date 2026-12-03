import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { discoverDashboards } from "../dashboard-process.mjs";
import { cosRoot, nowMs, readEvents } from "../cos/store.mjs";

const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
};

const real = (path) => {
  try { return realpathSync(path); } catch { return resolve(path); }
};

const sweep = async (env) => {
  if (env.AFK_COS_PEERS) return readJson(env.AFK_COS_PEERS) ?? [];
  if (env.AFK_HUB_PEER_PORTS != null) {
    const ports = env.AFK_HUB_PEER_PORTS.split(",").map(Number).filter((port) => port > 0);
    return (await Promise.all(ports.map((port) => discoverDashboards({ start: port, span: 1 })))).flat();
  }
  return discoverDashboards();
};

export const storeRoots = (env = process.env) => {
  const root = cosRoot(env);
  if (!existsSync(root)) return [];
  const roots = [];
  for (const id of readdirSync(root).sort().reverse()) {
    const dir = join(root, id);
    const meta = readJson(join(dir, "run.json"));
    if (!meta) continue;
    for (const adopted of meta.adopted ?? []) if (adopted?.root) roots.push(adopted.root);
    for (const event of readEvents(dir).events) {
      if (event.kind === "checkin") for (const run of event.runs ?? []) if (run?.root) roots.push(run.root);
    }
  }
  return [...new Set([...roots, ...startedRoots(env)])];
};

const startedPath = (env) => join(cosRoot(env), "started-roots.json");
const startedRoots = (env) => {
  const roots = readJson(startedPath(env));
  return Array.isArray(roots) ? roots.filter((root) => typeof root === "string") : [];
};

export const recordStartedRoot = (root, env = process.env) => {
  if (!env.AFK_COS_ROOT && real(root).startsWith(real(tmpdir()))) return;
  const roots = startedRoots(env);
  if (roots.some((known) => real(known) === real(root))) return;
  mkdirSync(cosRoot(env), { recursive: true });
  writeFileSync(`${startedPath(env)}.${process.pid}.tmp`, `${JSON.stringify([...roots, root], null, 2)}\n`);
  renameSync(`${startedPath(env)}.${process.pid}.tmp`, startedPath(env));
};

const noDashboardPath = (env) => join(cosRoot(env), "no-dashboard.json");

const noDashboardRoots = (env) => {
  const roots = readJson(noDashboardPath(env));
  return Array.isArray(roots) ? roots.filter((root) => typeof root === "string") : [];
};

const writeNoDashboard = (roots, env) => {
  const path = noDashboardPath(env);
  mkdirSync(cosRoot(env), { recursive: true });
  writeFileSync(`${path}.${process.pid}.tmp`, `${JSON.stringify(roots, null, 2)}\n`);
  renameSync(`${path}.${process.pid}.tmp`, path);
};

export const recordNoDashboard = (root, env = process.env) => {
  const roots = noDashboardRoots(env).filter((known) => real(known) !== real(root));
  writeNoDashboard([...roots, root], env);
};

export const forgetNoDashboard = (root, env = process.env) => {
  const roots = noDashboardRoots(env);
  const kept = roots.filter((known) => real(known) !== real(root));
  if (kept.length !== roots.length) writeNoDashboard(kept, env);
};

export const epicId = (epic) => {
  const id = epic != null && typeof epic === "object" ? epic.id : epic;
  return id != null ? String(id) : null;
};

export const openGates = (state) => {
  const lifecycle = (id) => state?.tasks?.[id]?.lifecycle ?? "pending";
  const done = (id) => ["passed", "no-op"].includes(lifecycle(id));
  return (state?.dag?.tasks ?? [])
    .filter((task) => lifecycle(task.id) === "awaiting_acceptance"
      || (task.humanGated && lifecycle(task.id) === "pending" && (task.dependsOn ?? []).every(done)))
    .map((task) => String(task.id));
};

export const isLive = (run) => run?.status === "running" || run?.status === "no dashboard";

const CLOSED_KEPT_MS = 24 * 60 * 60 * 1000;

const PR_TTL_MS = 3 * 60 * 1000;
const prCache = new Map();

const ghPr = (root, branch, env) => new Promise((done) => {
  execFile("gh", ["pr", "view", branch, "--json", "state,number"], { cwd: root, env, timeout: 15000 }, (error, stdout) => {
    if (error) return done(null);
    try {
      const { state, number } = JSON.parse(stdout);
      done(state ? { state, number } : null);
    } catch { done(null); }
  });
});

export const endedPr = async (root, branch, env = process.env) => {
  if (!root || !branch) return null;
  const key = `${root}\0${branch}`;
  const hit = prCache.get(key);
  if (hit && (hit.pr?.state === "MERGED" || Date.now() - hit.at < PR_TTL_MS)) return hit.pr;
  const answer = await ghPr(root, branch, env);
  if (!answer) return null;
  const pr = ["MERGED", "CLOSED"].includes(answer.state) ? answer : null;
  prCache.set(key, { pr, at: Date.now() });
  return pr;
};

export const runId = (run) => `${run.project || basename(run.root || "") || "?"}#${run.epic ?? "?"}`;

export const listRuns = async (env = process.env) => {
  const found = (await sweep(env)).filter((peer) => peer?.root)
    .map((peer) => ({ ...peer, source: "peers" }));
  const seen = new Set(found.map((peer) => real(peer.root)));
  for (const root of storeRoots(env)) {
    if (seen.has(real(root))) continue;
    seen.add(real(root));
    const state = readJson(join(root, ".afk", "state.json"));
    const port = Number(state?.dashboard?.port);
    const recorded = {
      root,
      project: basename(root),
      epic: state?.dag?.epic ?? null,
      branch: state?.dag?.branch ?? null,
      status: "not answering",
      progress: null,
      counts: null,
    };
    if (!port) {
      const gates = openGates(state);
      const close = state?.epicClose;
      const closedMs = close?.lifecycle === "closed" ? Date.parse(close.closedAt ?? "") : NaN;
      const recentlyClosed = nowMs(env) - closedMs < CLOSED_KEPT_MS;
      if (state?.dashboardSkipped) found.push({ ...recorded, status: "no dashboard", port: null, source: "state.json" });
      else if (gates.length) found.push({ ...recorded, status: "waits for you", gates, port: null, source: "state.json" });
      else if (recentlyClosed) found.push({ ...recorded, status: "closed", port: null, source: "state.json" });
      continue;
    }
    const [answer] = await discoverDashboards({ start: port, span: 1 });
    found.push({ ...recorded, ...(answer ?? {}), root, port, source: "state.json" });
  }
  for (const root of noDashboardRoots(env)) {
    if (seen.has(real(root))) continue;
    seen.add(real(root));
    const state = readJson(join(root, ".afk", "state.json"));
    if (!state?.dashboardSkipped) continue;
    found.push({
      root,
      project: basename(root),
      epic: state.dag?.epic ?? null,
      branch: state.dag?.branch ?? null,
      status: "no dashboard",
      progress: null,
      counts: null,
      port: null,
      source: "state.json",
    });
  }
  const checked = await Promise.all(found.map(async (peer) => {
    if (peer.source !== "state.json" || !["waits for you", "not answering"].includes(peer.status)) return peer;
    const pr = await endedPr(peer.root, peer.branch, env);
    return pr ?{ ...peer, status: "closed", gates: [], pr, port: null } : peer;
  }));
  return checked.map((peer) => {
    const run = { ...peer, epic: epicId(peer.epic) };
    return { ...run, id: runId(run), dashboard: run.port ? `http://127.0.0.1:${run.port}/` : null };
  });
};
