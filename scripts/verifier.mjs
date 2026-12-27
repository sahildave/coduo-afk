import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import {
  atomicWrite,
  buildAgentCommand,
  ensureDir,
  isMainModule,
  loadConfig,
  looksLikeAuthDeath,
  streamShowsAuthDeath,
  configPath,
  details,
  isStatusFlushPath,
  recommendationWords,
  normalizeId,
  run,
  runAsync,
  DEFAULT_BACKEND,
  shellQuote,
  currentRepo,
  headSha,
} from "./lib.mjs";
import { finalText, reportMessages, reportText, sessionIdOf } from "./agent-stats.mjs";
import { modelCheck } from "./model-check.mjs";
import { preflightSettings, roleAgent, roleFor, rolePrompt, settingsArg } from "./roles.mjs";
import { createRoleCwd, readLaneNote, removeRoleCwd, roleCwd, taskBranch } from "./worktree.mjs";
import {
  filesByTask,
  newUnusedExports,
  parseKnipReport,
  scopeUnchecked,
  seamFiles,
  undeclaredWrites,
  untouchedAllowed,
} from "./reach.mjs";
import { describeFate, findingId, readFates } from "./fate.mjs";
import { gateOf } from "./forecast.mjs";
import { laneVerified } from "./scheduler.mjs";
import { changedPaths } from "./lane-context.mjs";
import { commitsLandedSince, passFileName, renderLandedSince, startPass } from "./pass-reports.mjs";

export const VERIFIER_REPORT_VERSION = 1;

const VERDICTS = ["met", "partial", "unmet", "unknown"];
const AXES = ["standards", "spec", "reach"];
const AXIS_NAME = { standards: "Standards", spec: "Spec", reach: "Reach" };
const SEVERITIES = ["blocker", "major", "minor"];

export const VERIFIER_JSON_SCHEMA = `{
  "summary": "one paragraph, what this epic delivered and what is wrong with it",
  "criteria": [
    { "id": "204.1", "verdict": "met|partial|unmet|unknown",
      "evidence": "file path, symbol or test name that shows it" }
  ],
  "findings": [
    { "axis": "standards|spec|reach", "severity": "blocker|major|minor",
      "title": "one line", "detail": "why it is wrong", "file": "path:line or null",
      "howToShowItFails": "the command, test or input that demonstrates the defect — required for blocker and major" }
  ],
  "mustFix": ["one line per problem you would block the merge for"],
  "seams": [
    { "file": "path two or more tasks both wrote", "tasks": ["657", "661"],
      "read": true, "note": "what the merged file actually does now" }
  ],
  "unwired": [
    { "symbol": "resolveSetting", "file": "path where it is exported" }
  ],
  "skipped": [
    { "tool": "lint|tests|build|typecheck|ast-grep|/code-review",
      "reason": "why it could not run here — denied, unavailable, unwritable tree" }
  ]
}
// "seams" is the Reach axis's lane-vs-lane list. The runner hands you the files
// two or more tasks both wrote; you open each merged file and say what it does
// now. \`read: false\` means you did not open it, and the runner treats that as a
// must-fix — the file went through no review at all.
// "unwired" is a symbol this epic added that has no non-test caller: a control
// wired to nothing. Every entry is a must-fix. [] when you found none, and say
// in \`summary\` that you looked — a search that finds nothing is an answer.
// "skipped" is every gate you could not run in this sandbox — an unwritable
// tree so lint or the tests never started, a tool that returned 403. gh is not
// a gate: the issue text is in your prompt.
// Name it even when you judged the criterion met from other evidence; a "met"
// resting on a gate that never ran is the failure this report exists to catch.
// [] only if every gate ran.`;

const HEADING_RE = /^(#{1,4})\s+(.+?)\s*$/;
const CRITERIA_HEADING_RE = /^acceptance\s+criteria\b/i;
const BULLET_RE = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?(.+?)\s*$/;

const INDENTED = /^\s/;

export const criteriaLinesIn = (body) => {
  const lines = String(body ?? "").split("\n");
  const out = [];
  let depth = null;
  let bulletAcceptsContinuation = false;
  for (const line of lines) {
    const heading = HEADING_RE.exec(line);
    if (heading) {
      bulletAcceptsContinuation = false;
      const level = heading[1].length;
      if (depth !== null && level <= depth) {
        depth = null;
        continue;
      }
      if (depth === null && CRITERIA_HEADING_RE.test(heading[2])) depth = level;
      continue;
    }
    if (depth === null) continue;
    const bullet = BULLET_RE.exec(line);
    if (bullet && bullet[1]) {
      out.push(bullet[1]);
      bulletAcceptsContinuation = true;
      continue;
    }
    const text = line.trim();
    if (!text) {
      bulletAcceptsContinuation = false;
      continue;
    }
    if (!INDENTED.test(line)) bulletAcceptsContinuation = false;
    else if (bulletAcceptsContinuation) out[out.length - 1] += ` ${text}`;
  }
  return out;
};

export const extractAcceptanceCriteria = (dag = {}, epicBody = null) => {
  const out = [];
  const epicId = normalizeId(dag.epic?.id ?? null);
  criteriaLinesIn(epicBody).forEach((text, index) => {
    out.push({ id: `epic.${index + 1}`, taskId: epicId, source: "epic", text });
  });
  for (const task of dag.tasks ?? []) {
    if (gateOf(task) === "after") continue;
    out.push(...taskCriteria(task));
  }
  return out;
};

const taskCriteria = (task) => {
  const id = normalizeId(task.id);
  return criteriaLinesIn(task.body).map((text, index) => ({ id: `${id}.${index + 1}`, taskId: id, source: "task", text }));
};

export const gateChecklist = (dag = {}) =>
  (dag.tasks ?? []).filter((task) => gateOf(task) === "after").flatMap(taskCriteria);

const FENCE_RE = /```[^\n]*\n([\s\S]*?)\n?```/g;

export const lastJsonBlock = (text, accepts = () => true) => {
  const blocks = [...String(text ?? "").matchAll(FENCE_RE)].map((m) => m[1]);
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    try {
      const value = JSON.parse(blocks[i]);
      if (value && typeof value === "object" && !Array.isArray(value) && accepts(value)) return value;
    } catch {
    }
  }
  return null;
};

const looksLikeReview = (block) =>
  Boolean(block) && (
    (typeof block.summary === "string" && block.summary.trim() !== "")
    || (Array.isArray(block.findings) && block.findings.length > 0)
    || (Array.isArray(block.criteria) && block.criteria.length > 0)
  );

const reportShaped = (block) =>
  Boolean(block) && typeof block === "object" && !Array.isArray(block) && (
    typeof block.summary === "string"
    || Array.isArray(block.findings)
    || Array.isArray(block.criteria)
  );

const lastReportBlock = (text) => lastJsonBlock(text, reportShaped) ?? lastJsonBlock(text);

const wholeJsonObject = (text) => {
  try {
    const value = JSON.parse(String(text ?? "").trim());
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

const RUN_VERB = "(?:re-?)?(?:run|runs|ran|running|execute[sd]?|executing|invoke[sd]?|invoking)";
const commandish = (word) =>
  new RegExp(
    `\`[^\`]*\\b${word}\\b[^\`]*\`` +
      `|\\b${RUN_VERB}\\b[^.]{0,20}?\\b${word}\\b` +
      `|\\b${word}\\b[^.]{0,20}?\\b${RUN_VERB}\\b`,
    "i",
  );

const SKIPPABLE_GATES = [
  ["gh", /\bgh\b/i],
  ["lint", /\blint(?:ing|er)?\b/i],
  ["ast-grep", /\bast-grep\b/i],
  ["tests", commandish("(?:tests?|test suite)")],
  ["build", commandish("build")],
  ["typecheck", /\btype-?check\b|\btsc\b/i],
];

const GATE_NEGATION_RE =
  /\b(?:could not|couldn['’]t|cannot|can['’]t|unable to|did not run|didn['’]t run|never ran|was not run|were not run|not available|unavailable|denied|not permitted|returned 403)\b/i;

export const detectSkippedGates = (text) => {
  const prose = String(text ?? "").replace(FENCE_RE, "\n");
  const seen = new Map();
  for (const line of prose.split("\n")) {
    if (!GATE_NEGATION_RE.test(line)) continue;
    const reason = line.trim().replace(/^[-*+]\s*/, "").slice(0, 300);
    for (const [tool, re] of SKIPPABLE_GATES) {
      if (re.test(line) && !seen.has(tool)) seen.set(tool, { tool, reason });
    }
  }
  return [...seen.values()];
};

export const RECOVERED_FINDINGS_CAP = 25;

const NUMBERED_LINE_RE = /^\s{0,3}\d+[.)]\s+(.+?)\s*$/;
const BULLET_LINE_RE = /^\s{0,3}[-*+]\s+(?:\[[ xX]\]\s*)?(.+?)\s*$/;
const TABLE_ROW_RE = /^\s*\|(.+)\|\s*$/;
const PSEUDO_HEADING_RE = /^\s*\*\*([^*]+?)\*\*:?\s*$/;
const FINDINGS_HEADING_RE = /finding|violation|deviation|issue|gap|bug|defect|problem|concern|regression/i;
const VERDICT_LEAD_RE = /^[*_\s]*(?:(?:met|partial|unmet|unknown)\b|\d+\.\d+\b)/i;
const CRITERIA_SECTION_RE = /\bcriteri(?:on|a)\b/i;
const REQUEST_RE =
  /^(?:please|grant|point me|confirm|let me know|tell me|give me|allow|approve|provide|share|send me|(?:can|could|would|will) you|should i|do you)\b/i;
const LEAD_SEVERITY_RE = /^(?:\*\*)?(blocker|major|minor)(?:\*\*)?\s*[:—–-]+\s*(.*)$/i;
const TRAILING_SEVERITY_RE = /(?:\s[—–-]\s*(blocker|major|minor)|\((blocker|major|minor)\))\.?\s*$/i;
const NOTHING_FOUND_RE =
  /^(?:none|nothing|n\/a)\b|\b(?:none found|no findings?|nothing found|no issues?(?: found)?|nothing to report)\b/i;
const CLEAN_RESULT_RE = /[—–-]\s*(?:\d+\s+)?(?:pass(?:ed|es|ing)?|clean|green|ok|succeeded)\b\.?\s*$/i;
const VERDICT_CELL_RE = /^[✅❌🟡❓\s*]*(?:met|partial|unmet|unknown|pass|fail)[*\s]*$/i;
const BOLD_PARAGRAPH_RE = /^\*\*(→\s*)?([^*]+?)\*\*\s*(.*)$/;
const NOT_A_FINDING_TITLE_RE =
  /^(?:summary|verdict|recommendation|overall|conclusion|notes?|context|scope|method|approach|result|status|bottom line|tl;?dr|what|where|how|why|the (?:one|two|three|\w+) things?\b|\d+ of \d+)\b/i;
const BACKTICKED_PATH_RE = /`([\w./\\-]+\.[A-Za-z]\w*(?::\d+(?:-\d+)?)?)`/;
const BOLD_LEAD_RE = /^\*\*(.+?)\*\*\s*[:.\-—–]*\s*(.*)$/;

const axisOfHeading = (text) => {
  if (/\bstandards?\b/i.test(text)) return "standards";
  if (/\breach\b|\bunwired\b|\bseams?\b/i.test(text)) return "reach";
  if (/\bspec\b/i.test(text)) return "spec";
  return null;
};

const findingOfLine = (body, axis) => {
  const lead = LEAD_SEVERITY_RE.exec(body);
  const rest = lead ? lead[2] : body;
  const bold = BOLD_LEAD_RE.exec(rest);
  const title = bold ? bold[1] : rest;
  const detail = bold && bold[2] ? bold[2] : null;
  const trailing = TRAILING_SEVERITY_RE.exec(body);
  const severity = (lead?.[1] ?? trailing?.[1] ?? trailing?.[2] ?? "unknown").toLowerCase();
  const plain = title.replace(/\*\*/g, "").trim();
  if (
    !plain || VERDICT_LEAD_RE.test(body) || REQUEST_RE.test(plain) || /\?\s*$/.test(body) || /\?\**$/.test(plain)
    || NOTHING_FOUND_RE.test(plain) || CLEAN_RESULT_RE.test(body)
  ) return null;
  return {
    axis,
    severity,
    title: title.slice(0, 200),
    detail,
    file: body.match(BACKTICKED_PATH_RE)?.[1] ?? null,
    howToShowItFails: null,
    recovered: "prose",
  };
};

const tableTitle = (cells) => cells.find((cell) => cell && !/^#?\d*$/.test(cell)) ?? null;

const wordsOf = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export const recoverFindingsFromProse = (text) => {
  const prose = String(text ?? "").replace(FENCE_RE, "\n");
  const out = [];
  const seen = new Set();
  const stack = [];
  let previousWasRow = false;
  let tableIsFindings = false;
  let previousBlank = true;
  const add = (finding) => {
    const key = finding && wordsOf(finding.title);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(finding);
  };
  for (const line of prose.split("\n")) {
    const heading = HEADING_RE.exec(line);
    const pseudo = heading ? null : PSEUDO_HEADING_RE.exec(line);
    if (pseudo && /[.!]$/.test(pseudo[1].trim())) {
      previousBlank = false;
      continue;
    }
    if (heading || pseudo) {
      const level = heading ? heading[1].length : 7;
      const name = heading ? heading[2] : pseudo[1];
      while (stack.length && stack.at(-1).level >= level) stack.pop();
      const parent = stack.at(-1);
      const named = axisOfHeading(name);
      stack.push({
        level,
        criteria: (CRITERIA_SECTION_RE.test(name) || Boolean(parent?.criteria))
          && !named && !FINDINGS_HEADING_RE.test(name),
        axis: named ?? parent?.axis ?? null,
        findings: FINDINGS_HEADING_RE.test(name) || Boolean(parent?.findings),
      });
      previousWasRow = false;
      previousBlank = true;
      continue;
    }
    if (stack.at(-1)?.criteria) continue;
    const axis = stack.at(-1)?.axis ?? "spec";
    const inFindings = Boolean(stack.at(-1)?.findings);
    const row = TABLE_ROW_RE.exec(line);
    if (row) {
      const cells = row[1].split("|").map((cell) => cell.trim());
      const separator = cells.every((cell) => /^:?-+:?$/.test(cell));
      if (!previousWasRow) tableIsFindings = cells.some((cell) => FINDINGS_HEADING_RE.test(cell));
      else if ((inFindings || tableIsFindings) && !separator && !cells.some((cell) => VERDICT_CELL_RE.test(cell))) {
        const title = tableTitle(cells);
        const finding = title ? findingOfLine(title, axis) : null;
        if (finding) add({ ...finding, file: line.match(BACKTICKED_PATH_RE)?.[1] ?? null });
      }
      previousWasRow = true;
      previousBlank = false;
      continue;
    }
    previousWasRow = false;
    const paragraphStart = previousBlank;
    previousBlank = !line.trim();
    const numbered = NUMBERED_LINE_RE.exec(line);
    if (numbered) {
      add(findingOfLine(numbered[1], axis));
      continue;
    }
    const bullet = inFindings ? BULLET_LINE_RE.exec(line) : null;
    if (bullet) {
      add(findingOfLine(bullet[1], axis));
      continue;
    }
    const boldParagraph = paragraphStart ? BOLD_PARAGRAPH_RE.exec(line.trim()) : null;
    if (boldParagraph && (boldParagraph[1] || /[.!]$/.test(boldParagraph[2].trim()))) {
      const title = boldParagraph[2].trim();
      if (NOT_A_FINDING_TITLE_RE.test(title)) continue;
      const finding = findingOfLine(title, axis);
      if (finding) add({ ...finding, detail: boldParagraph[3] || null, file: line.match(BACKTICKED_PATH_RE)?.[1] ?? null });
    }
  }
  return out;
};

const titleWords = (text) => new Set(wordsOf(text).split(" ").filter((word) => word.length > 3));

const RESTATED_WORD_SHARE = 0.5;

const fileName = (path) => String(path).split("/").at(-1).replace(/:\d+(?:-\d+)?$/, "");

const restates = (found, entry) => {
  if (found.file && !entry.includes(fileName(found.file))) return false;
  const words = [...titleWords(found.title)];
  const stated = titleWords(entry);
  return words.filter((word) => stated.has(word)).length >= words.length * RESTATED_WORD_SHARE;
};

export const findingsOnlyInProse = (text, report) => {
  const reported = [
    ...report.findings.map((entry) => [entry.title, entry.detail, entry.file].filter(Boolean).join(" ")),
    ...report.mustFix,
    ...report.unwired.map((entry) => `${entry.symbol} unwired, no non-test caller ${entry.file ?? ""}`),
  ];
  return recoverFindingsFromProse(text)
    .filter((found) => !reported.some((entry) => restates(found, entry)))
    .map(({ title, file }) => ({ title, file }));
};

const UNWIRED_PHRASE_RE =
  /\bunwired\b|\bno (?:non-test |production )?callers?\b|\bnever called\b|\bnothing (?:outside (?:a |the )?tests? )?calls\b/i;
const BACKTICKED_SYMBOL_RE = /`([A-Za-z_$][\w$]*)(?:\(\))?`/;

export const recoverUnwiredFromProse = (text) => {
  const prose = String(text ?? "").replace(FENCE_RE, "\n");
  const seen = new Map();
  for (const line of prose.split("\n")) {
    if (!UNWIRED_PHRASE_RE.test(line)) continue;
    const symbol = line.match(BACKTICKED_SYMBOL_RE)?.[1];
    if (!symbol || seen.has(symbol)) continue;
    seen.set(symbol, { symbol, file: line.match(BACKTICKED_PATH_RE)?.[1] ?? null, recovered: "prose" });
  }
  return [...seen.values()];
};

const pickString = (value, fallback = null) =>
  typeof value === "string" && value.trim() ? value.trim() : fallback;

const declaresSkipped = (value) =>
  Array.isArray(value?.skipped) || Array.isArray(value?.gates);

const normalizeSkipped = (value) => {
  const declared = [
    ...(Array.isArray(value?.skipped) ? value.skipped : []),
    ...(Array.isArray(value?.gates) ? value.gates : []).filter(
      (entry) => !(entry?.ran === true || /^(?:ran|passed|ok)$/i.test(String(entry?.status ?? ""))),
    ),
  ];
  const seen = new Map();
  for (const entry of declared) {
    const tool =
      typeof entry === "string"
        ? pickString(entry)
        : pickString(entry?.tool ?? entry?.gate ?? entry?.name);
    if (!tool || seen.has(tool)) continue;
    const reason =
      typeof entry === "string" ? null : pickString(entry?.reason ?? entry?.detail ?? entry?.why);
    seen.set(tool, { tool, reason });
  }
  return [...seen.values()];
};

const pickEnum = (value, allowed, fallback) =>
  allowed.includes(String(value).toLowerCase()) ? String(value).toLowerCase() : fallback;

export const normalizeReport = (value, criteria = []) => {
  const answers = new Map(
    (Array.isArray(value?.criteria) ? value.criteria : [])
      .filter((entry) => entry && typeof entry === "object")
      .map((entry) => [String(entry.id), entry]),
  );
  return {
    summary: pickString(value?.summary, ""),
    criteria: criteria.map((criterion) => {
      const answer = answers.get(criterion.id);
      return {
        id: criterion.id,
        taskId: criterion.taskId,
        source: criterion.source,
        text: criterion.text,
        verdict: answer ? pickEnum(answer.verdict, VERDICTS, "unknown") : "unknown",
        evidence: answer ? pickString(answer.evidence) : null,
      };
    }),
    findings: (Array.isArray(value?.findings) ? value.findings : [])
      .filter((entry) => entry && typeof entry === "object")
      .map((entry) => ({
        axis: pickEnum(entry.axis, AXES, "spec"),
        severity: pickEnum(entry.severity, SEVERITIES, "minor"),
        title: pickString(entry.title, "(untitled finding)"),
        detail: pickString(entry.detail),
        file: pickString(entry.file),
        howToShowItFails: pickString(entry.howToShowItFails),
      })),
    mustFix: (Array.isArray(value?.mustFix) ? value.mustFix : [])
      .map((entry) => pickString(entry))
      .filter(Boolean),
    seams: (Array.isArray(value?.seams) ? value.seams : [])
      .filter((entry) => entry && typeof entry === "object" && pickString(entry.file))
      .map((entry) => ({
        file: pickString(entry.file),
        tasks: (Array.isArray(entry.tasks) ? entry.tasks : []).map((id) => String(id)),
        read: entry.read === true,
        note: pickString(entry.note),
      })),
    unwired: (Array.isArray(value?.unwired) ? value.unwired : [])
      .filter((entry) => entry && typeof entry === "object" && pickString(entry.symbol))
      .map((entry) => ({ symbol: pickString(entry.symbol), file: pickString(entry.file) })),
    skipped: normalizeSkipped(value),
  };
};

const RUNNER_ARTIFACT = /(?:\.afk-runs|\bruns)\/[\w.-]+\/[\w./-]*\.json\b/;

export const artifactCommitAt = (root, relativePath) => {
  try {
    const record = JSON.parse(readFileSync(resolve(root, relativePath), "utf8"));
    return pickString(record.resultingHead) ?? pickString(record.baseSha) ?? null;
  } catch {
    return null;
  }
};

export const changedPathsBetween = (root, from, to) => {
  const result = run(
    `git diff --name-only --no-renames ${shellQuote(from)} ${shellQuote(to)} --`,
    { cwd: root },
  );
  if (result.status !== 0) return null;
  return result.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
};

export const markStaleEvidence = (criteria, { head, artifactCommit, changedPaths }) =>
  (criteria ?? []).map((entry) => {
    if (entry.verdict !== "met" || !head) return entry;
    const hit = String(entry.evidence ?? "").match(RUNNER_ARTIFACT);
    if (!hit) return entry;
    const at = artifactCommit(hit[0]);
    if (!at || at === head) return entry;
    const changed = changedPaths?.(at, head) ?? null;
    if (changed && changed.every(isStatusFlushPath)) return entry;
    return {
      ...entry,
      unverified: `${hit[0]} was written at ${at}; this review read ${head}`,
    };
  });

export const verifierReportCounts = (report) => {
  const criteria = Object.fromEntries(VERDICTS.map((v) => [v, 0]));
  for (const entry of report?.criteria ?? []) {
    criteria[entry.verdict] = (criteria[entry.verdict] ?? 0) + 1;
  }
  const findings = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  for (const entry of report?.findings ?? []) {
    findings[entry.severity] = (findings[entry.severity] ?? 0) + 1;
  }
  return {
    criteria,
    criteriaTotal: (report?.criteria ?? []).length,
    criteriaUnverified: (report?.criteria ?? []).filter((entry) => entry.unverified).length,
    findings,
    findingsTotal: (report?.findings ?? []).length,
    mustFix: (report?.mustFix ?? []).length,
    seams: (report?.seams ?? []).length,
    seamsUnread: (report?.seams ?? []).filter((entry) => !entry.read).length,
    unwired: (report?.unwired ?? []).length,
  };
};

export const parseVerifierOutput = ({
  head = null,
  text = "",
  file = null,
  raw = "",
  criteria = [],
  agentStatus = 0,
  timedOut = false,
  meta = {},
}) => {
  const problems = [];
  let status = "ok";
  if (streamShowsAuthDeath(raw) || looksLikeAuthDeath(text)) {
    status = "auth_failed";
    problems.push(
      "the claude login expired (run `claude auth login`, then rerun `afk verify`)",
    );
  } else if (timedOut) {
    status = "agent_failed";
    problems.push("the verifier agent hit its timeout before it reported");
  } else if (agentStatus !== 0) {
    status = "agent_failed";
    problems.push(`the verifier agent exited ${agentStatus}`);
  }

  const fileBlock = lastJsonBlock(file) ?? wholeJsonObject(file);
  const block = fileBlock ?? lastReportBlock(text);
  const reportChannel = meta.reportPath ? (fileBlock ? "file" : "transcript") : null;
  if (meta.reportPath && file !== null && !fileBlock) {
    problems.push(
      `nothing usable at ${meta.reportPath} — the report was harvested from the agent's transcript instead`,
    );
  }
  if (status === "ok" && !block) {
    status = "unparseable";
    problems.push(
      "the verifier produced no fenced `json` report block; its prose review is kept verbatim below",
    );
  }
  const normalized = normalizeReport(block ?? {}, criteria);
  if (meta.root) {
    normalized.criteria = markStaleEvidence(normalized.criteria, {
      head,
      artifactCommit: (path) => artifactCommitAt(meta.root, path),
      changedPaths: (from, to) => changedPathsBetween(meta.root, from, to),
    });
  }
  if (Array.isArray(meta.unwired)) {
    normalized.unwired = meta.unwired.map((entry) => ({
      symbol: pickString(entry?.symbol),
      file: pickString(entry?.file),
    }));
  }
  if (status === "unparseable") {
    const messages = reportMessages(String(raw ?? ""));
    let recovered = [];
    for (const message of [...(messages.length ? messages : [text])].reverse()) {
      recovered = recoverFindingsFromProse(message);
      if (recovered.length) break;
    }
    normalized.findings = recovered.slice(0, RECOVERED_FINDINGS_CAP);
    if (recovered.length > RECOVERED_FINDINGS_CAP) {
      normalized.recoveredOverflow = recovered.length - RECOVERED_FINDINGS_CAP;
      problems.push(
        `${normalized.recoveredOverflow} more numbered line(s) were recovered from the prose and dropped past the cap of ${RECOVERED_FINDINGS_CAP}; read the raw review below`,
      );
    }
    if (!Array.isArray(meta.unwired)) normalized.unwired = recoverUnwiredFromProse(text);
    if (Array.isArray(meta.seams)) {
      normalized.seams = meta.seams
        .filter((entry) => pickString(entry?.file))
        .map((entry) => ({
          file: pickString(entry.file),
          tasks: (Array.isArray(entry.tasks) ? entry.tasks : []).map((id) => String(id)),
          read: false,
          note: null,
        }));
    }
  }
  const onlyInProse = block ? findingsOnlyInProse(text, normalized) : [];
  if (onlyInProse.length) {
    problems.push(
      `${onlyInProse.length} possible finding(s) stated in the prose are not in the report; the fix pass was not given them`,
    );
  }
  if (!declaresSkipped(block)) normalized.skipped = detectSkippedGates(text);
  if (status === "ok" && !normalized.summary && normalized.findings.length === 0) {
    problems.push(
      "the report block was empty of both a summary and findings — treat it as no review, not as a clean one",
    );
  }

  const report = {
    version: VERIFIER_REPORT_VERSION,
    status,
    epic: meta.epic ?? { id: null, title: null },
    branch: meta.branch ?? null,
    baseBranch: meta.baseBranch ?? null,
    head: head ?? null,
    ranAt: meta.ranAt ?? new Date().toISOString(),
    durationMs: meta.durationMs ?? null,
    reportChannel,
    outstanding: meta.outstanding ?? [],
    ...normalized,
    unparsedFindings: onlyInProse.length,
    proseFindings: onlyInProse.slice(0, RECOVERED_FINDINGS_CAP),
    problems,
    prose: String(text ?? "").trim(),
    artifacts: meta.artifacts ?? {},
  };
  report.counts = verifierReportCounts(report);
  return report;
};

export const verifierDecision = (report) => {
  const judged = judgeReport(report);
  const skippedGates = (report?.skipped ?? []).map((entry) => entry.tool);
  const blind = report?.status === "ok" && skippedGates.length > 0;
  return {
    ...judged,
    recommendation: blind ? "unverified" : judged.recommendation,
    judgement: judged.recommendation,
    skippedGates,
  };
};

const judgeReport = (report) => {
  const counts = report?.counts ?? verifierReportCounts(report ?? {});
  const blocking = [];
  const notes = [];
  if (!report || report.status !== "ok") {
    return {
      recommendation: "inconclusive",
      blocking: [...(report?.problems ?? ["no verifier report"])],
      notes,
    };
  }
  if (counts.findings.blocker > 0) {
    blocking.push(
      `${counts.findings.blocker} blocker finding${counts.findings.blocker === 1 ? "" : "s"}`,
    );
  }
  if (counts.mustFix > 0) {
    blocking.push(`${counts.mustFix} must-fix item${counts.mustFix === 1 ? "" : "s"}`);
  }
  if (counts.unwired > 0) {
    blocking.push(
      `${counts.unwired} symbol${counts.unwired === 1 ? "" : "s"} this epic added with no non-test caller`,
    );
  }
  if (counts.seamsUnread > 0) {
    blocking.push(
      `${counts.seamsUnread} shared file${counts.seamsUnread === 1 ? "" : "s"} written by two or more lanes that this review did not open`,
    );
  }
  if (report.skipped?.length) {
    notes.push(
      `${report.skipped.length} gate(s) could not run in the review sandbox (${report.skipped
        .map((entry) => entry.tool)
        .join(", ")}) — verdicts resting on them are unverified`,
    );
  }
  if (counts.criteriaUnverified > 0) {
    notes.push(
      `${counts.criteriaUnverified} criteri${counts.criteriaUnverified === 1 ? "on" : "a"} marked met from a runner artifact written at a different commit — unverified against the branch this review read`,
    );
  }
  const unshown = (report.findings ?? []).filter(
    (entry) => (entry.severity === "blocker" || entry.severity === "major") && !entry.howToShowItFails,
  ).length;
  if (unshown > 0) {
    notes.push(
      `${unshown} blocker/major finding${unshown === 1 ? "" : "s"} came with no way to show ${unshown === 1 ? "it fails" : "they fail"} — confirm before acting on ${unshown === 1 ? "it" : "them"}`,
    );
  }
  const unmet = counts.criteria.unmet + counts.criteria.partial;
  if (unmet > 0) notes.push(`${unmet} acceptance criteria not fully met`);
  if (counts.criteria.unknown > 0) {
    notes.push(
      `${counts.criteria.unknown} acceptance criteria could not be checked — unknown is not met`,
    );
  }
  if (counts.criteriaTotal === 0) {
    notes.push(
      "no acceptance criteria were extractable from the child issues; this review is diff-only",
    );
  }
  if (blocking.length > 0) return { recommendation: "must-fix", blocking, notes };
  if (unmet > 0) {
    return { recommendation: "criteria-unmet", blocking: [`${unmet} unmet`], notes };
  }
  const reviewSkipped = report.skipped?.find((entry) => /code-review/i.test(entry.tool));
  if (reviewSkipped) {
    return {
      recommendation: "inconclusive",
      blocking: [`/code-review did not run${reviewSkipped.reason ? `: ${reviewSkipped.reason}` : ""}`],
      notes,
    };
  }
  return { recommendation: "clean", blocking, notes };
};

const VERDICT_MARK = { met: "✅", partial: "🟡", unmet: "❌", unknown: "❓" };

const SEVERITY_MARK = { blocker: "🔴", major: "🟠", minor: "⚪", unknown: "❔" };

export const renderVerifierMarkdown = (report, { heading = "## Verifier" } = {}) => {
  if (!report) return `${heading}\n\n_No verifier report._\n`;
  const decision = verifierDecision(report);
  const counts = report.counts ?? verifierReportCounts(report);
  const lines = [
    heading,
    "",
    `**Recommendation: ${recommendationWords(decision)}** — advisory. The runner does not close an epic on this line; a human does.`,
    "",
    `Ran ${report.ranAt} over \`${report.branch ?? "?"}\` against \`${report.baseBranch ?? "?"}\` (status: \`${report.status}\`).`,
  ];
  const landed = renderLandedSince(report.landedSince);
  if (landed) lines.push("", landed);
  if (report.outstanding?.length) {
    lines.push(
      "",
      `> ⏳ Reviewed an epic that had stopped short: ${report.outstanding.join("; ")}. Findings below cover what integrated, not what was never built.`,
    );
  }
  if (report.problems.length > 0) {
    lines.push("", ...report.problems.map((problem) => `> ⚠️ ${problem}`));
  }
  if (report.skipped?.length) {
    lines.push(
      "",
      details({
        summary: `🚧 <b>${report.skipped.length} gate(s) did not run in the review sandbox</b> — `
          + `${report.skipped.map((entry) => entry.tool).join(", ")}. Any verdict below that rests on one is unverified.`,
        body: report.skipped
          .map((entry) => `- \`${entry.tool}\`${entry.reason ? ` — ${entry.reason}` : ""}`)
          .join("\n"),
      }),
    );
  }
  if (report.summary) lines.push("", report.summary);

  if (counts.criteriaTotal > 0) {
    const tally = ["met", "partial", "unmet", "unknown"]
      .map((verdict) => ({ verdict, n: report.criteria.filter((entry) => entry.verdict === verdict).length }))
      .filter((entry) => entry.n)
      .map((entry) => `${VERDICT_MARK[entry.verdict]} ${entry.n} ${entry.verdict}`)
      .join(" · ");
    const failing = report.criteria.filter((entry) => entry.verdict === "unmet" || entry.verdict === "partial");
    const named = failing.slice(0, 6).map((entry) => entry.id).join(", ");
    const overflow = failing.length > 6 ? ` +${failing.length - 6} more` : "";
    lines.push(
      "",
      details({
        summary: `<b>Acceptance criteria — ${counts.criteria.met}/${counts.criteriaTotal} met${
          counts.criteriaUnverified ? `, ${counts.criteriaUnverified} unverified` : ""
        }</b> &nbsp; ${tally}${failing.length ? ` &nbsp; — <b>chase:</b> ${named}${overflow}` : ""}`,
        body: [
      "| | Criterion | Task | Evidence |",
      "| --- | --- | --- | --- |",
      ...report.criteria.map(
        (entry) =>
          `| ${entry.unverified ? "⚠️" : (VERDICT_MARK[entry.verdict] ?? "❓")} | ${entry.text.replace(/\|/g, "\\|")} | #${entry.taskId ?? "?"} | ${(entry.evidence ?? "—").replace(/\|/g, "\\|")}${
            entry.unverified ? ` — **unverified**: ${entry.unverified.replace(/\|/g, "\\|")}` : ""
          } |`,
      ),
        ].join("\n"),
      }),
    );
  } else {
    lines.push(
      "",
      "### Acceptance criteria",
      "",
      "_None extractable — no child issue body carries an `## Acceptance criteria` section, so this review is diff-only._",
    );
  }

  if (report.mustFix.length > 0) {
    lines.push(
      "",
      "### Must fix before this ships",
      "",
      ...report.mustFix.map((item) => `- [ ] ${item}`),
    );
  }

  if (report.seams?.length || report.unwired?.length) {
    const reachLines = [];
    if (report.unwired?.length) {
      reachLines.push(
        ...report.unwired.map(
          (entry) => `- 🔌 \`${entry.symbol}\`${entry.file ? ` (\`${entry.file}\`)` : ""} — added by this epic, no non-test caller${entry.recovered ? " _(recovered from prose)_" : ""}`,
        ),
      );
    }
    if (report.seams?.length) {
      reachLines.push(
        ...report.seams.map(
          (entry) =>
            `- ${entry.read ? "👁️" : "⚠️"} \`${entry.file}\` — written by ${
              entry.tasks.length ? entry.tasks.map((id) => `#${id}`).join(", ") : "two or more lanes"
            }${entry.read ? (entry.note ? `: ${entry.note}` : "") : " — **not opened by this review**"}`,
        ),
      );
    }
    lines.push(
      "",
      details({
        summary: `<b>Reach — ${counts.unwired} unwired, ${counts.seams} lane seam(s)</b>`
          + (counts.seamsUnread ? ` &nbsp; — <b>${counts.seamsUnread} unread</b>` : ""),
        body: reachLines.join("\n"),
      }),
    );
  }

  const unreviewed = report.status !== "ok" ? `unknown (review ${report.status})` : null;
  for (const axis of AXES) {
    const found = report.findings.filter((entry) => entry.axis === axis);
    const name = AXIS_NAME[axis] ?? axis;
    if (found.length === 0) {
      if (unreviewed) lines.push("", `### ${name} — ${unreviewed}`);
      else lines.push("", `### ${name} (0)`, "", "_No findings._");
      continue;
    }
    const bySeverity = ["blocker", "major", "minor", "unknown"]
      .map((severity) => ({ severity, n: found.filter((entry) => entry.severity === severity).length }))
      .filter((entry) => entry.n);
    const blockers = found.filter((entry) => entry.severity === "blocker");
    lines.push(
      "",
      details({
        summary: (unreviewed
          ? `<b>${name} — ${unreviewed}; ${found.length} recovered from prose</b> &nbsp; `
          : `<b>${name} — ${found.length} finding(s)</b> &nbsp; `)
          + bySeverity.map((entry) => `${SEVERITY_MARK[entry.severity] ?? "·"} ${entry.n} ${entry.severity}`).join(" · ")
          + (blockers.length
            ? ` &nbsp; — <b>blocker:</b> ${blockers.map((entry) => entry.title).join("; ")}`
            : ""),
        body: found
          .map((entry) =>
            `- **${entry.severity}** — ${entry.title}${entry.file ? ` (\`${entry.file}\`)` : ""}${entry.recovered ? " _(recovered from prose)_" : ""}${entry.detail ? `\n  ${entry.detail}` : ""}${entry.howToShowItFails ? `\n  Shows it fails: ${entry.howToShowItFails}` : ""}`,
          )
          .join("\n"),
      }),
    );
  }
  if (report.unparsedFindings) {
    const unlisted = report.unparsedFindings - report.proseFindings.length;
    lines.push(
      "",
      details({
        summary: `<b>Stated in prose, not in the report — ${report.unparsedFindings}</b>`,
        body: [
          ...report.proseFindings.map((entry) => `- ${entry.title}${entry.file ? ` (\`${entry.file}\`)` : ""}`),
          ...(unlisted ? [`- and ${unlisted} more in the review's full text`] : []),
        ].join("\n"),
      }),
    );
  }
  if (decision.notes.length > 0) {
    lines.push("", ...decision.notes.map((note) => `_Note: ${note}._`));
  }
  if (report.status !== "ok" && report.prose) {
    lines.push(
      "",
      "<details><summary>Raw review output (no structured block was returned)</summary>",
      "",
      report.prose.slice(0, 8000),
      "",
      "</details>",
    );
  }
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
};

export const renderVerifierOutcome = (report, currentHead = null) => {
  const decision = verifierDecision(report);
  const counts = report.counts ?? verifierReportCounts(report);
  const recordedHead = report.head ?? null;
  const isStale = Boolean(currentHead && recordedHead && currentHead !== recordedHead);
  return [
    `VERIFY: ${report.status} — recommendation ${recommendationWords(decision)}.`,
    ...(isStale
      ? [
          `VERIFY: stale review — it read \`${recordedHead}\` at ${report.ranAt}, but the branch is now at \`${currentHead}\`. Re-run \`afk verify ${report.epic?.id ?? "<epic>"}\`.`,
        ]
      : []),
    `VERIFY: ${counts.criteria.met}/${counts.criteriaTotal} criteria met, ${counts.findingsTotal} findings (${counts.findings.blocker} blocker), ${counts.mustFix} must-fix.`,
    ...(report.skipped ?? []).map(
      (entry) => `VERIFY: gate not run — \`${entry.tool}\`${entry.reason ? `: ${entry.reason}` : ""}`,
    ),
    ...decision.blocking.map((item) => `VERIFY: blocking — ${item}`),
    ...decision.notes.map((note) => `VERIFY: ${note}`),
    "VERIFY: advisory only. This does not mark the epic complete; nothing here changes run state.",
  ].join("\n");
};

export const verifierDir = (root, epicId) =>
  resolve(root, ".afk", "verifier", String(epicId));
export const verifierReportPath = (root, epicId) =>
  resolve(verifierDir(root, epicId), "report.json");

export const verifierScratchReportPath = (epicId) =>
  resolve(
    "/tmp",
    `afk-verifier-${process.getuid?.() ?? "user"}`,
    `${String(epicId ?? "epic")}-${randomUUID().slice(0, 8)}`,
    "report.md",
  );

export const VERIFIER_REPORT_PATH_MARK = "@@AFK_REPORT_PATH@@";

export const VERIFIER_PRIOR_FINDINGS_MARK = "@@AFK_PRIOR_FINDINGS@@";

export const renderPriorFindings = ({ previous = null, ledger = { fates: new Map(), problems: [] } }) => {
  const rows = new Map();
  const add = (title, from) => {
    if (!title) return;
    const id = findingId(title);
    if (!rows.has(id)) rows.set(id, { id, title: String(title), from });
  };
  const reviewed = previous?.head ? String(previous.head).slice(0, 12) : null;
  for (const line of previous?.mustFix ?? []) add(line, reviewed);
  for (const finding of previous?.findings ?? []) add(finding?.title, reviewed);
  for (const entry of ledger.fates.values()) add(entry.title, entry.reviewHead ? String(entry.reviewHead).slice(0, 12) : null);
  if (!rows.size && !ledger.problems.length) return "Previous closeout findings: none. This is the first closeout review of this epic, or no earlier review left a finding.";
  const lines = [...rows.values()].map((row) => {
    const fate = ledger.fates.get(row.id);
    const at = fate?.reviewHead ? String(fate.reviewHead).slice(0, 12) : row.from;
    const head = `- ${row.id} — ${describeFate(fate)}${at ? ` (review ${at})` : ""}: ${row.title}`;
    return fate?.reason ? `${head}\n  reason: ${fate.reason}` : head;
  });
  return [
    "Previous closeout findings for this epic, with the fate each was given by `afk fate` (accepted, fixed or dropped, by the owner or the chief of staff):",
    "",
    ...lines,
    ...ledger.problems.map((problem) => `- (${problem}; treat the findings it held as unfated)`),
    "",
    "You must not raise a fated finding again unless the lines it names changed since the review it was fated at: check with `git diff <that review>..HEAD -- <file>`. If they changed and the problem is still there, raise it with a fresh one-line wording that says what changed, and quote the changed hunk in `detail`. A finding listed with no fate may be raised again if it still holds. Review the whole branch as before; this list is not your scope and is not a reason to skip any other code.",
  ].join("\n");
};

export const VERIFIER_PASS_FILES = ["report.json", "report.md", "review.md"];

export const readVerifierReport = (root, epicId) => {
  const path = verifierReportPath(root, epicId);
  if (!existsSync(path)) return null;
  try {
    const report = JSON.parse(readFileSync(path, "utf8"));
    return report?.version === VERIFIER_REPORT_VERSION ? report : null;
  } catch {
    return null;
  }
};

export const verifierSettingsArg = (role, config = null) => settingsArg(role, config);

export const verifierAgent = (role, config, scope = null) => ({
  ...roleAgent(role, config, undefined, undefined, null, scope),
  bypassPermissions: role.permissions.bypassPermissions ?? true,
  permissionMode: "default",
  settings: verifierSettingsArg(role, config),
});

export const verifierSpawnPlan = ({ agent, cwd, reportPath = null, backend = undefined }) => {
  const scratchDir = reportPath ? dirname(reportPath) : null;
  const codex = (backend ?? agent.backend ?? DEFAULT_BACKEND) === "codex";
  return {
    agent: codex && cwd ? { ...agent, sandbox: "workspace-write" } : agent,
    addDirs: scratchDir ? [scratchDir] : [],
  };
};

const emptyGitTemplateBeside = (reportPath) => {
  const dir = resolve(dirname(reportPath), "git-template");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
};

export const spawnVerifier = async ({ root, agent, promptPath, streamPath, epicId, branch = null, setup = null, reportPath = null, backend = undefined, resume = null, keepCwd = false }) => {
  const role = roleFor("verifier");
  const key = verifierCwdKey(epicId);
  const kept = resume && branch && existsSync(roleCwd(root, key)) ? roleCwd(root, key) : null;
  const cwd = kept ?? (branch ? createRoleCwd({ root, key, ref: branch, setup }) : null);
  const plan = verifierSpawnPlan({ agent, cwd, reportPath, backend });
  const command = buildAgentCommand(resume ? { ...plan.agent, resume } : plan.agent, {
    nodeBin: process.execPath.replace(/\/node$/, ""),
    promptPath,
    streamPath,
    taskId: `verify-${epicId}`,
    processName: role.processName(epicId),
    cwd: cwd ?? root,
    addDirs: plan.addDirs,
  });
  if (!cwd) {
    process.stderr.write(
      `VERIFY: no disposable checkout${branch ? ` of ${branch}` : " (no branch known)"} — reviewing from the project root, where this role can write what it is gating.\n`,
    );
  }
  const gitTemplateDir = reportPath ? emptyGitTemplateBeside(reportPath) : null;
  const env = gitTemplateDir ? { ...process.env, GIT_TEMPLATE_DIR: gitTemplateDir } : process.env;
  try {
    return await runAsync(command, { cwd: cwd ?? root, env, timeout: plan.agent.timeoutMs });
  } finally {
    if (gitTemplateDir) rmSync(gitTemplateDir, { recursive: true, force: true });
    if (cwd && !keepCwd) removeRoleCwd({ root, key });
  }
};

export const verifierCwdKey = (epicId) => `verify-${epicId}`;

const reachReportAt = ({ root, key, ref, command, setup, timeout }) => {
  let cwd = null;
  try {
    cwd = createRoleCwd({ root, key, ref, setup });
    if (!cwd) return null;
    return parseKnipReport(run(command, { cwd, timeout, maxBuffer: 64 * 1024 * 1024 }).stdout);
  } catch {
    return null;
  } finally {
    removeRoleCwd({ root, key });
  }
};

const REACH_REPORT_TIMEOUT_MS = 10 * 60 * 1000;

const integratedVerifications = (root) => {
  try {
    const { tasks } = JSON.parse(readFileSync(resolve(root, ".afk", "state.json"), "utf8"));
    return Object.fromEntries(Object.entries(tasks ?? {}).map(([id, runtime]) => [id, runtime?.taskVerification ?? null]));
  } catch {
    return {};
  }
};

export const collectReach = ({ root, branch, baseBranch = "main", dag = { tasks: [] }, config = {} }) => {
  if (!branch) return null;
  try {
    const log = run(
      `git log --format=%s --name-only ${shellQuote(baseBranch)}..${shellQuote(branch)}`,
      { cwd: root, maxBuffer: 10 * 1024 * 1024 },
    );
    if (log.status !== 0) return null;
    const byTask = filesByTask(log.stdout);
    const seams = seamFiles(log.stdout);
    const verifications = {};
    const integrated = integratedVerifications(root);
    const unreadableNotes = [];
    const untouched = [];
    for (const task of dag.tasks ?? []) {
      const { note, unreadable } = readLaneNote(root, task.id, taskBranch(task.id));
      const verification = note ?? integrated[task.id];
      if (verification) verifications[task.id] = verification;
      if (unreadable && !verification) unreadableNotes.push({ taskId: String(task.id), reason: unreadable });
      const files = byTask.get(String(task.id)) ?? [];
      if (files.length === 0) continue;
      const paths = untouchedAllowed(task.allowedPaths ?? [], files);
      if (paths.length) untouched.push({ taskId: String(task.id), paths });
    }
    return {
      seams,
      undeclaredWrites: undeclaredWrites(verifications),
      scopeUnchecked: scopeUnchecked(verifications),
      unreadableNotes,
      untouchedAllowed: untouched,
      unwired: collectUnwired({ root, branch, baseBranch, dag, config }),
    };
  } catch {
    return null;
  }
};

const commitOf = (root, ref) => {
  const result = run(`git rev-parse --verify --quiet ${shellQuote(`${ref}^{commit}`)}`, { cwd: root });
  return result.status === 0 ? result.stdout.trim() : null;
};

const holdsSameCode = (root, laneCommit, reviewedHead) =>
  laneCommit === reviewedHead
  || (changedPathsBetween(root, laneCommit, reviewedHead)?.every(isStatusFlushPath) ?? false);

const laneRecordOf = (root, id, taskRecords) => {
  const branch = taskBranch(id);
  const note = readLaneNote(root, id, branch).note;
  if (note) return { verification: note, ref: branch };
  const runtime = taskRecords?.[String(id)];
  if (!runtime?.taskVerification) return null;
  return { verification: runtime.taskVerification, ref: runtime.commitSha ?? null };
};

export const laneChecksProvenAt = ({ root, tasks = [], reviewedHead, taskRecords = {} }) => {
  if (!reviewedHead) return [];
  return tasks.flatMap((task) => {
    const record = laneRecordOf(root, task.id, taskRecords);
    const verification = record?.verification ?? null;
    const commit = laneVerified(verification) && record.ref ? commitOf(root, record.ref) : null;
    if (!commit || !holdsSameCode(root, commit, reviewedHead)) return [];
    const commands = verification.checks.filter((check) => check.code === 0 && !check.skipped).map((check) => check.command);
    return commands.length ? [{ taskId: String(task.id), commit, commands }] : [];
  });
};

export const checklistItemsLeftOpen = ({ root, tasks = [], taskRecords = {} }) =>
  tasks.flatMap((task) => {
    const items = laneRecordOf(root, task.id, taskRecords)?.verification?.openChecklistItems ?? [];
    return items.length ? [{ taskId: String(task.id), items }] : [];
  });

const collectUnwired = ({ root, branch, baseBranch, dag, config }) => {
  const command = config?.reachReport;
  if (!command) return null;
  const mergeBase = run(
    `git merge-base ${shellQuote(baseBranch)} ${shellQuote(branch)}`,
    { cwd: root },
  );
  if (mergeBase.status !== 0) return null;
  const epicId = normalizeId(dag?.epic?.id ?? null) ?? "epic";
  const at = (key, ref) =>
    reachReportAt({
      root,
      key: `reach-${key}-${epicId}`,
      ref,
      command,
      setup: config?.worktreeSetup,
      timeout: REACH_REPORT_TIMEOUT_MS,
    });
  const base = at("base", mergeBase.stdout.trim());
  const head = at("head", branch);
  if (!base || !head) return null;
  return newUnusedExports(base, head);
};

const WAITING_RE = new RegExp(
  [
    String.raw`\bstill (?:running|executing|in progress)\b`,
    String.raw`\b(?:is|are) (?:still |now )?(?:running|executing)\b`,
    String.raw`\bwaiter is armed\b`,
    String.raw`\blet me wait\b`,
    String.raw`\bwait(?:ing)? (?:for|on|until) (?:the |it |them |this )?(?:build|suite|tests?|run|command|job|process|checks?|gates?|script|output|results?|summary|lint|typecheck|compile)`,
    String.raw`\b(?:I'll|I will|will)\b[^.]{0,80}\b(?:once|when|after) (?:it|they|this|that|the \w+) (?:fires?|finish(?:es)?|completes?|returns?|(?:is|are) done)\b`,
  ].join("|"),
  "i",
);
const NOT_WAITING_RE = /\bnothing (?:is )?(?:still )?running\b|\bwaiting (?:on|for) (?:a |the )?(?:human|person|reviewer|sign-?off)|\bsign-?off\b/i;

export const endsWaiting = (raw) => {
  const last = finalText(String(raw ?? ""));
  return Boolean(last) && WAITING_RE.test(last) && !NOT_WAITING_RE.test(last) && !lastJsonBlock(last);
};

export const VERIFIER_NUDGE_TIMEOUT_MS = 10 * 60 * 1000;

export { sessionIdOf };

export const verifierNudge = ({ waiting = true } = {}) =>
  waiting ? [
    "Your last message said you were waiting on a background command. Nothing will wake this session when it finishes: once this turn ends, what you have said is harvested as your review.",
    "",
    "Finish in the foreground of THIS turn. Run whatever you were waiting on again, in the foreground, and wait for it here. Start nothing in the background.",
    "",
    "Then give the report now: the fenced `json` block, in the schema you were given, as the LAST thing in your final message. If a check still cannot finish, say so in `skipped` and give the report anyway.",
  ].join("\n") : [
    `Your session ended with no report: your messages carried no fenced \`json\` block. Once this turn ends, your prose is harvested as the review, and every criterion it does not state in the schema reads \`unknown\`.`,
    "",
    "Do not redo the review. Turn the verdicts you already reached into the fenced `json` block, in the schema you were given, and make it the LAST thing in your final message. That block is the report: write no file.",
  ].join("\n");

const OWNER_ONLY_DIR_MODE = 0o700;

export const runVerifier = async ({
  root,
  config,
  dag = { tasks: [] },
  epicBody = null,
  branch = null,
  baseBranch = "main",
  outstanding = [],
  reuse = false,
  gate = null,
  ranAt = null,
  scratchReportPath = null,
  taskRecords = {},
  runAgent = spawnVerifier,
}) => {
  const epic = {
    id: normalizeId(dag.epic?.id ?? null),
    title: dag.epic?.title ?? null,
  };
  const featureBranch = branch ?? dag.branch ?? null;
  const head = headSha(root);
  if (reuse) {
    const existing = readVerifierReport(root, epic.id);
    const gateIds = new Set(gateChecklist(dag).map((entry) => entry.id));
    const scoresGate = (existing?.criteria ?? []).some((entry) => gateIds.has(entry?.id));
    if (existing && !scoresGate && (existing.head ?? null) === (head ?? null)) return { ...existing, reused: true };
  }

  const criteria = extractAcceptanceCriteria(dag, epicBody);
  const reach = collectReach({ root, branch: featureBranch, baseBranch, dag, config });
  const reviewedHead = featureBranch ? commitOf(root, featureBranch) : head;
  const provenChecks = { reviewedHead, lanes: laneChecksProvenAt({ root, tasks: dag.tasks, reviewedHead, taskRecords }) };
  const role = roleFor("verifier");
  const dir = verifierDir(root, epic.id);
  ensureDir(dir);
  const promptPath = resolve(dir, "prompt.md");
  const streamPath = resolve(dir, "stream.jsonl");
  const derivedScratch = !scratchReportPath;
  const reportPath = scratchReportPath ?? verifierScratchReportPath(epic.id);
  const previous = readVerifierReport(root, epic.id);
  const pass = startPass(dir, VERIFIER_PASS_FILES);
  const landedSince = commitsLandedSince({ root, since: previous?.head, head });
  const priorFindings = renderPriorFindings({ previous, ledger: readFates(root, epic.id) });
  const withPrior = (text) => (text.includes(VERIFIER_PRIOR_FINDINGS_MARK)
    ? text.replaceAll(VERIFIER_PRIOR_FINDINGS_MARK, priorFindings)
    : `${text.trimEnd()}\n\n${priorFindings}\n`);
  atomicWrite(
    promptPath,
    withPrior(rolePrompt(role, config, {
      epic,
      epicBody,
      branch: featureBranch,
      baseBranch,
      criteria,
      tasks: dag.tasks ?? [],
      gate,
      provenChecks,
      leftOpen: checklistItemsLeftOpen({ root, tasks: dag.tasks, taskRecords }),
      schema: VERIFIER_JSON_SCHEMA,
      reach,
    }).replaceAll(VERIFIER_REPORT_PATH_MARK, reportPath)),
  );
  rmSync(streamPath, { force: true });
  rmSync(reportPath, { force: true });
  ensureDir(dirname(reportPath));
  if (derivedScratch) chmodSync(dirname(reportPath), OWNER_ONLY_DIR_MODE);

  const agent = verifierAgent(role, config, [
    ...(dag.tasks ?? []).flatMap((task) => task.ticketPaths ?? []),
    ...(featureBranch ? changedPaths(root, baseBranch, featureBranch) : []),
  ]);
  const startedAt = Date.now();
  const spawnArgs = {
    root,
    agent,
    keepCwd: true,
    promptPath,
    streamPath,
    epicId: epic.id,
    branch: featureBranch,
    setup: config.worktreeSetup,
    reportPath,
  };
  const spawnAndRead = async (args) => {
    let outcome;
    try {
      outcome = await runAgent(args);
    } catch (error) {
      outcome = { status: 1, timedOut: false, stderr: error.message };
    }
    try {
      return { result: outcome, raw: readFileSync(args.streamPath, "utf8") };
    } catch {
      return { result: outcome, raw: `${outcome?.stdout ?? ""}${outcome?.stderr ?? ""}` };
    }
  };
  let { result, raw } = await spawnAndRead(spawnArgs);
  let nudge = null;
  const alreadyReported = (counts = looksLikeReview) => {
    let scratch = "";
    try {
      scratch = readFileSync(reportPath, "utf8");
    } catch {}
    return [lastJsonBlock(scratch) ?? wholeJsonObject(scratch), lastReportBlock(reportText(raw))].some(counts);
  };
  let cwdHeld = true;
  const waiting = endsWaiting(raw);
  const unreported = waiting ? !alreadyReported() : !alreadyReported(reportShaped);
  if (result?.status === 0 && !result?.timedOut && unreported) {
    const sessionId = sessionIdOf(raw);
    if (!sessionId) {
      if (waiting) nudge = { sent: false, waiting, reason: "no session id in the transcript to resume" };
    } else {
      const nudgePromptPath = resolve(dir, "nudge.md");
      const nudgeStreamPath = resolve(dir, "stream-nudge.jsonl");
      atomicWrite(nudgePromptPath, `${verifierNudge({ waiting })}\n`);
      rmSync(nudgeStreamPath, { force: true });
      const second = await spawnAndRead({
        ...spawnArgs,
        agent: { ...agent, timeoutMs: Math.min(agent.timeoutMs ?? Infinity, VERIFIER_NUDGE_TIMEOUT_MS) },
        promptPath: nudgePromptPath,
        streamPath: nudgeStreamPath,
        resume: sessionId,
        keepCwd: false,
      });
      cwdHeld = false;
      const status = second.result?.status ?? 1;
      const timedOut = Boolean(second.result?.timedOut);
      const problem = timedOut
        ? `the nudge timed out after ${Math.round(Math.min(agent.timeoutMs ?? Infinity, VERIFIER_NUDGE_TIMEOUT_MS) / 1000)}s (exit ${status})`
        : streamShowsAuthDeath(second.raw)
          ? `the nudge exited ${status}: the claude login expired`
          : status !== 0
            ? `the nudge exited ${status}`
            : null;
      if (problem) nudge = { sent: true, waiting, status, ...(timedOut ? { timedOut } : {}), problem };
      else {
        raw = `${raw}\n${second.raw}`;
        nudge = { sent: true, waiting, status };
      }
    }
  }
  if (cwdHeld && runAgent === spawnVerifier && featureBranch) removeRoleCwd({ root, key: verifierCwdKey(epic.id) });
  const durationMs = Date.now() - startedAt;
  const text = reportText(raw) || raw;
  atomicWrite(resolve(dir, passFileName("review.md", pass)), `${text}\n`);
  atomicWrite(resolve(dir, "review.md"), `${text}\n`);
  let fileText = null;
  try {
    fileText = readFileSync(reportPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") fileText = "";
  }
  if (fileText) atomicWrite(resolve(dir, "report-block.md"), fileText);
  rmSync(reportPath, { force: true });
  if (derivedScratch) rmSync(dirname(reportPath), { recursive: true, force: true });

  const report = parseVerifierOutput({
    head,
    text,
    file: fileText,
    raw,
    criteria,
    agentStatus: result?.status ?? 1,
    timedOut: Boolean(result?.timedOut),
    meta: {
      epic,
      root,
      branch: featureBranch,
      baseBranch,
      reportPath,
      unwired: reach?.unwired ?? null,
      seams: reach?.seams ?? null,
      ranAt: ranAt ?? new Date(startedAt).toISOString(),
      durationMs,
      outstanding,
      artifacts: {
        prompt: promptPath,
        stream: streamPath,
        review: resolve(dir, "review.md"),
        report: verifierReportPath(root, epic.id),
      },
    },
  });
  if (nudge) {
    const { waiting: endedWaiting, ...recorded } = nudge;
    report.nudge = recorded;
    const cause = endedWaiting ? "the review ended waiting on a background command" : "the review ended with no report block";
    if (!nudge.sent)
      report.problems.push(`${cause} and could not be nudged (${nudge.reason}); harvested as it stood`);
    else if (nudge.problem)
      report.problems.push(`${cause}; ${nudge.problem}, so the first session's review is kept as it stood`);
  }
  report.modelCheck = modelCheck(raw);
  Object.assign(report, { pass, landedSince });
  for (const [name, body] of [
    ["report.json", `${JSON.stringify(report, null, 2)}\n`],
    ["report.md", renderVerifierMarkdown(report)],
  ]) {
    atomicWrite(resolve(dir, passFileName(name, pass)), body);
    atomicWrite(resolve(dir, name), body);
  }
  return report;
};

const usage = `Usage:
  node scripts/verifier.mjs <issue> [--repo=<owner/name>] [--base=<branch>]
                                    [--reuse] [--json] [--markdown] [--full]`;

export const REPORT_LINE_BUDGET = 60;

export const truncateReport = (
  text,
  { full = false, budget = REPORT_LINE_BUDGET } = {},
) => {
  const body = String(text ?? "");
  const lines = body.split("\n");
  if (full || lines.length <= budget) return body;
  return [
    ...lines.slice(0, budget),
    "",
    `VERIFY: ${lines.length - budget} more lines withheld of ${lines.length} — pass --full to print the whole report.`,
  ].join("\n");
};

const cli = async () => {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const hit = args.find((arg) => arg.startsWith(`--${name}=`));
    if (hit !== undefined) return hit.slice(name.length + 3);
    const at = args.indexOf(`--${name}`);
    if (at !== -1 && args[at + 1] && !args[at + 1].startsWith("--")) return args[at + 1];
    return null;
  };
  const root = process.cwd();
  const positional = args.filter((arg) => !arg.startsWith("--"));
  const number = normalizeId(String(positional[0] ?? "").replace(/^#/, ""));
  if (!/^\d+$/.test(number ?? "")) {
    console.error(usage);
    return 1;
  }
  if (!existsSync(configPath(root))) {
    console.error(
      `VERIFY: no .afk-setup/config.yaml at ${configPath(root)} — it says how this stack is verified and the runner will not guess.`,
    );
    return 1;
  }
  const config = loadConfig(root);
  const repoFlag = flag("repo");
  const repo =
    repoFlag ??
    currentRepo(root) ?? "";
  if (!repo) {
    console.error("VERIFY: cannot tell which repository this is. Pass --repo=<owner/name>.");
    return 1;
  }
  const baseBranch = flag("base") || "main";

  const { fetchEpic, epicToDag } = await import("./epic.mjs");
  const { parseEpicBlock } = await import("./epic-spec.mjs");
  const fetched = fetchEpic({ repo, number });
  const spec = parseEpicBlock(fetched.body ?? "");
  const dag = epicToDag(spec, fetched.children ?? [], config, fetched);

  const report = await runVerifier({
    root,
    config,
    dag,
    epicBody: fetched.body ?? "",
    branch: dag.branch,
    baseBranch,
    reuse: args.includes("--reuse"),
  });
  const full = args.includes("--full");
  if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else if (args.includes("--markdown"))
    console.log(truncateReport(renderVerifierMarkdown(report), { full }));
  else console.log(truncateReport(renderVerifierOutcome(report), { full }));
  return report.status === "ok" ? 0 : 1;
};

if (isMainModule(import.meta.url)) {
  cli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(`VERIFY: ${error.message}`);
      process.exitCode = 1;
    });
}
