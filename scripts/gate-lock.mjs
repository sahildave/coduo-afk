import {
  linkSync, mkdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir, loadavg } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pidAlive } from './dashboard-data.mjs';

export const GATE_HEARTBEAT_MS = 30_000;
export const GATE_LOCK_POLL_MS = 1_000;

export const gateLockDir = () => (process.env.AFK_GATE_LOCK_DIR
  ? resolve(process.env.AFK_GATE_LOCK_DIR)
  : resolve(homedir(), '.afk-claude'));
export const gateLockPath = (dir = gateLockDir()) => resolve(dir, 'gate.lock');

export const gateLockEnabled = (config) => config?.gateLock !== false;

export const gateWaitPath = (root) => resolve(root, '.afk', 'gate-wait.json');

export const processStartedMs = (pid) => {
  const result = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  const started = Date.parse(String(result.stdout ?? '').trim());
  return Number.isFinite(started) ? started : null;
};

const START_TOLERANCE_MS = 3_000;

export const pidReused = (holder, startedAt) => {
  const recorded = Date.parse(holder?.pidStartedAt ?? '');
  if (!Number.isFinite(recorded)) return false;
  const actual = startedAt(holder.pid);
  return actual !== null && Math.abs(actual - recorded) > START_TOLERANCE_MS;
};

const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
};

export const readGateHolder = (path = gateLockPath()) => readJson(path);

export const describeHolder = (holder) => {
  if (!holder) return 'an unknown holder';
  const epic = holder.epic == null ? '' : ` #${holder.epic}`;
  return `${holder.project ?? 'an unknown project'}${epic} (${holder.kind ?? 'gate'}, pid ${holder.pid}, since ${holder.since ?? 'unknown'})`;
};

const tryCreate = (path, record) => {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${record.token}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record)}\n`);
  try {
    linkSync(temporary, path);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  } finally {
    rmSync(temporary, { force: true });
  }
};

const BREAKER_STALE_MS = 10_000;

export const takeOver = (path, dead, between = () => {}) => {
  const breaker = `${path}.break`;
  try {
    writeFileSync(breaker, `${process.pid}\n`, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    try {
      if (Date.now() - statSync(breaker).mtimeMs > BREAKER_STALE_MS) rmSync(breaker, { force: true });
    } catch {}
    return false;
  }
  try {
    const record = readJson(path);
    between();
    if ((record?.token ?? null) === (dead.token ?? null)) rmSync(path, { force: true });
  } finally {
    rmSync(breaker, { force: true });
  }
  return true;
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const TAKEOVER_YIELD_MS = 50;

export const acquireGateLock = async ({
  path = gateLockPath(),
  holder = {},
  alive = pidAlive,
  startedAt = processStartedMs,
  pollMs = GATE_LOCK_POLL_MS,
  heartbeatMs = GATE_HEARTBEAT_MS,
  onWait = () => {},
  now = Date.now,
} = {}) => {
  const started = now();
  const token = randomUUID();
  const record = {
    pid: process.pid, pidStartedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(), ...holder, since: null, token,
  };
  let lastSpoke = null;
  let checkedToken = null;
  const retry = async (dead) => { if (!takeOver(path, dead)) await sleep(Math.min(pollMs, TAKEOVER_YIELD_MS)); };
  for (;;) {
    record.since = new Date(now()).toISOString();
    if (tryCreate(path, record)) break;
    const current = readGateHolder(path);
    if (!current) { await retry({}); continue; }
    if (Number(current.pid) === process.pid) return { release: () => {}, waitedMs: now() - started, reentrant: current };
    if (!alive(current.pid)) {
      await retry(current);
      continue;
    }
    if (current.token !== checkedToken) {
      if (pidReused(current, startedAt)) { await retry(current); continue; }
      checkedToken = current.token;
    }
    if (lastSpoke === null || now() - lastSpoke >= heartbeatMs) {
      lastSpoke = now();
      onWait(current);
    }
    await sleep(pollMs);
  }
  const waitedMs = now() - started;
  const onExit = () => release();
  process.once('exit', onExit);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.removeListener('exit', onExit);
    if (readGateHolder(path)?.token === token) {
      try { unlinkSync(path); } catch {}
    }
  };
  return { release, waitedMs };
};

export const withGateLock = async ({
  root,
  config,
  epic = null,
  kind,
  say = console.log,
  path = gateLockPath(),
  ...options
}, gate) => {
  if (!gateLockEnabled(config)) return gate({ lockWaitS: 0 });
  const project = basename(resolve(root));
  const waitPath = gateWaitPath(root);
  let lock = null;
  try {
    lock = await acquireGateLock({
      path,
      holder: { project, root: resolve(root), epic: epic == null ? null : String(epic), kind },
      onWait: (holder) => {
        say(`AUTO: ${kind} gate waiting for the gate lock held by ${describeHolder(holder)}. One full gate runs at a time on this machine; set \`gateLock: false\` to turn this off.`);
        try {
          mkdirSync(dirname(waitPath), { recursive: true });
          writeFileSync(waitPath, `${JSON.stringify({ pid: process.pid, kind, holder })}\n`);
        } catch {}
      },
      ...options,
    });
  } catch (error) {
    say(`AUTO: could not take the gate lock (${error.message}); running the ${kind} gate without it.`);
  } finally {
    rmSync(waitPath, { force: true });
  }
  const lockWaitS = lock ? Math.round(lock.waitedMs / 1000) : 0;
  if (lock && lock.waitedMs >= 1000) say(`AUTO: ${kind} gate took the gate lock after waiting ${lockWaitS}s.`);
  try {
    return await gate({ lockWaitS });
  } finally {
    lock?.release();
  }
};

export const QUIET_HOST_LOAD = 20;
export const QUIET_HOST_POLL_MS = 5_000;
export const QUIET_HOST_MAX_WAIT_MS = 30 * 60_000;

export const quietHostLoad = (config, env = process.env) => {
  const raw = env.AFK_QUIET_HOST_LOAD ?? config?.quietHostLoad;
  if (raw === undefined || raw === null || raw === '') return QUIET_HOST_LOAD;
  if (raw === false || /^(?:off|false|0)$/i.test(String(raw))) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : QUIET_HOST_LOAD;
};

export const waitForQuietHost = async ({
  threshold,
  kind,
  say = console.log,
  load = () => loadavg()[0],
  pollMs = QUIET_HOST_POLL_MS,
  heartbeatMs = GATE_HEARTBEAT_MS,
  maxWaitMs = QUIET_HOST_MAX_WAIT_MS,
  now = Date.now,
} = {}) => {
  if (threshold == null) return 0;
  const started = now();
  let lastSpoke = null;
  for (;;) {
    const current = Number(load());
    const waitedS = Math.round((now() - started) / 1000);
    if (!Number.isFinite(current) || current < threshold) {
      if (lastSpoke !== null) say(`AUTO: ${kind} gate: the host is quiet (load ${current.toFixed(1)}) after ${waitedS}s.`);
      return waitedS;
    }
    if (now() - started >= maxWaitMs) {
      say(`AUTO: ${kind} gate: the host is still busy (load ${current.toFixed(1)}, threshold ${threshold}) after ${waitedS}s; running anyway.`);
      return waitedS;
    }
    if (lastSpoke === null || now() - lastSpoke >= heartbeatMs) {
      lastSpoke = now();
      say(`AUTO: ${kind} gate waiting for a quiet host: load ${current.toFixed(1)}, threshold ${threshold}. Set \`quietHostLoad: false\` to turn this off.`);
    }
    await sleep(pollMs);
  }
};

export const gateWaitLine = (root, alive = pidAlive) => {
  const wait = readJson(gateWaitPath(root));
  if (!wait || !alive(wait.pid)) return null;
  const holder = wait.holder ?? {};
  const epic = holder.epic == null ? '' : ` #${holder.epic}`;
  return `waiting for gate lock held by ${holder.project ?? 'an unknown project'}${epic} (${holder.kind ?? 'gate'} gate, since ${holder.since ?? 'unknown'})`;
};
