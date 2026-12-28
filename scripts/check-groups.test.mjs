import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { runAuto } from "./auto.mjs";
import { checkGroupSkip, closeoutDiffBase, pathMatches } from "./check-groups.mjs";
import { gateDefault } from "./close.mjs";
import { closeoutGatePath, readCloseoutGate } from "./fixer.mjs";
import { freePort } from "./free-port.mjs";
import { loadConfig } from "./lib.mjs";
import { gateEventsPath } from "./measure.mjs";
import { verifierPrompt } from "./roles.mjs";
import { configFile, isolateEnv } from "./test-helpers.mjs";
import { renderCloseoutGateLine } from "./fixer.mjs";

process.setMaxListeners(60);

const WEB = "cd web && true";
const APPLE = "swift build";
const ANY = "true";
const ALL = [WEB, APPLE, ANY];

const GROUPS = String.raw`checkGroups:
  web:
    paths: ["web/**"]
    match: '^cd web && '          # regex over command text, like isRustCheck
  apple:
    paths: ["Sources/**", "App/**", "App-iOS/**", "ShareExtension/**", "Tests/**", "Package.swift", "project.yml"]
    match: '^(swift|xcodegen|swiftformat|ast-grep|\./scripts/harvest-check)'
inert: ["docs/**", "*.md", ".afk/**"]
`;

const CONFIG = `maxParallel: 1
defaultChecks: ["${WEB}"]
baselineChecks: ["${ALL.join('", "')}"]
${GROUPS}`;

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });

const write = (root, files) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
};

const commit = (root, files) => {
  write(root, files);
  git(root, "add", "-A");
  git(root, "commit", "-qm", "change");
  return git(root, "rev-parse", "HEAD").trim();
};

const mixedRepo = (t, configText = CONFIG) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-check-groups-")));
  const repo = join(base, "repo");
  const bin = join(base, "bin");
  mkdirSync(repo);
  mkdirSync(bin);
  for (const tool of ["claude", "swift"]) {
    writeFileSync(join(bin, tool), "#!/bin/sh\necho 1.0\n");
    chmodSync(join(bin, tool), 0o755);
  }
  isolateEnv(t, base, {
    PATH: `${bin}:${process.env.PATH}`,
    AFK_GATE_LOCK_DIR: join(base, "lock"),
    AFK_WORKTREE_ROOT: join(base, "lanes"),
    AFK_COS_ROOT: join(base, "cos"),
  });
  t.after(() => rmSync(base, { recursive: true, force: true }));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t.t");
  git(repo, "config", "user.name", "t");
  write(repo, { [configFile(repo).slice(repo.length + 1)]: configText });
  const head = commit(repo, { ".gitignore": ".afk/\n", "Package.swift": "one\n", "web/page.tsx": "one\n", "web/README.md": "one\n" });
  return { repo, head };
};

const launch = async (repo, changes) => {
  process.env.PORT = String(await freePort());
  return runAuto({
    config: loadConfig(repo),
    root: repo,
    interactive: false,
    hostLoad: () => 0,
    dag: { epic: { id: "42", title: "Epic" }, branch: "main", tasks: [{ id: "500", title: "Lane", dependsOn: [], body: "" }] },
    builder: async ({ worktree }) => ({
      outcome: "ready_to_integrate", commitSha: commit(worktree, changes), verification: { checks: [] },
    }),
    verify: async () => ({ version: 1, status: "ok", summary: "", criteria: [], findings: [], mustFix: [], problems: [], outstanding: [] }),
    commentOnEpic: () => ({ status: 0 }),
  });
};

const gates = (repo) => readFileSync(gateEventsPath(join(repo, ".afk")), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const logOf = (repo) => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");

const runEpicThenRelaunch = async (t, changes) => {
  const { repo } = mixedRepo(t);
  const before = process.env.PORT;
  t.after(() => { if (before === undefined) delete process.env.PORT; else process.env.PORT = before; });
  await launch(repo, changes);
  const closeout = readCloseoutGate(repo, "42");
  commit(repo, Object.fromEntries(Object.keys(changes).map((file) => [file, "later\n"])));
  await launch(repo, changes);
  const events = gates(repo);
  const [first, second] = events.filter((event) => event.kind === "baseline");
  assert.deepEqual(first.commands.map((check) => check.command), ALL, "with no green head the baseline runs everything");
  return {
    repo, closeout,
    byGate: { baseline: second, integration: events.find((event) => event.kind === "integration"), fix: events.find((event) => event.kind === "fix") },
  };
};

const GATE_LOG = { baseline: "baseline check", integration: "post-merge check", fix: "closeout fix gate check" };

test("a web-only epic runs only the web group at the baseline, post-merge and closeout gates", async (t) => {
  const { repo, byGate, closeout } = await runEpicThenRelaunch(t, { "web/page.tsx": "two\n" });
  for (const [gate, event] of Object.entries(byGate)) {
    assert.deepEqual(event.commands.map((check) => [check.command, check.code]), [[WEB, 0], [ANY, 0]], gate);
    assert.deepEqual(event.skipped, [APPLE], `${gate} records the check as skipped, not as exit 0`);
    assert.match(logOf(repo), new RegExp(`AUTO: ${GATE_LOG[gate]} skipped: swift build — no change to its paths since .* \\(check group apple\\)`), gate);
  }
  const verification = JSON.parse(readFileSync(join(repo, ".afk", "runs", "500", "integration-1", "verification.json"), "utf8"));
  const skipped = verification.checks.find((check) => check.command === APPLE);
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.code, null);
  assert.equal(closeout.status, "passed");
  assert.deepEqual(closeout.skipped.map((check) => [check.command, check.skipped, check.code]), [[APPLE, true, null]]);
  assert.match(renderCloseoutGateLine(closeout), /the chain \(2 check\(s\), 1 skipped by their check group\)/);
  const prompt = verifierPrompt({ epic: { id: "42" }, gate: closeout });
  assert.match(prompt, /- NOT RUN: `swift build` — no change to its paths/);
});

for (const [what, changes] of [
  ["Package.swift and web/", { "Package.swift": "two\n", "web/page.tsx": "two\n" }],
  ["a file no group claims", { "scripts/tool.sh": "two\n", "web/page.tsx": "two\n" }],
]) {
  test(`an epic touching ${what} runs every check at every gate`, async (t) => {
    const { byGate: { fix, ...ran }, closeout } = await runEpicThenRelaunch(t, changes);
    for (const [gate, event] of Object.entries(ran)) {
      assert.deepEqual(event.commands.map((check) => check.command), ALL, gate);
      assert.equal(event.skipped, undefined, gate);
    }
    assert.equal(fix, undefined, "the post-merge gate had just run every check over the tip, so the closeout gate ran none again");
    assert.equal(closeout.status, "passed");
    assert.equal(closeout.source, "integration");
    assert.equal(closeout.sourceTask, "500");
    assert.deepEqual(closeout.checks, ALL);
    assert.equal(closeout.skipped, undefined);
  });
}

const skippedFor = (repo, base, head, { gate = "baseline", say, commands = ALL } = {}) => {
  const skip = checkGroupSkip({ root: repo, config: loadConfig(repo), gate, base, head, since: "the green baseline", say });
  return commands.filter((command) => skip(command));
};

test("inert files start no group, a claimed file is never inert, and the log names the unclaimed one", (t) => {
  const { repo, head } = mixedRepo(t);
  const docs = commit(repo, { "docs/a.md": "x\n", "README.md": "x\n", ".afk-runs/500/ACTION-REQUIRED.md": "x\n" });
  assert.deepEqual(skippedFor(repo, head, docs), [WEB, APPLE], "an ungrouped check always runs");
  const claimed = commit(repo, { "web/README.md": "x\n" });
  assert.deepEqual(skippedFor(repo, docs, claimed), [APPLE]);
  const accented = commit(repo, { "web/é.tsx": "x\n" });
  assert.deepEqual(skippedFor(repo, claimed, accented), [APPLE], "a name git would quote still matches");
  const unclaimed = commit(repo, { "tools/x": "x\n" });
  const said = [];
  assert.deepEqual(skippedFor(repo, accented, unclaimed, { say: (line) => said.push(line) }), []);
  assert.match(said.join("\n"), /running every check: `tools\/x` is in no check group/);
});

test("no base, a diff git cannot make and an empty diff all run every check", (t) => {
  const { repo, head } = mixedRepo(t);
  assert.deepEqual(skippedFor(repo, null, head), []);
  assert.deepEqual(skippedFor(repo, "0".repeat(40), head), []);
  assert.deepEqual(skippedFor(repo, head, head), []);
});

test("a moved file counts at its old path too", (t) => {
  const { repo, head } = mixedRepo(t);
  git(repo, "mv", "Package.swift", "web/Package.swift");
  assert.deepEqual(skippedFor(repo, head, commit(repo, {})), []);
});

test("Rust is a built-in group of the baseline only, and an unclaimed file runs it where groups are declared", (t) => {
  const commands = ["cargo test", ANY];
  const plain = mixedRepo(t, `defaultChecks: ["${ANY}"]\n`);
  const web = commit(plain.repo, { "src/app.js": "x\n" });
  assert.deepEqual(skippedFor(plain.repo, plain.head, web, { commands }), ["cargo test"]);
  for (const gate of ["integration", "fix"]) assert.deepEqual(skippedFor(plain.repo, plain.head, web, { commands, gate }), [], gate);
  const grouped = mixedRepo(t);
  const claimed = commit(grouped.repo, { "web/page.tsx": "x\n" });
  assert.deepEqual(skippedFor(grouped.repo, grouped.head, claimed, { commands }), ["cargo test"]);
  const unclaimed = commit(grouped.repo, { "src/app.js": "x\n" });
  assert.deepEqual(skippedFor(grouped.repo, claimed, unclaimed, { commands }), []);
});

test("a check two groups match runs when either one changed", (t) => {
  const { repo, head } = mixedRepo(t, `${CONFIG.replace("inert:", "  deploy:\n    paths: [deploy]\n    match: deploy\ninert:")}`);
  const both = "swift run deploy";
  const deploy = commit(repo, { "deploy/a": "x\n" });
  assert.deepEqual(skippedFor(repo, head, deploy, { commands: [both, APPLE] }), [APPLE]);
  assert.deepEqual(skippedFor(repo, deploy, commit(repo, { "web/a": "x\n" }), { commands: [both] }), [both]);
});

test("a path pattern matches as a glob, a file, or a directory with or without its slash", () => {
  for (const [file, pattern, expected] of [
    ["web/a/b.ts", "web/**", true], ["web/a/b.ts", "web/*", false], ["web/b.ts", "web/*", true],
    ["web/a/b.ts", "web", true], ["web/a/b.ts", "web/", true], ["website/b.ts", "web", false], ["website/b.ts", "web/**", false],
    ["Package.swift", "Package.swift", true], ["web/Package.swift", "Package.swift", false],
    ["README.md", "*.md", true], ["web/README.md", "*.md", false], ["a1.ts", "a?.ts", true],
  ]) assert.equal(pathMatches(file, [pattern]), expected, `${file} against ${pattern}`);
});

test("the closeout diffs only from a tree that is proven green for the same checks", (t) => {
  const { repo, head: green } = mixedRepo(t);
  const headBefore = commit(repo, { "Package.swift": "broken\n" });
  const head = commit(repo, { "web/page.tsx": "fix\n" });
  const toolchain = { node: "v1" };
  const state = { lastGreenBaseline: { headSha: green, commands: ALL, toolchain } };
  const passed = { status: "passed", fixSha: headBefore, checks: ALL, toolchain };
  const baseFor = (over) => closeoutDiffBase({ root: repo, state, gate: passed, headBefore, head, commands: ALL, toolchain, ...over }).base;
  assert.equal(baseFor({}), headBefore);
  const red = { ...passed, status: "failed", ranAt: "2026-12-27T12:00:00.000Z" };
  assert.equal(baseFor({ gate: red }), null, "a gate that went red after the green baseline outweighs it, so every check runs");
  const newerGreen = { lastGreenBaseline: { ...state.lastGreenBaseline, at: "2026-12-27T13:00:00.000Z" } };
  assert.equal(baseFor({ gate: red, state: newerGreen }), green, "a red tip is no base, so its broken Package.swift stays in the diff");
  const newerButSkipped = { lastGreenBaseline: { ...newerGreen.lastGreenBaseline, skipped: [{ command: ALL[0], skipped: true, code: null }] } };
  assert.equal(baseFor({ gate: red, state: newerButSkipped }), null, "a newer baseline that skipped a check proves nothing against the red");
  assert.equal(baseFor({ gate: null }), green);
  assert.equal(baseFor({ gate: { ...passed, toolchain: { node: "v0" } } }), green);
  assert.equal(baseFor({ headBefore: head }), green, "a tip with no fix commit is measured from the baseline");
  assert.equal(baseFor({ gate: null, state: null }), null);
  assert.equal(baseFor({ gate: null, toolchain: { node: "v2" } }), null);
});

test("`afk close --redo` skips by group too", async (t) => {
  const { repo, head } = mixedRepo(t);
  commit(repo, { "web/page.tsx": "two\n" });
  const { toolchainVersions } = await import("./toolchain.mjs");
  const state = { lastGreenBaseline: { headSha: head, commands: ALL, toolchain: toolchainVersions({ cwd: repo }) } };
  const gate = await gateDefault({ root: repo, config: loadConfig(repo), number: "42", state, epicBase: "main" });
  assert.equal(gate.status, "passed", gate.problem);
  assert.deepEqual(gate.skipped.map((check) => check.command), [APPLE]);
  assert.ok(existsSync(closeoutGatePath(repo, "42")));
});

test("a malformed checkGroups or inert is a config error that names the key", (t) => {
  const { repo } = mixedRepo(t);
  const load = (text) => () => { writeFileSync(configFile(repo), text); return loadConfig(repo); };
  assert.throws(load("checkGroups: [web]\n"), /`checkGroups:` must be a mapping/);
  assert.throws(load("checkGroups:\n  web:\n    path: [web]\n    match: x\n"), /`checkGroups\.web` must be a mapping with two keys/);
  assert.throws(load("checkGroups:\n  web:\n    paths: []\n    match: x\n"), /`checkGroups\.web\.paths`/);
  assert.throws(load("checkGroups:\n  web:\n    paths: [web]\n"), /`checkGroups\.web\.match`/);
  assert.throws(load("checkGroups:\n  web:\n    paths: [web]\n    match: '('\n"), /`checkGroups\.web\.match` must be a regular expression/);
  assert.throws(load("inert: docs\n"), /`inert` must be a list/);
});
