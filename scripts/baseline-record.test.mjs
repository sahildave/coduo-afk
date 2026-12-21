import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAuto } from "./auto.mjs";
import { BASELINE_GREEN_MAX_AGE_MS, baselineContext, recordBaseline, sharedGreenBaseline } from "./baseline-record.mjs";
import { freePort } from "./free-port.mjs";
import { cli as land } from "./land.mjs";
import { checkMainAfterMerge, startMainCheck } from "./main-check.mjs";
import { recordGate } from "./measure.mjs";
import { renderBaselinePreflight, runBaselinePreflight } from "./preflight.mjs";
import { holdGateLock, isolateEnv, readConfig, writeConfig } from "./test-helpers.mjs";
import { pruneRoleCwds, worktreeRoot } from "./worktree.mjs";

const REPO = "acme/app";

const FAKE_GITHUB = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const dir = __dirname;
const args = process.argv.slice(2);
const read = (name, fallback) => existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), "utf8")) : fallback;
const answer = (body) => { console.log(JSON.stringify(body)); process.exit(0); };
const refuse = (why) => { console.error(why); process.exit(1); };
appendFileSync(join(dir, "calls.log"), args.join(" ") + "\\n");
if (existsSync(join(dir, "down"))) refuse("gh: Bad Gateway (HTTP 502)");
const path = args.find((arg) => arg.startsWith("repos/"));
const [route] = path.replace("{owner}/{repo}", "${REPO}").replace("repos/${REPO}", "").split("?");
const statuses = read("statuses.json", []);
if (args.includes("POST")) {
  const field = (name) => args.find((arg) => arg.startsWith(name + "=")).slice(name.length + 1);
  const sha = route.split("/").at(-1);
  if (field("description").length > 140) refuse("gh: Validation Failed (HTTP 422)");
  statuses.unshift({ sha, state: field("state"), context: field("context"), description: field("description"), created_at: new Date().toISOString() });
  writeFileSync(join(dir, "statuses.json"), JSON.stringify(statuses));
  answer({});
}
if (args.includes("--jq")) { console.log("${REPO}"); process.exit(0); }
if (route === "") answer({ full_name: "${REPO}", owner: { login: "acme" }, default_branch: "main" });
if (route === "/pulls") answer(read("pulls.json", []));
if (route.startsWith("/commits/")) answer(statuses.filter(({ sha }) => sha === route.split("/")[2]));
if (route.startsWith("/compare/")) {
  const sha = route.split("...")[1];
  const git = (...rest) => execFileSync("git", ["-C", join(dir, "..", "origin.git"), ...rest], { stdio: "pipe" });
  try { git("cat-file", "-e", sha); } catch { refuse("gh: Not Found (HTTP 404)"); }
  try { git("merge-base", "--is-ancestor", sha, "main"); answer({ status: "behind" }); } catch { answer({ status: "ahead" }); }
}
refuse("unscripted: " + args.join(" "));
`;

const makeRepo = (t, { checks } = {}) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-baseline-record-")));
  const repo = join(base, "repo");
  const bin = join(base, "bin");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
  mkdirSync(repo);
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GITHUB, { mode: 0o755 });
  writeFileSync(join(bin, "package.json"), "{}");
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const counter = join(base, "runs");
  const command = `git rev-parse HEAD >> ${counter}`;
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(base, "origin.git")]);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  git("remote", "add", "origin", join(base, "origin.git"));
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(repo, { maxParallel: 1, defaultChecks: ["true"], baselineChecks: checks?.(command) ?? [command] });
  const commit = (message, files = {}) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(repo, path, ".."), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const head = commit("base");
  git("push", "-q", "origin", "main");
  isolateEnv(t, base, {
    PATH: `${bin}:${process.env.PATH}`, AFK_WORKTREE_ROOT: join(base, "lanes"), AFK_GATE_LOCK_DIR: join(base, "lock"),
    AFK_COS_ROOT: join(base, "cos"), AFK_MEASURE_ROOT: join(base, "measure"), AFK_QUIET_HOST_LOAD: "off",
  });
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const json = (name) => join(bin, name);
  const statuses = () => (existsSync(json("statuses.json")) ? JSON.parse(readFileSync(json("statuses.json"), "utf8")) : []);
  const editNewest = (edit) => writeFileSync(json("statuses.json"), JSON.stringify(statuses().map((row, i) => (i ? row : { ...row, ...edit }))));
  const ran = () => (existsSync(counter) ? readFileSync(counter, "utf8").trim().split("\n") : []);
  const commands = readConfig(repo).baselineChecks;
  return { base, bin, repo, git, commit, head, statuses, editNewest, ran, commands, json };
};

const GREEN = [{ ok: true }];
const RED = [{ ok: false, code: 1 }];

const startEpic = async (fx, extra = {}) => {
  const previous = process.env.PORT;
  process.env.PORT = String(await freePort());
  try {
    const code = await runAuto({
      config: readConfig(fx.repo), root: fx.repo, interactive: false, hostLoad: () => 0, baseBranch: fx.git("branch", "--show-current"),
      dag: { epic: { id: "9", title: "E" }, branch: fx.git("branch", "--show-current"), tasks: [{ id: "10", title: "gated", dependsOn: [], humanGated: true, checks: ["true"], allowedPaths: ["**"] }] },
      verify: async () => ({ version: 1, status: "ok", summary: "", criteria: [], findings: [], mustFix: [], problems: [], outstanding: [] }),
      jevKey: "", commentOnEpic: () => ({ status: 0 }), notify: () => {}, ...extra,
    });
    return { code, log: readFileSync(join(fx.repo, ".afk", "agent-auto.log"), "utf8") };
  } finally {
    if (previous === undefined) delete process.env.PORT;
    else process.env.PORT = previous;
  }
};
const baselineRuns = (fx) => {
  const path = join(fx.repo, ".afk", "runs", "gate-events.jsonl");
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line.includes('"kind":"baseline"')).length : 0;
};

test("an epic that starts from a commit with a shared green skips the baseline and says when and where it passed", async (t) => {
  const fx = makeRepo(t);
  assert.equal(recordBaseline({ root: fx.repo, sha: fx.head, commands: fx.commands, results: GREEN }), "success");
  const { log } = await startEpic(fx);
  assert.equal(baselineRuns(fx), 0, log);
  assert.match(log, new RegExp(`baseline check skipped — these 1 command\\(s\\) passed at ${fx.head.slice(0, 12)} on \\S+ on a ${process.platform}-${process.arch} machine`));
});

for (const [name, edit] of [
  ["another command list", { description: "checks 0000000000000000" }],
  ["another machine type", { context: "afk/baseline/plan9-mips" }],
  ["a record over 7 days old", { created_at: new Date(Date.now() - BASELINE_GREEN_MAX_AGE_MS - 1000).toISOString() }],
]) {
  test(`${name} does not count as a shared green`, (t) => {
    const fx = makeRepo(t);
    const lookup = () => sharedGreenBaseline({ root: fx.repo, sha: fx.head, commands: fx.commands });
    recordBaseline({ root: fx.repo, sha: fx.head, commands: fx.commands, results: GREEN });
    assert.ok(lookup(), "fixture precondition: green before the edit");
    fx.editNewest(edit);
    assert.equal(lookup(), null);
  });
}

test("a newer failure cancels an older green at the same commit", (t) => {
  const fx = makeRepo(t);
  const at = { root: fx.repo, sha: fx.head, commands: fx.commands };
  recordBaseline({ ...at, results: GREEN });
  assert.equal(recordBaseline({ ...at, results: RED }), "failure");
  assert.equal(sharedGreenBaseline(at), null);
});

test("when GitHub does not answer, the epic runs its baseline", async (t) => {
  const fx = makeRepo(t);
  recordBaseline({ root: fx.repo, sha: fx.head, commands: fx.commands, results: GREEN });
  writeFileSync(join(fx.bin, "down"), "");
  const { log } = await startEpic(fx, { preflightProbeOverrides: { ghAuthProbe: null } });
  assert.equal(baselineRuns(fx), 1, log);
  assert.match(log, /could not look up a shared baseline record: .*502/);
});

test("an epic's own baseline on a default-branch commit is recorded, green and red", async (t) => {
  const green = makeRepo(t);
  await startEpic(green);
  assert.deepEqual(green.statuses().map(({ sha, state, context }) => [sha, state, context]), [[green.head, "success", baselineContext()]]);
  const red = makeRepo(t, { checks: () => ["exit 3"] });
  assert.equal((await startEpic(red)).code, 1);
  assert.deepEqual(red.statuses().map(({ state }) => state), ["failure"]);
});

test("an epic's head never gets a status, pushed or not", async (t) => {
  const fx = makeRepo(t);
  fx.git("checkout", "-q", "-b", "epic/9");
  fx.commit("lane work", { "src/a.js": "1\n" });
  const first = await startEpic(fx);
  assert.equal(baselineRuns(fx), 1, "fixture precondition: the baseline ran on the epic's head");
  assert.match(first.log, /could not record the baseline result on [0-9a-f]{12}: .*404/);
  fx.git("push", "-q", "origin", "epic/9");
  const said = [];
  recordBaseline({ root: fx.repo, sha: fx.git("rev-parse", "HEAD"), commands: fx.commands, results: GREEN, say: (line) => said.push(line) });
  assert.match(said.join("\n"), /not recorded on [0-9a-f]{12}: it is not on main at origin/);
  assert.deepEqual(fx.statuses(), []);
});

test("a default-branch commit that heads an open PR never gets a status", (t) => {
  const fx = makeRepo(t);
  writeFileSync(fx.json("pulls.json"), JSON.stringify([{ number: 5, head: { sha: fx.head } }]));
  assert.equal(recordBaseline({ root: fx.repo, sha: fx.head, commands: fx.commands, results: GREEN }), null);
  assert.deepEqual(fx.statuses(), []);
});

test("a run with a skipped command, a timeout or a killed check writes nothing", async (t) => {
  const fx = makeRepo(t);
  const at = { root: fx.repo, sha: fx.head, commands: fx.commands };
  recordBaseline({ ...at, results: GREEN, skipped: [{ command: "cargo test" }] });
  recordBaseline({ ...at, results: [{ ok: false, code: null }] });
  const slow = await runBaselinePreflight({ root: fx.repo, config: { ...readConfig(fx.repo), baselineChecks: ["sleep 20"], baselineTimeoutMs: 100 } });
  assert.equal(slow.results[0].timedOut, true, "fixture precondition: the check timed out");
  assert.deepEqual(fx.statuses(), []);
});

test("a shared skip still refuses on an expired Infisical session", async (t) => {
  const fx = makeRepo(t, { checks: () => ["infisical run -- true"] });
  recordBaseline({ root: fx.repo, sha: fx.head, commands: fx.commands, results: GREEN });
  const { code, log } = await startEpic(fx, {
    preflightProbeOverrides: { infisicalProbe: () => ({ status: 0 }) }, infisicalProbe: () => false,
  });
  assert.match(log, /baseline check skipped/, "fixture precondition: the shared record was used");
  assert.match(log, /baseline gate not run; no builders were spawned/);
  assert.equal(code, 1);
});

test("an epic that waited for the gate lock uses the green the lock's holder recorded", async (t) => {
  const fx = makeRepo(t);
  const holder = holdGateLock(join(process.env.AFK_GATE_LOCK_DIR, "gate.lock"));
  t.after(() => holder.stop());
  await holder.held;
  const starting = startEpic(fx);
  const waiting = join(fx.repo, ".afk", "gate-wait.json");
  while (!existsSync(waiting)) await new Promise((done) => setTimeout(done, 50));
  recordBaseline({ root: fx.repo, sha: fx.head, commands: fx.commands, results: GREEN });
  await new Promise((done) => setTimeout(done, 700));
  holder.kill("SIGTERM");
  const { log } = await starting;
  assert.equal(baselineRuns(fx), 0, log);
  assert.equal(fx.statuses().length, 1, "it did not record a run it did not make");
});

const mergeEpic = async (fx, { gate = {}, late = {} } = {}) => {
  fx.git("checkout", "-q", "-b", "epic/9");
  fx.commit("lane work", { "src/a.js": "1\n" });
  await recordGate({ root: fx.repo, kind: "fix", commands: fx.commands, say: () => {} },
    async () => ({ ok: true, ran: fx.commands.map((command) => ({ command, code: 0 })), ...gate }));
  fx.commit("runner status", { "docs/progress/9.md": "done\n", ...late });
  fx.git("checkout", "-q", "main");
  fx.git("merge", "-q", "--no-ff", "--no-edit", "epic/9");
  const mergeSha = fx.git("rev-parse", "HEAD");
  fx.git("push", "-q", "origin", "main");
  const said = [];
  const started = [];
  checkMainAfterMerge({
    root: fx.repo, repo: REPO, branch: "main", mergeSha, config: readConfig(fx.repo),
    start: (args) => { started.push(args); return { pid: 1, logPath: "x.log" }; }, say: (line) => said.push(line),
  });
  return { mergeSha, said: said.join("\n"), started };
};

test("a merge whose files a full green epic gate already passed is recorded green without running anything", async (t) => {
  const fx = makeRepo(t);
  const { mergeSha, said, started } = await mergeEpic(fx);
  assert.deepEqual(started, [], said);
  assert.deepEqual(fx.statuses().map(({ sha, state }) => [sha, state]), [[mergeSha, "success"]]);
  assert.ok(sharedGreenBaseline({ root: fx.repo, sha: mergeSha, commands: fx.commands }));
});

for (const [name, options] of [
  ["files the gate did not see", { late: { "src/late.js": "2\n" } }],
  ["a gate that skipped a command", { gate: { ran: [], skipped: [{ command: "cargo test" }] } }],
  ["a red gate", { gate: { ok: false, ran: [{ command: "x", code: 1 }] } }],
]) {
  test(`a merge with ${name} starts the check and records nothing itself`, async (t) => {
    const fx = makeRepo(t);
    const { said, started } = await mergeEpic(fx, options);
    assert.equal(started.length, 1, said);
    assert.match(said, /checking main in the background \(pid 1\); log: x\.log/);
    assert.deepEqual(fx.statuses(), []);
  });
}

test("a merge into another branch, or from a checkout of another repo, starts nothing", (t) => {
  const fx = makeRepo(t);
  const start = () => assert.fail("a check was started");
  const common = { root: fx.repo, config: readConfig(fx.repo), start, say: (line) => assert.fail(line) };
  checkMainAfterMerge({ ...common, repo: REPO, branch: "dev" });
  checkMainAfterMerge({ ...common, repo: "acme/other", branch: "main" });
});

test("two queued checks test only the newest commit, once", async (t) => {
  const fx = makeRepo(t);
  const check = (lock) => runBaselinePreflight({ root: fx.repo, config: readConfig(fx.repo), base: "origin/main", ...(lock ? { lock } : {}) });
  let release;
  let turn = new Promise((done) => { release = done; });
  const oneAtATime = (_options, gate) => { turn = turn.then(() => gate({ lockWaitS: 1 })); return turn; };
  const first = check(oneAtATime);
  fx.commit("second merge", { "b.txt": "b\n" });
  fx.git("push", "-q", "origin", "main");
  const second = check(oneAtATime);
  const newest = fx.commit("third merge", { "c.txt": "c\n" });
  fx.git("push", "-q", "origin", "main");
  release();
  await first;
  assert.match(renderBaselinePreflight(await second), /baseline ok — another check of `origin\/main` @ [0-9a-f]{12} finished at \S+ while this one waited/);
  assert.deepEqual(fx.ran(), [newest]);
  await new Promise((done) => setTimeout(done, 1100));
  await check();
  assert.equal(fx.ran().length, 2, "asked for again later, it runs again");
});

test("a red check of origin's branch notifies; a red check of a local base does not", async (t) => {
  const notesFor = async (base, command = "exit 3") => {
    const fx = makeRepo(t, { checks: () => [command] });
    const sent = [];
    await runBaselinePreflight({ root: fx.repo, config: { ...readConfig(fx.repo), baselineTimeoutMs: 2_000 }, base, notifyRed: (note) => sent.push(`${note.subtitle} ${note.message}`) });
    return sent;
  };
  assert.deepEqual(await notesFor("main"), []);
  assert.deepEqual(await notesFor("origin/main", "sleep 20"), [], "a timeout says nothing about the commit");
  const [note, ...more] = await notesFor("origin/main");
  assert.match(note, /^repo: main is red [0-9a-f]{12}: exit 3$/);
  assert.deepEqual(more, []);
});

test("an epic that resumes or ends in the same checkout does not touch a running check's worktree", async (t) => {
  const fx = makeRepo(t);
  let cwd = null;
  const runChecks = async (args) => {
    cwd = args.cwd;
    pruneRoleCwds(fx.repo);
    assert.ok(existsSync(join(cwd, ".gitignore")), "the resuming epic removed it");
    assert.ok(!cwd.startsWith(`${worktreeRoot(fx.repo)}/`), "the ending epic would stop its processes");
    return { ok: true };
  };
  const report = await runBaselinePreflight({ root: fx.repo, config: readConfig(fx.repo), runChecks });
  assert.equal(report.ok, true);
  assert.equal(existsSync(join(cwd, "..")), false, "nothing is left behind");
});

test("a killed check's worktree is removed by the next check", async (t) => {
  const fx = makeRepo(t);
  const dead = join(`${worktreeRoot(fx.repo)}-preflight-baseline`, "999999999");
  fx.git("worktree", "add", "-q", "--detach", dead, "main");
  await runBaselinePreflight({ root: fx.repo, config: readConfig(fx.repo) });
  assert.equal(existsSync(dead), false);
});

test("the background check outlives the caller, runs on origin's main and records it", async (t) => {
  const fx = makeRepo(t);
  const { pid, logPath } = startMainCheck({ root: fx.repo, branch: "main" });
  const deadline = Date.now() + 60_000;
  while (!/baseline (ok|red|:)/.test(readFileSync(logPath, "utf8")) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 100));
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); } catch { break; }
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.match(readFileSync(logPath, "utf8"), /baseline ok — all 1/);
  assert.deepEqual(fx.ran(), [fx.head]);
  assert.deepEqual(fx.statuses().map(({ sha, state }) => [sha, state]), [[fx.head, "success"]]);
});

test("afk land starts the check after it merges, and keeps its exit code when the check cannot start", (t) => {
  const fx = makeRepo(t);
  const head = "c".repeat(40);
  const pr = {
    number: 42, state: "OPEN", isDraft: false, title: "Fix", body: "", baseRefName: "main", headRefName: "fix/x", headRefOid: head,
    isCrossRepository: false, author: { login: "acme" }, reviews: [],
    comments: [{ author: { login: "acme" }, authorAssociation: "OWNER", body: "LGTM", createdAt: "2026-12-20T10:00:00Z" },
      { author: { login: "bot" }, body: `<!-- coduo-land-pr:reviewed ${head} -->`, createdAt: "2026-12-20T09:00:00Z" }],
  };
  const calls = [];
  const gh = (command) => {
    calls.push(command);
    const say = (body) => ({ status: 0, stdout: JSON.stringify(body), stderr: "" });
    if (command.startsWith("gh pr view")) return say(pr);
    if (command.startsWith("gh pr checks")) return say([{ name: "test", state: "SUCCESS" }]);
    if (command.startsWith("gh pr merge")) return say("merged");
    if (command === "gh api 'repos/{owner}/{repo}'") return say({ full_name: REPO, owner: { login: "acme" }, default_branch: "main" });
    return { status: 1, stdout: "", stderr: "HTTP 404" };
  };
  const started = [];
  const landWith = (startCheck) => land(["42", `--repo=${REPO}`], { root: fx.repo, gh, startCheck });
  assert.equal(landWith((args) => { assert.ok(calls.some((call) => call.startsWith("gh pr merge")), "merged first"); started.push(args); return { pid: 1, logPath: "x" }; }), 0);
  assert.deepEqual(started, [{ root: fx.repo, branch: "main" }]);
  assert.equal(landWith(() => { throw new Error("no process table"); }), 0);
});
