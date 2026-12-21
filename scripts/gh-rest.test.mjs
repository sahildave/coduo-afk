import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentRepo } from "./lib.mjs";
import { fetchEpic } from "./epic.mjs";
import { findEpicPr } from "./pr.mjs";
import { readPrComments } from "./gh-rest.mjs";
import { hostProbes } from "./auto.mjs";
import { restIssue, restPull } from "./test-helpers.mjs";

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
    const { exec, calls } = restServer({ "repos/o/r/pulls": [restPull({ number: 42, state, isDraft })] });
    assert.deepEqual(findEpicPr({ repo: "o/r", branch: "feat/a#1", exec }), { number: 42, state, isDraft });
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
