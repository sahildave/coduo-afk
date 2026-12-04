import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { configPath, lifecycleOf, notify as baseNotify } from './lib.mjs';
import { parseYamlSubset } from './epic-spec.mjs';

const RUNNER_STOPPED = /stalled|NOT running/i;

const root = process.cwd();
const afkDir = resolve(root, '.afk');
const lockPath = resolve(afkDir, 'orchestrator.lock');
const statePath = resolve(afkDir, 'state.json');
const logPath = resolve(afkDir, 'agent-auto.log');

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split('=')[1]) : fallback;
};
const INTERVAL_S = arg('interval', 300);
const DEFAULT_TIMEOUT_MS = 45 * 60_000;

const alive = (pid) =>
  Number.isInteger(pid) && pid > 0 && spawnSync('kill', ['-0', String(pid)]).status === 0;

const readJson = (path, fallback) => {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; }
};

const config = () => {
  try { return parseYamlSubset(readFileSync(configPath(root), 'utf8')) ?? {}; } catch { return {}; }
};
const state = () => readJson(statePath, null);

const stallMinutes = () => {
  const explicit = arg('stall', null);
  if (explicit) return explicit;
  const timeoutMs = config().agent?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return Math.round(timeoutMs / 60_000) + 10;
};

const orchestratorPid = () => {
  const recorded = Number(state()?.orchestratorPid);
  if (alive(recorded)) return recorded;
  if (existsSync(lockPath)) {
    const locked = Number(readFileSync(lockPath, 'utf8').trim());
    if (alive(locked)) return locked;
  }
  const out = spawnSync('pgrep', ['-f', 'afk.mjs auto'], { encoding: 'utf8' }).stdout ?? '';
  for (const line of out.trim().split('\n')) {
    const pid = Number(line);
    if (!alive(pid)) continue;
    const argv = (spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '').trim();
    if (!/\bafk\.mjs\b.*\bauto\b|\bauto\.mjs\b/.test(argv)) continue;
    const cwd = (spawnSync('sh', ['-c', `lsof -p ${pid} 2>/dev/null | awk '$4=="cwd"{print $NF}'`], { encoding: 'utf8' }).stdout ?? '').trim();
    if (cwd && cwd !== root) continue;
    return pid;
  }
  return null;
};

const minutesSince = (path) => {
  try { return (Date.now() - statSync(path).mtimeMs) / 60000; } catch { return Infinity; }
};

const ready = (task, tasks, runtime) => lifecycleOf(task, runtime) === 'pending'
  && task.dependsOn.every((id) => {
    const dependency = tasks.find((candidate) => candidate.id === id);
    return dependency && lifecycleOf(dependency, runtime) === 'passed';
  });

const agentQuietMinutes = (runtime) => {
  const streams = [];
  for (const [id, task] of Object.entries(runtime?.tasks ?? {})) {
    if (task.builderAttempt)
      streams.push(resolve(afkDir, 'runs', id, `builder-${task.builderAttempt}`, 'stream.jsonl'));
    if (task.integrationAttempt)
      streams.push(resolve(afkDir, 'runs', id, `integration-${task.integrationAttempt}`, 'stream.jsonl'));
    if (task.worktree) streams.push(resolve(task.worktree, '.afk-report.json'));
  }
  return streams.length ? Math.min(...streams.map(minutesSince)) : Infinity;
};

function check() {
  const runtime = state();
  const tasks = runtime?.dag?.tasks ?? [];
  const counts = tasks.reduce((a, t) => ((a[lifecycleOf(t, runtime)] = (a[lifecycleOf(t, runtime)] || 0) + 1), a), {});
  const tally = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' · ');
  const pid = orchestratorPid();

  if (!tasks.length)
    return { ok: false, title: 'No plan in this directory', detail: `${root} has no run recorded in .afk/state.json.` };

  if (!pid) {
    const runnable = tasks.filter((t) => ready(t, tasks, runtime) && !t.humanGated);
    const gated = tasks.filter((t) => ready(t, tasks, runtime) && t.humanGated).map((t) => t.id);
    const left = tasks.filter((t) => lifecycleOf(t, runtime) === 'pending').length;
    if (runnable.length)
      return { ok: false, title: 'Runner is NOT running', detail: `${runnable.length} task(s) ready (next ${runnable[0].id}). Start: afk auto` };
    if (gated.length)
      return { ok: false, title: 'Runner stopped at a human gate', detail: `Task(s) ${gated.join(', ')} need you. ${tally}` };
    const awaiting = tasks.filter((t) => lifecycleOf(t, runtime) === 'awaiting_acceptance').map((t) => t.id);
    if (awaiting.length)
      return { ok: false, title: 'Runner stopped at a human gate', detail: `Task(s) ${awaiting.join(', ')} await your acceptance: afk auto --accept=${awaiting.join(',')}. ${tally}` };
    if (!left) return { ok: true, title: 'Runner finished', detail: `All tasks done. ${tally}` };
    return { ok: false, title: 'Runner is NOT running', detail: `${left} task(s) blocked. Check: afk status` };
  }

  const inFlight = [
    ...Object.keys(runtime?.activeWorkers ?? {}),
    ...(runtime?.activeIntegrator ? [`merge ${runtime.activeIntegrator.taskId}`] : []),
  ];
  const quiet = Math.min(minutesSince(logPath), agentQuietMinutes(runtime));
  const stall = stallMinutes();
  if (quiet > stall) {
    return {
      ok: false,
      title: 'Runner looks stalled',
      detail: `pid ${pid} alive but no output for ${Math.round(quiet)} min${inFlight.length ? ` (${inFlight.join(', ')})` : ''}.`,
    };
  }

  return {
    ok: true,
    title: 'Runner healthy',
    detail: `pid ${pid}${inFlight.length ? `, in flight: ${inFlight.join(', ')}` : ', idle'}. ${tally}`,
  };
}

function notify(title, detail) {
  const level = RUNNER_STOPPED.test(title) ? 'error' : 'warn';
  const kind = level === 'error' ? 'runner_stalled' : 'gate_reached';
  baseNotify({
    kind,
    title: `AFK runner — ${root.split('/').pop()}`,
    subtitle: title,
    message: detail,
    level,
    group: 'afk-heartbeat',
  });
}

const stamp = () => new Date().toISOString().slice(11, 19);

if (process.argv.includes('--watch')) {
  console.log(`heartbeat: ${root} — every ${INTERVAL_S}s, stall threshold ${stallMinutes()}m. Ctrl-C to stop.`);
  let lastAlert = '';
  for (;;) {
    const r = check();
    console.log(`[${stamp()}] ${r.ok ? 'OK ' : 'ALERT'} ${r.title} — ${r.detail}`);
    if (!r.ok && r.title !== lastAlert) notify(r.title, r.detail);
    lastAlert = r.ok ? '' : r.title;
    spawnSync('sh', ['-c', `sleep ${INTERVAL_S}`]);
  }
} else {
  const r = check();
  console.log(`${r.ok ? 'OK' : 'ALERT'}: ${r.title} — ${r.detail}`);
  if (!r.ok) notify(r.title, r.detail);
  process.exit(r.ok ? 0 : 1);
}
