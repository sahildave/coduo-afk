import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  closeoutGatePath,
  readCloseoutGate,
  renderFixerMarkdown,
  reopenSetAsideReport,
  writeProofLedger,
  runCloseoutGate,
  settleCloseoutFix,
} from "./fixer.mjs";
import { toolchainVersions } from "./toolchain.mjs";
import { archivedLandings, archiveEpic } from "./archive.mjs";
import { findingId } from "./fate.mjs";
import { runAuto } from "./auto.mjs";
import { epicToDag } from "./epic.mjs";
import { measurePath } from "./measure.mjs";
import { renderCloseoutGateLine, renderDigest } from "./wave-driver.mjs";
import { cliWaveRun } from "./wave.mjs";
import { holdGateLock, isolateEnv, readConfig, writeConfig } from "./test-helpers.mjs";
import { freePort } from "./free-port.mjs";

process.setMaxListeners(60);

const gitIn = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], {
    cwd,
    encoding: "utf8",
  });

const headOf = (cwd) => gitIn(cwd, "rev-parse", "HEAD").trim();

const seedRepo = (root) => {
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  writeFileSync(join(root, "a.txt"), "one\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "one");
  return root;
};

test("the chain re-runs over the fix pass's commit and the record names that sha", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const before = headOf(root);

  writeFileSync(join(root, "repair.txt"), "repaired\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix: closeout findings for #wave-34");
  const fixSha = headOf(root);

  const seen = [];
  const gate = await runCloseoutGate({
    root,
    config: { baselineChecks: ["swift build", "swift test"] },
    epicId: "wave-34",
    headBefore: before,
    runChecks: async ({ commands, cwd }) => {
      seen.push({ commands, cwd });
      return { ok: true };
    },
  });

  assert.equal(gate.status, "passed");
  assert.equal(gate.fixSha, fixSha, "the gate must record WHICH commit it checked");
  assert.equal(gate.headBefore, before);
  assert.deepEqual(gate.checks, ["swift build", "swift test"]);
  assert.deepEqual(seen, [{ commands: ["swift build", "swift test"], cwd: root }]);
  assert.deepEqual(JSON.parse(readFileSync(closeoutGatePath(root, "wave-34"), "utf8")), gate);
  assert.deepEqual(readCloseoutGate(root, "wave-34"), gate);
  assert.match(renderCloseoutGateLine(gate), /gated: \*\*yes\*\*/);
  assert.match(renderCloseoutGateLine(gate), new RegExp(fixSha));
});

test("a fix pass that committed nothing costs no checks at all", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-noop-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const before = headOf(root);

  const gate = await runCloseoutGate({
    root,
    config: { baselineChecks: ["swift test"] },
    epicId: "wave-01",
    headBefore: before,
    runChecks: async () => assert.fail("no commit, so nothing may be re-run"),
  });

  assert.equal(gate.status, "no_commit");
  assert.equal(gate.fixSha, null);
  assert.equal(gate.head, before);
  assert.deepEqual(gate.checks, []);
  assert.equal(existsSync(closeoutGatePath(root, "wave-01")), true);
  assert.match(renderCloseoutGateLine(gate), /committed nothing/);
});

test("with a lighter `integrationChecks`, an unmoved tip still gets the full chain", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-light-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const before = headOf(root);
  const seen = [];

  const gate = await runCloseoutGate({
    root,
    config: { baselineChecks: ["pnpm run check", "pnpm run test:e2e"], integrationChecks: ["tsc"] },
    epicId: "545",
    headBefore: before,
    runChecks: async ({ commands, cwd }) => { seen.push({ commands, cwd }); return { ok: true }; },
  });

  assert.equal(gate.status, "passed");
  assert.equal(gate.fixSha, before);
  assert.deepEqual(seen, [{ commands: ["pnpm run check", "pnpm run test:e2e"], cwd: root }]);
  assert.match(renderCloseoutGateLine(gate), /gated: \*\*yes\*\*/);
  assert.doesNotMatch(renderCloseoutGateLine(gate), /fix pass/);
});

test("a re-close after only status commits reuses the tip gate instead of re-running it", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-reclose-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const config = { baselineChecks: ["pnpm run check"], integrationChecks: ["tsc"] };
  let runs = 0;
  const runChecks = async () => { runs += 1; return { ok: true }; };
  const first = await runCloseoutGate({ root, config, epicId: "545", headBefore: headOf(root), runChecks });
  assert.equal(first.status, "passed");
  mkdirSync(join(root, "docs", "progress"), { recursive: true });
  writeFileSync(join(root, "docs", "progress", "545.md"), "status\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "afk: update task status");

  const again = await runCloseoutGate({ root, config, epicId: "545", headBefore: headOf(root), runChecks });
  assert.equal(runs, 1, "the status commit added no code, so the chain is not re-run");
  assert.equal(again.status, "passed");
});

test("a restart after only status commits reuses the green gate when integration ran the full chain too, and says so (#102)", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-restart-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const config = { baselineChecks: ["xcodebuild test"] };
  let runs = 0;
  const runChecks = async () => { runs += 1; return { ok: true }; };
  const first = await runCloseoutGate({ root, config, epicId: "3", headBefore: headOf(root), force: true, runChecks, say: () => {} });
  assert.equal(first.status, "passed");
  for (const n of [1, 2]) {
    mkdirSync(join(root, "docs", "progress"), { recursive: true });
    writeFileSync(join(root, "docs", "progress", "3.md"), `status ${n}\n`);
    gitIn(root, "add", "-A");
    gitIn(root, "commit", "-qm", "afk: update task status");
  }
  const said = [];
  const again = await runCloseoutGate({ root, config, epicId: "3", headBefore: headOf(root), force: true, runChecks, say: (line) => said.push(line) });
  assert.equal(runs, 1, "only status commits since the green gate, so the chain is not re-run");
  assert.equal(again.status, "passed");
  assert.equal(again.fixSha, first.fixSha);
  assert.equal(again.reusedAt, headOf(root));
  assert.match(said.join("\n"), /reused the green pass at .*only runner status commits since/);
  assert.match(renderCloseoutGateLine(again), /Reused at/);

  writeFileSync(join(root, "a.txt"), "two\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "real change");
  const third = await runCloseoutGate({ root, config, epicId: "3", headBefore: headOf(root), force: true, runChecks, say: () => {} });
  assert.equal(runs, 2, "a real commit since the green gate reruns the chain");
  assert.equal(third.reusedAt, undefined);
});

test("a reused gate does not repeat an earlier pass's set-aside (#102 review)", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-reuse-aside-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const config = { baselineChecks: ["npm test"] };
  const runChecks = async () => ({ ok: true });
  const first = await runCloseoutGate({ root, config, epicId: "5", headBefore: headOf(root), force: true, runChecks, say: () => {} });
  writeFileSync(closeoutGatePath(root, "5"), JSON.stringify({ ...first, setAside: { sha: "abc", ref: "refs/x", tip: first.fixSha, why: "red" } }));
  mkdirSync(join(root, "docs", "progress"), { recursive: true });
  writeFileSync(join(root, "docs", "progress", "5.md"), "status\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "afk: update task status");
  const again = await runCloseoutGate({ root, config, epicId: "5", headBefore: headOf(root), force: true, runChecks: async () => assert.fail("reused"), say: () => {} });
  assert.equal(again.setAside, undefined);
  assert.match(renderCloseoutGateLine(again), /Reused at/);
});

test("a red gate is never reused across status commits (#102)", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-red-restart-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const config = { baselineChecks: ["npm test"] };
  let runs = 0;
  const runChecks = async () => { runs += 1; return { ok: false, command: "npm test", result: { status: 1, stdout: "", stderr: "boom" } }; };
  await runCloseoutGate({ root, config, epicId: "4", headBefore: headOf(root), force: true, runChecks, say: () => {} });
  mkdirSync(join(root, "docs", "progress"), { recursive: true });
  writeFileSync(join(root, "docs", "progress", "4.md"), "status\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "afk: update task status");
  await runCloseoutGate({ root, config, epicId: "4", headBefore: headOf(root), force: true, runChecks, say: () => {} });
  assert.equal(runs, 2);
});

test("an `integrationChecks` that already holds the full chain adds no closeout run", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-same-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const gate = await runCloseoutGate({
    root,
    config: { baselineChecks: ["swift test"], integrationChecks: ["swift test", "swift build"] },
    epicId: "wave-02",
    headBefore: headOf(root),
    runChecks: async () => assert.fail("integration already ran every baseline command over the tip"),
  });
  assert.equal(gate.status, "no_commit");
});

test("a red chain is recorded loudly and still returns — it never sinks the close", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-red-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const before = headOf(root);
  writeFileSync(join(root, "repair.txt"), "repaired\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix: closeout findings");

  const gate = await runCloseoutGate({
    root,
    config: { defaultChecks: ["swift test"] },
    epicId: "wave-34",
    headBefore: before,
    runChecks: async () => ({
      ok: false,
      command: "swift test",
      result: { status: 1, stdout: "AppearanceContrastTests failed\n", stderr: "" },
    }),
  });

  assert.equal(gate.status, "failed");
  assert.equal(gate.failingCommand, "swift test");
  assert.equal(gate.failingCode, 1);
  assert.match(gate.output, /AppearanceContrastTests failed/);
  assert.match(renderCloseoutGateLine(gate), /gated: \*\*yes\*\*, and it FAILED/);
});

test("a chain that could not run leaves an `unavailable` record on disk, not silence", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-unavailable-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const before = headOf(root);
  writeFileSync(join(root, "repair.txt"), "repaired\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix: closeout findings");
  const fixSha = headOf(root);

  const gate = await runCloseoutGate({
    root,
    config: { baselineChecks: ["swift test"] },
    epicId: "wave-34",
    headBefore: before,
    runChecks: async () => { throw new Error("xcodebuild is not installed"); },
  });

  assert.equal(gate.status, "unavailable");
  assert.equal(gate.problem, "xcodebuild is not installed");
  assert.equal(gate.fixSha, fixSha, "the commit nothing checked must still be named");
  assert.equal(existsSync(closeoutGatePath(root, "wave-34")), true);
  assert.deepEqual(readCloseoutGate(root, "wave-34"), gate);
  const line = renderCloseoutGateLine(readCloseoutGate(root, "wave-34"));
  assert.match(line, /gated: \*\*no\*\*/);
  assert.match(line, /xcodebuild is not installed/);
  assert.equal(line.includes("no fix pass ran"), false);
});

test("a project with no chain reports an ungated tip, never an empty green", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-none-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const before = headOf(root);
  writeFileSync(join(root, "repair.txt"), "x\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix: closeout findings");

  const gate = await runCloseoutGate({
    root,
    config: { baselineChecks: [] },
    epicId: "wave-34",
    headBefore: before,
    runChecks: async () => assert.fail("there is no chain to run"),
  });
  assert.equal(gate.status, "unavailable");
  assert.equal(gate.fixSha, headOf(root));
  assert.match(renderCloseoutGateLine(gate), /gated: \*\*no\*\*/);
});

test("a close that happens twice does not re-run the chain over a commit it already gated", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-reuse-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const before = headOf(root);
  writeFileSync(join(root, "repair.txt"), "x\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix: closeout findings");

  let runs = 0;
  const args = {
    root,
    config: { baselineChecks: ["swift test"] },
    epicId: "wave-34",
    headBefore: before,
    runChecks: async () => { runs += 1; return { ok: true }; },
  };
  const first = await runCloseoutGate(args);
  const again = await runCloseoutGate(args);
  assert.equal(runs, 1, "a restart must not re-pay for a commit already gated");
  assert.equal(again.ranAt, first.ranAt);
});

const gateHeadsTail = (heads) => heads[heads.length - 1] ?? null;


const fakeClaude = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-gate-bin-"));
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "claude"), 0o755);
  return bin;
})();

const verifierReport = (over = {}) => ({
  version: 1,
  status: "ok",
  summary: "It shipped.",
  criteria: [],
  findings: [],
  mustFix: [],
  problems: [],
  ranAt: "2026-09-04T01:00:00.000Z",
  head: "aaaa111",
  branch: "feat/203-stripe",
  baseBranch: "main",
  artifacts: { report: "/tmp/report.json" },
  ...over,
});

const closedEpic = async ({ mustFix, commit, before = null, fixAgent = null, config = {}, baselineCheck = null, allowedPaths = ["**"], ticket = {}, moreTasks = [], verify = async () => verifierReport({ mustFix }) }) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "afk-gate-close-")));
  const marker = join(repo, "..", `${repo.split("/").pop()}-gates.txt`);
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  assert.equal(git("init", "-b", "main").status, 0);
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(repo, {
    maxParallel: 1,
    defaultChecks: ["true"],
    baselineChecks: [baselineCheck ? baselineCheck(marker) : `git rev-parse HEAD >> '${marker}'`],
    ...config,
  });
  writeFileSync(join(repo, "docs", "progress.md"), "# Progress\n");
  git("add", ".");
  git("commit", "-m", "base");
  mkdirSync(join(repo, ".afk"), { recursive: true });
  writeFileSync(
    join(repo, ".afk", "state.json"),
    JSON.stringify({
      version: 1,
      orchestratorPid: null,
      startedAt: "2026-09-04T00:00:00.000Z",
      activeWorkers: {},
      integrationQueue: [],
      activeIntegrator: null,
      epic: { id: "203", title: "Stripe subscriptions" },
      tasks: { 204: { lifecycle: "passed", builderAttempt: 1, integrationAttempt: 1 } },
    }),
  );

  const dag = {
    epic: { id: "203", title: "Stripe subscriptions" },
    branch: "feat/203-stripe",
    tasks: [{ id: "204", title: "task 204", dependsOn: [], checks: ["true"], allowedPaths, ...ticket }, ...moreTasks],
  };

  before?.({ repo, git });

  const launch = async (over = {}) => {
    const previousPath = process.env.PATH;
    const previousPort = process.env.PORT;
    process.env.PATH = `${fakeClaude}:${previousPath}`;
    process.env.PORT = String(await freePort());
    try {
      await runAuto({
        config: readConfig(repo),
        dag,
        root: repo,
        interactive: false,
        preflightProbeOverrides: { ghAuthProbe: null },
        verify,
        commentOnEpic: () => ({ status: 0 }),
        fixAgent: fixAgent ?? (async ({ streamPath }) => {
          writeFileSync(
            streamPath,
            "```json\n"
            + JSON.stringify({ summary: "repaired", fixed: [{ id: "F1", detail: "rerouted the test" }], deferred: [] })
            + "\n```\n",
          );
          if (commit) {
            writeFileSync(join(repo, "repair.txt"), "repaired\n");
            git("add", "-A");
            assert.equal(git("commit", "-qm", "fix: closeout findings for #203").status, 0);
          }
          return { status: 0 };
        }),
        ...over,
      });
    } finally {
      process.env.PATH = previousPath;
      if (previousPort === undefined) delete process.env.PORT;
      else process.env.PORT = previousPort;
    }
  };
  await launch();

  const state = JSON.parse(readFileSync(join(repo, ".afk", "state.json"), "utf8"));
  const gateHeads = existsSync(marker)
    ? readFileSync(marker, "utf8").trim().split("\n").filter(Boolean)
    : [];
  return { repo, dag, launch, state, gateHeads, head: git("rev-parse", "HEAD").stdout.trim(), cleanup: () => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(marker, { force: true });
  } };
};

test("a closeout that commits a repair leaves the chain re-run over that commit", async (t) => {
  const run = await closedEpic({ mustFix: ["reroute the appearance test"], commit: true });
  t.after(run.cleanup);

  const gate = run.state.epicClose.fixGate;
  assert.ok(gate, "the close recorded no gate at all: the tip is ungated");
  assert.equal(gate.status, "passed");
  assert.equal(gate.fixSha, run.head, "the gate must be recorded against the FIX sha");
  assert.equal(
    gateHeadsTail(run.gateHeads),
    run.head,
    `the chain never ran over the fix commit; it saw ${JSON.stringify(run.gateHeads)}`,
  );
  assert.equal(run.gateHeads.length, 2, "the run's baseline, which the gate before the review reuses, then the gate over the fix commit");
  assert.equal(readCloseoutGate(run.repo, "203").fixSha, run.head);
  assert.equal(run.state.epicClose.lifecycle, "closed");
});

test("a restart inside the crash window gates the fix commit instead of calling it absent", async (t) => {
  let fixAgentCalls = 0;
  const run = await closedEpic({
    mustFix: ["reroute the appearance test"],
    commit: false,
    fixAgent: async () => { fixAgentCalls += 1; return { status: 0 }; },
    before: ({ repo, git }) => {
      const headBeforeFix = git("rev-parse", "HEAD").stdout.trim();
      writeFileSync(join(repo, "repair.txt"), "the repair the crash interrupted\n");
      git("add", "-A");
      assert.equal(git("commit", "-qm", "fix: closeout findings for #203").status, 0);
      mkdirSync(join(repo, ".afk", "fixer", "203"), { recursive: true });
      writeFileSync(
        join(repo, ".afk", "fixer", "203", "report.json"),
        `${JSON.stringify({
          version: 1,
          ranAt: "2026-09-04T01:05:00.000Z",
          reviewHead: "aaaa111",
          head: headBeforeFix,
          durationMs: 1000,
          status: "ok",
          problems: [],
          items: [{ id: "M1", title: "reroute the appearance test" }],
          summary: "repaired",
          fixed: [{ id: "M1", title: "reroute the appearance test", detail: "rerouted the test", files: ["repair.txt"] }],
          deferred: [],
          rawPath: null,
        })}\n`,
      );
    },
  });
  t.after(run.cleanup);

  assert.equal(fixAgentCalls, 0, "fixture precondition: the fixer reused its report rather than running again");
  const gate = run.state.epicClose.fixGate;
  assert.equal(gate.status, "passed", `the ungated fix commit was recorded as ${gate.status}`);
  assert.equal(gate.fixSha, run.head);
  assert.equal(
    gateHeadsTail(run.gateHeads),
    run.head,
    `the chain never ran over the fix commit; it saw ${JSON.stringify(run.gateHeads)}`,
  );
});

test("a closeout that commits nothing pays for no chain run after the pre-review gate", async (t) => {
  const run = await closedEpic({ mustFix: [], commit: false });
  t.after(run.cleanup);

  const gate = run.state.epicClose.fixGate;
  assert.ok(gate, "the close recorded no gate at all");
  assert.equal(gate.status, "passed");
  assert.equal(gate.fixSha, run.head);
  assert.equal(run.gateHeads.length, 1, "the run's baseline, which the gate before the review reuses, nothing after the fixer");
});

test("runAuto's closeout gate records an environment rerun in state.gateReruns (#77 review)", async (t) => {
  const run = await closedEpic({
    mustFix: ["reroute the appearance test"],
    commit: true,
    baselineCheck: (marker) => `n=$(cat '${marker}' 2>/dev/null | wc -l); git rev-parse HEAD >> '${marker}'; `
      + `if [ "$n" -eq 1 ]; then echo 'Error: listen EADDRINUSE: address already in use :::5173' >&2; exit 1; fi`,
  });
  t.after(run.cleanup);

  assert.equal(run.gateHeads.length, 3, "baseline, the red gate over the fix commit, then its one rerun");
  const gate = run.state.epicClose.fixGate;
  assert.equal(gate.status, "passed", JSON.stringify(gate));
  const reruns = (run.state.gateReruns ?? []).filter((entry) => entry.kind === "fix");
  assert.equal(reruns.length, 1, JSON.stringify(run.state.gateReruns));
  assert.equal(reruns[0].classification, "environment");
  assert.equal(reruns[0].passed, true);
});

const seedArtefacts = ({ repo, git }) => {
  for (const [relative, body] of [
    [".afk-runs/204/verification.json", "{}\n"],
    [".afk-runs/204/integration-verification.json", "{}\n"],
    [".agents/evidence/204/01-home.png", "png\n"],
    [".afk-runs/999/verification.json", "{}\n"],
    [".agents/evidence/999/01.png", "png\n"],
  ]) {
    mkdirSync(join(repo, relative, ".."), { recursive: true });
    writeFileSync(join(repo, relative), body);
  }
  git("add", "-A");
  assert.equal(git("commit", "-qm", "lanes: run artefacts").status, 0);
};

const reviewsTheTip = (mustFix) => async ({ root }) => verifierReport({ mustFix, head: headOf(root) });

const trackedIn = (repo) =>
  spawnSync("git", ["ls-files"], { cwd: repo, encoding: "utf8" }).stdout.trim().split("\n").sort();

test("closing an epic sweeps its own run artefacts off the branch, after the fix gate, and not a sibling's", async (t) => {
  const run = await closedEpic({
    mustFix: ["reroute the appearance test"],
    commit: true,
    before: seedArtefacts,
    verify: reviewsTheTip(["reroute the appearance test"]),
  });
  t.after(run.cleanup);

  assert.deepEqual(trackedIn(run.repo), [
    ".afk-runs/999/verification.json",
    ".afk-setup/config.yaml",
    ".agents/evidence/999/01.png",
    ".gitignore",
    "docs/progress.md",
    "repair.txt",
  ]);
  assert.equal(existsSync(join(run.repo, ".afk-runs", "204")), false);
  const sweep = run.state.epicClose.sweep;
  assert.equal(sweep.removed.length, 3);
  assert.equal(sweep.commit, run.head, "the sweep is the last commit of the close");
  const subject = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: run.repo, encoding: "utf8" }).stdout.trim();
  assert.equal(subject, "afk: sweep run artefacts for epic 203");
  const gate = run.state.epicClose.fixGate;
  assert.equal(gate.status, "passed");
  const parent = spawnSync("git", ["rev-parse", "HEAD^"], { cwd: run.repo, encoding: "utf8" }).stdout.trim();
  assert.equal(gate.fixSha, parent);
  assert.equal(gateHeadsTail(run.gateHeads), parent);
  assert.equal(run.state.epicClose.lifecycle, "closed");
  assert.equal(run.state.epicClose.closeout.head, run.head);
});

test("the close row is written before the artefact sweep commits (#177 story 2)", async (t) => {
  const measure = mkdtempSync(join(tmpdir(), "afk-gate-measure-"));
  const seen = join(measure, "seen.txt");
  const previous = process.env.AFK_MEASURE_ROOT;
  process.env.AFK_MEASURE_ROOT = measure;
  const rowPath = measurePath("afk-order");
  t.after(() => {
    if (previous === undefined) delete process.env.AFK_MEASURE_ROOT;
    else process.env.AFK_MEASURE_ROOT = previous;
    rmSync(measure, { recursive: true, force: true });
  });
  const run = await closedEpic({
    mustFix: [],
    commit: false,
    verify: reviewsTheTip([]),
    config: { pr: "off" },
    before: ({ repo, git }) => {
      git("remote", "add", "origin", "https://github.com/acme/afk-order.git");
      const hook = join(repo, ".git", "hooks", "post-commit");
      writeFileSync(hook, `#!/bin/sh\nif grep -q '"type":"close"' '${rowPath}' 2>/dev/null; then echo row >> '${seen}'; else echo none >> '${seen}'; fi\n`);
      chmodSync(hook, 0o755);
      seedArtefacts({ repo, git });
    },
  });
  t.after(run.cleanup);
  const subject = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: run.repo, encoding: "utf8" }).stdout.trim();
  assert.equal(subject, "afk: sweep run artefacts for epic 203");
  const rows = readFileSync(rowPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const close = rows.filter((row) => row.type === "close");
  assert.equal(close.length, 1);
  assert.equal(close[0].outcome, "completed");
  assert.equal(close[0].times.closed, run.state.epicClose.closedAt);
  assert.deepEqual(close[0].stops, []);
  assert.equal(readFileSync(seen, "utf8").trim().split("\n").at(-1), "row", "the sweep commit found the close row already written");
});

test("`sweepRunArtefacts: false` keeps every artefact where it was", async (t) => {
  const run = await closedEpic({
    mustFix: [],
    commit: false,
    before: seedArtefacts,
    config: { sweepRunArtefacts: false },
  });
  t.after(run.cleanup);

  assert.equal(run.state.epicClose.sweep, null);
  assert.ok(trackedIn(run.repo).includes(".afk-runs/204/verification.json"));
  assert.ok(trackedIn(run.repo).includes(".agents/evidence/204/01-home.png"));
  const subject = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: run.repo, encoding: "utf8" }).stdout.trim();
  assert.equal(subject, "lanes: run artefacts");
});

const digestFor = (closeoutGate) =>
  renderDigest({
    id: "wave-34",
    base: "main",
    baseSha: "f2e2fa1",
    headSha: "18cdd44",
    tasks: [],
    fastForward: { verdict: "merged", reason: "1 of 1 task(s) passed" },
    closeoutGate,
  });

test("the digest says which way the tip went, and can say it three ways", () => {
  const gated = digestFor({
    status: "passed",
    head: "18cdd44",
    fixSha: "18cdd44",
    checks: ["swift build", "swift test"],
  });
  assert.match(gated, /## Closeout fix gate/);
  assert.match(gated, /closeout fix `18cdd44` gated: \*\*yes\*\*/);

  const untouched = digestFor({ status: "no_commit", head: "f2e2fa1", fixSha: null, checks: [] });
  assert.match(untouched, /gated: \*\*n\/a\*\* — the fix pass committed nothing/);

  const red = digestFor({
    status: "failed",
    head: "18cdd44",
    fixSha: "18cdd44",
    checks: ["swift test"],
    failingCommand: "swift test",
    failingCode: 1,
    output: "AppearanceContrastTests failed",
  });
  assert.match(red, /gated: \*\*yes\*\*, and it FAILED/);
  assert.match(red, /AppearanceContrastTests failed/);

  assert.match(digestFor(null), /gated: \*\*n\/a\*\* — no fix pass ran/);
});

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const waveFixture = fileURLToPath(new URL("./fixtures/wave/accepted", import.meta.url));

const wgit = (cwd, args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};

test("the last wave of a run does not end on an ungated tip", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-gate-wave-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  wgit(repo, ["init", "-q", "-b", "main"]);
  wgit(repo, ["config", "user.email", "t@t"]);
  wgit(repo, ["config", "user.name", "t"]);
  mkdirSync(join(repo, ".afk-setup"), { recursive: true });
  writeFileSync(join(repo, ".afk-setup", "config.yaml"), "defaultChecks:\n  - true\nmaxParallel: 3\n");
  cpSync(waveFixture, join(repo, "tasks"), { recursive: true });
  writeFileSync(join(repo, "README.md"), "scaffold\n");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  wgit(repo, ["add", "-A"]);
  wgit(repo, ["commit", "-qm", "init"]);

  const chainLog = join(dir, "chain-saw.txt");
  const closeout = join(dir, "closeout.mjs");
  writeFileSync(closeout, [
    'import { execFileSync } from "node:child_process";',
    'import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";',
    'import { tmpdir } from "node:os";',
    'import { join } from "node:path";',
    `import { runAuto } from ${JSON.stringify(join(repoRoot, "scripts", "auto.mjs"))};`,
    "const [runRoot, branch, commit, log] = process.argv.slice(2);",
    'const git = (...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a],',
    '  { cwd: runRoot, encoding: "utf8" }).trim();',
    'const bin = mkdtempSync(join(tmpdir(), "afk-gate-wave-bin-"));',
    'writeFileSync(join(bin, "claude"), "#!/bin/sh\\nexit 0\\n");',
    'chmodSync(join(bin, "claude"), 0o755);',
    "process.env.PATH = `${bin}:${process.env.PATH}`;",
    `process.env.PORT = ${JSON.stringify(String(await freePort()))};`,
    'mkdirSync(join(runRoot, ".afk"), { recursive: true });',
    "const tasks = JSON.parse(process.argv[6]);",
    'writeFileSync(join(runRoot, ".afk", "state.json"), JSON.stringify({',
    "  version: 1, orchestratorPid: null, startedAt: new Date().toISOString(),",
    "  activeWorkers: {}, integrationQueue: [], activeIntegrator: null,",
    "  epic: { id: branch, title: branch },",
    '  tasks: Object.fromEntries(tasks.map((id) => [id, { lifecycle: "passed", builderAttempt: 1, integrationAttempt: 1 }])),',
    "}));",
    "await runAuto({",
    '  config: { maxParallel: 1, defaultChecks: ["true"], baselineChecks: [`git rev-parse HEAD >> \'${log}\'`] },',
    "  dag: { epic: { id: branch, title: branch }, branch,",
    '    tasks: tasks.map((id) => ({ id, title: id, dependsOn: [], checks: ["true"], allowedPaths: ["**"] })) },',
    "  root: runRoot, interactive: false, baseBranch: branch, epicBase: branch,",
    '  verify: async () => ({ version: 1, status: "ok", summary: "shipped", criteria: [], findings: [],',
    '    mustFix: commit === "yes" ? ["repair the appearance test"] : [], problems: [],',
    '    ranAt: new Date().toISOString(), head: git("rev-parse", "HEAD"), branch,',
    '    baseBranch: "main", artifacts: { report: "/tmp/report.json" } }),',
    "  commentOnEpic: () => ({ status: 0 }),",
    "  fixAgent: async ({ streamPath }) => {",
    '    writeFileSync(streamPath, "```json\\n" + JSON.stringify({ summary: "repaired",',
    '      fixed: [{ id: "M1", title: "repair the appearance test", detail: "rerouted it", files: ["repair.txt"] }],',
    '      deferred: [] }) + "\\n```\\n");',
    '    if (commit === "yes") {',
    '      writeFileSync(join(runRoot, "repair.txt"), "the closeout\'s repair\\n");',
    '      git("add", "-A");',
    '      git("commit", "-qm", `fix: closeout findings for #${branch}`);',
    "    }",
    "    return { status: 0 };",
    "  },",
    "}).then((status) => { if (status) { console.log(`runAuto exited ${status}`); process.exit(1); } });",
  ].join("\n"));

  const runWave = ({ runRoot, branch, taskIds }) => {
    for (const id of taskIds) {
      writeFileSync(join(runRoot, `${id}.txt`), "work\n");
      wgit(runRoot, ["add", "-A"]);
      wgit(runRoot, ["commit", "-qm", `${id} done`]);
    }
    const closed = spawnSync(
      process.execPath,
      [closeout, runRoot, branch, branch === "wave-02" ? "yes" : "no", chainLog, JSON.stringify(taskIds)],
      { encoding: "utf8" },
    );
    assert.equal(closed.status, 0, `${closed.stdout}${closed.stderr}`);
    return { status: 0 };
  };

  const said = [];
  const status = await cliWaveRun({
    root: repo,
    dir: "tasks",
    base: "main",
    io: {
      runWave,
      planReview: () => ({ ok: true, status: "clean", message: "no contradiction" }),
      makeWorktree: ({ root, branch, epicId }) => {
        const worktree = join(dir, "worktrees", epicId);
        wgit(root, ["worktree", "add", "-q", worktree, branch]);
        return { worktree, reused: false };
      },
      removeWorktree: ({ root, worktree }) => {
        wgit(root, ["worktree", "remove", "--force", worktree]);
      },
    },
    say: (line) => said.push(line),
  });
  assert.equal(status, 0, said.join("\n"));

  const digest = (id) => readFileSync(join(repo, "docs", "afk-runs", `${id}.md`), "utf8");
  assert.match(digest("wave-01"), /gated: \*\*yes\*\* — no fix commit/);
  const gate = JSON.parse(
    readFileSync(join(repo, ".afk", "archive", "wave-02", "fixer", "wave-02", "gate.json"), "utf8"),
  );
  assert.equal(gate.status, "passed");
  assert.match(digest("wave-02"), new RegExp(`closeout fix \`${gate.fixSha}\` gated: \\*\\*yes\\*\\*`));

  const tip = wgit(repo, ["rev-parse", "wave-02"]);
  assert.equal(gate.fixSha, tip, "the last wave's gate must be about its branch tip");
  assert.deepEqual(
    wgit(repo, ["log", "--format=%s", `${tip}..main`]).split("\n").filter(Boolean),
    ["afk wave: wave-02 merged"],
    "something other than the driver's bookkeeping landed above the gated commit",
  );
  const chainHeads = readFileSync(chainLog, "utf8").trim().split("\n").filter(Boolean);
  assert.equal(
    chainHeads[chainHeads.length - 1],
    tip,
    `the chain never executed against the final tip; it saw ${JSON.stringify(chainHeads)}`,
  );
});

test("force runs the chain over a tip no fix commit moved, and a second call reuses the record", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-force-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const head = headOf(root);
  let runs = 0;
  const runChecks = async () => { runs += 1; return { ok: true }; };
  const args = { root, config: { baselineChecks: ["npm test"] }, epicId: "force-1", headBefore: head, runChecks };

  const gate = await runCloseoutGate({ ...args, force: true });
  assert.equal(gate.status, "passed");
  assert.deepEqual(gate.checks, ["npm test"]);
  const again = await runCloseoutGate(args);
  assert.deepEqual(again, gate);
  assert.equal(runs, 1);
});

const fixingAgent = ({ files, proof = "true", dirty = {} }) => async ({ root, streamPath }) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix: closeout findings for #203");
  for (const [path, text] of Object.entries(dirty)) writeFileSync(join(root, path), text);
  writeFileSync(streamPath, "```json\n" + JSON.stringify({
    summary: "repaired",
    fixed: [{ id: "F1", detail: "repaired", files: Object.keys(files), ...(proof ? { proof } : {}), lesson: { class: "none", reason: "one-off" } }],
    deferred: [],
  }) + "\n```\n");
  return { status: 0 };
};

test("evidence the closeout fixer commits is still on the branch after the close (#13)", async (t) => {
  const mustFix = ["the unmet criterion has no record"];
  const record = ".agents/evidence/204/unmet-criterion.md";
  const run = await closedEpic({
    mustFix,
    before: seedArtefacts,
    verify: reviewsTheTip(mustFix),
    fixAgent: fixingAgent({ files: { [record]: "the only record\n" } }),
  });
  t.after(run.cleanup);

  assert.deepEqual(trackedIn(run.repo).filter((file) => file.includes("/204/")), [record]);
  assert.deepEqual(run.state.epicClose.sweep.kept, [record]);
  assert.equal(run.state.epicClose.lifecycle, "closed");
});

const setAsideRef = (repo) => spawnSync("git", ["rev-parse", "--verify", "-q", "refs/afk/closeout-set-aside/203"], { cwd: repo, encoding: "utf8" }).stdout.trim();
const inTip = (repo, path) => spawnSync("git", ["cat-file", "-e", `HEAD:${path}`], { cwd: repo }).status === 0;
const fixerReport = (repo) => JSON.parse(readFileSync(join(repo, ".afk", "fixer", "203", "report.json"), "utf8"));

test("a fix commit whose gate goes red is set aside, the branch keeps its last green tip, and the must-fix is open again", async (t) => {
  const run = await closedEpic({
    mustFix: ["repair.txt is missing"],
    baselineCheck: (marker) => `git rev-parse HEAD >> '${marker}'; test ! -f repair.txt`,
    fixAgent: fixingAgent({ files: { "repair.txt": "repaired\n" } }),
  });
  t.after(run.cleanup);

  assert.equal(inTip(run.repo, "repair.txt"), false, "the red fix commit is still on the branch");
  const ref = setAsideRef(run.repo);
  assert.ok(ref, "the red commit was dropped instead of kept on a side ref");
  assert.equal(spawnSync("git", ["cat-file", "-e", `${ref}:repair.txt`], { cwd: run.repo }).status, 0);
  const gate = run.state.epicClose.fixGate;
  assert.equal(gate.status, "passed", "the tip the branch keeps is the green one");
  assert.match(gate.setAside.why, /fix gate failed at/);
  const report = fixerReport(run.repo);
  assert.equal(report.fixed.length, 0);
  assert.match(report.deferred.find((entry) => entry.id === "F1").reason, /^set aside: the fix gate failed/);
  assert.match(renderCloseoutGateLine(gate), /set aside/);
  assert.equal(existsSync(join(run.repo, ".afk", "fixer", "203", "proofs.json")), false, "a set-aside fix's proof would read as a regression next pass");
});

test("a fix pass that edits outside the tickets' paths and the finding's files is set aside with the paths named", async (t) => {
  const run = await closedEpic({
    mustFix: ["src/deal.ts:3 drops the price"],
    allowedPaths: ["src/**"],
    fixAgent: fixingAgent({ files: { "src/deal.ts": "price\n", "core/rules.ts": "price rule\n" } }),
  });
  t.after(run.cleanup);

  assert.equal(inTip(run.repo, "core/rules.ts"), false);
  assert.ok(setAsideRef(run.repo));
  assert.match(run.state.epicClose.fixGate.setAside.why, /edited core\/rules\.ts, outside the paths the epic's tickets allow \(src\/\*\*/);
  assert.equal(fixerReport(run.repo).fixed.length, 0);
});

test("KL #10: a GitHub ticket's Allowed paths section scopes the fix pass, so an edit to core/rules/ no ticket allows is set aside", async (t) => {
  const [ticket] = epicToDag(
    { tasks: { 204: {} } },
    [{ number: 204, title: "Deal pricing", body: "## What\nKeep the price on a deal.\n\n## Allowed paths\n- `src/deal/`\n- `tests/deal.test.ts`\n" }],
    { defaultChecks: ["true"] },
    { number: 203 },
  ).tasks;
  const run = await closedEpic({
    mustFix: ["src/deal/price.ts:3 drops the price"],
    ticket,
    fixAgent: fixingAgent({ files: { "src/deal/price.ts": "price\n", "core/rules/price.md": "always keep the price\n" } }),
  });
  t.after(run.cleanup);

  assert.equal(inTip(run.repo, "core/rules/price.md"), false);
  assert.ok(setAsideRef(run.repo));
  assert.match(run.state.epicClose.fixGate.setAside.why, /edited core\/rules\/price\.md, outside the paths the epic's tickets allow \(src\/deal, src\/deal\/\*\*/);
});

test("a fix pass inside the allowed paths, with a passing proof, keeps its commit and records the proof", async (t) => {
  const run = await closedEpic({
    mustFix: ["src/deal.ts:3 drops the price"],
    allowedPaths: ["src/**"],
    fixAgent: fixingAgent({ files: { "src/deal.ts": "price\n" }, proof: "grep -q price src/deal.ts" }),
  });
  t.after(run.cleanup);

  assert.equal(inTip(run.repo, "src/deal.ts"), true);
  assert.equal(setAsideRef(run.repo), "");
  assert.equal(fixerReport(run.repo).fixed[0].proof, "grep -q price src/deal.ts");
  const ledger = JSON.parse(readFileSync(join(run.repo, ".afk", "fixer", "203", "proofs.json"), "utf8"));
  assert.deepEqual(ledger.map((entry) => entry.command), ["grep -q price src/deal.ts"]);
});

test("a fix whose own proof exits 2 keeps the commit and lands as a broken check, not a set-aside batch (#101)", async (t) => {
  const run = await closedEpic({
    mustFix: ["src/deal.ts:3 drops the price"],
    allowedPaths: ["src/**"],
    fixAgent: fixingAgent({ files: { "src/deal.ts": "price\n" }, proof: "grep -q price src/no-such-file.ts" }),
  });
  t.after(run.cleanup);

  assert.equal(inTip(run.repo, "src/deal.ts"), true, "the fix commit stays on the branch");
  assert.equal(setAsideRef(run.repo), "");
  assert.equal(run.state.epicClose.fixGate.setAside, undefined);
  const report = fixerReport(run.repo);
  assert.equal(report.fixed.length, 0);
  const entry = report.deferred.find((item) => item.id === "F1");
  assert.equal(entry.brokenProof, "grep -q price src/no-such-file.ts");
  assert.match(entry.reason, /broken check/);
  assert.equal(existsSync(join(run.repo, ".afk", "fixer", "203", "proofs.json")), true);
  assert.deepEqual(JSON.parse(readFileSync(join(run.repo, ".afk", "fixer", "203", "proofs.json"), "utf8")), []);
});

test("a fix with no proof stays open, and its commit stays", async (t) => {
  const run = await closedEpic({
    mustFix: ["repair.txt is missing"],
    fixAgent: fixingAgent({ files: { "repair.txt": "repaired\n" }, proof: null }),
  });
  t.after(run.cleanup);

  assert.equal(inTip(run.repo, "repair.txt"), true);
  const report = fixerReport(run.repo);
  assert.equal(report.fixed.length, 0);
  assert.match(report.deferred[0].reason, /no proof command/);
});

test("a fix pass that breaks a must-fix an earlier pass fixed is set aside, though its own proof passes", async (t) => {
  const run = await closedEpic({
    mustFix: ["repair.txt is missing"],
    fixAgent: fixingAgent({ files: { "repair.txt": "repaired\n", "seed.txt": "" } }),
    before: ({ repo }) => {
      writeFileSync(join(repo, "seed.txt"), "kenny hills\n");
      gitIn(repo, "add", "-A");
      gitIn(repo, "commit", "-qm", "seed");
      mkdirSync(join(repo, ".afk", "fixer", "203"), { recursive: true });
      writeFileSync(join(repo, ".afk", "fixer", "203", "proofs.json"), JSON.stringify([
        { finding: "the seed import drops a place", command: "grep -q kenny seed.txt", fixedAt: "earlier" },
      ]));
    },
  });
  t.after(run.cleanup);

  assert.equal(inTip(run.repo, "repair.txt"), false);
  assert.match(run.state.epicClose.fixGate.setAside.why, /a must-fix fixed in an earlier pass came back: `grep -q kenny seed.txt`/);
});

test("a fix commit that cannot be moved off the branch fails closed: its findings reopen naming the reset error", async (t) => {
  const run = await closedEpic({
    mustFix: ["src/deal.ts:3 drops the price"],
    allowedPaths: ["src/**"],
    fixAgent: fixingAgent({ files: { "src/deal.ts": "price\n", "core/rules.ts": "price rule\n" }, dirty: { "core/rules.ts": "edited after the commit\n" } }),
  });
  t.after(run.cleanup);

  const report = fixerReport(run.repo);
  assert.equal(report.fixed.length, 0);
  assert.match(report.deferred.find((entry) => entry.id === "F1").reason, /could not be checked or set aside: could not move the branch back/);
});

test("a red fix gate whose set-aside reset fails reopens the findings and writes no proof ledger", async (t) => {
  const run = await closedEpic({
    mustFix: ["repair.txt is missing"],
    baselineCheck: (marker) => `git rev-parse HEAD >> '${marker}'; test ! -f repair.txt`,
    fixAgent: fixingAgent({ files: { "repair.txt": "repaired\n" }, dirty: { "repair.txt": "edited after the commit\n" } }),
  });
  t.after(run.cleanup);

  const report = fixerReport(run.repo);
  assert.equal(report.fixed.length, 0);
  assert.match(report.deferred.find((entry) => entry.id === "F1").reason, /could not move the branch back/);
  assert.equal(existsSync(join(run.repo, ".afk", "fixer", "203", "proofs.json")), false);
});

const fixRepo = (t, files) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "afk-proof-")));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  gitIn(repo, "init", "-qb", "main");
  writeFileSync(join(repo, "README.md"), "base\n");
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-qm", "base");
  const base = gitIn(repo, "rev-parse", "HEAD").trim();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-qm", "fix");
  return { repo, base };
};

const settle = ({ repo, base }, { fixed, allowedPaths = ["**"], items = [], runProof, onGateWait, quietHost }) => settleCloseoutFix({
  root: repo,
  config: {},
  dag: { tasks: [{ id: "204", allowedPaths }] },
  epicId: "203",
  headBefore: base,
  items,
  report: { fixed, deferred: [] },
  runProof,
  ...(onGateWait ? { onGateWait } : {}),
  ...(quietHost ? { quietHost } : {}),
});

test("a proof runs under the baseline timeout when the project sets none", async (t) => {
  const seen = [];
  await settle(fixRepo(t, { "src/deal.ts": "price\n" }), {
    fixed: [{ id: "F1", title: "drops the price", proof: "grep -q price src/deal.ts" }],
    runProof: (command, timeout) => { seen.push(timeout); return { status: 0 }; },
  });
  assert.deepEqual(seen, [10 * 60_000]);
});

test("proofs run under the gate lock, and a proof that fails on the environment is rerun once", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-proof-lock-"));
  const previous = process.env.AFK_GATE_LOCK_DIR;
  process.env.AFK_GATE_LOCK_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.AFK_GATE_LOCK_DIR;
    else process.env.AFK_GATE_LOCK_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const calls = [];
  const waits = [];
  const holder = holdGateLock(join(dir, "gate.lock"), { ms: 1_200 });
  await holder.held;
  const settled = await settle(fixRepo(t, { "src/deal.ts": "price\n" }), {
    fixed: [{ id: "F1", title: "drops the price", proof: "npm test -- deal" }],
    onGateWait: (wait) => waits.push(wait),
    runProof: () => {
      calls.push(existsSync(join(dir, "gate.lock")));
      return calls.length === 1
        ? { status: 1, stdout: "", stderr: "Error: listen EADDRINUSE: address already in use :::3000\n" }
        : { status: 0 };
    },
  });
  assert.deepEqual(calls, [true, true]);
  assert.equal(waits.length, 1, "the proof gate reports its wait once");
  assert.ok(waits[0].lockWaitS >= 1, JSON.stringify(waits));
  assert.equal(settled.ok, true, settled.problems.join("; "));
});

test("a proof's environment rerun waits for a quiet host just before it starts (#75)", async (t) => {
  const order = [];
  const waits = [];
  const lockDir = mkdtempSync(join(tmpdir(), "afk-proof-lock-"));
  t.after(() => rmSync(lockDir, { recursive: true, force: true }));
  isolateEnv(t, lockDir, { AFK_GATE_LOCK_DIR: lockDir });
  await settle(fixRepo(t, { "src/deal.ts": "price\n" }), {
    fixed: [{ id: "F1", title: "drops the price", proof: "npm test -- deal" }],
    onGateWait: (wait) => waits.push(wait),
    quietHost: async () => { order.push("quiet"); return 7; },
    runProof: () => {
      order.push("proof");
      return order.length === 1 ? { status: 1, stdout: "", stderr: "Error: listen EADDRINUSE: address already in use :::3000\n" } : { status: 0 };
    },
  });
  assert.deepEqual(order, ["proof", "quiet", "proof"]);
  assert.deepEqual(waits.at(-1), { quietWaitS: 7, newGate: true });
});

test("one red proof reopens only its own finding; the other fixes and their proofs stay (#101)", async (t) => {
  const settled = await settle(fixRepo(t, { "src/deal.ts": "price\n", "src/cart.ts": "total\n" }), {
    fixed: [
      { id: "F1", title: "drops the price", proof: "grep -q price src/deal.ts" },
      { id: "F2", title: "drops the total", proof: "grep -q subtotal src/cart.ts" },
      { id: "F3", title: "drops the tax", proof: "grep -q tax src/missing.ts" },
    ],
    runProof: (command) => ({ status: command.includes("subtotal") ? 1 : command.includes("missing") ? 2 : 0 }),
  });
  assert.equal(settled.ok, true, "a fix's own red proof does not set the batch aside");
  assert.deepEqual(settled.problems, []);
  assert.deepEqual(settled.failed.map(({ id, exit, broken }) => ({ id, exit, broken })), [
    { id: "F2", exit: 1, broken: false },
    { id: "F3", exit: 2, broken: true },
  ]);
  assert.deepEqual(settled.ledger.map((entry) => entry.command), ["grep -q price src/deal.ts"], "only a green proof joins the ledger");
  assert.equal(settled.ledger[0].id, undefined);
});

test("two fixes sharing one title and proof both reopen when that proof is red (#101 review)", async (t) => {
  const settled = await settle(fixRepo(t, { "src/deal.ts": "price\n" }), {
    fixed: [
      { id: "F1", title: "drops the price", proof: "grep -q cost src/deal.ts" },
      { id: "F2", title: "drops the price", proof: "grep -q cost src/deal.ts" },
    ],
    runProof: () => ({ status: 1 }),
  });
  assert.deepEqual(settled.failed.map((proof) => proof.id), ["F1", "F2"]);
});

test("a broken proof keeps its label when the commit is set aside anyway (#101 review)", () => {
  const reopened = reopenSetAsideReport(
    { status: "ok", items: [{ id: "F1" }], fixed: [{ id: "F1", title: "t", files: [], proof: "c" }], deferred: [] },
    { sha: "abc", ref: "refs/x", tip: "def", why: "the fix gate failed" },
    { failed: [{ id: "F1", command: "c", exit: 2, broken: true }] },
  );
  assert.equal(reopened.deferred[0].brokenProof, "c");
  assert.match(reopened.deferred[0].reason, /^set aside/);
});

test("a finding re-fixed this pass with an earlier pass's proof reopens alone instead of setting the batch aside (#101 review)", async (t) => {
  const fix = fixRepo(t, { "src/deal.ts": "price\n" });
  mkdirSync(join(fix.repo, ".afk", "fixer", "203"), { recursive: true });
  writeFileSync(join(fix.repo, ".afk", "fixer", "203", "proofs.json"), JSON.stringify([
    { finding: "drops the tax", command: "grep -q tax src/deal.ts", fixedAt: "earlier" },
  ]));
  const settled = await settle(fix, {
    fixed: [
      { id: "F1", title: "drops the price", proof: "grep -q price src/deal.ts" },
      { id: "F2", title: "drops the tax", proof: "grep -q tax src/deal.ts" },
    ],
    runProof: (command) => ({ status: command.includes("tax") ? 1 : 0 }),
  });
  assert.equal(settled.ok, true, settled.problems.join("; "));
  assert.deepEqual(settled.failed.map((proof) => proof.id), ["F2"]);
});

test("a reopened report keeps the verified fixes and names an exit-2 proof as a broken check (#101)", () => {
  const report = {
    status: "ok",
    items: [{ id: "F1" }, { id: "F2" }, { id: "F3" }],
    summary: "",
    fixed: [
      { id: "F1", title: "drops the price", files: [], proof: "a" },
      { id: "F2", title: "drops the total", files: [], proof: "b" },
      { id: "F3", title: "drops the tax", files: [], proof: "c" },
    ],
    deferred: [],
  };
  const reopened = reopenSetAsideReport(report, null, { failed: [
    { id: "F2", command: "b", exit: 1, broken: false },
    { id: "F3", command: "c", exit: 2, broken: true },
  ] });
  assert.deepEqual(reopened.fixed.map((entry) => entry.id), ["F1"]);
  const byId = Object.fromEntries(reopened.deferred.map((entry) => [entry.id, entry]));
  assert.match(byId.F2.reason, /exited 1, so the fix did not hold/);
  assert.equal(byId.F2.brokenProof, undefined);
  assert.match(byId.F3.reason, /broken check/);
  assert.equal(byId.F3.brokenProof, "c");
  const markdown = renderFixerMarkdown(reopened);
  assert.match(markdown, /\*\*Broken check — 1 proof\(s\) could not assert/);
  assert.match(markdown, /🛠️ \*\*drops the tax\*\* — `c`/);
  assert.match(markdown, /\*\*Not fixed — 1 left for you\.\*\*\n\n- ⬜ \*\*drops the total\*\*/);
});

test("an earlier proof that goes red still sets the commit aside, and says when the check may be broken (#101)", async (t) => {
  const fix = fixRepo(t, { "src/deal.ts": "price\n" });
  mkdirSync(join(fix.repo, ".afk", "fixer", "203"), { recursive: true });
  writeFileSync(join(fix.repo, ".afk", "fixer", "203", "proofs.json"), JSON.stringify([
    { finding: "the seed import drops a place", command: "grep -q kenny seed.txt", fixedAt: "earlier" },
  ]));
  const settled = await settle(fix, {
    fixed: [{ id: "F1", title: "drops the price", proof: "grep -q price src/deal.ts" }],
    runProof: (command) => ({ status: command.includes("kenny") ? 2 : 0 }),
  });
  assert.equal(settled.ok, false);
  assert.match(settled.problems[0], /came back: `grep -q kenny seed\.txt` .* exited 2 \(the check itself may be broken\)/);
});

test("an earlier proof whose finding the owner has since fated is dropped from the ledger and not run", async (t) => {
  const fix = fixRepo(t, { "src/deal.ts": "price\n" });
  mkdirSync(join(fix.repo, ".afk", "fixer", "203"), { recursive: true });
  writeFileSync(join(fix.repo, ".afk", "fixer", "203", "proofs.json"), JSON.stringify([
    { finding: "the seed import drops a place", command: "test -f seed.txt", fixedAt: "earlier" },
  ]));
  mkdirSync(join(fix.repo, ".afk", "fates"), { recursive: true });
  writeFileSync(join(fix.repo, ".afk", "fates", "203.jsonl"), `${JSON.stringify({
    finding: findingId("the seed import drops a place"), fate: "accepted", by: "owner", ts: "2026-12-05T00:00:00.000Z",
    reason: "seed.txt is gone on purpose", evidence: { url: "https://github.com/acme/app/pull/1#issuecomment-1", login: "owner" },
  })}\n`);
  const ran = [];
  const settled = await settle(fix, {
    fixed: [{ id: "F1", title: "drops the price", proof: "grep -q price src/deal.ts" }],
    runProof: (command) => { ran.push(command); return { status: command.startsWith("test -f") ? 1 : 0 }; },
  });
  assert.deepEqual(ran, ["grep -q price src/deal.ts"]);
  assert.equal(settled.ok, true, settled.problems.join("; "));
  assert.deepEqual(settled.ledger.map((entry) => entry.command), ["grep -q price src/deal.ts"]);
});

test("a standard lesson's line added to the coding-standards doc is in scope, and other edits there are not", async (t) => {
  const lesson = { class: "standard", line: "A deal keeps its price through every rule." };
  const kept = await settle(fixRepo(t, { "src/deal.ts": "price\n", "docs/coding-standards.md": `- ${lesson.line}\n` }), {
    allowedPaths: ["src/**"],
    fixed: [{ id: "F1", title: "drops the price", proof: "true", lesson }],
    runProof: () => ({ status: 0 }),
  });
  assert.equal(kept.ok, true, kept.problems.join("; "));
  const strayed = await settle(fixRepo(t, { "src/deal.ts": "price\n", "docs/other.md": "unrelated\n" }), {
    allowedPaths: ["src/**"],
    fixed: [{ id: "F1", title: "drops the price", proof: "true", lesson }],
    runProof: () => ({ status: 0 }),
  });
  assert.match(strayed.problems.join("; "), /edited docs\/other\.md, outside the paths/);
});

const ticketScope = (section) => epicToDag(
  { tasks: { 204: {} } },
  [{ number: 204, title: "Reader", body: `## Allowed paths\n${section}\n` }],
  { defaultChecks: ["true"] },
  { number: 203 },
).tasks[0].ticketPaths;

const settleEdit = (t, file, { section = null, items = [], lesson = { class: "none", reason: "one-off" } } = {}) =>
  settle(fixRepo(t, { [file]: "a rule\n" }), {
    ...(section ? { allowedPaths: ticketScope(section) } : {}),
    items,
    fixed: [{ id: "F1", title: "a rule is missing", proof: "true", lesson }],
    runProof: () => ({ status: 0 }),
  });

test("a ticket's folder or prose never lets the fix pass edit a protected file", async (t) => {
  for (const [file, section] of [
    ["apps/Reader/AGENTS.md", "- `apps/Reader/**`"],
    [".claude/Skills/x", "- `src/**`\n- Do not touch `.claude/Skills/**`"],
    ["package.json", null],
    [".afk-setup/config.yaml", null],
  ]) {
    const settled = await settleEdit(t, file, { section });
    assert.equal(settled.ok, false, `${file} was kept`);
    assert.ok(settled.problems[0].includes(`edited ${file}, protected`), settled.problems[0]);
  }
});

test("a standard lesson does not open a protected file to the fix pass", async (t) => {
  const settled = await settleEdit(t, "AGENTS.md", { section: "- `src/**`", lesson: { class: "standard", line: "a rule" } });
  assert.equal(settled.ok, false, "AGENTS.md was kept");
});

test("the fix pass may edit a protected file a finding names, and only that one", async (t) => {
  const items = [{ id: "F1", title: "apps/Reader/AGENTS.md:3 names a dead script" }];
  const named = await settleEdit(t, "apps/Reader/AGENTS.md", { section: "- `src/**`", items });
  assert.equal(named.ok, true, named.problems.join("; "));
  const other = await settleEdit(t, "apps/Calm/AGENTS.md", { section: "- `apps/Calm/**`", items });
  assert.equal(other.ok, false, "a finding on one AGENTS.md opened another");
});

const baselineGateFixture = (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-baseline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const commands = ["npm run lint", "npm test"];
  const lastGreenBaseline = { headSha: headOf(root), commands, toolchain: toolchainVersions({ cwd: root }), at: "2026-12-27T10:00:00.000Z" };
  const said = [];
  const ran = [];
  const commit = (path) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), "changed\n");
    gitIn(root, "add", "-A");
    gitIn(root, "commit", "-qm", path);
  };
  const gate = ({ baseline = {}, outcome = { ok: true } } = {}) => runCloseoutGate({
    root,
    config: { baselineChecks: commands },
    epicId: "150",
    headBefore: headOf(root),
    force: true,
    state: { lastGreenBaseline: { ...lastGreenBaseline, ...baseline } },
    runChecks: async (args) => { ran.push(args.commands); return outcome; },
    say: (line) => said.push(line),
  });
  return { root, commands, green: lastGreenBaseline, said, ran, commit, gate };
};

test("a green baseline at the same head and commands is the closeout gate's pass, and the log names it (#150)", async (t) => {
  const fx = baselineGateFixture(t);
  const gate = await fx.gate();
  assert.deepEqual(fx.ran, [], "the baseline had just run these commands over this tree");
  assert.equal(gate.status, "passed");
  assert.equal(gate.fixSha, fx.green.headSha);
  assert.equal(gate.ranAt, fx.green.at);
  assert.deepEqual(gate.checks, fx.commands);
  assert.deepEqual(readCloseoutGate(fx.root, "150"), gate, "the pass is on disk for the next reader");
  assert.match(fx.said.join("\n"), new RegExp(`reused the green baseline at ${fx.green.headSha.slice(0, 12)}`));
  assert.match(renderCloseoutGateLine(gate), /the baseline ran the same 2 check\(s\)/);
  assert.doesNotMatch(renderCloseoutGateLine(gate), /status commits since/);
});

test("bookkeeping and evidence commits on top of the baseline keep its reuse (#150)", async (t) => {
  const fx = baselineGateFixture(t);
  fx.commit("docs/progress/150.md");
  fx.commit(".agents/evidence/150/after.png");
  const gate = await fx.gate();
  assert.deepEqual(fx.ran, []);
  assert.equal(gate.status, "passed");
  assert.equal(gate.fixSha, fx.green.headSha);
  assert.equal(gate.head, headOf(fx.root));
  assert.match(renderCloseoutGateLine(gate), /Reused at .*only runner status commits since/);
});

test("a product commit on top of the baseline runs the closeout gate (#150)", async (t) => {
  const fx = baselineGateFixture(t);
  fx.commit("src/app.js");
  const gate = await fx.gate();
  assert.deepEqual(fx.ran, [fx.commands]);
  assert.equal(gate.fixSha, headOf(fx.root));
  assert.equal(gate.source, undefined);
});

for (const [why, baseline] of [
  ["ran different commands", { commands: ["npm test"] }],
  ["ran on another toolchain", { toolchain: { node: "v0.0.1" } }],
  ["skipped a check", { skipped: [{ command: "npm test", skipped: true, code: null, reason: "no Rust-relevant change" }] }],
]) {
  test(`a baseline that ${why} runs the closeout gate (#150)`, async (t) => {
    const fx = baselineGateFixture(t);
    await fx.gate({ baseline });
    assert.deepEqual(fx.ran, [fx.commands]);
  });
}

test("a gate that went red over the same tree after the baseline outweighs its green (#150)", async (t) => {
  const fx = baselineGateFixture(t);
  await fx.gate({ baseline: { commands: [] }, outcome: { ok: false, command: "npm test", result: { status: 1, stdout: "", stderr: "boom" } } });
  fx.commit("docs/progress/150.md");
  await fx.gate();
  assert.equal(fx.ran.length, 2, "the older green baseline must not hide the red");
  fx.commit("docs/progress/151.md");
  writeFileSync(closeoutGatePath(fx.root, "150"), JSON.stringify({ ...readCloseoutGate(fx.root, "150"), status: "failed" }));
  await fx.gate({ baseline: { at: "2999-01-01T00:00:00.000Z" } });
  assert.equal(fx.ran.length, 2, "a baseline that went green after the red is the newer answer");
});

test("the closeout gate reuses its green pass over the runner's evidence sweep, as the merge guards do (#151)", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-sweep-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  mkdirSync(join(root, ".agents", "evidence", "7"), { recursive: true });
  writeFileSync(join(root, ".agents", "evidence", "7", "walkthrough.json"), "{}\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "evidence");
  const config = { baselineChecks: ["xcodebuild test"] };
  let runs = 0;
  const runChecks = async () => { runs += 1; return { ok: true }; };
  const first = await runCloseoutGate({ root, config, epicId: "7", headBefore: headOf(root), force: true, runChecks, say: () => {} });
  assert.equal(first.status, "passed");
  gitIn(root, "rm", "-rq", ".agents/evidence/7");
  gitIn(root, "commit", "-qm", "afk: sweep run artefacts for epic 7");
  const again = await runCloseoutGate({ root, config, epicId: "7", headBefore: headOf(root), force: true, runChecks, say: () => {} });
  assert.equal(runs, 1, "the sweep only deleted evidence, so the chain is not re-run");
  assert.equal(again.status, "passed");

  mkdirSync(join(root, ".agents", "evidence", "7"), { recursive: true });
  writeFileSync(join(root, ".agents", "evidence", "7", "new.json"), "{}\n");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "evidence added after the gate");
  await runCloseoutGate({ root, config, epicId: "7", headBefore: headOf(root), force: true, runChecks, say: () => {} });
  assert.equal(runs, 2, "evidence added after the gate is a change, so the chain runs");
});

const LANE_WORK = { "feature.txt": "the feature\n", "feature-helper.txt": "its helper\n" };
const epicBranchState = (repo) => JSON.parse(readFileSync(join(repo, ".afk", "state.json"), "utf8"));
const epicLog = (repo) => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");

const failedIntegration = (built) => ({ repo, git }) => {
  const baseSha = git("rev-parse", "HEAD").stdout.trim();
  git("checkout", "-q", "-b", "afk/task-205");
  for (const [path, text] of Object.entries(LANE_WORK)) writeFileSync(join(repo, path), text);
  git("add", "-A");
  assert.equal(git("commit", "-qm", "task 205: the feature").status, 0);
  built.sha = git("rev-parse", "HEAD").stdout.trim();
  git("checkout", "-q", "main");
  const path = join(repo, ".afk", "state.json");
  const state = JSON.parse(readFileSync(path, "utf8"));
  state.tasks["205"] = {
    lifecycle: "integration_failed", builderAttempt: 1, integrationAttempt: 2, branch: "afk/task-205", baseSha, commitSha: built.sha,
  };
  writeFileSync(path, JSON.stringify(state));
};

const landingAgent = ({ files, claim, prompts = [] }) => async ({ root, streamPath, promptPath }) => {
  prompts.push(readFileSync(promptPath, "utf8"));
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "fix: closeout findings for #203");
  const landed = claim(headOf(root));
  writeFileSync(streamPath, "```json\n" + JSON.stringify({
    summary: "repaired",
    fixed: [{ id: "F1", detail: "repaired", files: Object.keys(files), proof: "true", lesson: { class: "none", reason: "one-off" }, ...(landed ? { landed: [landed] } : {}) }],
    deferred: [],
  }) + "\n```\n");
  return { status: 0 };
};

const TASK_205 = { id: "205", title: "task 205", dependsOn: [], checks: ["true"], allowedPaths: ["**"] };

const closedOverFailedIntegration = async (t, { files, claim, moreTasks = [], prompts, ...rest }) => {
  const built = {};
  const run = await closedEpic({
    mustFix: ["task 205's feature is missing from the branch"],
    before: failedIntegration(built),
    moreTasks: [TASK_205, ...moreTasks],
    fixAgent: landingAgent({ files, prompts, claim: (sha) => claim({ sha, builderCommit: built.sha }) }),
    ...rest,
  });
  t.after(run.cleanup);
  return { ...run, built };
};

const wholeLanding = {
  files: LANE_WORK,
  claim: ({ sha, builderCommit }) => ({ task: "#205", builderCommit: builderCommit.slice(0, 7), sha: sha.slice(0, 7) }),
};

test("a failed integration the closeout fixer landed is passed, with who landed it and where (#20)", async (t) => {
  const prompts = [];
  const { repo, state, built } = await closedOverFailedIntegration(t, { ...wholeLanding, prompts });

  assert.equal(state.tasks["205"].lifecycle, "passed");
  assert.equal(state.tasks["205"].landedBy, "fixer");
  assert.notEqual(state.tasks["205"].landedSha, built.sha);
  assert.equal(gitIn(repo, "show", `${state.tasks["205"].landedSha}:feature.txt`), LANE_WORK["feature.txt"]);
  assert.equal(state.epicClose.lifecycle, "closed");
  assert.equal(state.epicClose.outcome, "completed_with_findings", "the fixture's review always says must-fix");
  assert.deepEqual(state.epicClose.verifier.outstanding, [], "the review the epic closed on was made after the landing");
  assert.equal(state.epicClose.redos.length, 1, "the review from before the landing is kept");
  assert.match(gitIn(repo, "log", "--format=%s"), /afk: update task status \(205 landed\)/);
  assert.match(readFileSync(state.epicClose.closeout.path, "utf8"), /\| 205 \| task 205 \| passed \(landed by the closeout fixer as `[0-9a-f]{12}`\)/);
  assert.match(prompts[0], new RegExp(`task 205: builder commit \`${built.sha}\``));
});

const staysFailed = ({ state, repo }, reason) => {
  assert.equal(state.tasks["205"].lifecycle, "integration_failed");
  assert.equal(state.tasks["205"].landedBy, undefined);
  assert.equal(state.epicClose.outcome, "incomplete");
  if (reason) assert.match(epicLog(repo), reason);
};

test("a fix for the failed check alone, claimed by no item, leaves the task integration_failed (#20)", async (t) => {
  staysFailed(await closedOverFailedIntegration(t, { files: { "repair.txt": "the check passes\n" }, claim: () => null }));
});

test("a landing claim whose commit lacks the builder's files leaves the task integration_failed (#20)", async (t) => {
  staysFailed(
    await closedOverFailedIntegration(t, { files: { "feature.txt": "the feature\n" }, claim: wholeLanding.claim }),
    /leaves out 1 of the 2 file\(s\) its builder changed: feature-helper\.txt/,
  );
});

test("a landing claim that names another commit than the builder's leaves the task integration_failed (#20)", async (t) => {
  staysFailed(
    await closedOverFailedIntegration(t, { files: LANE_WORK, claim: ({ sha }) => ({ task: "205", builderCommit: sha, sha }) }),
    /is not its builder commit/,
  );
});

test("a landing claim that names a commit off the branch leaves the task integration_failed (#20)", async (t) => {
  staysFailed(
    await closedOverFailedIntegration(t, { files: LANE_WORK, claim: ({ builderCommit }) => ({ task: "205", builderCommit, sha: builderCommit }) }),
    /is not on the branch the fix gate passed/,
  );
});

const claimOnlyAgent = ({ sha, builderCommit, proof = "true", prompts = [] }) => async ({ streamPath, promptPath }) => {
  prompts.push(readFileSync(promptPath, "utf8"));
  writeFileSync(streamPath, "```json\n" + JSON.stringify({
    summary: "already on the branch",
    fixed: [{ id: "F1", detail: "landed earlier", files: [], proof, lesson: { class: "none", reason: "one-off" }, landed: [{ task: "205", builderCommit, sha }] }],
    deferred: [],
  }) + "\n```\n");
  return { status: 0 };
};

const landedWithoutProof = async (t) => {
  const run = await closedOverFailedIntegration(t, {
    ...wholeLanding,
    fixAgent: async ({ root, streamPath }) => {
      for (const [path, text] of Object.entries(LANE_WORK)) writeFileSync(join(root, path), text);
      gitIn(root, "add", "-A");
      gitIn(root, "commit", "-qm", "fix: closeout findings for #203");
      const landed = [{ task: "205", builderCommit: gitIn(root, "rev-parse", "afk/task-205").trim(), sha: headOf(root) }];
      writeFileSync(streamPath, "```json\n" + JSON.stringify({
        summary: "repaired", fixed: [{ id: "F1", detail: "repaired", files: Object.keys(LANE_WORK), landed }], deferred: [],
      }) + "\n```\n");
      return { status: 0 };
    },
  });
  staysFailed(run);
  const sha = gitIn(run.repo, "log", "--format=%H", "--grep=^fix: closeout findings", "-1").trim();
  const redo = async (over = {}) => {
    await run.launch({
      redoClose: true,
      verify: async ({ root }) => verifierReport({ mustFix: ["task 205's feature is missing from the branch"], head: headOf(root) }),
      fixAgent: claimOnlyAgent({ sha, builderCommit: run.built.sha, ...over }),
    });
    return { repo: run.repo, state: epicBranchState(run.repo) };
  };
  return { ...run, sha, redo };
};

test("a landing whose claim was lost for want of a proof is recorded by the next fix pass (#157)", async (t) => {
  const { redo, sha } = await landedWithoutProof(t);
  const prompts = [];
  const { state } = await redo({ prompts });
  assert.equal(state.tasks["205"].lifecycle, "passed");
  assert.equal(state.tasks["205"].landedSha, sha);
  assert.notEqual(state.epicClose.outcome, "incomplete");
  assert.match(prompts[0], /an earlier fix pass may already have applied/);
});

test("an earlier landing claimed again with a failing proof stays integration_failed (#157)", async (t) => {
  const { redo } = await landedWithoutProof(t);
  staysFailed(await redo({ proof: "exit 1" }));
});

test("an earlier landing is not accepted while an earlier pass's proof fails, and nothing is set aside (#157)", async (t) => {
  const { repo, sha, redo } = await landedWithoutProof(t);
  writeProofLedger(repo, "203", [{ finding: "an older finding", command: "exit 1", fixedAt: sha }]);
  const redone = await redo();
  staysFailed(redone, /its claims are not accepted — a must-fix fixed in an earlier pass came back/);
  assert.equal(redone.state.epicClose.fixGate.setAside, undefined);
  assert.equal(inTip(repo, "feature.txt"), true);
});

test("an earlier landing that was undone since stays integration_failed (#157)", async (t) => {
  const { repo, sha, redo } = await landedWithoutProof(t);
  gitIn(repo, "revert", "--no-edit", sha);
  staysFailed(await redo(), /was undone on the branch since/);
});

const claimedOverBranch = (t, prepare) => {
  const claim = {};
  const built = {};
  return closedOverFailedIntegration(t, {
    ...wholeLanding,
    before: ({ repo, git }) => {
      failedIntegration(built)({ repo, git });
      Object.assign(claim, { builderCommit: built.sha, sha: prepare({ repo, git, built }) });
    },
    fixAgent: (args) => claimOnlyAgent(claim)(args),
  });
};

test("a landing committed by a run that died before recording it is gated and recorded by the relaunch (#157)", async (t) => {
  const { state, repo } = await claimedOverBranch(t, ({ repo, built }) => {
    gitIn(repo, "cherry-pick", built.sha);
    return headOf(repo);
  });
  assert.equal(state.tasks["205"].lifecycle, "passed", epicLog(repo));
});

test("a merge or a commit from before the lane is never an earlier landing (#157)", async (t) => {
  staysFailed(await claimedOverBranch(t, ({ repo }) => headOf(repo)), /not a commit made on the branch itself since the task's lane started/);
  staysFailed(await claimedOverBranch(t, ({ repo, git }) => {
    git("checkout", "-q", "-b", "other-lane");
    for (const path of Object.keys(LANE_WORK)) writeFileSync(join(repo, path), "another task's text\n");
    git("add", "-A");
    git("commit", "-qm", "task 204: other work");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "--no-edit", "other-lane");
    return headOf(repo);
  }), /not a commit made on the branch itself since the task's lane started/);
});

test("a landing whose fix gate goes red is set aside and leaves the task integration_failed (#20)", async (t) => {
  const run = await closedOverFailedIntegration(t, {
    ...wholeLanding,
    baselineCheck: (marker) => `git rev-parse HEAD >> '${marker}'; test ! -f feature.txt`,
  });
  staysFailed(run);
  assert.equal(inTip(run.repo, "feature.txt"), false);
});

test("a landing lets the task it was blocking start in the same run (#20)", async (t) => {
  const { repo } = await closedOverFailedIntegration(t, {
    ...wholeLanding,
    moreTasks: [{ ...TASK_205, id: "206", title: "task 206", dependsOn: ["205"] }],
  });
  const log = epicLog(repo);
  assert.match(log, /206 blocked because dependency 205 cannot pass/);
  assert.match(log, /206 is no longer blocked/);
  assert.ok(epicBranchState(repo).tasks["206"].builderAttempt >= 1);
});

const assertNotRebuilt = (repo) => {
  const task = epicBranchState(repo).tasks["205"];
  assert.equal(task.lifecycle, "passed");
  assert.equal(task.landedBy, "fixer");
  assert.equal(existsSync(join(repo, ".afk", "runs", "205")), false, "a builder ran for a task whose work is on the branch");
  return task;
};

test("a later run with the landed task in the block treats it as passed and does not rebuild it (#20)", async (t) => {
  const { repo, launch, state } = await closedOverFailedIntegration(t, wholeLanding);
  await launch();
  assert.equal(assertNotRebuilt(repo).landedSha, state.tasks["205"].landedSha);
});

test("the same epic relaunched with new tasks after `afk archive` does not rebuild the landed task (#20)", async (t) => {
  const { repo, dag, launch } = await closedOverFailedIntegration(t, wholeLanding);
  archiveEpic({ root: repo, epicId: "203" });
  await launch({ dag: { ...dag, tasks: [...dag.tasks, { ...TASK_205, id: "207", title: "task 207" }] } });
  assertNotRebuilt(repo);
  assert.ok(epicBranchState(repo).tasks["207"].builderAttempt >= 1);
});

test("an archived landing that is not on the branch is not carried over (#20)", async (t) => {
  const { repo, dag, state } = await closedOverFailedIntegration(t, wholeLanding);
  archiveEpic({ root: repo, epicId: "203" });
  assert.deepEqual(Object.keys(archivedLandings({ root: repo, epicId: "203", dag })), ["205"]);
  gitIn(repo, "reset", "-q", "--hard", `${state.tasks["205"].landedSha}^`);
  assert.deepEqual(archivedLandings({ root: repo, epicId: "203", dag }), {});
});

test("with check groups, a gate that went red is not skipped against the older green baseline (#42, #150)", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-gate-groups-red-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  seedRepo(root);
  const commands = ["npm run lint", "npm test"];
  const config = {
    baselineChecks: commands,
    checkGroups: { lint: { paths: ["lint/**"], match: "lint" }, test: { paths: ["src/**"], match: "^npm test" } },
  };
  const state = { lastGreenBaseline: { headSha: headOf(root), commands, toolchain: toolchainVersions({ cwd: root }), at: "2026-12-27T10:00:00.000Z" } };
  const ran = [];
  const commit = (path) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), "changed\n");
    gitIn(root, "add", "-A");
    gitIn(root, "commit", "-qm", path);
  };
  const gate = (baseline = {}) => runCloseoutGate({
    root,
    config,
    epicId: "150",
    headBefore: headOf(root),
    force: true,
    state: { lastGreenBaseline: { ...state.lastGreenBaseline, ...baseline } },
    runChecks: async ({ commands: list, skip }) => {
      const skipped = [];
      for (const command of list) {
        const reason = skip?.(command);
        if (reason) { skipped.push({ command, reason }); continue; }
        ran.push(command);
        if (command === "npm test") return { ok: false, command, skipped, result: { status: 1, stdout: "", stderr: "boom" } };
      }
      return { ok: true, skipped };
    },
    say: () => {},
  });
  const first = await gate({ commands: [] });
  assert.equal(first.status, "failed");
  commit("docs/progress/150.md");
  const again = await gate();
  assert.ok(ran.filter((command) => command === "npm test").length >= 2, "the check that went red must run again");
  assert.equal(again.status, "failed", "a red check skipped against an older green baseline must not read as passed");
});
