import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdGateLock, writeConfig } from "./test-helpers.mjs";
import { runIntegration } from "./integrate.mjs";
import { runBaselineChecks } from "./auto.mjs";
import { runCloseoutGate } from "./fixer.mjs";
import { renderCloseoutGateLine } from "./wave-driver.mjs";
import {
  CHECK_TIMEOUT_EXIT_CODE,
  checkFailed,
  checkFailureReason,
  checkResult,
  checkTimeoutMs,
  DEFAULT_CHECK_TIMEOUT_MS,
  KILL_ESCALATION_MS,
  runAsync,
} from "./lib.mjs";

test("a config with no checkTimeoutMs gets the documented default", () => {
  assert.equal(checkTimeoutMs({}), DEFAULT_CHECK_TIMEOUT_MS);
  assert.equal(checkTimeoutMs(), DEFAULT_CHECK_TIMEOUT_MS);
  assert.equal(checkTimeoutMs({ defaultChecks: ["npm test"] }), DEFAULT_CHECK_TIMEOUT_MS);
  assert.equal(DEFAULT_CHECK_TIMEOUT_MS, 1_800_000);
});

test("a project's own checkTimeoutMs is used, and nonsense falls back rather than through", () => {
  assert.equal(checkTimeoutMs({ checkTimeoutMs: 5_000 }), 5_000);
  for (const value of [0, -1, null, "1800000", NaN, Infinity, {}, undefined])
    assert.equal(checkTimeoutMs({ checkTimeoutMs: value }), DEFAULT_CHECK_TIMEOUT_MS,
      `checkTimeoutMs: ${JSON.stringify(value)} was passed through`);
});

test("a timed-out check is a failure to every reader, and a timeout to one that looks", async () => {
  const marker = `afk-reason-probe-${process.pid}-${Date.now()}`;
  const command = `"${process.execPath}" -e "setTimeout(()=>{}, 60000)" ${marker} & wait`;
  let giveUp;
  const result = await Promise.race([
    runAsync(command, { timeout: 500 }),
    new Promise((settle) => { giveUp = setTimeout(() => settle("never resolved"), 20_000); }),
  ]);
  clearTimeout(giveUp);
  spawnSync("pkill", ["-f", marker]);
  assert.notEqual(result, "never resolved", "the bound fired but the promise never settled");
  assert.equal(result.timedOut, true, "fixture precondition: runAsync reaped it");
  assert.equal(result.status, null, "a killed process has no exit status of its own");

  const check = checkResult("sleep 99999", result, 500);
  assert.equal(check.code, CHECK_TIMEOUT_EXIT_CODE);
  assert.equal(check.code, 124);
  assert.equal(checkFailed(check), true);
  assert.equal(check.timedOut, true);
  assert.equal(check.timeoutMs, 500);

  assert.equal(checkFailureReason(check), "check timed out after 1s: sleep 99999");
});

test("a command that FORKS is reaped by the bound, and the call returns", async () => {
  const marker = `afk-fork-probe-${process.pid}-${Date.now()}`;
  const survivors = () => spawnSync("pgrep", ["-f", marker], { encoding: "utf8" })
    .stdout.trim().split("\n").filter(Boolean);
  const command = `"${process.execPath}" -e "setTimeout(()=>{}, 60000)" ${marker} & wait`;
  try {
    const startedAt = Date.now();
    let giveUp;
    const result = await Promise.race([
      runAsync(command, { timeout: 1_000 }),
      new Promise((settle) => { giveUp = setTimeout(() => settle("never resolved"), 20_000); }),
    ]);
    clearTimeout(giveUp);
    assert.notEqual(result, "never resolved", "the timer fired but the promise never settled");
    assert.equal(result.timedOut, true);
    assert.ok(Date.now() - startedAt < 15_000, "resolved, but nowhere near the bound");
    assert.deepEqual(survivors(), [], "a grandchild outlived the timeout");
  } finally {
    spawnSync("pkill", ["-f", marker]);
  }
});

test("output already in the pipe survives a synchronous block over the drain window", async () => {
  const marker = `afk-drain-probe-${process.pid}-${Date.now()}`;
  const command = `"${process.execPath}" -e "setTimeout(()=>{process.stdout.write('x'.repeat(24000));setTimeout(()=>{},60000)},300)" ${marker} &`;
  const blockSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
  try {
    const result = await runAsync(command, {
      onSpawn: (child) => { child.on("exit", () => { process.nextTick(() => blockSync(2_500)); }); },
    });
    assert.equal(
      result.stdout.length,
      24_000,
      `the drain discarded output the pipe was holding: captured ${result.stdout.length} of 24000 bytes`,
    );
  } finally {
    spawnSync("pkill", ["-f", marker]);
  }
});

test("the SIGKILL escalation never fires at a pid the kernel has already reissued", async () => {
  const signalled = [];
  const real = process.kill;
  process.kill = function spy(pid, signal) {
    signalled.push([pid, signal]);
    return real.call(process, pid, signal);
  };
  try {
    const result = await runAsync("sleep 99999", { timeout: 300 });
    assert.equal(result.timedOut, true, "fixture precondition: the bound fired");
    assert.ok(
      signalled.some(([pid, signal]) => pid === -result.pid && signal === "SIGTERM"),
      "fixture precondition: SIGTERM went to the group",
    );

    await new Promise((settle) => setTimeout(settle, KILL_ESCALATION_MS + 750));
    assert.deepEqual(
      signalled.filter(([, signal]) => signal === "SIGKILL"),
      [],
      "a SIGKILL was fired after the child had exited and its pid was free to be reused",
    );
  } finally {
    process.kill = real;
  }
});

test("a grandchild that traps SIGTERM is SIGKILLed when the bound's grace runs out", async () => {
  const marker = `afk-escalation-probe-${process.pid}-${Date.now()}`;
  const survivors = () => spawnSync("pgrep", ["-f", marker], { encoding: "utf8" })
    .stdout.trim().split("\n").filter(Boolean);
  const command =
    `"${process.execPath}" -e "process.on('SIGTERM',()=>{});setTimeout(()=>{},60000)" ${marker} & wait`;
  try {
    const result = await runAsync(command, { timeout: 500 });
    assert.equal(result.timedOut, true, "fixture precondition: the bound fired");
    assert.equal(survivors().length, 1, "fixture precondition: the grandchild ignored SIGTERM");

    await new Promise((settle) => setTimeout(settle, KILL_ESCALATION_MS + 1_500));
    assert.deepEqual(survivors(), [], "the grandchild outlived the SIGKILL escalation");
  } finally {
    spawnSync("pkill", ["-9", "-f", marker]);
  }
});

test("a check that merely fails still reads exactly as it always did", () => {
  const failed = checkResult("npm test", { status: 1, timedOut: false, stdout: "1 failing\n", stderr: "" }, 1_800_000);
  assert.deepEqual(failed, { command: "npm test", code: 1, output: "1 failing\n" });
  assert.equal(checkFailureReason(failed), "check failed: npm test");
  assert.equal("timedOut" in failed, false, "a passing or red check carries no timeout bookkeeping");

  const passed = checkResult("npm test", { status: 0, timedOut: false, stdout: "ok\n", stderr: "" }, 1_800_000);
  assert.equal(checkFailed(passed), false);
  assert.deepEqual(passed, { command: "npm test", code: 0, output: "ok\n" });
});

test("stdout and stderr are both carried, so verification.json keeps the whole record", () => {
  const output = "x".repeat(200_000);
  const check = checkResult("npm test", { status: 1, timedOut: false, stdout: output, stderr: "and stderr" }, 1_000);
  assert.equal(check.output, `${output}and stderr`);
  assert.equal(check.output.length, 200_010);
});

const repoWithFirstLane = (config) => {
  const root = mkdtempSync(join(tmpdir(), "afk-check-timeout-"));
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(root, ".gitignore"), ".afk/\n");
  writeConfig(root, config);
  git("add", ".");
  git("commit", "-m", "base");
  const base = git("rev-parse", "HEAD").stdout.trim();
  git("checkout", "-b", "task/300");
  writeFileSync(join(root, "roulette.js"), "export const spin = () => 4;\n");
  git("add", ".");
  git("commit", "-m", "task 300: daily challenge roulette");
  git("checkout", "main");
  return { root, git, base };
};

const GATE_MARKER = `afk-gate-probe-${process.pid}-${Date.now()}`;
const GATE_CHECK = `"${process.execPath}" -e "setTimeout(()=>{}, 60000)" ${GATE_MARKER} & wait`;
const TASK = { id: "300", title: "Daily challenge roulette", body: "spin the wheel", checks: [GATE_CHECK] };

test("a post-merge check that never returns rolls the integration back instead of holding the epic", async () => {
  const config = { maxParallel: 1, defaultChecks: [GATE_CHECK], checkTimeoutMs: 2_000 };
  const { root } = repoWithFirstLane(config);
  let giveUp;
  try {
    const startedAt = Date.now();
    const result = await Promise.race([
      runIntegration({
        root, config, task: TASK, branch: "task/300", baseSha: null, attempt: 1, taskVerification: {},
      }),
      new Promise((settle) => { giveUp = setTimeout(() => settle("never returned"), 30_000); }),
    ]);
    clearTimeout(giveUp);
    assert.notEqual(result, "never returned", "the bound fired but the integration never came back");
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed < 25_000, `the check was reaped after ${elapsed}ms, so nothing bounded it`);
    assert.notEqual(result.outcome, "passed");
    assert.deepEqual(
      spawnSync("pgrep", ["-f", GATE_MARKER], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean),
      [],
      "the check's grandchild outlived the integration's bound",
    );

    assert.equal(result.verification.failureReason, `check timed out after 2s: ${GATE_CHECK}`);
    assert.equal(result.verification.checks[0].timedOut, true);
    assert.equal(result.verification.checks[0].code, CHECK_TIMEOUT_EXIT_CODE);
  } finally {
    clearTimeout(giveUp);
    spawnSync("pkill", ["-f", GATE_MARKER]);
    rmSync(root, { recursive: true, force: true });
  }
});

test("a closeout gate check that hits its bound reads as timed out, not as a red check", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-timeout-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(root, ".gitignore"), ".afk/\n");
  git("add", ".");
  git("commit", "-qm", "base");
  const headBefore = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(root, "repair.txt"), "the closeout's repair\n");
  git("add", ".");
  git("commit", "-qm", "fix: closeout findings");
  const head = git("rev-parse", "HEAD").stdout.trim();

  const gate = await runCloseoutGate({
    root,
    config: { baselineChecks: ["sleep 99999"] },
    epicId: "203",
    headBefore,
    reuse: false,
    runChecks: ({ commands, cwd }) => runBaselineChecks({ commands, cwd, timeoutMs: 1_000, say: () => {} }),
  });

  assert.equal(gate.fixSha, head, "fixture precondition: the gate had a commit to run over");
  assert.equal(gate.status, "failed", "a bound that fired is still not a pass");
  assert.equal(gate.timedOut, true, "the record threw away the one fact that distinguishes this");
  assert.equal(gate.failingCode, CHECK_TIMEOUT_EXIT_CODE);

  const line = renderCloseoutGateLine(gate);
  assert.match(line, /TIMED OUT/);
  assert.match(line, /unverified rather than known broken/);
  assert.doesNotMatch(line, /exited non-zero/);
});

test("the post-merge gate waits for another epic's gate lock, and its bound starts once it holds it (#178)", async () => {
  const config = { maxParallel: 1, defaultChecks: ["sleep 0.5"], checkTimeoutMs: 1_000 };
  const { root } = repoWithFirstLane(config);
  const lockDir = mkdtempSync(join(tmpdir(), "afk-gate-lock-integration-"));
  const previous = process.env.AFK_GATE_LOCK_DIR;
  process.env.AFK_GATE_LOCK_DIR = lockDir;
  let holder = null;
  try {
    holder = holdGateLock(join(lockDir, "gate.lock"), { ms: 1_200 });
    await holder.held;
    const lines = [];
    const waits = [];
    const result = await runIntegration({
      root, config, epic: "183", say: (line) => lines.push(line), onGateWait: (wait) => waits.push(wait),
      task: { ...TASK, checks: ["sleep 0.5"] }, branch: "task/300", baseSha: null, attempt: 1, taskVerification: {},
    });
    assert.equal(result.outcome, "passed", result.failureReason);
    assert.match(lines.join("\n"), /integration gate waiting for the gate lock held by other-repo #928 \(baseline/);
    const event = JSON.parse(readFileSync(join(root, ".afk", "runs", "gate-events.jsonl"), "utf8").trim().split("\n").at(-1));
    assert.equal(event.kind, "integration");
    assert.ok(event.lockWaitS >= 1, `the gate event did not carry the wait: ${JSON.stringify(event)}`);
    assert.deepEqual(waits, [{ lockWaitS: event.lockWaitS }], "the caller is told the wait once, so it can total it");
  } finally {
    await holder?.stop();
    if (previous === undefined) delete process.env.AFK_GATE_LOCK_DIR;
    else process.env.AFK_GATE_LOCK_DIR = previous;
    rmSync(root, { recursive: true, force: true });
    rmSync(lockDir, { recursive: true, force: true });
  }
});
