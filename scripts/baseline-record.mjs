import { createHash } from "node:crypto";
import { CHECKOUT_REPO, ghFailure, restGet, restList } from "./gh-rest.mjs";
import { run, shellQuote } from "./lib.mjs";
import { toolchainVersions } from "./toolchain.mjs";

export const BASELINE_GREEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const machineType = () => `${process.platform}-${process.arch}`;
export const baselineContext = () => `afk/baseline/${machineType()}`;
const describeChecks = (commands, toolchain) =>
  `checks ${createHash("sha256").update(JSON.stringify({ commands, toolchain })).digest("hex").slice(0, 16)}`;

export const isFresh = (at, now = Date.now()) => now - Date.parse(at) < BASELINE_GREEN_MAX_AGE_MS;

export const baselineState = ({ results, skipped = [] }) => {
  if (skipped.length || !results.length) return null;
  if (results.every((result) => result.ok)) return "success";
  const provenRed = results.some((result) => !result.ok && !result.timedOut && result.code > 0);
  return provenRed ? "failure" : null;
};

export const readBaselineRecord = ({ root, sha, commands, toolchain, exec = run }) => {
  if (!toolchain) return null;
  const statuses = restList({
    path: `repos/${CHECKOUT_REPO}/commits/${sha}/statuses`, what: `read the statuses of ${sha.slice(0, 12)}`, exec, cwd: root,
  });
  const newest = statuses.find((status) => status.context === baselineContext());
  if (!newest || newest.description !== describeChecks(commands, toolchain)) return null;
  return { state: newest.state, at: newest.created_at };
};

const hasOrigin = (root) => run("git remote get-url origin", { cwd: root }).status === 0;

export const sharedGreenBaseline = ({ root, sha, commands, toolchain = toolchainVersions({ cwd: root }), exec = run, now = Date.now(), say = () => {} }) => {
  if (!sha || !commands.length || !hasOrigin(root)) return null;
  try {
    const record = readBaselineRecord({ root, sha, commands, toolchain, exec });
    return record?.state === "success" && isFresh(record.at, now) ? { at: record.at, machine: machineType() } : null;
  } catch (error) {
    say(`could not look up a shared baseline record: ${error.message}`);
    return null;
  }
};

export const readRepo = ({ root, exec = run }) => {
  const found = restGet({ path: `repos/${CHECKOUT_REPO}`, what: "read this repository", exec, cwd: root });
  return { fullName: found.full_name, owner: found.owner.login, defaultBranch: found.default_branch };
};

const whyNotRecordable = ({ root, sha, exec }) => {
  const { owner, defaultBranch } = readRepo({ root, exec });
  const branch = encodeURIComponent(defaultBranch);
  const { status } = restGet({
    path: `repos/${CHECKOUT_REPO}/compare/${branch}...${sha}`, what: `compare ${sha.slice(0, 12)} with ${defaultBranch}`, exec, cwd: root,
  });
  if (!["identical", "behind"].includes(status)) return `it is not on ${defaultBranch} at origin`;
  const pulls = restGet({
    path: `repos/${CHECKOUT_REPO}/pulls?state=open&head=${encodeURIComponent(owner)}:${branch}`, what: `list the open PRs from ${defaultBranch}`, exec, cwd: root,
  });
  const pull = pulls.find(({ head }) => head.sha === sha);
  return pull ? `it is the head of PR #${pull.number}` : null;
};

export const recordBaseline = ({ root, sha, commands, results, skipped = [], toolchain = toolchainVersions({ cwd: root }), exec = run, say = () => {} }) => {
  const state = baselineState({ results, skipped });
  if (!state || !sha || !commands.length || !hasOrigin(root)) return null;
  const at = sha.slice(0, 12);
  if (!toolchain) {
    say(`baseline result not recorded on ${at}: this host's toolchain versions could not be read.`);
    return null;
  }
  try {
    const why = whyNotRecordable({ root, sha, exec });
    if (why) {
      say(`baseline result not recorded on ${at}: ${why}.`);
      return null;
    }
    const fields = { state, context: baselineContext(), description: describeChecks(commands, toolchain) };
    const posted = exec(
      `gh api -X POST ${shellQuote(`repos/${CHECKOUT_REPO}/statuses/${sha}`)} ${Object.entries(fields).map(([key, value]) => `-f ${shellQuote(`${key}=${value}`)}`).join(" ")}`,
      { cwd: root },
    );
    if (posted.status !== 0) throw new Error(ghFailure(posted));
    say(`recorded baseline ${state} on ${at} as ${fields.context}.`);
    return state;
  } catch (error) {
    say(`could not record the baseline result on ${at}: ${error.message}`);
    return null;
  }
};
