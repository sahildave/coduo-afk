import { resolve } from 'node:path';
import { lifecycleOf } from './lib.mjs';
import { epicCloseSummary } from './scheduler.mjs';

export const parseWorktrees = (porcelain, projectRoot) => porcelain.trim().split(/\n\n+/)
  .map((block) => Object.fromEntries(block.split('\n').filter(Boolean).map((line) => {
    const [key, ...value] = line.split(' ');
    return [key, value.join(' ') || true];
  })))
  .filter((entry) => entry.worktree && resolve(entry.worktree) !== resolve(projectRoot))
  .filter((entry) => !String(entry.worktree).split('/').filter(Boolean).at(-1).startsWith('role-cwd-'))
  .map((entry) => {
    const branch = String(entry.branch ?? '').replace('refs/heads/', '');
    return {
      path: entry.worktree,
      name: entry.worktree.split('/').filter(Boolean).at(-1),
      branch: branch || null,
      taskId: branch.match(/^afk\/task-(.+)$/)?.[1] ?? null,
    };
  });

export const pidAlive = (pid) => {
  const value = Number(pid);
  if (!Number.isInteger(value) || value <= 0) return false;
  try {
    process.kill(value, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

export const orchestratorFatal = (state, alive = pidAlive) =>
  !state?.fatal || alive(state.orchestratorPid) ? null : state.fatal;

const LIVE_LIFECYCLES = ['running', 'integrating'];

const STAGE_OF = {
  pending: 0,
  blocked: 0,
  awaiting_acceptance: 2,
  running: 1,
  failed: 1,
  infra_failed: 1,
  stale: 1,
  ready_to_integrate: 2,
  integrating: 3,
  integration_failed: 3,
  passed: 4,
  'no-op': 4,
};

export const COMPLETE_LIFECYCLES = new Set(['passed', 'no-op']);

export const phaseOf = (task) => {
  if (COMPLETE_LIFECYCLES.has(task.status)) return 'done';
  if (task.status === 'stale') return 'stale';
  if (LIVE_LIFECYCLES.includes(task.status)) return 'active';
  if (['failed', 'integration_failed', 'infra_failed'].includes(task.status)) return 'failed';
  if (task.status === 'awaiting_acceptance') return 'gate';
  if (task.status === 'ready_to_integrate' || task.review) return 'review';
  return 'waiting';
};

export const phaseCounts = (tasks) => {
  const counts = { done: 0, active: 0, review: 0, gate: 0, failed: 0, stale: 0, waiting: 0 };
  for (const task of tasks) counts[phaseOf(task)] += 1;
  return counts;
};

export const stageOf = (status) => STAGE_OF[status] ?? 0;

export const checkSummary = (verification) => {
  const checks = verification?.checks;
  if (!Array.isArray(checks) || checks.length === 0) return null;
  const failing = checks.filter((check) => check.code !== 0).map((check) => check.command);
  return { total: checks.length, passed: checks.length - failing.length, failing };
};

export const depthsOf = (tasks) => {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const depths = new Map();
  const visiting = new Set();
  const depth = (id) => {
    if (depths.has(id)) return depths.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const parents = (byId.get(id)?.dependsOn ?? []).filter((parent) => byId.has(parent));
    const value = parents.length === 0 ? 0 : Math.max(...parents.map(depth)) + 1;
    visiting.delete(id);
    depths.set(id, value);
    return value;
  };
  for (const task of tasks) depth(task.id);
  return depths;
};

export const mergeDashboardState = (dag, state, worktrees, alive = pidAlive, liveStats = {}) => {
  const orchestrator = { pid: state.orchestratorPid ?? null, alive: alive(state.orchestratorPid) };
  const vouched = (entry) => (entry.pid == null ? orchestrator.alive : alive(entry.pid));
  const workers = Object.values(state.activeWorkers ?? {})
    .map((worker) => ({ ...worker, alive: vouched(worker) }));
  const integrator = state.activeIntegrator
    ? { ...state.activeIntegrator, alive: vouched(state.activeIntegrator) }
    : null;
  const backed = new Set([
    ...workers.filter((worker) => worker.alive).map((worker) => worker.taskId),
    ...(integrator?.alive ? [integrator.taskId] : []),
  ]);
  const live = (id) => orchestrator.alive || backed.has(id);

  const depths = depthsOf(dag.tasks);
  for (const task of dag.tasks) {
    const runtime = state.tasks?.[task.id];
    task.status = lifecycleOf(task, state);
    const worktree = worktrees.find((entry) => entry.taskId === task.id || entry.path === runtime?.worktree);
    if (worktree) {
      task.checkout = worktree.name;
      task.hasWorktree = true;
    } else if (runtime?.worktree) {
      task.checkout = runtime.worktree.split('/').filter(Boolean).at(-1);
    }
    if (LIVE_LIFECYCLES.includes(task.status) && !live(task.id)) {
      task.staleFrom = task.status;
      task.status = 'stale';
    }
    task.review = task.status === 'ready_to_integrate';
    task.depth = depths.get(task.id) ?? 0;
    task.stage = stageOf(task.status);
    task.builderAttempt = runtime?.builderAttempt ?? 0;
    task.integrationAttempt = runtime?.integrationAttempt ?? 0;
    task.checkSummary = checkSummary(runtime?.taskVerification);
    task.durationMs = runtime?.taskVerification?.durationMs ?? null;
    task.commitSha = runtime?.commitSha ?? null;
    task.live = task.status === 'stale' ? null : liveStats[task.id] ?? null;
  }

  const statusOf = (id) => dag.tasks.find((task) => task.id === id)?.status ?? null;
  for (const worktree of worktrees) {
    const status = statusOf(worktree.taskId);
    worktree.state = LIVE_LIFECYCLES.includes(status) ? 'running' : status === 'stale' ? 'stale' : 'leftover';
  }

  dag.progress = {
    total: dag.tasks.length,
    passed: dag.tasks.filter((task) => COMPLETE_LIFECYCLES.has(task.status)).length,
  };

  dag.runtime = {
    orchestrator,
    activeWorkers: workers,
    liveWorkers: workers.filter((worker) => worker.alive).length,
    integrationQueue: state.integrationQueue ?? [],
    activeIntegrator: integrator,
    worktrees,
    running: worktrees.filter((entry) => entry.state === 'running').length,
    stale: worktrees.filter((entry) => entry.state === 'stale').length,
    staleTasks: dag.tasks.filter((task) => task.status === 'stale').map((task) => task.id),
    dashboard: state.dashboard ?? null,
    fatal: orchestratorFatal(state, alive),
    startedAt: state.startedAt ?? null,
    updatedAt: state.updatedAt ?? null,
    epicClose: epicCloseSummary(state, dag),
  };
  return dag;
};
