import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  atomicWrite, buildAgentCommand, checkFailed, checkFailureReason, checkResult,
  checkTimeoutMs, ensureDir,
  nulRecords, parseStatusPaths, run, runAsync, shellQuote,
} from './lib.mjs';
import { agentEvidence } from './worker.mjs';
import { changedPaths } from './lane-context.mjs';
import { finalText, parseStream } from './agent-stats.mjs';
import { modelCheck } from './model-check.mjs';
import { roleAgent, roleFor, rolePrompt } from './roles.mjs';
import { runHerdrRole } from './runtime-herdr.mjs';
import { gitMetadataDirs } from './worktree.mjs';
import { checkGroupSkip } from './check-groups.mjs';
import { recordGate } from './measure.mjs';
import { withGateLock } from './gate-lock.mjs';
import { checkRerunRecord, classifyGateFailure } from './supervisor.mjs';

const LIMIT_RE = /(session[ _]limit|usage[ _]limit|rate[ _]limit|quota[ _]exceeded|too many requests|agent[ _]limit|resets? (at )?\d)/i;
const DIFF_CHAR_BUDGET = 400_000;
const LAUNCH_RETRY_DELAYS_MS = [5_000, 30_000];
const LAUNCH_OUTPUT_CHARS = 4000;
const LAUNCH_REASON_CHARS = 300;
const MERGE_LEFTOVER_RE = /\.(orig|rej|BACKUP\.\d+|BASE\.\d+|LOCAL\.\d+|REMOTE\.\d+)$/;

export const untrackedPaths = (root) =>
  nulRecords(run('git ls-files -z --others --exclude-standard', { cwd: root }).stdout);

const restoreMain = (root, integrationBase, preserved) => {
  if (!integrationBase) throw new Error('Refusing to restore main: no integration base was recorded.');
  run('git merge --abort', { cwd: root });
  const reset = run(`git reset --hard ${shellQuote(integrationBase)}`, { cwd: root });
  if (reset.status !== 0) throw new Error(`Failed to restore main to ${integrationBase}: ${reset.stderr}`);
  const keep = preserved ? new Set(preserved) : null;
  const removed = untrackedPaths(root).filter((file) => !file.startsWith('.afk/')
    && (keep ? !keep.has(file) : MERGE_LEFTOVER_RE.test(file)));
  for (const file of removed) rmSync(resolve(root, file), { recursive: true, force: true });
  return removed;
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const launchReason = ({ status, signal, stderr, launchError }) => {
  const exit = Number.isInteger(status) ? `exited ${status}` : signal ? `killed by ${signal}` : 'did not spawn';
  const detail = String(launchError || stderr || '').split('\n').map((line) => line.trim()).filter(Boolean);
  const line = launchError ? detail[0] : detail.at(-1);
  return line ? `${exit}: ${line.slice(0, LAUNCH_REASON_CHARS)}` : `${exit} with no output`;
};

const launchFailureOf = ({ runtime, result, raw, rateLimited }) => {
  if (result.status === 0 || result.timedOut || result.agentStillRunning || rateLimited) return null;
  const neverStarted = runtime === 'herdr' ? result.launchFailed === true : !raw.trim();
  if (!neverStarted) return null;
  return {
    at: new Date().toISOString(),
    runtime,
    exitCode: result.status,
    signal: result.signal ?? null,
    reason: launchReason(result),
    ...(runtime === 'herdr'
      ? { herdrError: result.launchError ?? null, paneText: result.paneOutput?.slice(-LAUNCH_OUTPUT_CHARS) ?? null }
      : { stderr: (result.stderr ?? '').slice(-LAUNCH_OUTPUT_CHARS) }),
  };
};

export const postMergeEnv = () => ({ ...process.env, PATH: `${process.execPath.replace(/\/node$/, '')}:${process.env.PATH}` });

export const postMergeChecks = (task, config) => [
  ...new Set([...task.checks, ...(config.integrationChecks ?? config.baselineChecks ?? config.defaultChecks ?? [])]),
];

export const runIntegration = async ({ root, config, epic = null, say = console.log, task, branch, baseSha, baseBranch = 'main', attempt, taskVerification, onPid = () => {}, onCheckRerun = () => {}, onGateWait = () => {}, launchRetryDelaysMs = LAUNCH_RETRY_DELAYS_MS }) => {
  const baseRead = run('git rev-parse HEAD', { cwd: root });
  const tipRead = run(`git rev-parse ${shellQuote(branch)}`, { cwd: root });
  const integrationBase = baseRead.status === 0 ? baseRead.stdout.trim() : '';
  const taskTip = tipRead.status === 0 ? tipRead.stdout.trim() : '';
  if (!integrationBase || !taskTip) {
    const failureReason = !integrationBase
      ? `cannot read HEAD: ${baseRead.stderr.trim()}`
      : `cannot resolve ${branch}: ${tipRead.stderr.trim()}`;
    return {
      outcome: 'integration_failed',
      verification: { taskId: task.id, attempt, branch, passed: false, failureReason },
      integrationBase: integrationBase || null,
      failureReason,
      removed: [],
    };
  }
  const runDir = resolve(root, '.afk', 'runs', task.id, `integration-${attempt}`);
  ensureDir(runDir);
  const preexistingUntracked = untrackedPaths(root);
  const preexisting = new Set(preexistingUntracked);
  const streamPath = resolve(runDir, 'stream.jsonl');
  const role = roleFor('integrator');
  const agent = roleAgent(role, config, undefined, undefined, null, [
    ...(task.ticketPaths ?? []),
    ...changedPaths(root, integrationBase, taskTip),
  ]);
  const metadataDirs = gitMetadataDirs(root);

  const fastForward = Boolean(taskTip)
    && run(
      `git merge-base --is-ancestor ${shellQuote(integrationBase)} ${shellQuote(taskTip)}`,
      { cwd: root },
    ).status === 0;

  let agentResult;
  let diffTruncated = false;
  let raw = '';
  let launchFailure = null;
  const launchFailures = [];
  const hitRateLimit = () => {
    const stats = parseStream(raw);
    const said = `${raw}${agentResult.stderr ?? ''}`;
    return stats.apiErrorStatus === 429
      || stats.rateLimit?.status === 'rejected'
      || (said.length <= 600 && LIMIT_RE.test(said))
      || agentResult.rateLimited === true;
  };
  if (fastForward) {
    onPid(null, integrationBase);
    const message = `Merge task ${task.id}${task.title ? `: ${task.title}` : ''}`;
    const merged = run(
      `git merge --no-ff --no-edit -m ${shellQuote(message)} ${shellQuote(branch)}`,
      { cwd: root },
    );
    agentResult = { status: merged.status, timedOut: false };
    atomicWrite(
      resolve(runDir, 'agent-output.log'),
      `No merger ran: ${branch} is a fast-forward onto ${integrationBase}, so afk `
      + `created the merge commit itself with --no-ff.\n${merged.stdout}${merged.stderr}`,
    );
  } else {
    const taskText = task.body ?? '';
    const range = `${shellQuote(integrationBase)}...${shellQuote(branch)}`;
    const diffResult = run(`git diff ${range}`, { cwd: root, maxBuffer: 10 * 1024 * 1024 });
    diffTruncated = diffResult.stdout.length > DIFF_CHAR_BUDGET;
    const diff = diffTruncated
      ? `${run(`git diff --stat ${range}`, { cwd: root, maxBuffer: 10 * 1024 * 1024 }).stdout}\n`
        + `[Patch omitted: ${diffResult.stdout.length} characters exceeds the prompt budget. Read the branch with git.]`
      : diffResult.stdout;
    const promptPath = resolve(runDir, 'prompt.md');
    atomicWrite(promptPath, rolePrompt(role, config, { task, taskText, branch, baseSha, baseBranch, integrationBase, taskVerification, diff }));

    const runtime = config.agent?.runtime || 'direct';
    const launchMerger = (launch) => {
      if (runtime === 'herdr') {
        onPid(null, integrationBase);
        return runHerdrRole({
          role,
          root,
          task,
          agent,
          promptPath,
          attempt: launch === 1 ? attempt : `${attempt}-${launch}`,
          onPid: (pid) => onPid(pid, integrationBase),
        });
      }
      const command = buildAgentCommand(agent, {
        nodeBin: process.execPath.replace(/\/node$/, ''), promptPath, streamPath,
        taskId: task.id, processName: role.processName(task.id),
        cwd: root,
        addDirs: metadataDirs ?? [],
        stderrToPipe: true,
      });
      return runAsync(command, {
        cwd: root,
        timeout: agent.timeoutMs,
        onSpawn: (child) => onPid(child.pid, integrationBase),
      });
    };
    for (let launch = 1; ; launch += 1) {
      rmSync(streamPath, { force: true });
      agentResult = await launchMerger(launch);
      raw = '';
      try { raw = readFileSync(streamPath, 'utf8'); } catch {}
      launchFailure = launchFailureOf({ runtime, result: agentResult, raw, rateLimited: hitRateLimit() });
      if (!launchFailure) break;
      launchFailures.push(launchFailure);
      const delay = launchRetryDelaysMs[launch - 1];
      if (delay === undefined) break;
      say(`AUTO: integration ${task.id}: merger never started: ${launchFailure.reason}; launching it again in ${Math.round(delay / 1000)}s (${launch} of ${launchRetryDelaysMs.length}), no integration attempt spent.`);
      onPid(null, integrationBase);
      restoreMain(root, integrationBase, preexistingUntracked);
      await sleep(delay);
    }
    atomicWrite(
      resolve(runDir, 'agent-output.log'),
      finalText(raw) || `${raw}${agentResult.stderr ?? ''}`.slice(0, 4000)
        || (launchFailure ? `merger never started: ${launchFailure.reason}\n${launchFailure.paneText ?? ''}` : ''),
    );
  }
  const stats = parseStream(raw);
  const rateLimited = hitRateLimit();

  const inspectHead = () => {
    const conflicts = run('git diff --name-only --diff-filter=U', { cwd: root }).stdout.trim().split('\n').filter(Boolean);
    const head = run('git rev-parse HEAD', { cwd: root }).stdout.trim();
    const parents = head ? run(`git rev-list --parents -n 1 ${shellQuote(head)}`, { cwd: root }).stdout.trim().split(/\s+/).slice(1) : [];
    const containsTask = taskTip && run(`git merge-base --is-ancestor ${shellQuote(taskTip)} HEAD`, { cwd: root }).status === 0;
    const dirtyBeforeChecks = parseStatusPaths(run('git status --porcelain -z -uall', { cwd: root }).stdout)
      .filter((file) => !preexisting.has(file));
    return { conflicts, head, parents, containsTask, dirtyBeforeChecks };
  };
  let { conflicts, head, parents, containsTask, dirtyBeforeChecks } = inspectHead();
  let redoneNoFf = null;
  if (!rateLimited && agentResult.status === 0 && parents.length === 1 && containsTask
    && !conflicts.length && dirtyBeforeChecks.length === 0) {
    run(`git reset --hard ${shellQuote(integrationBase)}`, { cwd: root });
    const message = `Merge task ${task.id}${task.title ? `: ${task.title}` : ''}`;
    const redo = run(
      `git merge --no-ff --no-edit -m ${shellQuote(message)} ${shellQuote(branch)}`,
      { cwd: root },
    );
    redoneNoFf = { singleParentHead: head, exitCode: redo.status };
    ({ conflicts, head, parents, containsTask, dirtyBeforeChecks } = inspectHead());
  }
  const cleanBeforeChecks = dirtyBeforeChecks.length === 0;
  let ok = !rateLimited && agentResult.status === 0 && !redoneNoFf?.exitCode && head !== integrationBase && parents.length >= 2 && parents[0] === integrationBase && containsTask && !conflicts.length && cleanBeforeChecks;
  let failureReason = agentResult.agentStillRunning ? 'merger agent is still running in its Herdr pane'
    : rateLimited ? 'rate limited'
    : launchFailure ? `merger never started: ${launchFailure.reason}`
    : agentResult.timedOut ? `merger timed out after ${agent.timeoutMs}ms`
    : agentResult.status !== 0
      ? (fastForward ? `--no-ff merge exited ${agentResult.status}` : `merger exited ${agentResult.status}`)
    : redoneNoFf?.exitCode ? `the merger left a one-parent commit instead of a merge (${redoneNoFf.singleParentHead.slice(0, 12)}), and the --no-ff redo exited ${redoneNoFf.exitCode}${conflicts.length ? ` with conflicts: ${conflicts.join(', ')}` : ''}`
    : conflicts.length ? `unresolved conflicts: ${conflicts.join(', ')}`
    : head === integrationBase ? 'merger produced no commit'
    : parents.length < 2 ? 'merge commit is a fast-forward, not a real merge'
    : parents[0] !== integrationBase ? `merge commit's first parent is ${parents[0].slice(0, 12)}, not the integration base ${integrationBase.slice(0, 12)} (merged from the task side)`
    : !containsTask ? 'resulting history does not contain the task branch tip'
    : !cleanBeforeChecks ? `merger left the tree dirty: ${dirtyBeforeChecks.join(', ')}`
    : null;

  const checks = [];
  const checkReruns = [];
  if (ok) {
    const commands = postMergeChecks(task, config);
    const skip = checkGroupSkip({ root, config, gate: 'integration', base: integrationBase, head, since: 'the integration base', say });
    const checkTimeout = checkTimeoutMs(config);
    const runCheck = async (commandText) => checkResult(commandText, await runAsync(commandText, {
      cwd: root,
      timeout: checkTimeout,
      env: postMergeEnv(),
    }), checkTimeout);
    await withGateLock({ root, config, epic, kind: 'integration', say }, async ({ lockWaitS }) => {
      onGateWait({ lockWaitS });
      for (const commandText of commands) {
        const reason = skip(commandText);
        if (reason) {
          checks.push({ command: commandText, skipped: true, code: null, reason });
          say(`AUTO: post-merge check skipped: ${commandText} — ${reason}.`);
          continue;
        }
        let check = await runCheck(commandText);
        if (checkFailed(check) && !check.timedOut) {
          onCheckRerun(commandText, checkFailureReason(check));
          const first = check;
          check = await runCheck(commandText);
          checkReruns.push(checkRerunRecord({
            first, second: check, reading: classifyGateFailure({ output: first.output, timedOut: first.timedOut }),
          }));
        }
        checks.push(check);
        if (checkFailed(check)) { ok = false; failureReason = checkFailureReason(check); break; }
      }
      await recordGate({ root, kind: 'integration', taskId: task.id, attempt, commands, checks, checkReruns, lockWaitS });
    });
    const dirtyAfterChecks = parseStatusPaths(run('git status --porcelain -z -uall', { cwd: root }).stdout)
      .filter((file) => !preexisting.has(file));
    if (ok && dirtyAfterChecks.length) {
      ok = false;
      failureReason = `checks left the tree dirty: ${dirtyAfterChecks.join(', ')}`;
    }
  }

  const verification = {
    taskId: task.id, attempt, branch, taskTip, baseSha, integrationBase,
    agent: agentEvidence(agent),
    modelCheck: modelCheck(raw),
    gitMetadataDirs: metadataDirs,
    mergerExitCode: agentResult.status, timedOut: agentResult.timedOut,
    ...(agentResult.agentStillRunning ? { agentStillRunning: true } : {}),
    ...(launchFailure ? { launchFailed: true } : {}),
    ...(launchFailures.length ? { launchFailures } : {}),
    rateLimited, diffTruncated, fastForward, redoneNoFf,
    resultingHead: head, mergeParents: parents, containsTask, conflicts,
    cleanBeforeChecks, dirtyBeforeChecks, preexistingUntracked, checks, checkReruns,
    passed: ok, failureReason,
  };
  atomicWrite(resolve(runDir, 'verification.json'), `${JSON.stringify(verification, null, 2)}\n`);
  if (!ok) {
    if (agentResult.agentStillRunning) {
      return {
        outcome: 'integration_failed',
        verification,
        integrationBase,
        failureReason,
        removed: [],
      };
    }
    const removed = restoreMain(root, integrationBase, preexistingUntracked);
    verification.removedOnRollback = removed;
    atomicWrite(resolve(runDir, 'verification.json'), `${JSON.stringify(verification, null, 2)}\n`);
    return {
      outcome: rateLimited ? 'rate_limited' : launchFailure ? 'launch_failed' : 'integration_failed',
      verification, integrationBase, rateLimit: stats.rateLimit ?? agentResult.rateLimit, failureReason, removed,
      checkRerun: checkReruns.some((rerun) => !rerun.passed) || checks.some((check) => check.timedOut),
    };
  }

  return { outcome: 'passed', verification, integrationBase, head };
};

export { restoreMain };
