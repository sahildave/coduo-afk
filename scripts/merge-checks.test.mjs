import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./lib.mjs";
import { evaluateMergeChecks, mergeChecksGuard } from "./merge-checks.mjs";

const HEAD = "3f1c2a9b8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a";
const API = "repos/acme/app";
const CONFIG = `${API}/contents/.afk-setup/config.yaml`;
const PULL = `${API}/pulls/12`;
const FILES = `${PULL}/files?per_page=100`;
const STATUSES = `${API}/commits/${HEAD}/status?per_page=100`;
const COMPARE = `${API}/compare/${HEAD}...main`;

const CHECKS = `maxParallel: 3

mergeChecks:
  journeys:
    statuses: [journeys]
  smoke:
    statuses: [smoke/free, smoke/plus]
    describes: "--all"
    paths: [app/, package.json]
    run: start-smoke --ref <branch>
`;
const JOURNEYS = { context: "journeys", state: "success", description: "passed" };
const FREE = { context: "smoke/free", state: "success", description: "12/12 flows (--all)" };
const PLUS = { context: "smoke/plus", state: "success", description: "4/4 flows (--all)" };
const SERVER_ERROR = { fails: "gh: Bad Gateway (HTTP 502)" };
const REVIEWED = { name: "land-pr-review", status: "pass" };
const CI_RUNNING = { name: "ci-green", status: "wait" };
const CI_FINISHED = { name: "ci-green", status: "pass" };

const FULL_PAGE_PADDING = Array.from({ length: 99 }, (_, index) => ({ filename: `docs/padding-${index}.md` }));

const github = ({ base = "main", config = CHECKS, files = ["app/index.tsx"], statuses = [JOURNEYS, FREE, PLUS], mainGained = [], answers = {} } = {}) => {
  const asFiles = (names) => names.map((file) => (typeof file === "string" ? { filename: file } : file));
  const known = {
    ...(config !== null && { [CONFIG]: config }),
    [PULL]: { base: { ref: base, repo: { default_branch: "main" } }, head: { ref: "fix/swipe" } },
    [FILES]: [[...asFiles(files.slice(0, 1)), ...FULL_PAGE_PADDING], asFiles(files.slice(1))],
    [STATUSES]: [{ statuses }],
    [COMPARE]: { files: asFiles(mainGained) },
    ...answers,
  };
  const calls = [];
  const gh = (command) => {
    const asked = /'(repos\/[^']+)'/.exec(command)[1];
    const page = Number(/&page=(\d+)$/.exec(asked)?.[1] ?? 0);
    const path = asked.replace(/&page=\d+$/, "");
    calls.push(path);
    const pages = known[path] ?? { fails: "gh: Not Found (HTTP 404)" };
    const lastPage = (rows) => (Array.isArray(rows[0]) ? [] : { statuses: [] });
    const answer = Array.isArray(pages) ? (page ? pages[page - 1] ?? lastPage(pages) : pages[0]) : pages;
    if (answer.fails) return { status: 1, stdout: "", stderr: answer.fails };
    return { status: 0, stdout: typeof answer === "string" ? answer : JSON.stringify(answer), stderr: "" };
  };
  return { gh, calls };
};

const answerTo = (scenario) => {
  const { gh, calls } = github(scenario);
  return { ...evaluateMergeChecks({ repo: "acme/app", number: 12, head: HEAD, gh }), calls };
};
const passes = (scenario) => {
  const result = answerTo(scenario);
  assert.equal(result.status, "pass", result.evidence);
  return result;
};
const refuses = (status, scenario, ...messages) => {
  const result = answerTo(scenario);
  assert.equal(result.status, status, result.evidence);
  for (const message of messages) assert.match(result.evidence, message);
  return result;
};

const guardWith = ({ scenario, ci, review = REVIEWED }) => mergeChecksGuard({ repo: "acme/app", number: 12, head: HEAD, gh: github(scenario).gh, review, ci });

test("a repo with no config.yaml, or no mergeChecks in it, passes on one read", () => {
  for (const config of [null, "maxParallel: 3\n", "# mergeChecks:\nmaxParallel: 3\n", "land:\n  mergeChecks: no\n"]) {
    assert.deepEqual(passes({ config, statuses: [] }).calls, [CONFIG]);
  }
});

test("a config.yaml broken elsewhere is not parsed unless it has mergeChecks", () => {
  const broken = "roles:\n  - name: x\n    always: {a: 1}\nland: &anchor\n";
  passes({ config: broken, statuses: [] });
  refuses("fail", { config: `${broken}${CHECKS}` }, /could not read \.afk-setup\/config\.yaml on the default branch of acme\/app/);
});

test("a PR that touches no listed path needs only the checks every PR needs", () => {
  passes({ files: ["docs/testing.md", "application/notes.md", "server/package.json"], statuses: [JOURNEYS] });
  refuses("wait", { files: ["docs/testing.md"], statuses: [] }, /journeys: missing/);
});

test("an app PR with every listed status green on its head passes and names them", () => {
  assert.match(passes().evidence, /journeys, smoke\/free, smoke\/plus green at 3f1c2a9b8d7e/);
});

test("an app PR without smoke is refused with the run command for its branch", () => {
  refuses("fail", { statuses: [JOURNEYS] }, /smoke\/free: missing/, /smoke\/plus: missing/, /start-smoke --ref fix\/swipe/, /`gh pr checks 12`/);
});

test("a missing status with no run command says how to start its run; a check with one does not", () => {
  refuses("wait", { statuses: [] }, /Wait until `gh pr checks 12` shows it green, then merge\. If no run is listed there, merge main into fix\/swipe and push to start one\./);
  assert.doesNotMatch(answerTo({ statuses: [JOURNEYS] }).evidence, /push to start one/);
});

test("a listed path counts on a later page of files and as the old name of a rename", () => {
  refuses("fail", { files: ["docs/a.md", "package.json"], statuses: [JOURNEYS] }, /smoke\/free: missing/);
  refuses("fail", { files: [{ filename: "docs/a.tsx", previous_filename: "app/a.tsx" }], statuses: [JOURNEYS] }, /smoke\/free: missing/);
});

test("a partial smoke run is refused although its status is green", () => {
  refuses("fail", { statuses: [JOURNEYS, { ...FREE, description: "1/1 flows" }, PLUS] }, /smoke\/free: green, but .*"--all"/, /start-smoke/);
});

test("a pending smoke waits and does not offer a second run", () => {
  const { evidence } = refuses("wait", { statuses: [JOURNEYS, { ...FREE, state: "pending" }] }, /smoke\/free: pending/, /already going\. Wait/);
  assert.doesNotMatch(evidence, /start-smoke/);
});

test("a failed smoke is named as failed", () => {
  refuses("fail", { statuses: [JOURNEYS, { ...FREE, state: "failure", description: "11/12 flows (--all)" }, PLUS] }, /smoke\/free: failed/, /new commit.*review/, /only if the code did not cause it.*start-smoke/i);
});

test("smoke green on an older head only is refused", () => {
  const older = `${API}/commits/0123456789abcdef0123456789abcdef01234567/status?per_page=100`;
  refuses("fail", { statuses: [JOURNEYS], answers: { [older]: [{ statuses: [JOURNEYS, FREE, PLUS] }] } }, /smoke\/free: missing/, new RegExp(HEAD.slice(0, 12)));
});

const CODE = "0123456789abcdef0123456789abcdef01234567";
const MIDDLE = "89abcdef0123456789abcdef0123456789abcdef";
const BASE = "fedcba9876543210fedcba9876543210fedcba98";
const ALL_GREEN = [JOURNEYS, FREE, PLUS];
const statusesOf = (sha) => `${API}/commits/${sha}/status?per_page=100`;
const commit = (files, ...parents) => ({ files: files.map((file) => (typeof file === "string" ? { filename: file } : file)), parents: parents.map((sha) => ({ sha })) });
const PULL_WITH = (commits) => ({ commits, base: { ref: "main", repo: { default_branch: "main" } }, head: { ref: "fix/swipe" } });
const afterStatusCommit = ({ files = ["docs/progress.md", ".afk-runs/7/ACTION-REQUIRED.md"], parents = [CODE], commits = 2, on = [], before = ALL_GREEN, answers = {} } = {}) => ({
  statuses: on,
  answers: {
    [PULL]: PULL_WITH(commits),
    [`${API}/commits/${HEAD}`]: commit(files, ...parents),
    [statusesOf(CODE)]: [{ statuses: before }],
    ...answers,
  },
});

test("a green run counts when only runner status commits came after it, and the pass names both commits", () => {
  assert.match(passes(afterStatusCommit()).evidence, /journeys, smoke\/free, smoke\/plus green at 0123456789ab, .*runner's status files.*head 3f1c2a9b8d7e/);
  passes(afterStatusCommit({ files: [{ filename: ".afk-runs/7/verification.json", status: "removed" }] }));
});

test("a green run counts across several status commits in a row", () => {
  const middle = { [`${API}/commits/${MIDDLE}`]: commit(["docs/progress/7.md"], CODE), [statusesOf(MIDDLE)]: [{ statuses: [] }] };
  passes(afterStatusCommit({ parents: [MIDDLE], commits: 3, answers: middle }));
});

test("any other file after the green run needs a new run", () => {
  for (const file of ["app/index.tsx", ".afk-setup/config.yaml", ".agents/evidence/7/01.png", "docs/a.md", { filename: ".afk/a.js", previous_filename: "app/a.js" }]) {
    refuses("wait", afterStatusCommit({ files: ["docs/progress.md", file] }), /journeys: missing/);
  }
});

test("a code change under a status commit still needs a new run", () => {
  const middle = { [`${API}/commits/${MIDDLE}`]: commit(["app/index.tsx"], CODE), [statusesOf(MIDDLE)]: [{ statuses: [] }] };
  refuses("wait", afterStatusCommit({ parents: [MIDDLE], commits: 3, answers: middle }), /journeys: missing/);
});

test("a merge from the base after the green run needs a new run", () => {
  refuses("wait", afterStatusCommit({ parents: [CODE, BASE] }), /journeys: missing/);
});

test("a commit that lists no files, or as many as GitHub shows at once, needs a new run", () => {
  refuses("wait", afterStatusCommit({ files: [] }), /journeys: missing/);
  refuses("wait", afterStatusCommit({ files: Array.from({ length: 300 }, (_, i) => `.afk-runs/7/${i}.json`) }), /journeys: missing/);
});

test("a commit or an earlier status that cannot be read needs a new run and is named", () => {
  refuses("wait", afterStatusCommit({ answers: { [`${API}/commits/${HEAD}`]: SERVER_ERROR } }), /journeys: missing.*could not read the files commit 3f1c2a9b8d7e changed.*502/);
  refuses("wait", afterStatusCommit({ answers: { [statusesOf(CODE)]: SERVER_ERROR } }), /journeys: missing.*could not read the commit statuses of 0123456789ab.*502/);
});

test("a red, missing or partial status on the earlier commit needs a new run", () => {
  refuses("wait", afterStatusCommit({ before: [{ ...JOURNEYS, state: "failure" }, FREE, PLUS] }), /journeys: missing/);
  refuses("wait", afterStatusCommit({ before: [FREE, PLUS] }), /journeys: missing/);
  refuses("fail", afterStatusCommit({ before: [JOURNEYS, { ...FREE, description: "1/1 flows" }, PLUS] }), /smoke\/free: missing.*start-smoke/);
});

test("a red status on a later status commit is not skipped to reach an older green one", () => {
  const middle = { [`${API}/commits/${MIDDLE}`]: commit(["docs/progress/7.md"], CODE), [statusesOf(MIDDLE)]: [{ statuses: [{ ...JOURNEYS, state: "failure" }] }] };
  refuses("wait", afterStatusCommit({ parents: [MIDDLE], commits: 3, answers: middle }), /journeys: missing/);
});

test("a red, pending or partial status on the head is never overridden by an older green one", () => {
  refuses("fail", afterStatusCommit({ on: [{ ...JOURNEYS, state: "failure" }] }), /journeys: failed/);
  refuses("wait", afterStatusCommit({ on: [{ ...JOURNEYS, state: "pending" }] }), /journeys: pending/);
  refuses("fail", afterStatusCommit({ on: [JOURNEYS, { ...FREE, description: "1/1 flows" }] }), /not the full run/);
});

test("a run still going on the earlier commit is waited for, not started again", () => {
  const { evidence } = refuses("wait", afterStatusCommit({ before: [JOURNEYS, { ...FREE, state: "pending" }, PLUS] }), /smoke\/free: pending.* at 0123456789ab/);
  assert.doesNotMatch(evidence, /start-smoke/);
});

test("a green status on a commit of the base, before the PR's first, does not count", () => {
  refuses("wait", afterStatusCommit({ commits: 1 }), /journeys: missing/);
});

test("smoke is not offered while an earlier check in the file is unmet", () => {
  const { evidence } = refuses("fail", { statuses: [{ ...JOURNEYS, state: "failure" }] }, /journeys: failed/);
  assert.doesNotMatch(evidence, /start-smoke/);
});

test("a default branch that gained listed paths is merged in and reviewed before smoke", () => {
  for (const statuses of [[JOURNEYS], [JOURNEYS, FREE, PLUS]]) {
    const { evidence } = refuses("fail", { statuses, mainGained: ["docs/a.md", "app/new.tsx"] }, /app\/new\.tsx/, /merge main into fix\/swipe.*push.*review.*wait for journeys.*start-smoke --ref fix\/swipe/is);
    assert.doesNotMatch(evidence, /missing/);
  }
  passes({ mainGained: ["docs/a.md"] });
});

test("a compare cut off at GitHub's 300 files counts as having gained listed paths", () => {
  refuses("fail", { mainGained: Array.from({ length: 300 }, (_, i) => `docs/${i}.md`) }, /merge main into fix\/swipe/i);
});

test("a PR into another branch is not checked", () => {
  passes({ base: "epic/reader", statuses: [] });
});

test("whatever cannot be read refuses the merge and is named", () => {
  refuses("fail", { answers: { [CONFIG]: SERVER_ERROR } }, /could not read .*config\.yaml.*502/s, /could not confirm the checks/);
  refuses("fail", { answers: { [PULL]: SERVER_ERROR } }, /could not read .*base branch/);
  refuses("fail", { answers: { [FILES]: SERVER_ERROR } }, /could not read .*changed files/);
  refuses("fail", { answers: { [COMPARE]: SERVER_ERROR } }, /could not read .*main gained/);
  refuses("fail", { answers: { [STATUSES]: SERVER_ERROR } }, /could not read .*commit statuses/);
});

test("a malformed mergeChecks is refused by loadConfig and on the default branch, with the same reason", () => {
  const root = mkdtempSync(join(tmpdir(), "afk-merge-checks-"));
  try {
    mkdirSync(join(root, ".afk-setup"));
    const load = (config) => {
      writeFileSync(join(root, ".afk-setup", "config.yaml"), config);
      return loadConfig(root);
    };
    assert.deepEqual(Object.keys(load(CHECKS).mergeChecks), ["journeys", "smoke"]);
    for (const [config, reason] of [
      ["mergeChecks: []\n", /`mergeChecks:` must be a mapping/],
      ["mergeChecks:\n  a: x\n", /`mergeChecks\.a` must be a mapping/],
      ["mergeChecks:\n  a:\n    paths: [app/]\n", /`mergeChecks\.a\.statuses` must be a list/],
      ["mergeChecks:\n  a:\n    statuses: []\n", /`mergeChecks\.a\.statuses` must be a list/],
      ["mergeChecks:\n  a:\n    statuses: [a]\n    paths: app/\n", /`mergeChecks\.a\.paths` must be a list/],
      ["mergeChecks:\n  a:\n    statuses: [a]\n    run: true\n", /`mergeChecks\.a\.run` must be text/],
      ["mergeChecks:\n  a:\n    statuses: [a]\n    path: [app/]\n", /unknown key\(s\) under `mergeChecks\.a:`: path/],
    ]) {
      assert.throws(() => load(config), reason);
      refuses("fail", { config }, reason);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the guard names no next step before the review, and still passes a repo with no mergeChecks", () => {
  const guard = (scenario, review) => guardWith({ scenario, review, ci: CI_FINISHED });
  const unreviewed = { name: "land-pr-review", status: "fail" };
  const early = guard({ statuses: [JOURNEYS] }, unreviewed);
  assert.equal(early.status, "wait");
  assert.match(early.evidence, /land-pr-review comes first/);
  assert.doesNotMatch(early.evidence, /start-smoke/);
  assert.equal(guard({ config: null }, unreviewed).status, "pass");
  assert.match(guard({ statuses: [JOURNEYS] }, REVIEWED).evidence, /start-smoke/);
});

test("a missing or failed smoke waits while CI runs, and is refused with the command once CI has finished", () => {
  for (const statuses of [[JOURNEYS], [JOURNEYS, FREE], [JOURNEYS, { ...FREE, state: "failure" }]]) {
    const running = guardWith({ scenario: { statuses }, ci: CI_RUNNING });
    assert.equal(running.status, "wait", running.evidence);
    assert.match(running.evidence, /CI is still running/);
    assert.doesNotMatch(running.evidence, /start-smoke/);
    const finished = guardWith({ scenario: { statuses }, ci: CI_FINISHED });
    assert.equal(finished.status, "fail", finished.evidence);
    assert.match(finished.evidence, /start-smoke --ref fix\/swipe/);
  }
});

test("running CI does not excuse an out of date branch, a partial run or an unreadable answer", () => {
  const partial = { ...FREE, description: "1/1 flows" };
  for (const [scenario, reason] of [
    [{ statuses: [JOURNEYS], mainGained: ["app/new.tsx"] }, /out of date/],
    [{ statuses: [JOURNEYS, partial, PLUS] }, /not the full run/],
    [{ statuses: [JOURNEYS, partial] }, /not the full run.*smoke\/plus: missing/],
    [{ answers: { [STATUSES]: SERVER_ERROR } }, /could not read .*commit statuses/],
  ]) {
    const result = guardWith({ scenario, ci: CI_RUNNING });
    assert.equal(result.status, "fail", result.evidence);
    assert.match(result.evidence, reason);
  }
});
