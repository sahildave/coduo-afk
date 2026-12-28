import { run, shellQuote } from "./lib.mjs";

const OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024;
const PAGE_SIZE = 100;
export const CHECKOUT_REPO = "{owner}/{repo}";
const CHECKOUT_REPO_PATH = `repos/${CHECKOUT_REPO}`;

const inDir = (cwd) => (cwd ? { cwd } : {});
export const ghFailure = (result) => (result.stderr || result.stdout || result.error?.message || "").trim();

export const restGet = ({ path, what, exec = run, cwd }) => {
  const result = exec(`gh api ${shellQuote(path)}`, { ...inDir(cwd), maxBuffer: OUTPUT_LIMIT_BYTES });
  if (result.error || result.status !== 0) throw new Error(`gh could not ${what}: ${ghFailure(result)}`);
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`gh could not ${what}: it returned something that is not JSON`);
  }
};

export const restList = ({ path, what, exec = run, cwd }) => {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const found = restGet({ path: `${path}?per_page=${PAGE_SIZE}&page=${page}`, what, exec, cwd });
    if (!Array.isArray(found)) throw new Error(`gh could not ${what}: GitHub did not answer with a list`);
    rows.push(...found);
    if (found.length < PAGE_SIZE) return rows;
  }
};

export const readReleases = ({ repo, exec = run, cwd }) =>
  restList({ path: `repos/${repo}/releases`, what: `read ${repo}'s releases`, exec, cwd }).map((row) => {
    if (typeof row?.tag_name !== "string") throw new Error(`gh could not read ${repo}'s releases: one has no tag`);
    return { tag: row.tag_name, publishedAt: row.published_at ?? null, prerelease: row.prerelease === true, draft: row.draft === true };
  });

export const readPrComments = ({ repo, number, exec = run, cwd }) => {
  const pull = restGet({ path: `repos/${repo}/pulls/${number}`, what: `read PR #${number}`, exec, cwd });
  const comments = restList({ path: `repos/${repo}/issues/${number}/comments`, what: `read the comments on PR #${number}`, exec, cwd });
  return { number: pull.number, headRefOid: pull.head.sha, comments: comments.map(({ body }) => ({ body: body ?? "" })) };
};

export const postIssueComment = ({ repo = CHECKOUT_REPO, number, path, exec = run, cwd }) =>
  exec(`gh api -X POST ${shellQuote(`repos/${repo}/issues/${number}/comments`)} -F ${shellQuote(`body=@${path}`)} --jq .html_url`, inDir(cwd));

export const editIssueComment = ({ repo = CHECKOUT_REPO, commentId, path, exec = run, cwd }) =>
  exec(`gh api -X PATCH ${shellQuote(`repos/${repo}/issues/comments/${commentId}`)} -F ${shellQuote(`body=@${path}`)} --jq .html_url`, inDir(cwd));

const pagedRows = ({ path, query = "", key, what, exec, cwd }) => {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const found = restGet({ path: `${path}?${query}per_page=${PAGE_SIZE}&page=${page}`, what, exec, cwd });
    const list = found?.[key];
    if (!Array.isArray(list) || !Number.isInteger(found.total_count)) throw new Error(`gh could not ${what}: GitHub did not answer with ${key}`);
    rows.push(...list);
    if (rows.length >= found.total_count) return rows;
    if (list.length === 0) throw new Error(`gh could not ${what}: GitHub listed ${rows.length} of ${found.total_count}`);
  }
};

const startedAt = (row) => (row.started_at ? Date.parse(row.started_at) : Infinity);

const latestPerWorkflow = (runs, workflowOf) => {
  const latest = new Map();
  for (const row of runs) {
    const workflow = workflowOf.get(row.check_suite?.id) ?? null;
    const key = JSON.stringify([row.name, workflow?.name ?? null, workflow?.event ?? null]);
    if (!latest.has(key) || startedAt(row) > startedAt(latest.get(key))) latest.set(key, row);
  }
  return [...latest.values()];
};

const runState = ({ status, conclusion }) => String(status === "completed" ? conclusion ?? "" : status ?? "").toUpperCase();

export const readChecksAt = ({ repo, sha, exec = run, cwd }) => {
  const what = `read the checks on ${String(sha).slice(0, 12)}`;
  const runs = pagedRows({ path: `repos/${repo}/commits/${sha}/check-runs`, key: "check_runs", what, exec, cwd });
  const statuses = pagedRows({ path: `repos/${repo}/commits/${sha}/status`, key: "statuses", what, exec, cwd });
  const workflowRuns = runs.length
    ? pagedRows({ path: `repos/${repo}/actions/runs`, query: `head_sha=${sha}&`, key: "workflow_runs", what, exec, cwd })
    : [];
  const workflowOf = new Map(workflowRuns.map((run) => [run.check_suite_id, { name: run.name, event: run.event }]));
  return [
    ...latestPerWorkflow(runs, workflowOf).map((row) => ({ name: row.name, state: runState(row) })),
    ...statuses.map((row) => ({ name: row.context, state: String(row.state ?? "").toUpperCase() })),
  ];
};

const asAuthor = (row) => ({ author: { login: row.user?.login ?? "unknown" }, authorAssociation: row.author_association });

export const readPullRequest = ({ repo, number, exec = run, cwd }) => {
  const pull = restGet({ path: `repos/${repo}/pulls/${number}`, what: `read ${repo}#${number}`, exec, cwd });
  const reviews = restList({ path: `repos/${repo}/pulls/${number}/reviews`, what: `read the reviews on ${repo}#${number}`, exec, cwd });
  const comments = restList({ path: `repos/${repo}/issues/${number}/comments`, what: `read the comments on ${repo}#${number}`, exec, cwd });
  return {
    number: pull.number,
    url: pull.html_url,
    state: pull.merged_at ? "MERGED" : String(pull.state ?? "").toUpperCase(),
    isDraft: Boolean(pull.draft),
    title: pull.title,
    body: pull.body ?? "",
    baseRefName: pull.base.ref,
    headRefName: pull.head.ref,
    headRefOid: pull.head.sha,
    isCrossRepository: pull.head.repo?.full_name !== pull.base.repo.full_name,
    author: { login: pull.user?.login ?? "unknown" },
    reviews: reviews.map((row) => ({ ...asAuthor(row), state: row.state, body: row.body ?? "", submittedAt: row.submitted_at })),
    comments: comments.map((row) => ({ ...asAuthor(row), body: row.body ?? "", createdAt: row.created_at })),
  };
};

export const mergeCommand = ({ repo, number, method, head }) =>
  `gh api -X PUT ${shellQuote(`repos/${repo}/pulls/${number}/merge`)} -f ${shellQuote(`merge_method=${method}`)} -f ${shellQuote(`sha=${head}`)}`;

export const recentMergeCommits = ({ repo, count, exec = run, cwd }) => {
  const pulls = restGet({ path: `repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=${PAGE_SIZE}`, what: "read the last closed PRs", exec, cwd });
  if (!Array.isArray(pulls)) throw new Error("gh could not read the last closed PRs: GitHub did not answer with a list");
  return pulls.filter((pull) => pull.merged_at && pull.merge_commit_sha).slice(0, count).map((pull) => {
    let commit;
    try {
      commit = restGet({ path: `repos/${repo}/commits/${pull.merge_commit_sha}`, what: `read the merge commit of #${pull.number}`, exec, cwd });
    } catch {
      return { number: pull.number, mergeCommit: { messageHeadline: "", parents: { totalCount: 0 } } };
    }
    return { number: pull.number, mergeCommit: { messageHeadline: String(commit.commit?.message ?? "").split("\n")[0], parents: { totalCount: commit.parents?.length ?? 0 } } };
  });
};

export const readRepoName = ({ exec = run, cwd }) => restGet({ path: CHECKOUT_REPO_PATH, what: "name the current repo", exec, cwd }).full_name;

export const readPullHead = ({ repo, number, exec = run, cwd }) => restGet({ path: `repos/${repo}/pulls/${number}`, what: `re-read PR #${number}'s head`, exec, cwd }).head.sha;

export const readMergeResult = ({ repo, number, exec = run, cwd }) => {
  const pull = restGet({ path: `repos/${repo}/pulls/${number}`, what: `read PR #${number} after the merge`, exec, cwd });
  return { mergeSha: pull.merged_at ? pull.merge_commit_sha : null, mergedAt: pull.merged_at ?? null };
};

export const readIssueBody = ({ repo, number, exec = run, cwd }) => restGet({ path: `repos/${repo}/issues/${number}`, what: `read #${number}`, exec, cwd }).body ?? "";

const failed = (result) => result.error || result.status !== 0;

export const markReady = ({ repo, number, exec = run, cwd }) => {
  const viaCli = exec(`gh pr ready ${number} --repo ${shellQuote(repo)}`, inDir(cwd));
  if (!failed(viaCli)) return;
  const viaRest = exec(`gh api -X POST ${shellQuote(`repos/${repo}/pulls/${number}/ccr/ready_for_review`)}`, inDir(cwd));
  if (failed(viaRest)) throw new Error(`gh could not mark PR #${number} ready: ${ghFailure(viaCli)}; over REST: ${ghFailure(viaRest)}`);
};

export const commentOn = ({ repo, number, body, exec = run, cwd }) =>
  exec(`gh api -X POST ${shellQuote(`repos/${repo}/issues/${number}/comments`)} -f ${shellQuote(`body=${body}`)}`, inDir(cwd));

export const closeIssue = ({ repo, number, comment, exec = run, cwd }) => {
  const read = exec(`gh api ${shellQuote(`repos/${repo}/issues/${number}`)}`, { ...inDir(cwd), maxBuffer: OUTPUT_LIMIT_BYTES });
  if (failed(read)) return read;
  let issue;
  try {
    issue = JSON.parse(read.stdout);
  } catch {
    return { status: 1, stdout: "", stderr: `#${number} did not read as JSON` };
  }
  if (issue.state === "closed") return { status: 0, stdout: "", stderr: "", alreadyClosed: true };
  const commented = commentOn({ repo, number, body: comment, exec, cwd });
  if (failed(commented)) return commented;
  return exec(`gh api -X PATCH ${shellQuote(`repos/${repo}/issues/${number}`)} -f state=closed -f state_reason=completed`, inDir(cwd));
};
