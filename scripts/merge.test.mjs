import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mergeVerb, verdictMarker } from "./merge.mjs";
import { closeoutGatePath, fixerReportPath } from "./fixer.mjs";
import { verifierReportPath } from "./verifier.mjs";
import { prMarker } from "./pr.mjs";
import { restPull, restRelease } from "./test-helpers.mjs";

const EPIC = "186";
const REPO = "acme/app";
const PR = 42;
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), "afk-merge-verb-")));
process.env.AFK_MEASURE_ROOT = join(SCRATCH, "measure");
test.after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const WRITES = /^gh (pr (merge|ready|comment|close|edit)|issue (close|comment|edit)|api -X (POST|PUT|PATCH|DELETE) )/;
const API_GET = /^gh api (?:'-H' '[^']*' )?'repos\/[^']+'$/;
const READS = API_GET;
const MERGE_CALL = /^gh api -X PUT 'repos\/acme\/app\/pulls\/42\/merge'/;
const READY_CALL = /^gh pr ready 42 /;
const CLOSE_CALL = /^gh api -X PATCH 'repos\/acme\/app\/issues\/(\d+)' -f state=closed/;
const ISSUE_COMMENT = /^gh api -X POST 'repos\/acme\/app\/issues\/(\d+)\/comments'/;
const PR_COMMENT = /^gh api -X POST 'repos\/acme\/app\/issues\/42\/comments'/;
const count = (calls, pattern) => calls.filter((call) => pattern.test(call)).length;

const git = (cwd, ...args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};
const writeFile = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value, null, 2));
};
const commit = (root, files, message) => {
  for (const [path, content] of Object.entries(files)) writeFile(join(root, path), content);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
  return git(root, "rev-parse", "HEAD");
};

const makeRun = ({
  headFiles = { "src/app.js": "export const app = 1;\n" },
  mainAfter = null,
  mustFix = ["src/app.js returns the wrong value"],
  left = [],
  state: stateEdit = (state) => state,
} = {}) => {
  const dir = mkdtempSync(join(SCRATCH, "run-"));
  const origin = join(dir, "origin.git");
  const root = join(dir, "work");
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "runner@example.test");
  git(root, "config", "user.name", "Runner Test");
  git(root, "remote", "add", "origin", origin);
  const base = commit(root, { ".gitignore": ".afk/\n", "README.md": "base\n", "shared.txt": "base\n" }, "base");
  git(root, "push", "-q", "origin", "main");
  if (mainAfter) {
    commit(root, mainAfter, "main moved");
    git(root, "push", "-q", "origin", "main");
    git(root, "reset", "-q", "--hard", base);
  }
  git(root, "checkout", "-q", "-b", "feat");
  const head = commit(root, headFiles, "feature");
  git(root, "push", "-q", "origin", "feat");

  writeFile(verifierReportPath(root, EPIC), {
    version: 1, status: "ok", head, ranAt: "2026-10-05T01:00:00.000Z", mustFix, findings: [], criteria: [],
  });
  const items = mustFix.map((title, index) => ({ id: `F${index + 1}`, source: "must-fix", title }));
  writeFile(fixerReportPath(root, EPIC), {
    version: 1, status: "ok", head, reviewHead: head, items,
    fixed: items.filter((item) => !left.includes(item.title)).map((item) => ({ id: item.id, title: item.title, detail: "fixed", files: ["src/app.js"] })),
    deferred: items.filter((item) => left.includes(item.title)).map((item) => ({ id: item.id, title: item.title, reason: "could not reproduce it", kind: "open" })),
  });
  writeFile(closeoutGatePath(root, EPIC), { status: "no_commit", head, headBefore: head, fixSha: null, checks: ["true"], ranAt: "2026-10-05T01:05:00.000Z" });

  const state = stateEdit({
    branch: "feat",
    epic: { id: EPIC },
    dag: {
      epic: { id: EPIC },
      branch: "feat",
      tasks: [
        { id: "190", title: "build it", dependsOn: [] },
        { id: "191", title: "accept it", dependsOn: ["190"], gateAfter: true },
      ],
    },
    tasks: { 190: { lifecycle: "passed" }, 191: { lifecycle: "passed" } },
    epicClose: {
      lifecycle: "closed",
      verifier: { head, ranAt: "2026-10-05T01:00:00.000Z", recommendation: "must-fix" },
      acceptances: { 191: { by: "human", at: "2026-10-05T02:00:00.000Z" } },
    },
  });
  writeFile(join(root, ".afk", "state.json"), state);
  return { dir, root, origin, head };
};

const CONFIG = { oneWayDoors: { migrations: ["migrations/**"] } };

const fakeGh = (script) => {
  const calls = [];
  const comments = [];
  const exec = (command) => {
    calls.push(command);
    const hit = script.find(([pattern]) => pattern.test(command));
    if (!hit) throw new Error(`unscripted gh call: ${command}`);
    if (PR_COMMENT.test(command)) {
      const file = /'body=@([^']+)'/.exec(command)?.[1];
      comments.push(file ? readFileSync(file, "utf8") : /'body=([\s\S]*)'$/.exec(command)?.[1] ?? "");
    }
    const answer = typeof hit[1] === "function" ? hit[1](command) : hit[1];
    return { status: 0, stdout: "", stderr: "", ...answer };
  };
  return { exec, calls, comments };
};

const prFields = (fx, extra = {}) => ({
  number: PR,
  url: `https://github.com/${REPO}/pull/${PR}`,
  state: "OPEN",
  isDraft: true,
  headRefOid: fx.head,
  baseRefName: "main",
  body: `${prMarker(EPIC)}\nThe epic's PR.`,
  comments: [{ body: `<!-- coduo-land-pr:reviewed ${fx.head} -->` }],
  ...extra,
});
const restPullOf = (pr, merged = false) => JSON.stringify({
  number: pr.number, html_url: pr.url, title: "Epic", body: pr.body, draft: pr.isDraft, user: { login: "acme" },
  state: merged ? "closed" : "open", merged_at: merged ? "2026-10-06T03:00:00Z" : null, merge_commit_sha: MERGE_SHA, commits: 1,
  base: { ref: pr.baseRefName, repo: { full_name: REPO, default_branch: "main" } },
  head: { ref: "feat", sha: pr.headRefOid, repo: { full_name: REPO } },
});
const restComments = (list) => JSON.stringify(list.map(({ body }) => ({ user: { login: "bot" }, body, created_at: "2026-10-05T00:00:00Z" })));
const firstPage = (command, rows, empty) => (/[?&]page=1'/.test(command) ? rows : empty);
const asRun = ({ name, state }) => {
  const lower = state.toLowerCase();
  return ["queued", "in_progress", "pending", "waiting", "requested", "expected"].includes(lower) ? { name, status: lower, conclusion: null } : { name, status: "completed", conclusion: lower };
};
const MERGED_PULLS = [40, 39, 38].map((number) => ({ number, merged_at: "2026-10-05T00:00:00Z", merge_commit_sha: `merged-${number}` }));
const MERGE_COMMITS = {
  40: { commit: { message: "Merge pull request #40 from x/y" }, parents: [{}, {}] },
  39: { commit: { message: "Merge pull request #39 from x/y" }, parents: [{}, {}] },
  38: { commit: { message: "Tidy (#38)" }, parents: [{}] },
};
const MERGE_SHA = "feedfacefeedfacefeedfacefeedfacefeedface";

const script = (fx, { checks = [{ name: "test", state: "SUCCESS" }], pr = {}, comments = [], prComments = null, omit = [], mergeChecks = null, statuses = () => [], headAfterReady = null, releases = [] } = {}) => {
  let merged = false;
  let readied = false;
  const fields = prFields(fx, pr);
  const checkList = () => (typeof checks === "function" ? JSON.parse(checks().stdout) : checks);
  const rows = [
    ["config", /^gh api .*\/contents\/\.afk-setup\/config\.yaml/, mergeChecks === null ? { status: 1, stderr: "gh: Not Found (HTTP 404)" } : { stdout: mergeChecks }],
    ["pull", /^gh api 'repos\/acme\/app\/pulls\/42'$/, () => ({ stdout: restPullOf({ ...fields, headRefOid: readied && headAfterReady ? headAfterReady() : fields.headRefOid }, merged) })],
    ["reviews", /^gh api 'repos\/acme\/app\/pulls\/42\/reviews\?/, (command) => ({ stdout: JSON.stringify(firstPage(command, [], [])) })],
    ["comments", /^gh api 'repos\/acme\/app\/issues\/42\/comments\?/, (command) => ({ stdout: firstPage(command, prComments ? prComments() : restComments([...fields.comments, ...comments]), "[]") })],
    ["check-runs", /^gh api 'repos\/acme\/app\/commits\/[0-9a-f]+\/check-runs\?/, (command) => {
      const list = checkList().map(asRun);
      return { stdout: JSON.stringify({ total_count: list.length, check_runs: firstPage(command, list, []) }) };
    }],
    ["status", /^gh api .*\/commits\/[0-9a-f]+\/status/, (command) => {
      const list = statuses();
      return { stdout: JSON.stringify({ total_count: list.length, statuses: firstPage(command, list, []) }) };
    }],
    ["workflow-runs", /^gh api 'repos\/acme\/app\/actions\/runs\?/, { stdout: JSON.stringify({ total_count: 0, workflow_runs: [] }) }],
    ["merged-pulls", /^gh api 'repos\/acme\/app\/pulls\?state=closed/, { stdout: JSON.stringify(MERGED_PULLS) }],
    ["merge-commits", /^gh api 'repos\/acme\/app\/commits\/merged-/, (command) => ({ stdout: JSON.stringify(MERGE_COMMITS[/merged-(\d+)/.exec(command)[1]]) })],
    ["find-pr", /^gh api 'repos\/acme\/app\/pulls\?/, { stdout: JSON.stringify([restPull({ number: PR, headRefOid: fields.headRefOid })]) }],
    ["releases", /^gh api 'repos\/acme\/app\/releases\?/, { stdout: JSON.stringify(releases) }],
    ["comment", ISSUE_COMMENT, { stdout: "{}" }],
    ["ready", READY_CALL, () => { readied = true; return {}; }],
    ["merge", MERGE_CALL, () => { merged = true; return { stdout: JSON.stringify({ merged: true, sha: MERGE_SHA }) }; }],
    ["close", CLOSE_CALL, { stdout: "{}" }],
    ["issue", /^gh api 'repos\/acme\/app\/issues\/\d+'$/, { stdout: JSON.stringify({ state: "open" }) }],
  ];
  return rows.filter(([name]) => !omit.includes(name)).map(([, pattern, answer]) => [pattern, answer]);
};

const drive = async (fx, { gh, config = CONFIG, env = {}, lockPath = join(fx.dir, "merge.lock"), ...rest } = {}) => {
  const lines = [];
  const code = await mergeVerb({
    epic: EPIC, repo: REPO, root: fx.root, exec: gh.exec, env, config, lockPath,
    acceptanceRoot: join(fx.dir, "acceptance"), log: (line) => lines.push(line), ...rest,
  });
  return { code, out: lines.join("\n") };
};

const writes = (calls) => calls.filter((call) => WRITES.test(call) && !API_GET.test(call));
const remoteHas = (fx, branch) => git(fx.root, "ls-remote", "origin", `refs/heads/${branch}`) !== "";
const measureRows = () => {
  const path = join(process.env.AFK_MEASURE_ROOT, "app.jsonl");
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
};
const cleanup = (fx) => rmSync(fx.dir, { recursive: true, force: true });

test("every guardrail passes: ready, one guarded merge, the issue closes, the branch delete and a merge row", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx));
    const before = measureRows().length;
    const { code, out } = await drive(fx, { gh });
    assert.equal(code, 0, out);
    for (const name of ["review-at-head", "must-fix-cleared", "must-fix-count", "must-fix-one-way", "ci-green", "trial-merge", "one-way-door-paths", "launch-status", "epic-closed", "pr-head", "land-pr-review", "merge-checks"]) {
      assert.match(out, new RegExp(`^PASS ${name}: `, "m"), name);
    }
    const w = writes(gh.calls);
    const merges = w.filter((call) => MERGE_CALL.test(call));
    assert.equal(merges.length, 1, w.join("\n"));
    assert.ok(merges[0].includes(`'sha=${fx.head}'`), merges[0]);
    assert.match(merges[0], /'merge_method=merge'/, "two of the last three merged PRs were merge commits");
    const ready = w.findIndex((call) => READY_CALL.test(call));
    const merged = w.findIndex((call) => MERGE_CALL.test(call));
    assert.ok(ready !== -1 && ready < merged, `pr ready precedes the merge:\n${w.join("\n")}`);
    const closes = w.filter((call) => CLOSE_CALL.test(call));
    assert.deepEqual(closes.map((call) => CLOSE_CALL.exec(call)[1]), [EPIC, "190", "191"]);
    assert.ok(w.indexOf(closes[0]) > merged);
    const shipped = w.filter((call) => ISSUE_COMMENT.test(call) && ISSUE_COMMENT.exec(call)[1] === EPIC);
    assert.match(shipped[0], /Shipped in #42 \(feedfac\)\./);
    assert.ok(w.indexOf(shipped[0]) < w.indexOf(closes[0]), "the comment lands before the close");
    assert.equal(remoteHas(fx, "feat"), false, "the remote branch was deleted");
    const rows = measureRows().slice(before);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].type, "merge");
    assert.equal(rows[0].mergeSha, MERGE_SHA);
    assert.equal(rows[0].by, "verb");
    assert.deepEqual(rows[0].probe, { exit: null, ms: null });
    assert.ok(rows[0].guards.every((guard) => guard.status === "pass"));
    const final = gh.comments.at(-1);
    assert.match(final, new RegExp(`merged\\*\\* as ${MERGE_SHA} with \`--merge\``));
    assert.match(final, /PASS pr-head: /);
    assert.match(final, /Issues closed: #186, #190, #191\./);
    assert.match(final, /Health probe: no probe declared\./);
    assert.equal(existsSync(join(fx.dir, "merge.lock")), false, "the lock was released");
  } finally {
    cleanup(fx);
  }
});

test("a merged epic's saved attempts are deleted here and on origin, and another epic's are kept", async () => {
  const fx = makeRun();
  try {
    const [mine, other] = [EPIC, "999"].map((id) => `refs/afk/attempts/epic-${id}/task-190/attempt-1-dispatch-1-0123abcd`);
    for (const ref of [mine, other]) {
      git(fx.root, "update-ref", ref, "HEAD");
      git(fx.root, "push", "-q", "origin", `${ref}:${ref}`);
    }
    const { code, out } = await drive(fx, { gh: fakeGh(script(fx)) });
    assert.equal(code, 0, out);
    assert.match(out, /MERGE: deleted the saved attempts of finished tickets: 1 here, 1 on origin\./);
    assert.equal(git(fx.root, "for-each-ref", "--format=%(refname)", "refs/afk/attempts").trim(), other);
    assert.equal(git(fx.root, "ls-remote", "origin", "refs/afk/attempts/*").trim().split("\t")[1], other);
  } finally {
    cleanup(fx);
  }
});

test("the merge verb's row carries the run's builder Opus share and first-attempt pass rate (#292)", async () => {
  const fx = makeRun({
    state: (state) => {
      state.tasks[190].builderRuns = [
        { attempt: 1, dispatch: 1, backend: "codex", model: "gpt-5.6-luna", outcome: "failed" },
        { attempt: 2, dispatch: 2, backend: "claude", model: "claude-opus-5-5", outcome: "ready_to_integrate" },
      ];
      state.tasks[191].builderRuns = [{ attempt: 1, dispatch: 1, backend: "claude", model: "claude-opus-5-5", outcome: "ready_to_integrate" }];
      return state;
    },
  });
  try {
    const gh = fakeGh(script(fx));
    const before = measureRows().length;
    const { code, out } = await drive(fx, { gh });
    assert.equal(code, 0, out);
    const [row] = measureRows().slice(before);
    assert.equal(row.builderOpusShare, 0.6667);
    assert.equal(row.firstAttemptPassRate, 0.5);
  } finally {
    cleanup(fx);
  }
});

test("the fake gh throws on a call nobody scripted, so reaching an unscripted merge fails the run", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx, { omit: ["merge"] }));
    const { code, out } = await drive(fx, { gh });
    assert.equal(code, 1);
    assert.match(out, /unscripted gh call: gh api -X PUT 'repos\/acme\/app\/pulls\/42\/merge'/);
    assert.equal(count(gh.calls, CLOSE_CALL), 0);
  } finally {
    cleanup(fx);
  }
});

const FAILURES = [
  ["review-at-head", { run: { state: (s) => ({ ...s, epicClose: { ...s.epicClose, verifier: { ...s.epicClose.verifier, skipped: "quota" } } }) } }],
  ["must-fix-cleared", { run: { left: ["src/app.js returns the wrong value"] } }],
  ["must-fix-count", { run: { mustFix: ["a in src/a.js", "b in src/b.js", "c in src/c.js", "d in src/d.js", "e in src/e.js"] } }],
  ["must-fix-one-way", { run: { mustFix: ["migrations/001.sql drops a column"] } }],
  ["ci-green", { gh: { checks: [{ name: "test", state: "FAILURE" }] } }],
  ["trial-merge", { run: { headFiles: { "shared.txt": "feat\n" }, mainAfter: { "shared.txt": "main\n" } } }],
  ["one-way-door-paths", { run: { headFiles: { "migrations/001.sql": "drop table x;\n" } } }],
  ["launch-status", { gh: { releases: [restRelease("v1.5.0", "2026-11-02")] } }],
  ["walkthrough", {
    run: {
      state: (s) => ({
        ...s,
        delegations: { 191: { condition: "screens match", evidence: "walkthrough", at: "2026-10-05T00:00:00.000Z" } },
        epicClose: { ...s.epicClose, acceptances: { 191: { by: "delegate", at: "2026-10-05T02:00:00.000Z" } } },
      }),
    },
  }],
  ["epic-closed", { run: { state: (s) => ({ ...s, tasks: { ...s.tasks, 190: { lifecycle: "failed" } } }) } }],
  ["pr-head", { gh: { pr: { headRefOid: "0".repeat(40), comments: [{ body: `<!-- coduo-land-pr:reviewed ${"0".repeat(40)} -->` }] } } }],
];

test("the table names all eleven guardrails that fail", () => {
  assert.equal(new Set(FAILURES.map(([name]) => name)).size, 11);
});

for (const [name, setup] of FAILURES) {
  test(`${name} failing: no merge, one PR comment naming it, exit 1`, async () => {
    const fx = makeRun(setup.run ?? {});
    try {
      const gh = fakeGh(script(fx, setup.gh ?? {}));
      const { code, out } = await drive(fx, { gh, config: setup.config ?? CONFIG });
      assert.equal(code, 1, out);
      const failing = out.split("\n").filter((line) => line.startsWith("FAIL ")).map((line) => line.slice(5).split(":")[0]);
      assert.deepEqual(failing, [name], out);
      assert.equal(count(gh.calls, MERGE_CALL), 0);
      assert.deepEqual(writes(gh.calls).map((call) => PR_COMMENT.test(call)), [true]);
      assert.equal(gh.comments.length, 1);
      assert.ok(gh.comments[0].startsWith(verdictMarker(EPIC)));
      assert.match(gh.comments[0], new RegExp(`failed: ${name}\\.`));
      assert.match(gh.comments[0], new RegExp(`^FAIL ${name}: `, "m"));
      assert.equal(remoteHas(fx, "feat"), true);
    } finally {
      cleanup(fx);
    }
  });
}

test("a refusal identical to the verb's last comment posts no second comment", async () => {
  const fx = makeRun();
  try {
    const failing = { checks: [{ name: "test", state: "FAILURE" }] };
    const first = fakeGh(script(fx, failing));
    assert.equal((await drive(fx, { gh: first })).code, 1);
    assert.equal(first.comments.length, 1);
    const earlier = [{ body: "a human's comment" }, { body: first.comments[0] }];
    const second = fakeGh(script(fx, { ...failing, comments: earlier }));
    const { code, out } = await drive(fx, { gh: second });
    assert.equal(code, 1);
    assert.equal(second.comments.length, 0, out);
    assert.match(out, /already says this; not posting it again/);
    const third = fakeGh(script(fx, { checks: [{ name: "test", state: "PENDING" }], comments: earlier }));
    assert.equal((await drive(fx, { gh: third })).code, 1);
    assert.equal(third.comments.length, 1);
    assert.match(third.comments[0], /waiting on ci-green\./);
  } finally {
    cleanup(fx);
  }
});

test("a merge lock held by a live pid refuses with no gh write; a dead holder is taken over", async () => {
  const fx = makeRun();
  try {
    const lockPath = join(fx.dir, "merge.lock");
    writeFile(lockPath, { pid: 4242, project: "other-app", epic: "7", since: "2026-10-06T00:00:00.000Z", token: "t" });
    const live = fakeGh(script(fx));
    const held = await drive(fx, { gh: live, lockPath, alive: (pid) => pid === 4242 });
    assert.equal(held.code, 1);
    assert.match(held.out, /^WAIT merge-lock: .*other-app epic #7 \(pid 4242/m);
    assert.deepEqual(live.calls, [], "nothing was called");
    assert.ok(existsSync(lockPath), "the live holder's lock is untouched");

    const dead = fakeGh(script(fx));
    const taken = await drive(fx, { gh: dead, lockPath, alive: () => false });
    assert.equal(taken.code, 0, taken.out);
    assert.equal(count(dead.calls, MERGE_CALL), 1);
    assert.equal(existsSync(lockPath), false, "released after the merge");
  } finally {
    cleanup(fx);
  }
});

test("after the merge the default branch is checked, and a red health probe keeps its own exit code", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh([
      [/^gh api 'repos\/\{owner\}\/\{repo\}'$/, { stdout: JSON.stringify({ full_name: REPO, owner: { login: "acme" }, default_branch: "main" }) }],
      ...script(fx),
    ]);
    const started = [];
    const { code, out } = await drive(fx, {
      gh, config: { ...CONFIG, baselineChecks: ["npm test"], merge: { healthProbe: "exit 7" } },
      startCheck: (args) => { started.push(args); return { pid: 1, logPath: "check.log" }; },
    });
    assert.equal(code, 2, out);
    assert.deepEqual(started, [{ root: fx.root, branch: "main" }]);
    assert.match(out, /MERGE: checking main in the background \(pid 1\); log: check\.log/);
  } finally {
    cleanup(fx);
  }
});

test("a red probe exits 2, comments 'merged; health probe red', closes no issue and deletes no branch", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx));
    const config = { ...CONFIG, merge: { healthProbe: "echo probe-said-boom; exit 3" } };
    const { code, out } = await drive(fx, { gh, config });
    assert.equal(code, 2, out);
    assert.equal(count(gh.calls, MERGE_CALL), 1);
    assert.equal(gh.comments.length, 1);
    assert.match(gh.comments[0], /merged; health probe red/);
    assert.match(gh.comments[0], /probe-said-boom/);
    assert.match(out, new RegExp(`git revert -m 1 ${MERGE_SHA}`));
    assert.equal(gh.calls.filter((call) => CLOSE_CALL.test(call) || (ISSUE_COMMENT.test(call) && !PR_COMMENT.test(call))).length, 0);
    assert.equal(remoteHas(fx, "feat"), true);
    assert.equal(measureRows().at(-1).probe.exit, 3);
  } finally {
    cleanup(fx);
  }
});

test("a timed-out probe is red too", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx));
    const { code, out } = await drive(fx, { gh, config: { ...CONFIG, merge: { healthProbe: "sleep 5" } }, probeTimeoutMs: 200 });
    assert.equal(code, 2, out);
    assert.match(gh.comments[0], /timed out after 0.2s/);
  } finally {
    cleanup(fx);
  }
});

test("a launched project with no probe declared is refused before any merge", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx, { releases: [restRelease("v1.5.0", "2026-11-02")] }));
    const config = { ...CONFIG, launchStatus: "pre-launch", merge: { userFacing: ["app/**"] } };
    const { code, out } = await drive(fx, { gh, config });
    assert.equal(code, 1);
    assert.match(out, /^FAIL launch-status: launched: release v1\.5\.0, 2026-11-02, and no `merge.healthProbe` is declared/m);
    assert.equal(count(gh.calls, MERGE_CALL), 0);
  } finally {
    cleanup(fx);
  }
});

test("--dry-run prints every guardrail and the command, and records zero gh writes", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx));
    const { code, out } = await drive(fx, { gh, dryRun: true });
    assert.equal(code, 0, out);
    assert.match(out, /^PASS pr-head: /m);
    assert.ok(out.includes(`MERGE: PR #42 https://github.com/${REPO}/pull/42 (head ${fx.head.slice(0, 12)}, base main, draft)`), out);
    assert.ok(out.includes(`would run: gh pr ready 42 && gh api -X PUT 'repos/acme/app/pulls/42/merge' -f 'merge_method=merge' -f 'sha=${fx.head}'`), out);
    assert.match(out, /MERGE: dry run, nothing merged\.$/);
    assert.deepEqual(writes(gh.calls), []);
    for (const call of gh.calls) assert.match(call, READS);
    assert.equal(remoteHas(fx, "feat"), true);
  } finally {
    cleanup(fx);
  }
});

test("--wait: a check pending on the first poll and green on the second merges once", async () => {
  const fx = makeRun();
  try {
    let polls = 0;
    const checks = () => {
      polls += 1;
      return { stdout: JSON.stringify([{ name: "test", state: polls === 1 ? "PENDING" : "SUCCESS" }]) };
    };
    const gh = fakeGh(script(fx, { checks }));
    let clock = Date.parse("2026-10-06T00:00:00Z");
    const slept = [];
    const sleep = async (ms) => { slept.push(ms); clock += ms; };
    const { code, out } = await drive(fx, { gh, wait: 8, sleep, now: () => clock });
    assert.equal(code, 0, out);
    assert.match(out, /^WAIT ci-green: test: pending/m);
    assert.deepEqual(slept, [5 * 60 * 1000]);
    assert.equal(count(gh.calls, MERGE_CALL), 1);
    assert.equal(gh.comments.filter((body) => body.startsWith(verdictMarker(EPIC))).length, 0, "no refusal comment while waiting");
  } finally {
    cleanup(fx);
  }
});

test("a missing land-pr review waits like a pending check: refused without --wait, merged under --wait once the marker lands", async () => {
  const fx = makeRun();
  try {
    const bare = fakeGh(script(fx, { pr: { comments: [] } }));
    const refused = await drive(fx, { gh: bare });
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /^WAIT land-pr-review: no coduo-land-pr review at head/m);
    assert.match(bare.comments[0], /waiting on land-pr-review\./);

    let polls = 0;
    const prComments = () => {
      polls += 1;
      return restComments(polls === 1 ? [] : prFields(fx).comments);
    };
    const gh = fakeGh(script(fx, { prComments }));
    let clock = Date.parse("2026-10-06T00:00:00Z");
    const slept = [];
    const sleep = async (ms) => { slept.push(ms); clock += ms; };
    const { code, out } = await drive(fx, { gh, wait: 8, sleep, now: () => clock });
    assert.equal(code, 0, out);
    assert.deepEqual(slept, [5 * 60 * 1000]);
    assert.equal(count(gh.calls, MERGE_CALL), 1);
  } finally {
    cleanup(fx);
  }
});

test("--wait: a fail exits at once without polling", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx, { checks: [{ name: "test", state: "FAILURE" }] }));
    const slept = [];
    const { code, out } = await drive(fx, { gh, wait: 8, sleep: async (ms) => { slept.push(ms); } });
    assert.equal(code, 1);
    assert.match(out, /^FAIL ci-green: test: failure/m);
    assert.deepEqual(slept, []);
    assert.equal(count(gh.calls, MERGE_CALL), 0);
  } finally {
    cleanup(fx);
  }
});

test("with no PR for the branch it exits 1, says so, and makes only reads", async () => {
  const fx = makeRun();
  try {
    for (const dryRun of [false, true]) {
      const gh = fakeGh([[/^gh api 'repos\/acme\/app\/pulls\?/, { stdout: "[]" }]]);
      const { code, out } = await drive(fx, { gh, dryRun });
      assert.equal(code, 1, out);
      assert.match(out, /no PR exists for feat in acme\/app\. Nothing to merge\./);
      assert.doesNotMatch(out, /pulls\/42\/merge/);
      assert.deepEqual(writes(gh.calls), []);
      for (const call of gh.calls) assert.match(call, READS);
    }
  } finally {
    cleanup(fx);
  }
});

test("inside a lane it refuses and calls nothing", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx));
    const { code, out } = await drive(fx, { gh, env: { RUNNER_TASK_ID: "189" } });
    assert.equal(code, 1);
    assert.match(out, /refusing inside task 189/);
    assert.deepEqual(gh.calls, []);
  } finally {
    cleanup(fx);
  }
});

test("a root with no run state for this epic is refused before any call", async () => {
  const fx = makeRun({ state: (s) => ({ ...s, dag: { ...s.dag, epic: { id: "7" } } }) });
  try {
    const gh = fakeGh(script(fx));
    const { code, out } = await drive(fx, { gh });
    assert.equal(code, 1);
    assert.match(out, /holds no run state for epic 186 \(its run is epic 7\)/);
    assert.deepEqual(gh.calls, []);
    rmSync(join(fx.root, ".afk"), { recursive: true, force: true });
    const none = await drive(fx, { gh });
    assert.match(none.out, /holds no run state for epic 186\. Pass --root=/);
    assert.deepEqual(gh.calls, []);
  } finally {
    cleanup(fx);
  }
});

const AUTHORED = {
  ...CONFIG,
  merge: { author: { name: "Deploy Owner", email: "owner@example.test" }, coAuthors: ["Pair Person <pair@example.test>"] },
};
const originLog = (fx, format, ref = "main") => git(fx.origin, "log", "-1", `--format=${format}`, ref);

test("merge.author: a local --no-ff merge of the guarded head, as that author with the trailer, pushed to the base; no merge API call", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx, { omit: ["merge"] }));
    const { code, out } = await drive(fx, { gh, config: AUTHORED });
    assert.equal(code, 0, out);
    assert.equal(count(gh.calls, MERGE_CALL), 0, "no merge API call on the configured path");
    assert.equal(count(gh.calls, READY_CALL), 1);
    assert.equal(originLog(fx, "%an <%ae>"), "Deploy Owner <owner@example.test>");
    assert.equal(originLog(fx, "%cn <%ce>"), "Deploy Owner <owner@example.test>");
    assert.match(originLog(fx, "%B"), /^Merge pull request #42 from feat\n[\s\S]*\nCo-Authored-By: Pair Person <pair@example\.test>$/);
    const parents = originLog(fx, "%P").split(" ");
    assert.equal(parents.length, 2, "a merge commit, not a fast-forward");
    assert.equal(parents[1], fx.head, "the head the guardrails ran on is the head merged");
    const mergeSha = git(fx.origin, "rev-parse", "main");
    assert.match(out, new RegExp(`merged PR #42 as ${mergeSha.slice(0, 12)} \\(merge\\)`));
    assert.match(gh.comments.at(-1), new RegExp(`merged\\*\\* as ${mergeSha} with \`--merge\` \\(local merge commit as Deploy Owner`));
    assert.equal(remoteHas(fx, "feat"), false, "landed as before");
    assert.equal(git(fx.root, "worktree", "list").split("\n").length, 1, "the merge worktree is gone");
  } finally {
    cleanup(fx);
  }
});

test("merge.author: the merge commit is pushed past the base's pre-push hook, which refuses any push whose commit is not checked out", async () => {
  const fx = makeRun();
  try {
    const hook = join(fx.root, git(fx.root, "rev-parse", "--git-path", "hooks/pre-push"));
    writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const gh = fakeGh(script(fx, { omit: ["merge"] }));
    const { code, out } = await drive(fx, { gh, config: AUTHORED });
    assert.equal(code, 0, out);
    assert.equal(originLog(fx, "%P").split(" ")[1], fx.head);
  } finally {
    cleanup(fx);
  }
});

test("merge.author: a head that moved between the guardrails and the merge refuses and pushes nothing", async () => {
  const fx = makeRun();
  try {
    const before = git(fx.origin, "rev-parse", "main");
    let moved = null;
    const headAfterReady = () => {
      if (!moved) {
        moved = commit(fx.root, { "src/late.js": "late\n" }, "late push");
        git(fx.root, "push", "-q", "origin", "feat");
      }
      return moved;
    };
    const gh = fakeGh(script(fx, { omit: ["merge"], headAfterReady }));
    const { code, out } = await drive(fx, { gh, config: AUTHORED });
    assert.equal(code, 1, out);
    assert.match(out, new RegExp(`the head moved after the guardrails ran on ${fx.head.slice(0, 12)} \\(PR now ${moved.slice(0, 12)}`));
    assert.equal(git(fx.origin, "rev-parse", "main"), before, "the base was not pushed");
    assert.equal(gh.calls.filter((call) => MERGE_CALL.test(call) || CLOSE_CALL.test(call)).length, 0);
    assert.equal(remoteHas(fx, "feat"), true);
  } finally {
    cleanup(fx);
  }
});

test("--dry-run names the path and the author it would use, on both paths", async () => {
  const fx = makeRun();
  try {
    const authored = fakeGh(script(fx));
    const local = await drive(fx, { gh: authored, dryRun: true, config: AUTHORED });
    assert.equal(local.code, 0, local.out);
    assert.match(local.out, /path: local merge as Deploy Owner <owner@example\.test> \(merge\.author\); Co-Authored-By: Pair Person <pair@example\.test>/);
    assert.ok(local.out.includes(`git merge --no-ff ${fx.head} into origin/main`), local.out);
    assert.doesNotMatch(local.out, /pulls\/42\/merge/);
    assert.deepEqual(writes(authored.calls), []);
    const plain = fakeGh(script(fx));
    const viaGh = await drive(fx, { gh: plain, dryRun: true });
    assert.match(viaGh.out, /path: GitHub merge API \(no merge\.author configured/);
    assert.deepEqual(writes(plain.calls), []);
  } finally {
    cleanup(fx);
  }
});

test("merge.author and merge.coAuthors are validated: a mapping of name and email, `Name <email>` trailers, and no co-authors without an author", async () => {
  const { validateMergeConfig } = await import("./lib.mjs");
  validateMergeConfig(AUTHORED);
  for (const [merge, message] of [
    [{ author: { name: "A" } }, /`merge\.author` must be a mapping of `name` and `email`/],
    [{ author: { name: "A", email: "not-an-email" } }, /`merge\.author` must be/],
    [{ author: AUTHORED.merge.author, coAuthors: ["no email"] }, /`merge\.coAuthors` must be a list of `Name <email>`/],
    [{ coAuthors: ["B <b@example.test>"] }, /`merge\.coAuthors` needs `merge\.author`/],
  ]) {
    assert.throws(() => validateMergeConfig({ merge }), message);
  }
});

test("no coduo-land-pr review at the PR's head waits on both merge paths, names /coduo-land-pr, and merges nothing", async () => {
  for (const [config, comments] of [
    [CONFIG, []],
    [CONFIG, [{ body: `<!-- coduo-land-pr:reviewed ${"d".repeat(40)} -->` }]],
    [AUTHORED, []],
  ]) {
    const fx = makeRun();
    try {
      const before = git(fx.root, "ls-remote", "origin", "refs/heads/main");
      const gh = fakeGh(script(fx, { pr: { comments } }));
      const { code, out } = await drive(fx, { gh, config });
      assert.equal(code, 1, out);
      assert.match(out, /^WAIT land-pr-review: .*\/coduo-land-pr 42/m);
      assert.match(out, /refused — waiting on land-pr-review/);
      assert.equal(gh.calls.some((call) => MERGE_CALL.test(call) || READY_CALL.test(call)), false, gh.calls.join("\n"));
      assert.equal(git(fx.root, "ls-remote", "origin", "refs/heads/main"), before, "nothing was pushed to the base");
    } finally {
      cleanup(fx);
    }
  }
});

const JOURNEYS_CHECK = "mergeChecks:\n  journeys:\n    statuses: [journeys]\n";
const journeys = (state) => ({ context: "journeys", state, description: state });

test("a red mergeChecks status refuses on both merge paths and merges nothing", async () => {
  for (const config of [CONFIG, AUTHORED]) {
    const fx = makeRun();
    try {
      const before = git(fx.root, "ls-remote", "origin", "refs/heads/main");
      const gh = fakeGh(script(fx, { mergeChecks: JOURNEYS_CHECK, statuses: () => [journeys("failure")] }));
      const { code, out } = await drive(fx, { gh, config, wait: 8 });
      assert.equal(code, 1, out);
      assert.match(out, /^FAIL merge-checks: .*journeys: failed/m);
      assert.match(gh.comments[0], /failed: (?:ci-green, )?merge-checks\./);
      assert.equal(gh.calls.some((call) => MERGE_CALL.test(call) || READY_CALL.test(call)), false, gh.calls.join("\n"));
      assert.equal(git(fx.root, "ls-remote", "origin", "refs/heads/main"), before, "nothing was pushed to the base");
    } finally {
      cleanup(fx);
    }
  }
});

test("a pending mergeChecks status waits like pending CI, and merges under --wait once it is green", async () => {
  const fx = makeRun();
  try {
    let polls = 0;
    const statuses = () => [journeys(polls === 0 ? "pending" : "success")];
    const gh = fakeGh(script(fx, { mergeChecks: JOURNEYS_CHECK, statuses }));
    let clock = 0;
    const { code, out } = await drive(fx, { gh, wait: 8, sleep: async (ms) => { clock += ms; polls += 1; }, now: () => clock });
    assert.equal(code, 0, out);
    assert.match(out, /^WAIT merge-checks: .*journeys: pending/m);
    assert.match(out, /^PASS merge-checks: journeys green/m);
    assert.equal(polls, 1);
  } finally {
    cleanup(fx);
  }
});

const SMOKE_CHECK = "mergeChecks:\n  smoke:\n    statuses: [smoke/free, smoke/plus]\n    run: start-smoke --ref <branch>\n";

test("a smoke run in progress waits although its statuses are missing, and merges under --wait once they are green", async () => {
  const fx = makeRun();
  try {
    let smokeEnded = false;
    const checks = () => ({ stdout: JSON.stringify([{ name: "test", state: "SUCCESS" }, { name: "smoke / smoke", state: smokeEnded ? "SUCCESS" : "IN_PROGRESS" }]) });
    const statuses = () => (smokeEnded ? ["smoke/free", "smoke/plus"].map((context) => ({ context, state: "success" })) : []);
    const gh = fakeGh(script(fx, { checks, mergeChecks: SMOKE_CHECK, statuses }));
    let clock = 0;
    const { code, out } = await drive(fx, { gh, wait: 8, sleep: async (ms) => { clock += ms; smokeEnded = true; }, now: () => clock });
    assert.equal(code, 0, out);
    assert.match(out, /^WAIT merge-checks: .*smoke\/free: missing/m);
    assert.match(out, /^PASS merge-checks: smoke\/free, smoke\/plus green/m);
    assert.equal(gh.comments.some((comment) => /afk merge refused/.test(comment)), false, "no refusal is posted while the run goes");
  } finally {
    cleanup(fx);
  }
});

test("a missing smoke with CI finished refuses at once under --wait and names the command", async () => {
  const fx = makeRun();
  try {
    const gh = fakeGh(script(fx, { mergeChecks: SMOKE_CHECK }));
    const { code, out } = await drive(fx, { gh, wait: 8, sleep: async () => assert.fail("nothing is running, so there is nothing to wait for") });
    assert.equal(code, 1, out);
    assert.match(out, /^FAIL merge-checks: .*smoke\/free: missing.*start-smoke --ref feat/m);
    assert.match(gh.comments[0], /failed: merge-checks\./);
  } finally {
    cleanup(fx);
  }
});
