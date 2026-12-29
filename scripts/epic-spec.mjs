import { validateStops } from "./forecast.mjs";
import { TIERS } from "./tiers.mjs";

export class EpicSpecError extends Error {
  constructor(message, line = null) {
    super(line == null ? message : `line ${line}: ${message}`);
    this.name = "EpicSpecError";
    this.line = line;
  }
}

const NULLISH = new Set(["null", "Null", "NULL", "~"]);
const TRUE = new Set(["true", "True", "TRUE"]);
const FALSE = new Set(["false", "False", "FALSE"]);
const INT = /^[+-]?\d+$/;
const FLOAT = /^[+-]?(\d+\.\d*|\.\d+)([eE][+-]?\d+)?$/;

const scanLines = (text, lineOffset) => {
  const out = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const lineNo = index + 1 + lineOffset;
    const body = raw.trim();
    if (body === "" || body.startsWith("#")) return;
    if (/^[ ]*\t/.test(raw)) {
      throw new EpicSpecError(
        "tab in the indentation — YAML forbids it and this parser will not guess a tab width; use spaces",
        lineNo,
      );
    }
    if (body === "---" || body === "..." || body.startsWith("--- ")) {
      throw new EpicSpecError(
        "document marker (`---`/`...`) — the block must be a single plain document",
        lineNo,
      );
    }
    const indent = raw.length - raw.trimStart().length;
    out.push({ indent, text: raw.slice(indent).trimEnd(), lineNo });
  });
  return out;
};

const readQuoted = (text, from, lineNo) => {
  const quote = text[from];
  let out = "";
  let i = from + 1;
  while (i < text.length) {
    const ch = text[i];
    if (quote === "'" ) {
      if (ch === "'") {
        if (text[i + 1] === "'") {
          out += "'";
          i += 2;
          continue;
        }
        return [out, i + 1];
      }
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      const next = text[i + 1];
      const escape = { "\\": "\\", '"': '"', n: "\n", t: "\t", r: "\r" }[next];
      if (escape === undefined) {
        throw new EpicSpecError(
          `unsupported escape \`\\${next ?? ""}\` in a double-quoted string`,
          lineNo,
        );
      }
      out += escape;
      i += 2;
      continue;
    }
    if (ch === '"') return [out, i + 1];
    out += ch;
    i += 1;
  }
  throw new EpicSpecError("unterminated quoted string", lineNo);
};

const stripTrailingComment = (text) => {
  if (text.trimStart().startsWith("#")) return "";
  const at = text.indexOf(" #");
  return at === -1 ? text : text.slice(0, at);
};

const parseFlowList = (raw, lineNo) => {
  const segments = [];
  let current = "";
  let i = 1;
  let closed = false;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"' || ch === "'") {
      const [, next] = readQuoted(raw, i, lineNo);
      current += raw.slice(i, next);
      i = next;
      continue;
    }
    if (ch === "[" || ch === "{") {
      throw new EpicSpecError(
        "nested flow collection — outside this parser's subset",
        lineNo,
      );
    }
    if (ch === "]") {
      closed = true;
      i += 1;
      break;
    }
    if (ch === ",") {
      segments.push(current);
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  if (!closed) {
    throw new EpicSpecError(
      "unterminated flow list — `[` with no `]` on the same line",
      lineNo,
    );
  }
  if (stripTrailingComment(raw.slice(i)).trim() !== "") {
    throw new EpicSpecError("trailing content after a flow list", lineNo);
  }
  if (current.trim() !== "" || segments.length > 0) segments.push(current);
  return segments.map((segment) => parseScalar(segment, lineNo));
};

const parseScalar = (text, lineNo) => {
  const trimmed = text.trim();
  if (trimmed === "") throw new EpicSpecError("empty value", lineNo);
  const head = trimmed[0];
  if (head === "&" || head === "*") {
    throw new EpicSpecError(
      "anchor or alias (`&`/`*`) — outside this parser's subset",
      lineNo,
    );
  }
  if (head === "!") {
    throw new EpicSpecError("tag (`!`) — outside this parser's subset", lineNo);
  }
  if (head === "|" || head === ">") {
    throw new EpicSpecError(
      "multi-line scalar (`|`/`>`) — outside this parser's subset",
      lineNo,
    );
  }
  if (head === "{") {
    throw new EpicSpecError(
      "flow mapping (`{...}`) — outside this parser's subset; use an indented block",
      lineNo,
    );
  }
  if (head === "[") return parseFlowList(trimmed, lineNo);
  if (head === '"' || head === "'") {
    const [value, next] = readQuoted(trimmed, 0, lineNo);
    if (stripTrailingComment(trimmed.slice(next)).trim() !== "") {
      throw new EpicSpecError("trailing content after a quoted scalar", lineNo);
    }
    return value;
  }
  const bare = stripTrailingComment(trimmed).trimEnd();
  if (NULLISH.has(bare)) {
    throw new EpicSpecError(
      "`null` — outside this parser's subset; write an explicit value (`[]` for an empty list)",
      lineNo,
    );
  }
  if (TRUE.has(bare)) return true;
  if (FALSE.has(bare)) return false;
  if (INT.test(bare) || FLOAT.test(bare)) return Number(bare);
  return bare;
};

const isListItem = (line) => line.text === "-" || line.text.startsWith("- ");

const splitKey = (line) => {
  const text = line.text;
  let key;
  let after;
  if (text[0] === '"' || text[0] === "'") {
    const [value, next] = readQuoted(text, 0, line.lineNo);
    key = value;
    after = text.slice(next);
  } else {
    const colon = text.indexOf(":");
    if (colon === -1) {
      throw new EpicSpecError("expected `key: value`", line.lineNo);
    }
    key = text.slice(0, colon).trimEnd();
    after = text.slice(colon);
  }
  if (!after.startsWith(":")) {
    throw new EpicSpecError("expected `:` after the key", line.lineNo);
  }
  let rest = after.slice(1);
  if (rest !== "" && !rest.startsWith(" ")) {
    throw new EpicSpecError("expected a space after `:`", line.lineNo);
  }
  rest = rest.trim();
  if (rest.startsWith("#")) rest = "";
  if (key === "") throw new EpicSpecError("empty key", line.lineNo);
  return { key, rest };
};

const MAPPING_IN_LIST_ITEM = /^[^\s"'[]*:( |$)/;

const parseSequence = (lines, start, indent) => {
  const out = [];
  let i = start;
  while (i < lines.length && lines[i].indent >= indent) {
    const line = lines[i];
    if (line.indent > indent) {
      throw new EpicSpecError(
        `unexpected indentation (expected ${indent} spaces)`,
        line.lineNo,
      );
    }
    if (!isListItem(line)) break;
    const item = line.text.slice(2).trim();
    if (item === "" || item.startsWith("#")) {
      throw new EpicSpecError("empty list item", line.lineNo);
    }
    if (MAPPING_IN_LIST_ITEM.test(item)) {
      throw new EpicSpecError(
        "mapping inside a block list — outside this parser's subset",
        line.lineNo,
      );
    }
    const next = lines[i + 1];
    if (next && next.indent > indent) {
      throw new EpicSpecError(
        "indented block under a list item — outside this parser's subset",
        next.lineNo,
      );
    }
    out.push(parseScalar(item, line.lineNo));
    i += 1;
  }
  return [out, i];
};

const parseMapping = (lines, start, indent) => {
  const map = {};
  let i = start;
  while (i < lines.length && lines[i].indent >= indent) {
    const line = lines[i];
    if (line.indent > indent) {
      throw new EpicSpecError(
        `unexpected indentation (expected ${indent} spaces)`,
        line.lineNo,
      );
    }
    if (isListItem(line)) {
      throw new EpicSpecError(
        "list item where a `key: value` was expected",
        line.lineNo,
      );
    }
    const { key, rest } = splitKey(line);
    if (Object.hasOwn(map, key)) {
      throw new EpicSpecError(
        `duplicate key \`${key}\` — the later one would silently win`,
        line.lineNo,
      );
    }
    const next = lines[i + 1];
    if (rest === "") {
      if (next && next.indent > indent) {
        const [value, after] = parseBlock(lines, i + 1, next.indent);
        map[key] = value;
        i = after;
        continue;
      }
      if (next && next.indent === indent && isListItem(next)) {
        const [value, after] = parseSequence(lines, i + 1, indent);
        map[key] = value;
        i = after;
        continue;
      }
      throw new EpicSpecError(
        `\`${key}:\` has no value — write it explicitly (\`[]\` for an empty list); an implicit null here strands a task`,
        line.lineNo,
      );
    }
    map[key] = parseScalar(rest, line.lineNo);
    if (next && next.indent > indent) {
      throw new EpicSpecError(
        `indented block under \`${key}:\`, which already has an inline value`,
        next.lineNo,
      );
    }
    i += 1;
  }
  return [map, i];
};

const parseBlock = (lines, start, indent) =>
  isListItem(lines[start])
    ? parseSequence(lines, start, indent)
    : parseMapping(lines, start, indent);

export const parseYamlSubset = (text, { lineOffset = 0 } = {}) => {
  const lines = scanLines(text, lineOffset);
  if (lines.length === 0) throw new EpicSpecError("empty YAML document");
  if (lines[0].indent !== 0) {
    throw new EpicSpecError("document must start at column 0", lines[0].lineNo);
  }
  const [value, next] = parseBlock(lines, 0, 0);
  if (next < lines.length) {
    throw new EpicSpecError("unparsed trailing content", lines[next].lineNo);
  }
  return value;
};

const FENCE_OPEN = /^ {0,3}(`{3,})\s*([^\s`]*)\s*$/;

export const findEpicBlocks = (issueBody) => {
  const lines = String(issueBody ?? "").split(/\r?\n/);
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const open = FENCE_OPEN.exec(lines[i]);
    if (!open) {
      i += 1;
      continue;
    }
    const [, ticks, info] = open;
    const close = new RegExp(`^ {0,3}\`{${ticks.length},}\\s*$`);
    const start = i + 1;
    let end = start;
    while (end < lines.length && !close.test(lines[end])) end += 1;
    const content = lines.slice(start, end).join("\n");
    const label = info.toLowerCase();
    if (
      (label === "" || label === "yaml" || label === "yml") &&
      /^afk:(\s|$)/m.test(content)
    ) {
      blocks.push({ content, lineOffset: start, fenceLine: i + 1 });
    }
    i = end + 1;
  }
  return blocks;
};

const normalizeSpec = (afk) => {
  const tasks = afk.tasks;
  if (tasks && typeof tasks === "object" && !Array.isArray(tasks)) {
    for (const task of Object.values(tasks)) {
      if (!task || typeof task !== "object" || Array.isArray(task)) continue;
      if (Array.isArray(task.depends_on)) {
        task.depends_on = task.depends_on.map((id) =>
          typeof id === "number" ? String(id) : id,
        );
      }
    }
  }
  return afk;
};

export const parseEpicBlock = (issueBody) => {
  const blocks = findEpicBlocks(issueBody);
  if (blocks.length === 0) {
    throw new EpicSpecError(
      "no `afk:` block in the epic body — it needs one fenced yaml block whose top-level key is `afk:`",
    );
  }
  if (blocks.length > 1) {
    const where = blocks.map((block) => block.fenceLine).join(", ");
    throw new EpicSpecError(
      `${blocks.length} \`afk:\` blocks in the epic body (fences at lines ${where}) — exactly one is allowed`,
    );
  }
  const [block] = blocks;
  const document = parseYamlSubset(block.content, {
    lineOffset: block.lineOffset,
  });
  const keys = Object.keys(document);
  if (keys.length !== 1 || keys[0] !== "afk") {
    throw new EpicSpecError(
      `the block must hold exactly one top-level key, \`afk:\` (found: ${keys.join(", ")})`,
    );
  }
  const afk = document.afk;
  if (!afk || typeof afk !== "object" || Array.isArray(afk)) {
    throw new EpicSpecError("`afk:` must be a mapping");
  }
  return normalizeSpec(afk);
};

export const SPEC_VERSION = 1;
export const TOP_LEVEL_KEYS = ["version", "branch", "max_parallel", "laneChecks", "tasks", "stops", "waivers"];
export const MIN_WAIVER_REASON = 10;
export const TASK_KEYS = ["depends_on", "gate", "checks", "tier"];
export const GATES = ["before", "after"];
export const MAX_PARALLEL_CEILING = 32;
export const DEEP_GRAPH_DEPTH = 3;

const ISSUE_ID = /^[1-9]\d*$/;

const BRANCH_RULES = [
  [/\s/, "contains whitespace"],
  [/\.\./, "contains `..`"],
  [/^[-/]/, "starts with `-` or `/`"],
  [/\/$/, "ends with `/`"],
  [/\/\//, "contains `//`"],
  [/[~^:?*[\\]/, "contains one of ~ ^ : ? * [ \\"],
  [/@\{/, "contains `@{`"],
  [/\.lock($|\/)/, "has a component ending in `.lock`"],
  [/(^|\/)\./, "has a component starting with `.`"],
  [/\.$/, "ends with `.`"],
  [/[\u0000-\u001f\u007f]/, "contains a control character"],
];

const INLINE_LIST_WIDTH = 78;

const FLOW_SAFE = /^[\w.:@/+-]+$/;

const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const isCommandList = (value) =>
  Array.isArray(value)
  && value.length > 0
  && value.every((command) => typeof command === "string" && command.trim() !== "");

const dependenciesOf = (task) =>
  Array.isArray(task?.depends_on) ? task.depends_on : [];

const findCycles = (ids, edges) => {
  const state = new Map();
  const stack = [];
  const seen = new Set();
  const cycles = [];
  const visit = (id) => {
    state.set(id, "open");
    stack.push(id);
    for (const next of edges.get(id) ?? []) {
      if (!edges.has(next)) continue;
      if (state.get(next) === "open") {
        const path = stack.slice(stack.indexOf(next)).concat(next);
        const key = [...path.slice(0, -1)].sort().join(",");
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(path);
        }
        continue;
      }
      if (!state.has(next)) visit(next);
    }
    stack.pop();
    state.set(id, "done");
  };
  for (const id of ids) if (!state.has(id)) visit(id);
  return cycles;
};

const depthsOf = (ids, edges) => {
  const depths = new Map();
  const walk = (id) => {
    if (depths.has(id)) return depths.get(id);
    depths.set(id, 0);
    let depth = 0;
    for (const next of edges.get(id) ?? []) {
      if (edges.has(next)) depth = Math.max(depth, walk(next) + 1);
    }
    depths.set(id, depth);
    return depth;
  };
  for (const id of ids) walk(id);
  return depths;
};

export const validateEpicSpec = (spec) => {
  const errors = [];
  const warnings = [];
  const fail = (code, message, taskId = null) =>
    errors.push({ code, taskId, message });
  const warn = (code, message, taskId = null) =>
    warnings.push({ code, taskId, message });

  if (!isPlainObject(spec)) {
    fail("shape", "the `afk:` block must be a mapping");
    return { ok: false, errors, warnings };
  }

  for (const key of Object.keys(spec)) {
    if (!TOP_LEVEL_KEYS.includes(key)) {
      fail(
        "unknown_key",
        `unknown top-level key \`${key}\` (allowed: ${TOP_LEVEL_KEYS.join(", ")})`,
      );
    }
  }

  if (!Object.hasOwn(spec, "version")) {
    fail("version", "missing `version`");
  } else if (spec.version !== SPEC_VERSION) {
    fail(
      "version",
      `\`version\` must be ${SPEC_VERSION}, got ${JSON.stringify(spec.version)}`,
    );
  }

  if (typeof spec.branch !== "string" || spec.branch.trim() === "") {
    fail("branch", "`branch` is required and must be a non-empty string");
  } else {
    const broken = BRANCH_RULES.find(([pattern]) => pattern.test(spec.branch));
    if (broken) {
      fail("branch", `\`branch\` "${spec.branch}" ${broken[1]}`);
    }
  }

  if (Object.hasOwn(spec, "max_parallel")) {
    const value = spec.max_parallel;
    if (!Number.isInteger(value)) {
      fail(
        "max_parallel",
        `\`max_parallel\` must be an integer, got ${JSON.stringify(value)}`,
      );
    } else if (value < 1) {
      fail("max_parallel", `\`max_parallel\` must be >= 1, got ${value}`);
    } else if (value > MAX_PARALLEL_CEILING) {
      fail(
        "max_parallel",
        `\`max_parallel\` ${value} exceeds the ceiling of ${MAX_PARALLEL_CEILING}`,
      );
    }
  }

  if (Object.hasOwn(spec, "laneChecks") && !isCommandList(spec.laneChecks)) {
    fail("laneChecks", "`laneChecks` must be a non-empty list of command strings — omit the key when the epic adds none");
  }

  if (!isPlainObject(spec.tasks)) {
    fail("tasks", "`tasks` is required and must be a mapping of issue numbers");
    return { ok: errors.length === 0, errors, warnings };
  }
  const ids = Object.keys(spec.tasks);
  if (ids.length === 0) fail("tasks", "`tasks` is empty");

  for (const id of ids) {
    const task = spec.tasks[id];
    if (!ISSUE_ID.test(id)) {
      fail(
        "task_id",
        `task key \`${id}\` is not an issue number (positive integer, no leading zeros)`,
        id,
      );
    }
    if (!isPlainObject(task)) {
      fail("task_shape", `task \`${id}\` must be a mapping`, id);
      continue;
    }
    for (const key of Object.keys(task)) {
      if (!TASK_KEYS.includes(key)) {
        fail(
          "unknown_key",
          `task \`${id}\` has unknown key \`${key}\` (allowed: ${TASK_KEYS.join(", ")})`,
          id,
        );
      }
    }
    if (Object.hasOwn(task, "depends_on")) {
      if (!Array.isArray(task.depends_on)) {
        fail(
          "depends_on",
          `task \`${id}\`: \`depends_on\` must be a list`,
          id,
        );
      } else {
        for (const dependency of task.depends_on) {
          if (typeof dependency !== "string") {
            fail(
              "depends_on",
              `task \`${id}\`: \`depends_on\` entry ${JSON.stringify(dependency)} is not an issue number`,
              id,
            );
          } else if (!Object.hasOwn(spec.tasks, dependency)) {
            fail(
              "dangling_dependency",
              `task \`${id}\` depends on \`${dependency}\`, which is not a task in this block`,
              id,
            );
          }
        }
      }
    }
    if (Object.hasOwn(task, "gate") && !GATES.includes(task.gate)) {
      fail(
        "gate",
        `task \`${id}\`: \`gate\` must be ${GATES.join(" or ")}, got ${JSON.stringify(task.gate)}`,
        id,
      );
    }
    if (Object.hasOwn(task, "tier") && !TIERS.includes(task.tier)) {
      fail(
        "tier",
        `task \`${id}\`: \`tier\` must be ${TIERS.join(" or ")}, got ${JSON.stringify(task.tier)}`,
        id,
      );
    }
    if (Object.hasOwn(task, "checks") && !isCommandList(task.checks)) {
      fail(
        "checks",
        `task \`${id}\`: \`checks\` must be a non-empty list of command strings`,
        id,
      );
    }
  }

  const edges = new Map(
    ids.map((id) => [id, dependenciesOf(spec.tasks[id]).filter((d) => typeof d === "string")]),
  );
  for (const cycle of findCycles(ids, edges)) {
    fail("cycle", `dependency cycle: ${cycle.join(" → ")}`, cycle[0]);
  }

  const stops = validateStops(spec);
  errors.push(...stops.errors);
  warnings.push(...stops.warnings);

  if (Object.hasOwn(spec, "waivers")) {
    const waivers = spec.waivers;
    if (!isPlainObject(waivers)) {
      fail("waivers", "`waivers` must be a mapping of task id to the reason its one-way door needs no `gate: before`");
    } else {
      for (const [id, reason] of Object.entries(waivers)) {
        if (!ids.includes(id)) {
          fail("waivers", `waivers: \`${id}\` is not a task in this block`, id);
        } else if (typeof reason !== "string" || reason.trim().length < MIN_WAIVER_REASON) {
          fail("waivers", `waivers: task \`${id}\`: the reason ${JSON.stringify(reason)} is shorter than ${MIN_WAIVER_REASON} characters — say why this door needs no gate`, id);
        }
      }
    }
  }

  if (errors.length === 0) {
    if (Number.isInteger(spec.max_parallel) && spec.max_parallel > ids.length) {
      warn(
        "max_parallel",
        `\`max_parallel\` ${spec.max_parallel} exceeds the ${ids.length} tasks in this epic`,
      );
    }
    const depth = Math.max(0, ...depthsOf(ids, edges).values());
    if (depth >= DEEP_GRAPH_DEPTH) {
      warn(
        "depth",
        `dependency depth ${depth} — a root failure strands its whole subtree; prefer wider, shallower slicing`,
      );
    }
  }

  return { ok: errors.length === 0, errors, warnings };
};

const byIssueNumber = (a, b) => {
  const left = Number(a);
  const right = Number(b);
  if (Number.isInteger(left) && Number.isInteger(right)) return left - right;
  return a < b ? -1 : a > b ? 1 : 0;
};

export const graphMetrics = (spec) => {
  if (!isPlainObject(spec) || !isPlainObject(spec.tasks)) {
    throw new EpicSpecError("`tasks` must be a mapping of issue numbers");
  }
  const ids = Object.keys(spec.tasks).sort(byIssueNumber);
  const edges = new Map(ids.map((id) => [id, dependenciesOf(spec.tasks[id])]));
  for (const id of ids) {
    for (const dependency of edges.get(id)) {
      if (!edges.has(dependency)) {
        throw new EpicSpecError(
          `task \`${id}\` depends on \`${dependency}\`, which is not a task in this block`,
        );
      }
    }
  }
  const cycles = findCycles(ids, edges);
  if (cycles.length > 0) {
    throw new EpicSpecError(`dependency cycle: ${cycles[0].join(" → ")}`);
  }

  const depths = depthsOf(ids, edges);
  const dependents = new Map(ids.map((id) => [id, []]));
  for (const id of ids) {
    for (const dependency of edges.get(id)) dependents.get(dependency).push(id);
  }
  const stranded = (id) => {
    const out = new Set();
    const queue = [...dependents.get(id)];
    while (queue.length > 0) {
      const next = queue.pop();
      if (out.has(next)) continue;
      out.add(next);
      queue.push(...dependents.get(next));
    }
    return [...out].sort(byIssueNumber);
  };

  const rows = ids.map((id) => {
    const downstream = stranded(id);
    return {
      id,
      depth: depths.get(id),
      blastRadius: downstream.length,
      total: ids.length,
      dependsOn: [...edges.get(id)].sort(byIssueNumber),
      dependents: downstream,
    };
  });
  return { total: ids.length, rows };
};

export const formatGraphMetrics = (metrics) =>
  metrics.rows
    .map(
      (row) =>
        `${row.id}: depth ${row.depth}, blast radius ${row.blastRadius} of ${row.total}`,
    )
    .join("\n");

const YAML_RESERVED = new Set(["true", "false", "null", "~", "yes", "no", "on", "off"]);
const needsQuote = (value) =>
  value === ""
  || /[\n\r\t]/.test(value)
  || value !== value.trim()
  || /^[-?:,[\]{}#&*!|>'"%@`]/.test(value)
  || value.includes(": ")
  || value.includes(" #")
  || YAML_RESERVED.has(value.toLowerCase())
  || /^-?\d+(\.\d+)?$/.test(value);

const renderScalar = (value, path) => {
  if (value === null || value === undefined) {
    throw new EpicSpecError(
      `cannot render ${path || "value"}: this YAML subset has no null — omit the key instead`,
    );
  }
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  const text = String(value);
  return needsQuote(text) ? JSON.stringify(text) : text;
};

export const toYamlSubset = (value, indent = 0, path = "") => {
  const pad = " ".repeat(indent);
  const at = (key) => (path ? `${path}.${key}` : String(key));
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]\n`;
    return value
      .map((item, index) => {
        if (isPlainObject(item) || Array.isArray(item)) {
          throw new EpicSpecError(
            `cannot render ${at(index)}: this YAML subset has no collection inside a list`,
          );
        }
        return `${pad}- ${renderScalar(item, at(index))}\n`;
      })
      .join("");
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      throw new EpicSpecError(
        `cannot render ${path || "the document"}: this YAML subset has no empty mapping — omit the key instead`,
      );
    }
    return keys
      .map((key) => {
        const child = value[key];
        if (Array.isArray(child) && child.length === 0) return `${pad}${key}: []\n`;
        if (Array.isArray(child)
            && child.every((item) => typeof item === "string" && FLOW_SAFE.test(item) && !needsQuote(item))
            && `${pad}${key}: [${child.join(", ")}]`.length <= INLINE_LIST_WIDTH) {
          return `${pad}${key}: [${child.join(", ")}]\n`;
        }
        if (isPlainObject(child) || Array.isArray(child)) {
          const childIndent = Array.isArray(child) ? indent : indent + 2;
          return `${pad}${key}:\n${toYamlSubset(child, childIndent, at(key))}`;
        }
        return `${pad}${key}: ${renderScalar(child, at(key))}\n`;
      })
      .join("");
  }
  return `${pad}${renderScalar(value, path)}\n`;
};
