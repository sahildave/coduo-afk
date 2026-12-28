import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_BASELINE_TIMEOUT_MS, onlyStatusFlushSince, runAuto, runBaselineChecks, sameGreenBaseline,
} from "./auto.mjs";
import { holdGateLock, readConfig, writeConfig } from "./test-helpers.mjs";
import { closeoutGatePath, runCloseoutGate } from "./fixer.mjs";
import * as lib from "./lib.mjs";
import * as auto from "./auto.mjs";
import { isBaselineInertPath, sweepRunArtefacts } from "./sweep.mjs";
import { freePort } from "./free-port.mjs";
import { toolchainVersions } from "./toolchain.mjs";

test("a baseline command is killed at its configured timeout and named", async () => {
  const lines = [];
  const started = Date.now();
  const result = await runBaselineChecks({
    commands: [`${process.execPath} -e "setTimeout(() => {}, 5000)"`],
    cwd: process.cwd(),
    timeoutMs: 80,
    heartbeatMs: 20,
    say: (line) => lines.push(line),
  });
  assert.equal(result.ok, false);
  assert.equal(result.result.timedOut, true);
  assert.ok(Date.now() - started < 1000, "the sub-second timeout was not enforced");
  assert.match(result.command, /setTimeout/);
});

test("a slow baseline emits heartbeat lines while it runs", async () => {
  const lines = [];
  const result = await runBaselineChecks({
    commands: [`${process.execPath} -e "setTimeout(() => {}, 90)"`],
    cwd: process.cwd(),
    timeoutMs: 1000,
    heartbeatMs: 20,
    say: (line) => lines.push(line),
  });
  assert.equal(result.ok, true);
  assert.ok(lines.some((line) => /baseline check still running/.test(line)));
});

test("the baseline timeout default is ten minutes", () => {
  assert.equal(DEFAULT_BASELINE_TIMEOUT_MS, 600_000);
});

process.setMaxListeners(60);

const fakeClaude = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-baseline-bin-"));
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "claude"), 0o755);
  return bin;
})();

const baselineRepo = ({ pendingStatusUpdates, rust = false } = {}) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "afk-baseline-skip-")));
  const counter = join(realpathSync(mkdtempSync(join(tmpdir(), "afk-baseline-count-"))), "runs");
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  const command = `echo run >> ${counter}`;
  const rustCounter = `${counter}-rust`;
  const rustCommand = `echo rust:test >> ${rustCounter}`;
  writeConfig(repo, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: rust ? [command, rustCommand] : [command] });
  git("add", ".");
  git("commit", "-m", "base");
  mkdirSync(join(repo, ".afk"), { recursive: true });
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify({
    version: 1, orchestratorPid: null, activeWorkers: {}, integrationQueue: [], activeIntegrator: null,
    tasks: { 204: { lifecycle: "passed", builderAttempt: 1, integrationAttempt: 1 } },
    ...(pendingStatusUpdates ? { pendingStatusUpdates } : {}),
  }));
  const count = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).length : 0);
  const chainRuns = () => count(counter);
  const baselines = () => {
    const path = join(repo, ".afk", "runs", "gate-events.jsonl");
    return (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [])
      .filter((event) => event.kind === "baseline");
  };
  const runs = () => baselines().length;
  const rustRuns = () => baselines().filter((event) => (event.commands ?? []).some((check) => check.command === rustCommand)).length;
  const head = () => git("rev-parse", "HEAD").stdout.trim();
  const state = () => JSON.parse(readFileSync(join(repo, ".afk", "state.json"), "utf8"));
  const log = () => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");
  return { repo, git, command, rustCommand, chainRuns, runs, rustRuns, head, state, log, cleanup: () => rmSync(repo, { recursive: true, force: true }) };
};

const DAG = {
  epic: { id: "203", title: "Stripe subscriptions" },
  branch: "main",
  tasks: [{ id: "204", title: "task 204", dependsOn: [], checks: ["true"], allowedPaths: ["**"] }],
};

const ISOLATED = ["AFK_GATE_LOCK_DIR", "AFK_TRANSCRIPTS_ROOT", "AFK_LANES_CACHE", "AFK_COS_ROOT"];

const start = async (repo, config = readConfig(repo), extra = {}, { port } = {}) => {
  const previousPath = process.env.PATH;
  const previousPort = process.env.PORT;
  const previous = Object.fromEntries(ISOLATED.map((key) => [key, process.env[key]]));
  const scratch = mkdtempSync(join(tmpdir(), "afk-baseline-env-"));
  process.env.AFK_GATE_LOCK_DIR ??= join(scratch, "gate-lock");
  process.env.AFK_TRANSCRIPTS_ROOT ??= join(scratch, "transcripts");
  process.env.AFK_LANES_CACHE ??= join(scratch, "lanes-cache.json");
  process.env.AFK_COS_ROOT ??= join(scratch, "cos");
  process.env.PATH = `${fakeClaude}:${previousPath}`;
  process.env.PORT = String(port ?? (await freePort()));
  try {
    return await runAuto({
      config, dag: DAG, root: repo, interactive: false,
      hostLoad: () => 0,
      verify: async () => ({ version: 1, status: "ok", summary: "Reviewed.", criteria: [], findings: [], mustFix: [], problems: [], outstanding: [] }),
      commentOnEpic: () => ({ status: 0 }),
      ...extra,
    });
  } finally {
    process.env.PATH = previousPath;
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(scratch, { recursive: true, force: true });
  }
};

test("a cold start runs the baseline and records the green head and commands (#145)", async () => {
  const fx = baselineRepo();
  try {
    const head = fx.head();
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1, "no record, so the baseline ran");
    assert.equal(fx.state().lastGreenBaseline.headSha, head);
    assert.deepEqual(fx.state().lastGreenBaseline.commands, [fx.command]);
  } finally {
    fx.cleanup();
  }
});

test("a dashboard that cannot start does not stop the epic: one warning, then the baseline", async () => {
  const fx = baselineRepo();
  const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });
  await new Promise((done) => squatter.listen(0, "127.0.0.1", done));
  try {
    const snapshot = join(fx.repo, "state-mid-run.json");
    const config = readConfig(fx.repo);
    config.baselineChecks = [...config.baselineChecks, `cp .afk/state.json ${snapshot}`];
    const code = await start(fx.repo, config, {}, { port: squatter.address().port });
    assert.equal(code, 0, fx.log());
    assert.equal(fx.runs(), 1, "the baseline ran");
    assert.match(fx.log(), /warning: the dashboard did not start; carrying on without it\. Dashboard failed to start on http:\/\/127\.0\.0\.1:\d+; see .*dashboard\.log/);
    assert.doesNotMatch(fx.log(), /did not answer \/health/);
    const midRun = JSON.parse(readFileSync(snapshot, "utf8"));
    assert.match(midRun.dashboardSkipped?.reason ?? "", /Dashboard failed to start/);
    assert.equal(midRun.dashboard, null);
    assert.equal(fx.state().dashboardSkipped, undefined, "the ended run left dashboardSkipped behind");
  } finally {
    squatter.close();
    fx.cleanup();
  }
});

test("an Infisical refusal before the baseline leaves no dashboardSkipped behind for `afk start` to read as up", async () => {
  const fx = baselineRepo();
  const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });
  await new Promise((done) => squatter.listen(0, "127.0.0.1", done));
  try {
    const config = readConfig(fx.repo);
    config.baselineChecks = [...config.baselineChecks, "infisical run -- true"];
    const code = await start(fx.repo, config, {
      preflightProbeOverrides: { infisicalProbe: () => ({ status: 0 }) },
      infisicalProbe: () => false,
    }, { port: squatter.address().port });
    assert.equal(code, 1, fx.log());
    assert.match(fx.log(), /warning: the dashboard did not start; carrying on without it/, "fixture precondition: the dashboard start failed");
    assert.match(fx.log(), /baseline gate not run; no builders were spawned/, "fixture precondition: the Infisical refusal ran");
    assert.equal(fx.runs(), 0);
    const state = fx.state();
    assert.equal(state.dashboardSkipped, undefined, "the refused run left dashboardSkipped behind");
    assert.equal(state.dashboard ?? null, null, "the refused run left a dashboard behind");
  } finally {
    squatter.close();
    fx.cleanup();
  }
});

test("a throw between the dashboard step and the scheduler clears every field `afk start` reads as up (#279)", async () => {
  const fx = baselineRepo();
  const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });
  await new Promise((done) => squatter.listen(0, "127.0.0.1", done));
  try {
    await assert.rejects(
      start(fx.repo, readConfig(fx.repo), {
        baselineGate: async () => { throw new Error("the gate could not run"); },
      }, { port: squatter.address().port }),
      /the gate could not run/,
    );
    assert.match(fx.log(), /warning: the dashboard did not start; carrying on without it/, "fixture precondition: the dashboard start failed");
    const state = fx.state();
    assert.equal("dashboardSkipped" in state, false, "the thrown run left dashboardSkipped behind");
    assert.equal(state.dashboard ?? null, null, "the thrown run left a dashboard behind");
    assert.equal(state.orchestratorPid ?? null, null, "the thrown run left its pid behind");
  } finally {
    squatter.close();
    fx.cleanup();
  }
});

test("a run without a dashboard is in the machine's no-dashboard record while it runs, and off it after (#279)", async () => {
  const fx = baselineRepo();
  const squatter = createServer((_, res) => { res.writeHead(404); res.end(); });
  await new Promise((done) => squatter.listen(0, "127.0.0.1", done));
  const cos = mkdtempSync(join(tmpdir(), "afk-baseline-cos-"));
  const previous = process.env.AFK_COS_ROOT;
  process.env.AFK_COS_ROOT = cos;
  try {
    const record = join(cos, "no-dashboard.json");
    const snapshot = join(fx.repo, "record-mid-run.json");
    const config = readConfig(fx.repo);
    config.baselineChecks = [...config.baselineChecks, `cp ${record} ${snapshot}`];
    const code = await start(fx.repo, config, {}, { port: squatter.address().port });
    assert.equal(code, 0, fx.log());
    assert.match(fx.log(), /warning: the dashboard did not start; carrying on without it/, "fixture precondition: the dashboard start failed");
    assert.deepEqual(JSON.parse(readFileSync(snapshot, "utf8")), [fx.repo]);
    assert.equal(JSON.parse(readFileSync(record, "utf8")).includes(fx.repo), false, "the ended run left its root in the record");
  } finally {
    if (previous === undefined) delete process.env.AFK_COS_ROOT;
    else process.env.AFK_COS_ROOT = previous;
    rmSync(cos, { recursive: true, force: true });
    squatter.close();
    fx.cleanup();
  }
});

test("a restart at the same head with the same commands skips the baseline and says so (#145)", async () => {
  const fx = baselineRepo();
  try {
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1);
    const green = fx.state().lastGreenBaseline.headSha;
    assert.equal(fx.head(), green, "fixture precondition: the first run left the head where it went green");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1, "the second start re-ran a baseline nothing had changed");
    assert.match(fx.log(), /baseline check skipped — (it|the closeout fix gate) went green at [0-9a-f]{12} with these 1 command\(s\)/);
  } finally {
    fx.cleanup();
  }
});

test("the runner's own status commit between two starts does not cost a second baseline (#145)", async () => {
  const fx = baselineRepo({ pendingStatusUpdates: { 204: "passed" } });
  try {
    const green = fx.head();
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1);
    assert.notEqual(fx.head(), green, "fixture precondition: the first run committed its status flush");
    assert.deepEqual(
      fx.git("diff", "--name-only", green, "HEAD").stdout.trim().split("\n"),
      ["docs/progress/203.md"],
      "fixture precondition: and nothing else",
    );
    rmSync(closeoutGatePath(fx.repo, "203"));
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1, "a status-flush commit re-ran the baseline");
    assert.match(fx.log(), /baseline check skipped — .*only the runner's status commits have landed since/);
  } finally {
    fx.cleanup();
  }
});

test("a moved head or a changed check list still runs the baseline (#145)", async () => {
  const fx = baselineRepo();
  try {
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1);

    writeFileSync(join(fx.repo, "more.txt"), "a commit after the green baseline\n");
    fx.git("add", ".");
    fx.git("commit", "-m", "moved");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 2, "the head moved, so the baseline ran");

    assert.equal(fx.state().lastGreenBaseline.headSha, fx.head());
    await start(fx.repo, { ...readConfig(fx.repo), baselineChecks: [fx.command, "true"] });
    assert.equal(fx.runs(), 3, "the check list changed, so the baseline ran");
  } finally {
    fx.cleanup();
  }
});

test("sameGreenBaseline matches only a recorded sha, an identical command list and the same toolchain", () => {
  const toolchain = { node: "v22.1.0" };
  const record = { headSha: "abc", commands: ["npm test", "npm run lint"], toolchain, at: "t" };
  const key = { headSha: "abc", commands: record.commands, toolchain };
  assert.equal(sameGreenBaseline(record, key), true);
  assert.equal(sameGreenBaseline(undefined, key), false, "cold start");
  assert.equal(sameGreenBaseline(record, { ...key, headSha: "def" }), false, "moved head");
  assert.equal(sameGreenBaseline(record, { ...key, commands: ["npm test"] }), false, "changed commands");
  assert.equal(sameGreenBaseline({ ...record, headSha: null }, { ...key, headSha: null }), false, "no git");
  assert.equal(sameGreenBaseline(record, { ...key, toolchain: { node: "v22.2.0" } }), false, "changed node");
  assert.equal(sameGreenBaseline(record, { ...key, toolchain: { ...toolchain, xcodebuild: "Xcode 27.1" } }), false, "Xcode installed");
  assert.equal(sameGreenBaseline({ ...record, toolchain: undefined }, key), false, "a record from before toolchains were kept");
  assert.equal(sameGreenBaseline({ ...record, toolchain: null }, { ...key, toolchain: null }), false, "versions that could not be read");
  const flushOnly = (from, to) => from === "abc" && to === "def";
  assert.equal(sameGreenBaseline(record, { ...key, headSha: "def" }, flushOnly), true, "status commits only");
});

test("onlyStatusFlushSince passes status commits only, and fails closed on anything else", () => {
  const fx = baselineRepo();
  try {
    const commit = (path, text) => {
      mkdirSync(join(fx.repo, path, ".."), { recursive: true });
      writeFileSync(join(fx.repo, path), text);
      fx.git("add", "-f", path);
      fx.git("commit", "-m", path);
      return fx.head();
    };
    const base = fx.head();
    assert.equal(onlyStatusFlushSince(fx.repo, base, base), true, "same commit");
    const flushed = commit("docs/progress/203.md", "| 204 | passed |\n");
    const ledger = commit(".afk/ledger.jsonl", "{}\n");
    assert.equal(onlyStatusFlushSince(fx.repo, base, ledger), true, "progress table, then ledger");
    const real = commit("src/app.js", "export {};\n");
    assert.equal(onlyStatusFlushSince(fx.repo, base, real), false, "a real commit");
    assert.equal(onlyStatusFlushSince(fx.repo, real, flushed), false, "not an ancestor");
    assert.equal(onlyStatusFlushSince(fx.repo, null, real), false, "no record");
    fx.git("mv", "src/app.js", ".afk/app.js");
    fx.git("commit", "-m", "move a source file into .afk");
    assert.equal(onlyStatusFlushSince(fx.repo, real, fx.head()), false, "a rename out of the source tree");
  } finally {
    fx.cleanup();
  }
});

const commitFile = (fx, path, text) => {
  mkdirSync(join(fx.repo, path, ".."), { recursive: true });
  writeFileSync(join(fx.repo, path), text);
  fx.git("add", "-f", path);
  fx.git("commit", "-m", path);
  return fx.head();
};

const passFixGate = async (fx, path = "src/fixed.js") => {
  const headBefore = fx.head();
  commitFile(fx, path, "export const fixed = true;\n");
  const gate = await runCloseoutGate({
    root: fx.repo,
    config: readConfig(fx.repo),
    epicId: "203",
    headBefore,
    runChecks: ({ commands, cwd }) => runBaselineChecks({ commands, cwd, say: () => {} }),
  });
  assert.equal(gate.status, "passed", "fixture precondition: the fix gate went green");
  assert.equal(gate.fixSha, fx.head());
  return gate;
};

test("a relaunch at the head a closeout fix gate passed skips the baseline (#176 W2)", async () => {
  const fx = baselineRepo();
  try {
    await passFixGate(fx);
    assert.equal(fx.chainRuns(), 1, "fixture precondition: the gate ran the chain once");
    assert.equal(fx.state().lastGreenBaseline, undefined, "fixture precondition: no baseline has ever gone green");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 0, "the baseline re-ran over the tree the fix gate had just passed");
    assert.match(fx.log(), /baseline check skipped — the closeout fix gate went green at [0-9a-f]{12}/);
  } finally {
    fx.cleanup();
  }
});

test("the closeout of a run whose baseline just passed does not run the chain again (#150)", async () => {
  const fx = baselineRepo();
  try {
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1, "fixture precondition: the baseline ran");
    assert.equal(fx.chainRuns(), 1, "the closeout gate repeated the baseline");
    assert.match(fx.log(), /closeout fix gate reused the green baseline at [0-9a-f]{12}/);
    assert.match(fx.log(), /closeout tip .* gated: \*\*yes\*\* — no fix commit; the baseline ran the same 1 check/);
  } finally {
    fx.cleanup();
  }
});

test("the runner's own artefact sweep after a green fix gate does not cost a baseline (#176 W2)", async () => {
  const fx = baselineRepo();
  try {
    await passFixGate(fx, ".agents/evidence/204/01-after.png");
    const swept = sweepRunArtefacts({ root: fx.repo, epicId: "203", ids: ["204"] });
    assert.ok(swept.commit, "fixture precondition: the sweep committed");
    assert.deepEqual(
      fx.git("show", "--name-only", "--format=", "HEAD").stdout.trim().split("\n"),
      [".agents/evidence/204/01-after.png"],
      "fixture precondition: the sweep commit touches only .agents/evidence/",
    );
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 0, "the runner's own sweep commit re-ran the baseline");
    assert.match(fx.log(), /baseline check skipped — .*only the runner's status commits have landed since/);
  } finally {
    fx.cleanup();
  }
});

test("a red fix gate, or a real commit after a green one, still runs the baseline (#176 W2)", async () => {
  const fx = baselineRepo();
  try {
    await passFixGate(fx);
    commitFile(fx, "src/later.js", "export {};\n");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1, "a real commit after the gate must run the baseline");
  } finally {
    fx.cleanup();
  }
  const red = baselineRepo();
  try {
    const headBefore = red.head();
    commitFile(red, "src/fixed.js", "export {};\n");
    const gate = await runCloseoutGate({
      root: red.repo, config: readConfig(red.repo), epicId: "203", headBefore,
      runChecks: async () => ({ ok: false, command: red.command, result: { status: 1, stdout: "", stderr: "" } }),
    });
    assert.equal(gate.status, "failed");
    assert.equal(await start(red.repo), 0);
    assert.equal(red.runs(), 1, "a red fix gate is no green baseline");
  } finally {
    red.cleanup();
  }
});

test("onlyStatusFlushSince keeps its own path list unless the caller widens it (#176 W2)", () => {
  const fx = baselineRepo();
  try {
    const base = fx.head();
    const swept = commitFile(fx, ".agents/evidence/204/01.png", "png");
    assert.equal(onlyStatusFlushSince(fx.repo, base, swept), false, "the default predicate is unchanged");
    assert.equal(onlyStatusFlushSince(fx.repo, base, swept, isBaselineInertPath), true, "the baseline's predicate admits the sweep");
    assert.equal(lib.isStatusFlushPath(".agents/evidence/204/01.png"), false);
    assert.equal(isBaselineInertPath("src/app.js"), false);
    assert.equal(isBaselineInertPath("docs/progress/203.md"), true);
  } finally {
    fx.cleanup();
  }
});

test("a baseline skips the Rust checks only when nothing Rust-relevant changed since the last green (#176 W3)", async () => {
  const fx = baselineRepo({ rust: true });
  try {
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1);
    assert.equal(fx.rustRuns(), 1, "with no prior green the Rust checks must run");

    commitFile(fx, "src/app.js", "export {};\n");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 2, "the non-Rust check still runs");
    assert.equal(fx.rustRuns(), 1, "nothing Rust-relevant changed, so the Rust check must not run");
    const skipped = fx.state().lastGreenBaseline.skipped;
    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].command, fx.rustCommand);
    assert.equal(skipped[0].skipped, true);
    assert.equal(skipped[0].code, null);
    assert.match(skipped[0].reason, /no Rust-relevant change since the green baseline at [0-9a-f]{12}/);
    assert.match(fx.log(), /baseline check skipped: echo rust:test .* — no Rust-relevant change/);

    commitFile(fx, ".cargo/config.toml", "[build]\n");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.rustRuns(), 2, "a .cargo/ change must run the Rust checks");
  } finally {
    fx.cleanup();
  }
});

test("baselineRustRelevant covers .cargo, the toolchain, rust:* script files and rust:* script text (#176 W3)", () => {
  const scripts = { "rust:test": "cd src-tauri && cargo test", "rust:build": "bash ./scripts/build-sidecar.sh --release", lint: "eslint ." };
  const relevant = (changed, before = scripts, after = scripts) => lib.baselineRustRelevant({ changed, scriptsBefore: before, scriptsAfter: after });
  assert.equal(relevant(["src/app.ts", "README.md"]), false);
  assert.equal(relevant(["src-tauri/src/main.rs"]), true, "isRustPath");
  assert.equal(relevant(["crates/x/Cargo.toml"]), true, "isRustPath");
  assert.equal(relevant([".cargo/config.toml"]), true);
  assert.equal(relevant(["rust-toolchain.toml"]), true);
  assert.equal(relevant(["rust-toolchain"]), true);
  assert.equal(relevant(["scripts/build-sidecar.sh"]), true, "a script a rust:* script invokes");
  assert.equal(relevant(["package.json"]), false, "package.json changed, rust:* scripts did not");
  assert.equal(relevant(["package.json"], scripts, { ...scripts, "rust:test": "cargo test --workspace" }), true, "rust:* text changed");
  assert.equal(relevant(["package.json"], scripts, { ...scripts, "rust:new": "cargo doc" }), true, "rust:* script added");
  assert.equal(relevant(["package.json"], null, scripts), true, "unreadable before: fail toward running");
});

test("the baseline waits for another epic's gate lock and records the wait (#178)", async () => {
  const fx = baselineRepo();
  const lockDir = mkdtempSync(join(tmpdir(), "afk-gate-lock-baseline-"));
  const previous = process.env.AFK_GATE_LOCK_DIR;
  process.env.AFK_GATE_LOCK_DIR = lockDir;
  let holder = null;
  try {
    holder = holdGateLock(join(lockDir, "gate.lock"));
    await holder.held;
    const logPath = join(fx.repo, ".afk", "agent-auto.log");
    const watch = setInterval(() => {
      if (existsSync(logPath) && readFileSync(logPath, "utf8").includes("waiting for the gate lock")) {
        clearInterval(watch);
        setTimeout(() => holder.kill("SIGTERM"), 1_200);
      }
    }, 50);
    watch.unref();
    const code = await start(fx.repo);
    clearInterval(watch);
    assert.equal(code, 0);
    assert.equal(fx.runs(), 1, "the baseline never ran");
    assert.match(fx.log(), /baseline gate waiting for the gate lock held by other-repo #928 \(baseline, pid \d+, since /);
    const events = readFileSync(join(fx.repo, ".afk", "runs", "gate-events.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const baseline = events.find((event) => event.kind === "baseline");
    assert.ok(baseline.lockWaitS >= 1, `the baseline event did not carry the wait: ${JSON.stringify(baseline)}`);
  } finally {
    await holder?.stop();
    if (previous === undefined) delete process.env.AFK_GATE_LOCK_DIR;
    else process.env.AFK_GATE_LOCK_DIR = previous;
    fx.cleanup();
    rmSync(lockDir, { recursive: true, force: true });
  }
});

const relaunchThatRuns = async (fx) => {
  assert.equal(await start(fx.repo), 0);
  assert.equal(fx.runs(), 1);
  writeFileSync(join(fx.repo, "more.txt"), "a commit after the green baseline\n");
  fx.git("add", ".");
  fx.git("commit", "-m", "moved");
};

test("a relaunch's baseline waits for another epic's gate lock (#223)", async () => {
  const fx = baselineRepo();
  const lockDir = mkdtempSync(join(tmpdir(), "afk-gate-lock-relaunch-"));
  const previous = process.env.AFK_GATE_LOCK_DIR;
  process.env.AFK_GATE_LOCK_DIR = lockDir;
  let holder = null;
  try {
    await relaunchThatRuns(fx);
    const statePath = join(fx.repo, ".afk", "state.json");
    writeFileSync(statePath, JSON.stringify({ ...fx.state(), gateWaits: { lockWaitS: 200, quietWaitS: 30, gates: 2 } }));
    holder = holdGateLock(join(lockDir, "gate.lock"), { holder: { project: "atlas", epic: "1184", kind: "integration" } });
    await holder.held;
    const logPath = join(fx.repo, ".afk", "agent-auto.log");
    const before = readFileSync(logPath, "utf8").length;
    const watch = setInterval(() => {
      if (readFileSync(logPath, "utf8").slice(before).includes("waiting for the gate lock")) {
        clearInterval(watch);
        setTimeout(() => holder.kill("SIGTERM"), 1_200);
      }
    }, 50);
    watch.unref();
    const code = await start(fx.repo);
    clearInterval(watch);
    assert.equal(code, 0);
    assert.equal(fx.runs(), 2, "the relaunch ran its baseline");
    assert.match(fx.log().slice(before), /baseline gate waiting for the gate lock held by atlas #1184 \(integration, pid \d+/);
    const events = readFileSync(join(fx.repo, ".afk", "runs", "gate-events.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const waited = events.filter((event) => event.kind === "baseline").at(-1).lockWaitS;
    assert.ok(waited >= 1, "the relaunch's event carries the wait");
    assert.deepEqual(fx.state().gateWaits, { lockWaitS: 200 + waited, quietWaitS: 30, gates: 3 }, "the relaunch adds to the saved totals");
  } finally {
    await holder?.stop();
    if (previous === undefined) delete process.env.AFK_GATE_LOCK_DIR;
    else process.env.AFK_GATE_LOCK_DIR = previous;
    fx.cleanup();
    rmSync(lockDir, { recursive: true, force: true });
  }
});

test("a relaunch's baseline waits for load under the threshold before it starts (#223)", async () => {
  const fx = baselineRepo();
  const lockDir = mkdtempSync(join(tmpdir(), "afk-gate-lock-quiet-"));
  const previous = process.env.AFK_QUIET_HOST_LOAD;
  const previousLockDir = process.env.AFK_GATE_LOCK_DIR;
  process.env.AFK_GATE_LOCK_DIR = lockDir;
  try {
    await relaunchThatRuns(fx);
    process.env.AFK_QUIET_HOST_LOAD = "20";
    let reads = 0;
    let runsWhileBusy = null;
    const hostLoad = () => {
      reads += 1;
      if (reads === 3) runsWhileBusy = fx.runs();
      return reads <= 3 ? 24 : 4;
    };
    assert.equal(await start(fx.repo, readConfig(fx.repo), { hostLoad, quietPollMs: 400 }), 0);
    assert.equal(runsWhileBusy, 1, "the baseline started while the host was busy");
    assert.equal(fx.runs(), 2);
    assert.match(fx.log(), /baseline gate waiting for a quiet host: load 24\.0, threshold 20/);
    assert.match(fx.log(), /baseline gate: the host is quiet \(load 4\.0\) after \d+s/);
    const events = readFileSync(join(fx.repo, ".afk", "runs", "gate-events.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const { quietWaitS } = events.filter((event) => event.kind === "baseline").at(-1);
    assert.ok(quietWaitS >= 1, `the measure row did not carry the quiet-host wait: ${quietWaitS}`);
    assert.deepEqual(fx.state().gateWaits, { lockWaitS: 0, quietWaitS, gates: 1 });
  } finally {
    if (previous === undefined) delete process.env.AFK_QUIET_HOST_LOAD;
    else process.env.AFK_QUIET_HOST_LOAD = previous;
    if (previousLockDir === undefined) delete process.env.AFK_GATE_LOCK_DIR;
    else process.env.AFK_GATE_LOCK_DIR = previousLockDir;
    fx.cleanup();
    rmSync(lockDir, { recursive: true, force: true });
  }
});

const integrateTask = (fx, id) => {
  fx.git("checkout", "-q", "-b", `afk/task-${id}`);
  writeFileSync(join(fx.repo, `task-${id}.txt`), `task ${id}'s work\n`);
  fx.git("add", ".");
  fx.git("commit", "-q", "-m", `task ${id}`);
  fx.git("checkout", "-q", "main");
  fx.git("merge", "--no-ff", "--no-edit", "-q", "-m", `Merge task ${id}`, `afk/task-${id}`);
  return fx.head();
};

const recordIntegrated = (fx, id, integratedHead) => {
  const path = join(fx.repo, ".afk", "state.json");
  const state = JSON.parse(readFileSync(path, "utf8"));
  state.tasks[id] = { ...(state.tasks[id] ?? {}), lifecycle: "passed", integratedHead };
  writeFileSync(path, JSON.stringify(state));
};

test("a relaunch whose tree differs from the green baseline only by integrated task merges skips it (#223)", async () => {
  const fx = baselineRepo({ pendingStatusUpdates: { 204: "passed" } });
  try {
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1);
    const green = fx.state().lastGreenBaseline.headSha;
    recordIntegrated(fx, "204", integrateTask(fx, "204"));
    mkdirSync(join(fx.repo, "docs", "progress"), { recursive: true });
    writeFileSync(join(fx.repo, "docs", "progress", "203.md"), "# progress\n204 passed\n");
    fx.git("add", "docs/progress/203.md");
    fx.git("commit", "-q", "-m", "chore(afk): status");
    assert.notEqual(fx.head(), green, "fixture precondition: the head moved past the green baseline");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1, "an integrated merge re-ran the baseline");
    assert.match(fx.log(), /baseline check skipped — (it|the closeout fix gate) went green at [0-9a-f]{12} .*only integrated task merges \(204\) and the runner's status commits have landed since/);
  } finally {
    fx.cleanup();
  }
});

test("a merge no passed task integrated, or a commit after an integrated merge, still runs the baseline (#223)", async () => {
  const fx = baselineRepo();
  try {
    assert.equal(await start(fx.repo), 0);
    integrateTask(fx, "204");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 2, "an unrecorded merge skipped the baseline");

    recordIntegrated(fx, "204", integrateTask(fx, "205"));
    writeFileSync(join(fx.repo, "hand-edit.txt"), "a real commit after the merge\n");
    fx.git("add", ".");
    fx.git("commit", "-q", "-m", "hand edit");
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 3, "a real commit after an integrated merge skipped the baseline");
  } finally {
    fx.cleanup();
  }
});

const fakeTool = (t, name, version) => {
  const bin = mkdtempSync(join(tmpdir(), "afk-baseline-tool-"));
  const upgrade = (to) => writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%b\\n' '${to}'\n`, { mode: 0o755 });
  upgrade(version);
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  t.after(() => { process.env.PATH = previous; rmSync(bin, { recursive: true, force: true }); });
  return upgrade;
};

for (const [name, before, after] of [
  ["node", "v22.1.0", "v22.2.0"],
  ["swift", "Apple Swift version 6.3", "Apple Swift version 6.3.1"],
  ["xcodebuild", "Xcode 27.0\\nBuild version 27A1", "Xcode 27.1\\nBuild version 27B1"],
]) {
  test(`a changed ${name} version runs the baseline again over an unchanged head (#75)`, async (t) => {
    const fx = baselineRepo();
    t.after(fx.cleanup);
    const upgrade = fakeTool(t, name, before);
    assert.equal(await start(fx.repo), 0);
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 1, "fixture precondition: the same toolchain skips");
    upgrade(after);
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 2, "the upgrade forced a fresh baseline");
    assert.match(fx.log(), new RegExp(`not reusing the green baseline at [0-9a-f]{12}: the toolchain changed since \\(${name}: `));
    assert.equal(await start(fx.repo), 0);
    assert.equal(fx.runs(), 2, "and the new versions are the key from then on");
  });
}

test("a green closeout fix gate from before an upgrade does not skip the baseline (#75)", async (t) => {
  const fx = baselineRepo();
  t.after(fx.cleanup);
  const upgrade = fakeTool(t, "swift", "Apple Swift version 6.3");
  await passFixGate(fx);
  upgrade("Apple Swift version 6.3.1");
  assert.equal(await start(fx.repo), 0);
  assert.equal(fx.runs(), 1);
});

test("a tool that is not installed is left out of the key, and one that hangs leaves no key at all (#75)", () => {
  const answers = (probe) => toolchainVersions({ cwd: "/", exec: (command) => (command.startsWith("node") ? { status: 0, stdout: "v22.1.0\n" } : probe) });
  assert.deepEqual(answers({ status: 127, stdout: "" }), { node: "v22.1.0" });
  assert.deepEqual(answers({ status: 1, stdout: "" }), { node: "v22.1.0", swift: "exit 1", xcodebuild: "exit 1" });
  assert.equal(answers({ status: null, stdout: "", error: new Error("ETIMEDOUT") }), null);
});
