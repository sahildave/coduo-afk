import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commentedIssue, ghIssueRoutes, ghRepoRoute, isPrCreate, isPrEdit, readConfig, restPull, writeConfig } from "./test-helpers.mjs";
import { runAuto } from "./auto.mjs";
import { LEDGER_RELATIVE } from "./ledger.mjs";
import { freePort } from "./free-port.mjs";

const SPAWNED_CHILD_PORT = String(await freePort());

const EPIC_NUMBER = 300;
const BRANCH = "feat/300-e2e";

const EPIC_BODY = [
  "```yaml",
  "afk:",
  "  version: 1",
  `  branch: ${BRANCH}`,
  "  max_parallel: 2",
  "  tasks:",
  "    301:",
  "      depends_on: []",
  "      gate: before",
  "    302:",
  "      depends_on: [301]",
  "    303:",
  "      depends_on: [301]",
  "      gate: after",
  "```",
].join("\n");

const CHILD = (number, title) => ({
  number,
  title,
  state: "OPEN",
  body: `## Acceptance criteria\n\n- \`file-${number}.txt\` exists.\n`,
});

const payloadFor = (body, children) =>
  ({ number: EPIC_NUMBER, title: "End to end", body, children });

const EPIC_ISSUE = payloadFor(EPIC_BODY, [
  CHILD(301, "Provision"),
  CHILD(302, "Widget"),
  CHILD(303, "Rollout"),
]);

const UNGATED_BODY = [
  "```yaml",
  "afk:",
  "  version: 1",
  `  branch: ${BRANCH}`,
  "  max_parallel: 2",
  "  tasks:",
  "    301:",
  "      depends_on: []",
  "    302:",
  "      depends_on: [301]",
  "```",
].join("\n");

const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
const cp = require('node:child_process');
const path = require('node:path');
let input = '';
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  const emit = (text) => {
    process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: text || 'done' }], usage: { input_tokens: 1, output_tokens: 1 } } }) + '\\n');
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'done' }) + '\\n');
  };
  const segments = process.cwd().split(path.sep);
  segments.pop();
  const id = segments.pop();

  if (/^\\d+$/.test(id) && fs.existsSync('.git')) {
    fs.writeFileSync('file-' + id + '.txt', 'built by ' + id + '\\n');
    emit();
    return;
  }
  const branch = input.match(/Task branch: ([^\\n]+)/)?.[1];
  if (branch) {
    const merged = cp.spawnSync('git', ['merge', '--no-ff', '--no-edit', branch.trim()], { encoding: 'utf8' });
    if (merged.status !== 0) { process.stderr.write(merged.stderr); process.exit(1); }
    emit();
    return;
  }
  const reflection = input.match(/as \\\`(epic-[^\\\`]+\\.md)\\\`/)?.[1];
  if (reflection) {
    const staged = fs.readdirSync('.').sort().join(',');
    fs.writeFileSync(reflection, '# Reflection — written by the fake\\n\\nRead: ' + staged + '\\n');
    emit('wrote ' + reflection);
    return;
  }
  const fence = String.fromCharCode(96, 96, 96);
  const report = fence + 'json\\n' + JSON.stringify({ findings: [], mustFix: [], problems: [], criteria: [], summary: 'clean' }) + '\\n' + fence;
  process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: report }], usage: { input_tokens: 1, output_tokens: 1 } } }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: report }) + '\\n');
});
`;

const PR_CREATED_AT = "2026-12-27T08:00:00Z";
const OPENED_PR = { ...restPull({ number: 77, headRefOid: "0".repeat(40) }), created_at: PR_CREATED_AT };

const fixture = (epicIssue = EPIC_ISSUE) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-e2e-"));
  const repo = join(dir, "work");
  const remote = join(dir, "remote.git");
  const bin = join(dir, "bin");
  const log = join(dir, "gh.log");
  const prState = join(dir, "pr.json");
  mkdirSync(bin, { recursive: true });
  mkdirSync(repo, { recursive: true });
  spawnSync("git", ["init", "--bare", "-b", "main", remote]);
  writeFileSync(prState, "[]");

  writeFileSync(
    join(bin, "gh"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> ${JSON.stringify(log)}`,
      'case "$1 $2" in',
      ...ghIssueRoutes(dir, epicIssue),
      ghRepoRoute("owner/e2e"),
      `  "api repos/"*"/pulls?"*) cat ${JSON.stringify(prState)} ;;`,
      `  "api repos/"*"/pulls/77") echo '${JSON.stringify(OPENED_PR)}' ;;`,
      '  "api repos/"*"/issues/77/comments?"*) echo "[]" ;;',
      '  "api -X") case "$3 $4" in',
      '    "POST repos/"*"/pulls")',
      `      printf '%s' '[${JSON.stringify(OPENED_PR)}]' > ${JSON.stringify(prState)}`,
      `      echo '${JSON.stringify(OPENED_PR)}' ;;`,
      '    "POST repos/"*"/comments") echo "https://github.com/owner/e2e/issues/300#issuecomment-1" ;;',
      "  esac ;;",
      "esac",
      "exit 0",
    ].join("\n"),
    { mode: 0o755 },
  );
  writeFileSync(join(bin, "claude"), FAKE_CLAUDE, { mode: 0o755 });

  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  assert.equal(git("init", "-b", "main").status, 0);
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeFileSync(join(repo, "AGENTS.md"), "# rules\n");
  writeConfig(
    repo,
    ({
      maxParallel: 2,
      defaultChecks: ["true"],
      baselineChecks: [],
      agent: { command: "claude", timeoutMs: 30_000, runtime: "direct" },
    }),
  );
  git("add", ".");
  git("commit", "-m", "base");
  git("remote", "add", "origin", remote);
  return { dir, repo, bin, log, git, prState, worktrees: join(dir, "worktrees"), epics: join(dir, "epics"),
    reflections: join(dir, "reflections") };
};

const afk = (fx, args, env = {}) =>
  spawnSync(process.execPath, [fileURLToPath(new URL("./epic.mjs", import.meta.url)), ...args], {
    cwd: fx.repo,
    encoding: "utf8",
    timeout: 180_000,
    env: {
      ...process.env,
      PATH: `${fx.bin}:${process.env.PATH}`,
      PORT: SPAWNED_CHILD_PORT,
      AFK_WORKTREE_ROOT: fx.worktrees,
      AFK_EPIC_ROOT: fx.epics,
      AFK_REFLECTIONS_ROOT: fx.reflections,
      ...env,
    },
  });

const epic = (fx, extra = [], env = {}) =>
  afk(fx, ["epic", String(EPIC_NUMBER), "--repo=owner/e2e", "--runtime=direct", ...extra], env);

const ghCalls = (fx) =>
  existsSync(fx.log) ? readFileSync(fx.log, "utf8").trim().split("\n").filter(Boolean) : [];
const stateOf = (fx) => JSON.parse(readFileSync(join(fx.repo, ".afk", "state.json"), "utf8"));
const onBranch = (fx, path) => fx.git("show", `${BRANCH}:${path}`);

test("the whole epic lifecycle: gates, lanes, ledger, PR and close", { timeout: 600_000 }, async (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  await t.test("1 — a `gate: before` task blocks the run without a human", () => {
    const result = epic(fx);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);

    assert.match(fx.git("branch", "--list").stdout, /feat\/300-e2e/, "the branch was created");
    assert.match(output, /human-gated task\(s\) ready: 301/, output);
    const state = stateOf(fx);
    assert.equal(state.tasks["301"].lifecycle, "pending");
    assert.equal(state.tasks["302"].lifecycle, "pending");
    assert.equal(state.tasks["303"].lifecycle, "pending");
    assert.equal(existsSync(join(fx.repo, "file-301.txt")), false, "nothing was built");
  });

  await t.test("2 — releasing that one gate runs it, and only it", () => {
    const result = epic(fx, ["--task=301"]);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);

    const state = stateOf(fx);
    assert.equal(state.tasks["301"].lifecycle, "passed", output);
    assert.equal(state.tasks["302"].lifecycle, "pending");
    assert.equal(state.tasks["303"].lifecycle, "awaiting_acceptance");
    assert.equal(state.tasks["303"].builderAttempt ?? 0, 0, "a gate costs no lane");
    assert.equal(onBranch(fx, "file-301.txt").status, 0, "301's work is on the branch");
  });

  await t.test("3 — a ledger entry reaches the branch and the right lane's prompt", () => {
    const ledger = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./ledger.mjs", import.meta.url)),
        "add",
        "--type=constraint",
        "--source=301",
        "--applies-to=302",
        "--text=resolve Price by lookup_key, never a raw id",
      ],
      { cwd: fx.repo, encoding: "utf8" },
    );
    assert.equal(ledger.status, 0, `${ledger.stdout}\n${ledger.stderr}`);
    assert.equal(existsSync(join(fx.repo, LEDGER_RELATIVE)), true);
  });

  await t.test("4 — the remaining lanes fan out, integrate, and carry the ledger", () => {
    const result = epic(fx);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);

    const state = stateOf(fx);
    assert.equal(state.tasks["302"].lifecycle, "passed", output);
    assert.equal(state.tasks["303"].lifecycle, "awaiting_acceptance", output);
    assert.equal(onBranch(fx, "file-302.txt").status, 0);
    assert.notEqual(onBranch(fx, "file-303.txt").status, 0);

    const committed = onBranch(fx, LEDGER_RELATIVE);
    assert.equal(committed.status, 0, "the gitignored ledger was force-added");
    assert.match(committed.stdout, /lookup_key/);

    const prompt302 = readFileSync(
      join(fx.repo, ".afk", "runs", "302", "builder-1", "prompt.md"),
      "utf8",
    );
    assert.match(prompt302, /lookup_key/, "302 was told");
    assert.equal(
      existsSync(join(fx.repo, ".afk", "runs", "303", "builder-1", "prompt.md")),
      false,
      "303 is human work and was never prompted",
    );
  });

  await t.test("5 — an unaccepted `gate: after` holds the epic open, reviewed first", () => {
    const state = stateOf(fx);
    assert.equal(state.epicClose.lifecycle, "awaiting_acceptance", JSON.stringify(state.epicClose));
    assert.equal(state.epicClose.outcome, null, "a review cannot close an epic");
    assert.match(state.epicClose.reason, /303/);
    assert.equal(
      existsSync(join(fx.repo, ".afk", "verifier", String(EPIC_NUMBER), "report.json")),
      true,
      "the human must be able to read the review before they accept",
    );
    assert.deepEqual(state.epicClose.verifier.outstanding, ["303 awaits human acceptance"]);
  });

  await t.test("6 — acceptance closes the epic, runs the verifier, and posts the closeout", () => {
    const result = epic(fx, ["--accept=303"]);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);

    const state = stateOf(fx);
    assert.equal(state.tasks["303"].lifecycle, "passed", "the human's acceptance is the gate's verdict");
    assert.equal(state.epicClose.lifecycle, "closed", JSON.stringify(state.epicClose));
    assert.ok(
      ["completed", "completed_with_findings"].includes(state.epicClose.outcome),
      state.epicClose.outcome,
    );
    assert.equal(
      existsSync(join(fx.repo, ".afk", "epic-close", String(EPIC_NUMBER), "closeout.md")),
      true,
    );
    assert.ok(
      ghCalls(fx).some((call) => commentedIssue(call) === String(EPIC_NUMBER)),
      "the closeout reached the epic issue",
    );
  });

  await t.test("7 — the draft PR exists by the time the epic closes", () => {
    const created = ghCalls(fx).filter(isPrCreate);
    assert.equal(created.length, 1, `expected exactly one PR to be opened:\n${created.join("\n")}`);
    assert.match(created[0], /draft=true/);
    assert.match(created[0], new RegExp(`base=main -f head=${BRANCH}`));
  });
});

test("an epic that finishes in ONE run still opens its draft PR", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  const result = epic(fx);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);

  const state = stateOf(fx);
  assert.equal(state.tasks["301"].lifecycle, "passed", output);
  assert.equal(state.tasks["302"].lifecycle, "passed", output);
  assert.equal(state.epicClose.lifecycle, "closed", JSON.stringify(state.epicClose));

  const created = ghCalls(fx).filter(isPrCreate);
  assert.equal(created.length, 1, `no PR was opened in a single-run epic:\n${output}`);
  assert.match(created[0], /draft=true/);
});

test("a lane that edits outside its ticket's Allowed paths integrates, and the closeout lists it after its branch is gone", { timeout: 300_000 }, (t) => {
  const provision = CHILD(301, "Provision");
  const fx = fixture(payloadFor(UNGATED_BODY, [
    { ...provision, body: `## Allowed paths\n\n- \`src/a/**\`\n\n${provision.body}` },
    CHILD(302, "Widget"),
  ]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  const result = epic(fx);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.equal(stateOf(fx).tasks["301"].lifecycle, "passed", output);
  assert.equal(onBranch(fx, "file-301.txt").status, 0, "the out-of-scope file reached the epic branch");
  assert.notEqual(fx.git("rev-parse", "--verify", "afk/task-301").status, 0, "the lane's branch is gone by the closeout");

  const closeout = readFileSync(join(fx.repo, ".afk", "epic-close", "300", "closeout.md"), "utf8");
  assert.match(closeout, /^- \*\*301\*\*: `file-301\.txt`$/m);
  assert.match(closeout, /^New files no ticket allows: `file-301\.txt` \(301\)$/m);
  assert.match(closeout, /^Not checked[^\n]*: 302$/m);
});

test("INFISICAL_WRAPPED=1 runs a wrapped epic with no Infisical login and reaches every agent and gate", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  const seen = join(fx.dir, "wrapped.log");
  const probes = join(fx.dir, "infisical.log");
  const record = (who) => `echo "${who} \${INFISICAL_WRAPPED:-unset} $PWD" >> ${JSON.stringify(seen)}`;
  writeFileSync(join(fx.bin, "infisical"), `#!/bin/sh\necho "$*" >> ${JSON.stringify(probes)}\nexit 1\n`, { mode: 0o755 });
  writeFileSync(join(fx.bin, "fake-claude.js"), FAKE_CLAUDE);
  writeFileSync(join(fx.bin, "claude"), `#!/bin/sh\n${record("agent")}\nexec node ${JSON.stringify(join(fx.bin, "fake-claude.js"))} "$@"\n`, { mode: 0o755 });
  writeFileSync(join(fx.bin, "wrapper"), `#!/bin/sh\n${record("gate")}\n[ "$INFISICAL_WRAPPED" = 1 ] || exec infisical run -- true\n`, { mode: 0o755 });
  writeFileSync(join(fx.repo, "package.json"), JSON.stringify({ scripts: { infisical: "wrapper" } }));
  const wrapped = "npm run infisical -- -- true";
  writeConfig(fx.repo, { ...readConfig(fx.repo), defaultChecks: [wrapped], baselineChecks: [wrapped] });
  fx.git("add", ".");
  fx.git("commit", "-m", "wrapped checks");

  const result = epic(fx, [], { INFISICAL_WRAPPED: "1" });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.equal(stateOf(fx).tasks["302"].lifecycle, "passed", output);
  assert.equal(existsSync(probes), false, "the login was probed");
  const lines = readFileSync(seen, "utf8").trim().split("\n");
  assert.deepEqual(lines.filter((line) => !/^(agent|gate) 1 /.test(line)), []);
  const isLane = (who) => (line) => line.startsWith(who) && line.includes(fx.worktrees);
  assert.ok(lines.some(isLane("agent")), lines.join("\n"));
  assert.ok(lines.some(isLane("gate")), lines.join("\n"));
  assert.ok(lines.some((line) => line.startsWith("gate") && !isLane("gate")(line)), lines.join("\n"));
});

test("--worktree runs the whole epic without touching the checkout", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  const before = fx.git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(fx.repo, "scratch.txt"), "mid-edit\n");

  const result = epic(fx, ["--worktree"]);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);

  assert.equal(fx.git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim(), "main", output);
  assert.equal(fx.git("rev-parse", "HEAD").stdout.trim(), before, output);
  assert.equal(readFileSync(join(fx.repo, "scratch.txt"), "utf8"), "mid-edit\n");
  assert.equal(existsSync(join(fx.repo, ".afk", "state.json")), false, "run state landed in the checkout");

  const privateParent = join(fx.epics, readdirSync(fx.epics)[0]);
  assert.match(privateParent, new RegExp(`-${EPIC_NUMBER}$`));
  assert.deepEqual(readdirSync(privateParent), [basename(fx.repo)]);
  const runRoot = join(privateParent, basename(fx.repo));
  const state = JSON.parse(readFileSync(join(runRoot, ".afk", "state.json"), "utf8"));
  assert.equal(state.tasks["301"].lifecycle, "passed", output);
  assert.equal(state.tasks["302"].lifecycle, "passed", output);
  assert.equal(state.epicClose.lifecycle, "closed", JSON.stringify(state.epicClose));

  assert.equal(onBranch(fx, "file-301.txt").status, 0, output);
  assert.equal(onBranch(fx, "file-302.txt").status, 0, output);
});

test("a relaunch uses the baselineTimeoutMs committed on the epic branch, not the checkout's (#75)", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  const slowBaseline = { ...readConfig(fx.repo), baselineChecks: ["sleep 1"], baselineTimeoutMs: 200 };
  writeConfig(fx.repo, slowBaseline);
  fx.git("add", ".");
  fx.git("commit", "-m", "a baseline slower than its bound");

  const first = epic(fx, ["--worktree"]);
  assert.equal(first.status, 1, `${first.stdout}\n${first.stderr}`);
  assert.match(first.stdout, /baseline check timed out after 0\.2s/, "fixture precondition: the first launch hit the bound");

  const runRoot = join(fx.epics, readdirSync(fx.epics)[0], basename(fx.repo));
  writeConfig(runRoot, { ...slowBaseline, baselineTimeoutMs: 60_000 });
  const committed = spawnSync("git", ["commit", "-qam", "raise baselineTimeoutMs"], { cwd: runRoot, encoding: "utf8" });
  assert.equal(committed.status, 0, committed.stderr);

  const relaunch = epic(fx, ["--worktree"]);
  const output = `${relaunch.stdout}\n${relaunch.stderr}`;
  assert.match(output, /EPIC: baselineTimeoutMs is 60000, as committed on /);
  assert.match(output, /baseline attempt 1 at [0-9a-f]{12}: 1 check\(s\), each stopped after 60s/);
  assert.equal(relaunch.status, 0, output);
});

test("--worktree --base: the base branch's worktreeSetup reaches the epic worktree and every lane", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  const ranIn = join(fx.dir, "ran-in.log");
  const config = { ...readConfig(fx.repo), defaultChecks: ["test -f deps/yaml"] };
  const commitConfig = (run) => {
    writeConfig(fx.repo, { ...config, worktreeSetup: { run } });
    writeFileSync(join(fx.repo, ".gitignore"), ".afk/\ndeps/\n");
    fx.git("add", ".");
    fx.git("commit", "-m", "worktreeSetup");
  };
  commitConfig([]);
  fx.git("checkout", "-q", "-b", "chore/setup");
  commitConfig([`mkdir -p deps && touch deps/yaml && pwd >> ${ranIn}`]);
  fx.git("checkout", "-q", "main");

  const result = epic(fx, ["--worktree", "--base=chore/setup"]);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  const runRoot = join(fx.epics, readdirSync(fx.epics)[0], basename(fx.repo));
  const state = JSON.parse(readFileSync(join(runRoot, ".afk", "state.json"), "utf8"));
  assert.deepEqual(["301", "302"].map((id) => state.tasks[id].lifecycle), ["passed", "passed"], output);
  const places = readFileSync(ranIn, "utf8").trim().split("\n");
  assert.ok(places.some((place) => place.includes("/epics/")), places.join("\n"));
  for (const id of ["301", "302"])
    assert.ok(places.some((place) => place.includes("/worktrees/") && place.includes(`/${id}/`)), places.join("\n"));
});

test("the PR is pushed and re-rendered on every merge, not only at the close", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  writeConfig(fx.repo, { maxParallel: 2, defaultChecks: ["true"], baselineChecks: [], agent: { command: "claude", timeoutMs: 30_000, runtime: "direct" }, pr: "each" });
  fx.git("add", ".");
  fx.git("commit", "-m", "pr-each config");
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  const result = epic(fx);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);

  const renders = ghCalls(fx).filter((call) => isPrCreate(call) || isPrEdit(call));
  assert.ok(
    renders.length >= 3,
    `expected a render per merge plus the close, got ${renders.length}:\n${renders.join("\n")}`,
  );
  assert.ok(isPrCreate(renders[0]), renders[0]);
  assert.ok(renders.slice(1).every(isPrEdit), renders.join("\n"));

  const remote = spawnSync("git", ["ls-remote", "--heads", "origin", BRANCH], {
    cwd: fx.repo, encoding: "utf8",
  });
  assert.match(remote.stdout, new RegExp(BRANCH), `branch never reached origin:\n${output}`);
});

test("under pr: each, a refusing pre-push hook lets the per-ticket pushes through and refuses the closeout push", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  writeConfig(fx.repo, { maxParallel: 2, defaultChecks: ["true"], baselineChecks: [], agent: { command: "claude", timeoutMs: 30_000, runtime: "direct" }, pr: "each" });
  fx.git("add", ".");
  fx.git("commit", "-m", "pr-each config");
  writeFileSync(join(fx.repo, ".git", "hooks", "pre-push"), "#!/bin/sh\necho 'this hook needs a Mac' >&2\nexit 1\n", { mode: 0o755 });
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  const result = epic(fx);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);

  const onRemote = fx.git("ls-tree", "--name-only", `refs/remotes/origin/${BRANCH}`).stdout;
  assert.match(onRemote, /file-301\.txt/, output);
  assert.match(onRemote, /file-302\.txt/, output);
  const delivery = stateOf(fx).prDelivery;
  assert.equal(delivery?.status, "failed", output);
  assert.equal(delivery.step, "push");
  assert.match(delivery.message, /needs a Mac/);
});

const closeRowOf = (t, pr) => {
  const fx = fixture(payloadFor(GATED_LAST_BODY, [CHILD(301, "First"), CHILD(302, "Second"), CHILD(303, "Accept")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  writeConfig(fx.repo, { ...readConfig(fx.repo), pr });
  fx.git("add", ".");
  fx.git("commit", "-m", `pr: ${pr}`);
  const githubLike = join(fx.dir, "github.com", "owner");
  mkdirSync(githubLike, { recursive: true });
  symlinkSync(join(fx.dir, "remote.git"), join(githubLike, "e2e.git"));
  assert.equal(fx.git("remote", "set-url", "origin", join(githubLike, "e2e.git")).status, 0);
  const env = { AFK_MEASURE_ROOT: join(fx.dir, "measure") };
  const parked = epic(fx, [], env);
  assert.equal(parked.status, 0, `${parked.stdout}\n${parked.stderr}`);
  assert.equal(ghCalls(fx).filter(isPrCreate).length, 1, "the PR was opened before the epic closed");
  const accepted = epic(fx, ["--accept=303"], env);
  const output = `${accepted.stdout}\n${accepted.stderr}`;
  assert.equal(stateOf(fx).epicClose.lifecycle, "closed", output);
  const rows = readFileSync(join(fx.dir, "measure", "e2e.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const close = rows.filter((row) => row.type === "close");
  assert.equal(close.length, 1, output);
  return close[0];
};

test("the close row of a pr: each run carries the PR's creation time, and the park at its gate", { timeout: 300_000 }, (t) => {
  const close = closeRowOf(t, "each");
  assert.equal(close.times.prOpened, PR_CREATED_AT);
  assert.deepEqual(close.stops.map((stop) => stop.kind), ["human gate"]);
});

test("the close row of a pr: once run has no PR time, even when the PR opened at a gate before the close", { timeout: 300_000 }, (t) => {
  assert.equal(closeRowOf(t, "once").times.prOpened, null);
});

const RACE_BODY = UNGATED_BODY.replace("    302:\n      depends_on: [301]", "    302:\n      depends_on: []\n    303:\n      depends_on: [301]");

const waitFor = (condition) => `for i in $(seq 1 300); do if ${condition}; then exit 0; fi; sleep 0.1; done; exit 1`;

test("under pr: each, the push after a ticket sends the commit that passed, not the next ticket's unchecked merge", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(RACE_BODY, [CHILD(301, "First"), CHILD(302, "Second"), CHILD(303, "Third")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  const state = join(fx.repo, ".afk", "state.json");
  const lifecycleIs = (id, lifecycle) =>
    `node -e 'process.exit(JSON.parse(require("fs").readFileSync("${state}","utf8")).tasks["${id}"].lifecycle==="${lifecycle}"?0:1)'`;
  const check = join(fx.dir, "check.sh");
  writeFileSync(check, [
    "#!/bin/sh",
    `if [ -f file-302.txt ] && [ ! -f file-301.txt ]; then ${waitFor(lifecycleIs("301", "integrating"))}; fi`,
    `if [ -f file-301.txt ] && [ ! -f file-302.txt ] && [ -d .git ]; then ${waitFor(lifecycleIs("302", "ready_to_integrate"))}; fi`,
  ].join("\n"), { mode: 0o755 });
  const setup = join(fx.dir, "setup.sh");
  const raced = join(fx.dir, "raced");
  writeFileSync(setup, [
    "#!/bin/sh",
    'case "$PWD" in */303/*) ;; *) exit 0 ;; esac',
    waitFor(`git cat-file -e ${BRANCH}:file-302.txt 2>/dev/null && touch ${raced}`),
  ].join("\n"), { mode: 0o755 });
  const received = join(fx.dir, "received.log");
  writeFileSync(join(fx.dir, "remote.git", "hooks", "post-receive"),
    `#!/bin/sh\nwhile read old new ref; do git ls-tree --name-only $new | grep '^file-' | tr '\\n' ' ' >> ${received}; echo >> ${received}; done\n`,
    { mode: 0o755 });
  writeConfig(fx.repo, { maxParallel: 2, defaultChecks: [check], baselineChecks: [], worktreeSetup: { run: [setup] }, agent: { command: "claude", timeoutMs: 60_000, runtime: "direct" }, pr: "each" });
  fx.git("add", ".");
  fx.git("commit", "-m", "race config");

  const result = epic(fx);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.ok(existsSync(raced), `302 was not merged while 303's worktree was being set up:\n${output}`);
  assert.equal(readFileSync(received, "utf8").split("\n")[0].trim(), "file-301.txt", output);
  assert.equal(stateOf(fx).prDelivery, undefined, output);
});

const GATED_LAST_BODY = UNGATED_BODY.replace("      depends_on: [301]", "      depends_on: [301]\n    303:\n      depends_on: [302]\n      gate: after");

const firstMachineFinishes301 = (t) => {
  const fx = fixture(payloadFor(GATED_LAST_BODY, [CHILD(301, "First"), CHILD(302, "Second"), CHILD(303, "Accept")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  writeConfig(fx.repo, { ...readConfig(fx.repo), pr: "each" });
  fx.git("add", ".");
  fx.git("commit", "-m", "pr-each config");
  const first = epic(fx, ["--task=301"]);
  assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
  assert.equal(stateOf(fx).tasks["301"].lifecycle, "passed");
  return fx;
};

const freshMachine = (fx, name = "machine-2") => {
  fx.git("checkout", "-q", "main");
  writeFileSync(join(fx.repo, `landed-before-${name}.txt`), "main moved on\n");
  fx.git("add", ".");
  fx.git("commit", "-m", "other work");
  assert.equal(fx.git("push", "-q", "origin", "main").status, 0);
  const repo = join(fx.dir, name, "work");
  assert.equal(spawnSync("git", ["clone", "-q", join(fx.dir, "remote.git"), repo]).status, 0);
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  return { ...fx, repo, git, worktrees: join(fx.dir, name, "worktrees"), epics: join(fx.dir, name, "epics") };
};

const wasBuiltHere = (fx, id) => existsSync(join(fx.repo, ".afk", "runs", id));

test("--take-over continues an epic in a fresh clone: the finished ticket is kept, the rest is built, the gate still waits", { timeout: 300_000 }, (t) => {
  const fx = freshMachine(firstMachineFinishes301(t));

  const refused = epic(fx);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /rerun with `--take-over`/);
  assert.notEqual(fx.git("rev-parse", "--verify", BRANCH).status, 0, "a refusal creates no branch");

  const result = epic(fx, ["--take-over"]);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /kept, finished on the branch: #301\./);
  assert.match(output, /built again: #302\./);
  assert.match(output, /lost with the old machine: gate delegations/);
  assert.equal(wasBuiltHere(fx, "301"), false, output);
  assert.equal(wasBuiltHere(fx, "302"), true, output);
  const state = stateOf(fx);
  assert.deepEqual(["301", "302", "303"].map((id) => state.tasks[id].lifecycle), ["passed", "passed", "awaiting_acceptance"], output);
  assert.equal(state.prDelivery, undefined, output);

  const accepted = epic(fx, ["--accept=303", "--take-over"]);
  const said = `${accepted.stdout}\n${accepted.stderr}`;
  assert.equal(accepted.status, 0, said);
  assert.match(said, /--take-over has nothing to do/);
  assert.equal(stateOf(fx).epicClose.lifecycle, "closed", said);
  fx.git("fetch", "-q", "origin");
  assert.match(fx.git("ls-tree", "--name-only", `origin/${BRANCH}`).stdout, /file-301\.txt\nfile-302\.txt/);
  assert.equal(ghCalls(fx).filter(isPrCreate).length, 1, "the second machine reuses the pull request");
});

test("--take-over builds a ticket whose progress row says passed with no commit behind it, and a refused first try loses nothing", { timeout: 300_000 }, (t) => {
  const first = firstMachineFinishes301(t);
  const table = join(first.repo, "docs", "progress", `${EPIC_NUMBER}.md`);
  const edited = readFileSync(table, "utf8").replace("| Second | pending |", "| Second | passed |");
  assert.match(edited, /\| 302 \| Second \| passed \|/);
  writeFileSync(table, edited);
  first.git("commit", "-qam", "edit the table");
  assert.equal(first.git("push", "-q", "origin", BRANCH).status, 0);

  const fx = freshMachine(first);
  const early = epic(fx, ["--take-over", "--worktree", "--accept=303"]);
  assert.equal(early.status, 1, `${early.stdout}\n${early.stderr}`);
  assert.match(early.stdout, /kept, finished on the branch: #301\./);
  assert.match(early.stdout, /built again: #302\./);
  assert.match(early.stderr, /cannot accept 303/);

  const result = epic(fx, ["--worktree"]);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /builder 302 attempt 1 started/);
  assert.doesNotMatch(output, /builder 301/);
  assert.equal(onBranch(fx, "file-302.txt").status, 0, output);
});

const firstMachineFailsACheckOf = (t, id) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "First"), CHILD(302, "Second")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  const mended = join(fx.dir, "mended");
  const config = readConfig(fx.repo);
  writeConfig(fx.repo, {
    ...config, pr: "each", supervisor: false, defaultChecks: [`test ! -f file-${id}.txt || test -f ${mended}`],
    agent: { ...config.agent, maxBuilderRetries: 0 },
  });
  fx.git("add", ".");
  fx.git("commit", "-m", "a check that is red on this machine");
  const first = epic(fx);
  assert.equal(stateOf(fx).tasks[id].lifecycle, "failed", `${first.stdout}\n${first.stderr}`);
  const [saved] = fx.git("for-each-ref", "--format=%(refname)", "refs/afk/attempts").stdout.split("\n");
  assert.match(saved, new RegExp(`/epic-${EPIC_NUMBER}/task-${id}/`));
  return { fx, saved, mend: () => writeFileSync(mended, "") };
};

for (const [what, id, branchReachedOrigin] of [["a later ticket", "302", true], ["the first ticket, before the epic branch was ever pushed", "301", false]])
  test(`--take-over in a fresh clone starts ${what} from its saved attempt, and integrates it only once its checks pass`, { timeout: 300_000 }, (t) => {
    const { fx: first, saved, mend } = firstMachineFailsACheckOf(t, id);
    if (!branchReachedOrigin) assert.equal(first.git("push", "-q", "origin", "--delete", BRANCH).status, 0);

    const fx = freshMachine(first);
    const red = epic(fx, ["--take-over"]);
    const said = `${red.stdout}\n${red.stderr}`;
    assert.match(said, new RegExp(`#${id} starts from the unverified work of attempt 1, and must pass its checks: ${saved}`));
    assert.match(said, new RegExp(`builder ${id} attempt 1 started .*from attempt 1's saved work`));
    assert.match(readFileSync(join(fx.repo, ".afk", "runs", id, "builder-1", "prompt.md"), "utf8"), /already holds the finished work of attempt 1.*output was lost with the machine that ran it/);
    assert.equal(stateOf(fx).tasks[id].lifecycle, "failed", said);
    assert.notEqual(onBranch(fx, `file-${id}.txt`).status, 0, "work whose checks failed was integrated");

    mend();
    const second = freshMachine(first, "machine-3");
    const green = epic(second, ["--take-over"]);
    assert.equal(green.status, 0, `${green.stdout}\n${green.stderr}`);
    assert.deepEqual(["301", "302"].map((task) => stateOf(second).tasks[task].lifecycle), ["passed", "passed"]);
    assert.equal(onBranch(second, `file-${id}.txt`).status, 0);

    const originRefs = () => second.git("ls-remote", "origin", "refs/afk/attempts/*").stdout;
    assert.match(originRefs(), new RegExp(saved));
    const finished = spawnSync(process.execPath, [fileURLToPath(new URL("./finish.mjs", import.meta.url))], { cwd: second.repo, encoding: "utf8", env: { ...process.env, PATH: `${fx.bin}:${process.env.PATH}`, AFK_WORKTREE_ROOT: second.worktrees, AFK_EPIC_ROOT: second.epics } });
    assert.equal(finished.status, 0, `${finished.stdout}\n${finished.stderr}`);
    assert.match(finished.stdout, /FINISH: deleted the saved attempts of finished tickets: \d+ here, \d+ on origin\./);
    assert.equal(originRefs(), "");
  });

test("default config (pr: once) pushes exactly once, at close", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  const result = epic(fx);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);

  const pushes = ghCalls(fx).filter((call) => isPrCreate(call) || isPrEdit(call));
  assert.equal(
    pushes.length, 1,
    `expected exactly 1 push (at close) under pr: once, got ${pushes.length}:\n${pushes.join("\n")}`,
  );
  assert.ok(isPrCreate(pushes[0]), "the single push opens the PR at close");

  const remote = spawnSync("git", ["ls-remote", "--heads", "origin", BRANCH], {
    cwd: fx.repo, encoding: "utf8",
  });
  assert.match(remote.stdout, new RegExp(BRANCH), `branch never reached origin:\n${output}`);
});

test("the run account is posted as a PR comment, not left in the body", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  const result = epic(fx);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);

  const comments = ghCalls(fx).filter((call) => commentedIssue(call) === "77");
  assert.equal(comments.length, 2, `expected the run account and the reflection:\n${ghCalls(fx).join("\n")}`);
  assert.match(comments[0], /body=@/);

  const body = readFileSync(join(fx.repo, ".afk", "epic-close", "300", "pr-comment.md"), "utf8");
  assert.match(body, /<!-- afk:run-account:300 -->/);
  assert.match(body, /## Closeout fixes/, body);
  assert.equal(ghCalls(fx).filter((call) => commentedIssue(call) === String(EPIC_NUMBER)).length, 1);
});

test("the reflection is written to the runner's docs and posted as its own comment", { timeout: 300_000 }, (t) => {
  const fx = fixture(payloadFor(UNGATED_BODY, [CHILD(301, "Provision"), CHILD(302, "Widget")]));
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));

  const result = epic(fx);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);

  const path = join(fx.reflections, "e2e", `epic-${EPIC_NUMBER}.md`);
  assert.ok(existsSync(path), `no reflection at ${path}:\n${output}`);
  const written = readFileSync(path, "utf8");
  assert.match(written, /# Reflection/);
  assert.match(written, /state\.json/, written);
  assert.match(written, /run\.log/, written);

  assert.equal(fx.git("status", "--porcelain").stdout.trim(), "", "the reflection dirtied the project");

  const comments = ghCalls(fx).filter((call) => commentedIssue(call) === "77");
  assert.equal(comments.length, 2, `expected the account AND the reflection:\n${comments.join("\n")}`);
  const posted = readFileSync(join(fx.repo, ".afk", "epic-close", "300", "pr-reflection.md"), "utf8");
  assert.match(posted, /<!-- afk:reflection:300 -->/);
  assert.match(posted, /commit it there if you want to keep it/);
});

const withFixtureEnv = async (fx, body) => {
  const previous = { PATH: process.env.PATH, PORT: process.env.PORT, AFK_BACKEND: process.env.AFK_BACKEND, AFK_WORKTREE_ROOT: process.env.AFK_WORKTREE_ROOT, AFK_REFLECTIONS_ROOT: process.env.AFK_REFLECTIONS_ROOT };
  process.env.PATH = `${fx.bin}:${process.env.PATH}`;
  process.env.PORT = SPAWNED_CHILD_PORT;
  process.env.AFK_BACKEND = "claude";
  process.env.AFK_WORKTREE_ROOT = fx.worktrees;
  process.env.AFK_REFLECTIONS_ROOT = fx.reflections;
  try {
    return await body();
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
};
const seedRouting = (fx, assignments) => {
  mkdirSync(join(fx.repo, ".afk"), { recursive: true });
  writeFileSync(join(fx.repo, ".afk", "state.json"), JSON.stringify({
    version: 1, activeWorkers: {}, integrationQueue: [], activeIntegrator: null, tasks: {},
    builderRouting: { assignments },
  }));
};
const CODEX_ASSIGNMENT = { preferredBackend: "codex", model: "gpt-5.6-luna", reasoningEffort: "max", reason: "bounded edit" };
const FAILED_BUILD = { outcome: "failed", verification: { agentExitCode: 1, producedFiles: [], checks: [], tokens: { input: 1, output: 1 } } };
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const routedRun = (fx, { maxParallel = 1, retries = 0, tasks, quotaProbe, builder, jevKey = null, jevFetch, jevTimeoutMs, providerQuotaProbe, routing }) => withFixtureEnv(fx, () => runAuto({
  root: fx.repo,
  config: { ...readConfig(fx.repo), maxParallel, supervisor: false, agent: { ...readConfig(fx.repo).agent, maxBuilderRetries: retries }, ...(routing ? { routing } : {}) },
  dag: { branch: "main", tasks: tasks.map(([id, scope]) => ({ id, title: `ticket ${id}`, body: `body of ${id}`, dependsOn: [], checks: ["true"], allowedPaths: scope })) },
  epic: { id: "400", title: "routing epic" },
  interactive: false,
  quotaProbe,
  builder,
  jevKey,
  ...(jevFetch ? { jevFetch } : {}),
  ...(jevTimeoutMs ? { jevTimeoutMs } : {}),
  ...(providerQuotaProbe ? { providerQuotaProbe } : {}),
}));

for (const [label, maxParallel, tasks, expectedDuringWait] of [
  ["builder slot", 1, [["397", ["**"]], ["401", ["**"]]], ["397"]],
  ["scope claim", 3, [["397", ["src/shared"]], ["401", ["src/shared"]], ["398", ["src/other"]]], ["397", "398"]],
]) {
  test(`a task waiting on its quota read holds its ${label}`, { timeout: 120_000 }, async (t) => {
    const fx = fixture();
    t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
    seedRouting(fx, { 401: CODEX_ASSIGNMENT });
    const started = [];
    let releaseProbe = null;
    let probed = false;
    let first397 = true;
    const run = routedRun(fx, {
      maxParallel,
      tasks,
      quotaProbe: () => new Promise((resolveProbe) => { probed = true; releaseProbe = resolveProbe; }),
      builder: async ({ task, backend }) => {
        started.push(task.id);
        if (task.id === "397" && first397) {
          first397 = false;
          return { outcome: "rate_limited", verification: { rateLimited: true, agentExitCode: 1, producedFiles: [], checks: [] }, rateLimit: { resetsAt: (Date.now() - 29_500) / 1000 } };
        }
        if (task.id === "398") await sleep(6_000);
        return { ...FAILED_BUILD, backend };
      },
    });
    for (let waited = 0; waited < 8_000 && !probed; waited += 100) await sleep(100);
    await sleep(3_000);
    const duringWait = [...started];
    releaseProbe?.({ allowed: true, reason: "fresh" });
    await run;
    assert.equal(probed, true, "a Codex-assigned task reads its quota before it dispatches");
    assert.deepEqual(duringWait, expectedDuringWait, `nothing may take 401's ${label} while it waits on its quota read`);
  });
}

test("a failed quota read sends that lane to Claude Opus and the next Codex lane reads again", { timeout: 120_000 }, async (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  seedRouting(fx, { 401: CODEX_ASSIGNMENT, 402: CODEX_ASSIGNMENT });
  const launched = [];
  let probes = 0;
  await routedRun(fx, {
    tasks: [["401", ["**"]], ["402", ["**"]]],
    quotaProbe: async () => (++probes === 1
      ? { allowed: false, reason: "quota-axi timed out after 20 seconds" }
      : { allowed: true, reason: "fresh" }),
    builder: async ({ task, backend, model }) => { launched.push([task.id, backend, model]); return FAILED_BUILD; },
  });
  assert.deepEqual(launched, [["401", "claude", "claude-opus-5-6"], ["402", "codex", "gpt-5.6-luna"]]);
  assert.equal(probes, 2, "the second lane read its own quota");
  const state = stateOf(fx);
  assert.match(state.tasks["401"].builderRuns[0].reason, /quota-axi timed out/);
  assert.equal(state.tasks["402"].codexFallbackReason, undefined, "nothing turned Codex off");
});

test("a retry whose worktree reset fails marks the lane infra_failed instead of throwing", { timeout: 120_000 }, async (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  await routedRun(fx, {
    tasks: [["401", ["**"]]],
    quotaProbe: async () => ({ allowed: true, reason: "fresh" }),
    builder: async ({ worktree }) => {
      rmSync(worktree, { recursive: true, force: true });
      return { outcome: "rate_limited", verification: { rateLimited: true, agentExitCode: 1, producedFiles: [], checks: [] }, rateLimit: { resetsAt: (Date.now() - 29_500) / 1000 } };
    },
  });
  assert.equal(stateOf(fx).tasks["401"].lifecycle, "infra_failed");
});

for (const [label, failure, reason] of [
  ["reports exhaustion", { outcome: "rate_limited", quotaRejected: true, verification: { rateLimited: true, quotaRejected: true } }, /usage limit exhausted/],
  ["fails its login", { outcome: "failed", verification: { authFailure: true } }, /codex login/],
]) {
  test(`a Codex lane that ${label} is retried on Claude Opus and run state keeps both attempts' models`, { timeout: 120_000 }, async (t) => {
    const fx = fixture();
    t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
    seedRouting(fx, { 401: CODEX_ASSIGNMENT });
    const launched = [];
    await routedRun(fx, {
      retries: 1,
      tasks: [["401", ["**"]], ["402", ["**"]]],
      quotaProbe: async () => ({ allowed: true, reason: "fresh" }),
      builder: async ({ task, backend, model }) => {
        launched.push([task.id, backend ?? "default", model ?? "default"]);
        if (task.id === "401" && backend === "codex") {
          return { ...failure, verification: { agentExitCode: 1, producedFiles: [], checks: [], agent: { backend: "codex", model, reasoningEffort: "max" }, ...failure.verification } };
        }
        return { ...FAILED_BUILD, verification: { ...FAILED_BUILD.verification, agent: { backend: backend ?? "claude", model: model ?? "claude-opus-5-6" } } };
      },
    });
    assert.deepEqual(launched.filter(([id]) => id === "401").slice(0, 2), [["401", "codex", "gpt-5.6-luna"], ["401", "claude", "claude-opus-5-6"]]);
    assert.deepEqual(launched.find(([id]) => id === "402"), ["402", "default", "default"], "an unassigned task launches exactly as before routing");
    const runs = stateOf(fx).tasks["401"].builderRuns;
    assert.deepEqual(runs.slice(0, 2).map(({ attempt, backend, model }) => ({ attempt, backend, model })), [
      { attempt: 1, backend: "codex", model: "gpt-5.6-luna" },
      { attempt: 2, backend: "claude", model: "claude-opus-5-6" },
    ], "the fallback spends a normal retry, and both attempts' actual models are recorded");
    assert.match(runs[1].reason, reason);
  });
}

const ROUTINE_ANSWERS = { sensitive: 0.05, format: 0.05, shared_interface: 0.1, unknown_cause: 0.05, pattern_named: 0.9, concrete_criteria: 0.9, scope: 0, scopeConfidence: 0.9 };
const fakeJev = (answers = ROUTINE_ANSWERS, respond = null) => {
  const calls = [];
  const jevFetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    if (respond) return respond(calls.length);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: "jev-1.14.2",
        answers: {
          ...Object.fromEntries(Object.entries(answers).filter(([id]) => id !== "scope" && id !== "scopeConfidence").map(([id, value]) => [id, { noul: value }])),
          scope: { score: answers.scope, confidence: answers.scopeConfidence },
        },
      }),
    };
  };
  return { calls, jevFetch };
};
const quotaRead = (claude, codex) => async () => ({
  claude: claude === null ? { allowed: false, reason: "Claude quota state is stale or not fresh" } : { allowed: true, percent: claude },
  codex: codex === null ? { allowed: false, reason: "Codex quota semantics are unknown" } : { allowed: true, percent: codex },
});
const recordLaunches = (launched, outcome = () => FAILED_BUILD) => async ({ task, backend, model, attempt }) => {
  launched.push([task.id, backend ?? "default", model ?? "default"]);
  return outcome(task, attempt, backend, model);
};

for (const [label, claude, codex, expected] of [
  ["Claude reports more quota", 80, 30, ["claude", "claude-sonnet-5-5"]],
  ["Codex reports more quota", 20, 65, ["codex", "gpt-6.1-sol"]],
  ["neither provider is available", null, null, ["claude", "claude-opus-5-6"]],
]) {
  test(`a routine task launches on the right model when ${label}`, { timeout: 120_000 }, async (t) => {
    const fx = fixture();
    t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
    const jev = fakeJev();
    const launched = [];
    let quotaReads = 0;
    await routedRun(fx, {
      tasks: [["401", ["**"]]],
      jevKey: "test-key",
      jevFetch: jev.jevFetch,
      providerQuotaProbe: () => { quotaReads += 1; return quotaRead(claude, codex)(); },
      quotaProbe: async () => { throw new Error("a routine lane reads both providers at once, not the Codex-only probe"); },
      builder: recordLaunches(launched),
    });
    assert.equal(jev.calls.length, 1, "one Jev request per ticket");
    assert.equal(quotaReads, 1);
    assert.deepEqual(launched, [["401", ...expected]]);
    const state = stateOf(fx);
    assert.equal(state.builderRouting.assignments["401"].tier, "routine");
    assert.equal(state.builderRouting.assignments["401"].jev.model, "jev-1.14.2");
    assert.equal(state.tasks["401"].builderRuns[0].tier, expected[1] === "claude-opus-5-6" ? "critical" : "routine");
  });
}

test("a routine task whose first attempt fails its gate retries on Opus, and state records both attempts", { timeout: 120_000 }, async (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  const launched = [];
  await routedRun(fx, {
    retries: 1,
    tasks: [["401", ["**"]]],
    jevKey: "test-key",
    jevFetch: fakeJev().jevFetch,
    providerQuotaProbe: quotaRead(10, 90),
    builder: recordLaunches(launched, (task, attempt, backend, model) => ({
      ...FAILED_BUILD,
      verification: { ...FAILED_BUILD.verification, agent: { backend, model } },
    })),
  });
  assert.deepEqual(launched.slice(0, 2), [["401", "codex", "gpt-6.1-sol"], ["401", "claude", "claude-opus-5-6"]]);
  const runs = stateOf(fx).tasks["401"].builderRuns;
  assert.deepEqual(runs.slice(0, 2).map(({ attempt, backend, model, tier }) => ({ attempt, backend, model, tier })), [
    { attempt: 1, backend: "codex", model: "gpt-6.1-sol", tier: "routine" },
    { attempt: 2, backend: "claude", model: "claude-opus-5-6", tier: "critical" },
  ]);
  assert.match(runs[1].reason, /retry runs on critical/);
});

test("a resumed run reuses the stored tier and makes no Jev request", { timeout: 120_000 }, async (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  seedRouting(fx, { 401: { tier: "routine", reason: "routine: stored", routerSkipped: null, jev: { model: "jev-1.14.2", answers: ROUTINE_ANSWERS, deciding: ["pattern_named", "concrete_criteria"] } } });
  const jev = fakeJev();
  const launched = [];
  await routedRun(fx, {
    tasks: [["401", ["**"]]],
    jevKey: "test-key",
    jevFetch: jev.jevFetch,
    providerQuotaProbe: quotaRead(70, 10),
    builder: recordLaunches(launched),
  });
  assert.equal(jev.calls.length, 0, "the fake Jev was not called");
  assert.deepEqual(launched, [["401", "claude", "claude-sonnet-5-5"]]);
});

test("routing.tiers overriding routine changes the launched model", { timeout: 120_000 }, async (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  const launched = [];
  await routedRun(fx, {
    tasks: [["401", ["**"]]],
    jevKey: "test-key",
    jevFetch: fakeJev().jevFetch,
    providerQuotaProbe: quotaRead(70, 10),
    routing: { tiers: { routine: ["claude/claude-haiku-5-5"] } },
    builder: recordLaunches(launched),
  });
  assert.deepEqual(launched, [["401", "claude", "claude-haiku-5-5"]]);
});

for (const [label, jevKey, respond, reason] of [
  ["no key", null, null, /no TYPESAFE_API_KEY/],
  ["a 429", "test-key", () => ({ ok: false, status: 429 }), /429/],
  ["a 529", "test-key", () => ({ ok: false, status: 529 }), /529/],
  ["a thrown error", "test-key", () => { throw new Error("getaddrinfo ENOTFOUND"); }, /could not be reached/],
  ["a timeout", "test-key", () => new Promise(() => {}), /did not answer within/],
]) {
  test(`with ${label} every ticket is critical, the reason is recorded, and the run continues`, { timeout: 120_000 }, async (t) => {
    const fx = fixture();
    t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
    const jev = fakeJev(ROUTINE_ANSWERS, respond);
    const launched = [];
    await routedRun(fx, {
      tasks: [["401", ["src/a"]], ["402", ["src/b"]]],
      jevKey,
      jevFetch: jev.jevFetch,
      jevTimeoutMs: 200,
      providerQuotaProbe: async () => { throw new Error("a critical task reads no quota"); },
      builder: recordLaunches(launched),
    });
    const state = stateOf(fx);
    assert.deepEqual(launched.map(([id]) => id).sort(), ["401", "402"], "both lanes still ran");
    if (!jevKey) {
      assert.equal(jev.calls.length, 0);
      assert.match(state.builderRouting.skipped.reason, reason);
      assert.deepEqual(state.builderRouting.assignments, {});
      assert.deepEqual(launched.map(([, backend, model]) => [backend, model]), [["default", "default"], ["default", "default"]], "a run with no key launches exactly as before routing");
    } else {
      for (const id of ["401", "402"]) {
        assert.equal(state.builderRouting.assignments[id].tier, "critical");
        assert.match(state.builderRouting.assignments[id].routerSkipped, reason);
      }
      assert.deepEqual(launched.map(([, backend, model]) => [backend, model]), [["claude", "claude-opus-5-6"], ["claude", "claude-opus-5-6"]]);
    }
  });
}
