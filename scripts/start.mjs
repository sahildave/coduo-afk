import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dashboardUrl } from "./dashboard-process.mjs";
import { ensureDir, isMainModule, resolveBackend } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const epicScript = resolve(here, "epic.mjs");

export const USAGE =
  "START: usage — afk start <issue> [flags forwarded to `afk epic`]";

export const SESSION_CLI = { claude: "claude", codex: "codex" };

export const sessionCli = (backend = resolveBackend()) => SESSION_CLI[resolveBackend(backend)];

export const parseStartArgs = (argv) => {
  const isFlagValue = (index) =>
    index > 0 && argv[index - 1].startsWith("--") && !argv[index - 1].includes("=");
  const at = argv.findIndex(
    (arg, index) => !arg.startsWith("--") && !isFlagValue(index) && /^#?\d+$/.test(arg),
  );
  if (at === -1)
    return {
      error: `${USAGE}\n  Give the epic's GitHub issue number, e.g. \`afk start 255\`.`,
    };
  return {
    issue: argv[at].replace(/^#/, ""),
    forward: argv.filter((_, index) => index !== at),
  };
};

export const liveLockPid = (root) => {
  const lockPath = resolve(root, ".afk", "orchestrator.lock");
  if (!existsSync(lockPath)) return null;
  const pid = Number(readFileSync(lockPath, "utf8").trim());
  if (!Number.isFinite(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
};

export const readRunIdentity = (root, since = 0) => {
  try {
    const state = JSON.parse(
      readFileSync(resolve(root, ".afk", "state.json"), "utf8"),
    );
    const dashboard = state.dashboard ?? null;
    const fresh =
      dashboard?.port &&
      (!dashboard.startedAt || Date.parse(dashboard.startedAt) >= since);
    const skipped = state.dashboardSkipped ?? null;
    const skippedFresh = skipped?.at && Date.parse(skipped.at) >= since;
    return {
      branch: state.branch ?? null,
      epic: state.epic?.title ?? null,
      dashboard: fresh ? dashboard : null,
      dashboardSkipped: skippedFresh ? skipped : null,
    };
  } catch {
    return { branch: null, epic: null, dashboard: null, dashboardSkipped: null };
  }
};

export const spawnOrchestrator = ({
  root,
  issue,
  forward = [],
  logPath,
  script = epicScript,
}) => {
  ensureDir(dirname(logPath));
  const log = openSync(logPath, "a");
  const child = spawn(process.execPath, [script, "epic", issue, ...forward], {
    cwd: root,
    env: process.env,
    detached: true,
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  child.unref();
  return {
    pid: child.pid,
    alive: () => {
      if (child.exitCode !== null || child.signalCode !== null) return false;
      try {
        process.kill(child.pid, 0);
        return true;
      } catch {
        return false;
      }
    },
  };
};

const nap = (ms) => new Promise((done) => setTimeout(done, ms));

export const awaitRun = async ({
  root,
  alive,
  since,
  timeoutMs = 120_000,
  tick = 250,
  sleep = nap,
  now = () => Date.now(),
}) => {
  const deadline = now() + timeoutMs;
  for (;;) {
    const identity = readRunIdentity(root, since);
    if (identity.dashboard || identity.dashboardSkipped) return { status: "ready", ...identity };
    if (!alive()) return { status: "died", ...identity };
    if (now() >= deadline) return { status: "pending", ...identity };
    await sleep(tick);
  }
};

export const logTail = (logPath, lines = 15) => {
  try {
    return readFileSync(logPath, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
  } catch {
    return "";
  }
};

export const renderIdentity = ({ issue, root, pid, logPath, run, cli = sessionCli() }) => {
  const url = run.dashboard ? dashboardUrl(run.dashboard.port) : null;
  return [
    "",
    `START: epic #${issue}${run.epic ? ` — ${run.epic}` : ""}`,
    `  branch     ${run.branch ?? "not created yet — see the log"}`,
    `  checkout   ${root}`,
    `  dashboard  ${url ?? (run.dashboardSkipped ? "did not start — the run carries on without it; see the log" : "not up yet — see the log")}`,
    `  orchestrator  pid ${pid}, detached — it survives this session; log at ${logPath}`,
    run.status === "pending"
      ? "  STILL STARTING: the run has not reported a dashboard yet. It is not dead — watch the log."
      : null,
    "",
    "Check on it:",
    "  afk status",
    url ? `  open ${url}` : null,
    `  tail -f ${logPath}`,
    "",
    "When it ends, verify rather than infer — a green run is not a pushed branch:",
    run.branch ? `  gh pr list --head ${run.branch}` : "  gh pr list --head <branch>",
    run.branch
      ? `  git ls-remote --heads origin ${run.branch}`
      : "  git ls-remote --heads origin <branch>",
    "",
    `Opening a ${cli} session in this checkout. The run is ALREADY going — ask it`,
    `about the run (\`afk status\`); do not start epic #${issue} again.`,
    "",
  ]
    .filter((line) => line !== null)
    .join("\n");
};

export const startCommand = async ({
  root = process.cwd(),
  argv = [],
  out = console.log,
  onPath = (command) =>
    spawnSync("sh", ["-c", `command -v ${command}`], { stdio: "ignore" }).status === 0,
  spawnEpic = spawnOrchestrator,
  cli = sessionCli(),
  openSession = (cwd, command = cli) =>
    spawnSync(command, [], { cwd, stdio: "inherit", env: process.env }).status ?? 1,
  wait = awaitRun,
} = {}) => {
  const parsed = parseStartArgs(argv);
  if (parsed.error) {
    out(parsed.error);
    return 1;
  }
  if (!onPath(cli)) {
    out(
      `START: refusing — \`${cli}\` is not on PATH, so there would be no session to drive the run from.\n` +
        `  Install the ${cli === "codex" ? "Codex" : "Claude Code"} CLI and log in, then re-run. To start the run without a session: afk epic ` +
        parsed.issue,
    );
    return 1;
  }
  const held = liveLockPid(root);
  if (held !== null) {
    out(
      `START: refusing — an orchestrator (pid ${held}) is already running in ${root}.\n` +
        "  One run per checkout. Inspect it with `afk status`, or end it and run `afk finish`.\n" +
        "  A second concurrent epic needs its own checkout.",
    );
    return 1;
  }

  const logPath = resolve(root, ".afk", `start-${parsed.issue}.log`);
  const since = Date.now();
  const child = spawnEpic({ root, issue: parsed.issue, forward: parsed.forward, logPath });
  out(
    `START: orchestrator for epic #${parsed.issue} detached as pid ${child.pid}; waiting for it to report.`,
  );

  const run = await wait({ root, alive: child.alive, since });
  if (run.status === "died") {
    out(
      `START: refusing to open a session — the orchestrator for epic #${parsed.issue} exited before it reported a dashboard.\n` +
        `  It refused or failed; the reason is the last lines of ${logPath}:\n` +
        logTail(logPath).replace(/^/gm, "  | ") +
        "\n  Fix what it names and re-run `afk start " +
        parsed.issue +
        "`.",
    );
    return 1;
  }

  out(renderIdentity({ issue: parsed.issue, root, pid: child.pid, logPath, run, cli }));
  return openSession(root, cli);
};

if (isMainModule(import.meta.url)) {
  startCommand({ argv: process.argv.slice(2) }).then((code) => {
    process.exitCode = code;
  });
}
