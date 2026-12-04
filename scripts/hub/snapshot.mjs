import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { phaseOf } from "../dashboard-data.mjs";
import { lanesReport } from "../lanes.mjs";
import { collectUsage, loadUsageCache, monthStart, saveUsageCache, usageReport } from "../usage.mjs";
import { nowMs } from "../cos/store.mjs";
import { hubView } from "./page.mjs";
import { latestPlan, planChart, readActuals } from "./plan.mjs";
import { isLive, openGates } from "./runs.mjs";

export const NIGHT_LOG_KEPT = 50;
export const MAX_BYTES = 256 * 1024;
const LANES_DAYS = 7;
export const SPEND_STEP_MS = 30 * 60_000;
const WINDOW_MS = 24 * 3_600_000;

const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
};

export const docIdOf = (at) => new Date(at).toISOString().replace(/[-:]/g, "").slice(0, 13) + "Z";

const usageRow = ({ key, costUsd, messages, unpriced, live }) => ({ key, costUsd, messages, unpriced, live });

export const usageSummary = (report) => ({
  window: report.window,
  budgetUsd: report.budgetUsd,
  spentUsd: report.spentUsd,
  remainingUsd: report.remainingUsd,
  budgetShare: report.budgetShare,
  total: { ...usageRow(report.total), input: report.total.input, output: report.total.output, cacheRead: report.total.cacheRead, cacheWrite5m: report.total.cacheWrite5m, cacheWrite1h: report.total.cacheWrite1h },
  byProject: report.byProject.map(usageRow),
  byRole: report.byRole.map(usageRow),
});

const laneRow = ({ key, lanes, edited, peakShare, turns, toolCalls, contextBeforeEdit, costUsd }) =>
  ({ key, lanes, edited, peakShare, turns, toolCalls, contextBeforeEdit, costUsd });

export const lanesSummary = (report) => ({
  window: report.window,
  days: report.window.days,
  total: { ...laneRow({ key: "total", ...report.headline }), live: report.live.length },
  byProject: report.byProject.map(laneRow),
  byRole: report.byRole.map(laneRow),
});

const askRow = ({ id, title, why, options, rec, from, ts }) => ({ id, title, why: why ?? "", options: options ?? [], rec: rec ?? null, from: from ?? null, ts });

const TASK_STATUS = { done: "passed", review: "integrating", gate: "gate", failed: "failed", stale: "parked", waiting: "waiting" };
const taskStatus = (lifecycle, gated) => {
  const phase = phaseOf({ status: lifecycle });
  if (phase === "active") return lifecycle === "integrating" ? "integrating" : "building";
  if (phase === "waiting" && gated) return "gate";
  return TASK_STATUS[phase];
};

export const tasksOf = (state) => {
  const gated = new Set(openGates(state));
  return (state?.dag?.tasks ?? []).map((task) => ({
    id: String(task.id),
    title: task.title ?? "",
    status: taskStatus(state.tasks?.[task.id]?.lifecycle ?? "pending", gated.has(String(task.id))),
    after: (task.dependsOn ?? []).map(String),
  }));
};

const listed = (ids) => (ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

export const activityOf = (run, tasks) => {
  if (run.closedAt) return "closed";
  const ids = (status) => tasks.filter((task) => task.status === status).map((task) => task.id);
  const parts = [["building", ids("building")], ["integrating", ids("integrating")], ["parked at gate", ids("gate")]]
    .filter(([, list]) => list.length).map(([verb, list]) => `${verb} ${listed(list)}`);
  return parts.length ? parts.join(" · ") : run.status ?? "";
};

export const spendOf = (rows, run, since, at) => {
  const from = Math.floor(since / SPEND_STEP_MS) * SPEND_STEP_MS;
  const buckets = new Map();
  for (const row of rows) {
    if (row.project !== run.project || String(row.epicId) !== String(run.epic)) continue;
    for (const [start, usd] of Object.entries(row.buckets ?? {})) {
      const t = Number(start);
      if (t >= from && t < at) buckets.set(t, buckets.get(t) === null || usd == null ? null : (buckets.get(t) ?? 0) + usd);
    }
  }
  if (!buckets.size) return [];
  const upTo = (t) => [...buckets].reduce((sum, [start, usd]) => (start >= t ? sum : sum === null || usd === null ? null : sum + usd), 0);
  const points = [];
  for (let t = from; t < at; t += SPEND_STEP_MS) points.push({ at: new Date(t).toISOString(), usd: round(upTo(t)) });
  points.push({ at: new Date(at).toISOString(), usd: round(upTo(at)) });
  return points;
};
const round = (usd) => (usd === null ? null : Math.round(usd * 100) / 100);

const runRow = (run, { since, at, chart, usageRows }) => {
  const state = readJson(join(run.root, ".afk", "state.json"));
  const close = state?.epicClose;
  const planned = chart?.rows?.find((row) => row.runId === run.id) ?? null;
  const actual = planned?.actual ?? readActuals({ root: run.root, since, now: at });
  const closedAt = !isLive(run) && close?.lifecycle === "closed" ? close.closedAt ?? null : null;
  const tasks = tasksOf(state);
  return {
    id: run.id,
    project: run.project,
    epic: run.epic,
    branch: run.branch ?? null,
    status: run.status ?? null,
    progress: run.progress ?? null,
    counts: run.counts ?? null,
    gates: run.gates ?? [],
    pr: run.pr ?? null,
    deploy: run.deploy ?? null,
    fatal: run.fatal ?? null,
    closedAt,
    activity: activityOf({ ...run, closedAt }, tasks),
    tasks,
    planned: (planned?.planned ?? []).map(({ kind, label, start, end }) => ({ kind, label, start, end })),
    timeline: actual.bars,
    spend: spendOf(usageRows, run, since, at),
    maxParallel: actual.maxParallel ?? null,
  };
};

export const laneCapOf = (runs) => {
  const caps = runs.filter(isLive).map((run) => run.maxParallel);
  return caps.length && caps.every((cap) => Number.isInteger(cap)) ? caps.reduce((a, b) => a + b, 0) : null;
};

export const scopedRuns = (runs, cos) => {
  if (!cos) return runs;
  const refs = cos.meta?.epicRefs ?? [];
  const bare = (entry) => String(entry).replace(/^.*#/, "");
  const repoOf = (entry) => (/^[^/#\s]+\/[^#\s]+#/.test(String(entry)) ? String(entry).split("#")[0].split("/")[1] : null);
  const projects = new Map((cos.meta?.epics ?? []).map((entry) => [bare(entry), repoOf(entry)]));
  const inEpics = (run) => (refs.length
    ? refs.some((ref) => String(ref.epic) === String(run.epic) && (!ref.project || ref.project === run.project))
    : projects.has(String(run.epic)) && (!projects.get(String(run.epic)) || projects.get(String(run.epic)) === run.project));
  const roots = new Set((cos.meta?.adopted ?? []).map((entry) => entry?.root).filter(Boolean).map((root) => resolve(root)));
  const plan = latestPlan(cos.events ?? [])?.epics ?? [];
  return runs.filter((run) => isLive(run) || inEpics(run)
    || (run.root && roots.has(resolve(run.root)))
    || plan.some((row) => String(row.epic) === String(run.epic) && (!row.project || row.project === run.project)));
};

export const buildSnapshot = async (env = process.env) => {
  const hub = await hubView(env);
  const view = { ...hub, runs: scopedRuns(hub.runs, hub.cos) };
  const atMs = nowMs(env);
  const at = new Date(atMs).toISOString();
  const history = view.cos ?? (view.closedRun ? { id: view.closedRun.id } : null);
  const meta = view.cos?.meta ?? null;
  loadUsageCache();
  const now = new Date(atMs);
  const usageRows = collectUsage({ since: monthStart(now), now: atMs, bucketMs: SPEND_STEP_MS });
  const usage = usageSummary(usageReport({ month: true, now, rows: usageRows }));
  saveUsageCache();
  const since = Date.parse(meta?.startedAt ?? "") || atMs - WINDOW_MS;
  const chart = planChart({ cos: view.cos, runs: view.runs, now: atMs });
  const rows = view.runs.map((run) => runRow(run, { since, at: atMs, chart, usageRows }));
  const laneCap = laneCapOf(rows);
  const runs = rows.map(({ maxParallel, ...row }) => row);
  const unlaunched = (chart?.rows ?? []).filter((row) => !row.runId)
    .map((row) => ({ project: row.project ?? null, epic: String(row.epic), label: row.label ?? null, launch: row.launch ?? null, planned: row.planned.map(({ kind, label, start, end }) => ({ kind, label, start, end })) }));
  const lanes = lanesSummary(lanesReport({ days: LANES_DAYS, now: atMs }));
  return {
    at,
    mode: meta?.mode ?? null,
    cosRun: history ? { id: history.id, mode: meta?.mode ?? null, startedAt: meta?.startedAt ?? null, closed: !view.cos } : null,
    runs,
    ...(unlaunched.length ? { unlaunched } : {}),
    gates: runs.flatMap((run) => run.gates.map((task) => ({ project: run.project, epic: run.epic, task: String(task) }))),
    asks: [...view.questions, ...view.waiting].map(askRow),
    nightLog: view.nightLog.slice(0, NIGHT_LOG_KEPT).map(({ ts, kind, text }) => ({ ts, kind, text: text ?? "" })),
    usage,
    lanes,
    ...(laneCap != null ? { laneCap } : {}),
    ...(view.report ? { report: { id: view.report.id, summary: view.report.summary, sections: view.report.sections.map(({ key, text }) => ({ key, text })) } } : {}),
  };
};

const bytesOf = (doc) => Buffer.byteLength(JSON.stringify(doc));

const TRIM = [
  { key: "nightLog", what: "night-log entr", plural: ["y", "ies"] },
  { key: "spend", what: "spend point", plural: ["", "s"] },
  { key: "timeline", what: "timeline span", plural: ["", "s"] },
];

const oldestClosed = (list) => Math.max(0, list.findIndex((entry) => !entry.open));

export const fitSnapshot = (doc) => {
  const out = { ...doc, nightLog: [...doc.nightLog], runs: (doc.runs ?? []).map((run) => ({ ...run, spend: [...(run.spend ?? [])], timeline: [...(run.timeline ?? [])] })) };
  const dropped = { nightLog: 0, spend: 0, timeline: 0 };
  const lists = (key) => (key === "nightLog" ? [out.nightLog] : out.runs.map((run) => run[key]));
  let over = bytesOf(out) - MAX_BYTES + 1;
  for (const { key } of TRIM) {
    while (over > 0) {
      const list = lists(key).reduce((most, l) => (l.length > (most?.length ?? 0) ? l : most), null);
      if (!list) break;
      let freed = 0;
      while (list.length && freed < over) {
        freed += Buffer.byteLength(JSON.stringify(key === "nightLog" ? list.pop() : list.splice(oldestClosed(list), 1)[0])) + 1;
        dropped[key] += 1;
      }
      over = bytesOf(out) - MAX_BYTES + 1;
    }
  }
  if (over > 0) throw new Error(`the snapshot is ${bytesOf(out)} bytes with no night log, spend or timeline, over the ${MAX_BYTES}-byte cap`);
  return { doc: out, dropped };
};

export const droppedLines = (dropped) => TRIM.filter(({ key }) => dropped[key])
  .map(({ key, what, plural }) => `HUB: dropped the ${dropped[key]} oldest ${what}${plural[dropped[key] === 1 ? 0 : 1]} to keep the snapshot under ${MAX_BYTES / 1024} KB.`);
