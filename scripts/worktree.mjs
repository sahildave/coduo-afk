import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { compactVerification, configPath, ensureDir, loadConfig, normalizeId, parseStatusPaths, run, shellQuote } from './lib.mjs';
import { pidAlive } from './dashboard-data.mjs';

export const taskBranch = (id) => `afk/task-${id}`;

export const laneVerificationRef = (id) => `refs/notes/afk-verification/${id}`;

const NOTE_MAX_BYTES = 256 * 1024 * 1024;

export const attachLaneVerification = ({ worktree, id, verification }) => {
  const result = run(`git notes --ref=${shellQuote(laneVerificationRef(id))} add -f -F - HEAD`, {
    cwd: worktree, input: `${JSON.stringify(compactVerification(verification), null, 2)}\n`,
  });
  return result.status === 0 ? null : String(result.stderr || result.stdout).trim() || `git notes exited ${result.status}`;
};

export const readLaneNote = (root, id, rev) => {
  const result = run(`git notes --ref=${shellQuote(laneVerificationRef(id))} show ${shellQuote(rev)}`, { cwd: root, maxBuffer: NOTE_MAX_BYTES });
  if (result.error) return { note: null, unreadable: `cannot be read (${result.error.code ?? result.error.message})` };
  if (result.status !== 0) return { note: null, unreadable: null };
  try { return { note: JSON.parse(result.stdout), unreadable: null }; } catch { return { note: null, unreadable: 'does not parse' }; }
};

export const readLaneVerification = (root, id, branch) => readLaneNote(root, id, branch).note;

export const dropLaneVerification = (root, id) => {
  run(`git update-ref -d ${shellQuote(laneVerificationRef(id))}`, { cwd: root });
};

const realpath = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };

export const gitMetadataDirs = (root) => {
  const dirs = [];
  for (const flag of ['--absolute-git-dir', '--git-common-dir']) {
    const result = run(`git rev-parse ${flag}`, { cwd: root });
    if (result.status !== 0) continue;
    const dir = result.stdout.trim();
    if (!dir) continue;
    const absolute = realpath(resolve(root, dir));
    if (!dirs.includes(absolute)) dirs.push(absolute);
  }
  return dirs.length ? dirs : null;
};

const worktreeBase = () => (process.env.AFK_WORKTREE_ROOT
  ? realpath(resolve(process.env.AFK_WORKTREE_ROOT))
  : legacyLaneBase());

const codeWorktrees = () => resolve(rootHome(), 'code', 'worktrees');
const legacyLaneBase = () => resolve(rootHome(), '.afk-claude', 'worktrees');
const legacyEpicBase = () => resolve(rootHome(), '.afk-claude', 'epics');

const rootHome = () => {
  const home = realpath(homedir());
  if (!process.env.NODE_TEST_CONTEXT) return home;
  let real = null;
  try { real = realpath(userInfo().homedir); } catch { real = home; }
  if (home !== real) return home;
  const testHome = resolve(process.env.AFK_TEST_HOME || resolve(tmpdir(), 'afk-test-home'));
  ensureDir(testHome);
  return realpath(testHome);
};
const slugOf = (root) => realpath(root).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const commonDir = (root) => {
  const common = run('git rev-parse --git-common-dir', { cwd: root });
  return common.status === 0 && common.stdout.trim() ? realpath(resolve(root, common.stdout.trim())) : null;
};
const REPO_CLAIM = '.afk-repo';
const HASH_HEX = 6;
const hashedName = (name, dir) => `${name}-${createHash('sha1').update(dir).digest('hex').slice(0, HASH_HEX)}`;
const isHashedName = (entry, name) => entry.length === name.length + 1 + HASH_HEX
  && entry.startsWith(`${name}-`) && new RegExp(`^[0-9a-f]{${HASH_HEX}}$`).test(entry.slice(-HASH_HEX));
const repoName = (root) => {
  const dir = commonDir(root);
  if (!dir) return checkoutName(root);
  const name = (dir.split('/').pop() === '.git' ? dirname(dir).split('/').pop() : dir.split('/').pop().replace(/\.git$/, ''))
    ?.replace(/[^A-Za-z0-9._-]+/g, '-') || checkoutName(root);
  let claim = null;
  try { claim = readFileSync(resolve(codeWorktrees(), name, REPO_CLAIM), 'utf8').trim(); } catch {}
  return !claim || claim === dir ? name : hashedName(name, dir);
};
const claimRepo = (root) => {
  const dir = commonDir(root);
  if (!dir) return;
  const claim = resolve(codeWorktrees(), repoName(root), REPO_CLAIM);
  if (existsSync(claim)) return;
  ensureDir(dirname(claim));
  writeFileSync(claim, `${dir}\n`);
};

const laneKey = (root) => {
  const epics = resolve(codeWorktrees(), repoName(root), 'epic');
  const rel = relative(epics, realpath(root)).split('/');
  return rel.length === 2 && rel[0] && rel[0] !== '..' && /^\d+$/.test(rel[0]) ? rel[0] : slugOf(root);
};

export const worktreeRoot = (root) => (process.env.AFK_WORKTREE_ROOT
  ? resolve(
    worktreeBase(),
    slugOf(root),
  )
  : (legacyRun(root) ? legacyWorktreeRoot(root) : resolve(codeWorktrees(), repoName(root), 'lane', laneKey(root))));

const legacyWorktreeRoot = (root) => resolve(legacyLaneBase(), slugOf(root));

const legacyRun = (root) => {
  let tasks = null;
  try { tasks = JSON.parse(readFileSync(resolve(root, '.afk', 'state.json'), 'utf8'))?.tasks; } catch { return false; }
  const legacy = `${legacyWorktreeRoot(root)}/`;
  return Object.values(tasks ?? {}).some((task) => typeof task?.worktree === 'string' && task.worktree.startsWith(legacy));
};

const checkoutName = (root) => realpath(root).split('/').filter(Boolean).pop()
  ?.replace(/[^A-Za-z0-9._-]+/g, '-') || 'checkout';

const privately = (parent, root) => {
  const nested = resolve(parent, checkoutName(root));
  return !existsSync(nested) && existsSync(resolve(parent, '.git')) ? parent : nested;
};

export const taskWorktree = (root, id) => recordedLane(root, id) ?? privately(resolve(worktreeRoot(root), id), root);

const recordedLane = (root, id) => {
  if (process.env.AFK_WORKTREE_ROOT) return null;
  let recorded = null;
  try {
    recorded = JSON.parse(readFileSync(resolve(root, '.afk', 'state.json'), 'utf8'))?.tasks?.[id]?.worktree ?? null;
  } catch {
    return null;
  }
  return typeof recorded === 'string' && isAbsolute(recorded) && existsSync(resolve(recorded, '.git')) ? recorded : null;
};

export const roleCwd = (root, key) => resolve(worktreeRoot(root), `role-cwd-${key}`);

const git = (root, command, options = {}) => run(`git ${command}`, { cwd: root, ...options });

export const currentBaseSha = (root, branch = 'main') => {
  const result = git(root, `rev-parse ${shellQuote(branch)}`);
  if (result.status !== 0) throw new Error(`Cannot resolve ${branch}: ${result.stderr}`);
  return result.stdout.trim();
};

export const branchExists = (root, branch) => git(root, `show-ref --verify --quiet ${shellQuote(`refs/heads/${branch}`)}`).status === 0;

export const branchState = (root, branch) => {
  const result = git(root, `show-ref --verify --quiet ${shellQuote(`refs/heads/${branch}`)}`);
  if (result.error) return 'unknown';
  return result.status === 0 ? 'present' : result.status === 1 ? 'absent' : 'unknown';
};

export const bootstrapWorktree = ({ root, worktree, setup }) => {
  const applied = { linked: [], copied: [], ran: [] };
  if (!setup) return applied;
  for (const entry of setup.link ?? []) {
    const source = resolve(root, entry);
    const target = resolve(worktree, entry);
    if (!existsSync(source)) throw new Error(`worktreeSetup.link: ${entry} does not exist in ${root}. Create it in the main checkout first.`);
    try { lstatSync(target); continue; } catch {}
    ensureDir(dirname(target));
    symlinkSync(source, target);
    applied.linked.push(entry);
  }
  for (const entry of setup.copy ?? []) {
    const source = resolve(root, entry);
    const target = resolve(worktree, entry);
    if (!existsSync(source)) throw new Error(`worktreeSetup.copy: ${entry} does not exist in ${root}.`);
    if (existsSync(target)) continue;
    ensureDir(dirname(target));
    copyFileSync(source, target);
    applied.copied.push(entry);
  }
  for (const command of setup.run ?? []) {
    const result = run(command, { cwd: worktree });
    if (result.status !== 0) throw new Error(`worktreeSetup.run failed in ${worktree}: ${command}\n${result.stderr || result.stdout}`);
    applied.ran.push(command);
  }
  return applied;
};

export const HOOK_TIMEOUT_MS = 60_000;
export const teardownWorktree = ({ worktree, setup, hook = 'teardown', timeoutMs = HOOK_TIMEOUT_MS }) => {
  const commands = setup?.[hook] ?? [];
  if (!commands.length) return [];
  if (!worktree || !existsSync(worktree))
    return commands.map((command) => ({ command, status: null, output: `skipped: ${worktree ?? 'no worktree'} is gone` }));
  return commands.map((command) => {
    const result = run(command, { cwd: worktree, timeout: timeoutMs });
    const output = String(result.stderr || result.stdout || '').trim();
    return result.error?.code === 'ETIMEDOUT'
      ? { command, status: null, output: `timed out after ${timeoutMs / 1000}s${output ? ` — ${output}` : ''}` }
      : { command, status: result.status, output };
  });
};

export const hookFailureLines = (taskId, hooks) =>
  (hooks ?? [])
    .filter((hook) => hook.status !== 0)
    .map((hook) => `teardown hook for ${taskId} exited ${hook.status ?? 'without running'}: ${hook.command}${hook.output ? ` — ${hook.output}` : ''}`);

const epicLayouts = (root, epicId) => {
  if (process.env.AFK_EPIC_ROOT) {
    const base = resolve(process.env.AFK_EPIC_ROOT);
    return [{ base, parent: resolve(base, `${slugOf(root)}-${epicId}`) }];
  }
  const base = resolve(codeWorktrees(), repoName(root), 'epic');
  return [
    { base, parent: resolve(base, String(epicId)) },
    { base: legacyEpicBase(), parent: resolve(legacyEpicBase(), `${slugOf(root)}-${epicId}`) },
  ];
};
const epicBases = (root) => epicLayouts(root, 0).map((layout) => layout.base);

export const epicWorktree = (root, epicId) => {
  const [current, legacy] = epicLayouts(root, epicId);
  if (legacy) {
    const standing = privately(legacy.parent, root);
    if (existsSync(standing)) return standing;
  }
  return privately(current.parent, root);
};

export const isEpicCheckout = (root) => {
  const checkout = realpath(root);
  return epicBases(root).map(realpath).some((base) => checkout !== base && under(base, checkout));
};

export const ownedEpicParent = ({ root, main, epicId }) => {
  if (epicId === undefined || epicId === null || epicId === '') return null;
  const checkout = realpath(root);
  if (checkout !== realpath(epicWorktree(main, epicId))) return null;
  for (const layout of epicLayouts(main, epicId)) {
    const base = realpath(layout.base);
    const parent = realpath(layout.parent);
    if (parent !== base && under(base, parent) && under(parent, checkout)) return parent;
  }
  return null;
};

const epicWorktreeSetup = ({ root, worktree }) => {
  const source = [worktree, root].find((checkout) => existsSync(configPath(checkout)));
  if (!source) return null;
  try { return loadConfig(source).worktreeSetup ?? null; }
  catch (error) { throw new Error(`${configPath(source)} did not load: ${error.message}`); }
};

export const createEpicWorktree = ({ root, branch, epicId }) => {
  if (!process.env.AFK_EPIC_ROOT) claimRepo(root);
  const worktree = epicWorktree(root, epicId);
  if (existsSync(worktree)) {
    const actual = run('git rev-parse --abbrev-ref HEAD', { cwd: worktree });
    if (actual.status !== 0 || actual.stdout.trim() !== branch)
      throw new Error(
        `Existing epic worktree ${worktree} is on ${actual.stdout.trim() || 'an unknown branch'}, not ${branch}. `
        + 'Remove it with `git worktree remove` if that run is over.',
      );
    const worktreeSetup = epicWorktreeSetup({ root, worktree });
    return { worktree, reused: true, worktreeSetup, setup: bootstrapWorktree({ root, worktree, setup: worktreeSetup }) };
  }
  const result = git(root, `worktree add ${shellQuote(worktree)} ${shellQuote(branch)}`);
  if (result.status !== 0)
    throw new Error(`Cannot create the epic worktree at ${worktree}: ${result.stderr || result.stdout}`);
  const worktreeSetup = epicWorktreeSetup({ root, worktree });
  return { worktree, reused: false, worktreeSetup, setup: bootstrapWorktree({ root, worktree, setup: worktreeSetup }) };
};

const LANE_EXCLUDES = ['.afk-report.json', '.pnpm-store/'];
const excludeLaneArtifacts = (worktree) => {
  const path = resolve(worktree, run('git rev-parse --git-path info/exclude', { cwd: worktree }).stdout.trim());
  let text = '';
  try { text = readFileSync(path, 'utf8'); } catch {}
  const have = new Set(text.split('\n'));
  const missing = LANE_EXCLUDES.filter((line) => !have.has(line));
  if (!missing.length) return;
  ensureDir(dirname(path));
  appendFileSync(path, `${text && !text.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
};

export const createTaskWorktree = ({ root, id, baseSha, setup }) => {
  if (!process.env.AFK_WORKTREE_ROOT) claimRepo(root);
  const branch = taskBranch(id);
  const worktree = taskWorktree(root, id);
  if (existsSync(worktree)) {
    const actual = run('git rev-parse --abbrev-ref HEAD', { cwd: worktree });
    if (actual.status !== 0 || actual.stdout.trim() !== branch) {
      throw new Error(`Existing worktree ${worktree} is not checked out on ${branch}.`);
    }
    excludeLaneArtifacts(worktree);
    return { branch, worktree, reused: true, setup: bootstrapWorktree({ root, worktree, setup }) };
  }
  const branchArg = branchExists(root, branch)
    ? shellQuote(branch)
    : `-b ${shellQuote(branch)} ${shellQuote(baseSha)}`;
  const result = branchExists(root, branch)
    ? git(root, `worktree add ${shellQuote(worktree)} ${branchArg}`)
    : git(root, `worktree add ${shellQuote(worktree)} ${branchArg}`);
  if (result.status !== 0) throw new Error(`Cannot create worktree for ${id}: ${result.stderr || result.stdout}`);
  excludeLaneArtifacts(worktree);
  return { branch, worktree, reused: false, setup: bootstrapWorktree({ root, worktree, setup }) };
};

export const resetTaskWorktree = ({ worktree, baseSha, root, setup }) => {
  const reset = run(`git reset --hard ${shellQuote(baseSha)}`, { cwd: worktree });
  if (reset.status !== 0) throw new Error(`Cannot reset ${worktree}: ${reset.stderr}`);
  const clean = run('git clean -fdq -e runs', { cwd: worktree });
  if (clean.status !== 0) throw new Error(`Cannot clean ${worktree}: ${clean.stderr}`);
  if (root && setup) bootstrapWorktree({ root, worktree, setup });
};

const savedAttemptsOf = (epicId) => `refs/afk/attempts/epic-${epicId ?? 'none'}`;
const SAVED_ATTEMPT = /\/task-([^/]+)\/attempt-(\d+)-[^/]+$/;
const RETRY_STARTS_HERE = 'Afk-Retry: starts-here';
const SAVED_ATTEMPT_REMOTE_TIMEOUT_MS = 120_000;

const onOrigin = (root, command, exec) => {
  const result = exec(`GIT_TERMINAL_PROMPT=0 git ${command}`, { cwd: root, timeout: SAVED_ATTEMPT_REMOTE_TIMEOUT_MS });
  const problem = result.status === 0 ? null : (result.stderr || result.error?.message || `git exited ${result.status}`).trim();
  return { stdout: result.stdout ?? '', problem };
};

export const pushSavedAttempt = ({ root, saved, exec = run }) =>
  onOrigin(root, `push --no-verify origin ${shellQuote(`${saved.ref}:${saved.ref}`)}`, exec).problem;

export const fetchSavedAttempts = ({ root, epicId, exec = run }) =>
  onOrigin(root, `fetch origin ${shellQuote(`${savedAttemptsOf(epicId)}/*:${savedAttemptsOf(epicId)}/*`)}`, exec).problem;

export const listRetryStarts = ({ root, epicId, exec = run }) =>
  exec(`git for-each-ref --sort=version:refname --sort=committerdate --format='%(refname)%09%(objectname)%09%(parent)%09%(contents:body)' ${savedAttemptsOf(epicId)}`, { cwd: root })
    .stdout.split('\n').map((line) => line.split('\t'))
    .filter(([, , , body]) => body === RETRY_STARTS_HERE)
    .map(([ref, sha, baseSha]) => ({ id: ref.match(SAVED_ATTEMPT)[1], ref, sha, baseSha, attempt: Number(ref.match(SAVED_ATTEMPT)[2]) }));

export const dropSavedAttempts = ({ root, epicId, ids, exec = run }) => {
  const wanted = new Set(ids.map(String));
  const ofThese = (refs) => refs.filter((ref) => wanted.has(ref.match(SAVED_ATTEMPT)?.[1]));
  const local = ofThese(exec(`git for-each-ref --format='%(refname)' ${savedAttemptsOf(epicId)}`, { cwd: root }).stdout.split('\n'));
  for (const ref of local) exec(`git update-ref -d ${shellQuote(ref)}`, { cwd: root });
  if (exec('git remote get-url origin', { cwd: root }).status !== 0) return { local: local.length, remote: 0, problem: null };
  const listed = onOrigin(root, `ls-remote origin ${shellQuote(`${savedAttemptsOf(epicId)}/*`)}`, exec);
  const remote = ofThese(listed.stdout.split('\n').map((line) => line.split('\t')[1] ?? ''));
  const problem = listed.problem
    ?? (remote.length ? onOrigin(root, `push --no-verify origin --delete ${remote.map(shellQuote).join(' ')}`, exec).problem : null);
  return { local: local.length, remote: problem ? 0 : remote.length, problem };
};

export const renderDroppedAttempts = ({ local, remote, problem }) => [
  ...(local || remote ? [`deleted the saved attempts of finished tickets: ${local} here, ${remote} on origin.`] : []),
  ...(problem ? [`could not delete the saved attempts on origin: ${problem.split('\n')[0]}`] : []),
];

export const saveUnverifiedAttempt = ({ worktree, baseSha, epicId, id, attempt, dispatch, startsRetry = false }) => {
  const scratch = mkdtempSync(resolve(tmpdir(), 'afk-save-attempt-'));
  const env = { ...process.env, GIT_INDEX_FILE: resolve(scratch, 'index') };
  const gitOk = (command) => {
    const result = run(`git ${command}`, { cwd: worktree, env });
    if (result.status !== 0) throw new Error(`Cannot save attempt ${attempt} of ${id}: git ${command}: ${result.stderr || result.stdout}`);
    return result.stdout.trim();
  };
  try {
    gitOk('read-tree HEAD');
    gitOk('add -A');
    const tree = gitOk('write-tree');
    if (tree === gitOk(`rev-parse ${shellQuote(`${baseSha}^{tree}`)}`)) return null;
    const message = `unverified work of task ${id}, attempt ${attempt}: do not merge without its checks`;
    const sha = gitOk(`commit-tree ${tree} -p ${shellQuote(baseSha)} -m ${shellQuote(message)}${startsRetry ? ` -m ${shellQuote(RETRY_STARTS_HERE)}` : ''}`);
    const ref = `${savedAttemptsOf(epicId)}/task-${id}/attempt-${attempt}-dispatch-${dispatch}-${sha.slice(0, 8)}`;
    gitOk(`update-ref ${shellQuote(ref)} ${sha}`);
    return { ref, sha, baseSha, attempt };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};

export const unstageSavedAttempt = ({ worktree, baseSha }) => {
  const reset = run(`git reset --mixed ${shellQuote(baseSha)}`, { cwd: worktree });
  if (reset.status !== 0) throw new Error(`Cannot unstage the saved attempt in ${worktree}: ${reset.stderr}`);
};

export const changedPaths = (worktree) => parseStatusPaths(run('git status --porcelain -z -uall', { cwd: worktree }).stdout);

export const removeTaskWorktree = ({ root, id, branch, setup = null }) => {
  const worktree = taskWorktree(root, id);
  const hooks = teardownWorktree({ worktree, setup, hook: 'finish' });
  const warnings = [];
  const remove = git(root, `worktree remove --force ${shellQuote(worktree)}`);
  if (remove.status !== 0 && existsSync(worktree))
    warnings.push(`git worktree remove failed (${remove.stderr.trim()}); fell back to rm -rf`);
  const rm = (path) => {
    try {
      rmSync(path, { recursive: true, force: true });
    } catch (error) {
      warnings.push(`cannot remove ${path}: ${error.message}`);
    }
  };
  if (existsSync(worktree)) rm(worktree);
  const parent = basename(dirname(worktree)) === String(id) ? dirname(worktree) : resolve(worktreeRoot(root), String(id));
  rm(parent);
  if (!process.env.AFK_WORKTREE_ROOT) tidyRepoFolder(dirname(parent));
  if (remove.status !== 0) git(root, 'worktree prune');
  const branchNow = branchState(root, branch);
  const deletion = branchNow === 'present' ? git(root, `branch -d ${shellQuote(branch)}`)
    : branchNow === 'absent' ? { status: 0, stderr: '' }
    : { status: 1, stderr: `could not check whether ${branch} exists; left it` };
  if (deletion.status === 0) dropLaneVerification(root, id);
  else warnings.push(deletion.stderr.trim());
  return {
    removed: !existsSync(worktree),
    branchDeleted: deletion.status === 0,
    warning: warnings.filter(Boolean).join('; ') || null,
    hooks,
  };
};

const rmdirIfEmpty = (dir) => {
  try {
    rmdirSync(dir);
    return true;
  } catch {
    return false;
  }
};

const removeClaimFolder = (folder) => {
  try { unlinkSync(resolve(folder, REPO_CLAIM)); } catch {}
  return rmdirIfEmpty(folder);
};

const orphanClaim = (folder) => {
  let entries = [];
  try { entries = readdirSync(folder); } catch { return false; }
  if (entries.length !== 1 || entries[0] !== REPO_CLAIM) return false;
  let dir = '';
  try { dir = readFileSync(resolve(folder, REPO_CLAIM), 'utf8').trim(); } catch { return false; }
  if (!dir || !isAbsolute(dir) || existsSync(dir)) return false;
  const name = basename(folder);
  let siblings = [];
  try { siblings = readdirSync(dirname(folder)); } catch { return false; }
  return !siblings.some((entry) => isHashedName(entry, name));
};

const tidyRepoFolder = (laneKeyDir) => {
  const lanes = dirname(laneKeyDir);
  const repo = dirname(lanes);
  if (basename(lanes) !== 'lane' || dirname(repo) !== codeWorktrees()) return;
  if (rmdirIfEmpty(laneKeyDir)) rmdirIfEmpty(lanes);
  if (orphanClaim(repo)) removeClaimFolder(repo);
};

export const pruneOrphanClaims = () => {
  if (process.env.AFK_WORKTREE_ROOT) return [];
  const base = codeWorktrees();
  let names = [];
  try { names = readdirSync(base); } catch { return []; }
  const removed = [];
  for (const name of names) {
    const folder = resolve(base, name);
    if (orphanClaim(folder) && removeClaimFolder(folder)) removed.push(folder);
  }
  return removed;
};

export const createRoleCwd = ({ root, key, cwd = roleCwd(root, key), ref = null, setup = null, onError = null }) => {
  if (!process.env.AFK_WORKTREE_ROOT) claimRepo(root);
  const fail = (message) => {
    try { onError?.(message); } catch {}
    return null;
  };
  try {
    if (!ref) {
      ensureDir(cwd);
      return cwd;
    }
    if (existsSync(cwd)) removeRoleCwd({ root, cwd });
    ensureDir(dirname(cwd));
    const result = git(root, `worktree add --detach ${shellQuote(cwd)} ${shellQuote(ref)}`);
    if (result.status !== 0) return fail(`git worktree add ${ref} failed: ${String(result.stderr || result.stdout || '').trim()}`);
    if (setup) bootstrapWorktree({ root, worktree: cwd, setup });
    return cwd;
  } catch (error) {
    return fail(String(error?.message ?? error));
  }
};

export const removeRoleCwd = ({ root, key, cwd = roleCwd(root, key) }) => {
  try {
    git(root, `worktree remove --force ${shellQuote(cwd)}`);
    if (existsSync(cwd)) rmSync(cwd, { recursive: true, force: true });
    git(root, 'worktree prune');
    return true;
  } catch {
    return false;
  }
};

const baselineCwds = (root) => `${worktreeRoot(root)}-preflight-baseline`;

export const baselineCwd = (root) => resolve(baselineCwds(root), String(process.pid));

export const pruneBaselineCwds = (root) => {
  const parent = baselineCwds(root);
  if (!existsSync(parent)) return;
  for (const pid of readdirSync(parent)) if (!pidAlive(pid)) removeRoleCwd({ root, cwd: resolve(parent, pid) });
  rmdirIfEmpty(parent);
};

export const pruneRoleCwds = (root) => {
  const removed = [];
  let entries = [];
  try {
    entries = readdirSync(worktreeRoot(root));
  } catch {
    return removed;
  }
  for (const name of entries) {
    if (!name.startsWith('role-cwd-')) continue;
    if (removeRoleCwd({ root, key: name.slice('role-cwd-'.length) })) removed.push(name);
  }
  return removed;
};

const under = (parent, path) => path === parent || path.startsWith(`${parent}/`);

export const foreignLane = (root, path) => {
  const lane = realpath(path);
  const pairs = process.env.AFK_WORKTREE_ROOT
    ? [[worktreeBase(), worktreeRoot(root)]]
    : [[codeWorktrees(), worktreeRoot(root)], [legacyLaneBase(), legacyWorktreeRoot(root)]];
  return pairs.some(([base, mine]) => under(realpath(base), lane) && !under(realpath(mine), lane));
};

const levelsAbove = (root, path) => {
  const rel = relative(root, path).split('/');
  let levels = 0;
  while (rel[levels] === '..') levels += 1;
  return levels;
};

export const sharedBuildPaths = (root) => {
  const found = [];
  const name = ['.cargo/config.toml', '.cargo/config'].find((entry) => existsSync(resolve(root, entry)));
  if (!name) return found;
  let text = '';
  try { text = readFileSync(resolve(root, name), 'utf8'); } catch { return found; }
  let section = '';
  for (const line of text.split('\n')) {
    const heading = line.match(/^\s*\[([^\]]+)\]/);
    if (heading) { section = heading[1].trim(); continue; }
    const setting = line.match(/^\s*target-dir\s*=\s*["']([^"']*)["']/);
    if (!setting || section !== 'build') continue;
    const value = setting[1];
    const resolved = resolve(root, value);
    if (isAbsolute(value) || levelsAbove(root, resolved) >= 2)
      found.push({ file: name, key: 'build.target-dir', value, resolved });
  }
  return found;
};

export const listAfkWorktrees = (root) => {
  const output = git(root, 'worktree list --porcelain').stdout;
  return output.split('\n\n').map((block) => Object.fromEntries(block.split('\n').filter(Boolean).map((line) => {
    const [key, ...value] = line.split(' ');
    return [key, value.join(' ') || true];
  })))
    .filter((entry) => String(entry.branch || '').startsWith('refs/heads/afk/task-'))
    .filter((entry) => !foreignLane(root, String(entry.worktree ?? '')));
};

export const liveEpics = ({ root, exclude = null, alive = pidAlive }) => {
  const bases = epicBases(root).map(realpath);
  const roots = [resolve(root)];
  for (const block of git(root, 'worktree list --porcelain').stdout.split('\n\n')) {
    const line = block.split('\n').find((entry) => entry.startsWith('worktree '));
    const path = line?.slice('worktree '.length).trim();
    if (path && bases.some((base) => under(base, realpath(path)))) roots.push(resolve(path));
  }
  const skip = exclude === null ? null : normalizeId(exclude);
  const found = [];
  for (const candidate of [...new Set(roots)]) {
    let state;
    try {
      state = JSON.parse(readFileSync(resolve(candidate, '.afk', 'state.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!alive(state.orchestratorPid)) continue;
    const id = state.epic?.id ?? state.epic;
    if (id === undefined || id === null || id === '') continue;
    if (skip !== null && normalizeId(id) === skip) continue;
    found.push({
      id: normalizeId(id),
      branch: state.branch ?? null,
      root: candidate,
      paths: state.claimedPaths ?? [],
    });
  }
  return found;
};
