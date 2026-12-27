import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { run, shellQuote } from "./lib.mjs";
import { LANE_SUBJECT, MERGE_SUBJECT, STATUS_SUBJECT } from "./take-over.mjs";

const GIT_LOG_MAX_BUFFER = 64 * 1024 * 1024;
const RENDERED_COMMITS = 20;

export const passFileName = (name, pass) => name.replace(/(\.[^.]+)$/, `-${pass}$1`);

export const keptPasses = (dir, name) => {
  if (!existsSync(dir)) return [];
  const [stem, extension] = [name.slice(0, name.lastIndexOf(".")), name.slice(name.lastIndexOf("."))];
  return readdirSync(dir)
    .filter((file) => file.startsWith(`${stem}-`) && file.endsWith(extension))
    .map((file) => file.slice(stem.length + 1, -extension.length))
    .filter((number) => /^[1-9]\d*$/.test(number))
    .map(Number)
    .sort((a, b) => a - b);
};

const keepReportFromBeforeNumbering = (dir, names) => {
  for (const name of names) {
    if (existsSync(resolve(dir, name))) copyFileSync(resolve(dir, name), resolve(dir, passFileName(name, 1)));
  }
};

export const startPass = (dir, names) => {
  const [report] = names;
  if (!keptPasses(dir, report).length) keepReportFromBeforeNumbering(dir, names);
  return (keptPasses(dir, report).at(-1) ?? 0) + 1;
};

const RUNNER_SUBJECTS = [
  STATUS_SUBJECT,
  /^afk: record ledger entries$/,
  /^afk: sweep run artefacts for epic /,
  /^fix: closeout findings for #/,
];
const LANE_SUBJECTS = [LANE_SUBJECT, /^unverified work of task /];

const isRunnerCommit = ({ subject, parents, onBranchItself }) =>
  RUNNER_SUBJECTS.some((pattern) => pattern.test(subject))
  || (parents.length > 1 && MERGE_SUBJECT.test(subject))
  || (!onBranchItself && LANE_SUBJECTS.some((pattern) => pattern.test(subject)));

export const commitsLandedSince = ({ root, since, head, exec = run }) => {
  if (!since || !head) return null;
  const log = (args) => {
    const result = exec(`git log ${args} ${shellQuote(`${since}..${head}`)}`, { cwd: root, maxBuffer: GIT_LOG_MAX_BUFFER });
    if (result.error || result.status !== 0)
      throw new Error(`git log ${since}..${head} failed: ${String(result.stderr || result.error?.message || "").trim()}`);
    return result.stdout.split("\n").filter(Boolean);
  };
  try {
    const branchItself = new Set(log("--first-parent --format=%H"));
    const commits = log("--reverse --format='%H%x09%P%x09%s'")
      .map((line) => {
        const [sha, parents, ...subject] = line.split("\t");
        return { sha, parents: parents.split(" "), subject: subject.join("\t"), onBranchItself: branchItself.has(sha) };
      })
      .filter((commit) => !isRunnerCommit(commit))
      .map(({ sha, subject }) => ({ sha, subject }));
    return { since, commits };
  } catch (error) {
    return { since, commits: null, problem: error.message };
  }
};

export const renderLandedSince = (landed) => {
  if (!landed) return null;
  const since = `\`${String(landed.since).slice(0, 12)}\``;
  if (!landed.commits) return `_Commits since the previous pass (${since}) could not be listed: ${landed.problem}._`;
  if (!landed.commits.length) return `_No commits but the runner's own since the previous pass (${since})._`;
  const unlisted = landed.commits.length - RENDERED_COMMITS;
  return [
    `Commits since the previous pass (${since}) that are not the runner's own:`,
    "",
    ...landed.commits.slice(0, RENDERED_COMMITS)
      .map(({ sha, subject }) => `- \`${sha.slice(0, 12)}\` \`${subject.replaceAll("`", "'")}\``),
    ...(unlisted > 0 ? [`- and ${unlisted} more, in the pass's report file`] : []),
  ].join("\n");
};
