import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAuto, runBaselineChecks } from "./auto.mjs";
import { runCloseoutGate } from "./fixer.mjs";
import { renderCloseoutGateLine } from "./wave-driver.mjs";
import { applyPrDelivery, persistPrDelivery } from "./pr.mjs";
import { freePort } from "./free-port.mjs";
import { GH_NO_PULLS_ROUTE, ghRepoRoute, readConfig, writeConfig } from "./test-helpers.mjs";
import * as supervisor from "./supervisor.mjs";
import * as scheduler from "./scheduler.mjs";
import * as status from "./status.mjs";

const { onEpicEnded, supervisorNotification } = supervisor;
const { epicCloseSummary, supervisorAdvice, supervisorRecord } = scheduler;
const classifyGateFailure = (...args) => supervisor.classifyGateFailure(...args);
const deliveryLine = (...args) => status.deliveryLine(...args);
const gateRerunLines = (...args) => status.gateRerunLines(...args);

process.setMaxListeners(60);
process.env.AFK_GATE_LOCK_DIR ??= mkdtempSync(join(tmpdir(), "afk-gate-rerun-lock-"));

const fakeBin = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-gate-rerun-bin-"));
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "claude"), 0o755);
  return bin;
})();

const fakeGh = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-gate-rerun-gh-"));
  writeFileSync(join(bin, "gh"), [
    "#!/bin/sh",
    'case "$1 $2" in',
    ghRepoRoute("owner/repo"),
    GH_NO_PULLS_ROUTE,
    "esac",
    "exit 0",
    "",
  ].join("\n"));
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
})();

const PORT_HELD = "Error: listen EADDRINUSE: address already in use :::5173";

const repoWith = ({ failRuns, failOutput }) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "afk-gate-rerun-")));
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "afk-gate-rerun-count-")));
  const counter = join(scratch, "runs");
  const script = join(scratch, "baseline.sh");
  writeFileSync(script, [
    "#!/bin/sh",
    `echo run >> ${counter}`,
    `if [ $(wc -l < ${counter}) -le ${failRuns} ]; then echo ${JSON.stringify(failOutput)} >&2; exit 1; fi`,
    "exit 0",
    "",
  ].join("\n"));
  chmodSync(script, 0o755);
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(repo, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [script] });
  git("add", ".");
  git("commit", "-m", "base");
  mkdirSync(join(repo, ".afk"), { recursive: true });
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify({
    version: 1, orchestratorPid: null, activeWorkers: {}, integrationQueue: [], activeIntegrator: null,
    tasks: { 204: { lifecycle: "passed", builderAttempt: 1, integrationAttempt: 1 } },
  }));
  return {
    repo, git, script,
    runs: () => {
      const path = join(repo, ".afk", "runs", "gate-events.jsonl");
      return existsSync(path)
        ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((event) => event.kind === "baseline").length
        : 0;
    },
    head: () => git("rev-parse", "HEAD").stdout.trim(),
    state: () => JSON.parse(readFileSync(join(repo, ".afk", "state.json"), "utf8")),
    log: () => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"),
    gateEvents: () => readFileSync(join(repo, ".afk", "runs", "gate-events.jsonl"), "utf8")
      .split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    cleanup: () => { rmSync(repo, { recursive: true, force: true }); rmSync(scratch, { recursive: true, force: true }); },
  };
};

const DAG = {
  epic: { id: "203", title: "Stripe subscriptions" },
  branch: "main",
  tasks: [{ id: "204", title: "task 204", dependsOn: [], checks: ["true"], allowedPaths: ["**"] }],
};

const start = async (repo, { path = fakeBin, ...args } = {}) => {
  const previousPath = process.env.PATH;
  const previousPort = process.env.PORT;
  process.env.PATH = `${path}:${previousPath}`;
  process.env.PORT = String(await freePort());
  try {
    return await runAuto({
      config: readConfig(repo), dag: DAG, root: repo, interactive: false,
      hostLoad: () => 0,
      verify: async () => ({ version: 1, status: "ok", summary: "Reviewed.", criteria: [], findings: [], mustFix: [], problems: [], outstanding: [] }),
      commentOnEpic: () => ({ status: 0 }),
      ...args,
    });
  } finally {
    process.env.PATH = previousPath;
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
  }
};

test("an environment-classed red baseline reruns once and the run goes on (#179)", async () => {
  const fx = repoWith({ failRuns: 1, failOutput: PORT_HELD });
  try {
    const head = fx.head();
    assert.equal(await start(fx.repo), 0, fx.log());
    assert.equal(fx.runs(), 2, "the red baseline ran exactly once more");
    const [rerun, ...more] = fx.state().gateReruns ?? [];
    assert.equal(more.length, 0);
    assert.equal(rerun.kind, "baseline");
    assert.equal(rerun.classification, "environment");
    assert.equal(rerun.confidence, "high");
    assert.match(rerun.evidence.join("\n"), /EADDRINUSE/, "the evidence that drove it is recorded");
    assert.equal(rerun.headSha, head);
    assert.equal(rerun.passed, true);
    assert.equal(fx.state().lastGreenBaseline.headSha, head, "the green is this tree's");
    const baselines = fx.gateEvents().filter((event) => event.kind === "baseline");
    assert.equal(baselines.length, 2);
    assert.ok(baselines.every((event) => typeof event.lockWaitS === "number"), "each run took the gate lock");
    assert.match(fx.log(), /failed on the environment, not the code/);
  } finally {
    fx.cleanup();
  }
});

test("an environment-classed red baseline that fails twice halts with no third run (#179)", async () => {
  const fx = repoWith({ failRuns: 99, failOutput: PORT_HELD });
  try {
    assert.equal(await start(fx.repo), 1);
    assert.equal(fx.runs(), 2, "one rerun, never a second");
    const [rerun] = fx.state().gateReruns;
    assert.equal(rerun.passed, false);
    assert.equal(fx.state().lastGreenBaseline, undefined);
    assert.match(fx.log(), /baseline rerun failed again on the same tree; halting/);
    assert.match(fx.log(), /baseline check failed before scheduling/);
  } finally {
    fx.cleanup();
  }
});

test("a baseline that hits baselineTimeoutMs says it timed out, not that it failed", async () => {
  const fx = repoWith({ failRuns: 0, failOutput: "" });
  try {
    writeConfig(fx.repo, { ...readConfig(fx.repo), baselineChecks: ["sleep 30"], baselineTimeoutMs: 500 });
    fx.git("commit", "-qam", "slow baseline");
    assert.equal(await start(fx.repo), 1);
    assert.match(fx.log(), /AUTO: baseline check timed out after 0\.5s \(baselineTimeoutMs\): sleep 30/);
    assert.doesNotMatch(fx.log(), /baseline check failed before scheduling/);
  } finally {
    fx.cleanup();
  }
});

test("a ticket-classed red baseline halts with no rerun (#179)", async () => {
  const fx = repoWith({ failRuns: 99, failOutput: "AssertionError: expected 1 to equal 2" });
  try {
    assert.equal(await start(fx.repo), 1);
    assert.equal(fx.runs(), 1, "no rerun");
    assert.equal(fx.state().gateReruns, undefined);
    assert.doesNotMatch(fx.log(), /Rerunning the baseline/);
  } finally {
    fx.cleanup();
  }
});

test("an unclear red baseline halts with no rerun (#179)", async () => {
  const fx = repoWith({ failRuns: 99, failOutput: "1 test failed" });
  try {
    assert.equal(await start(fx.repo), 1);
    assert.equal(fx.runs(), 1, "no rerun");
    assert.equal(fx.state().gateReruns, undefined);
  } finally {
    fx.cleanup();
  }
});

test("classifyGateFailure: environment only on a named sign, never on a killed command (#179)", () => {
  assert.equal(classifyGateFailure({ output: PORT_HELD }).classification, "environment");
  assert.equal(classifyGateFailure({ output: "connect ECONNREFUSED 127.0.0.1:54321" }).classification, "environment");
  assert.equal(classifyGateFailure({ output: "Could not find the table 'public.users' in the schema cache" }).classification, "environment");
  assert.equal(classifyGateFailure({ output: "Test timed out after 5000ms" }).classification, "environment");
  assert.equal(classifyGateFailure({ output: "AssertionError: 1 !== 2" }).classification, "ticket");
  assert.equal(classifyGateFailure({ output: "src/a.ts(3,1): error TS2322: nope" }).classification, "ticket");
  assert.equal(classifyGateFailure({ output: "1 failing" }).classification, "unclear");
  assert.equal(classifyGateFailure({ output: PORT_HELD, timedOut: true }).classification, "unclear",
    "a command killed at its bound would hold the gate for another full bound");
});

const GITHUB_502 = "[roadmap] owner/brightpath open: Roadmap read failed (http): GitHub returned HTTP 502";

const VITEST_LOCATOR_TIMEOUT = [
  " FAIL  src/lib/dev-personas/support-round-trip.test.ts > the Support round trip > mails the End User",
  "TimeoutError: locator.waitFor: Timeout 90000ms exceeded.",
  " ❯ src/lib/dev-personas/support-round-trip.test.ts:179:41",
].join("\n");

const PLAYWRIGHT_TIMEOUT = [
  "  1) [chromium] › e2e/board.spec.ts:12:3 › a Board loads",
  "    Test timeout of 30000ms exceeded.",
].join("\n");

test("classifyGateFailure: a GitHub 5xx is the environment, a 4xx is not (#223)", () => {
  const reading = classifyGateFailure({ output: GITHUB_502 });
  assert.equal(reading.classification, "environment");
  assert.equal(reading.confidence, "high");
  assert.match(reading.evidence.join("\n"), /GitHub returned HTTP 502/);
  assert.equal(classifyGateFailure({ output: "GET https://api.github.com/repos/a/b/issues 503 Service Unavailable" }).classification, "environment");
  assert.notEqual(classifyGateFailure({ output: "GitHub returned HTTP 404" }).classification, "environment");
  assert.notEqual(classifyGateFailure({ output: "GET https://api.github.com/repos/a/b/issues/512 404" }).classification, "environment",
    "an issue number in the URL is not a status");
});

test("classifyGateFailure: a timeout outside the epic's diff is the environment, inside it a code red (#223)", () => {
  const outside = ["src/app/page.tsx", "src/lib/analytics.test.ts"];
  assert.equal(classifyGateFailure({ output: VITEST_LOCATOR_TIMEOUT, changedFiles: outside }).classification, "environment",
    "a Playwright locator timeout in an untouched vitest file");
  assert.equal(classifyGateFailure({ output: PLAYWRIGHT_TIMEOUT, changedFiles: outside }).classification, "environment");

  const inside = classifyGateFailure({ output: VITEST_LOCATOR_TIMEOUT, changedFiles: ["src/lib/dev-personas/support-round-trip.test.ts"] });
  assert.equal(inside.classification, "ticket");
  assert.match(inside.evidence.join("\n"), /support-round-trip\.test\.ts/);
  assert.equal(classifyGateFailure({ output: PLAYWRIGHT_TIMEOUT, changedFiles: ["e2e/board.spec.ts"] }).classification, "ticket");
  assert.equal(classifyGateFailure({ output: PLAYWRIGHT_TIMEOUT.replace("e2e/", ""), changedFiles: ["e2e/board.spec.ts"] }).classification, "ticket");
  assert.equal(classifyGateFailure({ output: `${PLAYWRIGHT_TIMEOUT}\n[WebServer]   code: 'ECONNRESET'`, changedFiles: ["e2e/board.spec.ts"] }).classification, "ticket");
});

const DOWNLOAD_NOISE = "Download attempt 1 failed (connect ECONNREFUSED 127.0.0.1:9); retrying in 1000ms...";
const ROUTE_ASSERTION = [
  " FAIL  src/app/route.test.ts > answers 404",
  "AssertionError: expected 308 to be 404",
  " ❯ src/app/route.test.ts:12:5",
].join("\n");
const REFUSED_FETCH = [
  " FAIL  src/app/fetch.test.ts > reads the row",
  "TypeError: fetch failed",
  " ❯ src/app/fetch.test.ts:8:3",
  "",
  "Caused by: Error: connect ECONNREFUSED 127.0.0.1:54321",
].join("\n");

const NOISE_BESIDE_AN_ASSERTION = {
  "noise before the failure": `${DOWNLOAD_NOISE}\n${ROUTE_ASSERTION}`,
  "noise after the failure": `${ROUTE_ASSERTION}\n${DOWNLOAD_NOISE}`,
  "coloured output": `${DOWNLOAD_NOISE}\n\x1b[41m FAIL \x1b[49m src/app/route.test.ts\n\x1b[31mAssertionError\x1b[39m: expected 308 to be 404`,
  "an error a passing test logged": `${ROUTE_ASSERTION}\nstderr | src/b.test.ts > retries\nError: connect ECONNREFUSED 127.0.0.1:9`,
  "node:test": `not ok 1 - answers 404\n  ---\n  error: 'Expected values to be strictly equal'\n  name: 'AssertionError'\n  ...\n# ${DOWNLOAD_NOISE}`,
  "jest": `${DOWNLOAD_NOISE}\n  ● answers 404\n\n    expect(received).toBe(expected) // Object.is equality`,
  "an expected value in a diff": `${ROUTE_ASSERTION}\n\n- connect ECONNREFUSED 127.0.0.1:9\n+ not found`,
  "an assertion a passing test logged first": `stderr | b.test.ts > rejects\nAssertionError: boom\nError: connect ECONNREFUSED 127.0.0.1:9\n\n${ROUTE_ASSERTION}`,
  "a held port nothing failed on": `[WebServer] ${PORT_HELD}\n${ROUTE_ASSERTION}`,
};

for (const [name, output] of Object.entries(NOISE_BESIDE_AN_ASSERTION)) {
  test(`classifyGateFailure: a failed assertion beside background noise is the ticket: ${name} (#149)`, () => {
    const reading = classifyGateFailure({ output, changedFiles: ["src/app/route.ts"] });
    assert.equal(reading.classification, "ticket");
    assert.equal(supervisor.earnsGateRerun(reading), false);
    assert.doesNotMatch(reading.evidence.join("\n"), /ECONNREFUSED|EADDRINUSE/);
  });
}

const COLD_SCHEMA_CACHE = "Could not find the table x in the schema cache";

const ENVIRONMENT_IN_THE_FAILURE = {
  "an assertion a passing vitest test logged": `stderr | a.test.ts > rejects\nAssertionError: boom\n\n ✓ a.test.ts (3 tests)\n${PORT_HELD}`,
  "an assertion a passing jest test logged": `PASS a.test.ts\n  ● Console\n\n    console.error\n      AssertionError: boom\n\n${PORT_HELD}`,
  "an assertion logged with no header before a pass": `AssertionError: boom\n✔ rejects\n${PORT_HELD}`,
  "a received value in a vitest diff": ` FAIL  src/db.test.ts > reads\nAssertionError: expected { …(4) } to be null\n\n- Expected:\nnull\n\n+ Received:\n+   "message": "${COLD_SCHEMA_CACHE}"`,
  "a received string in a vitest diff": ` FAIL  src/db.test.ts > reads\nAssertionError: expected 'Could not…' to be ''\n\n+ ${COLD_SCHEMA_CACHE}`,
  "a received value in jest": `  ● reads\n\n    expect(received).toBeNull()\n\n    Received: {"message": "${COLD_SCHEMA_CACHE}"}`,
  "a refused fetch": REFUSED_FETCH,
  "a refused fetch beside a failed assertion": `${ROUTE_ASSERTION}\n\n${REFUSED_FETCH}`,
  "an assertion caused by the refusal": `${ROUTE_ASSERTION}\n\nCaused by: Error: connect ECONNREFUSED 127.0.0.1:54321`,
  "node:test": "not ok 1 - reads\n  ---\n  error: 'connect ECONNREFUSED 127.0.0.1:1'\n  ...\nnot ok 2 - b\n  ---\n  name: 'AssertionError'\n  ...",
  "jest": "  ● reads\n\n    connect ECONNREFUSED 127.0.0.1:1\n\n  ● b\n\n    expect(received).toBe(expected)",
  "a held port with no assertion": PORT_HELD,
  "a passing test named after an assertion": `✓ throws AssertionError\n${PORT_HELD}`,
  "a vitest timeout beside a failed assertion": `${ROUTE_ASSERTION}\n${VITEST_LOCATOR_TIMEOUT}`,
  "a playwright timeout beside a failed assertion": `${ROUTE_ASSERTION}\n${PLAYWRIGHT_TIMEOUT}`,
  "the failing test's own captured log": "stderr | src/app/route.test.ts > answers 200\nfetch error: connect ECONNREFUSED 127.0.0.1:8000\n\n FAIL  src/app/route.test.ts > answers 200\nAssertionError: expected 500 to be 200",
  "a refusal in an object field of another failure": ` FAIL  a.test.ts > lists\nAssertionError: expected 1 to be 2\n\n FAIL  db.test.ts > reads\nError: insert failed\n{\n  details: 'TypeError: fetch failed ... Error: connect ECONNREFUSED 127.0.0.1:54321',\n}`,
};

for (const [name, output] of Object.entries(ENVIRONMENT_IN_THE_FAILURE)) {
  test(`classifyGateFailure: a failure whose own error is the environment earns the rerun: ${name} (#149)`, () => {
    const reading = classifyGateFailure({ output, changedFiles: ["src/app/route.ts"] });
    assert.equal(reading.classification, "environment");
    assert.equal(reading.confidence, "high");
    assert.equal(supervisor.earnsGateRerun(reading), true);
  });
}

const withQuietThreshold = async (value, body) => {
  const previous = process.env.AFK_QUIET_HOST_LOAD;
  process.env.AFK_QUIET_HOST_LOAD = value;
  try { return await body(); } finally {
    if (previous === undefined) delete process.env.AFK_QUIET_HOST_LOAD;
    else process.env.AFK_QUIET_HOST_LOAD = previous;
  }
};

test("a baseline red on a GitHub 5xx waits for a quiet host and reruns once (#223)", async () => {
  const fx = repoWith({ failRuns: 1, failOutput: GITHUB_502 });
  try {
    let reads = 0;
    const hostLoad = () => { reads += 1; return reads >= 2 && reads <= 4 ? 30 : 2; };
    const code = await withQuietThreshold("20", () => start(fx.repo, { hostLoad, quietPollMs: 10 }));
    assert.equal(code, 0, fx.log());
    assert.equal(fx.runs(), 2, "the red baseline ran exactly once more");
    const [rerun] = fx.state().gateReruns;
    assert.equal(rerun.classification, "environment");
    assert.match(rerun.evidence.join("\n"), /HTTP 502/);
    assert.equal(rerun.passed, true);
    assert.match(fx.log(), /baseline gate waiting for a quiet host: load 30\.0, threshold 20/);
    assert.ok(fx.log().indexOf("waiting for a quiet host") > fx.log().indexOf("failed on the environment"),
      "the wait comes before the rerun");
  } finally {
    fx.cleanup();
  }
});

test("a GitHub 5xx red that fails again on a quiet host is a code red (#223)", async () => {
  const fx = repoWith({ failRuns: 99, failOutput: GITHUB_502 });
  try {
    const code = await withQuietThreshold("20", () => start(fx.repo, { hostLoad: () => 2, quietPollMs: 10 }));
    assert.equal(code, 1);
    assert.equal(fx.runs(), 2, "one rerun, never a second");
    assert.equal(fx.state().gateReruns.length, 1);
    assert.match(fx.log(), /baseline rerun failed again on the same tree; halting/);
  } finally {
    fx.cleanup();
  }
});

test("a baseline timeout in a test the epic's diff touches halts with no rerun (#223)", async () => {
  const fx = repoWith({ failRuns: 1, failOutput: PLAYWRIGHT_TIMEOUT });
  try {
    fx.git("checkout", "-q", "-b", "feat/203");
    mkdirSync(join(fx.repo, "e2e"), { recursive: true });
    writeFileSync(join(fx.repo, "e2e", "board.spec.ts"), "// the epic's own test\n");
    fx.git("add", ".");
    fx.git("commit", "-q", "-m", "the epic's spec");
    const code = await start(fx.repo, { dag: { ...DAG, branch: "feat/203" }, baseBranch: "feat/203", epicBase: "main" });
    assert.equal(code, 1, fx.log());
    assert.equal(fx.runs(), 1, "no rerun");
    assert.equal(fx.state().gateReruns, undefined);
  } finally {
    fx.cleanup();
  }
});

test("a baseline timeout in a test outside the epic's diff reruns once (#223)", async () => {
  const fx = repoWith({ failRuns: 1, failOutput: PLAYWRIGHT_TIMEOUT });
  try {
    fx.git("checkout", "-q", "-b", "feat/203");
    writeFileSync(join(fx.repo, "other.txt"), "the epic touches something else\n");
    fx.git("add", ".");
    fx.git("commit", "-q", "-m", "unrelated");
    const code = await start(fx.repo, { dag: { ...DAG, branch: "feat/203" }, baseBranch: "feat/203", epicBase: "main" });
    assert.equal(code, 0, fx.log());
    assert.equal(fx.runs(), 2);
    assert.equal(fx.state().gateReruns[0].classification, "environment");
  } finally {
    fx.cleanup();
  }
});

const checkScripts = (fx, bodies) => {
  const dir = join(fx.repo, ".afk", "checks");
  mkdirSync(dir, { recursive: true });
  const commands = Object.entries(bodies).map(([name, body]) => {
    const path = join(dir, `${name}.sh`);
    writeFileSync(path, `#!/bin/sh\necho ${name} >> ${join(dir, "ran")}\n${body}\n`, { mode: 0o755 });
    return path;
  });
  return { commands, dir, ran: () => (existsSync(join(dir, "ran")) ? readFileSync(join(dir, "ran"), "utf8").trim().split("\n") : []) };
};

test("a red baseline runs every check, then stops with one report naming each red one (#75)", async (t) => {
  const fx = repoWith({ failRuns: 0, failOutput: "" });
  t.after(fx.cleanup);
  const buildWarnings = "i=0; while [ $i -lt 40 ]; do echo \"warning: unused $i\"; i=$((i+1)); done";
  const checks = checkScripts(fx, {
    format: "echo '[warn] src/a.ts'; exit 2",
    clean: "exit 0",
    swift: `echo '✘ Test "adds two numbers" failed after 0.001 seconds with 1 issue.'; ${buildWarnings}; exit 1`,
    slow: "exec sleep 30",
    last: "exit 0",
  });
  const code = await start(fx.repo, { config: { ...readConfig(fx.repo), baselineChecks: checks.commands, baselineTimeoutMs: 1500 } });
  assert.equal(code, 1, fx.log());
  assert.deepEqual(checks.ran(), ["format", "clean", "swift", "slow", "last"]);
  const [format, clean, swift, slow] = checks.commands;
  const head = fx.head().slice(0, 12);
  const report = fx.log().slice(fx.log().indexOf("AUTO: baseline red —"));
  assert.match(fx.log(), new RegExp(`baseline attempt 1 at ${head}: 5 check\\(s\\), each stopped after 1\\.5s \\(baselineTimeoutMs\\)`));
  assert.deepEqual(report.split("\n").slice(0, 4), [
    `AUTO: baseline red — 3 of 5 check(s) failed at ${head}; no builders were spawned.`,
    `AUTO: baseline check failed before scheduling: ${format} — exit 2`,
    `AUTO: baseline check failed before scheduling: ${swift} — exit 1`,
    `AUTO: baseline check timed out after 1.5s (baselineTimeoutMs): ${slow}`,
  ]);
  assert.match(report, /✘ Test "adds two numbers" failed/, "the failing test sits above the 25-line tail");
  assert.ok(!report.includes(`--- ${clean}`), "a green check is not in the report");
  const [event] = fx.gateEvents().filter((entry) => entry.kind === "baseline");
  assert.deepEqual(event.commands.map((command) => command.code), [2, 0, 1, 124, 0]);
  assert.deepEqual(event.commands[2].failingTests, ['✘ Test "adds two numbers" failed after 0.001 seconds with 1 issue.']);
});

test("one red that is not the environment's keeps the whole baseline from rerunning (#75)", async (t) => {
  const fx = repoWith({ failRuns: 0, failOutput: "" });
  t.after(fx.cleanup);
  const checks = checkScripts(fx, { port: `echo '${PORT_HELD}'; exit 1`, code: "echo 'AssertionError: 1 !== 2'; exit 1" });
  assert.equal(await start(fx.repo, { config: { ...readConfig(fx.repo), baselineChecks: checks.commands } }), 1);
  assert.equal(fx.runs(), 1);
  assert.equal(fx.state().gateReruns, undefined);
});

test("a baseline rerun rechecks load just before each check that was red, not only at the gate's start (#75)", async (t) => {
  const fx = repoWith({ failRuns: 0, failOutput: "" });
  t.after(fx.cleanup);
  const dir = join(fx.repo, ".afk", "checks");
  const checks = checkScripts(fx, {
    heavy: "exit 0",
    port: `[ $(grep -c port ${join(dir, "ran")}) -gt 1 ] || { echo '${PORT_HELD}'; exit 1; }`,
  });
  let busyReads = 0;
  let portRunsWhileBusy = null;
  const hostLoad = () => {
    const ran = checks.ran();
    if (ran.filter((name) => name === "heavy").length < 2 || busyReads >= 3) return 2;
    busyReads += 1;
    portRunsWhileBusy = ran.filter((name) => name === "port").length;
    return 35;
  };
  const code = await withQuietThreshold("20", () => start(fx.repo, {
    config: { ...readConfig(fx.repo), baselineChecks: checks.commands }, hostLoad, quietPollMs: 20,
  }));
  assert.equal(code, 0, fx.log());
  assert.equal(busyReads, 3, "the load the heavy check left behind was read before the red check's rerun");
  assert.equal(portRunsWhileBusy, 1, "the red check waited for the host to go quiet");
  assert.deepEqual(checks.ran().slice(0, 4), ["heavy", "port", "heavy", "port"]);
  assert.match(fx.log(), /baseline attempt 2 at /);
  assert.equal(fx.state().gateReruns[0].passed, true);
});

const closeoutWith = ({ failRuns, failOutput, laterFailOutput = null, beforeRun = null, quietHost = async () => 0 }) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "afk-closeout-rerun-")));
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "afk-closeout-rerun-count-")));
  const ran = join(scratch, "ran");
  const lockDir = join(scratch, "lock");
  const script = (name, body) => {
    const path = join(scratch, `${name}.sh`);
    writeFileSync(path, ["#!/bin/sh", `echo ${name} >> ${ran}`, ...body, "exit 0", ""].join("\n"));
    chmodSync(path, 0o755);
    return path;
  };
  const first = script("first", [
    `if [ $(grep -c first ${ran}) -le ${failRuns} ]; then echo ${JSON.stringify(failOutput)} >&2; exit 1; fi`,
  ]);
  const second = script("second", laterFailOutput ? [`echo ${JSON.stringify(laterFailOutput)}`, "exit 1"] : []);
  const third = script("third", []);
  const git = (...args) => spawnSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".gitignore"), ".afk/\n");
  git("add", ".");
  git("commit", "-qm", "base");
  const headBefore = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(root, "fix.txt"), "fixed\n");
  git("add", ".");
  git("commit", "-qm", "fix: closeout findings");
  const lockHeld = [];
  const state = {};
  const gate = async () => {
    const previous = process.env.AFK_GATE_LOCK_DIR;
    process.env.AFK_GATE_LOCK_DIR = lockDir;
    try {
      return await runCloseoutGate({
        root, config: { baselineChecks: [first, second, third] }, epicId: "77", headBefore, state, say: () => {}, quietHost,
        runChecks: (args) => {
          lockHeld.push(existsSync(join(lockDir, "gate.lock")));
          beforeRun?.(lockHeld.length, { git });
          return runBaselineChecks({ ...args, say: () => {} });
        },
      });
    } finally {
      if (previous === undefined) delete process.env.AFK_GATE_LOCK_DIR;
      else process.env.AFK_GATE_LOCK_DIR = previous;
    }
  };
  return {
    gate, state, lockHeld, first, second, third,
    ran: () => (existsSync(ran) ? readFileSync(ran, "utf8").split("\n").filter(Boolean) : []),
    head: () => git("rev-parse", "HEAD").stdout.trim(),
    cleanup: () => { rmSync(root, { recursive: true, force: true }); rmSync(scratch, { recursive: true, force: true }); },
  };
};

test("an environment-classed red closeout gate reruns that command once under the same lock, then runs the rest (#77)", async () => {
  const fx = closeoutWith({ failRuns: 1, failOutput: PORT_HELD });
  try {
    const record = await fx.gate();
    assert.equal(record.status, "passed", JSON.stringify(record));
    assert.equal(record.failingCommand, null);
    assert.deepEqual(fx.ran(), ["first", "first", "second", "third"],
      "the red command ran once more, and the commands after it ran once each");
    assert.ok(fx.lockHeld.length > 1 && fx.lockHeld.every(Boolean), "every run held the gate lock");
    const [rerun, ...more] = fx.state.gateReruns ?? [];
    assert.equal(more.length, 0);
    assert.equal(rerun.kind, "fix");
    assert.equal(rerun.command, fx.first);
    assert.equal(rerun.headSha, fx.head());
    assert.equal(rerun.firstExitCode, 1);
    assert.equal(rerun.classification, "environment");
    assert.equal(rerun.confidence, "high");
    assert.match(rerun.evidence.join("\n"), /EADDRINUSE: address already in use :::5173/, "the quoted line");
    assert.equal(rerun.passed, true);
    assert.deepEqual(record.rerun, rerun, "the gate record carries the rerun too, for a reader of gate.json");
    assert.match(gateRerunLines(fx.state)[0], /gate rerun · closeout · .* environment \(high\) · passed on rerun/);
    assert.match(renderCloseoutGateLine(record), /all exited 0, `[^`]*first\.sh` on one rerun after a red read as the environment \(a port was already held/);
  } finally {
    fx.cleanup();
  }
});

test("a closeout rerun waits for a quiet host just before it starts, and counts the wait (#75)", async (t) => {
  const ranAtEachWait = [];
  const fx = closeoutWith({
    failRuns: 1, failOutput: PORT_HELD,
    quietHost: async ({ threshold }) => { ranAtEachWait.push([threshold, fx.ran()]); return 7; },
  });
  t.after(fx.cleanup);
  const record = await withQuietThreshold("20", () => fx.gate());
  assert.equal(record.status, "passed");
  assert.deepEqual(ranAtEachWait, [[20, ["first"]]]);
  assert.deepEqual(fx.state.gateWaits, { lockWaitS: 0, quietWaitS: 7, gates: 1 });
});

test("a red closeout gate whose failure earns no rerun is recorded failed as today (#77)", async () => {
  const fx = closeoutWith({ failRuns: 99, failOutput: "not ok 3 - adds two numbers" });
  try {
    const record = await fx.gate();
    assert.equal(record.status, "failed");
    assert.equal(record.failingCommand, fx.first);
    assert.equal(record.failingCode, 1);
    assert.match(record.output, /not ok 3/);
    assert.deepEqual(fx.ran(), ["first"], "no rerun, and the chain stopped at the red command");
    assert.equal(fx.state.gateReruns, undefined);
    assert.equal(record.rerun, null);
    assert.equal(record.failureReading?.classification, "unclear", "the reading is kept on the record");
  } finally {
    fx.cleanup();
  }
});

test("a closeout rerun that passes does not excuse a later command that fails (#77)", async () => {
  const fx = closeoutWith({ failRuns: 1, failOutput: PORT_HELD, laterFailOutput: "AssertionError: expected 1 to equal 2" });
  try {
    const record = await fx.gate();
    assert.equal(record.status, "failed");
    assert.equal(record.failingCommand, fx.second, "the red is the later command's, not the rerun one's");
    assert.match(record.output, /AssertionError/);
    assert.deepEqual(fx.ran(), ["first", "first", "second"], "one rerun per gate; the red after it is not rerun");
    assert.equal(fx.state.gateReruns?.length, 1);
    assert.equal(fx.state.gateReruns[0].passed, true, "the rerun itself did pass");
    assert.equal(record.failureReading?.classification, "ticket");
  } finally {
    fx.cleanup();
  }
});

test("a closeout rerun that fails again records the second red, with the first's reading on the rerun (#77)", async () => {
  const fx = closeoutWith({ failRuns: 2, failOutput: PORT_HELD });
  try {
    const record = await fx.gate();
    assert.equal(record.status, "failed");
    assert.equal(record.failingCommand, fx.first);
    assert.deepEqual(fx.ran(), ["first", "first"]);
    assert.equal(fx.state.gateReruns?.[0]?.passed, false);
    assert.equal(fx.state.gateReruns[0].classification, "environment");
    assert.match(gateRerunLines(fx.state)[0], /closeout .* red again/);
  } finally {
    fx.cleanup();
  }
});

test("a closeout rerun that went green after the head moved is not a rerun that passed (#77 review)", async () => {
  const fx = closeoutWith({
    failRuns: 1, failOutput: PORT_HELD,
    beforeRun: (n, { git }) => {
      if (n !== 2) return;
      writeFileSync(join(git("rev-parse", "--show-toplevel").stdout.trim(), "late.txt"), "late\n");
      git("add", ".");
      git("commit", "-qm", "a commit during the rerun");
    },
  });
  try {
    const record = await fx.gate();
    assert.equal(record.status, "failed");
    assert.equal(record.failingCommand, "(closeout rerun)");
    assert.equal(fx.state.gateReruns?.[0]?.passed, false, "the green was not this tree's");
    assert.match(gateRerunLines(fx.state)[0], /closeout .* red again/);
  } finally {
    fx.cleanup();
  }
});

test("a closeout rerun that throws is recorded as not passed, never left rerunning (#77 review)", async () => {
  const fx = closeoutWith({
    failRuns: 1, failOutput: PORT_HELD,
    beforeRun: (n) => { if (n === 2) throw new Error("spawn failed"); },
  });
  try {
    const record = await fx.gate();
    assert.equal(record.status, "unavailable");
    assert.match(record.problem, /spawn failed/);
    assert.equal(fx.state.gateReruns?.[0]?.passed, false);
    assert.doesNotMatch(gateRerunLines(fx.state)[0], /rerunning/);
  } finally {
    fx.cleanup();
  }
});

test("afk status shows each gate rerun with its classification and evidence (#179)", () => {
  const lines = gateRerunLines({
    gateReruns: [
      { kind: "baseline", command: "npm test", firstExitCode: 1, classification: "environment", confidence: "high", evidence: ["a port was already held: EADDRINUSE"], passed: true },
      { kind: "integration", taskId: "7", command: "npm run e2e", firstExitCode: 1, classification: "unclear", confidence: "low", evidence: [], passed: false },
    ],
  });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /gate rerun · baseline · `npm test` exited 1 · environment \(high\) · passed on rerun — a port was already held: EADDRINUSE/);
  assert.match(lines[1], /post-merge #7 .* unclear \(low\) · red again/);
  assert.deepEqual(gateRerunLines({}), []);
});

test("a push refused by the pre-push hook at closeout lands in state and in afk status, not as finished (#179)", async () => {
  const fx = repoWith({ failRuns: 0, failOutput: "" });
  const remote = realpathSync(mkdtempSync(join(tmpdir(), "afk-gate-rerun-remote-")));
  try {
    spawnSync("git", ["init", "--bare", "-b", "main", remote]);
    fx.git("remote", "add", "origin", remote);
    fx.git("branch", "epic-base");
    writeFileSync(join(fx.repo, "work.txt"), "the epic's work\n");
    fx.git("add", ".");
    fx.git("commit", "-m", "work");
    writeFileSync(join(fx.repo, ".git", "hooks", "pre-push"), "#!/bin/sh\necho 'pre-push: lint failed in src/email.ts' >&2\nexit 1\n");
    chmodSync(join(fx.repo, ".git", "hooks", "pre-push"), 0o755);

    await start(fx.repo, { path: `${fakeGh}:${fakeBin}`, epicBase: "epic-base" });
    const state = fx.state();
    assert.equal(state.prDelivery?.status, "failed", fx.log());
    assert.equal(state.prDelivery.step, "push");
    assert.match(state.prDelivery.message, /pre-push: lint failed in src\/email\.ts/, "the hook's own message");
    assert.equal(state.epicClose.lifecycle, "closed", "fixture precondition: the closeout ran");
    const close = epicCloseSummary(state);
    assert.equal(close.lifecycle, "not_delivered");
    assert.match(close.summary, /^epic: not_delivered .*push refused: .*pre-push: lint failed/);
    assert.equal(spawnSync("git", ["--git-dir", remote, "branch", "--list", "main"], { encoding: "utf8" }).stdout.trim(), "",
      "fixture precondition: nothing reached the remote");
  } finally {
    fx.cleanup();
    rmSync(remote, { recursive: true, force: true });
  }
});

test("a mid-run PR failure is its own line in afk status until a delivery clears it (#179)", () => {
  const failed = { prDelivery: { status: "failed", step: "create", at: "t", message: "HTTP 422" } };
  assert.equal(deliveryLine(failed), "PR not delivered · PR create failed at t: HTTP 422");
  const push = { prDelivery: { status: "failed", step: "push", at: "t", message: "pre-push: lint failed" } };
  assert.equal(deliveryLine(push), "PR not delivered · push refused at t: pre-push: lint failed");
  const thrown = { prDelivery: { status: "failed", step: "error", at: "t", message: "spawn gh ENOENT" } };
  assert.equal(deliveryLine(thrown), "PR not delivered · PR delivery failed at t: spawn gh ENOENT");
  assert.equal(deliveryLine({ ...failed, epicClose: { lifecycle: "closed" } }), null, "the epic summary carries it once closed");
  assert.equal(deliveryLine({}), null);
});

test("only a refused push or a failed PR creation is undelivered; a failed body refresh is not (#183 closeout)", () => {
  const closed = { epicClose: { lifecycle: "closed" }, tasks: {} };
  const edit = { action: "failed", number: 7, failure: { step: "edit", message: "HTTP 502" }, notes: [], warnings: [] };
  assert.equal(applyPrDelivery(closed, edit), false);
  assert.equal(closed.prDelivery, undefined, "branch and PR #7 are both on GitHub");
  assert.notEqual(epicCloseSummary(closed).lifecycle, "not_delivered");
  const compare = { action: "failed", failure: { step: "compare", message: "bad ref" }, notes: [], warnings: [] };
  assert.equal(applyPrDelivery(closed, compare), false);
  assert.equal(closed.prDelivery, undefined);
  const push = { action: "failed", failure: { step: "push", message: "pre-push: lint" }, notes: [], warnings: [] };
  assert.equal(applyPrDelivery(closed, push, "t"), true);
  assert.equal(epicCloseSummary(closed).lifecycle, "not_delivered");
  assert.equal(applyPrDelivery(closed, edit), true, "the PR exists, so a later refresh failure still clears the push refusal");
  assert.equal(closed.prDelivery, undefined);
});

test("afk finish --push and afk epic clear a recorded refusal through persistPrDelivery (#183 closeout)", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "afk-gate-rerun-persist-")));
  try {
    mkdirSync(join(root, ".afk"));
    const path = join(root, ".afk", "state.json");
    writeFileSync(path, JSON.stringify({ epicClose: { lifecycle: "closed" }, prDelivery: { status: "failed", step: "push", at: "t", message: "x" } }));
    assert.equal(persistPrDelivery(root, { action: "created", number: 9, notes: [], warnings: [] }), true);
    const state = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(state.prDelivery, undefined);
    assert.equal(epicCloseSummary(state).lifecycle, "closed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an epic that ended undelivered is read as partial and wakes a human (#179)", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "afk-gate-rerun-sup-")));
  try {
    const decision = await onEpicEnded({
      root, consult: "never", epic: { id: "489" }, halted: null,
      delivery: { step: "push", message: "pre-push: lint failed" },
      tally: { status: "complete", passed: ["1"], failed: [] },
    });
    assert.equal(decision.classification, "partial");
    assert.equal(decision.recommendation, "wake-human");
    assert.equal(supervisorNotification(decision).title, "epic NOT delivered");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an end-of-epic note expires once a task it saw has moved (#179)", () => {
  const decision = {
    event: "epic_ended", classification: "halted", confidence: "high", recommendation: "wake-human",
    answer: "halted on a flaky email test in #2", evidence: {},
  };
  const record = supervisorRecord(decision, [], { runLifecycles: { 1: "passed", 2: "failed" } });
  const state = (two) => ({ supervisor: record, tasks: { 1: { lifecycle: "passed" }, 2: { lifecycle: two } } });
  assert.match(supervisorAdvice(state("failed")).join("\n"), /flaky email test/);
  assert.deepEqual(supervisorAdvice(state("passed")), [], "#2 passed since; the note describes a failure that no longer exists");
});
