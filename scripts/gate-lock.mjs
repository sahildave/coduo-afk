import {
  appendFileSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { cpus, homedir, loadavg } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { pidAlive } from './dashboard-data.mjs';

export const GATE_HEARTBEAT_MS = 30_000;
export const GATE_LOCK_POLL_MS = 1_000;

export const gateLockDir = () => (process.env.AFK_GATE_LOCK_DIR
  ? resolve(process.env.AFK_GATE_LOCK_DIR)
  : resolve(homedir(), '.afk-claude'));
export const gateLockPath = (dir = gateLockDir()) => resolve(dir, 'gate.lock');

const CORES_LEFT_FREE = 2;
export const gateBudget = (cores = cpus().length) => Math.max(1, cores - CORES_LEFT_FREE);

const PACKAGE_SCRIPT = String.raw`(?:npm|pnpm|yarn|bun) (?:run )?`;
const COSTS = [
  { cores: 8, name: 'full check', pattern: new RegExp(String.raw`^(?:(?:\S*/)?scripts/check|(?:\S*/)?node \S*afk\.mjs selftest|${PACKAGE_SCRIPT}(?:check(?::all)?|ci:check)|git (?:-[cC] \S+ )*push)(?=\s|$)`) },
  { cores: 8, name: 'Xcode release build', pattern: /^(?:\S*\/)?xcodebuild(?=\s)(?=.*\s(?:archive(?=\s|$)|-configuration Release(?=\s|$)))/ },
  { cores: 8, name: 'Gradle release build', pattern: /^(?:\S*\/)?gradlew?(?=\s)(?=.*[\s:](?:assemble|bundle)\w*Release(?=\s|$))/ },
  { cores: 3, name: 'website build or test', pattern: new RegExp(String.raw`^(?:${PACKAGE_SCRIPT}(?:build|test)(?::(?:web|site|unit|e2e))?|(?:npx |pnpm exec )?(?:(?:next|vite|astro) build|vitest|playwright test))(?=\s|$)`) },
];
const COSTS_NOTHING = /^(?:cd|echo|export|set|tail|head|tee|grep|git (?:-[cC] \S+ )*(?:add|commit|fetch|status))(?=\s|$)/;
const LEADING_ENV = /^(?:\w+=(?:"[^"]*"|'[^']*'|[^\s"']*)\s+)+/;
const REDIRECT = /\d*>&\d|&?\d*>{1,2}\s*[^\s&|;<>()]+/g;
const NOT_ONE_AFTER_ANOTHER = /[&`(<]/;

export const costOf = (command, budget = gateBudget()) => {
  if (typeof command !== 'string') return budget;
  const steps = command.replace(REDIRECT, ' ').split(/&&|\|\||[;|\n]/).map((step) => step.trim().replace(LEADING_ENV, '').replace(/\s+/g, ' '))
    .filter((step) => step && !COSTS_NOTHING.test(step));
  if (!steps.length || NOT_ONE_AFTER_ANOTHER.test(command.replace(REDIRECT, ' ').replaceAll('&&', ''))) return budget;
  const cores = steps.map((step) => COSTS.find(({ pattern }) => pattern.test(step))?.cores ?? budget);
  return Math.min(budget, Math.max(...cores));
};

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

const withBreaker = (path, section) => {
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
    section();
  } finally {
    rmSync(breaker, { force: true });
  }
  return true;
};

export const takeOver = (path, dead, between = () => {}) => withBreaker(path, () => {
  const record = readJson(path);
  between();
  if ((record?.token ?? null) === (dead.token ?? null)) rmSync(path, { force: true });
});

const WAITER_SILENT_MS = 30_000;

const ticketsDir = (path) => `${path}.d`;

const publish = (path, record) => {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(record)}\n`);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
};

const readTickets = (path) => {
  let names = [];
  try { names = readdirSync(ticketsDir(path)).filter((name) => name.endsWith('.json')).sort(); } catch {}
  return names.flatMap((name) => {
    const file = resolve(ticketsDir(path), name);
    const record = readJson(file);
    try { return record ? [{ file, record, silentMs: Date.now() - statSync(file).mtimeMs }] : []; } catch { return []; }
  });
};

const livenessOf = (alive, startedAt) => {
  const reused = new Map();
  const key = (record) => `${record.pid} ${record.pidStartedAt}`;
  return {
    live: (record) => alive(record.pid) && !reused.get(key(record)),
    learn: (path) => {
      for (const record of [readJson(path), ...readTickets(path).map((ticket) => ticket.record)]) {
        if (record && !reused.has(key(record)) && alive(record.pid)) reused.set(key(record), pidReused(record, startedAt));
      }
    },
  };
};

const scanGate = (path, live, ownToken = null) => {
  const front = readJson(path);
  const tickets = readTickets(path).filter(({ record }) => record.token !== ownToken);
  const standing = tickets.filter(({ record }) => live(record));
  const ticketed = standing.filter(({ record }) => record.since).map(({ record }) => record);
  const oldClient = Boolean(front) && front.cost == null && live(front);
  return {
    front,
    frontStands: oldClient || ticketed.some((record) => record.token === front?.token),
    holders: [...(oldClient ? [front] : []), ...ticketed],
    waiting: standing.filter(({ record, silentMs }) => !record.since && silentMs < WAITER_SILENT_MS),
    gone: tickets.filter(({ record }) => !live(record)),
  };
};

export const readGateHolders = (path = gateLockPath(), { alive = pidAlive, startedAt = processStartedMs } = {}) => {
  const { live, learn } = livenessOf(alive, startedAt);
  learn(path);
  return scanGate(path, live).holders;
};

const claimFront = (path, front, record) => {
  if (front) { publish(path, record); return true; }
  if (tryCreate(path, record)) return true;
  if (!readJson(path)) rmSync(path, { force: true });
  return false;
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const TAKEOVER_YIELD_MS = 50;
const RELEASE_MAX_WAIT_MS = 2_000;

const pauseSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export const acquireGateLock = async ({
  path = gateLockPath(),
  holder = {},
  alive = pidAlive,
  startedAt = processStartedMs,
  pollMs = GATE_LOCK_POLL_MS,
  heartbeatMs = GATE_HEARTBEAT_MS,
  onWait = () => {},
  now = Date.now,
  budget = gateBudget(),
} = {}) => {
  const started = now();
  const token = randomUUID();
  const record = {
    pid: process.pid, pidStartedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(), ...holder,
    cost: costOf(holder.command, budget), since: null, token,
  };
  const ticket = resolve(ticketsDir(path), `${Date.now()}-${token}.json`);
  const { live, learn } = livenessOf(alive, startedAt);
  const abandon = () => {
    try { rmSync(ticket, { force: true }); } catch {}
    try { if (readGateHolder(path)?.token === token) rmSync(path, { force: true }); } catch {}
  };

  const tryEnter = () => {
    const { front, frontStands, holders, waiting, gone } = scanGate(path, live, token);
    for (const { file } of gone) rmSync(file, { force: true });
    const reentrant = holders.find((other) => Number(other.pid) === process.pid);
    if (reentrant) return { reentrant };
    if (holders.length && !frontStands && !claimFront(path, front, holders[0])) return { retry: true };
    const ahead = waiting.filter(({ file }) => file < ticket).map((waiter) => waiter.record);
    const spent = holders.reduce((sum, other) => sum + (other.cost ?? budget), 0);
    if (ahead.length || spent + record.cost > budget) return { blockers: holders.length ? holders : ahead };
    const entered = { ...record, since: new Date(now()).toISOString() };
    if (!holders.length && !claimFront(path, front, entered)) return { retry: true };
    publish(ticket, entered);
    return { entered };
  };

  let lastSpoke = null;
  try {
    mkdirSync(ticketsDir(path), { recursive: true });
    for (;;) {
      publish(ticket, record);
      learn(path);
      let outcome = { retry: true };
      withBreaker(path, () => { outcome = tryEnter(); });
      if (outcome.entered) break;
      if (outcome.reentrant) {
        abandon();
        return { release: () => {}, waitedMs: now() - started, reentrant: outcome.reentrant };
      }
      if (outcome.blockers && (lastSpoke === null || now() - lastSpoke >= heartbeatMs)) {
        lastSpoke = now();
        onWait(outcome.blockers[0], outcome.blockers);
      }
      await sleep(outcome.retry ? Math.min(pollMs, TAKEOVER_YIELD_MS) : pollMs);
    }
  } catch (error) {
    abandon();
    throw error;
  }
  const waitedMs = now() - started;

  const nameALiveHolder = setInterval(() => {
    try {
      const named = readGateHolder(path);
      if (named && alive(named.pid)) return;
      withBreaker(path, () => {
        const { front, frontStands, holders } = scanGate(path, live);
        if (holders.length && !frontStands) claimFront(path, front, holders[0]);
      });
    } catch {}
  }, pollMs);
  nameALiveHolder.unref();

  const handOver = () => {
    rmSync(ticket, { force: true });
    const { front, holders: [heir] } = scanGate(path, live, token);
    if (front?.token !== token) return;
    if (heir) publish(path, heir); else rmSync(path, { force: true });
  };
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearInterval(nameALiveHolder);
    process.removeListener('exit', release);
    const deadline = Date.now() + RELEASE_MAX_WAIT_MS;
    try {
      while (!withBreaker(path, handOver)) {
        if (Date.now() >= deadline) { abandon(); return; }
        pauseSync(10);
      }
    } catch { abandon(); }
  };
  process.once('exit', release);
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
      onWait: (holder, ahead) => {
        say(`AUTO: ${kind} gate waiting for the gate lock held by ${ahead.map(describeHolder).join(' and ')}. An epic's full gate runs alone on this machine; set \`gateLock: false\` to turn this off.`);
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

export const recordGateWait = (state, { lockWaitS = 0, quietWaitS = 0, newGate = true }) => {
  const total = state.gateWaits ?? { lockWaitS: 0, quietWaitS: 0, gates: 0 };
  state.gateWaits = {
    lockWaitS: total.lockWaitS + lockWaitS,
    quietWaitS: total.quietWaitS + quietWaitS,
    gates: total.gates + (newGate && lockWaitS + quietWaitS > 0 ? 1 : 0),
  };
};

const GATE_WAITS_SHOWN_FROM_S = 60;

export const renderGateWaits = ({ lockWaitS = 0, quietWaitS = 0, gates = 0 } = {}) =>
  (lockWaitS + quietWaitS < GATE_WAITS_SHOWN_FROM_S ? null
    : `Gate waits: lock ${lockWaitS}s over ${gates} gate${gates === 1 ? "" : "s"}, quiet host ${quietWaitS}s`);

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

export const USAGE_SAMPLE_MS = 5_000;
export const usageLogPath = () => resolve(gateLockDir(), 'usage.jsonl');

const MAX_LOGGED_COMMAND = 500;
const SECRET = /([\w.-]*(?:token|secret|password|key|auth)[\w.-]*(?:=|:?\s+)(?:(?:bearer|basic|token)\s+)?)("[^"]*"|'[^']*'|[^\s"']+)/gi;
const URL_PASSWORD = /(:\/\/[^\s/:@"']*:)[^\s"']+@/g;
const hideSecrets = (command) => String(command ?? '').replace(LEADING_ENV, '').replace(URL_PASSWORD, '$1***@').slice(0, MAX_LOGGED_COMMAND).replace(SECRET, '$1***');

const SECONDS_IN = [1, 60, 3_600, 86_400];
const clockSeconds = (clock) => clock.replace('-', ':').split(':').reverse().reduce((sum, part, unit) => sum + Number(part) * SECONDS_IN[unit], 0);

export const parseUsage = (text) => String(text).split('\n').flatMap((line) => {
  const match = /^\s*(\d+)\s+(\d+)\s+([\d:.-]+)\s+(\d+)\s+(.*)$/.exec(line);
  return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), cpuS: clockSeconds(match[3]), rssKb: Number(match[4]), args: match[5] }] : [];
});

const readUsage = async (signal) => parseUsage((await promisify(execFile)('ps', ['-axww', '-o', 'pid=,ppid=,time=,rss=,args='], {
  encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20_000, env: { ...process.env, LC_ALL: 'C' }, signal,
})).stdout);

const treeUnder = (processes, isRoot) => {
  const tree = new Set(processes.filter(isRoot));
  for (const parent of tree) for (const child of processes) if (child.ppid === parent.pid) tree.add(child);
  return tree;
};

const STARTED_BY_MACOS = {
  simulators: /^(?:\S*\/)?launchd_sim(?=\s|$)/,
  xcodeBuildService: /^(?:\S*\/)?(?:XCB|SWB)BuildService(?=\s|$)/,
  gradleDaemons: /^\S*java\s.*\borg\.gradle\.launcher\.daemon\.bootstrap\.GradleDaemon\b/,
};

const round = (value) => Math.round(value * 100) / 100;

const createMeter = (startedMs, { countEarlierCpu }) => {
  const seen = new Map();
  let [cpuS, samples, peakCores, peakKb, lastMs] = [0, 0, 0, 0, startedMs];
  return {
    add: (processes, atMs) => {
      let spentS = 0;
      let kb = 0;
      for (const { pid, cpuS: total, rssKb } of processes) {
        const before = seen.get(pid) ?? (samples || countEarlierCpu ? 0 : total);
        spentS += total < before ? total : total - before;
        kb += rssKb;
        seen.set(pid, total);
      }
      if (samples && atMs > lastMs) peakCores = Math.max(peakCores, spentS / ((atMs - lastMs) / 1000));
      cpuS += spentS;
      peakKb = Math.max(peakKb, kb);
      lastMs = atMs;
      samples += 1;
    },
    read: () => ({
      meanCores: samples > 1 && lastMs > startedMs ? round(cpuS / ((lastMs - startedMs) / 1000)) : null,
      peakCores: samples > 1 ? round(peakCores) : null,
      peakMemoryMb: samples ? Math.round(peakKb / 1024) : null,
    }),
  };
};

export const startUsageLog = ({
  pid, command, root, kind, path = usageLogPath(), sampleMs = USAGE_SAMPLE_MS, read = readUsage, now = Date.now,
} = {}) => {
  const startedMs = now();
  const load1 = round(loadavg()[0]);
  const own = createMeter(startedMs, { countEarlierCpu: true });
  const elsewhere = Object.keys(STARTED_BY_MACOS).map((name) => [name, createMeter(startedMs, { countEarlierCpu: false })]);
  const stopping = new AbortController();
  let samples = 0;
  let timer = null;
  const sample = async () => {
    try {
      const processes = await read(stopping.signal);
      const mine = treeUnder(processes, (process) => process.pid === Number(pid));
      if (!stopping.signal.aborted && mine.size) {
        const atMs = now();
        samples += 1;
        own.add(mine, atMs);
        for (const [name, meter] of elsewhere) {
          meter.add([...treeUnder(processes, ({ args }) => STARTED_BY_MACOS[name].test(args))].filter((process) => !mine.has(process)), atMs);
        }
      }
    } catch {}
    if (!stopping.signal.aborted) timer = setTimeout(sample, sampleMs).unref();
  };
  sample();
  const stop = () => {
    if (stopping.signal.aborted) return;
    stopping.abort();
    clearTimeout(timer);
    try {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${JSON.stringify({
        at: new Date(startedMs).toISOString(), project: root ? basename(resolve(root)) : null, kind: kind ?? null,
        command: hideSecrets(command), cost: costOf(command), durationS: round((now() - startedMs) / 1000), load1, samples,
        ...own.read(), elsewhere: Object.fromEntries(elsewhere.map(([name, meter]) => [name, meter.read()])),
      })}\n`, { mode: 0o600 });
    } catch {}
  };
  return { stop };
};
