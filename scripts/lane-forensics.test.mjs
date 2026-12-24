import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  agentOutputText, allowedProtectedEdit, checksInvalidatedBy, DEFAULT_TEST_SCRIPTS,
  editsOnlyKeys, protectedActionItems, runBuilder, unregisteredTestScripts,
  unrunTestActionItems,
} from './worker.mjs';
import { DEFAULT_PROTECTED_EDITS, isProtectedPath, MANIFEST_FILES, PROTECTED_FILES } from './lib.mjs';
import { paneText } from './runtime-herdr.mjs';
import { laneVerified } from './scheduler.mjs';
import { finishBlockers, laneUntracked } from './finish.mjs';
import { createTaskWorktree, readLaneVerification } from './worktree.mjs';

const manifest = (extra = {}) => JSON.stringify({
  name: 'app',
  version: '1.0.0',
  scripts: { test: 'bun run scripts/test-a.ts' },
  dependencies: { left: '^1.0.0' },
  ...extra,
}, null, 2);

test('an edit confined to the allowed keys is not a manifest change', () => {
  const after = manifest({ scripts: { test: 'bun run scripts/test-a.ts && bun run scripts/test-judgement.ts' } });
  assert.equal(editsOnlyKeys(manifest(), after, ['scripts']), true);
});

test('a dependency edit is still a manifest change, even alongside a scripts edit', () => {
  assert.equal(
    editsOnlyKeys(manifest(), manifest({ dependencies: { left: '^2.0.0' } }), ['scripts']),
    false,
  );
  assert.equal(
    editsOnlyKeys(
      manifest(),
      manifest({
        scripts: { test: 'bun run scripts/test-a.ts && bun run scripts/test-b.ts' },
        devDependencies: { vitest: '^1.0.0' },
      }),
      ['scripts'],
    ),
    false,
  );
  assert.equal(editsOnlyKeys(manifest(), manifest({ version: '1.0.1' }), ['scripts']), false);
});

test('an unparseable or non-object manifest is never an allowed edit', () => {
  assert.equal(editsOnlyKeys(manifest(), '{ not json', ['scripts']), false);
  assert.equal(editsOnlyKeys('{ not json', manifest(), ['scripts']), false);
  assert.equal(editsOnlyKeys('[]', '[1]', ['scripts']), false);
  assert.equal(editsOnlyKeys('null', 'null', ['scripts']), false);
});

test('the allowance is per project and per key, and lockfiles have none', () => {
  assert.deepEqual(DEFAULT_PROTECTED_EDITS, { 'package.json': ['scripts'] });
  const wt = '/nowhere';
  assert.equal(allowedProtectedEdit(wt, 'HEAD', 'bun.lockb', DEFAULT_PROTECTED_EDITS), false);
  assert.equal(allowedProtectedEdit(wt, 'HEAD', 'package.json', {}), false);
  assert.equal(allowedProtectedEdit(wt, 'HEAD', 'package.json', { 'package.json': [] }), false);
});

test('a reverted path becomes a human action item, not a silent JSON line', () => {
  assert.deepEqual(protectedActionItems([]), []);
  const [item] = protectedActionItems(['package.json']);
  assert.match(item, /package\.json/);
  assert.match(item, /WITHOUT that edit/);
  assert.match(item, /protectedEdits/);
});

const scriptsOf = (test) => JSON.stringify({ name: 'app', scripts: { test } }, null, 2);

test('a produced test script the manifest never names is unrun', () => {
  const produced = ['app/screen.tsx', 'scripts/test-judgement.ts'];
  assert.deepEqual(
    unregisteredTestScripts(produced, scriptsOf('bun run scripts/test-a.ts')),
    ['scripts/test-judgement.ts'],
  );
  assert.deepEqual(
    unregisteredTestScripts(produced, scriptsOf('bun run scripts/test-a.ts && bun run scripts/test-judgement.ts')),
    [],
  );
  assert.deepEqual(
    unregisteredTestScripts(produced, JSON.stringify({
      scripts: { test: 'bun run suite', suite: 'bun run scripts/test-judgement.ts' },
    })),
    [],
  );
});

test('a suite another registered file imports is not dark', () => {
  const read = (file) => (file === 'scripts/test-alignment.ts' ? "import './test-fillers.ts';\n" : '');
  assert.deepEqual(
    unregisteredTestScripts(['scripts/test-fillers.ts'], scriptsOf('bun run scripts/test-alignment.ts'), DEFAULT_TEST_SCRIPTS, read),
    [],
  );
  assert.deepEqual(
    unregisteredTestScripts(['scripts/test-fillers.ts'], scriptsOf('bun run scripts/test-alignment.ts'), DEFAULT_TEST_SCRIPTS, () => ''),
    ['scripts/test-fillers.ts'],
  );
});

test('a project that discovers a whole directory registers nothing by hand', () => {
  assert.deepEqual(unregisteredTestScripts(['scripts/test-x.ts'], scriptsOf('node --test scripts/')), []);
  assert.deepEqual(unregisteredTestScripts(['scripts/test-x.ts'], scriptsOf('bun test scripts')), []);
  assert.deepEqual(
    unregisteredTestScripts(['scripts/test-x.ts'], scriptsOf('bun run scripts/test-a.ts')),
    ['scripts/test-x.ts'],
  );
});

test('only the paths the project registers by hand are candidates', () => {
  assert.deepEqual(DEFAULT_TEST_SCRIPTS, ['scripts/test-*']);
  assert.deepEqual(unregisteredTestScripts(['scripts/lib.test.mjs'], scriptsOf('node --test')), []);
  assert.deepEqual(unregisteredTestScripts(['app/scripts/test-x.ts'], scriptsOf('node --test')), []);
  assert.deepEqual(
    unregisteredTestScripts(['tests/judgement_test.py'], scriptsOf('pytest tests/a_test.py'), ['tests/*_test.py']),
    ['tests/judgement_test.py'],
  );
});

test('a manifest that cannot be read accuses nobody', () => {
  const produced = ['scripts/test-judgement.ts'];
  assert.deepEqual(unregisteredTestScripts(produced, null), []);
  assert.deepEqual(unregisteredTestScripts(produced, '{ not json'), []);
  assert.deepEqual(unregisteredTestScripts(produced, JSON.stringify({ name: 'app' })), []);
  assert.deepEqual(unregisteredTestScripts([], scriptsOf('bun run scripts/test-a.ts')), []);
});

test('an unrun test script is a human action item in the same words as a revert', () => {
  assert.deepEqual(unrunTestActionItems([]), []);
  const [item] = unrunTestActionItems(['scripts/test-judgement.ts']);
  assert.match(item, /scripts\/test-judgement\.ts/);
  assert.match(item, /never ran/);
  assert.match(item, /test/);
});

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

const laneWith = (edit, baseFiles = {}) => {
  const repo = mkdtempSync(join(tmpdir(), 'afk-protected-'));
  assert.equal(git(repo, 'init', '-b', 'main').status, 0);
  git(repo, 'config', 'user.email', 'runner@example.test');
  git(repo, 'config', 'user.name', 'Runner Test');
  writeFileSync(join(repo, '.gitignore'), '.afk/\n');
  writeFileSync(join(repo, 'package.json'), manifest());
  for (const [file, text] of Object.entries(baseFiles)) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  }
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'base');
  const baseSha = git(repo, 'rev-parse', 'HEAD').stdout.trim();
  const lane = createTaskWorktree({ root: repo, id: '204', baseSha });

  const bin = mkdtempSync(join(tmpdir(), 'afk-fake-bin-'));
  const fake = join(bin, 'claude');
  writeFileSync(fake, `#!/usr/bin/env node
const fs = require('node:fs');
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  fs.mkdirSync('scripts', { recursive: true });
  fs.writeFileSync('scripts/test-judgement.ts', '// 29 assertions\\n');
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  ${edit}
  fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2));
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'done' }) + '\\n');
});
`);
  chmodSync(fake, 0o755);
  return { repo, lane, baseSha, bin };
};

const buildIn = async ({ repo, lane, baseSha, bin }) => {
  const said = [];
  const previousPath = process.env.PATH;
  process.env.PATH = `${bin}:${previousPath}`;
  try {
    return {
      said,
      built: await runBuilder({
        root: repo,
        config: {
          maxParallel: 1,
          defaultChecks: [],
          agent: { command: 'claude', model: 'claude-opus-5', bypassPermissions: true, timeoutMs: 10_000, runtime: 'direct' },
        },
        task: {
          id: '204',
          title: 'Wire the judgement suite in',
          dependsOn: [],
          allowedPaths: ['**'],
          checks: [],
          body: '# 204\n\nAdd scripts/test-judgement.ts and append it to the `test` script.\n',
        },
        worktree: lane.worktree,
        branch: lane.branch,
        baseSha,
        attempt: 1,
        say: (line) => said.push(line),
      }),
    };
  } finally {
    process.env.PATH = previousPath;
  }
};

test('a scripts-only package.json edit survives the lane and reaches the commit', async () => {
  const fixture = laneWith("pkg.scripts.test += ' && bun run scripts/test-judgement.ts';");
  const { built, said } = await buildIn(fixture);
  assert.equal(built.outcome, 'ready_to_integrate');
  assert.deepEqual(built.verification.revertedProtected, []);
  assert.deepEqual(built.verification.keptProtectedEdits, ['package.json']);
  assert.match(
    git(fixture.repo, 'show', `${built.commitSha}:package.json`).stdout,
    /test-judgement\.ts/,
  );
  assert.ok(built.verification.producedFiles.includes('package.json'));
  assert.equal(built.verification.needsHumanAction, undefined);
  assert.equal(said.length, 0);
});

test('a dependency edit is still reverted, and says so on three surfaces', async () => {
  const fixture = laneWith("pkg.dependencies.sneaky = '^9.9.9';");
  const { built, said } = await buildIn(fixture);
  assert.deepEqual(built.verification.revertedProtected, ['package.json']);
  assert.equal(
    JSON.parse(git(fixture.repo, 'show', `${built.commitSha}:package.json`).stdout).dependencies.sneaky,
    undefined,
  );
  assert.equal(built.verification.needsHumanAction.length, 2);
  assert.match(built.verification.needsHumanAction[0], /reverted it/);
  assert.equal(said.filter((line) => /NEEDS A HUMAN/.test(line)).length, 1);
  const committed = git(fixture.repo, 'show', `${built.commitSha}:.afk-runs/204/ACTION-REQUIRED.md`);
  assert.equal(committed.status, 0);
  assert.match(committed.stdout, /did not cover the items below/);
  assert.match(committed.stdout, /reverted it/);
});

test('a test file nobody wired in is named, on the same three surfaces', async () => {
  const fixture = laneWith('');
  const { built, said } = await buildIn(fixture);
  assert.equal(built.outcome, 'ready_to_integrate');
  assert.deepEqual(built.verification.revertedProtected, []);
  assert.deepEqual(built.verification.unrunTestScripts, ['scripts/test-judgement.ts']);
  assert.equal(built.verification.needsHumanAction.length, 1);
  assert.equal(said.filter((line) => /NEEDS A HUMAN/.test(line)).length, 1);
  const committed = git(fixture.repo, 'show', `${built.commitSha}:.afk-runs/204/ACTION-REQUIRED.md`);
  assert.equal(committed.status, 0);
  assert.match(committed.stdout, /test-judgement\.ts/);
});

test('only a reverted check INPUT invalidates the lane, not every protected path', () => {
  assert.deepEqual(checksInvalidatedBy(['package.json']), ['package.json']);
  assert.deepEqual(checksInvalidatedBy(['pnpm-lock.yaml', 'yarn.lock']), ['pnpm-lock.yaml', 'yarn.lock']);
  assert.deepEqual(
    checksInvalidatedBy(['.claude/settings.json', 'planning/tasks/204.md', 'AGENTS.md', 'docs/progress.md', '.afk-setup/config.yaml']),
    [],
  );
  assert.deepEqual(checksInvalidatedBy(['.claude/settings.json', 'package.json']), ['package.json']);
  assert.deepEqual(checksInvalidatedBy(), []);
});

test('a reverted manifest blocks the lane instead of reporting a green it did not cover', async () => {
  const fixture = laneWith("pkg.dependencies.sneaky = '^9.9.9';");
  const { built } = await buildIn(fixture);
  assert.equal(built.outcome, 'blocked');
  assert.deepEqual(built.verification.checksInvalidated, ['package.json']);
  assert.ok(built.commitSha);
  assert.deepEqual(readLaneVerification(fixture.repo, '204', fixture.lane.branch).checksInvalidated, ['package.json']);
});

test('a finished lane is recovered from its git note, and nothing of the runner\'s is in its tree (#106)', async () => {
  const fixture = laneWith("pkg.scripts.test += ' && bun run scripts/test-judgement.ts';");
  const { built } = await buildIn(fixture);
  assert.equal(built.outcome, 'ready_to_integrate');

  const tree = git(fixture.repo, 'ls-tree', '-r', '--name-only', built.commitSha).stdout.split('\n');
  assert.deepEqual(tree.filter((path) => path.startsWith('.afk-runs/')), []);

  const recovered = readLaneVerification(fixture.repo, '204', fixture.lane.branch);
  assert.equal(recovered.agentExitCode, 0);
  assert.equal(laneVerified(recovered), true);

  git(fixture.repo, 'update-ref', '-d', 'refs/notes/afk-verification/204');
  assert.equal(readLaneVerification(fixture.repo, '204', fixture.lane.branch), null);
  assert.equal(laneVerified(null), false);
});

test('a lane whose only reverted path is noise still integrates', async () => {
  const fixture = laneWith("fs.mkdirSync('.claude', { recursive: true }); fs.writeFileSync('.claude/settings.json', '{}');");
  const { built, said } = await buildIn(fixture);
  assert.equal(built.outcome, 'ready_to_integrate');
  assert.deepEqual(built.verification.revertedProtected, ['.claude/settings.json']);
  assert.equal(built.verification.checksInvalidated, undefined);
  assert.equal(said.filter((line) => /NEEDS A HUMAN/.test(line)).length, 1);
});

test('the orchestrator hands `say` to every builder it spawns', () => {
  const auto = readFileSync(new URL('./auto.mjs', import.meta.url), 'utf8');
  const call = auto.slice(auto.indexOf('const promise = builder({'));
  assert.match(call.slice(0, call.indexOf('}).then(')), /^\s*say,$/m);
});

test('the pane scrollback becomes agent-output.log when the stream is empty', () => {
  assert.equal(agentOutputText('', 'Error: connection reset\n$ '), 'Error: connection reset\n$ ');
  const stream = JSON.stringify({ type: 'result', subtype: 'success', result: 'built it' });
  assert.equal(agentOutputText(stream, 'scrollback'), 'built it');
  assert.equal(agentOutputText('', null), '');
});

test('herdr pane output is read as text, whatever the CLI answers with', () => {
  assert.equal(paneText('  agent crashed  '), '  agent crashed  ');
  assert.equal(paneText({ result: { text: 'from json' } }), 'from json');
  assert.equal(paneText(null), '');
  assert.equal(paneText({ result: {} }), '');
});

const lanes = (files) => laneUntracked('/repo', {
  list: () => [{ branch: 'refs/heads/afk/task-33', worktree: '/wt/33' }],
  untracked: () => files,
});

test('untracked files in a retained lane are reported by path and block the prune', () => {
  const found = lanes(['docs/acceptance/device-checklist.md', 'runs/33/report.md']);
  assert.deepEqual(found, [{
    taskId: '33',
    branch: 'afk/task-33',
    worktree: '/wt/33',
    files: ['docs/acceptance/device-checklist.md', 'runs/33/report.md'],
  }]);
  const [blocker] = finishBlockers({ state: { tasks: { 33: { lifecycle: 'failed' } } }, lanes: found });
  assert.match(blocker, /\/wt\/33\/docs\/acceptance\/device-checklist\.md/);
  assert.match(blocker, /afk\/task-33/);
  assert.match(blocker, /--discard-untracked/);
});

test('a clean lane blocks nothing, and the operator can still discard', () => {
  assert.deepEqual(lanes([]), []);
  assert.deepEqual(finishBlockers({ state: { tasks: { 33: { lifecycle: 'failed' } } } }), []);
  assert.deepEqual(finishBlockers({ state: { tasks: {} }, lanes: [] }), []);
});

test('`afk status` names the prunable artifacts while there is still time to save them', () => {
  const repo = mkdtempSync(join(tmpdir(), 'afk-status-'));
  assert.equal(git(repo, 'init', '-b', 'main').status, 0);
  git(repo, 'config', 'user.email', 'runner@example.test');
  git(repo, 'config', 'user.name', 'Runner Test');
  writeFileSync(join(repo, '.gitignore'), '.afk/\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'base');
  const baseSha = git(repo, 'rev-parse', 'HEAD').stdout.trim();
  const lane = createTaskWorktree({ root: repo, id: '33', baseSha });
  mkdirSync(join(lane.worktree, 'docs', 'acceptance'), { recursive: true });
  writeFileSync(join(lane.worktree, 'docs', 'acceptance', 'device-checklist.md'), '# 138 lines\n');
  mkdirSync(join(repo, '.afk'), { recursive: true });
  writeFileSync(
    join(repo, '.afk', 'state.json'),
    JSON.stringify({ dag: { tasks: [] }, tasks: { 33: { lifecycle: 'failed' } } }),
  );

  const status = spawnSync(process.execPath, [new URL('./status.mjs', import.meta.url).pathname], {
    cwd: repo,
    encoding: 'utf8',
  });
  assert.equal(status.status, 0, `${status.stdout}\n${status.stderr}`);
  assert.match(status.stdout, /lane 33 holds 1 untracked file\(s\)/);
  assert.match(status.stdout, new RegExp(`${lane.worktree}/docs/acceptance/device-checklist\\.md`));
  rmSync(repo, { recursive: true, force: true });
});

test('an untracked artifact outranks nothing — the other blockers still come first', () => {
  const blockers = finishBlockers({
    state: { tasks: { 33: { lifecycle: 'running' } } },
    lockPid: 4242,
    alive: () => true,
    lanes: lanes(['docs/acceptance/device-checklist.md']),
  });
  assert.match(blockers[0], /still running \(pid 4242\)/);
  assert.match(blockers[1], /have not finished/);
  assert.match(blockers.at(-1), /untracked/);
});

test('every protected dependency manifest also invalidates a green when reverted', () => {
  for (const file of MANIFEST_FILES) {
    assert.ok(PROTECTED_FILES.has(file), `${file} is a manifest but is not protected`);
    assert.deepEqual(checksInvalidatedBy([file]), [file],
      `${file} is reverted but its revert leaves the lane's green standing`);
  }
});

test('bun.lock is protected and invalidates, like every other lockfile', () => {
  assert.equal(isProtectedPath('bun.lock'), true);
  assert.deepEqual(checksInvalidatedBy(['bun.lock']), ['bun.lock']);
});

test('bookkeeping is protected WITHOUT invalidating — the sets are not the same list', () => {
  assert.equal(isProtectedPath('AGENTS.md'), true);
  assert.deepEqual(checksInvalidatedBy(['AGENTS.md', '.claude/settings.json']), []);
});

test('AGENTS.md and .afk-setup/ are protected at any depth, and lookalikes are not', () => {
  for (const file of [
    'AGENTS.md', 'game-blocks/AGENTS.md', 'apps/notes/AGENTS.md',
    '.afk-setup/config.yaml', 'word-grid/.afk-setup/config.yaml', 'apps/notes/.afk-setup/prompts/implementer.md',
  ]) assert.equal(isProtectedPath(file), true, `${file} must be protected`);
  for (const file of [
    'docs/AGENTS.md.example', 'docs/MY-AGENTS.md', 'AGENTS.md/notes.txt',
    'docs/my.afk-setup/config.yaml', 'docs/.afk-setup-notes/a.md', 'apps/notes/README.md',
  ]) assert.equal(isProtectedPath(file), false, `${file} must stay editable`);
});

test('a lane cannot rewrite, add or delete an app\'s own rules, and its other work is kept', async () => {
  const fixture = laneWith(`
    fs.writeFileSync('game-blocks/AGENTS.md', 'rewritten by the builder');
    fs.rmSync('word-grid/.afk-setup/config.yaml');
    fs.mkdirSync('game-new');
    fs.writeFileSync('game-new/AGENTS.md', 'invented by the builder');
    fs.mkdirSync('docs');
    fs.writeFileSync('docs/AGENTS.md.example', 'an example');`, {
    'game-blocks/AGENTS.md': 'the app rules',
    'word-grid/.afk-setup/config.yaml': 'version: 2',
  });
  const { built } = await buildIn(fixture);
  assert.equal(built.outcome, 'ready_to_integrate');
  assert.deepEqual([...built.verification.revertedProtected].sort(),
    ['game-blocks/AGENTS.md', 'game-new/AGENTS.md', 'word-grid/.afk-setup/config.yaml']);
  const committed = git(fixture.lane.worktree, 'diff', '--name-only', fixture.baseSha, 'HEAD').stdout.trim().split('\n');
  assert.deepEqual(committed.filter((file) => !file.startsWith('.afk-runs/')).sort(),
    ['docs/AGENTS.md.example', 'scripts/test-judgement.ts']);
});

test('a file the bootstrap hook dirtied is not attributed to the builder, and is not reverted', async () => {
  const fixture = laneWith("pkg.scripts.lint = 'eslint .';");
  writeFileSync(join(fixture.lane.worktree, 'bun.lock'), '# rewritten by bun install\n');
  const { built } = await buildIn(fixture);
  assert.deepEqual(built.verification.revertedProtected, [],
    'the hook\'s own write must not be reverted out from under the install');
  assert.deepEqual(built.verification.checksInvalidated ?? [], [],
    'and it must not invalidate a green the builder honestly earned');
});

test('the builder\'s OWN edit to the same class of file is still caught', async () => {
  const fixture = laneWith("pkg.dependencies.sneaky = '^9.9.9';");
  const { built } = await buildIn(fixture);
  assert.deepEqual(built.verification.revertedProtected, ['package.json']);
});
