import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeProgress } from "./lib.mjs";
import { renderTakeOver, takeOverEpic } from "./take-over.mjs";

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
  return { git, inClone: gitIn(clone), status, lane, takeOver };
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
