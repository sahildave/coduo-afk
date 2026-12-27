import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import {
  atomicWrite, buildAgentCommand, checkFailed, checkFailureReason, checkResult,
  checklistContinuation, checkTimeoutMs, continuationFloorMs, DEFAULT_BACKEND, MAX_CHECKLIST_CONTINUATIONS, openChecklistLine, readOpenChecklistItems, withTimeBudget, DEFAULT_PROTECTED_EDITS,
  ensureDir, globToRegExp, isBookkeeping, isProtectedPath, isRustCheck, MANIFEST_FILES,
  nulRecords, outsideTicketPaths, parseStatusPaths, run, runAsync, shellQuote, shouldSkipRustChecks,
} from './lib.mjs';
import { finalText, parseStream, sessionIdOf } from './agent-stats.mjs';
import { lessonFromReport } from './defects.mjs';
import { CWD, roleAgent, roleFor, rolePrompt } from './roles.mjs';
import { neverReachedApi } from './scheduler.mjs';
import { codexTerminalFailure, runHerdrRole, transcriptFile } from './runtime-herdr.mjs';
import { checkRerunRecord, classifyGateFailure, earnsGateRerun } from './supervisor.mjs';
import { attachLaneVerification, listAfkWorktrees, moveBranchKeepingFiles } from './worktree.mjs';
import { modelCheck, modelSwitchLine } from './model-check.mjs';
import { BROKER_LOG_FILE } from './permission-broker.mjs';

const LIMIT_RE = /(session[ _]limit|usage[ _]limit|rate[ _]limit|quota[ _]exceeded|too many requests|agent[ _]limit|resets? (at )?\d)/i;

const statusPaths = (cwd) => parseStatusPaths(run('git status --porcelain -z --no-renames -uall', { cwd }).stdout);

const TREE_LISTING_MAX_BYTES = 256 * 1024 * 1024;

const filesNotAt = (cwd, sha, files) => {
  if (!files.length) return [];
  const listing = run(`git ls-tree -r --name-only ${shellQuote(sha)}`, { cwd, maxBuffer: TREE_LISTING_MAX_BYTES });
  if (listing.error || listing.status !== 0) return null;
  const known = new Set(listing.stdout.split('\n').map((line) => line.replace(/^"|"$/g, '')));
  return files.filter((file) => !known.has(file));
};

const EDIT_TOOLS = new Map([
  ['Write', 'file_path'], ['Edit', 'file_path'], ['MultiEdit', 'file_path'],
  ['NotebookEdit', 'notebook_path'],
]);

export const laneGrant = (worktree, allowWrite) => [
  ...(allowWrite ?? [CWD]).map((entry) => (entry === CWD ? worktree : entry)),
  tmpdir(),
];

const realpathIfExists = (path) => {
  try { return realpathSync.native(path); } catch { return null; }
};
const canonical = (target) => {
  let head = resolve(target);
  const tail = [];
  for (;;) {
    const real = realpathIfExists(head);
    if (real !== null) return tail.length ? join(real, ...tail) : real;
    const parent = dirname(head);
    if (parent === head) return resolve(target);
    tail.unshift(basename(head));
    head = parent;
  }
};

const within = (path, root) => path === root || path.startsWith(`${root}${sep}`);

const REFUSED = /operation not permitted|permission|not allowed|denied|no such tool|disabled for this session|allowed working directories|was blocked/i;

export const foreignWrites = (raw, worktree, grant, deny = []) => {
  const lane = canonical(worktree);
  const allowed = grant.map(canonical);
  const forbidden = deny.map(canonical);
  const found = new Map();
  const pending = new Map();
  for (const line of String(raw).split('\n')) {
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    if (message?.type === 'item.completed' && message.item?.type === 'file_change') {
      const refused = message.item.status === 'failed';
      for (const change of message.item.changes ?? []) {
        const declared = typeof change === 'string' ? change : change?.path;
        if (typeof declared !== 'string' || !declared) continue;
        const path = canonical(resolve(lane, declared));
        if (within(path, lane)) continue;
        if (!forbidden.some((dir) => within(path, dir)) && allowed.some((dir) => within(path, dir))) continue;
        const entry = found.get(path) ?? { tool: 'file_change', path, refused };
        if (!refused) entry.refused = false;
        found.set(path, entry);
      }
      continue;
    }
    for (const block of message?.message?.content ?? []) {
      if (block.type === 'tool_result') {
        const entry = pending.get(block.tool_use_id);
        if (!entry) continue;
        const text = JSON.stringify(block.content ?? '');
        entry.refused = Boolean(block.is_error || REFUSED.test(text));
        continue;
      }
      if (block.type !== 'tool_use') continue;
      const key = EDIT_TOOLS.get(block.name);
      const declared = key && block.input?.[key];
      if (typeof declared !== 'string' || !declared) continue;
      const path = canonical(resolve(lane, declared));
      if (within(path, lane)) continue;
      if (!forbidden.some((dir) => within(path, dir)) && allowed.some((dir) => within(path, dir))) continue;
      const entry = found.get(path) ?? { tool: block.name, path, refused: false };
      found.set(path, entry);
      pending.set(block.id, entry);
    }
  }
  return [...found.values()];
};

export const landedWrites = (writes) => writes.filter((entry) => !entry.refused);

export const editsOnlyKeys = (before, after, keys) => {
  const parse = (text) => {
    try {
      const value = JSON.parse(text);
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch { return null; }
  };
  const a = parse(before);
  const b = parse(after);
  if (!a || !b) return false;
  const allowed = new Set(keys);
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (allowed.has(name)) continue;
    if (JSON.stringify(a[name]) !== JSON.stringify(b[name])) return false;
  }
  return true;
};

export const allowedProtectedEdit = (worktree, baseSha, file, edits) => {
  const keys = edits?.[file];
  if (!Array.isArray(keys) || !keys.length) return false;
  const before = run(`git show ${shellQuote(`${baseSha}:${file}`)}`, { cwd: worktree });
  if (before.status !== 0) return false;
  let after;
  try { after = readFileSync(resolve(worktree, file), 'utf8'); } catch { return false; }
  return editsOnlyKeys(before.stdout, after, keys);
};

export const protectedActionItems = (reverted = []) => reverted.map((file) =>
  `The builder edited \`${file}\` and the runner reverted it. This lane's checks ran WITHOUT that edit, `
  + 'so a green result here does not cover it. Make the edit by hand if the task needed it, or allow it in '
  + '`protectedEdits` in .afk-setup/config.yaml if builders should be able to make it themselves.');

export const DEFAULT_TEST_SCRIPTS = ['scripts/test-*'];

export const unregisteredTestScripts = (
  produced = [], manifestText = null, patterns = DEFAULT_TEST_SCRIPTS, readSibling = () => '',
) => {
  let scripts;
  try { scripts = JSON.parse(manifestText ?? '')?.scripts; } catch { return []; }
  if (!scripts || typeof scripts !== 'object') return [];
  const registered = JSON.stringify(scripts);
  const candidates = produced.filter((file) => patterns.some((pattern) => globToRegExp(pattern).test(file)));
  if (!candidates.length) return [];
  const chained = [...new Set(registered.match(/[\w.][\w./-]*\.(?:ts|tsx|js|jsx|mjs|cjs|py|rb)/g) ?? [])]
    .map((file) => readSibling(file))
    .join('\n');
  const discovers = (dir) => new RegExp(`(^|[\\s"'])${dir.replace(/[.+^\${}()|[\]\\]/g, '\\$&')}/?(?=["'\\s]|$)`).test(registered);
  return candidates.filter((file) => !registered.includes(file)
    && !registered.includes(basename(file))
    && !chained.includes(basename(file))
    && !discovers(dirname(file)));
};

export const unrunTestActionItems = (unrun = []) => unrun.map((file) =>
  `The builder wrote \`${file}\` and nothing package.json runs reaches it — no \`scripts\` entry names it or `
  + "the directory holding it, and no file those entries name imports it. This lane's checks never ran it, and a "
  + 'check that does not run is indistinguishable from one that passes. Append it to the `test` chain by hand.');

export { MANIFEST_FILES as CHECK_INPUT_FILES };

export const checksInvalidatedBy = (reverted = []) => reverted.filter((file) => MANIFEST_FILES.has(file));

export const agentOutputText = (raw, paneOutput = null) =>
  finalText(raw) || raw.slice(0, 4000) || String(paneOutput ?? '');

const isAllowedProtectedEdit = (worktree, baseSha, file, config) =>
  allowedProtectedEdit(worktree, baseSha, file, config.protectedEdits ?? DEFAULT_PROTECTED_EDITS);

const bootstrapEditsInSavedAttempt = (worktree, baseSha, config) => statusPaths(worktree)
  .filter((file) => isProtectedPath(file) && !isAllowedProtectedEdit(worktree, baseSha, file, config));

const restoreProtected = (worktree, baseSha, files) => {
  const tracked = new Set(nulRecords(run(`git ls-tree -r -z --name-only ${shellQuote(baseSha)}`, { cwd: worktree }).stdout));
  for (const file of files) {
    if (tracked.has(file)) {
      const result = run(`git checkout ${shellQuote(baseSha)} -- ${shellQuote(file)}`, { cwd: worktree });
      if (result.status !== 0) throw new Error(`Cannot restore protected file ${file}: ${result.stderr}`);
    } else {
      rmSync(resolve(worktree, file), { recursive: true, force: true });
    }
  }
};

export const builderRunDir = (root, taskId, attempt) =>
  resolve(root, '.afk', 'runs', taskId, `builder-${attempt}`);

export const STAGGER_MAX_WAIT_MS = 20_000;

const hasAssistantTurn = (path, since) => {
  try {
    if (statSync(path).mtimeMs < since) return false;
    return readFileSync(path, 'utf8').includes('"type":"assistant"');
  } catch { return false; }
};

export const laneResponded = ({ runDir, worktree, since }) => {
  if (hasAssistantTurn(resolve(runDir, 'stream.jsonl'), since)) return true;
  const transcript = transcriptFile(worktree, since, resolve(runDir, 'prompt.md'));
  return transcript ? hasAssistantTurn(transcript, since) : false;
};

export const staggerGate = ({ responded, leaderDone, maxWaitMs = STAGGER_MAX_WAIT_MS, pollMs = 500 }) =>
  new Promise((done) => {
    let open = true;
    const finish = (why) => {
      if (!open) return;
      open = false;
      clearInterval(poll);
      clearTimeout(cap);
      done(why);
    };
    const poll = setInterval(() => {
      let seen = false;
      try { seen = responded(); } catch {}
      if (seen) finish('first-response');
    }, pollMs);
    const cap = setTimeout(() => finish('timeout'), maxWaitMs);
    Promise.resolve(leaderDone).then(() => finish('leader-ended'), () => finish('leader-ended'));
  });

const PRIOR_OUTPUT_BUDGET = 2_000;

const PRIOR_OUTPUT_HEAD = 500;

const clipOutput = (value) => {
  const text = String(value ?? '').trim();
  if (text.length <= PRIOR_OUTPUT_BUDGET) return text;
  const head = text.slice(0, PRIOR_OUTPUT_HEAD);
  const tail = text.slice(text.length - (PRIOR_OUTPUT_BUDGET - PRIOR_OUTPUT_HEAD));
  return `${head}\n…[${text.length - PRIOR_OUTPUT_BUDGET} more chars]\n${tail}`;
};

export const renderPriorAttempts = (verifications = []) => {
  const blocks = [];
  for (const verification of verifications) {
    if (!verification || neverReachedApi(verification)) continue;
    if (verification.quotaRejected || verification.authFailure) continue;
    const checks = Array.isArray(verification.checks) ? verification.checks : [];
    const failed = checks.find((check) => checkFailed(check));
    const lines = [`Attempt ${verification.attempt} failed.`];
    if (failed) {
      lines.push(failed.timedOut
        ? `  ${checkFailureReason(failed)}`
        : `  First failing check: ${failed.command}`);
      const output = clipOutput(failed.output);
      lines.push(output ? `  Its output:\n${output.split('\n').map((line) => `    ${line}`).join('\n')}` : '  It produced no output.');
      if (verification.recordPath && String(failed.output ?? '').trim().length > PRIOR_OUTPUT_BUDGET) {
        lines.push(`  Full unclipped output: ${verification.recordPath} (the failing entry's \`output\` under \`checks\`)`);
      }
    } else {
      lines.push(verification.timedOut
        ? `  No check failed; the agent process timed out after ${verification.durationMs ?? 'unknown'}ms.`
        : `  No check failed; the agent process exited ${verification.agentExitCode ?? 'non-zero'}.`);
    }
    const produced = verification.producedFiles ?? [];
    lines.push(produced.length ? `  Paths it touched: ${produced.join(', ')}` : '  It touched no files.');
    blocks.push(lines.join('\n'));
  }
  return blocks.length ? blocks.join('\n\n') : null;
};

export const retryLesson = (attempt, sessionTexts) =>
  (attempt > 1 ? lessonFromReport(sessionTexts.join("\n")) : null);

const keptBranchStart = ({ commits, baseSha }) =>
  `Your branch already holds ${commits} commit${commits === 1 ? '' : 's'} by a person or an interrupted builder, and no check has passed on ${commits === 1 ? 'it' : 'them'} yet. Read that work first with \`git log -p ${baseSha}..HEAD\`. Keep it and do not rebuild it: finish what the task still needs on top, then run every check.`;

const retryStart = (savedAttempt, failureIsKnown) => (savedAttempt?.branch ? keptBranchStart(savedAttempt) : savedAttempt
  ? `Your worktree already holds the finished work of attempt ${savedAttempt.attempt}, uncommitted. Do not rebuild it. ${failureIsKnown ? 'Start from its failing check below: find out why it failed' : 'One of its checks failed, and the output was lost with the machine that ran it: run every check first to find out which and why'}, fix the cause, then run every check.`
  : 'Their worktrees were discarded; you start from a clean tree.');

export const priorAttemptsFor = ({ root, taskId, attempt, savedAttempt = null }) => {
  const verifications = [];
  for (let n = 1; n < attempt; n += 1) {
    try {
      const recordPath = resolve(builderRunDir(root, taskId, n), 'verification.json');
      verifications.push({ ...JSON.parse(readFileSync(recordPath, 'utf8')), recordPath });
    } catch {}
  }
  const rendered = renderPriorAttempts(verifications);
  return rendered || savedAttempt ? [retryStart(savedAttempt, Boolean(rendered)), rendered].filter(Boolean).join('\n\n') : null;
};

export const agentEvidence = (agent = {}) => ({
  backend: agent.backend ?? DEFAULT_BACKEND,
  model: agent.model ?? null,
  reasoningEffort: agent.reasoningEffort ?? null,
});

export const implementerChecklistPath = (taskId, attempt) =>
  resolve(
    '/tmp',
    `afk-implementer-${process.getuid?.() ?? 'user'}`,
    `${String(taskId)}-${attempt}-${randomUUID().slice(0, 8)}`,
    'checklist.md',
  );

export const canResumeSession = (config, backend) =>
  (config.agent?.runtime || 'direct') === 'direct' && (backend ?? DEFAULT_BACKEND) === 'claude';

const spentTokens = (stats) => stats.contextTokens > 0 || stats.outputTokens > 0;

export const resumePrompt = ({ checklistPath, commits = 0, baseSha, revertedProtected = [] }) => [
  'The session limit has reset; continue the task from where you stopped. Your worktree holds the files as you left them, and your time budget starts again now. Processes you had started are gone.',
  `Your checklist moved to \`${checklistPath}\`; its old path no longer exists. Read it and keep it up to date there, or write it again if it is missing.`,
  ...(commits ? [keptBranchStart({ commits, baseSha })] : []),
  ...(revertedProtected.length ? [`The runner reverted your edits to these protected files and will report them; do not make them again: ${revertedProtected.join(', ')}.`] : []),
].join('\n\n');

export const IMPLEMENTER_CHECKLIST_MARK = '@@AFK_CHECKLIST_PATH@@';

const readBrokerDecisions = (runDir) => {
  let text;
  try { text = readFileSync(resolve(runDir, BROKER_LOG_FILE), 'utf8'); } catch { return null; }
  const entries = text.split('\n').filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const denied = entries.filter((entry) => entry.behavior === 'deny').length;
  return { allowed: entries.length - denied, denied, entries };
};

export const runBuilder = async ({ root, config, task, worktree, branch, baseSha, attempt, backend = undefined, model = null, reasoningEffort = null, backendFallbackReason = null, customInstructions = null, ledgerNotes = null, priorAttempts = null, savedAttempt = null, onPid = () => {}, say = console.log, runHerdr = runHerdrRole, startGate = null, resume = null }) => {
  const bootstrapped = new Set(resume ? resume.bootstrapped : statusPaths(worktree));
  if (savedAttempt && !savedAttempt.branch) {
    moveBranchKeepingFiles({ worktree, sha: baseSha });
    for (const file of bootstrapEditsInSavedAttempt(worktree, baseSha, config)) bootstrapped.add(file);
  }
  if (startGate) say(`WORKER: builder ${task.id} launching after the batch's first lane (${await startGate}).`);
  const runDir = builderRunDir(root, task.id, attempt);
  ensureDir(runDir);
  rmSync(resolve(runDir, BROKER_LOG_FILE), { force: true });
  rmSync(resolve(runDir, 'verification.json'), { force: true });
  const promptPath = resolve(runDir, resume ? 'resume.md' : 'prompt.md');
  const streamPath = resolve(runDir, 'stream.jsonl');
  const taskText = task.body ?? '';
  const role = roleFor('implementer');
  const checklistScratch = implementerChecklistPath(task.id, attempt);
  if (resume) {
    atomicWrite(promptPath, `${resumePrompt({
      checklistPath: checklistScratch,
      commits: Number(run(`git rev-list --count ${shellQuote(baseSha)}..HEAD`, { cwd: worktree }).stdout.trim()),
      baseSha,
      revertedProtected: resume.revertedProtected,
    })}\n`);
  } else {
    atomicWrite(
      promptPath,
      rolePrompt(role, config, { task, taskText, customInstructions, ledgerNotes, priorAttempts, backend })
        .replaceAll(IMPLEMENTER_CHECKLIST_MARK, checklistScratch),
    );
  }

  const routed = roleAgent(role, config, backend, root, worktree, task.ticketPaths ?? null);
  const agent = withTimeBudget({
    ...routed,
    ...(model ? { model } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(resume ? { resume: resume.sessionId } : {}),
  }, runDir);
  const runtime = config.agent?.runtime || 'direct';
  const startedAt = Date.now();
  let agentResult;
  const scratchParent = dirname(dirname(checklistScratch));
  mkdirSync(scratchParent, { recursive: true, mode: 0o700 });
  chmodSync(scratchParent, 0o700);
  mkdirSync(dirname(checklistScratch), { mode: 0o700 });
  if (resume?.checklistPath) {
    try { atomicWrite(checklistScratch, readFileSync(resume.checklistPath, 'utf8')); } catch {}
  }
  let checklistPath = null;
  const continuationRaws = [];
  try {
    if (runtime === 'herdr') {
      agentResult = await runHerdr({ role, root, task, worktree, agent, promptPath, attempt, onPid, checklistPath: checklistScratch });
    } else {
      const command = buildAgentCommand(agent, {
        nodeBin: process.execPath.replace(/\/node$/, ''), promptPath, streamPath, taskId: task.id,
        processName: role.processName(task.id),
        cwd: worktree,
      });
      agentResult = await runAsync(command, {
        cwd: worktree,
        timeout: agent.timeoutMs,
        onSpawn: (child) => onPid(child.pid),
      });
      for (let n = 1; n <= MAX_CHECKLIST_CONTINUATIONS && agentResult.status === 0 && !agentResult.timedOut; n += 1) {
        const open = readOpenChecklistItems(checklistScratch, role.phases.at(-1));
        const remaining = agent.timeoutMs - (Date.now() - startedAt);
        let sessionId = null;
        try { sessionId = sessionIdOf(readFileSync(streamPath, 'utf8')); } catch {}
        if (!open.length || !sessionId || remaining < continuationFloorMs(agent.timeoutMs)
          || (agent.backend ?? DEFAULT_BACKEND) !== 'claude') break;
        say(`WORKER: builder ${task.id} stopped with ${openChecklistLine(open)} — continuing (${n}/${MAX_CHECKLIST_CONTINUATIONS}).`);
        const continuePrompt = resolve(runDir, `continue-${n}.md`);
        const continueStream = resolve(runDir, `stream-continue-${n}.jsonl`);
        atomicWrite(continuePrompt, `${checklistContinuation(open)}\n`);
        const continued = await runAsync(buildAgentCommand({ ...agent, resume: sessionId }, {
          nodeBin: process.execPath.replace(/\/node$/, ''), promptPath: continuePrompt, streamPath: continueStream, taskId: task.id,
          processName: role.processName(task.id), cwd: worktree,
        }), { cwd: worktree, timeout: remaining, onSpawn: (child) => onPid(child.pid) });
        let continuedRaw = '';
        try { continuedRaw = readFileSync(continueStream, 'utf8'); } catch {}
        appendFileSync(streamPath, continuedRaw);
        continuationRaws.push(continuedRaw);
        if (continued.status !== 0 || continued.timedOut) {
          say(`WORKER: builder ${task.id} continuation ${n} ${continued.timedOut ? 'timed out' : `exited ${continued.status}`}; keeping the lane's earlier result.`);
          break;
        }
        agentResult = continued;
      }
    }
  } finally {
    if (existsSync(checklistScratch)) {
      checklistPath = resolve(runDir, 'checklist.md');
      try { atomicWrite(checklistPath, readFileSync(checklistScratch, 'utf8')); } catch { checklistPath = null; }
    }
    rmSync(dirname(checklistScratch), { recursive: true, force: true });
  }
  const leftOpen = readOpenChecklistItems(checklistPath, role.phases.at(-1));
  const durationMs = Date.now() - startedAt;
  let raw = '';
  try { raw = readFileSync(streamPath, 'utf8'); } catch {}
  const sessionsRaw = continuationRaws.length ? [raw.slice(0, raw.length - continuationRaws.join('').length), ...continuationRaws] : [raw];
  atomicWrite(resolve(runDir, 'agent-output.log'), continuationRaws.length
    ? sessionsRaw.map((text) => finalText(text)).filter(Boolean).join('\n\n')
    : agentOutputText(raw, agentResult.paneOutput));
  const stats = parseStream(raw);
  const firstRaw = sessionsRaw[0];
  const firstStats = continuationRaws.length ? parseStream(firstRaw) : stats;
  const codex = (agent.backend ?? DEFAULT_BACKEND) === 'codex';
  const codexRunFailed = agentResult.status !== 0 || /"type"\s*:\s*"turn\.failed"/.test(firstRaw);
  const codexFailure = !codex || !codexRunFailed ? null
    : agentResult.quotaRejected === true ? 'quota'
      : agentResult.authFailure === true ? 'auth'
        : codexTerminalFailure(firstRaw);
  const rateLimited = agentResult.rateLimited === true
    || codexFailure === 'quota' || codexFailure === 'rate-limit'
    || firstStats.apiErrorStatus === 429
    || firstStats.rateLimit?.status === 'rejected'
    || (firstRaw.length <= 600 && LIMIT_RE.test(firstRaw));
  const quotaRejected = codexFailure === 'quota';
  const authFailure = agentResult.authFailure === true || codexFailure === 'auth';
  const resumeFailed = Boolean(resume) && !rateLimited && !agentResult.timedOut
    && agentResult.status !== 0 && !spentTokens(firstStats);
  const models = modelCheck(raw);
  const switchLine = modelSwitchLine(`builder ${task.id} (attempt ${attempt})`, models);
  if (switchLine) say(`WORKER: ${switchLine}`);

  const currentHead = run('git rev-parse HEAD', { cwd: worktree }).stdout.trim();
  const agentCommits = currentHead && currentHead !== baseSha
    ? run(`git rev-list ${shellQuote(baseSha)}..HEAD`, { cwd: worktree }).stdout.trim().split('\n').filter(Boolean)
    : [];
  if (agentResult.agentStillRunning) {
    const committed = agentCommits.length
      ? nulRecords(run(`git diff --name-only -z ${shellQuote(baseSha)}..HEAD`, { cwd: worktree }).stdout)
      : [];
    const produced = [...new Set([...committed, ...statusPaths(worktree)])]
      .filter((file) => !isBookkeeping(file, config));
    const verification = {
      taskId: task.id, attempt,
      branch, worktree, baseSha,
      agent: agentEvidence(agent),
      ...(backendFallbackReason ? { backendFallbackReason } : {}),
      modelCheck: models,
      ...(checklistPath ? { checklistPath } : {}),
      agentExitCode: agentResult.status, timedOut: agentResult.timedOut,
      durationMs, rateLimited, agentStillRunning: true,
      ...(agentResult.report ? { report: agentResult.report } : {}),
      producedFiles: produced,
      builderCommitsRetained: agentCommits,
      blocked: false,
      checks: [],
    };
    atomicWrite(resolve(runDir, 'verification.json'), `${JSON.stringify(verification, null, 2)}\n`);
    return { outcome: 'infra_failed', verification };
  }
  if (agentCommits.length) {
    const reset = run(`git reset --mixed ${shellQuote(baseSha)}`, { cwd: worktree });
    if (reset.status !== 0) throw new Error(`Cannot remove builder-owned commits for ${task.id}: ${reset.stderr}`);
  }

  const beforeProtection = statusPaths(worktree).filter((file) => !bootstrapped.has(file));
  const touchedProtected = beforeProtection.filter(isProtectedPath);
  const keptProtectedEdits = touchedProtected.filter((file) => isAllowedProtectedEdit(worktree, baseSha, file, config));
  const protectedFiles = touchedProtected.filter((file) => !keptProtectedEdits.includes(file));
  restoreProtected(worktree, baseSha, protectedFiles);
  const changed = statusPaths(worktree);
  const outsideTicket = outsideTicketPaths(changed.filter((file) => !isBookkeeping(file, config)), task);
  const newOutsideTicket = outsideTicket && filesNotAt(worktree, baseSha, outsideTicket);
  const reverted = new Set(protectedFiles);
  const produced = changed.filter((file) => !isBookkeeping(file, config) && !reverted.has(file));
  let manifestText = null;
  try { manifestText = readFileSync(resolve(worktree, 'package.json'), 'utf8'); } catch {}
  const readSibling = (file) => {
    try { return readFileSync(resolve(worktree, file), 'utf8'); } catch { return ''; }
  };
  const unrunTests = unregisteredTestScripts(produced.filter((file) => existsSync(resolve(worktree, file))), manifestText, config.testScripts ?? DEFAULT_TEST_SCRIPTS, readSibling);
  const revertedProtected = [...new Set([...(resume?.revertedProtected ?? []), ...protectedFiles])];
  const needsHumanAction = [...protectedActionItems(revertedProtected), ...unrunTestActionItems(unrunTests)];
  const checksInvalidated = checksInvalidatedBy(revertedProtected);

  const siblings = listAfkWorktrees(root)
    .map((entry) => entry.worktree)
    .filter((path) => path && canonical(path) !== canonical(worktree));
  const foreign = foreignWrites(
    raw,
    worktree,
    laneGrant(worktree, role.permissions.sandbox?.allowWrite ?? null),
    [root, ...siblings],
  );
  const escaped = landedWrites(foreign);

  let ok = agentResult.status === 0 && !rateLimited && !escaped.length;
  if (ok && leftOpen.length) say(`WORKER: builder ${task.id} passed to checks with ${openChecklistLine(leftOpen)}`);
  const checks = [];
  const checkReruns = [];
  const skipRust = shouldSkipRustChecks(changed);
  const checkTimeout = checkTimeoutMs(config);
  const runCheck = async (commandText) => checkResult(commandText, await runAsync(commandText, {
    cwd: worktree,
    timeout: checkTimeout,
    env: { ...process.env, PATH: `${process.execPath.replace(/\/node$/, '')}:${process.env.PATH}` },
  }), checkTimeout);
  if (ok) for (const commandText of task.checks) {
    if (skipRust && isRustCheck(commandText)) {
      checks.push({ command: commandText, skipped: true, code: null, reason: 'run changed no Rust' });
      continue;
    }
    let check = await runCheck(commandText);
    const reading = checkFailed(check)
      ? classifyGateFailure({ output: check.output, timedOut: Boolean(check.timedOut), changedFiles: changed })
      : null;
    if (earnsGateRerun(reading)) {
      say(`WORKER: builder ${task.id}: \`${commandText}\` failed on the environment, not the code — ${reading.evidence.join('; ')}. Rerunning it once on the same tree.`);
      const first = check;
      check = await runCheck(commandText);
      checkReruns.push(checkRerunRecord({ first, second: check, reading }));
      say(`WORKER: builder ${task.id}: \`${commandText}\` ${checkFailed(check) ? 'failed again' : 'passed'} on the rerun.`);
    }
    checks.push(check);
    if (checkFailed(checks.at(-1))) { ok = false; break; }
  }
  const blocked = ok && produced.length === 0;
  const brokerDecisions = readBrokerDecisions(runDir);
  const lesson = retryLesson(attempt, sessionsRaw.map((text) => finalText(text) || text));
  const verification = {
    taskId: task.id, attempt, branch, worktree, baseSha,
    agent: agentEvidence(agent),
    ...(backendFallbackReason ? { backendFallbackReason } : {}),
    modelCheck: models,
    ...(checklistPath ? { checklistPath } : {}),
    ...(leftOpen.length ? { openChecklistItems: leftOpen } : {}),
    agentExitCode: agentResult.status, timedOut: agentResult.timedOut, durationMs, rateLimited,
    ...(quotaRejected ? { quotaRejected } : {}),
    ...(escaped.length ? { wroteOutsideLane: escaped } : {}),
    ...(foreign.length > escaped.length ? { attemptedOutsideLane: foreign.filter((e) => e.refused) } : {}),
    ...(agentResult.tokens ? { tokens: agentResult.tokens } : {}),
    ...(authFailure ? { authFailure: true } : {}),
    ...(agentResult.agentDied ? { agentDied: true } : {}),
    ...(agentResult.agentStillRunning ? { agentStillRunning: true } : {}),
    ...(agentResult.report ? { report: agentResult.report } : {}),
    ...(brokerDecisions ? { brokerDecisions } : {}),
    revertedProtected,
    ...(resume ? { resumedSessionId: resume.sessionId } : {}),
    ...(keptProtectedEdits.length ? { keptProtectedEdits } : {}),
    ...(needsHumanAction.length ? { needsHumanAction } : {}),
    ...(unrunTests.length ? { unrunTestScripts: unrunTests } : {}),
    ...(checksInvalidated.length ? { checksInvalidated } : {}),
    keptOutsideDeclaredPaths: outsideTicket,
    ...(outsideTicket ? { newFilesOutsideDeclaredPaths: newOutsideTicket } : {}),
    producedFiles: produced, builderCommitsRemoved: agentCommits, blocked, checks,
    ...(checkReruns.length ? { checkReruns } : {}),
    ...(lesson ? { lesson } : {}),
  };
  atomicWrite(resolve(runDir, 'verification.json'), `${JSON.stringify(verification, null, 2)}\n`);

  if (needsHumanAction.length) {
    const bullets = needsHumanAction.map((item) => `- ${item}`).join('\n');
    say(`WORKER: task ${task.id} NEEDS A HUMAN — ${needsHumanAction.length} item(s) this lane's green does not cover:\n${bullets}`);
    const taskRunDir = resolve(worktree, '.afk-runs', task.id);
    ensureDir(taskRunDir);
    atomicWrite(
      resolve(taskRunDir, 'ACTION-REQUIRED.md'),
      `# Task ${task.id} — human action required\n\nThe checks this lane reports green did not cover the items below.\n\n${bullets}\n`,
    );
  }

  if (escaped.length) return { outcome: 'failed', verification };
  if (rateLimited) {
    const sessionId = canResumeSession(config, agent.backend) ? sessionIdOf(raw) ?? resume?.sessionId : null;
    return {
      outcome: 'rate_limited', verification, rateLimit: stats.rateLimit ?? agentResult.rateLimit,
      ...(quotaRejected ? { quotaRejected } : {}),
      ...(sessionId ? { resume: {
        sessionId, checklistPath: checklistPath ?? resume?.checklistPath ?? null, revertedProtected,
        bootstrapped: [...bootstrapped].filter(isProtectedPath),
        agent: agentEvidence(agent), backendFallbackReason,
      } } : {}),
    };
  }
  if (resumeFailed) return { outcome: 'failed', verification, resumeFailed };
  if (blocked) return { outcome: 'blocked', verification };
  if (!ok) return { outcome: 'failed', verification };

  const add = run('git add -A', { cwd: worktree });
  if (add.status !== 0) return { outcome: 'failed', verification: { ...verification, commitError: add.stderr } };
  const message = `task ${task.id}: ${task.title}`.replace(/["`$\\]/g, '');
  const commit = run(`git commit --no-verify -m ${shellQuote(message)}`, { cwd: worktree });
  if (commit.status !== 0) return { outcome: 'failed', verification: { ...verification, commitError: commit.stderr } };
  const commitSha = run('git rev-parse HEAD', { cwd: worktree }).stdout.trim();
  const noteError = attachLaneVerification({ worktree, id: task.id, verification });
  if (noteError) {
    verification.verificationNoteError = noteError;
    say(`WORKER: task ${task.id}: could not attach verification.json to ${commitSha.slice(0, 8)} as a git note (${noteError}); a restart will give this lane to a builder again instead of integrating it.`);
  }
  if (checksInvalidated.length) return { outcome: 'blocked', verification, commitSha };
  return { outcome: 'ready_to_integrate', verification, commitSha };
};
