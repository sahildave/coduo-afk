import { cpSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { configPath, currentRepo, die, ensureDir, existsSync, isMainModule, loadConfig, normalizeId, parseStatusPaths, run, shellQuote } from './lib.mjs';
import { TASK_SUCCESS, epicCloseSummary } from './scheduler.mjs';
import { readVerifierReport, renderVerifierOutcome } from './verifier.mjs';
import { closeHerdrEpic, mainCheckout } from './runtime-herdr.mjs';
import { dropLaneVerification, dropSavedAttempts, listAfkWorktrees, ownedEpicParent, pruneOrphanClaims, renderDroppedAttempts, teardownWorktree } from './worktree.mjs';

const IN_FLIGHT = new Set(['pending', 'running', 'ready_to_integrate', 'integrating']);

const untrackedIn = (worktree) => {
  const result = run('git status --porcelain -uall', { cwd: worktree });
  if (result.status !== 0) return [];
  return result.stdout.split('\n')
    .filter((line) => line.startsWith('?? '))
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
};

export const laneUntracked = (root, { list = listAfkWorktrees, untracked = untrackedIn } = {}) =>
  list(root)
    .map((entry) => {
      const branch = String(entry.branch ?? '').replace('refs/heads/', '');
      const worktree = String(entry.worktree ?? '');
      return {
        taskId: branch.replace(/^afk\/task-/, '') || branch,
        branch,
        worktree,
        files: worktree ? untracked(worktree) : [],
      };
    })
    .filter((lane) => lane.files.length);

export const finishBlockers = ({ state, lockPid = null, alive = () => false, lanes = [] }) => {
  const blockers = [];
  if (lockPid !== null && alive(lockPid))
    blockers.push(`\`afk auto\` is still running (pid ${lockPid}). Stop it first.`);
  const inFlight = Object.entries(state?.tasks ?? {})
    .filter(([, task]) => IN_FLIGHT.has(task?.lifecycle))
    .map(([id, task]) => `${id} (${task.lifecycle})`);
  if (inFlight.length) blockers.push(`tasks have not finished: ${inFlight.join(', ')}.`);
  const close = epicCloseSummary(state);
  if (close?.outstanding?.length)
    blockers.push(
      `gates awaiting acceptance: ${close.outstanding.join(', ')} — release with \`afk epic <issue> --accept=${close.outstanding.join(',')}\`.`,
    );
  for (const lane of lanes)
    blockers.push(
      `lane ${lane.taskId} holds ${lane.files.length} untracked file(s) that pruning would delete: `
      + `${lane.files.map((file) => `${lane.worktree}/${file}`).join(', ')} — commit them to ${lane.branch}, `
      + 'copy them out, or rerun with `--discard-untracked`.',
    );
  return blockers;
};

export const pruneLanes = (root, taskIds = null, { setup = null } = {}) => {
  const ours = taskIds === null ? null : new Set(taskIds.map(String));
  const removed = [];
  const kept = [];
  const hooks = [];
  for (const entry of listAfkWorktrees(root)) {
    const branch = String(entry.branch).replace('refs/heads/', '');
    const path = String(entry.worktree ?? '');
    for (const hook of teardownWorktree({ worktree: path, setup, hook: 'finish' })) hooks.push({ branch, ...hook });
    const result = run(`git worktree remove --force ${shellQuote(path)}`, { cwd: root });
    if (result.status === 0 || !existsSync(path)) removed.push(`${branch} (worktree)`);
    else kept.push(`${branch} — ${result.stderr.trim() || `cannot remove ${path}`}`);
  }
  const listed = run(
    `git branch --list ${shellQuote('afk/task-*')} --format=${shellQuote('%(refname:short)')}`,
    { cwd: root },
  );
  if (listed.status !== 0) kept.push(`branches — cannot list: ${listed.stderr.trim()}`);
  for (const branch of listed.stdout.split('\n').map((line) => line.trim()).filter(Boolean)) {
    if (ours && !ours.has(branch.replace(/^afk\/task-/, ''))) continue;
    const deletion = run(`git branch -d ${shellQuote(branch)}`, { cwd: root });
    if (deletion.status === 0) {
      removed.push(`${branch} (branch)`);
      dropLaneVerification(root, branch.replace(/^afk\/task-/, ''));
    }
    else kept.push(`${branch} — ${deletion.stderr.trim().split('\n')[0] || 'not merged'}`);
  }
  const claims = pruneOrphanClaims();
  return { removed, kept, hooks, claims };
};

export const removeEpicWorktree = ({ root, epicId, setup = null, main = mainCheckout(root), now = Date.now, force = true }) => {
  const parent = ownedEpicParent({ root, main, epicId });
  if (!parent) return { refused: `${root} is not the worktree afk created for epic ${epicId}` };
  const hooks = teardownWorktree({ worktree: root, setup, hook: 'finish' });

  const status = run('git status --porcelain -uall', { cwd: root });
  if (status.status !== 0) return { kept: `${root} — cannot read its status: ${status.stderr.trim()}`, hooks };
  const own = ['.afk', ...(setup?.link ?? []), ...(setup?.copy ?? [])].map((entry) => String(entry).replace(/\/+$/, ''));
  const isOwn = (path) => own.some((entry) => path === entry || path.startsWith(`${entry}/`));
  const foreign = parseStatusPaths(status.stdout).filter((path) => !isOwn(path));
  if (foreign.length)
    return { kept: `${root} — ${foreign.length} uncommitted file(s) that are not the runner's: ${foreign.join(', ')}`, hooks };

  const contains = run("git for-each-ref --contains HEAD --format='%(refname)' refs/heads", { cwd: root });
  if (contains.status !== 0 || !contains.stdout.trim())
    return { kept: `${root} — its HEAD is on no local branch, so its commits would be unreachable once it is removed`, hooks };

  const isCache = (path) => existsSync(resolve(path, 'CACHEDIR.TAG'));
  const ignoredStatus = run('git status --porcelain --ignored -unormal', { cwd: root });
  const ignoredLines = ignoredStatus.stdout.split('\n').filter((line) => line.startsWith('!!')).join('\n');
  const ignored = [...new Set(parseStatusPaths(ignoredLines)
    .map((path) => path.replace(/\/+$/, '').split('/')[0]))]
    .filter((entry) => !isOwn(entry) && !isCache(resolve(root, entry)));

  let archived = null;
  if (existsSync(resolve(root, '.afk'))) {
    archived = resolve(main, '.afk', 'archive', `epic-${epicId}`);
    if (existsSync(archived)) archived = `${archived}-${now()}`;
    try {
      ensureDir(dirname(archived));
      cpSync(resolve(root, '.afk'), archived, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    } catch (error) {
      return { kept: `${root} — could not copy its .afk/ to ${archived} (${error.message}); nothing deleted`, hooks };
    }
  }

  const remove = run(`git worktree remove${force ? ' --force' : ''} ${shellQuote(root)}`, { cwd: main });
  if (remove.status !== 0)
    return { kept: `${parent} — git worktree remove failed: ${String(remove.stderr || remove.stdout).trim()}`, archived, hooks };

  if (existsSync(parent)) {
    const others = readdirSync(parent).filter((entry) => !isCache(resolve(parent, entry)));
    if (others.length)
      return { kept: `${parent} — the checkout was removed, but the folder also holds ${others.join(', ')}, which are not build caches`, archived, hooks, ignored };
  }
  try {
    rmSync(parent, { recursive: true, force: true });
  } catch (error) {
    return { kept: `${parent} — ${error.message}`, archived, hooks, ignored };
  }
  return existsSync(parent)
    ? { kept: `${parent} — still on disk after removal`, archived, hooks, ignored }
    : { removed: parent, archived, hooks, ignored };
};

export const renderFinishHooks = (hooks) =>
  hooks.map((hook) =>
    `FINISH: finish hook ${hook.branch}: ${hook.command} → ${hook.status === null ? hook.output : `exit ${hook.status}`}`
    + (hook.status !== null && hook.output ? `\n${hook.output.split('\n').map((line) => `  ${line}`).join('\n')}` : ''));

export const branchHead = (root, branch) => {
  const ref = branch || 'HEAD';
  const result = run(`git rev-parse --verify --quiet ${shellQuote(ref)}`, { cwd: root });
  return result.status === 0 ? result.stdout.trim() || null : null;
};

export const renderCloseoutReview = (report, epicId, currentHead = null) =>
  report
    ? renderVerifierOutcome(report, currentHead)
    : `FINISH: no closeout review on disk. Run \`afk verify ${epicId}\` before merging.`;

const cli = async () => {
  const root = process.cwd();
  const lockPath = resolve(root, '.afk', 'orchestrator.lock');
  const lockPid = existsSync(lockPath) ? Number(readFileSync(lockPath, 'utf8').trim()) : null;

  let state = null;
  try {
    state = JSON.parse(readFileSync(resolve(root, '.afk', 'state.json'), 'utf8'));
  } catch {}
  if (!state?.dag) die('No run in this project (.afk/state.json is missing). Nothing to finish.');

  const blockers = finishBlockers({
    state,
    lockPid,
    alive: (pid) => Number.isInteger(pid) && pid > 0 && run(`kill -0 ${pid}`).status === 0,
    lanes: process.argv.includes('--discard-untracked') ? [] : laneUntracked(root),
  });
  if (blockers.length) {
    for (const blocker of blockers) console.error(`FINISH: ${blocker}`);
    return 1;
  }
  if (lockPid !== null) rmSync(lockPath, { force: true });

  const epicId = state.dag.epic?.id ?? state.dag.epic;
  const branch = state.dag.branch ?? state.branch ?? null;

  const unhappy = Object.entries(state.tasks ?? {})
    .filter(([, task]) => task?.lifecycle !== 'passed')
    .map(([id, task]) => `${id} (${task.lifecycle})`);
  if (unhappy.length) console.log(`FINISH: not every task passed — ${unhappy.join(', ')}.`);

  const report = readVerifierReport(root, epicId);
  console.log(renderCloseoutReview(report, epicId, branchHead(root, branch)));

  let setup = null;
  try {
    setup = existsSync(configPath(root)) ? loadConfig(root).worktreeSetup ?? null : null;
  } catch (error) {
    console.log(`FINISH: .afk-setup/config.yaml did not load (${error.message}); worktreeSetup.finish hooks will not run.`);
  }
  const { removed, kept, hooks, claims } = pruneLanes(root, Object.keys(state.tasks ?? {}), { setup });
  console.log(`FINISH: pruned ${removed.length} lane(s)${removed.length ? `: ${removed.join(', ')}` : ''}.`);
  if (claims.length) console.log(`FINISH: removed ${claims.length} orphan repo claim(s): ${claims.join(', ')}.`);
  for (const line of kept) console.log(`FINISH: retained ${line}`);
  for (const line of renderFinishHooks(hooks)) console.log(line);
  const finished = Object.keys(state.tasks ?? {}).filter((id) => TASK_SUCCESS.has(state.tasks[id]?.lifecycle));
  for (const line of renderDroppedAttempts(dropSavedAttempts({ root, epicId: normalizeId(epicId ?? null), ids: finished }))) console.log(`FINISH: ${line}`);
  const reaped = (await closeHerdrEpic(root, { lanes: true })) ?? { panes: 0, workspaces: 0 };
  console.log(`FINISH: herdr: closed ${reaped.panes} pane(s), ${reaped.workspaces} workspace(s).`);

  if (process.argv.includes('--push')) {
    if (!branch) {
      console.log('FINISH: no branch recorded in state — nothing to push.');
    } else {
      const { ensureDraftPr, persistPrDelivery, renderPrOutcome } = await import('./pr.mjs');
      const repo = currentRepo(root);
      const baseBranch = state.dag?.baseBranch ?? state.epicBase ?? 'main';
      const outcome = ensureDraftPr({
        root,
        repo,
        branch,
        baseBranch,
        epic: state.epic ?? state.dag?.epic ?? {},
        dag: state.dag ?? { tasks: [] },
        state,
        verifierReport: report ?? undefined,
      });
      const line = renderPrOutcome(outcome);
      if (line) console.log(`FINISH: ${line}`);
      for (const warning of outcome.warnings ?? []) console.log(`FINISH: ${warning}`);
      persistPrDelivery(root, outcome);
    }
  }

  const main = mainCheckout(root);
  const epicParent = ownedEpicParent({ root, main, epicId });
  if (epicParent) {
    if (unhappy.length) {
      console.log(`FINISH: retained epic worktree ${root} — not every task passed, and a rerun of \`afk epic --worktree\` resumes from it. To remove it by hand:`);
      console.log(`  git worktree remove ${shellQuote(root)}`);
      console.log(`  rm -rf ${shellQuote(epicParent)}`);
    } else if (!Object.keys(state.tasks ?? {}).length) {
      console.log(`FINISH: retained epic worktree ${root} — state lists no tasks, so nothing shows the run finished.`);
    } else {
      const epicCleanup = removeEpicWorktree({ root, epicId, setup, main });
      for (const line of renderFinishHooks((epicCleanup.hooks ?? []).map((hook) => ({ branch: 'epic worktree', ...hook }))))
        console.log(line);
      if (epicCleanup.archived) console.log(`FINISH: copied the run's .afk/ to ${epicCleanup.archived}.`);
      if (epicCleanup.ignored?.length) console.log(`FINISH: ignored files deleted with the epic worktree: ${epicCleanup.ignored.join(', ')}`);
      if (epicCleanup.removed) console.log(`FINISH: removed epic worktree ${epicCleanup.removed} (checkout and build output). Your shell was in it: cd ${main}`);
      else console.log(`FINISH: retained epic worktree ${epicCleanup.kept}`);
    }
  }

  console.log('FINISH: nothing was merged. When the review above satisfies you:');
  console.log(branch ? `  /coduo-land-pr ${branch}` : '  /coduo-land-pr <branch>');
  return 0;
};

if (isMainModule(import.meta.url)) {
  cli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(`FINISH: ${error.message}`);
      process.exitCode = 1;
    });
}
