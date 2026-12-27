import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeProgress } from "./lib.mjs";
import { renderTakeOver, takeOverEpic } from "./take-over.mjs";
import { pushSavedAttempt, saveUnverifiedAttempt } from "./worktree.mjs";

const BRANCH = "feat/7-x";
const task = (id, extra = {}) => ({ id, title: `T | ${id}`, dependsOn: [], ...extra });
const DAG = { epic: { id: "7", title: "X" }, tasks: [task("1"), task("2"), task("3", { gateAfter: true })] };

const fixture = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-take-over-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = join(dir, "origin");
  const clone = join(dir, "clone");
  mkdirSync(origin);
  const gitIn = (cwd) => (...args) => {
    const result = spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args], { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const git = gitIn(origin);
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  git("clone", "-q", origin, clone);
  git("checkout", "-q", "-b", BRANCH);
  const status = (lifecycles, message) => {
    writeProgress(origin, DAG, { tasks: Object.fromEntries(Object.entries(lifecycles).map(([id, lifecycle]) => [id, { lifecycle }])) });
    git("add", ".");
    git("commit", "-q", "-m", message);
  };
  const lane = (id, mergeMessage, laneMessage = `task ${id}: T`) => {
    git("checkout", "-q", "-b", `lane-${id}`);
    writeFileSync(join(origin, `file-${id}`), id);
    git("add", ".");
    git("commit", "-q", "-m", laneMessage);
    git("checkout", "-q", BRANCH);
    git("merge", "-q", "--no-ff", "-m", mergeMessage, `lane-${id}`);
  };
  const takeOver = () => takeOverEpic({ root: clone, branch: BRANCH, dag: DAG, baseBranch: "main" });
  const saveOnFirstMachine = ({ id = "2", attempt = 1, baseSha = "main", startsRetry = true, content = `attempt ${attempt}` } = {}) => {
    const machine = join(dir, "first-machine");
    if (!existsSync(machine)) git("clone", "-q", origin, machine);
    const there = gitIn(machine);
    there("config", "user.name", "T");
    there("config", "user.email", "t@example.test");
    there("fetch", "-q", "origin");
    there("checkout", "-q", "-B", "lane", there("rev-parse", baseSha === "main" ? "origin/main" : baseSha));
    writeFileSync(join(machine, "work.txt"), content);
    const saved = saveUnverifiedAttempt({ worktree: machine, baseSha: there("rev-parse", "HEAD"), epicId: "7", id, attempt, dispatch: attempt, startsRetry });
    assert.equal(pushSavedAttempt({ root: machine, saved }), null);
    return saved;
  };
  const firstMachine = (...args) => gitIn(join(dir, "first-machine"))(...args);
  return { git, inClone: gitIn(clone), status, lane, takeOver, saveOnFirstMachine, firstMachine, firstMachinePath: join(dir, "first-machine") };
};

const FLUSH = (text) => `afk: update task status (${text})`;

test("a merged ticket is kept when the runner or a merger agent wrote the merge, or a person salvaged the lane", (t) => {
  const fx = fixture(t);
  fx.lane("1", "Merge branch 'afk/task-1' into feat/7-x");
  fx.lane("2", "Merge task 2: T", "finish it by hand");
  fx.status({ 1: "passed", 2: "passed" }, FLUSH("1 passed, 2 passed"));
  assert.deepEqual(fx.takeOver().tasks, { 1: "passed", 2: "passed" });
});

test("a row that says passed is not enough, and neither is a commit without the row", (t) => {
  const fx = fixture(t);
  fx.lane("1", "Merge task 1: T");
  fx.status({ 1: "pending", 2: "passed" }, FLUSH("2 passed"));
  assert.deepEqual(fx.takeOver().tasks, {});
});

test("a ticket that failed after an earlier merge is built again even if its row was edited back to passed", (t) => {
  const fx = fixture(t);
  fx.lane("1", "Merge task 1: T");
  fx.status({ 1: "failed" }, FLUSH("1 failed"));
  fx.status({ 1: "passed" }, "tidy the table");
  assert.deepEqual(fx.takeOver().tasks, {});
});

test("a task the closeout fixer landed is kept without a merge, and a later failure drops it (#20)", (t) => {
  const fx = fixture(t);
  fx.status({ 1: "integration_failed", 2: "pending" }, FLUSH("1 integration_failed"));
  fx.status({ 1: "passed", 2: "pending" }, FLUSH("1 landed"));
  assert.deepEqual(fx.takeOver().tasks, { 1: "passed" });
  fx.status({ 1: "failed", 2: "pending" }, FLUSH("1 failed"));
  assert.deepEqual(fx.takeOver().tasks, {});
});

test("a no-op is kept only when the runner's own status commit recorded it", (t) => {
  const fx = fixture(t);
  fx.status({ 1: "no-op" }, FLUSH("1 no-op"));
  fx.status({ 1: "no-op", 2: "no-op" }, "edit the table");
  assert.deepEqual(fx.takeOver().tasks, { 1: "no-op" });
});

test("a `gate: after` task is never kept, however finished the branch makes it look", (t) => {
  const fx = fixture(t);
  fx.lane("3", "Merge task 3: T");
  fx.status({ 3: "passed" }, FLUSH("3 passed"));
  const taken = fx.takeOver();
  assert.deepEqual(taken.tasks, {});
  const said = renderTakeOver({ ...taken, dag: DAG, branch: BRANCH }).join("\n");
  assert.match(said, /needs your acceptance, even if you gave it before: #3\./);
  assert.match(said, /built again: #1, #2\./);
});

test("--take-over refuses a branch with no recorded progress, a missing branch, and a different local branch", (t) => {
  const fx = fixture(t);
  assert.match(fx.takeOver().reason, /has no docs\/progress\/7\.md/);
  fx.status({}, FLUSH("1 blocked"));
  fx.inClone("branch", BRANCH, "main");
  assert.match(fx.takeOver().reason, /this clone has its own `feat\/7-x`/);
  fx.inClone("branch", "-D", BRANCH);
  assert.equal(fx.takeOver().ok, true);
  fx.git("checkout", "-q", "main");
  fx.git("branch", "-D", BRANCH);
  assert.match(fx.takeOver().reason, /could not fetch/);
});

test("--take-over starts a ticket from the newest saved attempt that failed a check, never from half-finished work or for a kept ticket", (t) => {
  const fx = fixture(t);
  fx.lane("1", "Merge task 1: T");
  fx.status({ 1: "passed" }, FLUSH("1 passed"));
  fx.saveOnFirstMachine({ id: "1" });
  fx.saveOnFirstMachine({ attempt: 1 });
  const newest = fx.saveOnFirstMachine({ attempt: 2 });
  fx.saveOnFirstMachine({ attempt: 3, startsRetry: false });
  const taken = fx.takeOver();
  assert.deepEqual(taken.saved, { 2: newest });
  assert.equal(fx.inClone("show", `${newest.ref}:work.txt`), "attempt 2");
  assert.match(renderTakeOver({ ...taken, dag: DAG, branch: BRANCH }).join("\n"), /#2 starts from the unverified work of attempt 2, and must pass its checks/);
});

test("--take-over leaves saved work alone when it was built on a merge that never reached origin", (t) => {
  const fx = fixture(t);
  fx.status({ 1: "pending" }, FLUSH("1 blocked"));
  fx.saveOnFirstMachine({ id: "1", startsRetry: false });
  writeFileSync(join(fx.firstMachinePath, "unpushed.txt"), "another ticket");
  fx.firstMachine("add", ".");
  fx.firstMachine("commit", "-q", "-m", "Merge task 1: T");
  const saved = fx.saveOnFirstMachine({ baseSha: "HEAD", content: "the ticket" });
  const taken = fx.takeOver();
  assert.deepEqual(taken.saved, {});
  assert.match(renderTakeOver({ ...taken, dag: DAG, branch: BRANCH }).join("\n"), new RegExp(`#2 starts from zero: .*${saved.ref}`));
});

test("--take-over works before any ticket was pushed when origin holds saved work", (t) => {
  const fx = fixture(t);
  fx.git("checkout", "-q", "main");
  fx.git("branch", "-D", BRANCH);
  assert.match(fx.takeOver().reason, /could not fetch/);
  const saved = fx.saveOnFirstMachine({ id: "1" });
  const taken = fx.takeOver();
  assert.equal(taken.ok, true, taken.reason);
  assert.deepEqual([taken.head, taken.tasks, taken.saved], [fx.inClone("rev-parse", "main"), {}, { 1: saved }]);
  assert.match(renderTakeOver({ ...taken, dag: DAG, branch: BRANCH })[0], /no ticket was pushed, but saved work was/);
});
