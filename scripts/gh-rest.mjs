import { run, shellQuote } from "./lib.mjs";

const OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024;
const PAGE_SIZE = 100;
export const CHECKOUT_REPO = "{owner}/{repo}";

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

export const readPrComments = ({ repo, number, exec = run, cwd }) => {
  const pull = restGet({ path: `repos/${repo}/pulls/${number}`, what: `read PR #${number}`, exec, cwd });
  const comments = restList({ path: `repos/${repo}/issues/${number}/comments`, what: `read the comments on PR #${number}`, exec, cwd });
  return { number: pull.number, headRefOid: pull.head.sha, comments: comments.map(({ body }) => ({ body: body ?? "" })) };
};

export const postIssueComment = ({ repo = CHECKOUT_REPO, number, path, exec = run, cwd }) =>
  exec(`gh api -X POST ${shellQuote(`repos/${repo}/issues/${number}/comments`)} -F ${shellQuote(`body=@${path}`)} --jq .html_url`, inDir(cwd));

export const editIssueComment = ({ repo = CHECKOUT_REPO, commentId, path, exec = run, cwd }) =>
  exec(`gh api -X PATCH ${shellQuote(`repos/${repo}/issues/comments/${commentId}`)} -F ${shellQuote(`body=@${path}`)} --jq .html_url`, inDir(cwd));
