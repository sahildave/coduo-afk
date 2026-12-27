import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  atomicWrite,
  buildAgentCommand,
  ensureDir,
  looksLikeAuthDeath,
  streamShowsAuthDeath,
  normalizeId,
  runAsync,
} from './lib.mjs';
import { parseStream, reportText } from './agent-stats.mjs';
import { modelCheck, modelSwitchLine } from './model-check.mjs';
import { preflightSettings, roleAgent, roleFor, rolePrompt } from './roles.mjs';
import { promptFor } from './prompts.mjs';

const EPIC_BODY_BUDGET = 24_000;
const TASK_BODY_BUDGET = 9_000;

export const ABORT_KINDS = new Set(['missing_dependency', 'unsatisfied_criterion', 'inconsistent_ticket']);
export const KNOWN_KINDS = new Set([...ABORT_KINDS, 'scope_overlap', 'needs_human']);

export class PlanReviewFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PlanReviewFormatError';
  }
}

const clip = (text, budget) => {
  const value = String(text ?? '').trim();
  return value.length <= budget
    ? value
    : `${value.slice(0, budget)}\n\n[truncated: ${value.length - budget} more characters — read the issue on GitHub]`;
};

export const PLAN_REVIEW_CONTRACT = `{
  "findings": [
    {
      "kind": "missing_dependency" | "scope_overlap" | "unsatisfied_criterion" | "needs_human" | "inconsistent_ticket",
      "tasks": ["<issue number>", ...],                // exactly one for needs_human and inconsistent_ticket
      "criterion": "<verbatim quote from the EPIC body; required for unsatisfied_criterion>",
      "evidence": "<verbatim quote from the issue text that made you say this>",   // for needs_human and inconsistent_ticket, from the named task's body
      "contradicts": "<inconsistent_ticket only: the second passage, verbatim from the same task's body, that disagrees with evidence>",
      "severity": "contradiction" | "warning",   // ignored on unsatisfied_criterion: that kind always blocks while the tasks it names are still pending
      "message": "<one sentence a human can act on>"
    }
  ]
}`;

export const planReviewPrompt = ({ epic, dag, metrics, customInstructions = null, skills = null, projectRoot = null, template = 'plan-reviewer' }) => {
  const rows = new Map((metrics?.rows ?? []).map((row) => [normalizeId(row.id), row]));
  const tasks = (dag?.tasks ?? []).map((task) => {
    const row = rows.get(normalizeId(task.id));
    return [
      `### Task #${task.id} — ${task.title || '(no title)'}`,
      `depends_on: ${(task.dependsOn ?? []).join(', ') || 'nothing (it is a root)'}`,
      row
        ? `depth ${row.depth}; blast radius ${row.blastRadius} of ${row.total} (tasks stranded if this one fails: ${row.dependents.join(', ') || 'none'})`
        : '',
      task.humanGated ? 'gate: before — a human provisions this before it runs' : '',
      task.gateAfter ? 'gate: after — a human accepts this before its dependants run' : '',
      '',
      clip(task.body, TASK_BODY_BUDGET) || '(this issue has an empty body)',
    ]
      .filter(Boolean)
      .join('\n');
  });

  return promptFor(template, projectRoot, {
    contract: PLAN_REVIEW_CONTRACT,
    epic: { id: epic?.id ?? epic?.number ?? '?', title: epic?.title ?? '(no title)' },
    epicBody: clip(epic?.body, EPIC_BODY_BUDGET) || '(this epic has an empty body)',
    taskCount: tasks.length,
    tasks: tasks.join('\n'),
    customInstructions,
    skills,
  });
};

const jsonCandidates = (text) => {
  const value = String(text ?? '');
  const out = [];
  const fences = [...value.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  out.push(...fences.reverse());
  out.push(value.trim());
  const at = value.lastIndexOf('"findings"');
  if (at !== -1) {
    const open = value.lastIndexOf('{', at);
    if (open !== -1) {
      let depth = 0;
      for (let i = open; i < value.length; i += 1) {
        if (value[i] === '{') depth += 1;
        else if (value[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            out.push(value.slice(open, i + 1));
            break;
          }
        }
      }
    }
  }
  return out.filter((candidate) => candidate && candidate.includes('{'));
};

const asText = (value) => (typeof value === 'string' ? value.trim() : '');

export const extractFindings = (text) => {
  let lastError = 'no JSON object in the reviewer\'s final message';
  for (const candidate of jsonCandidates(text)) {
    let parsed;
    try {
      parsed = JSON.parse(candidate);
    } catch (error) {
      lastError = error.message;
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      lastError = 'the reviewer returned a value that is not a JSON object';
      continue;
    }
    if (!Array.isArray(parsed.findings)) {
      lastError = 'the reviewer\'s JSON has no `findings` array';
      continue;
    }
    return parsed.findings.map((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new PlanReviewFormatError(`finding ${index} is not an object`);
      }
      const kind = asText(raw.kind);
      const message = asText(raw.message);
      if (!kind) throw new PlanReviewFormatError(`finding ${index} has no \`kind\``);
      if (!message) throw new PlanReviewFormatError(`finding ${index} (${kind}) has no \`message\``);
      if (raw.tasks !== undefined && !Array.isArray(raw.tasks)) {
        throw new PlanReviewFormatError(`finding ${index} (${kind}) has a \`tasks\` that is not an array`);
      }
      const severity = asText(raw.severity).toLowerCase();
      return {
        kind,
        tasks: (raw.tasks ?? []).map((id) => normalizeId(id)).filter(Boolean),
        criterion: asText(raw.criterion),
        evidence: asText(raw.evidence),
        contradicts: asText(raw.contradicts),
        severity: severity === 'warning' || severity === 'contradiction' ? severity : null,
        message,
      };
    });
  }
  throw new PlanReviewFormatError(lastError);
};

const closureOf = (dag) => {
  const direct = new Map(
    (dag?.tasks ?? []).map((task) => [normalizeId(task.id), (task.dependsOn ?? []).map(normalizeId)]),
  );
  const memo = new Map();
  const walk = (id, seen = new Set()) => {
    if (memo.has(id)) return memo.get(id);
    if (seen.has(id)) return new Set();
    seen.add(id);
    const out = new Set();
    for (const dependency of direct.get(id) ?? []) {
      out.add(dependency);
      for (const deep of walk(dependency, seen)) out.add(deep);
    }
    memo.set(id, out);
    return out;
  };
  for (const id of direct.keys()) walk(id);
  return { ids: new Set(direct.keys()), dependsOn: (id) => memo.get(id) ?? new Set() };
};

const flatten = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

export const auditFindings = ({ findings = [], dag, epicBody = '' }) => {
  const graph = closureOf(dag);
  const taskOf = new Map((dag?.tasks ?? []).map((task) => [normalizeId(task.id), task]));
  const body = flatten(epicBody);
  const kept = [];
  const dropped = [];
  const drop = (finding, reason) => dropped.push({ finding, reason });

  for (const finding of findings) {
    const unknown = finding.tasks.filter((id) => !graph.ids.has(id));
    if (unknown.length > 0) {
      drop(finding, `names ${unknown.map((id) => `#${id}`).join(', ')}, which ${unknown.length > 1 ? 'are' : 'is'} not a task in this epic`);
      continue;
    }
    if (finding.kind === 'missing_dependency') {
      const [consumer, producer] = finding.tasks;
      if (!consumer || !producer) {
        drop(finding, 'a missing dependency needs both a consumer and a producer in `tasks`');
        continue;
      }
      if (consumer === producer) {
        drop(finding, `#${consumer} cannot depend on itself`);
        continue;
      }
      if (graph.dependsOn(consumer).has(producer)) {
        drop(finding, `#${consumer} already depends on #${producer} transitively — the edge the reviewer says is missing exists`);
        continue;
      }
    }
    if (finding.kind === 'scope_overlap') {
      const [left, right] = finding.tasks;
      if (!left || !right) {
        drop(finding, 'a scope overlap needs two tasks in `tasks`');
        continue;
      }
      if (graph.dependsOn(left).has(right) || graph.dependsOn(right).has(left)) {
        drop(finding, `#${left} and #${right} are ordered by the graph — they are never eligible to run at the same time`);
        continue;
      }
    }
    if (finding.kind === 'unsatisfied_criterion') {
      const quote = flatten(finding.criterion);
      if (quote.length < 12) {
        drop(finding, 'no verbatim `criterion` quote, so there is nothing to check it against the epic body');
        continue;
      }
      if (!body.includes(quote)) {
        drop(finding, 'the quoted criterion does not appear in the epic body');
        continue;
      }
    }
    if (finding.kind === 'needs_human') {
      if (finding.tasks.length !== 1) {
        drop(finding, `a needs_human finding names exactly one task, not ${finding.tasks.length}`);
        continue;
      }
      const task = taskOf.get(finding.tasks[0]);
      const quote = flatten(finding.evidence);
      if (quote.length < 12 || !flatten(task.body).includes(quote)) {
        drop(finding, `the quoted evidence does not appear in #${task.id}'s body`);
        continue;
      }
      if (task.humanGated || task.gateAfter) {
        drop(finding, 'the gate already covers it');
        continue;
      }
    }
    if (finding.kind === 'inconsistent_ticket') {
      if (finding.tasks.length !== 1) {
        drop(finding, `an inconsistent_ticket finding names exactly one task, not ${finding.tasks.length}`);
        continue;
      }
      const task = taskOf.get(finding.tasks[0]);
      const ticket = flatten(task.body);
      const missing = [['evidence', finding.evidence], ['contradicts', finding.contradicts]]
        .filter(([, quote]) => flatten(quote).length < 12 || !ticket.includes(flatten(quote)))
        .map(([field]) => `\`${field}\``);
      if (missing.length) {
        drop(finding, `the quoted ${missing.join(' and ')} ${missing.length > 1 ? 'do' : 'does'} not appear in #${task.id}'s body`);
        continue;
      }
      const [left, right] = [flatten(finding.evidence), flatten(finding.contradicts)];
      if (left.includes(right) || right.includes(left)) {
        drop(finding, 'the two quoted passages are the same text, so they cannot disagree');
        continue;
      }
    }
    kept.push(finding);
  }
  return { kept, dropped };
};

export const repairIsStillFree = (finding, started = new Set()) =>
  finding.tasks.length === 0 || finding.tasks.some((id) => !started.has(id));

export const severityOf = (finding, started = new Set()) => {
  if (!ABORT_KINDS.has(finding.kind)) return 'warning';
  if (finding.kind === 'inconsistent_ticket' && !repairIsStillFree(finding, started)) return 'warning';
  if (finding.kind === 'unsatisfied_criterion') {
    return repairIsStillFree(finding, started) ? 'contradiction' : 'warning';
  }
  return finding.severity === 'warning' ? 'warning' : 'contradiction';
};

export const verdictOf = (findings = [], started = new Set()) => {
  const contradictions = findings.filter((f) => severityOf(f, started) === 'contradiction');
  const warnings = findings.filter((f) => severityOf(f, started) !== 'contradiction');
  return { abort: contradictions.length > 0, contradictions, warnings };
};

export const UNCARRIED_KINDS = new Set(['inconsistent_ticket']);
export const planReviewStorePath = ({ repo, epicId, env = process.env }) =>
  join(
    env.AFK_PLAN_REVIEW_STORE || join(homedir(), '.afk-claude', 'plan-review'),
    String(repo ?? 'unknown').replace(/\//g, '-'),
    `${normalizeId(epicId)}.json`,
  );

export const findingKey = (finding) =>
  [
    finding.kind,
    [...finding.tasks].sort().join(','),
    flatten(finding.evidence),
    ...(finding.contradicts ? [flatten(finding.contradicts)] : []),
  ].join('|');

export const readStore = (storePath) => {
  if (!storePath || !existsSync(storePath)) return [];
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(storePath, 'utf8'));
  } catch (error) {
    throw new Error(`the plan-review store at ${storePath} is not valid JSON (${error.message})`);
  }
  if (!Array.isArray(parsed?.findings)) {
    throw new Error(`the plan-review store at ${storePath} has no findings array`);
  }
  return parsed.findings;
};

export const carriedFindings = ({ stored = [], dag, epicBody = '' }) => {
  const tasks = dag?.tasks ?? [];
  const ids = new Set(tasks.map((task) => normalizeId(task.id)));
  const text = flatten([epicBody, ...tasks.map((task) => task.body)].join('\n'));
  return stored
    .filter((entry) => entry && !UNCARRIED_KINDS.has(entry.kind))
    .filter((entry) => Array.isArray(entry.tasks) && entry.tasks.every((id) => ids.has(normalizeId(id))))
    .filter((entry) => {
      const quotes = [
        entry.evidence,
        entry.kind === 'unsatisfied_criterion' ? entry.criterion : '',
      ]
        .map(flatten)
        .filter(Boolean);
      return quotes.length > 0 && quotes.every((quote) => text.includes(quote));
    })
    .map((entry) => ({
      kind: entry.kind,
      tasks: entry.tasks.map(normalizeId),
      criterion: asText(entry.criterion),
      evidence: asText(entry.evidence),
      contradicts: asText(entry.contradicts),
      severity: entry.severity ?? null,
      message: asText(entry.message),
      carried: entry.raisedAt,
    }));
};

export const writeStore = (storePath, findings, { epicId = null, raisedAt = new Map(), now = new Date() } = {}) => {
  const entries = findings.map((finding) => ({
    kind: finding.kind,
    tasks: finding.tasks,
    criterion: finding.criterion,
    evidence: finding.evidence,
    ...(finding.contradicts ? { contradicts: finding.contradicts } : {}),
    severity: finding.severity,
    message: finding.message,
    raisedAt: finding.carried ?? raisedAt.get(findingKey(finding)) ?? now.toISOString(),
  }));
  atomicWrite(storePath, `${JSON.stringify({ epic: epicId, findings: entries }, null, 2)}\n`);
};

const warningLabel = (finding) =>
  finding.kind === 'needs_human' ? 'stop' : finding.kind === 'unsatisfied_criterion' ? 'warning' : 'accepted';

const carriedNote = (finding) => (finding.carried ? ` (carried from the review at ${finding.carried})` : '');

export const renderDecisions = (findings = [], started = new Set(), at = new Date()) =>
  [
    `## ${at.toISOString()}`,
    '',
    ...(findings.length === 0
      ? ['- nothing to decide: the reviewer raised no finding the graph did not refute.']
      : findings.map((finding) => {
          const blocked = severityOf(finding, started) === 'contradiction';
          const decision = blocked ? 'blocked' : warningLabel(finding);
          const tasks = finding.tasks.length
            ? ` [${finding.tasks.map((id) => `#${id}`).join(' → ')}]`
            : '';
          return `- **${decision}** — ${finding.kind}${tasks}: ${finding.message}${carriedNote(finding)}`;
        })),
    '',
  ].join('\n');

export const planReviewAgent = (role, config) => roleAgent(role, config);

export const runPlanReview = async ({
  root,
  config,
  epic,
  dag,
  metrics,
  runDir,
  customInstructions = null,
  started = new Set(),
  storePath = null,
  exec = runAsync,
  attempts: maxAttempts = 2,
  template = 'plan-reviewer',
  onlyKinds = null,
}) => {
  const role = roleFor('plan-reviewer');
  const agent = planReviewAgent(role, config);
  const stored = readStore(storePath);
  const prompt = rolePrompt(role, config, { epic, dag, metrics, customInstructions, template });
  ensureDir(runDir);
  const promptPath = resolve(runDir, 'prompt.md');
  atomicWrite(promptPath, prompt);

  const base = {
    role: role.name,
    runDir,
    findings: [],
    dropped: [],
    contradictions: [],
    warnings: [],
    attempts: 0,
  };
  let formatError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const streamPath = resolve(runDir, `stream-${attempt}.jsonl`);
    const command = buildAgentCommand(agent, {
      nodeBin: process.execPath.replace(/\/node$/, ''),
      promptPath,
      streamPath,
      taskId: `plan-review-${epic?.id ?? ''}`,
      processName: role.processName(epic?.id ?? ''),
      cwd: root,
    });
    const startedAt = Date.now();
    const result = await exec(command, { cwd: root, timeout: agent.timeoutMs });
    const durationMs = Date.now() - startedAt;
    let raw = '';
    try {
      raw = existsSync(streamPath) ? readFileSync(streamPath, 'utf8') : '';
    } catch {}
    const stats = parseStream(raw);
    const text = reportText(raw) || '';
    atomicWrite(resolve(runDir, 'review.md'), text || raw.slice(0, 4000));
    const tokens = { contextTokens: stats.contextTokens, outputTokens: stats.outputTokens };
    const carry = {
      ...base, attempts: attempt, durationMs, tokens,
      modelCheck: modelCheck(raw),
    };

    if (streamShowsAuthDeath(raw) || looksLikeAuthDeath(result.stderr)) {
      return {
        ...carry,
        ok: false,
        status: 'auth_failure',
        message:
          'the claude login has expired, so the plan review could not run (run `claude auth login`, then rerun)',
      };
    }
    if (result.status !== 0 && !text) {
      formatError = result.timedOut
        ? `the reviewer timed out after ${agent.timeoutMs}ms`
        : `the reviewer exited ${result.status}${result.stderr ? `: ${String(result.stderr).trim().slice(0, 400)}` : ''}`;
      continue;
    }
    try {
      const findings = extractFindings(text);
      const epicBody = epic?.body ?? '';
      const asked = onlyKinds ? findings.filter((finding) => onlyKinds.has(finding.kind)) : findings;
      const audited = auditFindings({ findings: asked, dag, epicBody });
      const dropped = [
        ...findings
          .filter((finding) => !asked.includes(finding))
          .map((finding) => ({ finding, reason: `this review asks only about ${[...onlyKinds].join(', ')}` })),
        ...audited.dropped,
      ];
      const kept = [];
      const seen = new Set();
      for (const finding of audited.kept) {
        if (!seen.has(findingKey(finding))) kept.push(finding);
        seen.add(findingKey(finding));
      }
      const carried = auditFindings({
        findings: carriedFindings({ stored, dag, epicBody }).filter(
          (finding) => !seen.has(findingKey(finding)) && (!onlyKinds || onlyKinds.has(finding.kind)),
        ),
        dag,
        epicBody,
      });
      for (const finding of carried.kept) {
        if (!seen.has(findingKey(finding))) kept.push(finding);
        seen.add(findingKey(finding));
      }
      for (const entry of carried.dropped) {
        dropped.push({ ...entry, reason: `carried from the review at ${entry.finding.carried}, no longer holds: ${entry.reason}` });
      }
      const verdict = verdictOf(kept, started);
      const remember = kept.filter(
        (finding) =>
          !UNCARRIED_KINDS.has(finding.kind) &&
          (finding.kind === 'needs_human' || severityOf(finding, started) === 'contradiction'),
      );
      if (storePath && (remember.length || stored.length)) {
        writeStore(storePath, remember, {
          epicId: epic?.id ?? null,
          raisedAt: new Map(stored.map((entry) => [findingKey(entry), entry.raisedAt])),
        });
      }
      const decisionsPath = resolve(runDir, 'decisions.md');
      appendFileSync(decisionsPath, renderDecisions(kept, started));
      return {
        ...carry,
        decisionsPath,
        storePath,
        ok: !verdict.abort,
        status: verdict.abort ? 'contradiction' : 'clean',
        findings: kept,
        dropped,
        contradictions: verdict.contradictions,
        warnings: verdict.warnings,
        message: verdict.abort
          ? `${verdict.contradictions.length} contradiction${verdict.contradictions.length === 1 ? '' : 's'} between the DAG and the issues`
          : 'no contradiction between the DAG and the issues',
      };
    } catch (error) {
      if (!(error instanceof PlanReviewFormatError)) throw error;
      formatError = error.message;
    }
  }

  return {
    ...base,
    ok: false,
    attempts: maxAttempts,
    status: 'unusable',
    message: `the plan reviewer did not return a usable report after ${maxAttempts} attempts (${formatError}). Nothing was created; rerun, or fix the reviewer.`,
  };
};

export const renderPlanReview = (outcome) => {
  const lines = ['', 'Plan review (semantic tier):'];
  const quotes = (finding) =>
    finding.kind === 'inconsistent_ticket' ? `\n      "${finding.evidence}"\n      vs "${finding.contradicts}"` : '';
  const line = (finding) =>
    `${finding.kind}${finding.tasks.length ? ` [${finding.tasks.map((id) => `#${id}`).join(' → ')}]` : ''}: ${finding.message}${carriedNote(finding)}${quotes(finding)}`;
  for (const finding of outcome.contradictions ?? []) lines.push(`  ✗ ${line(finding)}`);
  for (const finding of outcome.warnings ?? []) {
    lines.push(
      finding.kind === 'needs_human'
        ? `  - stop: ${line(finding)} "${finding.evidence}"`
        : `  - ${warningLabel(finding)}: ${line(finding)}`,
    );
  }
  for (const entry of outcome.dropped ?? []) {
    lines.push(`  · dropped ${entry.finding.kind}: ${entry.reason}`);
  }
  if (outcome.status === 'clean' && (outcome.warnings ?? []).length === 0) {
    lines.push('  ✓ no contradiction between the DAG and the child issues.');
  }
  if (outcome.decisionsPath) lines.push(`  recorded in ${outcome.decisionsPath}`);
  const switched = modelSwitchLine('the plan reviewer', outcome.modelCheck);
  if (switched) lines.push(`  ! ${switched}`);
  if (outcome.status === 'auth_failure' || outcome.status === 'unusable') {
    lines.push(`  ✗ ${outcome.message}`);
  } else if (outcome.status === 'contradiction') {
    lines.push('', 'PLAN REVIEW: refused. No branch, worktree or pull request was created.');
    if ((outcome.contradictions ?? []).some((f) => f.kind === 'unsatisfied_criterion')) {
      lines.push(
        'Put the criterion back on the named task, as an acceptance criterion its lane will be held to,',
        'then rerun. Do that through `coduo-tickets` rather than by hand: it writes the child issues, the',
        '`tasks:` block and the epic\'s rendered Mermaid together, and patching one of the three by hand is',
        'what makes the diagram lie about the other two.',
      );
    }
    const inconsistent = new Set(
      (outcome.contradictions ?? []).filter((f) => f.kind === 'inconsistent_ticket').map((f) => f.tasks[0]),
    );
    for (const id of inconsistent) {
      lines.push(`Edit #${id} so its passages agree, then check it alone with \`afk review ticket ${id}\`.`);
    }
  }
  return lines.join('\n');
};
