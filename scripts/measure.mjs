import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { loadavg } from "node:os";
import { dirname, resolve } from "node:path";
import {
  checkFailed, ensureDir, failingTests, isMainModule, normalizeId, parseArgv, run, runnerRoot,
} from "./lib.mjs";
import { isBaselineInertPath } from "./sweep.mjs";
import { toolchainVersions } from "./toolchain.mjs";
import { depthsOf } from "./dashboard-data.mjs";
import { buildForecast, declaredGates } from "./forecast.mjs";

export const MEASURE_SCHEMA = 1;

export const measureRoot = () => (process.env.AFK_MEASURE_ROOT
  ? resolve(process.env.AFK_MEASURE_ROOT)
  : resolve(runnerRoot, "docs", "measure"));

export const measurePath = (project) => resolve(measureRoot(), `${project}.jsonl`);

export const gateEventsPath = (afkDir) => resolve(afkDir, "runs", "gate-events.jsonl");

export const stopRecordsPath = (afkDir) => resolve(afkDir, "runs", "stops.jsonl");

const closeMarkerPath = (afkDir) => resolve(afkDir, "runs", "measure-close.json");

export const measureProject = (root) => {
  const url = run("git remote get-url origin", { cwd: root });
  if (url.status !== 0) return null;
  const match = /github\.com[:/][^/]+\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.stdout.trim());
  return match?.[1] ?? null;
};

const say0 = (message) => console.log(message);

const readJson = (path) => {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

const readJsonl = (path) => {
  if (!existsSync(path)) return null;
  try {
    return readFileSync(path, "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  } catch {
    return null;
  }
};

const readJsonlSkippingBadLines = (path) => (existsSync(path)
  ? readFileSync(path, "utf8").split("\n").flatMap((line) => {
    try { return line.trim() ? [JSON.parse(line)] : []; } catch { return []; }
  })
  : null);

export const readGateEvents = (afkDir) => readJsonl(gateEventsPath(afkDir)) ?? [];

const appendRow = (path, row) => {
  ensureDir(dirname(path));
  appendFileSync(path, `${JSON.stringify(row)}\n`);
};

export const STOP_KINDS = {
  fatal: "fatal",
  halt: "halt",
  signal: "signal",
  humanGate: "human gate",
  redGate: "red gate halt",
  refused: "start refused",
  finished: "finished",
  unknown: "unknown",
};

export const NO_EXIT_RECORDED = "unknown (no exit recorded)";

export const readStopRecords = (afkDir) => (readJsonlSkippingBadLines(stopRecordsPath(afkDir)) ?? [])
  .filter((record) => Object.values(STOP_KINDS).includes(record?.kind) && Number.isFinite(Date.parse(record.at)));

const leftNoStopRecord = (previous, records) => (previous.launchedAt
  ? !records.some((record) => record.launchedAt === previous.launchedAt)
  : Boolean(previous.orchestratorPid));

export const runStopRecorder = ({ root, say = say0 }) => {
  const afkDir = resolve(root, ".afk");
  let launchedAt = null;
  let recorded = false;
  const append = (record) => {
    try {
      appendRow(stopRecordsPath(afkDir), { schema: MEASURE_SCHEMA, at: new Date().toISOString(), ...record });
    } catch (error) {
      say(`MEASURE: could not record why the run stopped (${error.message}).`);
    }
  };
  return {
    launched: ({ at, previous = null }) => {
      if (previous && leftNoStopRecord(previous, readStopRecords(afkDir))) {
        append({ launchedAt: previous.launchedAt ?? null, pid: previous.orchestratorPid ?? null, kind: STOP_KINDS.unknown, reason: NO_EXIT_RECORDED });
      }
      launchedAt = at;
    },
    stopped: (kind, reason = null) => {
      if (!launchedAt || recorded) return;
      recorded = true;
      append({ launchedAt, pid: process.pid, kind, reason });
    },
  };
};

const shas = (root) => {
  const result = run("git rev-parse HEAD HEAD^{tree}", { cwd: root });
  const [head = null, tree = null] = result.status === 0 ? result.stdout.trim().split("\n") : [];
  return { headSha: head, treeSha: tree };
};

const isCleanCheckout = (root) => {
  const status = run("git status --porcelain -z --no-renames --untracked-files=all", { cwd: root });
  return status.status === 0
    && status.stdout.split("\0").filter(Boolean).every((entry) => isBaselineInertPath(entry.slice(3)));
};

const commandRecord = (check) => ({
  command: check.command,
  startedAt: check.startedAt ?? null,
  durationMs: check.durationMs ?? null,
  code: check.code ?? null,
});

const gateCommandRecord = (check) => {
  const tests = checkFailed(check) ? failingTests(check.output) : [];
  return { ...commandRecord(check), ...(tests.length ? { failingTests: tests } : {}) };
};

export const recordGate = async (meta, runner = null) => {
  const startLoad = loadavg()[0];
  const cleanBefore = runner ? isCleanCheckout(meta.root) : null;
  const toolchain = runner ? meta.toolchain ?? toolchainVersions({ cwd: meta.root }) : null;
  const outcome = runner ? await runner() : null;
  try {
    const { root, kind, taskId = null, say = say0 } = meta;
    const afkDir = resolve(root, ".afk");
    const path = gateEventsPath(afkDir);
    const prior = readJsonl(path) ?? [];
    const attempt = meta.attempt ?? prior.filter((event) => event.kind === kind).length + 1;
    const at = new Date().toISOString();
    const lockWaitS = meta.lockWaitS ?? null;
    const quietWaitS = meta.quietWaitS ?? null;
    const base = { schema: MEASURE_SCHEMA, taskId: taskId == null ? null : String(taskId), attempt, at, ...shas(root) };
    const events = [];
    if (runner) {
      const ran = Array.isArray(outcome?.ran) ? outcome.ran.map(gateCommandRecord) : null;
      const skipped = Array.isArray(outcome?.skipped) ? outcome.skipped.map((check) => check.command) : [];
      events.push({
        ...base, kind, load1: startLoad, lockWaitS, quietWaitS, clean: cleanBefore && isCleanCheckout(root), toolchain,
        declared: meta.commands ?? ran?.map((check) => check.command) ?? null,
        commands: ran,
        ...(skipped.length ? { skipped } : {}),
      });
    } else {
      const reruns = new Map((meta.checkReruns ?? []).map((rerun) => [rerun.command, rerun]));
      const firstRun = (check) => {
        const rerun = reruns.get(check.command);
        return rerun
          ? { command: check.command, startedAt: rerun.firstStartedAt ?? null, durationMs: rerun.firstDurationMs ?? null, code: rerun.firstCode ?? null }
          : commandRecord(check);
      };
      const checks = (meta.checks ?? []).filter((check) => !check.skipped);
      const skipped = (meta.checks ?? []).filter((check) => check.skipped).map((check) => check.command);
      const firstLoad = checks[0] && reruns.has(checks[0].command)
        ? reruns.get(checks[0].command).firstLoad1 ?? null
        : checks[0]?.load1 ?? null;
      events.push({
        ...base, kind, load1: firstLoad, lockWaitS,
        declared: meta.commands ?? checks.map((check) => check.command),
        commands: checks.map(firstRun),
        ...(skipped.length ? { skipped } : {}),
      });
      for (const check of checks.filter((entry) => reruns.has(entry.command))) {
        events.push({
          ...base, kind: "recheck", load1: check.load1 ?? null,
          declared: [check.command],
          commands: [commandRecord(check)],
        });
      }
    }
    ensureDir(dirname(path));
    appendFileSync(path, events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  } catch (error) {
    (meta?.say ?? say0)(`MEASURE: could not record the ${meta?.kind ?? "gate"} event (${error.message}); the gate itself is unaffected.`);
  }
  return outcome;
};

const ratio = (part, whole) => (whole ? Math.round((part / whole) * 10_000) / 10_000 : null);

export const builderMeasures = (state) => {
  const tasks = Object.values(state?.tasks ?? {});
  const finished = tasks.flatMap((task) => task.builderRuns ?? []).filter((attempt) => attempt.outcome);
  const tried = tasks.filter((task) => (task.builderRuns ?? []).some((attempt) => attempt.attempt === 1 && attempt.outcome));
  const passedFirst = tried.filter((task) => task.builderRuns.some((attempt) => attempt.attempt === 1 && attempt.outcome === "ready_to_integrate"));
  return {
    builderOpusShare: finished.some((attempt) => !attempt.model)
      ? null
      : ratio(finished.filter((attempt) => /^claude-opus-/i.test(attempt.model)).length, finished.length),
    firstAttemptPassRate: ratio(passedFirst.length, tried.length),
  };
};

export const buildLaunchRow = ({ project, dag, config = {}, baseSha = null, at = new Date().toISOString(), release = null, forecast = null, state = null }) => {
  const tasks = (dag?.tasks ?? []).map((task) => ({ ...task, id: String(task.id) }));
  const depths = depthsOf(tasks);
  return {
    schema: MEASURE_SCHEMA,
    type: "launch",
    project,
    epicId: normalizeId(dag?.epic?.id ?? null),
    at,
    baseSha,
    humanGates: declaredGates({ tasks }),
    dagDepth: tasks.length ? Math.max(...depths.values()) + 1 : 0,
    rootWidth: tasks.filter((task) => !(task.dependsOn ?? []).length).length,
    laneCap: Math.max(1, Number(config?.maxParallel) || 1),
    runtime: config?.agent?.runtime ?? null,
    release: release && (release.task || release.accept?.length)
      ? { task: release.task ?? null, accept: release.accept ?? [] }
      : null,
    forecast: forecast ?? buildForecast({ spec: { tasks } }),
    ...builderMeasures(state),
  };
};

export const appendLaunchRow = ({ root, dag, config, release = null, forecast = null, state = null, say = say0 }) => {
  try {
    const project = measureProject(root);
    if (!project) {
      say("MEASURE: no GitHub origin remote, so no launch row was written.");
      return null;
    }
    const row = buildLaunchRow({ project, dag, config, baseSha: shas(root).headSha, release, forecast, state });
    appendRow(measurePath(project), row);
    return row;
  } catch (error) {
    say(`MEASURE: could not write the launch row (${error.message}); the run continues.`);
    return null;
  }
};

export const buildMergeRow = ({ project, epic, pr, mergeSha = null, mergedAt = null, delegatedGates = [], guards = [], probe = null, state = null }) => ({
  type: "merge",
  schema: MEASURE_SCHEMA,
  project,
  epic: normalizeId(epic),
  pr: Number(pr),
  mergeSha,
  mergedAt,
  by: "verb",
  delegatedGates,
  guards: guards.map((guard) => ({ name: guard.name, status: guard.status })),
  probe: { exit: probe?.exit ?? null, ms: probe?.ms ?? null },
  ...builderMeasures(state),
});

const commandsOf = (event) => JSON.stringify(event.declared ?? null);
const allGreen = (event) => Array.isArray(event.commands) && event.commands.length > 0
  && event.commands.every((check) => check.code === 0);
const red = (event) => Array.isArray(event.commands) && event.commands.some((check) => check.code != null && check.code !== 0);
const ms = (iso) => (iso ? Date.parse(iso) : NaN);

const gateMsOf = (events) => {
  const durations = events.flatMap((event) => (Array.isArray(event.commands) ? event.commands : [null]).map((check) => check?.durationMs));
  return durations.every((value) => typeof value === "number" && Number.isFinite(value))
    ? durations.reduce((total, value) => total + value, 0)
    : null;
};

export const gateFields = (events, decisions = []) => {
  if (!events) return { gateRuns: null, gateMs: null, repeats: null, falseReds: null, reds: null };
  const gateRuns = {};
  for (const event of events) gateRuns[event.kind] = (gateRuns[event.kind] ?? 0) + 1;
  let repeats = 0;
  const greens = [];
  for (const event of events) {
    if (!allGreen(event)) continue;
    if (greens.some((g) => g.treeSha && g.treeSha === event.treeSha && commandsOf(g) === commandsOf(event))) repeats += 1;
    greens.push(event);
  }
  let falseReds = 0;
  const reds = [];
  events.forEach((event, index) => {
    if (!red(event)) return;
    const failed = event.commands.find((check) => check.code !== 0 && check.code != null);
    const later = events.slice(index + 1).filter((next) => allGreen(next) && next.treeSha && next.treeSha === event.treeSha);
    const declared = Array.isArray(event.declared) ? event.declared : null;
    const tail = declared && declared.includes(failed.command)
      ? JSON.stringify(declared.slice(declared.indexOf(failed.command)))
      : null;
    const overturned = later.some((next) => commandsOf(next) === commandsOf(event)
      || (next.kind === "recheck" && next.taskId === event.taskId && commandsOf(next) === JSON.stringify([failed.command]))
      || (next.kind === "fix" && event.kind === "fix" && tail !== null && commandsOf(next) === tail));
    if (overturned) falseReds += 1;
    const decision = event.taskId ? decisions.find((entry) => entry.taskId === event.taskId) : null;
    reds.push({
      kind: event.kind, taskId: event.taskId ?? null, attempt: event.attempt ?? null,
      command: failed.command, code: failed.code, falseRed: overturned,
      classification: decision?.classification ?? null,
    });
  });
  return { gateRuns, gateMs: gateMsOf(events), repeats, falseReds, reds };
};

const readDecisions = (afkDir) => {
  const dir = resolve(afkDir, "supervisor");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const key of readdirSync(dir)) {
    const decision = readJson(resolve(dir, key, "decision.json"));
    if (decision) out.push({ taskId: key.replace(/-[^-]+$/, ""), classification: decision.classification ?? null });
  }
  return out;
};

const laneDirs = (afkDir) => {
  const runs = resolve(afkDir, "runs");
  if (!existsSync(runs)) return [];
  const out = [];
  for (const id of readdirSync(runs)) {
    let names;
    try {
      if (!statSync(resolve(runs, id)).isDirectory()) continue;
      names = readdirSync(resolve(runs, id));
    } catch { continue; }
    for (const name of names) {
      const match = /^(builder|integration)-(\d+)$/.exec(name);
      if (match) out.push({ taskId: id, kind: match[1], attempt: Number(match[2]), dir: resolve(runs, id, name) });
    }
  }
  return out.sort((a, b) => a.taskId.localeCompare(b.taskId) || a.kind.localeCompare(b.kind) || a.attempt - b.attempt);
};

const firstPhaseAt = (dir) => {
  const rows = readJsonl(resolve(dir, "phases.jsonl"));
  return rows?.[0]?.at ?? null;
};

const firstLoggedLaneStart = (afkDir, since, tasks) => {
  const path = resolve(afkDir, "agent-auto.log");
  if (!Number.isFinite(since) || !existsSync(path)) return null;
  const known = new Set(Object.keys(tasks ?? {}));
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^\[([^\]]+)\] AUTO: builder (\S+) attempt \d+ started/.exec(line);
    if (match && known.has(match[2]) && ms(match[1]) >= since) return match[1];
  }
  return null;
};

const stopsOf = (launches, events, close, records) => {
  if (!launches) return null;
  const stops = [];
  launches.forEach((launch, index) => {
    const next = launches[index + 1];
    const until = next ? ms(next.at) : Infinity;
    const window = (events ?? []).filter((event) => ms(event.at) >= ms(launch.at) && ms(event.at) < until);
    const last = window.at(-1);
    const record = records.find((entry) => ms(entry.at) >= ms(launch.at) && ms(entry.at) < until);
    const known = record && record.kind !== STOP_KINDS.unknown;
    const stoppedAt = known ? record.at : last?.at ?? launch.at;
    if (!next) {
      if (close?.lifecycle === "closed" || close?.closedAt || !close) return;
      const inferred = close.lifecycle === "awaiting_acceptance" ? STOP_KINDS.humanGate : STOP_KINDS.unknown;
      stops.push({ kind: record?.kind ?? inferred, at: stoppedAt, parkedMs: null });
      return;
    }
    const inferred = next.release ? STOP_KINDS.humanGate
      : last?.kind === "baseline" && red(last) ? STOP_KINDS.redGate
        : STOP_KINDS.unknown;
    stops.push({ kind: record?.kind ?? inferred, at: stoppedAt, parkedMs: Math.max(0, ms(next.at) - ms(stoppedAt)) });
  });
  return stops;
};

const closeoutFields = async (afkDir, epicId) => {
  const report = readJson(resolve(afkDir, "fixer", String(epicId ?? "epic"), "report.json"));
  if (!report) return null;
  const { partitionDeferred, partitionFixed } = await import("./fixer.mjs");
  const found = report.items?.length ?? (report.fixed?.length ?? 0) + (report.deferred?.length ?? 0);
  const fixedParts = partitionFixed(report);
  const deferredParts = partitionDeferred(report);
  const dropped = fixedParts.duplicates.length + deferredParts.noOp.length + deferredParts.duplicates.length;
  return { found, fixed: fixedParts.distinct.length, dropped, left: deferredParts.open.length };
};

const streamDurationMs = (text) => {
  let total = null;
  for (const line of text.split("\n")) {
    if (!line.includes('"result"')) continue;
    try {
      const event = JSON.parse(line);
      if (event.type === "result" && Number.isFinite(event.duration_ms)) total = (total ?? 0) + event.duration_ms;
    } catch {}
  }
  return total;
};

const modelOf = (text) => /"model":"(claude-[^"]+)"/.exec(text)?.[1] ?? null;

const laneFields = async (lanes, { project, epicId }) => {
  const { efficiency } = await import("./agent-stats.mjs");
  const { laneTranscripts, transcriptDurationMs } = await import("./usage.mjs");
  return lanes.map(({ taskId, kind, attempt, dir }) => {
    const empty = { taskId, kind, attempt, model: null, efficiency: null, durationMs: null };
    const path = resolve(dir, "stream.jsonl");
    try {
      if (existsSync(path)) {
        const text = readFileSync(path, "utf8");
        const stats = efficiency(text);
        return { ...empty, model: modelOf(text), efficiency: stats?.turns > 0 ? stats : null, durationMs: streamDurationMs(text) };
      }
      const files = laneTranscripts({ project, epicId, taskId, kind, attempt });
      if (!files.length) return empty;
      const text = files.map((file) => readFileSync(file, "utf8")).join("\n");
      const stats = efficiency(text);
      const durations = files.map(transcriptDurationMs);
      return {
        ...empty,
        model: modelOf(text),
        efficiency: stats?.turns > 0 ? stats : null,
        durationMs: durations.every(Number.isFinite) ? durations.reduce((a, b) => a + b, 0) : null,
      };
    } catch {
      return empty;
    }
  });
};

const usageFields = async ({ project, epicId }) => {
  if (epicId == null) return null;
  const { collectUsage } = await import("./usage.mjs");
  const rows = collectUsage({ match: (name) => name.includes(String(epicId)) })
    .filter((row) => row.epicId === String(epicId) && (!project || row.project === project));
  if (!rows.length) return null;
  const out = new Map();
  for (const row of rows) {
    const key = [row.role, row.taskId, row.attempt, row.model].join("|");
    const entry = out.get(key) ?? {
      role: row.role, taskId: row.taskId, attempt: row.attempt, model: row.model,
      tokens: { input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 }, costUsd: 0,
    };
    for (const k of Object.keys(entry.tokens)) entry.tokens[k] += row[k];
    entry.costUsd = row.costUsd == null || entry.costUsd == null ? null : entry.costUsd + row.costUsd;
    out.set(key, entry);
  }
  return [...out.values()];
};

const orchestratorLagFields = async (afkDir, epicId) => {
  try {
    const { mainCheckout } = await import("./runtime-herdr.mjs");
    const { epicLag } = await import("./orchestrator-lag.mjs");
    return epicLag({ log: resolve(afkDir, "agent-auto.log"), repo: mainCheckout(afkDir), epic: epicId });
  } catch {
    return null;
  }
};

export const buildCloseRow = async ({ afkDir, project, epicId = null, launchRows = null, at = new Date().toISOString() }) => {
  const state = readJson(resolve(afkDir, "state.json"));
  const id = normalizeId(epicId ?? state?.epic?.id ?? state?.epic ?? null);
  const events = readJsonl(gateEventsPath(afkDir));
  const close = state?.epicClose ?? null;
  const since = ms(state?.startedAt);
  const launches = launchRows
    ? launchRows.filter((row) => row.type === "launch" && row.epicId === id && !(ms(row.at) < since))
    : null;
  const lanes = laneDirs(afkDir);
  const integrationRetries = lanes.length || state
    ? lanes.filter((lane) => lane.kind === "integration" && lane.attempt > 1).map((lane) => ({
      taskId: lane.taskId,
      attempt: lane.attempt,
      passed: readJson(resolve(lane.dir, "verification.json"))?.passed ?? null,
    }))
    : null;
  const gates = new Set((state?.dag?.tasks ?? []).filter((task) => task.gateAfter || task.gate === "after").map((task) => String(task.id)));
  const starts = lanes.filter((lane) => lane.kind === "builder").map((lane) => firstPhaseAt(lane.dir)).filter(Boolean).sort();
  return {
    schema: MEASURE_SCHEMA,
    type: "close",
    project,
    epicId: id,
    at,
    outcome: close?.outcome ?? null,
    launches: launches ? launches.length : null,
    relaunches: launches ? Math.max(0, launches.length - 1) : null,
    runtime: launches?.at(-1)?.runtime ?? null,
    gateReleases: launches ? launches.filter((row) => row.release?.task).length : null,
    acceptances: close ? Object.keys(close.acceptances ?? {}).length + (close.voidedAcceptances?.length ?? 0) : null,
    stops: stopsOf(launches, events, close, readStopRecords(afkDir)),
    ...gateFields(events, readDecisions(afkDir)),
    integrationRetries,
    tasks: state?.tasks
      ? Object.entries(state.tasks).map(([taskId, task]) => {
        const verification = task.taskVerification ?? null;
        const noLane = gates.has(taskId) || ["pending", "blocked"].includes(task.lifecycle);
        const count = (value) => (value === 0 && !noLane ? null : value ?? null);
        return {
          taskId,
          builderAttempts: count(task.builderAttempt),
          integrationAttempts: count(task.integrationAttempt),
          lifecycle: task.lifecycle ?? null,
          agentDied: verification && verification.agentExitCode !== undefined
            ? verification.agentExitCode !== 0 || verification.timedOut === true
            : null,
        };
      })
      : null,
    closeout: await closeoutFields(afkDir, id),
    times: {
      launch: launches?.[0]?.at ?? state?.startedAt ?? null,
      firstLaneStart: starts[0] ?? firstLoggedLaneStart(afkDir, since, state?.tasks),
      prOpened: state?.prOpenedAt ?? null,
      closed: close?.closedAt ?? null,
    },
    lanes: await laneFields(lanes, { project, epicId: id }),
    usage: await usageFields({ project, epicId: id }),
    orchestratorLag: await orchestratorLagFields(afkDir, id),
  };
};

export const appendCloseRow = async ({ root, afkDir = resolve(root, ".afk"), epicId = null, project = undefined, once = false, mark = true, say = say0 }) => {
  try {
    const name = project === undefined ? measureProject(root) : project;
    if (!name) {
      say("MEASURE: no GitHub origin remote, so no close row was written.");
      return null;
    }
    const closedAt = readJson(resolve(afkDir, "state.json"))?.epicClose?.closedAt ?? null;
    if (once && (readJsonl(closeMarkerPath(afkDir)) ?? []).some((marker) => marker.closedAt === closedAt)) return null;
    const path = measurePath(name);
    const launchRows = readJsonlSkippingBadLines(path);
    const row = await buildCloseRow({ afkDir, project: name, epicId, launchRows });
    appendRow(path, row);
    if (mark) {
      try {
        appendRow(closeMarkerPath(afkDir), { closedAt });
      } catch {}
    }
    return row;
  } catch (error) {
    say(`MEASURE: could not write the close row (${error.message}); the close continues.`);
    return null;
  }
};

const cli = async () => {
  const parsed = parseArgv(process.argv.slice(2), ["project"], { command: "measure" });
  const [verb, path] = parsed.positional;
  if (verb !== "backfill" || !path) {
    console.log("usage: afk measure backfill <.afk folder or .afk/archive/epic-<id>> [--project=<name>]");
    return 1;
  }
  const afkDir = resolve(path);
  if (!existsSync(afkDir)) {
    console.log(`MEASURE: ${afkDir} does not exist.`);
    return 1;
  }
  const top = run("git rev-parse --show-toplevel", { cwd: afkDir });
  const project = parsed.flags.project || (top.status === 0 ? measureProject(top.stdout.trim()) : null);
  if (!project) {
    console.log("MEASURE: cannot tell which project this run belongs to; pass --project=<name>.");
    return 1;
  }
  const row = await appendCloseRow({ root: afkDir, afkDir, project, mark: false });
  if (!row) return 1;
  console.log(`MEASURE: close row for epic #${row.epicId ?? "?"} appended to ${measurePath(project)}`);
  return 0;
};

if (isMainModule(import.meta.url)) cli().then((code) => { process.exitCode = code; });
