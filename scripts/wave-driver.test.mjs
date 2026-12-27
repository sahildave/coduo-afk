import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ATTEMPT_BUDGET,
  dirtyBlockers,
  doneFileMoves,
  WAVE_CAP,
  deadTasks,
  emptyWaveLog,
  fastForwardDecision,
  followUpFiles,
  haltDecision,
  isDead,
  planReviewDecision,
  recordWave,
  renderDigest,
  resumePlan,
  taskLedger,
  unreachableTasks,
  verifierStatus,
  waveBranchDecision,
  waveFrontier,
  waveHasMergedWork,
  waveId,
} from "./wave-driver.mjs";
import { removeWaveRefs } from "./teardown.mjs";
import { parseStatusPaths } from "./lib.mjs";
import { builderRunDir } from "./worker.mjs";
import { cliWaveRun, collectBrokerDenials, collectFailureEvidence, readWaveLog, waveLogPath, waveTaskResults } from "./wave.mjs";
import { writeConfig } from "./test-helpers.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const afk = join(repoRoot, "afk.mjs");
const afkCodex = join(repoRoot, "afk-codex.mjs");
const fixture = fileURLToPath(new URL("./fixtures/wave/accepted", import.meta.url));

const chainDag = {
  epic: { id: "wave", title: "t" },
  branch: "wave",
  tasks: [
    { id: "a", dependsOn: [] },
    { id: "b", dependsOn: ["a"] },
    { id: "c", dependsOn: ["b"] },
    { id: "d", dependsOn: [] },
  ],
};

const logOf = (...waves) => ({ version: 1, base: "main", waves });

test("attempts accumulate across waves and the last outcome wins", () => {
  const ledger = taskLedger(
    logOf(
      { id: "wave-01", outcome: "failed", tasks: { a: { outcome: "failed", attempts: 2 } } },
      { id: "wave-02", outcome: "merged", tasks: { a: { outcome: "passed", attempts: 1 }, d: { outcome: "passed", attempts: 1 } } },
    ),
  );
  assert.deepEqual(ledger.a, { outcome: "passed", attempts: 3 });
  assert.deepEqual(ledger.d, { outcome: "passed", attempts: 1 });
  assert.deepEqual(taskLedger(emptyWaveLog("main")), {});
});

test("a failed task with attempts left is re-runnable; one at the budget is dead", () => {
  const ledger = taskLedger(
    logOf({ id: "wave-01", outcome: "failed", tasks: {
      a: { outcome: "failed", attempts: 1 },
      b: { outcome: "failed", attempts: ATTEMPT_BUDGET },
      c: { outcome: "passed", attempts: ATTEMPT_BUDGET },
    } }),
  );
  assert.equal(isDead(ledger, "a"), false);
  assert.equal(isDead(ledger, "b"), true);
  assert.equal(isDead(ledger, "c"), false, "a passed task is never dead, whatever it spent");
  assert.equal(isDead(ledger, "never-run"), false);
  assert.deepEqual([...deadTasks(chainDag, ledger)], ["b"]);
});

test("dead tasks orphan their dependents transitively, and are not themselves orphans", () => {
  const orphaned = unreachableTasks(chainDag, new Set(["a"]));
  assert.deepEqual([...orphaned].sort(), ["b", "c"], "c is behind b is behind dead a");
  assert.ok(!orphaned.has("a"), "a is dead, which is a different fact with a different cause");
  assert.ok(!orphaned.has("d"), "d depends on nothing dead");
});

test("the frontier is deps-passed only, skips passed and dead, and caps in DAG order", () => {
  assert.deepEqual(waveFrontier({ dag: chainDag, ledger: {} }), ["a", "d"]);
  const afterFirst = taskLedger(logOf({ id: "wave-01", tasks: { a: { outcome: "passed", attempts: 1 }, d: { outcome: "passed", attempts: 1 } } }));
  assert.deepEqual(waveFrontier({ dag: chainDag, ledger: afterFirst }), ["b"]);
  const withDead = taskLedger(logOf({ id: "wave-01", tasks: { a: { outcome: "failed", attempts: ATTEMPT_BUDGET } } }));
  assert.deepEqual(waveFrontier({ dag: chainDag, ledger: withDead }), ["d"], "b is behind dead a; a has no attempts left");
  assert.deepEqual(waveFrontier({ dag: chainDag, ledger: {}, cap: 1 }), ["a"]);
  assert.equal(WAVE_CAP, 12);
});

test("a wave never contains an edge, so its tasks are independent by construction", () => {
  const wave = waveFrontier({ dag: chainDag, ledger: {} });
  for (const id of wave) {
    const task = chainDag.tasks.find((candidate) => candidate.id === id);
    assert.equal(task.dependsOn.some((edge) => wave.includes(edge)), false, `${id} depends on a sibling in its own wave`);
  }
});

test("the halt rule fires when dead tasks orphan more than a quarter of what is left", () => {
  const ledger = taskLedger(
    logOf({ id: "wave-01", tasks: {
      a: { outcome: "failed", attempts: ATTEMPT_BUDGET },
      d: { outcome: "passed", attempts: 1 },
    } }),
  );
  const decision = haltDecision({ dag: chainDag, ledger });
  assert.equal(decision.halt, true, JSON.stringify(decision));
  assert.deepEqual(decision.orphaned.sort(), ["b", "c"]);
  assert.equal(decision.remaining, 3);
  assert.match(decision.reason, /unreachable behind dead task\(s\) a/);
});

test("a dead leaf orphans nobody, and the night carries on", () => {
  const ledger = taskLedger(
    logOf({ id: "wave-01", tasks: {
      a: { outcome: "passed", attempts: 1 },
      d: { outcome: "failed", attempts: ATTEMPT_BUDGET },
    } }),
  );
  const decision = haltDecision({ dag: chainDag, ledger });
  assert.equal(decision.halt, false, JSON.stringify(decision));
  assert.deepEqual(decision.orphaned, []);
  assert.deepEqual(waveFrontier({ dag: chainDag, ledger }), ["b"], "the rest of the graph is still runnable");
});

test("the halt threshold is `more than` a quarter, not `at least`", () => {
  const dag = {
    tasks: [
      { id: "dead", dependsOn: [] },
      ...Array.from({ length: 3 }, (unused, n) => ({ id: `orphan-${n}`, dependsOn: ["dead"] })),
      ...Array.from({ length: 12 }, (unused, n) => ({ id: `fine-${n}`, dependsOn: [] })),
    ],
  };
  const ledger = { dead: { outcome: "failed", attempts: ATTEMPT_BUDGET } };
  const at = haltDecision({ dag, ledger });
  assert.equal(at.remaining, 16);
  assert.equal(at.share, 0.1875);
  assert.equal(at.halt, false);
  const over = haltDecision({ dag, ledger, ratio: 0.1 });
  assert.equal(over.halt, true);
});

test("an empty remaining graph never halts", () => {
  const ledger = Object.fromEntries(chainDag.tasks.map((task) => [task.id, { outcome: "passed", attempts: 1 }]));
  assert.equal(haltDecision({ dag: chainDag, ledger }).halt, false);
});

const ledgerFor = (entries) => Object.fromEntries(
  Object.entries(entries).map(([id, outcome]) => [
    id,
    typeof outcome === "string" ? { outcome, attempts: outcome === "passed" ? 1 : ATTEMPT_BUDGET } : outcome,
  ]),
);

test("the fast-forward is refused when the base is not an ancestor of the wave branch", () => {
  const decision = fastForwardDecision({
    waveTasks: ["a", "d"],
    ledger: ledgerFor({ a: "passed", d: "passed" }),
    isAncestor: false,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.verdict, "halted", "a moved base is a human's problem, not a resumable wave");
  assert.match(decision.reason, /not an ancestor/);
  assert.match(decision.reason, /never --force/);
});

test("the fast-forward is allowed only when the wave finished AND the base is an ancestor", () => {
  const allowed = fastForwardDecision({
    waveTasks: ["a", "d"],
    ledger: ledgerFor({ a: "passed", d: "passed" }),
    isAncestor: true,
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.verdict, "merged");

  const unfinished = fastForwardDecision({
    waveTasks: ["a", "d"],
    ledger: ledgerFor({ a: "passed", d: { outcome: "failed", attempts: 1 } }),
    isAncestor: true,
  });
  assert.equal(unfinished.allowed, false);
  assert.equal(unfinished.verdict, "failed");
  assert.match(unfinished.reason, /d did not reach a terminal outcome/);

  const withDead = fastForwardDecision({
    waveTasks: ["a", "d"],
    ledger: ledgerFor({ a: "passed", d: "failed" }),
    isAncestor: true,
  });
  assert.equal(withDead.allowed, true);
  assert.equal(withDead.verdict, "merged");

  const allDead = fastForwardDecision({
    waveTasks: ["a", "d"],
    ledger: ledgerFor({ a: "failed", d: "failed" }),
    isAncestor: true,
  });
  assert.equal(allDead.allowed, false);
  assert.equal(allDead.verdict, "failed");
});

test("a terminal no-op does not hold a wave off the base", () => {
  const decision = fastForwardDecision({
    waveTasks: ["a", "d"],
    ledger: ledgerFor({ a: "passed", d: { outcome: "no-op", attempts: 1 } }),
    isAncestor: true,
  });
  assert.equal(decision.allowed, true);
  assert.equal(decision.verdict, "merged");
});

test("a blocked task without a no-op verdict still holds the wave", () => {
  const decision = fastForwardDecision({
    waveTasks: ["a", "d"],
    ledger: ledgerFor({
      a: "passed",
      d: { outcome: "blocked", attempts: ATTEMPT_BUDGET },
    }),
    isAncestor: true,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.verdict, "failed");
  assert.match(decision.reason, /d did not reach a terminal outcome/);
});

test("a verifier objection never touches the fast-forward decision", () => {
  assert.equal(verifierStatus(null), "unavailable");
  assert.equal(verifierStatus({ recommendation: "inconclusive", blocking: [], notes: [] }), "unavailable");
  assert.equal(verifierStatus({ recommendation: "unverified", judgement: "must-fix", blocking: ["1 must-fix item"], notes: ["1 gate(s) could not run"] }), "unverified");
  assert.equal(verifierStatus({ recommendation: "accept", blocking: [], notes: [] }), "clean");
  assert.equal(verifierStatus({ recommendation: "accept", blocking: ["1 must-fix item"], notes: [] }), "disputed");
  assert.equal(verifierStatus({ recommendation: "accept", blocking: [], notes: ["2 criteria not met"] }), "disputed");
  assert.equal(fastForwardDecision.length, 1, "one destructured argument bag");
  assert.doesNotMatch(fastForwardDecision.toString(), /verifier/i);
});

test("resume skips merged waves and replays the first that is not", () => {
  const plan = resumePlan(
    logOf(
      { id: "wave-01", outcome: "merged", baseSha: "aaa" },
      { id: "wave-02", outcome: "failed", baseSha: "bbb" },
      { id: "wave-03", outcome: "merged", baseSha: "ccc" },
    ),
  );
  assert.deepEqual(plan.mergedWaves.map((wave) => wave.id), ["wave-01"]);
  assert.equal(plan.replay.id, "wave-02");
  assert.equal(plan.replay.baseSha, "bbb", "§3: anything not merged re-runs from its recorded baseSha");
  assert.equal(plan.nextIndex, 2, "the replayed wave keeps its own number");

  const clean = resumePlan(logOf({ id: "wave-01", outcome: "merged" }, { id: "wave-02", outcome: "merged" }));
  assert.equal(clean.replay, null);
  assert.equal(clean.nextIndex, 3);
  assert.equal(resumePlan(emptyWaveLog("main")).nextIndex, 1);
  assert.equal(waveId(1), "wave-01");
  assert.equal(waveId(12), "wave-12");
});

test("recording a replayed wave replaces its entry rather than double-counting it", () => {
  const first = recordWave(emptyWaveLog("main"), { id: "wave-01", outcome: "failed", tasks: { a: { outcome: "failed", attempts: 3 } } });
  const second = recordWave(first, { id: "wave-01", outcome: "merged", tasks: { a: { outcome: "passed", attempts: 1 } } });
  assert.equal(second.waves.length, 1);
  assert.deepEqual(taskLedger(second).a, { outcome: "passed", attempts: 1 });
  const next = recordWave(second, { id: "wave-02", outcome: "merged", tasks: {} });
  assert.deepEqual(next.waves.map((wave) => wave.id), ["wave-01", "wave-02"]);
});

test("the dirty-tree guard names tracked changes only, and exempts the driver's own records", () => {
  const paths = parseStatusPaths([
    " M src/app.ts",
    "M  src/other.ts",
    "?? scratch.md",
    " M tasks/.wave-log.json",
    " M docs/afk-runs/wave-01.md",
  ].join("\0"), { includeUntracked: false });
  assert.deepEqual(
    dirtyBlockers(paths, ["tasks/.wave-log.json", "docs/afk-runs/"]),
    ["src/app.ts", "src/other.ts"],
  );
  assert.deepEqual(parseStatusPaths("?? scratch.md", { includeUntracked: false }), []);
  assert.deepEqual(parseStatusPaths("", { includeUntracked: false }), []);
  assert.deepEqual(dirtyBlockers([], []), []);
  assert.deepEqual(
    parseStatusPaths("R  tasks/tasks-todo/new.md\0tasks/tasks-todo/old.md\0", { includeUntracked: false }),
    ["tasks/tasks-todo/new.md"],
  );
});

test("follow-up task files written during a wave are named, not scheduled", () => {
  assert.deepEqual(
    followUpFiles(["task-01.md", "task-02.md"], ["task-02.md", "task-01.md", "task-99-followup.md"]),
    ["task-99-followup.md"],
  );
  assert.deepEqual(followUpFiles(["task-01.md"], ["task-01.md"]), []);
});

test("the digest carries the dead task's reason, the undo command and the disputed criteria", () => {
  const digest = renderDigest({
    id: "wave-02",
    base: "main",
    baseSha: "deadbee",
    headSha: null,
    tasks: [
      { id: "a", outcome: "passed", attempts: 1, dead: false },
      { id: "d", outcome: "failed", attempts: 3, dead: true },
    ],
    failures: [{ id: "d", attempt: 3, command: "swift test", output: "error: no such module 'Foo'" }],
    verifier: { status: "disputed", disputed: ["criterion 2 is not met"] },
    followUps: ["task-99-followup.md"],
    fastForward: { allowed: false, verdict: "failed", reason: "d did not reach a terminal outcome" },
    halt: { halt: true, reason: "3 of 4 remaining are unreachable", orphaned: ["b", "c"] },
    archive: "/repo/.afk/archive/wave-02",
  });
  assert.match(digest, /swift test/);
  assert.match(digest, /no such module 'Foo'/);
  assert.match(digest, /\(dead: no attempts left\)/);
  assert.match(digest, /git update-ref refs\/heads\/main deadbee/);
  assert.match(digest, /criterion 2 is not met/);
  assert.match(digest, /advisory/);
  assert.match(digest, /task-99-followup\.md/);
  assert.match(digest, /## Halted/);
  assert.match(digest, /not moved onto the base/);
  assert.doesNotMatch(digest, /--force/);
});

test("a clean digest says so rather than leaving the section blank", () => {
  const digest = renderDigest({
    id: "wave-01",
    base: "main",
    baseSha: "aaa",
    headSha: "bbb",
    tasks: [{ id: "a", outcome: "passed", attempts: 1, dead: false }],
    fastForward: { allowed: true, verdict: "merged", reason: "1 of 1 task(s) passed" },
  });
  assert.match(digest, /Nothing failed\./);
  assert.match(digest, /nothing disputed/);
  assert.match(digest, /base moved to `bbb`/);
  assert.match(digest, /outcome: \*\*merged\*\*/);
});

const runAfk = (...argv) =>
  spawnSync(process.execPath, [afk, ...argv], { cwd: repoRoot, encoding: "utf8" });

test("`afk wave run` refuses without --base rather than defaulting to main", () => {
  const result = runAfk("wave", "run", "scripts/fixtures/wave/accepted");
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /needs --base=<branch>/);
  assert.doesNotMatch(result.stdout, /not built yet/, "the driver exists; the placeholder refusal must be gone");
});

test("`afk wave run` refuses a directory that does not load, before touching git", () => {
  const result = runAfk("wave", "run", "scripts/fixtures/wave/duplicate_id", "--base=main");
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /duplicate_id/);
});

test("`afk wave --help` documents run, --base and --cap", () => {
  const result = runAfk("wave", "--help");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /wave run <dir>/);
  assert.match(result.stdout, /--base=<branch>/);
  assert.match(result.stdout, /--cap=<n>/);
});

const FAKE_WAVE_AGENT = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const cli = path.basename(process.argv[1]);
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  const role = input.startsWith('You are the plan-reviewer')
    ? 'plan-review'
    : input === 'Reply with the single word: OK\\n'
      ? 'preflight'
      : input.startsWith('You are the builder')
        ? 'builder'
        : 'other';
  fs.appendFileSync(process.env.AFK_WAVE_AGENT_LOG, cli + ':' + role + '\\n');
  const fence = String.fromCharCode(96, 96, 96);
  const report = fence + 'json\\n' + JSON.stringify({ findings: [] }) + '\\n' + fence;
  const text = role === 'plan-review' ? report : role === 'preflight' ? 'OK' : 'done';
  if (cli === 'codex') {
    process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text } }) + '\\n');
    process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }) + '\\n');
  } else {
    process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } } }) + '\\n');
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: text }) + '\\n');
  }
});
`;

const backendWaveFixture = () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-wave-backend-"));
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  const tasks = join(repo, "tasks", "tasks-todo");
  const log = join(dir, "agents.log");
  mkdirSync(tasks, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "codex"), FAKE_WAVE_AGENT, { mode: 0o755 });
  writeFileSync(join(bin, "claude"), FAKE_WAVE_AGENT, { mode: 0o755 });
  writeFileSync(join(repo, "tasks", "GOAL.md"), "# Backend proof\n\nRun one task.\n");
  writeFileSync(join(tasks, "task-68.md"), [
    "---",
    'id: "task-68"',
    "blocked_by: []",
    "owns:",
    "  - backend-proof.txt",
    "status: ready-for-agent",
    "---",
    "",
    "# Prove the backend",
    "",
    "## Acceptance criteria",
    "",
    "Create backend-proof.txt.",
    "",
  ].join("\n"));
  writeConfig(repo, {
    maxParallel: 1,
    defaultChecks: ["test -f backend-proof.txt"],
    baselineChecks: [],
    agent: { command: "claude", runtime: "direct", timeoutMs: 10_000 },
  });
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  return { dir, repo, bin, log };
};

const runBackendWave = (entry) => {
  const fx = backendWaveFixture();
  const result = spawnSync(process.execPath, [entry, "wave", "run", "tasks", "--base=main", "--cap=1"], {
    cwd: fx.repo,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      PATH: `${fx.bin}:${process.env.PATH}`,
      AFK_WAVE_AGENT_LOG: fx.log,
      AFK_WORKTREE_ROOT: join(fx.dir, "worktrees"),
      AFK_EPIC_ROOT: join(fx.dir, "epics"),
      TYPESAFE_API_KEY: "",
    },
  });
  const agents = existsSync(fx.log) ? readFileSync(fx.log, "utf8").trim().split("\n") : [];
  rmSync(fx.dir, { recursive: true, force: true });
  return { result, agents };
};

test("`afk-codex wave run` keeps Codex for nested auto preflight and builders", () => {
  const { result, agents } = runBackendWave(afkCodex);
  assert.ok(agents.includes("codex:plan-review"), `${result.stdout}\n${result.stderr}`);
  assert.ok(agents.includes("codex:preflight"), `nested auto selected the wrong backend: ${agents.join(", ")}\n${result.stdout}\n${result.stderr}`);
  assert.ok(agents.includes("codex:builder"), `Codex never reached a builder: ${agents.join(", ")}\n${result.stdout}\n${result.stderr}`);
  assert.equal(agents.some((entry) => entry.startsWith("claude:")), false, agents.join(", "));
});

test("`afk wave run` keeps Claude for nested auto preflight and builders", () => {
  const { result, agents } = runBackendWave(afk);
  assert.ok(agents.includes("claude:plan-review"), `${result.stdout}\n${result.stderr}`);
  assert.ok(agents.includes("claude:preflight"), `nested auto selected the wrong backend: ${agents.join(", ")}\n${result.stdout}\n${result.stderr}`);
  assert.ok(agents.includes("claude:builder"), `Claude never reached a builder: ${agents.join(", ")}\n${result.stdout}\n${result.stderr}`);
  assert.equal(agents.some((entry) => entry.startsWith("codex:")), false, agents.join(", "));
});

const git = (cwd, args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};

const isAncestor = (repo, ancestor, descendant) =>
  spawnSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], { cwd: repo }).status === 0;

const makeRepo = () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-wave-driver-"));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "t@t"]);
  git(repo, ["config", "user.name", "t"]);
  mkdirSync(join(repo, ".afk-setup"), { recursive: true });
  writeFileSync(join(repo, ".afk-setup", "config.yaml"), "defaultChecks:\n  - swift test\nmaxParallel: 3\n");
  cpSync(fixture, join(repo, "tasks"), { recursive: true });
  writeFileSync(join(repo, "README.md"), "scaffold\n");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "init"]);
  return { dir, repo };
};

const fakeRun = ({ passed = null, attempts = 1, work = true } = {}) => ({ runRoot, taskIds }) => {
  const won = passed ?? taskIds;
  if (work) {
    for (const id of won) {
      writeFileSync(join(runRoot, `${id}.txt`), "work\n");
      git(runRoot, ["add", "-A"]);
      git(runRoot, ["commit", "-qm", `${id} done`]);
    }
  }
  mkdirSync(join(runRoot, ".afk"), { recursive: true });
  writeFileSync(
    join(runRoot, ".afk", "state.json"),
    JSON.stringify({
      tasks: Object.fromEntries(taskIds.map((id) => [id, {
        lifecycle: won.includes(id) ? "passed" : "failed",
        builderAttempt: won.includes(id) ? 1 : attempts,
      }])),
    }),
  );
  return { status: 0 };
};

const driverIo = (dir, run, planReview) => ({
  runWave: run,
  planReview: planReview ?? (() => ({ ok: true, status: "clean", message: "no contradiction between the DAG and the issues" })),
  makeWorktree: ({ root, branch, epicId }) => {
    const worktree = join(dir, "worktrees", epicId);
    git(root, ["worktree", "add", "-q", worktree, branch]);
    return { worktree, reused: false };
  },
  removeWorktree: ({ root, worktree }) => { git(root, ["worktree", "remove", "--force", worktree]); },
});

test("a plan-review verdict blocks a wave on exactly the epic path's rule", () => {
  assert.equal(planReviewDecision({ ok: true, status: "clean", message: "fine" }).allowed, true);
  assert.equal(
    planReviewDecision({ ok: true, status: "clean", warnings: [{}], message: "fine" }).allowed,
    true,
    "a warning is a decision the human already made by starting the run; it does not block",
  );
  for (const status of ["contradiction", "auth_failure", "unusable"]) {
    const decision = planReviewDecision({ ok: false, status, message: `refused: ${status}` });
    assert.equal(decision.allowed, false, `${status} must block`);
    assert.equal(decision.status, status);
    assert.match(decision.reason, new RegExp(status));
  }
  const missing = planReviewDecision(null);
  assert.equal(missing.allowed, false);
  assert.equal(missing.status, "unavailable");
  assert.match(missing.reason, /did not run/);
});

test("a plan review that refuses a multi-wave graph cuts no branch and creates no worktree", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const seen = [];
  let ran = 0;
  let worktrees = 0;
  const io = driverIo(dir, (...args) => { ran += 1; return fakeRun()(...args); }, (args) => {
    seen.push(args);
    return {
      ok: false,
      status: "contradiction",
      message: "1 contradiction between the DAG and the issues",
      contradictions: [{ kind: "unsatisfied_criterion", tasks: [], message: "nothing builds the picker" }],
    };
  });
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: { ...io, makeWorktree: (args) => { worktrees += 1; return io.makeWorktree(args); } },
    say: (line) => said.push(line),
  });

  assert.equal(status, 1);
  assert.equal(seen.length, 1, "the refusing review must be the run's one review, not wave 1's");
  assert.deepEqual(
    seen[0].dag.tasks.map((task) => task.id).sort(),
    ["task-01-model", "task-02-picker", "task-03-docs"],
    "the reviewer refused while holding only part of the graph — the wave-01 false refusal",
  );
  assert.match(said.join("\n"), /plan review refused tasks \(contradiction\)/);
  assert.match(said.join("\n"), /no branch, worktree or lane was created/);
  assert.equal(ran, 0, "no lane may run after a refusal");
  assert.equal(worktrees, 0, "no worktree may be created after a refusal");
  assert.equal(git(repo, ["branch", "--list", "wave-*"]), "", "a refused wave left a branch behind");
  assert.equal(
    spawnSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" }).stdout.match(/^worktree /gm).length,
    1,
    "a refused wave left a worktree behind",
  );
  assert.equal(existsSync(waveLogPath(join(repo, "tasks"))), false);
  assert.equal(existsSync(join(repo, "docs", "afk-runs")), false);
  assert.equal(git(repo, ["status", "--porcelain"]), "");
  rmSync(dir, { recursive: true, force: true });
});

test("the reviewer is given GOAL.md and EVERY task in the directory, once, with real edges", async () => {
  const { dir, repo } = makeRepo();
  const goal = readFileSync(join(repo, "tasks", "GOAL.md"), "utf8");
  const seen = [];
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun(), (args) => {
      assert.equal(
        git(repo, ["branch", "--list", "wave-*"]),
        "",
        "a wave branch already existed when the reviewer ran",
      );
      seen.push(args);
      return { ok: true, status: "clean", message: "no contradiction between the DAG and the issues" };
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  assert.equal(seen.length, 1, "the review runs once per run, not once per wave");
  assert.equal(seen[0].dag.epic.body, goal);
  assert.equal(seen[0].dag.epic.title, "Repo picker");
  assert.deepEqual(
    seen[0].dag.tasks.map((task) => task.id).sort(),
    ["task-01-model", "task-02-picker", "task-03-docs"],
    "every task in the directory is in front of the reviewer, including the later waves' ones",
  );
  assert.deepEqual(
    seen[0].dag.tasks.find((task) => task.id === "task-02-picker").dependsOn,
    ["task-01-model"],
  );
  assert.match(seen[0].dag.tasks[0].body, /^# /);
  assert.equal(seen[0].runDir, join(repo, ".afk", "plan-review", "wave"));
  const reviewed = readWaveLog(join(repo, "tasks"), "main").planReview;
  assert.equal(reviewed.status, "clean");
  assert.equal(reviewed.tasks, 3);
  assert.ok(reviewed.reviewedAt, "the review must record when it happened");
  assert.equal(typeof seen[0].say, "function");
  rmSync(dir, { recursive: true, force: true });
});

test("a resumed run does not review a second time", async () => {
  const { dir, repo } = makeRepo();
  let reviews = 0;
  const review = () => { reviews += 1; return { ok: true, status: "clean", message: "fine" }; };

  await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun({ passed: ["task-03-docs"], attempts: 1 }), review),
    say: () => {},
  });
  assert.equal(reviews, 1, "the first run reviews once");
  const log = readWaveLog(join(repo, "tasks"), "main");
  assert.equal(log.waves[0].outcome, "failed");
  assert.equal(log.planReview.status, "clean", "the review must survive a withheld wave");

  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun(), review),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));
  assert.equal(reviews, 1, "a resumed run must not pay for a second review of a frozen graph");
  assert.match(said.join("\n"), /plan review already recorded \(clean/);
  const after = readWaveLog(join(repo, "tasks"), "main");
  assert.deepEqual(after.waves.map((wave) => wave.outcome), ["merged", "merged"]);
  rmSync(dir, { recursive: true, force: true });
});

test("the driver runs the graph in waves, fast-forwards the base, and records every one", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun()), say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  const log = readWaveLog(join(repo, "tasks"), "main");
  assert.deepEqual(log.waves.map((wave) => wave.id), ["wave-01", "wave-02"]);
  assert.deepEqual(Object.keys(log.waves[0].tasks).sort(), ["task-01-model", "task-03-docs"]);
  assert.deepEqual(Object.keys(log.waves[1].tasks), ["task-02-picker"]);
  assert.deepEqual(log.waves.map((wave) => wave.outcome), ["merged", "merged"]);
  assert.equal(log.base, "main");

  assert.equal(log.waves[1].headSha, git(repo, ["rev-parse", "wave-02"]));
  assert.ok(isAncestor(repo, "wave-02", "main"), "main is not descended from the wave it fast-forwarded to");
  for (const id of ["task-01-model", "task-02-picker", "task-03-docs"]) {
    assert.ok(existsSync(join(repo, `${id}.txt`)), `${id} is not on main`);
  }
  assert.match(readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8"), /outcome: \*\*merged\*\*/);
  assert.equal(git(repo, ["status", "--porcelain"]), "", "the driver left the tree dirty");
  assert.match(git(repo, ["log", "-1", "--format=%s"]), /afk wave: wave-02 merged/);
  rmSync(dir, { recursive: true, force: true });
});

test("re-running the driver skips merged waves and does nothing else", async () => {
  const { dir, repo } = makeRepo();
  await cliWaveRun({ root: repo, dir: "tasks", base: "main", io: driverIo(dir, fakeRun()), say: () => {} });
  const head = git(repo, ["rev-parse", "main"]);
  const before = readFileSync(waveLogPath(join(repo, "tasks")), "utf8");

  const said = [];
  let ran = 0;
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (...args) => { ran += 1; return fakeRun()(...args); }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));
  assert.equal(ran, 0, "a merged wave must not be run again");
  assert.match(said.join("\n"), /wave-01, wave-02 already merged and skipped/);
  assert.equal(git(repo, ["rev-parse", "main"]), head, "the base branch moved on a no-op re-run");
  assert.equal(readFileSync(waveLogPath(join(repo, "tasks")), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("a wave whose base moved underneath it is refused, and the base is left where it is", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      const result = fakeRun()(args);
      writeFileSync(join(repo, "hotfix.txt"), "urgent\n");
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-qm", "hotfix"]);
      return result;
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 1);
  assert.match(said.join("\n"), /not an ancestor/);
  assert.match(git(repo, ["log", "-1", "--format=%s", "main"]), /hotfix/);
  assert.match(readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8"), /not an ancestor/);
  assert.match(git(repo, ["status", "--porcelain", "-uall"]), /docs\/afk-runs\/wave-01\.md/);
  assert.ok(existsSync(join(repo, "hotfix.txt")));
  assert.ok(!existsSync(join(repo, "task-01-model.txt")), "the wave's work must not be on main");
  assert.equal(git(repo, ["rev-parse", "--verify", "wave-01"]).length, 40);
  const log = readWaveLog(join(repo, "tasks"), "main");
  assert.equal(log.waves[0].outcome, "halted");
  assert.equal(log.waves[0].headSha, null);
  rmSync(dir, { recursive: true, force: true });
});

test("a dead task's evidence reaches the digest, and the halt rule stops the night", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      const result = fakeRun({ passed: ["task-03-docs"], attempts: ATTEMPT_BUDGET })(args);
      const runDir = join(args.runRoot, ".afk", "runs", "task-01-model", `builder-${ATTEMPT_BUDGET}`);
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, "verification.json"), JSON.stringify({
        attempt: ATTEMPT_BUDGET,
        checks: [{ command: "swift test", code: 1, output: "error: cannot find 'Repository' in scope" }],
      }));
      return result;
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 1);
  assert.match(said.join("\n"), /halting/);

  const digest = readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8");
  assert.match(digest, /cannot find 'Repository' in scope/, "the dead task's reason is only in the archive");
  assert.match(digest, /task-01-model` — \*\*failed\*\* after 3 attempts \(dead: no attempts left\)/);
  assert.match(digest, /## Halted/);
  assert.ok(isAncestor(repo, "wave-01", "main"));
  assert.ok(existsSync(join(repo, "task-03-docs.txt")));
  assert.ok(existsSync(join(repo, ".afk", "archive", "wave-01", "runs")));
  assert.ok(!existsSync(join(dir, "worktrees", "wave-01")));
  rmSync(dir, { recursive: true, force: true });
});

test("a crashed wave is replayed from its recorded sha, and only its unfinished tasks re-run", async () => {
  const { dir, repo } = makeRepo();
  await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun({ passed: ["task-03-docs"], attempts: 1 })),
    say: () => {},
  });
  const log = readWaveLog(join(repo, "tasks"), "main");
  assert.equal(log.waves[0].outcome, "failed", "an unfinished wave is not merged");
  assert.equal(log.waves[0].headSha, null, "an unfinished wave records no head");
  assert.ok(!isAncestor(repo, "wave-01", "main"), "an unfinished wave must not reach the base branch");
  assert.ok(!existsSync(join(repo, "task-03-docs.txt")), "its work must not be on the base branch");

  const seen = [];
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => { seen.push([...args.taskIds]); return fakeRun()(args); }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));
  assert.deepEqual(seen[0], ["task-01-model"], "task-03 passed in the crashed wave and must not run again");
  const after = readWaveLog(join(repo, "tasks"), "main");
  assert.deepEqual(after.waves.map((wave) => wave.id), ["wave-01", "wave-02"], "the replayed wave keeps its number");
  assert.deepEqual(after.waves.map((wave) => wave.outcome), ["merged", "merged"]);
  assert.equal(taskLedger(after)["task-01-model"].attempts, 2);
  rmSync(dir, { recursive: true, force: true });
});

test("the driver refuses to start over a dirty checkout, before creating anything", async () => {
  const { dir, repo } = makeRepo();
  writeFileSync(join(repo, "README.md"), "edited by a human\n");
  const said = [];
  assert.equal(await cliWaveRun({ root: repo, dir: "tasks", base: "main", io: driverIo(dir, fakeRun()), say: (line) => said.push(line) }), 1);
  assert.match(said.join("\n"), /uncommitted tracked changes/);
  assert.match(said.join("\n"), /README\.md/);
  assert.equal(git(repo, ["branch", "--list", "wave-*"]), "", "no branch may exist after a refusal");
  rmSync(dir, { recursive: true, force: true });
});

test("the driver refuses a checkout that is not on the base branch", async () => {
  const { dir, repo } = makeRepo();
  git(repo, ["checkout", "-q", "-b", "somewhere-else"]);
  const said = [];
  assert.equal(await cliWaveRun({ root: repo, dir: "tasks", base: "main", io: driverIo(dir, fakeRun()), say: (line) => said.push(line) }), 1);
  assert.match(said.join("\n"), /this checkout is on `somewhere-else`/);
  rmSync(dir, { recursive: true, force: true });
});

test("a log recorded against another base is refused rather than replayed onto this one", async () => {
  const { dir, repo } = makeRepo();
  writeFileSync(waveLogPath(join(repo, "tasks")), JSON.stringify(emptyWaveLog("release/2.0")));
  const said = [];
  assert.equal(await cliWaveRun({ root: repo, dir: "tasks", base: "main", io: driverIo(dir, fakeRun()), say: (line) => said.push(line) }), 1);
  assert.match(said.join("\n"), /records base `release\/2\.0`/);
  rmSync(dir, { recursive: true, force: true });
});

test("the digest names a check that hit its bound as a timeout, not as a red check", () => {
  const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-evidence-"));
  const dir = builderRunDir(runRoot, "task-09-panel", 1);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "verification.json"), JSON.stringify({
    taskId: "task-09-panel",
    attempt: 1,
    checks: [
      { command: "swift build", code: 0, output: "ok" },
      { command: "swift test", code: 124, timedOut: true, timeoutMs: 1_800_000, output: "" },
    ],
  }));

  const [evidence] = collectFailureEvidence(runRoot, {
    "task-09-panel": { outcome: "failed", attempts: 1 },
  });
  assert.equal(evidence.command, "swift test");
  assert.equal(evidence.reason, "check timed out after 1800s: swift test");

  const digest = renderDigest({
    id: "wave-09",
    base: "main",
    baseSha: "deadbee",
    tasks: [{ id: "task-09-panel", outcome: "failed", attempts: 1, dead: true }],
    failures: [evidence],
    fastForward: { allowed: false, verdict: "failed", reason: "task-09-panel did not reach a terminal outcome" },
  });
  assert.match(digest, /check timed out after 1800s: swift test/);
  assert.equal(
    digest.includes("First failing check: `swift test`"),
    false,
    "the digest still calls a killed check a failing one",
  );
  rmSync(runRoot, { recursive: true, force: true });
});

test("a check that genuinely failed still reads as the first failing check", () => {
  const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-evidence-red-"));
  const dir = builderRunDir(runRoot, "task-09-panel", 1);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "verification.json"), JSON.stringify({
    checks: [{ command: "swift test", code: 1, output: "error: no such module 'Foo'" }],
  }));
  const [evidence] = collectFailureEvidence(runRoot, {
    "task-09-panel": { outcome: "failed", attempts: 1 },
  });
  assert.equal(evidence.reason, null);
  const digest = renderDigest({
    id: "wave-09", base: "main", baseSha: "deadbee",
    tasks: [{ id: "task-09-panel", outcome: "failed", attempts: 1, dead: true }],
    failures: [evidence],
    fastForward: { allowed: false, verdict: "failed", reason: "it did not finish" },
  });
  assert.match(digest, /First failing check: `swift test`/);
  rmSync(runRoot, { recursive: true, force: true });
});

test("state read back off a run reports pending for a task the run never touched", () => {
  const { dir, repo } = makeRepo();
  assert.deepEqual(waveTaskResults(repo, ["nope"]), { nope: { outcome: "pending", attempts: 0 } });
  rmSync(dir, { recursive: true, force: true });
});

const filedDag = {
  epic: { id: "wave", title: "t" },
  branch: "wave",
  tasks: [{ id: "task-01-a", dependsOn: [] }, { id: "task-02-b", dependsOn: ["task-01-a"] }],
};

test("only a passed task's file is filed, and a failed one stays in tasks-todo/", () => {
  assert.deepEqual(
    doneFileMoves({
      dag: filedDag,
      ledger: { "task-01-a": { outcome: "passed", attempts: 1 }, "task-02-b": { outcome: "failed", attempts: 3 } },
      todoFiles: ["task-01-a.md", "task-02-b.md"],
      doneFiles: [],
    }),
    ["task-01-a.md"],
  );
});

test("filing is idempotent: an already-filed task yields no move", () => {
  assert.deepEqual(
    doneFileMoves({
      dag: filedDag,
      ledger: { "task-01-a": { outcome: "passed", attempts: 1 } },
      todoFiles: ["task-02-b.md"],
      doneFiles: ["task-01-a.md"],
    }),
    [],
  );
  assert.deepEqual(
    doneFileMoves({
      dag: filedDag,
      ledger: { "task-01-a": { outcome: "passed", attempts: 1 } },
      todoFiles: ["task-01-a.md"],
      doneFiles: ["task-01-a.md"],
    }),
    [],
  );
});

test("the ledger decides, not the wave: a task that passed waves ago is still filed", () => {
  assert.deepEqual(
    doneFileMoves({
      dag: filedDag,
      ledger: {
        "task-01-a": { outcome: "passed", attempts: 1 },
        "task-02-b": { outcome: "passed", attempts: 1 },
      },
      todoFiles: ["task-01-a.md", "task-02-b.md"],
      doneFiles: [],
    }),
    ["task-01-a.md", "task-02-b.md"],
  );
});

test("a merged wave files its passed tasks' files in the bookkeeping commit, not the merge", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun()), say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  const done = join(repo, "tasks", "tasks-done");
  assert.deepEqual(
    readdirSync(done).sort(),
    ["task-01-model.md", "task-02-picker.md", "task-03-docs.md"],
    "every passed task's file must be filed under tasks-done/",
  );
  assert.deepEqual(
    existsSync(join(repo, "tasks", "tasks-todo")) ? readdirSync(join(repo, "tasks", "tasks-todo")) : [],
    [],
    "nothing may be left behind in tasks-todo/",
  );
  assert.equal(git(repo, ["status", "--porcelain"]), "", "the moves must be committed, not left dirty");

  const head = git(repo, ["log", "-1", "--format=%s%n%P"]).split("\n");
  assert.match(head[0], /afk wave: wave-02 merged/);
  assert.equal(head[1].split(" ").length, 1, "the bookkeeping commit must not be a merge commit");
  const names = git(repo, ["show", "--name-status", "--format=", "HEAD"]);
  assert.match(names, /R\d*\s+tasks\/tasks-todo\/task-02-picker\.md\s+tasks\/tasks-done\/task-02-picker\.md/);
  assert.match(names, /tasks\/\.wave-log\.json/);
  rmSync(dir, { recursive: true, force: true });
});

test("a failed task's file stays in tasks-todo/ while its passing siblings are filed", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun({ passed: ["task-03-docs"], attempts: ATTEMPT_BUDGET })),
    say: (line) => said.push(line),
  });
  assert.deepEqual(readdirSync(join(repo, "tasks", "tasks-done")), ["task-03-docs.md"]);
  assert.deepEqual(
    readdirSync(join(repo, "tasks", "tasks-todo")).sort(),
    ["task-01-model.md", "task-02-picker.md"],
    "a failed task keeps its file in tasks-todo/",
  );
  assert.ok(!existsSync(join(repo, "tasks", "tasks-failed")), "there is no tasks-failed/");
  rmSync(dir, { recursive: true, force: true });
});

test("a withheld wave files nothing", async () => {
  const { dir, repo } = makeRepo();
  await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun({ passed: ["task-03-docs"], attempts: 1 })),
    say: () => {},
  });
  assert.equal(readWaveLog(join(repo, "tasks"), "main").waves[0].outcome, "failed");
  assert.ok(!existsSync(join(repo, "tasks", "tasks-done")), "a withheld wave must file nothing");
  assert.ok(existsSync(join(repo, "tasks", "tasks-todo", "task-03-docs.md")));
  rmSync(dir, { recursive: true, force: true });
});

test("a run resumes across a split directory: the graph reloads and the remaining waves land", async () => {
  const { dir, repo } = makeRepo();
  const first = driverIo(dir, fakeRun());
  let worktrees = 0;
  await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: {
      ...first,
      makeWorktree: (args) => {
        worktrees += 1;
        if (worktrees > 1) throw new Error("the machine died");
        return first.makeWorktree(args);
      },
    },
    say: () => {},
  }).catch(() => {});
  assert.deepEqual(readdirSync(join(repo, "tasks", "tasks-done")).sort(), ["task-01-model.md", "task-03-docs.md"]);
  assert.deepEqual(readdirSync(join(repo, "tasks", "tasks-todo")), ["task-02-picker.md"]);
  const log = readWaveLog(join(repo, "tasks"), "main");
  assert.equal(log.waves[0].outcome, "merged");

  const seen = [];
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => { seen.push([...args.taskIds]); return fakeRun()(args); }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));
  assert.deepEqual(seen, [["task-02-picker"]], "the resumed run must schedule only the unfinished task");
  assert.deepEqual(
    readWaveLog(join(repo, "tasks"), "main").waves.map((wave) => wave.outcome),
    ["merged", "merged"],
  );
  assert.deepEqual(
    readdirSync(join(repo, "tasks", "tasks-done")).sort(),
    ["task-01-model.md", "task-02-picker.md", "task-03-docs.md"],
  );
  assert.equal(git(repo, ["status", "--porcelain"]), "");
  rmSync(dir, { recursive: true, force: true });
});

test("an uncommitted edit made DURING a wave survives every boundary", async () => {
  const { dir, repo } = makeRepo();
  const edit = "edited by a human at 2am, mid-wave\n";
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      if (!readFileSync(join(repo, "README.md"), "utf8").includes("2am")) writeFileSync(join(repo, "README.md"), edit);
      return fakeRun()(args);
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  assert.equal(readFileSync(join(repo, "README.md"), "utf8"), edit, "the edit was discarded by the fast-forward");
  assert.match(git(repo, ["status", "--porcelain"]), /M README\.md/, "the edit must still be the human's to commit");
  assert.match(said.join("\n"), /carried 1 uncommitted change\(s\) across the wave-01 boundary: README\.md/);
  assert.equal(git(repo, ["show", "--name-only", "--format=", "HEAD"]).includes("README.md"), false);
  assert.equal(git(repo, ["stash", "list"]), "", "the stash must be popped, not left behind");
  rmSync(dir, { recursive: true, force: true });
});

test("an edit to a file with a non-ASCII name crosses the boundary instead of stranding the wave", async () => {
  const { dir, repo } = makeRepo();
  const name = "café 日本語.md";
  writeFileSync(join(repo, name), "committed\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "a non-ASCII name"]);
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      writeFileSync(join(repo, name), "edited mid-wave\n");
      return fakeRun()(args);
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));
  assert.equal(readFileSync(join(repo, name), "utf8"), "edited mid-wave\n");
  assert.ok(said.join("\n").includes(`across the wave-01 boundary: ${name}`), said.join("\n"));
  assert.equal(git(repo, ["stash", "list"]), "");
  rmSync(dir, { recursive: true, force: true });
});

test("a file RENAMED during a wave crosses the boundary instead of stranding the wave", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      if (existsSync(join(repo, "README.md")))
        git(repo, ["mv", "README.md", "READINGS.md"]);
      return fakeRun()(args);
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  assert.equal(existsSync(join(repo, "READINGS.md")), true, "the renamed file was lost at the boundary");
  assert.equal(existsSync(join(repo, "README.md")), false, "the rename was undone at the boundary");
  assert.match(said.join("\n"), /carried 1 uncommitted change\(s\) across the wave-01 boundary: READINGS\.md/);
  assert.equal(
    said.join("\n").includes("could not be stashed first"),
    false,
    "the boundary stash must not refuse a rename",
  );
  assert.match(git(repo, ["status", "--porcelain"]), /READINGS\.md/);
  assert.equal(git(repo, ["log", "--all", "--format=", "--name-only"]).includes("READINGS.md"), false);
  rmSync(dir, { recursive: true, force: true });
});

test("an edit the wave itself changed is kept in a named stash, not lost and not left conflicting", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      const result = fakeRun()(args);
      writeFileSync(join(repo, "README.md"), `the human's line, ${args.branch}\n`);
      writeFileSync(join(args.runRoot, "README.md"), `the wave's line, ${args.branch}\n`);
      git(args.runRoot, ["commit", "-qam", `${args.branch} edits README`]);
      return result;
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  assert.match(said.join("\n"), /conflict with wave-01 and were NOT re-applied/);
  assert.match(said.join("\n"), /afk wave: wave-01 boundary/);
  assert.match(git(repo, ["stash", "list"]), /afk wave: wave-01 boundary/, "the edit must survive as a stash");
  assert.equal(readFileSync(join(repo, "README.md"), "utf8"), "the wave's line, wave-02\n");
  assert.equal(git(repo, ["status", "--porcelain"]), "", "the base checkout must be left clean, never conflicted");
  git(repo, ["stash", "show", "-p", "stash@{0}"]);
  rmSync(dir, { recursive: true, force: true });
});

test("an untracked file written during a wave is not swept into the driver's commit", async () => {
  const { dir, repo } = makeRepo();
  const draft = join(repo, "tasks", "tasks-todo", "task-99-draft.md");
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      if (!existsSync(draft)) writeFileSync(draft, "# task-99\n\nan agent's follow-up, not reviewed by anyone\n");
      return fakeRun()(args);
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  const stat = git(repo, ["show", "--stat", "--format=%s", "HEAD"]);
  assert.match(stat, /afk wave: wave-02 merged/);
  assert.equal(stat.includes("task-99-draft"), false, `the draft was adopted by the merge commit:\n${stat}`);
  assert.equal(
    git(repo, ["log", "--all", "--format=", "--name-only"]).includes("task-99-draft"),
    false,
    "the draft reached the history under the human's name",
  );
  assert.match(git(repo, ["status", "--porcelain", "-uall"]), /^\?\? tasks\/tasks-todo\/task-99-draft\.md$/m);
  assert.ok(existsSync(draft), "an untracked file must be left where it was written, not removed either");
  const names = git(repo, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort();
  assert.deepEqual(names, ["docs/afk-runs/wave-02.md", "tasks/.wave-log.json", "tasks/tasks-done/task-02-picker.md"]);
  rmSync(dir, { recursive: true, force: true });
});

test("an untracked file at a path the wave tip also tracks survives the boundary (#91)", async () => {
  const { dir, repo } = makeRepo();
  const human = "the human's own draft at 2am, mid-wave\n";
  const said = [];
  let collidePath = null;
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      if (collidePath === null) {
        collidePath = `${args.taskIds[0]}.txt`;
        writeFileSync(join(repo, collidePath), human);
      }
      return fakeRun()(args);
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  assert.equal(git(repo, ["log", "--all", "--format=", "--name-only"]).includes(collidePath), true);
  assert.match(said.join("\n"), /conflict with wave-01 and were NOT re-applied/);
  assert.match(said.join("\n"), new RegExp(`afk wave: wave-01 boundary`));
  assert.match(git(repo, ["stash", "list"]), /afk wave: wave-01 boundary/, "the human's untracked file must survive as a stash");
  assert.match(git(repo, ["stash", "show", "-p", "--include-untracked", "stash@{0}"]), /2am, mid-wave/, "the stash carries the human's own content");
  rmSync(dir, { recursive: true, force: true });
});

test("the branch decision recreates what carries nothing and refuses what might", () => {
  assert.equal(waveHasMergedWork(undefined), false);
  assert.equal(waveHasMergedWork({ tasks: { a: { outcome: "pending", attempts: 0 } } }), false);
  assert.equal(waveHasMergedWork({ tasks: { a: { outcome: "failed", attempts: 3 } } }), false);
  assert.equal(waveHasMergedWork({ tasks: { a: { outcome: "no-op" }, b: { outcome: "passed" } } }), true);

  const cut = waveBranchDecision({ id: "wave-31", branchSha: null, baseSha: "aaaaaaaa", hasRecord: false, hasMergedWork: false });
  assert.equal(cut.action, "cut");

  const stale = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: true, hasMergedWork: false, baseIsAncestor: false });
  assert.equal(stale.action, "recreate");
  assert.match(stale.reason, /wave-31/);
  assert.match(stale.reason, /cc58a9d/, "the refusal must name the branch's sha");

  const diverged = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: true, hasMergedWork: true, baseIsAncestor: false });
  assert.equal(diverged.action, "refuse");
  assert.match(diverged.reason, /cc58a9d/);
  assert.match(diverged.reason, /bbbbbbb/);
  assert.match(diverged.reason, /git branch -D wave-31/);

  const replay = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: true, hasMergedWork: true, baseIsAncestor: true });
  assert.equal(replay.action, "reuse");
  assert.match(replay.reason, /earlier lane merges are kept/);

  const salvaged = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: false, hasMergedWork: false, branchAheadOfBase: true, baseIsAncestor: false });
  assert.equal(salvaged.action, "refuse");
  assert.match(salvaged.reason, /no record of it/);
  assert.match(salvaged.reason, /cc58a9d/, "the refusal must name the branch's sha");
  assert.match(salvaged.reason, /git branch -D wave-31/);

  const halfCut = waveBranchDecision({ id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb", hasRecord: false, hasMergedWork: false, branchAheadOfBase: false, baseIsAncestor: true });
  assert.equal(halfCut.action, "recreate");
  assert.match(halfCut.reason, /no commit the base branch does not already have/);

  assert.equal(salvaged.action, "refuse");
});

test("a wave branch carrying nothing but the runner's own bookkeeping is resumed, not refused", () => {
  const resumed = waveBranchDecision({
    id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb",
    hasRecord: false, hasMergedWork: false,
    branchAheadOfBase: true, branchWorkAheadOfBase: false, baseIsAncestor: true,
  });
  assert.equal(resumed.action, "reuse");
  assert.match(resumed.reason, /the runner's own bookkeeping/);
  assert.match(resumed.reason, /cc58a9d/);

  const stranded = waveBranchDecision({
    id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb",
    hasRecord: false, hasMergedWork: false,
    branchAheadOfBase: true, branchWorkAheadOfBase: false, baseIsAncestor: false,
  });
  assert.equal(stranded.action, "recreate");
  assert.match(stranded.reason, /is not an ancestor of it/);

  const mixed = waveBranchDecision({
    id: "wave-31", branchSha: "cc58a9da", baseSha: "bbbbbbbb",
    hasRecord: false, hasMergedWork: false,
    branchAheadOfBase: true, branchWorkAheadOfBase: true, baseIsAncestor: true,
  });
  assert.equal(mixed.action, "refuse");
});

test("a stale wave branch left by a died-at-baseline attempt is recreated at the current base", async () => {
  const { dir, repo } = makeRepo();
  const stale = git(repo, ["rev-parse", "main"]);
  writeFileSync(waveLogPath(join(repo, "tasks")), `${JSON.stringify({
    version: 1, base: "main", planReview: { status: "clean", reviewedAt: "2026-09-04T00:00:00Z", tasks: 3 },
    waves: [{
      id: "wave-01", branch: "wave-01", baseSha: stale, headSha: null, outcome: "failed",
      digest: "docs/afk-runs/wave-01.md",
      tasks: { "task-01-model": { outcome: "pending", attempts: 0 }, "task-03-docs": { outcome: "pending", attempts: 0 } },
    }],
  }, null, 2)}\n`);
  git(repo, ["branch", "wave-01", stale]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "the repair the wave needs"]);
  writeFileSync(join(repo, "repair.txt"), "the second repair\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "the second repair"]);
  const repaired = git(repo, ["rev-parse", "main"]);

  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main", io: driverIo(dir, fakeRun()), say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));
  assert.match(said.join("\n"), /recorded no passed task, so its recorded base/);
  assert.match(said.join("\n"), /Recreating it at/);

  const log = readWaveLog(join(repo, "tasks"), "main");
  assert.equal(log.waves[0].baseSha, repaired, "the replay must be cut from the base as it stands, not the stale record");
  assert.deepEqual(log.waves.map((wave) => wave.outcome), ["merged", "merged"]);
  assert.ok(isAncestor(repo, repaired, "main"));
  assert.ok(existsSync(join(repo, "repair.txt")));
  assert.ok(existsSync(join(repo, "task-02-picker.txt")));
  rmSync(dir, { recursive: true, force: true });
});

test("a wave branch that carries lane merges is refused, never recreated, and named", async () => {
  const { dir, repo } = makeRepo();
  const stale = git(repo, ["rev-parse", "main"]);
  git(repo, ["branch", "wave-01", stale]);
  writeFileSync(waveLogPath(join(repo, "tasks")), `${JSON.stringify({
    version: 1, base: "main", planReview: { status: "clean", reviewedAt: "2026-09-04T00:00:00Z", tasks: 3 },
    waves: [{
      id: "wave-01", branch: "wave-01", baseSha: "0000000000000000000000000000000000000000", headSha: null, outcome: "failed",
      digest: "docs/afk-runs/wave-01.md",
      tasks: { "task-01-model": { outcome: "passed", attempts: 1 }, "task-03-docs": { outcome: "failed", attempts: 1 } },
    }],
  }, null, 2)}\n`);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "record a wave that merged a lane"]);

  const said = [];
  let ran = 0;
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (...args) => { ran += 1; return fakeRun()(...args); }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 1);
  assert.equal(ran, 0, "no lane may run once the cut is refused");
  assert.match(said.join("\n"), /`wave-01` already exists at/);
  assert.match(said.join("\n"), /is not an ancestor of it/);
  assert.match(said.join("\n"), /git branch -D wave-01/);
  assert.equal(git(repo, ["rev-parse", "wave-01"]), stale, "a refused cut must leave the branch exactly as it found it");
  rmSync(dir, { recursive: true, force: true });
});

test("a wave branch with no record at all is refused, and its commits survive", async () => {
  const { dir, repo } = makeRepo();
  const base = git(repo, ["rev-parse", "main"]);
  git(repo, ["branch", "wave-01", base]);
  git(repo, ["checkout", "-q", "wave-01"]);
  writeFileSync(join(repo, "salvaged-lane.txt"), "a merged lane nobody can reconstruct\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "the lane merge the salvage exists to keep"]);
  const salvaged = git(repo, ["rev-parse", "wave-01"]);
  git(repo, ["checkout", "-q", "main"]);

  const said = [];
  let ran = 0;
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (...args) => { ran += 1; return fakeRun()(...args); }),
    say: (line) => said.push(line),
  });
  assert.equal(git(repo, ["rev-parse", "wave-01"]), salvaged, "the branch and its lane merges must still be there");
  assert.equal(
    git(repo, ["show", "wave-01:salvaged-lane.txt"]),
    "a merged lane nobody can reconstruct",
    "the commit the salvage was protecting must still be reachable",
  );
  assert.equal(status, 1);
  assert.equal(ran, 0, "no lane may run once the cut is refused");
  assert.match(said.join("\n"), /`wave-01` already exists at/);
  assert.match(said.join("\n"), /no record of it/);
  rmSync(dir, { recursive: true, force: true });
});

test("a driver killed after a lane failed resumes its branch instead of ending the night", async () => {
  const { dir, repo } = makeRepo();
  const base = git(repo, ["rev-parse", "main"]);
  git(repo, ["branch", "wave-01", base]);
  git(repo, ["checkout", "-q", "wave-01"]);
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, "docs", "progress.md"), "# Progress\n\n- task-01-model: failed\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "afk: task-01-model integration_failed"]);
  mkdirSync(join(repo, ".afk-runs", "task-01-model"), { recursive: true });
  writeFileSync(
    join(repo, ".afk-runs", "task-01-model", "integration-verification.json"),
    `${JSON.stringify({ outcome: "integration_failed" })}\n`,
  );
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "afk: task-01-model evidence"]);
  const evidence = git(repo, ["rev-parse", "wave-01"]);
  git(repo, ["checkout", "-q", "main"]);

  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main", io: driverIo(dir, fakeRun()), say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));
  assert.match(said.join("\n"), /every commit it carries above .* is the runner's own bookkeeping/);
  assert.doesNotMatch(said.join("\n"), /git branch -D wave-01/, "the night must not end advising the deletion of its own evidence");

  assert.ok(isAncestor(repo, evidence, "main"));
  assert.equal(
    JSON.parse(readFileSync(join(repo, ".afk-runs", "task-01-model", "integration-verification.json"), "utf8")).outcome,
    "integration_failed",
  );
  assert.ok(existsSync(join(repo, "task-01-model.txt")), "the resumed wave must still run its tasks");
  rmSync(dir, { recursive: true, force: true });
});

test("a wave that reaches no terminal outcome leaves no worktree and no branch", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, fakeRun({ passed: [], attempts: 1, work: false })),
    say: (line) => said.push(line),
  });
  assert.equal(status, 1);
  assert.match(said.join("\n"), /reached no terminal task outcome; its worktree and branch are removed/);
  assert.equal(git(repo, ["branch", "--list", "wave-*"]), "", "a zero-work wave left a branch behind");
  assert.equal(
    spawnSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" }).stdout.match(/^worktree /gm).length,
    1,
    "a zero-work wave left a worktree behind",
  );
  assert.match(readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8"), /# wave-01/);
  rmSync(dir, { recursive: true, force: true });
});

test("an all-failed wave's tracked run evidence survives the teardown that removes its branch (#96)", async () => {
  const { dir, repo } = makeRepo();
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      const result = fakeRun({ passed: [], attempts: ATTEMPT_BUDGET, work: false })(args);
      mkdirSync(join(args.runRoot, "docs"), { recursive: true });
      writeFileSync(join(args.runRoot, "docs", "progress.md"), "wave-01 forensics: every lane died here\n");
      for (const id of args.taskIds) {
        mkdirSync(join(args.runRoot, ".afk-runs", id), { recursive: true });
        writeFileSync(join(args.runRoot, ".afk-runs", id, "integration-verification.json"), JSON.stringify({ outcome: "integration_failed", task: id }));
      }
      git(args.runRoot, ["add", "-A"]);
      git(args.runRoot, ["commit", "-qm", "flush failure evidence"]);
      return result;
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 1);
  assert.equal(git(repo, ["branch", "--list", "wave-*"]), "", "the all-failed wave's branch must be removed");
  assert.equal(existsSync(join(dir, "worktrees", "wave-01")), false, "its worktree must be removed too");

  const archive = join(repo, ".afk", "archive", "wave-01");
  assert.ok(existsSync(join(archive, "docs", "progress.md")), "the failed wave's progress.md was deleted with its branch");
  assert.match(readFileSync(join(archive, "docs", "progress.md"), "utf8"), /forensics: every lane died/);
  assert.ok(
    existsSync(join(archive, ".afk-runs", "task-01-model", "integration-verification.json")),
    "the per-task integration-verification was deleted with its branch",
  );
  rmSync(dir, { recursive: true, force: true });
});

test("a wave that produced terminal work keeps its branch when the base moved under it", async () => {
  const { dir, repo } = makeRepo();
  const baseSha = git(repo, ["rev-parse", "main"]);
  const said = [];
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (args) => {
      const result = fakeRun()(args);
      writeFileSync(join(repo, "hotfix.txt"), "urgent\n");
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-qm", "hotfix"]);
      return result;
    }),
    say: (line) => said.push(line),
  });
  assert.equal(status, 1);
  assert.equal(git(repo, ["rev-parse", "--verify", "wave-01"]).length, 40, "the branch is left in place for a human");
  const message = said.join("\n");
  assert.match(message, new RegExp(`\`main\` is not an ancestor of \`wave-01\`; \`wave-01\` is based at \`${baseSha.slice(0, 7)}\``));
  assert.match(message, new RegExp(`\`main\` is at \`${git(repo, ["rev-parse", "main"]).slice(0, 7)}\` \\(1 commit ahead\\)`));
  assert.match(readFileSync(join(repo, "docs", "afk-runs", "wave-01.md"), "utf8"), /\(1 commit ahead\)/);
  rmSync(dir, { recursive: true, force: true });
});

test("removeWaveRefs verifies its removals instead of trusting the exit code", () => {
  const { dir, repo } = makeRepo();
  const gitIo = (cwd, command) => spawnSync("sh", ["-c", `git ${command}`], { cwd, encoding: "utf8" });
  git(repo, ["branch", "wave-09"]);
  git(repo, ["worktree", "add", "-q", join(dir, "held"), "wave-09"]);

  const stuck = removeWaveRefs({ git: gitIo, root: repo, branch: "wave-09", removeWorktree: () => {} });
  assert.equal(stuck.worktreeGone, false);
  assert.equal(stuck.branchGone, false, "a branch a worktree still holds must never be reported gone");
  assert.match(stuck.notes.join("; "), /still registered as a worktree/);
  assert.match(stuck.notes.join("; "), /git branch -D wave-09` did not remove it/);
  assert.match(git(repo, ["branch", "--list", "wave-09"]), /wave-09/);

  const cleared = removeWaveRefs({
    git: gitIo, root: repo, branch: "wave-09",
    removeWorktree: ({ worktree }) => { git(repo, ["worktree", "remove", "--force", worktree]); },
  });
  assert.deepEqual(cleared, { worktreeGone: true, branchGone: true, notes: [] });
  assert.equal(git(repo, ["branch", "--list", "wave-*"]), "");
  rmSync(dir, { recursive: true, force: true });
});

test("the digest names a lane's broker denials on its row, and says nothing when there were none", () => {
  const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-broker-"));
  const write = (id, attempt, brokerDecisions) => {
    const dir = builderRunDir(runRoot, id, attempt);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "verification.json"), JSON.stringify({ checks: [], ...(brokerDecisions ? { brokerDecisions } : {}) }));
  };
  const deny = (subjects) => ({ behavior: "deny", subjects });
  write("task-01", 1, { allowed: 0, denied: 1, entries: [deny(["src/secret.ts"])] });
  write("task-01", 2, { allowed: 1, denied: 1, entries: [{ behavior: "allow", subjects: ["package.json"] }, deny(["/etc/hosts", "src/secret.ts"])] });
  write("task-02", 1, { allowed: 2, denied: 0, entries: [] });
  write("task-03", 1, null);

  const denials = collectBrokerDenials(runRoot, {
    "task-01": { outcome: "passed", attempts: 2 },
    "task-02": { outcome: "passed", attempts: 1 },
    "task-03": { outcome: "failed", attempts: 1 },
  });
  assert.deepEqual(denials, { "task-01": { denied: 2, subjects: ["src/secret.ts", "/etc/hosts"] } });

  const digest = renderDigest({
    id: "wave-04",
    base: "main",
    baseSha: "deadbee",
    tasks: ["task-01", "task-02"].map((id) => ({ id, outcome: "passed", attempts: 1, dead: false, broker: denials[id] ?? null })),
    fastForward: { allowed: true, verdict: "merged", reason: "2 of 2 task(s) passed" },
  });
  const row = (id) => digest.split("\n").find((l) => l.startsWith(`- \`${id}\``));
  assert.match(row("task-01"), /broker: 2 denied \(src\/secret\.ts, \/etc\/hosts\)/);
  assert.doesNotMatch(row("task-02"), /broker/);
  rmSync(runRoot, { recursive: true, force: true });
});

test("broker denials are read from every builder-N dir, not only 1..attempts", () => {
  const runRoot = mkdtempSync(join(tmpdir(), "afk-wave-broker-reset-"));
  for (const [attempt, subject] of [[1, "src/a.ts"], [2, "src/b.ts"]]) {
    const dir = builderRunDir(runRoot, "task-01", attempt);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "verification.json"), JSON.stringify({
      brokerDecisions: { allowed: 0, denied: 1, entries: [{ behavior: "deny", subjects: [subject] }] },
    }));
  }
  const denials = collectBrokerDenials(runRoot, {
    "task-01": { outcome: "passed", attempts: 1 },
    "task-02": { outcome: "pending", attempts: 0 },
  });
  assert.equal(denials["task-01"]?.denied, 2);
  assert.deepEqual(denials["task-01"]?.subjects.sort(), ["src/a.ts", "src/b.ts"]);
  assert.equal("task-02" in denials, false, "a task with no run dir has no denials");
  rmSync(runRoot, { recursive: true, force: true });
});

test("a denial with no path subject renders without empty parentheses", () => {
  const digest = renderDigest({
    id: "wave-05",
    base: "main",
    baseSha: "deadbee",
    tasks: [{ id: "task-01", outcome: "passed", attempts: 1, dead: false, broker: { denied: 1, subjects: [] } }],
    fastForward: { allowed: true, verdict: "merged", reason: "1 of 1 task(s) passed" },
  });
  const row = digest.split("\n").find((l) => l.startsWith("- `task-01`"));
  assert.match(row, /; broker: 1 denied$/);
  assert.doesNotMatch(row, /\(\)/);
});

test("a wave branch whose only commits touch .agents/evidence/ still counts as work, and is refused (#176 W2)", async () => {
  const { dir, repo } = makeRepo();
  const base = git(repo, ["rev-parse", "main"]);
  git(repo, ["branch", "wave-01", base]);
  git(repo, ["checkout", "-q", "wave-01"]);
  mkdirSync(join(repo, ".agents", "evidence", "task-01-model"), { recursive: true });
  writeFileSync(join(repo, ".agents", "evidence", "task-01-model", "01-after.png"), "png\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "evidence for task-01-model"]);
  const evidence = git(repo, ["rev-parse", "wave-01"]);
  git(repo, ["checkout", "-q", "main"]);

  const said = [];
  let ran = 0;
  const status = await cliWaveRun({
    root: repo, dir: "tasks", base: "main",
    io: driverIo(dir, (...args) => { ran += 1; return fakeRun()(...args); }),
    say: (line) => said.push(line),
  });
  assert.equal(git(repo, ["rev-parse", "wave-01"]), evidence, "the evidence branch must survive");
  assert.doesNotMatch(said.join("\n"), /the runner's own bookkeeping/);
  assert.match(said.join("\n"), /no record of it/);
  assert.equal(status, 1);
  assert.equal(ran, 0);
  rmSync(dir, { recursive: true, force: true });
});
