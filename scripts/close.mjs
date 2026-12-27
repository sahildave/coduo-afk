import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { atomicWrite, configPath, currentRepo, ensureDir, headSha, isMainModule, loadConfig, normalizeId, recommendationWords } from "./lib.mjs";
import { redoCloseRefusal, runAuto as runAutoDefault } from "./auto.mjs";

export const fixPassRan = (close) =>
  [close?.fixer, ...(close?.redos ?? []).map((redo) => redo?.fixer)]
    .find((fixer) => fixer && fixer.status !== "nothing_to_do" && Number(fixer.items) > 0) ?? null;

const usage = "Usage: afk close --redo <issue> [--repo=<owner/name>] [--base=<branch>]";

const loadEpicDefault = async ({ repo, number, config }) => {
  const { fetchEpic, epicToDag } = await import("./epic.mjs");
  const { parseEpicBlock } = await import("./epic-spec.mjs");
  const fetched = fetchEpic({ repo, number });
  const dag = epicToDag(parseEpicBlock(fetched.body ?? ""), fetched.children ?? [], config, fetched);
  return { dag, epicBody: fetched.body ?? null, title: fetched.title ?? dag.epic?.title ?? null };
};

export const gateDefault = async ({ root, config, number, state = null, saveState = () => {}, epicBase = null }) => {
  try {
    const { runCloseoutGate } = await import("./fixer.mjs");
    const { runBaselineChecks, DEFAULT_BASELINE_TIMEOUT_MS, epicChangedFiles } = await import("./auto.mjs");
    return await runCloseoutGate({
      root,
      config,
      epicId: number,
      headBefore: headSha(root),
      force: true,
      state,
      saveState,
      changedFiles: () => epicChangedFiles(root, epicBase ?? "main"),
      runChecks: ({ commands, cwd, skip }) => runBaselineChecks({
        commands,
        cwd,
        skip,
        timeoutMs: config.baselineTimeoutMs ?? DEFAULT_BASELINE_TIMEOUT_MS,
        label: "closeout review gate check",
      }),
    });
  } catch (error) {
    return { status: "unavailable", problem: error.message, head: null, fixSha: null };
  }
};

const reviewOnly = async ({ root, state, config, dag, epicBody, epicBase, number, verify, gate: runGate }) => {
  const { verifierDecision, verifierReportPath } = await import("./verifier.mjs");
  const close = state.epicClose;
  const stamp = new Date().toISOString();
  const keptDir = resolve(root, ".afk", "epic-close", number, "redo", stamp.replace(/[:.]/g, "-"));
  const reports = [];
  if (existsSync(verifierReportPath(root, number))) {
    ensureDir(keptDir);
    atomicWrite(resolve(keptDir, "verifier-report.json"), readFileSync(verifierReportPath(root, number), "utf8"));
    reports.push(resolve(keptDir, "verifier-report.json"));
  }
  close.redos ??= [];
  close.redos.push({ verifier: close.verifier ?? null, fixer: close.fixer ?? null, fixGate: close.fixGate ?? null, reports, supersededAt: stamp, reviewOnly: true });
  const statePath = resolve(root, ".afk", "state.json");
  atomicWrite(statePath, `${JSON.stringify(state, null, 2)}\n`);
  const gate = await runGate({ root, config, number, state, epicBase, saveState: () => atomicWrite(statePath, `${JSON.stringify(state, null, 2)}\n`) });
  close.fixGate = gate;
  atomicWrite(statePath, `${JSON.stringify(state, null, 2)}\n`);
  const report = await verify({ root, config, dag, epicBody, branch: dag.branch ?? null, baseBranch: epicBase, outstanding: [], gate, reuse: true, taskRecords: state?.tasks ?? {} });
  const decision = report ? verifierDecision(report) : null;
  close.verifier = report && report.status !== "failed"
    ? {
        recommendation: decision.recommendation,
        judgement: decision.judgement,
        skippedGates: decision.skippedGates,
        blocking: decision.blocking,
        notes: decision.notes,
        ranAt: report.ranAt ?? null,
        head: report.head ?? null,
        reportPath: report.artifacts?.report ?? null,
        outstanding: [],
        afterFixPass: true,
      }
    : { recommendation: null, skipped: `the re-review did not complete (${report?.problems?.[0] ?? report?.status ?? "no report"})`, outstanding: [] };
  atomicWrite(statePath, `${JSON.stringify(state, null, 2)}\n`);
  if (!close.verifier.head) {
    console.log(`CLOSE: ${close.verifier.skipped}; the earlier review is kept in state.epicClose.redos.`);
    return 1;
  }
  const mustFix = (report.mustFix ?? []).length;
  console.log(`CLOSE: re-reviewed ${String(close.verifier.head).slice(0, 12)}: ${mustFix} must-fix, recommends ${recommendationWords(close.verifier)}. No fix pass ran.`);
  if (mustFix) console.log(`CLOSE: \`afk fate ${number}\` lists them; give each one still open a fate, or fix it and redo the review.`);
  return 0;
};

export const cli = async (args = process.argv.slice(2), root = process.cwd(), {
  loadEpic = loadEpicDefault,
  verify = null,
  gate = gateDefault,
  runAuto = runAutoDefault,
} = {}) => {
  const flag = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
  const number = normalizeId(String(args.find((arg) => !arg.startsWith("--")) ?? "").replace(/^#/, ""));
  if (!args.includes("--redo") || !/^\d+$/.test(number ?? "")) {
    console.log(usage);
    return 1;
  }
  if (!existsSync(configPath(root))) {
    console.log(`CLOSE: no .afk-setup/config.yaml at ${configPath(root)}.`);
    return 1;
  }
  let state = null;
  try { state = JSON.parse(readFileSync(resolve(root, ".afk", "state.json"), "utf8")); } catch {}
  const stateEpic = normalizeId(state?.epic?.id ?? state?.dag?.epic?.id ?? null);
  if (stateEpic && stateEpic !== number) {
    console.log(`CLOSE: this checkout's run state belongs to epic ${stateEpic}, not ${number}.`);
    return 1;
  }
  const why = redoCloseRefusal({ root, state });
  if (why) {
    console.log(`CLOSE: cannot redo the closeout: ${why}`);
    return 1;
  }
  const pass = fixPassRan(state?.epicClose);
  if (pass) {
    console.log(`CLOSE: epic ${number} already had its closeout fix pass (${pass.ranAt ?? "time unknown"}, ${pass.items} item(s), ${pass.open ?? "?"} left open); re-reviewing the head with no second fix pass.`);
    console.log(`CLOSE: record a fate for each finding still open: \`afk fate ${number}\` lists them, then \`afk fate ${number} <finding> --accepted|--fixed|--dropped --reason="<why, with the link to your comment>" --by=owner\`.`);
  }
  const config = loadConfig(root);
  const repo = flag("repo") ?? currentRepo(root) ?? "";
  if (!repo) {
    console.log("CLOSE: cannot tell which repository this is. Pass --repo=<owner/name>.");
    return 1;
  }
  const { dag, epicBody, title } = await loadEpic({ repo, number, config });
  const epicBase = flag("base") || state?.epicBase || "main";
  if (pass) {
    const review = verify ?? (await import("./verifier.mjs")).runVerifier;
    return reviewOnly({ root, state, config, dag, epicBody, epicBase, number, verify: review, gate });
  }
  return runAuto({
    config,
    dag,
    root,
    baseBranch: dag.branch,
    epic: { id: number, title },
    epicBase,
    redoClose: true,
  });
};

if (isMainModule(import.meta.url)) {
  cli()
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      console.log(`CLOSE: ${error.message}`);
      process.exitCode = 1;
    });
}
