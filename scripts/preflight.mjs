import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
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
import { baselineState, readBaselineRecord, recordBaseline } from "./baseline-record.mjs";
import { baselineCommands, configPath, currentRepo, headSha, isMainModule, loadConfig, loadConfigAt, notify, parseArgv, root as cwdRoot, run, shellQuote } from "./lib.mjs";
import { preflightBlockers, preflightWarnings } from "./scheduler.mjs";
import { checkoutSettingsProbe, grantsProbe, permissionsProbe, renderCheckoutSettings, renderGrants, renderPermissions } from "./cos/permissions.mjs";
import { openRun } from "./cos/store.mjs";
import { quietHostLoad, waitForQuietHost, withGateLock } from "./gate-lock.mjs";
import { infisicalBlocker } from "./infisical.mjs";
import { mainCheckout } from "./runtime-herdr.mjs";
import { missingSkillWarnings } from "./stack.mjs";
import { toolchainVersions } from "./toolchain.mjs";
import { baselineCwd, createRoleCwd, pruneBaselineCwds, removeRoleCwd } from "./worktree.mjs";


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
  const warnings = [...probeWarnings, ...preflightWarnings({ tasks, packageJson: readPackageJson(root) }), ...missingSkillWarnings({ config, projectRoot: mainCheckout(root) })];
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

const ORIGIN_PREFIX = "origin/";

const originBranch = (base) => (typeof base === "string" && base.startsWith(ORIGIN_PREFIX) ? base.slice(ORIGIN_PREFIX.length) : null);

const fetchOriginBase = ({ root, base }) => {
  const fetched = run(`git fetch -q origin ${shellQuote(originBranch(base))}`, { cwd: root });
  if (fetched.status !== 0) throw new Error(`could not fetch \`${base}\`: ${fetched.stderr.trim()}`);
  const tip = run(`git rev-parse ${shellQuote(base)}`, { cwd: root }).stdout.trim();
  const config = loadConfigAt(root, tip);
  if (!config) throw new Error(`\`${base}\` @ ${tip.slice(0, 12)} has no .afk-setup/config.yaml.`);
  return { tip, config };
};

const recordedSince = ({ root, sha, commands, toolchain, since, exec }) => {
  try {
    const record = readBaselineRecord({ root, sha, commands, toolchain, exec });
    return record && Date.parse(record.at) >= since ? record : null;
  } catch {
    return null;
  }
};

export const runBaselinePreflight = async ({
  root,
  config: launchConfig,
  base = "main",
  env = process.env,
  say = () => {},
  runChecks = runBaselineChecks,
  lock = withGateLock,
  quietHost = waitForQuietHost,
  infisicalProbe = null,
  makeCwd = createRoleCwd,
  removeCwd = removeRoleCwd,
  exec = run,
  notifyRed = notify,
}) => {
  const requestedAt = Math.floor(Date.now() / 1000) * 1000;
  const remoteBranch = originBranch(base);
  const prepare = () => {
    const report = { ok: true, base, sha: null, commands: [], results: [], blocker: null };
    try {
      const { tip, config } = remoteBranch ? fetchOriginBase({ root, base }) : { tip: null, config: launchConfig };
      const commands = baselineCommands(config);
      Object.assign(report, { commands, sha: tip?.slice(0, 12) ?? null });
      if (!commands.length) return { report };
      const infisical = infisicalBlocker({ config, env, cwd: root, ...(infisicalProbe ? { probe: infisicalProbe } : {}) });
      if (infisical) return { report: { ...report, ok: false, blocker: `${infisical} The baseline was not run.` } };
      return { report, config, tip, runnable: true };
    } catch (error) {
      return { report: { ...report, ok: false, blocker: error.message } };
    }
  };
  const queued = prepare();
  if (!queued.runnable) return queued.report;
  const cwd = baselineCwd(root);
  return lock({ root, config: queued.config, kind: "preflight baseline", say }, async () => {
    const { report, config, tip, runnable } = remoteBranch ? prepare() : queued;
    if (!runnable) return report;
    const { commands } = report;
    const toolchain = toolchainVersions({ cwd: root });
    if (remoteBranch) {
      const record = recordedSince({ root, sha: tip, commands, toolchain, since: requestedAt, exec });
      if (record) return { ...report, ok: record.state === "success", recorded: record };
    }
    await quietHost({ threshold: quietHostLoad(config, env), kind: "preflight baseline", say });
    pruneBaselineCwds(root);
    let makeError = null;
    try {
      const made = makeCwd({ root, cwd, ref: tip ?? base, setup: config?.worktreeSetup ?? null, onError: (message) => { makeError = message; } });
      if (!made) {
        const why = makeError ? `\n${tailOf(makeError).map((line) => `    ${line}`).join("\n")}` : "";
        return { ...report, ok: false, blocker: `could not create a worktree of \`${base}\` to run the baseline in.${why}` };
      }
      const sha = headSha(cwd);
      report.sha = sha?.slice(0, 12) ?? null;
      const timeoutMs = config?.baselineTimeoutMs ?? DEFAULT_BASELINE_TIMEOUT_MS;
      say(`PREFLIGHT: baseline at ${report.sha}: ${commands.length} check(s), each stopped after ${timeoutMs / 1000}s (baselineTimeoutMs).`);
      for (const command of commands) {
        const outcome = await runChecks({
          commands: [command],
          cwd,
          timeoutMs,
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
      recordBaseline({ root, sha, commands, toolchain, results: report.results, exec, say: (line) => say(`PREFLIGHT: ${line}`) });
      if (remoteBranch && baselineState(report) === "failure") {
        const failed = report.results.filter((entry) => !entry.ok).map((entry) => entry.command);
        notifyRed({ title: "AFK runner", subtitle: `${basename(mainCheckout(root))}: ${remoteBranch} is red`, message: `${report.sha}: ${failed.join(", ")}`, level: "error" });
      }
      return report;
    } finally {
      removeCwd({ root, cwd });
      pruneBaselineCwds(root);
    }
  });
};

export const renderBaselinePreflight = ({ ok, base, sha, commands, results, blocker, recorded }) => {
  if (blocker) return `PREFLIGHT: baseline: ${blocker}`;
  if (!commands.length) return "PREFLIGHT: baseline: no baselineChecks (or defaultChecks) configured; nothing to run.";
  const at = `\`${base}\`${sha ? ` @ ${sha}` : ""}`;
  if (recorded) return `PREFLIGHT: baseline ${ok ? "ok" : "red"} — another check of ${at} finished at ${recorded.at} while this one waited.`;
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
  const base = typeof flags.base === "string" && flags.base ? flags.base : "main";
  let config = null;
  if (originBranch(base)) {
    try {
      ({ config } = fetchOriginBase({ root: cwdRoot, base }));
    } catch (error) {
      console.log(`PREFLIGHT: baseline: ${error.message}`);
      process.exit(1);
    }
  } else if (!existsSync(configPath(cwdRoot))) {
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
  config ??= loadConfig(cwdRoot);
  const report = runPreflight({ root: cwdRoot, config, runtime: flags.runtime ?? null, tasks });
  console.log(renderPreflight(report));
  let baseline = null;
  if (flags.baseline) {
    console.log(`PREFLIGHT: baseline: running ${baselineCommands(config).length} baselineChecks command(s) on \`${base}\` in a throwaway worktree.`);
    baseline = await runBaselinePreflight({ root: cwdRoot, config, base, say: (line) => console.log(line) });
    console.log(renderBaselinePreflight(baseline));
  }
  process.exitCode = report.ok && cosOk && (baseline?.ok ?? true) ? 0 : 1;
}
