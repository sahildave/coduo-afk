import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { skipAsRoot } from "./test-helpers.mjs";
import { artefactDirsFor, renderSweepLine, sweepRunArtefacts } from "./sweep.mjs";

const gitIn = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], {
    cwd,
    encoding: "utf8",
  });

const put = (root, relative, content = "x\n") => {
  mkdirSync(dirname(join(root, relative)), { recursive: true });
  writeFileSync(join(root, relative), content);
};

const seedRepo = (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-sweep-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  put(root, "src/app.js", "app\n");
  put(root, ".afk-runs/204/verification.json", "{}\n");
  put(root, ".afk-runs/204/integration-verification.json", "{}\n");
  put(root, ".afk-runs/205/verification.json", "{}\n");
  put(root, ".agents/evidence/204/01-home.png", "png\n");
  put(root, ".agents/evidence/204/REPORT.md", "report\n");
  put(root, ".afk-runs/999/verification.json", "{}\n");
  put(root, ".agents/evidence/999/01.png", "png\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "run");
  return root;
};

const tracked = (root) => gitIn(root, "ls-files").trim().split("\n").filter(Boolean).sort();
const headSubject = (root) => gitIn(root, "log", "-1", "--format=%s").trim();

test("the sweep removes this epic's artefacts, both prefixes, and leaves a sibling epic's alone", (t) => {
  const root = seedRepo(t);
  const sweep = sweepRunArtefacts({ root, epicId: "203", ids: ["204", 205] });

  assert.equal(sweep.problem, null);
  assert.deepEqual(sweep.removed.sort(), [
    ".afk-runs/204/integration-verification.json",
    ".afk-runs/204/verification.json",
    ".afk-runs/205/verification.json",
    ".agents/evidence/204/01-home.png",
    ".agents/evidence/204/REPORT.md",
  ]);
  assert.deepEqual(tracked(root), [
    ".afk-runs/999/verification.json",
    ".agents/evidence/999/01.png",
    "src/app.js",
  ]);
  assert.equal(existsSync(join(root, ".afk-runs/204")), false);
  assert.equal(existsSync(join(root, ".agents/evidence/204")), false);
  assert.equal(existsSync(join(root, ".afk-runs/999/verification.json")), true);
  assert.equal(headSubject(root), "afk: sweep run artefacts for epic 203");
  assert.equal(sweep.commit, gitIn(root, "rev-parse", "HEAD").trim());
  assert.equal(gitIn(root, "status", "--porcelain").trim(), "", "the sweep leaves a clean tree");
  assert.match(renderSweepLine(sweep), /swept 5 run artefact file\(s\) in [0-9a-f]{7}\./);
});

test("a second sweep commits nothing: a close re-entered after a crash costs no second commit", (t) => {
  const root = seedRepo(t);
  sweepRunArtefacts({ root, epicId: "203", ids: ["204"] });
  const head = gitIn(root, "rev-parse", "HEAD").trim();

  const again = sweepRunArtefacts({ root, epicId: "203", ids: ["204"] });
  assert.deepEqual(again, { removed: [], commit: null, problem: null });
  assert.equal(gitIn(root, "rev-parse", "HEAD").trim(), head);
  assert.equal(renderSweepLine(again), "no run artefacts to sweep.");
});

test("an epic whose lanes never wrote artefacts sweeps nothing and commits nothing", (t) => {
  const root = seedRepo(t);
  const head = gitIn(root, "rev-parse", "HEAD").trim();
  const sweep = sweepRunArtefacts({ root, epicId: "203", ids: ["777"] });
  assert.deepEqual(sweep, { removed: [], commit: null, problem: null });
  assert.equal(gitIn(root, "rev-parse", "HEAD").trim(), head);
  assert.deepEqual(sweepRunArtefacts({ root, epicId: "203", ids: [] }), { removed: [], commit: null, problem: null });
});

test("the sweep commit is pathspec-limited: work someone else staged is neither swept up nor lost", (t) => {
  const root = seedRepo(t);
  put(root, "src/other.js", "staged by a human\n");
  gitIn(root, "add", "src/other.js");

  const sweep = sweepRunArtefacts({ root, epicId: "203", ids: ["204"] });
  assert.equal(sweep.problem, null);
  const inCommit = gitIn(root, "show", "--name-only", "--format=", "HEAD").trim().split("\n").sort();
  assert.deepEqual(inCommit, [
    ".afk-runs/204/integration-verification.json",
    ".afk-runs/204/verification.json",
    ".agents/evidence/204/01-home.png",
    ".agents/evidence/204/REPORT.md",
  ]);
  assert.equal(gitIn(root, "status", "--porcelain").trim(), "A  src/other.js");
});

test("a commit that fails after `git rm` puts the artefacts back, staged deletions included", { skip: skipAsRoot("root writes to a read-only .git/objects, so the commit does not fail") }, (t) => {
  const root = seedRepo(t);
  const head = gitIn(root, "rev-parse", "HEAD").trim();
  const objects = join(root, ".git", "objects");
  chmodSync(objects, 0o555);
  const sweep = sweepRunArtefacts({ root, epicId: "203", ids: ["204"] });
  chmodSync(objects, 0o755);

  assert.match(sweep.problem, /git commit failed/);
  assert.equal(sweep.commit, null);
  assert.deepEqual(sweep.removed, []);
  assert.equal(gitIn(root, "rev-parse", "HEAD").trim(), head);
  assert.equal(gitIn(root, "status", "--porcelain").trim(), "", "nothing staged, nothing missing");
  assert.equal(existsSync(join(root, ".afk-runs/204/verification.json")), true);
  assert.equal(existsSync(join(root, ".agents/evidence/204/01-home.png")), true);
});

test("a sweep that cannot run reports the problem and leaves the artefacts on the branch", (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-sweep-norepo-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sweep = sweepRunArtefacts({ root, epicId: "203", ids: ["204"] });
  assert.equal(sweep.commit, null);
  assert.match(sweep.problem, /git ls-files failed/);
  assert.match(renderSweepLine(sweep), /could not be swept/);
  assert.equal(renderSweepLine(null), "run artefacts were kept (sweepRunArtefacts: false).");
});

test("evidence committed after the closeout review stays, and the evidence the review read goes (#13)", (t) => {
  const root = seedRepo(t);
  const reviewHead = gitIn(root, "rev-parse", "HEAD").trim();
  put(root, ".agents/evidence/204/unmet-criterion.md", "the only record\n");
  put(root, ".agents/evidence/204/REPORT.md", "rewritten by the fixer\n");
  put(root, ".agents/evidence/204/0*.png", "a name that globs over 01-home.png\n");
  put(root, ".afk-runs/204/late.json", "{}\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix: closeout findings for #203");

  const sweep = sweepRunArtefacts({ root, epicId: "203", ids: ["204"], reviewHead });
  assert.equal(sweep.problem, null);
  assert.deepEqual(tracked(root).filter((file) => file.includes("/204/")), [
    ".agents/evidence/204/0*.png",
    ".agents/evidence/204/REPORT.md",
    ".agents/evidence/204/unmet-criterion.md",
  ]);
  assert.equal(existsSync(join(root, ".agents/evidence/204/unmet-criterion.md")), true);
  assert.equal(existsSync(join(root, ".agents/evidence/204/01-home.png")), false);
  assert.equal(sweep.kept.length, 3);
  assert.match(renderSweepLine(sweep), /swept 4 .* Kept 3 evidence file\(s\) committed after the closeout review: .*unmet-criterion\.md/);

  const again = sweepRunArtefacts({ root, epicId: "203", ids: ["204"], reviewHead });
  assert.equal(again.commit, null);
  assert.equal(again.kept.length, 3);
});

test("a file whose name globs over a kept one is swept alone", (t) => {
  const root = seedRepo(t);
  put(root, ".agents/evidence/204/*.md", "read by the review\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "lane");
  const reviewHead = gitIn(root, "rev-parse", "HEAD").trim();
  put(root, ".agents/evidence/204/late.md", "after the review\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix");
  sweepRunArtefacts({ root, epicId: "203", ids: ["204"], reviewHead });
  assert.deepEqual(tracked(root).filter((file) => file.includes("/204/")), [".agents/evidence/204/late.md"]);
});

test("a review head git cannot find sweeps nothing, because what came after it is unknown", (t) => {
  const root = seedRepo(t);
  const before = tracked(root);
  const sweep = sweepRunArtefacts({ root, epicId: "203", ids: ["204"], reviewHead: "aaaa111" });
  assert.match(sweep.problem, /cannot tell which evidence is newer than the review/);
  assert.deepEqual(tracked(root), before);
});

test("artefact dirs are keyed by id under both prefixes", () => {
  assert.deepEqual(artefactDirsFor(["204"]), [".afk-runs/204/", ".agents/evidence/204/"]);
});
