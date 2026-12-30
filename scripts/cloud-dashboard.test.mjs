import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { cloudDashboard } from "./cloud-dashboard.mjs";
import { mirrorDirFor } from "./dashboard-mirror.mjs";
import { startDashboard } from "./dashboard-process.mjs";
import { freePort } from "./free-port.mjs";

const until = async (read, what) => {
  for (let i = 0; i < 100; i += 1) {
    try {
      const value = read();
      if (value) return value;
    } catch {}
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
};

const runningEpic = {
  orchestratorPid: process.pid,
  activeWorkers: { a: { taskId: "42", attempt: 1, pid: process.pid } },
  dag: { epic: { id: "40", title: "Stars" }, branch: "feat/40", tasks: [{ id: "41", title: "Data", dependsOn: [] }, { id: "42", title: "Stars", dependsOn: ["41"] }] },
  tasks: { 41: { lifecycle: "passed" }, 42: { lifecycle: "running" } },
};

const mirrorOf = async (t, state = runningEpic) => {
  const root = mkdtempSync(join(tmpdir(), "afk-mirrored-"));
  const mirror = join(root, "shared", "afk-dashboard");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const attempt = join(root, ".afk", "runs", "42", "builder-1");
  mkdirSync(attempt, { recursive: true });
  writeFileSync(join(root, ".afk", "state.json"), JSON.stringify(state));
  writeFileSync(join(attempt, "agent-output.log"), "red check: stars\n");
  const server = spawn(process.execPath, [fileURLToPath(new URL("./dashboard-server.mjs", import.meta.url))], {
    cwd: root, stdio: "ignore", env: { ...process.env, PORT: String(await freePort()), AFK_DASHBOARD_MIRROR: mirror },
  });
  t.after(() => server.kill("SIGKILL"));
  const base = join(mirror, `${basename(root)}-40`);
  const read = (suffix) => JSON.parse(readFileSync(`${base}${suffix}`, "utf8"));
  await until(() => read(".logs.json"), "the first mirror");
  return { server, mirror, read };
};

const openPage = ({ mirror, now = Date.now(), beforeRead = () => {}, embed = null }) => {
  const [, shim] = cloudDashboard().match(/<script>\n([\s\S]*?)<\/script>/);
  const note = { textContent: "", className: "" };
  const summary = { innerHTML: "" };
  const started = [];
  const held = { textContent: "dashboard", replaceWith: (script) => started.push(script.textContent) };
  const elements = { summary, "dashboard-script": held };
  const classes = new Set();
  const files = {
    list: async () => ({ entries: readdirSync(mirror).map((name) => ({ path: `afk-dashboard/${name}`, isDirectory: false })) }),
    read: async (path) => { await beforeRead(basename(path)); return { bytes: readFileSync(join(mirror, basename(path))) }; },
  };
  const window = { claude: { use: async (name) => (name === "embed" ? embed : files) } };
  let time = now;
  class Clock extends Date { static now() { return time; } }
  vm.runInNewContext(shim, { window, document: { getElementById: (id) => elements[id] ?? note, createElement: () => ({}), documentElement: { classList: classes } }, setInterval: () => 0, URL, TextDecoder, setTimeout: (done, ms) => setTimeout(done, ms === 15_000 ? 5_000 : 1).unref(), Date: Clock, Promise, Map, JSON, Math });
  const ask = async (path) => (await window.fetch(`https://page.example${path}`)).json();
  return { ask, note, summary, started, classes, later: (ms) => { time += ms; } };
};

test("a run's dashboard copies itself to the shared folder, and the page shows the same graph and logs", async (t) => {
  const { mirror } = await mirrorOf(t);
  const { ask, note } = openPage({ mirror });
  const state = await ask("/state");
  assert.deepEqual(state.tasks.map(({ id, status }) => [id, status]), [["41", "passed"], ["42", "running"]]);
  assert.deepEqual([...state.tasks[1].dependsOn], ["41"]);
  assert.match(note.textContent, /^Live from the cloud/);
  assert.match((await ask("/task-log?id=42")).timeline, /red check: stars/);
  const [peer] = await ask("/peers");
  assert.equal(peer.epic.id, "40");
});

test("a run that ended says so in its last copy", async (t) => {
  const { server, mirror, read } = await mirrorOf(t);
  server.kill("SIGTERM");
  await until(() => read(".json").final, "the last copy");
  const { ask, note } = openPage({ mirror });
  await ask("/state");
  assert.match(note.textContent, /^This run stopped on/);
});

test("a machine that went quiet is never shown as running", async (t) => {
  const { mirror } = await mirrorOf(t);
  const { ask, note } = openPage({ mirror, now: Date.now() + 10 * 60_000 });
  const state = await ask("/state");
  assert.equal(state.runtime.orchestrator.alive, false);
  assert.equal(state.tasks[1].status, "stale");
  assert.match(note.textContent, /^Nothing heard since/);
});

test("a dead runner whose dashboard lives on is not called live", async (t) => {
  const { mirror } = await mirrorOf(t, { ...runningEpic, orchestratorPid: null, activeWorkers: {} });
  const { ask, note } = openPage({ mirror });
  await ask("/state");
  assert.match(note.textContent, /^The runner is not running/);
});

test("a running epic whose file is busy is waited for, never replaced by an old run", async (t) => {
  const { mirror, read } = await mirrorOf(t);
  writeFileSync(join(mirror, "a-old-7.json"), JSON.stringify({ ...read(".json"), at: new Date(Date.now() - 3_600_000).toISOString() }));
  let busy = 5;
  const beforeRead = (name) => {
    if (name === "a-old-7.json" || busy-- <= 0) return;
    throw Object.assign(new Error("busy"), { code: "rate_limited" });
  };
  const { ask, note } = openPage({ mirror, beforeRead });
  const first = await Promise.race([ask("/state"), new Promise((done) => setTimeout(done, 300, "waiting"))]);
  assert.equal(first, "waiting");
  assert.match(note.textContent, /Trying again/);
  await ask("/state");
  assert.match(note.textContent, /^Live from the cloud/);
});

test("a read that hangs does not keep a quiet run looking live", async (t) => {
  const { mirror } = await mirrorOf(t);
  let hang = false;
  const { ask, note, later } = openPage({ mirror, beforeRead: () => (hang ? new Promise(() => {}) : null) });
  await ask("/state");
  assert.match(note.textContent, /^Live from the cloud/);
  hang = true;
  later(4 * 60_000);
  await Promise.race([ask("/state"), new Promise((done) => setTimeout(done, 300))]);
  assert.match(note.textContent, /^Nothing heard since/);
});

test("a lane worktree of a quiet machine is stale, not running", async (t) => {
  const { mirror, read } = await mirrorOf(t);
  const run = read(".json");
  run.state.runtime.worktrees = [{ name: "lane", taskId: "42", state: "running" }];
  run.final = true;
  const copy = mkdtempSync(join(tmpdir(), "afk-mirror-copy-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  writeFileSync(join(copy, "run.json"), JSON.stringify(run));
  const state = await openPage({ mirror: copy }).ask("/state");
  assert.equal(state.runtime.worktrees[0].state, "stale");
});

test("a shared folder that blocks does not keep the dashboard alive after its runner stops it", { timeout: 20_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-blocked-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".afk"));
  mkdirSync(join(root, "shared"));
  writeFileSync(join(root, ".afk", "state.json"), JSON.stringify(runningEpic));
  assert.equal(spawnSync("mkfifo", [join(root, "shared", `${basename(root)}-40.json`)]).status, 0);
  const saved = process.env.AFK_DASHBOARD_MIRROR;
  process.env.AFK_DASHBOARD_MIRROR = join(root, "shared");
  t.after(() => { if (saved === undefined) delete process.env.AFK_DASHBOARD_MIRROR; else process.env.AFK_DASHBOARD_MIRROR = saved; });
  const options = { root, port: await freePort(), logPath: join(root, "log") };
  const dashboard = await startDashboard(options);
  dashboard.stop();
  await new Promise((done) => setTimeout(done, 100));
  const next = await startDashboard(options);
  t.after(() => process.kill(next.pid, "SIGKILL"));
  assert.equal(next.reused, false, "a run started during the last copy gets a dashboard of its own");
  const gone = () => { try { process.kill(dashboard.pid, 0); return false; } catch { return true; } };
  for (let i = 0; i < 80 && !gone(); i += 1) await new Promise((done) => setTimeout(done, 100));
  assert.ok(gone());
});

test("only a cloud run copies its dashboard, unless a folder is named or it is turned off", () => {
  const mounted = () => true;
  assert.equal(mirrorDirFor({}, mounted), null);
  assert.equal(mirrorDirFor({ CLAUDE_CODE_REMOTE: "true" }, () => false), null);
  assert.equal(mirrorDirFor({ CLAUDE_CODE_REMOTE: "true" }, mounted), "/mnt/project-files/afk-dashboard");
  assert.equal(mirrorDirFor({ CLAUDE_CODE_REMOTE: "true", AFK_DASHBOARD_MIRROR: "" }, mounted), null);
  assert.equal(mirrorDirFor({ AFK_DASHBOARD_MIRROR: "/x" }, mounted), "/x");
  assert.equal(mirrorDirFor({ CLAUDE_CODE_REMOTE: "true", NODE_TEST_CONTEXT: "child-v8" }, mounted), null);
});

test("on its own the page starts the full dashboard", async (t) => {
  const { mirror } = await mirrorOf(t);
  const { started, classes } = openPage({ mirror });
  await until(() => started.length, "the dashboard to start");
  assert.deepEqual(started, ["dashboard"]);
  assert.equal(classes.has("summary"), false);
});

test("embedded with view summary, the page shows one line per run and tells the host", async (t) => {
  const { mirror } = await mirrorOf(t);
  const heard = [];
  const embed = { input: () => ({ view: "summary" }), emit: (message) => heard.push(message), fit: () => {} };
  const { summary, started, classes } = openPage({ mirror, embed });
  await until(() => heard.length, "the summary");
  assert.equal(classes.has("summary"), true);
  assert.deepEqual(started, [], "the full dashboard never starts in a summary");
  const [run] = heard[0].runs;
  assert.deepEqual([run.epic, run.title, run.state, run.done, run.total], ["40", "Stars", "live", 1, 2]);
  assert.match(summary.innerHTML, /#40 Stars/);
  assert.match(summary.innerHTML, /1 of 2 tickets done/);
});

test("a summary escapes what the run reports", async (t) => {
  const { mirror } = await mirrorOf(t, { ...runningEpic, dag: { ...runningEpic.dag, epic: { id: "40", title: "<img src=x>" } } });
  const heard = [];
  const embed = { input: () => ({ view: "summary" }), emit: (message) => heard.push(message) };
  const { summary } = openPage({ mirror, embed });
  await until(() => heard.length, "the summary");
  assert.doesNotMatch(summary.innerHTML, /<img/);
});
