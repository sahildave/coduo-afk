import { parseYamlSubset } from "./epic-spec.mjs";
import { isStatusFlushCommit, run, shellQuote, validateMergeChecksConfig } from "./lib.mjs";

const CONFIG_PATH = ".afk-setup/config.yaml";
const HAS_MERGE_CHECKS = /^(["']?)mergeChecks\1[ \t]*:/m;
const COMPARE_FILES_LIMIT = 300;
const COMMIT_FILES_LIMIT = 300;
const GH_OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024;
const FAILED_STATES = new Set(["failure", "error"]);

const pass = (evidence) => ({ status: "pass", evidence });
const fail = (evidence) => ({ status: "fail", evidence });
const wait = (evidence) => ({ status: "wait", evidence });

const unreadable = (what, reason) => new Error(`could not read ${what} (${reason})`);

const ghReader = (gh) => {
  const text = (args, what, { missingIsNull = false } = {}) => {
    const { status, stdout, stderr, error } = gh(`gh api ${args.map(shellQuote).join(" ")}`, { maxBuffer: GH_OUTPUT_LIMIT_BYTES });
    if (status === 0) return String(stdout);
    if (missingIsNull && /HTTP 404/.test(stderr ?? "")) return null;
    throw unreadable(what, String(stderr || error?.message || "no answer from gh").trim());
  };
  const json = (args, what) => {
    const body = text(args, what);
    try { return JSON.parse(body); } catch { throw unreadable(what, "gh did not answer with JSON"); }
  };
  const pages = (path, what) => json(["--paginate", "--slurp", `${path}?per_page=100`], what);
  return { text, json, pages };
};

const parseChecks = (body, what) => {
  try {
    const config = parseYamlSubset(body);
    validateMergeChecksConfig(config);
    return Object.values(config.mergeChecks);
  } catch (error) {
    throw unreadable(what, error.message);
  }
};

const namesOf = (files) => files.flatMap(({ filename, previous_filename }) => [filename, previous_filename ?? filename]);

const isListed = (paths) => (file) => paths.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path));

const problemWith = (name, describes, statuses) => {
  const status = statuses.find(({ context }) => context === name);
  if (!status) return { state: "missing", text: `${name}: missing` };
  const said = status.description ? ` ("${status.description}")` : "";
  if (status.state === "pending") return { state: "pending", text: `${name}: pending${said}` };
  if (FAILED_STATES.has(status.state)) return { state: "failed", text: `${name}: failed${said}` };
  if (describes && !(status.description ?? "").includes(describes)) {
    return { state: "partial", text: `${name}: green, but its description${said} lacks "${describes}", so it was not the full run` };
  }
  return null;
};

const unmet = ({ problems, number, run: command, base, branch, found, ciRunning }) => {
  const states = new Set(problems.map(({ state }) => state));
  if (states.has("pending")) return wait(`${found} A run is already going. Wait for it, then merge.`);
  if (ciRunning && !states.has("partial")) return wait(`${found} CI is still running on this PR, and that can be the run that sets them. Wait for it to end.`);
  const look = `Look at \`gh pr checks ${number}\` first: if that run is already going, wait for it.`;
  if (states.has("failed")) {
    const rerun = command ? ` Run it again on this commit only if the code did not cause it: ${command}` : "";
    return fail(`${found} ${look} Otherwise read why it failed. A fix is a new commit, which needs a review and then a new run.${rerun}`);
  }
  if (command) return fail(`${found} ${look} If none is, run this once, wait for it, then merge: ${command}`);
  const start = states.has("missing") ? ` If no run is listed there, merge ${base} into ${branch} and push to start one.` : "";
  return wait(`${found} Wait until \`gh pr checks ${number}\` shows it green, then merge.${start}`);
};

const short = (sha) => sha.slice(0, 12);

const sinceThen = (head) => `, and only the runner's status files changed from there to the head ${short(head)}`;

const runBeforeStatusCommits = ({ head, prCommits, commitAt, runAt }) => {
  let sha = head;
  try {
    for (let left = prCommits - 1; left > 0; left -= 1) {
      const { files, parents } = commitAt(sha);
      if (parents.length !== 1 || files.length >= COMMIT_FILES_LIMIT || !isStatusFlushCommit(namesOf(files))) return null;
      sha = parents[0].sha;
      const found = runAt(sha);
      if (found) return { sha, ...found };
    }
  } catch (error) {
    return { unread: error.message };
  }
  return null;
};

const commitReader = ({ json }, api) => (sha) => json([`${api}/commits/${sha}`], `the files commit ${short(sha)} changed`);

const CHECKS_AT_COMMIT = `query($owner: String!, $name: String!, $sha: GitObjectID!) {
  repository(owner: $owner, name: $name) { object(oid: $sha) { ... on Commit { statusCheckRollup { contexts(first: 100) {
    pageInfo { hasNextPage }
    nodes {
      ... on CheckRun { name status conclusion startedAt checkSuite { workflowRun { event workflow { name } } } }
      ... on StatusContext { context state }
    }
  } } } } }
}`;

const startOf = ({ startedAt }) => (startedAt ? Date.parse(startedAt) : Infinity);

const latestRuns = (nodes) => {
  const latest = new Map();
  for (const node of nodes) {
    const workflow = node.checkSuite?.workflowRun;
    const key = JSON.stringify([node.context ?? null, node.name ?? null, workflow?.workflow?.name ?? null, workflow?.event ?? null]);
    if (!latest.has(key) || startOf(node) > startOf(latest.get(key))) latest.set(key, node);
  }
  return [...latest.values()];
};

const ciChecksAt = ({ json }, repo) => (sha) => {
  const what = `the checks of ${short(sha)}`;
  const [owner, name] = repo.split("/");
  const answer = json(["graphql", "-f", `owner=${owner}`, "-f", `name=${name}`, "-f", `sha=${sha}`, "-f", `query=${CHECKS_AT_COMMIT}`], what);
  const commit = answer.data?.repository?.object;
  if (!commit) throw unreadable(what, "GitHub does not know the commit");
  const contexts = commit.statusCheckRollup?.contexts;
  if (contexts?.pageInfo.hasNextPage) throw unreadable(what, "it has more than 100");
  return latestRuns(contexts?.nodes ?? []).map((node) => ({
    name: node.context ?? node.name,
    state: node.state ?? (node.status === "COMPLETED" ? node.conclusion : node.status),
  }));
};

export const checkStates = (checks) => checks.map(({ state }) => String(state ?? "").toUpperCase());

export const noCheckRan = (states) => states.every((state) => state === "SKIPPED" || state === "NEUTRAL");

export const ciBeforeStatusCommits = ({ repo, number, headChecks, gh = run }) => {
  try {
    const reader = ghReader(gh);
    const api = `repos/${repo}`;
    const pull = reader.json([`${api}/pulls/${number}`], `PR ${number}`);
    const head = pull.head.sha;
    const checksAt = ciChecksAt(reader, repo);
    const earlier = runBeforeStatusCommits({
      head,
      prCommits: pull.commits,
      commitAt: commitReader(reader, api),
      runAt: (sha) => {
        const checks = checksAt(sha);
        return noCheckRan(checkStates(checks)) ? null : { checks };
      },
    });
    return {
      checks: earlier?.checks ?? headChecks,
      where: earlier?.checks ? ` at ${short(earlier.sha)}${sinceThen(head)}` : "",
      unread: earlier?.unread ? `. It ${earlier.unread}, so no earlier run was counted` : "",
    };
  } catch (error) {
    return { checks: headChecks, where: "", unread: `. It could not look for an earlier run: ${error.message}` };
  }
};

const readMergeChecks = ({ repo, number, head, gh, ciRunning }) => {
  const reader = ghReader(gh);
  const { text, json, pages } = reader;
  const api = `repos/${repo}`;
  const configName = `${CONFIG_PATH} on the default branch of ${repo}`;
  const config = text(["-H", "Accept: application/vnd.github.raw+json", `${api}/contents/${CONFIG_PATH}`], configName, { missingIsNull: true });
  if (config === null || !HAS_MERGE_CHECKS.test(config)) return pass(`no \`mergeChecks\` in ${configName}`);

  const pull = json([`${api}/pulls/${number}`], `the base branch of PR ${number}`);
  const base = pull.base.ref;
  if (base !== pull.base.repo.default_branch) return pass(`${base} is not the default branch, so \`mergeChecks\` does not apply`);

  const checks = parseChecks(config, configName);
  const branch = pull.head.ref;
  const runFor = (check) => check.run?.replaceAll("<branch>", () => branch);
  const needsPaths = checks.some(({ paths }) => paths);
  const changed = needsPaths ? namesOf(pages(`${api}/pulls/${number}/files`, `the changed files of PR ${number}`).flat()) : [];
  const needed = checks.filter(({ paths }) => !paths || changed.some(isListed(paths)));
  if (needed.length === 0) return pass("no check in `mergeChecks` applies to the files this PR changes");

  const onPaths = needed.filter(({ paths }) => paths);
  if (onPaths.length > 0) {
    const gained = json([`${api}/compare/${head}...${base}`], `what ${base} gained since ${branch} left it`).files;
    for (const check of onPaths) {
      const moved = namesOf(gained).find(isListed(check.paths));
      if (!moved && gained.length < COMPARE_FILES_LIMIT) continue;
      const command = runFor(check);
      const earlier = needed.slice(0, needed.indexOf(check)).flatMap((other) => other.statuses);
      const waitFirst = earlier.length > 0 ? `wait for ${earlier.join(", ")} to be green, ` : "";
      const why = moved ? `it lacks commits on ${base} that touch ${moved}` : `${base} gained ${COMPARE_FILES_LIMIT} files or more since it left`;
      return fail(`${branch} is out of date: ${why}, and ${check.statuses.join(", ")} must pass on the two together. In this order: merge ${base} into ${branch}, push, get the new head reviewed with /coduo-land-pr ${number}, ${waitFirst}then ${command ? `run this once: ${command}` : `wait for ${check.statuses.join(", ")}`}`);
    }
  }

  const statusesByCommit = new Map();
  const statusesAt = (sha) => {
    if (!statusesByCommit.has(sha)) {
      statusesByCommit.set(sha, pages(`${api}/commits/${sha}/status`, `the commit statuses of ${short(sha)}`).flatMap((page) => page.statuses));
    }
    return statusesByCommit.get(sha);
  };
  const commitAt = commitReader(reader, api);
  const greenAt = new Map();
  const countGreen = (check, sha) => greenAt.set(sha, [...(greenAt.get(sha) ?? []), ...check.statuses]);
  for (const check of needed) {
    const names = check.statuses.join(", ");
    const problemsAt = (sha) => check.statuses.map((name) => problemWith(name, check.describes, statusesAt(sha))).filter(Boolean);
    const problems = problemsAt(head);
    if (problems.length === 0) {
      countGreen(check, head);
      continue;
    }
    const onlyMissing = problems.every(({ state }) => state === "missing");
    const runAt = (sha) => {
      const found = problemsAt(sha);
      return found.length === 0 || found.some(({ state }) => state !== "missing") ? { problems: found } : null;
    };
    const earlier = onlyMissing ? runBeforeStatusCommits({ head, prCommits: pull.commits, commitAt, runAt }) : null;
    if (earlier?.problems?.length === 0) {
      countGreen(check, earlier.sha);
      continue;
    }
    if (earlier?.problems?.some(({ state }) => state === "pending")) {
      return wait(`${earlier.problems.map(({ text: said }) => said).join("; ")} at ${short(earlier.sha)}${sinceThen(head)}, so that run counts. Wait for it, then merge.`);
    }
    const unread = earlier?.unread ? ` It ${earlier.unread}, so no earlier run was counted.` : "";
    const found = `its head commit ${short(head)} needs ${names} green, and a run on an earlier commit counts only if nothing but the runner's status files changed since. ${problems.map(({ text: said }) => said).join("; ")}.${unread}`;
    return unmet({ problems, number, run: runFor(check), base, branch, found, ciRunning });
  }
  return pass([...greenAt].map(([sha, names]) => `${names.join(", ")} green at ${short(sha)}${sha === head ? "" : sinceThen(head)}`).join("; "));
};

export const evaluateMergeChecks = ({ repo, number, head, gh = run, ciRunning = false }) => {
  try {
    return readMergeChecks({ repo, number, head, gh, ciRunning });
  } catch (error) {
    return fail(`${error.message}, so it could not confirm the checks this merge needs. Fix that, then merge again.`);
  }
};

export const mergeChecksGuard = ({ review, ci, ...pr }) => {
  const name = "merge-checks";
  const result = evaluateMergeChecks({ ...pr, ciRunning: ci.status === "wait" });
  if (result.status === "pass" || review.status === "pass") return { name, ...result };
  return { name, ...wait(`not all met, but ${review.name} comes first: the next step is named once the head is reviewed`) };
};
