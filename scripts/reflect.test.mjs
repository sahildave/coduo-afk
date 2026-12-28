import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  reflectionEvidence, reflectionOutcome, reflectionPath, reflectionWorkspace,
  projectName, renderEvidence, renderReflectionOutcome, runReflector, stageEvidence,
} from './reflect.mjs';

const withRoots = (t) => {
  const base = mkdtempSync(join(tmpdir(), 'afk-reflect-'));
  const before = process.env.AFK_REFLECTIONS_ROOT;
  process.env.AFK_REFLECTIONS_ROOT = join(base, 'reflection');
  t.after(() => {
    if (before === undefined) delete process.env.AFK_REFLECTIONS_ROOT;
    else process.env.AFK_REFLECTIONS_ROOT = before;
    rmSync(base, { recursive: true, force: true });
  });
  return base;
};

test('the path is <reflections>/<project>/epic-<id>.md, one container', (t) => {
  const base = withRoots(t);
  assert.equal(
    reflectionPath('/anywhere', '42', 'voice-studio'),
    join(base, 'reflection', 'voice-studio', 'epic-42.md'),
  );
});

test('only evidence that exists is offered, under the name it is copied to', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  mkdirSync(join(root, '.afk', 'verifier', '42'), { recursive: true });
  writeFileSync(join(root, '.afk', 'state.json'), '{}');
  writeFileSync(join(root, '.afk', 'verifier', '42', 'report.json'), '{}');

  const evidence = reflectionEvidence(root, '42');
  assert.deepEqual(evidence.map((e) => e.name), ['state.json', 'review.json']);
  assert.ok(!renderEvidence(evidence).includes('run.log'));
  assert.ok(!renderEvidence(evidence).includes(root));
});

test('evidence is COPIED in, because reads are capped to the cwd too', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  mkdirSync(join(root, '.afk'), { recursive: true });
  writeFileSync(join(root, '.afk', 'state.json'), '{"epic":"42"}');

  const workspace = reflectionWorkspace(root, '42');
  const staged = stageEvidence(reflectionEvidence(root, '42'), workspace);
  assert.deepEqual(staged.map((e) => e.name), ['state.json']);
  assert.equal(readFileSync(join(workspace, 'state.json'), 'utf8'), '{"epic":"42"}');
});

test('a huge log is staged as its tail, and the file says so', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  mkdirSync(join(root, '.afk'), { recursive: true });
  writeFileSync(
    join(root, '.afk', 'agent-auto.log'),
    Array.from({ length: 9000 }, (_, i) => `line ${i}`).join('\n'),
  );

  const workspace = reflectionWorkspace(root, '42');
  stageEvidence(reflectionEvidence(root, '42'), workspace);
  const staged = readFileSync(join(workspace, 'run.log'), 'utf8');
  assert.match(staged, /truncated — the last 4000 of 9000 lines/);
  assert.ok(staged.includes('line 8999'));
  assert.ok(!staged.includes('line 100\n'));
});

test('the lanes\' verification reports are evidence, their transcripts are not', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  mkdirSync(join(root, '.afk', 'runs', '47', 'builder-1'), { recursive: true });
  mkdirSync(join(root, '.afk', 'runs', '47', 'integration-1'), { recursive: true });
  mkdirSync(join(root, '.afk', 'runs', '48'), { recursive: true });
  writeFileSync(join(root, '.afk', 'runs', '47', 'builder-1', 'verification.json'), '{"tokens":0}');
  writeFileSync(join(root, '.afk', 'runs', '47', 'builder-1', 'stream.jsonl'), 'x'.repeat(1024));
  writeFileSync(join(root, '.afk', 'runs', '47', 'integration-1', 'verification.json'), '{"ok":true}');
  writeFileSync(join(root, '.afk', 'runs', '48', 'integration-verification.json'), '{"ok":false}');

  const evidence = reflectionEvidence(root, '42');
  assert.deepEqual(evidence.map((e) => e.name), [
    'runs/47/builder-1/verification.json',
    'runs/47/integration-1/verification.json',
    'runs/48/integration-verification.json',
  ]);
  assert.ok(!renderEvidence(evidence).includes('stream.jsonl'));
  assert.ok(!renderEvidence(evidence).includes('TRUNCATED'));

  const workspace = reflectionWorkspace(root, '42');
  stageEvidence(evidence, workspace);
  assert.equal(
    readFileSync(join(workspace, 'runs', '47', 'builder-1', 'verification.json'), 'utf8'),
    '{"tokens":0}',
  );
});

test('past the cap, the reflector is told what it is NOT seeing', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  for (let lane = 0; lane < 30; lane += 1) {
    const dir = join(root, '.afk', 'runs', `1${String(lane).padStart(2, '0')}`, 'builder-1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'verification.json'), '{}');
  }
  const evidence = reflectionEvidence(root, '42');
  assert.ok(evidence.length < 30, 'the lane files are capped');
  const rendered = renderEvidence(evidence);
  assert.match(rendered, /TRUNCATED/);
  assert.match(rendered, new RegExp(`${evidence.length} of 30`));
  assert.match(rendered, /of 30 lanes/);
});

test('the cap drops passing lanes, not the end of the run, and a skipped check is not a failure', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  for (let lane = 0; lane < 30; lane += 1) {
    const id = `1${String(lane).padStart(2, '0')}`;
    const dir = join(root, '.afk', 'runs', id, 'builder-1');
    mkdirSync(dir, { recursive: true });
    const failed = lane >= 28;
    writeFileSync(join(dir, 'verification.json'), JSON.stringify({
      tokens: { output: 12 }, checks: [{ command: 'npm test', code: failed ? 1 : 0 }, { command: 'swift build', code: null, skipped: true }],
    }));
  }
  const names = reflectionEvidence(root, '42').map((e) => e.name);
  assert.equal(names.length, 24, 'still capped');
  assert.ok(names.includes('runs/128/builder-1/verification.json'), 'the failing late lane is kept');
  assert.ok(names.includes('runs/129/builder-1/verification.json'), 'and so is the other');
  assert.match(renderEvidence(reflectionEvidence(root, '42')), /failing lanes first/);
});

test('a staged JSON report is still parseable JSON', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  const dir = join(root, '.afk', 'runs', '47', 'builder-1');
  mkdirSync(dir, { recursive: true });
  const report = { taskId: '47', producedFiles: Array.from({ length: 9000 }, (_, i) => `src/f${i}.ts`) };
  writeFileSync(join(dir, 'verification.json'), JSON.stringify(report, null, 2));

  const workspace = reflectionWorkspace(root, '42');
  stageEvidence(reflectionEvidence(root, '42'), workspace);
  const staged = readFileSync(join(workspace, 'runs', '47', 'builder-1', 'verification.json'), 'utf8');
  assert.deepEqual(JSON.parse(staged), report);
});

test('no evidence at all is said out loud, not rendered as an empty list', (t) => {
  withRoots(t);
  assert.match(renderEvidence([]), /none — this run left no readable artifacts/);
});

test('an empty or missing file is not a reflection, whatever the agent exited', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  const workspace = reflectionWorkspace(root, '42');
  mkdirSync(workspace, { recursive: true });

  const missing = reflectionOutcome({ root, epicId: '42', status: 0 });
  assert.equal(missing.ok, false);
  assert.match(missing.problem, /wrote no file/);
  assert.match(reflectionOutcome({ root, epicId: '42', timedOut: true }).problem, /timed out/);
  assert.match(reflectionOutcome({ root, epicId: '42', status: 3 }).problem, /exited 3/);

  writeFileSync(join(workspace, 'epic-42.md'), '   \n');
  assert.equal(reflectionOutcome({ root, epicId: '42', status: 0 }).ok, false,
    'whitespace is not a reflection');

  writeFileSync(join(workspace, 'epic-42.md'), '# Reflection\n\nIt ran.\n');
  const written = reflectionOutcome({ root, epicId: '42', status: 0 });
  assert.equal(written.ok, true);
  assert.match(renderReflectionOutcome(written), /^REFLECT: wrote /);
});

test('untracked runner-change proposals are counted and named in the outcome line', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  const workspace = reflectionWorkspace(root, '42');
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, 'epic-42.md'), [
    '# Reflection — epic #42',
    '',
    '## What I would change in the runner',
    '',
    '- tracked: #87 — the deadline is named at dispatch.',
    '- untracked — baseline reports every red gate: today it stops at the first.',
    '- untracked — reopen re-integrates serially: merger states cluster otherwise.',
    '',
  ].join('\n'));
  const written = reflectionOutcome({ root, epicId: '42', status: 0 });
  assert.equal(written.ok, true);
  assert.equal(written.untrackedProposals, 2, 'tracked bullets do not count');
  assert.match(renderReflectionOutcome(written), /2 runner-change proposals? .*untracked/);

  writeFileSync(join(workspace, 'epic-42.md'), '# Reflection\n\nIt ran.\n');
  const clean = reflectionOutcome({ root, epicId: '42', status: 0 });
  assert.equal(clean.untrackedProposals, 0);
  assert.doesNotMatch(renderReflectionOutcome(clean), /untracked/,
    'a reflection with no proposals gets no nag');
});

test('a non-zero exit that still wrote the file counts as written', (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  const workspace = reflectionWorkspace(root, '42');
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, 'epic-42.md'), '# Reflection\n');
  assert.equal(reflectionOutcome({ root, epicId: '42', status: 1 }).ok, true);
});

test('a checkout with no GitHub remote gets no reflection and no folder', async (t) => {
  const base = withRoots(t);
  const root = join(base, 'no-remote');
  mkdirSync(root, { recursive: true });
  execFileSync('git', ['init', '-q', root]);

  assert.equal(projectName(root), null);
  const result = await runReflector({
    root,
    config: { agent: { command: 'claude', model: 'x', timeoutMs: 1000 } },
    dag: { epic: { id: '42' }, tasks: [] },
    runAgent: () => { throw new Error('the agent must never be reached'); },
  });
  assert.equal(result.ok, false);
  assert.match(result.problem, /no GitHub remote/);
  assert.equal(existsSync(join(base, 'reflection')), false);
});

test('a reflection is reused only for the commit it was written about', async (t) => {
  const base = withRoots(t);
  const root = join(base, 'project');
  mkdirSync(root, { recursive: true });
  execFileSync('git', ['init', '-q', root]);
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t.t', '-c', 'user.name=t', ...a], { cwd: root });
  execFileSync('sh', ['-c', `echo one > ${join(root, 'a.txt')}`]);
  git('add', '-A'); git('commit', '-qm', 'one');
  const bin = join(base, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho o/thing\n', { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => { process.env.PATH = path; });

  const dag = { epic: { id: '42' }, tasks: [] };
  const config = { agent: { command: 'claude', model: 'x', timeoutMs: 1000 } };
  const first = await runReflector({
    root, config, dag,
    runAgent: async ({ cwd }) => {
      writeFileSync(join(cwd, 'epic-42.md'), '# Reflection\n\nthe first run\n');
      return { status: 0 };
    },
  });
  assert.equal(first.ok, true);
  assert.ok(!first.reused);

  const again = await runReflector({
    root, config, dag,
    runAgent: () => { throw new Error('must not re-run on an unchanged branch'); },
  });
  assert.equal(again.reused, true);

  execFileSync('sh', ['-c', `echo two > ${join(root, 'b.txt')}`]);
  git('add', '-A'); git('commit', '-qm', 'two');
  const fresh = await runReflector({
    root, config, dag,
    runAgent: async ({ cwd }) => {
      writeFileSync(join(cwd, 'epic-42.md'), '# Reflection\n\nthe run that worked\n');
      return { status: 0 };
    },
  });
  assert.ok(!fresh.reused, 'a moved branch is a different run and deserves its own reading');
  assert.match(readFileSync(fresh.path, 'utf8'), /the run that worked/);
});
