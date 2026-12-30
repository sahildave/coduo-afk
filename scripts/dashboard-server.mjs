import { createServer } from "node:http";
import { Worker } from "node:worker_threads";
import {
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from "node:fs";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { format, parseStream, timeline } from "./agent-stats.mjs";
import { serveMachineView } from "./machine-views.mjs";
import { mirrorDirFor, startMirror } from "./dashboard-mirror.mjs";
import {
  COMPLETE_LIFECYCLES,
  mergeDashboardState,
  parseWorktrees,
  phaseCounts,
  pidAlive,
} from "./dashboard-data.mjs";
import {
  DASHBOARD_HOST,
  EXIT_PORT_IN_USE,
  dashboardUrl,
  derivedDashboardPort,
  discoverDashboards,
} from "./dashboard-process.mjs";

const runnerRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = process.cwd();
const PORT = Number(process.env.PORT || derivedDashboardPort(root));
const read = (path, base = root) => {
  try {
    return readFileSync(resolve(base, path), "utf8");
  } catch {
    return null;
  }
};
const json = (path) => {
  try {
    return JSON.parse(read(path));
  } catch {
    return null;
  }
};
const worktrees = () => {
  try {
    return parseWorktrees(
      execFileSync("git", ["worktree", "list", "--porcelain"], {
        cwd: root,
        encoding: "utf8",
      }),
      root,
    );
  } catch {
    return [];
  }
};

const projectName = () => basename(root);

const merged = () => {
  const state = json(".afk/state.json");
  if (!state?.dag) return null;
  return mergeDashboardState(
    {
      project: projectName(),
      ...state.dag,
      tasks: state.dag.tasks.map((task) => ({ ...task })),
    },
    state,
    worktrees(),
    undefined,
    liveStats(state),
  );
};

const liveStats = (state) => {
  const out = {};
  const add = (entry, kind) => {
    if (!entry?.taskId) return;
    const path = resolve(root, streamPath(entry.taskId, kind, entry.attempt));
    const raw = tail(path)?.text;
    if (!raw) return;
    const stats = parseStream(raw);
    let startedMs = null;
    try {
      const stat = statSync(path);
      startedMs = stat.birthtimeMs || stat.ctimeMs;
    } catch {}
    out[entry.taskId] = {
      kind,
      attempt: entry.attempt ?? null,
      elapsedMs: startedMs ? Date.now() - startedMs : null,
      turns: stats.turns,
      toolCalls: stats.toolCalls,
      contextTokens: stats.contextTokens,
      outputTokens: stats.outputTokens,
      model: stats.model,
      action: stats.activeAction || stats.lastActivity || "",
      rateLimited: Boolean(stats.rateLimit),
    };
  };
  for (const worker of Object.values(state.activeWorkers ?? {})) add(worker, "builder");
  add(state.activeIntegrator, "integration");
  return out;
};

const PANE_TAIL_LINES = 30;

const paneTail = async (paneId, lines = PANE_TAIL_LINES) => {
  const text = paneId ? await readPane(paneId) : null;
  return text ? text.split("\n").slice(-lines).join("\n") : null;
};

const activity = async () => {
  const state = json(".afk/state.json") ?? {};
  const parts = [
    `── orchestrator ──\n${read(".afk/agent-auto.log")?.split("\n").slice(-25).join("\n") || "(no runs yet)"}`,
  ];
  const body = async (raw, taskId, kind) => {
    if (raw) return timeline(raw) || "(waiting for output)";
    const pane = herdrPane(taskId, kind);
    const text = await paneTail(pane);
    return text
      ? `(herdr pane ${pane} — no stream on this runtime; last ${PANE_TAIL_LINES} lines)\n${text}`
      : "(waiting for output)";
  };
  for (const worker of Object.values(state.activeWorkers ?? {})) {
    const path = streamPath(worker.taskId, "builder", worker.attempt);
    const raw = read(path) ?? "";
    parts.push(
      `\n── builder ${worker.taskId} [pid ${worker.pid ?? "starting"}] ──\n${format(worker.taskId, parseStream(raw))}\n${await body(raw, worker.taskId, "builder")}`,
    );
  }
  const integrator = state.activeIntegrator;
  if (integrator) {
    const path = streamPath(integrator.taskId, "integration", integrator.attempt);
    const raw = read(path) ?? "";
    parts.push(
      `\n── integrator ${integrator.taskId} [pid ${integrator.pid ?? "starting"}] ──\n${format(`merge-${integrator.taskId}`, parseStream(raw))}\n${await body(raw, integrator.taskId, "integration")}`,
    );
  }
  if (state.integrationQueue?.length)
    parts.push(
      `\n── integration queue ──\n${state.integrationQueue.join(" → ")}`,
    );
  return parts.join("\n");
};

const streamPath = (taskId, kind, attempt) =>
  `.afk/runs/${taskId}/${kind}-${attempt}/stream.jsonl`;

const execFileAsync = promisify(execFile);
const HERDR_LINES = 400;

const herdrPane = (taskId, kind) => {
  const registry = json(".afk/herdr.json");
  if (!registry) return null;
  return (
    (kind === "builder"
      ? registry.tasks?.[taskId]?.paneId
      : registry.parentPaneId) ?? null
  );
};

const PANE_TTL_MS = 2_500;
const paneCache = new Map();
const readPane = async (paneId) => {
  const hit = paneCache.get(paneId);
  if (hit && Date.now() - hit.at < PANE_TTL_MS) return hit.text;
  let text = null;
  try {
    const { stdout } = await execFileAsync(
      "herdr",
      ["pane", "read", paneId, "--source", "recent", "--lines", String(HERDR_LINES), "--format", "text"],
      { timeout: 5_000, maxBuffer: 8 * 1024 * 1024 },
    );
    text = stdout.trim() || null;
  } catch {
    text = null;
  }
  paneCache.set(paneId, { at: Date.now(), text });
  return text;
};

const liveAttempt = (state, taskId) => {
  if (!pidAlive(state.orchestratorPid)) return null;
  const worker = Object.values(state.activeWorkers ?? {}).find(
    (entry) => entry.taskId === taskId,
  );
  if (worker) return { name: `builder-${worker.attempt}`, kind: "builder" };
  if (state.activeIntegrator?.taskId === taskId)
    return {
      name: `integration-${state.activeIntegrator.attempt}`,
      kind: "integration",
    };
  return null;
};

const TAIL_BYTES = 256 * 1024;
const ATTEMPT_RE = /^(builder|integration)-\d+$/;
const TASK_ID_RE = /^[A-Za-z0-9_-]+$/;
const runsDir = () => resolve(root, ".afk/runs");

const tail = (path, maxBytes = TAIL_BYTES) => {
  let fd;
  try {
    fd = openSync(path, "r");
  } catch {
    return null;
  }
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - maxBytes);
    const length = size - start;
    const buf = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const n = readSync(fd, buf, got, length - got, start + got);
      if (n <= 0) break;
      got += n;
    }
    let text = buf.subarray(0, got).toString("utf8");
    if (start > 0) {
      const nl = text.indexOf("\n");
      text = nl === -1 ? "" : text.slice(nl + 1);
    }
    return { text, truncated: start > 0, size };
  } finally {
    closeSync(fd);
  }
};

const NOT_AGENT_DIRS = new Set(["runs", "archive"]);
const ROLE_RE = /^[A-Za-z0-9_-]+$/;
const STREAM_RE = /^stream(-\d+)?\.jsonl$/;

const streamIn = (dir) => {
  let names;
  try {
    names = readdirSync(dir).filter((name) => STREAM_RE.test(name)).sort();
  } catch {
    return null;
  }
  const name = names.at(-1);
  if (!name) return null;
  try {
    return { path: resolve(dir, name), name, stat: statSync(resolve(dir, name)) };
  } catch {
    return null;
  }
};
const ARTIFACT_RE = /\.(json|md)$/;
const artifactsIn = (dir) => {
  let names;
  try {
    names = readdirSync(dir).filter(
      (name) => ARTIFACT_RE.test(name) && name !== "prompt.md",
    );
  } catch {
    return [];
  }
  return names
    .map((name) => {
      try {
        return { name, path: resolve(dir, name), stat: statSync(resolve(dir, name)) };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
};

const LIVE_WINDOW_MS = 90_000;

const roleRuns = () => {
  const base = resolve(root, ".afk");
  const out = [];
  let roles;
  try {
    roles = readdirSync(base, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const role of roles) {
    if (!role.isDirectory() || NOT_AGENT_DIRS.has(role.name)) continue;
    let runs;
    try {
      runs = readdirSync(resolve(base, role.name), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const run of runs) {
      if (!run.isDirectory()) continue;
      const dir = resolve(base, role.name, run.name);
      const stream = streamIn(dir);
      const artifacts = stream ? [] : artifactsIn(dir);
      if (!stream && !artifacts.length) continue;
      const newest = stream ?? artifacts[0];
      out.push({
        key: `${role.name}/${run.name}`,
        role: role.name,
        id: run.name,
        bytes: newest.stat.size,
        updatedAt: new Date(newest.stat.mtimeMs).toISOString(),
        recent: Date.now() - newest.stat.mtimeMs < LIVE_WINDOW_MS,
      });
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
};

const roleLog = (key) => {
  const [role, id, ...rest] = String(key).split("/");
  const wellFormed =
    rest.length === 0
    && ROLE_RE.test(role ?? "")
    && !NOT_AGENT_DIRS.has(role)
    && TASK_ID_RE.test(id ?? "");
  if (!wellFormed) return { status: 400, body: { error: "invalid agent id" } };
  const base = resolve(root, ".afk");
  const dir = resolve(base, role, id);
  if (!dir.startsWith(base + sep)) return { status: 400, body: { error: "invalid agent id" } };
  const found = streamIn(dir);
  const stream = found && tail(found.path);
  if (!stream) {
    const artifacts = artifactsIn(dir);
    if (!artifacts.length)
      return { status: 404, body: { error: `nothing recorded for ${key}` } };
    const body = artifacts
      .map(
        (artifact) =>
          `── ${artifact.name} ──\n${tail(artifact.path, 8 * 1024)?.text?.trim() ?? ""}`,
      )
      .join("\n\n");
    return {
      status: 200,
      body: {
        id: key,
        attempts: [],
        attempt: "",
        truncated: false,
        bytes: artifacts.reduce((sum, artifact) => sum + artifact.stat.size, 0),
        finished: true,
        summary: `${key} — no stream; ${artifacts.length} artifact(s): ${artifacts.map((a) => a.name).join(", ")}`,
        timeline: body,
        output: "",
      },
    };
  }
  const stats = parseStream(stream.text);
  return {
    status: 200,
    body: {
      id: key,
      attempts: [],
      attempt: "",
      truncated: Boolean(stream.truncated),
      bytes: stream.size,
      finished: Boolean(stats.result),
      summary: format(key, stats),
      timeline: timeline(stream.text, 200) || "(waiting for output)",
      output: "",
    },
  };
};

const runDir = (id) => {
  if (!TASK_ID_RE.test(id)) return null;
  const base = runsDir();
  const dir = resolve(base, id);
  return dir.startsWith(base + sep) ? dir : null;
};

const phaseWalk = (dir, attempt) => {
  const raw = tail(resolve(dir, attempt, "phases.jsonl"), 64 * 1024);
  if (!raw?.text) return [];
  return raw.text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((entry) => entry?.at);
};

const taskLog = async (id, wanted) => {
  const dir = runDir(id);
  if (!dir) return { status: 400, body: { error: "invalid task id" } };
  let attempts;
  try {
    attempts = readdirSync(dir)
      .filter((name) => ATTEMPT_RE.test(name))
      .sort();
  } catch {
    return { status: 404, body: { error: `no runs recorded for ${id}` } };
  }
  if (!attempts.length)
    return { status: 404, body: { error: `no attempts recorded for ${id}` } };
  const mtime = (name) => {
    try {
      return statSync(resolve(dir, name, "stream.jsonl")).mtimeMs;
    } catch {
      try {
        return statSync(resolve(dir, name)).mtimeMs;
      } catch {
        return 0;
      }
    }
  };
  const newest = attempts.reduce((a, b) => (mtime(b) >= mtime(a) ? b : a));
  const attempt = attempts.includes(wanted) ? wanted : newest;
  const stream = tail(resolve(dir, attempt, "stream.jsonl"));
  const raw = stream?.text ?? "";
  const stats = raw ? parseStream(raw) : null;
  const label = `${attempt.startsWith("integration") ? "merge-" : ""}${id}`;
  const ended = tail(resolve(dir, attempt, "agent-output.log"), 16 * 1024)
    ?.text?.trim() ?? "";
  if (raw)
    return {
      status: 200,
      body: {
        id,
        attempts,
        attempt,
        truncated: Boolean(stream?.truncated),
        bytes: stream?.size ?? 0,
        summary: format(label, stats),
        phases: phaseWalk(dir, attempt),
        timeline: timeline(raw, 200) || "(waiting for output)",
        output: stats?.result ? ended : "",
      },
    };

  const state = json(".afk/state.json") ?? {};
  const live = liveAttempt(state, id);
  const pane = live?.name === attempt ? herdrPane(id, live.kind) : null;
  const scrollback = pane ? await readPane(pane) : null;
  const summary = scrollback
    ? `${label} [running] | herdr pane ${pane} — this runtime writes no stream, so this is the pane's last ${HERDR_LINES} lines`
    : ended
      ? `${label} [ended] | herdr lane — the pane is gone; this is the scrollback captured when the attempt finished`
      : format(label, null);
  return {
    status: 200,
    body: {
      id,
      attempts,
      attempt,
      truncated: false,
      bytes: 0,
      summary,
      phases: phaseWalk(dir, attempt),
      timeline: scrollback || ended || "(waiting for output)",
      output: scrollback && ended ? ended : "",
    },
  };
};

const RUNNING_LIFECYCLES = new Set(["running", "integrating"]);

const runStatus = (state) => {
  if (pidAlive(state.orchestratorPid)) return "running";
  const frozen = Object.values(state.tasks ?? {}).some((task) =>
    RUNNING_LIFECYCLES.has(task?.lifecycle),
  );
  return frozen ? "stale" : "idle";
};

const healthReport = () => {
  const state = json(".afk/state.json") ?? {};
  const tasks = state.dag?.tasks ?? [];
  return {
    ok: true,
    pid: process.pid,
    root,
    port: PORT,
    project: projectName(),
    epic: state.dag?.epic ?? null,
    branch: state.dag?.branch ?? null,
    status: runStatus(state),
    progress: {
      total: tasks.length,
      passed: tasks.filter(
        (task) => COMPLETE_LIFECYCLES.has(state.tasks?.[task.id]?.lifecycle),
      ).length,
    },
    counts: phaseCounts(
      state.dag
        ? mergeDashboardState({ ...state.dag, tasks: tasks.map((task) => ({ ...task })) }, state, [], pidAlive, {}).tasks
        : [],
    ),
  };
};

const PEERS_TTL_MS = 10_000;
let peersCache = { at: 0, value: [] };
const peers = async () => {
  if (Date.now() - peersCache.at < PEERS_TTL_MS) return peersCache.value;
  const found = await discoverDashboards();
  peersCache = {
    at: Date.now(),
    value: found.map((peer) => ({ ...peer, self: peer.port === PORT })),
  };
  return peersCache.value;
};

const handler = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const page = new URL(req.url, "http://localhost");
  if (page.pathname === "/" || page.pathname === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/html" });
    const html = read("scripts/dashboard.html", runnerRoot);
    res.end(page.searchParams.get("embed") === "1" ? html.replace("<body>", "<body data-embed>") : html);
  } else if (req.url === "/state" || req.url === "/manifest") {
    const data = merged();
    res.writeHead(data ? 200 : 404, { "Content-Type": "application/json" });
    res.end(data ? JSON.stringify(data) : '{"error":"not found"}');
  } else if (req.url === "/log") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end(await activity());
  } else if (req.url === "/agents") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(roleRuns()));
  } else if (req.url.startsWith("/agent-log")) {
    const query = new URL(req.url, "http://localhost").searchParams;
    const { status, body } = roleLog(query.get("id") ?? "");
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  } else if (req.url.startsWith("/task-log")) {
    const query = new URL(req.url, "http://localhost").searchParams;
    const { status, body } = await taskLog(
      query.get("id") ?? "",
      query.get("attempt") ?? "",
    );
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  } else if (serveMachineView(req, res)) {
  } else if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(healthReport()));
  } else if (req.url === "/peers") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(await peers()));
  } else {
    res.writeHead(404);
    res.end("not found");
  }
};

const okBody = ({ status, body }) => (status === 200 ? body : null);

const mirroredRun = async () => {
  const state = merged();
  return state && { health: healthReport(), state, log: await activity(), agents: roleRuns() };
};

const mirroredLogs = async ({ state, agents }) => {
  const tasks = {};
  for (const { id } of state.tasks) {
    const newest = okBody(await taskLog(id, ""));
    if (!newest) continue;
    const attempts = { [newest.attempt]: newest };
    for (const attempt of newest.attempts) attempts[attempt] ??= okBody(await taskLog(id, attempt));
    tasks[id] = { newest: newest.attempt, attempts };
  }
  return { tasks, agents: Object.fromEntries(agents.map(({ key }) => [key, okBody(roleLog(key))])) };
};

const LAST_COPY_MS = 4_000;
const mirrorRun = () => {
  const dir = mirrorDirFor();
  if (!dir) return;
  const mirror = startMirror({ dir, readRun: mirroredRun, readLogs: mirroredLogs });
  process.once("SIGTERM", () => {
    server.close();
    setTimeout(() => process.kill(process.pid, "SIGKILL"), LAST_COPY_MS);
    mirror.finish().finally(() => process.exit(0));
  });
};

const server = createServer(handler);
server.on("error", (error) => {
  if (error.code !== "EADDRINUSE") throw error;
  console.error(`Dashboard: port ${PORT} is already in use.`);
  process.exit(EXIT_PORT_IN_USE);
});
server.listen(PORT, DASHBOARD_HOST, () => {
  console.log(`Dashboard: ${dashboardUrl(PORT)}`);
  mirrorRun();
  const lanes = JSON.stringify(new URL("./lanes.mjs", import.meta.url).href);
  const warm = new Worker(
    `import(${lanes}).then((m) => { m.lanesReport(); m.compareLanes(); }).catch(() => {});`,
    { eval: true },
  );
  warm.on("error", () => {});
  warm.unref();
});
