import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GH_NO_PULLS_ROUTE, ghIssueRoutes, ghRepoRoute, writeConfig } from "./test-helpers.mjs";
import { outsideTicketPaths } from "./lib.mjs";
import { parseEpicBlock } from "./epic-spec.mjs";
import { LEDGER_RELATIVE, addEntry } from "./ledger.mjs";
import {
  EpicBridgeError,
  epicToDag,
  graphShapeHash,
  describeShapeChange,
  effectiveMaxParallel,
  rootWidth,
  criteriaSection,
  protectedPathsNamed,
  checkPaths,
  ticketPaths,
  epicModifiedPaths,
  unrelatedChecks,
  validateEpic,
  featureMapExists,
  epicScopeClashes,
  planReview,
} from "./epic.mjs";
import { freePort } from "./free-port.mjs";

const SPAWNED_CHILD_PORT = String(await freePort());

const config = { defaultChecks: ["npm test"], maxParallel: 5 };

const blockOf = (yaml) => parseEpicBlock(["```yaml", yaml, "```"].join("\n"));

const thrownBy = (fn) => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return assert.fail("expected a refusal, got none");
};

const SPEC = blockOf(`afk:
  version: 1
  branch: feat/203-stripe
  max_parallel: 3
  tasks:
    204:
      depends_on: []
      gate: before
    205:
      depends_on: [204]
    208:
      depends_on: [205]
      checks: [npm run lint:check]`);

const ISSUES = [
  { number: 204, title: "Provision Stripe", state: "OPEN", body: "# 204 body" },
  { number: 205, title: "Checkout session", state: "OPEN", body: "# 205 body" },
  { number: 208, title: "Webhooks", state: "OPEN", body: "# 208 body" },
];

const EPIC = { number: 203, title: "Stripe subscriptions" };

test("epicToDag turns the tasks mapping into the array runAuto takes", () => {
  const dag = epicToDag(SPEC, ISSUES, config, EPIC);
  assert.deepEqual(
    dag.tasks.map((task) => task.id),
    ["204", "205", "208"],
    "keys become string ids, ordered by issue number",
  );
  assert.equal(dag.branch, "feat/203-stripe");
  assert.deepEqual(dag.epic, { id: "203", title: "Stripe subscriptions" });
});

test("epicToDag maps depends_on to dependsOn, as strings", () => {
  const dag = epicToDag(SPEC, ISSUES, config, EPIC);
  const byId = Object.fromEntries(dag.tasks.map((task) => [task.id, task]));
  assert.deepEqual(byId["204"].dependsOn, []);
  assert.deepEqual(byId["205"].dependsOn, ["204"]);
  assert.deepEqual(byId["208"].dependsOn, ["205"]);
});

test("epicToDag maps gate: before onto humanGated and leaves the rest ungated", () => {
  const byId = Object.fromEntries(
    epicToDag(SPEC, ISSUES, config, EPIC).tasks.map((task) => [task.id, task]),
  );
  assert.equal(byId["204"].humanGated, true);
  assert.equal(
    Object.hasOwn(byId["205"], "humanGated"),
    false,
    "an ungated task carries no humanGated key at all",
  );
});

test("epicToDag takes title and body from the child issues, never from the block", () => {
  const byId = Object.fromEntries(
    epicToDag(SPEC, ISSUES, config, EPIC).tasks.map((task) => [task.id, task]),
  );
  assert.equal(byId["205"].title, "Checkout session");
  assert.equal(byId["205"].body, "# 205 body");
});

test("epicToDag resolves checks from the block when present and defaultChecks otherwise", () => {
  const byId = Object.fromEntries(
    epicToDag(SPEC, ISSUES, config, EPIC).tasks.map((task) => [task.id, task]),
  );
  assert.deepEqual(byId["205"].checks, ["npm test"], "absent means defaultChecks");
  assert.deepEqual(
    byId["208"].checks,
    ["npm run lint:check"],
    "the block narrows the gate when it says so",
  );
});

const laneChecksEpic = (laneChecks) => ({
  ...EPIC,
  body: [
    "```yaml",
    "afk:",
    "  version: 1",
    "  branch: feat/203-stripe",
    ...(laneChecks ? [`  laneChecks: ${laneChecks}`] : []),
    "  tasks:",
    "    204:",
    "      depends_on: []",
    "    205:",
    "      depends_on: [204]",
    "      checks: [npm run lint:check]",
    "```",
  ].join("\n"),
  children: ISSUES.slice(0, 2).map((issue) => ({ ...issue, body: "## Acceptance criteria\n\n- [ ] `npm run build:web` passes" })),
});

const validateLaneChecks = (laneChecks, projectConfig) =>
  validateEpic({ epic: laneChecksEpic(laneChecks), config: projectConfig, branchStatus: () => ({ exists: false }) });

const checksByTask = (report) => Object.fromEntries((report.dag?.tasks ?? []).map((task) => [task.id, task.checks]));

const uncheckedBaseline = (report) => report.warnings.filter((warning) => warning.code === "baseline_not_in_lanes");

test("laneChecks: are added to every task, after its own checks: or after defaultChecks", () => {
  const report = validateLaneChecks("[npm run build:web, npm run check:deps]", config);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(checksByTask(report), {
    204: ["npm test", "npm run build:web", "npm run check:deps"],
    205: ["npm run lint:check", "npm run build:web", "npm run check:deps"],
  });
  assert.deepEqual(config.defaultChecks, ["npm test"]);
});

test("a laneChecks: command a task already runs is not run twice", () => {
  assert.deepEqual(checksByTask(validateLaneChecks("[npm test]", config)), {
    204: ["npm test"],
    205: ["npm run lint:check", "npm test"],
  });
});

test("baselineChecks commands no task runs give one warning naming them, and never refuse", () => {
  const baselineChecks = ["npm test", "npm run lint:check", "npm run e2e", "npm run check:deps"];
  const report = validateLaneChecks(null, { ...config, baselineChecks });
  assert.equal(report.ok, true);
  const [warning, ...more] = uncheckedBaseline(report);
  assert.deepEqual(more, []);
  assert.match(warning.message, /`npm run e2e`, `npm run check:deps`/);
  assert.doesNotMatch(warning.message, /npm test|lint:check/);
  assert.match(warning.message, /laneChecks/);
});

test("no baseline warning when some task runs every baselineChecks command, or there are none", () => {
  const baselineChecks = ["npm test", "npm run build:web"];
  assert.deepEqual(uncheckedBaseline(validateLaneChecks("[npm run build:web]", { ...config, baselineChecks })), []);
  assert.deepEqual(uncheckedBaseline(validateLaneChecks(null, config)), []);
  assert.deepEqual(uncheckedBaseline(validateLaneChecks(null, null)), []);
});

test("a criterion may name a baselineChecks command that laneChecks: runs in the lane", () => {
  const projectConfig = { ...config, baselineChecks: ["npm run build:web"] };
  const refused = (report) => report.errors.map((error) => error.code);
  assert.deepEqual(refused(validateLaneChecks(null, projectConfig)), ["whole_suite_in_criteria", "whole_suite_in_criteria"]);
  assert.deepEqual(refused(validateLaneChecks("[npm run build:web]", projectConfig)), []);
});

test("epicToDag defaults allowedPaths to repo-wide advisory scope", () => {
  for (const task of epicToDag(SPEC, ISSUES, config, EPIC).tasks) {
    assert.deepEqual(task.allowedPaths, ["**"]);
  }
});

test("epicToDag carries a ticket's Allowed paths as ticketPaths, and ** when the ticket declares none", () => {
  const issues = ISSUES.map((issue) => (issue.number === 205
    ? { ...issue, body: "# 205 body\n\n## Allowed paths\n- `src/checkout/`\n- `src/stripe.ts`\n\n## Acceptance\n- core/rules.md is untouched\n" }
    : issue));
  const byId = Object.fromEntries(epicToDag(SPEC, issues, config, EPIC).tasks.map((task) => [task.id, task]));
  assert.deepEqual(byId["205"].ticketPaths, ["src/checkout", "src/checkout/**", "src/stripe.ts", "src/stripe.ts/**"]);
  assert.deepEqual(byId["204"].ticketPaths, ["**"]);
  assert.deepEqual(byId["205"].allowedPaths, ["**"]);
});

const declaredPaths = (section) => ticketPaths(`# Ticket\n\n## Allowed paths\n${section}\n\n## Acceptance\n- done\n`)
  .filter((path) => !path.endsWith("/**"));

test("a ticket's Swift files and capitalised folders count as its paths", () => {
  assert.deepEqual(declaredPaths("- `apps/Reader/Sources/PageView.swift`"), ["apps/Reader/Sources/PageView.swift"]);
  assert.deepEqual(declaredPaths("- apps/Reader/Sources/PageView.swift"), ["apps/Reader/Sources/PageView.swift"]);
  assert.deepEqual(declaredPaths("- `apps/CalmReader/**`"), ["apps/CalmReader"]);
  assert.deepEqual(declaredPaths("- `Packages/Reader/**`, `Sources/App/*.swift`"), ["Packages/Reader", "Sources/App/*.swift"]);
  assert.deepEqual(declaredPaths("- `apps/CalmReader`\n- `apps/calm/App/`"), ["apps/CalmReader", "apps/calm/App"]);
});

test("a ticket's Swift extension files and Swift name globs keep their whole name", () => {
  assert.deepEqual(declaredPaths("- `apps/Reader/Sources/View+Extras.swift`"), ["apps/Reader/Sources/View+Extras.swift"]);
  assert.deepEqual(declaredPaths("- `apps/Reader/Sources/Page*.swift`"), ["apps/Reader/Sources/Page*.swift"]);
  assert.deepEqual(declaredPaths("- `apps/Reader/Page*View.swift`, `apps/Reader/Tests/**`"), ["apps/Reader/Page*View.swift", "apps/Reader/Tests"]);
});

test("a ticket's {a,b} glob counts as one path per alternative", () => {
  assert.deepEqual(declaredPaths("`Packages/{HotReload,StatesCanvas}/**`"), ["Packages/HotReload", "Packages/StatesCanvas"]);
  assert.deepEqual(
    declaredPaths("`apps/{calendar,email}/{App,Tests}/**`"),
    ["apps/calendar/App", "apps/calendar/Tests", "apps/email/App", "apps/email/Tests"],
  );
});

test("capitals in prose are still not paths, in a ticket's section or a check command", () => {
  assert.deepEqual(declaredPaths("- `src/lib/**`, for the **Close/Reopen** buttons and Preview/Production"), ["src/lib"]);
  assert.deepEqual(declaredPaths("- `src/lib/**`, only `.swift` files"), ["src/lib"]);
  assert.deepEqual(checkPaths("`apps/Reader/PageView.swift` and `apps/CalmReader/**`"), []);
});

test("a ticket's unquoted capitalised folders and files count beside its quoted ones", () => {
  assert.deepEqual(declaredPaths("- `src/lib/**`\n- apps/CalmReader/"), ["apps/CalmReader", "src/lib"]);
  assert.deepEqual(declaredPaths("- `src/lib/**`\n- apps/CalmReader"), ["apps/CalmReader", "src/lib"]);
  assert.deepEqual(declaredPaths("- `src/lib/**`\n- apps/Reader2/Info.plist"), ["apps/Reader2/Info.plist", "src/lib"]);
  assert.deepEqual(declaredPaths("src/lib/a.ts, Packages/HotReload/, Sources/App/Info.plist."), [
    "Packages/HotReload", "Sources/App/Info.plist", "src/lib/a.ts",
  ]);
});

const strays = (section, files) => outsideTicketPaths(files, { ticketPaths: ticketPaths(`## Allowed paths\n${section}\n`) });

test("a bracketed, grouped or $param path allows itself and not the folder around it", () => {
  for (const path of ["src/app/[id]/page.tsx", "src/app/[[...slug]]/page.tsx", "src/app/(shop)/page.tsx", "src/routes/$id.tsx"]) {
    const sibling = `${path.split("/").slice(0, 2).join("/")}/billing/page.tsx`;
    assert.deepEqual(strays(`- \`${path}\``, [path, sibling]), [sibling], path);
    assert.deepEqual(strays(`- ${path}, the page`, [path, sibling]), [sibling], `unquoted ${path}`);
  }
  assert.deepEqual(strays("- `src/app/[id]/`", ["src/app/[id]/a/b.tsx", "src/app/i/b.tsx"]), ["src/app/i/b.tsx"]);
});

test("a glob in the middle of a path allows only what it matches, at any depth including none", () => {
  const files = ["src/a.test.ts", "src/x/y/b.test.ts", "src/x/y/b.ts"];
  assert.deepEqual(strays("- `src/**/*.test.ts`", files), ["src/x/y/b.ts"]);
  assert.deepEqual(strays("- src/**/*.test.ts", files), ["src/x/y/b.ts"]);
  assert.deepEqual(strays("- `src/**/*`", files), []);
  assert.deepEqual(strays("- `scripts/foo*.mjs`", ["scripts/foobar.mjs", "scripts/bar.mjs"]), ["scripts/bar.mjs"]);
  assert.deepEqual(strays("- `packages/*/src/**`", ["packages/a/src/x/y.ts", "packages/a/test/y.ts"]), ["packages/a/test/y.ts"]);
});

test("a quoted root file with no known extension counts when it leads its line, and not in prose", () => {
  assert.deepEqual(strays("- `Dockerfile`, `go.mod` and `.gitignore`: the build", ["Dockerfile", "go.mod", ".gitignore", "x.js"]), ["x.js"]);
  assert.deepEqual(declaredPaths("- `src/lib/**`, for the `Button` component"), ["src/lib"]);
  assert.deepEqual(ticketPaths("## Allowed paths\n- `none`\n"), ["**"]);
});

test("and/or and Preview/Production are not a ticket's paths, quoted or not", () => {
  for (const words of ["and/or", "Preview/Production"]) {
    assert.deepEqual(declaredPaths(`- \`src/lib/**\`, ${words} the rest`), ["src/lib"], words);
    assert.deepEqual(declaredPaths(`- \`src/lib/**\`, \`${words}\` the rest`), ["src/lib"], `quoted ${words}`);
  }
});

test("a glob, a spaced path or a URL never leaves a cut-off capitalised path", () => {
  assert.deepEqual(declaredPaths("- `src/lib/**`\n- apps/Reader/Page*.plist"), ["apps/Reader/Page*.plist", "src/lib"]);
  assert.deepEqual(declaredPaths("- `src/lib/**`\n- `apps/My Reader/Assets/`"), ["src/lib"]);
  assert.deepEqual(declaredPaths("- `src/lib/**`, see https://example.com/Docs/Guide/"), ["src/lib"]);
});

test("epicToDag carries gate: after through as gateAfter, and never as humanGated", () => {
  const spec = blockOf(`afk:
  version: 1
  branch: feat/203-stripe
  tasks:
    204:
      depends_on: []
    211:
      depends_on: [204]
      gate: after`);
  const issues = [
    { number: 204, title: "Root", state: "OPEN", body: "b" },
    { number: 211, title: "Accept", state: "OPEN", body: "b" },
  ];
  const dag = epicToDag(spec, issues, config, EPIC);
  const gated = dag.tasks.find((task) => task.id === "211");
  assert.equal(gated.gateAfter, true);
  assert.equal(gated.humanGated, undefined);
  assert.equal(dag.tasks.find((task) => task.id === "204").gateAfter, undefined);
});

test("graphShapeHash is unchanged by the gateAfter field until a task actually has one", () => {
  const plain = { tasks: [{ id: "204", dependsOn: [] }] };
  assert.equal(
    graphShapeHash(plain),
    graphShapeHash({ tasks: [{ id: "204", dependsOn: [], gateAfter: false }] }),
    "a false gateAfter is not a shape change",
  );
  assert.notEqual(
    graphShapeHash(plain),
    graphShapeHash({ tasks: [{ id: "204", dependsOn: [], gateAfter: true }] }),
    "losing a gate: after mid-run must be refused like any other shape change",
  );
});

test("epicToDag refuses a task with no child issue, naming the id", () => {
  const error = thrownBy(() => epicToDag(SPEC, ISSUES.slice(0, 2), config, EPIC));
  assert.ok(error instanceof EpicBridgeError);
  assert.match(error.message, /208/);
  assert.equal(error.errors[0].code, "no_child_issue");
});

test("epicToDag refuses a task nothing can gate, naming the id", () => {
  const error = thrownBy(() => epicToDag(SPEC, ISSUES, { maxParallel: 2 }, EPIC));
  assert.ok(error instanceof EpicBridgeError);
  assert.match(error.message, /204|205/);
  assert.equal(error.errors[0].code, "ungateable");
  assert.equal(
    thrownBy(() => epicToDag(SPEC, ISSUES, { defaultChecks: [] }, EPIC)).errors[0].code,
    "ungateable",
    "an explicit empty defaultChecks leaves the lane just as ungated",
  );
});

test("epicToDag reports every bridge problem at once, not just the first", () => {
  const spec = blockOf(`afk:
  version: 1
  branch: feat/x
  tasks:
    204:
      depends_on: []
      gate: after
    205:
      depends_on: [204]
      gate: after`);
  const error = thrownBy(() =>
    epicToDag(spec, [{ number: 204, title: "t", state: "OPEN", body: "" }], { maxParallel: 2 }, EPIC),
  );
  assert.ok(error instanceof EpicBridgeError);
  assert.deepEqual(
    error.errors.map((entry) => `${entry.code}:${entry.taskId}`).sort(),
    ["no_child_issue:205", "ungateable:204", "ungateable:205"],
  );
});

test("the epic's max_parallel caps the project config's maxParallel, and never raises it", () => {
  assert.equal(effectiveMaxParallel({ maxParallel: 5 }, { max_parallel: 3 }), 3);
  assert.equal(effectiveMaxParallel({ maxParallel: 2 }, { max_parallel: 8 }), 2);
  assert.equal(effectiveMaxParallel({ maxParallel: 5 }, {}), 5);
});

test("a config default below the DAG's root width is raised to it, under the core cap", () => {
  const cores = cpus().length;
  const roots = (n) => ({ tasks: Array.from({ length: n }, (_, i) => ({ id: `${101 + i}`, dependsOn: [] })) });
  assert.equal(rootWidth(roots(4)), 4);
  assert.equal(rootWidth({ tasks: [{ id: "1", dependsOn: [] }, { id: "2", dependsOn: ["1"] }] }), 1);
  assert.equal(rootWidth(null), 0);

  assert.equal(effectiveMaxParallel({ maxParallel: 2 }, { max_parallel: null }, roots(4)), 4);
  assert.equal(effectiveMaxParallel({ maxParallel: 5 }, {}, roots(2)), 5);
  assert.equal(effectiveMaxParallel({ maxParallel: 1 }, {}, roots(cores + 8)), cores);
  assert.equal(effectiveMaxParallel({ maxParallel: 5 }, { max_parallel: 2 }, roots(4)), 2);
  assert.equal(effectiveMaxParallel({ maxParallel: 2 }, {}), 2);
});

const shapeDag = (tasks) => ({ tasks });

test("graphShapeHash ignores task order and dependency order", () => {
  const a = shapeDag([
    { id: "204", dependsOn: [] },
    { id: "208", dependsOn: ["204", "205"] },
    { id: "205", dependsOn: ["204"] },
  ]);
  const b = shapeDag([
    { id: "208", dependsOn: ["205", "204"] },
    { id: "205", dependsOn: ["204"] },
    { id: "204", dependsOn: [] },
  ]);
  assert.equal(graphShapeHash(a), graphShapeHash(b));
});

test("graphShapeHash ignores titles, bodies, checks and allowedPaths", () => {
  const before = shapeDag([
    { id: "204", title: "Old title", body: "old", dependsOn: [], checks: ["a"], allowedPaths: ["src/**"] },
  ]);
  const after = shapeDag([
    { id: "204", title: "New title", body: "rewritten", dependsOn: [], checks: ["b", "c"], allowedPaths: ["**"] },
  ]);
  assert.equal(graphShapeHash(before), graphShapeHash(after));
});

test("graphShapeHash changes when a task, an edge or a gate changes", () => {
  const base = shapeDag([
    { id: "204", dependsOn: [] },
    { id: "205", dependsOn: ["204"] },
  ]);
  const hash = graphShapeHash(base);
  assert.notEqual(hash, graphShapeHash(shapeDag([{ id: "204", dependsOn: [] }])), "removal");
  assert.notEqual(
    hash,
    graphShapeHash(
      shapeDag([
        { id: "204", dependsOn: [] },
        { id: "205", dependsOn: ["204"] },
        { id: "206", dependsOn: ["204"] },
      ]),
    ),
    "addition",
  );
  assert.notEqual(
    hash,
    graphShapeHash(shapeDag([{ id: "204", dependsOn: [] }, { id: "205", dependsOn: [] }])),
    "edge removed",
  );
  assert.notEqual(
    hash,
    graphShapeHash(
      shapeDag([
        { id: "204", dependsOn: [], humanGated: true },
        { id: "205", dependsOn: ["204"] },
      ]),
    ),
    "gate flipped",
  );
});

test("graphShapeHash reads a state.dag shape and a live DAG identically", () => {
  const live = shapeDag([
    { id: "204", title: "t", body: "long body", dependsOn: [], checks: ["npm test"], allowedPaths: ["**"] },
  ]);
  const persisted = shapeDag([{ id: "204", title: "t", dependsOn: [] }]);
  assert.equal(graphShapeHash(live), graphShapeHash(persisted));
});

test("describeShapeChange says what changed, not that something changed", () => {
  const before = shapeDag([
    { id: "204", dependsOn: [] },
    { id: "205", dependsOn: ["204"] },
    { id: "207", dependsOn: ["204"] },
  ]);
  const after = shapeDag([
    { id: "204", dependsOn: [], humanGated: true },
    { id: "205", dependsOn: [] },
    { id: "209", dependsOn: ["205"] },
  ]);
  const changes = describeShapeChange(before, after);
  assert.ok(
    changes.some((line) => /task 207 is no longer in the epic/.test(line)),
    `expected a removal line, got:\n${changes.join("\n")}`,
  );
  assert.ok(changes.some((line) => /task 209 was added/.test(line)));
  assert.ok(changes.some((line) => /task 205 now depends on nothing \(was 204\)/.test(line)));
  assert.ok(changes.some((line) => /task 204 is now human-gated/.test(line)));
});

test("describeShapeChange names an acceptance gate that was added or removed", () => {
  const plain = shapeDag([{ id: "204", dependsOn: [] }]);
  const gated = shapeDag([{ id: "204", dependsOn: [], gateAfter: true }]);
  assert.match(describeShapeChange(plain, gated).join("\n"), /task 204 now waits for acceptance/);
  assert.match(describeShapeChange(gated, plain).join("\n"), /task 204 no longer waits for acceptance/);
});

test("describeShapeChange is empty for an unchanged shape", () => {
  const dag = shapeDag([{ id: "204", dependsOn: [] }, { id: "205", dependsOn: ["204"] }]);
  assert.deepEqual(describeShapeChange(dag, dag), []);
});

const withCriteria = (body) => `${body}\n\n## Acceptance criteria\n\n- The binding fires\n`;

const ATLAS_EPIC = {
  number: 255,
  title: "Spec: a fixed, scoped Keymap — keyboard-first Atlas",
  body: [
    "## Solution",
    "",
    "```yaml",
    "afk:",
    "  version: 1",
    "  branch: feat/255-keymap",
    "  max_parallel: 3",
    "  tasks:",
    "    261:",
    "      depends_on: []",
    "      gate: before",
    "    256:",
    "      depends_on: [261]",
    "    257:",
    "      depends_on: [261]",
    "    258:",
    "      depends_on: [261]",
    "    259:",
    "      depends_on: [261, 258]",
    "    260:",
    "      depends_on: [261, 257]",
    "```",
  ].join("\n"),
  children: [
    { number: 261, title: "Keymap: one fixed, scoped table", state: "OPEN", body: withCriteria("261") },
    { number: 256, title: "Shortcut Sheet", state: "OPEN", body: withCriteria("256") },
    { number: 257, title: "Bindings for navigation", state: "OPEN", body: withCriteria("257") },
    { number: 258, title: "Bindings on the open issue", state: "OPEN", body: withCriteria("258") },
    { number: 259, title: "Bindings for the composer", state: "OPEN", body: withCriteria("259") },
    { number: 260, title: "Tooltips", state: "OPEN", body: withCriteria("260") },
  ],
};

const noBranch = () => ({ exists: false });

test("validateEpic raises a config default below the root width, and says so", () => {
  const flat = {
    ...ATLAS_EPIC,
    body: ATLAS_EPIC.body
      .replace("  max_parallel: 3\n", "")
      .replace(/depends_on: \[[^\]]*\]/g, "depends_on: []"),
  };
  const report = validateEpic({
    epic: flat,
    config: { defaultChecks: ["true"], maxParallel: 2 },
    branchStatus: noBranch,
  });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  const expected = Math.min(6, cpus().length);
  assert.equal(report.effectiveMaxParallel, Math.max(2, expected));
  const raised = report.warnings.find((warning) => warning.code === "parallelism_raised");
  assert.ok(raised, "a silently raised lever is a surprise; it must be logged");
  assert.match(raised.message, /raised from 2/);
});

test("validateEpic accepts a well-formed epic and reports depth and blast radius", () => {
  const report = validateEpic({ epic: ATLAS_EPIC, config, branchStatus: noBranch });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  assert.equal(report.branch, "feat/255-keymap");
  assert.equal(report.effectiveMaxParallel, 3);
  assert.match(report.graph, /^256: depth 1, blast radius 0 of 6$/m);
  assert.match(report.graph, /^261: depth 0, blast radius 5 of 6$/m);
  assert.equal(report.dag.tasks.length, 6);
  assert.equal(report.dag.tasks.find((task) => task.id === "261").humanGated, true);
  assert.ok(report.graphShapeHash);
});

test("in worktree mode the plan review reads started tasks from the epic worktree, not the checkout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-plan-review-run-root-"));
  const projectRoot = join(dir, "checkout");
  const runRoot = join(dir, "epic-worktree");
  mkdirSync(projectRoot, { recursive: true });
  mkdirSync(join(runRoot, ".afk"), { recursive: true });
  writeFileSync(
    join(runRoot, ".afk", "state.json"),
    JSON.stringify({ tasks: { 256: { lifecycle: "passed" }, 257: { lifecycle: "passed" } } }),
  );
  const criterion = "every binding is listed on the Shortcut Sheet";
  const epic = { ...ATLAS_EPIC, body: `${ATLAS_EPIC.body}\n\n## Acceptance criteria\n\n- ${criterion}\n` };
  const report = validateEpic({ epic, config, branchStatus: noBranch });
  const finding = {
    kind: "unsatisfied_criterion",
    tasks: ["256", "257"],
    criterion,
    evidence: "#256 lists only the navigation bindings.",
    severity: "warning",
    message: "No task lists the composer bindings on the sheet.",
  };
  let reviewed = 0;
  const exec = async (command) => {
    reviewed += 1;
    const streamPath = command.match(/> '([^']*stream-\d+\.jsonl)'/)[1];
    const text = "```json\n" + JSON.stringify({ findings: [finding] }) + "\n```";
    writeFileSync(streamPath, `${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } })}\n`);
    return { status: 0, stdout: "", stderr: "", timedOut: false };
  };
  const previous = process.env.AFK_PLAN_REVIEW_STORE;
  process.env.AFK_PLAN_REVIEW_STORE = join(dir, "store");
  try {
    const outcome = await planReview({
      root: projectRoot,
      runRoot,
      config,
      epic,
      report,
      runDir: join(dir, "review"),
      quiet: true,
      repo: "owner/repo",
      exec,
    });
    assert.equal(reviewed, 1, "the fake reviewer answered");
    assert.equal(outcome.ok, true, outcome.message);
    assert.equal(outcome.warnings.length, 1);
  } finally {
    if (previous === undefined) delete process.env.AFK_PLAN_REVIEW_STORE;
    else process.env.AFK_PLAN_REVIEW_STORE = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validateEpic refuses a task key that is not an open sub-issue of this epic", () => {
  const epic = {
    ...ATLAS_EPIC,
    children: ATLAS_EPIC.children.map((child) =>
      child.number === 258 ? { ...child, state: "CLOSED" } : child,
    ),
  };
  const report = validateEpic({ epic, config, branchStatus: noBranch });
  assert.equal(report.ok, false);
  const closed = report.errors.find((error) => error.code === "child_closed");
  assert.equal(closed.taskId, "258");
  assert.match(closed.message, /258/);
});

test("validateEpic refuses a task key that belongs to no sub-issue at all", () => {
  const epic = {
    ...ATLAS_EPIC,
    children: ATLAS_EPIC.children.filter((child) => child.number !== 257),
  };
  const report = validateEpic({ epic, config, branchStatus: noBranch });
  assert.equal(report.ok, false);
  assert.ok(
    report.errors.some((error) => error.code === "no_child_issue" && error.taskId === "257"),
  );
});

test("a criterion naming a path builders may edit is not unsatisfiable", () => {
  assert.deepEqual(
    protectedPathsNamed("Add scripts/test-judgement.ts and append it to the `test` script in `package.json`."),
    [],
  );
  assert.deepEqual(
    protectedPathsNamed("append it to the `test` script in `package.json`", {}),
    ["package.json"],
  );
});

test("a criterion naming a path the runner reverts whole is unsatisfiable", () => {
  assert.deepEqual(
    protectedPathsNamed("Pin the dep in `bun.lockb` and note the rule in AGENTS.md."),
    ["AGENTS.md", "bun.lockb"],
  );
  assert.deepEqual(
    protectedPathsNamed("Set `protectedEdits` in .afk-setup/config.yaml"),
    [".afk-setup/config.yaml"],
  );
  assert.deepEqual(
    protectedPathsNamed("Note the rule in `game-blocks/AGENTS.md`, and set word-grid/.afk-setup/config.yaml."),
    ["game-blocks/AGENTS.md", "word-grid/.afk-setup/config.yaml"],
  );
  assert.deepEqual(protectedPathsNamed("Copy docs/AGENTS.md.example."), []);
  assert.deepEqual(protectedPathsNamed("Update app/session/results.tsx and its test."), []);
  assert.deepEqual(protectedPathsNamed(""), []);
});

test("the acceptance criteria are found under the headings tickets actually use", () => {
  assert.match(criteriaSection("## Acceptance criteria\n\n- one\n\n## Notes\n\n- two\n"), /- one/);
  assert.doesNotMatch(criteriaSection("## Acceptance criteria\n\n- one\n\n## Notes\n\n- two\n"), /- two/);
  assert.match(criteriaSection("**Done when** the suite runs it.\n"), /suite runs it/);
  assert.equal(criteriaSection("Just a paragraph about AGENTS.md.\n"), null);
});

test("a present-but-empty criteria heading is no criteria, not an empty string", () => {
  assert.equal(criteriaSection("## Acceptance criteria\n\n"), null);
  assert.equal(criteriaSection("**Done when**\n\n## Notes\n\n- real\n"), null);
});

test("validateEpic refuses a task whose acceptance criteria require a protected path", () => {
  const epic = {
    ...ATLAS_EPIC,
    children: ATLAS_EPIC.children.map((child) =>
      child.number === 257
        ? { ...child, body: "## Acceptance criteria\n\n- The rule is documented in AGENTS.md\n" }
        : child,
    ),
  };
  const report = validateEpic({ epic, config, branchStatus: noBranch });
  assert.equal(report.ok, false);
  const refusal = report.errors.find((error) => error.code === "unsatisfiable_criterion");
  assert.equal(refusal.taskId, "257");
  assert.match(refusal.message, /AGENTS\.md/);
  assert.match(refusal.message, /protectedEdits/);
});

test("a protected path named outside the criteria warns instead of refusing the epic", () => {
  const epic = {
    ...ATLAS_EPIC,
    children: ATLAS_EPIC.children.map((child) =>
      child.number === 257
        ? { ...child, body: "Follow the conventions in AGENTS.md.\n\n## Acceptance criteria\n\n- The sheet opens\n" }
        : child,
    ),
  };
  const report = validateEpic({ epic, config, branchStatus: noBranch });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  const warning = report.warnings.find((entry) => entry.code === "protected_path_named");
  assert.equal(warning.taskId, "257");
  assert.match(warning.message, /AGENTS\.md/);
});

test("a child with no acceptance criteria is a validation error", () => {
  const epic = {
    ...ATLAS_EPIC,
    children: ATLAS_EPIC.children.map((child) =>
      child.number === 257 ? { ...child, body: "Bind j and k in the issue list.\n" } : child,
    ),
  };
  const report = validateEpic({ epic, config, branchStatus: noBranch });
  assert.equal(report.ok, false);
  const refusal = report.errors.find((error) => error.code === "no_acceptance_criteria");
  assert.ok(refusal, JSON.stringify(report.errors, null, 2));
  assert.equal(refusal.taskId, "257");
  assert.match(refusal.message, /257/);
  assert.match(refusal.message, /Acceptance criteria/i);
  assert.match(refusal.message, /Done when/i);
});

test("a child stating criteria under either heading is accepted", () => {
  const bodies = {
    256: "Open the sheet.\n\n**Done when** the sheet opens on `?` and closes on Escape.\n",
    257: "Bind j and k.\n\n## Acceptance criteria\n\n- `j` and `k` move the selection\n",
  };
  const epic = {
    ...ATLAS_EPIC,
    children: ATLAS_EPIC.children.map((child) =>
      bodies[child.number] ? { ...child, body: bodies[child.number] } : child,
    ),
  };
  const withBare = {
    ...epic,
    children: epic.children.map((child) =>
      child.number === 258 ? { ...child, body: "Bind the open issue.\n" } : child,
    ),
  };
  const report = validateEpic({ epic: withBare, config, branchStatus: noBranch });
  const missing = report.errors.filter((error) => error.code === "no_acceptance_criteria");
  assert.deepEqual(missing.map((error) => error.taskId), ["258"], JSON.stringify(report.errors, null, 2));
});

const ESCAPE_HATCH =
  "## Acceptance criteria\n\n- Duplication is accepted with a stated reason or avoided by design\n";

const withChildBody = (number, body) => ({
  ...ATLAS_EPIC,
  children: ATLAS_EPIC.children.map((child) => (child.number === number ? { ...child, body } : child)),
});

test("a top-level or in a criteria bullet is a warning", () => {
  const report = validateEpic({ epic: withChildBody(257, ESCAPE_HATCH), config, branchStatus: noBranch });
  const warning = report.warnings.find((entry) => entry.code === "criterion_escape_hatch");
  assert.ok(warning, JSON.stringify(report.warnings, null, 2));
  assert.equal(warning.taskId, "257");
});

test("an escape-hatch warning never blocks an epic", () => {
  const flagged = validateEpic({ epic: withChildBody(257, ESCAPE_HATCH), config, branchStatus: noBranch });
  const plain = validateEpic({ epic: ATLAS_EPIC, config, branchStatus: noBranch });
  assert.deepEqual(
    flagged.errors.filter((error) => error.code === "criterion_escape_hatch"),
    [],
  );
  assert.equal(flagged.ok, plain.ok, JSON.stringify(flagged.errors, null, 2));
  assert.equal(flagged.ok, true);
  assert.ok(flagged.warnings.some((entry) => entry.code === "criterion_escape_hatch"));
});

test("the escape-hatch message names #169", () => {
  const report = validateEpic({ epic: withChildBody(257, ESCAPE_HATCH), config, branchStatus: noBranch });
  const warning = report.warnings.find((entry) => entry.code === "criterion_escape_hatch");
  assert.ok(warning, JSON.stringify(report.warnings, null, 2));
  assert.match(warning.message, /#169/);
});

test("an or inside inline code does not warn", () => {
  const body = "## Acceptance criteria\n\n- The parser accepts `a or b` as one token\n";
  const report = validateEpic({ epic: withChildBody(257, body), config, branchStatus: noBranch });
  assert.deepEqual(
    report.warnings.filter((entry) => entry.code === "criterion_escape_hatch"),
    [],
  );
  const bare = validateEpic({
    epic: withChildBody(257, "## Acceptance criteria\n\n- The parser accepts a or b as one token\n"),
    config,
    branchStatus: noBranch,
  });
  assert.ok(
    bare.warnings.some((entry) => entry.code === "criterion_escape_hatch"),
    JSON.stringify(bare.warnings, null, 2),
  );
});

test("validateEpic refuses a branch that already exists with divergent history", () => {
  const report = validateEpic({
    epic: ATLAS_EPIC,
    config,
    branchStatus: () => ({ exists: true, divergent: true, sha: "abc1234" }),
  });
  assert.equal(report.ok, false);
  const error = report.errors.find((entry) => entry.code === "branch_divergent");
  assert.match(error.message, /feat\/255-keymap/);
});

test("validateEpic accepts a branch that already exists as a fast-forward of the base", () => {
  const report = validateEpic({
    epic: ATLAS_EPIC,
    config,
    branchStatus: () => ({ exists: true, divergent: false, sha: "abc1234" }),
  });
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.ok(report.warnings.some((warning) => /already exists/.test(warning.message)));
});

test("validateEpic reports a missing afk: block as an error rather than throwing", () => {
  const report = validateEpic({
    epic: { number: 255, title: "t", body: "no block here", children: [] },
    config,
    branchStatus: noBranch,
  });
  assert.equal(report.ok, false);
  assert.equal(report.errors[0].code, "parse");
  assert.match(report.errors[0].message, /no `afk:` block/);
});

test("validateEpic without a project config still does graph math, and warns", () => {
  const report = validateEpic({ epic: ATLAS_EPIC, config: null, branchStatus: noBranch });
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.ok(report.warnings.some((warning) => warning.code === "no_config"));
  assert.match(report.graph, /261: depth 0/);
  assert.equal(report.effectiveMaxParallel, null);
});

test("a config with no `roles:` block warns, and does NOT refuse", () => {
  const report = validateEpic({
    epic: ATLAS_EPIC,
    config: { ...config, roles: undefined },
    branchStatus: noBranch,
  });
  assert.equal(report.ok, true, "a missing roles: block must never refuse a run");
  const warning = report.warnings.find((w) => w.code === "no_roles");
  assert.ok(warning, "the skip has to be said, or nothing ever says it");
  assert.match(warning.message, /afk stack detect/, "it must name the fix");
  assert.ok(!report.warnings.some((w) => w.code === "no_config"),
    "the config exists; this is a different gap");
});

test("an empty `roles:` block warns too — a key with nothing under it grounds nothing", () => {
  const report = validateEpic({
    epic: ATLAS_EPIC,
    config: { ...config, roles: {} },
    branchStatus: noBranch,
  });
  assert.ok(report.warnings.some((w) => w.code === "no_roles"));
});

test("a config WITH roles does not warn about them", () => {
  const report = validateEpic({
    epic: ATLAS_EPIC,
    config: { ...config, roles: { implementer: { always: ["coduo-implement"] } } },
    branchStatus: noBranch,
  });
  assert.ok(!report.warnings.some((w) => w.code === "no_roles"));
});

test("a repo with no feature map warns no_feature_map, and does NOT refuse", () => {
  const report = validateEpic({ epic: ATLAS_EPIC, config, branchStatus: noBranch, hasFeatureMap: false });
  assert.equal(report.ok, true, "a missing feature map must never refuse a run");
  const warning = report.warnings.find((w) => w.code === "no_feature_map");
  assert.ok(warning);
  assert.match(warning.message, /docs\/feature-map\.md/, "it must name the file it looked for");
});

test("a repo with a feature map does not warn about it", () => {
  const report = validateEpic({ epic: ATLAS_EPIC, config, branchStatus: noBranch, hasFeatureMap: true });
  assert.ok(!report.warnings.some((w) => w.code === "no_feature_map"));
});

test("featureMapExists finds a root map and a per-package map, and nothing else", () => {
  const repo = mkdtempSync(join(tmpdir(), "afk-fmap-"));
  try {
    assert.equal(featureMapExists(repo), false);
    mkdirSync(join(repo, "docs"));
    writeFileSync(join(repo, "docs", "other.md"), "");
    assert.equal(featureMapExists(repo), false);
    mkdirSync(join(repo, "game-blocks", "docs"), { recursive: true });
    writeFileSync(join(repo, "game-blocks", "docs", "feature-map.md"), "");
    assert.equal(featureMapExists(repo), true, "coduo-games keeps one map per game");
    rmSync(join(repo, "game-blocks"), { recursive: true });
    writeFileSync(join(repo, "docs", "feature-map.md"), "");
    assert.equal(featureMapExists(repo), true);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

const fixtureRepo = (config) => {
  const repo = mkdtempSync(join(tmpdir(), "afk-epic-"));
  const inRepo = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  assert.equal(inRepo("init", "-b", "main").status, 0);
  inRepo("config", "user.email", "runner@example.test");
  inRepo("config", "user.name", "Runner Test");
  writeFileSync(join(repo, ".gitignore"), ".afk/\ndag.json\n");
  writeConfig(repo, config);
  inRepo("add", ".");
  inRepo("commit", "-m", "base");
  return repo;
};

const dryRun = (repo) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./run.mjs", import.meta.url)), "--task=256", "--dag=dag.json", "--dry-run"],
    { cwd: repo, encoding: "utf8" },
  );

test("--dry-run survives a task that legally omits checks and allowedPaths", () => {
  const repo = fixtureRepo({ maxParallel: 1, defaultChecks: ["npm test"] });
  writeFileSync(
    join(repo, "dag.json"),
    JSON.stringify({
      epic: { id: "255", title: "t" },
      branch: "feat/255",
      tasks: [{ id: 256, title: "Bare", dependsOn: [], body: "b" }],
    }),
  );
  const result = dryRun(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /TypeError/);
  assert.match(result.stdout, /\*\*/, "allowedPaths resolved to repo-wide scope");
  rmSync(repo, { recursive: true, force: true });
});

test("--dry-run refuses an ungateable task by id instead of printing it", () => {
  const repo = fixtureRepo({ maxParallel: 1 });
  writeFileSync(
    join(repo, "dag.json"),
    JSON.stringify({ tasks: [{ id: 256, title: "Bare", dependsOn: [] }] }),
  );
  const result = dryRun(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /256/);
  rmSync(repo, { recursive: true, force: true });
});

const fakeClaudeBin = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-epic-bin-"));
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(
    join(bin, "herdr"),
    '#!/bin/sh\ncase "$1 $2" in "status server") echo "status: running" ;; *) echo "stub herdr: $*" >&2; exit 1 ;; esac\n',
    { mode: 0o755 },
  );
  return bin;
})();

const runAutoIn = (repo, dag, extraArgs = []) => {
  writeFileSync(join(repo, "dag.json"), JSON.stringify(dag));
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./auto.mjs", import.meta.url)), "--dag=dag.json", ...extraArgs],
    {
      cwd: repo,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        ...process.env,
        PORT: SPAWNED_CHILD_PORT,
        PATH: `${fakeClaudeBin}:${process.env.PATH}`,
      },
    },
  );
  return { code: result.status, output: `${result.stdout}\n${result.stderr}` };
};

const stateOf = (repo) =>
  JSON.parse(readFileSync(join(repo, ".afk", "state.json"), "utf8"));

const twoTaskDag = (tasks) => ({
  epic: { id: "255", title: "Keymap" },
  branch: "feat/255-keymap",
  tasks,
});

const RUN_CONFIG = { maxParallel: 1, defaultChecks: ["true"] };

const GATED = { id: "261", title: "Keymap", dependsOn: [], body: "", humanGated: true };

test("a restart whose epic lost a child issue refuses, and names the child", () => {
  const repo = fixtureRepo(RUN_CONFIG);
  const before = twoTaskDag([GATED, { id: "257", title: "Nav", dependsOn: ["261"], body: "" }]);
  const first = runAutoIn(repo, before);
  assert.equal(first.code, 0, first.output);
  const state = stateOf(repo);
  assert.equal(state.graphShapeHash, graphShapeHash(before));
  assert.deepEqual(state.epic, { id: "255", title: "Keymap" });
  assert.equal(state.branch, "feat/255-keymap");

  const second = runAutoIn(repo, twoTaskDag([GATED]));
  assert.equal(second.code, 1);
  assert.match(second.output, /task 257 is no longer in the epic/);
  rmSync(repo, { recursive: true, force: true });
});

test("a restart whose epic is unchanged apart from a title runs on", () => {
  const repo = fixtureRepo(RUN_CONFIG);
  const first = runAutoIn(repo, twoTaskDag([GATED]));
  assert.equal(first.code, 0, first.output);
  const retitled = twoTaskDag([
    { ...GATED, title: "Keymap, renamed after review", body: "rewritten" },
  ]);
  const second = runAutoIn(repo, retitled);
  assert.equal(second.code, 0, second.output);
  rmSync(repo, { recursive: true, force: true });
});

test("epic-wide custom instructions persist and survive a restart that omits them", () => {
  const repo = fixtureRepo(RUN_CONFIG);
  const dag = twoTaskDag([GATED]);
  const first = runAutoIn(repo, dag, [
    "--instructions=This epic touches the payment path; be conservative.",
  ]);
  assert.equal(first.code, 0, first.output);
  assert.match(stateOf(repo).customInstructions, /payment path/);

  const second = runAutoIn(repo, dag);
  assert.equal(second.code, 0, second.output);
  assert.match(stateOf(repo).customInstructions, /payment path/);

  const third = runAutoIn(repo, dag, ["--instructions=Something else"]);
  assert.equal(third.code, 1);
  assert.match(third.output, /refusing to swap them mid-run/);
  rmSync(repo, { recursive: true, force: true });
});

test("custom instructions land where the builder rules still override them", async () => {
  const { implementerPrompt } = await import("./roles.mjs");
  const task = { id: "261", title: "Keymap", allowedPaths: ["**"], checks: ["npm test"] };
  const prompt = implementerPrompt({
    task,
    taskText: "SPEC TEXT",
    customInstructions: "Be conservative with migrations.",
  });
  assert.match(prompt, /Be conservative with migrations\./);
  assert.ok(
    prompt.indexOf("Be conservative with migrations.") <
      prompt.indexOf("These builder rules override any instruction"),
    "the instruction must precede the sentence that governs it",
  );
  assert.equal(
    implementerPrompt({ task, taskText: "SPEC TEXT" }).includes("Epic-wide context"),
    false,
    "no instructions means no extra section at all",
  );
});

test("every CLI still starts when it is reached through a symlinked path", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-symlink-"));
  const link = join(dir, "scripts");
  symlinkSync(fileURLToPath(new URL(".", import.meta.url)), link);
  const cases = [
    ["epic.mjs", /Usage:/],
    ["verifier.mjs", /Usage:/],
    ["ledger.mjs", /Usage:/],
    ["agent-stats.mjs", /No task is running/],
  ];
  for (const [script, expected] of cases) {
    const result = spawnSync(process.execPath, [join(link, script)], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.match(
      `${result.stdout}${result.stderr}`,
      expected,
      `${script} printed nothing through a symlink — its CLI block never ran`,
    );
  }
  rmSync(dir, { recursive: true, force: true });
});

test("validateEpic warns, but does not refuse, when parallelism exceeds this machine's cores", () => {
  const cores = cpus().length;
  const report = validateEpic({
    epic: ATLAS_EPIC,
    config: { defaultChecks: ["true"], maxParallel: cores + 4 },
    branchStatus: noBranch,
  });
  const over = report.warnings.find((warning) => warning.code === "over_subscribed");
  if (report.effectiveMaxParallel > cores) {
    assert.ok(over, "an over-subscribed run must say so");
    assert.match(over.message, new RegExp(`${cores} cores`));
    assert.equal(report.ok, true, "and must still validate");
  } else {
    assert.equal(over, undefined);
  }
});

test("a ledger entry is committed to the branch even with no task verdict behind it", () => {
  const repo = fixtureRepo(RUN_CONFIG);
  addEntry(repo, {
    type: "constraint",
    source: "261",
    appliesTo: ["257"],
    text: "resolve Price by lookup_key",
  });

  const result = runAutoIn(repo, twoTaskDag([GATED]));
  assert.equal(result.code, 0, result.output);

  const log = spawnSync("git", ["log", "--oneline"], { cwd: repo, encoding: "utf8" }).stdout;
  assert.match(log, /afk: record ledger entries/, log);

  const committed = spawnSync("git", ["show", `HEAD:${LEDGER_RELATIVE}`], {
    cwd: repo,
    encoding: "utf8",
  });
  assert.equal(committed.status, 0, "the ignored path was force-added");
  assert.match(committed.stdout, /resolve Price by lookup_key/);
  rmSync(repo, { recursive: true, force: true });
});

test("a second run with an unchanged ledger commits nothing", () => {
  const repo = fixtureRepo(RUN_CONFIG);
  addEntry(repo, { type: "gotcha", source: "261", text: "one" });
  assert.equal(runAutoIn(repo, twoTaskDag([GATED])).code, 0);
  const after = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).stdout.trim();

  assert.equal(runAutoIn(repo, twoTaskDag([GATED])).code, 0);
  assert.equal(
    spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).stdout.trim(),
    after,
    "the tracked, unmodified ledger produced no second commit",
  );
  rmSync(repo, { recursive: true, force: true });
});

test("--runtime never reaches the project's own checks as an environment variable", () => {
  const repo = fixtureRepo({
    maxParallel: 1,
    defaultChecks: ["true"],
    baselineChecks: [`${process.execPath} -e "process.exit(process.env.AFK_RUNTIME?1:0)"`],
  });
  const result = runAutoIn(repo, twoTaskDag([GATED]), ["--runtime=herdr"]);
  assert.equal(result.code, 0, result.output);
  assert.doesNotMatch(result.output, /baseline check failed/, result.output);
  rmSync(repo, { recursive: true, force: true });
});

test("a fatal reaches agent-auto.log, and does not leave its lanes running", () => {
  const repo = fixtureRepo({
    ...RUN_CONFIG,
    worktreeSetup: { link: ["node_modules"] },
  });
  const result = runAutoIn(repo, twoTaskDag([
    { id: "261", title: "Keymap", dependsOn: [], body: "" },
  ]));
  assert.notEqual(result.code, 0, result.output);
  const log = readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");
  assert.match(log, /AUTO: fatal/, log);
  assert.match(log, /node_modules does not exist/, log);
  rmSync(repo, { recursive: true, force: true });
});

test("checkPaths keeps only tokens that look like paths, and finds nothing in a bare command", () => {
  assert.deepEqual(checkPaths("npm test"), []);
  assert.deepEqual(checkPaths("npm run lint:check"), []);
  assert.deepEqual(checkPaths(""), []);
  assert.deepEqual(checkPaths("node src/greet.js"), ["src/greet.js"]);
  assert.deepEqual(checkPaths("node --test test/smoke.test.mjs"), ["test/smoke.test.mjs"]);
  assert.deepEqual(checkPaths("eslint --fix"), []);
  assert.deepEqual(checkPaths("prettier --check README.md"), ["README.md"]);
  assert.deepEqual(checkPaths("vitest run ./test/"), ["test"]);
});

test("checkPaths keeps real paths out of prose and drops the words that only look like them (#145)", () => {
  const noise = [
    "br", "p", ".ts", "feat/merge-search-into-palette", "origin/feat/…",
    "salvage/664-c39db3bd", "projectId/board", "401/403", "null/empty",
    "Close/Reopen", "Preview/Production", "local/staging/prod",
  ];
  const prose = [
    "Render a `<br/>` between rows, and link to `/p/$projectId`.",
    "Only `.ts` files. Branch `feat/merge-search-into-palette`, rebased onto",
    "`origin/feat/merge-search-into-palette`; salvage is `salvage/664-c39db3bd`.",
    "Scope is projectId/board. On 401/403 treat the token as null/empty.",
    "Buttons: Close/Reopen. Environments: Preview/Production, local/staging/prod.",
    "Real work: `src/board/Palette.tsx`, `docs/commands.md`, README.md,",
    "`.github/workflows/ci.yml` and everything under `scripts/fixtures/`.",
  ].join("\n");
  const found = checkPaths(prose);
  for (const word of noise) {
    assert.equal(found.includes(word), false, `${JSON.stringify(word)} survived: ${JSON.stringify(found)}`);
  }
  assert.deepEqual(found, [
    ".github/workflows/ci.yml",
    "README.md",
    "docs/commands.md",
    "scripts/fixtures",
    "src/board/Palette.tsx",
  ]);
  for (const word of noise) assert.deepEqual(checkPaths(word), [], word);
});

test("checkPaths still claims the directories real epics name (#145)", () => {
  assert.deepEqual(checkPaths("Owns `src-tauri/**` and `locales/*.json`."), ["locales", "src-tauri"]);
  assert.deepEqual(checkPaths("Helpers live in `src/lib`."), ["src/lib"]);
  assert.deepEqual(checkPaths("pytest tests/unit"), ["tests/unit"]);
  assert.deepEqual(checkPaths("Move it under src/features/settings"), ["src/features/settings"]);
  assert.deepEqual(checkPaths("vitest run test/unit/"), ["test/unit"]);
  assert.deepEqual(checkPaths("Everything in `scripts/`."), ["scripts"]);
  assert.deepEqual(checkPaths("a `<br/>` and a `/p/$projectId` link"), []);
});

test("checkPaths' directory rule does not let branches, scoped packages, tags or regexes back in (#145)", () => {
  for (const text of ["`origin/`", "`feat/`", "`salvage/`", "`fix/`"]) {
    assert.deepEqual(checkPaths(text), [], `a bare branch prefix: ${text}`);
  }
  assert.deepEqual(checkPaths("`br/`"), [], "a self-closing tag name");
  assert.deepEqual(checkPaths("Upgrade `@tauri-apps/*`."), [], "a scoped package");
  assert.deepEqual(checkPaths("pnpm --filter @app/web test"), []);
  assert.deepEqual(checkPaths("Match `/\\bcargo\\b/` and `/^src\\/lib/`."), [], "out of a regex literal");
  assert.deepEqual(checkPaths("Everything in `scripts/` and `src-tauri/**`."), ["scripts", "src-tauri"]);
});

test("epicModifiedPaths reads the epic's prose and its children, never its own afk: block", () => {
  const epic = {
    body: [
      "Owns: `src/cli.js`, `src/list.js`",
      "```yaml",
      "afk:",
      "  version: 1",
      "  branch: feat/56",
      "  tasks:",
      "    57:",
      "      depends_on: []",
      "      checks: [node src/greet.js]",
      "```",
    ].join("\n"),
    children: [{ number: 57, body: "Update docs/commands.md too." }],
  };
  const paths = epicModifiedPaths(epic);
  assert.deepEqual(paths, ["docs/commands.md", "src/cli.js", "src/list.js"]);
  assert.ok(!paths.includes("src/greet.js"), "the block is the gate, not the work");
});

test("unrelatedChecks names a gate whose every path is outside the epic's work", () => {
  const modified = ["src/cli.js", "src/list.js", "docs/commands.md", "test/smoke.test.mjs"];
  const dag = {
    tasks: [
      { id: "57", checks: ["node src/greet.js"] },
      { id: "58", checks: ["node src/greet.js"] },
    ],
  };
  const [only, ...rest] = unrelatedChecks(dag, modified);
  assert.deepEqual(rest, [], "one entry per distinct command, not per lane");
  assert.equal(only.command, "node src/greet.js");
  assert.deepEqual(only.paths, ["src/greet.js"]);
  assert.deepEqual(only.taskIds, ["57", "58"]);
});

test("unrelatedChecks stays silent without evidence, and when the gate covers the work", () => {
  const modified = ["src/cli.js", "src/list.js"];
  assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["npm test"] }] }, modified), []);
  assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["npm test"] }] }, []), []);
  assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["node src/cli.js"] }] }, modified), []);
  assert.deepEqual(
    unrelatedChecks({ tasks: [{ id: "57", checks: ["node src/greet.js", "node src/cli.js"] }] }, modified),
    [],
  );
  assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["node src/greet.js"] }] }, []), []);
  assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: ["vitest run test/"] }] }, ["test/smoke.test.mjs"]), []);
  assert.deepEqual(unrelatedChecks({ tasks: [{ id: "57", checks: [] }, { id: "58" }] }, modified), []);
  assert.deepEqual(unrelatedChecks(null, modified), []);
});

test("a task's own checks: are judged against its own command, not the project default", () => {
  const modified = ["src/cli.js", "src/list.js"];
  const dag = {
    tasks: [
      { id: "57", checks: ["node src/cli.js"] },
      { id: "58", checks: ["node src/greet.js"] },
    ],
  };
  const found = unrelatedChecks(dag, modified);
  assert.equal(found.length, 1);
  assert.equal(found[0].command, "node src/greet.js");
  assert.deepEqual(found[0].taskIds, ["58"]);
});

test("validateEpic warns when the whole board is gated on a file no lane modifies", () => {
  const epic = {
    number: 56,
    title: "CLI list command",
    body: [
      "Owns: `src/cli.js`, `src/list.js`, `docs/commands.md`, `test/smoke.test.mjs`.",
      "",
      "```yaml",
      "afk:",
      "  version: 1",
      "  branch: feat/56-list",
      "  tasks:",
      "    57:",
      "      depends_on: []",
      "    58:",
      "      depends_on: [57]",
      "```",
    ].join("\n"),
    children: [
      { number: 57, title: "list", state: "OPEN", body: withCriteria("Add `src/list.js`.") },
      { number: 58, title: "wire", state: "OPEN", body: withCriteria("Wire it into `src/cli.js`.") },
    ],
  };
  const report = validateEpic({
    epic,
    config: { defaultChecks: ["node src/greet.js"], maxParallel: 2 },
    branchStatus: noBranch,
  });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  const warning = report.warnings.find((entry) => entry.code === "checks_unrelated");
  assert.ok(warning, "a green board over an untouched file is the whole defect");
  assert.equal(warning.taskId, null);
  assert.match(warning.message, /node src\/greet\.js/);
  assert.match(warning.message, /src\/greet\.js/);
  assert.match(warning.message, /57, 58/);
  assert.match(warning.message, /src\/cli\.js/);
  assert.match(warning.message, /defaultChecks/);
});

test("a gate that names no path never warns, whatever the epic modifies", () => {
  const report = validateEpic({ epic: ATLAS_EPIC, config, branchStatus: noBranch });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  assert.equal(report.warnings.find((entry) => entry.code === "checks_unrelated"), undefined);
});

test("epicScopeClashes names the file two concurrent epics both claim", () => {
  const clashes = epicScopeClashes(
    ["locales/en.json", "src/agents/list.tsx"],
    [{ id: "389", branch: "feat/389", root: "/w/389", paths: ["locales/en.json", "src/compose.tsx"] }],
  );
  assert.equal(clashes.length, 1);
  assert.equal(clashes[0].id, "389");
  assert.deepEqual(clashes[0].paths, ["locales/en.json"]);
  assert.equal(clashes[0].repoWide, false);
});

test("epicScopeClashes stays silent when two epics share no file", () => {
  assert.deepEqual(
    epicScopeClashes(["src/agents/list.tsx"], [{ id: "389", paths: ["src/compose.tsx"] }]),
    [],
  );
});

test("epicScopeClashes treats `**` as claiming everything, not nothing", () => {
  const clashes = epicScopeClashes(["src/agents/list.tsx"], [{ id: "389", paths: ["**"] }]);
  assert.equal(clashes.length, 1);
  assert.equal(clashes[0].repoWide, true);
  const mirrored = epicScopeClashes(["**"], [{ id: "389", paths: ["src/compose.tsx"] }]);
  assert.equal(mirrored.length, 1);
  assert.equal(mirrored[0].repoWide, true);
});

test("epicScopeClashes stays silent when either side names no path at all", () => {
  assert.deepEqual(epicScopeClashes([], [{ id: "389", paths: ["locales/en.json"] }]), []);
  assert.deepEqual(epicScopeClashes(["locales/en.json"], [{ id: "389", paths: [] }]), []);
  assert.deepEqual(epicScopeClashes(["locales/en.json"], []), []);
});

test("epicScopeClashes counts a directory claim against a file inside it", () => {
  const clashes = epicScopeClashes(["locales/en.json"], [{ id: "389", paths: ["locales"] }]);
  assert.equal(clashes.length, 1);
  assert.deepEqual(clashes[0].paths, ["locales/en.json"]);
});

test("validateEpic warns epic_scope_clash naming the file, the other epic and the way out", () => {
  const epic = {
    number: 388,
    title: "Agents pane",
    body: [
      "Add the agents pane and its strings in `locales/en.json`.",
      "```yaml",
      "afk:",
      "  version: 1",
      "  branch: feat/388-agents",
      "  tasks:",
      "    390:",
      "      depends_on: []",
      "```",
    ].join("\n"),
    children: [{ number: 390, title: "strings", state: "OPEN", body: withCriteria("Add `agents.*` to `locales/en.json`.") }],
  };
  const report = validateEpic({
    epic,
    config,
    branchStatus: noBranch,
    liveEpics: [{ id: "389", branch: "feat/389-compose", root: "/w/389", paths: ["locales/en.json"] }],
  });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  const warning = report.warnings.find((entry) => entry.code === "epic_scope_clash");
  assert.ok(warning, "two epics writing one file is the 3am merge conflict");
  assert.equal(warning.taskId, null);
  assert.match(warning.message, /#389/);
  assert.match(warning.message, /locales\/en\.json/);
  assert.match(warning.message, /feat\/389-compose/);
  assert.match(warning.message, /per file/i);
  assert.match(warning.message, /state\.json/);
});

test("validateEpic is silent about scope when no other epic is live", () => {
  const report = validateEpic({ epic: ATLAS_EPIC, config, branchStatus: noBranch });
  assert.equal(report.warnings.find((entry) => entry.code === "epic_scope_clash"), undefined);
});

const HERDR_EPIC = [
  "```yaml",
  "afk:",
  "  version: 1",
  "  branch: feat/900-codex-herdr",
  "  tasks:",
  "    901:",
  "      depends_on: []",
  "```",
].join("\n");

const codexFixture = () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-codex-herdr-"));
  const repo = join(dir, "work");
  const bin = join(dir, "bin");
  const ran = join(dir, "agent-ran");
  mkdirSync(repo, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "gh"), [
    "#!/bin/sh",
    'case "$1 $2" in',
    ...ghIssueRoutes(dir, {
      number: 900, title: "Codex on herdr", body: HERDR_EPIC,
      children: [{ number: 901, title: "Build", body: "## Acceptance criteria\n\n- `file-901.txt` exists.\n" }],
    }),
    ghRepoRoute("owner/e2e"),
    GH_NO_PULLS_ROUTE,
    "esac",
    "exit 0",
  ].join("\n"), { mode: 0o755 });
  for (const cli of ["claude", "codex"])
    writeFileSync(join(bin, cli), `#!/bin/sh\necho ${cli} >> ${JSON.stringify(ran)}\nexit 1\n`, { mode: 0o755 });

  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(repo, {
    maxParallel: 2,
    defaultChecks: ["true"],
    baselineChecks: [],
    agent: { command: "claude", timeoutMs: 30_000 },
  });
  git("add", ".");
  git("commit", "-m", "base");
  return { dir, repo, bin, ran, git };
};

const runEpic = (fx, { backend, extra = [] }) =>
  spawnSync(process.execPath, [
    fileURLToPath(new URL("./epic.mjs", import.meta.url)),
    "epic", "900", "--repo=owner/e2e", ...extra,
  ], {
    cwd: fx.repo,
    encoding: "utf8",
    timeout: 120_000,
    env: {
      ...process.env,
      AFK_BACKEND: backend,
      PATH: `${fx.bin}:${process.env.PATH}`,
      AFK_WORKTREE_ROOT: join(fx.dir, "worktrees"),
      AFK_EPIC_ROOT: join(fx.dir, "epics"),
    },
  });

test("afk-codex refuses --runtime=herdr before a branch or a plan review exists", () => {
  const fx = codexFixture();
  try {
    const result = runEpic(fx, { backend: "codex", extra: ["--runtime=herdr"] });
    assert.notEqual(result.status, 0, "the run must exit non-zero");
    const said = `${result.stdout}${result.stderr}`;
    assert.match(said, /supports only the direct runtime/);
    assert.match(said, /Nothing was created/);
    assert.equal(existsSync(fx.ran), false, `an agent ran: ${existsSync(fx.ran) ? readFileSync(fx.ran, "utf8") : ""}`);
    assert.doesNotMatch(fx.git("branch", "--list").stdout, /codex-herdr/);
    assert.equal(existsSync(join(fx.repo, ".afk", "state.json")), false);
    assert.equal(existsSync(join(fx.repo, ".afk", "plan-review")), false);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test("afk keeps herdr, and afk-codex keeps the direct runtime", () => {
  for (const [backend, extra] of [["claude", ["--runtime=herdr"]], ["codex", ["--runtime=direct"]], ["codex", []]]) {
    const fx = codexFixture();
    try {
      const said = (() => {
        const r = runEpic(fx, { backend, extra });
        return `${r.stdout}${r.stderr}`;
      })();
      assert.doesNotMatch(
        said,
        /supports only the direct runtime/,
        `${backend} ${extra.join(" ") || "(default runtime)"} was refused for the herdr reason`,
      );
      assert.match(said, /EPIC: dashboard port|plan review|VALIDATION|validation/i);
    } finally {
      rmSync(fx.dir, { recursive: true, force: true });
    }
  }
});
