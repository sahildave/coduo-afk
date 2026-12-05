import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isMainModule, parseArgv } from './lib.mjs';

export const CONTEXT_LIMIT = Number(process.env.AGENT_CONTEXT_LIMIT || 1_000_000);

export const describeTool = (name, input = {}) => {
  const detail = input.command ?? input.file_path ?? input.pattern ?? input.path
    ?? input.prompt ?? input.url ?? input.query;
  return detail ? `${name}: ${detail}` : name;
};

const ACTION_TYPES = new Set([
  'command_execution',
  'file_change',
  'mcp_tool_call',
  'web_search',
  'image_generation',
  'dynamic_tool_call',
  'collab_agent_tool_call',
]);

const asText = (value) => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join('');
  if (!value || typeof value !== 'object') return '';
  return asText(value.text ?? value.content ?? value.message ?? value.output);
};

const itemText = (item = {}) => asText(item.text ?? item.content ?? item.message ?? item.output);

const itemId = (item, event) => item.id ?? event.item_id ?? event.itemId ?? item.call_id ?? item.callId;

const itemLabel = (item = {}) => {
  switch (item.type) {
    case 'command_execution':
      return describeTool('command', { command: item.command ?? item.cmd });
    case 'file_change':
      return 'file change';
    case 'mcp_tool_call':
      return describeTool(
        item.tool ? `${item.server ?? 'mcp'}/${item.tool}` : item.name ?? 'mcp tool',
        item.arguments ?? item.input ?? {},
      );
    case 'web_search':
      return describeTool('web search', { query: item.query });
    case 'image_generation':
      return describeTool('image generation', { prompt: item.prompt });
    case 'dynamic_tool_call':
    case 'collab_agent_tool_call':
      return describeTool(item.tool ?? item.name ?? item.type, item.arguments ?? item.input ?? {});
    default:
      return item.type ?? 'item';
  }
};

const contentBlocks = (event) => {
  const content = event.message?.content ?? event.content;
  return Array.isArray(content) ? content : [];
};

const toolUseLabel = (block) =>
  describeTool(block.name ?? "tool", block.input ?? {});

const claudeUsage = (usage = {}) => ({
  input_tokens:
    (usage.input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0),
  cached_input_tokens: usage.cache_read_input_tokens ?? 0,
  output_tokens: usage.output_tokens ?? 0,
});

const rateLimitInfo = (info) => {
  if (!info || typeof info !== 'object') return null;
  return {
    ...info,
    status: info.status ?? info.state,
    rateLimitType: info.rateLimitType ?? info.rate_limit_type ?? info.type,
    resetsAt: info.resetsAt ?? info.resets_at ?? info.resetAt ?? info.reset_at,
  };
};

const recordUsage = (stats, event) => {
  const usage = event.usage ?? {};
  if (Object.keys(usage).length > 0) stats.usageKnown = true;
  const input = usage.input_tokens ?? usage.inputTokens ?? 0;
  const cached = usage.cached_input_tokens ?? usage.cachedInputTokens ?? 0;
  const output = usage.output_tokens ?? usage.outputTokens ?? 0;
  const context = input + cached;
  if (context) stats.contextTokens = context;
  stats.outputTokens += output;
};

const limitText = (event) => [
  event.error?.code,
  event.error?.message,
  event.message,
  event.result,
  event.code,
].filter(Boolean).join(' ');

const LIMIT_RE = /(session[ _]limit|usage[ _]limit|rate[ _]limit|quota exceeded|too many requests|resets? (at )?\d)/i;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const wallParts = (zone, ms) => Object.fromEntries(
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric',
    day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(ms).map((x) => [x.type, Number(x.value)]),
);

const zoneOffsetMs = (zone, ms) => {
  const p = wallParts(zone, ms);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
};

const wallDate = (zone, ms) => {
  if (!zone) {
    const d = new Date(ms);
    return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
  }
  const p = wallParts(zone, ms);
  return { year: p.year, month: p.month - 1, day: p.day };
};

const wallToEpochMs = (y, mo, d, h, mi, zone) => {
  if (!zone) return new Date(y, mo, d, h, mi).getTime();
  const wall = Date.UTC(y, mo, d, h, mi);
  const first = wall - zoneOffsetMs(zone, wall);
  return wall - zoneOffsetMs(zone, first);
};

const JUST_PASSED_MS = 3 * 3600_000;
const RESET_RE = /(?:try again at|resets?(?: at)?)\s+(?:(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?)\s*)?(?:(\d{1,2})(?::(\d{2}))?\s*([ap]m)?)?(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+|UTC)\))?/gi;

export const parseResetTime = (text, now = Date.now()) => {
  for (const m of String(text ?? '').matchAll(RESET_RE)) {
    const at = resetFromMatch(m, now);
    if (at !== null) return at;
  }
  return null;
};

const HALF_DAY_HOURS = 12;

const DAY_MS = 24 * 3600_000;

const resetFromMatch = (m, now) => {
  const [, mon, day, year, hr, min, ap, zone] = m;
  if (!mon && !hr) return null;
  if (!mon && !ap && !min) return null;
  if (ap && (Number(hr) < 1 || Number(hr) > 12)) return null;
  const h = ap ? (Number(hr) % HALF_DAY_HOURS) + (ap.toLowerCase() === 'pm' ? HALF_DAY_HOURS : 0) : Number(hr ?? 0);
  const mi = Number(min ?? 0);
  if (h > 23 || mi > 59) return null;
  try {
    const at = (y, mo, d) => wallToEpochMs(y, mo, d, h, mi, zone);
    const today = wallDate(zone, now);
    let ms;
    if (mon) {
      const mo = MONTHS.indexOf(mon.toLowerCase());
      if (mo < 0) return null;
      const passedBy = now - (hr === undefined ? DAY_MS : JUST_PASSED_MS);
      const years = year ? [Number(year)] : [today.year - 1, today.year, today.year + 1];
      const candidates = years.map((y) => at(y, mo, Number(day)));
      ms = year ? candidates[0] : candidates.find((c) => c >= passedBy) ?? candidates.at(-1);
    } else {
      ms = at(today.year, today.month, today.day);
      if (ms < now - JUST_PASSED_MS) ms += DAY_MS;
    }
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  } catch {
    return null;
  }
};

export const quotaExhaustedUntil = (rateLimit, waitedMs, budgetMs, now = Date.now()) => {
  if (typeof rateLimit?.resetsAt !== 'number') return null;
  return rateLimit.resetsAt * 1000 - now > budgetMs - waitedMs ? rateLimit.resetsAt : null;
};

const recordFailure = (stats, event) => {
  const status = event.api_error_status
    ?? event.apiErrorStatus
    ?? event.error?.status
    ?? event.error?.status_code
    ?? event.error?.http_status;
  const text = limitText(event);
  if (status === 429 || LIMIT_RE.test(text)) {
    stats.apiErrorStatus = stats.apiErrorStatus ?? 429;
    stats.rateLimit = stats.rateLimit ?? { status: 'rejected', rateLimitType: 'rate limit' };
  }
  const info = rateLimitInfo(event.rate_limit_info
    ?? event.rateLimitInfo
    ?? event.rate_limit
    ?? event.rateLimit
    ?? event.error?.rate_limit_info);
  if (info) stats.rateLimit = info;
  if (stats.rateLimit && typeof stats.rateLimit.resetsAt !== 'number') {
    const resetsAt = parseResetTime(text);
    if (resetsAt !== null) stats.rateLimit = { ...stats.rateLimit, resetsAt };
  }
};

export const parseStream = (text) => {
  const s = {
    turns: 0,
    toolCalls: 0,
    tools: {},
    contextTokens: 0,
    outputTokens: 0,
    usageKnown: false,
    costUsd: null,
    model: null,
    rateLimit: null,
    lastText: '',
    result: null,
    apiErrorStatus: null,
    activeAction: '',
    lastActivity: '',
  };
  const seenActions = new Set();
  const activeItems = new Map();
  const texts = [];
  const recordText = (message) => {
    s.lastText = message;
    if (texts.at(-1) !== message) texts.push(message);
  };

  const refreshActive = () => {
    const current = [...activeItems.values()].at(-1) ?? '';
    s.activeAction = current;
  };

  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }

    s.model = e.model ?? e.model_slug ?? e.modelSlug ?? e.item?.model
      ?? e.message?.model ?? e.thread?.model ?? s.model;

    if (e.type === 'assistant') {
      s.turns++;
      recordUsage(s, { usage: claudeUsage(e.message?.usage ?? e.usage) });
      for (const block of contentBlocks(e)) {
        if (block.type === 'tool_use') {
          const id = block.id ?? toolUseLabel(block);
          if (!seenActions.has(id)) {
            seenActions.add(id);
            s.toolCalls++;
            s.tools[block.name ?? 'tool'] = (s.tools[block.name ?? 'tool'] || 0) + 1;
          }
          const label = toolUseLabel(block);
          activeItems.set(id, label);
          s.lastActivity = label;
        } else if (block.type === 'text') {
          const message = asText(block.text).trim();
          if (message) {
            recordText(message);
            s.lastActivity = message;
          }
        }
      }
      refreshActive();
    }

    if (e.type === 'user') {
      for (const block of contentBlocks(e)) {
        if (block.type === 'tool_result') activeItems.delete(block.tool_use_id);
      }
      refreshActive();
    }

    if (e.type === 'item.started' || e.type === 'item.updated' || e.type === 'item.completed') {
      const item = e.item ?? {};
      const id = itemId(item, e) ?? itemLabel(item);
      if (ACTION_TYPES.has(item.type)) {
        if (!seenActions.has(id)) {
          seenActions.add(id);
          s.toolCalls++;
          s.tools[item.type] = (s.tools[item.type] || 0) + 1;
        }
        const label = itemLabel(item);
        if (e.type !== 'item.completed') {
          activeItems.set(id, label);
          s.lastActivity = label;
          refreshActive();
        } else {
          activeItems.delete(id);
          refreshActive();
        }
      }
      if (e.type === 'item.completed' && item.type === 'agent_message') {
        const message = itemText(item).trim();
        if (message) {
          recordText(message);
          s.lastActivity = message;
          activeItems.clear();
          refreshActive();
        }
      }
    }

    if (e.type === 'turn.completed' || e.type === 'turn.failed' || e.type === 'turn.aborted') {
      s.turns++;
      recordUsage(s, e);
      if (e.type === 'turn.completed') s.result = 'success';
      else s.result = e.type === 'turn.aborted' ? 'aborted' : 'failed';
      if (e.type !== 'turn.completed') recordFailure(s, e);
    }

    if (e.type === 'rate_limit_event') {
      s.rateLimit = rateLimitInfo(e.rate_limit_info ?? e.rateLimitInfo) ?? s.rateLimit;
    }

    if (e.type === 'error') {
      s.result = 'error';
      recordFailure(s, e);
    }

    if (e.type === 'result' || e.total_cost_usd !== undefined) {
      s.result = e.subtype ?? (e.is_error ? 'error' : 'success');
      s.costUsd = e.total_cost_usd ?? s.costUsd;
      if (typeof e.result === 'string' && e.result.trim()) recordText(e.result.trim());
      if (s.result !== 'success' || e.is_error === true) recordFailure(s, e);
      activeItems.clear();
      refreshActive();
    }
  }
  s.allText = texts.join('\n\n');
  s.texts = texts;
  return s;
};

const readStream = (taskId) => {
  try {
    const dirs = readdirSync(`.afk/runs/${taskId}`).filter((name) => /^(builder|integration)-\d+$/.test(name)).sort();
    return readFileSync(`.afk/runs/${taskId}/${dirs.at(-1)}/stream.jsonl`, 'utf8');
  } catch {
    try { return readFileSync(`.afk-runs/${taskId}/stream.jsonl`, 'utf8'); } catch { return null; }
  }
};

export const readStats = (taskId) => {
  const text = readStream(taskId);
  return text == null ? null : parseStream(text);
};

export const finalText = (text) => parseStream(text).lastText;

export const reportText = (text) => parseStream(text).allText;

export const reportMessages = (text) => parseStream(text).texts;

export const format = (id, s) => {
  if (!s) return `${id}: no stream log yet`;
  const usage = s.contextTokens
    ? `context ${(s.contextTokens / 1000).toFixed(1)}k/${CONTEXT_LIMIT / 1000}k (${Math.round((s.contextTokens / CONTEXT_LIMIT) * 100)}%)`
    : 'usage pending (reported on the first turn)';
  const top = Object.entries(s.tools).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, c]) => `${n}x${c}`).join(' ');
  const util = Number.isFinite(s.rateLimit?.utilization) ? ` ${Math.round(s.rateLimit.utilization * 100)}% used` : '';
  const rl = s.rateLimit ? ` | ${s.rateLimit.rateLimitType ?? 'rate limit'}${util}${s.rateLimit.status ? ` (${s.rateLimit.status})` : ''}` : '';
  const cost = s.costUsd != null ? ` | $${s.costUsd.toFixed(2)}` : '';
  const active = s.activeAction ? ` | active ${summarize(s.activeAction)}` : '';
  const latest = !s.activeAction && s.lastActivity ? ` | latest ${summarize(s.lastActivity)}` : '';
  return `${id} ${s.result ? `[${s.result}]` : '[running]'} | ${usage} | ${s.turns} turns | ${s.toolCalls} tools${top ? ` (${top})` : ''} | out ${(s.outputTokens / 1000).toFixed(1)}k${active}${latest}${cost}${rl}`;
};

export const COST_WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 };

const CHARS_PER_TOKEN = 4;

export const efficiency = (text) => {
  const messages = new Map();
  const tools = {};
  const seenTools = new Set();
  const commands = new Map();
  let sandboxDisabled = 0;
  let resultCount = 0;
  let resultOutput = 0;
  let resultThinking = null;
  let streamJson = false;
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if ('parent_tool_use_id' in e) streamJson = true;
    if (e.type === 'result' && e.usage) {
      resultCount++;
      resultOutput += e.usage.output_tokens ?? 0;
      const thinking = e.usage.output_tokens_details?.thinking_tokens;
      if (thinking != null) resultThinking = (resultThinking ?? 0) + thinking;
      continue;
    }
    if (e.type !== 'assistant' || e.isSidechain || e.parent_tool_use_id) continue;
    const m = e.message ?? {};
    const id = m.id ?? `line-${messages.size}`;
    if (!messages.has(id)) messages.set(id, { usage: {}, textChars: 0, toolChars: 0 });
    const msg = messages.get(id);
    const usage = m.usage ?? {};
    if ((usage.output_tokens ?? 0) >= (msg.usage.output_tokens ?? 0)) msg.usage = usage;
    for (const block of Array.isArray(m.content) ? m.content : []) {
      if (block.type === 'text') msg.textChars += String(block.text ?? '').length;
      if (block.type !== 'tool_use') continue;
      const key = block.id ?? `${id}:${JSON.stringify(block.input)}`;
      if (seenTools.has(key)) continue;
      seenTools.add(key);
      const input = block.input ?? {};
      msg.toolChars += JSON.stringify(input).length;
      tools[block.name ?? 'tool'] = (tools[block.name ?? 'tool'] ?? 0) + 1;
      if (input.dangerouslyDisableSandbox) sandboxDisabled++;
      if (typeof input.command === 'string') commands.set(input.command, (commands.get(input.command) ?? 0) + 1);
    }
  }
  const all = [...messages.values()];
  const sum = (field) => all.reduce((n, msg) => n + (msg.usage[field] ?? 0), 0);
  const turns = all.length;
  const outputSource = resultCount ? 'result' : streamJson ? 'stub' : 'transcript';
  const output = resultCount ? resultOutput : sum('output_tokens');
  const reportedThinking = resultCount ? resultThinking ?? undefined : undefined;
  const input = sum('input_tokens');
  const cacheRead = sum('cache_read_input_tokens');
  const cacheWrite = sum('cache_creation_input_tokens');
  const textTokens = Math.round(all.reduce((n, msg) => n + msg.textChars, 0) / CHARS_PER_TOKEN);
  const toolInputTokens = Math.round(all.reduce((n, msg) => n + msg.toolChars, 0) / CHARS_PER_TOKEN);
  const first = all[0]?.usage ?? {};
  const firstContext = (first.input_tokens ?? 0) + (first.cache_read_input_tokens ?? 0)
    + (first.cache_creation_input_tokens ?? 0);
  return {
    turns,
    toolCalls: Object.values(tools).reduce((a, b) => a + b, 0),
    tools,
    tokens: {
      output,
      outputSource,
      outputEstimate: {
        text: textTokens,
        toolInput: toolInputTokens,
        thinking: reportedThinking ?? Math.max(0, output - textTokens - toolInputTokens),
      },
      thinkingSource: reportedThinking == null ? 'estimate' : 'reported',
      input,
      cacheRead,
      cacheWrite,
    },
    costUnits: Math.round(input * COST_WEIGHTS.input + cacheWrite * COST_WEIGHTS.cacheWrite
      + cacheRead * COST_WEIGHTS.cacheRead + output * COST_WEIGHTS.output),
    firstContext,
    firstContextShare: cacheRead ? (firstContext * Math.max(0, turns - 1)) / cacheRead : null,
    cacheReadPerTurn: turns ? Math.round(cacheRead / turns) : 0,
    retries: {
      sandboxDisabled,
      repeatedCommands: [...commands.values()].reduce((n, count) => n + count - 1, 0),
    },
  };
};

const NO_STREAM = 'no stream log; pass the session transcript path';

const findArchived = (taskId, dir = '.afk/archive', depth = 0) => {
  if (depth > 4) return null;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.name === String(taskId) && existsSync(`${path}/stream.jsonl`)) return `${path}/stream.jsonl`;
    const found = findArchived(taskId, path, depth + 1);
    if (found) return found;
  }
  return null;
};

const noStreamMessage = (taskId) => {
  const archived = findArchived(taskId);
  return archived ? `${NO_STREAM}; an archived log exists at ${archived}` : `${NO_STREAM}, or check .afk/archive`;
};

const k = (n) => `${(n / 1000).toFixed(1)}k`;

export const formatEfficiency = (id, e, attempts = null) => {
  if (!e?.turns) return `${id}: no Claude per-message usage in this log`;
  const t = e.tokens;
  const tools = Object.entries(e.tools).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n}x${c}`).join(' ');
  const unattributed = t.output - t.outputEstimate.thinking - t.outputEstimate.text - t.outputEstimate.toolInput;
  const thinking = t.thinkingSource === 'reported'
    ? `thinking ${k(t.outputEstimate.thinking)} (reported) + text ~${k(t.outputEstimate.text)} + tool input ~${k(t.outputEstimate.toolInput)} (estimate: chars/4) + unattributed ~${k(unattributed)}`
    : `text ~${k(t.outputEstimate.text)} + tool input ~${k(t.outputEstimate.toolInput)} + thinking ~${k(t.outputEstimate.thinking)} (estimate: chars/4, thinking is the remainder)`;
  const share = e.firstContextShare == null ? 'n/a' : `${Math.round(e.firstContextShare * 100)}%`;
  const w = COST_WEIGHTS;
  return [
    `${id} efficiency`,
    `  turns          ${e.turns}${attempts ? ` | attempts builder ${attempts.builder ?? 0}, integration ${attempts.integration ?? 0}` : ''}`,
    `  tool calls     ${e.toolCalls}${tools ? ` (${tools})` : ''}`,
    t.outputSource === 'stub'
      ? '  output         n/a (run has no result event yet)'
      : `  output         ${k(t.output)} = ${thinking}`,
    `  input          ${k(t.input)} | cache read ${k(t.cacheRead)} | cache write ${k(t.cacheWrite)}`,
    `  cost units     ${k(e.costUnits)} (input x${w.input} + cache write x${w.cacheWrite} + cache read x${w.cacheRead} + output x${w.output})`,
    `  first context  ${k(e.firstContext)} | first context x (turns - 1) = ${share} of cache read`,
    `  cache read/turn ${k(e.cacheReadPerTurn)}`,
    `  env retries    sandbox disabled ${e.retries.sandboxDisabled} | repeated commands ${e.retries.repeatedCommands}`,
  ].join('\n');
};

const summarize = (value) => String(value).replace(/\s+/g, ' ').trim().slice(0, 100);

export const timeline = (text, limit = 14) => {
  const rows = [];
  const pending = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type === 'assistant') {
      for (const block of contentBlocks(e)) {
        if (block.type === 'tool_use') {
          pending.set(block.id ?? toolUseLabel(block), rows.length);
          rows.push(`… ${summarize(toolUseLabel(block))}`);
        } else if (block.type === 'text') {
          const message = asText(block.text).trim();
          if (message) rows.push(`· ${summarize(message)}`);
        }
      }
      continue;
    }
    if (e.type === 'user') {
      for (const block of contentBlocks(e)) {
        const at = block.type === 'tool_result' ? pending.get(block.tool_use_id) : undefined;
        if (at !== undefined) {
          rows[at] = `✓ ${rows[at].slice(2)}`;
          pending.delete(block.tool_use_id);
        }
      }
      continue;
    }
    if (e.type !== 'item.started' && e.type !== 'item.completed') continue;
    const item = e.item ?? {};
    const id = itemId(item, e) ?? itemLabel(item);
    if (e.type === 'item.started' && ACTION_TYPES.has(item.type)) {
      pending.set(id, rows.length);
      rows.push(`… ${summarize(itemLabel(item))}`);
    }
    if (e.type === 'item.completed' && ACTION_TYPES.has(item.type)) {
      if (pending.has(id)) {
        const at = pending.get(id);
        rows[at] = `✓ ${rows[at].slice(2)}`;
        pending.delete(id);
      } else {
        rows.push(`✓ ${summarize(itemLabel(item))}`);
      }
    }
    if (e.type === 'item.completed' && item.type === 'agent_message') {
      const message = itemText(item).trim();
      if (message) rows.push(`· ${summarize(message)}`);
    }
  }
  return rows.slice(-limit).join('\n');
};

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const CODE_MAP = /(?:^|[\s/'"])docs\/CODE-MAP\.md\b/;
const EXPLORE_SHELL = /^\s*(?:cd\s+\S+\s*(?:&&|;|\n)\s*)?(?:ls|grep|rg|find|sed|cat|head|tail|wc|tree)\b/;
const GRAPHIFY = /\bgraphify\s+(?:explain|path|query)\b/;

const shellCommand = (command) =>
  String(command ?? '').replace(/^\s*(?:\/\S+\/)?(?:ba|z)?sh\s+-l?c\s+(["'])([\s\S]*)\1\s*$/, '$2');

const toolCategory = (name, input = {}) => {
  if (name === 'Read' || name === 'Grep' || name === 'Glob') return 'explore';
  if (name === 'Bash' || name === 'command_execution') {
    const command = shellCommand(input.command);
    if (GRAPHIFY.test(command)) return 'graphify';
    if (EXPLORE_SHELL.test(command)) return 'explore';
  }
  return 'other';
};

const readsCodeMap = (name, input = {}) =>
  (name === 'Read' && CODE_MAP.test(` ${input.file_path ?? ''}`))
  || ((name === 'Bash' || name === 'command_execution')
    && /\b(?:cat|head|tail|sed|less|bat)\b/.test(String(input.command ?? ''))
    && CODE_MAP.test(String(input.command ?? '')));

export const laneMetrics = (text) => {
  const empty = () => ({ tokens: 0, toolCalls: 0 });
  const m = {
    readCodeMap: false,
    edited: false,
    beforeFirstEdit: { tokens: 0, toolCalls: 0, contextGrowth: 0, explore: empty(), graphify: empty(), other: empty() },
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
  };
  const steps = [];
  const byId = new Map();
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type === 'assistant') {
      const calls = contentBlocks(e).filter((block) => block.type === 'tool_use')
        .map((block) => ({ name: block.name, input: block.input ?? {} }));
      const id = e.message?.id;
      if (id && byId.has(id)) { byId.get(id).calls.push(...calls); continue; }
      const u = e.message?.usage ?? e.usage ?? {};
      const step = {
        calls,
        input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        cached: u.cache_read_input_tokens ?? 0,
        output: u.output_tokens ?? 0,
      };
      if (id) byId.set(id, step);
      steps.push(step);
    } else if (e.type === 'item.started' && ACTION_TYPES.has(e.item?.type)) {
      steps.push({ calls: [{ name: e.item.type, input: { command: e.item.command, file_path: e.item.path } }], input: 0, cached: 0, output: 0 });
    } else if (e.type === 'turn.completed') {
      const u = e.usage ?? {};
      steps.push({ calls: [], input: u.input_tokens ?? 0, cached: u.cached_input_tokens ?? 0, output: u.output_tokens ?? 0 });
    }
  }
  let startContext = null;
  for (const { calls, input, cached, output } of steps) {
    m.inputTokens += input;
    m.cachedInputTokens += cached;
    m.outputTokens += output;
    if (calls.some((call) => readsCodeMap(call.name, call.input))) m.readCodeMap = true;
    if (m.edited) continue;
    if (calls.some((call) => EDIT_TOOLS.has(call.name) || call.name === 'file_change')) {
      m.edited = true;
      continue;
    }
    const before = m.beforeFirstEdit;
    if (input) {
      startContext ??= input;
      before.contextGrowth = input - startContext;
    }
    before.tokens += input + output;
    before[calls.length ? toolCategory(calls[0].name, calls[0].input) : 'other'].tokens += input + output;
    for (const call of calls) {
      before.toolCalls++;
      before[toolCategory(call.name, call.input)].toolCalls++;
    }
  }
  return m;
};

export const formatLane = (m) => {
  const b = m.beforeFirstEdit;
  return `  code map ${m.readCodeMap ? 'read' : 'not read'} | before first edit${m.edited ? '' : ' (no edit)'}: ${k(b.tokens)} tok billed, context +${k(b.contextGrowth)}, ${b.toolCalls} calls`
    + ` (explore ${k(b.explore.tokens)}/${b.explore.toolCalls}, graphify ${k(b.graphify.tokens)}/${b.graphify.toolCalls}, other ${k(b.other.tokens)}/${b.other.toolCalls})`
    + ` | total in ${k(m.inputTokens)} (cached ${k(m.cachedInputTokens)}), out ${k(m.outputTokens)}`;
};


if (isMainModule(import.meta.url)) {
  let parsed;
  try { parsed = parseArgv(process.argv.slice(2), ['efficiency', 'json'], { command: 'stats' }); } catch (error) {
    console.log(`afk: ${error.message}`);
    process.exit(1);
  }
  const json = Boolean(parsed.flags.json);
  const wantEfficiency = json || Boolean(parsed.flags.efficiency);
  const ids = parsed.positional;
  let tasks = {};
  try { tasks = JSON.parse(readFileSync('.afk/state.json', 'utf8')).tasks ?? {}; } catch {}
  const running = Object.entries(tasks).filter(([, task]) => task.lifecycle === 'running').map(([id]) => id);
  const targets = ids.length ? ids : running;
  if (!targets.length) { console.log('No task is running. Pass a task id to inspect a finished run.'); process.exit(0); }
  const reports = [];
  for (const id of targets) {
    const isFile = id.endsWith('.jsonl') && existsSync(id);
    const text = isFile ? readFileSync(id, 'utf8') : readStream(id);
    if (!wantEfficiency) {
      console.log(format(id, text == null ? null : parseStream(text)));
      if (text != null) console.log(formatLane(laneMetrics(text)));
      continue;
    }
    const task = tasks[id];
    const attempts = task ? { builder: task.builderAttempt ?? 0, integration: task.integrationAttempt ?? 0 } : null;
    if (text == null) {
      const message = noStreamMessage(id);
      if (json) reports.push({ id, attempts, error: message });
      else console.log(`${id}: ${message}`);
      continue;
    }
    const report = efficiency(text);
    if (json) reports.push({ id, attempts, costWeights: COST_WEIGHTS, ...report });
    else console.log(formatEfficiency(id, report, attempts));
  }
  if (json) console.log(JSON.stringify(reports, null, 2));
}

export const sessionIdOf = (raw) => {
  for (const line of String(raw ?? '').split('\n')) {
    if (!line.includes('session_id')) continue;
    try {
      const id = JSON.parse(line).session_id;
      if (typeof id === 'string' && id) return id;
    } catch {}
  }
  return null;
};
