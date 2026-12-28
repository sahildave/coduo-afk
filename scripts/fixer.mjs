import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { atomicWrite, baselineCommands, isBookkeeping, isProtectedPath, pathAllowed, run, shellQuote, buildAgentCommand, CHECK_TIMEOUT_EXIT_CODE, DEFAULT_BASELINE_TIMEOUT_MS, withTimeBudget, checkFailed, details, ensureDir, headSha, isReviewInertChange, isStatusFlushPath, lifecycleOf, normalizeId, onlyStatusFlushSince, runAsync, sameGreenBaseline, coveredByGreenIntegration } from "./lib.mjs";
import { reportText } from "./agent-stats.mjs";
import { modelCheck } from "./model-check.mjs";
import { checkGroupSkip, closeoutDiffBase, gateRan, gateSkipNote, redOutweighsBaseline } from "./check-groups.mjs";
import { recordGate } from "./measure.mjs";
import { quietHostLoad, recordGateWait, waitForQuietHost, withGateLock } from "./gate-lock.mjs";
import { classifyGateFailure, earnsGateRerun, recordGateRerun } from "./supervisor.mjs";
import { roleAgent, roleFor, rolePrompt, settingsArg } from "./roles.mjs";
import { findingId, readFates } from "./fate.mjs";
import { lastJsonBlock, readVerifierReport, verifierReportCounts } from "./verifier.mjs";
import { gitMetadataDirs, taskBranch } from "./worktree.mjs";
import { changedPaths } from "./lane-context.mjs";
import { isBaselineInertPath } from "./sweep.mjs";
import { toolchainVersions } from "./toolchain.mjs";
import { commitsLandedSince, passFileName, renderLandedSince, startPass } from "./pass-reports.mjs";

export const FIXER_REPORT_VERSION = 1;

export const FIXER_JSON_SCHEMA = `{
  "summary": "one paragraph, what you changed and what you left",
  "fixed": [{ "id": "F1", "detail": "what you changed and why it resolves it",
              "files": ["path/one.ts"],
              "proof": "the command that failed before this fix and exits 0 now",
              "duplicateOf": "F0 — optional, only if this IS another item restated",
              "landed": [{ "task": "<task id> — optional, only if this fix applied a failed task's whole builder commit",
                           "builderCommit": "<its builder commit>", "sha": "<your commit that carries it>" }],
              "lesson": { "class": "rule", "id": "<rule id>", "file": "<rule file>", "redOn": "<fixture path>" }
                     | { "class": "standard", "line": "<the line appended to the coding-standards doc>" }
                     | { "class": "none", "reason": "<one line>" } }],
  "deferred": [{ "id": "F2", "reason": "one line, why not",
                 "duplicateOf": "F1 — optional, only if this IS another item restated" }],
  "noLessonsHome": true  // optional — include only if this repo has no lessons home to add a rule to
}`;

const FILE_LINE = /[\w./\\-]+\.[A-Za-z]\w*:\d+/;
const FILE_REF = /[\w./\\-]+\.[A-Za-z]\w*(?::\d+)?/g;

const targetKey = (item) => {
  const hit = `${item.file ?? ""} ${item.title ?? ""} ${item.detail ?? ""}`.match(FILE_LINE);
  return hit ? hit[0] : (pickString(item.file) ?? null);
};

const compatibleTargets = (a, b) => {
  if (a === b) return true;
  const file = (t) => t.replace(/:\d+$/, "");
  return file(a) === file(b) && (a === file(a) || b === file(b));
};

const textKey = (item) =>
  String(item.title ?? "")
    .replace(FILE_REF, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const dedupeItems = (entries) => {
  const groups = [];
  const byKey = new Map();
  for (const entry of entries) {
    const target = targetKey(entry);
    const keys = [target, textKey(entry)].filter(Boolean);
    let group = keys.map((k) => byKey.get(k)).find(Boolean);
    if (group && target && group.targets.size && ![...group.targets].some((t) => compatibleTargets(t, target)))
      group = null;
    if (!group) {
      const fresh = { ...entry, sources: [entry.source], variants: [entry], targets: new Set(target ? [target] : []) };
      groups.push(fresh);
      for (const k of keys) if (!byKey.has(k)) byKey.set(k, fresh);
      continue;
    }
    group.sources.push(entry.source);
    group.detail = group.detail ?? entry.detail;
    group.file = group.file ?? entry.file;
    group.howToShowItFails = group.howToShowItFails ?? entry.howToShowItFails;
    if (group.checkOnly && !entry.checkOnly) delete group.checkOnly;
    if (entry.criterionIds) group.criterionIds = [...(group.criterionIds ?? []), ...entry.criterionIds];
    group.variants.push(entry);
    if (target) group.targets.add(target);
    for (const k of keys) if (!byKey.has(k)) byKey.set(k, group);
  }
  const richness = (e) => (e.detail ? 2 : 0) + (e.file ? 1 : 0);
  return groups.map(({ variants, targets: _t, ...group }, index) => {
    const best =
      variants.find((v) => v.source === "must-fix")
      ?? variants.reduce((a, b) => (richness(b) > richness(a) ? b : a));
    const aliases = [...new Set(variants.map((v) => v.title).filter((t) => t && t !== best.title))];
    return {
      ...group,
      title: best.title,
      ...(aliases.length ? { aliases } : {}),
      id: `F${index + 1}`,
      source: group.sources.join("; "),
    };
  });
};

const FIXABLE_SEVERITIES = new Set(["blocker", "major", "unknown"]);

const FIXABLE_REVIEW = new Set(["ok", "unparseable"]);

const OUT_OF_REACH_RE = new RegExp(
  [
    String.raw`\b(?:needs?|requires?|requiring|waits? (?:for|on)|waiting (?:for|on)) (?:a |an |the |some )?(?:human|person|people|reviewer|someone|manual|browser)\b(?!-)`,
    String.raw`\ba (?:human|person) (?:has|needs|must)\b`,
    String.raw`\bsign-?off\b`,
    String.raw`\bmanual(?:ly)? (?:check|test|testing|verification|step|qa|review)\b`,
    String.raw`\bby hand\b`,
    String.raw`\beyeball`,
    String.raw`\b(?:the |an? )?owner\b`,
    String.raw`\b(?:physical|real) (?:device|phone|iphone|ipad|hardware|machine)\b`,
    String.raw`\b(?:needs?|requires?) (?:a |an )?(?:physical |real )?(?:device|iphone|ipad|phone)\b`,
    String.raw`\b(?:ios|ipados|android|watchos|macos) \d+(?:\.\d+)? (?:device|phone|hardware)\b`,
    String.raw`\bsimulator\b`,
    String.raw`\bemulator\b`,
    String.raw`\btestflight\b`,
    String.raw`\bproduction\b`,
    String.raw`\blive (?:db|database|data|webhooks?|environment|site|service)\b`,
    String.raw`\b(?:stripe|paypal|braintree|adyen|vendor|apple|google|payment[- ]provider)\b[^.;]{0,30}\bsandbox\b`,
    String.raw`\bsandbox (?:account|environment of)\b`,
    String.raw`\bpayment[- ]provider\b`,
    String.raw`\btest account\b`,
    String.raw`\bentitlements?\b`,
    String.raw`\bnotari[sz](?:ed|ation)\b`,
    String.raw`\bsigned build\b`,
    String.raw`\bcode[- ]?sign`,
    String.raw`\bcredentials?\b`,
    String.raw`\bsecrets?\b`,
    String.raw`\bapi[_ ]key\b`,
    String.raw`\bpublickey\b`,
    String.raw`\brate[- ]limited\b`,
    String.raw`\bstaging\b`,
    String.raw`\bdeployed\b`,
    String.raw`\bpreview url\b`,
    String.raw`\bnetwork access\b`,
    String.raw`\b(?:needs?|requires?|over) (?:the )?(?:network|internet)\b`,
    String.raw`\band network\b`,
  ].join("|"),
  "i",
);
const SECRET_NAME_RE = /\b[A-Z][A-Z0-9]*_(?:[A-Z0-9]+_)*(?:KEY|TOKEN|SECRET)\b/;

export const checkOnlyCriterion = (criterion) => {
  if (criterion?.verdict !== "unknown") return false;
  const evidence = String(criterion.evidence ?? "").trim();
  return Boolean(evidence) && !OUT_OF_REACH_RE.test(evidence) && !SECRET_NAME_RE.test(evidence);
};

const LANDED = new Set(["passed", "no-op"]);

export const unpassedTaskIds = (dag, state) =>
  (dag?.tasks ?? []).filter((task) => !LANDED.has(lifecycleOf(task, state))).map((task) => String(task.id));

export const provisionalNotice = (dag, state) => {
  const unfinished = unpassedTaskIds(dag, state);
  if (!unfinished.length) return null;
  const named = unfinished.map((id) => `${id} (\`${lifecycleOf(id, state)}\`)`).join(", ");
  return `> ⚠️ **Provisional closeout.** Not finished: ${named}. This is not the final review: it covers only what has integrated so far.`;
};

export const neverQueuedFindings = (report) =>
  (report?.findings ?? []).filter((finding) => !FIXABLE_SEVERITIES.has(finding?.severity));

export const unqueuedFindings = (report) => neverQueuedFindings(report).length;

export const unqueuedUnknownCriteria = (report, { skipTasks = [] } = {}) => {
  const skip = new Set(skipTasks.map(String));
  return (report?.criteria ?? []).filter(
    (criterion) =>
      criterion?.verdict === "unknown" && (!checkOnlyCriterion(criterion) || skip.has(String(criterion.taskId))),
  ).length;
};

export const fixerItems = (report, { skipTasks = [] } = {}) => {
  if (!report || !FIXABLE_REVIEW.has(report.status)) return [];
  const skip = new Set(skipTasks.map(String));
  const entries = [];
  const push = (source, title, detail = null, file = null, howToShowItFails = null, extra = {}) =>
    entries.push({ id: null, source, title, detail, file, howToShowItFails, ...extra });
  if (report.status === "ok") for (const line of report.mustFix ?? []) push("must-fix", line);
  for (const finding of report.findings ?? []) {
    if (!FIXABLE_SEVERITIES.has(finding.severity)) continue;
    const recovered = finding.recovered ? ", recovered from prose" : "";
    push(`${finding.severity} finding (${finding.axis}${recovered})`, finding.title, finding.detail, finding.file, finding.howToShowItFails ?? null);
  }
  if (report.status !== "ok") {
    for (const entry of report.unwired ?? []) {
      push(
        `unwired export (reach${entry.recovered ? ", recovered from prose" : ""})`,
        `\`${entry.symbol}\` has no non-test caller`,
        "added by this epic and never called outside a test: wire it in or remove it",
        entry.file ?? null,
      );
    }
    for (const seam of report.seams ?? []) {
      if (seam.read) continue;
      const by = seam.tasks?.length ? `, written by ${seam.tasks.map((id) => `#${id}`).join(" and ")},` : "";
      push(
        "unreviewed seam (reach)",
        `\`${seam.file}\`${by} was not reviewed after the merge`,
        "read the merged file: fix what the join broke, or defer it as already correct with what you checked",
        seam.file,
      );
    }
  }
  for (const criterion of report.criteria ?? []) {
    if (skip.has(String(criterion.taskId))) continue;
    if (checkOnlyCriterion(criterion)) {
      push(
        `acceptance criterion ${criterion.id} (unknown — check only)`,
        criterion.text,
        `the verifier could not run this check: ${criterion.evidence}`,
        null,
        null,
        { checkOnly: true, criterionId: criterion.id, criterionIds: [String(criterion.id)] },
      );
      continue;
    }
    if (criterion.verdict !== "unmet" && criterion.verdict !== "partial") continue;
    push(`acceptance criterion ${criterion.id} (${criterion.verdict})`, criterion.text, null, null, null, { criterionIds: [String(criterion.id)] });
  }
  return dedupeItems(entries);
};

export const renderFixerItems = (items) =>
  items
    .map((item) =>
      [
        `${item.id}. **${item.title}**`,
        `   - source: ${item.source}`,
        item.file ? `   - file: \`${item.file}\`` : null,
        item.detail ? `   - detail: ${item.detail}` : null,
        item.howToShowItFails ? `   - shows it fails: ${item.howToShowItFails}` : null,
        item.checkOnly
          ? "   - check only: run this criterion's check and report what it printed; change code only if the check fails; write no new test for it"
          : null,
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");

const pickString = (value, fallback = null) =>
  typeof value === "string" && value.trim() ? value.trim() : fallback;

const isNoLessonsHome = (value) =>
  value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");

const FULL_OR_SHORT_SHA = /^[0-9a-f]{7,64}$/;

const coerceLandings = (value) => (Array.isArray(value) ? value : [])
  .map((entry) => ({
    task: String(entry?.task ?? "").trim().replace(/^#/, ""),
    builderCommit: String(entry?.builderCommit ?? "").trim().toLowerCase(),
    sha: String(entry?.sha ?? "").trim().toLowerCase(),
  }))
  .filter((entry) => entry.task && FULL_OR_SHORT_SHA.test(entry.builderCommit) && FULL_OR_SHORT_SHA.test(entry.sha));

const NO_OP_REASONS = [
  /\balready\s+(met|fixed|done|satisfied|addressed|handled|resolved|correct|present|implemented|in place|true|the case)\b/,
  /\bno[-\s]?op\b/,
  /\bnothing\s+to\s+(do|fix|change)\b/,
  /\bno\s+(change|action|work|fix)\s+(is\s+)?(needed|required)\b/,
  /\bnot\s+applicable\b/,
];

export const deferralKind = (reason) => {
  const text = String(reason ?? "").toLowerCase();
  return NO_OP_REASONS.some((re) => re.test(text)) ? "no_op" : "needs_human";
};

const kindOf = (entry) => entry.kind ?? deferralKind(entry.reason);
const reportIds = (report) =>
  new Set(
    [...(report?.items ?? []), ...(report?.fixed ?? []), ...(report?.deferred ?? [])]
      .map((entry) => (entry?.id == null ? null : String(entry.id)))
      .filter(Boolean),
  );

const declaredDuplicate = (entry, ids) => {
  const target = pickString(entry?.duplicateOf);
  return target && target !== String(entry?.id) && ids.has(target) ? target : null;
};

const isRestatement = (entry, byId, ids) => {
  let target = declaredDuplicate(entry, ids);
  if (!target) return false;
  const seen = new Set([String(entry.id)]);
  while (target) {
    if (seen.has(target)) {
      const cycle = [];
      let node = target;
      do {
        cycle.push(node);
        node = declaredDuplicate(byId.get(node), ids);
      } while (node && node !== target);
      return String(entry.id) !== cycle.sort()[0];
    }
    seen.add(target);
    target = declaredDuplicate(byId.get(target), ids);
  }
  return true;
};

const declarantsById = (report) =>
  new Map(
    [...(report?.fixed ?? []), ...(report?.deferred ?? [])].map((entry) => [String(entry?.id), entry]),
  );

export const partitionFixed = (report) => {
  const entries = report?.fixed ?? [];
  const ids = reportIds(report);
  const byId = declarantsById(report);
  const distinct = [];
  const duplicates = [];
  for (const entry of entries) {
    if (isRestatement(entry, byId, ids)) duplicates.push(entry);
    else distinct.push(entry);
  }
  return { distinct, duplicates };
};

export const partitionDeferred = (report) => {
  const entries = report?.deferred ?? [];
  const ids = reportIds(report);
  const byId = declarantsById(report);
  const open = [];
  const noOp = [];
  const duplicates = [];
  for (const entry of entries) {
    if (kindOf(entry) === "no_op") noOp.push(entry);
    else if (isRestatement(entry, byId, ids)) duplicates.push(entry);
    else open.push(entry);
  }
  return { open, noOp, duplicates };
};

export const needsHuman = (report) => partitionDeferred(report).open;

export const fixedByTitle = (fixReport) => {
  const fixed = new Map();
  for (const entry of Array.isArray(fixReport?.fixed) ? fixReport.fixed : []) {
    if (!entry || typeof entry.title !== "string") continue;
    for (const key of [entry.title, ...(Array.isArray(entry.aliases) ? entry.aliases : [])])
      if (typeof key === "string" && !fixed.has(key)) fixed.set(key, entry);
  }
  return fixed;
};

const mustFixReasons = (report) => {
  const lines = [...(report.mustFix ?? [])];
  for (const item of fixerItems(report)) {
    const blocker = item.sources.some((source) => source.startsWith("blocker finding"));
    if (blocker && !item.sources.includes("must-fix")) lines.push(item.title);
  }
  const named = (name) => {
    const token = new RegExp(`(?<![\\w$])${String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`);
    return lines.some((line) => token.test(line));
  };
  for (const entry of report.unwired ?? []) {
    if (!named(entry.symbol)) lines.push(`\`${entry.symbol}\`${entry.file ? ` (\`${entry.file}\`)` : ""} has no non-test caller`);
  }
  for (const seam of report.seams ?? []) {
    if (!seam.read && !named(seam.file)) lines.push(`\`${seam.file}\` was written by two or more lanes and this review did not open it`);
  }
  return lines;
};

export const reviewItemsForOwner = (report, fixReport = null) => {
  if (report?.status !== "ok") return { mustFix: null, unmetCriteria: null, openMinorFindings: null };
  const fixed = fixedByTitle(fixReport);
  const fixedCriteria = new Set((fixReport?.fixed ?? []).flatMap((entry) => entry?.criterionIds ?? []));
  return {
    mustFix: mustFixReasons(report).map((text) => ({ text, fixedByFixPass: fixed.has(text) })),
    unmetCriteria: (report.criteria ?? [])
      .filter((entry) => entry.verdict === "unmet" || entry.verdict === "partial")
      .map(({ id, text, verdict }) => ({ id, text, verdict, fixedByFixPass: fixedCriteria.has(String(id)) })),
    openMinorFindings: unqueuedFindings(report),
  };
};

export const LESSON_FIELDS = { rule: ["id", "file", "redOn"], standard: ["line"], none: ["reason"] };

export const coerceLesson = (value) => {
  if (!value || typeof value !== "object" || !Object.hasOwn(LESSON_FIELDS, value.class)) return null;
  const fields = LESSON_FIELDS[value.class];
  const lesson = { class: value.class };
  for (const field of fields) {
    const text = pickString(value[field]);
    if (!text) return null;
    lesson[field] = text;
  }
  return lesson;
};

export const lessonFlagUsage = () => Object.entries(LESSON_FIELDS)
  .map(([kind, fields]) => (kind === "rule"
    ? `--lesson=rule:${fields.map((field) => `<${field}>`).join(":")}`
    : `--lesson=${kind}:"<${fields[0]}>"`))
  .join(", ")
  .replace(/, (?=[^,]*$)/, " or ");

export const parseLessonFlag = (text) => {
  if (typeof text !== "string") return null;
  const colon = text.indexOf(":");
  if (colon === -1) return null;
  const kind = text.slice(0, colon).trim();
  if (!Object.hasOwn(LESSON_FIELDS, kind)) return null;
  const rest = text.slice(colon + 1);
  const fields = LESSON_FIELDS[kind];
  const unquote = (value) => value.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  const parts = fields.length === 1 ? [rest] : rest.split(":");
  if (parts.length !== fields.length) return null;
  return coerceLesson(Object.fromEntries([["class", kind], ...fields.map((field, i) => [field, unquote(parts[i])])]));
};

export const normalizeFixerReport = (value, items = []) => {
  const claimed = new Map();
  for (const entry of Array.isArray(value?.fixed) ? value.fixed : []) {
    if (entry && typeof entry === "object" && entry.id) claimed.set(String(entry.id), entry);
  }
  const excused = new Map();
  for (const entry of Array.isArray(value?.deferred) ? value.deferred : []) {
    if (entry && typeof entry === "object" && entry.id) excused.set(String(entry.id), entry);
  }
  const fixed = [];
  const deferred = [];
  for (const item of items) {
    const hit = claimed.get(item.id);
    if (hit) {
      fixed.push({
        id: item.id,
        title: item.title,
        ...(item.aliases?.length ? { aliases: item.aliases } : {}),
        ...(item.criterionIds?.length ? { criterionIds: item.criterionIds } : {}),
        detail: pickString(hit.detail),
        files: (Array.isArray(hit.files) ? hit.files : []).map((f) => pickString(f)).filter(Boolean),
        ...(pickString(hit.proof) ? { proof: pickString(hit.proof) } : {}),
        ...(pickString(hit.duplicateOf) ? { duplicateOf: pickString(hit.duplicateOf) } : {}),
        ...(coerceLandings(hit.landed).length ? { landed: coerceLandings(hit.landed) } : {}),
        ...(coerceLesson(hit.lesson) ? { lesson: coerceLesson(hit.lesson) } : {}),
      });
      continue;
    }
    const miss = excused.get(item.id);
    const reason = pickString(miss?.reason, "the fixer did not report on this item");
    const duplicateOf = pickString(miss?.duplicateOf);
    deferred.push({
      id: item.id,
      title: item.title,
      reason,
      kind: deferralKind(reason),
      ...(duplicateOf ? { duplicateOf } : {}),
    });
  }
  return {
    summary: pickString(value?.summary, ""),
    fixed,
    deferred,
    ...(isNoLessonsHome(value?.noLessonsHome) ? { noLessonsHome: true } : {}),
  };
};

export const RAW_TAIL_BYTES = 8192;
const rawTailOf = (raw) => (raw.length > RAW_TAIL_BYTES ? raw.slice(-RAW_TAIL_BYTES) : raw);

export const parseFixerOutput = ({
  text = "",
  raw = "",
  items = [],
  notQueued = 0,
  unknownNotQueued = 0,
  agentStatus = 0,
  timedOut = false,
  durationMs = null,
  ranAt = null,
  head = null,
  reviewHead = null,
  streamPath = null,
}) => {
  const base = {
    version: FIXER_REPORT_VERSION,
    ranAt: ranAt ?? new Date().toISOString(),
    reviewHead,
    head,
    durationMs,
    items,
    ...(notQueued ? { notQueued } : {}),
    ...(unknownNotQueued ? { unknownNotQueued } : {}),
    rawPath: streamPath,
    rawTail: rawTailOf(raw || text),
  };
  const fail = (status, problem) => ({
    ...base,
    status,
    problems: [problem],
    ...normalizeFixerReport(null, items),
  });
  if (timedOut) return fail("agent_failed", "the fixer timed out; nothing it may have changed is reported");
  if (agentStatus !== 0) return fail("agent_failed", `the fixer exited ${agentStatus}`);
  const block = lastJsonBlock(text);
  if (!block) return fail("unparseable", "the fixer produced no fenced `json` report block");
  return { ...base, status: "ok", problems: [], ...normalizeFixerReport(block, items) };
};

const unattemptedNote = (report) => {
  const parts = [
    report?.notQueued ? `${report.notQueued} minor finding(s) never queued and still open` : null,
    report?.unknownNotQueued
      ? `${report.unknownNotQueued} unknown criteri${report.unknownNotQueued === 1 ? "on" : "a"} never queued and still unchecked`
      : null,
  ].filter(Boolean);
  return parts.length ? parts.join("; ") : null;
};

export const renderFixedFileTree = (report) => {
  const files = [...new Set((report?.fixed ?? []).flatMap((entry) => entry.files ?? []))].sort();
  if (!files.length) return "";
  const byDir = new Map();
  for (const file of files) {
    const cut = file.lastIndexOf("/");
    const dir = cut === -1 ? "." : file.slice(0, cut);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(file.slice(cut + 1));
  }
  const dirs = [...byDir.keys()].sort();
  const lines = [];
  dirs.forEach((dir, d) => {
    const last = d === dirs.length - 1;
    lines.push(`${last ? "└── " : "├── "}${dir === "." ? "(repo root)" : `${dir}/`}`);
    const names = byDir.get(dir);
    names.forEach((name, n) => {
      const lastFile = n === names.length - 1;
      lines.push(`${last ? "    " : "│   "}${lastFile ? "└── " : "├── "}${name}`);
    });
  });
  return ["```text", ...lines, "```"].join("\n");
};

const lessonOf = (entry, report) => {
  const ids = reportIds(report);
  const byId = declarantsById(report);
  const fixedIds = new Set((report?.fixed ?? []).map((e) => String(e?.id)));
  const seen = new Set();
  let node = entry;
  while (node && isRestatement(node, byId, ids) && !seen.has(String(node.id))) {
    seen.add(String(node.id));
    node = byId.get(declaredDuplicate(node, ids));
  }
  return node && node !== entry && fixedIds.has(String(node.id)) ? node.lesson ?? null : entry.lesson ?? null;
};

export const renderLesson = (lesson) => {
  if (lesson?.class === "rule") return `Lesson: rule ${lesson.id} (red fixture ${lesson.redOn})`;
  if (lesson?.class === "standard") return `Lesson: standard — ${oneLine(lesson.line)}`;
  if (lesson?.class === "none") return `Lesson: none — ${oneLine(lesson.reason)}`;
  return "Lesson: missing";
};

export const lessonCounts = (report) => {
  const lessons = partitionFixed(report).distinct.map((entry) => entry.lesson).filter(Boolean);
  return {
    reported: lessons.length > 0,
    rule: lessons.filter((lesson) => lesson.class === "rule").length,
    standard: lessons.filter((lesson) => lesson.class === "standard").length,
  };
};

export const renderFixerMarkdown = (report, { heading = "## Closeout fixes" } = {}) => {
  if (!report) return `${heading}\n\n_No fix pass ran._`;
  const unattempted = unattemptedNote(report);
  const landed = renderLandedSince(report.landedSince);
  if (report.status === "nothing_to_do")
    return `${heading}\n\n_The review found nothing a fix pass is allowed to change._${
      unattempted ? `\n\n_Not attempted — ${unattempted}._` : ""
    }${landed ? `\n\n${landed}` : ""}`;
  const lines = [heading, ""];
  if (landed) lines.push(landed, "");
  if (report.summary) lines.push(report.summary, "");
  for (const problem of report.problems ?? []) lines.push(`> ⚠️ ${problem}`, "");
  const fixedParts = partitionFixed(report);
  lines.push(`**Fixed ${fixedParts.distinct.length} of ${report.items.length}.**`, "");
  const tree = renderFixedFileTree(report);
  if (tree) lines.push("What this pass changed:", "", tree, "");
  if (report.fixed.length) {
    lines.push(details({
      summary: `<b>What was fixed — ${fixedParts.distinct.length} item(s)</b>`
        + (fixedParts.duplicates.length ? ` (+${fixedParts.duplicates.length} restating another)` : ""),
      body: report.fixed
        .map((entry) => {
          const restates = fixedParts.duplicates.includes(entry) ? ` — restates ${entry.duplicateOf}` : "";
          return `- ${restates ? "🔁" : "✅"} **${entry.title}**${restates}${entry.detail ? ` — ${entry.detail}` : ""}`
            + (entry.files.length ? ` (${entry.files.map((f) => `\`${f}\``).join(", ")})` : "")
            + `\n  ${renderLesson(lessonOf(entry, report))}`;
        })
        .join("\n"),
    }), "");
  }
  if (report.noLessonsHome && lessonCounts(report).rule === 0)
    lines.push("> ℹ️ This repo has no lessons home, so no fix could become a rule. `setup-coduo-toolchain` adds one.", "");
  const { open: deferredOpen, noOp, duplicates } = partitionDeferred(report);
  const broken = deferredOpen.filter((entry) => entry.brokenProof);
  const open = deferredOpen.filter((entry) => !entry.brokenProof);
  if (broken.length) {
    lines.push("", `**Broken check — ${broken.length} proof(s) could not assert, for a person to look at.**`, "");
    for (const entry of broken) lines.push(`- 🛠️ **${entry.title}** — \`${entry.brokenProof}\` — ${entry.reason}`);
  }
  if (open.length) {
    lines.push("", `**Not fixed — ${open.length} left for you.**`, "");
    for (const entry of open) lines.push(`- ⬜ **${entry.title}** — ${entry.reason}`);
  }
  if (noOp.length) {
    lines.push("", details({
      summary: `<b>Not fixed — ${noOp.length} needed no change</b> (the branch already satisfies them)`,
      body: noOp.map((entry) => `- ➖ **${entry.title}** — ${entry.reason}`).join("\n"),
    }));
  }
  if (duplicates.length) {
    lines.push("", details({
      summary: `<b>Not fixed — ${duplicates.length} restating another item</b>`,
      body: duplicates
        .map((entry) => `- 🔁 **${entry.title}** — restates ${entry.duplicateOf} — ${entry.reason}`)
        .join("\n"),
    }));
  }
  if (unattempted) {
    lines.push("", `**Not attempted — ${unattempted}.**`, "");
    if (report.notQueued) lines.push("Minor findings are out of this pass's scope; they stay in the verifier's report.");
    if (report.unknownNotQueued)
      lines.push("An unknown criterion reaches this pass only when the review's sandbox is why it could not be checked; the rest need a person, a device, or a task that never passed.");
  }
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
};

export const renderFixerOutcome = (report) => {
  if (!report) return null;
  const unattempted = unattemptedNote(report);
  const tail = unattempted ? `; ${unattempted}.` : ".";
  if (report.status === "nothing_to_do") return `FIX: nothing the review found is fixable here${tail}`;
  if (report.status !== "ok")
    return `FIX: the fix pass did not complete (${report.problems?.[0] ?? report.status}); all ${report.items.length} item(s) left for you${tail}`;
  const { open, noOp, duplicates } = partitionDeferred(report);
  const fixed = partitionFixed(report);
  const restating = fixed.duplicates.length + duplicates.length;
  const uncounted = [
    noOp.length ? `${noOp.length} needed no change` : null,
    restating ? `${restating} restating another item` : null,
  ].filter(Boolean);
  return `FIX: fixed ${fixed.distinct.length} of ${report.items.length} closeout item(s); ${open.length} left for you${uncounted.length ? ` (${uncounted.join(", ")})` : ""}${tail}`;
};

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

export const renderMinorsComment = (report) => {
  const minors = neverQueuedFindings(report);
  if (!minors.length) return null;
  return `${[
    `### ${minors.length} minor finding(s) from the closeout review, never queued`,
    "",
    "The closeout fix pass takes blocker and major findings only, so these were left open. Tick one when it is fixed or dismissed.",
    "",
    ...minors.map(
      (finding) =>
        `- [ ] **${oneLine(finding.title)}**${finding.file ? ` (\`${finding.file}\`)` : ""} — ${finding.axis}${
          finding.detail ? `: ${oneLine(finding.detail)}` : ""
        }`,
    ),
  ].join("\n")}\n`;
};

const latestAttempt = (root, taskId, kind) => {
  let names;
  try {
    names = readdirSync(resolve(root, ".afk", "runs", String(taskId)));
  } catch {
    return null;
  }
  const numbers = names
    .map((name) => new RegExp(`^${kind}-(\\d+)$`).exec(name)?.[1])
    .filter(Boolean)
    .map(Number);
  return numbers.length ? Math.max(...numbers) : null;
};

export const unpassedLanes = ({ root, dag, state }) =>
  unpassedTaskIds(dag, state).map((id) => {
    const lifecycle = lifecycleOf(id, state);
    const kinds = lifecycle === "integration_failed" ? ["integration", "builder"] : ["builder"];
    let record = null;
    let stage = null;
    let attempt = null;
    for (const kind of kinds) {
      const n = latestAttempt(root, id, kind);
      if (n == null) continue;
      try {
        record = JSON.parse(readFileSync(resolve(root, ".afk", "runs", id, `${kind}-${n}`, "verification.json"), "utf8"));
        stage = kind;
        attempt = n;
        break;
      } catch {}
    }
    return {
      taskId: id,
      lifecycle,
      branch: record ? (pickString(record.branch) ?? state?.tasks?.[id]?.branch ?? taskBranch(id)) : null,
      stage,
      attempt,
      checks: (Array.isArray(record?.checks) ? record.checks : []).map((check) => ({
        command: check.command,
        code: check.code ?? null,
        ...(check.timedOut ? { timedOut: true } : {}),
        ...(check.skipped ? { skipped: true } : {}),
      })),
      failureReason: pickString(record?.failureReason),
      ...(record?.openChecklistItems?.length ? { openChecklistItems: record.openChecklistItems } : {}),
    };
  });

export const renderUnpassedLanes = (lanes) => {
  if (!lanes?.length) return "";
  const mark = (check) =>
    check.skipped ? `➖ \`${check.command}\` (skipped)`
      : checkFailed(check) ? `❌ \`${check.command}\` (${check.timedOut ? "timed out" : `exit ${check.code ?? "?"}`})`
      : `✅ \`${check.command}\``;
  return [
    "## Tasks that did not pass",
    "",
    "Their acceptance criteria were left out of the closeout fix pass: building a failed lane's feature on the run branch is not that pass's job. Each branch below is retained; finish it by hand, or `afk reset <id>` to rebuild it.",
    "",
    ...lanes.map((lane) => {
      if (lane.lifecycle === "awaiting_acceptance")
        return `- **${lane.taskId}** \`${lane.lifecycle}\` — waiting on a human's acceptance (\`--accept=${lane.taskId}\`); there is no lane to build.`;
      if (!lane.branch) return `- **${lane.taskId}** \`${lane.lifecycle}\` — never built, so there is no branch.`;
      const checks = lane.checks.length ? lane.checks.map(mark).join(" · ") : "no checks recorded";
      return `- **${lane.taskId}** \`${lane.lifecycle}\` — branch \`${lane.branch}\`, ${lane.stage} attempt ${lane.attempt}: ${checks}`
        + (lane.failureReason ? ` — ${lane.failureReason}` : "");
    }),
  ].join("\n");
};

export const fixerStateRecord = (report) => {
  if (!report) return null;
  const fixed = partitionFixed(report);
  const { open, noOp, duplicates } = partitionDeferred(report);
  return {
    status: report.status,
    items: report.items?.length ?? (report.fixed?.length ?? 0) + (report.deferred?.length ?? 0),
    distinct: fixed.distinct.length,
    restating: fixed.duplicates.length + duplicates.length,
    open: open.length,
    noOp: noOp.length,
    notQueued: report.notQueued ?? 0,
    unknownNotQueued: report.unknownNotQueued ?? 0,
    ranAt: report.ranAt ?? null,
  };
};

export const fixerDir = (root, epicId) => resolve(root, ".afk", "fixer", String(epicId ?? "epic"));
export const fixerReportPath = (root, epicId) => resolve(fixerDir(root, epicId), "report.json");

export const writeFixerReport = (root, epicId, report) => {
  const body = `${JSON.stringify(report, null, 2)}\n`;
  if (report.pass) atomicWrite(resolve(fixerDir(root, epicId), passFileName("report.json", report.pass)), body);
  atomicWrite(fixerReportPath(root, epicId), body);
};

export const readFixerReport = (root, epicId) => {
  const path = fixerReportPath(root, epicId);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

export const CLOSEOUT_GATE_VERSION = 1;

export const GATE_OUTPUT_BYTES = 4_000;
const REV_LIST_MAX_BUFFER = 64 * 1024 * 1024;

export const closeoutGatePath = (root, epicId) => resolve(fixerDir(root, epicId), "gate.json");

export const writeCloseoutGate = (root, epicId, record) =>
  atomicWrite(closeoutGatePath(root, normalizeId(epicId ?? null)), `${JSON.stringify(record, null, 2)}\n`);

const allPassed = (gate) => (gate.rerun?.passed
  ? `all exited 0, \`${gate.rerun.command}\` on one rerun after a red read as the environment (${(gate.rerun.evidence ?? []).join("; ")})`
  : "all exited 0");

export const renderCloseoutGateLine = (gate) => {
  const line = closeoutGateLine(gate);
  return gate?.reusedAt && gate.reusedAt !== gate.fixSha && gate.status === "passed" && !gate.setAside
    ? `${line} Reused at \`${gate.reusedAt}\`: only runner status commits since, so the chain was not re-run.`
    : line;
};

const closeoutGateLine = (gate) => {
  if (!gate) {
    return "closeout fix gated: **n/a** — no fix pass ran, so nothing landed after the gates.";
  }
  const at = gate.fixSha ? `\`${gate.fixSha}\`` : gate.head ? `\`${gate.head}\`` : "(unknown commit)";
  if (gate.setAside) {
    return `closeout fix \`${gate.setAside.sha}\` set aside on \`${gate.setAside.ref}\` — ${gate.setAside.why}. The branch stays at \`${gate.setAside.tip}\` (gate ${gate.status}); the fix pass's findings are open again.`;
  }
  const count = gateRan(gate).length;
  const skipNote = gateSkipNote(gate);
  if (gate.status === "no_commit") {
    return `closeout fix gated: **n/a** — the fix pass committed nothing, so it added nothing after the gates; the tip is ${at}.`;
  }
  if (gate.source === "baseline" && gate.status === "passed") {
    return `closeout tip ${at} gated: **yes** — ${gate.head === gate.headBefore ? "no fix commit; " : ""}the baseline ran the same ${count} check(s) over it and ${allPassed(gate)}.`;
  }
  if (gate.source === "integration" && gate.status === "passed") {
    return `closeout tip ${at} gated: **yes** — ${gate.head === gate.headBefore ? "no fix commit; " : ""}the post-merge gate of task ${gate.sourceTask} ran the same ${count} check(s) over it and ${allPassed(gate)}.`;
  }
  const tipOnly = Boolean(gate.fixSha && gate.fixSha === gate.headBefore);
  if (tipOnly && gate.status === "passed") {
    return `closeout tip ${at} gated: **yes** — no fix commit; ${skipNote ? "the chain" : "the full chain"} (${count} check(s)${skipNote}) ran over the tip before the closeout review; ${allPassed(gate)}.`;
  }
  if (tipOnly && gate.status === "failed") {
    return `closeout tip ${at} gated: **yes**, and it ${gate.timedOut ? "TIMED OUT" : "FAILED"} — \`${gate.failingCommand}\` ${gate.timedOut ? "was killed at the bound" : `exited ${gate.failingCode ?? "non-zero"}`}. The epic's outcome is unchanged.`;
  }
  if (gate.status === "passed") {
    return `closeout fix ${at} gated: **yes** — ${count} check(s) re-run${skipNote} over it after the gates had passed below it; ${allPassed(gate)}.`;
  }
  if (gate.status === "failed") {
    if (gate.timedOut) {
      return `closeout fix ${at} gated: **yes**, and it TIMED OUT — \`${gate.failingCommand}\` was killed at the bound, so the tip is unverified rather than known broken. The epic's outcome is unchanged because this pass never owns it.`;
    }
    return `closeout fix ${at} gated: **yes**, and it FAILED — \`${gate.failingCommand}\` exited ${gate.failingCode ?? "non-zero"}. The tip is broken; the epic's outcome is unchanged because this pass never owns it.`;
  }
  return `closeout fix ${at} gated: **no** — ${gate.problem ?? "the chain could not be run"}.`;
};

export const readCloseoutGate = (root, epicId) => {
  const path = closeoutGatePath(root, epicId);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

const readGateFailure = (outcome, changedFiles) => classifyGateFailure({
  output: `${outcome.result?.stdout ?? ""}${outcome.result?.stderr ?? ""}`,
  timedOut: outcome.result?.timedOut === true,
  changedFiles: changedFiles(),
});

const greenBaselineFor = ({ root, state, gate, head, commands, toolchain }) => {
  const baseline = state?.lastGreenBaseline;
  const sameTree = (from, to) => onlyStatusFlushSince(root, from, to, isBaselineInertPath);
  if (baseline?.skipped?.length || !sameGreenBaseline(baseline, { headSha: head, commands, toolchain }, sameTree)) return null;
  const redSinceBaseline = redOutweighsBaseline(gate, baseline) && sameTree(gate.fixSha, head);
  return redSinceBaseline ? null : baseline;
};

const greenIntegrationFor = ({ root, state, gate, head, commands, toolchain, timeoutMs }) => {
  const integration = state?.lastGreenIntegration;
  const sameTree = (from, to) => onlyStatusFlushSince(root, from, to, isBaselineInertPath);
  if (!coveredByGreenIntegration(integration, { headSha: head, commands, toolchain, timeoutMs }, sameTree)) return null;
  const redSinceIntegration = redOutweighsBaseline(gate, integration) && sameTree(gate.fixSha, head);
  return redSinceIntegration ? null : integration;
};

export const runCloseoutGate = async ({
  root,
  config,
  epicId,
  headBefore,
  runChecks,
  ranAt = null,
  reuse = true,
  force = false,
  say = console.log,
  state = null,
  saveState = () => {},
  changedFiles = () => null,
  quietHost = waitForQuietHost,
}) => {
  const id = normalizeId(epicId ?? null);
  const head = headSha(root);
  const commands = baselineCommands(config);
  const integration = config?.integrationChecks;
  const existing = reuse ? readCloseoutGate(root, id) : null;
  const tipUngated = Array.isArray(integration) && commands.some((command) => !integration.includes(command));
  if (existing) {
    if ((existing.head ?? null) === (head ?? null)) return existing;
    if (existing.status === "passed" && existing.fixSha
      && JSON.stringify(existing.checks ?? null) === JSON.stringify(commands)
      && onlyStatusFlushSince(root, existing.fixSha, head ?? null, isReviewInertChange)) {
      say(`AUTO: closeout fix gate reused the green pass at ${existing.fixSha.slice(0, 12)} — only runner status commits since, up to ${String(head).slice(0, 12)}; not re-running its ${commands.length} check(s).`);
      const { setAside: _setAside, ...reused } = existing;
      return { ...reused, reusedAt: head };
    }
  }
  const record = {
    version: CLOSEOUT_GATE_VERSION,
    ranAt: ranAt ?? new Date().toISOString(),
    headBefore: headBefore ?? null,
    head,
    fixSha: null,
    status: "no_commit",
    checks: [],
    failingCommand: null,
    failingCode: null,
    timedOut: false,
    output: null,
    failureReading: null,
    rerun: null,
    problem: null,
  };
  if (headBefore && head && (force || head !== headBefore || tipUngated)) {
    const toolchain = toolchainVersions({ cwd: root });
    record.toolchain = toolchain;
    const baseline = reuse ? greenBaselineFor({ root, state, gate: existing, head, commands, toolchain }) : null;
    const integration = reuse && !baseline ? greenIntegrationFor({ root, state, gate: existing, head, commands, toolchain, timeoutMs: config?.baselineTimeoutMs ?? DEFAULT_BASELINE_TIMEOUT_MS }) : null;
    if (commands.length && integration) {
      record.ranAt = integration.at ?? record.ranAt;
      record.fixSha = integration.headSha;
      record.status = "passed";
      record.checks = [...commands];
      record.source = "integration";
      record.sourceTask = integration.taskId;
      record.reusedAt = head;
      const since = integration.headSha === head ? "the same head" : `only runner status commits since, up to ${head.slice(0, 12)}`;
      say(`AUTO: closeout fix gate reused the green post-merge gate of task ${integration.taskId} at ${integration.headSha.slice(0, 12)} — ${since}; not re-running its ${commands.length} check(s).`);
    } else if (commands.length && baseline) {
      record.ranAt = baseline.at ?? record.ranAt;
      record.fixSha = baseline.headSha;
      record.status = "passed";
      record.checks = [...commands];
      record.source = "baseline";
      record.reusedAt = head;
      const since = baseline.headSha === head ? "the same head" : `only runner status commits since, up to ${head.slice(0, 12)}`;
      say(`AUTO: closeout fix gate reused the green baseline at ${baseline.headSha.slice(0, 12)} — ${since}; not re-running its ${commands.length} check(s).`);
    } else if (!commands.length) {
      record.fixSha = head;
      record.status = "unavailable";
      record.problem = "this project declares no checks to re-run";
    } else {
      record.fixSha = head;
      const skipped = new Map();
      const skip = checkGroupSkip({
        root, config, gate: "fix", head, say,
        ...closeoutDiffBase({ root, state, gate: readCloseoutGate(root, id), headBefore, head, commands, toolchain }),
      });
      const runGate = async (list) => {
        const outcome = await runChecks({ commands: list, cwd: root, skip });
        for (const check of outcome.skipped ?? []) skipped.set(check.command, check);
        return outcome;
      };
      try {
        const outcome = await withGateLock({ root, config, epic: id, kind: "fix", say }, async ({ lockWaitS }) => {
          if (state) {
            recordGateWait(state, { lockWaitS });
            saveState(state);
          }
          const first = await recordGate({ root, kind: "fix", commands, toolchain, lockWaitS }, () => runGate(commands));
          if (first.ok) return first;
          record.failureReading = readGateFailure(first, changedFiles);
          if (!earnsGateRerun(record.failureReading) || !commands.includes(first.command)) return first;
          const after = commands.slice(commands.indexOf(first.command) + 1);
          record.rerun = {
            kind: "fix", at: new Date().toISOString(), headSha: head, command: first.command,
            firstExitCode: first.result?.status ?? null, ...record.failureReading, passed: null,
          };
          if (state) {
            recordGateRerun(state, record.rerun);
            saveState(state);
          }
          say(`AUTO: closeout fix gate check failed on the environment, not the code — ${record.failureReading.evidence.join("; ")}. Rerunning \`${first.command}\` once on the same tree.`);
          const quietWaitS = await quietHost({ threshold: quietHostLoad(config), kind: "fix rerun", say });
          if (state) {
            recordGateWait(state, { quietWaitS, newGate: !lockWaitS });
            saveState(state);
          }
          let again = await recordGate({ root, kind: "fix", commands: [first.command, ...after], toolchain, quietWaitS },
            () => runGate([first.command, ...after]));
          record.rerun.passed = again.ok || (again.command != null && again.command !== first.command);
          if (again.ok && headSha(root) !== head) {
            record.rerun.passed = false;
            again = {
              ok: false,
              command: "(closeout rerun)",
              result: { stdout: "", stderr: `the head moved from ${head} to ${headSha(root)} during the rerun; its green is not this tree's.` },
            };
          }
          record.failureReading = again.ok ? null : readGateFailure(again, changedFiles);
          if (state) saveState(state);
          say(again.ok
            ? "AUTO: closeout fix gate rerun passed on the same tree."
            : again.command === "(closeout rerun)"
              ? `AUTO: closeout fix gate rerun is not counted — ${again.result.stderr}`
              : `AUTO: closeout fix gate failed again on the same tree at \`${again.command}\`.`);
          return again;
        });
        record.checks = [...commands];
        if (skipped.size) record.skipped = [...skipped.values()];
        record.status = outcome.ok ? "passed" : "failed";
        if (!outcome.ok) {
          record.failingCommand = outcome.command ?? null;
          record.timedOut = outcome.result?.timedOut === true;
          record.failingCode = record.timedOut
            ? CHECK_TIMEOUT_EXIT_CODE
            : outcome.result?.status ?? null;
          record.output = `${outcome.result?.stdout ?? ""}${outcome.result?.stderr ?? ""}`
            .trim()
            .slice(-GATE_OUTPUT_BYTES);
        }
      } catch (error) {
        record.status = "unavailable";
        record.problem = error.message;
        if (record.rerun && record.rerun.passed == null) {
          record.rerun.passed = false;
          try {
            if (state) saveState(state);
          } catch (saveError) {
            say(`AUTO: could not save the closeout rerun's outcome: ${saveError.message}`);
          }
        }
      }
    }
  }
  writeCloseoutGate(root, id, record);
  return record;
};

export const proofLedgerPath = (root, epicId) => resolve(fixerDir(root, epicId), "proofs.json");

export const readProofLedger = (root, epicId) => {
  try {
    const entries = JSON.parse(readFileSync(proofLedgerPath(root, epicId), "utf8"));
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
};

export const writeProofLedger = (root, epicId, entries) =>
  atomicWrite(proofLedgerPath(root, normalizeId(epicId ?? null)), `${JSON.stringify(entries, null, 2)}\n`);

export const SET_ASIDE_REF_PREFIX = "refs/afk/closeout-set-aside";

const namedFiles = (item) => [
  item.file,
  ...`${item.title ?? ""} ${item.detail ?? ""} ${item.howToShowItFails ?? ""}`.match(FILE_REF) ?? [],
].map((ref) => pickString(ref)?.replace(/:\d+$/, "")).filter(Boolean);

const lessonFiles = (entry) => (entry.lesson?.class === "rule" ? [entry.lesson.file, entry.lesson.redOn] : []).filter(Boolean);

const standardDocs = (root, from, to, report, files) => {
  const lines = (report?.fixed ?? []).filter((entry) => entry.lesson?.class === "standard").map((entry) => entry.lesson.line.trim());
  if (!lines.length) return [];
  return files.filter((file) => {
    const diff = run(`git diff -U0 ${shellQuote(from)} ${shellQuote(to)} -- ${shellQuote(file)}`, { cwd: root });
    const added = String(diff.stdout ?? "").split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1).trim());
    return lines.some((line) => added.some((text) => text.includes(line)));
  });
};

export const closeoutFixScope = ({ dag, items = [], report = null }) => [...new Set([
  ...(dag?.tasks ?? []).flatMap((task) => task.ticketPaths ?? task.allowedPaths ?? []),
  ...items.flatMap(namedFiles),
  ...(report?.fixed ?? []).flatMap(lessonFiles),
])];

const isRunnerProgress = (file) => isBookkeeping(file) && isStatusFlushPath(file);

const protectedUnlessNamed = (files, items) => {
  const named = new Set(items.flatMap(namedFiles));
  return files.filter((file) => isProtectedPath(file) && !isRunnerProgress(file) && !named.has(file));
};

const changedSince = (root, from, to) => {
  const diff = run(`git diff --no-renames --name-only ${shellQuote(from)} ${shellQuote(to)}`, { cwd: root });
  if (diff.status !== 0) throw new Error(`git diff ${from}..${to} failed: ${String(diff.stderr ?? "").trim()}`);
  return String(diff.stdout).split("\n").map((line) => line.trim()).filter(Boolean);
};

const isAncestor = (root, older, newer) =>
  run(`git merge-base --is-ancestor ${shellQuote(older)} ${shellQuote(newer)}`, { cwd: root }).status === 0;

const commitOf = (root, sha) => {
  const found = run(`git rev-parse --verify -q ${shellQuote(`${sha}^{commit}`)}`, { cwd: root });
  return found.status === 0 ? found.stdout.trim() : null;
};

const madeOnBranchSince = (root, sha, laneBase, tip) => {
  const listed = run(`git rev-list --first-parent --no-merges ${shellQuote(tip)} ${shellQuote(`^${laneBase}`)}`, { cwd: root, maxBuffer: REV_LIST_MAX_BUFFER });
  if (listed.error || listed.status !== 0) throw new Error(`git rev-list ${laneBase}..${tip} failed: ${String(listed.stderr || listed.error?.message || "").trim()}`);
  return listed.stdout.split("\n").includes(sha);
};

const landingProblem = ({ root, config, runtime, claim, passBase, gatedHead }) => {
  if (!runtime.commitSha || !runtime.commitSha.startsWith(claim.builderCommit))
    return { problem: `${claim.builderCommit} is not its builder commit (${runtime.commitSha ?? "none recorded"})` };
  const sha = commitOf(root, claim.sha);
  if (!sha || !isAncestor(root, sha, gatedHead)) return { problem: `${claim.sha} is not on the branch the fix gate passed` };
  const laneBase = runtime.baseSha && isAncestor(root, runtime.baseSha, runtime.commitSha)
    ? runtime.baseSha
    : `${runtime.commitSha}^`;
  const fromEarlierPass = isAncestor(root, sha, passBase);
  if (fromEarlierPass && !madeOnBranchSince(root, sha, laneBase, passBase))
    return { problem: `${claim.sha} is not a commit made on the branch itself since the task's lane started` };
  const landingBase = fromEarlierPass ? `${sha}^` : passBase;
  const built = changedSince(root, laneBase, runtime.commitSha).filter((file) => !isBookkeeping(file, config));
  if (!built.length) return { problem: "its builder commit changes no file to look for" };
  const differs = new Set(changedSince(root, runtime.commitSha, sha));
  const applied = new Set(changedSince(root, landingBase, sha));
  const missing = built.filter((file) => differs.has(file) && !applied.has(file));
  if (missing.length)
    return { problem: `${claim.sha} leaves out ${missing.length} of the ${built.length} file(s) its builder changed: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""}` };
  if (fromEarlierPass) {
    const stillApplied = new Set(changedSince(root, landingBase, gatedHead));
    const undone = built.filter((file) => applied.has(file) && !stillApplied.has(file));
    if (undone.length) return { problem: `${claim.sha} was undone on the branch since, in ${undone.slice(0, 5).join(", ")}${undone.length > 5 ? ", …" : ""}` };
  }
  return { sha };
};

export const openLandingClaims = ({ dag, state, report }) => (report?.fixed ?? [])
  .flatMap((entry) => entry.landed ?? [])
  .filter((claim) => {
    const task = (dag?.tasks ?? []).find((candidate) => String(candidate.id) === claim.task);
    return task && lifecycleOf(task, state) === "integration_failed";
  });

export const fixerLandings = ({ root, config = {}, dag, state, report, gate, passBase }) => {
  const landed = [];
  const refused = [];
  const gatePassed = gate?.status === "passed" && Boolean(gate.fixSha);
  for (const claim of openLandingClaims({ dag, state, report })) {
    if (landed.some((entry) => entry.taskId === claim.task)) continue;
    const refuse = (problem) => refused.push({ taskId: claim.task, problem });
    if (!gatePassed || !passBase) {
      refuse("the fix gate did not pass");
      continue;
    }
    try {
      const { sha, problem } = landingProblem({ root, config, runtime: state.tasks[claim.task], claim, passBase, gatedHead: gate.fixSha });
      if (sha) landed.push({ taskId: claim.task, sha });
      else refuse(problem);
    } catch (error) {
      refuse(error.message);
    }
  }
  return { landed, refused };
};

export const renderUnlandedTasks = (dag, state) => (dag?.tasks ?? [])
  .filter((task) => lifecycleOf(task, state) === "integration_failed" && state.tasks[task.id].commitSha)
  .map((task) => `- task ${task.id}: builder commit \`${state.tasks[task.id].commitSha}\``)
  .join("\n");

export const BROKEN_PROOF_EXITS = new Set([2, 126, 127]);

export const proofIsBroken = (result) => !result?.timedOut
  && (result?.status == null || BROKEN_PROOF_EXITS.has(result.status));

export const settleCloseoutFix = async ({
  root,
  config = {},
  dag,
  epicId,
  headBefore,
  items = [],
  report,
  say = () => {},
  runProof = (command, timeout) => runAsync(command, { cwd: root, timeout }),
  onGateWait = () => {},
  quietHost = waitForQuietHost,
  claimsEarlierLanding = false,
}) => {
  const id = normalizeId(epicId ?? null);
  const head = headSha(root);
  if (!report || !headBefore || !head || (head === headBefore && !claimsEarlierLanding)) return { ok: true, problems: [], proofs: [], unproven: [], failed: [], ledger: null };

  const scope = closeoutFixScope({ dag, items, report });
  const changed = changedSince(root, headBefore, head);
  const guarded = protectedUnlessNamed(changed, items);
  const beyond = changed
    .filter((file) => !guarded.includes(file))
    .filter((file) => !isBookkeeping(file, config) && !pathAllowed(file, scope));
  const docs = standardDocs(root, headBefore, head, report, beyond);
  const outside = beyond.filter((file) => !docs.includes(file));
  const scopeProblems = [
    ...(guarded.length ? [`the fix pass edited ${guarded.join(", ")}, protected files no finding names`] : []),
    ...(outside.length ? [`the fix pass edited ${outside.join(", ")}, outside the paths the epic's tickets allow (${scope.join(", ") || "none"}) and the files its findings name`] : []),
  ];
  if (scopeProblems.length) {
    return {
      ok: false,
      problems: scopeProblems,
      proofs: [],
      unproven: [],
      failed: [],
      ledger: null,
    };
  }

  const { fates } = readFates(root, id);
  const earlier = readProofLedger(root, id).filter((entry) => fates.get(findingId(entry.finding))?.by !== "owner");
  const unproven = report.fixed.filter((entry) => !entry.proof && !entry.duplicateOf).map((entry) => entry.id);
  const fresh = report.fixed.filter((entry) => entry.proof)
    .map((entry) => ({ id: entry.id, finding: entry.title, command: entry.proof, fixedAt: head }));
  const sameProof = (a, b) => a.finding === b.finding && a.command === b.command;
  const toRun = [...earlier.filter((entry) => !fresh.some((other) => sameProof(entry, other))), ...fresh]
    .filter((entry, index, all) => all.findIndex((other) => sameProof(entry, other)) === index);
  const timeout = config.baselineTimeoutMs ?? DEFAULT_BASELINE_TIMEOUT_MS;
  const exitOf = (result) => (result?.timedOut ? CHECK_TIMEOUT_EXIT_CODE : result?.status ?? null);
  const proofs = await withGateLock({ root, config, epic: id, kind: "proof", say }, async ({ lockWaitS }) => {
    onGateWait({ lockWaitS });
    let waited = lockWaitS > 0;
    const ran = [];
    for (const entry of toRun) {
      let result = await runProof(entry.command, timeout);
      const reading = exitOf(result) === 0 ? null : classifyGateFailure({
        output: `${result?.stdout ?? ""}${result?.stderr ?? ""}`,
        timedOut: result?.timedOut === true,
      });
      if (earnsGateRerun(reading)) {
        say(`AUTO: proof \`${entry.command}\` failed on the environment, not the code — ${reading.evidence.join("; ")}. Rerunning it once.`);
        const quietWaitS = await quietHost({ threshold: quietHostLoad(config), kind: "proof rerun", say });
        if (quietWaitS) onGateWait({ quietWaitS, newGate: !waited });
        waited ||= quietWaitS > 0;
        result = await runProof(entry.command, timeout);
      }
      const exit = exitOf(result);
      ran.push({ ...entry, exit, broken: exit !== 0 && proofIsBroken(result), earlier: earlier.includes(entry) });
    }
    return ran;
  });
  const exitText = (proof) => `exited ${proof.exit ?? "non-zero"}${proof.broken ? " (the check itself may be broken)" : ""}`;
  const regressedSetsCommitAside = proofs.filter((proof) => proof.earlier && proof.exit !== 0);
  const failedReopensOnlyItsFinding = fresh
    .map((entry) => ({ entry, proof: proofs.find((ran) => ran.finding === entry.finding && ran.command === entry.command) }))
    .filter(({ proof }) => proof && !proof.earlier && proof.exit !== 0)
    .map(({ entry, proof }) => ({ id: entry.id, finding: entry.finding, command: entry.command, exit: proof.exit, broken: proof.broken }));
  const problems = regressedSetsCommitAside.map((proof) =>
    `a must-fix fixed in an earlier pass came back: \`${proof.command}\` (${proof.finding}) ${exitText(proof)} at ${head.slice(0, 12)}`);
  const ledger = toRun
    .filter((entry) => !failedReopensOnlyItsFinding.some((proof) => proof.finding === entry.finding && proof.command === entry.command))
    .map(({ id: _id, ...entry }) => entry);
  return { ok: !regressedSetsCommitAside.length, problems, proofs, unproven, failed: failedReopensOnlyItsFinding, ledger };
};

export const setAsideFixCommits = ({ root, epicId, headBefore, why }) => {
  const sha = headSha(root);
  const ref = `${SET_ASIDE_REF_PREFIX}/${normalizeId(epicId ?? null) ?? "epic"}`;
  const saved = run(`git update-ref ${shellQuote(ref)} ${shellQuote(sha)}`, { cwd: root });
  if (saved.status !== 0) throw new Error(`could not keep ${sha} on ${ref}: ${String(saved.stderr ?? "").trim()}`);
  const reset = run(`git reset -q --keep ${shellQuote(headBefore)}`, { cwd: root });
  if (reset.status !== 0) throw new Error(`could not move the branch back to ${headBefore}: ${String(reset.stderr ?? "").trim()}`);
  return { sha, ref, tip: headBefore, why };
};

export const reopenSetAsideReport = (report, setAside, { unproven = [], unchecked = null, failed = [] } = {}) => {
  if (!report) return report;
  const failedProof = (entry) => failed.find((proof) => proof.id === entry.id)
    ?? (entry.duplicateOf ? failed.find((proof) => proof.id === entry.duplicateOf) : null);
  const byId = declarantsById(report);
  const hasNoProof = (entry) => {
    const seen = new Set();
    let current = entry;
    while (current && !current.proof && !seen.has(String(current.id))) {
      if (unproven.includes(current.id)) return true;
      seen.add(String(current.id));
      current = byId.get(String(current.duplicateOf));
    }
    return false;
  };
  const proofReason = (proof) => (proof.broken
    ? `the proof \`${proof.command}\` exited ${proof.exit ?? "before it ran"}, which reads as a broken check rather than an unfixed finding; look at the check before trusting either the fix or the finding`
    : `the proof \`${proof.command}\` exited ${proof.exit ?? "non-zero"}, so the fix did not hold; the rest of the pass was kept`);
  const reason = (entry) => (setAside
    ? `set aside: ${setAside.why}; the commit is kept on ${setAside.ref}, not on the branch`
    : unchecked ? `the fix commit could not be checked or set aside: ${unchecked}`
    : hasNoProof(entry) ? "claimed fixed with no proof command, so the runner could not re-run it"
    : failedProof(entry) ? proofReason(failedProof(entry)) : null);
  const reopened = report.fixed.filter((entry) => reason(entry));
  if (!reopened.length) return report;
  const deferred = reopened.map((entry) => {
    const proof = failedProof(entry);
    return {
      id: entry.id,
      title: entry.title,
      reason: reason(entry),
      kind: "needs_human",
      ...(!setAside && !unchecked && entry.duplicateOf && hasNoProof(entry) ? { duplicateOf: entry.duplicateOf } : {}),
      ...(proof?.broken ? { brokenProof: proof.command } : {}),
    };
  });
  return {
    ...report,
    fixed: report.fixed.filter((entry) => !reopened.includes(entry)),
    deferred: [...report.deferred, ...deferred],
    ...(setAside ? { setAside, problems: [...(report.problems ?? []), `set aside: ${setAside.why}`] } : {}),
  };
};

export const fixerAgent = (role, config, scope = null) => ({
  ...roleAgent(role, config, undefined, undefined, null, scope),
  bypassPermissions: role.permissions.bypassPermissions ?? true,
  permissionMode: "default",
  settings: settingsArg(role, config),
});

export const spawnFixer = async ({ root, agent, promptPath, streamPath, epicId }) => {
  const role = roleFor("fixer");
  const addDirs = agent.backend === "codex" ? (gitMetadataDirs(root) ?? []) : [];
  const command = buildAgentCommand(agent, {
    nodeBin: process.execPath.replace(/\/node$/, ""),
    promptPath,
    streamPath,
    taskId: `fix-${epicId}`,
    processName: role.processName(epicId),
    cwd: root,
    addDirs,
  });
  return runAsync(command, { cwd: root, timeout: agent.timeoutMs });
};

export const runFixer = async ({
  root,
  config,
  dag = { tasks: [] },
  branch = null,
  baseBranch = "main",
  verifierReport = undefined,
  skipTasks = [],
  unlanded = "",
  reuse = false,
  ranAt = null,
  runAgent = spawnFixer,
}) => {
  const epic = { id: normalizeId(dag.epic?.id ?? null), title: dag.epic?.title ?? null };
  const head = headSha(root);
  const review = verifierReport === undefined ? readVerifierReport(root, epic.id) : verifierReport;
  if (reuse) {
    const existing = readFixerReport(root, epic.id);
    if (existing && review && (existing.reviewHead ?? null) === (review.head ?? null)) return existing;
  }
  if (!review) return null;

  const items = fixerItems(review, { skipTasks });
  const notQueued = unqueuedFindings(review);
  const unknownNotQueued = unqueuedUnknownCriteria(review, { skipTasks });
  const dir = fixerDir(root, epic.id);
  ensureDir(dir);
  const landedSince = commitsLandedSince({ root, since: readFixerReport(root, epic.id)?.head, head });
  const pass = startPass(dir, ["report.json"]);
  if (!items.length) {
    const report = {
      version: FIXER_REPORT_VERSION,
      pass,
      landedSince,
      ranAt: ranAt ?? new Date().toISOString(),
      reviewHead: review.head ?? null,
      head,
      durationMs: 0,
      status: "nothing_to_do",
      problems: [],
      items,
      ...(notQueued ? { notQueued } : {}),
      ...(unknownNotQueued ? { unknownNotQueued } : {}),
      summary: "",
      fixed: [],
      deferred: [],
      rawPath: null,
      rawTail: "",
    };
    writeFixerReport(root, epic.id, report);
    return report;
  }

  const role = roleFor("fixer");
  const promptPath = resolve(dir, "prompt.md");
  const streamPath = resolve(dir, "stream.jsonl");
  atomicWrite(
    promptPath,
    rolePrompt(role, config, {
      epic,
      branch: branch ?? dag.branch ?? null,
      baseBranch,
      findingsBlock: renderFixerItems(items),
      scope: closeoutFixScope({ dag, items }).join("\n") || "(none)",
      checks: (config?.defaultChecks ?? []).join("\n") || "(this project declares no default checks)",
      schema: FIXER_JSON_SCHEMA,
      unlanded,
    }),
  );
  rmSync(streamPath, { force: true });

  const featureBranch = branch ?? dag.branch ?? null;
  const agent = withTimeBudget(fixerAgent(role, config, [
    ...closeoutFixScope({ dag, items }),
    ...(featureBranch ? changedPaths(root, baseBranch, featureBranch) : []),
  ]), dir);
  const startedAt = Date.now();
  let result;
  try {
    result = await runAgent({ root, agent, promptPath, streamPath, epicId: epic.id });
  } catch (error) {
    result = { status: 1, timedOut: false, stderr: error.message };
  }
  let raw = "";
  try {
    raw = readFileSync(streamPath, "utf8");
  } catch {
    raw = `${result?.stdout ?? ""}${result?.stderr ?? ""}`;
  }
  const report = parseFixerOutput({
    text: reportText(raw) || raw,
    raw,
    items,
    notQueued,
    unknownNotQueued,
    agentStatus: result?.status ?? 1,
    timedOut: Boolean(result?.timedOut),
    durationMs: Date.now() - startedAt,
    ranAt,
    head,
    reviewHead: review.head ?? null,
    streamPath,
  });
  Object.assign(report, { pass, landedSince, modelCheck: modelCheck(raw) });
  writeFixerReport(root, epic.id, report);
  return report;
};
