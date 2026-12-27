import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
  atomicWrite,
  buildAgentCommand,
  checkFailed,
  ensureDir,
  isMainModule,
  loadConfig,
  looksLikeAuthDeath,
  streamShowsAuthDeath,
  configPath,
  normalizeId,
  runAsync,
} from "./lib.mjs";
import { reportText } from "./agent-stats.mjs";
import { LedgerError, normalizeEntry } from "./ledger.mjs";
import { modelCheck } from "./model-check.mjs";
import { INFRA_FAILURE_MS, isNoOpDecision, looksLikeInfra, neverReachedApi } from "./scheduler.mjs";
import { roleAgent, roleFor, rolePrompt, settingsArg } from "./roles.mjs";
import { createRoleCwd, removeRoleCwd } from "./worktree.mjs";

export const SUPERVISOR_DECISION_VERSION = 1;

const LIMIT_RE = /usage limit|rate limit|quota/i;

export const SUPERVISOR_EVENTS = [
  "lane_failed",
  "integration_failed",
  "lane_blocked",
  "gate_reached",
  "epic_ended",
  "question",
];

export const CLASSIFICATIONS = {
  lane_failed: ["infra", "quota", "bad-ticket", "flaky", "unclear"],
  integration_failed: ["conflict", "broken-base", "infra", "quota", "unclear"],
  lane_blocked: ["needs-human", "no-op-ticket", "unclear"],
  gate_reached: ["gate"],
  epic_ended: ["done", "partial", "halted"],
  question: ["answer"],
};

export const RECOMMENDATIONS = {
  lane_failed: ["retry-clean", "salvage", "halt", "leave"],
  integration_failed: ["retry-clean", "salvage", "halt", "leave"],
  lane_blocked: ["wake-human", "leave"],
  gate_reached: ["wake-human", "leave"],
  epic_ended: ["wake-human", "leave"],
  question: ["answer"],
};

const CONFIDENCE = ["high", "medium", "low"];

export const SUPERVISOR_JSON_SCHEMA = `{
  "classification": "one of the values listed above",
  "confidence": "high|medium|low",
  "recommendation": "one of the values listed above",
  "reasoning": "why, naming the specific evidence that decided it",
  "answer": "two or three plain sentences for the human",
  "resetsAt": "ISO-8601 timestamp, or null",
  "wake": true,
  "actions": [
    { "command": "reset", "args": { "taskIds": ["207"] }, "why": "one line" }
  ]
}`;

const clip = (value, budget) => {
  const text = String(value ?? "");
  return text.length > budget ? `${text.slice(0, budget)}\n…[${text.length - budget} more chars]` : text;
};

const ids = (value) =>
  (Array.isArray(value) ? value : [value])
    .map((entry) => normalizeId(entry))
    .filter((entry) => entry !== null && /^[\w.-]+$/.test(entry));

const LEDGER_TEXT_MAX = 500;

const ledgerEntryOf = ({ type, source, text, appliesTo } = {}) => {
  const [from] = ids(source);
  if (typeof type !== "string" || !from || typeof text !== "string") return null;
  try {
    return normalizeEntry({ type, source: from, text: text.slice(0, LEDGER_TEXT_MAX), appliesTo: ids(appliesTo) });
  } catch (error) {
    if (error instanceof LedgerError) return null;
    throw error;
  }
};

export const SUPERVISOR_ACTIONS = {
  reset: ({ taskIds } = {}) => {
    const list = ids(taskIds);
    return list.length ? ["reset", ...list] : null;
  },
  run: ({ taskId, dagPath } = {}) => {
    const [id] = ids(taskId);
    return id && dagPath ? ["run", `--task=${id}`, `--dag=${dagPath}`] : null;
  },
  ledger: (args) => {
    const entry = ledgerEntryOf(args);
    return entry && [
      "ledger",
      "add",
      `--type=${entry.type}`,
      `--source=${entry.source}`,
      `--text=${entry.text}`,
      ...(entry.applies_to.length ? [`--applies-to=${entry.applies_to.join(",")}`] : []),
    ];
  },
  status: () => ["status"],
  stats: ({ taskIds } = {}) => ["stats", ...ids(taskIds)],
};

const ACTION_ARGS = {
  reset: '`{"taskIds": ["<task id>"]}`',
  run: '`{"taskId": "<task id>"}`, and a run started from a DAG file',
  ledger: '`{"type": "<lowercase slug such as constraint, gotcha or api-shape>", "source": "<task id that found it>", "text": "<the finding>", "appliesTo": ["<task id that should see it>"]}`; only `appliesTo` is optional',
};

const supervisorCanCorrect = (name) => name === "ledger";

const PROPOSED_ARGS_LOG_MAX = 2_000;
export const proposedArgs = (entry) =>
  entry.args === undefined ? "" : clip(JSON.stringify(entry.args), PROPOSED_ARGS_LOG_MAX);

const LOOP_VERBS = /^(pass|passed|fail|failed|integrate|merge|schedule|start|close|skip)$/i;

export const supervisorCommands = (decision, { dagPath = null } = {}) => {
  const commands = [];
  const refused = [];
  for (const action of decision?.actions ?? []) {
    const name = String(action?.command ?? "").trim();
    const args = action?.proposed ?? action?.args ?? {};
    const build = Object.prototype.hasOwnProperty.call(SUPERVISOR_ACTIONS, name)
      ? SUPERVISOR_ACTIONS[name]
      : null;
    if (!build) {
      refused.push({
        command: name || "(unnamed)",
        why: LOOP_VERBS.test(name)
          ? `\`${name}\` is a lifecycle transition; the supervisor does not own those and cannot ask for one`
          : `\`${name}\` is not an afk command the supervisor may propose`,
        args,
        malformed: false,
      });
      continue;
    }
    const argv = build({ ...(action?.args ?? {}), dagPath });
    if (!argv) {
      refused.push({
        command: name,
        why: `\`${name}\` was proposed without the arguments it needs: ${ACTION_ARGS[name]}`,
        args,
        malformed: supervisorCanCorrect(name),
      });
      continue;
    }
    commands.push({
      argv,
      why: typeof action?.why === "string" ? action.why.trim() : null,
      ...(name === "ledger" ? { ledgerEntry: ledgerEntryOf(action.args) } : {}),
    });
  }
  return { commands, refused };
};

const CHECK_OUTPUT_BUDGET = 2_000;
const CHECK_OUTPUT_HEAD = 500;

const clipCheckOutput = (value) => {
  const text = String(value ?? "");
  if (text.length <= CHECK_OUTPUT_BUDGET) return text;
  const head = text.slice(0, CHECK_OUTPUT_HEAD);
  const tail = text.slice(text.length - (CHECK_OUTPUT_BUDGET - CHECK_OUTPUT_HEAD));
  return `${head}\n…[${text.length - CHECK_OUTPUT_BUDGET} more chars]\n${tail}`;
};

const REVIEW_ITEM_BUDGET = 1_000;

const clipReviewItems = (items) =>
  items?.map((item) => ({ ...item, text: clip(item.text, REVIEW_ITEM_BUDGET) })) ?? null;

export const supervisorEvidence = (event, context = {}) => {
  const base = {
    event,
    epic: context.epic ? { id: normalizeId(context.epic.id), title: context.epic.title ?? null } : null,
    branch: context.branch ?? null,
    at: context.at ?? new Date().toISOString(),
  };
  if (event === "question") {
    return {
      ...base,
      question: clip(context.question, 4_000),
      run: context.run ?? null,
    };
  }
  if (event === "gate_reached") {
    return {
      ...base,
      gate: context.gate ?? "before",
      taskIds: ids(context.taskIds ?? context.taskId),
      titles: context.titles ?? null,
      run: context.run ?? null,
    };
  }
  if (event === "epic_ended") {
    return {
      ...base,
      halted: context.halted ?? null,
      delivery: context.delivery
        ? { step: context.delivery.step ?? null, message: clip(context.delivery.message, 1_000) }
        : null,
      tally: context.tally ?? null,
      run: context.run ?? null,
      verifier: context.verifier
        ? {
            status: context.verifier.status ?? null,
            recommendation: context.verifier.recommendation ?? null,
            judgement: context.verifier.judgement ?? null,
            skippedGates: context.verifier.skippedGates ?? [],
            blocking: (context.verifier.blocking ?? []).map((reason) => clip(reason, REVIEW_ITEM_BUDGET)),
            mustFix: clipReviewItems(context.verifier.mustFix),
            unmetCriteria: clipReviewItems(context.verifier.unmetCriteria),
            openMinorFindings: context.verifier.openMinorFindings ?? null,
            reportPath: context.verifier.reportPath ?? null,
          }
        : null,
      closeoutPath: context.closeoutPath ?? null,
    };
  }

  const verification = context.verification ?? {};
  const failedCheck = (verification.checks ?? []).find(
    (check) => !check?.skipped && check?.code !== 0 && check?.code !== null,
  );
  return {
    ...base,
    taskId: normalizeId(context.taskId),
    title: context.task?.title ?? null,
    attempt: context.attempt ?? verification.attempt ?? null,
    ...(event === "integration_failed"
      ? {
          failureReason: clip(context.failureReason, 1_000),
          removed: context.removed ?? [],
          integrationBase: context.integrationBase ?? null,
        }
      : {}),
    agentExitCode: verification.agentExitCode ?? null,
    timedOut: Boolean(verification.timedOut),
    durationMs: verification.durationMs ?? null,
    authFailure: Boolean(verification.authFailure),
    agentDied: Boolean(verification.agentDied),
    rateLimited: Boolean(verification.rateLimited),
    producedFiles: (verification.producedFiles ?? []).length,
    tokens: verification.tokens ?? null,
    neverReachedApi: neverReachedApi(verification),
    keptOutsideDeclaredPaths: verification.keptOutsideDeclaredPaths ?? null,
    failedCheck: failedCheck
      ? {
          command: failedCheck.command,
          code: failedCheck.code,
          timedOut: Boolean(failedCheck.timedOut),
          output: clipCheckOutput(failedCheck.output),
        }
      : null,
    checksRun: (verification.checks ?? []).length,
    recentFailures: (context.recentFailures ?? []).map((entry) => ({
      taskId: normalizeId(entry.taskId),
      durationMs: entry.durationMs ?? null,
    })),
    artifacts: {
      ...(verification.checklistPath ? { checklist: verification.checklistPath } : {}),
      ...(context.artifacts ?? {}),
    },
    tail: clip(context.tail, 4_000),
  };
};

const TIMEOUT_SIGN = /timed out after \d+|timeout of \d+ ?ms exceeded|timeout \d+ ?ms exceeded|exceeded timeout of \d+/i;
const TIMEOUT_REASON = "a test gave up waiting rather than failing an assertion";

const FAILED_TEST_LINE = /\bFAIL\b|❯|✘|×|\bnot ok\b|^\s*\d+\) /;
const TEST_FILE = /[\w@.\/-]*[\w@-]\.(?:test|spec)\.[cm]?[jt]sx?\b/g;

const failedTestFiles = (lines) => [...new Set(lines
  .filter((line) => FAILED_TEST_LINE.test(line))
  .flatMap((line) => line.match(TEST_FILE) ?? [])
  .map((file) => file.replace(/^\.\//, "")))];

const inDiff = (file, changed) => changed.some((path) => path === file || path.endsWith(`/${file}`));

const ENVIRONMENT_SIGNS = [
  [/EADDRINUSE|address already in use|port \d+ is (?:already )?in use/i, "a port was already held"],
  [/ECONNREFUSED|ECONNRESET|socket hang up/i, "a local service refused or dropped the connection"],
  [/schema cache/i, "a schema cache was not ready"],
  [/GitHub returned HTTP 5\d\d\b|api\.github\.com\S*\s.*\b5\d\d\b/i, "GitHub returned a server error"],
  [TIMEOUT_SIGN, TIMEOUT_REASON],
];

const TICKET_SIGN = /AssertionError|SyntaxError|TypeError|ReferenceError|error TS\d+/;

const ASSERTION_SIGN = /^\s*(?:(?:E|→|Uncaught|name:)\s*'?)?AssertionError\b|^\s*(?:→\s*)?(?:Error: )?expect\((?:received|locator|page)\)/;

const FAILURE_HEADER = /\bFAIL\b|[❯✘✖×●]|\bnot ok\b|^\s*\d+\) /;
const STACK_FRAME = /:\d+:\d+\)?\s*$/;
const PASSED_RESULT = /^\s*(?:[✓✔√]|ok \d+|PASS\b)/;
const CAPTURED_LOG = /^\s*console\.\w+\s*$|^(?:stdout|stderr) \|/;
const ERROR_LINE = /^\s*(?:(?:→|E|Uncaught|Caused by:|\[?cause\]?:|\[errors\]:)\s*)*\[?\s*(?:\w*Error\b|(?:error|code|message|thrown):|(?:connect|listen|read|write) E[A-Z]+|socket hang up|Test time)/;

const RECEIVED_LINE = /^\s*(?:\+\s|Received:)/;
const CAPTURED_TEST = /^(?:stdout|stderr) \|\s*(.+?)\s*$/;
const INDENTED = /^\s+\S/;
const EXPECTED_LINE = /^\s*(?:-\s|Expected:)/;
const OUTAGE_SIGNS = ENVIRONMENT_SIGNS.filter(([pattern]) => pattern !== TIMEOUT_SIGN).map(([pattern]) => pattern);

const readFailures = (lines) => {
  const errorLines = [];
  let failedAssertion = null;
  let unownedAssertion = null;
  let inFailure = false;
  let inCapturedLog = false;
  let messageNext = false;
  const captures = [];
  const headers = [];
  for (const line of lines) {
    if (PASSED_RESULT.test(line) || CAPTURED_LOG.test(line)) {
      inFailure = false;
      messageNext = false;
      inCapturedLog = CAPTURED_LOG.test(line);
      if (inCapturedLog) captures.push({ test: line.match(CAPTURED_TEST)?.[1] ?? null, lines: [] });
      if (!inCapturedLog) unownedAssertion = null;
    } else if (FAILURE_HEADER.test(line) && !STACK_FRAME.test(line)) {
      inFailure = true;
      inCapturedLog = false;
      messageNext = true;
      errorLines.push(line);
      headers.push(line);
      if (ASSERTION_SIGN.test(line)) failedAssertion ??= line;
    } else if (inCapturedLog) {
      captures.at(-1)?.lines.push(line);
      continue;
    } else if (ASSERTION_SIGN.test(line)) {
      if (inFailure) failedAssertion ??= line;
      else unownedAssertion ??= line;
      messageNext = false;
      errorLines.push(line);
    } else if ((inFailure || unownedAssertion) && line.trim()) {
      if (messageNext || ERROR_LINE.test(line) || RECEIVED_LINE.test(line)
        || (inFailure && INDENTED.test(line) && !EXPECTED_LINE.test(line) && OUTAGE_SIGNS.some((pattern) => pattern.test(line)))) errorLines.push(line);
      messageNext = false;
    }
  }
  for (const capture of captures) {
    if (capture.test && headers.some((header) => header.includes(capture.test))) errorLines.push(...capture.lines);
  }
  return { errorLines, failedAssertion: failedAssertion ?? unownedAssertion };
};

export const classifyGateFailure = ({ output = "", timedOut = false, changedFiles = null } = {}) => {
  const lines = stripVTControlCharacters(String(output ?? "")).split("\n");
  const { errorLines, failedAssertion } = readFailures(lines);
  const signLines = failedAssertion && !timedOut ? errorLines : lines;
  const evidence = [];
  for (const [pattern, reason] of ENVIRONMENT_SIGNS) {
    const line = signLines.find((candidate) => pattern.test(candidate));
    if (line) evidence.push(`${reason}: ${line.trim().slice(0, 200)}`);
  }
  if (Array.isArray(changedFiles) && !timedOut && lines.some((line) => TIMEOUT_SIGN.test(line))) {
    const own = failedTestFiles(lines).filter((file) => inDiff(file, changedFiles));
    if (own.length) {
      return { classification: "ticket", confidence: "medium", evidence: [`a test this epic's diff touches timed out: ${own.join(", ")}`] };
    }
  }
  if (timedOut) {
    return { classification: "unclear", confidence: "low", evidence: ["the command was killed at its time bound; a rerun would wait it out again", ...evidence] };
  }
  if (evidence.length) return { classification: "environment", confidence: "high", evidence };
  const broken = failedAssertion ?? lines.find((candidate) => TICKET_SIGN.test(candidate));
  return broken
    ? { classification: "ticket", confidence: "medium", evidence: [`the code is wrong: ${broken.trim().slice(0, 200)}`] }
    : { classification: "unclear", confidence: "low", evidence: ["no line in the output names the environment"] };
};

export const earnsGateRerun = (reading) =>
  reading?.classification === "environment" && reading?.confidence === "high";

export const checkRerunRecord = ({ first, second, reading }) => ({
  command: first.command, firstCode: first.code, firstOutput: first.output,
  firstStartedAt: first.startedAt ?? null, firstDurationMs: first.durationMs ?? null, firstLoad1: first.load1 ?? null,
  ...(first.timedOut ? { firstTimedOut: true } : {}), passed: !checkFailed(second),
  ...reading,
});

export const GATE_RERUNS_MAX = 20;
export const recordGateRerun = (state, entry) => {
  state.gateReruns = [...(state.gateReruns ?? []), entry].slice(-GATE_RERUNS_MAX);
  return entry;
};

const prior = (fields) => ({
  classification: "unclear",
  confidence: "low",
  recommendation: "leave",
  locked: false,
  why: [],
  ...fields,
});

export const supervisorPrior = (evidence = {}) => {
  const event = evidence.event;
  if (event === "question") {
    return prior({ classification: "answer", recommendation: "answer", why: ["a human asked"] });
  }
  if (event === "gate_reached") {
    return prior({
      classification: "gate",
      confidence: "high",
      recommendation: "wake-human",
      locked: true,
      why: ["a gate is by definition the human's decision; nothing else can release it"],
    });
  }
  if (event === "epic_ended" && evidence.delivery) {
    return prior({
      classification: "partial",
      confidence: "high",
      recommendation: "wake-human",
      locked: true,
      why: [`the epic's branch was not delivered: the ${evidence.delivery.step} step was refused — ${evidence.delivery.message}`],
    });
  }
  if (event === "epic_ended") {
    return prior({
      classification: evidence.halted ? "halted" : "done",
      confidence: evidence.halted ? "high" : "low",
      recommendation: "wake-human",
      locked: Boolean(evidence.halted),
      why: evidence.halted ? [`the run halted: ${evidence.halted}`] : ["the run reached its end"],
    });
  }
  if (event === "lane_blocked") {
    return prior({
      classification: "unclear",
      confidence: "low",
      recommendation: "wake-human",
      why: ["the lane produced no source change; the runner cannot tell waiting-for-input from nothing-to-do"],
    });
  }

  if (evidence.neverReachedApi) {
    return prior({
      classification: "infra",
      confidence: "high",
      recommendation: "halt",
      locked: true,
      why: ["the lane spent zero tokens and left no produced files, so it never reached the API and never saw the ticket"],
    });
  }
  if (evidence.authFailure || looksLikeAuthDeath(evidence.tail)) {
    return prior({
      classification: "infra",
      confidence: "high",
      recommendation: "halt",
      locked: true,
      why: ["the transcript says the claude login expired; every further lane dies the same way"],
    });
  }
  if (looksLikeInfra(evidence.recentFailures ?? [])) {
    return prior({
      classification: "infra",
      confidence: "high",
      recommendation: "halt",
      locked: true,
      why: [
        `${(evidence.recentFailures ?? []).length} unrelated tasks failed in under ${INFRA_FAILURE_MS / 1000}s each — the environment, not the tickets`,
      ],
    });
  }
  if (evidence.rateLimited || LIMIT_RE.test(evidence.tail ?? "")) {
    return prior({
      classification: "quota",
      confidence: "low",
      recommendation: "leave",
      why: [
        "a usage limit was reported; whether it is a soft rate limit or a hard quota days out is not machine-readable and the runner will otherwise retry it on a 5-minute loop",
      ],
    });
  }
  if (evidence.timedOut) {
    return prior({
      classification: "unclear",
      confidence: "low",
      recommendation: "salvage",
      why: ["the agent hit its wall-clock timeout; whatever it built is on the branch and unjudged"],
    });
  }
  if (
    Number.isFinite(evidence.durationMs)
    && evidence.durationMs < INFRA_FAILURE_MS
    && evidence.agentExitCode !== 0
  ) {
    return prior({
      classification: "unclear",
      confidence: "low",
      recommendation: "retry-clean",
      why: [
        `the agent exited ${evidence.agentExitCode} after ${evidence.durationMs}ms — too fast to have worked, but one task is not a cluster`,
      ],
    });
  }
  if (evidence.failedCheck) {
    return prior({
      classification: "unclear",
      confidence: "low",
      recommendation: "retry-clean",
      why: [
        evidence.failedCheck.timedOut
          ? `\`${evidence.failedCheck.command}\` never returned inside its bound and was killed; a check that hangs is a wedged toolchain, a prompt waiting on a human or genuinely slow work, and the runner cannot tell which`
          : `\`${evidence.failedCheck.command}\` exited ${evidence.failedCheck.code}; a failing check is a bad ticket, a broken baseline or a flake and the runner cannot tell which`,
      ],
    });
  }
  return prior({ why: ["no signal the runner can read decides this"] });
};

export const shouldConsult = (priorDecision, consult = "auto") => {
  if (consult === "never") return false;
  if (consult === "always") return true;
  return !priorDecision?.locked;
};

const FENCE_RE = /```(?:json|JSON)?\s*\n([\s\S]*?)\n?```/g;

export const lastJsonBlock = (text) => {
  const blocks = [...String(text ?? "").matchAll(FENCE_RE)].map((match) => match[1]);
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    try {
      const value = JSON.parse(blocks[index]);
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch {}
  }
  return null;
};

const pickString = (value, fallback = null) =>
  typeof value === "string" && value.trim() ? value.trim() : fallback;
const pickEnum = (value, allowed, fallback) =>
  allowed.includes(String(value).toLowerCase()) ? String(value).toLowerCase() : fallback;

const isoOrNull = (value) => {
  const text = pickString(value);
  if (!text) return null;
  const at = Date.parse(text);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
};

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const argsOutsideTheSchema = ({ command: _command, why: _why, ...rest }) => {
  const { args, ...misplaced } = rest;
  if (Object.keys(misplaced).length) return rest;
  return args === undefined || isPlainObject(args) ? undefined : args;
};

export const normalizeDecision = (value, event, fallback = {}) => ({
  classification: pickEnum(
    value?.classification,
    CLASSIFICATIONS[event] ?? [],
    fallback.classification ?? "unclear",
  ),
  confidence: pickEnum(value?.confidence, CONFIDENCE, "low"),
  recommendation: pickEnum(
    value?.recommendation,
    RECOMMENDATIONS[event] ?? [],
    fallback.recommendation ?? "leave",
  ),
  reasoning: pickString(value?.reasoning, ""),
  answer: pickString(value?.answer, ""),
  resetsAt: isoOrNull(value?.resetsAt),
  wake: value?.wake === true,
  actions: (Array.isArray(value?.actions) ? value.actions : [])
    .filter((entry) => entry && typeof entry === "object")
    .map((entry) => {
      const proposed = argsOutsideTheSchema(entry);
      return {
        command: pickString(entry.command, ""),
        args: isPlainObject(entry.args) ? entry.args : {},
        why: pickString(entry.why),
        ...(proposed === undefined ? {} : { proposed }),
      };
    }),
});

export const mergeDecision = (priorDecision, model, event) => {
  const problems = [];
  if (!model) {
    return {
      classification: priorDecision.classification,
      confidence: priorDecision.confidence,
      recommendation: priorDecision.recommendation,
      reasoning: priorDecision.why.join("; "),
      answer: "",
      resetsAt: null,
      wake: priorDecision.recommendation === "wake-human",
      actions: [],
      problems,
      source: "runner",
    };
  }
  let { classification, recommendation } = model;
  if (priorDecision.locked) {
    if (model.classification !== priorDecision.classification) {
      problems.push(
        `the supervisor said \`${model.classification}\` against an observed \`${priorDecision.classification}\`; the observation stands`,
      );
      classification = priorDecision.classification;
    }
    if (model.recommendation !== priorDecision.recommendation) {
      problems.push(
        `the supervisor recommended \`${model.recommendation}\` against a locked \`${priorDecision.recommendation}\`; the locked reading stands`,
      );
      recommendation = priorDecision.recommendation;
    }
  }
  return {
    ...model,
    classification,
    recommendation,
    reasoning: [priorDecision.why.join("; "), model.reasoning].filter(Boolean).join(" — "),
    wake: model.wake || priorDecision.recommendation === "wake-human",
    problems,
    source: priorDecision.locked && problems.length ? "runner" : "supervisor",
  };
};

export const parseSupervisorOutput = ({
  event,
  prior: priorDecision,
  text = "",
  raw = "",
  agentStatus = 0,
  timedOut = false,
  skipped = false,
  meta = {},
}) => {
  const problems = [];
  let status = "ok";
  if (skipped) {
    status = "skipped";
  } else if (streamShowsAuthDeath(raw) || looksLikeAuthDeath(text)) {
    status = "auth_failed";
    problems.push("the claude login expired (run `claude auth login`); the runner's own reading stands");
  } else if (timedOut) {
    status = "agent_failed";
    problems.push("the supervisor hit its timeout before it answered; the runner's own reading stands");
  } else if (agentStatus !== 0) {
    status = "agent_failed";
    problems.push(`the supervisor agent exited ${agentStatus}; the runner's own reading stands`);
  }

  const block = status === "ok" ? lastJsonBlock(text) : null;
  if (status === "ok" && !block) {
    status = "unparseable";
    problems.push("the supervisor produced no fenced `json` block; its prose is kept verbatim below");
  }
  const merged = mergeDecision(
    priorDecision,
    block ? normalizeDecision(block, event, priorDecision) : null,
    event,
  );
  return {
    version: SUPERVISOR_DECISION_VERSION,
    event,
    status,
    ...merged,
    prior: priorDecision,
    problems: [...merged.problems, ...problems],
    consulted: !skipped,
    evidence: meta.evidence ?? null,
    ranAt: meta.ranAt ?? new Date().toISOString(),
    durationMs: meta.durationMs ?? null,
    artifacts: meta.artifacts ?? {},
    prose: String(text ?? "").trim(),
  };
};

export const supervisorLifecycle = (decision, current = "blocked") => {
  if (current !== "blocked") return current;
  return isNoOpDecision(decision) ? "no-op" : current;
};

export const supervisorNotification = (decision) => {
  if (!decision?.wake) return null;
  const who = decision.evidence?.taskId ? `#${decision.evidence.taskId}` : "this run";
  const title = {
    lane_failed: `${who} failed — ${decision.classification}`,
    integration_failed: `${who} did not integrate — ${decision.classification}`,
    lane_blocked: isNoOpDecision(decision) ? `${who} needed no change — recorded as no-op` : `${who} is blocked`,
    gate_reached: `${who} is waiting on you`,
    epic_ended: decision.evidence?.delivery ? "epic NOT delivered" : "epic finished",
    question: "supervisor",
  }[decision.event] ?? "AFK supervisor";
  return {
    title,
    message: decision.answer || decision.reasoning || "The supervisor asked for you.",
  };
};

export const renderSupervisorOutcome = (decision, { dagPath = null } = {}) => {
  const { commands, refused } = supervisorCommands(decision, { dagPath });
  return [
    `SUPERVISE: ${decision.event} — \`${decision.classification}\` (${decision.confidence} confidence), recommend \`${decision.recommendation}\`.`,
    `SUPERVISE: status ${decision.status}${decision.consulted ? "" : " (no session; the runner's own reading)"}.`,
    ...(decision.answer ? [`SUPERVISE: ${decision.answer}`] : []),
    ...(decision.reasoning ? [`SUPERVISE: because ${decision.reasoning}`] : []),
    ...(decision.resetsAt ? [`SUPERVISE: quota resets at ${decision.resetsAt}`] : []),
    ...commands.map((entry) => `SUPERVISE: proposes \`afk ${entry.argv.join(" ")}\`${entry.why ? ` — ${entry.why}` : ""}`),
    ...refused.map((entry) => `SUPERVISE: refused ${entry.command} — ${entry.why}; proposed ${proposedArgs(entry)}`),
    ...decision.problems.map((problem) => `SUPERVISE: ⚠️ ${problem}`),
    ...(decision.wake ? ["SUPERVISE: this is worth waking you for."] : []),
    "SUPERVISE: advisory. Nothing here changed run state; the runner owns the queue and the passed/failed transitions.",
  ].join("\n");
};

const withoutPings = (text) => String(text ?? "").replace(/@(?=[\w-])/g, "@\u200b");

export const renderUnrecordedVerdict = (verdict, refused) => [
  `### AFK supervisor: \`${verdict.classification}\` (${verdict.confidence} confidence), recommends \`${verdict.recommendation}\``,
  `The supervisor judged \`${verdict.event}\` and asked to record it, but the runner could not carry that out. This is its answer, so it outlives the run's logs. It is one model's opinion and may be wrong: correct it here.`,
  ...(verdict.answer ? [withoutPings(verdict.answer)] : []),
  ...(verdict.reasoning ? [`**Why:** ${withoutPings(verdict.reasoning)}`] : []),
  ...refused.flatMap((entry) => [
    `Refused \`${entry.command}\`: ${withoutPings(entry.why)}. It proposed:`,
    `    ${clip(JSON.stringify(entry.args ?? {}), PROPOSED_ARGS_LOG_MAX)}`,
  ]),
].join("\n\n").concat("\n");

export const supervisorDir = (root, key) => resolve(root, ".afk", "supervisor", String(key));

export const eventSignature = (evidence) => {
  const material = {
    event: evidence.event,
    epic: normalizeId(evidence.epic?.id ?? evidence.epic ?? null),
    taskId: evidence.taskId ?? null,
    classification: [
      evidence.authFailure,
      evidence.timedOut,
      evidence.rateLimited,
      evidence.agentExitCode,
      evidence.failedCheck?.command ?? null,
      evidence.failedCheck?.code ?? null,
      (evidence.recentFailures ?? []).length,
      evidence.gate ?? null,
      evidence.halted ?? null,
      evidence.question ?? null,
      evidence.tally?.status ?? null,
      evidence.tally?.reason ?? null,
      (evidence.tally?.passed ?? []).length,
      evidence.tally?.failed ?? null,
      evidence.run?.tasks ?? null,
      evidence.delivery?.step ?? null,
    ],
  };
  return createHash("sha1").update(JSON.stringify(material)).digest("hex").slice(0, 12);
};

export const SUPERVISOR_MAX_CALLS = 24;

const parseJsonOrNull = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};
const budgetPath = (root) => resolve(root, ".afk", "supervisor", "budget.json");

export const readBudget = (root) => {
  try {
    const value = JSON.parse(readFileSync(budgetPath(root), "utf8"));
    return { calls: Number(value?.calls) || 0, seen: value?.seen && typeof value.seen === "object" ? value.seen : {} };
  } catch {
    return { calls: 0, seen: {} };
  }
};

const maxCalls = (env = process.env) => {
  const raw = Number(env.AFK_SUPERVISOR_MAX_CALLS);
  return Number.isFinite(raw) && raw >= 0 ? raw : SUPERVISOR_MAX_CALLS;
};

export const supervisorSettingsArg = (role, config = null) => settingsArg(role, config);

export const supervisorAgent = (role, config) => ({
  ...roleAgent(role, config),
  bypassPermissions: role.permissions.bypassPermissions ?? true,
  permissionMode: "default",
  settings: supervisorSettingsArg(role, config),
});

export const spawnSupervisor = async ({ root, agent, promptPath, streamPath, key }) => {
  const role = roleFor("supervisor");
  const cwdKey = `supervise-${key}`;
  const cwd = createRoleCwd({ root, key: cwdKey });
  const command = buildAgentCommand(agent, {
    nodeBin: process.execPath.replace(/\/node$/, ""),
    promptPath,
    streamPath,
    taskId: `supervise-${key}`,
    processName: role.processName(key),
    cwd: cwd ?? root,
  });
  try {
    return await runAsync(command, { cwd: cwd ?? root, timeout: agent.timeoutMs });
  } finally {
    if (cwd) removeRoleCwd({ root, key: cwdKey });
  }
};

export const SUPERVISOR_RETRY_TIMEOUT_MS = 90_000;

const malformedActions = (actions) =>
  (actions ?? []).filter((action) => supervisorCommands({ actions: [action] }).refused.some((entry) => entry.malformed));

const reissuePrompt = (prompt, answer, refused) => [
  prompt.trimEnd(),
  "---",
  "You have already answered this event. Your answer was:",
  `\`\`\`json\n${JSON.stringify(answer, null, 2)}\n\`\`\``,
  "The runner kept your verdict and refused these actions:",
  refused.map((entry) => `- ${entry.why}. You proposed: ${proposedArgs(entry)}`).join("\n"),
  "This is your one chance to correct them. Do not investigate again. Emit the same `json` block with only the refused actions in `actions`, each with its arguments inside `args`. An action you leave out or get wrong again stays refused.",
  "",
].join("\n\n");

export const replaceMalformed = (actions, reissued) => {
  const malformed = new Set(malformedActions(actions));
  const stillMalformed = new Set(malformedActions(reissued));
  const available = [...reissued].sort((a, b) => stillMalformed.has(a) - stillMalformed.has(b));
  const accepted = new Set(actions.filter((action) => !malformed.has(action)).map((action) => JSON.stringify([action.command, action.args])));
  return actions.map((action) => {
    if (!malformed.has(action)) return action;
    const index = available.findIndex((next) =>
      next.command === action.command && !accepted.has(JSON.stringify([next.command, next.args])));
    return index === -1 ? action : available.splice(index, 1)[0];
  });
};

export const runSupervisor = async ({
  root,
  config = {},
  event,
  context = {},
  consult = "auto",
  ranAt = null,
  runAgent = spawnSupervisor,
}) => {
  if (!SUPERVISOR_EVENTS.includes(event)) {
    throw new Error(`Unknown supervisor event "${event}". Known: ${SUPERVISOR_EVENTS.join(", ")}.`);
  }
  const evidence = supervisorEvidence(event, context);
  const priorDecision = supervisorPrior(evidence);
  const signature = eventSignature(evidence);
  const key = `${evidence.taskId ?? evidence.epic?.id ?? "run"}-${signature}`;
  const meta = { evidence, ranAt: ranAt ?? new Date().toISOString() };

  const finish = (decision) => {
    try {
      ensureDir(supervisorDir(root, key));
      atomicWrite(
        resolve(supervisorDir(root, key), "decision.json"),
        `${JSON.stringify(decision, null, 2)}\n`,
      );
    } catch {}
    return decision;
  };

  const budget = readBudget(root);
  const cached = event === "epic_ended" ? null : budget.seen?.[signature];
  if (cached && existsSync(resolve(supervisorDir(root, cached), "decision.json"))) {
    const previous = parseJsonOrNull(resolve(supervisorDir(root, cached), "decision.json"));
    if (previous?.version === SUPERVISOR_DECISION_VERSION) {
      return { ...previous, reused: true, ranAt: meta.ranAt };
    }
  }
  const overBudget = budget.calls >= maxCalls();
  const willConsult = shouldConsult(priorDecision, consult) && !overBudget;
  if (!willConsult) {
    const decision = parseSupervisorOutput({ event, prior: priorDecision, skipped: true, meta });
    if (overBudget && consult !== "never") {
      decision.problems.push(
        `the supervisor's ${maxCalls()}-session budget for this run is spent; the runner's own reading stands (raise AFK_SUPERVISOR_MAX_CALLS to change that)`,
      );
    }
    return finish(decision);
  }

  const role = roleFor("supervisor");
  const dir = supervisorDir(root, key);
  ensureDir(dir);
  const prompt = rolePrompt(role, config, {
    event,
    root,
    question: event === "question" ? evidence.question : null,
    evidence,
    prior: priorDecision,
    classifications: CLASSIFICATIONS[event] ?? [],
    recommendations: RECOMMENDATIONS[event] ?? [],
    actions: Object.keys(SUPERVISOR_ACTIONS),
    schema: SUPERVISOR_JSON_SCHEMA,
  });
  const firstAgent = supervisorAgent(role, config);
  const session = async ({ prefix = "", body, agent = firstAgent, sessionKey = key }) => {
    const promptPath = resolve(dir, `${prefix}prompt.md`);
    const streamPath = resolve(dir, `${prefix}stream.jsonl`);
    let result;
    try {
      atomicWrite(promptPath, body);
      result = await runAgent({ root, agent, promptPath, streamPath, key: sessionKey, event });
    } catch (error) {
      result = { status: 1, timedOut: false, stderr: error.message };
    }
    let raw = "";
    try {
      raw = readFileSync(streamPath, "utf8");
    } catch {
      raw = `${result?.stdout ?? ""}${result?.stderr ?? ""}`;
    }
    return { result, raw, text: reportText(raw) || raw, promptPath, streamPath };
  };

  const startedAt = Date.now();
  const { result, raw, text, promptPath, streamPath } = await session({ body: prompt });

  const decision = parseSupervisorOutput({
    event,
    prior: priorDecision,
    text,
    raw,
    agentStatus: result?.status ?? 1,
    timedOut: Boolean(result?.timedOut),
    meta: {
      ...meta,
      durationMs: Date.now() - startedAt,
      artifacts: { prompt: promptPath, stream: streamPath, decision: resolve(dir, "decision.json") },
    },
  });
  decision.modelCheck = modelCheck(raw);
  let sessions = 1;
  const malformed = supervisorCommands(decision).refused.filter((entry) => entry.malformed);
  if (malformed.length && budget.calls + sessions < maxCalls()) {
    sessions += 1;
    const retry = await session({
      prefix: "retry-",
      body: reissuePrompt(prompt, lastJsonBlock(text), malformed),
      agent: { ...firstAgent, timeoutMs: Math.min(firstAgent.timeoutMs ?? Infinity, SUPERVISOR_RETRY_TIMEOUT_MS) },
      sessionKey: `${key}-retry`,
    });
    const answered = retry.result?.status === 0 && !retry.result.timedOut;
    const reissued = answered ? lastJsonBlock(retry.text) : null;
    if (reissued) decision.actions = replaceMalformed(decision.actions, normalizeDecision(reissued, event).actions);
    decision.reprompted = { actions: malformed.map((entry) => entry.command), answered: Boolean(reissued) };
    Object.assign(decision.artifacts, { retryPrompt: retry.promptPath, retryStream: retry.streamPath });
    decision.durationMs = Date.now() - startedAt;
  }
  try {
    ensureDir(resolve(root, ".afk", "supervisor"));
    atomicWrite(
      budgetPath(root),
      `${JSON.stringify({ calls: budget.calls + sessions, seen: { ...budget.seen, [signature]: key } }, null, 2)}\n`,
    );
  } catch {}
  return finish(decision);
};

export const onLaneFailed = ({ root, config, runAgent, consult, ...context }) =>
  runSupervisor({ root, config, runAgent, consult, event: "lane_failed", context });

export const onIntegrationFailed = ({ root, config, runAgent, consult, ...context }) =>
  runSupervisor({ root, config, runAgent, consult, event: "integration_failed", context });

export const onLaneBlocked = ({ root, config, runAgent, consult, ...context }) =>
  runSupervisor({ root, config, runAgent, consult, event: "lane_blocked", context }).then((decision) => ({
    ...decision,
    lifecycle: supervisorLifecycle(decision, context.lifecycle ?? context.taskLifecycle),
  }));

export const onGateReached = ({ root, config, runAgent, consult, ...context }) =>
  runSupervisor({ root, config, runAgent, consult, event: "gate_reached", context });

export const onEpicEnded = ({ root, config, runAgent, consult, ...context }) =>
  runSupervisor({ root, config, runAgent, consult, event: "epic_ended", context });

export const onHumanAsked = ({ root, config, runAgent, consult = "always", ...context }) =>
  runSupervisor({ root, config, runAgent, consult, event: "question", context });

const usage = `Usage:
  node scripts/supervisor.mjs <event> [--context=<file.json>] [--question=<text>]
                                      [--task=<id>] [--dag=<path>]
                                      [--consult=auto|always|never] [--json]

  <event>  ${SUPERVISOR_EVENTS.join(" | ")}`;

const cli = async () => {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const hit = args.find((arg) => arg.startsWith(`--${name}=`));
    return hit === undefined ? null : hit.slice(name.length + 3);
  };
  const root = process.cwd();
  const event = args.filter((arg) => !arg.startsWith("--"))[0];
  if (!SUPERVISOR_EVENTS.includes(event)) {
    console.error(usage);
    return 1;
  }
  let context = {};
  const contextPath = flag("context");
  if (contextPath) {
    try {
      context = JSON.parse(readFileSync(resolve(root, contextPath), "utf8"));
    } catch (error) {
      console.error(`SUPERVISE: cannot read --context=${contextPath}: ${error.message}`);
      return 1;
    }
  }
  if (flag("question")) context.question = flag("question");
  if (flag("task")) context.taskId = flag("task");
  const config = existsSync(configPath(root)) ? loadConfig(root) : {};

  const decision = await runSupervisor({
    root,
    config,
    event,
    context,
    consult: flag("consult") ?? (event === "question" ? "always" : "auto"),
  });
  if (args.includes("--json")) console.log(JSON.stringify(decision, null, 2));
  else console.log(renderSupervisorOutcome(decision, { dagPath: flag("dag") }));
  return decision.status === "ok" || decision.status === "skipped" ? 0 : 1;
};

if (isMainModule(import.meta.url)) {
  cli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(`SUPERVISE: ${error.message}`);
      process.exitCode = 1;
    });
}
