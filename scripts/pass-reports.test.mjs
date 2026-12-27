import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { renderFixerMarkdown, runFixer, writeFixerReport } from "./fixer.mjs";
import { commitsLandedSince, keptPasses, renderLandedSince, startPass } from "./pass-reports.mjs";
import { reflectionEvidence } from "./reflect.mjs";
import { runVerifier } from "./verifier.mjs";

const EPIC = "318";
const DAG = {
  epic: { id: EPIC, title: "Harbour" },
  tasks: [{ id: "204", title: "Deals", dependsOn: [], checks: ["true"], allowedPaths: ["**"], acceptance: ["a deal keeps its price"] }],
};

const gitIn = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" }).trim();

const commitFile = (root, path, subject) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), `${subject}\n`);
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", subject);
  return gitIn(root, "rev-parse", "HEAD");
};

const epicRepo = (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "afk-passes-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  gitIn(root, "init", "-qb", "main");
  writeFileSync(join(root, ".gitignore"), ".afk/\n");
  commitFile(root, "a.txt", "base");
  return root;
};

const mergeLane = (root, id, { extra = null } = {}) => {
  gitIn(root, "checkout", "-qb", `lane-${id}`);
  commitFile(root, `lane-${id}.txt`, `task ${id}: build it`);
  const added = extra ? commitFile(root, `extra-${id}.txt`, extra) : null;
  gitIn(root, "checkout", "-q", "main");
  gitIn(root, "merge", "-q", "--no-ff", "--no-edit", "-m", `Merge task ${id}: build it`, `lane-${id}`);
  return added;
};

const landedSubjects = (landed) => landed.commits.map((commit) => commit.subject);
const fenced = (value) => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\`\n`;
const reviewing = (summary) => async ({ streamPath }) => {
  writeFileSync(streamPath, fenced({ summary, criteria: [], findings: [], mustFix: [`${summary}: a.txt:1 is wrong`] }));
  return { status: 0 };
};
const fixing = (summary, path) => async ({ root, streamPath }) => {
  commitFile(root, path, `fix: closeout findings for #${EPIC}`);
  writeFileSync(streamPath, fenced({ summary, fixed: [{ id: "F1", detail: summary, files: [path], proof: "true" }], deferred: [] }));
  return { status: 0 };
};
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

test("two closeout and fixer passes in one epic leave both of each report on disk, and name what landed between them", async (t) => {
  const root = epicRepo(t);
  const pass = async (label) => {
    const review = await runVerifier({ root, config: {}, dag: DAG, runAgent: reviewing(`review ${label}`) });
    assert.equal(review.status, "ok", review.problems.join("; "));
    const fix = await runFixer({ root, config: {}, dag: DAG, verifierReport: review, runAgent: fixing(`fix ${label}`, `fix-${label}.txt`) });
    assert.equal(fix.status, "ok", fix.problems.join("; "));
    return { review, fix };
  };
  const one = await pass("one");
  const verifierDir = join(root, ".afk", "verifier", EPIC);
  const fixerDir = join(root, ".afk", "fixer", EPIC);
  const firstBytes = [
    join(verifierDir, "report-1.json"), join(verifierDir, "report-1.md"), join(verifierDir, "review-1.md"), join(fixerDir, "report-1.json"),
  ].map((path) => [path, readFileSync(path, "utf8")]);
  assert.equal(one.review.landedSince, null, "nothing came before the first pass");

  commitFile(root, "docs/progress.md", "afk: update task status (204 passed)");
  const mine = commitFile(root, "hand.txt", "Repair the price by hand");
  const two = await pass("two");

  for (const [path, bytes] of firstBytes) assert.equal(readFileSync(path, "utf8"), bytes, `${path} was overwritten`);
  for (const [dir, summaries] of [[verifierDir, ["review one", "review two"]], [fixerDir, ["fix one", "fix two"]]]) {
    assert.deepEqual([1, 2].map((n) => readJson(join(dir, `report-${n}.json`)).summary), summaries);
    assert.deepEqual(readJson(join(dir, "report.json")), readJson(join(dir, "report-2.json")), "report.json is the latest pass");
  }
  for (const report of [two.review, two.fix]) {
    assert.deepEqual(report.landedSince.commits, [{ sha: mine, subject: "Repair the price by hand" }]);
  }
  assert.equal(two.review.landedSince.since, one.review.head);
  assert.match(readFileSync(join(verifierDir, "report-2.md"), "utf8"), /not the runner's own:\n\n- `[0-9a-f]{12}` `Repair the price by hand`/);
  assert.match(renderFixerMarkdown(two.fix), /Repair the price by hand/);

  const staged = reflectionEvidence(root, EPIC);
  assert.deepEqual(
    staged.map((entry) => entry.name).filter((name) => /^(review|fixes)/.test(name)).sort(),
    ["fixes-1.json", "fixes.json", "review-1.json", "review.json", "review.md"],
  );
  assert.equal(readJson(staged.find((entry) => entry.name === "fixes-1.json").source).summary, "fix one");
});

test("a pass with nothing to fix is numbered too, and a report rewritten after its pass keeps its number", async (t) => {
  const root = epicRepo(t);
  const review = { head: gitIn(root, "rev-parse", "HEAD"), status: "ok", criteria: [], findings: [], mustFix: [] };
  const first = await runFixer({ root, config: {}, dag: DAG, verifierReport: review });
  assert.equal(first.status, "nothing_to_do");
  const second = await runFixer({ root, config: {}, dag: DAG, verifierReport: review });
  writeFixerReport(root, EPIC, { ...second, summary: "reopened" });

  const dir = join(root, ".afk", "fixer", EPIC);
  assert.deepEqual(keptPasses(dir, "report.json"), [1, 2]);
  assert.equal(readJson(join(dir, "report-1.json")).summary, "");
  assert.equal(readJson(join(dir, "report-2.json")).summary, "reopened");
});

test("a report from a runner that did not number passes is kept as pass 1", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-passes-old-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "report.json"), "old report");
  assert.equal(startPass(dir, ["report.json", "review.md"]), 2);
  assert.equal(readFileSync(join(dir, "report-1.json"), "utf8"), "old report");
  assert.equal(existsSync(join(dir, "review-1.md")), false);
});

test("the tenth pass follows the ninth, and other files in the folder are not passes", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-passes-ten-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ["report-2.json", "report-10.json", "report-9.json", "report-block.md", "report-old.json"]) writeFileSync(join(dir, name), "{}");
  assert.deepEqual(keptPasses(dir, "report.json"), [2, 9, 10]);
  assert.equal(startPass(dir, ["report.json"]), 11);
});

test("the runner's own commits are left out, and work a person put on a lane or the branch is named", (t) => {
  const root = epicRepo(t);
  const since = gitIn(root, "rev-parse", "HEAD");
  mergeLane(root, "204");
  mergeLane(root, "205", { extra: "Salvage 205 by hand" });
  commitFile(root, "docs/progress.md", "afk: record ledger entries");
  commitFile(root, "docs/progress.md", "afk: update task status (204 passed, 205 passed)");
  commitFile(root, "swept.txt", `afk: sweep run artefacts for epic ${EPIC}`);
  commitFile(root, "fix.txt", `fix: closeout findings for #${EPIC}`);
  commitFile(root, "direct.txt", "task 205: finish it straight on the branch");
  const landed = commitsLandedSince({ root, since, head: gitIn(root, "rev-parse", "HEAD") });
  assert.deepEqual(landedSubjects(landed).sort(), ["Salvage 205 by hand", "task 205: finish it straight on the branch"]);
});

test("commits git cannot list read as unknown, never as none", (t) => {
  const root = epicRepo(t);
  const landed = commitsLandedSince({ root, since: "aaaa111", head: gitIn(root, "rev-parse", "HEAD") });
  assert.equal(landed.commits, null);
  assert.match(renderLandedSince(landed), /could not be listed: git log aaaa111/);
  assert.match(renderLandedSince({ since: "aaaa111", commits: [] }), /No commits but the runner's own/);
});
