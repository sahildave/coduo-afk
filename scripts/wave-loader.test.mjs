import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { normalizeDag } from "./auto.mjs";
import { normalizeId } from "./lib.mjs";
import { auditFindings } from "./plan-review.mjs";
import { waveFrontier } from "./wave-driver.mjs";
import { loadWaveDag, ownsOverlap, readWaveDirectory } from "./wave-loader.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const afk = join(repoRoot, "afk.mjs");
const waveFixture = (name) =>
  fileURLToPath(new URL(`./fixtures/wave/${name}`, import.meta.url));

const DEFAULT_CHECKS = ["swift test"];

const load = (name, options = {}) =>
  readWaveDirectory(waveFixture(name), { defaultChecks: DEFAULT_CHECKS, ...options });

const codesOf = (result) => [...new Set(result.refusals.map((refusal) => refusal.code))].sort();

test("the accepted fixture loads, and every task is shaped as §2 says", () => {
  const result = load("accepted", { waveId: "wave-03" });
  assert.equal(result.ok, true, JSON.stringify(result.refusals, null, 2));
  const { dag } = result;
  assert.deepEqual(dag.epic, {
    id: "wave-03",
    title: "Repo picker",
    body: "# Repo picker\n\nA scaffold nobody cares about.\n",
  });
  assert.equal(dag.branch, "wave-03");
  const byId = Object.fromEntries(dag.tasks.map((task) => [task.id, task]));
  assert.deepEqual(Object.keys(byId).sort(), [
    "task-01-model",
    "task-02-picker",
    "task-03-docs",
  ]);
  assert.deepEqual(byId["task-01-model"].checks, ["swift build"]);
  assert.deepEqual(byId["task-02-picker"].checks, DEFAULT_CHECKS);
  assert.deepEqual(byId["task-02-picker"].allowedPaths, [
    "Sources/Model/Repository.swift",
    "Sources/View/Picker.swift",
  ]);
  assert.deepEqual(byId["task-02-picker"].dependsOn, ["task-01-model"]);
  assert.equal(byId["task-02-picker"].gateAfter, true);
  assert.equal("humanGated" in byId["task-02-picker"], false);
  assert.equal(byId["task-03-docs"].humanGated, true);
  assert.equal("gateAfter" in byId["task-01-model"], false);
  assert.equal(byId["task-01-model"].title, "The repository model");
  assert.ok(byId["task-01-model"].body.startsWith("# The repository model\n"));
  assert.doesNotMatch(byId["task-01-model"].body, /ready-for-agent/);
});

test("GOAL.md's body reaches the DAG, so the reviewer's criterion audit has something to check", () => {
  const { dag } = load("accepted", { waveId: "wave-03" });
  const goal = readFileSync(join(waveFixture("accepted"), "GOAL.md"), "utf8");
  assert.equal(typeof dag.epic.body, "string");
  assert.ok(dag.epic.body.length > 0, "the epic body is empty — GOAL.md was dropped");
  assert.ok(dag.epic.body.startsWith("# Repo picker\n"));
  assert.equal(dag.epic.body, goal.slice(goal.indexOf("# Repo picker")));
  const criterion = "A scaffold nobody cares about.";
  assert.ok(
    auditFindings({
      findings: [{ kind: "unsatisfied_criterion", tasks: [], criterion, message: "m" }],
      dag,
      epicBody: dag.epic.body,
    }).kept.length === 1,
    "a criterion quoted verbatim from GOAL.md must survive the audit",
  );
});

test("the loader's output is something normalizeDag accepts unchanged", () => {
  const { dag } = load("accepted", { waveId: "wave-03" });
  assert.deepEqual(
    normalizeDag(dag, { defaultChecks: ["never used"] }),
    dag,
    "normalizeDag must be a no-op on a loaded wave DAG — if it is not, `--dag=` sees a graph this never printed",
  );
});

test("slug ids survive normalizeId, so the runner needs no change for them", () => {
  for (const id of ["wave-03", "task-07-repo-picker"]) {
    assert.equal(normalizeId(id), id);
  }
  const { dag } = load("accepted", { waveId: "wave-03" });
  for (const task of dag.tasks) assert.equal(normalizeId(task.id), task.id);
});

const TABLE = [
  ["unknown_key", ["unknown_key"]],
  ["missing_key", ["missing_key"]],
  ["id_mismatch", ["id_mismatch"]],
  ["duplicate_id", ["duplicate_id", "id_mismatch"]],
  ["dangling_edge", ["dangling_edge"]],
  ["cycle", ["cycle"]],
  ["owns_empty", ["owns_empty"]],
  ["owns_glob", ["owns_glob"]],
  ["owns_escape", ["owns_escape"]],
  ["owns_root", ["owns_root"]],
  ["owns_collision", ["owns_collision"]],
  ["ungateable", ["ungateable"]],
  ["no_title", ["no_title"]],
  ["no_criteria", ["no_criteria"]],
  ["bad_shape", ["bad_shape"]],
  ["missing_goal", ["missing_goal"]],
];

for (const [fixture, expect] of TABLE) {
  test(`${fixture}: the directory is refused, and the refusal names the file`, () => {
    const result = load(fixture);
    assert.equal(result.ok, false, `${fixture} loaded; it must not`);
    assert.deepEqual(codesOf(result), expect);
    for (const refusal of result.refusals) {
      assert.ok(refusal.file, `${fixture}: a refusal with no file: ${refusal.message}`);
      assert.match(
        refusal.message,
        new RegExp(refusal.file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        `${fixture}: the message must name the file`,
      );
    }
  });
}

test("duplicate_id fires on its own when the ids collide without a stem mismatch", () => {
  const body = "\n\n# T\n\n## Acceptance criteria\n\n- It works.\n";
  const file = (name, id, owns) => ({
    name,
    text: `---\nid: ${id}\nblocked_by: []\nowns:\n  - ${owns}\nstatus: ready-for-agent\n---${body}`,
  });
  const result = loadWaveDag({
    goal: "# Two\n",
    defaultChecks: DEFAULT_CHECKS,
    files: [file("task-01-a.md", "task-01-a", "a.md"), file("task-01-a.md", "task-01-a", "b.md")],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(codesOf(result), ["duplicate_id"]);
});

const rootClaim = (owns) => {
  const body = "\n\n# T\n\n## Acceptance criteria\n\n- It works.\n";
  return loadWaveDag({
    goal: "# Root\n",
    defaultChecks: DEFAULT_CHECKS,
    files: [
      {
        name: "task-01-a.md",
        text: `---\nid: task-01-a\nblocked_by: []\nowns:\n  - ${JSON.stringify(owns)}\nstatus: ready-for-agent\n---${body}`,
      },
    ],
  });
};

test("owns_root refuses every spelling that normalises to the whole repository", () => {
  for (const owns of [".", "./", "", "a/..", "./.", "docs/.."]) {
    const result = rootClaim(owns);
    assert.equal(result.ok, false, `\`${owns}\` loaded; it claims the whole repo`);
    assert.deepEqual(codesOf(result), ["owns_root"], `for owns entry \`${owns}\``);
  }
});

test("owns_root leaves a path that normalises to a real subdirectory alone", () => {
  for (const owns of ["docs/picker.md", "./docs", "Sources/View/../Model", "a/../b"]) {
    assert.equal(rootClaim(owns).ok, true, `\`${owns}\` was refused; it names a real path`);
  }
});

test("owns_escape still owns the entries that leave the repo, and keeps a leading `/`", () => {
  for (const owns of [
    "/etc/passwd",
    "../elsewhere/docs/picker.md",
    "~/notes.md",
    "a/../../b",
    "/",
    "//",
  ]) {
    assert.deepEqual(codesOf(rootClaim(owns)), ["owns_escape"], `for owns entry \`${owns}\``);
  }
});

test("every refusal that is about a key names the key", () => {
  for (const fixture of [
    "unknown_key",
    "missing_key",
    "owns_glob",
    "owns_escape",
    "owns_root",
    "ungateable",
  ]) {
    for (const refusal of load(fixture).refusals) {
      assert.ok(refusal.key, `${fixture}: ${refusal.code} carries no key`);
      assert.match(refusal.message, new RegExp(`\`${refusal.key}\``));
    }
  }
});

test("one malformed file refuses the whole directory", () => {
  const result = load("unknown_key");
  assert.equal(result.ok, false);
  assert.equal("dag" in result, false, "a refused directory yields no partial graph");
  assert.equal(result.refusals.length, 1, "and the refusal is about the one broken file");
  assert.equal(result.refusals[0].file, "task-01-model.md");
});

test("collision is directory-prefix aware, per segment", () => {
  assert.equal(ownsOverlap("Sources/Feature/", "Sources/Feature/View.swift"), true);
  assert.equal(ownsOverlap("Sources/A/", "Sources/B/"), false);
  assert.equal(ownsOverlap("Sources/Feature", "Sources/Feature/"), true);
  assert.equal(ownsOverlap("Sources/Feature", "Sources/FeatureFlags"), false);
  assert.equal(ownsOverlap("docs/picker.md", "docs/picker.md.bak"), false);
  assert.equal(ownsOverlap("./docs/picker.md", "docs/picker.md"), true);
  assert.equal(ownsOverlap("Sources//Model/", "Sources/Model"), true);
  assert.equal(ownsOverlap("Sources/View/../Model/Repo.swift", "Sources/Model/"), true);
  assert.equal(ownsOverlap("./docs/picker.md", "docs/other.md"), false);
});

test("two tasks may share an owned path when one transitively depends on the other", () => {
  assert.equal(load("accepted").ok, true);

  const goal = "# Chain\n";
  const file = (id, blocked, owns) => ({
    name: `${id}.md`,
    text: `---\nid: ${id}\nblocked_by: ${blocked}\nowns:\n  - ${owns}\nstatus: ready-for-agent\n---\n\n# ${id}\n\n## Acceptance criteria\n\n- It works.\n`,
  });
  const chain = loadWaveDag({
    goal,
    defaultChecks: DEFAULT_CHECKS,
    files: [
      file("task-01-a", "[]", "Sources/Shared.swift"),
      file("task-02-b", "[task-01-a]", "Sources/B.swift"),
      file("task-03-c", "[task-02-b]", "Sources/Shared.swift"),
    ],
  });
  assert.equal(chain.ok, true, JSON.stringify(chain.refusals, null, 2));

  const broken = loadWaveDag({
    goal,
    defaultChecks: DEFAULT_CHECKS,
    files: [
      file("task-01-a", "[]", "Sources/Shared.swift"),
      file("task-02-b", "[]", "Sources/B.swift"),
      file("task-03-c", "[task-02-b]", "Sources/Shared.swift"),
    ],
  });
  assert.equal(broken.ok, false);
  assert.deepEqual(codesOf(broken), ["owns_collision"]);
});

test("a project supplying no defaultChecks makes every task without its own ungateable", () => {
  const refused = load("accepted", { defaultChecks: [] });
  assert.equal(refused.ok, false);
  assert.deepEqual(codesOf(refused), ["ungateable"]);
  assert.equal(refused.refusals.length, 2, "the two tasks with no `checks:` of their own");
  assert.equal(
    refused.refusals.some((refusal) => refusal.file === "task-01-model.md"),
    false,
  );
  const { dag } = load("accepted", { waveId: "wave-03" });
  for (const task of normalizeDag(dag, {}).tasks) assert.ok(task.checks.length > 0);
});

test("the core is pure: the same input twice gives a deep-equal graph, and no fixture is touched", () => {
  const before = spawnSync("git", ["status", "--porcelain", "scripts/fixtures/wave"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).stdout;
  const first = load("accepted", { waveId: "wave-03" });
  const second = load("accepted", { waveId: "wave-03" });
  assert.deepEqual(first, second);
  const after = spawnSync("git", ["status", "--porcelain", "scripts/fixtures/wave"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).stdout;
  assert.equal(after, before, "loading a wave directory must write nothing");
});

const runAfk = (...argv) =>
  spawnSync(process.execPath, [afk, ...argv], { cwd: repoRoot, encoding: "utf8" });

test("`afk wave validate --json` prints the DAG and exits 0", () => {
  const result = runAfk("wave", "validate", waveFixture("accepted"), "--json");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const dag = JSON.parse(result.stdout);
  assert.equal(dag.tasks.length, 3);
  assert.equal(dag.branch, "wave");
  for (const task of dag.tasks) assert.ok(task.checks.length > 0, `${task.id} has no checks`);
});

test("`afk wave validate` refuses non-zero and names the code and the file", () => {
  const result = runAfk("wave", "validate", waveFixture("owns_collision"));
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.stderr, "", result.stderr);
  assert.match(result.stdout, /owns_collision/);
  assert.match(result.stdout, /task-03-docs\.md/);
});

test("`afk wave validate` refuses a task that claims the whole repository", () => {
  const result = runAfk("wave", "validate", waveFixture("owns_root"));
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.stderr, "", result.stderr);
  assert.match(result.stdout, /owns_root/);
  assert.match(result.stdout, /task-03-docs\.md/);
});

test("`--json` stays parseable in a repo with no .afk-setup/config.yaml", () => {
  const elsewhere = mkdtempSync(join(tmpdir(), "afk-wave-noconfig-"));
  try {
    const plain = spawnSync(process.execPath, [afk, "wave", "validate", waveFixture("accepted")], {
      cwd: elsewhere,
      encoding: "utf8",
    });
    assert.equal(plain.status, 1, plain.stdout);
    assert.match(plain.stdout, /no \.afk-setup\/config\.yaml/);
    assert.match(plain.stdout, /ungateable/);

    const json = spawnSync(
      process.execPath,
      [afk, "wave", "validate", waveFixture("accepted"), "--json"],
      { cwd: elsewhere, encoding: "utf8" },
    );
    assert.equal(json.status, 1);
    const parsed = JSON.parse(json.stdout);
    assert.equal(parsed.ok, false);
    assert.deepEqual([...new Set(parsed.refusals.map((r) => r.code))], ["ungateable"]);
  } finally {
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

test("`afk wave run` refuses with a reason rather than printing usage", () => {
  const result = runAfk("wave", "run", "tasks/");
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /--base=<branch>/);
  assert.doesNotMatch(result.stdout, /^Usage:$/m);
});

test("`afk wave validate` on a directory that is not one says so", () => {
  const result = runAfk("wave", "validate", join(repoRoot, "docs"));
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /tasks-todo/);
});

const splitFixture = (names) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-wave-split-"));
  cpSync(waveFixture("accepted"), dir, { recursive: true });
  mkdirSync(join(dir, "tasks-done"), { recursive: true });
  for (const name of names) {
    renameSync(join(dir, "tasks-todo", name), join(dir, "tasks-done", name));
  }
  return dir;
};

test("a directory split across tasks-todo/ and tasks-done/ loads, and loads to the same graph", () => {
  const whole = load("accepted", { waveId: "wave-03" });
  const dir = splitFixture(["task-01-model.md"]);
  try {
    const split = readWaveDirectory(dir, { defaultChecks: DEFAULT_CHECKS, waveId: "wave-03" });
    assert.equal(split.ok, true, JSON.stringify(split.refusals, null, 2));
    assert.deepEqual(
      split.dag,
      whole.dag,
      "the graph must be byte-identical whichever side of the split each file sits on",
    );
    assert.deepEqual(
      split.dag.tasks.find((task) => task.id === "task-02-picker").dependsOn,
      ["task-01-model"],
      "the edge must still resolve across the split",
    );
    assert.deepEqual(split.done, ["task-01-model"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("task order survives the split, so a replayed wave picks the same tasks", () => {
  const dir = splitFixture(["task-01-model.md", "task-03-docs.md"]);
  try {
    const split = readWaveDirectory(dir, { defaultChecks: DEFAULT_CHECKS });
    assert.deepEqual(
      split.dag.tasks.map((task) => task.id),
      load("accepted").dag.tasks.map((task) => task.id),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tasks-done wins a resume cut over a stale blocked ledger record", () => {
  const dir = splitFixture(["task-01-model.md"]);
  try {
    const loaded = readWaveDirectory(dir, { defaultChecks: DEFAULT_CHECKS });
    assert.equal(loaded.ok, true, JSON.stringify(loaded.refusals, null, 2));
    assert.deepEqual(
      waveFrontier({
        dag: loaded.dag,
        ledger: { "task-01-model": { outcome: "blocked", attempts: 1 } },
      }),
      ["task-02-picker", "task-03-docs"],
      "a filed task is done even when a prior wave ledger record says blocked",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a directory whose tasks have all been filed still loads with no tasks-todo/ at all", () => {
  const dir = splitFixture(["task-01-model.md", "task-02-picker.md", "task-03-docs.md"]);
  rmSync(join(dir, "tasks-todo"), { recursive: true, force: true });
  try {
    const result = readWaveDirectory(dir, { defaultChecks: DEFAULT_CHECKS });
    assert.equal(result.ok, true, JSON.stringify(result.refusals, null, 2));
    assert.equal(result.dag.tasks.length, 3);
    assert.equal(result.done.length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one file on both sides of the split is duplicate_id, and the message names both directories", () => {
  const dir = splitFixture([]);
  mkdirSync(join(dir, "tasks-done"), { recursive: true });
  cpSync(join(dir, "tasks-todo", "task-01-model.md"), join(dir, "tasks-done", "task-01-model.md"));
  try {
    const result = readWaveDirectory(dir, { defaultChecks: DEFAULT_CHECKS });
    assert.equal(result.ok, false);
    assert.deepEqual(codesOf(result), ["duplicate_id"]);
    assert.match(result.refusals[0].message, /tasks-done\/task-01-model\.md/);
    assert.match(result.refusals[0].message, /tasks-todo\/task-01-model\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("`afk wave validate` marks the filed tasks rather than reporting them as outstanding", () => {
  const dir = splitFixture(["task-01-model.md"]);
  try {
    const result = spawnSync(
      process.execPath,
      [afk, "wave", "validate", dir],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /1 already in tasks-done\//);
    assert.match(result.stdout, /task-01-model \[done\]/);
    assert.doesNotMatch(result.stdout, /task-02-picker \[done\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
