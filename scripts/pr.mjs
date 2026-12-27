import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { atomicWrite, details, judgementOf, lifecycleOf, recommendationWords, renderProgress, renderTaskGraphSection, reviewIsCurrentAt, run, shellQuote } from "./lib.mjs";
import { readVerifierReport, renderVerifierMarkdown } from "./verifier.mjs";
import { modelSwitchLine } from "./model-check.mjs";
import { renderMidRunDefects } from "./defects.mjs";
import { provisionalNotice } from "./fixer.mjs";
import { ghFailure, restGet } from "./gh-rest.mjs";

export const PR_OFF = "off";
export const PR_ONCE = "once";
export const PR_EACH = "each";
const VALID_PR_MODES = new Set([PR_OFF, PR_ONCE, PR_EACH]);

export const prMode = (config) => {
  const raw = config?.pr ?? PR_ONCE;
  if (!VALID_PR_MODES.has(raw))
    throw new Error(
      `\`pr: ${raw}\` in .afk-setup/config.yaml is not a valid mode. Use one of: ${[...VALID_PR_MODES].join(", ")}.`,
    );
  return raw;
};

export const prMarker = (epicId) => `<!-- afk:epic-pr ${epicId} -->`;

const REVIEW_MARKER = /<!-- coduo-land-pr:reviewed ([0-9a-f]{7,40}) -->/g;
export const reviewMarker = (sha) => `<!-- coduo-land-pr:reviewed ${sha} -->`;

export const reviewedAtHead = ({ headRefOid = "", comments = [] }) =>
  (comments ?? []).some(({ body = "" }) => [...String(body).matchAll(REVIEW_MARKER)].some(([, sha]) => String(headRefOid).startsWith(sha)));

export const landReviewGuard = (pr, { missing = "fail" } = {}) => {
  const name = "land-pr-review";
  const head = String(pr.headRefOid ?? "").slice(0, 12) || "(none)";
  return reviewedAtHead(pr)
    ? { name, status: "pass", evidence: `a coduo-land-pr review marker names head ${head}` }
    : { name, status: missing, evidence: `no coduo-land-pr review at head ${head}. Review it with /coduo-land-pr ${pr.number}, which posts the marker for this head; a push after a review needs a new one` };
};

export const closeoutReviewMarker = ({ root, complete, verifier, pr, exec = run }) => {
  if (!complete) return { skip: "the epic did not complete" };
  if (!verifier || verifier.skipped) return { skip: "no closeout review ran" };
  if (judgementOf(verifier) !== "clean") return { skip: `the closeout review recommends ${recommendationWords(verifier)}` };
  if (reviewedAtHead(pr)) return { already: true };
  const reviewed = String(verifier.head).slice(0, 12);
  const head = String(pr.headRefOid).slice(0, 12);
  if (!reviewIsCurrentAt(root, verifier, pr.headRefOid, exec)) {
    return { skip: `head ${head} has more than the runner's bookkeeping commits on top of the review of ${reviewed}` };
  }
  return {
    marker: reviewMarker(pr.headRefOid),
    body: reviewed === head
      ? `The closeout review of ${reviewed} recommends ${recommendationWords(verifier)}, and head ${head} is the reviewed commit.\n`
      : `The closeout review of ${reviewed} recommends ${recommendationWords(verifier)}. Head ${head} adds only the runner's bookkeeping commits on top of it.\n`,
  };
};

const LIFECYCLE_ORDER = [
  "awaiting_acceptance",
  "passed",
  "integrating",
  "ready_to_integrate",
  "running",
  "pending",
  "blocked",
  "failed",
  "integration_failed",
  "infra_failed",
];

const summarize = (dag, state) => {
  const counts = new Map();
  for (const task of dag?.tasks ?? []) {
    const lifecycle = lifecycleOf(task, state);
    counts.set(lifecycle, (counts.get(lifecycle) ?? 0) + 1);
  }
  const rank = (name) => {
    const at = LIFECYCLE_ORDER.indexOf(name);
    return at === -1 ? LIFECYCLE_ORDER.length : at;
  };
  return [...counts.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || (a[0] < b[0] ? -1 : 1))
    .map(([lifecycle, n]) => `${n} ${lifecycle}`)
    .join(", ");
};

const renderEpicStatus = (dag, state) => {
  const close = state.epicClose ?? {};
  const lifecycle = close.lifecycle ?? "open";
  const awaiting = (dag?.tasks ?? [])
    .filter((task) => lifecycleOf(task, state) === "awaiting_acceptance")
    .map((task) => task.id);
  if (lifecycle === "awaiting_acceptance") {
    const who = awaiting.length
      ? `task${awaiting.length === 1 ? "" : "s"} ${awaiting.join(", ")} need${awaiting.length === 1 ? "s" : ""} a human`
      : (close.reason ?? "a `gate: after` ticket needs a human");
    return `**Epic status:** \`awaiting_acceptance\` — every lane finished; ${who}.`
      + ` A gated task is never \`passed\` until a person accepts it; release with`
      + ` \`afk epic <id> --accept=${awaiting.join(",") || "<id>"}\`.`;
  }
  if (lifecycle === "closed") {
    const outcome = close.outcome ? ` \`${close.outcome}\`` : "";
    return `**Epic status:** closed${outcome}${close.reason ? ` — ${close.reason}` : ""}.`;
  }
  return `**Epic status:** \`${lifecycle}\` — the run is still going; this body is refreshed as it moves.`;
};

const CLOSEOUT_LIFECYCLES = new Set(["awaiting_acceptance", "closed"]);
const showsCloseout = (state, verifierReport) =>
  Boolean(verifierReport) || CLOSEOUT_LIFECYCLES.has(state.epicClose?.lifecycle);

export const renderModelSwitches = (state = {}, verifierReport = null) => {
  const lines = [];
  for (const [id, task] of Object.entries(state.tasks ?? {})) {
    const builder = modelSwitchLine(`builder ${id}`, task?.taskVerification?.modelCheck);
    if (builder) lines.push(`- ${builder}`);
    const integrator = modelSwitchLine(`integrator for ${id}`, task?.integratorModelCheck);
    if (integrator) lines.push(`- ${integrator}`);
  }
  const verifier = modelSwitchLine("the closeout verifier", verifierReport?.modelCheck);
  if (verifier) lines.push(`- ${verifier}`);
  return lines.length ? ["### ⚠️ Model switches", "", ...lines].join("\n") : null;
};

export const renderPrTitle = ({ epic = {}, branch = null }) => {
  const id = epic.id ?? epic.number ?? null;
  const head = id ? `Epic #${id}` : "Epic";
  return epic.title ? `${head} — ${epic.title}` : `${head} — ${branch ?? "afk run"}`;
};

export const renderPrBody = ({
  epic = {},
  branch = null,
  baseBranch = null,
  dag = { tasks: [] },
  state = {},
  verifierReport = null,
  renderedAt = new Date().toISOString(),
}) => {
  const id = epic.id ?? epic.number ?? dag.epic?.id ?? null;
  const total = (dag.tasks ?? []).length;
  const lines = [
    prMarker(id ?? "?"),
    "",
    `**${renderPrTitle({ epic, branch })}**`,
    "",
    (showsCloseout(state, verifierReport) ? provisionalNotice(dag, state) : null) ?? "",
    "",
    [
      branch ? `Branch \`${branch}\`` : null,
      baseBranch ? `into \`${baseBranch}\`` : null,
    ]
      .filter(Boolean)
      .join(" ") || "",
    "",
    `_Rendered by \`afk\` from \`.afk/state.json\` at ${renderedAt}._`,
    "_This body is a view of run state, not its source: `afk` overwrites it on" +
      " every render and never reads it back. Edits here will be lost; they" +
      " change nothing about the run._",
    "",
    renderEpicStatus(dag, state),
    "",
    renderModelSwitches(state, verifierReport) ?? "",
    "",
    "## Progress",
    "",
    total > 0
      ? `**${total} task${total === 1 ? "" : "s"}** — ${summarize(dag, state)}.`
      : "**No tasks in this epic's `afk:` block.**",
    "",
    renderTaskGraphSection(dag, state),
    "",
    details({
      summary: `Task table — ${total} task${total === 1 ? "" : "s"}, ${summarize(dag, state)}`,
      body: renderProgress(dag, state).replace(/^# Progress[^\n]*\n\n/, ""),
    }),
  ];
  if (state.customInstructions) {
    lines.push("", "### Epic-wide instructions", "", `> ${state.customInstructions}`);
  }
  const defects = renderMidRunDefects(state);
  if (defects) lines.push("", defects);
  if (verifierReport) {
    lines.push("", renderVerifierMarkdown(verifierReport).trim());
  }
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
};

export const readRunState = (root) => {
  const path = resolve(root, ".afk", "state.json");
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
};

const prState = ({ state, merged_at }) => (merged_at ? "MERGED" : state.toUpperCase());

export const findEpicPr = ({ repo, branch, exec = run, cwd }) => {
  const [owner] = String(repo).split("/");
  const newest = `state=all&head=${owner}:${encodeURIComponent(branch)}&per_page=1`;
  const [pull] = restGet({ path: `repos/${repo}/pulls?${newest}`, what: `list pull requests for ${repo}`, exec, cwd });
  return pull ? { number: pull.number, state: prState(pull), isDraft: pull.draft, headRefOid: pull.head?.sha, ...(pull.created_at ? { createdAt: pull.created_at } : {}) } : null;
};

const withBodyFile = (body, fn) => {
  const path = join(tmpdir(), `afk-pr-${process.pid}-${Date.now()}.md`);
  writeFileSync(path, body);
  try {
    return fn(path);
  } finally {
    rmSync(path, { force: true });
  }
};

export const ensureDraftPr = ({
  root,
  repo,
  branch,
  baseBranch = "main",
  epic = {},
  dag = { tasks: [] },
  state = {},
  verifierReport = undefined,
  renderedAt = new Date().toISOString(),
  exec = run,
  passedCommit = null,
}) => {
  const warnings = [];
  const notes = [];
  let createdAt = null;
  const done = (action, number = null, failure = null) => ({
    action, number, warnings, notes, ...(createdAt ? { createdAt } : {}), ...(failure ? { failure } : {}),
  });
  const git = (command) => exec(command, { cwd: root });

  try {
    if (!repo) {
      warnings.push(
        "no repository — cannot open the epic's draft PR. Pass --repo=<owner/name>.",
      );
      return done("skipped");
    }
    if (!branch) {
      warnings.push("the epic's `afk:` block has no `branch:` — no PR to open.");
      return done("skipped");
    }

    const ahead = git(
      `git rev-list --count ${shellQuote(baseBranch)}..${shellQuote(passedCommit ?? branch)}`,
    );
    if (ahead.status !== 0) {
      warnings.push(
        `could not compare \`${branch}\` with \`${baseBranch}\`: ${(ahead.stderr || "").trim()}. No PR was opened.`,
      );
      return done("failed", null, { step: "compare", message: (ahead.stderr || "").trim() });
    }
    const commits = Number(ahead.stdout.trim());
    if (commits > 0) {
      if (git("git remote get-url origin").status !== 0) {
        warnings.push(
          "no `origin` remote — cannot open the epic's draft PR. `git remote add origin <url>`.",
        );
        return done("skipped");
      }
      const pushed = git(passedCommit
        ? `git push --no-verify origin ${shellQuote(`${passedCommit}:refs/heads/${branch}`)}`
        : `git push -u origin ${shellQuote(branch)}`);
      const originAlreadyHasIt = pushed.status !== 0 && passedCommit
        && git(`git merge-base --is-ancestor ${shellQuote(passedCommit)} ${shellQuote(`refs/remotes/origin/${branch}`)}`).status === 0;
      if (pushed.status !== 0 && !originAlreadyHasIt) {
        warnings.push(
          `could not push \`${branch}\` to origin: ${(pushed.stderr || "").trim()}. The PR body was NOT rendered — it would describe commits the remote does not have. The run continues locally.`,
        );
        return done("failed", null, { step: "push", message: (pushed.stderr || "").trim() });
      }
      if (passedCommit) {
        const tracked = git(`git config ${shellQuote(`branch.${branch}.remote`)} origin && git config ${shellQuote(`branch.${branch}.merge`)} ${shellQuote(`refs/heads/${branch}`)}`);
        if (tracked.status !== 0) warnings.push(`could not set the upstream of \`${branch}\`: ${(tracked.stderr || "").trim()}.`);
      }
      notes.push(originAlreadyHasIt
        ? `origin's \`${branch}\` already contains ${passedCommit.slice(0, 8)}; nothing to push.`
        : `pushed \`${branch}\` to origin.`);
    }

    const verifier =
      verifierReport === undefined
        ? readVerifierReport(root ?? ".", epic.id ?? epic.number ?? dag.epic?.id ?? "?")
        : verifierReport;
    const body = renderPrBody({
      epic,
      branch,
      baseBranch,
      dag,
      state,
      verifierReport: verifier,
      renderedAt,
    });
    const title = renderPrTitle({ epic, branch });

    const existing = findEpicPr({ repo, branch, exec, cwd: root });
    if (existing) {
      if (String(existing.state).toUpperCase() !== "OPEN") {
        warnings.push(
          `PR #${existing.number} for \`${branch}\` is ${String(existing.state).toLowerCase()}; not reopening it. Reopen it by hand if this run should report there.`,
        );
        return done("skipped", existing.number);
      }
      createdAt = existing.createdAt ?? null;
      const edited = withBodyFile(body, (path) =>
        exec(
          `gh api -X PATCH ${shellQuote(`repos/${repo}/pulls/${existing.number}`)} -f ${shellQuote(`title=${title}`)} -F ${shellQuote(`body=@${path}`)}`,
          { cwd: root },
        ),
      );
      if (edited.status !== 0) {
        warnings.push(
          `could not refresh PR #${existing.number}: ${ghFailure(edited)}. The run continues; the PR body is stale.`,
        );
        return done("failed", existing.number, { step: "edit", message: ghFailure(edited) });
      }
      return done("updated", existing.number);
    }

    if (commits === 0) {
      notes.push(
        `no commits on \`${branch}\` yet — GitHub cannot open a PR against an identical branch. It opens as soon as a lane integrates, at the latest when the epic closes.`,
      );
      return done("skipped");
    }

    const created = withBodyFile(body, (path) =>
      exec(
        `gh api -X POST ${shellQuote(`repos/${repo}/pulls`)} -F draft=true -f ${shellQuote(`base=${baseBranch}`)} -f ${shellQuote(`head=${branch}`)} -f ${shellQuote(`title=${title}`)} -F ${shellQuote(`body=@${path}`)}`,
        { cwd: root },
      ),
    );
    if (created.status !== 0) {
      warnings.push(
        `could not open the draft PR: ${ghFailure(created)}. If this is an auth problem, \`gh auth login\`. The run continues.`,
      );
      return done("failed", null, { step: "create", message: ghFailure(created) });
    }
    const opened = JSON.parse(created.stdout);
    createdAt = opened.created_at ?? null;
    return done("created", opened.number);
  } catch (error) {
    warnings.push(
      `the epic's draft PR could not be reconciled: ${error.message}. If \`gh\` is unauthenticated or offline, \`gh auth login\`. The run continues; nothing reads the PR body.`,
    );
    return done("failed", null, { step: "error", message: error.message });
  }
};

export const DELIVERY_FAILURE_STEPS = new Set(["push", "create"]);
export const applyPrDelivery = (state, outcome, at = new Date().toISOString()) => {
  if (outcome?.failure && DELIVERY_FAILURE_STEPS.has(outcome.failure.step)) {
    state.prDelivery = { status: "failed", at, ...outcome.failure };
    return true;
  }
  const delivered =
    outcome?.action === "created" || outcome?.action === "updated" || outcome?.failure?.step === "edit";
  if (delivered && state.prDelivery) {
    delete state.prDelivery;
    return true;
  }
  return false;
};

export const recordPrOpened = (state, outcome, mode) => {
  if (mode !== PR_EACH || !outcome?.createdAt || state.prOpenedAt === outcome.createdAt) return false;
  state.prOpenedAt = outcome.createdAt;
  return true;
};

export const persistPrDelivery = (root, outcome, { mode = PR_ONCE } = {}) => {
  const path = resolve(root, ".afk", "state.json");
  if (!existsSync(path)) return false;
  const state = readRunState(root);
  const changed = [applyPrDelivery(state, outcome), recordPrOpened(state, outcome, mode)];
  if (!changed.some(Boolean)) return false;
  state.updatedAt = new Date().toISOString();
  atomicWrite(path, `${JSON.stringify(state, null, 2)}\n`);
  return true;
};

export const renderPrOutcome = (outcome) =>
  [
    outcome.action === "created" && `EPIC: opened draft PR${outcome.number ? ` #${outcome.number}` : ""}.`,
    outcome.action === "updated" && `EPIC: refreshed draft PR #${outcome.number} from run state.`,
    ...outcome.notes.map((note) => `EPIC: ${note}`),
    ...outcome.warnings.map((warning) => `EPIC: ${warning}`),
  ]
    .filter(Boolean)
    .join("\n");
