import { infisicalBlocker } from "./infisical.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  EpicSpecError,
  findEpicBlocks,
  formatGraphMetrics,
  graphMetrics,
  parseEpicBlock,
  validateEpicSpec,
} from "./epic-spec.mjs";
import { configPath, currentRepo, DEFAULT_PROTECTED_EDITS, dirtyTreeLines, headSha, isMainModule, isProtectedPath, loadConfig, loadConfigAt, normalizeId, parseStatusPaths, run, shellQuote } from "./lib.mjs";
import { createEpicWorktree, epicWorktree, liveEpics, sharedBuildPaths } from "./worktree.mjs";
import { preflightConfigErrors, supabaseJourneyBlockers } from "./scheduler.mjs";
import {
  buildForecast,
  renderForecast,
  renderParked,
  renderStop,
  unattendedVerdict,
  withReviewStops,
} from "./forecast.mjs";
import { childLints, epicLints, sectionNamed } from "./criteria-lints.mjs";
import { mergeDelegations } from "./merge-guards.mjs";
import { readReleases, restGet, restList } from "./gh-rest.mjs";
import { configuredLaunchStatus, deriveLaunchStatus, renderLaunchStatus } from "./launch-status.mjs";
import { renderTakeOver, takeOverEpic } from "./take-over.mjs";
import { routingConfigWarning } from "./builder-routing.mjs";
import { TIER_MODELS, TIERS } from "./tiers.mjs";

export class EpicBridgeError extends Error {
  constructor(errors) {
    super(errors.map((error) => error.message).join("\n"));
    this.name = "EpicBridgeError";
    this.errors = errors;
  }
}

const byIssueNumber = (a, b) => {
  const left = Number(a);
  const right = Number(b);
  if (Number.isInteger(left) && Number.isInteger(right)) return left - right;
  return a < b ? -1 : a > b ? 1 : 0;
};

const braceAlternatives = (glob) => {
  const [, before, options, after] = /^(.*?)\{([^{}]*)\}(.*)$/.exec(glob) ?? [];
  return options === undefined
    ? [glob]
    : options.split(",").flatMap((option) => braceAlternatives(`${before}${option.trim()}${after}`));
};

const expandBraces = (text) => text.replace(/`([^`\n]*\{[^`\n]*)`/g, (_, glob) =>
  braceAlternatives(glob).map((path) => `\`${path}\``).join(" "));

const QUOTED_OR_BARE_TOKEN = /`([^`\n]*)`|(?<!\S)([\w.][^\s`]*)/g;
const PATTERN_CHARACTERS_ONLY = /^[\w./+*?[\]()$@~-]+$/;
const STARTS_LIKE_A_PATTERN = /^[\w.*[(]/;
const CUT_BY_CHECK_PATHS = /[*?[\]()$@~]/;
const WHOLE_FOLDER = /\/(?:\*\*)?$/;
const BOLD_CLOSER = /[^/*]\*\*$/;
const LEADING_QUOTED_LIST = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?((?:`[^`\n]+`[ \t,;]*(?:(?:and|or)[ \t]+)?)+)/gm;
const ROOT_NAME = /^[\w.*][\w.*-]*$/;

const isCutPattern = (path) => path.includes("/") && PATTERN_CHARACTERS_ONLY.test(path) && STARTS_LIKE_A_PATTERN.test(path)
  && CUT_BY_CHECK_PATHS.test(path.replace(WHOLE_FOLDER, "")) && !BRANCH_SHAPED.test(path);

const splitCutPatterns = (text) => {
  const patterns = [];
  const rest = text.replace(QUOTED_OR_BARE_TOKEN, (whole, quoted, bare) => {
    if (bare && BOLD_CLOSER.test(bare)) return whole;
    const path = (quoted?.trim() ?? bare.replace(/[.,;:]+$/, "")).replace(/^\.\//, "");
    if (!isCutPattern(path)) return whole;
    patterns.push(path);
    return " ";
  });
  return { patterns, rest };
};

const leadingRootNames = (text) => [...text.matchAll(LEADING_QUOTED_LIST)]
  .flatMap(([, list]) => [...list.matchAll(/`([^`]+)`/g)].map(([, name]) => name.trim()))
  .filter((name) => ROOT_NAME.test(name) && !ALTERNATIVE_WORDS.has(name.toLowerCase()));

const withZeroDepth = (pattern) => {
  const at = pattern.indexOf("**/");
  if (at === -1) return [pattern];
  const head = pattern.slice(0, at);
  return withZeroDepth(pattern.slice(at + 3)).flatMap((tail) => [`${head}**/${tail}`, `${head}${tail}`]);
};

const allowedBy = (path) => {
  const folder = path.replace(WHOLE_FOLDER, "");
  const namesFilesOnly = folder === path && /[*?]/.test(path.split("/").at(-1));
  return withZeroDepth(folder).flatMap((pattern) => (namesFilesOnly ? [pattern] : [pattern, `${pattern}/**`]));
};

export const ticketPaths = (body) => {
  const text = expandBraces(sectionNamed(body, "allowed paths") ?? "");
  const { patterns, rest } = splitCutPatterns(text);
  const declared = [...new Set([...checkPaths(rest, { declared: true }), ...patterns, ...leadingRootNames(text)])].sort();
  return declared.length && !declared.includes("**") ? declared.flatMap(allowedBy) : ["**"];
};

const withLaneChecks = (checks, spec) => [...new Set([...(checks ?? []), ...(spec.laneChecks ?? [])])];

export const epicToDag = (spec, issues, config, epic = {}) => {
  const byNumber = new Map(
    (issues ?? []).map((issue) => [normalizeId(issue.number), issue]),
  );
  const ids = Object.keys(spec.tasks ?? {}).sort(byIssueNumber);
  const errors = [];
  const fail = (code, taskId, message) => errors.push({ code, taskId, message });

  const tasks = ids.map((id) => {
    const entry = spec.tasks[id] ?? {};
    const issue = byNumber.get(id);
    if (!issue) {
      fail(
        "no_child_issue",
        id,
        `task ${id}: no child issue #${id} was fetched for this epic — the block names a task the epic does not own`,
      );
    }
    const checks = withLaneChecks(Array.isArray(entry.checks) ? entry.checks : config?.defaultChecks, spec);
    if (!checks.length && config !== null) {
      fail(
        "ungateable",
        id,
        `task ${id}: no \`checks:\` on the task and .afk-setup/config.yaml's \`defaultChecks\` supplies none — nothing would verify this lane`,
      );
    }
    return {
      id,
      title: issue?.title ?? "",
      body: issue?.body ?? "",
      dependsOn: (entry.depends_on ?? []).map(normalizeId),
      checks,
      allowedPaths: ["**"],
      ticketPaths: ticketPaths(issue?.body),
      ...(entry.gate === "before" ? { humanGated: true } : {}),
      ...(entry.gate === "after" ? { gateAfter: true } : {}),
      ...(entry.tier ? { tier: entry.tier } : {}),
    };
  });

  if (errors.length > 0) throw new EpicBridgeError(errors);
  return {
    epic: { id: normalizeId(epic.number ?? epic.id), title: epic.title ?? null },
    branch: spec.branch ?? null,
    tasks,
  };
};

export const rootWidth = (dag) =>
  (dag?.tasks ?? []).filter((task) => (task.dependsOn ?? []).length === 0).length;

export const effectiveMaxParallel = (config, spec, dag) => {
  if (!config) return null;
  const configured = Number(config.maxParallel) || 1;
  const capped = Number(spec?.max_parallel);
  if (Number.isInteger(capped) && capped > 0) return Math.min(configured, capped);
  const cores = cpus().length || configured;
  return Math.max(configured, Math.min(rootWidth(dag), cores));
};

const shapeOf = (dag) =>
  (dag?.tasks ?? [])
    .map((task) => ({
      id: normalizeId(task.id),
      dependsOn: [...(task.dependsOn ?? [])].map(normalizeId).sort(byIssueNumber),
      humanGated: Boolean(task.humanGated),
      ...(task.gateAfter ? { gateAfter: true } : {}),
    }))
    .sort((a, b) => byIssueNumber(a.id, b.id));

export const graphShapeHash = (dag) =>
  createHash("sha256").update(JSON.stringify(shapeOf(dag))).digest("hex");

export const addedTasksOnly = ({ recorded, recordedHash, current }) => {
  if (graphShapeHash(recorded) !== recordedHash) return null;
  const known = new Set(shapeOf(recorded).map((task) => task.id));
  const survivors = (current?.tasks ?? []).filter((task) => known.has(normalizeId(task.id)));
  if (graphShapeHash({ tasks: survivors }) !== recordedHash) return null;
  return shapeOf(current).map((task) => task.id).filter((id) => !known.has(id));
};

export const describeShapeChange = (before, after) => {
  const left = new Map(shapeOf(before).map((task) => [task.id, task]));
  const right = new Map(shapeOf(after).map((task) => [task.id, task]));
  const lines = [];
  const list = (ids) => (ids.length > 0 ? ids.join(", ") : "nothing");
  for (const id of [...left.keys()].sort(byIssueNumber)) {
    if (!right.has(id)) {
      lines.push(
        `task ${id} is no longer in the epic — it was closed, unlinked, or removed from the \`afk:\` block mid-run`,
      );
    }
  }
  for (const id of [...right.keys()].sort(byIssueNumber)) {
    if (!left.has(id)) {
      lines.push(`task ${id} was added to the epic after this run started`);
      continue;
    }
    const was = left.get(id);
    const now = right.get(id);
    if (was.dependsOn.join(",") !== now.dependsOn.join(",")) {
      lines.push(
        `task ${id} now depends on ${list(now.dependsOn)} (was ${list(was.dependsOn)})`,
      );
    }
    if (was.humanGated !== now.humanGated) {
      lines.push(
        now.humanGated
          ? `task ${id} is now human-gated (\`gate: before\`), and was not`
          : `task ${id} is no longer human-gated, and was`,
      );
    }
    if (Boolean(was.gateAfter) !== Boolean(now.gateAfter)) {
      lines.push(
        now.gateAfter
          ? `task ${id} now waits for acceptance (\`gate: after\`), and did not`
          : `task ${id} no longer waits for acceptance, and did`,
      );
    }
  }
  return lines;
};

const epicIssue = ({ number, title, state, body }) => ({ number, title, state: state.toUpperCase(), body: body ?? "" });

export const fetchEpic = ({ repo, number, exec = run }) => {
  const [owner, name] = String(repo).split("/");
  if (!owner || !name) throw new Error(`--repo must be <owner>/<name>, got "${repo}"`);
  const path = `repos/${owner}/${name}/issues/${number}`;
  const issue = restGet({ path, what: `read ${repo}#${number}`, exec });
  if (issue.pull_request) throw new Error(`no issue ${repo}#${number}: it is a pull request`);
  const children = restList({ path: `${path}/sub_issues`, what: `read ${repo}#${number}'s sub-issues`, exec });
  return { ...epicIssue(issue), children: children.map(epicIssue) };
};

export const branchStatusOf = ({ root, branch, baseBranch = "main", exec = run }) => {
  const ref = `refs/heads/${branch}`;
  const head = exec(`git rev-parse --verify --quiet ${shellQuote(ref)}`, { cwd: root });
  if (head.status !== 0 || !head.stdout.trim()) return { exists: false };
  const sha = head.stdout.trim().slice(0, 7);
  const merged = exec(
    `git merge-base --is-ancestor ${shellQuote(baseBranch)} ${shellQuote(branch)}`,
    { cwd: root },
  );
  return { exists: true, divergent: merged.status !== 0, sha };
};

const ORIGIN_LOOKUP_TIMEOUT_MS = 30_000;
const REF_NOT_FOUND = 2;

export const branchElsewhere = ({ root, branch, epicId, savedStateRerun, exec = run }) => {
  if (branchStatusOf({ root, branch, exec }).exists) return null;
  if (exec("git remote get-url origin", { cwd: root }).status !== 0) return null;
  const asked = exec(`GIT_TERMINAL_PROMPT=0 git ls-remote --exit-code origin ${shellQuote(`refs/heads/${branch}`)}`, { cwd: root, timeout: ORIGIN_LOOKUP_TIMEOUT_MS });
  if (asked.status === REF_NOT_FOUND) return null;
  if (asked.status !== 0)
    return `cannot tell whether \`${branch}\` is already on origin: ${(asked.stderr || asked.error?.message || "").trim()}. Rerun when origin answers.`;
  const fetchBranch = `\`git fetch origin ${shellQuote(`${branch}:${branch}`)}\``;
  const missing = `\`${branch}\` is on origin but not in this clone`;
  if (savedStateRerun)
    return `${missing}. Its saved run state is here, so get the branch first: run ${fetchBranch}, ${savedStateRerun}.`;
  return [
    `${missing}, and neither this checkout nor the epic's own worktree has saved run state for epic #${epicId}. Pick the case that fits:`,
    `  - No run ever started: run ${fetchBranch}, then rerun.`,
    "  - The run is in another clone or on another machine: continue it there. Fetching the branch here would rebuild its finished tickets.",
    `  - The run's state is lost: rerun with \`--take-over\` to keep the finished tickets that are on origin and build the rest. Or, to start over, run \`git push origin --delete ${shellQuote(branch)}\`, then rerun. That closes its pull request and discards its commits, and the new run opens no other: open one by hand once the run has pushed.`,
  ].join("\n");
};

const quotePaths = (paths) => paths.map((path) => `\`${path}\``).join(", ");

const CRITERIA_HEADING = /^[ \t]*(?:#{1,6}[ \t]*|\*\*)(?:acceptance criteria|done when)\b/im;
const DANGLING_BOLD_CLOSER = /^\*+/;

export const criteriaSection = (body) => {
  const text = String(body ?? "");
  const start = text.match(CRITERIA_HEADING);
  if (!start) return null;
  const rest = text.slice(start.index + start[0].length);
  const next = rest.match(/^[ \t]*#{1,6}[ \t]/m);
  const section = next ? rest.slice(0, next.index) : rest;
  return section.replace(DANGLING_BOLD_CLOSER, "").trim() ? section : null;
};

export const protectedPathsNamed = (text, protectedEdits = DEFAULT_PROTECTED_EDITS) => {
  const named = new Set();
  for (const token of String(text ?? "").match(/[\w.][\w./-]*/g) ?? []) {
    const path = token.replace(/[.,;:)]+$/, "");
    if (!isProtectedPath(path)) continue;
    const keys = protectedEdits?.[path];
    if (Array.isArray(keys) && keys.length) continue;
    named.add(path);
  }
  return [...named].sort();
};

export const escapeHatchBullets = (criteria) =>
  String(criteria ?? "")
    .split("\n")
    .filter((line) => /^(?:[-*+]|\d+[.)])[ \t]+\S/.test(line))
    .filter((line) => /(?:^|[^\w`])or(?:$|[^\w`])/i.test(line.replace(/`[^`]*`/g, " ")))
    .map((line) => line.trim());

const SOURCE_EXTENSION =
  /\.(?:js|mjs|cjs|jsx|ts|tsx|json|md|ya?ml|toml|rs|py|go|rb|sh|css|scss|html|sql)$/i;

const normalizePath = (token) => token.replace(/^\.\//, "").replace(/\/+$/, "");

const BRANCH_SHAPED = /^(?:origin|upstream|refs|feat|feature|fix|hotfix|chore|salvage|afk)\//;

const WORD_SEGMENTS = /^(?:\d+|[A-Z][a-z]+)(?:\/(?:\d+|[A-Z][a-z]+))+$/;

const ALTERNATIVE_WORDS = new Set([
  "null", "empty", "undefined", "none", "true", "false", "yes", "no", "on", "off",
  "and", "or", "local", "dev", "development", "staging", "stage", "prod",
  "production", "preview", "read", "write", "get", "set", "open", "closed",
  "enabled", "disabled", "success", "failure", "light", "dark",
]);
const isAlternatives = (path) => path.split("/").every((segment) => ALTERNATIVE_WORDS.has(segment));

const SELF_CLOSING_TAGS = new Set(["br", "hr", "img", "input", "meta", "link", "wbr", "col", "area", "base", "embed", "source", "track", "param"]);

const SWIFT_FILE = /[^/]\.swift$/i;
const SWIFT_NAME_GLOB = /^\*[\w+*-]*\.swift/i;

const STANDS_ALONE_BEFORE = /(?:^|[\s(["',])$/;
const STANDS_ALONE_AFTER = /^(?:$|[\s)\]"',.;:])/;
const ENDS_ITS_PHRASE = /^[ \t]*(?:$|[\n\r)\]"',.;:])/;
const NAMED_FILE = /[^/]\.[A-Za-z]\w*$/;
const FOLDER_WITH_CAPITALS = /^[a-z0-9._-]+\/.*[A-Z]/;

const isUnquotedPath = (token, before, after) => token.includes("/")
  && STANDS_ALONE_BEFORE.test(before) && STANDS_ALONE_AFTER.test(after)
  && (token.endsWith("/") || NAMED_FILE.test(token) || (FOLDER_WITH_CAPITALS.test(token) && ENDS_ITS_PHRASE.test(after)));

const LOWERCASE_PATH = /^[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;

export const checkPaths = (command, { declared = false } = {}) => {
  const text = String(command ?? "");
  const found = new Set();
  for (const match of text.matchAll(declared ? /[\w.][\w./+-]*/g : /[\w.][\w./-]*/g)) {
    const token = match[0].replace(/[.,;:)]+$/, "");
    const before = text[match.index - 1] ?? "";
    const after = text[match.index + token.length] ?? "";
    const path = normalizePath(token);
    if (!path || BRANCH_SHAPED.test(`${path}/`)) continue;
    if (before === "@" || before === "\\") continue;
    const folder = path.includes("/") && before !== "/"
      && ((token.endsWith("/") && after === "*") || (before === "`" && after === "`" && (token.endsWith("/") || !isAlternatives(path.toLowerCase()))));
    const globTail = /\*\/?$/.test(text.slice(0, match.index));
    if (declared && (folder || (SWIFT_FILE.test(path) && !globTail))) {
      found.add(path);
      continue;
    }
    if (declared && path.includes("/") && SWIFT_NAME_GLOB.test(text.slice(match.index + token.length))) {
      found.add(path.slice(0, path.lastIndexOf("/")));
      continue;
    }
    if (declared && !isAlternatives(path.toLowerCase())
      && isUnquotedPath(token, before, text.slice(match.index + token.length))) {
      found.add(path);
      continue;
    }
    if (WORD_SEGMENTS.test(path)) continue;
    const base = path.split("/").at(-1);
    if (SOURCE_EXTENSION.test(base)) {
      if (!base.startsWith(".") || base.slice(1).includes(".")) found.add(path);
      continue;
    }
    if (token.startsWith("./")) {
      found.add(path);
      continue;
    }
    if (!path.includes("/")) {
      if (token.endsWith("/") && before !== "<" && before !== "/" && !SELF_CLOSING_TAGS.has(path)
        && (after === "*" || after === "`")) found.add(path);
      continue;
    }
    if (LOWERCASE_PATH.test(path) && !isAlternatives(path)) found.add(path);
  }
  return [...found].sort();
};

const pathsOverlap = (a, b) =>
  a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

const REPO_WIDE = new Set(["**", ".", "./", "/", "*"]);

export const epicScopeClashes = (mine, others) => {
  const ours = (mine ?? []).filter(Boolean);
  if (ours.length === 0) return [];
  const oursWide = ours.some((path) => REPO_WIDE.has(path));
  const clashes = [];
  for (const other of others ?? []) {
    const theirs = (other?.paths ?? []).filter(Boolean);
    if (theirs.length === 0) continue;
    const repoWide = oursWide || theirs.some((path) => REPO_WIDE.has(path));
    const shared = repoWide
      ? [...theirs].sort()
      : ours.filter((path) => theirs.some((owned) => pathsOverlap(path, owned))).sort();
    if (shared.length === 0) continue;
    clashes.push({
      id: normalizeId(other.id),
      branch: other.branch ?? null,
      root: other.root ?? null,
      paths: shared,
      repoWide,
    });
  }
  return clashes;
};

export const epicModifiedPaths = (epic) => {
  const body = String(epic?.body ?? "");
  const prose = findEpicBlocks(body).reduce(
    (text, block) => text.split(block.content).join("\n"),
    body,
  );
  const paths = new Set(checkPaths(prose));
  for (const child of epic?.children ?? []) {
    for (const path of checkPaths(child?.body ?? "")) paths.add(path);
  }
  return [...paths].sort();
};

export const unrelatedChecks = (dag, modifiedPaths) => {
  const modified = modifiedPaths ?? [];
  if (modified.length === 0) return [];
  const covers = (path) => modified.some((owned) => pathsOverlap(path, owned));
  const byCommand = new Map();
  for (const task of dag?.tasks ?? []) {
    const named = (task?.checks ?? [])
      .map((command) => ({ command, paths: checkPaths(command) }))
      .filter((gate) => gate.paths.length > 0);
    if (named.length === 0) continue;
    if (named.some((gate) => gate.paths.some(covers))) continue;
    for (const gate of named) {
      const entry = byCommand.get(gate.command) ?? { ...gate, taskIds: [] };
      entry.taskIds.push(normalizeId(task.id));
      byCommand.set(gate.command, entry);
    }
  }
  return [...byCommand.values()];
};

const declaredPaths = (spec, children) =>
  [...new Set(Object.keys(spec.tasks ?? {}).flatMap((id) => ticketPaths(children.get(id)?.body ?? "")))];

const noReleaseReader = () => {
  throw new Error("validate was given no way to read them");
};

const baselineNotInLanes = (dag, config) => {
  const inLanes = new Set((dag?.tasks ?? []).flatMap((task) => task.checks));
  return (config?.baselineChecks ?? []).filter((command) => !inLanes.has(command));
};

export const validateEpic = ({ epic, config, branchStatus, liveEpics = [], hasFeatureMap = true, root = null, releases = noReleaseReader }) => {
  const errors = [];
  const warnings = [];
  const report = {
    ok: false,
    epic: { id: normalizeId(epic.number), title: epic.title ?? null },
    branch: null,
    spec: null,
    dag: null,
    graph: "",
    metrics: null,
    graphShapeHash: null,
    forecast: null,
    effectiveMaxParallel: null,
    errors,
    warnings,
  };
  if (!config) {
    warnings.push({
      code: "no_config",
      taskId: null,
      message:
        "no .afk-setup/config.yaml in this project — validating the epic only. `afk epic` needs one to know how this stack is verified.",
    });
  } else if (!config.roles || Object.keys(config.roles).length === 0) {
    warnings.push({
      code: "no_roles",
      taskId: null,
      message:
        ".afk-setup/config.yaml has no `roles:` block — every lane runs with no skill grounding, "
        + "and a model that is not told which skills exist invents names that fail silently. "
        + "Run `afk stack detect` for a proposal.",
    });
  }

  if (!hasFeatureMap) {
    warnings.push({
      code: "no_feature_map",
      taskId: null,
      message:
        "no docs/feature-map.md (or <dir>/docs/feature-map.md) — the verifier runs no journey proofs "
        + "and cannot check that the headless core and its map change together. See docs/headless-core.md.",
    });
  }

  for (const message of preflightConfigErrors(config))
    errors.push({ code: "preflight_config", taskId: null, message });
  if (root && config)
    for (const message of supabaseJourneyBlockers({ config, root }))
      errors.push({ code: "supabase_not_started", taskId: null, message });

  let spec;
  try {
    spec = parseEpicBlock(epic.body ?? "");
  } catch (error) {
    if (!(error instanceof EpicSpecError)) throw error;
    errors.push({ code: "parse", taskId: null, message: error.message });
    return report;
  }
  report.spec = spec;
  report.branch = spec.branch ?? null;

  const schema = validateEpicSpec(spec);
  errors.push(...schema.errors);
  warnings.push(...schema.warnings);
  const routingWarning = routingConfigWarning(config);
  if (routingWarning) warnings.push({ code: "routing_config", taskId: null, message: routingWarning });

  if (errors.length > 0) return report;

  const children = new Map(
    (epic.children ?? []).map((child) => [normalizeId(child.number), child]),
  );
  const lintConfig = config && { ...config, defaultChecks: withLaneChecks(config.defaultChecks, spec) };
  for (const id of Object.keys(spec.tasks ?? {}).sort(byIssueNumber)) {
    const child = children.get(id);
    if (!child) {
      errors.push({
        code: "no_child_issue",
        taskId: id,
        message: `task ${id}: #${id} is not a sub-issue of epic #${epic.number} (its sub-issues are ${[...children.keys()].sort(byIssueNumber).join(", ") || "none"})`,
      });
    } else if (String(child.state).toUpperCase() !== "OPEN") {
      errors.push({
        code: "child_closed",
        taskId: id,
        message: `task ${id}: #${id} is ${String(child.state).toLowerCase()}, not open — a closed issue is not runnable work`,
      });
    }
    const criteria = child ? criteriaSection(child.body) : null;
    const edits = config?.protectedEdits;
    const required = criteria ? protectedPathsNamed(criteria, edits) : [];
    const remedy = "Rewrite the ticket, or allow the edit in `protectedEdits` in .afk-setup/config.yaml.";
    if (required.length) {
      errors.push({
        code: "unsatisfiable_criterion",
        taskId: id,
        message: `task ${id}: #${id}'s acceptance criteria name ${quotePaths(required)}, which the runner reverts under every lane — a builder cannot satisfy that, and the revert is recorded rather than raised. ${remedy}`,
      });
    }
    if (child && criteria === null) {
      errors.push({
        code: "no_acceptance_criteria",
        taskId: id,
        message: `task ${id}: #${id} states no acceptance criteria — the closeout verifier has nothing to check the diff against and reviews it against itself. Give #${id} an \`## Acceptance criteria\` section, or a \`**Done when**\` line.`,
      });
    }
    const hatches = criteria ? escapeHatchBullets(criteria) : [];
    if (hatches.length) {
      warnings.push({
        code: "criterion_escape_hatch",
        taskId: id,
        message: `#${id} has ${hatches.length === 1 ? "a criterion that offers" : `${hatches.length} criteria that offer`} a choice: ${hatches.map((bullet) => `"${bullet}"`).join("; ")}. #169 read "accepted with a stated reason or avoided by design"; the lane took the second branch, shipped a comment-only diff plus a test pinning the bug as correct, and passed every gate honestly. Fine if both branches are really acceptable — otherwise say which one, or name something mechanical the diff must show.`,
      });
    }
    const mentioned = (child ? protectedPathsNamed(child.body, edits) : []).filter((path) => !required.includes(path));
    if (mentioned.length) {
      warnings.push({
        code: "protected_path_named",
        taskId: id,
        message: `#${id} mentions ${quotePaths(mentioned)}, which a builder may not edit. Harmless if the ticket only points at it; if the work needs that edit, no lane can do it. ${remedy}`,
      });
    }
    if (child) {
      const lints = childLints({ id, body: child.body, task: spec.tasks[id], config: lintConfig });
      errors.push(...lints.errors);
      warnings.push(...lints.warnings);
    }
  }
  for (const id of [...children.keys()].sort(byIssueNumber)) {
    if (!Object.hasOwn(spec.tasks ?? {}, id)) {
      warnings.push({
        code: "child_not_in_block",
        taskId: id,
        message: `#${id} is a sub-issue of this epic but is not in the \`afk:\` block — it will not be run`,
      });
    }
  }
  const lints = epicLints({ epic, spec, config });
  errors.push(...lints.errors);
  warnings.push(...lints.warnings);

  if (report.branch) {
    const status = branchStatus(report.branch);
    if (status.exists && status.divergent) {
      errors.push({
        code: "branch_divergent",
        taskId: null,
        message: `branch \`${report.branch}\` already exists at ${status.sha} with divergent history — it is not a descendant of the base branch. Rename the epic's branch or delete that one.`,
      });
    } else if (status.exists) {
      warnings.push({
        code: "branch_exists",
        taskId: null,
        message: `branch \`${report.branch}\` already exists at ${status.sha} and is a descendant of the base — this run will resume on it`,
      });
    }
  }

  try {
    report.metrics = graphMetrics(spec);
    report.graph = formatGraphMetrics(report.metrics);
  } catch (error) {
    if (!(error instanceof EpicSpecError)) throw error;
    errors.push({ code: "graph", taskId: null, message: error.message });
    return report;
  }

  const launch = deriveLaunchStatus({ releases, paths: declaredPaths(spec, children) });
  report.forecast = buildForecast({ spec, launch });
  const staleStatus = configuredLaunchStatus(config, launch);
  if (staleStatus) {
    warnings.push({
      code: "launch_status_disagrees",
      taskId: null,
      message: `.afk-setup/config.yaml says \`launchStatus: ${staleStatus}\`, but the derived launch status is ${renderLaunchStatus(launch)}. The derived status is used. \`launchStatus\` is deprecated: delete the key.`,
    });
  }

  try {
    report.dag = epicToDag(spec, epic.children ?? [], config, epic);
    report.graphShapeHash = graphShapeHash(report.dag);
  } catch (error) {
    if (!(error instanceof EpicBridgeError)) throw error;
    for (const entry of error.errors) {
      if (!errors.some((seen) => seen.code === entry.code && seen.taskId === entry.taskId)) {
        errors.push(entry);
      }
    }
  }

  const modified = epicModifiedPaths(epic);
  for (const gate of unrelatedChecks(report.dag, modified)) {
    const shown = modified.slice(0, 6);
    const more = modified.length - shown.length;
    warnings.push({
      code: "checks_unrelated",
      taskId: null,
      message: `\`${gate.command}\` gates ${gate.taskIds.length === 1 ? "task" : "tasks"} ${gate.taskIds.join(", ")} and exercises ${quotePaths(gate.paths)}, which this epic never names as work — its tickets name ${quotePaths(shown)}${more > 0 ? ` and ${more} more` : ""}. That gate is green before the run starts, so passing it says nothing about the change. Give the tasks their own \`checks:\` in the epic's \`afk:\` block, or point \`defaultChecks\` in .afk-setup/config.yaml at what this epic touches.`,
    });
  }

  const lateGates = report.dag ? baselineNotInLanes(report.dag, config) : [];
  if (lateGates.length) {
    warnings.push({
      code: "baseline_not_in_lanes",
      taskId: null,
      message: `${quotePaths(lateGates)} ${lateGates.length === 1 ? "is" : "are"} in \`baselineChecks\` but in no task's checks, so a lane that breaks ${lateGates.length === 1 ? "it" : "one"} finds out only after its build is done. Fine for a slow suite. If this epic is about what the command measures, add it to \`laneChecks:\` in the epic's \`afk:\` block.`,
    });
  }

  report.modifiedPaths = modified;
  for (const clash of epicScopeClashes(modified, liveEpics)) {
    const where = clash.branch ? ` on \`${clash.branch}\`` : "";
    warnings.push({
      code: "epic_scope_clash",
      taskId: null,
      message: `epic #${clash.id} is running right now against this clone${where} and ${
        clash.repoWide
          ? `claims the whole repository (${quotePaths(clash.paths)})`
          : `its tickets also name ${quotePaths(clash.paths)}`
      }, which this epic's tickets name too. Scope is enforced per file and never per key or per region inside one, so a lane here and a lane there will edit that file on two branches and the merge is the first thing that notices. Run these epics one after the other, or narrow one of them off ${quotePaths(clash.paths.slice(0, 3))}. If that run is already over, archive its \`.afk/state.json\`${clash.root ? ` under ${clash.root}` : ""}.`,
    });
  }

  const effective = effectiveMaxParallel(config, spec, report.dag);
  const cores = cpus().length;
  const configured = config ? Number(config.maxParallel) || 1 : null;
  if (effective && effective > configured) {
    warnings.push({
      code: "parallelism_raised",
      taskId: null,
      message: `maxParallel raised from ${configured} to ${effective} for this run: ${rootWidth(report.dag)} tasks have no dependencies, so ${configured} would idle a ready lane for nothing. Capped at this machine's ${cores} cores. Set \`max_parallel\` in the epic's \`afk:\` block to hold it down.`,
    });
  }
  if (effective && cores && effective > cores) {
    warnings.push({
      code: "over_subscribed",
      taskId: null,
      message: `effective maxParallel ${effective} exceeds this machine's ${cores} cores — every lane is a full agent, so they will contend rather than run in parallel`,
    });
  }

  report.effectiveMaxParallel = effective;
  report.ok = errors.length === 0;
  return report;
};

export const tierLine = (spec) => {
  const tasks = spec?.tasks ?? {};
  const ids = Object.keys(tasks).sort(byIssueNumber);
  if (!ids.length) return null;
  const named = TIERS.map((tier) => [tier, ids.filter((id) => tasks[id]?.tier === tier)]).filter(([, list]) => list.length);
  const unset = ids.filter((id) => !TIERS.includes(tasks[id]?.tier));
  const parts = named.map(([tier, list]) => `${tier} on ${TIER_MODELS[tier].model}: ${list.join(", ")}`);
  if (unset.length) parts.push(`${named.length ? "unset" : "none set"}, the implementer's default: ${unset.join(", ")}`);
  return `Tiers: ${parts.join("; ")}`;
};

export const renderValidation = (report, { unattended = false } = {}) => {
  const lines = [
    `Epic #${report.epic.id}${report.epic.title ? ` — ${report.epic.title}` : ""}`,
  ];
  if (report.branch) lines.push(`Branch: ${report.branch}`);
  if (report.effectiveMaxParallel !== null) {
    lines.push(`Max parallel: ${report.effectiveMaxParallel}`);
  }
  if (report.graph) {
    lines.push("", `Graph (${report.metrics.total} tasks):`, report.graph);
    const deepest = Math.max(...report.metrics.rows.map((row) => row.depth));
    lines.push(`Depth: ${deepest}`);
  }
  const tiers = tierLine(report.spec);
  if (tiers) lines.push(tiers);
  if (report.forecast) {
    lines.push("", ...renderForecast(report.forecast, { epicId: report.epic.id, unattended }));
  }
  if (report.warnings.length > 0) {
    lines.push("", `Warnings (${report.warnings.length}):`);
    for (const warning of report.warnings) {
      lines.push(`  - ${warning.taskId ? `[${warning.taskId}] ` : ""}${warning.message}`);
    }
  }
  if (report.errors.length > 0) {
    lines.push("", `Errors (${report.errors.length}):`);
    for (const error of report.errors) {
      lines.push(`  ✗ ${error.taskId ? `[${error.taskId}] ` : ""}${error.message}`);
    }
    lines.push("", "VALIDATE: refused. Nothing was created.");
  } else {
    lines.push("", "VALIDATE: ok. Nothing was created.");
  }
  return lines.join("\n");
};

const usage = `Usage:
  node scripts/epic.mjs validate <issue> [--repo=<owner/name>] [--json] [--plan-review] [--unattended]
  node scripts/epic.mjs epic <issue> [--repo=<owner/name>] [--base=<branch>]
                                     [--runtime=direct|herdr] [--instructions=<text>]
                                     [--task=<id>] [--accept=<id>[,<id>] [--force | --delegated]]
                                     [--delegate=<id>[,<id>] --delegate-condition="<text>"
                                      [--delegate-evidence=walkthrough]] [--waive-user-facing="<reason>"]
                                     [--unattended] [--take-over]

  --unattended   refuse unless the plan review passes and every stop in the
                 stop forecast has an answer in the afk: block's \`stops:\`.

  --take-over    continue an epic whose machine is gone, from its branch on origin.
  --task=<id>    release that one \`gate: before\` gate and run only it. The
                 epic is re-fetched and re-validated first; see cliEpic.
  --accept=<id>  accept a \`gate: after\` task, so the epic may close on it.
                 Refused unless the newest closeout review ran at the branch head.
  --force        with --accept: accept without that review.
  --delegated    with --accept: accept on the delegate's behalf, only for a gate
                 delegated at launch and only when every merge guardrail passes.
  --delegate=<id> let the delegate accept that \`gate: after\` task under
                 --delegate-condition. Recorded at launch; a restart may add one,
                 never change one.`;

export const parseDelegateFlags = (flag, args) => {
  const ids = (flag("delegate") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  const condition = flag("delegate-condition");
  const evidence = flag("delegate-evidence");
  const waiver = flag("waive-user-facing");
  if (!ids.length && (condition !== null || evidence !== null)) {
    return { error: "--delegate-condition and --delegate-evidence need --delegate=<id>" };
  }
  if (args.includes("--delegate")) return { error: "--delegate needs a task id: --delegate=<id>[,<id>]" };
  return {
    delegations: ids.map((id) => ({ id: normalizeId(id), condition: condition ?? "", evidence: evidence ?? null })),
    waiver,
    acceptDelegated: args.includes("--delegated"),
  };
};

export const featureMapExists = (root) => {
  if (existsSync(resolve(root, "docs", "feature-map.md"))) return true;
  return readdirSync(root, { withFileTypes: true }).some(
    (entry) => entry.isDirectory() && existsSync(resolve(root, entry.name, "docs", "feature-map.md")),
  );
};

const readConfig = (root) => {
  if (!existsSync(configPath(root))) return null;
  return loadConfig(root);
};

export const withCommittedBaselineTimeout = ({ config, runRoot, branch, say = console.log }) => {
  let committed;
  try {
    committed = loadConfigAt(runRoot, headSha(runRoot))?.baselineTimeoutMs;
  } catch (error) {
    say(`EPIC: could not read .afk-setup/config.yaml on ${branch} (${error.message}); keeping this checkout's baselineTimeoutMs.`);
    return config;
  }
  if (committed == null || committed === config.baselineTimeoutMs) return config;
  say(`EPIC: baselineTimeoutMs is ${committed}, as committed on ${branch}.`);
  return { ...config, baselineTimeoutMs: committed };
};

const tookOverHere = (root, epicId) => [root, epicWorktree(root, epicId)].some((checkout) => {
  try {
    const state = JSON.parse(readFileSync(resolve(checkout, ".afk", "state.json"), "utf8"));
    return Boolean(state.takenOver) && normalizeId(state.epic?.id) === normalizeId(epicId);
  } catch {
    return false;
  }
});

export const loadReport = ({ root, repo, number, baseBranch, bodyPath, takeOver = false }) => {
  const fetched = fetchEpic({ repo, number });
  const epic = bodyPath
    ? { ...fetched, body: readFileSync(resolve(root, bodyPath), "utf8") }
    : fetched;
  const config = readConfig(root);
  const baseMayHaveMoved = takeOver || tookOverHere(root, number);
  return {
    epic,
    config,
    report: validateEpic({
      epic,
      config,
      branchStatus: (branch) => {
        const status = branchStatusOf({ root, branch, baseBranch });
        return baseMayHaveMoved ? { ...status, divergent: false } : status;
      },
      liveEpics: liveEpics({ root, exclude: number }),
      hasFeatureMap: featureMapExists(root),
      root,
      releases: () => readReleases({ repo, cwd: root }),
    }),
  };
};

const startedTasks = (root) => {
  try {
    const state = JSON.parse(readFileSync(resolve(root, ".afk", "state.json"), "utf8"));
    return new Set(
      Object.entries(state?.tasks ?? {})
        .filter(([, task]) => (task?.lifecycle ?? "pending") !== "pending")
        .map(([id]) => normalizeId(id)),
    );
  } catch {
    return new Set();
  }
};

export const planReview = async ({ root, runRoot = root, started = startedTasks(runRoot), config, epic, report, instructions, runDir, quiet, repo, exec }) => {
  const { planReviewStorePath, renderPlanReview, runPlanReview } = await import("./plan-review.mjs");
  const outcome = await runPlanReview({
    root,
    config: config ?? {},
    epic: { ...report.epic, body: epic.body ?? "" },
    dag: report.dag,
    metrics: report.metrics,
    customInstructions: instructions ?? null,
    started,
    runDir,
    storePath: planReviewStorePath({ repo, epicId: report.epic.id }),
    ...(exec ? { exec } : {}),
  });
  if (!quiet) console.log(renderPlanReview(outcome));
  const before = report.forecast.stops.length;
  report.forecast = withReviewStops(report.forecast, { spec: report.spec, findings: outcome.findings });
  const raised = report.forecast.stops.slice(before);
  if (raised.length && !quiet) {
    console.log(
      [
        "Stop forecast, with the stops the plan review raised:",
        ...raised.map((stop) => renderStop(stop, report.forecast.parked.total)),
        renderParked(report.forecast),
      ].join("\n"),
    );
  }
  return outcome;
};

const cliValidate = async ({ root, repo, number, baseBranch, json, bodyPath, review, unattended = false }) => {
  const { epic, config, report } = loadReport({ root, repo, number, baseBranch, bodyPath });
  if (!json) console.log(renderValidation(report, { unattended }));
  const outcome =
    review && report.ok
      ? await planReview({
          root,
          config,
          epic,
          report,
          quiet: json,
          runDir: mkdtempSync(join(tmpdir(), `afk-plan-review-${number}-`)),
          repo,
        })
      : null;
  if (outcome) report.planReview = outcome;
  const verdict = unattended
    ? unattendedVerdict({ report, review: outcome, reviewAtLaunch: !review, infisical: infisicalBlocker({ config, dag: report.dag, cwd: root }) })
    : null;
  if (verdict) report.unattended = verdict;
  if (json) console.log(JSON.stringify(report, null, 2));
  else if (verdict) console.log(verdict.line);
  if (verdict && !verdict.ok) return 1;
  return report.ok && (!outcome || outcome.ok) ? 0 : 1;
};

const cliEpic = async ({
  root,
  repo,
  number,
  baseBranch,
  runtime,
  instructions,
  bodyPath,
  explicitTaskId = null,
  accept = [],
  acceptForce = false,
  acceptDelegated = false,
  delegations = [],
  userFacingWaiver = null,
  useWorktree = false,
  restart = null,
  unattended = false,
  takeOver = false,
}) => {
  const { epic, config, report } = loadReport({ root, repo, number, baseBranch, bodyPath, takeOver });
  console.log(renderValidation(report, { unattended }));
  if (!report.ok) {
    console.error("EPIC: validation failed; no branch, worktree or state was created.");
    return 1;
  }
  if (!config) {
    console.error(
      `EPIC: no .afk-setup/config.yaml at ${configPath(root)} — it says how this stack is verified and the runner will not guess.`,
    );
    return 1;
  }

  const explicit = explicitTaskId ? normalizeId(explicitTaskId) : null;
  {
    const checked = mergeDelegations({
      dag: report.dag,
      supplied: delegations,
      waiver: userFacingWaiver,
      inLane: process.env.RUNNER_TASK_ID ?? null,
    });
    if (!checked.ok) {
      console.error(`EPIC: ${checked.reason}. Nothing was created.`);
      return 1;
    }
  }
  if (explicit && !report.dag.tasks.some((task) => task.id === explicit)) {
    console.error(
      `EPIC: --task=${explicit} is not a task in epic #${report.epic.id} (${report.dag.tasks.map((task) => task.id).join(", ")}). Nothing was created.`,
    );
    return 1;
  }

  {
    const { herdrRefusal } = await import("./auto.mjs");
    const refusal = herdrRefusal({ runtime, config });
    if (refusal) {
      console.error(`EPIC: ${refusal} Nothing was created.`);
      return 1;
    }
  }

  const { exitAfterFatal, restartAfterFatal, restartBudget } = await import("./restart.mjs");
  try {
    restartBudget(config);
  } catch (error) {
    console.error(`EPIC: ${error.message} Nothing was created.`);
    return 1;
  }

  const runRoot = useWorktree ? epicWorktree(root, report.epic.id) : root;
  if (!useWorktree || existsSync(runRoot)) {
    const dirty = parseStatusPaths(run("git status --porcelain -z", { cwd: runRoot }).stdout);
    if (dirty.length) {
      for (const line of dirtyTreeLines(dirty, "EPIC", "Nothing was created."))
        console.error(line);
      return 1;
    }
  }

  const { prMode, PR_EACH, PR_OFF, ensureDraftPr, persistPrDelivery, readRunState, renderPrOutcome } = await import("./pr.mjs");
  let pr;
  try {
    pr = prMode(config);
  } catch (error) {
    console.error(`EPIC: ${error.message} Nothing was created.`);
    return 1;
  }

  const { epicOf } = await import("./ps.mjs");
  const holdsThisRun = (checkout) => epicOf(readRunState(checkout)) === report.epic.id;
  const ownWorktree = epicWorktree(root, report.epic.id);
  const stateRoot = [runRoot, root, ownWorktree].find(holdsThisRun);
  const savedStateRerun = stateRoot === undefined
    ? null
    : stateRoot === ownWorktree
      ? `run \`git -C ${shellQuote(ownWorktree)} checkout ${shellQuote(report.branch)}\`, then rerun with \`--worktree\``
      : useWorktree ? "then rerun without `--worktree`" : "then rerun";
  let takenOver = null;
  if (takeOver && stateRoot) {
    console.log(`EPIC: --take-over has nothing to do: this run's saved state is in ${stateRoot}.`);
  } else if (takeOver) {
    takenOver = takeOverEpic({ root, branch: report.branch, dag: report.dag, baseBranch });
    if (!takenOver.ok) {
      console.error(`EPIC: ${takenOver.reason} Nothing was created.`);
      return 1;
    }
    for (const line of renderTakeOver({ ...takenOver, dag: report.dag, branch: report.branch })) console.log(line);
  }
  const elsewhere = pr === PR_OFF || takenOver ? null : branchElsewhere({ root, branch: report.branch, epicId: report.epic.id, savedStateRerun });
  if (elsewhere) {
    console.error(`EPIC: ${elsewhere} Nothing was created.`);
    return 1;
  }

  for (const found of sharedBuildPaths(root)) {
    console.error(
      `EPIC: warning — ${found.file} sets ${found.key} = "${found.value}", which resolves to ${found.resolved},`
      + ' outside every worktree\'s private parent. Each lane and epic worktree would build into that one directory,'
      + ' sharing cargo\'s build lock. Make it relative to the checkout by one level (e.g. "../target") or per-lane.',
    );
  }

  {
    const { probeDashboardPort, resolveDashboardPort } = await import("./dashboard-process.mjs");
    const { port, explicit } = resolveDashboardPort({ root: runRoot });
    try {
      const found = await probeDashboardPort({
        root: runRoot,
        port,
        attempts: explicit ? 1 : undefined,
      });
      console.log(
        `EPIC: dashboard port ${found.port}${found.existing ? " (already serving this checkout)" : ""}.`,
      );
    } catch (error) {
      console.error(`EPIC: ${error.message} Nothing was created.`);
      return 1;
    }
  }

  {
    const outcome = await planReview({
      root,
      runRoot,
      ...(takenOver ? { started: new Set(Object.keys(takenOver.tasks)) } : {}),
      config,
      epic,
      report,
      instructions,
      runDir: resolve(root, ".afk", "plan-review", String(report.epic.id)),
      repo,
    });
    if (!outcome.ok) {
      console.error(
        `EPIC: plan review refused — ${outcome.message.replace(/\.$/, "")}. No branch, worktree or pull request was created.`,
      );
      return 1;
    }
    if (unattended) {
      const verdict = unattendedVerdict({
        report, review: outcome, nothing: "No branch, worktree or pull request was created.",
        infisical: infisicalBlocker({ config, dag: report.dag, cwd: root }),
      });
      (verdict.ok ? console.log : console.error)(verdict.line);
      if (!verdict.ok) return 1;
    }
  }

  const branch = report.branch;
  const status = branchStatusOf({ root, branch, baseBranch });
  if (!status.exists) {
    const created = run(
      `git branch ${shellQuote(branch)} ${shellQuote(takenOver?.head ?? baseBranch)}`,
      { cwd: root },
    );
    if (created.status !== 0) {
      console.error(`EPIC: cannot create branch ${branch}: ${created.stderr.trim()}`);
      return 1;
    }
    console.log(`EPIC: created ${branch} from ${takenOver?.age ? "origin" : baseBranch}.`);
  }
  let worktreeSetup = config.worktreeSetup;
  if (useWorktree) {
    try {
      const made = createEpicWorktree({ root, branch, epicId: report.epic.id });
      worktreeSetup = made.worktreeSetup;
      console.log(
        `EPIC: ${made.reused ? "reusing" : "created"} the epic worktree at ${made.worktree}`
        + ` on ${branch}; ${root} is untouched.`,
      );
    } catch (error) {
      console.error(`EPIC: ${error.message}`);
      return 1;
    }
  } else {
    const checkout = run(`git checkout ${shellQuote(branch)}`, { cwd: root });
    if (checkout.status !== 0) {
      console.error(`EPIC: cannot check out ${branch}: ${checkout.stderr.trim()}`);
      return 1;
    }
  }

  const { initialRunState, runAuto } = await import("./auto.mjs");
  if (pr === PR_EACH) {
    const prOutcome = ensureDraftPr({
      root: runRoot,
      repo,
      branch,
      baseBranch,
      epic: report.epic,
      dag: report.dag,
      state: takenOver ? initialRunState(report.dag, takenOver) : readRunState(runRoot),
    });
    const prLog = renderPrOutcome(prOutcome);
    if (prLog) console.log(prLog);
    persistPrDelivery(runRoot, prOutcome, { mode: pr });
  }

  try {
    return await runAuto({
      config: { ...withCommittedBaselineTimeout({ config, runRoot, branch }), worktreeSetup, maxParallel: report.effectiveMaxParallel },
      dag: report.dag,
      root: runRoot,
      baseBranch: branch,
      runtime,
      epic: { id: report.epic.id, title: report.epic.title },
      graphShapeHash: report.graphShapeHash,
      forecast: report.forecast,
      customInstructions: instructions,
      explicitTaskId: explicit,
      claimedPaths: report.modifiedPaths ?? [],
      accept,
      acceptForce,
      acceptDelegated,
      delegations,
      userFacingWaiver,
      epicBase: baseBranch,
      autoRestarted: Boolean(restart),
      takenOver,
    });
  } catch (error) {
    if (error?.fatal) {
      try {
        restartAfterFatal({ root: runRoot, config, fatal: error.fatal, attempt: restart?.attempt ?? 0 });
      } catch (restartError) {
        console.error(`EPIC: the auto-restart failed: ${restartError.message}`);
      } finally {
        exitAfterFatal();
      }
    }
    throw error;
  }
};

const ISSUE_NUMBER_ARG = /^#?\d+$/;

const main = async () => {
  const args = process.argv.slice(2);
  const positional = args.filter((arg) => !arg.startsWith("--"));
  const [mode] = positional;
  const rawNumber = positional.slice(1).find((arg) => ISSUE_NUMBER_ARG.test(arg));
  const flag = (name) => {
    const hit = args.find((arg) => arg.startsWith(`--${name}=`));
    if (hit !== undefined) return hit.slice(name.length + 3);
    const at = args.indexOf(`--${name}`);
    if (at !== -1 && args[at + 1] && !args[at + 1].startsWith("--")) return args[at + 1];
    return null;
  };
  const root = process.cwd();
  const number = normalizeId(String(rawNumber ?? "").replace(/^#/, ""));
  if (!["validate", "epic"].includes(mode) || !/^\d+$/.test(number ?? "")) {
    console.error(usage);
    process.exit(1);
  }
  const repo = flag("repo") ?? currentRepo(root);
  if (!repo) {
    console.error(
      "EPIC: cannot tell which repository this is. Pass --repo=<owner/name>.",
    );
    process.exit(1);
  }
  const baseBranch = flag("base") || "main";
  const restartModule = mode === "epic" ? await import("./restart.mjs") : null;
  const restart = restartModule?.takeRestartEnv() ?? null;
  if (restart) {
    const refusal = await restartModule.awaitPredecessor({
      pid: restart.predecessor,
      waitMs: Number(process.env.AFK_RESTART_WAIT_MS) || undefined,
    });
    if (refusal) {
      console.error(`EPIC: ${refusal}.`);
      restartModule.recordStop(restart.root, `restart ${restart.attempt} did not start: ${refusal}`, { notifyFatal: true });
      process.exitCode = 1;
      return;
    }
  }
  const delegate = mode === "epic" ? parseDelegateFlags(flag, args) : {};
  if (delegate.error) {
    console.error(`EPIC: ${delegate.error}.`);
    process.exitCode = 1;
    return;
  }
  let fatal = false;
  try {
    process.exitCode =
      mode === "validate"
        ? await cliValidate({
            root,
            repo,
            number,
            baseBranch,
            bodyPath: flag("epic-body"),
            json: args.includes("--json"),
            review: args.includes("--plan-review"),
            unattended: args.includes("--unattended"),
          })
        : await cliEpic({
            root,
            repo,
            number,
            baseBranch,
            runtime: flag("runtime"),
            instructions: flag("instructions"),
            bodyPath: flag("epic-body"),
            explicitTaskId: flag("task"),
            accept: (flag("accept") ?? "")
              .split(",")
              .map((id) => id.trim())
              .filter(Boolean),
            acceptForce: args.includes("--force"),
            acceptDelegated: delegate.acceptDelegated,
            delegations: delegate.delegations,
            userFacingWaiver: delegate.waiver,
            useWorktree: args.includes("--worktree"),
            restart,
            unattended: args.includes("--unattended"),
            takeOver: args.includes("--take-over"),
          });
  } catch (error) {
    fatal = Boolean(error?.fatal);
    console.error(`${mode === "validate" ? "VALIDATE" : "EPIC"}: ${error.message}`);
    process.exitCode = 1;
  }
  if (restart && process.exitCode && !fatal) {
    let refused = true;
    try {
      refused = Boolean(JSON.parse(readFileSync(resolve(restart.root, ".afk", "state.json"), "utf8")).fatal);
    } catch {}
    if (refused)
      restartModule.recordStop(
        restart.root,
        `restart ${restart.attempt} refused to start; its output is in ${resolve(restart.root, ".afk", `restart-${restart.attempt}.log`)}`,
        { notifyFatal: true },
      );
  }
};

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(`EPIC: ${error.message}`);
    process.exitCode = 1;
  });
}
