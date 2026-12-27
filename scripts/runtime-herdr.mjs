import { execFile } from 'node:child_process';
import { accessSync, appendFileSync, constants, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWrite, buildHerdrAgentStartArgs, checklistContinuation, continuationFloorMs, looksLikeAuthDeath, mainCheckout, MAX_CHECKLIST_CONTINUATIONS, notify as baseNotify, openChecklistLine, readOpenChecklistItems, resolveBackend, run } from './lib.mjs';
import { preflightSettings } from './roles.mjs';
import { permissionBrokerArgs } from './permission-broker.mjs';

const exec = promisify(execFile);
const runnerDir = dirname(dirname(fileURLToPath(import.meta.url)));

const POLL_MS = 5_000;
const TRANSCRIPT_EVERY_TICKS = 6;
export const HERDR_STOP_TIMEOUT_MS = 5_000;
const IDLE_UNREPORTED_MS = 90_000;
const BLOCKED_EXTRA_MS = 45 * 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const herdr = async (...args) => {
  try {
    const { stdout } = await exec('herdr', args.map(String));
    try { return JSON.parse(stdout); } catch { return stdout; }
  } catch (err) {
    const detail = (err.stderr || err.stdout || '').trim().slice(0, 300);
    throw new Error(`herdr ${args[0]} ${args[1] ?? ''}: ${detail || err.message}`);
  }
};

const herdrBin = (() => {
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (!dir) continue;
    const candidate = join(dir, 'herdr');
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
})();

const isShellToken = (value) => /^[A-Za-z0-9._-]+$/.test(String(value ?? ''));

export const laneClick = (workspaceId) =>
  (herdrBin && isShellToken(workspaceId)
    ? `${herdrBin} workspace focus ${workspaceId}`
    : null);

export const notify = (message, {
  workspaceId = null,
  subtitle = null,
  taskId = null,
  root = process.cwd(),
  kind = null,
} = {}) =>
  baseNotify({
    kind,
    title: `AFK runner — ${root.split('/').filter(Boolean).pop() ?? 'repo'}`,
    subtitle,
    message,
    level: 'error',
    group: taskId ? `afk-lane-${taskId}` : null,
    execute: laneClick(workspaceId),
  });

const epicOf = (root) => {
  try {
    const { dag } = JSON.parse(
      readFileSync(resolve(root, '.afk', 'state.json'), 'utf8'));
    return dag?.epic?.id ? dag.epic : null;
  } catch { return null; }
};
const cleanTitle = (title) =>
  String(title ?? '').replace(/^\s*epic\s*[:\u2014-]\s*/i, '').trim();

const LABEL_BUDGET = 38;
const clip = (text) => {
  if (text.length <= LABEL_BUDGET) return text;
  const cut = text.slice(0, LABEL_BUDGET);
  const space = cut.lastIndexOf(' ');
  return `${(space > LABEL_BUDGET / 2 ? cut.slice(0, space) : cut).trimEnd()}\u2026`;
};

export const parentLabel = (root) => {
  const epic = epicOf(root);
  if (!epic) return basename(root);
  const title = cleanTitle(epic.title) || basename(root);
  return clip(`#${epic.id} · ${title}`);
};
export const laneLabel = (root, task) => {
  const epic = epicOf(root);
  return clip(`${epic ? `${epic.id}/` : ''}#${task.id} · ${cleanTitle(task.title)}`);
};

const registryPath = (root) => resolve(root, '.afk', 'herdr.json');
const loadRegistry = (root) => {
  try { return JSON.parse(readFileSync(registryPath(root), 'utf8')); }
  catch { return { parentWorkspaceId: null, parentPaneId: null, tasks: {} }; }
};
const saveRegistry = (root, registry) =>
  atomicWrite(registryPath(root), `${JSON.stringify(registry, null, 2)}\n`);

let registryTurn = Promise.resolve();
const withRegistry = (root, fn) => {
  const turn = registryTurn.then(() => fn(loadRegistry(root)));
  registryTurn = turn.catch(() => {});
  return turn;
};

const paneAlive = async (paneId) => {
  try { await herdr('pane', 'rename', paneId, '--clear'); return true; }
  catch { return false; }
};

export { mainCheckout };

const createParent = async (root, registry) => {
  const res = await herdr('workspace', 'create', '--cwd', root,
    '--label', parentLabel(root), '--no-focus');
  registry.parentWorkspaceId = res.result.workspace.workspace_id;
  registry.parentPaneId = res.result.root_pane.pane_id;
  saveRegistry(root, registry);
};

const adoptExistingParent = async (root, registry) => {
  let workspaces;
  try {
    const res = await herdr('workspace', 'list');
    workspaces = (res.result?.workspaces ?? [])
      .filter((candidate) => candidate.label === parentLabel(root));
  } catch {
    return false;
  }
  const expected = resolve(root);
  for (const workspace of workspaces) {
    if (!workspace?.workspace_id) continue;
    let listed;
    try {
      listed = await herdr('pane', 'list', '--workspace', workspace.workspace_id);
    } catch { continue; }
    const panes = listed.result?.panes ?? [];
    const rooted = panes.filter((pane) => resolve(pane.cwd ?? '') === expected);
    const pane = rooted.find(({ tab_id }) => tab_id === workspace.active_tab_id)
      ?? rooted[0];
    if (!pane?.pane_id) continue;
    registry.parentWorkspaceId = workspace.workspace_id;
    registry.parentPaneId = pane.pane_id;
    saveRegistry(root, registry);
    return true;
  }
  return false;
};

const ensureParentWorkspace = async (root, registry) => {
  if (registry.parentWorkspaceId && !registry.parentPaneId) {
    try { await herdr('workspace', 'close', registry.parentWorkspaceId); } catch {}
    registry.parentWorkspaceId = null;
  }
  if (!registry.parentWorkspaceId) {
    if (!await adoptExistingParent(root, registry)) await createParent(root, registry);
  }
  else try {
    await herdr('workspace', 'rename', registry.parentWorkspaceId, parentLabel(root));
  } catch {}
  return registry.parentWorkspaceId;
};

const adoptLane = ({ root, task, worktree }) => withRegistry(root, async (registry) => {
  const existing = registry.tasks[task.id];
  if (existing && await paneAlive(existing.paneId)) {
    await herdr('pane', 'rename', existing.paneId, laneLabel(root, task));
    if (existing.workspaceId) try {
      await herdr('workspace', 'rename', existing.workspaceId, laneLabel(root, task));
    } catch {}
    return existing;
  }
  const open = async () => herdr('worktree', 'open', '--path', worktree,
    '--cwd', mainCheckout(root),
    '--label', laneLabel(root, task), '--no-focus');
  try { await ensureParentWorkspace(root, registry); } catch {}
  const res = await open();
  const lane = {
    workspaceId: res.result?.workspace?.workspace_id
      ?? res.result?.worktree?.workspace_id,
    paneId: res.result?.root_pane?.pane_id ?? res.result?.workspace?.root_pane?.pane_id,
    worktree,
    label: laneLabel(root, task),
  };
  if (!lane.paneId) throw new Error(`herdr worktree open returned no pane id: ${JSON.stringify(res)}`);
  registry.tasks[task.id] = lane;
  saveRegistry(root, registry);
  return lane;
});

const parentPane = (root, say) => withRegistry(root, async (registry) => {
  if (registry.parentPaneId && await paneAlive(registry.parentPaneId))
    return registry.parentPaneId;
  registry.parentWorkspaceId = null;
  registry.parentPaneId = null;
  await ensureParentWorkspace(root, registry);
  say(`HERDR: parent workspace ${registry.parentWorkspaceId} (re)created for the integrator.`);
  return registry.parentPaneId;
});

const LANE_RESCUE_MS = 10_000;

const readoptLanes = async (root, registry, rescueMs) => {
  const lanes = Object.entries(registry.tasks ?? {})
    .filter(([, lane]) => lane?.paneId && lane?.worktree);
  if (!lanes.length) return;
  const rescue = (async () => {
    for (const [id, lane] of lanes) {
      try {
        if (!await paneAlive(lane.paneId)) continue;
        const res = await herdr('worktree', 'open', '--path', lane.worktree,
          '--cwd', mainCheckout(root),
          '--label', lane.label ?? basename(lane.worktree), '--no-focus');
        const workspaceId = res.result?.workspace?.workspace_id
          ?? res.result?.worktree?.workspace_id;
        const paneId = res.result?.root_pane?.pane_id
          ?? res.result?.workspace?.root_pane?.pane_id;
        if (workspaceId && paneId) registry.tasks[id] = { ...lane, workspaceId, paneId };
      } catch {}
    }
  })();
  await Promise.race([rescue.catch(() => {}), sleep(rescueMs)]);
};

export const recreateParent = (root, say, { rescueMs = LANE_RESCUE_MS } = {}) =>
  withRegistry(root, async (registry) => {
    const doomed = registry.parentWorkspaceId;
    registry.parentWorkspaceId = null;
    registry.parentPaneId = null;
    await createParent(root, registry);
    await readoptLanes(root, registry, rescueMs);
    if (doomed) try { await herdr('workspace', 'close', doomed); } catch {}
    saveRegistry(root, registry);
    say(`HERDR: parent workspace ${registry.parentWorkspaceId} rebuilt for the integrator.`);
    return { paneId: registry.parentPaneId, workspaceId: registry.parentWorkspaceId };
  });

export const closeHerdrLane = (root, taskId) => withRegistry(root, async (registry) => {
  const lane = registry.tasks[taskId];
  if (!lane) return;
  try { await herdr('workspace', 'close', lane.workspaceId); } catch {}
  delete registry.tasks[taskId];
  saveRegistry(root, registry);
});

const interruptPane = async (paneId) => {
  try {
    await herdr('agent', 'send-keys', paneId, 'ctrl+c');
    await sleep(500);
    await herdr('agent', 'send-keys', paneId, 'ctrl+c');
    await sleep(1000);
    return true;
  } catch { return false; }
};

const agentState = async (target) => {
  try {
    const result = await herdr('agent', 'get', target);
    return result?.result?.agent ? 'live' : 'gone';
  } catch (err) {
    return /agent_(?:not_found|not_running)|pane_not_found|no agent|not available/i.test(err.message)
      ? 'gone'
      : 'unknown';
  }
};

const stopAgent = async (name, pane) => {
  const before = await agentState(name);
  if (before === 'gone') return true;
  if (before !== 'live' || !await interruptPane(pane)) return false;
  const deadline = Date.now() + HERDR_STOP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const state = await agentState(name);
    if (state === 'gone') return true;
    if (state === 'unknown') return false;
    await interruptPane(pane);
  }
  return false;
};

export const closeHerdrEpic = (root, { lanes = false } = {}) => withRegistry(root, async (registry) => {
  if (!registry.parentWorkspaceId && !registry.parentPaneId && !Object.keys(registry.tasks ?? {}).length)
    return null;
  const reaped = { panes: 0, workspaces: 0 };
  const close = async (workspaceId) => {
    if (!workspaceId) return;
    try { await herdr('workspace', 'close', workspaceId); reaped.workspaces += 1; } catch {}
  };
  if (registry.parentPaneId && await interruptPane(registry.parentPaneId)) reaped.panes += 1;
  await close(registry.parentWorkspaceId);
  registry.parentWorkspaceId = null;
  registry.parentPaneId = null;
  if (lanes) {
    for (const lane of Object.values(registry.tasks ?? {})) await close(lane?.workspaceId);
    registry.tasks = {};
  }
  if (Object.keys(registry.tasks ?? {}).length) saveRegistry(root, registry);
  else rmSync(registryPath(root), { force: true });
  return reaped;
});

const SCROLLBACK_LINES = 2000;

export const paneText = (response) =>
  (typeof response === 'string' ? response : response?.result?.text ?? '') || '';

export const readPaneOutput = async (paneId) => {
  if (!paneId) return null;
  try {
    return paneText(await herdr('pane', 'read', paneId,
      '--source', 'recent', '--lines', SCROLLBACK_LINES, '--format', 'text')) || null;
  } catch { return null; }
};

const settingsPath = (worktree) => resolve(worktree, '.claude', 'settings.local.json');
const writePreflight = (worktree, role) => atomicWrite(
  settingsPath(worktree),
  `${JSON.stringify(preflightSettings(role, worktree), null, 2)}\n`,
);

const clearPreflight = (worktree) => {
  rmSync(settingsPath(worktree), { force: true });
  const dir = resolve(worktree, '.claude');
  try {
    if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
  } catch {}
};

const claudeConfigPath = () => resolve(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
export const trustWorkspace = (dir) => {
  const path = claudeConfigPath();
  const key = realpathSync(dir);
  let config = {};
  try { config = JSON.parse(readFileSync(path, 'utf8')); } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`${path} is unreadable (${error.message})`);
  }
  if (config.projects?.[key]?.hasTrustDialogAccepted === true) return;
  config.projects = { ...config.projects, [key]: { ...config.projects?.[key], hasTrustDialogAccepted: true } };
  const temporary = `${path}.afk.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
};

const trustOrWarn = (dir, key, say) => {
  try { trustWorkspace(dir); } catch (error) {
    say(`HERDR: lane ${key} could not trust ${dir} for claude (${error.message}); it may stop at the trust dialog.`);
  }
};

const reportPath = (cwd) => resolve(cwd, '.afk-report.json');

export const phaseLogPath = (runDir) => resolve(runDir, 'phases.jsonl');

export const recordPhase = (runDir, report, last) => {
  if (!report?.status) return last;
  const key = `${report.status}/${report.phase ?? ''}`;
  if (key === last) return last;
  try {
    appendFileSync(phaseLogPath(runDir), `${JSON.stringify({
      at: report.updatedAt ?? new Date().toISOString(),
      status: report.status,
      phase: report.phase ?? null,
      step: report.step ?? null,
      total: report.total ?? null,
      reason: report.reason ?? null,
    })}\n`);
  } catch {
    return last;
  }
  return key;
};
const readReport = (cwd) => {
  try { return JSON.parse(readFileSync(reportPath(cwd), 'utf8')); }
  catch { return null; }
};

export const transcriptFile = (cwd, since, marker) => {
  const dir = resolve(homedir(), '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  try {
    const candidates = readdirSync(dir)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => ({ path: resolve(dir, f), mtime: statSync(resolve(dir, f)).mtimeMs }))
      .filter((f) => f.mtime >= since)
      .sort((a, b) => b.mtime - a.mtime);
    for (const candidate of candidates) {
      try {
        if (readFileSync(candidate.path, 'utf8').includes(marker)) return candidate.path;
      } catch {}
    }
    return null;
  } catch { return null; }
};

export const transcriptShowsAuthDeath = (slice) =>
  String(slice ?? '').split('\n').some((line) => {
    if (!line) return false;
    try { return JSON.parse(line)?.isApiErrorMessage === true && looksLikeAuthDeath(line); }
    catch { return false; }
  });

export const transcriptLimit = (slice) => {
  for (const line of String(slice ?? '').split('\n')) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o?.isApiErrorMessage !== true || o.error !== 'rate_limit') continue;
    const q = o.quotaLimits ?? o.apiErrorParams?.rate_limit_info ?? {};
    return {
      status: 'rejected',
      rateLimitType: q.rateLimitType ?? 'rate limit',
      ...(typeof q.resetsAt === 'number' ? { resetsAt: q.resetsAt } : {}),
    };
  }
  return null;
};

export const makeTranscriptWatcher = (cwd, since, marker) => {
  let file = null;
  let offset = 0;
  let usageSeen = false;
  const tokens = { input: 0, output: 0, cacheRead: 0 };
  const watcher = {
    tokens,
    limit: null,
    hasUsage: () => usageSeen,
    scan() {
      file ??= transcriptFile(cwd, since, marker);
      if (!file) return false;
      let text = '';
      try { text = readFileSync(file, 'utf8'); } catch { return false; }
      const end = text.lastIndexOf('\n') + 1;
      const fresh = text.slice(offset, Math.max(offset, end));
      offset = Math.max(offset, end);
      if (!fresh) return false;
      for (const line of fresh.split('\n')) {
        if (!line) continue;
        try {
          const usage = JSON.parse(line)?.message?.usage;
          if (usage) {
            usageSeen = true;
            tokens.input += usage.input_tokens ?? 0;
            tokens.output += usage.output_tokens ?? 0;
            tokens.cacheRead += usage.cache_read_input_tokens ?? 0;
          }
        } catch {}
      }
      watcher.limit ??= transcriptLimit(fresh);
      return transcriptShowsAuthDeath(fresh);
    },
  };
  return watcher;
};

const agentLabel = (key, attempt) =>
  `afk-${String(key).toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${attempt}`.slice(0, 32);

const pointerPrompt = (promptPath, phases) =>
  `Read the file ${promptPath} and execute its instructions in the current directory.\n\n`
  + `Work through these phases in order: ${phases.join(' → ')}.\n`
  + `At the START of each phase, run: node ${runnerDir}/scripts/report.mjs --status working --phase <name> --step <n> --total ${phases.length}\n`
  + `When completely finished, run: node ${runnerDir}/scripts/report.mjs --status done `
  + `(or --status failed --reason "why" if you cannot complete the task). Then stop.`;

export const laneAgentStartArgs = (input) => buildHerdrAgentStartArgs(input);

const ANSI_RE = /\u001b\[[0-?]*[ -\/]*[@-~]/g;
const QUOTA_TEXT = /you(?:'|’)ve hit your usage limit|usage limit reached|quota exceeded|insufficient_quota/i;
const AUTH_TEXT = /401 unauthorized|missing bearer|not logged in|no credentials|authentication required/i;
const THROTTLE_TEXT = /too many requests|\b429\b/i;
const atLineStart = (re) => new RegExp(`(?:^|\\n)\\s*(?:error:\\s*)?(?:${re.source})`, 'im');
const classify = (text, anchored) => {
  const hit = (re) => (anchored ? atLineStart(re) : re).test(text);
  if (hit(QUOTA_TEXT)) return 'quota';
  if (hit(AUTH_TEXT)) return 'auth';
  if (hit(THROTTLE_TEXT)) return 'rate-limit';
  return null;
};

export const codexTerminalFailure = (text) => {
  const plain = [];
  const events = [];
  for (const line of String(text ?? '').replace(ANSI_RE, '').split('\n')) {
    let event = null;
    try { event = JSON.parse(line); } catch {}
    if (event && typeof event === 'object') {
      if (event.type === 'turn.failed' || event.type === 'error')
        events.push(`${event.error?.message ?? ''} ${event.message ?? ''}`);
    } else plain.push(line);
  }
  const fromEvents = events.map((message) => classify(message, false));
  for (const kind of ['quota', 'auth', 'rate-limit']) if (fromEvents.includes(kind)) return kind;
  return classify(plain.join('\n'), true);
};

export const orphanFromNameTaken = (message) => {
  const text = String(message ?? '');
  if (!/agent_name_taken/.test(text)) return null;
  const workspaceId = /workspace_id=([A-Za-z0-9._-]+)/.exec(text)?.[1] ?? null;
  const paneId = /pane_id=([A-Za-z0-9._-]+(?::[A-Za-z0-9._-]+)?)/.exec(text)?.[1] ?? null;
  return workspaceId ? { workspaceId, paneId } : null;
};

export const reapTarget = (message, ourWorkspace) => {
  const orphan = orphanFromNameTaken(message);
  if (!orphan || orphan.workspaceId === ourWorkspace) return null;
  return orphan;
};

const LADDER_RESTART_MS = 1_000;

const AGENT_GONE = /agent_not_running|agent_not_found|no such agent/i;

const runHerdrAgent = async ({ role, key, taskId, cwd, paneId, workspaceId, agent, promptPath, say, onPid, attempt, recoverPane = null, checklistPath = null, idleUnreportedMs = IDLE_UNREPORTED_MS }) => {
  let pane = paneId;
  let workspace = workspaceId;
  rmSync(reportPath(cwd), { force: true });
  const name = agentLabel(key, attempt);
  const startedAt = Date.now();
  const backend = resolveBackend(agent.backend ?? 'claude');
  const watcher = backend === 'claude' ? makeTranscriptWatcher(cwd, startedAt, promptPath) : null;
  let paneBaseline = null;
  const finish = (result) => {
    watcher?.scan();
    rmSync(reportPath(cwd), { force: true });
    return {
      ...(watcher?.hasUsage() ? { tokens: watcher.tokens } : {}),
      paneId: pane,
      paneBaseline,
      ...result,
    };
  };
  const finishStopped = async (result) => {
    const stopped = await stopAgent(name, pane);
    const keepDone = backend !== 'codex' && result.status === 0;
    return finish(stopped || keepDone ? result : {
      ...result,
      status: 1,
      agentStillRunning: true,
    });
  };

  await interruptPane(pane);
  paneBaseline = await readPaneOutput(pane);

  const broker = backend === 'claude'
    ? permissionBrokerArgs({ promptPath, taskId, runnerDir })
    : [];
  let recovered = false;
  let reaped = false;
  let unsafePriorAgent = false;
  const startAgent = async () => {
    for (let wait = 2_000; ; wait *= 2) {
      if (backend === 'claude') trustOrWarn(cwd, key, say);
      try {
        return await herdr(...laneAgentStartArgs({ name, pane, agent, broker, launchDir: dirname(promptPath), cwd }));
      } catch (err) {
        if (recoverPane && !recovered && /agent_pane_busy/.test(err.message)) {
          const occupied = await agentState(pane);
          if (occupied !== 'gone') {
            unsafePriorAgent = true;
            throw new Error(
              occupied === 'live'
                ? `lane ${key} prior agent is still running in pane ${pane}`
                : `lane ${key} cannot verify whether pane ${pane} is free`,
            );
          }
          recovered = true;
          say(`HERDR: lane ${key} pane ${pane} is held by a stale agent; moving to a fresh pane.`);
          ({ paneId: pane, workspaceId: workspace } = await recoverPane());
          paneBaseline = await readPaneOutput(pane);
          wait = LADDER_RESTART_MS;
          continue;
        }
        const orphan = reaped ? null : reapTarget(err.message, workspace);
        if (orphan) {
          reaped = true;
          if (!orphan.paneId || !await paneAlive(orphan.paneId)) {
            say(`HERDR: lane ${key} name ${name} held by stale workspace ${orphan.workspaceId}; reaping it.`);
            try { await herdr('workspace', 'close', orphan.workspaceId); } catch {}
            wait = LADDER_RESTART_MS;
            continue;
          }
        }
        if (wait > 16_000) throw err;
        say(`HERDR: lane ${key} agent start not ready (${err.message.split('\n')[0]}); retrying in ${wait / 1000}s.`);
        await sleep(wait);
      }
    }
  };
  let agentStarted = false;
  try {
    const started = await startAgent();
    agentStarted = true;
    const pid = started.result?.agent?.pid;
    if (pid) onPid(pid);
    say(`HERDR: lane ${key} agent ${name} in workspace ${workspace} pane ${pane}.`);
    const prompt = pointerPrompt(promptPath, role.phases);
    try { await herdr('agent', 'wait', name, '--until', 'idle', '--timeout', 60_000); } catch {}
    await herdr('agent', 'prompt', name, prompt);

    try {
      await herdr('agent', 'wait', name, '--until', 'working', '--timeout', 20_000);
    } catch {
      const stillIdle = await herdr('agent', 'get', name).catch(() => null);
      if (stillIdle?.result?.agent?.status === 'idle' && !readReport(cwd)) {
        say(`HERDR: lane ${key} never picked up its prompt; sending it once more.`);
        await herdr('agent', 'prompt', name, prompt);
      }
    }
  } catch (err) {
    const stopped = !unsafePriorAgent && (!agentStarted || await stopAgent(name, pane));
    say(`HERDR: lane ${key} failed to start: ${err.message.split('\n')[0]}`);
    notify(`Task ${key} could not start: ${err.message.split('\n')[0]}`, {
      workspaceId: workspace,
      taskId,
      subtitle: `#${key} failed to start`,
      kind: 'lane_start_failed',
    });
    return finish(stopped ? { status: 1, timedOut: false, launchFailed: true, launchError: err.message } : {
      status: 1, timedOut: false, agentStillRunning: true,
    });
  }

  const runDir = dirname(promptPath);
  let lastPhase = null;
  let deadline = startedAt + agent.timeoutMs;
  let blockedExtended = false;
  let idleSince = null;
  let continuations = 0;
  let deadTicks = 0;
  let tick = 0;
  let lastLoggedOutput = 0;
  while (Date.now() < deadline) {
    tick += 1;
    let state = 'unknown';
    try {
      const waited = await herdr('agent', 'wait', name,
        '--until', 'idle', '--until', 'done', '--until', 'blocked',
        '--timeout', POLL_MS);
      state = waited.result?.agent?.status ?? 'idle';
      deadTicks = 0;
    } catch (err) {
      if (AGENT_GONE.test(err.message)) {
        deadTicks += 1;
        if (deadTicks >= 3) {
          const last = readReport(cwd);
          if (last?.status === 'done') return finish({ status: 0, timedOut: false, report: last });
          say(`HERDR: lane ${key} agent process died.`);
          notify(`Task ${key} agent process died.`, { workspaceId: workspace, taskId, subtitle: `#${key} died`, kind: 'lane_died' });
          const died = finish({ status: 1, timedOut: false, agentDied: true });
          const didNothing = !died.tokens && !last && lastPhase === null;
          return didNothing
            ? { ...died, launchFailed: true, launchError: 'the agent process died before it did anything' }
            : died;
        }
      }
    }

    if (watcher && tick % TRANSCRIPT_EVERY_TICKS === 0) {
      const authDead = watcher.scan();
      if (watcher.tokens.output > lastLoggedOutput) {
        lastLoggedOutput = watcher.tokens.output;
        say(`HERDR: lane ${key} tokens in=${watcher.tokens.input} out=${watcher.tokens.output} cacheRead=${watcher.tokens.cacheRead}.`);
      }
      if (authDead) {
        say(`HERDR: lane ${key} hit an auth failure — the claude login has expired. Run: claude auth login`);
        notify('The claude login expired mid-run. Re-login to continue.', { workspaceId: workspace, taskId, subtitle: 'login expired', kind: 'auth_expired' });
        return finishStopped({ status: 1, timedOut: false, authFailure: true });
      }
      if (watcher.limit) {
        say(`HERDR: lane ${key} hit a Claude usage limit (${watcher.limit.rateLimitType}).`);
        return finishStopped({ status: 1, timedOut: false, rateLimited: true, rateLimit: watcher.limit });
      }
    }

    if (backend === 'codex') {
      const currentPane = await readPaneOutput(pane);
      const attemptPane = currentPane === null || paneBaseline === null
        ? null
        : paneBaseline && currentPane.startsWith(paneBaseline)
          ? currentPane.slice(paneBaseline.length)
          : paneBaseline ? null : currentPane;
      const failure = codexTerminalFailure(attemptPane);
      if (failure === 'quota') {
        say(`HERDR: lane ${key} hit a Codex quota rejection.`);
        return finishStopped({ status: 1, timedOut: false, rateLimited: true, quotaRejected: true });
      }
      if (failure === 'rate-limit') {
        say(`HERDR: lane ${key} hit a transient Codex rate limit.`);
        return finishStopped({ status: 1, timedOut: false, rateLimited: true });
      }
      if (failure === 'auth') {
        say(`HERDR: lane ${key} hit a Codex authentication failure. Run: codex login`);
        return finishStopped({ status: 1, timedOut: false, authFailure: true });
      }
    }

    const report = readReport(cwd);
    lastPhase = recordPhase(runDir, report, lastPhase);
    if (report?.status === 'done') return finishStopped({ status: 0, timedOut: false, report });
    if (report?.status === 'failed') {
      say(`HERDR: lane ${key} reported failed: ${report.reason ?? 'no reason'}`);
      return finishStopped({ status: 1, timedOut: false, report });
    }

    if (state === 'blocked' && !blockedExtended) {
      blockedExtended = true;
      deadline += BLOCKED_EXTRA_MS;
      say(`HERDR: lane ${key} is blocked — agent needs input. Open herdr (workspace ${workspace}).`);
      notify(`Task ${key} is blocked and needs your input.`, { workspaceId: workspace, taskId, subtitle: `#${key} blocked`, kind: 'lane_blocked' });
    }
    if (state === 'idle' || state === 'done') {
      idleSince ??= Date.now();
      if (Date.now() - idleSince > idleUnreportedMs) {
        const worthIt = continuations < MAX_CHECKLIST_CONTINUATIONS
          && deadline - Date.now() >= continuationFloorMs(agent.timeoutMs);
        const open = worthIt ? readOpenChecklistItems(checklistPath, role.phases.at(-1)) : [];
        if (open.length) {
          continuations += 1;
          say(`HERDR: lane ${key} idle with ${openChecklistLine(open)} — continuing (${continuations}/${MAX_CHECKLIST_CONTINUATIONS}).`);
          try {
            await herdr('agent', 'prompt', name, checklistContinuation(open));
            idleSince = null;
            continue;
          } catch {}
        }
        say(`HERDR: lane ${key} idle without a report — handing to the verifier.`);
        return finishStopped({ status: 0, timedOut: false });
      }
    } else {
      idleSince = null;
    }
  }
  if (continuations) {
    say(`HERDR: lane ${key} hit the deadline during a checklist continuation — handing to the verifier as it stood.`);
    return finishStopped({ status: 0, timedOut: false });
  }
  say(`HERDR: lane ${key} hit the ${blockedExtended ? 'extended ' : ''}deadline.`);
  return finishStopped({ status: 1, timedOut: true });
};

export const runHerdrRole = async ({ role, root, task, worktree, agent, promptPath, attempt, say = console.log, onPid = () => {}, checklistPath = null, idleUnreportedMs = IDLE_UNREPORTED_MS }) => {
  const captureAttemptPane = (result, output) => {
    if (output === null || result?.paneBaseline === null) return null;
    if (!result?.paneBaseline) return output;
    return output.startsWith(result.paneBaseline)
      ? output.slice(result.paneBaseline.length)
      : output;
  };
  const key = role.laneKey(task.id);
  if (role.pane === 'lane') {
    const lane = await adoptLane({ root, task, worktree });
    const backend = resolveBackend(agent.backend ?? 'claude');
    if (backend === 'claude') writePreflight(worktree, role);
    const result = await runHerdrAgent({
      role, key, taskId: task.id, cwd: worktree, paneId: lane.paneId, workspaceId: lane.workspaceId,
      agent, promptPath, say, onPid, attempt, checklistPath, idleUnreportedMs,
      recoverPane: async () => {
        await closeHerdrLane(root, task.id);
        return adoptLane({ root, task, worktree });
      },
    });
    if (backend === 'claude') clearPreflight(worktree);
    return {
      ...result,
      paneOutput: captureAttemptPane(result, await readPaneOutput(result.paneId)),
    };
  }
  let paneId;
  try {
    paneId = await parentPane(root, say);
  } catch (err) {
    if (err.code) throw err;
    return { status: 1, timedOut: false, launchFailed: true, launchError: err.message, paneOutput: null };
  }
  try { await herdr('pane', 'rename', paneId, agentLabel(key, attempt)); } catch {}
  const registry = loadRegistry(root);
  const result = await runHerdrAgent({
    role, key, taskId: task.id, cwd: root, paneId, workspaceId: registry.parentWorkspaceId,
    agent, promptPath, say, onPid, attempt,
    recoverPane: () => recreateParent(root, say),
  });
  return {
    ...result,
    paneOutput: captureAttemptPane(result, await readPaneOutput(result.paneId)),
  };
};
