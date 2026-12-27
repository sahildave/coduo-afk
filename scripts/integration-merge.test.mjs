import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { restPull, writeConfig } from "./test-helpers.mjs";
import { fakeClaudeOnPath } from "./test-fake-claude.mjs";
import { buildAgentCommand } from "./lib.mjs";
import { ROLES, roleAgent, roleFor } from "./roles.mjs";
import { postMergeChecks, runIntegration } from "./integrate.mjs";
import { gitMetadataDirs } from "./worktree.mjs";
import { ensureDraftPr, renderPrBody } from "./pr.mjs";

const fakeClaude = fakeClaudeOnPath();
process.env.PATH = fakeClaude.PATH;

const CONFIG = { maxParallel: 1, defaultChecks: ["true"] };

const repoWithFirstLane = () => {
  const root = mkdtempSync(join(tmpdir(), "afk-first-merge-"));
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(root, ".gitignore"), ".afk/\n");
  writeConfig(root, CONFIG);
  git("add", ".");
  git("commit", "-m", "base");
  const base = git("rev-parse", "HEAD").stdout.trim();

  git("checkout", "-b", "task/300");
  writeFileSync(join(root, "roulette.js"), "export const spin = () => 4;\n");
  git("add", ".");
  git("commit", "-m", "task 300: daily challenge roulette");
  git("checkout", "main");
  return { root, git, base };
};

const TASK = {
  id: "300",
  title: "Daily challenge roulette",
  body: "spin the wheel",
  checks: ["true"],
};

test("the first merge onto an untouched epic branch is a real merge, not integration_failed", async () => {
  const { root, git, base } = repoWithFirstLane();
  try {
    assert.equal(
      git("merge-base", "--is-ancestor", "main", "task/300").status,
      0,
      "fixture precondition: main is an ancestor of the lane, so git can only fast-forward",
    );

    const result = await runIntegration({
      root,
      config: CONFIG,
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });

    assert.equal(
      result.outcome,
      "passed",
      `first merge must integrate (${result.failureReason})`,
    );
    assert.equal(result.verification.failureReason, null);
    assert.equal(result.verification.fastForward, true, "and it says so on the record");

    const parents = git("rev-list", "--parents", "-n", "1", "HEAD")
      .stdout.trim().split(/\s+/);
    assert.equal(parents.length, 3, `expected a two-parent merge, got ${parents.join(" ")}`);
    assert.equal(parents[1], base, "first parent is where the epic branch was");
    assert.equal(
      git("merge-base", "--is-ancestor", "task/300", "HEAD").status,
      0,
      "and the lane's tip is in the history",
    );
    assert.equal(
      readFileSync(join(root, "roulette.js"), "utf8"),
      "export const spin = () => 4;\n",
      "the lane's code is actually on the branch",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("files with non-ASCII names from before the merge neither fail the integration nor go in its rollback", async () => {
  const { root, git, base } = repoWithFirstLane();
  const names = ["café.txt", "日本語 notes.md", "🎉.txt"];
  const integrate = (attempt, checks) => runIntegration({
    root, config: CONFIG, task: { ...TASK, checks }, branch: "task/300",
    baseSha: base, attempt, taskVerification: {},
  });
  try {
    git("config", "core.quotePath", "true");
    for (const name of names) writeFileSync(join(root, name), "the user's own\n");

    const failed = await integrate(1, ["printf x > 'écrit.txt'"]);
    assert.equal(failed.failureReason, "checks left the tree dirty: écrit.txt");
    assert.deepEqual(failed.removed, ["écrit.txt"], "the rollback removes only what this integration wrote");
    assert.equal(existsSync(join(root, "écrit.txt")), false);

    const result = await integrate(2, ["true"]);
    assert.equal(result.outcome, "passed", result.failureReason);
    assert.deepEqual(result.verification.dirtyBeforeChecks, []);
    assert.deepEqual([...result.verification.preexistingUntracked].sort(), [...names].sort());
    for (const name of names) assert.equal(readFileSync(join(root, name), "utf8"), "the user's own\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a fast-forward merge spends no agent session, so there is nothing to retry", async () => {
  const { root, base } = repoWithFirstLane();
  try {
    const result = await runIntegration({
      root,
      config: CONFIG,
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });
    assert.equal(result.outcome, "passed");

    const runDir = join(root, ".afk", "runs", "300", "integration-1");
    assert.equal(existsSync(join(runDir, "prompt.md")), false, "no merger prompt");
    assert.equal(existsSync(join(runDir, "stream.jsonl")), false, "no merger session");
    assert.match(
      readFileSync(join(runDir, "agent-output.log"), "utf8"),
      /fast-forward onto .*--no-ff/s,
      "the log says who made the commit and why",
    );
    assert.equal(JSON.parse(readFileSync(join(runDir, "verification.json"), "utf8")).passed, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a lane whose base has advanced still goes to the merger, untouched", async () => {
  const { root, git, base } = repoWithFirstLane();
  try {
    writeFileSync(join(root, "unrelated.txt"), "another lane landed first\n");
    git("add", ".");
    git("commit", "-m", "another lane");
    assert.notEqual(
      git("merge-base", "--is-ancestor", "main", "task/300").status,
      0,
      "fixture precondition: main has moved, so this is not a fast-forward",
    );

    const result = await runIntegration({
      root,
      config: { ...CONFIG, agent: { timeoutMs: 5_000 } },
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });
    assert.equal(result.verification.fastForward, false);
    assert.equal(
      existsSync(join(root, ".afk", "runs", "300", "integration-1", "prompt.md")),
      true,
      "the merger was prompted, as it always was for a real merge",
    );
    assert.equal(fakeClaude.callsFrom(basename(root)), 1, "and the merger was the fake claude");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const EPIC = { id: "4", title: "Daily challenge roulette" };
const DAG = {
  epic: EPIC,
  branch: "feat/4-daily-challenge-roulette",
  tasks: [
    { id: "27", title: "Wheel", dependsOn: [] },
    { id: "28", title: "Prizes", dependsOn: ["27"] },
  ],
};
const STATE = { tasks: { 27: { lifecycle: "passed" }, 28: { lifecycle: "passed" } } };
const AT = "2026-08-20T02:00:00.000Z";

const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
const fail = (stderr) => ({ status: 1, stdout: "", stderr });

const fakeExec = (answers = []) => {
  const calls = [];
  const exec = (command) => {
    calls.push(command);
    for (const [pattern, result] of answers) {
      if (pattern.test(command)) return typeof result === "function" ? result(command) : result;
    }
    return ok();
  };
  exec.calls = calls;
  exec.at = (pattern) => calls.findIndex((command) => pattern.test(command));
  return exec;
};

const LIST_PRS = /gh api 'repos\/owner\/voice-studio\/pulls\?/;
const CREATE_PR = /gh api -X POST 'repos\/owner\/voice-studio\/pulls' /;
const EDIT_PR = /gh api -X PATCH 'repos\/owner\/voice-studio\/pulls\/43' /;
const AHEAD = [/git rev-list --count/, ok("6\n")];

const ensure = (answers, overrides = {}) => {
  const exec = fakeExec(answers);
  const outcome = ensureDraftPr({
    root: "/tmp/nowhere",
    repo: "owner/voice-studio",
    branch: DAG.branch,
    baseBranch: "main",
    epic: EPIC,
    dag: DAG,
    state: STATE,
    verifierReport: null,
    renderedAt: AT,
    exec,
    ...overrides,
  });
  return { outcome, exec };
};

test("refreshing an existing PR pushes the branch first, in the same step", () => {
  const { outcome, exec } = ensure([
    AHEAD,
    [LIST_PRS, ok(JSON.stringify([restPull({ number: 43 })]))],
  ]);
  assert.equal(outcome.action, "updated");
  assert.equal(outcome.number, 43);
  const pushed = exec.at(/git push -u origin/);
  const edited = exec.at(EDIT_PR);
  assert.ok(pushed !== -1, "the refresh pushed");
  assert.ok(pushed < edited, `push (${pushed}) must precede the render (${edited})`);
  assert.ok(
    outcome.notes.some((note) => /pushed `feat\/4-daily-challenge-roulette` to origin/.test(note)),
    `the push is reported, not silent: ${JSON.stringify(outcome.notes)}`,
  );
});

test("opening a PR pushes the branch first, in the same step", () => {
  const { outcome, exec } = ensure([
    AHEAD,
    [LIST_PRS, ok("[]")],
    [CREATE_PR, ok(JSON.stringify(restPull({ number: 43 })))],
  ]);
  assert.equal(outcome.action, "created");
  assert.ok(exec.at(/git push -u origin/) < exec.at(CREATE_PR));
});

test("a failed push renders no body at all, rather than one the remote cannot back", () => {
  for (const [answers, where] of [
    [[LIST_PRS, ok(JSON.stringify([restPull({ number: 43 })]))], EDIT_PR],
    [[LIST_PRS, ok("[]")], CREATE_PR],
  ]) {
    const { outcome, exec } = ensure([
      AHEAD,
      [/git push/, fail("! [rejected] non-fast-forward")],
      answers,
    ]);
    assert.equal(outcome.action, "failed");
    assert.equal(exec.at(where), -1, `${where} must not run after a failed push`);
    assert.match(outcome.warnings[0], /could not push/);
    assert.match(
      outcome.warnings[0],
      /body was NOT rendered/,
      "and says why, so the operator knows the PR is not merely stale",
    );
  }
});

test("a branch with nothing to push is still not a failure", () => {
  const { outcome, exec } = ensure([
    [/git rev-list --count/, ok("0\n")],
    [LIST_PRS, ok("[]")],
  ]);
  assert.equal(outcome.action, "skipped");
  assert.deepEqual(outcome.warnings, []);
  assert.equal(exec.at(/git push/), -1, "nothing to send");
  assert.match(outcome.notes[0], /no commits on .* yet/);
});

test("an epic parked on a human gate says so, and names who it is waiting for", () => {
  const text = renderPrBody({
    epic: EPIC,
    branch: DAG.branch,
    baseBranch: "main",
    dag: { ...DAG, tasks: [...DAG.tasks, { id: "32", title: "Device acceptance", dependsOn: ["28"] }] },
    state: {
      tasks: { ...STATE.tasks, 32: { lifecycle: "awaiting_acceptance" } },
      epicClose: { lifecycle: "awaiting_acceptance", reason: "32 awaits a human" },
    },
    renderedAt: AT,
  });
  assert.match(text, /\*\*Epic status:\*\* `awaiting_acceptance`/);
  assert.match(text, /task 32 needs a human/);
  assert.match(text, /--accept=32/);
  assert.match(text, /\| 32 \| Device acceptance \| awaiting_acceptance \| 28 \|/);
  assert.match(text, /\*\*3 tasks\*\* — 1 awaiting_acceptance, 2 passed\./);
});

test("a run still going, and a closed one, each say which they are", () => {
  const at = (state) =>
    /\*\*Epic status:\*\*.*/.exec(
      renderPrBody({ epic: EPIC, branch: DAG.branch, dag: DAG, state, renderedAt: AT }),
    )[0];
  assert.match(at(STATE), /`open` — the run is still going/);
  assert.match(
    at({ ...STATE, epicClose: { lifecycle: "closed", outcome: "completed" } }),
    /closed `completed`/,
  );
});

const FAKE_CODEX_MERGER = `#!/usr/bin/env node
const fs = require('node:fs');
const cp = require('node:child_process');
const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
const addDirs = argv.flatMap((a, i) => (a === '--add-dir' ? [argv[i + 1]] : []));
const dir = flag('--cd');
fs.writeFileSync(process.env.AFK_FAKE_ARGV, JSON.stringify(argv));
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  if (!dir) { process.stderr.write('a Codex invocation named no --cd\\n'); process.exit(2); }
  const gitDir = cp.spawnSync('git', ['rev-parse', '--absolute-git-dir'],
    { cwd: dir, encoding: 'utf8' }).stdout.trim();
  if (!addDirs.includes(gitDir)) {
    process.stderr.write("fatal: Unable to create '" + gitDir + "/index.lock': Operation not permitted\\n");
    process.exit(1);
  }
  const branch = (input.match(/Task branch: ([^\\n]+)/) || [])[1];
  const merged = cp.spawnSync('git', ['merge', '--no-ff', '--no-edit', branch],
    { cwd: dir, encoding: 'utf8' });
  if (merged.status !== 0) { process.stderr.write(merged.stderr); process.exit(merged.status || 1); }
  const emit = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
  emit({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'merged' } });
  emit({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });
});
`;

const codexMergeFixture = () => {
  const { root, git, base } = repoWithFirstLane();
  writeFileSync(join(root, "unrelated.txt"), "another lane landed first\n");
  git("add", ".");
  git("commit", "-m", "another lane");

  const bin = mkdtempSync(join(tmpdir(), "afk-codex-merge-bin-"));
  writeFileSync(join(bin, "codex"), FAKE_CODEX_MERGER);
  chmodSync(join(bin, "codex"), 0o755);
  const argvPath = join(bin, "argv.json");
  const saved = {
    PATH: process.env.PATH,
    AFK_BACKEND: process.env.AFK_BACKEND,
    AFK_FAKE_ARGV: process.env.AFK_FAKE_ARGV,
  };
  process.env.PATH = `${bin}:${saved.PATH}`;
  process.env.AFK_BACKEND = "codex";
  process.env.AFK_FAKE_ARGV = argvPath;
  return {
    root,
    git,
    base,
    argv: () => JSON.parse(readFileSync(argvPath, "utf8")),
    restore: () => {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      for (const dir of [root, bin]) rmSync(dir, { recursive: true, force: true });
    },
  };
};

test("a Codex integrator merges and runs the post-merge checks, given the Git metadata directory", async () => {
  const { root, git, base, argv, restore } = codexMergeFixture();
  try {
    const gitDir = spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: root, encoding: "utf8" })
      .stdout.trim();
    const result = await runIntegration({
      root,
      config: { ...CONFIG, agent: { timeoutMs: 20_000, runtime: "direct" } },
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });
    assert.equal(result.outcome, "passed", `merge must not die on a lock file (${result.failureReason})`);
    assert.equal(result.verification.fastForward, false, "fixture precondition: a real merge, so an agent ran");
    assert.equal(
      git("rev-list", "--parents", "-n", "1", "HEAD").stdout.trim().split(/\s+/).length,
      3,
      "a two-parent merge commit",
    );
    assert.deepEqual(result.verification.checks.map((c) => c.code), [0], "post-merge checks ran on the merged tree");

    const args = argv();
    assert.deepEqual(args.filter((a) => a === "--add-dir").length, 1);
    assert.equal(args[args.indexOf("--add-dir") + 1], gitDir);
    assert.deepEqual(result.verification.gitMetadataDirs, [gitDir]);
    assert.equal(args[args.indexOf("--cd") + 1], root);
    assert.equal(args[args.indexOf("--sandbox") + 1], "workspace-write");
    assert.equal(args[args.indexOf("--model") + 1], "gpt-5.6-sol");
    assert.equal(args[args.indexOf("-c") + 1], "model_reasoning_effort=medium");

    assert.deepEqual(result.verification.agent,
      { backend: "codex", model: "gpt-5.6-sol", reasoningEffort: "medium" });
  } finally {
    restore();
  }
});

test("a merger that fast-forwards gets its merge redone with --no-ff and reaches its checks (#145)", async () => {
  const { root, git, base, restore } = codexMergeFixture();
  try {
    const bin = dirname(process.env.AFK_FAKE_ARGV);
    writeFileSync(join(bin, "codex"), FAKE_CODEX_MERGER
      .replace("['merge', '--no-ff', '--no-edit', branch]", "['reset', '--hard', branch]"));
    chmodSync(join(bin, "codex"), 0o755);
    const before = git("rev-parse", "HEAD").stdout.trim();

    const result = await runIntegration({
      root,
      config: { ...CONFIG, agent: { timeoutMs: 20_000, runtime: "direct" } },
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });
    assert.equal(result.verification.fastForward, false, "fixture precondition: an agent ran");
    assert.equal(result.outcome, "passed", `${result.failureReason}`);
    assert.equal(result.verification.redoneNoFf?.exitCode, 0, "the record says the runner redid it");
    assert.deepEqual(result.verification.checks.map((c) => c.code), [0], "and the checks ran");
    const parents = git("rev-list", "--parents", "-n", "1", "HEAD").stdout.trim().split(/\s+/);
    assert.equal(parents.length, 3, "a two-parent merge commit");
    assert.equal(parents[1], before, "whose first parent is where main was");
    assert.equal(existsSync(join(root, "unrelated.txt")), true, "the other lane's work survived");
  } finally {
    restore();
  }
});

test("a merger whose merge has the task tip as first parent is rolled back", async () => {
  const { root, git, base, restore } = codexMergeFixture();
  try {
    const bin = dirname(process.env.AFK_FAKE_ARGV);
    writeFileSync(join(bin, "codex"), FAKE_CODEX_MERGER.replace(
      "if (merged.status !== 0) { process.stderr.write(merged.stderr); process.exit(merged.status || 1); }",
      "if (merged.status !== 0) { process.stderr.write(merged.stderr); process.exit(merged.status || 1); }\n"
      + "  const swapped = cp.spawnSync('git', ['commit-tree', 'HEAD^{tree}', '-p', 'HEAD^2', '-p', 'HEAD^1', '-m', 'swapped'], { cwd: dir, encoding: 'utf8' }).stdout.trim();\n"
      + "  cp.spawnSync('git', ['reset', '--hard', swapped], { cwd: dir });",
    ));
    chmodSync(join(bin, "codex"), 0o755);
    const before = git("rev-parse", "HEAD").stdout.trim();

    const result = await runIntegration({
      root,
      config: { ...CONFIG, agent: { timeoutMs: 20_000, runtime: "direct" } },
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });
    assert.equal(result.verification.fastForward, false, "fixture precondition: an agent ran");
    assert.equal(result.outcome, "integration_failed");
    assert.match(result.failureReason, /first parent/);
    assert.equal(git("rev-parse", "HEAD").stdout.trim(), before, "main is back where it was");
  } finally {
    restore();
  }
});

test("a merger that linearised a conflicting merge is rolled back, and the reason says what it did (#145)", async () => {
  const { root, git, base, restore } = codexMergeFixture();
  try {
    writeFileSync(join(root, "roulette.js"), "export const spin = () => 7;\n");
    git("add", ".");
    git("commit", "-m", "main spins differently");
    const before = git("rev-parse", "HEAD").stdout.trim();
    const bin = dirname(process.env.AFK_FAKE_ARGV);
    writeFileSync(join(bin, "codex"), FAKE_CODEX_MERGER
      .replace("['merge', '--no-ff', '--no-edit', branch]", "['reset', '--hard', branch]"));
    chmodSync(join(bin, "codex"), 0o755);

    const result = await runIntegration({
      root,
      config: { ...CONFIG, agent: { timeoutMs: 20_000, runtime: "direct" } },
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });
    assert.equal(result.outcome, "integration_failed");
    assert.notEqual(result.verification.redoneNoFf?.exitCode, 0, "fixture precondition: the redo conflicted");
    assert.doesNotMatch(result.failureReason, /fast-forward/);
    assert.match(result.failureReason, /one-parent commit instead of a merge .*--no-ff redo exited/);
    assert.equal(git("rev-parse", "HEAD").stdout.trim(), before, "main is back where it was");
  } finally {
    restore();
  }
});

test("a linked worktree grants the common git dir too, not just the per-worktree gitdir", () => {
  const { root } = repoWithFirstLane();
  const linked = mkdtempSync(join(tmpdir(), "afk-linked-wt-"));
  rmSync(linked, { recursive: true, force: true });
  try {
    spawnSync("git", ["worktree", "add", "--detach", linked], { cwd: root, encoding: "utf8" });
    const perWorktree = resolve(linked, spawnSync("git", ["rev-parse", "--absolute-git-dir"],
      { cwd: linked, encoding: "utf8" }).stdout.trim());
    const common = resolve(linked, spawnSync("git", ["rev-parse", "--git-common-dir"],
      { cwd: linked, encoding: "utf8" }).stdout.trim());
    assert.notEqual(perWorktree, common,
      "fixture precondition: a linked worktree separates the per-worktree gitdir from the common dir");

    const dirs = gitMetadataDirs(linked);
    assert.ok(dirs.includes(perWorktree), "the per-worktree gitdir (index.lock) is granted");
    assert.ok(dirs.includes(common), "the common dir (objects, refs) is granted — the fix");
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", linked], { cwd: root, encoding: "utf8" });
    rmSync(linked, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("the Claude integrator is unchanged, and its evidence names claude", async () => {
  const { root, git, base, argv, restore } = codexMergeFixture();
  try {
    process.env.AFK_BACKEND = "claude";
    const bin = dirname(process.env.AFK_FAKE_ARGV);
    writeFileSync(join(bin, "claude"), FAKE_CODEX_MERGER
      .replace("const dir = flag('--cd');", "const dir = flag('--cd') || process.cwd();")
      .replace("if (!addDirs.includes(gitDir)) {", "if (false) {"));
    chmodSync(join(bin, "claude"), 0o755);

    const result = await runIntegration({
      root,
      config: { ...CONFIG, agent: { command: "claude", model: "claude-opus-5", reasoningEffort: "low", timeoutMs: 20_000, runtime: "direct" } },
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });
    assert.equal(result.outcome, "passed", `${result.failureReason}`);
    assert.equal(
      git("rev-list", "--parents", "-n", "1", "HEAD").stdout.trim().split(/\s+/).length,
      3,
    );
    const args = argv();
    for (const flag of ["--add-dir", "--cd", "--sandbox", "--ask-for-approval"])
      assert.equal(args.includes(flag), false, `a Claude merger carried ${flag}`);
    assert.deepEqual(result.verification.agent,
      { backend: "claude", model: "claude-opus-5", reasoningEffort: "low" });
  } finally {
    restore();
  }
});

test("a Claude integrator that merged on another model records the switch", async () => {
  const { root, base, restore } = codexMergeFixture();
  try {
    process.env.AFK_BACKEND = "claude";
    const bin = dirname(process.env.AFK_FAKE_ARGV);
    writeFileSync(join(bin, "claude"), FAKE_CODEX_MERGER
      .replace("const dir = flag('--cd');", "const dir = flag('--cd') || process.cwd();")
      .replace("if (!addDirs.includes(gitDir)) {", "if (false) {")
      .replace(
        "emit({ type: 'item.completed'",
        "emit({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' });\n"
          + "  emit({ type: 'assistant', message: { model: 'claude-opus-4-6', content: [{ type: 'text', text: 'merged' }] }, parent_tool_use_id: null });\n"
          + "  emit({ type: 'item.completed'",
      ));
    chmodSync(join(bin, "claude"), 0o755);

    const result = await runIntegration({
      root,
      config: { ...CONFIG, agent: { command: "claude", model: "claude-opus-5-5", timeoutMs: 20_000, runtime: "direct" } },
      task: TASK,
      branch: "task/300",
      baseSha: base,
      attempt: 1,
      taskVerification: {},
    });
    assert.equal(result.outcome, "passed", `${result.failureReason}`);
    assert.equal(result.verification.fastForward, false, "fixture precondition: an agent ran");
    assert.deepEqual(result.verification.modelCheck, {
      started: "claude-opus-5-5",
      observed: { "claude-opus-4-6": 1 },
      status: "switched",
    });
  } finally {
    restore();
  }
});

test("role records never carry writable directories beyond their own", async () => {
  const paths = { nodeBin: "/runtime/bin", promptPath: "p.md", streamPath: "s.jsonl", cwd: "/wt/43" };
  for (const name of Object.keys(ROLES)) {
    const command = buildAgentCommand(roleAgent(roleFor(name), {}, "codex"), paths);
    assert.doesNotMatch(command, /--add-dir/, `${name} was granted an extra writable directory`);
    const writer = ["implementer", "integrator", "fixer", "reflector"].includes(name);
    assert.match(command, new RegExp(`--sandbox '${writer ? "workspace-write" : "read-only"}'`), name);
  }
});

test("`integrationChecks` replaces the baseline chain at integration, and is not added to it", () => {
  const task = { checks: ["tsc", "eslint"] };
  const config = { defaultChecks: ["tsc", "eslint"], baselineChecks: ["pnpm run check", "pnpm run test:e2e"] };
  assert.deepEqual(postMergeChecks(task, config), ["tsc", "eslint", "pnpm run check", "pnpm run test:e2e"]);
  assert.deepEqual(
    postMergeChecks(task, { ...config, integrationChecks: ["vitest run --changed HEAD^1", "tsc"] }),
    ["tsc", "eslint", "vitest run --changed HEAD^1"],
  );
  assert.deepEqual(postMergeChecks(task, { ...config, integrationChecks: [] }), ["tsc", "eslint"]);
});
