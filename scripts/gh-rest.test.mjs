import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentRepo } from "./lib.mjs";
import { fetchEpic } from "./epic.mjs";
import { findEpicPr } from "./pr.mjs";
import { closeIssue, markReady, readChecksAt, readPrComments, readPullRequest, recentMergeCommits } from "./gh-rest.mjs";
import { hostProbes } from "./auto.mjs";
import { restIssue, restPull } from "./test-helpers.mjs";

const SHA = "a".repeat(40);
const ok = (body) => ({ status: 0, stdout: JSON.stringify(body), stderr: "" });
const refused = { status: 1, stdout: "", stderr: "gh: Forbidden (HTTP 403)" };

const restServer = (routes) => {
  const calls = [];
  const exec = (command) => {
    calls.push(command);
    const path = /'(repos\/[^']+)'/.exec(command)?.[1] ?? "";
    const url = new URL(path, "https://api.github.com/");
    const route = routes[url.pathname.slice(1)];
    if (!route) return refused;
    return typeof route === "function" ? route(url.searchParams) : ok(route);
  };
  return { exec, calls };
};

const paged = (rows) => (query) => {
  const size = Number(query.get("per_page"));
  const page = Number(query.get("page"));
  return ok(rows.slice((page - 1) * size, page * size));
};

const numbered = (count) => Array.from({ length: count }, (_, i) => ({ number: 1000 - i, title: `T${i}`, state: i % 2 ? "CLOSED" : "OPEN", body: `body ${i}` }));

test("fetchEpic reads every sub-issue page over REST, in GitHub's order, in the shape callers already read", () => {
  const children = numbered(205);
  const { exec, calls } = restServer({
    "repos/o/r/issues/7": restIssue({ number: 7, title: "Epic", body: "the spec" }),
    "repos/o/r/issues/7/sub_issues": paged(children.map(restIssue)),
  });
  assert.deepEqual(fetchEpic({ repo: "o/r", number: "7", exec }), { number: 7, title: "Epic", state: "OPEN", body: "the spec", children });
  assert.ok(calls.every((call) => !/graphql/.test(call)), calls.join("\n"));
});

test("fetchEpic turns a null REST body into an empty string, for the epic and its children", () => {
  const { exec } = restServer({
    "repos/o/r/issues/7": restIssue({ number: 7, title: "Epic" }),
    "repos/o/r/issues/7/sub_issues": [restIssue({ number: 8, title: "Child" })],
  });
  const epic = fetchEpic({ repo: "o/r", number: 7, exec });
  assert.equal(epic.body, "");
  assert.deepEqual(epic.children, [{ number: 8, title: "Child", state: "OPEN", body: "" }]);
});

test("a sub-issue page that cannot be read is an error, never a shorter or empty list", () => {
  const rows = numbered(150).map(restIssue);
  const issue = restIssue({ number: 7, title: "Epic" });
  const lastPageFails = (query) => (query.get("page") === "2" ? refused : paged(rows)(query));
  for (const answer of [() => refused, lastPageFails, () => ok({ message: "not a list" }), () => ({ status: 0, stdout: "<html>", stderr: "" })]) {
    const { exec } = restServer({ "repos/o/r/issues/7": issue, "repos/o/r/issues/7/sub_issues": answer });
    assert.throws(() => fetchEpic({ repo: "o/r", number: 7, exec }), /o\/r#7's sub-issues/);
  }
});

test("a pull request number is not an epic", () => {
  const { exec } = restServer({ "repos/o/r/issues/7": { ...restIssue({ number: 7 }), pull_request: {} } });
  assert.throws(() => fetchEpic({ repo: "o/r", number: 7, exec }), /no issue o\/r#7: it is a pull request/);
});

test("findEpicPr keeps OPEN, CLOSED and MERGED apart and asks only for the owner's own branch", () => {
  for (const [state, isDraft] of [["OPEN", true], ["OPEN", false], ["CLOSED", false], ["MERGED", false]]) {
    const { exec, calls } = restServer({ "repos/o/r/pulls": [restPull({ number: 42, state, isDraft, headRefOid: SHA })] });
    assert.deepEqual(findEpicPr({ repo: "o/r", branch: "feat/a#1", exec }), { number: 42, state, isDraft, headRefOid: SHA });
    const query = new URL(/'([^']+)'/.exec(calls[0])[1], "https://api.github.com/").searchParams;
    assert.equal(query.get("head"), "o:feat/a#1");
    assert.equal(query.get("state"), "all");
  }
  assert.equal(findEpicPr({ repo: "o/r", branch: "feat/none", exec: restServer({ "repos/o/r/pulls": [] }).exec }), null);
  assert.throws(() => findEpicPr({ repo: "o/r", branch: "feat/x", exec: () => refused }), /could not list pull requests for o\/r: gh: Forbidden \(HTTP 403\)/);
});

test("readPrComments gives the head and every page of comments, so a late review marker is seen", () => {
  const comments = Array.from({ length: 130 }, (_, i) => ({ id: i, body: i === 129 ? "the marker" : null }));
  const { exec } = restServer({
    "repos/o/r/pulls/42": restPull({ number: 42, headRefOid: "abc123" }),
    "repos/o/r/issues/42/comments": paged(comments),
  });
  const pr = readPrComments({ repo: "o/r", number: 42, exec });
  assert.equal(pr.number, 42);
  assert.equal(pr.headRefOid, "abc123");
  assert.equal(pr.comments.length, 130);
  assert.deepEqual(pr.comments.at(-1), { body: "the marker" });
  assert.deepEqual(pr.comments[0], { body: "" });
});

const withGh = (t, lines) => {
  const bin = mkdtempSync(join(tmpdir(), "afk-gh-rest-"));
  writeFileSync(join(bin, "gh"), ["#!/bin/sh", ...lines].join("\n"));
  chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(join(bin, "git"), "#!/bin/sh\necho https://github.com/o/r\n");
  chmodSync(join(bin, "git"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => { process.env.PATH = path; rmSync(bin, { recursive: true, force: true }); });
  return bin;
};

const CLOUD_GH = [
  'case "$1 $2" in',
  '  "api repos/{owner}/{repo}") echo "o/r" ;;',
  '  "auth status") echo "The token in GH_TOKEN is invalid." >&2; exit 1 ;;',
  '  *) echo "gh: Forbidden (HTTP 403)" >&2; exit 1 ;;',
  "esac",
];

test("where only REST answers, currentRepo names the repo and the gh preflight passes", (t) => {
  const root = withGh(t, CLOUD_GH);
  assert.equal(currentRepo(root), "o/r");
  assert.equal(hostProbes({ root }).ghAuthProbe().status, 0);
});

test("a gh that cannot read the repo names no repo and fails the preflight with its reason", (t) => {
  const root = withGh(t, ['echo "gh: Not Found (HTTP 404)" >&2', "exit 1"]);
  assert.equal(currentRepo(root), null);
  const probe = hostProbes({ root }).ghAuthProbe();
  assert.notEqual(probe.status, 0);
  assert.match(probe.stderr, /HTTP 404/);
});

const runPage = (rows, total = rows.length) => (query) => ok({ total_count: total, check_runs: Number(query.get("page")) === 1 ? rows : [] });
const statusPage = (rows) => (query) => ok({ total_count: rows.length, statuses: Number(query.get("page")) === 1 ? rows : [] });

test("readChecksAt lists check runs and commit statuses over REST, keeping the newest run of each workflow, event and name", () => {
  const { exec, calls } = restServer({
    [`repos/o/r/commits/${SHA}/check-runs`]: runPage([
      { name: "test", status: "completed", conclusion: "cancelled", started_at: "2026-12-24T01:00:00Z", check_suite: { id: 1 } },
      { name: "test", status: "completed", conclusion: "success", started_at: "2026-12-24T02:00:00Z", check_suite: { id: 2 } },
      { name: "test", status: "in_progress", conclusion: null, started_at: "2026-12-24T01:30:00Z", check_suite: { id: 3 } },
      { name: "deploy", status: "completed", conclusion: "failure", started_at: "2026-12-24T01:00:00Z", check_suite: { id: 9 } },
      { name: "deploy", status: "completed", conclusion: "success", started_at: "2026-12-24T02:00:00Z", check_suite: { id: 10 } },
    ]),
    [`repos/o/r/commits/${SHA}/status`]: statusPage([{ context: "smoke/free", state: "pending" }]),
    "repos/o/r/actions/runs": (query) => {
      assert.equal(query.get("head_sha"), SHA);
      return ok({ total_count: 3, workflow_runs: Number(query.get("page")) === 1 ? [
        { check_suite_id: 1, name: "CI", event: "pull_request" },
        { check_suite_id: 2, name: "CI", event: "pull_request" },
        { check_suite_id: 3, name: "CI", event: "push" },
      ] : [] });
    },
  });
  assert.deepEqual(readChecksAt({ repo: "o/r", sha: SHA, exec }), [
    { name: "test", state: "SUCCESS" }, { name: "test", state: "IN_PROGRESS" }, { name: "deploy", state: "SUCCESS" }, { name: "smoke/free", state: "PENDING" },
  ]);
  assert.ok(calls.every((call) => !/graphql/.test(call)), calls.join("\n"));
});

test("readChecksAt refuses an answer it cannot read in full rather than return part of it", () => {
  const statuses = { [`repos/o/r/commits/${SHA}/status`]: statusPage([]), "repos/o/r/actions/runs": () => ok({ total_count: 0, workflow_runs: [] }) };
  for (const [runs, reason] of [
    [runPage([], 3), /listed 0 of 3/],
    [() => refused, /HTTP 403/],
    [() => ok([]), /did not answer with check_runs/],
  ]) {
    const { exec } = restServer({ [`repos/o/r/commits/${SHA}/check-runs`]: runs, ...statuses });
    assert.throws(() => readChecksAt({ repo: "o/r", sha: SHA, exec }), reason);
  }
});

test("readPullRequest gives land the fields it read from gh pr view, from REST", () => {
  const { exec } = restServer({
    "repos/o/r/pulls/9": {
      number: 9, html_url: "https://github.com/o/r/pull/9", state: "closed", merged_at: "2026-12-24T00:00:00Z", draft: false, title: "T", body: null, user: { login: "dev" },
      base: { ref: "main", repo: { full_name: "o/r" } }, head: { ref: "fix", sha: SHA, repo: null },
    },
    "repos/o/r/pulls/9/reviews": () => ok([{ user: { login: "o" }, author_association: "OWNER", state: "APPROVED", body: "", submitted_at: "2026-12-24T01:00:00Z" }]),
    "repos/o/r/issues/9/comments": () => ok([{ user: { login: "o" }, author_association: "OWNER", body: "LGTM", created_at: "2026-12-24T02:00:00Z" }]),
  });
  assert.deepEqual(readPullRequest({ repo: "o/r", number: 9, exec }), {
    number: 9, url: "https://github.com/o/r/pull/9", state: "MERGED", isDraft: false, title: "T", body: "", baseRefName: "main", headRefName: "fix", headRefOid: SHA,
    isCrossRepository: true, author: { login: "dev" },
    reviews: [{ author: { login: "o" }, authorAssociation: "OWNER", state: "APPROVED", body: "", submittedAt: "2026-12-24T01:00:00Z" }],
    comments: [{ author: { login: "o" }, authorAssociation: "OWNER", body: "LGTM", createdAt: "2026-12-24T02:00:00Z" }],
  });
});

test("recentMergeCommits reads the last merged PRs' merge commits over REST and skips PRs closed unmerged", () => {
  const { exec } = restServer({
    "repos/o/r/pulls": () => ok([
      { number: 5, merged_at: null, merge_commit_sha: "x5" },
      { number: 4, merged_at: "2026-12-24T00:00:00Z", merge_commit_sha: "m4" },
      { number: 3, merged_at: "2026-12-23T00:00:00Z", merge_commit_sha: "m3" },
    ]),
    "repos/o/r/commits/m4": { commit: { message: "Fix (#4)\n\nbody" }, parents: [{}] },
    "repos/o/r/commits/m3": { commit: { message: "Merge pull request #3" }, parents: [{}, {}] },
  });
  assert.deepEqual(recentMergeCommits({ repo: "o/r", count: 5, exec }), [
    { number: 4, mergeCommit: { messageHeadline: "Fix (#4)", parents: { totalCount: 1 } } },
    { number: 3, mergeCommit: { messageHeadline: "Merge pull request #3", parents: { totalCount: 2 } } },
  ]);
});

test("markReady uses gh pr ready, falls back to the REST ready route, and throws when both refuse", () => {
  const answers = (cli, rest) => {
    const calls = [];
    const exec = (command) => {
      calls.push(command);
      return command.startsWith("gh pr ready") ? cli : rest;
    };
    return { exec, calls };
  };
  const plain = answers(ok({}), refused);
  markReady({ repo: "o/r", number: 7, exec: plain.exec });
  assert.equal(plain.calls.length, 1);
  const cloud = answers({ status: 1, stdout: "", stderr: "HTTP 403: GitHub GraphQL is not available" }, ok({}));
  markReady({ repo: "o/r", number: 7, exec: cloud.exec });
  assert.match(cloud.calls[1], /^gh api -X POST 'repos\/o\/r\/pulls\/7\/ccr\/ready_for_review'$/);
  assert.throws(() => markReady({ repo: "o/r", number: 7, exec: answers(refused, refused).exec }), /could not mark PR #7 ready/);
});

test("closeIssue skips a closed issue, comments first, and closes only once the comment posted", () => {
  const issueAnswer = (state) => ok({ state });
  const calls = [];
  const exec = (command) => {
    calls.push(command);
    if (/issues\/5'$/.test(command)) return issueAnswer("open");
    return command.includes("comments") ? refused : ok({});
  };
  assert.equal(closeIssue({ repo: "o/r", number: 5, comment: "Shipped.", exec }).status, 1);
  assert.equal(calls.filter((call) => /PATCH/.test(call)).length, 0, "no close after a failed comment");
  const closed = [];
  const already = closeIssue({ repo: "o/r", number: 5, comment: "Shipped.", exec: (command) => { closed.push(command); return issueAnswer("closed"); } });
  assert.equal(already.status, 0);
  assert.equal(closed.length, 1, "a closed issue gets no comment and no close");
  const done = [];
  closeIssue({ repo: "o/r", number: 5, comment: "Shipped.", exec: (command) => { done.push(command); return /issues\/5'$/.test(command) ? issueAnswer("open") : ok({}); } });
  assert.match(done[1], /issues\/5\/comments' -f 'body=Shipped\.'$/);
  assert.match(done[2], /^gh api -X PATCH 'repos\/o\/r\/issues\/5' -f state=closed/);
});
