import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  acquireGateLock, costOf, gateBudget, parseUsage, readGateHolder, readGateHolders, startUsageLog, withGateLock,
} from "./gate-lock.mjs";
import { holdGateLock } from "./test-helpers.mjs";

const BUDGET = gateBudget(15);
const FULL = "scripts/check";
const WEB = "npm test";
const job = (command, project = command) => ({ project, root: "/tmp", kind: "coduo-gate", command });
const hold = (path, command, ms = null) => holdGateLock(path, { ms, holder: job(command), budget: BUDGET });

const scratch = (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-gate-cores-")));
  const holders = [];
  t.after(async () => {
    await Promise.all(holders.map((holder) => holder.stop()));
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, path: join(dir, "gate.lock"), track: (holder) => { holders.push(holder); holder.held.catch(() => {}); return holder; } };
};

const settled = (promise, ms = 400) => Promise.race([promise.then(() => true, () => false), sleep(ms).then(() => false)]);
const until = async (check, what) => {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await sleep(10);
  }
};
const projects = (path) => readGateHolders(path).map((holder) => holder.project);

test("each kind of command costs its fixed number of cores, and anything unknown costs the whole budget", () => {
  assert.equal(BUDGET, 13);
  assert.equal(gateBudget(1), 1);
  const cost = (command) => costOf(command, BUDGET);
  for (const command of [
    "scripts/check", "./scripts/check --all", "cd /a/b && CI=1 scripts/check 2>&1 | tail -40", "node afk.mjs selftest", "npm run check:all",
    "git push -u origin feat/x", "git -C /a/b push", "npm run build && scripts/check",
    "git add -A && git commit -m 'fix' && git push", "cd /a/b && git fetch origin && git status && git -C /a/b add . && git push -u origin feat/x",
    "xcodebuild -scheme App -configuration Release build", "xcodebuild archive -scheme App", "./gradlew :app:assembleRelease", "gradle bundleRelease",
  ]) assert.equal(cost(command), 8, command);
  for (const command of ["npm test", "npm run build", "pnpm test:e2e", "npx vitest run", "astro build", "next build && npm test"]) assert.equal(cost(command), 3, command);
  for (const command of [
    undefined, "", "cd /a/b", "sleep 60", "scripts/release a", "npm run build:ios", "npm test && ./stress", "npm test & npm test", "npm test $(./stress)",
    "sh -c 'npm test'", "xcodebuild test -scheme App", "xcodebuild -configuration ReleaseDebug", "./gradlew test", "git commit -m 'npm test'", "npm tests",
  ]) assert.equal(cost(command), BUDGET, String(command));
  assert.equal(costOf(FULL, 6), 6);
});

test("two checks whose costs fit the budget hold the lock together, and gate.lock names one of them until the last leaves", async (t) => {
  const { path, track } = scratch(t);
  const full = track(hold(path, FULL));
  await full.held;
  const web = track(hold(path, WEB));
  assert.equal(await settled(web.held, 3_000), true, "a 3-core job waited beside an 8-core one on 13 cores");
  assert.deepEqual(projects(path), [FULL, WEB]);
  assert.deepEqual(readGateHolders(path).map((holder) => holder.cost), [8, 3]);
  assert.equal(readGateHolder(path).pid, full.pid);

  let missing = 0;
  let stop = false;
  const watch = (async () => { while (!stop) { if (!existsSync(path)) missing += 1; await sleep(0); } })();
  full.kill("SIGTERM");
  await full.exited;
  stop = true;
  await watch;
  assert.equal(missing, 0, "gate.lock vanished while a check still ran");
  assert.equal(readGateHolder(path).pid, web.pid);
  web.kill("SIGTERM");
  await web.exited;
  assert.equal(existsSync(path), false);
  assert.deepEqual(readGateHolders(path), []);
});

test("two checks whose costs do not fit run one after the other", async (t) => {
  const { path, track } = scratch(t);
  const first = track(hold(path, FULL));
  await first.held;
  const second = track(hold(path, FULL));
  assert.equal(await settled(second.held), false, "16 cores were given out on 13");
  assert.deepEqual(projects(path), [FULL]);
  first.kill("SIGTERM");
  await second.held;
  assert.equal(readGateHolder(path).pid, second.pid);
});

for (const [command, most] of [[FULL, 1], [WEB, 3]]) {
  test(`eight simultaneous starts of \`${command}\` beside a running check never put more than ${most} in at once`, async (t) => {
    const { dir, path, track } = scratch(t);
    const running = track(hold(path, WEB));
    await running.held;
    const go = join(dir, "go");
    const code = `import { acquireGateLock } from ${JSON.stringify(new URL("./gate-lock.mjs", import.meta.url).href)};
      import { existsSync } from "node:fs";
      process.stdout.write("ready ");
      while (!existsSync(${JSON.stringify(go)})) {}
      const lock = await acquireGateLock({ path: ${JSON.stringify(path)}, holder: ${JSON.stringify(job(command))}, budget: ${BUDGET}, pollMs: 5 });
      const start = Date.now();
      await new Promise((done) => setTimeout(done, 150));
      process.stdout.write(JSON.stringify({ start, end: Date.now() }));
      lock.release();`;
    const starts = Array.from({ length: 8 }, () => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
      let output = "";
      child.stdout.on("data", (chunk) => { output += chunk; });
      return { ready: () => output.startsWith("ready"), ran: new Promise((done) => child.on("close", () => done(JSON.parse(output.slice(6))))) };
    });
    await until(() => starts.every(({ ready }) => ready()), "all eight are ready");
    writeFileSync(go, "");
    const runs = await Promise.all(starts.map(({ ran }) => ran));
    const together = runs.map(({ start }) => runs.filter((other) => other.start <= start && other.end > start).length);
    assert.ok(Math.max(...together) <= most, `${Math.max(...together)} ran at once`);
    assert.deepEqual(readGateHolders(path).map((holder) => holder.pid), [running.pid]);
    assert.equal(readdirSync(`${path}.d`).length, 1);
  });
}

test("nobody takes a place while another process is deciding on one", async (t) => {
  const { path } = scratch(t);
  writeFileSync(`${path}.break`, "1\n");
  const web = acquireGateLock({ path, holder: job(WEB), budget: BUDGET, pollMs: 20 });
  assert.equal(await settled(web), false, "a job entered during another's decision");
  assert.deepEqual(readGateHolders(path), []);
  rmSync(`${path}.break`);
  (await web).release();
});

test("a killed holder gives its cores back, and gate.lock moves to a check that still runs", async (t) => {
  const { path, track } = scratch(t);
  const killed = track(hold(path, FULL));
  await killed.held;
  const alive = track(hold(path, WEB));
  await alive.held;
  assert.equal(readGateHolder(path).pid, killed.pid);
  await killed.stop();
  assert.deepEqual(projects(path), [WEB]);
  await until(() => readGateHolder(path)?.pid === alive.pid, "gate.lock names the live holder");
  const next = await acquireGateLock({ path, holder: job(FULL), budget: BUDGET, pollMs: 20 });
  assert.ok(next.waitedMs < 2_000);
  assert.deepEqual(projects(path), [WEB, FULL]);
  next.release();
});

test("a holder whose pid now belongs to a later process gives its cores back", async (t) => {
  const { path } = scratch(t);
  const stranger = spawn("sleep", ["30"], { stdio: "ignore" });
  t.after(() => stranger.kill());
  mkdirSync(`${path}.d`);
  const crashed = { pid: stranger.pid, pidStartedAt: "2026-01-01T00:00:00.000Z", since: "2026-01-01T00:00:00.000Z", cost: BUDGET, token: "crashed" };
  writeFileSync(join(`${path}.d`, "1-crashed.json"), JSON.stringify(crashed));
  writeFileSync(path, JSON.stringify(crashed));
  const taken = acquireGateLock({ path, holder: job(WEB), budget: BUDGET, pollMs: 20 });
  assert.equal(await settled(taken, 3_000), true);
  assert.deepEqual(projects(path), [WEB]);
  (await taken).release();
});

test("a holder written by the old version, with no cost, counts as the whole budget", async (t) => {
  const { path } = scratch(t);
  const old = spawn("sleep", ["30"], { stdio: "ignore" });
  t.after(() => old.kill());
  writeFileSync(path, JSON.stringify({ pid: old.pid, project: "old", kind: "baseline", since: new Date().toISOString(), token: "old" }));
  const waits = [];
  const web = acquireGateLock({ path, holder: job(WEB), budget: BUDGET, pollMs: 20, onWait: (holder) => waits.push(holder.project) });
  assert.equal(await settled(web), false, "a job ran beside an old holder");
  assert.deepEqual(projects(path), ["old"]);
  assert.deepEqual(waits, ["old"]);
  rmSync(path);
  (await web).release();
});

test("a waiting big job goes before a small one that came later and would fit", async (t) => {
  const { path, track } = scratch(t);
  const running = track(hold(path, FULL));
  await running.held;
  const big = track(hold(path, FULL));
  await until(() => readdirSync(`${path}.d`).filter((name) => name.endsWith(".json")).length === 2, "the big job waits");
  const small = track(hold(path, WEB));
  assert.equal(await settled(small.held), false, "a later small job passed the waiting big one");
  running.kill("SIGTERM");
  await big.held;
  await small.held;
  const [first, second] = readGateHolders(path);
  assert.deepEqual([first.pid, second.pid], [big.pid, small.pid]);
  assert.ok(Date.parse(first.since) <= Date.parse(second.since));
});

test("a waiter that stopped polling does not hold up the ones behind it", async (t) => {
  const { path } = scratch(t);
  const suspended = spawn("sleep", ["30"], { stdio: "ignore" });
  t.after(() => suspended.kill());
  mkdirSync(`${path}.d`);
  const file = join(`${path}.d`, "1-suspended.json");
  writeFileSync(file, JSON.stringify({ pid: suspended.pid, since: null, cost: BUDGET, token: "suspended" }));
  const web = acquireGateLock({ path, holder: job(WEB), budget: BUDGET, pollMs: 20 });
  assert.equal(await settled(web), false, "a waiter that polled just now was passed");
  const minuteAgo = Date.now() / 1000 - 60;
  utimesSync(file, minuteAgo, minuteAgo);
  assert.equal(await settled(web, 3_000), true);
  (await web).release();
});

test("an epic's gate waits for a quiet machine and keeps every other check out", async (t) => {
  const { dir, path, track } = scratch(t);
  const web = track(hold(path, WEB));
  await web.held;
  let entered = false;
  let finish;
  const gate = withGateLock({ root: dir, config: {}, kind: "integration", path, budget: BUDGET, pollMs: 20, say: () => {} }, () => {
    entered = true;
    return new Promise((done) => { finish = done; });
  });
  await sleep(300);
  assert.equal(entered, false, "an integration gate ran beside another check");
  web.kill("SIGTERM");
  await until(() => entered, "the gate runs");
  const late = track(hold(path, WEB));
  assert.equal(await settled(late.held), false, "a check ran beside an integration gate");
  finish();
  await gate;
  await late.held;
});

test("every kind of epic gate holds the whole budget", async (t) => {
  const { dir, path } = scratch(t);
  for (const kind of ["baseline", "preflight baseline", "integration", "fix", "proof"]) {
    const cost = await withGateLock({ root: dir, config: {}, kind, path, budget: BUDGET, say: () => {} }, () => readGateHolder(path).cost);
    assert.equal(cost, BUDGET, kind);
  }
});

test("a gate runs anyway when the holders cannot be written", async (t) => {
  const { dir, path } = scratch(t);
  writeFileSync(`${path}.d`, "not a directory");
  const lines = [];
  assert.equal(await withGateLock({ root: dir, config: {}, kind: "fix", path, say: (line) => lines.push(line) }, () => "ran"), "ran");
  assert.match(lines.join("\n"), /could not take the gate lock/);
});

test("a waiter that gives up leaves nothing in the queue", async (t) => {
  const { path, track } = scratch(t);
  const running = track(hold(path, FULL));
  await running.held;
  await assert.rejects(acquireGateLock({ path, holder: job(FULL), budget: BUDGET, pollMs: 20, onWait: () => { throw new Error("gave up"); } }), /gave up/);
  assert.equal(readdirSync(`${path}.d`).length, 1);
});

const MACOS_PS = `    1     0  12:34.56  21040 /sbin/launchd
  501     1   0:00.03   2512 sh -c npm test
  502   501   1:02.50 204800 node /Users/me/My Apps/site/node_modules/.bin/vitest run
  503   502 125:00.25  102400 /opt/homebrew/bin/node worker.js
  600     1   2:00.00  51200 launchd_sim /Users/me/Library/Developer/CoreSimulator/Devices/ABC/data/var/run/launchd_bootstrap.plist
  601   600   3:00.00 102400 /Library/Developer/CoreSimulator/Volumes/iOS/usr/libexec/backboardd
  700     1   0:10.00  10240 /Applications/Xcode.app/Contents/SharedFrameworks/XCBuild.framework/Versions/A/PlugIns/XCBBuildService.bundle/Contents/MacOS/XCBBuildService
  800     1 1-00:00:01  20480 /opt/homebrew/opt/openjdk/bin/java -Xmx4g -cp /Users/me/.gradle/gradle-daemon-main.jar org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.10
  900     1   0:01.00   1024 grep launchd_sim XCBBuildService GradleDaemon
`;

test("macOS `ps` output is read, with spaces in paths and minutes past an hour", () => {
  const byPid = new Map(parseUsage(MACOS_PS).map((process) => [process.pid, process]));
  assert.equal(byPid.size, 9);
  assert.deepEqual(byPid.get(502), { pid: 502, ppid: 501, cpuS: 62.5, rssKb: 204800, args: "node /Users/me/My Apps/site/node_modules/.bin/vitest run" });
  assert.equal(byPid.get(503).cpuS, 7500.25);
  assert.equal(byPid.get(800).cpuS, 86_401);
  assert.deepEqual(parseUsage("  PID  PPID TIME RSS ARGS\n\n"), []);
});

test("the usage log counts the command and all below it, and keeps what macOS started elsewhere apart", async (t) => {
  const { dir } = scratch(t);
  const path = join(dir, "sub", "usage.jsonl");
  const later = MACOS_PS.replace("1:02.50 204800", "1:22.50 307200").replace("3:00.00 102400", "3:15.00 102400");
  const afterwards = "    1     0  12:34.56  21040 /sbin/launchd\n";
  let clock = 1_000_000;
  let reads = 0;
  const snapshots = [MACOS_PS.replace("1:02.50", "0:02.50").replace("125:00.25", "  0:00.00"), later.replace("1:22.50", "0:22.50").replace("125:00.25", "  0:00.00"), afterwards];
  const log = startUsageLog({
    pid: 501, command: "npm test", root: "/Users/me/site", kind: "coduo-gate", path, sampleMs: 1, now: () => clock,
    read: async () => {
      const text = snapshots[Math.min(reads, 2)];
      if (reads === 1) clock += 10_000;
      reads += 1;
      return parseUsage(text);
    },
  });
  await until(() => reads >= 4, "the command's processes are gone");
  clock += 2_000;
  log.stop();
  log.stop();
  const lines = readFileSync(path, "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  const { at, load1, ...row } = JSON.parse(lines[0]);
  assert.equal(at, new Date(1_000_000).toISOString());
  assert.equal(typeof load1, "number");
  assert.deepEqual(row, {
    project: "site", kind: "coduo-gate", command: "npm test", cost: costOf("npm test"), durationS: 12, samples: 2,
    meanCores: 2.25, peakCores: 2, peakMemoryMb: 402,
    elsewhere: {
      simulators: { meanCores: 1.5, peakCores: 1.5, peakMemoryMb: 150 },
      xcodeBuildService: { meanCores: 0, peakCores: 0, peakMemoryMb: 10 },
      gradleDaemons: { meanCores: 0, peakCores: 0, peakMemoryMb: 20 },
    },
  });
});

test("the usage log samples a real command with this machine's `ps`", async (t) => {
  const { dir } = scratch(t);
  const path = join(dir, "usage.jsonl");
  const command = "node -e 'const end = Date.now() + 3000; while (Date.now() < end);'; true";
  const child = spawn("sh", ["-c", command], { stdio: "ignore" });
  const log = startUsageLog({ pid: child.pid, command, root: dir, kind: "coduo-gate", path, sampleMs: 300 });
  await new Promise((done) => child.on("exit", done));
  log.stop();
  const row = JSON.parse(readFileSync(path, "utf8"));
  assert.ok(row.samples >= 2 && row.meanCores > 0 && row.peakMemoryMb > 10, JSON.stringify(row));
});

test("the usage log hides secrets, reports null when it saw too little, and never throws", async (t) => {
  const { dir } = scratch(t);
  const path = join(dir, "usage.jsonl");
  const broken = async () => { throw new Error("no ps"); };
  for (const command of ["API=made-up npm test -- --token made-up", 'cd /a && MY_TOKEN="made-up x" npm test', "curl -H 'Authorization: Bearer made-up'"]) {
    startUsageLog({ pid: 1, command, root: dir, kind: "coduo-gate", path, read: broken }).stop();
  }
  const text = readFileSync(path, "utf8");
  assert.doesNotMatch(text, /made-up/);
  const [row] = text.split("\n").map((line) => line && JSON.parse(line));
  assert.deepEqual([row.samples, row.meanCores, row.peakCores, row.peakMemoryMb], [0, null, null, null]);
  assert.doesNotThrow(() => startUsageLog({ path }).stop());
  assert.doesNotThrow(() => startUsageLog({ pid: 1, path: join(path, "under-a-file"), read: broken }).stop());
});

test("the usage log hides the password in a URL and keeps the rest", async (t) => {
  const { dir } = scratch(t);
  const path = join(dir, "usage.jsonl");
  const logged = (command) => {
    startUsageLog({ pid: 1, command, root: dir, kind: "coduo-gate", path, read: async () => [] }).stop();
    return JSON.parse(readFileSync(path, "utf8").trim().split("\n").at(-1)).command;
  };
  assert.equal(logged("git push https://x-access-token:made-up@github.com/o/r.git HEAD"), "git push https://x-access-token:***@github.com/o/r.git HEAD");
  assert.equal(logged("cd /a && DATABASE_URL=postgres://u:made/u@p@h/db npm test"), "cd /a && DATABASE_URL=postgres://u:***@h/db npm test");
  assert.doesNotMatch(logged(`echo ${"x".repeat(470)} https://u:made-up-made-up-made-up@h`), /made/);
});

test("the usage log does not keep its process alive", () => {
  const code = `import(${JSON.stringify(new URL("./gate-lock.mjs", import.meta.url).href)}).then(({ startUsageLog }) => { startUsageLog({ pid: process.pid, command: "npm test", root: "/tmp", kind: "coduo-gate" }); });`;
  assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", code], { timeout: 4_000 }).status, 0);
});
