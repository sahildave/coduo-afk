import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isMainModule, parseArgv } from "./lib.mjs";

export const PRICES = {
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-mythos-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1 },
  "claude-mythos-5": { input: 10, output: 50, cacheRead: 1 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-1": { input: 15, output: 75, cacheRead: 1.5 },
  "claude-opus-4": { input: 15, output: 75, cacheRead: 1.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-sonnet-4-5": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-sonnet-4": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
  "claude-3-5-haiku": { input: 0.8, output: 4, cacheRead: 0.08 },
};

export const DEFAULT_BUDGET_USD = 200;
export const budgetUsd = () => Number(process.env.AFK_USAGE_BUDGET_USD) || DEFAULT_BUDGET_USD;

export const priceOf = (model) => {
  const id = String(model ?? "").replace(/\[.*\]$/, "").replace(/-\d{8}$/, "");
  if (PRICES[id]) return PRICES[id];
  const key = Object.keys(PRICES).sort((a, b) => b.length - a.length).find((k) => id.startsWith(`${k}-`));
  return key ? PRICES[key] : null;
};

export const costOf = (model, t) => {
  const p = priceOf(model);
  if (!p) return null;
  return (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead
    + t.cacheWrite5m * p.input * 1.25 + t.cacheWrite1h * p.input * 2) / 1e6;
};

const ROLE_OPENINGS = [
  [/^You are the plan-reviewer/, "plan-review"],
  [/^You are the builder for exactly one/, "builder"],
  [/^You are a fresh merger agent/, "integration"],
  [/^You are the verifier for one/, "verifier"],
  [/^You are the fixer for one/, "fixer"],
  [/^You are the supervisor of one/, "supervisor"],
  [/^You are writing the reflection/, "reflect"],
  [/^Reply with the single word: OK/, "preflight"],
];
const LANE_POINTER = /Read the file (\S*?)\/\.afk\/runs\/([^/\s]+)\/([a-z-]+)-(\d+)\/prompt\.md/;

const TASK_ID_LINE = /^Task ID: (\S+)/m;

export const roleOf = (text) => {
  const body = String(text ?? "").replace(/<\/?pasted_content[^>]*>/g, "").trim();
  const lane = LANE_POINTER.exec(body);
  if (lane) return { role: lane[3], taskId: lane[2], attempt: Number(lane[4]), promptRoot: lane[1] };
  const hit = ROLE_OPENINGS.find(([re]) => re.test(body));
  const task = hit ? TASK_ID_LINE.exec(body) : null;
  return { role: hit ? hit[1] : "unknown", taskId: task ? task[1] : null, attempt: null, promptRoot: null };
};

const splitEpicRepo = (name) => {
  const match = /^(.*)-(wave-\d+)-(.+)$/.exec(name) ?? /^(.*)-(\d+)-(.+)$/.exec(name);
  return match ? { project: stripHome(match[3]), epicId: match[2] } : null;
};
const stripHome = (repo) => repo.replace(/^Users-[^-]+-code-projects-/, "");

export const placeOf = (cwd, promptRoot = null) => {
  for (const path of [promptRoot, cwd]) {
    const epics = /\/\.afk-claude\/epics\/([^/]+)\/([^/]+)/.exec(path ?? "");
    if (epics) return { project: epics[2], epicId: /-(\d+|wave-\d+)$/.exec(epics[1])?.[1] ?? null };
  }
  const wt = /\/\.afk-claude\/worktrees\/([^/]+)/.exec(cwd ?? "");
  return (wt && splitEpicRepo(wt[1])) ?? { project: null, epicId: null };
};

const TEMP_DIR = /^\/(private\/)?(var\/folders|tmp)\//;
const RUNNER_PATH = /\/\.afk-claude\/(?:epics|worktrees)\/[\w.-]+(?:\/[\w.-]+)*/g;

export const placeOfSession = (cwd, first, promptRoot = null) => {
  const place = placeOf(cwd, promptRoot);
  if (place.project) return place;
  for (const [path] of String(first ?? "").matchAll(RUNNER_PATH)) {
    const p = placeOf(path);
    if (p.project) return p;
  }
  if (!cwd || TEMP_DIR.test(cwd) || cwd.includes("/.afk-claude/")) return { project: null, epicId: null };
  return { project: /\/code\/projects\/([^/]+)/.exec(cwd)?.[1] ?? basename(cwd), epicId: null };
};

const placeOfFolder = (folder) => splitEpicRepo(folder.replace(/^-/, "")) ?? { project: null, epicId: null };

const userText = (event) => {
  const content = event.message?.content;
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.filter((b) => b?.type === "text").map((b) => b.text).join("") : "";
};

const ZERO = () => ({ input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 });

const cache = new Map();

const USAGE_CACHE_VERSION = 1;
const USAGE_CACHE_DAYS = 62;
export const usageCachePath = () => process.env.AFK_USAGE_CACHE || join(homedir(), ".cache", "afk", "usage-cache.json");
const MESSAGE_KEYS = ["model", "at", "input", "output", "cacheRead", "cacheWrite1h", "cacheWrite5m"];

export const loadUsageCache = (path = usageCachePath()) => {
  try {
    const disk = JSON.parse(readFileSync(path, "utf8"));
    if (disk.version !== USAGE_CACHE_VERSION) return;
    for (const [file, { key, parsed }] of Object.entries(disk.rows)) {
      if (cache.has(file)) continue;
      const messages = new Map(parsed.messages.map(([id, ...values]) => [id, Object.fromEntries(MESSAGE_KEYS.map((k, i) => [k, values[i]]))]));
      cache.set(file, { key, parsed: { ...parsed, messages } });
    }
  } catch {}
};

export const saveUsageCache = (path = usageCachePath(), now = Date.now()) => {
  const rows = {};
  for (const [file, { key, parsed }] of cache) {
    if (now - parsed.mtimeMs > USAGE_CACHE_DAYS * 86_400_000) continue;
    rows[file] = { key, parsed: { ...parsed, messages: [...parsed.messages].map(([id, m]) => [id, ...MESSAGE_KEYS.map((k) => m[k])]) } };
  }
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ version: USAGE_CACHE_VERSION, rows }));
  } catch {}
};

export const parseTranscript = (path) => {
  let stat;
  try { stat = statSync(path); } catch { return null; }
  const key = `${stat.size}:${stat.mtimeMs}`;
  const hit = cache.get(path);
  if (hit?.key === key) return hit.parsed;
  const parsed = { first: null, cwd: null, sessionId: null, firstAt: null, lastAt: null, mtimeMs: stat.mtimeMs, messages: new Map() };
  let text;
  try { text = readFileSync(path, "utf8"); } catch { return null; }
  for (const line of text.split("\n")) {
    if (!line) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    parsed.cwd ??= e.cwd ?? null;
    parsed.sessionId ??= e.sessionId ?? e.session_id ?? null;
    if (e.timestamp) { parsed.firstAt ??= e.timestamp; parsed.lastAt = e.timestamp; }
    if (e.type === "user" && parsed.first == null && !e.isMeta) {
      const t = userText(e);
      if (t.trim()) parsed.first = t;
    }
    const usage = e.type === "assistant" ? e.message?.usage : null;
    if (!usage || e.message?.model === "<synthetic>") continue;
    const id = e.message?.id ?? `${path}:${parsed.messages.size}`;
    const split = usage.cache_creation;
    const write = usage.cache_creation_input_tokens ?? 0;
    const write1h = split ? split.ephemeral_1h_input_tokens ?? 0 : 0;
    parsed.messages.set(id, {
      model: e.message?.model ?? "unknown",
      at: e.timestamp ?? null,
      input: usage.input_tokens ?? 0,
      output: usage.output_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      cacheWrite1h: write1h,
      cacheWrite5m: Math.max(0, write - write1h),
    });
  }
  cache.set(path, { key, parsed });
  return parsed;
};

export const transcriptsRoot = () => resolve(process.env.AFK_TRANSCRIPTS_ROOT || join(homedir(), ".claude", "projects"));

export const afkFolders = (root = transcriptsRoot(), match = () => true) => {
  let names;
  try { names = readdirSync(root); } catch { return []; }
  return names.filter((name) => name.includes("afk-claude-epics") && match(name)).map((name) => join(root, name));
};

const heads = new Map();
const HEAD_CHUNK = 65_536;
const HEAD_MAX = 4 * 1024 * 1024;

export const headOf = (path) => {
  const hit = heads.get(path);
  if (hit?.first != null) return hit;
  let fd;
  try { fd = openSync(path, "r"); } catch { return { first: null, cwd: null }; }
  const out = { first: null, cwd: null };
  try {
    let pending = "", pos = 0;
    const buf = Buffer.alloc(HEAD_CHUNK);
    while (pos < HEAD_MAX) {
      const n = readSync(fd, buf, 0, HEAD_CHUNK, pos);
      if (!n) break;
      pos += n;
      const lines = (pending + buf.toString("utf8", 0, n)).split("\n");
      pending = lines.pop();
      for (const line of lines) {
        let e;
        try { e = JSON.parse(line); } catch { continue; }
        out.cwd ??= e.cwd ?? null;
        if (e.type === "user" && !e.isMeta && userText(e).trim()) { out.first = userText(e); heads.set(path, out); return out; }
      }
    }
  } finally { closeSync(fd); }
  heads.set(path, out);
  return out;
};

const isAfkFolder = (name) => name.includes("afk-claude-epics");

export const afkSessionFiles = (root = transcriptsRoot(), match = () => true, since = null) => {
  const out = [];
  let folders;
  try { folders = readdirSync(root); } catch { return out; }
  for (const name of folders) {
    if (!match(name)) continue;
    const folder = join(root, name);
    let files;
    try { files = readdirSync(folder); } catch { continue; }
    for (const file of files) {
      if (!file.endsWith(".jsonl")) continue;
      const path = join(folder, file);
      if (since != null) {
        try { if (statSync(path).mtimeMs < since) continue; } catch { continue; }
      }
      if (!isAfkFolder(name) && roleOf(headOf(path).first).role === "unknown") continue;
      out.push({ folder, path, parent: null });
      const session = file.slice(0, -6);
      const sub = join(folder, session, "subagents");
      if (existsSync(sub)) {
        for (const child of readdirSync(sub)) if (child.endsWith(".jsonl")) out.push({ folder, path: join(sub, child), parent: session });
      }
    }
  }
  return out;
};

export const sessionFiles = (folder) => {
  const out = [];
  let names;
  try { names = readdirSync(folder); } catch { return out; }
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const session = name.slice(0, -6);
    out.push({ path: join(folder, name), parent: null });
    const sub = join(folder, session, "subagents");
    if (existsSync(sub)) {
      for (const child of readdirSync(sub)) if (child.endsWith(".jsonl")) out.push({ path: join(sub, child), parent: session });
    }
  }
  return out;
};

const LIVE_MS = 5 * 60_000;
const TOKEN_KEYS = ["input", "output", "cacheWrite5m", "cacheWrite1h", "cacheRead"];

export const collectUsage = ({ root = transcriptsRoot(), since = null, match, now = Date.now(), bucketMs = null } = {}) => {
  const seen = new Set();
  const rows = [];
  const all = afkSessionFiles(root, match);
  const files = [...all.filter((f) => !f.parent), ...all.filter((f) => f.parent)];
  const metas = new Map();
  for (const { folder, path, parent } of files) {
    if (since != null) {
      try { if (statSync(path).mtimeMs < since) continue; } catch { continue; }
    }
    const t = parseTranscript(path);
    if (!t) continue;
    const own = roleOf(t.first);
    const parentKey = parent && join(folder, parent);
    const meta = parent && metas.get(parentKey)
      ? { ...metas.get(parentKey), subagent: true }
      : (() => {
        const place = placeOfSession(t.cwd, t.first, own.promptRoot);
        const fallback = placeOfFolder(basename(folder));
        return { ...own, project: place.project ?? fallback.project, epicId: place.epicId ?? fallback.epicId, subagent: false };
      })();
    if (!parent) metas.set(join(folder, basename(path, ".jsonl")), meta);
    const byModel = new Map();
    for (const [id, m] of t.messages) {
      if (seen.has(id)) continue;
      if (since != null && m.at && Date.parse(m.at) < since) continue;
      seen.add(id);
      const sum = byModel.get(m.model) ?? { ...ZERO(), messages: 0 };
      for (const k of Object.keys(ZERO())) sum[k] += m[k];
      sum.messages++;
      if (bucketMs && m.at) {
        const bucket = Math.floor(Date.parse(m.at) / bucketMs) * bucketMs;
        if (Number.isFinite(bucket)) {
          const buckets = (sum.buckets ??= {});
          const usd = costOf(m.model, m);
          buckets[bucket] = buckets[bucket] === null || usd == null ? null : (buckets[bucket] ?? 0) + usd;
        }
      }
      byModel.set(m.model, sum);
    }
    for (const [model, sum] of byModel) {
      rows.push({
        file: path,
        sessionId: t.sessionId,
        role: meta.role,
        taskId: meta.taskId,
        attempt: meta.attempt,
        subagent: meta.subagent,
        project: meta.project ?? "unknown",
        epicId: meta.epicId ?? "unknown",
        model,
        firstAt: t.firstAt,
        lastAt: t.lastAt,
        live: now - t.mtimeMs < LIVE_MS,
        ...sum,
        costUsd: costOf(model, sum),
      });
    }
  }
  return rows;
};

export const transcriptDurationMs = (path) => {
  const t = parseTranscript(path);
  const ms = t && Date.parse(t.lastAt) - Date.parse(t.firstAt);
  return Number.isFinite(ms) ? ms : null;
};

export const laneTranscripts = ({ project, epicId, taskId, kind, attempt, root = transcriptsRoot() }) => {
  const epic = String(epicId ?? "");
  const out = [];
  for (const folder of afkFolders(root, (name) => !epic || name.includes(epic))) {
    for (const { path, parent } of sessionFiles(folder)) {
      if (parent) continue;
      const t = parseTranscript(path);
      const role = roleOf(t?.first);
      if (role.taskId !== String(taskId) || role.role !== kind || role.attempt !== attempt) continue;
      const place = placeOf(t.cwd, role.promptRoot);
      if (project && place.project && place.project !== project) continue;
      if (epic && place.epicId && place.epicId !== epic) continue;
      out.push({ path, firstAt: t.firstAt });
    }
  }
  return out.sort((a, b) => String(a.firstAt).localeCompare(String(b.firstAt))).map((x) => x.path);
};

const group = (rows, keyOf) => {
  const out = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    const g = out.get(key) ?? { key, ...ZERO(), messages: 0, costUsd: 0, unpriced: 0, live: false };
    for (const k of TOKEN_KEYS) g[k] += row[k];
    g.messages += row.messages;
    if (row.costUsd == null) g.unpriced += row.messages; else g.costUsd += row.costUsd;
    g.live ||= row.live;
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) => b.costUsd - a.costUsd);
};

export const monthStart = (now = new Date()) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);

export const usageReport = ({ month = true, now = new Date(), root, rows: given = null } = {}) => {
  const since = month ? monthStart(now) : null;
  const rows = given ?? collectUsage({ root, since, now: now.getTime() });
  const total = group(rows, () => "total")[0] ?? { key: "total", ...ZERO(), messages: 0, costUsd: 0, unpriced: 0 };
  const budget = budgetUsd();
  return {
    window: month ? { from: new Date(since).toISOString(), to: now.toISOString() } : { from: null, to: now.toISOString() },
    budgetUsd: budget,
    spentUsd: total.costUsd,
    remainingUsd: budget - total.costUsd,
    budgetShare: total.costUsd / budget,
    total,
    byRole: group(rows, (r) => r.role),
    byEpic: group(rows, (r) => `${r.project} #${r.epicId}`),
    byProject: group(rows, (r) => r.project),
    byModel: group(rows, (r) => r.model),
    byLane: group(rows.filter((r) => r.taskId), (r) => `${r.project} #${r.epicId} ${r.role} ${r.taskId}-${r.attempt}`),
    live: group(rows.filter((r) => r.live), (r) => `${r.project} #${r.epicId} ${r.role}${r.taskId ? ` ${r.taskId}-${r.attempt}` : ""}`),
  };
};

const DAY_MS = 86_400_000;
export const INSIGHT_WINDOW_DAYS = 30;
export const WEEK_DAYS = 7;

export const PROJECT_KINDS = {
  ui: ["atlas-workspace", "Lumina", "quillnote", "harbour", "atlas-central", "riverbend", "voice-studio", "fitnessapp", "coduo-swiftui-factory", "brightpath"],
  nonUi: ["afk-claude", "coduo-billing-infra"],
};
export const kindOf = (project) =>
  PROJECT_KINDS.ui.includes(project) ? "ui" : PROJECT_KINDS.nonUi.includes(project) ? "non-ui" : "unclassified";

export const SMALL_ROLES = ["plan-review", "preflight", "integration", "reflect", "fixer", "supervisor", "verifier"];

export const normaliseProject = (name) => {
  const p = String(name ?? "");
  if (p.includes("Lumina")) return "Lumina";
  if (/^[0-9a-f]{8,}$/.test(p) || /^\d+$/.test(p) || /^role-cwd-verify-/.test(p)
    || [".afk", "unknown", "wave-throwaway", "wave-fail", ""].includes(p)) return "other";
  return p;
};

const quantile = (sorted, q) => {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (i - lo);
};

const laneCosts = (rows, role) => {
  const lanes = new Map();
  for (const r of rows) {
    if (r.role !== role || !r.taskId) continue;
    const project = normaliseProject(r.project);
    const key = `${project}|${r.epicId}|${r.taskId}|${r.attempt}`;
    const lane = lanes.get(key) ?? { project, costUsd: 0 };
    lane.costUsd += r.costUsd ?? 0;
    lanes.set(key, lane);
  }
  return [...lanes.values()];
};

const laneStats = (lanes, budget) => {
  const byProject = new Map();
  for (const l of lanes) byProject.set(l.project, [...(byProject.get(l.project) ?? []), l.costUsd]);
  return [...byProject].map(([project, costs]) => {
    const sorted = costs.sort((a, b) => a - b);
    const median = quantile(sorted, 0.5);
    return { project, lanes: sorted.length, medianUsd: median, p90Usd: quantile(sorted, 0.9), lanesPerBudget: median > 0 ? Math.floor(budget / median) : null };
  }).sort((a, b) => b.lanes - a.lanes);
};

const sumCost = (rows, pred) => rows.reduce((s, r) => s + (pred(r) ? r.costUsd ?? 0 : 0), 0);

const workItems = (rows) => [
  ...SMALL_ROLES.map((role) => ({ id: `role:${role}`, label: `${role} (all projects)`, kind: "role", costUsd: sumCost(rows, (r) => r.role === role) })),
  ...PROJECT_KINDS.nonUi.map((project) => ({ id: `builders:${project}`, label: `${project} builders`, kind: "builders", costUsd: sumCost(rows, (r) => r.role === "builder" && normaliseProject(r.project) === project) })),
];

export const verdictOf = (share) => (share <= 1 ? "fits" : share <= 1.3 ? "borderline" : "does-not-fit");

export const usageInsights = ({ rows, weekRows = [], week = null, budget = budgetUsd(), now = new Date() }) => {
  const share = (cost) => (week && week.costUsd > 0 ? cost / week.costUsd : null);
  const weekItems = new Map(workItems(weekRows).map((i) => [i.id, i.costUsd]));
  const projects = new Map();
  for (const r of rows) {
    const p = normaliseProject(r.project);
    projects.set(p, (projects.get(p) ?? 0) + (r.costUsd ?? 0));
  }
  const weekProject = (p) => sumCost(weekRows, (r) => normaliseProject(r.project) === p);
  const byProject = [...projects].map(([project, costUsd]) => ({
    project, kind: project === "other" ? "other" : kindOf(project), costUsd,
    budgetShare: costUsd / budget, verdict: verdictOf(costUsd / budget),
    weekCostUsd: weekProject(project), weekShare: share(weekProject(project)),
  })).sort((a, b) => b.costUsd - a.costUsd);

  const items = workItems(rows).map((i) => ({ ...i, weekCostUsd: weekItems.get(i.id) ?? 0, weekShare: share(weekItems.get(i.id) ?? 0) }));
  const roles = items.filter((i) => i.kind === "role");
  const smallRoles = roles.reduce((s, i) => s + i.costUsd, 0);
  const smallRolesWeek = roles.reduce((s, i) => s + i.weekCostUsd, 0);

  const order = [...roles.sort((a, b) => a.costUsd - b.costUsd), ...items.filter((i) => i.kind === "builders").sort((a, b) => a.costUsd - b.costUsd)];
  const packed = [];
  const skipped = [];
  let used = 0;
  for (const item of order) {
    if (item.costUsd <= 0) continue;
    if (used + item.costUsd <= budget) { packed.push(item); used += item.costUsd; } else skipped.push(item);
  }
  const packedWeek = packed.reduce((s, i) => s + i.weekCostUsd, 0);
  return {
    window: { days: INSIGHT_WINDOW_DAYS, from: new Date(now.getTime() - INSIGHT_WINDOW_DAYS * DAY_MS).toISOString(), to: now.toISOString() },
    budgetUsd: budget,
    builderLanes: laneStats(laneCosts(rows, "builder"), budget),
    integrationLanes: laneStats(laneCosts(rows, "integration"), budget),
    byProject,
    nonUi: { items, smallRoles: { costUsd: smallRoles, weekCostUsd: smallRolesWeek, weekShare: share(smallRolesWeek) } },
    recommendation: { packed, skipped, usedUsd: used, leftUsd: budget - used, weekCostUsd: packedWeek, weekShare: share(packedWeek) },
    week,
  };
};

export const allTranscriptsRoot = () => resolve(process.env.AFK_ALL_TRANSCRIPTS_ROOT || process.env.AFK_TRANSCRIPTS_ROOT || join(homedir(), ".claude", "projects"));

const weekCache = new Map();
const usageLines = (path, stat) => {
  const key = `${stat.size}:${stat.mtimeMs}`;
  const hit = weekCache.get(path);
  if (hit?.key === key) return hit.messages;
  const messages = [];
  let text;
  try { text = readFileSync(path, "utf8"); } catch { return messages; }
  for (const line of text.split("\n")) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const usage = e.type === "assistant" ? e.message?.usage : null;
    if (!usage || e.message?.model === "<synthetic>") continue;
    const write = usage.cache_creation_input_tokens ?? 0;
    const write1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    messages.push({
      id: e.message?.id ?? `${path}:${messages.length}`, model: e.message?.model ?? "unknown", at: Date.parse(e.timestamp ?? "") || 0,
      input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0, cacheRead: usage.cache_read_input_tokens ?? 0,
      cacheWrite1h: write1h, cacheWrite5m: Math.max(0, write - write1h),
    });
  }
  weekCache.set(path, { key, messages });
  return messages;
};

export const claudeCodeWeek = ({ root = allTranscriptsRoot(), now = Date.now(), days = WEEK_DAYS } = {}) => {
  const since = now - days * DAY_MS;
  const seen = new Map();
  let folders;
  try { folders = readdirSync(root); } catch { folders = []; }
  let files = 0;
  for (const folder of folders) {
    for (const { path } of sessionFiles(join(root, folder))) {
      let stat;
      try { stat = statSync(path); } catch { continue; }
      if (stat.mtimeMs < since) continue;
      files++;
      for (const m of usageLines(path, stat)) if (m.at >= since && m.at <= now) seen.set(m.id, m);
    }
  }
  const tokens = ZERO();
  let costUsd = 0;
  let unpriced = 0;
  for (const m of seen.values()) {
    for (const k of TOKEN_KEYS) tokens[k] += m[k];
    const c = costOf(m.model, m);
    if (c == null) unpriced++; else costUsd += c;
  }
  return { days, from: new Date(since).toISOString(), to: new Date(now).toISOString(), files, messages: seen.size, unpriced, costUsd, tokens };
};

export const insightsReport = ({ now = new Date(), root, allRoot } = {}) => {
  const rows = collectUsage({ root, since: now.getTime() - INSIGHT_WINDOW_DAYS * DAY_MS, now: now.getTime() });
  const weekSince = now.getTime() - WEEK_DAYS * DAY_MS;
  const weekRows = collectUsage({ root, since: weekSince, now: now.getTime() });
  const week = claudeCodeWeek({ root: allRoot, now: now.getTime() });
  return usageInsights({ rows, weekRows, week, now });
};

const usd = (n) => `$${n.toFixed(2)}`;
const mtok = (n) => `${(n / 1e6).toFixed(2)}M`;

export const formatReport = (r) => {
  const lines = [];
  const scope = r.window.from ? `month to date (${r.window.from.slice(0, 10)} to ${r.window.to.slice(0, 10)})` : "all time";
  lines.push(`AFK usage, ${scope}, at API prices`);
  lines.push(`Spent ${usd(r.spentUsd)} of ${usd(r.budgetUsd)} budget (${(r.budgetShare * 100).toFixed(1)}%), ${usd(r.remainingUsd)} left`);
  const table = (title, groups, limit = 15) => {
    lines.push("", title);
    lines.push(`  ${"name".padEnd(44)} ${"cost".padStart(10)} ${"in".padStart(8)} ${"out".padStart(8)} ${"c.write".padStart(8)} ${"c.read".padStart(9)}`);
    for (const g of groups.slice(0, limit)) {
      lines.push(`  ${(String(g.key) + (g.live ? " *" : "")).slice(0, 44).padEnd(44)} ${usd(g.costUsd).padStart(10)} ${mtok(g.input).padStart(8)} ${mtok(g.output).padStart(8)} ${mtok(g.cacheWrite5m + g.cacheWrite1h).padStart(8)} ${mtok(g.cacheRead).padStart(9)}${g.unpriced ? `  (${g.unpriced} msgs unpriced)` : ""}`);
    }
    if (groups.length > limit) lines.push(`  ... ${groups.length - limit} more (--json for all)`);
  };
  table("By role", r.byRole);
  table("By model", r.byModel);
  table("By project", r.byProject);
  table("By epic", r.byEpic);
  table("By lane (one row per attempt, most expensive first)", r.byLane, 25);
  table("Live now (* = transcript written in the last 5 min)", r.live);
  return lines.join("\n");
};

if (isMainModule(import.meta.url)) {
  let parsed;
  try { parsed = parseArgv(process.argv.slice(2), ["month", "json"], { command: "usage" }); } catch (error) {
    console.log(`afk: ${error.message}`);
    process.exit(1);
  }
  const report = usageReport({ month: Boolean(parsed.flags.month) });
  console.log(parsed.flags.json ? JSON.stringify(report, null, 2) : formatReport(report));
}
