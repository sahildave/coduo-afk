import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { lifecycleOf, ownScope, ownsOverlap, recommendationWords, shellQuote } from './lib.mjs';
import { needsInfisicalLogin } from './infisical.mjs';
import { releaseLane } from './lane-admission.mjs';

export const AWAITING_ACCEPTANCE = 'awaiting_acceptance';

export const LIFECYCLE = new Set([
  'pending', 'running', 'ready_to_integrate', 'integrating', 'passed',
  'failed', 'integration_failed', 'infra_failed', 'blocked', 'no-op',
  AWAITING_ACCEPTANCE,
]);

export const TASK_SUCCESS = new Set(['passed', 'no-op']);

export const isNoOpDecision = (decision) => decision?.event === 'lane_blocked'
  && decision?.classification === 'no-op-ticket'
  && decision?.confidence === 'high';

export const preflightBlockers = ({
  config,
  env = process.env,
  checkAuth,
  checkInfisical = null,
  root = null,
  runCommand = null,
  herdrStatus = null,
  portHolders = null,
  tasks = [],
  checkTasks = tasks,
  infisicalProbe = null,
  macAutomationProbe = null,
  ghAuthProbe = null,
  platform = process.platform,
  warnings = null,
}) => {
  const blockers = [];
  const auth = checkAuth();
  if (auth !== true) blockers.push(typeof auth === 'string' ? auth : 'not authenticated');
  const infisical = checkInfisical?.();
  if (infisical) blockers.push(infisical);
  for (const name of config.requiredEnv ?? [])
    if (!env?.[name]) blockers.push(`missing env ${name}`);
  const configErrors = preflightConfigErrors(config);
  if (configErrors.length) return [...blockers, ...configErrors];
  if (root) blockers.push(...supabaseJourneyBlockers({ config, root }));
  const block = config.preflight ?? {};
  if (runCommand) {
    for (const [label, command] of Object.entries(block.probes ?? {})) {
      const result = runCommand(command);
      if (result.status !== 0)
        blockers.push(`preflight "${label}" failed (exit ${result.status ?? 'none'}): \`${command}\`${tailOf(result)}`);
    }
  }
  if (herdrStatus && config.agent?.runtime === 'herdr') {
    const status = herdrStatus();
    if (!(status.status === 0 && /^status:\s*running\b/m.test(status.stdout ?? '')))
      blockers.push(`herdr server is not running — start it with \`herdr\`, then rerun${tailOf(status)}`);
  }
  if (runCommand && portHolders && block.ports) blockers.push(...portBlockers({ command: block.ports, root, runCommand, portHolders }));
  if (ghAuthProbe) {
    const result = ghAuthProbe();
    if (result.status !== 0) blockers.push(`${GH_AUTH_LINE}${tailOf(result)}`);
  }
  if (infisicalProbe && usesInfisical(config, checkTasks, env)) {
    const result = infisicalProbe();
    if (result.status !== 0) blockers.push(`${INFISICAL_LOGIN_LINE}${tailOf(result)}`);
  }
  if (macAutomationProbe && platform === 'darwin' && block.macAutomation !== false && uiTasks(tasks).length) {
    const result = macAutomationProbe();
    if (result.deviceInUse) warnings?.push(`${DEVICE_IN_USE_LINE}${tailOf(result)}`);
    else if (!result.ok) blockers.push(`${MAC_AUTOMATION_LINE}${tailOf(result)}`);
  }
  return blockers;
};

const JOURNEYS_RE = /\bjourneys\b/;
const SUPABASE_START_RE = /\bsupabase\s+start\b/;

export const supabaseJourneyBlockers = ({ config, root }) => {
  if (!existsSync(join(root, 'supabase', 'config.toml'))) return [];
  return gateCommands(config)
    .filter((command) => JOURNEYS_RE.test(command) && !SUPABASE_START_RE.test(command))
    .map((command) => `the repo has supabase/config.toml but this journeys gate never starts local Supabase, so every journey fails at integration: \`${command}\`. Start it in the same command (\`bunx supabase start || exit 1\` before the journeys run, \`bunx supabase stop --no-backup\` after), as coduo-expo-factory's config does, then rerun.`);
};

export const GH_AUTH_LINE = 'gh cannot read this repo on GitHub: run `gh auth login`, then rerun.';
export const INFISICAL_LOGIN_LINE = 'Infisical login expired or missing: a gate runs `infisical run`. Run `infisical login`, then rerun.';
export const DEVICE_IN_USE_LINE = 'macOS automation not checked: the device is DEVICE_IN_USE, claimed by another agent-device session. If no lane or epic is using it, a stale daemon holds it: find it with `pgrep -fl agent-device` and stop it, then rerun `afk preflight`.';
export const MAC_AUTOMATION_LINE = 'macOS automation not granted: approve the Accessibility/Screen Recording prompt, then rerun';

export const gateCommands = (config, tasks = []) => {
  const lists = Object.entries(config ?? {})
    .filter(([key, value]) => /Checks$/.test(key) && Array.isArray(value))
    .map(([, value]) => value);
  for (const task of tasks ?? []) if (Array.isArray(task?.checks)) lists.push(task.checks);
  return lists.flat().filter((command) => typeof command === 'string');
};

export const usesInfisical = (config, tasks = [], env = {}) => gateCommands(config, tasks).some((command) => needsInfisicalLogin(command, env));

const UI_TICKET_RE = /agent-device|XCUITest|xcodebuild\s+test/;
export const uiTasks = (tasks = []) => (tasks ?? []).filter((task) => UI_TICKET_RE.test(String(task?.body ?? '')));

const NPM_INSTALL_RE = /\bnpm\s+(?:install|i|add)\b([^\n`;&|]*)/g;
export const npmPackagesNamed = (body) => {
  const names = new Set();
  for (const match of String(body ?? '').matchAll(NPM_INSTALL_RE))
    for (const token of match[1].trim().split(/\s+/))
      if (token && !token.startsWith('-')) names.add(token.replace(/(.)@[^/]*$/, '$1'));
  return [...names];
};

export const missingPackageWarnings = ({ tasks = [], packageJson = null } = {}) => {
  if (!packageJson) return [];
  const have = new Set(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
    .flatMap((key) => Object.keys(packageJson[key] ?? {})));
  return (tasks ?? []).flatMap((task) => {
    const missing = npmPackagesNamed(task?.body).filter((name) => !have.has(name));
    return missing.length ? [`task ${task.id} names npm package(s) ${missing.join(', ')} missing from the base's package.json; lanes cannot install packages, so add them on the base first.`] : [];
  });
};

export const preflightWarnings = ({ tasks = [], packageJson = null } = {}) => {
  const warnings = missingPackageWarnings({ tasks, packageJson });
  const ui = uiTasks(tasks);
  if (!ui.length) return warnings;
  return [...warnings, `task(s) ${ui.map((task) => task.id).join(', ')} drive the screen: a lane's dev app under a temporary bundle id may raise a Keychain prompt nobody is there to answer. Tickets that need signed-in screenshots should carry a fallback.`];
};

export const PREFLIGHT_KEYS = ['probes', 'ports', 'macAutomation'];

const isMapping = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export const preflightConfigErrors = (config) => {
  const block = config?.preflight;
  if (block === undefined || block === null) return [];
  const where = '.afk-setup/config.yaml `preflight:`';
  if (!isMapping(block)) return [`${where} must be a mapping with \`probes:\` and/or \`ports:\``];
  const errors = [];
  const unknown = Object.keys(block).filter((key) => !PREFLIGHT_KEYS.includes(key));
  if (unknown.length) errors.push(`${where} has unknown key(s) ${unknown.join(', ')} (allowed: ${PREFLIGHT_KEYS.join(', ')})`);
  if (block.probes !== undefined) {
    if (!isMapping(block.probes)) errors.push(`${where} \`probes:\` must be a mapping of one-line label → command`);
    else for (const [label, command] of Object.entries(block.probes))
      if (typeof command !== 'string' || !command.trim()) errors.push(`${where} probe "${label}" must be a non-empty command string`);
  }
  if (block.ports !== undefined && (typeof block.ports !== 'string' || !block.ports.trim()))
    errors.push(`${where} \`ports:\` must be one command that prints the ports a checkout's gates bind`);
  if (block.macAutomation !== undefined && typeof block.macAutomation !== 'boolean')
    errors.push(`${where} \`macAutomation:\` must be true or false`);
  return errors;
};

const TAIL_LINES = 10;
const tailOf = (result) => {
  const lines = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.split('\n').map((line) => line.trimEnd()).filter(Boolean);
  return lines.length ? `\n${lines.slice(-TAIL_LINES).map((line) => `    ${line}`).join('\n')}` : '';
};

const portBlockers = ({ command, root, runCommand, portHolders }) => {
  const full = `${command} ${shellQuote(root)}`;
  const result = runCommand(full);
  if (result.status !== 0) return [`preflight ports command failed (exit ${result.status ?? 'none'}): \`${full}\`${tailOf(result)}`];
  const tokens = String(result.stdout ?? '').split(/[\s,]+/).filter(Boolean);
  const bad = tokens.filter((token) => !/^\d+$/.test(token) || Number(token) < 1 || Number(token) > 65535);
  if (bad.length) return [`preflight ports command printed ${bad.map((token) => `"${token}"`).join(', ')}, which is not a port: \`${full}\``];
  const blockers = [];
  for (const port of [...new Set(tokens.map(Number))]) {
    const holders = portHolders(port);
    if (typeof holders === 'string') blockers.push(`port ${port} (for ${root}): could not check — ${holders}`);
    else for (const holder of holders)
      blockers.push(`port ${port} (for ${root}) is held by pid ${holder.pid} (${holder.command || 'unknown command'})`);
  }
  return blockers;
};

export const INFRA_FAILURE_MS = 2000;
export const looksLikeInfra = (failures, threshold = INFRA_FAILURE_MS) =>
  failures.length >= 2
  && new Set(failures.map((failure) => failure.taskId)).size >= 2
  && failures.every((failure) =>
    failure.neverReachedApi
    || (Number.isFinite(failure.durationMs) && failure.durationMs < threshold));

export const neverReachedApi = (verification) => {
  if (verification?.producedFiles?.length) return false;
  const counts = Object.values(verification?.tokens ?? {});
  if (!counts.length) return false;
  return !counts.some((count) => Number(count) > 0);
};

export const timedOutWithWork = (verification) => {
  if (verification?.timedOut !== true) return false;
  if (verification?.producedFiles?.length) return true;
  return Object.values(verification?.tokens ?? {}).some((count) => Number(count) > 0);
};

export const clearTaskRuntime = (state, id) => {
  Object.assign(state.tasks[id], { builderAttempt: 0, integrationAttempt: 0, retryAt: null });
  state.integrationQueue = (state.integrationQueue ?? []).filter((queued) => queued !== id);
  releaseLane(state.activeWorkers?.[id]?.laneFile);
  delete state.activeWorkers?.[id];
  delete state.tasks[id].laneDefect;
  delete state.tasks[id].retryFrom;
  delete state.tasks[id].landedBy;
  delete state.tasks[id].landedSha;
  delete state.tasks[id].keptBranch;
  delete state.tasks[id].noOp;
  delete state.epicClose?.acceptances?.[id];
};

export const taskState = (state, id) => state.tasks?.[id] ?? { lifecycle: 'pending', builderAttempt: 0, integrationAttempt: 0 };

export { lifecycleOf };

export const dependenciesPassed = (task, dag, state) => task.dependsOn.every((id) => {
  const dependency = dag.tasks.find((candidate) => candidate.id === id);
  return dependency && TASK_SUCCESS.has(lifecycleOf(dependency, state));
});

export const BLOCKING_LIFECYCLE = new Set(['failed', 'integration_failed', 'blocked']);

export const deriveBlocked = (dag, state) => {
  const transitions = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const task of dag.tasks ?? []) {
      const runtime = state.tasks?.[task.id];
      if (!runtime) continue;
      if (runtime.lifecycle !== 'pending' && runtime.lifecycle !== 'blocked') continue;
      if (runtime.lifecycle === 'blocked' && !runtime.blockedBy) continue;
      const blocker = task.dependsOn.find((id) => BLOCKING_LIFECYCLE.has(state.tasks?.[id]?.lifecycle)) ?? null;
      if (blocker && runtime.lifecycle !== 'blocked') {
        runtime.lifecycle = 'blocked';
        runtime.blockedBy = blocker;
        transitions.push({ id: task.id, lifecycle: 'blocked', blocker });
        changed = true;
      } else if (!blocker && runtime.lifecycle === 'blocked') {
        runtime.lifecycle = 'pending';
        delete runtime.blockedBy;
        transitions.push({ id: task.id, lifecycle: 'pending', blocker: null });
        changed = true;
      } else if (blocker && runtime.blockedBy !== blocker) {
        runtime.blockedBy = blocker;
      }
    }
  }
  return transitions;
};

export const laneTasks = (dag, state = {}, explicitTaskId = null) => (dag?.tasks ?? []).filter((task) => {
  if (explicitTaskId) return task.id === explicitTaskId && !task.gateAfter;
  if (task.gateAfter || task.humanGated) return false;
  const lifecycle = lifecycleOf(task, state);
  if (lifecycle === 'blocked') return Boolean(state.tasks?.[task.id]?.blockedBy);
  return ['pending', 'infra_failed'].includes(lifecycle);
});

export const checkTasks = (dag, state = {}, explicitTaskId = null) => [
  ...laneTasks(dag, state, explicitTaskId),
  ...(dag?.tasks ?? []).filter((task) => (!explicitTaskId || task.id === explicitTaskId)
    && ['ready_to_integrate', 'integrating'].includes(lifecycleOf(task, state))),
];

export const runnableTasks = (dag, state, now = Date.now(), explicitTaskId = null) => dag.tasks.filter((task) => {
  if (explicitTaskId && task.id !== explicitTaskId) return false;
  if (task.gateAfter) return false;
  if (state.activeWorkers?.[task.id]) return false;
  const runtime = taskState(state, task.id);
  const lifecycle = lifecycleOf(task, state);
  if (lifecycle !== 'pending' && lifecycle !== 'infra_failed') return false;
  if (task.humanGated && !explicitTaskId) return false;
  if (runtime.retryAt && runtime.retryAt > now) return false;
  return dependenciesPassed(task, dag, state);
});

export const freeBuilderSlots = (config, state) => Math.max(0,
  Math.max(1, Number(config.maxParallel) || 1) - Object.keys(state.activeWorkers ?? {}).length);

export const repoWideScope = (task) => {
  const paths = task?.allowedPaths ?? [];
  return paths.length === 0 || paths.some((path) => ownScope(path) === '');
};

const activeClaims = (dag, state) => Object.keys(state.activeWorkers ?? {})
  .map((id) => dag.tasks.find((candidate) => candidate.id === id))
  .filter((task) => task && !repoWideScope(task))
  .flatMap((task) => task.allowedPaths.map((path) => ({ id: task.id, path })));

const scopeConflict = (task, claimed) => {
  if (repoWideScope(task)) return null;
  for (const mine of task.allowedPaths) {
    for (const held of claimed) {
      if (ownsOverlap(mine, held.path)) return { path: mine, held };
    }
  }
  return null;
};

export const planBuilderBatch = (dag, config, state, now = Date.now(), explicitTaskId = null, machineSlots = Infinity) => {
  const slots = Math.min(freeBuilderSlots(config, state), machineSlots);
  const runnable = runnableTasks(dag, state, now, explicitTaskId);
  if (explicitTaskId) return { picked: runnable.slice(0, slots), deferred: [] };
  const claimed = activeClaims(dag, state);
  const picked = [];
  const deferred = [];
  for (const task of runnable) {
    if (picked.length >= slots) break;
    const conflict = scopeConflict(task, claimed);
    if (conflict) {
      deferred.push({
        id: task.id,
        path: conflict.path,
        conflictsWith: conflict.held.id,
        heldPath: conflict.held.path,
      });
      continue;
    }
    if (!repoWideScope(task)) claimed.push(...task.allowedPaths.map((path) => ({ id: task.id, path })));
    picked.push(task);
  }
  return { picked, deferred };
};

export const nextBuilderTasks = (dag, config, state, now = Date.now(), explicitTaskId = null) =>
  planBuilderBatch(dag, config, state, now, explicitTaskId).picked;

export const deferralAnnouncements = (deferred, announced = new Map()) => {
  const next = new Map();
  const lines = [];
  for (const entry of deferred) {
    const key = `${entry.conflictsWith}\u0000${entry.path}\u0000${entry.heldPath}`;
    next.set(entry.id, key);
    if (announced.get(entry.id) === key) continue;
    lines.push(
      `task ${entry.id} is deferred: its \`${entry.path}\` overlaps \`${entry.heldPath}\`, held by ${entry.conflictsWith}. It starts when that lane frees.`,
    );
  }
  return { lines, announced: next };
};

export const shouldRetryBuilder = (attempt, budget) => attempt <= budget;

export const canStartIntegration = (state, now = Date.now()) => {
  if (state.activeIntegrator || !(state.integrationQueue?.length)) return false;
  const next = taskState(state, state.integrationQueue[0]);
  return !next.integrationRetryAt || next.integrationRetryAt <= now;
};

export const enqueueIntegration = (state, id) => {
  state.integrationQueue ??= [];
  if (!state.integrationQueue.includes(id) && state.activeIntegrator?.taskId !== id) state.integrationQueue.push(id);
};

export const recordWorkerPid = (state, id, pid) => {
  state.tasks[id].pid = pid;
  state.activeWorkers[id].pid = pid;
};

export const clearWorkerPid = (state, id) => {
  releaseLane(state.activeWorkers[id]?.laneFile);
  delete state.tasks[id]?.pid;
  delete state.activeWorkers[id];
};

export const dequeueIntegration = (state) => state.integrationQueue.shift();

export const nextWakeDelay = (state, now = Date.now(), fallback = 1000) => {
  const retryTimes = Object.values(state.tasks ?? {}).flatMap((task) => [task.retryAt, task.integrationRetryAt]).filter((at) => Number.isFinite(at) && at > now);
  return retryTimes.length ? Math.max(10, Math.min(fallback, Math.min(...retryTimes) - now)) : fallback;
};

export const schedulerDone = (dag, state, now = Date.now(), explicitTaskId = null) =>
  Object.keys(state.activeWorkers ?? {}).length === 0
  && !state.activeIntegrator
  && !(state.integrationQueue?.length)
  && runnableTasks(dag, state, now, explicitTaskId).length === 0
  && !Object.entries(state.tasks ?? {}).some(([id, task]) => (!explicitTaskId || id === explicitTaskId)
    && task.lifecycle === 'pending' && task.retryAt > now);

export const reconcileStaleState = (state, isAlive = () => false) => {
  const recovered = structuredClone(state);
  const stalePids = [];
  recovered.activeWorkers ??= {};
  recovered.integrationQueue ??= [];
  recovered.tasks ??= {};
  for (const [id, worker] of Object.entries(recovered.activeWorkers)) {
    if (worker.pid && isAlive(worker.pid)) stalePids.push(worker.pid);
    const task = recovered.tasks[id] ??= {};
    task.lifecycle = 'pending';
    task.recoveredFrom = 'running';
    delete task.pid;
  }
  recovered.activeWorkers = {};
  if (recovered.activeIntegrator) {
    const { taskId, pid, integrationBase } = recovered.activeIntegrator;
    if (pid && isAlive(pid)) stalePids.push(pid);
    const task = recovered.tasks[taskId] ??= {};
    task.lifecycle = 'ready_to_integrate';
    task.integrationBase = integrationBase;
    recovered.integrationQueue = [taskId, ...recovered.integrationQueue.filter((id) => id !== taskId)];
    recovered.activeIntegrator = null;
  }
  recovered.recoveredAt = new Date().toISOString();
  return { state: recovered, stalePids };
};

export const reconcileWithDag = (state, dag) => {
  const reconciled = structuredClone(state);
  reconciled.tasks ??= {};
  const seeded = [];
  for (const task of dag.tasks) {
    if (reconciled.tasks[task.id]) continue;
    reconciled.tasks[task.id] = {
      lifecycle: 'pending',
      builderAttempt: 0,
      integrationAttempt: 0,
    };
    seeded.push(task.id);
  }
  const orphaned = Object.keys(reconciled.tasks)
    .filter((id) => !dag.tasks.some((task) => task.id === id));
  return { state: reconciled, seeded, orphaned };
};

export const EPIC_LIFECYCLE = new Set(['open', 'awaiting_acceptance', 'closed']);
export const EPIC_OUTCOMES = new Set(['completed', 'completed_with_findings', 'incomplete']);

const TERMINAL_FAILURE = new Set(['failed', 'integration_failed', 'blocked']);
const IN_FLIGHT = new Set(['running', 'ready_to_integrate', 'integrating']);

export const epicCloseRecord = (at = new Date().toISOString()) => ({
  lifecycle: 'open',
  outcome: null,
  reason: null,
  enteredAt: at,
  closedAt: null,
  acceptances: {},
  verifier: null,
  closeout: null,
  history: [],
});

export const supervisorRecord = (decision, commands = [], { at = new Date().toISOString(), taskLifecycle = null, runLifecycles = null } = {}) => {
  const proposals = commands.map((entry) => ({
    command: `afk ${entry.argv.join(" ")}`,
    why: entry.why ?? null,
  }));
  const noOp = isNoOpDecision(decision);
  const idle = !noOp && decision?.recommendation === "leave" && !proposals.length && !decision?.wake;
  if (!decision || idle) return null;
  return {
    at,
    event: decision.event ?? null,
    taskId: decision.evidence?.taskId ?? null,
    taskLifecycle,
    ...(runLifecycles ? { runLifecycles } : {}),
    classification: decision.classification ?? null,
    confidence: decision.confidence ?? null,
    recommendation: decision.recommendation ?? null,
    answer: decision.answer ?? decision.reasoning ?? null,
    proposals,
  };
};

export const supervisorAdvice = (state) => {
  const record = state?.supervisor;
  if (!record) return [];
  if (record.taskId && state?.tasks?.[record.taskId]?.lifecycle !== record.taskLifecycle) return [];
  if (record.runLifecycles && Object.entries(record.runLifecycles)
    .some(([id, lifecycle]) => (state?.tasks?.[id]?.lifecycle ?? "pending") !== lifecycle)) return [];
  const who = record.taskId ? `task ${record.taskId}` : "this run";
  const head = `supervisor · ${who} · ${record.event} → \`${record.recommendation}\` (${record.confidence})`;
  return [
    record.answer ? `${head}: ${record.answer}` : head,
    ...record.proposals.map((entry) =>
      `  \`${entry.command}\`${entry.why ? ` — ${entry.why}` : ""} (advisory; not run)`),
  ];
};

export const deliveryFailureWords = ({ step }) =>
  step === 'push' ? 'push refused' : step === 'error' ? 'PR delivery failed' : `PR ${step} failed`;

export const epicCloseSummary = (state, dag = state?.dag ?? null) => {
  const close = state?.epicClose;
  if (!close) return null;
  const accepted = dag ? acceptedGateIds(dag, state) : Object.keys(close.acceptances ?? {});
  const outstanding = dag
    ? gateAfterTasks(dag).map((task) => task.id).filter((id) => !accepted.includes(id))
    : [];
  const delivery = state?.prDelivery?.status === 'failed' ? state.prDelivery : null;
  const lifecycle = delivery && close.lifecycle === 'closed' ? 'not_delivered' : close.lifecycle;
  const parts = [`epic: ${lifecycle}${close.outcome ? ` (${close.outcome})` : ''}`];
  if (delivery) parts.push(`${deliveryFailureWords(delivery)}: ${delivery.message || 'no message'}`);
  if (close.reason) parts.push(close.reason);
  if (outstanding.length) parts.push(`awaiting acceptance: ${outstanding.join(', ')} — release with --accept=${outstanding.join(',')}`);
  else if (accepted.length) parts.push(`accepted: ${accepted.join(', ')}`);
  if (close.verifier) {
    parts.push(close.verifier.skipped
      ? 'closeout review: skipped'
      : `closeout review: ${close.verifier.recommendation ? recommendationWords(close.verifier).replaceAll('`', '') : 'ran'}${close.verifier.blocking?.length ? ` (${close.verifier.blocking.length} must-fix)` : ''}`);
  }
  return {
    lifecycle,
    outcome: close.outcome ?? null,
    outstanding,
    accepted,
    summary: parts.join('  ·  '),
  };
};

export const ensureEpicClose = (state) => (state.epicClose ??= epicCloseRecord());

export const gateAfterTasks = (dag) => (dag.tasks ?? []).filter((task) => task.gateAfter);

export const acceptedGateIds = (dag, state) =>
  gateAfterTasks(dag)
    .filter((task) => {
      const record = state?.epicClose?.acceptances?.[task.id];
      return Boolean(record)
        && acceptedBy(record, state, task.id)
        && typeof record.at === 'string'
        && lifecycleOf(task, state) === 'passed';
    })
    .map((task) => task.id);

export const acceptedBy = (record, state, id) =>
  record?.by === 'human' || (record?.by === 'delegate' && Boolean(state?.delegations?.[String(id)]));

export const outstandingGates = (dag, state) => {
  const accepted = new Set(acceptedGateIds(dag, state));
  return gateAfterTasks(dag).map((task) => task.id).filter((id) => !accepted.has(id));
};

export const resolveGateAfterTasks = (dag, state) => {
  const resolved = [];
  for (const task of gateAfterTasks(dag)) {
    const runtime = state.tasks?.[task.id];
    if (!runtime || runtime.lifecycle !== 'pending') continue;
    if (!dependenciesPassed(task, dag, state)) continue;
    runtime.lifecycle = AWAITING_ACCEPTANCE;
    delete runtime.blockedBy;
    resolved.push(task.id);
  }
  return resolved;
};

export const recordGateAcceptance = (state, { dag, id, at = new Date().toISOString(), note = null, by = 'human', detail = null }) => {
  const taskId = String(id);
  const task = (dag.tasks ?? []).find((candidate) => candidate.id === taskId);
  if (!task) return { ok: false, reason: `task ${taskId} is not in this epic` };
  if (!task.gateAfter) {
    return { ok: false, reason: `task ${taskId} is not \`gate: after\`; there is nothing to accept` };
  }
  const lifecycle = lifecycleOf(task, state);
  if (lifecycle !== 'passed' && lifecycle !== AWAITING_ACCEPTANCE) {
    return {
      ok: false,
      reason: `task ${taskId} is ${lifecycle}, not passed — a gate cannot be accepted before the work is built, integrated and verified`,
    };
  }
  if (by === 'delegate' && !state.delegations?.[taskId]) {
    return { ok: false, reason: `#${taskId} was not delegated; a human must accept it` };
  }
  if (by !== 'human' && by !== 'delegate') return { ok: false, reason: `unknown acceptor ${JSON.stringify(by)}` };
  const close = ensureEpicClose(state);
  close.acceptances ??= {};
  if (acceptedBy(close.acceptances[taskId], state, taskId)) return { ok: true, already: true };
  close.acceptances[taskId] = by === 'human' ? { at, by: 'human', note } : { at, by, note, ...(detail ?? {}) };
  const runtime = (state.tasks ??= {})[taskId] ??= {};
  runtime.lifecycle = 'passed';
  return { ok: true, already: false };
};

export const epicOutcome = (dag, state) => {
  const tasks = dag.tasks ?? [];
  const lifecycleFor = (task) => lifecycleOf(task, state);
  const inFlight = tasks.filter((task) => IN_FLIGHT.has(lifecycleFor(task))).map((task) => task.id);
  const failed = tasks.filter((task) => TERMINAL_FAILURE.has(lifecycleFor(task))).map((task) => task.id);
  const pending = tasks
    .filter((task) => !IN_FLIGHT.has(lifecycleFor(task))
      && !TERMINAL_FAILURE.has(lifecycleFor(task))
      && !TASK_SUCCESS.has(lifecycleFor(task))
      && lifecycleFor(task) !== AWAITING_ACCEPTANCE)
    .map((task) => task.id);
  const shape = { failed, pending, awaiting: [] };
  if (tasks.length === 0) return { status: 'empty', reason: 'this DAG has no tasks', ...shape };
  if (inFlight.length) {
    return { ...shape, status: 'in_progress', reason: `${inFlight.join(', ')} still in flight` };
  }
  if (failed.length) {
    return {
      ...shape,
      status: 'incomplete',
      reason: `task(s) ${failed.join(', ')} did not pass${pending.length ? `, and ${pending.join(', ')} never ran` : ''}`,
    };
  }
  if (pending.length) {
    return { ...shape, status: 'in_progress', reason: `task(s) ${pending.join(', ')} have not run yet` };
  }
  const awaiting = outstandingGates(dag, state);
  if (awaiting.length) {
    return {
      ...shape,
      awaiting,
      status: 'awaiting_acceptance',
      reason: `every task passed; \`gate: after\` task(s) ${awaiting.join(', ')} await a human's acceptance`,
    };
  }
  const gated = gateAfterTasks(dag).length > 0;
  return { ...shape, status: 'complete', reason: `every task passed or was a confirmed no-op${gated ? ', and every gate was accepted' : ''}` };
};

export const laneVerified = (verification) =>
  Boolean(
    verification &&
    (verification.agentExitCode === 0 || Boolean(verification.salvage)) &&
    !verification.blocked &&
    !verification.checksInvalidated?.length &&
    (verification.producedFiles?.length ?? 0) > 0 &&
    (verification.checks ?? []).every((check) => check.skipped || check.code === 0),
  );
