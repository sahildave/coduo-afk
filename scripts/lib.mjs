import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describeAnswers } from "./tier-router.mjs";
import { spawn, spawnSync } from "node:child_process";
import { loadavg } from "node:os";
import { stripVTControlCharacters } from "node:util";
import { parseYamlSubset } from "./epic-spec.mjs";

export const root = process.cwd();

export const runnerRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const RUNNER_VERSION = "2.0.0";

export const currentRepo = (root) => {
  const result = run("gh api 'repos/{owner}/{repo}' --jq .full_name", { cwd: root });
  if (result.status !== 0) return null;
  return result.stdout.trim() || null;
};

export const isMainModule = (metaUrl) => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(entry);
  } catch {
    return false;
  }
};

export const NOTIFY_LEVELS = {
  success: { sound: "Glass", ignoreDnD: false },
  warn: { sound: "Basso", ignoreDnD: true },
  error: { sound: "Sosumi", ignoreDnD: true },
};

export const NOTIFY_ONLY = new Set(
  (process.env.AFK_NOTIFY_ONLY ?? "lane_blocked,gate_reached,orchestrator_fatal")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean),
);

const deliver = ({ title, subtitle, message, level, sound, execute, activate, group }) => {
  const text = String(message ?? "");
  const profile = NOTIFY_LEVELS[level] ?? NOTIFY_LEVELS.warn;
  const tone = sound ?? profile.sound;
  try {
    const args = ["-title", String(title), "-message", text, "-sound", tone];
    if (subtitle) args.push("-subtitle", String(subtitle));
    if (execute) args.push("-execute", String(execute));
    if (activate) args.push("-activate", String(activate));
    if (group) args.push("-group", String(group));
    if (profile.ignoreDnD) args.push("-ignoreDnD");
    const result = spawnSync("terminal-notifier", args, { stdio: "ignore" });
    if (!result.error && result.status === 0) return "terminal-notifier";
  } catch {}
  try {
    const quote = (value) => JSON.stringify(String(value ?? ""));
    const script = `display notification ${quote(text)} with title ${quote(title)}`
      + (subtitle ? ` subtitle ${quote(subtitle)}` : "")
      + ` sound name ${quote(tone)}`;
    const result = spawnSync("osascript", ["-e", script], { stdio: "ignore" });
    return !result.error && result.status === 0 ? "osascript" : "failed";
  } catch {
    return "failed";
  }
};

const coalesceMs = () => Number(process.env.AFK_NOTIFY_COALESCE_MS ?? 5_000);

const repeatMs = () => Number(process.env.AFK_NOTIFY_REPEAT_MS ?? 600_000);

const LEVEL_RANK = { success: 0, warn: 1, error: 2 };

const pending = new Map();
const delivered = new Map();
let flushTimer = null;
let exitHookInstalled = false;

const mergePending = (entries) => {
  const worst = entries.reduce(
    (acc, entry) => (LEVEL_RANK[entry.level] > LEVEL_RANK[acc] ? entry.level : acc),
    "success",
  );
  const titles = new Set(entries.map((entry) => entry.title));
  const executes = new Set(entries.map((entry) => entry.execute ?? ""));
  return {
    ...entries[0],
    title: titles.size === 1 ? entries[0].title : "AFK runner",
    subtitle: `${entries.length} lanes need you`,
    message: entries.map((entry) => entry.subtitle ?? entry.message).join(" · "),
    level: worst,
    execute: executes.size === 1 ? (entries[0].execute ?? null) : null,
    group: "afk-coalesced",
  };
};

export const flushNotifications = () => {
  clearTimeout(flushTimer);
  flushTimer = null;
  const entries = [...pending.entries()];
  pending.clear();
  if (entries.length === 0) return null;
  const now = Date.now();
  for (const [key, entry] of entries) delivered.set(key, { at: now, level: entry.level });
  const payload = entries.length === 1
    ? entries[0][1]
    : mergePending(entries.map(([, entry]) => entry));
  return deliver(payload);
};

export const resetNotifyState = () => {
  clearTimeout(flushTimer);
  flushTimer = null;
  pending.clear();
  delivered.clear();
};

export const notify = ({
  title,
  subtitle = null,
  message,
  level = "warn",
  sound = null,
  execute = null,
  activate = process.env.__CFBundleIdentifier ?? null,
  group = null,
  kind = null,
}) => {
  if (kind && !NOTIFY_ONLY.has(kind)) return "suppressed";
  const payload = { title, subtitle, message, level, sound, execute, activate, group };
  const window = coalesceMs();
  if (!kind || !(window > 0)) return deliver(payload);

  const key = group ?? `${kind}:${subtitle ?? message}`;
  const last = delivered.get(key);
  const quiet = repeatMs();
  if (last && quiet > 0 && Date.now() - last.at < quiet
      && LEVEL_RANK[level] <= LEVEL_RANK[last.level]) {
    return "deduped";
  }
  pending.set(key, payload);
  if (!flushTimer) {
    flushTimer = setTimeout(flushNotifications, window);
    flushTimer.unref?.();
    if (!exitHookInstalled) {
      exitHookInstalled = true;
      process.on("exit", () => { try { flushNotifications(); } catch {} });
    }
  }
  return "coalesced";
};

export const looksLikeAuthDeath = (text) =>
  /OAuth session expired|Failed to authenticate|authentication_error/.test(
    String(text ?? ""),
  );

const isAgentErrorEvent = (event) =>
  event?.is_error === true || event?.isApiErrorMessage === true || event?.type === "error" || Boolean(event?.error)
  || (event?.type === "result" && Boolean(event.subtype) && event.subtype !== "success");

export const streamShowsAuthDeath = (raw) =>
  String(raw ?? "").split("\n").some((line) => {
    if (!looksLikeAuthDeath(line)) return false;
    let event;
    try { event = JSON.parse(line); } catch { return true; }
    return isAgentErrorEvent(event);
  });

export const configPath = (projectRoot = root) =>
  resolve(projectRoot, ".afk-setup/config.yaml");
export const loadConfig = (projectRoot = root) => {
  return parseConfig(readFileSync(configPath(projectRoot), "utf8"));
};

const CONFIG_MAX_BYTES = 16 * 1024 * 1024;
export const loadConfigAt = (projectRoot, sha) => {
  const shown = run(`git show ${shellQuote(`${sha}:./.afk-setup/config.yaml`)}`, { cwd: projectRoot, maxBuffer: CONFIG_MAX_BYTES });
  if (shown.error) throw shown.error;
  return shown.status === 0 ? parseConfig(shown.stdout) : null;
};

const parseConfig = (text) => {
  const blank = text.split("\n").every((line) => {
    const body = line.trim();
    return body === "" || body.startsWith("#");
  });
  const config = blank ? {} : parseYamlSubset(text) ?? {};
  validateMergeConfig(config);
  validateLandConfig(config);
  validateMergeChecksConfig(config);
  validateCloudConfig(config);
  validateCheckGroupsConfig(config);
  return config;
};

export const REPO_SLUG = /^[\w.-]+\/[\w.-]+$/;
export const validateCloudConfig = (config) => {
  if (!Object.hasOwn(config ?? {}, "cloud")) return;
  const cloud = config.cloud;
  const where = ".afk-setup/config.yaml";
  if (cloud === null || typeof cloud !== "object" || Array.isArray(cloud) || Object.keys(cloud).some((key) => key !== "repositories")) {
    throw new Error(`${where}: \`cloud:\` must be a mapping with one key, repositories.`);
  }
  const repos = cloud.repositories;
  if (repos !== undefined && !(Array.isArray(repos) && repos.every((slug) => typeof slug === "string" && REPO_SLUG.test(slug)))) {
    throw new Error(`${where}: \`cloud.repositories\` must be a list of owner/name, got ${JSON.stringify(repos)}.`);
  }
};

export const validateLandConfig = (config) => {
  if (!Object.hasOwn(config ?? {}, "land")) return;
  const land = config.land;
  const where = ".afk-setup/config.yaml";
  if (land === null || typeof land !== "object" || Array.isArray(land) || Object.keys(land).some((key) => key !== "ownerApproval")) {
    throw new Error(`${where}: \`land:\` must be a mapping with one key, ownerApproval.`);
  }
  if (land.ownerApproval !== undefined && !["required", "delegated"].includes(land.ownerApproval)) {
    throw new Error(`${where}: \`land.ownerApproval\` must be \`required\` or \`delegated\`, got ${JSON.stringify(land.ownerApproval)}.`);
  }
};

export const MERGE_CHECK_KEYS = ["statuses", "describes", "paths", "run"];
const isText = (value) => typeof value === "string" && value.trim() !== "";
const isTextList = (value) => Array.isArray(value) && value.length > 0 && value.every(isText);
export const validateMergeChecksConfig = (config) => {
  if (!Object.hasOwn(config ?? {}, "mergeChecks")) return;
  const checks = config.mergeChecks;
  const where = ".afk-setup/config.yaml";
  if (checks === null || typeof checks !== "object" || Array.isArray(checks)) {
    throw new Error(`${where}: \`mergeChecks:\` must be a mapping of check names.`);
  }
  for (const [name, check] of Object.entries(checks)) {
    const key = `mergeChecks.${name}`;
    if (check === null || typeof check !== "object" || Array.isArray(check)) {
      throw new Error(`${where}: \`${key}\` must be a mapping of ${MERGE_CHECK_KEYS.join(", ")}.`);
    }
    const unknown = Object.keys(check).filter((field) => !MERGE_CHECK_KEYS.includes(field));
    if (unknown.length) {
      throw new Error(`${where}: unknown key(s) under \`${key}:\`: ${unknown.join(", ")} (allowed: ${MERGE_CHECK_KEYS.join(", ")}).`);
    }
    if (!isTextList(check.statuses)) {
      throw new Error(`${where}: \`${key}.statuses\` must be a list of commit status names, got ${JSON.stringify(check.statuses)}.`);
    }
    if (check.paths !== undefined && !isTextList(check.paths)) {
      throw new Error(`${where}: \`${key}.paths\` must be a list of paths, got ${JSON.stringify(check.paths)}.`);
    }
    for (const field of ["describes", "run"]) {
      if (check[field] !== undefined && !isText(check[field])) {
        throw new Error(`${where}: \`${key}.${field}\` must be text, got ${JSON.stringify(check[field])}.`);
      }
    }
  }
};

const compiles = (pattern) => {
  try {
    return Boolean(new RegExp(pattern));
  } catch {
    return false;
  }
};
export const validateCheckGroupsConfig = (config) => {
  const where = ".afk-setup/config.yaml";
  if (Object.hasOwn(config ?? {}, "inert") && !(Array.isArray(config.inert) && config.inert.every(isText))) {
    throw new Error(`${where}: \`inert\` must be a list of paths, got ${JSON.stringify(config.inert)}.`);
  }
  if (!Object.hasOwn(config ?? {}, "checkGroups")) return;
  const groups = config.checkGroups;
  if (groups === null || typeof groups !== "object" || Array.isArray(groups)) {
    throw new Error(`${where}: \`checkGroups:\` must be a mapping of group names.`);
  }
  for (const [name, group] of Object.entries(groups)) {
    const key = `checkGroups.${name}`;
    if (group === null || typeof group !== "object" || Array.isArray(group) || Object.keys(group).some((field) => !["paths", "match"].includes(field))) {
      throw new Error(`${where}: \`${key}\` must be a mapping with two keys, paths and match.`);
    }
    if (!isTextList(group.paths)) {
      throw new Error(`${where}: \`${key}.paths\` must be a list of paths, got ${JSON.stringify(group.paths)}.`);
    }
    if (!isText(group.match) || !compiles(group.match)) {
      throw new Error(`${where}: \`${key}.match\` must be a regular expression, got ${JSON.stringify(group.match)}.`);
    }
  }
};

export const MERGE_CONFIG_KEYS = ["userFacing", "screenshotBaselines", "ci", "healthProbe", "author", "coAuthors"];
const CO_AUTHOR = /^[^<>\n]+ <[^\s<>@]+@[^\s<>@]+>$/;
export const validateMergeConfig = (config) => {
  if (!Object.hasOwn(config ?? {}, "merge")) return;
  const merge = config.merge;
  const where = ".afk-setup/config.yaml";
  if (merge === null || typeof merge !== "object" || Array.isArray(merge)) {
    throw new Error(`${where}: \`merge:\` must be a mapping of ${MERGE_CONFIG_KEYS.join(", ")}.`);
  }
  const unknown = Object.keys(merge).filter((key) => !MERGE_CONFIG_KEYS.includes(key));
  if (unknown.length) {
    throw new Error(`${where}: unknown key(s) under \`merge:\`: ${unknown.join(", ")} (allowed: ${MERGE_CONFIG_KEYS.join(", ")}).`);
  }
  for (const key of ["userFacing", "screenshotBaselines"]) {
    const value = merge[key];
    if (value === undefined) continue;
    if (!Array.isArray(value) || !value.every((glob) => typeof glob === "string" && glob.trim() !== "")) {
      throw new Error(`${where}: \`merge.${key}\` must be a list of path globs, got ${JSON.stringify(value)}.`);
    }
  }
  if (merge.ci !== undefined && !["required", "none"].includes(merge.ci)) {
    throw new Error(`${where}: \`merge.ci\` must be \`required\` or \`none\`, got ${JSON.stringify(merge.ci)}.`);
  }
  if (merge.healthProbe !== undefined && (typeof merge.healthProbe !== "string" || merge.healthProbe.trim() === "")) {
    throw new Error(`${where}: \`merge.healthProbe\` must be a shell command, got ${JSON.stringify(merge.healthProbe)}.`);
  }
  if (merge.author !== undefined) {
    const author = merge.author;
    const ok = author && typeof author === "object" && !Array.isArray(author)
      && Object.keys(author).every((key) => key === "name" || key === "email")
      && typeof author.name === "string" && author.name.trim() !== "" && !/[<>\n]/.test(author.name)
      && typeof author.email === "string" && /^[^\s<>@]+@[^\s<>@]+$/.test(author.email);
    if (!ok) throw new Error(`${where}: \`merge.author\` must be a mapping of \`name\` and \`email\`, got ${JSON.stringify(author)}.`);
  }
  if (merge.coAuthors !== undefined) {
    if (!Array.isArray(merge.coAuthors) || !merge.coAuthors.every((entry) => typeof entry === "string" && CO_AUTHOR.test(entry.trim()))) {
      throw new Error(`${where}: \`merge.coAuthors\` must be a list of \`Name <email>\` strings, got ${JSON.stringify(merge.coAuthors)}.`);
    }
    if (merge.author === undefined) throw new Error(`${where}: \`merge.coAuthors\` needs \`merge.author\`: without it \`afk merge\` goes through \`gh pr merge\`, which writes no trailers.`);
  }
};

export const normalizeId = (id) => (id === null || id === undefined ? null : String(id));

export const atomicWrite = (path, content) => {
  ensureDir(dirname(path));
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, path);
};
export const run = (command, options = {}) => {
  const result = spawnSync("sh", ["-c", command], { cwd: root, encoding: "utf8", ...options });
  if (result.error && result.stdout == null) {
    result.stdout = "";
    result.stderr = `${result.error.code ?? "spawn failed"}: ${result.error.message} (${command})`;
    result.status ??= 1;
  }
  return result;
};
const DRAIN_MS = 2_000;
const DRAIN_CEILING_MS = 10_000;
export const KILL_ESCALATION_MS = 5_000;
export const runAsync = (command, options = {}) => {
  const {
    cwd = root,
    env = process.env,
    timeout = 0,
    onSpawn,
    ...rest
  } = options;
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const load1 = loadavg()[0];
    const child = spawn("sh", ["-c", command], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
      ...rest,
    });
    onSpawn?.(child);
    let stdout = "";
    let stderr = "";
    let rearmDrain = null;
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
      rearmDrain?.();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
      rearmDrain?.();
    });
    let timedOut = false;
    let exited = false;
    const killGroup = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {}
      try {
        child.kill(signal);
      } catch {}
    };
    const groupAlive = () => {
      try {
        process.kill(-child.pid, 0);
        return true;
      } catch (error) {
        return error.code === "EPERM";
      }
    };
    let escalation = null;
    const timer =
      timeout > 0
        ? setTimeout(() => {
            timedOut = true;
            killGroup("SIGTERM");
            escalation = setTimeout(() => {
              if (!exited || groupAlive()) killGroup("SIGKILL");
            }, KILL_ESCALATION_MS);
            escalation.unref();
          }, timeout)
        : null;
    let drain = null;
    let settled = false;
    const finish = (status, signal, extraStderr = "") => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (drain) clearTimeout(drain);
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve({
        status, signal, stdout, stderr: `${stderr}${extraStderr}`, timedOut, pid: child.pid,
        startedAt: new Date(startedAt).toISOString(), durationMs: Date.now() - startedAt, load1,
      });
    };
    child.on("error", (error) => finish(null, null, error.message));
    child.on("exit", (status, signal) => {
      exited = true;
      const ceiling = Date.now() + DRAIN_CEILING_MS;
      const finishAfterPoll = () => {
        if (settled) return;
        setImmediate(() => finish(status, signal));
      };
      rearmDrain = () => {
        if (settled) return;
        if (drain) clearTimeout(drain);
        const left = Math.min(DRAIN_MS, ceiling - Date.now());
        if (left <= 0) return finishAfterPoll();
        drain = setTimeout(finishAfterPoll, left);
      };
      rearmDrain();
    });
    child.on("close", (status, signal) => finish(status, signal));
  });
};
export const ensureDir = (path) => mkdirSync(path, { recursive: true });
export const write = (path, content) => {
  ensureDir(dirname(path));
  writeFileSync(path, content);
};
export const die = (message) => {
  console.log(message);
  process.exit(1);
};

export const parseArgv = (argv, accepted, { command = "" } = {}) => {
  const allowed = new Set(accepted);
  const flags = {};
  const positional = [];
  for (const arg of argv) {
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (!allowed.has(name)) {
      const known = [...allowed].sort().map((flag) => `--${flag}`).join(", ");
      throw new Error(
        `unknown flag --${name}${command ? ` for \`afk ${command}\`` : ""}. ` +
          (known ? `Accepted: ${known}.` : "It accepts no flags."),
      );
    }
    flags[name] = eq === -1 ? true : arg.slice(eq + 1);
  }
  return { flags, positional };
};

export const globToRegExp = (pattern) =>
  new RegExp(
    `^${pattern.replace(/\*\*|[*?]|[^*?]+/g, (token) => {
      if (token === "**") return ".*";
      if (token === "*") return "[^/]*";
      if (token === "?") return "[^/]";
      return token.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    })}$`,
  );
export const pathAllowed = (file, patterns) =>
  patterns.some((pattern) => globToRegExp(pattern).test(file));

export const declaredTicketPaths = (task) => {
  const declared = task?.ticketPaths ?? task?.allowedPaths ?? [];
  return !declared.length || declared.includes("**") ? null : declared;
};

export const outsideTicketPaths = (files, task) => {
  const declared = declaredTicketPaths(task);
  return declared && files.filter((file) => !pathAllowed(file, declared));
};

export const ownScope = (pattern) => {
  const segments = String(pattern).replace(/\/+$/, "").split("/");
  const globbed = segments.findIndex((segment) => /[*?[]/.test(segment));
  return (globbed === -1 ? segments : segments.slice(0, globbed)).join("/");
};

export const ownsOverlap = (left, right) => {
  const a = ownScope(left);
  const b = ownScope(right);
  if (a === "" || b === "") return true;
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
};

export const nulRecords = (output) => output.split("\0").filter(Boolean);

export const statusEntries = (porcelainZ) => {
  const records = nulRecords(porcelainZ);
  const entries = [];
  for (let index = 0; index < records.length; index += 1) {
    const code = records[index].slice(0, 2);
    entries.push({ code, path: records[index].slice(3) });
    const originalPathFollows = /[RC]/.test(code);
    if (originalPathFollows) index += 1;
  }
  return entries;
};

export const parseStatusPaths = (porcelainZ, { includeUntracked = true } = {}) =>
  statusEntries(porcelainZ)
    .filter(({ code }) => includeUntracked || code !== "??")
    .map(({ path }) => path);

export const dirtyTreeLines = (dirty, prefix, note = "") => {
  const setup = dirty.filter((path) => path.startsWith(".afk-setup/"));
  return [
    `${prefix}: the working tree must be clean before the run starts.${note ? ` ${note}` : ""}`,
    ...dirty.map((path) => `  ${path}`),
    setup.length
      ? `${prefix}: commit the ${setup.join(", ")} change first — editing it right before a run is the expected workflow, not unrelated work. Lane worktrees are cut from the committed branch, so an uncommitted .afk-setup/ change never reaches the lanes at all.`
      : `${prefix}: commit or stash the work above, then run again.`,
  ];
};

export const ready = (task, tasks) =>
  task.status === "pending" &&
  task.dependsOn.every(
    (id) => tasks.find((x) => x.id === id)?.status === "passed",
  );

export const lifecycleOf = (task, state) =>
  state?.tasks?.[task?.id ?? task]?.lifecycle ?? "pending";

const routingCells = (id, state) => {
  const routing = state.builderRouting;
  const assignments = routing?.assignments ?? {};
  if (!routing?.skipped && !Object.values(assignments).some((entry) => entry?.tier)) return null;
  const assignment = assignments[id];
  const last = state.tasks?.[id]?.builderRuns?.at(-1);
  const skipped = assignment?.routerSkipped ?? (!assignment ? routing.skipped?.reason : null);
  return [
    assignment?.tier ?? (routing.skipped ? "critical" : "-"),
    last ? `${last.backend ?? "?"}/${last.model ?? "unknown"}` : "-",
    assignment?.jev
      ? describeAnswers(assignment.jev.answers, assignment.jev.deciding)
      : skipped ? `router skipped: ${skipped}` : "-",
  ];
};

export const renderProgress = (dag, state = {}) => {
  const routed = (dag.tasks ?? []).some((t) => routingCells(t.id, state));
  return [
    `# Progress${dag.epic ? ` — ${dag.epic.title ?? dag.epic.id ?? dag.epic}` : ""}`,
    "",
    routed ? "| ID | Task | Status | Dependencies | Tier | Model | Jev answers |" : "| ID | Task | Status | Dependencies |",
    routed ? "| --- | --- | --- | --- | --- | --- | --- |" : "| --- | --- | --- | --- |",
    ...(dag.tasks ?? []).map(
      (t) =>
        `| ${t.id} | ${t.title}${t.humanGated ? " 🔒" : ""} | ${lifecycleOf(t, state)} | ${t.dependsOn.join(", ") || "-"} |`
        + (routed ? ` ${routingCells(t.id, state).join(" | ")} |` : ""),
    ),
    "",
    (dag.tasks ?? []).some((t) => t.humanGated)
      ? "🔒 = human-gated: skipped by `afk auto`; unrelated runnable tasks continue."
      : "",
  ].join("\n");
};

const PROGRESS_OPEN = (id) => `<!-- afk:progress:${id} -->`;
const PROGRESS_CLOSE = (id) => `<!-- /afk:progress:${id} -->`;

export const mergeProgress = (existing, dag, state = {}) => {
  const id = dag?.epic?.id ?? dag?.epic ?? null;
  const rendered = renderProgress(dag, state);
  if (id === null || id === undefined || id === "") return rendered;
  const open = PROGRESS_OPEN(id);
  const close = PROGRESS_CLOSE(id);
  const section = `${open}\n\n${rendered.replace(/^# /, "## ")}\n${close}`;
  const before = String(existing ?? "");
  const start = before.indexOf(open);
  const end = start === -1 ? -1 : before.indexOf(close, start);
  if (start === -1 || end === -1) {
    const head = before.trimEnd();
    return head ? `${head}\n\n${section}\n` : `${section}\n`;
  }
  return `${before.slice(0, start)}${section}${before.slice(end + close.length)}`;
};

export const PROGRESS_FILE = "docs/progress.md";
export const PROGRESS_DIR = "docs/progress/";

const PROGRESS_ID = /^[A-Za-z0-9_-]+$/;

export const progressPath = (dag) => {
  const id = dag?.epic?.id ?? dag?.epic ?? "";
  return PROGRESS_ID.test(String(id)) ? `${PROGRESS_DIR}${id}.md` : PROGRESS_FILE;
};

export const writeProgress = (root, dag, state = {}) => {
  const relative = progressPath(dag);
  const absolute = resolve(root, relative);
  const before = existsSync(absolute) ? readFileSync(absolute, "utf8") : "";
  atomicWrite(absolute, mergeProgress(before, dag, state));
  return relative;
};

const DEFAULT_AGENT = {
  command: "claude",
  model: "claude-opus-5-6",
  reasoningEffort: "medium",
  bypassPermissions: true,
  timeoutMs: 900000,
  permissionMode: "acceptEdits",
  maxBuilderRetries: 1,
};
const CODEX_DEFAULT_AGENT = {
  command: "codex",
  model: "gpt-5.6-sol",
  reasoningEffort: "medium",
  timeoutMs: 900000,
  sandbox: "workspace-write",
  approvalPolicy: "never",
  maxBuilderRetries: 1,
};

export const BACKEND_ENV = "AFK_BACKEND";
export const CRITICAL_MODEL_ENV = "AFK_CRITICAL_MODEL";
export const DEFAULT_BACKEND = "claude";
export const BACKENDS = ["claude", "codex"];

const codexEnvOverride = (agent) => agent.criticalModel
  ? [`shell_environment_policy.set.${CRITICAL_MODEL_ENV}=${JSON.stringify(agent.criticalModel)}`]
  : [];

export const resolveBackend = (name = process.env[BACKEND_ENV]) => {
  const backend = name === undefined || name === null || name === "" ? DEFAULT_BACKEND : String(name);
  if (!BACKENDS.includes(backend))
    throw new Error(`Unknown agent backend "${backend}". Known backends: ${BACKENDS.join(", ")}.`);
  return backend;
};

const CODEX_MODEL_RE = /^gpt-[a-z0-9][a-z0-9.-]*$/i;
const CODEX_EFFORTS = ["minimal", "low", "medium", "high", "max"];

export const codexModel = (value, where) => {
  if (typeof value !== "string" || !CODEX_MODEL_RE.test(value))
    throw new Error(
      `${where} must be a Codex model name (gpt-…); got ${JSON.stringify(value)}. `
      + "A Claude model never reaches a Codex command.",
    );
  return value;
};

export const codexReasoningEffort = (value, where) => {
  if (typeof value !== "string" || !CODEX_EFFORTS.includes(value))
    throw new Error(
      `${where} must be one of ${CODEX_EFFORTS.join(", ")}; got ${JSON.stringify(value)}.`,
    );
  return value;
};

export const codexOverrides = (spec, where) => {
  if (spec === undefined || spec === null) return {};
  if (typeof spec !== "object" || Array.isArray(spec))
    throw new Error(`${where} must be a mapping of Codex settings; got ${JSON.stringify(spec)}.`);
  const out = {};
  if ("model" in spec) out.model = codexModel(spec.model, `${where}.model`);
  if ("reasoningEffort" in spec)
    out.reasoningEffort = codexReasoningEffort(spec.reasoningEffort, `${where}.reasoningEffort`);
  return out;
};

const BACKEND_NEUTRAL_AGENT_KEYS = ["timeoutMs", "runtime", "maxBuilderRetries"];

const SUPPORTED_COMMANDS = { claude: "claude", codex: "codex" };
export const agentConfig = (config, backend = resolveBackend()) => {
  const resolved = resolveBackend(backend);
  const { codex, ...block } = config.agent || {};
  const agent = resolved === "codex"
    ? {
        ...CODEX_DEFAULT_AGENT,
        ...Object.fromEntries(
          BACKEND_NEUTRAL_AGENT_KEYS.filter((key) => key in block).map((key) => [key, block[key]]),
        ),
        ...codexOverrides(codex, "agent.codex"),
        backend: resolved,
      }
    : { ...DEFAULT_AGENT, ...block, backend: resolved };
  if (agent.command !== SUPPORTED_COMMANDS[resolved])
    throw new Error(`This runner supports only agent.command "${SUPPORTED_COMMANDS[resolved]}".`);
  if (!Number.isInteger(agent.maxBuilderRetries) || agent.maxBuilderRetries < 0)
    throw new Error(
      `agent.maxBuilderRetries must be a non-negative integer; got ${JSON.stringify(agent.maxBuilderRetries)}.`,
    );
  return agent;
};

export const shellQuote = (value) =>
  `'${String(value).replaceAll("'", "'\\''")}'`;

export const agentProcessName = (taskId) => `agent-${taskId}`;
export const mergerProcessName = (taskId) => `agent-merge-${taskId}`;

const launchPrefix = (nodeBin, taskId, processName) => {
  const path = `export PATH="$PATH:${nodeBin}";`;
  if (taskId === undefined || taskId === null || taskId === "")
    return `${path} `;
  return `${path} export RUNNER_TASK_ID=${shellQuote(taskId)}; exec bash -c 'exec -a "$0" "$@"' ${shellQuote(processName || agentProcessName(taskId))} `;
};

export const headSha = (root) => {
  const result = run("git rev-parse HEAD", { cwd: root });
  return result.status === 0 ? result.stdout.trim() || null : null;
};

export const buildAgentCommand = (agent, paths) =>
  resolveBackend(agent.backend ?? DEFAULT_BACKEND) === "codex"
    ? codexAgentCommand(agent, paths)
    : claudeAgentCommand(agent, paths);

const agentRedirects = ({ promptPath, streamPath, stderrToPipe = false }) =>
  ` < ${shellQuote(promptPath)} > ${shellQuote(streamPath)}${stderrToPipe ? "" : " 2>&1"}`;

const codexAgentCommand = (agent, paths) => {
  const { nodeBin, taskId, processName, cwd, addDirs = [] } = paths;
  const model = codexModel(agent.model, "the Codex agent's model");
  const effort = shellQuote(
    `model_reasoning_effort=${codexReasoningEffort(agent.reasoningEffort, "the Codex agent's reasoningEffort")}`,
  );
  const sandbox = shellQuote(agent.sandbox || CODEX_DEFAULT_AGENT.sandbox);
  const approval = shellQuote(agent.approvalPolicy || CODEX_DEFAULT_AGENT.approvalPolicy);
  const dir = cwd ? shellQuote(cwd) : '"$PWD"';
  const env = codexEnvOverride(agent).map((override) => ` -c ${shellQuote(override)}`).join("");
  const extraDirs = [...new Set(addDirs.filter(Boolean))]
    .map((extra) => ` --add-dir ${shellQuote(extra)}`)
    .join('');
  return (
    `${launchPrefix(nodeBin, taskId, processName)}${shellQuote(agent.command)} --ask-for-approval ${approval} exec --json` +
    ` --model ${shellQuote(model)} -c ${effort}${env} --sandbox ${sandbox}${extraDirs} --skip-git-repo-check --cd ${dir}` +
    agentRedirects(paths)
  );
};

const DROP_HOST_SESSION_ENV =
  `unset $(env | awk -F= '/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK_|CLAUDE_PID=|CLAUDE_PLUGIN_|CLAUDE_EFFORT=|CLAUDE_PREVIEW_|MCP_CONNECTION_NONBLOCKING=|MCP_SERVER_CONNECTION_BATCH_SIZE=)/ && !/^CLAUDE_CODE_(OAUTH_TOKEN|USE_|API_KEY)/ {print $1}');`;

const claudeAgentCommand = (agent, paths) => {
  const { nodeBin, streamPath, taskId, processName } = paths;
  const access = agent.bypassPermissions
    ? " --dangerously-skip-permissions"
    : ` --permission-mode ${shellQuote(agent.permissionMode || "acceptEdits")}`;
  const effort = agent.reasoningEffort
    ? ` --effort ${shellQuote(agent.reasoningEffort)}`
    : "";
  const settings = agent.settings
    ? ` --settings ${shellQuote(agent.settings)}`
    : "";
  const resume = agent.resume ? ` --resume ${shellQuote(agent.resume)}` : "";
  const appendPath = resolve(streamPath.replace(/\.jsonl$/, "") + ".system-prompt.md");
  if (agent.appendSystemPrompt) atomicWrite(appendPath, agent.appendSystemPrompt);
  const append = agent.appendSystemPrompt
    ? ` --append-system-prompt-file ${shellQuote(appendPath)}`
    : "";
  const isolate = ` --strict-mcp-config --no-chrome${agent.disableSlashCommands ? " --disable-slash-commands" : ""}`;
  return (
    `${DROP_HOST_SESSION_ENV} ${launchPrefix(nodeBin, taskId, processName)}${shellQuote(agent.command)} -p --output-format stream-json --verbose` +
    `${access}${effort} --model ${shellQuote(agent.model)}${isolate}${settings}${append}${resume}` +
    agentRedirects(paths)
  );
};

export const buildHerdrAgentStartArgs = ({
  name,
  pane,
  agent,
  broker = [],
  launchDir,
  cwd = null,
}) => {
  const file = (base, content) => {
    const path = join(launchDir, base);
    atomicWrite(path, content);
    return path;
  };
  const backend = resolveBackend(agent.backend ?? DEFAULT_BACKEND);
  if (backend === "codex") {
    return [
      "agent", "start", name, "--kind", "codex",
      "--pane", pane, "--timeout", 60_000,
      "--", "--ask-for-approval", agent.approvalPolicy ?? "never",
      "--model", codexModel(agent.model, "the Herdr Codex agent's model"),
      "-c", `model_reasoning_effort=${codexReasoningEffort(agent.reasoningEffort, "the Herdr Codex agent's reasoningEffort")}`,
      "-c", "check_for_update_on_startup=false",
      ...codexEnvOverride(agent).flatMap((override) => ["-c", override]),
      "--sandbox", agent.sandbox ?? CODEX_DEFAULT_AGENT.sandbox,
      "--cd", cwd ?? ".",
    ];
  }
  const mcp = broker.indexOf("--mcp-config");
  return [
    "agent", "start", name, "--kind", "claude",
    "--pane", pane, "--timeout", 60_000,
    "--", "--dangerously-skip-permissions", "--model", agent.model,
    "--strict-mcp-config", "--no-chrome",
    ...(agent.reasoningEffort ? ["--effort", agent.reasoningEffort] : []),
    ...(agent.settings ? ["--settings", file("claude-settings.json", agent.settings)] : []),
    ...(agent.appendSystemPrompt
      ? ["--append-system-prompt-file", file("append-system-prompt.md", agent.appendSystemPrompt)]
      : []),
    ...broker.map((arg, i) => (mcp !== -1 && i === mcp + 1 ? file("mcp-config.json", arg) : arg)),
  ];
};

export const MAX_CHECKLIST_CONTINUATIONS = 2;

export const openChecklistItems = (text) =>
  String(text ?? "")
    .split("\n")
    .map((line) => /^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s+(.+?)\s*$/.exec(line)?.[1])
    .filter(Boolean);

export const readOpenChecklistItems = (path, terminalPhase = null) => {
  if (!path) return [];
  let open;
  try { open = openChecklistItems(readFileSync(path, "utf8")); } catch { return []; }
  const terminal = terminalPhase && new RegExp(`^${terminalPhase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  return terminal ? open.filter((item) => !terminal.test(item)) : open;
};

const LOGGED_ITEM_CHARS = 80;
const LOGGED_ITEMS_MAX = 5;

export const openChecklistLine = (items) => {
  const named = items.slice(0, LOGGED_ITEMS_MAX).map((item) => [...item].slice(0, LOGGED_ITEM_CHARS).join(""));
  const more = items.length - named.length;
  return `${items.length} open checklist item(s): ${named.join("; ")}${more ? `; +${more} more` : ""}`;
};

const NORMAL_CHECK_RUN_MS = 5 * 60_000;

export const continuationFloorMs = (timeoutMs) => Math.min(NORMAL_CHECK_RUN_MS, timeoutMs / 4);

export const checklistContinuation = (items) =>
  `Your checklist still has open items: ${items.join("; ")}. Continue with them. If one is blocked, say what is blocking it.`;

export const TIME_BUDGET_FILE = "time-budget";
export const TIME_BUDGET_HOOK = resolve(runnerRoot, "scripts", "time-budget-hook.sh");

export const withTimeBudget = (agent, runDir, now = Date.now()) => {
  if ((agent.backend ?? DEFAULT_BACKEND) !== "claude") return agent;
  const file = resolve(runDir, TIME_BUDGET_FILE);
  atomicWrite(file, `${Math.floor(now / 1000)} ${Math.round(agent.timeoutMs / 1000)}\n`);
  const settings = agent.settings ? JSON.parse(agent.settings) : {};
  const hooks = settings.hooks ?? {};
  return {
    ...agent,
    settings: JSON.stringify({
      ...settings,
      hooks: {
        ...hooks,
        PostToolUse: [
          ...(hooks.PostToolUse ?? []),
          { matcher: "", hooks: [{ type: "command", command: `sh ${shellQuote(TIME_BUDGET_HOOK)} ${shellQuote(file)}` }] },
        ],
      },
    }),
  };
};

export const discardAttempt = (headBefore, agentCommits = []) =>
  agentCommits.length ? `git reset --hard ${headBefore}` : "git checkout -- .";

export const RUNNER_PREFIXES = [".agent-locks/", ".afk/"];
export const BOOKKEEPING_PREFIXES = [".afk-runs/", "runs/", PROGRESS_DIR];
export const BOOKKEEPING_FILES = new Set([
  PROGRESS_FILE,
  ".afk-setup/config.yaml",
  "agent-auto.log",
]);
export const PROTECTED_PREFIXES = [".afk-setup/", PROGRESS_DIR];
export const MANIFEST_FILES = new Set([
  "package.json",
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
  "pnpm-lock.yaml",
  "yarn.lock",
]);
export const PROTECTED_FILES = new Set([
  PROGRESS_FILE,
  "agent-auto.log",
  ...MANIFEST_FILES,
]);
export const isProtectedPath = (file) =>
  isRunnerOwned(file) ||
  PROTECTED_FILES.has(file) ||
  PROTECTED_PREFIXES.some((prefix) => file.startsWith(prefix)) ||
  file.includes("/.afk-setup/") ||
  file.startsWith("planning/") ||
  file.startsWith(".claude/") ||
  basename(file) === "AGENTS.md" ||
  file === "PLANNER.md";

export const DEFAULT_PROTECTED_EDITS = { "package.json": ["scripts"] };

export const isBookkeeping = (f, config = {}) =>
  BOOKKEEPING_FILES.has(f) ||
  [...BOOKKEEPING_PREFIXES, ...(config.bookkeepingPrefixes || [])].some((p) =>
    f.startsWith(p),
  );
export const isRunnerOwned = (f) =>
  RUNNER_PREFIXES.some((p) => f.startsWith(p));

export const isStatusFlushPath = (f) =>
  f === PROGRESS_FILE ||
  f.startsWith(PROGRESS_DIR) ||
  f.startsWith(".afk-runs/") ||
  f.startsWith("runs/") ||
  f.startsWith(".afk/");

export const EVIDENCE_PREFIX = ".agents/evidence/";

export const isReviewInertChange = (path, deleted) =>
  isStatusFlushPath(path) || (deleted === true && path.startsWith(EVIDENCE_PREFIX));

export const isStatusFlushCommit = (changes, inert = isStatusFlushPath) =>
  changes.length > 0 && changes.every(({ path, deleted }) => inert(path, deleted));

const parseNameStatus = (line) => {
  const [status, path] = line.split("\t");
  return { path, deleted: status === "D" };
};

export const onlyStatusFlushSince = (root, recorded, head, inert = isStatusFlushPath, exec = run) => {
  if (!recorded || !head) return false;
  if (recorded === head) return true;
  if (exec(`git merge-base --is-ancestor ${shellQuote(recorded)} ${shellQuote(head)}`, { cwd: root }).status !== 0) {
    return false;
  }
  const listed = exec(`git -c core.quotePath=false log --no-renames --format=tformat:@commit --name-status ${shellQuote(`${recorded}..${head}`)}`, { cwd: root });
  if (listed.status !== 0) return false;
  const commits = listed.stdout.split(/^@commit$/m).slice(1)
    .map((chunk) => chunk.split("\n").filter(Boolean).map(parseNameStatus));
  return commits.length > 0 && commits.every((changes) => isStatusFlushCommit(changes, inert));
};

export const sameToolchain = (a, b) => Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b);

export const sameGreenBaseline = (record, { headSha: sha, commands, toolchain }, isCurrent = (a, b) => a === b) =>
  Boolean(record && sha && record.headSha && isCurrent(record.headSha, sha))
  && sameToolchain(record.toolchain, toolchain)
  && JSON.stringify(record.commands ?? null) === JSON.stringify(commands);

export const greenIntegrationRecord = ({ taskId, headSha: sha, checks, checkReruns = [], toolchain, at = new Date().toISOString() }) => {
  const rerun = new Set(checkReruns.map((entry) => entry.command));
  const green = checks.filter((check) => !check.skipped && check.code === 0 && !rerun.has(check.command));
  return {
    taskId: String(taskId), headSha: sha, toolchain, at,
    commands: green.map((check) => check.command),
    slowestMs: green.every((check) => Number.isFinite(check.durationMs)) ? Math.max(0, ...green.map((check) => check.durationMs)) : null,
  };
};

export const coveredByGreenIntegration = (record, { headSha: sha, commands, toolchain, timeoutMs }, isCurrent = (a, b) => a === b) =>
  Boolean(record && sha && record.headSha && isCurrent(record.headSha, sha))
  && sameToolchain(record.toolchain, toolchain)
  && Number.isFinite(record.slowestMs) && record.slowestMs <= timeoutMs
  && commands.length > 0
  && commands.every((command) => (record.commands ?? []).includes(command));

export const judgementOf = (verifier) => verifier?.judgement ?? verifier?.recommendation ?? null;

export const recommendationWords = (verifier) => verifier?.recommendation === "unverified"
  ? `\`unverified\` (could not run: ${(verifier.skippedGates ?? []).join(", ") || "gates not named"}; judged \`${verifier.judgement ?? "unknown"}\` from what it could read)`
  : `\`${verifier?.recommendation ?? "nothing"}\``;

export const reviewIsCurrentAt = (root, verifier, head, exec = run) => Boolean(verifier && !verifier.skipped
  && onlyStatusFlushSince(root, verifier.head ?? null, head ?? null, isReviewInertChange, exec));

export const isRustPath = (file) =>
  file.startsWith("src-tauri/") || /(^|\/)Cargo\.(toml|lock)$/.test(file);

export const isRustCheck = (command) =>
  /\brust:(fmt|clippy|test)\b|\bcargo\b/.test(String(command));

export const shouldSkipRustChecks = (changedFiles) =>
  Array.isArray(changedFiles) &&
  changedFiles.length > 0 &&
  !changedFiles.some(isRustPath);

const rustScriptEntries = (scripts) =>
  Object.entries(scripts ?? {}).filter(([name]) => name.startsWith("rust:")).sort(([a], [b]) => a.localeCompare(b));

const rustScriptPaths = (scripts) => new Set(rustScriptEntries(scripts)
  .flatMap(([, text]) => String(text).split(/[\s;&|=()'"`]+/))
  .filter(Boolean)
  .map((token) => token.replace(/^\.\//, "")));

export const baselineRustRelevant = ({ changed, scriptsBefore, scriptsAfter }) => {
  const named = new Set([...rustScriptPaths(scriptsBefore), ...rustScriptPaths(scriptsAfter)]);
  if (changed.some((file) => isRustPath(file)
    || /(^|\/)\.cargo\//.test(file)
    || /(^|\/)rust-toolchain(\.toml)?$/.test(file)
    || named.has(file))) return true;
  if (!changed.includes("package.json")) return false;
  if (!scriptsBefore || !scriptsAfter) return true;
  return JSON.stringify(rustScriptEntries(scriptsBefore)) !== JSON.stringify(rustScriptEntries(scriptsAfter));
};

export const checkFailed = (check) => !check.skipped && check.code !== 0;

export const DEFAULT_CHECK_TIMEOUT_MS = 30 * 60_000;

export const checkTimeoutMs = (config = {}) => {
  const value = config?.checkTimeoutMs;
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_CHECK_TIMEOUT_MS;
};

export const CHECK_TIMEOUT_EXIT_CODE = 124;
export const DEFAULT_BASELINE_TIMEOUT_MS = 10 * 60_000;

export const checkResult = (command, result, timeoutMs) => ({
  command,
  code: result.timedOut ? CHECK_TIMEOUT_EXIT_CODE : result.status,
  ...(result.timedOut ? { timedOut: true, timeoutMs } : {}),
  output: `${result.stdout}${result.stderr}`,
  ...(result.startedAt ? { startedAt: result.startedAt, durationMs: result.durationMs, load1: result.load1 } : {}),
});

export const KEPT_CHECK_OUTPUT_CHARS = 4000;

const keepTail = (record, field) => (typeof record[field] === "string" && record[field].length > KEPT_CHECK_OUTPUT_CHARS
  ? { ...record, [field]: record[field].slice(-KEPT_CHECK_OUTPUT_CHARS), [`${field}Trimmed`]: true }
  : record);

export const compactVerification = (verification) => ({
  ...verification,
  checks: (verification.checks ?? []).map((check) => keepTail(check, "output")),
  ...(verification.checkReruns
    ? { checkReruns: verification.checkReruns.map((rerun) => keepTail(rerun, "firstOutput")) }
    : {}),
});

export const checkFailureReason = (check) =>
  check.timedOut
    ? `check timed out after ${Math.round(check.timeoutMs / 1000)}s: ${check.command}`
    : `check failed: ${check.command}`;

export const builderFailureReason = (verification) => {
  const checks = Array.isArray(verification?.checks) ? verification.checks : [];
  const failed = checks.find((check) => checkFailed(check));
  if (!failed) return null;
  const exit = !failed.timedOut && Number.isInteger(failed.code) ? ` (exit ${failed.code})` : "";
  return `${checkFailureReason(failed)}${exit}`;
};

const FAILED_TEST_LINES = [
  /^\s*not ok\b/,
  /^\s*(?:FAIL|FAILED)\s+\S/,
  /^\s*--- FAIL:/,
  /^\s*[✘✖×✗]\s+\S/,
  /^\s*● .+ › /,
  /^\s*test .+ \.\.\. FAILED$/,
  /^\s*Test [Cc]ase .+ failed\b/,
  /\bTest .+ (?:failed after|recorded an issue)\b/,
];
const ERROR_LINE = /: error:/;
const BASELINE_FAILURE_CAP = 20;
const BASELINE_TAIL_LINES = 25;

const isFailedTestLine = (line) => FAILED_TEST_LINES.some((pattern) => pattern.test(line));
const outputLines = (output) => (output ? stripVTControlCharacters(output).trimEnd().split("\n").map((line) => line.trimEnd()) : []);

export const failingTests = (output) =>
  [...new Set(outputLines(output).filter(isFailedTestLine))].slice(0, BASELINE_FAILURE_CAP);

export const baselineExcerpt = (output) => {
  const lines = outputLines(output);
  const errors = lines.filter((line) => !isFailedTestLine(line) && ERROR_LINE.test(line));
  return {
    failures: [...failingTests(output), ...errors].slice(0, BASELINE_FAILURE_CAP),
    tail: lines.slice(-BASELINE_TAIL_LINES),
  };
};

export { existsSync };

export const details = ({ summary, body, open = false }) => {
  const content = String(body ?? "").trim();
  if (!content) return "";
  return [`<details${open ? " open" : ""}>`, `<summary>${summary}</summary>`, "", content, "", "</details>"].join("\n");
};

const GRAPH_STYLE = {
  passed: { mark: "✅", class: "ok" },
  "no-op": { mark: "✅", class: "ok" },
  failed: { mark: "❌", class: "bad" },
  integration_failed: { mark: "❌", class: "bad" },
  blocked: { mark: "⛔", class: "bad" },
  awaiting_acceptance: { mark: "⏳", class: "wait" },
  pending: { mark: "·", class: "idle" },
};

const graphLabel = (text, limit = 44) => {
  const flat = String(text ?? "").replace(/[\r\n]+/g, " ").replace(/["`#]/g, "").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1).trimEnd()}…` : flat;
};

export const renderTaskGraphSection = (dag, state = {}) => {
  const graph = renderTaskGraph(dag, state);
  if (!graph) return "";
  const tasks = dag?.tasks ?? [];
  const clean = tasks.every((task) => ["passed", "no-op"].includes(lifecycleOf(task, state)));
  if (!clean) return graph;
  return details({
    summary: `Task graph — ${tasks.length} task${tasks.length === 1 ? "" : "s"}, all passed`,
    body: graph,
  });
};

export const renderTaskGraph = (dag, state = {}) => {
  const tasks = dag?.tasks ?? [];
  if (!tasks.length) return "";
  const id = (value) => `t${String(value).replace(/[^A-Za-z0-9_]/g, "_")}`;
  const known = new Set(tasks.map((task) => String(task.id)));
  const nodes = [];
  const edges = [];
  const classes = [];
  for (const task of tasks) {
    const lifecycle = lifecycleOf(task, state);
    const style = GRAPH_STYLE[lifecycle] ?? GRAPH_STYLE.pending;
    const gate = `${task.humanGated ? " 🔒" : ""}${task.gateAfter ? " 🧾" : ""}`;
    nodes.push(`  ${id(task.id)}["${style.mark} ${graphLabel(task.id, 12)}: ${graphLabel(task.title)}${gate}"]`);
    classes.push(`  class ${id(task.id)} ${style.class}`);
    for (const dep of task.dependsOn ?? [])
      if (known.has(String(dep))) edges.push(`  ${id(dep)} --> ${id(task.id)}`);
  }
  return [
    "```mermaid",
    "flowchart LR",
    ...nodes,
    ...edges,
    "  classDef ok fill:#dafbe1,stroke:#2da44e,color:#1a7f37",
    "  classDef bad fill:#ffebe9,stroke:#cf222e,color:#a40e26",
    "  classDef wait fill:#fff8c5,stroke:#bf8700,color:#7d4e00",
    "  classDef idle fill:#f6f8fa,stroke:#8c959f,color:#57606a",
    ...classes,
    "```",
  ].join("\n");
};

export const baselineCommands = (config) => config?.baselineChecks ?? config?.defaultChecks ?? [];

export const mainCheckout = (root) => {
  const result = run("git rev-parse --git-common-dir", { cwd: root });
  if (result.status !== 0) return root;
  const common = resolve(root, result.stdout.trim());
  return basename(common) === ".git" ? dirname(common) : root;
};
