import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { freePort } from "./free-port.mjs";
import { writeConfig } from "./test-helpers.mjs";
import { createTaskWorktree } from "./worktree.mjs";

const autoScript = fileURLToPath(new URL("./auto.mjs", import.meta.url));
const measureScript = fileURLToPath(new URL("./measure.mjs", import.meta.url));
const resetScript = fileURLToPath(new URL("./reset-task.mjs", import.meta.url));
const DAG = { epic: { id: "9" }, branch: "main", tasks: [
  { id: "401", title: "Lane", dependsOn: [], body: "" },
] };
const GATED_DAG = { ...DAG, tasks: [{ ...DAG.tasks[0], humanGated: true }] };
const QUIET = { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [], supervisor: false, pr: "off" };
const FAILED_LANE = "task(s) 401 did not pass";
const NO_NODE_MODULES = { ...QUIET, worktreeSetup: { link: ["node_modules"] } };

const fixture = (t, config = QUIET) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-stops-")));
  const repo = join(base, "repo");
  const bin = join(base, "bin");
  mkdirSync(repo);
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\ncase "$PWD" in ${join(base, "lanes")}/*) [ -e ${join(base, "builders-hang")} ] && exec sleep 60 ; [ -e hand.txt ] && echo hand >> ${join(base, "builds")} || echo clean >> ${join(base, "builds")} ;; esac\nif [ -e ${join(base, "probe-hangs")} ]; then touch ${join(base, "probe-started")}; sleep 2; fi\nexit 0\n`, { mode: 0o755 });
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "https://github.com/acme/stops.git");
  writeFileSync(join(repo, ".gitignore"), ".afk/\nnode_modules\n");
  writeConfig(repo, config);
  git("add", "-A");
  git("commit", "-qm", "base");
  const running = new Set();
  t.after(() => {
    for (const child of running) child.kill("SIGKILL");
    rmSync(base, { recursive: true, force: true });
  });
  const recordsPath = join(repo, ".afk", "runs", "stops.jsonl");
  const logPath = join(repo, ".afk", "agent-auto.log");
  const log = () => (existsSync(logPath) ? readFileSync(logPath, "utf8") : "");
  const start = async (env = {}, dag = DAG, { detached = false } = {}) => {
    const dagPath = join(base, "dag.json");
    writeFileSync(dagPath, JSON.stringify(dag));
    const child = spawn(process.execPath, [autoScript, `--dag=${dagPath}`], {
      cwd: repo,
      detached,
      stdio: "ignore",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        PORT: String(await freePort()),
        AFK_MEASURE_ROOT: join(base, "measure"),
        AFK_TRANSCRIPTS_ROOT: join(base, "transcripts"),
        AFK_WORKTREE_ROOT: join(base, "lanes"),
        ...env,
      },
    });
    running.add(child);
    const exited = new Promise((done) => child.on("exit", (code) => { running.delete(child); done(code); }));
    return { child, exited };
  };
  return {
    base, repo, git, log, recordsPath,
    installNodeModules: () => mkdirSync(join(repo, "node_modules")),
    start,
    builds: () => readFileSync(join(base, "builds"), "utf8").trim().split("\n"),
    launch: async (...args) => (await start(...args)).exited,
    stopABuildingRunWith: async (signal) => {
      const hang = join(base, "builders-hang");
      writeFileSync(hang, "");
      const { child, exited } = await start();
      const deadline = Date.now() + 60_000;
      while (!/builder 401 attempt \d+ started/.test(log())) {
        assert.ok(Date.now() < deadline && child.exitCode === null, log());
        await new Promise((done) => setTimeout(done, 50));
      }
      child.kill(signal);
      const code = await exited;
      rmSync(hang);
      return code;
    },
    stopDuringPreflightWith: async (signal) => {
      writeFileSync(join(base, "probe-hangs"), "");
      const { child, exited } = await start({}, DAG, { detached: true });
      const deadline = Date.now() + 60_000;
      while (!existsSync(join(base, "probe-started"))) {
        assert.ok(Date.now() < deadline && child.exitCode === null, log());
        await new Promise((done) => setTimeout(done, 50));
      }
      process.kill(-child.pid, signal);
      const code = await exited;
      rmSync(join(base, "probe-hangs"));
      rmSync(join(base, "probe-started"));
      return code;
    },
    records: () => readFileSync(recordsPath, "utf8").trim().split("\n").map((line) => JSON.parse(line)),
    stopKinds: () => {
      const script = `import(${JSON.stringify(measureScript)}).then(async (m) => { const row = await m.appendCloseRow({ root: process.cwd(), mark: false }); console.log(JSON.stringify(row.stops)); })`;
      const out = execFileSync(process.execPath, ["-e", script], {
        cwd: repo, encoding: "utf8", env: { ...process.env, AFK_MEASURE_ROOT: join(base, "measure"), AFK_TRANSCRIPTS_ROOT: join(base, "transcripts") },
      });
      return JSON.parse(out.trim().split("\n").at(-1)).map((stop) => stop.kind);
    },
  };
};

test("a run stopped by SIGINT and relaunched is a signal stop, not a fatal", async (t) => {
  const fx = fixture(t);
  assert.equal(await fx.stopABuildingRunWith("SIGINT"), 130, fx.log());
  assert.equal(await fx.launch(), 0, fx.log());
  assert.deepEqual(fx.stopKinds(), ["signal"]);
  assert.deepEqual(fx.records().map(({ kind, reason }) => [kind, reason]), [["signal", "SIGINT"], ["finished", FAILED_LANE]]);
});

test("a Ctrl-C during preflight is a signal stop, not an unknown one (#168)", async (t) => {
  const fx = fixture(t);
  assert.equal(await fx.stopDuringPreflightWith("SIGINT"), 130, fx.log());
  assert.deepEqual(fx.records().map(({ kind, reason }) => [kind, reason]), [["signal", "SIGINT"]]);
  assert.equal(await fx.launch(), 0, fx.log());
  assert.deepEqual(fx.records().map(({ kind }) => kind), ["signal", "finished"], "the next launch does not write the stop down again as unknown");
});

test("a run that dies on a thrown fatal and is relaunched is a fatal stop, recorded with its message", async (t) => {
  const fx = fixture(t, NO_NODE_MODULES);
  assert.equal(await fx.launch(), 1, fx.log());
  fx.installNodeModules();
  assert.equal(await fx.launch(), 0, fx.log());
  assert.deepEqual(fx.stopKinds(), ["fatal"]);
  assert.match(fx.records()[0].reason, /node_modules does not exist/);
});

test("a run killed with no time to record is written down once, as unknown, by the next launch", async (t) => {
  const fx = fixture(t);
  await fx.stopABuildingRunWith("SIGKILL");
  assert.equal(existsSync(fx.recordsPath), false);
  assert.equal(await fx.launch(), 0, fx.log());
  assert.equal(await fx.launch(), 0, fx.log());
  assert.deepEqual(fx.records().map((record) => record.reason), ["unknown (no exit recorded)", FAILED_LANE, FAILED_LANE]);
  assert.deepEqual(fx.stopKinds(), ["unknown", "finished"]);
});

test("a relaunch refused by preflight does not replace the reason the run before it stopped", async (t) => {
  const fx = fixture(t);
  await fx.stopABuildingRunWith("SIGTERM");
  assert.equal(await fx.launch({ PATH: "/usr/bin:/bin" }), 1, fx.log());
  assert.match(fx.log(), /preflight failed/);
  assert.equal(await fx.launch(), 0, fx.log());
  assert.deepEqual(fx.records().map((record) => record.kind), ["signal", "start refused", "finished"]);
  assert.deepEqual(fx.stopKinds(), ["signal"]);
});

test("a circuit-breaker halt is recorded with what tripped it", async (t) => {
  const fx = fixture(t, { ...QUIET, worktreeSetup: { run: ["echo 'ENOSPC: no space left on device' >&2; exit 1"] } });
  assert.equal(await fx.launch(), 1, fx.log());
  const [record] = fx.records();
  assert.equal(record.kind, "halt", fx.log());
  assert.match(record.reason, /never reached the API/);
});

test("a red baseline is recorded as a red gate halt", async (t) => {
  const fx = fixture(t, { ...QUIET, baselineChecks: ["exit 3"] });
  assert.equal(await fx.launch(), 1, fx.log());
  assert.deepEqual(fx.records().map(({ kind, reason }) => [kind, reason]), [["red gate halt", "baseline: exit 3"]]);
});

test("a run parked at a human gate records the task it waits on", async (t) => {
  const fx = fixture(t);
  assert.equal(await fx.launch({}, GATED_DAG), 0, fx.log());
  assert.deepEqual(fx.records().map(({ kind, reason }) => [kind, reason]), [["human gate", "waiting on 401"]]);
});

test("a stop with no record is unknown, and a torn line does not lose the records around it", async (t) => {
  const fx = fixture(t, NO_NODE_MODULES);
  await fx.launch();
  fx.installNodeModules();
  await fx.launch();
  const written = readFileSync(fx.recordsPath, "utf8");
  writeFileSync(fx.recordsPath, `{"kind":"fat\n${written}`);
  assert.deepEqual(fx.stopKinds(), ["fatal"]);
  rmSync(fx.recordsPath);
  assert.equal(fx.stopKinds()[0], "unknown");
  appendFileSync(fx.recordsPath, `${JSON.stringify({ at: "not a time", kind: "fatal" })}\n`);
  assert.equal(fx.stopKinds()[0], "unknown");
});

test("a stop during lane checks, then afk reset, still starts the next builder from the kept hand commit (#168)", async (t) => {
  const fx = fixture(t, { ...QUIET, defaultChecks: ["sh check.sh"] });
  const [hang, started] = ["checks-hang", "check-started"].map((name) => join(fx.base, name));
  writeFileSync(join(fx.repo, "check.sh"), `if [ -e ${hang} ]; then touch ${started}; sleep 60; fi\n`);
  fx.git("add", "-A");
  fx.git("commit", "-qm", "check");
  const previous = process.env.AFK_WORKTREE_ROOT;
  process.env.AFK_WORKTREE_ROOT = join(fx.base, "lanes");
  let worktree;
  try {
    ({ worktree } = createTaskWorktree({ root: fx.repo, id: "401", baseSha: "main" }));
  } finally {
    if (previous === undefined) delete process.env.AFK_WORKTREE_ROOT;
    else process.env.AFK_WORKTREE_ROOT = previous;
  }
  writeFileSync(join(worktree, "hand.txt"), "kept\n");
  execFileSync("git", ["add", "-A"], { cwd: worktree });
  execFileSync("git", ["commit", "-qm", "by hand"], { cwd: worktree });
  const hand = fx.git("rev-parse", "afk/task-401").trim();

  writeFileSync(hang, "");
  const { child, exited } = await fx.start();
  const deadline = Date.now() + 60_000;
  while (!existsSync(started)) {
    assert.ok(Date.now() < deadline && child.exitCode === null, fx.log());
    await new Promise((done) => setTimeout(done, 50));
  }
  child.kill("SIGINT");
  assert.equal(await exited, 130, fx.log());
  rmSync(hang);
  assert.equal(fx.git("rev-parse", "afk/task-401").trim(), hand, "the stop left the task branch off its kept hand commit");

  execFileSync(process.execPath, [resetScript, "401"], { cwd: fx.repo, encoding: "utf8" });
  assert.equal(await fx.launch(), 0, fx.log());
  const builds = fx.builds();
  assert.ok(builds.length >= 2, fx.log());
  assert.deepEqual(builds.filter((build) => build !== "hand"), [], "a builder after the reset started from a tree without the hand commit");
});
