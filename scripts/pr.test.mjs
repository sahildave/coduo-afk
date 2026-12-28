import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GH_NO_PULLS_ROUTE, ghIssueRoutes, isPrCreate, isPrEdit, restPull, writeConfig } from "./test-helpers.mjs";
import {
  ensureDraftPr,
  findEpicPr,
  prMarker,
  renderPrBody,
  renderPrOutcome,
  renderPrTitle,
} from "./pr.mjs";
import { parseVerifierOutput } from "./verifier.mjs";
import { prMode, PR_OFF, PR_ONCE, PR_EACH } from "./pr.mjs";
import { run } from "./lib.mjs";
import { epicWorktree } from "./worktree.mjs";
import { freePort } from "./free-port.mjs";

const SPAWNED_CHILD_PORT = String(await freePort());

test("prMode defaults to once when absent", () => {
  assert.equal(prMode({}), "once");
  assert.equal(prMode(null), "once");
  assert.equal(prMode(undefined), "once");
});

test("prMode accepts off, once, each", () => {
  assert.equal(prMode({ pr: "off" }), "off");
  assert.equal(prMode({ pr: "once" }), "once");
  assert.equal(prMode({ pr: "each" }), "each");
});

test("prMode rejects unknown values with a named error", () => {
  assert.throws(() => prMode({ pr: "always" }), /`pr: always` .* is not a valid mode/);
  assert.throws(() => prMode({ pr: true }), /is not a valid mode/);
});

const EPIC = { id: "255", title: "Keymap" };
const DAG = {
  epic: EPIC,
  branch: "feat/255-keymap",
  tasks: [
    { id: "256", title: "Parser", dependsOn: [], humanGated: true },
    { id: "257", title: "Renderer", dependsOn: ["256"] },
  ],
};
const STATE = {
  tasks: { 256: { lifecycle: "passed" }, 257: { lifecycle: "running" } },
};
const AT = "2026-08-18T09:00:00.000Z";

const body = (overrides = {}) =>
  renderPrBody({
    epic: EPIC,
    branch: "feat/255-keymap",
    baseBranch: "main",
    dag: DAG,
    state: STATE,
    renderedAt: AT,
    ...overrides,
  });

test("the body renders the DAG's shape and state.json's lifecycles", () => {
  const text = body();
  assert.match(text, /\| 256 \| Parser 🔒 \| passed \| - \|/);
  assert.match(text, /\| 257 \| Renderer \| running \| 256 \|/);
  assert.match(text, /\*\*2 tasks\*\* — 1 passed, 1 running\./);
  assert.match(text, /Epic #255 — Keymap/);
  assert.match(text, /Branch `feat\/255-keymap` into `main`/);
});

test("a task state.json has never heard of renders pending, not blank", () => {
  const text = body({ state: {} });
  assert.match(text, /\| 256 \| Parser 🔒 \| pending \| - \|/);
  assert.match(text, /\*\*2 tasks\*\* — 2 pending\./);
});

test("the body carries the marker and says it is a view, not the source", () => {
  const text = body();
  assert.ok(text.startsWith(prMarker("255")), "self-identifies as runner-owned");
  assert.match(text, /never reads it back/);
  assert.match(text, /Edits here will be lost/);
  assert.match(text, new RegExp(AT.replace(/[.]/g, "\\.")));
});

test("the renderer is deterministic — same inputs, byte-identical body", () => {
  assert.equal(body(), body(), "no clock, no ordering, no randomness leaks in");
});

test("epic-wide custom instructions surface when set, and cost nothing when not", () => {
  assert.match(
    body({ state: { ...STATE, customInstructions: "Be conservative." } }),
    /### Epic-wide instructions\n\n> Be conservative\./,
  );
  assert.doesNotMatch(body(), /Epic-wide instructions/);
});

test("an empty epic renders a body rather than a crash", () => {
  const text = renderPrBody({ epic: {}, dag: { tasks: [] }, renderedAt: AT });
  assert.match(text, /No tasks in this epic's `afk:` block\./);
  assert.equal(renderPrTitle({ epic: {}, branch: "feat/x" }), "Epic — feat/x");
});

const fakeExec = (answers = []) => {
  const calls = [];
  const exec = (command) => {
    calls.push(command);
    for (const [pattern, result] of answers) {
      if (pattern.test(command)) {
        return typeof result === "function" ? result(command) : result;
      }
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  exec.calls = calls;
  exec.saw = (pattern) => calls.some((command) => pattern.test(command));
  return exec;
};

const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
const fail = (stderr) => ({ status: 1, stdout: "", stderr });

const LIST_PRS = /gh api 'repos\/owner\/afk\/pulls\?/;
const CREATE_PR = /gh api -X POST 'repos\/owner\/afk\/pulls' /;
const editsPr = (number) => new RegExp(`gh api -X PATCH 'repos/owner/afk/pulls/${number}' `);
const bodyFileOf = (command) => readFileSync(/-F 'body=@([^']+)'/.exec(command)[1], "utf8");
const NO_PR = [LIST_PRS, ok("[]")];
const AHEAD = [/git rev-list --count/, ok("3\n")];
const HAS_REMOTE_BRANCH = [/git rev-parse --verify/, ok("abc\n")];

const ensure = (answers, overrides = {}) => {
  const exec = fakeExec(answers);
  const outcome = ensureDraftPr({
    root: "/tmp/nowhere",
    repo: "owner/afk",
    branch: "feat/255-keymap",
    baseBranch: "main",
    epic: EPIC,
    dag: DAG,
    state: STATE,
    renderedAt: AT,
    exec,
    ...overrides,
  });
  return { outcome, exec };
};

test("with no PR and commits on the branch, it opens a draft PR", () => {
  const { outcome, exec } = ensure([
    NO_PR,
    AHEAD,
    HAS_REMOTE_BRANCH,
    [CREATE_PR, ok(JSON.stringify(restPull({ number: 42 })))],
  ]);
  assert.equal(outcome.action, "created");
  assert.equal(outcome.number, 42);
  assert.deepEqual(outcome.warnings, []);
  assert.ok(exec.saw(/pulls' -F draft=true /), "draft, never a ready PR");
  assert.ok(exec.saw(/-f 'base=main' -f 'head=feat\/255-keymap' -f 'title=/));
  assert.ok(exec.saw(/git push -u origin 'feat\/255-keymap'/), "pushed anyway");
});

test("the body handed to gh is the rendered view, passed as a file", () => {
  let written = null;
  ensure([
    NO_PR,
    AHEAD,
    HAS_REMOTE_BRANCH,
    [
      CREATE_PR,
      (command) => {
        written = bodyFileOf(command);
        return ok(JSON.stringify(restPull({ number: 42 })));
      },
    ],
  ]);
  assert.equal(written, body(), "byte-identical to the pure renderer's output");
});

test("an existing open PR is re-rendered, never duplicated", () => {
  const { outcome, exec } = ensure([
    [LIST_PRS, ok(JSON.stringify([restPull({ number: 42 })]))],
  ]);
  assert.equal(outcome.action, "updated");
  assert.equal(outcome.number, 42);
  assert.ok(exec.saw(editsPr(42)), "restart updates the same PR");
  assert.ok(!exec.saw(CREATE_PR), "and opens no second one");
  assert.ok(!exec.saw(/git push/), "and pushes nothing");
});

test("'does it exist' is asked of GitHub, so no PR number is ever persisted", () => {
  const first = ensure([
    [LIST_PRS, ok(JSON.stringify([restPull({ number: 42 })]))],
  ]);
  const second = ensure(
    [[LIST_PRS, ok(JSON.stringify([restPull({ number: 42 })]))]],
    { state: {} },
  );
  assert.equal(first.outcome.number, 42);
  assert.equal(second.outcome.number, 42);
  assert.ok(second.exec.saw(editsPr(42)));
});

test("never hands a PR body back — the flow is one-directional", () => {
  const exec = fakeExec([NO_PR]);
  findEpicPr({ repo: "owner/afk", branch: "feat/255-keymap", exec });
  assert.equal(exec.calls.length, 1);
  const withBody = fakeExec([[LIST_PRS, ok(JSON.stringify([{ ...restPull({ number: 42 }), body: "typed by a human" }]))]]);
  assert.deepEqual(findEpicPr({ repo: "owner/afk", branch: "feat/255-keymap", exec: withBody }), { number: 42, state: "OPEN", isDraft: true, headRefOid: "" });
});

test("a freshly branched epic with no commits is a note, not a warning", () => {
  const { outcome, exec } = ensure([NO_PR, [/git rev-list --count/, ok("0\n")]]);
  assert.equal(outcome.action, "skipped");
  assert.deepEqual(outcome.warnings, []);
  assert.match(outcome.notes[0], /no commits on `feat\/255-keymap` yet/);
  assert.match(outcome.notes[0], /at the latest when the epic closes/);
  assert.doesNotMatch(outcome.notes[0], /next `afk epic` run/);
  assert.ok(!exec.saw(CREATE_PR));
  assert.ok(!exec.saw(/git push/), "nothing is pushed for a PR that cannot exist");
});

test("a branch missing from the remote is pushed before the PR is opened", () => {
  const { outcome, exec } = ensure([
    NO_PR,
    AHEAD,
    [/git rev-parse --verify/, fail("")],
    [CREATE_PR, ok(JSON.stringify(restPull({ number: 7 })))],
  ]);
  assert.equal(outcome.action, "created");
  assert.ok(exec.saw(/git push -u origin 'feat\/255-keymap'/));
  assert.match(outcome.notes[0], /pushed `feat\/255-keymap` to origin/);
});

test("a refusing pre-push hook stops the epic push unless the caller names the commit that passed; only that commit is sent", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-pr-hook-"));
  try {
    const origin = join(dir, "origin.git");
    const root = join(dir, "work");
    const git = (...args) => {
      const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
      return result.stdout.trim();
    };
    mkdirSync(root);
    spawnSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
    git("init", "-q", "-b", "main");
    git("config", "user.email", "runner@example.test");
    git("config", "user.name", "Runner Test");
    git("remote", "add", "origin", origin);
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("checkout", "-q", "-b", DAG.branch);
    git("commit", "-q", "--allow-empty", "-m", "ticket");
    const hooks = join(dir, "hooks");
    mkdirSync(hooks);
    writeFileSync(join(hooks, "pre-push"), "#!/bin/sh\necho 'this hook needs a Mac' >&2\nexit 1\n", { mode: 0o755 });
    git("config", "core.hooksPath", hooks);
    assert.match(spawnSync("git", ["push", "origin", DAG.branch], { cwd: root, encoding: "utf8" }).stderr, /needs a Mac/);

    const gh = fakeExec([NO_PR, [CREATE_PR, ok(JSON.stringify(restPull({ number: 7 })))]]);
    const exec = (command, options) => (command.startsWith("gh ") ? gh(command) : run(command, options));
    const refused = ensure([], { root, exec }).outcome;
    assert.equal(refused.failure?.step, "push");
    assert.match(refused.failure.message, /needs a Mac/);
    assert.equal(git("ls-remote", "origin"), "");

    const onOrigin = () => git("ls-remote", "origin", `refs/heads/${DAG.branch}`).split("\t")[0];
    const passedCommit = git("rev-parse", "HEAD");
    git("commit", "-q", "--allow-empty", "-m", "next ticket, not checked yet");
    const { outcome } = ensure([], { root, exec, passedCommit });
    assert.deepEqual(outcome.warnings, []);
    assert.equal(outcome.action, "created");
    assert.equal(onOrigin(), passedCommit);
    assert.equal(git("rev-parse", "--abbrev-ref", `${DAG.branch}@{upstream}`), `origin/${DAG.branch}`);

    const newerCommit = git("rev-parse", "HEAD");
    assert.equal(ensure([], { root, exec, passedCommit: newerCommit }).outcome.failure, undefined);
    assert.equal(onOrigin(), newerCommit);
    git("config", "--unset", `branch.${DAG.branch}.merge`);
    git("config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
    git("update-ref", "-d", `refs/remotes/origin/${DAG.branch}`);
    assert.deepEqual(ensure([], { root, exec, passedCommit: newerCommit }).outcome.warnings, []);
    assert.equal(git("config", `branch.${DAG.branch}.merge`), `refs/heads/${DAG.branch}`);
    git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    git("fetch", "-q", "origin");
    const late = ensure([], { root, exec, passedCommit }).outcome;
    assert.equal(late.failure, undefined);
    assert.deepEqual(late.warnings, []);
    assert.match(late.notes[0], /already contains/);
    assert.equal(onOrigin(), newerCommit);

    git("reset", "-q", "--hard", "HEAD~2");
    git("commit", "-q", "--allow-empty", "-m", "diverged");
    const diverged = ensure([], { root, exec, passedCommit: git("rev-parse", "HEAD") }).outcome;
    assert.equal(diverged.failure?.step, "push");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unauthenticated gh warns and names the fix; the run is not failed", () => {
  const { outcome } = ensure([
    [LIST_PRS, fail("gh: To get started with GitHub CLI, please run: gh auth login")],
  ]);
  assert.equal(outcome.action, "failed");
  assert.match(outcome.warnings[0], /gh auth login/);
  assert.match(outcome.warnings[0], /The run continues/);
});

test("a repo with no origin remote warns with the git command that fixes it", () => {
  const { outcome, exec } = ensure([
    NO_PR,
    AHEAD,
    [/git remote get-url origin/, fail("error: No such remote 'origin'")],
  ]);
  assert.equal(outcome.action, "skipped");
  assert.match(outcome.warnings[0], /git remote add origin/);
  assert.ok(!exec.saw(CREATE_PR));
});

test("a failing PR create warns; the caller still runs the epic", () => {
  const { outcome } = ensure([
    NO_PR,
    AHEAD,
    HAS_REMOTE_BRANCH,
    [CREATE_PR, fail("HTTP 503")],
  ]);
  assert.equal(outcome.action, "failed");
  assert.match(outcome.warnings[0], /HTTP 503/);
});

test("an exec that throws — gh absent from PATH — is contained, not propagated", () => {
  const outcome = ensureDraftPr({
    root: "/tmp/nowhere",
    repo: "owner/afk",
    branch: "feat/255-keymap",
    dag: DAG,
    exec: () => {
      throw new Error("spawnSync gh ENOENT");
    },
  });
  assert.equal(outcome.action, "failed");
  assert.match(outcome.warnings[0], /ENOENT/);
  assert.match(outcome.warnings[0], /nothing reads the PR body/);
});

test("a closed or merged PR is reported, not silently reopened", () => {
  const { outcome, exec } = ensure([
    [LIST_PRS, ok(JSON.stringify([restPull({ number: 9, state: "MERGED", isDraft: false })]))],
  ]);
  assert.equal(outcome.action, "skipped");
  assert.match(outcome.warnings[0], /PR #9 .* is merged; not reopening/);
  assert.ok(!exec.saw(CREATE_PR));
  assert.ok(!exec.saw(/-X PATCH/));
});

test("renderPrOutcome prints something for every outcome that has news", () => {
  assert.match(renderPrOutcome({ action: "created", number: 42, notes: [], warnings: [] }), /opened draft PR #42/);
  assert.match(renderPrOutcome({ action: "updated", number: 42, notes: [], warnings: [] }), /refreshed draft PR #42/);
  assert.equal(renderPrOutcome({ action: "skipped", number: null, notes: [], warnings: [] }), "");
});

const EPIC_BODY = [
  "```yaml",
  "afk:",
  "  version: 1",
  "  branch: feat/255-keymap",
  "  max_parallel: 1",
  "  tasks:",
  "    256:",
  "      depends_on: []",
  "      gate: before",
  "```",
].join("\n");

const EPIC_ISSUE = {
  number: 255,
  title: "Keymap",
  body: EPIC_BODY,
  children: [{ number: 256, title: "Parser", body: "spec\n\n## Acceptance criteria\n\n- The parser reads the block\n" }],
};

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-pr-"));
  const repo = join(dir, "work");
  const remote = join(dir, "remote.git");
  const bin = join(dir, "bin");
  const log = join(dir, "gh.log");
  spawnSync("git", ["init", "--bare", "-b", "main", remote]);
  spawnSync("mkdir", ["-p", bin, repo]);
  writeFileSync(
    join(bin, "gh"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> ${JSON.stringify(log)}`,
      'case "$1 $2" in',
      ...ghIssueRoutes(dir, EPIC_ISSUE),
      GH_NO_PULLS_ROUTE,
      `  "api -X") echo '{"number":42}' ;;`,
      "esac",
      "exit 0",
    ].join("\n"),
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh\ncat > /dev/null\ncat ${JSON.stringify(join(dir, "clean-review.jsonl"))}\nexit 0\n`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(dir, "clean-review.jsonl"),
    `${JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "text", text: '```json\n{"findings": []}\n```' }] },
    })}\n`,
  );

  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  assert.equal(git("init", "-b", "main").status, 0);
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(
    repo,
    ({ maxParallel: 1, defaultChecks: ["true"] }),
  );
  git("add", ".");
  git("commit", "-m", "base");
  git("remote", "add", "origin", remote);
  return { dir, repo, bin, log, git };
};

const afk = (fx, args, env = {}) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./epic.mjs", import.meta.url)), ...args],
    {
      cwd: fx.repo,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        PATH: `${fx.bin}:${process.env.PATH}`,
        PORT: SPAWNED_CHILD_PORT,
        AFK_GATE_LOCK_DIR: join(fx.dir, "gate-lock"),
        AFK_QUIET_HOST_LOAD: "off",
        ...env,
      },
    },
  );

const ghCalls = (fx) =>
  existsSync(fx.log) ? readFileSync(fx.log, "utf8").trim().split("\n").filter(Boolean) : [];

test("`afk validate` opens no PR, and creates nothing at all", () => {
  const fx = fixture();
  const before = fx.git("branch", "--list").stdout;
  const result = afk(fx, ["validate", "255", "--repo=owner/afk"]);

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /VALIDATE: ok\. Nothing was created\./);

  const calls = ghCalls(fx);
  assert.ok(calls.length > 0, "validate did call gh — this fake is really in use");
  for (const call of calls) {
    assert.ok(
      /^api repos\/owner\/afk\/(issues\/255(\/sub_issues\?per_page=100&page=1)?|releases\?per_page=100&page=1)$/.test(call),
      `validate made a non-read-only gh call: ${call}`,
    );
  }
  assert.ok(!calls.some((call) => /\/pulls/.test(call)), "no pull-request call at all");

  assert.equal(fx.git("branch", "--list").stdout, before, "no branch was created");
  assert.equal(existsSync(join(fx.repo, ".afk")), false, "no .afk/ was created");
  assert.equal(
    fx.git("status", "--porcelain").stdout.trim(),
    "",
    "no file was written into the repository",
  );
  rmSync(fx.dir, { recursive: true, force: true });
});

test("`afk epic` opens the draft PR once the branch has a commit, then runs", () => {
  const fx = fixture();
  writeConfig(fx.repo, { maxParallel: 1, defaultChecks: ["true"], pr: "each" });
  fx.git("add", ".");
  fx.git("commit", "-m", "pr-each config");
  fx.git("checkout", "-b", "feat/255-keymap");
  writeFileSync(join(fx.repo, "note.txt"), "work\n");
  fx.git("add", ".");
  fx.git("commit", "-m", "first lane");
  fx.git("checkout", "main");

  const result = afk(fx, ["epic", "255", "--repo=owner/afk", "--runtime=direct"]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /EPIC: opened draft PR #42\./);

  const created = ghCalls(fx).find(isPrCreate);
  assert.ok(created, "the hook reached GitHub");
  assert.match(created, /draft=true/);
  assert.match(created, /base=main -f head=feat\/255-keymap/);

  assert.ok(
    result.stdout.indexOf("opened draft PR") < result.stdout.indexOf("AUTO:"),
    "the hook runs at branch creation, ahead of the handover to runAuto",
  );
  assert.match(result.stdout, /AUTO: continuous scheduler started/);
  assert.doesNotMatch(result.stderr, /unsettled top-level await/);
  rmSync(fx.dir, { recursive: true, force: true });
});

test("default config (pr: once) skips the start push, the run still starts", () => {
  const fx = fixture();
  fx.git("checkout", "-b", "feat/255-keymap");
  writeFileSync(join(fx.repo, "note.txt"), "work\n");
  fx.git("add", ".");
  fx.git("commit", "-m", "first lane");
  fx.git("checkout", "main");

  const result = afk(fx, ["epic", "255", "--repo=owner/afk", "--runtime=direct"]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.doesNotMatch(result.stdout, /opened draft PR/);
  assert.ok(!ghCalls(fx).some(isPrCreate), "no PR created at start");
  assert.ok(!ghCalls(fx).some(isPrEdit), "no PR edited at start");
  assert.match(result.stdout, /AUTO: continuous scheduler started/);
  rmSync(fx.dir, { recursive: true, force: true });
});

test("an invalid pr: value refuses the run at epic time", () => {
  const fx = fixture();
  writeConfig(fx.repo, { maxParallel: 1, defaultChecks: ["true"], pr: "always" });
  fx.git("add", ".");
  fx.git("commit", "-m", "bad pr config");

  const result = afk(fx, ["epic", "255", "--repo=owner/afk", "--runtime=direct"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /`pr: always` .* is not a valid mode/);
  rmSync(fx.dir, { recursive: true, force: true });
});

test("`afk epic --task=` releases that one gate, having re-validated the epic", () => {
  const fx = fixture();
  const result = afk(fx, ["epic", "255", "--repo=owner/afk", "--runtime=direct", "--task=256"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.match(result.stdout, /Graph \(1 tasks\)/, output);
  assert.match(output, /explicit task 256/, output);
  rmSync(fx.dir, { recursive: true, force: true });
});

test("`afk epic --task=` naming a task the epic does not have creates nothing", () => {
  const fx = fixture();
  const before = fx.git("branch", "--list").stdout;
  const result = afk(fx, ["epic", "255", "--repo=owner/afk", "--task=999"]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /--task=999 is not a task in epic #255 \(256\)/);
  assert.equal(fx.git("branch", "--list").stdout, before, "no branch");
  assert.equal(existsSync(join(fx.repo, ".afk")), false, "no .afk/");
  assert.ok(!ghCalls(fx).some((call) => /\/pulls/.test(call)), "no pull-request call");
  rmSync(fx.dir, { recursive: true, force: true });
});

const pushedFromElsewhere = (fx) => {
  fx.git("branch", "feat/255-keymap");
  assert.equal(fx.git("push", "-q", "origin", "feat/255-keymap").status, 0);
  fx.git("branch", "-D", "feat/255-keymap");
};

const assertNothingCreated = (fx) => {
  assert.equal(fx.git("branch", "--list").stdout, "* main\n", "no branch");
  assert.equal(existsSync(join(fx.repo, ".afk")), false, "no .afk/, so no plan review was paid for");
  assert.ok(!ghCalls(fx).some((call) => /\/pulls/.test(call)), "no pull-request call");
};

const EPIC_RUN = ["epic", "255", "--repo=owner/afk", "--runtime=direct"];
const FETCH_EPIC_BRANCH = "git fetch origin 'feat/255-keymap:feat/255-keymap'";
const epicWorktreeUnder = (epicRoot, repo, epicId) => {
  const previous = process.env.AFK_EPIC_ROOT;
  process.env.AFK_EPIC_ROOT = epicRoot;
  try {
    return epicWorktree(repo, epicId);
  } finally {
    if (previous === undefined) delete process.env.AFK_EPIC_ROOT;
    else process.env.AFK_EPIC_ROOT = previous;
  }
};
const saveRunState = (root, epicId) => {
  mkdirSync(join(root, ".afk"), { recursive: true });
  writeFileSync(join(root, ".afk", "state.json"), JSON.stringify({ epic: { id: epicId, title: "Keymap" }, tasks: {} }));
};
const runPrintedFetch = (fx, stderr) => {
  const printed = stderr.match(/`(git fetch origin [^`]+)`/)?.[1];
  assert.equal(printed, FETCH_EPIC_BRANCH, stderr);
  const fetched = spawnSync("sh", ["-c", printed], { cwd: fx.repo, encoding: "utf8" });
  assert.equal(fetched.status, 0, fetched.stderr);
};

test("`afk epic` with no saved state gives each case its own way out, and the printed fetch lets the rerun start", () => {
  const fx = fixture();
  const clone = join(fx.dir, "clone");
  fx.git("push", "-q", "origin", "main");
  const inClone = (...args) => assert.equal(spawnSync("git", args, { cwd: clone }).status, 0, args.join(" "));
  assert.equal(spawnSync("git", ["clone", "-q", join(fx.dir, "remote.git"), clone]).status, 0);
  inClone("checkout", "-q", "-b", "feat/255-keymap");
  inClone("-c", "user.name=Other", "-c", "user.email=other@example.test", "commit", "-q", "--allow-empty", "-m", "prep");
  inClone("push", "-q", "origin", "feat/255-keymap");

  const refused = afk(fx, EPIC_RUN);
  assert.equal(refused.status, 1, `${refused.stdout}\n${refused.stderr}`);
  assert.match(refused.stderr, /`feat\/255-keymap` is on origin but not in this clone, and neither this checkout nor the epic's own worktree has saved run state for epic #255/);
  assert.match(refused.stderr, /No run ever started: run `git fetch origin [^`]+`, then rerun\./);
  assert.match(refused.stderr, /The run is in another clone or on another machine: continue it there\. Fetching the branch here would rebuild its finished tickets\./);
  assert.match(refused.stderr, /The run's state is lost: .*`git push origin --delete 'feat\/255-keymap'`.*closes its pull request and discards its commits/);
  assertNothingCreated(fx);

  runPrintedFetch(fx, refused.stderr);
  const rerun = afk(fx, EPIC_RUN);
  assert.match(rerun.stdout, /AUTO: continuous scheduler started/, `${rerun.stdout}\n${rerun.stderr}`);
  assert.equal(fx.git("log", "-1", "--format=%s", "feat/255-keymap").stdout.trim(), "prep", "the pushed commit is kept");
  rmSync(fx.dir, { recursive: true, force: true });
});

test("`afk epic --accept` with the run's state here says only to fetch the branch, and the rerun gets past the check", () => {
  const fx = fixture();
  pushedFromElsewhere(fx);
  saveRunState(fx.repo, "255");
  const accept = [...EPIC_RUN, "--accept=256"];
  const refused = afk(fx, accept);
  assert.equal(refused.status, 1, `${refused.stdout}\n${refused.stderr}`);
  assert.match(refused.stderr, /not in this clone\. Its saved run state is here, so get the branch first: run `git fetch origin [^`]+`, then rerun\./);
  assert.doesNotMatch(refused.stderr, /--delete|rebuild/);

  runPrintedFetch(fx, refused.stderr);
  const rerun = afk(fx, accept);
  assert.doesNotMatch(rerun.stderr, /is on origin but not/);
  assert.match(`${rerun.stdout}${rerun.stderr}`, /AUTO: /);
  rmSync(fx.dir, { recursive: true, force: true });
});

test("`afk epic` finds the state of a run in the epic's own worktree, and ignores another epic's", () => {
  const fx = fixture();
  pushedFromElsewhere(fx);
  const env = { AFK_EPIC_ROOT: join(fx.dir, "epics") };
  saveRunState(fx.repo, "999");
  assert.match(afk(fx, EPIC_RUN, env).stderr, /neither this checkout nor .* has saved run state for epic #255/);

  const worktree = epicWorktreeUnder(env.AFK_EPIC_ROOT, fx.repo, "255");
  assert.equal(fx.git("worktree", "add", "-q", "--detach", worktree).status, 0);
  saveRunState(worktree, "255");
  const refused = afk(fx, EPIC_RUN, env);
  assert.match(refused.stderr, /Its saved run state is here, .*, then rerun with `--worktree`\./);
  assert.doesNotMatch(refused.stderr, /--delete/);

  runPrintedFetch(fx, refused.stderr);
  const checkout = refused.stderr.match(/`(git -C [^`]+)`/)?.[1];
  assert.equal(spawnSync("sh", ["-c", checkout], { cwd: fx.repo }).status, 0, checkout);
  const rerun = afk(fx, [...EPIC_RUN, "--worktree"], env);
  assert.match(rerun.stdout, /reusing the epic worktree/, rerun.stderr);
  rmSync(fx.dir, { recursive: true, force: true });
});

test("`afk epic` with `pr: off` never asks origin about the branch", () => {
  const fx = fixture();
  writeConfig(fx.repo, { maxParallel: 1, defaultChecks: ["true"], pr: "off" });
  fx.git("commit", "-qam", "pr off");
  fx.git("remote", "set-url", "origin", join(fx.dir, "gone.git"));
  const result = afk(fx, EPIC_RUN);
  assert.match(result.stdout, /AUTO: continuous scheduler started/, `${result.stdout}\n${result.stderr}`);
  rmSync(fx.dir, { recursive: true, force: true });
});

test("`afk epic` refuses when origin cannot say whether the branch is there", () => {
  const fx = fixture();
  fx.git("remote", "set-url", "origin", join(fx.dir, "gone.git"));
  const result = afk(fx, ["epic", "255", "--repo=owner/afk", "--runtime=direct"]);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /cannot tell whether `feat\/255-keymap` is already on origin: .*gone\.git/);
  assertNothingCreated(fx);
  rmSync(fx.dir, { recursive: true, force: true });
});

test("`afk epic` still starts in a repo with no origin", () => {
  const fx = fixture();
  fx.git("remote", "remove", "origin");
  const result = afk(fx, ["epic", "255", "--repo=owner/afk", "--runtime=direct"]);
  assert.match(result.stdout, /AUTO: continuous scheduler started/, `${result.stdout}\n${result.stderr}`);
  rmSync(fx.dir, { recursive: true, force: true });
});

const verifierFixture = () =>
  parseVerifierOutput({
    text: [
      "```json",
      JSON.stringify({
        summary: "The parser landed. The renderer has no undo path.",
        criteria: [{ id: "256.1", verdict: "met", evidence: "scripts/parser.mjs:41" }],
        findings: [
          {
            axis: "spec",
            severity: "blocker",
            title: "no undo path",
            detail: "the spec asks for it",
            file: "scripts/render.mjs",
          },
        ],
        mustFix: ["wire the undo path before this ships"],
      }),
      "```",
    ].join("\n"),
    criteria: [
      { id: "256.1", taskId: "256", source: "issue", text: "parses a keymap file" },
    ],
    meta: { epic: EPIC, branch: "feat/255-keymap", baseBranch: "main", ranAt: AT },
  });

test("with no verifier report the body is byte-identical to before the wiring", () => {
  const text = body();
  assert.ok(!text.includes("## Verifier"), "no empty section");
  assert.ok(!text.includes("No verifier report"), "and no placeholder either");
  assert.equal(body({ verifierReport: null }), text);
  assert.equal(body({ verifierReport: undefined }), text);
});

test("a verifier report renders into the body, after the progress a human scans", () => {
  const text = body({ verifierReport: verifierFixture() });
  assert.match(text, /## Verifier/);
  assert.match(text, /Recommendation: `must-fix`/);
  assert.match(text, /parses a keymap file/, "the criterion, with its verdict");
  assert.match(text, /wire the undo path before this ships/);
  assert.ok(
    text.indexOf("## Progress") < text.indexOf("## Verifier"),
    "the closeout goes last; mid-run, progress is what the human is looking for",
  );
  assert.ok(text.endsWith("\n") && !text.includes("\n\n\n"));
});

test("ensureDraftPr picks the report up off disk, so no caller has to know the path", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-pr-verifier-"));
  mkdirSync(join(dir, ".afk", "verifier", "255"), { recursive: true });
  writeFileSync(
    join(dir, ".afk", "verifier", "255", "report.json"),
    JSON.stringify(verifierFixture()),
  );
  const bodyWrittenTo = (root) => {
    let written = null;
    ensure(
      [
        NO_PR,
        AHEAD,
        HAS_REMOTE_BRANCH,
        [
          CREATE_PR,
          (command) => {
            written = bodyFileOf(command);
            return ok(JSON.stringify(restPull({ number: 42 })));
          },
        ],
      ],
      { root },
    );
    return written;
  };
  assert.match(bodyWrittenTo(dir), /## Verifier/);
  assert.match(bodyWrittenTo(dir), /Recommendation: `must-fix`/);
  assert.equal(bodyWrittenTo(join(dir, "empty")), body());
  rmSync(dir, { recursive: true, force: true });
});

const { closeoutReviewMarker, reviewMarker } = await import("./pr.mjs");
const { sweepRunArtefacts } = await import("./sweep.mjs");

test("the closeout posts a review marker for the PR head only when a clean review of a complete epic still describes that head", (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-review-marker-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.trim();
  const commitFile = (path, text) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "-m", path);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const reviewed = commitFile("src/app.js", "1\n");
  const swept = commitFile(".afk-runs/7/ACTION-REQUIRED.md", "x\n");
  const clean = { head: reviewed, recommendation: "clean" };
  const pr = (headRefOid, comments = []) => ({ number: 42, headRefOid, comments });

  const posted = closeoutReviewMarker({ root, complete: true, verifier: clean, pr: pr(swept) });
  assert.equal(posted.marker, reviewMarker(swept), JSON.stringify(posted));
  assert.match(posted.body, new RegExp(reviewed.slice(0, 12)));

  assert.deepEqual(closeoutReviewMarker({ root, complete: true, verifier: clean, pr: pr(swept, [{ body: reviewMarker(swept.slice(0, 7)) }]) }), { already: true });

  for (const [args, reason] of [
    [{ complete: false, verifier: clean, pr: pr(swept) }, /did not complete/],
    [{ complete: true, verifier: null, pr: pr(swept) }, /no closeout review/],
    [{ complete: true, verifier: { ...clean, skipped: "sandbox died" }, pr: pr(swept) }, /no closeout review/],
    [{ complete: true, verifier: { ...clean, recommendation: "must-fix" }, pr: pr(swept) }, /recommends `must-fix`/],
  ]) {
    const result = closeoutReviewMarker({ root, ...args });
    assert.equal(result.body, undefined);
    assert.match(result.skip, reason);
  }

  assert.doesNotMatch(posted.body, /is the reviewed commit/);
  const atReview = closeoutReviewMarker({ root, complete: true, verifier: { head: swept, recommendation: "clean" }, pr: pr(swept) });
  assert.equal(atReview.body, `The closeout review of ${swept.slice(0, 12)} recommends \`clean\`, and head ${swept.slice(0, 12)} is the reviewed commit.\n`);

  const blind = { head: swept, recommendation: "unverified", judgement: "clean", skippedGates: ["lint"] };
  const unverified = closeoutReviewMarker({ root, complete: true, verifier: blind, pr: pr(swept) });
  assert.equal(unverified.marker, reviewMarker(swept), "a skipped gate alone never withheld the marker");
  assert.match(unverified.body, /recommends `unverified` \(could not run: lint; judged `clean`/);
  const blindMustFix = closeoutReviewMarker({ root, complete: true, verifier: { ...blind, judgement: "must-fix" }, pr: pr(swept) });
  assert.equal(blindMustFix.body, undefined);
  assert.match(blindMustFix.skip, /judged `must-fix`/);

  const fixed = commitFile("src/app.js", "2\n");
  const moved = closeoutReviewMarker({ root, complete: true, verifier: clean, pr: pr(fixed) });
  assert.equal(moved.body, undefined);
  assert.match(moved.skip, /more than the runner's bookkeeping/);
});

test("the closeout posts its marker over the runner's own evidence sweep, not over a commit that also changes the product or adds evidence", (t) => {
  const root = mkdtempSync(join(tmpdir(), "afk-review-marker-sweep-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const put = (path, text) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commitAll = (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.test");
  put("src/app.js", "1\n");
  put(".agents/evidence/7/01.png", "png\n");
  put(".agents/evidence/7/Capture d\u2019\u00e9cran.png", "png\n");
  put(".afk-runs/7/ACTION-REQUIRED.md", "x\n");
  const reviewed = commitAll("reviewed");
  const decide = (headRefOid) => closeoutReviewMarker({
    root, complete: true, verifier: { head: reviewed, recommendation: "clean" }, pr: { number: 42, headRefOid, comments: [] },
  });

  const sweep = sweepRunArtefacts({ root, epicId: "7", ids: ["7"] });
  assert.equal(sweep.removed.length, 3, JSON.stringify(sweep));
  assert.equal(decide(sweep.commit).marker, reviewMarker(sweep.commit), JSON.stringify(decide(sweep.commit)));

  const later = {
    "a product edit beside the deletion": () => { rmSync(join(root, ".agents/evidence/7"), { recursive: true }); put("src/app.js", "2\n"); },
    "a product file deleted beside the evidence": () => { rmSync(join(root, ".agents/evidence/7"), { recursive: true }); rmSync(join(root, "src/app.js")); },
    "evidence moved into the product": () => { git("mv", ".agents/evidence/7/01.png", "src/01.png"); },
    "evidence added": () => put(".agents/evidence/7/02.png", "png\n"),
    "evidence edited": () => put(".agents/evidence/7/01.png", "other\n"),
  };
  for (const [name, change] of Object.entries(later)) {
    git("reset", "-q", "--hard", reviewed);
    change();
    const result = decide(commitAll(name));
    assert.equal(result.marker, undefined, name);
    assert.match(result.skip, /more than the runner's bookkeeping/, name);
  }
});

test("a PR body that shows a closeout with work unfinished is provisional; one from mid-run is not (#21)", () => {
  const dag = { tasks: [{ id: "1", title: "a", dependsOn: [] }, { id: "2", title: "b", dependsOn: ["1"] }] };
  const bodyOf = (second, lifecycle, verifierReport = null) => renderPrBody({
    dag,
    state: { tasks: { 1: { lifecycle: "passed" }, 2: { lifecycle: second } }, epicClose: { lifecycle } },
    verifierReport,
    renderedAt: AT,
  });
  const review = { status: "ok", criteria: [], findings: [], mustFix: [], problems: [] };
  assert.match(bodyOf("awaiting_acceptance", "awaiting_acceptance"), /Provisional closeout\.\*\* Not finished: 2 \(`awaiting_acceptance`\)/);
  assert.match(bodyOf("blocked", "closed"), /Provisional closeout\.\*\* Not finished: 2 \(`blocked`\)/);
  assert.match(bodyOf("running", "open", review), /Provisional closeout\.\*\* Not finished: 2 \(`running`\)/);
  assert.doesNotMatch(bodyOf("running", "open"), /Provisional/);
  assert.doesNotMatch(bodyOf("passed", "closed", review), /Provisional/);
});
