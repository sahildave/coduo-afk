import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const afk = fileURLToPath(new URL("../afk.mjs", import.meta.url));
const HEAD = "c".repeat(40);
const EARLIER = "e".repeat(40);

const GREEN = [{ name: "test", state: "SUCCESS" }, { name: "lint", state: "SKIPPED" }];
const PR = {
  number: 42, state: "OPEN", isDraft: false, title: "Fix the keymap", body: "Fixes #41.",
  baseRefName: "main", headRefName: "fix/41-keymap", headRefOid: HEAD, isCrossRepository: false,
  author: { login: "owner" },
  reviews: [],
  comments: [{ author: { login: "owner" }, authorAssociation: "OWNER", body: "LGTM, land it.", createdAt: "2026-10-13T10:00:00Z" }],
};

const REVIEWED = { author: { login: "reviewer-bot" }, body: `## Review\n\nNo findings.\n\n<!-- coduo-land-pr:reviewed ${HEAD.slice(0, 12)} -->`, createdAt: "2026-10-13T09:00:00Z" };

const machine = (t, { pr = PR, checks = GREEN, checksExit = 0, reviewed = true, defaultBranchConfig = null, statuses = [], headCommitFiles = [], earlierChecks = [] } = {}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-land-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "pr.json"), JSON.stringify(reviewed ? { ...pr, comments: [...(pr.comments ?? []), REVIEWED] } : pr));
  writeFileSync(join(dir, "checks.json"), JSON.stringify(checks));
  if (defaultBranchConfig) writeFileSync(join(dir, "default-config.yaml"), defaultBranchConfig);
  writeFileSync(join(dir, "pull.json"), JSON.stringify({ commits: 2, base: { ref: pr.baseRefName, repo: { default_branch: "main" } }, head: { ref: pr.headRefName, sha: HEAD } }));
  writeFileSync(join(dir, "head-commit.json"), JSON.stringify({ files: headCommitFiles.map((filename) => ({ filename })), parents: [{ sha: EARLIER }] }));
  writeFileSync(join(dir, "earlier-checks.json"), JSON.stringify({ data: { repository: { object: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: earlierChecks } } } } } }));
  writeFileSync(join(dir, "statuses.json"), JSON.stringify([{ statuses }]));
  writeFileSync(join(dir, "bin", "gh"), `#!/bin/sh
echo "gh $*" >> "${dir}/calls.log"
case "$1 $2" in
  "pr view") cat "${dir}/pr.json" ;;
  "pr checks") cat "${dir}/checks.json"; exit ${checksExit} ;;
  "pr merge") echo "merged" ;;
  "pr comment") echo "commented" ;;
  "api graphql") case "$*" in *sha=${EARLIER}*) cat "${dir}/earlier-checks.json"; exit 0 ;; esac; echo '{"data":{"repository":{"pullRequests":{"nodes":[]}}}}' ;;
  "api -H") cat "${dir}/default-config.yaml" 2>/dev/null || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; } ;;
  "api repos/acme/app/pulls/42") cat "${dir}/pull.json" ;;
  "api repos/acme/app/commits/${HEAD}") cat "${dir}/head-commit.json" ;;
  "api --paginate") cat "${dir}/statuses.json" ;;
  *) echo "unscripted: $*" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
  const land = (...args) => spawnSync(process.execPath, [afk, "land", ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` },
  });
  const calls = () => (existsSync(join(dir, "calls.log")) ? readFileSync(join(dir, "calls.log"), "utf8") : "");
  return { land, calls, dir };
};

const merged = (calls) => /gh pr merge/.test(calls);

test("afk land merges a green, owner-approved PR that is not a push to its base", (t) => {
  const { land, calls } = machine(t);
  const result = land("42", "--repo=acme/app");
  assert.doesNotMatch(result.stdout, /not built yet/);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS ci-green/);
  assert.match(result.stdout, /PASS not-a-base-push/);
  assert.match(result.stdout, /PASS owner-approval/);
  assert.match(result.stdout, /PASS land-pr-review: /);
  assert.match(calls(), new RegExp(`gh pr merge 42 --repo acme/app --merge --match-head-commit ${HEAD}`));
  assert.match(result.stdout, /LAND: merged #42/);
});

test("afk land refuses red CI, running CI and no CI, and merges nothing", (t) => {
  for (const [checks, exit, pattern] of [
    [[{ name: "test", state: "FAILURE" }], 1, /FAIL ci-green: test: failure/],
    [[{ name: "test", state: "IN_PROGRESS" }], 8, /WAIT ci-green/],
    [[], 0, /FAIL ci-green: .*zero checks/],
  ]) {
    const { land, calls } = machine(t, { checks, checksExit: exit });
    const result = land("42", "--repo=acme/app");
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, pattern);
    assert.equal(merged(calls()), false);
  }
});

test("afk land counts green checks from before a runner status commit, and refuses a real change with no checks", (t) => {
  const earlierChecks = [{ context: "check", state: "SUCCESS" }];
  const status = machine(t, { checks: [], headCommitFiles: ["docs/progress.md"], earlierChecks });
  const ok = status.land("42", "--repo=acme/app");
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /PASS ci-green: check: success at eeeeeeeeeeee, .*runner's status files.*head cccccccccccc/);
  assert.equal(merged(status.calls()), true);

  const real = machine(t, { checks: [], headCommitFiles: ["docs/progress.md", "src/app.js"], earlierChecks });
  const refused = real.land("42", "--repo=acme/app");
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stdout, /FAIL ci-green: .*zero checks/);
  assert.equal(merged(real.calls()), false);
});

test("afk land counts green checks from before a status commit with only a skipped check, and refuses a real change with one", (t) => {
  const checks = [{ name: "Proof", state: "SKIPPED" }];
  const earlierChecks = [{ context: "check", state: "SUCCESS" }];
  const status = machine(t, { checks, headCommitFiles: ["docs/progress/104.md"], earlierChecks });
  const ok = status.land("42", "--repo=acme/app");
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /PASS ci-green: check: success at eeeeeeeeeeee, .*head cccccccccccc/);
  assert.equal(merged(status.calls()), true);

  const real = machine(t, { checks, headCommitFiles: ["src/app.js"], earlierChecks });
  const refused = real.land("42", "--repo=acme/app");
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stdout, /FAIL ci-green: no check ran on PR #42: Proof: skipped\. Wait for one to succeed, then rerun$/m);
  assert.equal(merged(real.calls()), false);
});

test("afk land refuses a PR where no check ran, merges one success beside a skip, and with merge.ci: none merges all-skipped", (t) => {
  const skipped = { name: "deploy", state: "SKIPPED" };
  const none = machine(t, { checks: [skipped] });
  const refused = none.land("42", "--repo=acme/app");
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stdout, /FAIL ci-green: no check ran on PR #42: deploy: skipped/);
  assert.equal(merged(none.calls()), false);

  const one = machine(t, { checks: [{ name: "test", state: "SUCCESS" }, skipped] });
  assert.equal(one.land("42", "--repo=acme/app").status, 0);

  mkdirSync(join(none.dir, ".afk-setup"));
  writeFileSync(join(none.dir, ".afk-setup", "config.yaml"), "merge:\n  ci: none\n");
  const noCi = none.land("42", "--repo=acme/app");
  assert.equal(noCi.status, 0, noCi.stdout);
  assert.match(noCi.stdout, /PASS ci-green: no check ran \(deploy: skipped\)/);
});

test("afk land refuses a PR whose head is its base branch", (t) => {
  const { land, calls } = machine(t, { pr: { ...PR, headRefName: "main" } });
  const result = land("42", "--repo=acme/app");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /FAIL not-a-base-push: .*main/);
  assert.equal(merged(calls()), false);
});

test("afk land refuses with no owner approval or comment; an agent's comment is not the owner's", (t) => {
  for (const pr of [
    { ...PR, comments: [] },
    { ...PR, comments: [{ author: { login: "someone" }, authorAssociation: "CONTRIBUTOR", body: "lgtm" }] },
    { ...PR, comments: [{ author: { login: "owner" }, authorAssociation: "OWNER", body: "Fixed.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)" }] },
    { ...PR, comments: [{ author: { login: "owner" }, authorAssociation: "OWNER", body: "<!-- afk:merge-verdict 41 -->\nverdict" }] },
  ]) {
    const { land, calls } = machine(t, { pr });
    const result = land("42", "--repo=acme/app");
    assert.equal(result.status, 1, JSON.stringify(pr.comments));
    assert.match(result.stdout, /FAIL owner-approval/);
    assert.equal(merged(calls()), false);
  }
  const { land } = machine(t, { pr: { ...PR, comments: [], reviews: [{ author: { login: "owner" }, authorAssociation: "OWNER", state: "APPROVED", submittedAt: "2026-10-13T10:00:00Z" }] } });
  assert.equal(land("42", "--repo=acme/app").status, 0);
});

test("afk land refuses an epic PR, a draft and a closed PR", (t) => {
  for (const [pr, pattern] of [
    [{ ...PR, body: "<!-- afk:epic-pr 226 -->\nbody" }, /epic PR.*afk merge/],
    [{ ...PR, isDraft: true }, /draft/],
    [{ ...PR, state: "MERGED" }, /MERGED/],
  ]) {
    const { land, calls } = machine(t, { pr });
    const result = land("42", "--repo=acme/app");
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, pattern);
    assert.equal(merged(calls()), false);
  }
});

test("afk land --dry-run prints the checks and changes nothing", (t) => {
  const { land, calls } = machine(t);
  const result = land("42", "--repo=acme/app", "--dry-run");
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /PASS ci-green/);
  assert.match(result.stdout, /would run: gh pr merge 42/);
  assert.equal(merged(calls()), false);
});

const owner = (extra) => ({ author: { login: "owner" }, authorAssociation: "OWNER", ...extra });

test("S1: an owner-authored comment with an agent footer, or with no approval in it, is not approval", (t) => {
  for (const comments of [
    [owner({ body: "LGTM\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_", createdAt: "2026-10-13T10:00:00Z" })],
    [owner({ body: "LGTM\nhttps://claude.ai/code/session_011", createdAt: "2026-10-13T10:00:00Z" })],
    [owner({ body: "S1 (MUST-FIX): land.mjs counts an agent's comment as approval.", createdAt: "2026-10-13T10:00:00Z" })],
  ]) {
    const { land, calls } = machine(t, { pr: { ...PR, comments } });
    const result = land("42", "--repo=acme/app");
    assert.equal(result.status, 1, comments[0].body);
    assert.match(result.stdout, /FAIL owner-approval/);
    assert.equal(merged(calls()), false);
  }
});

test("S2: an owner's request for changes, or any later review that is not an approval, blocks the merge", (t) => {
  const bot = { author: { login: "dependabot" } };
  for (const [pr, pattern] of [
    [{ ...PR, ...bot, comments: [], reviews: [owner({ state: "CHANGES_REQUESTED", body: "Do not merge this, it breaks billing.", submittedAt: "2026-10-13T11:00:00Z" })] }, /requested changes/],
    [{ ...PR, ...bot, comments: [], reviews: [
      owner({ state: "APPROVED", body: "", submittedAt: "2026-10-13T10:00:00Z" }),
      owner({ state: "CHANGES_REQUESTED", body: "wait", submittedAt: "2026-10-13T11:00:00Z" }),
    ] }, /requested changes/],
    [{ ...PR, reviews: [{ author: { login: "reviewer" }, authorAssociation: "COLLABORATOR", state: "COMMENTED", body: "this leaks a token", submittedAt: "2026-10-13T11:00:00Z" }] }, /COMMENTED review by reviewer .*after/],
  ]) {
    const { land, calls } = machine(t, { pr });
    const result = land("42", "--repo=acme/app");
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /FAIL owner-approval/);
    assert.match(result.stdout, pattern);
    assert.equal(merged(calls()), false);
  }
  const { land } = machine(t, { pr: { ...PR, comments: [], reviews: [
    { author: { login: "reviewer" }, authorAssociation: "COLLABORATOR", state: "COMMENTED", body: "nit", submittedAt: "2026-10-13T09:00:00Z" },
    owner({ state: "APPROVED", body: "", submittedAt: "2026-10-13T10:00:00Z" }),
  ] } });
  assert.equal(land("42", "--repo=acme/app").status, 0);
});

test("S8: the evidence names the login that matched, not the repository's owner segment", (t) => {
  const { land } = machine(t);
  const result = land("42", "--repo=acme/app");
  assert.match(result.stdout, /PASS owner-approval: owner /);
  assert.doesNotMatch(result.stdout, /owner-approval: acme /);
});

test("with land.ownerApproval: delegated, a PR with no owner approval lands and the PR gets a comment saying why", (t) => {
  const { land, calls, dir } = machine(t, { pr: { ...PR, comments: [] } });
  mkdirSync(join(dir, ".afk-setup"));
  writeFileSync(join(dir, ".afk-setup", "config.yaml"), "land:\n  ownerApproval: delegated\n");
  const result = land("42", "--repo=acme/app");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS owner-approval: delegated/);
  assert.match(calls(), /gh pr merge 42/);
  assert.match(calls(), /gh pr comment 42 --repo acme\/app --body/);
  assert.match(calls(), /under the owner's delegation/);
});

test("with land.ownerApproval: delegated, the owner's request for changes still blocks; with no config the owner's approval is still required", (t) => {
  const changes = { ...PR, comments: [], reviews: [owner({ state: "CHANGES_REQUESTED", body: "no", submittedAt: "2026-10-13T11:00:00Z" })] };
  const blocked = machine(t, { pr: changes });
  mkdirSync(join(blocked.dir, ".afk-setup"));
  writeFileSync(join(blocked.dir, ".afk-setup", "config.yaml"), "land:\n  ownerApproval: delegated\n");
  const first = blocked.land("42", "--repo=acme/app");
  assert.equal(first.status, 1, first.stdout);
  assert.match(first.stdout, /FAIL owner-approval: .*requested changes/);
  assert.equal(merged(blocked.calls()), false);

  const plain = machine(t, { pr: { ...PR, comments: [] } });
  mkdirSync(join(plain.dir, ".afk-setup"));
  writeFileSync(join(plain.dir, ".afk-setup", "config.yaml"), "land:\n  ownerApproval: required\n");
  const second = plain.land("42", "--repo=acme/app");
  assert.equal(second.status, 1, second.stdout);
  assert.match(second.stdout, /FAIL owner-approval/);
  assert.equal(merged(plain.calls()), false);
});

test("an unknown land.ownerApproval value is refused, and nothing merges", (t) => {
  const { land, calls, dir } = machine(t, { pr: { ...PR, comments: [] } });
  mkdirSync(join(dir, ".afk-setup"));
  writeFileSync(join(dir, ".afk-setup", "config.yaml"), "land:\n  ownerApproval: yes-please\n");
  const result = land("42", "--repo=acme/app");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /ownerApproval/);
  assert.equal(merged(calls()), false);
});

test("with merge.ci: none, a PR with zero checks passes ci-green naming the config; a red or pending check still blocks", (t) => {
  const withConfig = (opts) => {
    const m = machine(t, opts);
    mkdirSync(join(m.dir, ".afk-setup"));
    writeFileSync(join(m.dir, ".afk-setup", "config.yaml"), "merge:\n  ci: none\n");
    return m;
  };
  const none = withConfig({ checks: [] });
  const ok = none.land("42", "--repo=acme/app");
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /PASS ci-green: .*zero checks.*`merge\.ci: none` in \.afk-setup\/config\.yaml/);
  assert.match(none.calls(), /gh pr merge 42/);

  for (const [checks, exit, expected] of [
    [[{ name: "test", state: "FAILURE" }], 1, /FAIL ci-green: test: failure/],
    [[{ name: "test", state: "PENDING" }], 8, /WAIT ci-green: test: pending/],
  ]) {
    const m = withConfig({ checks, checksExit: exit });
    const result = m.land("42", "--repo=acme/app");
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, expected);
    assert.equal(merged(m.calls()), false);
  }
});

test("afk land refuses a PR with no coduo-land-pr review at its head and names /coduo-land-pr", (t) => {
  const { land, calls } = machine(t, { reviewed: false });
  const result = land("42", "--repo=acme/app");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL land-pr-review: .*\/coduo-land-pr 42/);
  assert.match(result.stdout, /LAND: not merged; land-pr-review did not pass/);
  assert.equal(merged(calls()), false);
});

test("afk land refuses a review marker for an older head; a 7-character prefix of the current head passes", (t) => {
  const stale = machine(t, { reviewed: false, pr: { ...PR, comments: [...PR.comments, { body: `<!-- coduo-land-pr:reviewed ${"d".repeat(40)} -->` }] } });
  const refused = stale.land("42", "--repo=acme/app");
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stdout, /FAIL land-pr-review: .*cccccccccccc/);
  assert.equal(merged(stale.calls()), false);

  const short = machine(t, { reviewed: false, pr: { ...PR, comments: [...PR.comments, { body: `<!-- coduo-land-pr:reviewed ${HEAD.slice(0, 7)} -->` }] } });
  const landed = short.land("42", "--repo=acme/app");
  assert.equal(landed.status, 0, landed.stdout);
  assert.match(short.calls(), /gh pr merge 42/);
});

test("with land.ownerApproval: delegated, a PR with no review marker is still refused", (t) => {
  const { land, calls, dir } = machine(t, { reviewed: false, pr: { ...PR, comments: [] } });
  mkdirSync(join(dir, ".afk-setup"));
  writeFileSync(join(dir, ".afk-setup", "config.yaml"), "land:\n  ownerApproval: delegated\n");
  const result = land("42", "--repo=acme/app");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /PASS owner-approval: delegated/);
  assert.match(result.stdout, /FAIL land-pr-review/);
  assert.equal(merged(calls()), false);
});

test("afk land enforces the default branch's mergeChecks, also in a dry run, whatever the local config says", (t) => {
  const defaultBranchConfig = "mergeChecks:\n  journeys:\n    statuses: [journeys]\n";
  const red = { context: "journeys", state: "failure", description: "2 failed" };
  const green = { context: "journeys", state: "success", description: "passed" };
  for (const args of [[], ["--dry-run"]]) {
    const refused = machine(t, { defaultBranchConfig, statuses: [red] });
    mkdirSync(join(refused.dir, ".afk-setup"));
    writeFileSync(join(refused.dir, ".afk-setup", "config.yaml"), "maxParallel: 1\n");
    const result = refused.land("42", "--repo=acme/app", ...args);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /FAIL merge-checks: .*journeys: failed/);
    assert.match(result.stdout, /LAND: not merged; merge-checks did not pass/);
    assert.equal(merged(refused.calls()), false);
  }
  const landed = machine(t, { defaultBranchConfig, statuses: [green] });
  const result = landed.land("42", "--repo=acme/app");
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /PASS merge-checks: journeys green/);
  assert.match(landed.calls(), /gh pr merge 42/);
});

test("afk land says wait for a missing status while its run is going, and names the command once CI has finished", (t) => {
  const defaultBranchConfig = "mergeChecks:\n  smoke:\n    statuses: [smoke/free]\n    run: start-smoke --ref <branch>\n";
  const going = machine(t, { defaultBranchConfig, checks: [...GREEN, { name: "smoke / smoke", state: "IN_PROGRESS" }], checksExit: 8 });
  const waiting = going.land("42", "--repo=acme/app");
  assert.equal(waiting.status, 1, waiting.stdout);
  assert.match(waiting.stdout, /WAIT merge-checks: .*smoke\/free: missing/);
  assert.doesNotMatch(waiting.stdout, /start-smoke/);
  assert.equal(merged(going.calls()), false);
  const finished = machine(t, { defaultBranchConfig }).land("42", "--repo=acme/app");
  assert.match(finished.stdout, /FAIL merge-checks: .*smoke\/free: missing.*start-smoke --ref fix\/41-keymap/);
});
