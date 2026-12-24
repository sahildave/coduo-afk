import test from "node:test";
import assert from "node:assert/strict";
import { pickMergeMethod } from "./merge-method.mjs";

const merged = (rows) => {
  const calls = [];
  const gh = (command) => {
    calls.push(command);
    const path = /'(repos\/[^']+)'/.exec(command)?.[1] ?? "";
    if (path.startsWith("repos/o/r/pulls?")) return { status: 0, stdout: JSON.stringify(rows.map(({ number }) => ({ number, merged_at: "2026-12-24T00:00:00Z", merge_commit_sha: `m${number}` }))), stderr: "" };
    const row = rows.find(({ number }) => path === `repos/o/r/commits/m${number}`);
    if (row) return { status: 0, stdout: JSON.stringify({ commit: { message: row.message }, parents: Array.from({ length: row.parents }, () => ({})) }), stderr: "" };
    return { status: 1, stdout: "", stderr: "gh: Forbidden (HTTP 403)" };
  };
  return { gh, calls };
};

test("the merge method follows most of the last merged PRs, read over REST", () => {
  const { gh, calls } = merged([
    { number: 9, message: "Fix (#9)", parents: 1 },
    { number: 8, message: "Add (#8)\n\nbody", parents: 1 },
    { number: 7, message: "Merge pull request #7 from a/b", parents: 2 },
  ]);
  assert.deepEqual(pickMergeMethod({ gh, repo: "o/r" }), { method: "squash", evidence: "squash: 2 of the last 3 merged PRs (#9 squash, #8 squash, #7 merge)" });
  assert.ok(calls.every((call) => !/graphql/.test(call)), calls.join("\n"));
});

test("a tie or an unreadable history falls back to a merge commit and says why", () => {
  const tie = merged([{ number: 2, message: "A (#2)", parents: 1 }, { number: 1, message: "Merge pull request #1", parents: 2 }]);
  assert.equal(pickMergeMethod({ gh: tie.gh, repo: "o/r" }).method, "merge");
  const refused = pickMergeMethod({ gh: () => ({ status: 1, stdout: "", stderr: "gh: Bad Gateway (HTTP 502)" }), repo: "o/r" });
  assert.equal(refused.method, "merge");
  assert.match(refused.evidence, /could not read the last merged PRs: .*HTTP 502/);
});

test("a merge commit that cannot be read counts as unknown, and the rest still decide", () => {
  const { gh } = merged([
    { number: 9, message: "Fix (#9)", parents: 1 },
    { number: 8, message: "Add (#8)", parents: 1 },
  ]);
  const lossy = (command) => (command.includes("commits/m9") ? { status: 1, stdout: "", stderr: "gh: Bad Gateway (HTTP 502)" } : gh(command));
  assert.deepEqual(pickMergeMethod({ gh: lossy, repo: "o/r" }), { method: "squash", evidence: "squash: 1 of the last 2 merged PRs (#9 unknown, #8 squash)" });
});
