import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import { runAuto } from "./auto.mjs";
import { freePort } from "./free-port.mjs";
import { clearTaskRuntime } from "./scheduler.mjs";
import { readConfig, writeConfig } from "./test-helpers.mjs";
import { attachLaneVerification, createTaskWorktree, dropSavedAttempts, taskWorktree } from "./worktree.mjs";

process.setMaxListeners(60);

const EPIC = "104";
const ID = "148";
const FIRST_SAVE = `refs/afk/attempts/epic-${EPIC}/task-${ID}/attempt-1-dispatch-1-`;
const UNRELATED_TIMEOUT = "FAIL design/board.test.ts\nError: Test timed out after 300000ms";
const OWN_TIMEOUT = "FAIL feature.test.ts\nError: Test timed out after 300000ms";
const CODE_RED = "AssertionError [ERR_ASSERTION]: expected 2, got 3";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const lines = (path) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);

const FAKE_BUILDER = `#!/usr/bin/env node
const fs = require("node:fs");
const scratch = process.env.AFK_FAKE_SCRATCH;
let prompt = "";
process.stdin.on("data", (chunk) => { prompt += chunk; });
process.stdin.on("end", () => {
  if (!prompt.includes("Builder rules:")) return;
  const calls = scratch + "/builds";
  fs.appendFileSync(calls, JSON.stringify({ prompt, foundEarlierWork: fs.existsSync("feature.test.ts"), foundDeletedFile: fs.existsSync("old.txt") }) + "\\n");
  const first = fs.readFileSync(calls, "utf8").trim().split("\\n").length === 1;
  if (first) {
    fs.writeFileSync("feature.test.ts", "89 minutes of work\\n");
    fs.rmSync("old.txt");
    if (process.env.AFK_FAKE_PROTECTED) fs.writeFileSync("AGENTS.md", "edited by the builder\\n");
  } else {
    fs.writeFileSync("second.txt", "the fix\\n");
  }
  if (first && process.env.AFK_FAKE_HANG) return setInterval(() => {}, 1000);
  process.stdout.write(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "done" }], usage: { input_tokens: 1, output_tokens: 1 } } }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "result", subtype: "success", total_cost_usd: 0.01, result: "done" }) + "\\n");
});
`;

const fixture = (t, { redRuns = 0, output = "", hang = false, protectedEdit = false, agent = {}, setup = null, pr = null, checkName = "check.sh", checks = (check) => [check] } = {}) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-saved-attempt-")));
  const [repo, bin, scratch] = ["repo", "bin", "scratch"].map((name) => join(base, name));
  for (const dir of [repo, bin, scratch]) mkdirSync(dir);
  writeFileSync(join(bin, "claude"), FAKE_BUILDER);
  chmodSync(join(bin, "claude"), 0o755);
  const check = join(scratch, checkName);
  writeFileSync(join(scratch, "output"), `${output}\n`);
  writeFileSync(check, [
    "#!/bin/sh",
    `echo run >> ${scratch}/checks`,
    `if [ $(wc -l < ${scratch}/checks) -le ${redRuns} ]; then cat ${scratch}/output >&2; exit 1; fi`,
    "",
  ].join("\n"));
  chmodSync(check, 0o755);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t.t");
  git(repo, "config", "user.name", "t");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeFileSync(join(repo, "old.txt"), "old\n");
  writeFileSync(join(repo, "AGENTS.md"), "rules\n");
  writeConfig(repo, {
    maxParallel: 1, defaultChecks: checks(check), baselineChecks: [],
    agent: { runtime: "direct", timeoutMs: 20_000, ...agent },
    ...(setup ? { worktreeSetup: setup } : {}),
    ...(pr ? { pr } : {}),
  });
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");

  const env = {
    AFK_WORKTREE_ROOT: join(base, "lanes"), AFK_FAKE_SCRATCH: scratch, AFK_BACKEND: "claude", TYPESAFE_API_KEY: undefined,
    AFK_FAKE_HANG: hang ? "1" : undefined, AFK_FAKE_PROTECTED: protectedEdit ? "1" : undefined, PATH: `${bin}:${process.env.PATH}`,
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const apply = (values) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(env);
  t.after(() => { apply(previous); rmSync(base, { recursive: true, force: true }); });

  const statePath = join(repo, ".afk", "state.json");
  const state = () => JSON.parse(readFileSync(statePath, "utf8"));
  return {
    repo, state, check,
    start: git(repo, "rev-parse", "HEAD"),
    task: () => state().tasks[ID],
    log: () => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"),
    builds: () => lines(join(scratch, "builds")).map((line) => JSON.parse(line)),
    checkRuns: () => lines(join(scratch, "checks")).length,
    savedRefs: () => git(repo, "for-each-ref", "--format=%(refname)", "refs/afk/attempts").split("\n").filter(Boolean),
    firstSave: () => git(repo, "for-each-ref", "--format=%(refname)", "refs/afk/attempts").split("\n").find((ref) => ref.startsWith(FIRST_SAVE)),
    origin: () => {
      const origin = join(base, "origin.git");
      git(base, "init", "-q", "--bare", "-b", "main", origin);
      git(repo, "remote", "add", "origin", origin);
      return { refs: () => git(origin, "for-each-ref", "--format=%(refname)").split("\n").filter(Boolean), git: (...args) => git(origin, ...args), path: origin };
    },
    startOver: () => {
      rmSync(join(repo, ".afk"), { recursive: true });
      rmSync(join(base, "lanes"), { recursive: true });
      rmSync(join(scratch, "builds"));
      git(repo, "worktree", "prune");
      git(repo, "branch", "-D", `afk/task-${ID}`);
    },
    reset: () => {
      const next = state();
      next.tasks[ID].lifecycle = "pending";
      clearTaskRuntime(next, ID);
      writeFileSync(statePath, JSON.stringify(next));
    },
    run: async (args = {}) => {
      const port = process.env.PORT;
      process.env.PORT = String(await freePort());
      try {
        return await runAuto({
          config: readConfig(repo), root: repo, interactive: false, hostLoad: () => 0, explicitTaskId: ID, integrate,
          dag: { epic: { id: EPIC, title: "Epic" }, branch: "main", tasks: [{ id: ID, title: "Lane", dependsOn: [], body: "" }] },
          ...args,
        });
      } finally {
        if (port === undefined) delete process.env.PORT;
        else process.env.PORT = port;
      }
    },
  };
};

const integrate = async ({ root, task, branch, attempt, onPid }) => {
  const integrationBase = git(root, "rev-parse", "HEAD");
  onPid(null, integrationBase);
  git(root, "merge", "--no-ff", "-q", "-m", `Merge task ${task.id}`, branch);
  return {
    outcome: "passed", integrationBase, head: git(root, "rev-parse", "HEAD"),
    verification: { taskId: task.id, attempt, branch, passed: true, checks: [], checkReruns: [] },
  };
};

test("a lane check that fails on the environment is rerun once on the same tree, and the build is kept", async (t) => {
  const fx = fixture(t, { redRuns: 1, output: UNRELATED_TIMEOUT });
  await fx.run();
  assert.equal(fx.builds().length, 1, "the ticket was built again");
  assert.equal(fx.checkRuns(), 2);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
  const { checks, checkReruns } = fx.task().taskVerification;
  assert.deepEqual(checks.map((check) => check.code), [0]);
  assert.deepEqual(checkReruns.map((rerun) => [rerun.firstCode, rerun.passed, rerun.classification]), [[1, true, "environment"]]);
  assert.match(checkReruns[0].firstOutput, /timed out after 300000ms/);
});

test("an environment failure that repeats fails the attempt after one rerun", async (t) => {
  const fx = fixture(t, { redRuns: 99, output: UNRELATED_TIMEOUT, agent: { maxBuilderRetries: 0 } });
  await fx.run();
  assert.equal(fx.checkRuns(), 2);
  assert.notEqual(fx.task().lifecycle, "passed");
});

for (const [what, output] of [["a code failure", CODE_RED], ["a timeout in a test the lane wrote", OWN_TIMEOUT]])
  test(`${what} is not rerun`, async (t) => {
    const fx = fixture(t, { redRuns: 99, output, agent: { maxBuilderRetries: 0 } });
    await fx.run();
    assert.equal(fx.checkRuns(), 1);
    assert.notEqual(fx.task().lifecycle, "passed");
  });

test("a failed attempt's work is saved under a ref before its worktree is reset, and never counts as verified", async (t) => {
  const fx = fixture(t, { redRuns: 99, output: CODE_RED });
  await fx.run();
  assert.ok(fx.firstSave(), `no ${FIRST_SAVE}* in ${fx.savedRefs()}\n${fx.log()}`);
  assert.equal(git(fx.repo, "show", `${fx.firstSave()}:feature.test.ts`), "89 minutes of work");
  assert.equal(git(fx.repo, "rev-parse", `${fx.firstSave()}^`), fx.start);
  assert.match(fx.log(), new RegExp(`saved builder ${ID} attempt 1's work, unverified, as ${fx.firstSave()}`));
  assert.throws(() => git(fx.repo, "notes", `--ref=refs/notes/afk-verification/${ID}`, "show", fx.firstSave()));
  assert.equal(git(fx.repo, "branch", "--contains", fx.firstSave()), "", "a branch holds the unverified commit");
  assert.throws(() => git(fx.repo, "show", "main:feature.test.ts"), "unverified work reached the epic branch");
});

test("a lane killed at its deadline has its work saved, and its retry starts from a clean tree", async (t) => {
  const fx = fixture(t, { hang: true, agent: { timeoutMs: 3_000 } });
  await fx.run();
  assert.equal(git(fx.repo, "show", `${fx.firstSave()}:feature.test.ts`), "89 minutes of work");
  assert.deepEqual(fx.builds().map((build) => build.foundEarlierWork), [false, false]);
  assert.match(fx.builds()[1].prompt, /you start from a clean tree/);
});

test("work left in a lane that was not saved when it ended is saved before a reset ticket is built again", async (t) => {
  const fx = fixture(t);
  await fx.run({
    builder: async ({ worktree, attempt }) => {
      writeFileSync(join(worktree, "stray.txt"), "kept for a human\n");
      return { outcome: "failed", verification: { attempt, checks: [], wroteOutsideLane: [{ tool: "Write", path: "/elsewhere" }] } };
    },
  });
  assert.deepEqual(fx.savedRefs(), []);
  fx.reset();
  await fx.run();
  assert.equal(git(fx.repo, "show", `${fx.firstSave()}:stray.txt`), "kept for a human");
  assert.equal(fx.task().lifecycle, "passed", fx.log());
});

test("a retry after a failed check starts from the saved work and integrates only what its own checks passed", async (t) => {
  const fx = fixture(t, { redRuns: 1, output: CODE_RED });
  await fx.run();
  const [, retry] = fx.builds();
  assert.equal(retry.foundEarlierWork, true, "the retry started from an empty tree");
  assert.equal(retry.foundDeletedFile, false, "a file the first attempt deleted came back");
  assert.match(retry.prompt, /already holds the finished work of attempt 1/);
  assert.match(retry.prompt, /expected 2, got 3/);
  assert.doesNotMatch(retry.prompt, /clean tree/);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
  assert.deepEqual(git(fx.repo, "ls-tree", "--name-only", "main").split("\n").filter((file) => file.endsWith(".ts") || file.endsWith(".txt")), ["feature.test.ts", "second.txt"]);
  assert.throws(() => git(fx.repo, "merge-base", "--is-ancestor", fx.firstSave(), "main"), "the unverified commit was integrated");
});

test("a protected file that worktree setup changed is not blamed on a retry that starts from saved work", async (t) => {
  const fx = fixture(t, { redRuns: 1, output: CODE_RED, setup: { run: ["echo hooked > AGENTS.md"] } });
  await fx.run();
  assert.equal(fx.builds()[1].foundEarlierWork, true);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
  assert.deepEqual(fx.task().taskVerification.revertedProtected, []);
});

test("an attempt with a reverted protected edit is saved, but its retry starts clean so the revert is reported again", async (t) => {
  const fx = fixture(t, { redRuns: 1, output: CODE_RED, protectedEdit: true });
  await fx.run();
  assert.equal(git(fx.repo, "show", `${fx.firstSave()}:feature.test.ts`), "89 minutes of work");
  assert.equal(fx.builds()[1].foundEarlierWork, false);
  assert.match(fx.builds()[1].prompt, /you start from a clean tree/);
});

test("a lane whose work cannot be saved is left as it is, and does not end the run", async (t) => {
  const fx = fixture(t);
  let worktree;
  await fx.run({
    builder: async (lane) => {
      worktree = lane.worktree;
      mkdirSync(join(worktree, "nested"));
      git(join(worktree, "nested"), "init", "-q");
      return { outcome: "failed", verification: { attempt: lane.attempt, checks: [], wroteOutsideLane: [{ tool: "Write", path: "/elsewhere" }] } };
    },
  });
  fx.reset();
  await fx.run();
  assert.equal(fx.task().lifecycle, "infra_failed", fx.log());
  assert.equal(fx.state().fatal, undefined);
  assert.ok(existsSync(join(worktree, "nested", ".git")), "the unsaved work was reset away");
});

test("a retry that passes forgets the attempt it started from", async (t) => {
  const fx = fixture(t, { redRuns: 1, output: CODE_RED });
  await fx.run();
  assert.equal(fx.task().lifecycle, "passed", fx.log());
  assert.equal(fx.task().retryFrom, undefined);
});

test("a run started over in the same clone does not overwrite the work an earlier run saved", async (t) => {
  const fx = fixture(t, { redRuns: 99, output: CODE_RED, agent: { maxBuilderRetries: 0 } });
  await fx.run();
  const earlier = fx.savedRefs();
  fx.startOver();
  writeFileSync(join(fx.repo, "later.txt"), "main moved on\n");
  git(fx.repo, "add", "-A");
  git(fx.repo, "commit", "-qm", "later");
  await fx.run();
  assert.equal(earlier.length, 1);
  assert.equal(fx.savedRefs().length, 2);
  assert.ok(fx.savedRefs().includes(earlier[0]));
});

test("under pr: each a saved attempt is on origin, and no branch there holds it", async (t) => {
  const fx = fixture(t, { redRuns: 99, output: CODE_RED, pr: "each", agent: { maxBuilderRetries: 0 } });
  const origin = fx.origin();
  await fx.run();
  const saved = fx.firstSave();
  assert.ok(origin.refs().includes(saved), `no ${saved} on origin: ${origin.refs()}\n${fx.log()}`);
  assert.equal(origin.git("show", `${saved}:feature.test.ts`), "89 minutes of work");
  assert.equal(origin.git("branch", "--contains", saved), "");
});

const SECRET_SCAN = "secret-scan.sh";
const GITLEAKS_FOUND = "tests passed\n10:12AM WRN leaks found: 1";
const FAILS_ONCE_RETRIED = "test ! -e second.txt";
const heldBack = (ref) => new RegExp(`did not push ${ref} to origin, so only this machine has it: the secret scan \\S+ has not passed on this work`);
const attemptsOn = (refs) => refs.filter((ref) => ref.startsWith("refs/afk/attempts/"));

for (const [what, options] of [
  ["the secret scan", { checkName: SECRET_SCAN, output: CODE_RED }],
  ["a check whose output is a scanner's finding", { output: GITLEAKS_FOUND }],
])
  test(`under pr: each an attempt that failed ${what} is saved here, not pushed, and the log says why`, async (t) => {
    const fx = fixture(t, { redRuns: 99, pr: "each", agent: { maxBuilderRetries: 0 }, ...options });
    const origin = fx.origin();
    await fx.run();
    assert.equal(git(fx.repo, "show", `${fx.firstSave()}:feature.test.ts`), "89 minutes of work");
    assert.deepEqual(attemptsOn(origin.refs()), []);
    assert.match(fx.log(), heldBack(fx.firstSave()));
  });

test("a retry built on work that failed the secret scan is not pushed either when it stops before the scan", async (t) => {
  const fx = fixture(t, {
    redRuns: 1, output: CODE_RED, pr: "each", agent: { maxBuilderRetries: 1 },
    checkName: SECRET_SCAN, checks: (scan) => [FAILS_ONCE_RETRIED, scan],
  });
  const origin = fx.origin();
  await fx.run();
  assert.equal(fx.builds()[1].foundEarlierWork, true);
  assert.equal(fx.checkRuns(), 1, "the retry reached the scan");
  assert.equal(fx.savedRefs().length, 2);
  assert.deepEqual(attemptsOn(origin.refs()), []);
});

test("a retry that passes the secret scan and fails another check is pushed", async (t) => {
  const fx = fixture(t, {
    redRuns: 1, output: CODE_RED, pr: "each", agent: { maxBuilderRetries: 1 },
    checkName: SECRET_SCAN, checks: (scan) => [scan, FAILS_ONCE_RETRIED],
  });
  const origin = fx.origin();
  await fx.run();
  assert.deepEqual(attemptsOn(origin.refs()), fx.savedRefs().filter((ref) => ref !== fx.firstSave()));
  assert.equal(attemptsOn(origin.refs()).length, 1, fx.log());
});

test("under pr: each work whose secret scan failed at the post-merge gate is not pushed when its lane is rebuilt", async (t) => {
  const fx = fixture(t, { pr: "each" });
  const origin = fx.origin();
  await fx.run({
    integrate: async ({ root, onPid }) => {
      const integrationBase = git(root, "rev-parse", "HEAD");
      onPid(null, integrationBase);
      return {
        outcome: "integration_failed", integrationBase, failureReason: "check failed: gitleaks detect", checkRerun: true, removed: [],
        verification: { passed: false, checks: [{ command: "gitleaks detect", code: 1, output: "leaks found: 1" }], checkReruns: [] },
      };
    },
  });
  assert.equal(fx.task().lifecycle, "integration_failed", fx.log());
  git(fx.task().worktree, "commit", "-q", "--allow-empty", "-m", "a commit on top, which no verification note covers");
  fx.reset();
  await fx.run();
  assert.equal(git(fx.repo, "show", `${fx.firstSave()}:feature.test.ts`), "89 minutes of work");
  assert.deepEqual(attemptsOn(origin.refs()), []);
  assert.match(fx.log(), new RegExp(`did not push ${fx.firstSave()} to origin.*gitleaks detect`));
});

test("under pr: each a rebuild from work whose secret scan failed post-merge is not pushed when it fails another check", async (t) => {
  const fx = fixture(t, { pr: "each", agent: { maxBuilderRetries: 0 } });
  const origin = fx.origin();
  await fx.run({
    integrate: async ({ root, onPid }) => {
      const integrationBase = git(root, "rev-parse", "HEAD");
      onPid(null, integrationBase);
      return {
        outcome: "integration_failed", integrationBase, failureReason: "check failed: gitleaks detect", checkRerun: true, removed: [],
        verification: { passed: false, checks: [{ command: "gitleaks detect", code: 1, output: "leaks found: 1" }], checkReruns: [] },
      };
    },
  });
  git(fx.task().worktree, "commit", "-q", "--allow-empty", "-m", "a commit on top, which no verification note covers");
  writeFileSync(fx.check, `#!/bin/sh\necho "${CODE_RED}" >&2\nexit 1\n`);
  fx.reset();
  await fx.run();
  assert.ok(fx.savedRefs().length >= 2, fx.log());
  assert.deepEqual(attemptsOn(origin.refs()), [], fx.log());
});

test("without pr: each a saved attempt stays in this clone, like the epic branch", async (t) => {
  const fx = fixture(t, { redRuns: 1, output: CODE_RED });
  const origin = fx.origin();
  await fx.run({ epicBase: "main" });
  assert.ok(fx.firstSave());
  assert.deepEqual(origin.refs().filter((ref) => ref.startsWith("refs/afk/")), []);
});

test("a saved attempt that cannot be pushed is logged, and the retry goes on from it", async (t) => {
  const fx = fixture(t, { redRuns: 1, output: CODE_RED, pr: "each" });
  git(fx.repo, "remote", "add", "origin", join(fx.repo, "..", "gone.git"));
  await fx.run();
  assert.match(fx.log(), /could not push refs\/afk\/attempts\/\S+ to origin, so only this machine has it: /);
  assert.equal(fx.builds()[1].foundEarlierWork, true);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
});

test("an epic's saved attempts are deleted here and on origin for the tickets named, and kept for the others", async (t) => {
  const fx = fixture(t, { redRuns: 99, output: CODE_RED, pr: "each", agent: { maxBuilderRetries: 0 } });
  const origin = fx.origin();
  await fx.run();
  const saved = fx.firstSave();
  assert.deepEqual(dropSavedAttempts({ root: fx.repo, epicId: EPIC, ids: ["14", "999"] }), { local: 0, remote: 0, problem: null });
  assert.deepEqual([fx.savedRefs(), origin.refs().includes(saved)], [[saved], true]);
  assert.deepEqual(dropSavedAttempts({ root: fx.repo, epicId: EPIC, ids: [ID] }), { local: 1, remote: 1, problem: null });
  assert.deepEqual([fx.savedRefs(), origin.refs().includes(saved)], [[], false]);
});

const HAND_WORK = { "feature.test.ts": "re-baselined by hand\n", "hand.txt": "kept\n" };
const commitByHand = (fx, files = HAND_WORK) => {
  const { worktree } = createTaskWorktree({ root: fx.repo, id: ID, baseSha: "main" });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(worktree, file), text);
  git(worktree, "add", "-A");
  git(worktree, "commit", "-qm", "by hand");
  return git(worktree, "rev-parse", "HEAD");
};
const branchTip = (fx) => git(fx.repo, "rev-parse", `afk/task-${ID}`);
const recoveryPatch = (fx) => readFileSync(join(fx.repo, ".afk", "recovery", `${ID}-unverified-branch.patch`), "utf8");
const dieBeforeWork = { builder: async ({ attempt }) => ({ outcome: "failed", verification: { attempt, agentExitCode: 1, checks: [] } }) };
const KEPT = `kept unverified branch afk/task-${ID} (1 commits past base); the builder will continue from it`;

test("a restart keeps a hand commit on a task branch, and the next builder continues from it", async (t) => {
  const fx = fixture(t, { agent: { maxBuilderRetries: 0 } });
  await fx.run(dieBeforeWork);
  commitByHand(fx);
  await fx.run();
  assert.ok(fx.log().includes(KEPT), fx.log());
  assert.match(recoveryPatch(fx), /re-baselined by hand/);
  assert.equal(fx.builds().length, 1);
  assert.equal(fx.builds()[0].foundEarlierWork, true, "the builder started from a clean tree");
  assert.match(fx.builds()[0].prompt, /branch already holds 1 commit/);
  assert.doesNotMatch(fx.builds()[0].prompt, /clean tree/);
  assert.equal(fx.checkRuns(), 1);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
  assert.equal(git(fx.repo, "show", "main:hand.txt"), "kept");
  assert.deepEqual([fx.task().retryFrom, fx.task().keptBranch], [undefined, undefined]);
});

test("a kept branch whose lane checks fail is not integrated, and still holds the hand commit", async (t) => {
  const fx = fixture(t, { redRuns: 99, output: CODE_RED, agent: { maxBuilderRetries: 0 } });
  const tip = commitByHand(fx);
  await fx.run();
  assert.equal(fx.task().lifecycle, "failed", fx.log());
  assert.throws(() => git(fx.repo, "show", "main:hand.txt"));
  assert.equal(branchTip(fx), tip);
  assert.equal(readFileSync(join(taskWorktree(fx.repo, ID), "feature.test.ts"), "utf8"), "89 minutes of work\n", "the failed attempt's tree was thrown away");
  await fx.run({ explicitTaskId: null });
  assert.equal(fx.builds().length, 1, "a restart revived a failed task nobody touched");
  fx.reset();
  await fx.run();
  assert.equal(fx.builds()[1].foundEarlierWork, true, "a reset after the failure dropped the hand commit");
});

test("a task branch whose worktree is gone is kept too", async (t) => {
  const fx = fixture(t);
  commitByHand(fx);
  git(fx.repo, "worktree", "remove", "--force", taskWorktree(fx.repo, ID));
  await fx.run();
  assert.ok(fx.log().includes(KEPT), fx.log());
  assert.equal(git(fx.repo, "show", "main:hand.txt"), "kept");
});

test("a retry after a deadline still starts from the kept branch", async (t) => {
  const fx = fixture(t, { hang: true, agent: { timeoutMs: 3_000, maxBuilderRetries: 1 } });
  commitByHand(fx);
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => build.foundEarlierWork), [true, true]);
  assert.doesNotMatch(fx.builds()[1].prompt, /clean tree/);
  assert.equal(git(fx.repo, "show", "main:hand.txt"), "kept");
});

test("a hand commit on top of a lane queued for integration is built and checked before it merges", async (t) => {
  const fx = fixture(t);
  await fx.run(dieBeforeWork);
  commitByHand(fx);
  const state = fx.state();
  state.tasks[ID].lifecycle = "ready_to_integrate";
  state.integrationQueue = [ID];
  writeFileSync(join(fx.repo, ".afk", "state.json"), JSON.stringify(state));
  await fx.run();
  assert.equal(fx.builds().length, 1);
  assert.equal(fx.checkRuns(), 1);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
});

test("a protected edit on a kept branch is reverted and reported, like a builder's own", async (t) => {
  const fx = fixture(t);
  commitByHand(fx, { ...HAND_WORK, "AGENTS.md": "loosened\n" });
  await fx.run();
  assert.equal(git(fx.repo, "show", "main:AGENTS.md"), "rules");
  assert.deepEqual(fx.task().taskVerification.revertedProtected, ["AGENTS.md"]);
});

test("a tip whose own note says its checks do not count is still rebuilt from a clean tree", async (t) => {
  const fx = fixture(t);
  commitByHand(fx);
  const verification = { agentExitCode: 0, producedFiles: ["hand.txt"], checks: [], checksInvalidated: ["package.json"] };
  assert.equal(attachLaneVerification({ worktree: taskWorktree(fx.repo, ID), id: ID, verification }), null);
  await fx.run();
  assert.match(fx.log(), /did not pass its checks; saved its patch, and it will be rebuilt/);
  assert.equal(fx.builds()[0].foundEarlierWork, false);
});

test("a restart while a retry is pending keeps that retry's saved work, not the older kept tip (#168)", async (t) => {
  const fx = fixture(t, { redRuns: 99, output: CODE_RED, agent: { maxBuilderRetries: 0 } });
  const tip = commitByHand(fx);
  await fx.run();
  const saved = fx.task().builderRuns.at(-1).saved;
  assert.ok(saved?.ref, fx.log());
  assert.equal(branchTip(fx), tip);
  const next = fx.state();
  Object.assign(next.tasks[ID], { lifecycle: "pending", retryAt: Date.now(), retryFrom: saved });
  writeFileSync(join(fx.repo, ".afk", "state.json"), JSON.stringify(next));
  writeFileSync(fx.check, "#!/bin/sh\nexit 0\n");
  await fx.run();
  assert.equal(fx.builds().length, 2, fx.log());
  assert.equal(fx.builds()[1].foundEarlierWork, true, fx.log());
  assert.equal(fx.builds()[1].foundDeletedFile, false, "the retry started from the kept tip, not from its saved work");
});
