import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import { runAuto } from "./auto.mjs";
import * as lib from "./lib.mjs";
import { freePort } from "./free-port.mjs";
import { readConfig, writeConfig } from "./test-helpers.mjs";

process.setMaxListeners(60);

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const fakeClaude = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-failure-reasons-bin-"));
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "claude"), 0o755);
  return bin;
})();

const TASK = { id: "790", title: "Lane", dependsOn: [], body: "" };
const DAG = { branch: "main", tasks: [TASK] };

const makeRepo = (t, config = {}) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-failure-reasons-")));
  const repo = join(base, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t.t");
  git(repo, "config", "user.name", "t");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeFileSync(join(repo, "a.txt"), "hi\n");
  writeConfig(repo, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [], ...config });
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  const before = process.env.AFK_WORKTREE_ROOT;
  process.env.AFK_WORKTREE_ROOT = join(base, "lanes");
  t.after(() => {
    if (before === undefined) delete process.env.AFK_WORKTREE_ROOT;
    else process.env.AFK_WORKTREE_ROOT = before;
    rmSync(base, { recursive: true, force: true });
  });
  return repo;
};

const runIn = async (repo, args) => {
  const previousPath = process.env.PATH;
  const previousPort = process.env.PORT;
  process.env.PATH = `${fakeClaude}:${previousPath}`;
  process.env.PORT = String(await freePort());
  try {
    return await runAuto({ config: readConfig(repo), root: repo, interactive: false, ...args });
  } finally {
    process.env.PATH = previousPath;
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
  }
};

const logOf = (repo) => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");
const noIntegration = async () => { throw new Error("no lane should reach integration"); };

test("a builder attempt red on `swift test` names it, and its exit code, in the retry and give-up lines (#79)", async (t) => {
  const repo = makeRepo(t);
  const builder = async ({ attempt }) => ({
    outcome: "failed",
    verification: {
      attempt,
      checks: [
        { command: "swiftlint --strict", code: 0, output: "" },
        { command: "swift test", code: 1, output: "error: 1 test failed" },
      ],
    },
  });
  await runIn(repo, { dag: DAG, explicitTaskId: "790", builder, integrate: noIntegration });
  const log = logOf(repo);
  assert.match(log, /AUTO: builder 790 failed — check failed: swift test \(exit 1\); retrying with a fresh agent process\./, log);
  assert.match(log, /AUTO: builder 790 failed after 1 retry — check failed: swift test \(exit 1\)\./, log);
});

test("a builder that failed with no red check gets no invented reason (#79)", async (t) => {
  const repo = makeRepo(t);
  const builder = async ({ attempt }) => ({ outcome: "failed", verification: { attempt, checks: [] } });
  await runIn(repo, { dag: DAG, explicitTaskId: "790", builder, integrate: noIntegration });
  const log = logOf(repo);
  assert.match(log, /AUTO: builder 790 failed; retrying with a fresh agent process\./, log);
  assert.match(log, /AUTO: builder 790 failed after 1 retry\.$/m, log);
});

test("the failure reason reuses checkFailureReason: a timeout is named as one, with no exit code (#79)", () => {
  assert.equal(
    lib.builderFailureReason({ checks: [{ command: "swift test", code: 124, timedOut: true, timeoutMs: 300_000 }] }),
    "check timed out after 300s: swift test",
  );
  assert.equal(lib.builderFailureReason({ checks: [{ command: "cargo test", skipped: true, code: null }] }), null);
  assert.equal(lib.builderFailureReason({ checks: [{ command: "npm test", code: null }] }), "check failed: npm test");
  assert.equal(lib.builderFailureReason(undefined), null);
});

const swiftlintOutput = [
  "Linting Swift files in current working directory",
  "/w/Sources/App/Store.swift:12:5: error: Force Cast Violation: Force casts should be avoided (force_cast)",
  ...Array.from({ length: 40 }, (_, i) =>
    `/w/Sources/App/View${i}.swift:${i + 1}:1: warning: Line Length Violation: Line should be 120 characters or less (line_length)`),
  "Done linting! Found 41 violations, 1 serious in 41 files.",
].join("\n");

test("the baseline excerpt keeps a `: error:` line that sits above the tail (#79)", () => {
  const { failures, tail } = lib.baselineExcerpt(swiftlintOutput);
  assert.deepEqual(failures, [
    "/w/Sources/App/Store.swift:12:5: error: Force Cast Violation: Force casts should be avoided (force_cast)",
  ]);
  assert.equal(tail.length, 25);
  assert.equal(tail.at(-1), "Done linting! Found 41 violations, 1 serious in 41 files.");
});

test("the baseline excerpt keeps TAP `not ok` lines, then `: error:` lines, capped at 20 (#79)", () => {
  const output = [
    "ok 1 - fine",
    "not ok 2 - broken",
    "/w/Tests/AppTests.swift:9: error: -[AppTests testX] : XCTAssertEqual failed",
    ...Array.from({ length: 30 }, (_, i) => `/w/a${i}.swift:1:1: error: cannot find 'x' in scope`),
  ].join("\n");
  const { failures } = lib.baselineExcerpt(output);
  assert.equal(failures.length, 20);
  assert.equal(failures[0], "not ok 2 - broken");
  assert.match(failures[1], /XCTAssertEqual failed/);
  assert.deepEqual(lib.baselineExcerpt(""), { failures: [], tail: [] });
});

test("failing test names are read from each runner's own format, colour stripped, once each (#75)", () => {
  const names = [
    "not ok 2 - broken",
    " FAIL  src/deal.test.ts > totals > adds tax",
    "   × totals > adds tax 3ms",
    "  ● totals › adds tax",
    "--- FAIL: TestTotals (0.00s)",
    "test totals::adds_tax ... FAILED",
    "FAILED tests/test_totals.py::test_adds_tax - assert 1 == 2",
    "Test Case '-[AppTests.Totals testAddsTax]' failed (0.002 seconds).",
    "Test case 'Totals.testAddsTax()' failed on 'iPhone 17' (0.002 seconds)",
    '✘ Test "adds tax" recorded an issue at Totals.swift:9:5: Expectation failed: 1 == 2',
  ];
  const noise = ["ok 1 - fine", "PASS src/a.test.ts", "✔ Test \"fine\" passed after 0.001 seconds.", "0 tests failed", "warning: failed to index"];
  const output = [...noise, ...names.map((name) => `\u001b[31m${name}\u001b[39m`), names[0]].join("\n");
  assert.deepEqual(lib.failingTests(output), names);
});

test("a run of `: error:` lines before the TAP section cannot crowd out its `not ok` line (#79 review)", () => {
  const output = [
    ...Array.from({ length: 25 }, (_, i) => `/w/a${i}.swift:1:1: error: cannot find 'x' in scope`),
    "not ok 12 - checkout total",
  ].join("\n");
  const { failures } = lib.baselineExcerpt(output);
  assert.equal(failures.length, 20);
  assert.equal(failures[0], "not ok 12 - checkout total", "the failing test's name comes first");
});

test("a red baseline logs its swiftlint serious violation before the tail (#79)", async (t) => {
  const scripts = mkdtempSync(join(tmpdir(), "afk-failure-reasons-lint-"));
  t.after(() => rmSync(scripts, { recursive: true, force: true }));
  const script = join(scripts, "swiftlint.mjs");
  writeFileSync(script, `process.stdout.write(${JSON.stringify(`${swiftlintOutput}\n`)}); process.exit(2);\n`);
  const repo = makeRepo(t, { baselineChecks: [`${process.execPath} ${script}`] });
  const builder = async () => { throw new Error("a red baseline schedules no builder"); };
  const code = await runIn(repo, { dag: DAG, explicitTaskId: "790", builder, integrate: noIntegration });
  assert.equal(code, 1);
  const log = logOf(repo);
  const serious = log.indexOf("Store.swift:12:5: error: Force Cast Violation");
  assert.ok(serious >= 0, log);
  assert.ok(serious < log.indexOf("View16.swift"), "the serious line prints before the tail");
});
