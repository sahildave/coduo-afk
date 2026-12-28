import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import { runAuto } from "./auto.mjs";
import { freePort } from "./free-port.mjs";
import { clearTaskRuntime } from "./scheduler.mjs";
import { readConfig, writeConfig } from "./test-helpers.mjs";
import { resumePrompt } from "./worker.mjs";
import { taskWorktree } from "./worktree.mjs";

process.setMaxListeners(60);

const ID = "113";
const SESSION = "5e551044-0000-4000-8000-000000000113";
const JUST_RESET = -29_500;
const DAYS_AWAY = 3 * 24 * 3600_000;

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const FAKE_AGENT = `#!/usr/bin/env node
const fs = require("node:fs");
const { join } = require("node:path");
const scratch = process.env.AFK_FAKE_SCRATCH;
const emit = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
const usage = { input_tokens: 5, output_tokens: 5 };
let prompt = "";
process.stdin.on("data", (chunk) => { prompt += chunk; });
process.stdin.on("end", () => {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--resume");
  const resume = at === -1 ? null : argv[at + 1];
  if (!resume && !prompt.includes("Builder rules:")) return;
  const calls = join(scratch, "builds");
  const n = fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\\n").length : 0;
  const step = JSON.parse(fs.readFileSync(join(scratch, "plan"), "utf8"))[n] ?? { mode: "finish" };
  const checklist = /\`([^\`]*checklist\\.md)\`/.exec(prompt)?.[1];
  fs.appendFileSync(calls, JSON.stringify({
    prompt, resume, foundHalf: fs.existsSync("half.txt"), model: argv[argv.indexOf("--model") + 1],
    checklist: checklist && fs.existsSync(checklist) ? fs.readFileSync(checklist, "utf8") : null,
  }) + "\\n");
  for (const [file, text] of Object.entries(step.write ?? {})) fs.writeFileSync(file, text);
  if (step.checklist) fs.writeFileSync(checklist, step.checklist);
  if (step.mode === "no-session") {
    process.stdout.write("No conversation found with session ID: " + resume + "\\n");
    process.exitCode = 1;
  } else if (step.mode === "codex-limit") {
    emit({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: (Date.now() + step.resetsIn) / 1000 } });
    emit({ type: "turn.failed", error: { message: "rate limit exceeded, too many requests" } });
    process.exitCode = 1;
  } else if (step.mode === "limit") {
    emit({ type: "system", subtype: "init", session_id: "${SESSION}" });
    emit({ type: "assistant", session_id: "${SESSION}", message: { content: [{ type: "text", text: "half done" }], usage } });
    emit({ type: "rate_limit_event", session_id: "${SESSION}", rate_limit_info: { status: "rejected", resetsAt: (Date.now() + step.resetsIn) / 1000 } });
    emit({ type: "result", subtype: "success", is_error: true, api_error_status: 429, session_id: "${SESSION}", result: "You've hit your session limit" });
    process.exitCode = 1;
  } else {
    fs.writeFileSync("rest.txt", "the rest\\n");
    if (checklist && fs.existsSync(checklist)) fs.writeFileSync(checklist, "- [x] all\\n");
    emit({ type: "assistant", session_id: "${SESSION}", message: { content: [{ type: "text", text: "done" }], usage } });
    emit({ type: "result", subtype: "success", session_id: "${SESSION}", total_cost_usd: 0.01, result: "done" });
  }
});
`;

const HALF = { "half.txt": "half done\n" };
const limited = (over = {}) => ({ mode: "limit", resetsIn: JUST_RESET, write: HALF, ...over });

const integrate = async ({ root, task, branch, attempt, onPid }) => {
  const integrationBase = git(root, "rev-parse", "HEAD");
  onPid(null, integrationBase);
  git(root, "merge", "--no-ff", "-q", "-m", `Merge task ${task.id}`, branch);
  return {
    outcome: "passed", integrationBase, head: git(root, "rev-parse", "HEAD"),
    verification: { taskId: task.id, attempt, branch, passed: true, checks: [], checkReruns: [] },
  };
};

const fixture = (t, { plan, backend = "claude", setup = null }) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-limit-resume-")));
  const [repo, bin, scratch] = ["repo", "bin", "scratch"].map((name) => join(base, name));
  for (const dir of [repo, bin, scratch]) mkdirSync(dir);
  for (const cli of ["claude", "codex"]) {
    writeFileSync(join(bin, cli), FAKE_AGENT);
    chmodSync(join(bin, cli), 0o755);
  }
  writeFileSync(join(scratch, "plan"), JSON.stringify(plan));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t.t");
  git(repo, "config", "user.name", "t");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeFileSync(join(repo, "AGENTS.md"), "rules\n");
  writeConfig(repo, {
    maxParallel: 1, defaultChecks: ["true"], baselineChecks: [],
    agent: { runtime: "direct", timeoutMs: 20_000, maxBuilderRetries: 0 },
    ...(setup ? { worktreeSetup: setup } : {}),
  });
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");

  const env = {
    AFK_WORKTREE_ROOT: join(base, "lanes"), AFK_FAKE_SCRATCH: scratch, AFK_BACKEND: backend, TYPESAFE_API_KEY: undefined,
    AFK_SUPERVISOR: "off", PATH: `${bin}:${process.env.PATH}`,
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const apply = (values) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(env);
  t.after(() => { apply(previous); rmSync(base, { recursive: true, force: true }); });

  const statePath = join(repo, ".afk", "state.json");
  const state = () => JSON.parse(readFileSync(statePath, "utf8"));
  return {
    repo, state,
    lane: () => taskWorktree(repo, ID),
    task: () => state().tasks[ID],
    log: () => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"),
    builds: () => (existsSync(join(scratch, "builds")) ? readFileSync(join(scratch, "builds"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
    edit: (change) => {
      const next = state();
      change(next);
      writeFileSync(statePath, JSON.stringify(next));
    },
    run: async (args = {}) => {
      const port = process.env.PORT;
      process.env.PORT = String(await freePort());
      try {
        return await runAuto({
          config: readConfig(repo), root: repo, interactive: false, hostLoad: () => 0, integrate, explicitTaskId: ID,
          dag: { epic: { id: "104", title: "Epic" }, branch: "main", tasks: [{ id: ID, title: "Lane", dependsOn: [], body: "" }] },
          ...args,
        });
      } finally {
        if (port === undefined) delete process.env.PORT;
        else process.env.PORT = port;
      }
    },
  };
};

const resetTask = (state) => {
  state.tasks[ID].lifecycle = "pending";
  clearTaskRuntime(state, ID);
};

test("a session limit keeps the lane's uncommitted work, and the next dispatch resumes the stored session on it", async (t) => {
  const fx = fixture(t, { plan: [limited({ checklist: "- [x] Resolve\n- [ ] Test\n" })] });
  await fx.run();
  const [first, second, ...more] = fx.builds();
  assert.equal(more.length, 0, fx.log());
  assert.equal(first.resume, null);
  assert.equal(second.resume, SESSION);
  assert.equal(second.foundHalf, true, "the lane's uncommitted file was reset away");
  assert.equal(second.model, first.model);
  assert.match(second.prompt, /session limit has reset; continue the task from where you stopped/);
  assert.doesNotMatch(second.prompt, /Builder rules:/);
  assert.equal(second.checklist, "- [x] Resolve\n- [ ] Test\n");
  assert.equal(fx.task().lifecycle, "passed", fx.log());
  assert.equal(git(fx.repo, "show", "main:half.txt"), "half done");
  assert.equal(git(fx.repo, "show", "main:rest.txt"), "the rest");
  assert.deepEqual([fx.task().resumeSessionId, fx.task().resumeLane], [undefined, undefined]);
  assert.equal(fx.task().builderAttempt, 1, "a limit used up a retry");
});

test("a resumed run that hits the limit again resumes again", async (t) => {
  const fx = fixture(t, { plan: [limited(), limited({ write: { "more.txt": "more\n" } })] });
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => build.resume), [null, SESSION, SESSION]);
  assert.equal(git(fx.repo, "show", "main:more.txt"), "more");
});

test("a resumed run that never reaches the API falls back to a reset worktree and a fresh builder", async (t) => {
  const fx = fixture(t, { plan: [limited(), { mode: "no-session" }] });
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => [build.resume, build.foundHalf]), [[null, false], [SESSION, true], [null, false]]);
  assert.match(fx.builds()[2].prompt, /Builder rules:/);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
  assert.throws(() => git(fx.repo, "show", "main:half.txt"));
  assert.match(git(fx.repo, "for-each-ref", "refs/afk/attempts"), /task-113\/attempt-1/, "the reset work was not saved first");
});

test("a Codex lane's rate limit still resets the worktree and starts a fresh builder", async (t) => {
  const fx = fixture(t, { backend: "codex", plan: [limited({ mode: "codex-limit" })] });
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => [build.resume, build.foundHalf]), [[null, false], [null, false]]);
  assert.match(fx.log(), /rate-limited; retrying independently/);
  assert.doesNotMatch(fx.log(), /resuming session/);
});

test("a limit past the wait budget stops the lane once, and a reset resumes it on its kept worktree", async (t) => {
  const fx = fixture(t, { plan: [limited({ resetsIn: DAYS_AWAY })] });
  await fx.run();
  assert.equal(fx.builds().length, 1, "the lane was sent back into the same limit");
  assert.equal(fx.task().lifecycle, "infra_failed", fx.log());
  assert.equal(fx.task().resumeSessionId, SESSION);
  assert.equal(readFileSync(join(fx.lane(), "half.txt"), "utf8"), "half done\n");
  fx.edit(resetTask);
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => [build.resume, build.foundHalf]), [[null, false], [SESSION, true]]);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
});

test("a resumed dispatch keeps the hold of work that failed the secret scan", async (t) => {
  const fx = fixture(t, { plan: [limited({ resetsIn: DAYS_AWAY }), limited({ resetsIn: DAYS_AWAY })] });
  await fx.run();
  fx.edit((state) => {
    state.tasks[ID].builderRuns.at(-1).unpassedSecretScan = "gitleaks detect";
    resetTask(state);
  });
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => build.resume), [null, SESSION], fx.log());
  assert.equal(fx.task().builderRuns.at(-1).unpassedSecretScan, "gitleaks detect", fx.log());
});

test("a relaunch waits for a far reset to pass, then resumes the lane without an afk reset", async (t) => {
  const fx = fixture(t, { plan: [limited({ resetsIn: DAYS_AWAY })] });
  await fx.run();
  await fx.run({ explicitTaskId: null });
  assert.equal(fx.builds().length, 1, "a relaunch before the reset sent the lane back into the limit");
  fx.edit((state) => { state.tasks[ID].retryAt = Date.now() - 1; });
  await fx.run({ explicitTaskId: null });
  assert.deepEqual(fx.builds().map((build) => [build.resume, build.foundHalf]), [[null, false], [SESSION, true]]);
});

test("a hand commit made before a far reset is built on by the next relaunch, which then ends", async (t) => {
  const fx = fixture(t, { plan: [limited({ resetsIn: DAYS_AWAY })] });
  await fx.run();
  git(fx.lane(), "add", "-A");
  git(fx.lane(), "commit", "-qm", "hand");
  let timer;
  const waitedForReset = new Promise((done) => { timer = setTimeout(done, 20_000, "still waiting"); });
  const relaunch = fx.run({ explicitTaskId: null }).then(() => "ended");
  assert.equal(await Promise.race([relaunch, waitedForReset]), "ended", fx.log());
  clearTimeout(timer);
  assert.equal(fx.builds().length, 2, fx.log());
  assert.equal(fx.builds()[1].foundHalf, true);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
  assert.equal(git(fx.repo, "show", "main:half.txt"), "half done");
});

const interruptResumedLane = async (fx) => {
  await fx.run();
  writeFileSync(join(fx.lane(), "AGENTS.md"), "edited while running\n");
  fx.edit((state) => {
    state.tasks[ID].lifecycle = "running";
    state.tasks[ID].retryAt = null;
    state.activeWorkers = { [ID]: { taskId: ID, pid: null } };
  });
};

test("a restart resumes a running lane that has a stored session, writes its patch, and still reverts a protected edit", async (t) => {
  const fx = fixture(t, { plan: [limited({ resetsIn: DAYS_AWAY })] });
  await interruptResumedLane(fx);
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => [build.resume, build.foundHalf]), [[null, false], [SESSION, true]]);
  assert.match(readFileSync(join(fx.repo, ".afk", "recovery", `${ID}.patch`), "utf8"), /edited while running/);
  assert.equal(git(fx.repo, "show", "main:AGENTS.md"), "rules");
  assert.deepEqual(fx.task().taskVerification.revertedProtected, ["AGENTS.md"]);
});

test("a protected edit reverted before the limit is still reported after the resume", async (t) => {
  const fx = fixture(t, { plan: [limited({ write: { ...HALF, "AGENTS.md": "loosened\n" } })] });
  await fx.run();
  assert.match(fx.builds()[1].prompt, /reverted your edits to these protected files.*AGENTS\.md/);
  assert.deepEqual(fx.task().taskVerification.revertedProtected, ["AGENTS.md"]);
  assert.match(git(fx.repo, "show", `main:.afk-runs/${ID}/ACTION-REQUIRED.md`), /AGENTS\.md/);
});

test("a protected file that worktree setup changed is not blamed on the resumed builder", async (t) => {
  const fx = fixture(t, { plan: [limited()], setup: { run: ["echo hooked > AGENTS.md"] } });
  await fx.run();
  assert.equal(fx.builds()[1].resume, SESSION);
  assert.deepEqual(fx.task().taskVerification.revertedProtected, []);
});

test("a stored session whose worktree is gone starts a fresh builder", async (t) => {
  const fx = fixture(t, { plan: [limited({ resetsIn: DAYS_AWAY })] });
  await fx.run();
  git(fx.repo, "worktree", "remove", "--force", fx.lane());
  fx.edit(resetTask);
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => build.resume), [null, null]);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
});

test("worktree setup that fails on the kept worktree starts a fresh builder instead of ending the run", async (t) => {
  const fx = fixture(t, { plan: [limited()], setup: { run: ["test ! -e half.txt"] } });
  await fx.run();
  assert.deepEqual(fx.builds().map((build) => [build.resume, build.foundHalf]), [[null, false], [null, false]]);
  assert.equal(fx.task().lifecycle, "passed", fx.log());
});

test("the resume prompt points at commits that are on the branch", () => {
  assert.match(resumePrompt({ checklistPath: "/c", commits: 2, baseSha: "abc" }), /already holds 2 commits.*git log -p abc\.\.HEAD/);
  assert.doesNotMatch(resumePrompt({ checklistPath: "/c", baseSha: "abc" }), /commit/);
});

test("a far limit on a lane with no stored session is dispatched again by the next relaunch, as before", async (t) => {
  const fx = fixture(t, { backend: "codex", plan: [limited({ mode: "codex-limit", resetsIn: DAYS_AWAY })] });
  await fx.run();
  await fx.run({ explicitTaskId: null });
  assert.equal(fx.builds().length, 2, fx.log());
  assert.equal(fx.task().lifecycle, "passed", fx.log());
});
