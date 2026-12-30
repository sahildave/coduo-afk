import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { cloudDashboard } from "./cloud-dashboard.mjs";
import { mirrorDirFor } from "./dashboard-mirror.mjs";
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

const mirrorOf = async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-mirrored-"));
  const mirror = join(root, "shared", "afk-dashboard");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const attempt = join(root, ".afk", "runs", "42", "builder-1");
  mkdirSync(attempt, { recursive: true });
  writeFileSync(join(root, ".afk", "state.json"), JSON.stringify(runningEpic));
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

const openPage = ({ mirror, now = Date.now() }) => {
  const [, shim] = cloudDashboard().match(/<script>\n([\s\S]*?)<\/script>/);
  const note = { textContent: "", className: "" };
  const files = {
    list: async () => ({ entries: readdirSync(mirror).map((name) => ({ path: `afk-dashboard/${name}`, isDirectory: false })) }),
    read: async (path) => ({ bytes: readFileSync(join(mirror, basename(path))) }),
  };
  const window = { claude: { use: async () => files } };
  class Clock extends Date { static now() { return now; } }
  vm.runInNewContext(shim, { window, document: { getElementById: () => note }, URL, TextDecoder, Date: Clock, Promise, Map, JSON, Math });
  const ask = async (path) => (await window.fetch(`https://page.example${path}`)).json();
  return { ask, note };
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

test("only a cloud run copies its dashboard, unless a folder is named or it is turned off", () => {
  const mounted = () => true;
  assert.equal(mirrorDirFor({}, mounted), null);
  assert.equal(mirrorDirFor({ CLAUDE_CODE_REMOTE: "true" }, () => false), null);
  assert.equal(mirrorDirFor({ CLAUDE_CODE_REMOTE: "true" }, mounted), "/mnt/project-files/afk-dashboard");
  assert.equal(mirrorDirFor({ CLAUDE_CODE_REMOTE: "true", AFK_DASHBOARD_MIRROR: "" }, mounted), null);
  assert.equal(mirrorDirFor({ AFK_DASHBOARD_MIRROR: "/x" }, mounted), "/x");
});
