import { createInterface } from "node:readline";
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isMainModule } from "./lib.mjs";

export const PERMISSION_BROKER_SERVER = "afk-broker";
export const PERMISSION_BROKER_TOOL_NAME = "permission_prompt";
export const PERMISSION_BROKER_TOOL = `mcp__${PERMISSION_BROKER_SERVER}__${PERMISSION_BROKER_TOOL_NAME}`;

export const ESCALATION_TIMEOUT_MS = 120_000;

export const BROKER_LOG_FILE = "broker.jsonl";

const SANCTION_CUES =
  /(revert|restore|undo|reinstate|demonstrat|fail-first|fail first|red before|red then green|manifest-revert|must fail|to prove|show (?:the |it |that )?(?:test|failure|red|fail))/;

const PROHIBITION_CUES = /(do not|don't|never|must not|forbidden|prohibited|may not)/;

export const actionSubjects = (request = {}) => {
  const parts = [String(request.tool_name ?? "")];
  const walk = (value) => {
    if (typeof value === "string") parts.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(request.input ?? {});
  const haystack = parts.join(" ").toLowerCase();
  const found = haystack.match(/[~.\w-]*\/[~./\w-]+|\b[\w-]+\.[a-z0-9]+\b/g) ?? [];
  return [...new Set(found.map((t) => t.trim()).filter((t) => t.length >= 4))];
};

const allow = (matched) => ({
  behavior: "allow",
  reason: `approved: the ticket text sanctions this action (${matched.join(", ")})`,
  matched,
});
const deny = (reason) => ({ behavior: "deny", reason, matched: [] });

const SENTENCE_BOUNDARY = /[\n;]+|[.!?]\s+/;

export const brokerRuling = ({ request = {}, ticketText = "" } = {}) => {
  const subjects = actionSubjects(request);
  if (!subjects.length) return deny("no file or path subject the ticket could sanction");
  const corpus = String(ticketText ?? "").toLowerCase();
  if (!corpus.trim()) return deny("no ticket text to rule against");
  const sentences = corpus.split(SENTENCE_BOUNDARY);
  const matched = [];
  for (const subject of subjects) {
    const naming = sentences.filter((s) => s.includes(subject));
    if (!naming.length) continue;
    if (naming.some((s) => PROHIBITION_CUES.test(s))) continue;
    if (naming.some((s) => SANCTION_CUES.test(s))) matched.push(subject);
  }
  return matched.length ? allow(matched) : deny(`no ticket sentence sanctions ${subjects.join(", ")}`);
};

const TIMEOUT = Symbol("broker-timeout");

export const brokerDecide = async ({
  request = {},
  ticketText = "",
  timeoutMs = ESCALATION_TIMEOUT_MS,
  waitForAnswer = null,
} = {}) => {
  const ruling = brokerRuling({ request, ticketText });
  if (ruling.behavior === "allow") {
    return { behavior: "allow", message: ruling.reason, resolution: "ruled", matched: ruling.matched };
  }
  let timer;
  const parked = new Promise((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), timeoutMs);
  });
  let answer = TIMEOUT;
  try {
    answer = await Promise.race([
      waitForAnswer ? Promise.resolve().then(() => waitForAnswer()) : parked,
      parked,
    ]);
  } finally {
    clearTimeout(timer);
  }
  if (answer && answer !== TIMEOUT) {
    return {
      behavior: answer.behavior === "allow" ? "allow" : "deny",
      message: answer.message ?? null,
      resolution: "answered",
    };
  }
  return {
    behavior: "deny",
    message:
      "No ticket sanction for this action, so it is denied. "
      + "Proceed another way, or report why the ticket needs it.",
    resolution: "timeout",
    reason: ruling.reason,
  };
};

export const brokerToolResult = (decision, request = {}) =>
  decision.behavior === "allow"
    ? { behavior: "allow", updatedInput: request.input ?? {} }
    : { behavior: "deny", message: decision.message ?? "denied by the afk permission broker" };

export const permissionBrokerArgs = ({
  promptPath,
  taskId,
  runnerDir,
  brokerPath = null,
  node = "node",
  timeoutMs = null,
} = {}) => {
  const serverPath = brokerPath ?? join(runnerDir, "scripts", "permission-broker.mjs");
  const mcpConfig = {
    mcpServers: {
      [PERMISSION_BROKER_SERVER]: {
        command: node,
        args: [serverPath, "--serve"],
        env: {
          AFK_BROKER_TICKET: promptPath ?? "",
          AFK_BROKER_TASK: String(taskId ?? ""),
          AFK_BROKER_LOG: promptPath ? join(dirname(promptPath), BROKER_LOG_FILE) : "",
          ...(timeoutMs ? { AFK_BROKER_TIMEOUT_MS: String(timeoutMs) } : {}),
        },
      },
    },
  };
  return ["--permission-prompt-tool", PERMISSION_BROKER_TOOL, "--mcp-config", JSON.stringify(mcpConfig)];
};

const readTicketText = () => {
  const path = process.env.AFK_BROKER_TICKET;
  if (!path) return "";
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

const serverTimeoutMs = () => {
  const raw = Number(process.env.AFK_BROKER_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : ESCALATION_TIMEOUT_MS;
};

const TOOL_SCHEMA = {
  name: PERMISSION_BROKER_TOOL_NAME,
  description:
    "Runner-owned permission broker. Rules on a lane's classifier escalation from the "
    + "ticket text: approves what the ticket sanctions, denies what it cannot rule on.",
  inputSchema: {
    type: "object",
    properties: {
      tool_name: { type: "string" },
      input: { type: "object" },
    },
  },
};

const logDecision = (logPath, entry) => {
  if (!logPath) return;
  try {
    appendFileSync(logPath, `${JSON.stringify(entry)}\n`);
  } catch {}
};

export const handleRpc = async (message, { ticketText, timeoutMs, logPath = null, taskId = null } = {}) => {
  const { id, method, params } = message ?? {};
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: PERMISSION_BROKER_SERVER, version: "1.0.0" },
      });
    case "tools/list":
      return reply({ tools: [TOOL_SCHEMA] });
    case "tools/call": {
      const request = params?.arguments ?? {};
      const decision = await brokerDecide({ request, ticketText, timeoutMs });
      logDecision(logPath, {
        ts: new Date().toISOString(),
        task: taskId,
        tool_name: request.tool_name ?? null,
        subjects: actionSubjects(request),
        behavior: decision.behavior,
        resolution: decision.resolution,
        reason: decision.reason ?? decision.message ?? null,
        matched: decision.matched ?? [],
      });
      return reply({
        content: [{ type: "text", text: JSON.stringify(brokerToolResult(decision, request)) }],
      });
    }
    default:
      if (id === undefined || id === null) return null;
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } };
  }
};

export const serve = () => {
  const ticketText = readTicketText();
  const timeoutMs = serverTimeoutMs();
  const rl = createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      return;
    }
    const response = await handleRpc(message, {
      ticketText,
      timeoutMs,
      logPath: process.env.AFK_BROKER_LOG || null,
      taskId: process.env.AFK_BROKER_TASK || null,
    });
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  });
};

if (isMainModule(import.meta.url) && process.argv.includes("--serve")) {
  serve();
}
