import { spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { atomicWrite, flushNotifications, notify } from "./lib.mjs";

export const ATTEMPT_ENV = "AFK_RESTART_ATTEMPT";
export const PREDECESSOR_ENV = "AFK_RESTART_OF";
export const ROOT_ENV = "AFK_RESTART_ROOT";

export const EXIT_GRACE_MS = 2_000;
export const PREDECESSOR_WAIT_MS = 60_000;

export const restartBudget = (config) => {
  const value = config?.autoRestart;
  if (value === undefined || value === null) return 0;
  if (!Number.isInteger(value) || value < 0)
    throw new Error(`autoRestart must be a non-negative integer (the most restarts after a fatal), got ${JSON.stringify(value)}.`);
  return value;
};

export const normalizeFatal = (message) =>
  String(message ?? "")
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, "<time>")
    .replace(/(^|[\s'"`(\[=:])~?\/[^\s'"`)\],]*/g, "$1<path>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/gi, "<hex>")
    .replace(/\d+/g, "<n>")
    .trim();

export const restartDecision = ({ budget, attempt, fatal, previous }) => {
  if (!budget) return { restart: false, reason: null };
  if (attempt >= budget) return { restart: false, reason: `the auto-restart budget is spent (${attempt} of ${budget})` };
  if (previous && normalizeFatal(previous.message) === normalizeFatal(fatal.message))
    return { restart: false, reason: `the fatal repeated the one the last restart was for, so another restart would hit it again: ${fatal.message}` };
  return { restart: true, reason: null };
};

export const restartLines = (state) => {
  const record = state?.restart;
  const stopped = record?.stopped ? [`auto-restart stopped: ${record.stopped.reason}`] : [];
  if (!record?.attempt) return stopped;
  if (state.fatal) return [`restarted after fatal (${record.attempt} of ${record.budget})`, ...stopped];
  const at = record.history?.at(-1)?.at ?? record.last?.at ?? "an unknown time";
  const times = record.attempt === 1 ? "once after a fatal" : `${record.attempt} times after fatals, the last`;
  return [`restarted ${times} at ${at}, then ran on`, ...stopped];
};

const log = (root, message) => {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.error(line);
  try {
    appendFileSync(resolve(root, ".afk", "agent-auto.log"), `${line}\n`);
  } catch {}
};

const statePath = (root) => resolve(root, ".afk", "state.json");

export const recordStop = (root, reason, { notifyFatal = false, state = null, restart = undefined } = {}) => {
  const at = new Date().toISOString();
  log(root, `AUTO: not restarting after the fatal — ${reason}.`);
  if (notifyFatal) {
    try {
      notify({ title: "AFK runner", subtitle: "orchestrator exited", message: `${at}: auto-restart stopped — ${reason}`, level: "error", group: "afk-orchestrator-fatal", kind: "orchestrator_fatal" });
      flushNotifications();
    } catch {}
  }
  try {
    const current = state ?? JSON.parse(readFileSync(statePath(root), "utf8"));
    current.restart = { ...((restart === undefined ? current.restart : restart) ?? {}), stopped: { at, reason } };
    atomicWrite(statePath(root), `${JSON.stringify(current, null, 2)}\n`);
    return true;
  } catch (error) {
    log(root, `AUTO: could not record the auto-restart stop — ${error.message}`);
    return false;
  }
};

export const restartAfterFatal = ({ root, config, fatal, attempt = 0, env = process.env, spawnChild = spawn }) => {
  const budget = restartBudget(config);
  if (!budget) return null;
  let state;
  try {
    state = JSON.parse(readFileSync(statePath(root), "utf8"));
  } catch (error) {
    log(root, `AUTO: not restarting after the fatal — cannot read state (${error.message}).`);
    return null;
  }
  state.restart = { ...(state.restart ?? {}), budget, attempt };
  const decision = restartDecision({ budget, attempt, fatal, previous: state.restart.last ?? null });
  const stop = !decision.restart
    ? decision.reason
    : existsSync(resolve(root, ".afk", "orchestrator.lock")) ? "the orchestrator lock is still held" : null;
  if (stop) {
    recordStop(root, stop, { state });
    return null;
  }
  let child = null;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => {
      if (child)
        try {
          process.kill(child.pid, signal);
        } catch {}
      recordStop(root, child
        ? `stopped by ${signal} during the restart; the restarted process (pid ${child.pid}) was stopped with it`
        : `stopped by ${signal} before the restart started`);
      process.exit(130);
    });
  const next = attempt + 1;
  const outputPath = resolve(root, ".afk", `restart-${next}.log`);
  const before = state.restart;
  const spawnFailed = (error) => {
    recordStop(root, `the restart could not be spawned: ${error?.message ?? error}`, { restart: before });
    return null;
  };
  state.restart = {
    ...state.restart,
    attempt: next,
    last: { at: fatal.at, message: fatal.message },
    history: [...(state.restart.history ?? []), { at: new Date().toISOString(), fatal: fatal.message, fromPid: process.pid, output: outputPath }],
  };
  delete state.restart.stopped;
  try {
    atomicWrite(statePath(root), `${JSON.stringify(state, null, 2)}\n`);
  } catch (error) {
    log(root, `AUTO: not restarting after the fatal — cannot write state (${error.message}).`);
    return null;
  }
  let output;
  try {
    output = openSync(outputPath, "w");
    child = spawnChild(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
      cwd: process.cwd(),
      detached: true,
      stdio: ["ignore", output, output],
      env: { ...env, [ATTEMPT_ENV]: String(next), [PREDECESSOR_ENV]: String(process.pid), [ROOT_ENV]: root },
    });
  } catch (error) {
    child = null;
    return spawnFailed(error);
  } finally {
    if (output !== undefined) closeSync(output);
  }
  if (!child.pid) {
    child.on("error", spawnFailed);
    child = null;
    return null;
  }
  child.on("error", () => {});
  child.unref();
  log(root, `AUTO: restarting after the fatal (${next} of ${budget}) as pid ${child.pid}, output in ${outputPath}; this process (pid ${process.pid}) exits now.`);
  return child;
};

export const exitAfterFatal = () => {
  setTimeout(() => process.exit(), EXIT_GRACE_MS).unref();
};

export const takeRestartEnv = (env = process.env) => {
  const attempt = Number(env[ATTEMPT_ENV]);
  const context = Number.isInteger(attempt) && attempt > 0
    ? { attempt, predecessor: Number(env[PREDECESSOR_ENV]) || null, root: env[ROOT_ENV] || process.cwd() }
    : null;
  delete env[ATTEMPT_ENV];
  delete env[PREDECESSOR_ENV];
  delete env[ROOT_ENV];
  return context;
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

export const awaitPredecessor = async ({ pid, waitMs = PREDECESSOR_WAIT_MS }) => {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const deadline = Date.now() + waitMs;
  while (alive(pid)) {
    if (Date.now() >= deadline)
      return `the orchestrator this restart replaces (pid ${pid}) is still alive after ${Math.round(waitMs / 1000)}s; not starting a second one beside it`;
    await new Promise((done) => setTimeout(done, 100));
  }
  return null;
};
