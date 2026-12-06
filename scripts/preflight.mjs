import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_BASELINE_TIMEOUT_MS,
  runBaselineChecks,
  diskVerdict,
  freeDiskBytes,
  hostProbes,
  preflightLine,
  readPackageJson,
  runAuthProbe,
  withRuntime,
} from "./auto.mjs";
import { baselineCommands, configPath, currentRepo, isMainModule, loadConfig, parseArgv, root as cwdRoot, run } from "./lib.mjs";
import { preflightBlockers, preflightWarnings } from "./scheduler.mjs";
import { checkoutSettingsProbe, grantsProbe, permissionsProbe, renderCheckoutSettings, renderGrants, renderPermissions } from "./cos/permissions.mjs";
import { openRun } from "./cos/store.mjs";
import { quietHostLoad, waitForQuietHost, withGateLock } from "./gate-lock.mjs";
import { infisicalBlocker } from "./infisical.mjs";
import { createRoleCwd, removeRoleCwd } from "./worktree.mjs";


export const runPreflight = ({
  root,
  config,
  runtime = null,
  env = process.env,
  checkAuth = () => runAuthProbe({ root, afkDir: resolve(root, ".afk"), config }),
  herdrStatus = null,
  portHolders = undefined,
  freeDisk = freeDiskBytes,
  tasks = [],
  probes = {},
}) => {
  const probeWarnings = [];
  const blockers = preflightBlockers({
    config: withRuntime(config, runtime),
    env,
    root,
    checkAuth,
    tasks,
    ...hostProbes({ root, herdrStatus, ...(portHolders ? { portHolders } : {}) }),
    ...probes,
    warnings: probeWarnings,
  }).map((blocker) => preflightLine(blocker));
  const warnings = [...probeWarnings, ...preflightWarnings({ tasks, packageJson: readPackageJson(root) })];
  const disk = diskVerdict({ root, config, freeDisk });
  if (disk.level === "refuse") blockers.push(disk.line);
  else if (disk.line) warnings.push(disk.line);
  return { ok: blockers.length === 0, blockers, warnings };
};

export const renderPreflight = ({ ok, blockers, warnings }) => [
  ...blockers.map((line) => `PREFLIGHT: ${line}`),
  ...warnings.map((line) => `PREFLIGHT: warning: ${line}`),
  ok ? "PREFLIGHT: ok — every probe passed." : `PREFLIGHT: ${blockers.length} blocker(s); a run would spawn nothing. Fix the above, then rerun.`,
].join("\n");

const TAIL_LINES = 20;
const tailOf = (output) => String(output ?? "").split("\n").map((line) => line.trimEnd()).filter(Boolean).slice(-TAIL_LINES);

export const runBaselinePreflight = async ({
  root,
  config,
  base = "main",
  env = process.env,
  say = () => {},
  runChecks = runBaselineChecks,
  lock = withGateLock,
  quietHost = waitForQuietHost,
  infisicalProbe = null,
  makeCwd = createRoleCwd,
  removeCwd = removeRoleCwd,
}) => {
  const commands = baselineCommands(config);
  const report = { ok: true, base, sha: null, commands, results: [], blocker: null };
  if (!commands.length) return report;
  const infisical = infisicalBlocker({ config, env, cwd: root, ...(infisicalProbe ? { probe: infisicalProbe } : {}) });
  if (infisical) return { ...report, ok: false, blocker: `${infisical} The baseline was not run.` };
  const key = `preflight-baseline-${process.pid}`;
  return lock({ root, config, kind: "preflight baseline", say }, async () => {
    await quietHost({ threshold: quietHostLoad(config, env), kind: "preflight baseline", say });
    let makeError = null;
    try {
      const cwd = makeCwd({ root, key, ref: base, setup: config?.worktreeSetup ?? null, onError: (message) => { makeError = message; } });
      if (!cwd) {
        const why = makeError ? `\n${tailOf(makeError).map((line) => `    ${line}`).join("\n")}` : "";
        return { ...report, ok: false, blocker: `could not create a worktree of \`${base}\` to run the baseline in.${why}` };
      }
      const sha = run("git rev-parse --short=12 HEAD", { cwd });
      report.sha = sha.status === 0 ? sha.stdout.trim() : null;
      for (const command of commands) {
        const outcome = await runChecks({
          commands: [command],
          cwd,
          timeoutMs: config?.baselineTimeoutMs ?? DEFAULT_BASELINE_TIMEOUT_MS,
          say,
          label: "preflight baseline",
        });
        const result = outcome.result ?? {};
        report.results.push({
          command,
          ok: outcome.ok,
          code: outcome.ok ? 0 : (result.status ?? null),
          timedOut: Boolean(result.timedOut),
          tail: outcome.ok ? [] : tailOf(`${result.stdout ?? ""}\n${result.stderr ?? ""}`),
        });
      }
      report.ok = report.results.every((entry) => entry.ok);
      return report;
    } finally {
      removeCwd({ root, key });
    }
  });
};

export const renderBaselinePreflight = ({ ok, base, sha, commands, results, blocker }) => {
  if (blocker) return `PREFLIGHT: baseline: ${blocker}`;
  if (!commands.length) return "PREFLIGHT: baseline: no baselineChecks (or defaultChecks) configured; nothing to run.";
  const at = `\`${base}\`${sha ? ` @ ${sha}` : ""}`;
  const lines = results.flatMap((entry) => (entry.ok
    ? [`PREFLIGHT: baseline pass: \`${entry.command}\``]
    : [
      `PREFLIGHT: baseline FAIL (${entry.timedOut ? "timed out" : `exit ${entry.code}`}): \`${entry.command}\``,
      ...entry.tail.map((line) => `    ${line}`),
    ]));
  const failed = results.filter((entry) => !entry.ok).length;
  lines.push(ok
    ? `PREFLIGHT: baseline ok — all ${results.length} baselineChecks command(s) passed on a clean worktree of ${at}.`
    : `PREFLIGHT: baseline red — ${failed} of ${results.length} baselineChecks command(s) failed on a clean worktree of ${at} (gitignored files not listed in worktreeSetup.copy are absent).`);
  return lines.join("\n");
};

if (isMainModule(import.meta.url)) {
  let flags;
  try {
    flags = parseArgv(process.argv.slice(2), ["runtime", "epic", "repo", "cos", "baseline", "base"], { command: "preflight" }).flags;
  } catch (error) {
    console.log(`PREFLIGHT: ${error.message}`);
    process.exit(1);
  }
  if (flags.base && !flags.baseline) {
    console.log("PREFLIGHT: --base= picks the branch `--baseline` runs on; add --baseline.");
    process.exit(1);
  }
  const permissions = flags.cos ? permissionsProbe() : null;
  if (permissions) console.log(renderPermissions(permissions));
  const checkout = flags.cos ? checkoutSettingsProbe({ root: cwdRoot }) : null;
  if (checkout) console.log(renderCheckoutSettings(checkout));
  const epicNumber = /\d+$/.exec(String(flags.epic ?? ""))?.[0];
  const grants = flags.cos && epicNumber
    ? grantsProbe({
      grants: (openRun()?.events ?? []).filter((event) => event.kind === "grant").map((event) => String(event.text ?? "")),
      epic: epicNumber,
      root: cwdRoot,
    })
    : null;
  if (grants) console.log(renderGrants(grants));
  if (flags.cos && flags.epic && !epicNumber) console.log("PREFLIGHT: grant check skipped — --epic has no issue number.");
  const cosOk = (permissions?.ok ?? true) && (checkout?.ok ?? true) && (grants?.ok ?? true);
  if (permissions && !existsSync(configPath(cwdRoot))) process.exit(cosOk ? 0 : 1);
  if (!existsSync(configPath(cwdRoot))) {
    console.log(`PREFLIGHT: no .afk-setup/config.yaml at ${configPath(cwdRoot)} — nothing to probe against.`);
    process.exit(1);
  }
  let tasks = [];
  if (flags.epic) {
    const { fetchEpic } = await import("./epic.mjs");
    try {
      const repo = flags.repo ?? currentRepo(cwdRoot);
      const epic = fetchEpic({ repo, number: flags.epic });
      tasks = epic.children.map((child) => ({ id: String(child.number), body: child.body ?? "" }));
    } catch (error) {
      console.log(`PREFLIGHT: ${error.message}`);
      process.exit(1);
    }
  }
  const report = runPreflight({ root: cwdRoot, config: loadConfig(cwdRoot), runtime: flags.runtime ?? null, tasks });
  console.log(renderPreflight(report));
  let baseline = null;
  if (flags.baseline) {
    const config = loadConfig(cwdRoot);
    const base = typeof flags.base === "string" && flags.base ? flags.base : "main";
    console.log(`PREFLIGHT: baseline: running ${baselineCommands(config).length} baselineChecks command(s) on \`${base}\` in a throwaway worktree.`);
    baseline = await runBaselinePreflight({ root: cwdRoot, config, base, say: (line) => console.log(line) });
    console.log(renderBaselinePreflight(baseline));
  }
  process.exitCode = report.ok && cosOk && (baseline?.ok ?? true) ? 0 : 1;
}
