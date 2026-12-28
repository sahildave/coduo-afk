import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, statfsSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { checkGroupSkip, gateRan, gateSkipNote, redOutweighsBaseline } from "./check-groups.mjs";
import { createLaneAdmission, registerLane } from "./lane-admission.mjs";
import { fileURLToPath } from "node:url";
import {
  agentConfig,
  atomicWrite,
  buildAgentCommand,
  checkResult,
  dirtyTreeLines,
  ensureDir,
  isBookkeeping,
  isMainModule,
  onlyStatusFlushSince,
  sameGreenBaseline,
  greenIntegrationRecord,
  sameToolchain,
  reviewIsCurrentAt,
  headSha,
  loadConfig,
  normalizeId,
  notify as notifyDesktop,
  parseStatusPaths,
  writeProgress,
  run,
  runAsync,
  shellQuote,
  currentRepo,
  details,
  renderTaskGraphSection,
  resolveBackend,
  compactVerification,
  builderFailureReason,
  baselineCommands,
  DEFAULT_BASELINE_TIMEOUT_MS,
  judgementOf,
  recommendationWords,
} from "./lib.mjs";
import {
  AWAITING_ACCEPTANCE,
  canStartIntegration,
  clearWorkerPid,
  dequeueIntegration,
  dependenciesPassed,
  deferralAnnouncements,
  deriveBlocked,
  ensureEpicClose,
  enqueueIntegration,
  epicCloseRecord,
  epicOutcome,
  gateAfterTasks,
  INFRA_FAILURE_MS,
  lifecycleOf,
  looksLikeInfra,
  laneVerified,
  neverReachedApi,
  nextWakeDelay,
  outstandingGates,
  planBuilderBatch,
  preflightBlockers,
  laneTasks,
  checkTasks,
  preflightWarnings,
  recordGateAcceptance,
  reconcileStaleState,
  reconcileWithDag,
  recordWorkerPid,
  resolveGateAfterTasks,
  runnableTasks,
  schedulerDone,
  shouldRetryBuilder,
  supervisorRecord,
  timedOutWithWork,
  TASK_SUCCESS,
} from "./scheduler.mjs";
import { unpassedSecretScan } from "./secret-scan.mjs";
import {
  branchExists,
  changedPaths,
  createTaskWorktree,
  currentBaseSha,
  hookFailureLines,
  listAfkWorktrees,
  moveBranchKeepingFiles,
  pruneRoleCwds,
  readLaneVerification,
  removeTaskWorktree,
  teardownWorktree,
  resetTaskWorktree,
  saveUnverifiedAttempt,
  pushSavedAttempt,
  branchState,
  taskBranch,
  taskWorktree,
  worktreeRoot,
  isEpicCheckout,
} from "./worktree.mjs";
import { evaluateMergeGuards, guardsNotPassed, guardsPassed, mergeDelegations, renderDelegations, renderGuard } from "./merge-guards.mjs";
import { builderRunDir, canResumeSession, laneResponded, priorAttemptsFor, runBuilder, STAGGER_MAX_WAIT_MS, staggerGate } from "./worker.mjs";
import { addedTasksOnly, describeShapeChange, graphShapeHash } from "./epic.mjs";
import {
  gateChecklist,
  readVerifierReport,
  renderVerifierMarkdown,
  runVerifier,
  verifierDecision,
  verifierReportCounts,
} from "./verifier.mjs";
import { noteLaneDefect, recordIntegrationDefect, recordLaneDefect, renderMidRunDefects } from "./defects.mjs";
import { renderScopeSection } from "./reach.mjs";
import { fixedByTitle, lessonCounts, partitionDeferred, partitionFixed, provisionalNotice, readCloseoutGate, readFixerReport, renderMinorsComment, renderUnlandedTasks, renderUnpassedLanes, reviewItemsForOwner, unpassedLanes, unpassedTaskIds } from "./fixer.mjs";
import { isBaselineInertPath } from "./sweep.mjs";
import { LANDED_STATUS } from "./take-over.mjs";
import { passFileName, startPass } from "./pass-reports.mjs";
import { recordBaseline, sharedGreenBaseline } from "./baseline-record.mjs";
import { baselineFailures, exitWords, renderRedBaseline } from "./baseline-report.mjs";
import { describeToolchainChange, toolchainVersions } from "./toolchain.mjs";
import { appendCloseRow, appendLaunchRow, recordGate, runStopRecorder, STOP_KINDS } from "./measure.mjs";
import { GATE_HEARTBEAT_MS, gateWaitPath, quietHostLoad, readGateHolder, recordGateWait, renderGateWaits, waitForQuietHost, withGateLock } from "./gate-lock.mjs";
import { postMergeEnv, restoreMain, runIntegration } from "./integrate.mjs";
import { SUPERVISOR_RETRY_TIMEOUT_MS, classifyGateFailure, earnsGateRerun, proposedArgs, recordGateRerun, renderUnrecordedVerdict } from "./supervisor.mjs";
import { infisicalBlocker, infisicalSessionMissing, usesInfisicalRun } from "./infisical.mjs";
import { modelSwitchLine } from "./model-check.mjs";
import { quotaExhaustedUntil } from "./agent-stats.mjs";
import { closeHerdrEpic, closeHerdrLane, mainCheckout } from "./runtime-herdr.mjs";
import { missingSkillWarnings } from "./stack.mjs";
import { builderRoute, checkCodexQuota, checkProviderQuotas, routingTiers, tierDispatch } from "./builder-routing.mjs";
import { JEV_TIMEOUT_MS, routeTasks } from "./tier-router.mjs";
import { roleAgent, roleFor } from "./roles.mjs";
import { LEDGER_RELATIVE, addEntry, readLedger, renderLedgerForPrompt } from "./ledger.mjs";
import { startDashboard } from "./dashboard-process.mjs";
import { forgetNoDashboard, recordNoDashboard, recordStartedRoot } from "./hub/runs.mjs";
import { editIssueComment, postIssueComment, readPrComments } from "./gh-rest.mjs";
import { stopProcessesUnder, teardownRecordedLanes } from "./teardown.mjs";
import { pidAlive as processAlive } from "./dashboard-data.mjs";

const MAX_INTEGRATION_RETRIES = 1;
const MAX_CONSECUTIVE_FAILURES = 2;
export { DEFAULT_BASELINE_TIMEOUT_MS };
export const BASELINE_HEARTBEAT_MS = GATE_HEARTBEAT_MS;

export const DEFAULT_DISK_PER_LANE_BYTES = 2 * 1024 ** 3;
export const DEFAULT_DISK_FLOOR_BYTES = 1024 ** 3;

const gib = (bytes) => `${(bytes / 1024 ** 3).toFixed(1)} GiB`;

export const diskPreflight = ({ freeBytes, maxParallel, perLaneBytes, floorBytes, path }) => {
  if (!Number.isFinite(freeBytes)) return { level: "ok", line: null };
  const needed = maxParallel * perLaneBytes;
  if (freeBytes < floorBytes)
    return {
      level: "refuse",
      line: `disk: ${gib(freeBytes)} free on ${path}, below the ${gib(floorBytes)} floor (diskFloorBytes). Free space, then rerun; no baseline was run.`,
    };
  if (freeBytes < needed)
    return {
      level: "warn",
      line: `disk: ${gib(freeBytes)} free on ${path}, below maxParallel ${maxParallel} × ${gib(perLaneBytes)} per lane (diskPerLaneBytes) = ${gib(needed)}. Lanes may fail with ENOSPC; continuing.`,
    };
  return { level: "ok", line: null };
};

export const diskConfig = (config) => {
  const read = (key, fallback) => {
    const value = config?.[key];
    if (value === undefined || value === null) return fallback;
    const bytes = Number(value);
    return Number.isFinite(bytes) && bytes >= 0 && String(value).trim() !== "" ? bytes : null;
  };
  const perLaneBytes = read("diskPerLaneBytes", DEFAULT_DISK_PER_LANE_BYTES);
  const floorBytes = read("diskFloorBytes", DEFAULT_DISK_FLOOR_BYTES);
  const bad = perLaneBytes === null ? "diskPerLaneBytes" : floorBytes === null ? "diskFloorBytes" : null;
  return bad
    ? { error: `${bad} must be a number of bytes (e.g. 15000000000), not ${JSON.stringify(config[bad])}.` }
    : { perLaneBytes, floorBytes };
};

export const diskVerdict = ({ root, config, freeDisk = freeDiskBytes }) => {
  const path = worktreeRoot(root);
  const sizes = diskConfig(config);
  return sizes.error
    ? { level: "refuse", line: `disk: ${sizes.error}` }
    : diskPreflight({
        freeBytes: freeDisk(path),
        maxParallel: Math.max(1, Number(config.maxParallel) || 1),
        perLaneBytes: sizes.perLaneBytes,
        floorBytes: sizes.floorBytes,
        path,
      });
};


export const withRuntime = (config, runtime) => ({
  ...config,
  agent: { ...(config.agent ?? {}), runtime: runtime || config.agent?.runtime || "direct" },
});

export const freeDiskBytes = (path) => {
  let probe = resolve(path);
  while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
  try {
    const stats = statfsSync(probe);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return Number.NaN;
  }
};

export const isDiskFull = (error) =>
  error?.code === "ENOSPC" || /no space left on device/i.test(String(error?.message ?? error ?? ""));

const diskFullLine = (error) => {
  const lines = String(error?.message ?? error ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => /no space left on device/i.test(line)) ?? lines[0] ?? "ENOSPC";
};

export const recordCleanup = (taskRuntime, cleanup) => {
  taskRuntime.worktreeRemoved = cleanup.removed !== false;
  taskRuntime.branchDeleted = cleanup.branchDeleted;
  if (cleanup.warning) taskRuntime.cleanupWarning = cleanup.warning;
  else delete taskRuntime.cleanupWarning;
};

export const retryPassedCleanup = ({ state, root, baseBranch = "main", setup = null, skip = new Set(), remove = removeTaskWorktree }) => {
  const retried = [];
  const refused = [];
  for (const [id, task] of Object.entries(state.tasks ?? {})) {
    if (task?.lifecycle !== "passed" || task.worktreeRemoved === true || !task.branch || skip.has(id)) continue;
    const known = branchState(root, task.branch);
    const merged = known === "absent"
      || (known === "present"
        && run(`git merge-base --is-ancestor ${shellQuote(task.branch)} ${shellQuote(baseBranch)}`, { cwd: root }).status === 0);
    if (!merged) {
      refused.push({ id, branch: task.branch, reason: known === "unknown" ? "git could not say whether it exists" : `it is not merged into ${baseBranch}` });
      continue;
    }
    const cleanup = remove({ root, id, branch: task.branch, setup });
    recordCleanup(task, cleanup);
    retried.push({ id, ...cleanup });
  }
  return { retried, refused };
};

export const runBaselineChecks = async ({
  commands,
  cwd,
  timeoutMs = DEFAULT_BASELINE_TIMEOUT_MS,
  heartbeatMs = BASELINE_HEARTBEAT_MS,
  say = console.log,
  label = "baseline check",
  skip = () => null,
  runAll = false,
  beforeCheck = () => {},
}) => {
  const skipped = [];
  const ran = [];
  const failures = [];
  for (const [index, command] of commands.entries()) {
    const reason = skip(command);
    if (reason) {
      skipped.push({ command, skipped: true, code: null, reason });
      say(`AUTO: ${label} skipped: ${command} — ${reason}.`);
      continue;
    }
    await beforeCheck(command);
    const started = Date.now();
    const heartbeat = setInterval(() => {
      say(`AUTO: ${label} still running after ${Math.ceil((Date.now() - started) / 1000)}s: ${command}`);
    }, heartbeatMs);
    heartbeat.unref?.();
    let result;
    try {
      result = await runAsync(command, { cwd, timeout: timeoutMs });
    } finally {
      clearInterval(heartbeat);
    }
    ran.push(checkResult(command, result, timeoutMs));
    if (result.status === 0 && !result.timedOut) continue;
    failures.push({ command, result });
    if (!runAll) break;
    const left = commands.length - index - 1;
    if (left) say(`AUTO: ${label} red (${exitWords(result, timeoutMs) ?? "no exit code"}); still running the other ${left}: ${command}`);
  }
  if (failures.length) return { ok: false, ...failures[0], failures, skipped, ran };
  return { ok: true, skipped, ran };
};

export const onlyIntegratedMergesSince = (root, recorded, head, merges, inert = isBaselineInertPath, exec = run) => {
  if (!recorded || !head || recorded === head || !merges?.size) return null;
  const listed = exec(`git rev-list --first-parent ${shellQuote(`${recorded}..${head}`)}`, { cwd: root });
  if (listed.status !== 0) return null;
  const commits = listed.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!commits.length) return null;
  const parent = exec(`git rev-parse ${shellQuote(`${commits.at(-1)}^1`)}`, { cwd: root });
  if (parent.status !== 0 || parent.stdout.trim() !== recorded) return null;
  const tasks = [];
  for (const sha of commits) {
    if (merges.has(sha)) { tasks.push(merges.get(sha)); continue; }
    const files = exec(`git diff-tree --no-commit-id --no-renames --name-only -r -m --first-parent ${shellQuote(sha)}`, { cwd: root });
    if (files.status !== 0) return null;
    const paths = files.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!paths.length || !paths.every(inert)) return null;
  }
  return tasks.length ? tasks.reverse() : null;
};

const REENTER_SCHEDULER = "reenter-scheduler";

export const closeoutFixerSkips = (dag, state) => [
  ...unpassedTaskIds(dag, state),
  ...gateAfterTasks(dag).map((task) => String(task.id)),
];

export const epicChangedFiles = (root, epicBase = "main") => {
  for (const base of [epicBase, `origin/${epicBase}`]) {
    const forkPoint = run(`git merge-base ${shellQuote(base)} HEAD`, { cwd: root });
    if (forkPoint.status !== 0) continue;
    const diff = run(`git diff --no-renames --name-only ${shellQuote(forkPoint.stdout.trim())} HEAD`, { cwd: root });
    if (diff.status === 0) return diff.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
  }
  return null;
};

export { onlyStatusFlushSince, sameGreenBaseline };

export const breakerVerdict = ({ recentFailures, consecutiveFailures, infraFailures }) => {
  if (recentFailures.length < MAX_CONSECUTIVE_FAILURES) return null;
  if (looksLikeInfra(recentFailures)) return { verdict: "infra", kind: "cluster" };
  if (infraFailures >= MAX_CONSECUTIVE_FAILURES) return { verdict: "infra", kind: "harness" };
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) return { verdict: "tasks", kind: "tasks" };
  return null;
};

export const timeoutOutcome = (verification, timeoutMs) => {
  if (!timedOutWithWork(verification)) return null;
  const tokens = verification.tokens;
  const tokenLine = tokens && [tokens.input, tokens.output].every(Number.isFinite)
    ? `spent ${tokens.input + tokens.output} tokens in+out`
    : "token usage unknown";
  const files = verification.producedFiles?.length ?? 0;
  return {
    timedOut: true,
    note: `hit the ${timeoutMs}ms agent deadline at ${verification.durationMs ?? "?"}ms having produced ${files} file${files === 1 ? "" : "s"} and ${tokenLine} — killed by the clock, not a ticket defect. Raise agent.timeoutMs if this recurs.`,
  };
};

const LIMIT_FALLBACK_MS = 5 * 60_000;
const LIMIT_RESET_MARGIN_MS = 30_000;
const LIMIT_MAX_SLEEP_MS = 20 * 60_000;
const LIMIT_TOTAL_MAX_MS = 12 * 60 * 60_000;
const quotaResetLabel = (epochSec) =>
  new Date(epochSec * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

export const normalizeDag = (dag, config = {}) => ({
  epic: dag.epic ?? null,
  branch: dag.branch ?? null,
  tasks: (dag.tasks ?? []).map((task) => {
    const id = normalizeId(task.id);
    const checks = [...(task.checks ?? config.defaultChecks ?? [])];
    if (!checks.length) {
      throw new Error(
        `Task ${id} has no checks: it narrows none and .afk-setup/config.yaml sets no defaultChecks. `
          + `A task that cannot be gated must not be merged — give it \`checks\`, or set \`defaultChecks\`.`,
      );
    }
    return {
      ...task,
      id,
      dependsOn: (task.dependsOn ?? []).map(normalizeId),
      checks,
      allowedPaths: task.allowedPaths ?? ["**"],
      ...(task.gateAfter ? { gateAfter: true } : {}),
    };
  }),
});

const dagShape = (dag) => ({
  epic: dag.epic ?? null,
  branch: dag.branch ?? null,
  tasks: dag.tasks.map((task) => ({
    id: task.id,
    title: task.title,
    dependsOn: task.dependsOn,
    ...(task.humanGated ? { humanGated: true } : {}),
    ...(task.gateAfter ? { gateAfter: true } : {}),
  })),
});

const tickFixedMustFix = (markdown, fixReport) => {
  const fixed = fixedByTitle(fixReport);
  if (!fixed.size) return markdown;
  return markdown
    .split("\n")
    .map((line) => {
      if (!line.startsWith("- [ ] ")) return line;
      const text = line.slice(6);
      const entry = fixed.get(text);
      if (!entry) return line;
      return `- [x] ${text} — fixed in this run${entry.detail ? `: ${entry.detail}` : ""}`;
    })
    .join("\n");
};

export const SUPERVISOR_LOG_MAX = 200;

export const appendSupervisorObservation = (existing, record, cap = SUPERVISOR_LOG_MAX) => {
  const prior = Array.isArray(existing) ? existing : [];
  if (!record) return { list: prior, dropped: 0 };
  const list = [...prior, record];
  const dropped = Math.max(0, list.length - Math.max(1, cap));
  return { list: dropped ? list.slice(dropped) : list, dropped };
};

export const salvageLines = (state) => {
  const entries = Object.entries(state?.salvage ?? {});
  if (!entries.length) return [];
  return [
    `Salvageable work — the supervisor recommends keeping ${entries.length} failed lane(s).`,
    "Nothing was committed, merged or opened as a PR: the gate failed, so that call is yours.",
    ...entries.flatMap(([taskId, entry]) => [
      `  ${taskId} — ${entry.worktree}`,
      ...(entry.paths?.length
        ? entry.paths.map((path) => `    uncommitted: ${path}`)
        : ["    (nothing uncommitted in the worktree)"]),
      ...(entry.why ? [`    why: ${entry.why}`] : []),
    ]),
  ];
};

export const taskTally = (dag, state = {}) => {
  const tasks = dag?.tasks ?? [];
  if (!tasks.length) return "no tasks";
  const counts = new Map();
  for (const task of tasks) {
    const lifecycle = lifecycleOf(task, state);
    counts.set(lifecycle, (counts.get(lifecycle) ?? 0) + 1);
  }
  const parts = [...counts.entries()].map(([lifecycle, n]) => `${n} ${lifecycle}`);
  return `${tasks.length} task${tasks.length === 1 ? "" : "s"} — ${parts.join(", ")}`;
};

export const renderStageHeader = (close = {}, report = null, fixReport = null) => {
  const row = (stage, mark, result, detail) => `| ${stage} | ${mark} ${result} | ${detail} |`;
  const rows = [];

  const skipped = report?.skipped?.length ?? 0;
  const gateNote = skipped
    ? `${skipped} gate(s) did not run in the review sandbox`
    : "every declared gate ran";
  if (!report) {
    rows.push(row("1. Verifier", "⛔", "**did not run**", close.verifier?.skipped ?? "no reason recorded"));
  } else if (report.status !== "ok") {
    const recovered = report.status === "unparseable"
      ? (report.findings?.length ?? 0) + (report.unwired?.length ?? 0) + (report.seams?.length ?? 0)
      : 0;
    rows.push(row(
      "1. Verifier",
      "❌",
      `**no usable report** (\`${report.status}\`)`,
      `${report.problems?.[0] ?? "the agent returned no structured block"} — `
      + (recovered
        ? `no structured review; ${report.findings?.length ?? 0} finding(s) below were recovered from its prose`
          + ((report.unwired?.length || report.seams?.length) ? ", with the runner's own unwired and seam lists" : "")
        : "nothing below was reviewed"),
    ));
  } else {
    const counts = report.counts ?? verifierReportCounts(report);
    const decision = verifierDecision(report);
    rows.push(row(
      "1. Verifier",
      skipped ? "⚠️" : "✅",
      recommendationWords(decision).replaceAll("|", "\\|"),
      `${counts.criteria.met}/${counts.criteriaTotal} criteria met, ${counts.findingsTotal} finding(s) `
      + `(🔴 ${counts.findings.blocker} blocker), ${counts.mustFix} must-fix — ${gateNote}`,
    ));
  }

  if (!fixReport) {
    rows.push(row(
      "2. Fixer",
      "⛔",
      "**did not run**",
      report && report.status !== "ok"
        ? "the review was unusable, so no fix list could be built — every finding on this branch is unexamined"
        : "no fix pass is recorded for this close",
    ));
  } else if (fixReport.status === "nothing_to_do") {
    rows.push(row(
      "2. Fixer",
      "➖",
      "nothing to fix",
      "the review found nothing this pass may change"
      + (fixReport.notQueued ? `; ${fixReport.notQueued} minor finding(s) never queued and still open` : "")
      + (fixReport.unknownNotQueued ? `; ${fixReport.unknownNotQueued} unknown criteria never queued` : ""),
    ));
  } else if (fixReport.status !== "ok") {
    rows.push(row(
      "2. Fixer",
      "❌",
      `**fell over** (\`${fixReport.status}\`)`,
      `${fixReport.problems?.[0] ?? "the pass did not complete"} — all ${fixReport.items?.length ?? 0} item(s) left for you`,
    ));
  } else {
    const fixed = partitionFixed(fixReport);
    const { open, noOp, duplicates } = partitionDeferred(fixReport);
    const total = fixReport.items?.length ?? 0;
    const restating = fixed.duplicates.length + duplicates.length;
    const extra = [
      noOp.length ? `${noOp.length} needed no change` : null,
      restating ? `${restating} restating another item` : null,
      fixReport.notQueued ? `${fixReport.notQueued} minor finding(s) never queued` : null,
      fixReport.unknownNotQueued ? `${fixReport.unknownNotQueued} unknown criteria never queued` : null,
    ].filter(Boolean);
    rows.push(row(
      "2. Fixer",
      open.length ? "⚠️" : "✅",
      `fixed ${fixed.distinct.length} of ${total}`,
      `**${open.length} left for you**${extra.length ? ` (${extra.join(", ")})` : ""}`,
    ));
  }

  const gate = close.fixGate ?? null;
  if (!gate) {
    rows.push(row("3. Fix gate", "⛔", "**did not run**", "no fix pass reached it"));
  } else if (gate.status === "no_commit") {
    rows.push(row(
      "3. Fix gate",
      "➖",
      "no commit to gate",
      "the fix pass changed nothing, so the branch tip is exactly what the lanes' own gates covered",
    ));
  } else if (gate.setAside) {
    rows.push(row(
      "3. Fix gate",
      "❌",
      "**set aside**",
      `fix commit \`${gate.setAside.sha.slice(0, 8)}\` kept on \`${gate.setAside.ref}\`, not on the branch — ${gate.setAside.why}`,
    ));
  } else if (gate.status === "passed") {
    const over = gate.fixSha && gate.fixSha === gate.headBefore ? "the tip" : "the fix commit";
    rows.push(row(
      "3. Fix gate",
      "✅",
      "passed",
      gate.source === "baseline"
        ? `${gate.checks?.length ?? 0} check(s) already passed as the baseline at \`${gate.fixSha.slice(0, 8)}\`, not re-run`
        : gate.source === "integration"
        ? `${gate.checks?.length ?? 0} check(s) already passed as the post-merge gate of task ${gate.sourceTask} at \`${gate.fixSha.slice(0, 8)}\`, not re-run`
        : `${gateRan(gate).length} check(s) re-run over ${over} \`${(gate.fixSha ?? "").slice(0, 8)}\`${gateSkipNote(gate)}`,
    ));
  } else {
    rows.push(row(
      "3. Fix gate",
      "❌",
      `**${gate.status}**`,
      `${gate.timedOut ? "timed out on" : "failed"} \`${gate.failingCommand ?? "?"}\` — advisory, `
      + "the epic closed anyway; the branch tip is unverified",
    ));
  }

  return [
    "## Closeout stages",
    "",
    "| Stage | Result | Detail |",
    "| --- | --- | --- |",
    ...rows,
    "",
    "_All three are advisory. None of them can mark a task passed, change the outcome above, or halt the run._",
  ].join("\n");
};

const landedNote = (runtime) =>
  runtime?.landedBy === "fixer" ? ` (landed by the closeout fixer as \`${runtime.landedSha.slice(0, 12)}\`)` : "";

const itemsLeftOpen = (id, state) => {
  const builderLane = state.epicClose?.unpassedLanes?.find((lane) => lane.taskId === id && lane.stage === "builder");
  return (builderLane ?? state.tasks?.[id]?.taskVerification)?.openChecklistItems ?? [];
};

const renderItemsLeftOpen = (dag, state) => {
  const tasks = (dag.tasks ?? []).flatMap((task) => {
    const items = itemsLeftOpen(task.id, state);
    return items.length ? [`- **${task.id}** ${task.title ?? ""}`.trimEnd(), ...items.map((item) => `  - ${item}`)] : [];
  });
  return tasks.length
    ? ["## Checklist items left open", "", "The builder stopped with these unticked on its own checklist. The runner did not check whether the work was done.", "", ...tasks].join("\n")
    : "";
};

export const renderCloseout = (dag, state, report, fixReport) => {
  const close = state.epicClose ?? {};
  const label = dag.epic?.title ?? dag.epic?.id ?? state.epic ?? "epic";
  const mark = { passed: "✅", "no-op": "✅", failed: "❌", integration_failed: "❌", blocked: "⛔", [AWAITING_ACCEPTANCE]: "⏳" };
  const gates = gateAfterTasks(dag);
  const lines = [
    `# Epic closeout — ${label}`,
    "",
    provisionalNotice(dag, state) ?? "",
    "",
    `**Outcome: \`${close.outcome ?? "?"}\`** — ${close.reason ?? ""}${close.verifier?.recommendation ? `. The closeout review recommends ${recommendationWords(close.verifier)}.` : ""}`.trim(),
    "",
    `Branch \`${dag.branch ?? state.branch ?? "?"}\`. Closed ${close.closedAt ?? "?"}.`,
    "",
    renderGateWaits(state.gateWaits) ?? "",
    "",
    renderStageHeader(close, report, fixReport),
    "",
    "## Tasks",
    "",
    renderTaskGraphSection(dag, state),
    "",
    details({
      summary: `Task table — ${taskTally(dag, state)}`,
      body: [
        "| | ID | Task | Status | Depends on |",
        "| --- | --- | --- | --- | --- |",
        ...(dag.tasks ?? []).map((task) => {
          const lifecycle = lifecycleOf(task, state);
          const evidence = state.tasks?.[task.id]?.noOp?.evidence;
          const status = evidence ? `${lifecycle}, evidence: <${evidence.replaceAll("|", "%7C")}>` : lifecycle;
          return `| ${mark[lifecycle] ?? "·"} | ${task.id} | ${(task.title ?? "").replace(/\|/g, "\\|")}${task.humanGated ? " 🔒" : ""}${task.gateAfter ? " 🧾" : ""} | ${status}${landedNote(state.tasks?.[task.id])} | ${(task.dependsOn ?? []).join(", ") || "—"} |`;
        }),
      ].join("\n"),
    }),
  ];
  if (gates.length) {
    lines.push(
      "",
      "## Human acceptance (`gate: after`)",
      "",
      ...gates.flatMap((task) => {
        const accepted = close.acceptances?.[task.id];
        const delegated = state.delegations?.[task.id];
        const ticked = Boolean(accepted) && accepted.by !== "delegate";
        const checklist = gateChecklist({ tasks: [task] }).map((entry) => `  - [${ticked ? "x" : " "}] ${entry.text}`);
        if (accepted) {
          const by = accepted.by === "delegate" ? ` by the delegate under "${accepted.condition}"` : "";
          return [`- ✅ ${task.id} accepted ${accepted.at}${by}${accepted.note ? ` — ${accepted.note}` : ""}`, ...checklist];
        }
        return [
          delegated
            ? `- ⏳ ${task.id} delegated, waiting on ${(close.delegateWaits?.[task.id]?.waitingOn ?? ["an evaluation that has not run"]).join(", ")}`
            : `- ⏳ ${task.id} awaiting acceptance`,
          ...checklist,
        ];
      }),
    );
  }
  const salvage = salvageLines(state);
  if (salvage.length) {
    const [headline, caveat, ...rest] = salvage;
    lines.push("", "## Salvageable work", "", headline, "", caveat, "", "```", ...rest, "```");
  }
  const unpassed = renderUnpassedLanes(close.unpassedLanes);
  if (unpassed) lines.push("", unpassed);
  const leftOpen = renderItemsLeftOpen(dag, state);
  if (leftOpen) lines.push("", leftOpen);
  const scope = renderScopeSection(dag, state);
  if (scope) lines.push("", scope);
  const defects = renderMidRunDefects(state);
  if (defects) lines.push("", defects);
  lines.push("", report
    ? tickFixedMustFix(renderVerifierMarkdown(report), fixReport)
    : `## Verifier\n\n_Did not run: ${close.verifier?.skipped ?? "no reason recorded"}._`);
  if (report && fixReport?.status === "ok" && Array.isArray(fixReport.fixed)) {
    const total = fixReport.items?.length ?? fixReport.fixed.length + (fixReport.deferred?.length ?? 0);
    const fixed = partitionFixed(fixReport);
    const { open, duplicates } = partitionDeferred(fixReport);
    const restating = fixed.duplicates.length + duplicates.length;
    const lessons = lessonCounts(fixReport);
    lines.push(
      "",
      `_Fix pass: ${fixed.distinct.length} of ${total} item(s) fixed in this run; ${open.length} left for you`
      + `${restating ? ` (${restating} restating another item)` : ""}`
      + `${lessons.reported ? `; lessons: ${lessons.rule} rule, ${lessons.standard} standard` : ""}`
      + `${fixReport.notQueued ? `; ${fixReport.notQueued} minor finding(s) never queued and still open` : ""}._`,
    );
    const checkOnlyIds = new Set((fixReport.items ?? []).filter((item) => item.checkOnly).map((item) => item.id));
    const claims = partitionDeferred(fixReport).noOp.filter((entry) => checkOnlyIds.has(entry.id) && /^already met\b/i.test(entry.reason ?? ""));
    for (const entry of claims) lines.push("", `_Fixer claim, not re-reviewed — ${entry.title ?? entry.id}: ${entry.reason}_`);
  }
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
};

export const AUTH_COMMANDS = {
  claude: { cli: "claude", login: "claude auth login", logout: ["auth", "logout"], loginArgs: ["auth", "login"] },
  codex: { cli: "codex", login: "codex login", logout: ["logout"], loginArgs: ["login"] },
};

export const authCommands = (backend = resolveBackend()) => AUTH_COMMANDS[resolveBackend(backend)];

export const authProbeAgent = (agent) => {
  if ((agent.backend ?? "claude") !== "claude") return agent;
  const { reasoningEffort: _effort, ...rest } = agent;
  return { ...rest, model: "haiku", disableSlashCommands: true, settings: JSON.stringify({ autoMemoryEnabled: false }) };
};

export const authProbeAgents = (agent) => {
  const first = authProbeAgent(agent);
  if (first === agent || !agent.model || agent.model === first.model) return [first];
  return [first, { ...first, model: agent.model }];
};

const AUTH_ERROR = /\b(?:401|unauthori[sz]ed|not (?:logged|signed) in|log ?in|authenticat\w*|invalid api key|oauth|token (?:has )?expired|credentials?)\b/i;

export const authProbeBlocker = (results) => {
  if (results.some((result) => result.ok)) return null;
  if (results.some((result) => AUTH_ERROR.test(result.output ?? ""))) return "not authenticated";
  return "auth probe failed, and not on a login error — read .afk/preflight/auth-probe*.jsonl";
};

export const preflightLine = (blocker, backend = resolveBackend()) =>
  blocker === "not authenticated"
    ? `${blocker} — run \`${authCommands(backend).login}\``
    : blocker;

const AUTH_PROBE_TIMEOUT_MS = 60_000;

export const runAuthProbe = ({ root, afkDir, config }) => {
  const probeDir = resolve(afkDir, "preflight");
  ensureDir(probeDir);
  const promptPath = resolve(probeDir, "auth-probe.md");
  atomicWrite(promptPath, "Reply with the single word: OK\n");
  const results = [];
  for (const [index, agent] of authProbeAgents(agentConfig(config)).entries()) {
    const streamPath = resolve(probeDir, index ? `auth-probe-${agent.model}.jsonl` : "auth-probe.jsonl");
    const command = buildAgentCommand(agent, {
      nodeBin: process.execPath.replace(/\/node$/, ""),
      promptPath,
      streamPath,
    });
    const result = run(command, { cwd: root, timeout: AUTH_PROBE_TIMEOUT_MS });
    let stream = "";
    try { stream = readFileSync(streamPath, "utf8").split("\n").filter((line) => !line.includes('"type":"system"')).join("\n"); } catch {}
    results.push({ ok: result.status === 0, output: `${result.stdout ?? ""}\n${result.stderr ?? ""}\n${stream}` });
    if (result.status === 0) break;
  }
  return authProbeBlocker(results) ?? true;
};

export const PROBE_TIMEOUT_MS = 60_000;

export const lsofPortHolders = (port) => {
  const result = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"], { encoding: "utf8" });
  if (result.error) return `lsof did not run: ${result.error.message}`;
  const holders = [];
  for (const line of (result.stdout ?? "").split("\n")) {
    if (line.startsWith("p")) holders.push({ pid: Number(line.slice(1)), command: "" });
    else if (line.startsWith("c") && holders.length) holders[holders.length - 1].command = line.slice(1);
  }
  if (holders.length) return holders;
  if (result.status === 0 || result.status === 1) return [];
  return `lsof exited ${result.status}: ${(result.stderr ?? "").trim().split("\n").pop()}`;
};

const GITHUB_ORIGIN = /github\.com/;

export const hostProbes = ({ root, herdrStatus = null, portHolders = lsofPortHolders }) => ({
  runCommand: (command) => run(command, { cwd: root, timeout: PROBE_TIMEOUT_MS }),
  herdrStatus: herdrStatus ?? (() => run("herdr status server", { cwd: root, timeout: 10_000 })),
  portHolders,
  infisicalProbe: () => run("infisical user get token --silent", { cwd: root, timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] }),
  macAutomationProbe: () => macAutomationSession({ root }),
  ghAuthProbe: GITHUB_ORIGIN.test(run("git remote get-url origin", { cwd: root }).stdout ?? "")
    ? () => run("gh api 'repos/{owner}/{repo}' --jq .full_name", { cwd: root, timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] })
    : null,
});

export const readPackageJson = (root) => {
  try {
    return JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  } catch {
    return null;
  }
};

export const macAutomationSession = ({ root, exec = run, stepMs = 30_000 } = {}) => {
  const step = (command) => exec(command, { cwd: root, timeout: stepMs, stdio: ["ignore", "pipe", "pipe"] });
  let launched = false;
  try {
    launched = step("pgrep -x TextEdit").status !== 0;
    const open = step("agent-device open TextEdit --platform macos");
    if (open.status !== 0)
      return { ok: false, ...open, deviceInUse: /DEVICE_IN_USE/.test(`${open.stdout ?? ""}${open.stderr ?? ""}`) };
    const snap = step("agent-device snapshot -i --platform macos");
    return { ...snap, ok: snap.status === 0 && /@e\d+/.test(snap.stdout ?? "") };
  } finally {
    step("agent-device close --platform macos");
    if (launched) step("osascript -e 'quit app \"TextEdit\"'");
  }
};

export const herdrRefusal = ({ backend = resolveBackend(), runtime, config = {} } = {}) => {
  const resolved = resolveBackend(backend);
  const effective = runtime || config.agent?.runtime || "direct";
  if (resolved !== "codex" || effective !== "herdr") return null;
  return (
    "`afk-codex` supports only the direct runtime; `runtime: herdr` is refused."
    + " The herdr runtime drives an INTERACTIVE agent in a pane and reads the lane's"
    + " report out of that pane's scrollback. `codex exec --json` is a non-interactive"
    + " pipe with no pane and no scrollback, so every lane would produce no report at all."
    + " Drop --runtime=herdr (or agent.runtime in .afk-setup/config.yaml) to run Codex on"
    + " the direct runtime, or run this epic with `afk` if you want herdr."
  );
};

export const recordIntegratorModelCheck = (taskRuntime, check) => {
  if (check?.status === "switched") taskRuntime.integratorModelCheck = check;
  else delete taskRuntime.integratorModelCheck;
};

export const gateLostInfisicalSession = (verification) =>
  [...(verification?.checks ?? []).map((check) => check.output),
    ...(verification?.checkReruns ?? []).map((rerun) => rerun.firstOutput)]
    .some((output) => infisicalSessionMissing(output));

export const redoCloseRefusal = ({ root, state, gateHolder = readGateHolder(), alive = processAlive }) => {
  const close = state?.epicClose ?? null;
  if (close?.lifecycle !== "closed") {
    return `the epic is not closed (lifecycle ${JSON.stringify(close?.lifecycle ?? null)}); there is no closeout to redo. Run \`afk epic\` to close it.`;
  }
  if (existsSync(resolve(root, ".afk", "orchestrator.lock"))) {
    return "a run holds .afk/orchestrator.lock, so lanes may still be running. Stop it first.";
  }
  const lanes = Object.entries(state.tasks ?? {})
    .filter(([, task]) => ["running", "ready_to_integrate", "integrating"].includes(task?.lifecycle))
    .map(([id]) => id);
  if (lanes.length) return `lane(s) ${lanes.join(", ")} are still in flight. Let them finish first.`;
  if (gateHolder && resolve(String(gateHolder.project ?? "")) === resolve(root) && alive(gateHolder.pid)) {
    return `a ${gateHolder.kind ?? "gate"} holds the gate lock for this project (pid ${gateHolder.pid}). Wait for it to finish.`;
  }
  if (existsSync(gateWaitPath(root))) {
    return "a gate is waiting for the gate lock in this project (.afk/gate-wait.json). Wait for it to finish.";
  }
  return null;
};

export const initialRunState = (dag, takenOver = null) => ({
  version: 1,
  orchestratorPid: process.pid,
  startedAt: new Date().toISOString(),
  activeWorkers: {},
  integrationQueue: [],
  activeIntegrator: null,
  epicClose: epicCloseRecord(),
  ...(takenOver ? { epic: dag.epic, takenOver: { at: new Date().toISOString(), head: takenOver.head, tasks: takenOver.tasks } } : {}),
  tasks: Object.fromEntries(
    dag.tasks.map((task) => [
      task.id,
      {
        lifecycle: takenOver?.tasks[task.id] ?? "pending", builderAttempt: 0, integrationAttempt: 0,
        ...(takenOver?.saved?.[task.id] ? { retryFrom: takenOver.saved[task.id] } : {}),
      },
    ]),
  ),
});

const isFinishedWorkWithAFailedCheck = (result) => result?.outcome === "failed"
  && Boolean(builderFailureReason(result.verification)) && !result.verification.revertedProtected?.length;

const FAILED_WITH_KEPT_BRANCH = new Set(["failed", "infra_failed", "blocked"]);

const ALREADY_EXITED = /ESRCH/;

const COMMENT_GONE = /\b404\b|not found/i;

export const runAuto = async (options) => {
  const runStop = runStopRecorder({ root: options.root ?? process.cwd() });
  try {
    return await runAutoUntilStop(options, runStop);
  } catch (error) {
    runStop.stopped(STOP_KINDS.fatal, firstLineOf(error));
    throw error;
  }
};

const firstLineOf = (error) => String(error?.message ?? error).split("\n")[0];

const runAutoUntilStop = async ({
  config,
  dag,
  root = process.cwd(),
  baseBranch = "main",
  explicitTaskId = null,
  runtime = null,
  refreshAuth = false,
  interactive = process.stdin.isTTY,
  epic = null,
  customInstructions = null,
  claimedPaths = [],
  accept = [],
  acceptForce = false,
  acceptDelegated = false,
  delegations = [],
  userFacingWaiver = null,
  mergeGuards = null,
  epicBase = "main",
  autoRestarted = false,
  takenOver = null,
  forecast = null,
  verify = runVerifier,
  redoClose = false,
  gateHolder = undefined,
  fixAgent = null,
  commentOnEpic = null,
  commentOnIssue = postIssueComment,
  dagPath = null,
  freeDisk = freeDiskBytes,
  hostLoad = undefined,
  quietPollMs = undefined,
  herdrStatus = null,
  infisicalProbe = null,
  baselineGate = null,
  preflightProbeOverrides = {},
  builder = runBuilder,
  quotaProbe = () => checkCodexQuota(),
  jevKey = process.env.TYPESAFE_API_KEY,
  jevFetch = (...args) => fetch(...args),
  jevTimeoutMs = JEV_TIMEOUT_MS,
  providerQuotaProbe = () => checkProviderQuotas(),
  integrate = runIntegration,
  supervisor = null,
  notify = (title, message, event = null, taskId = null) => notifyDesktop({
    title: "AFK runner",
    subtitle: title,
    message,
    level: event === "epic_ended" ? "success" : "error",
    group: taskId ? `afk-lane-${taskId}` : event === "orchestrator_fatal" ? "afk-orchestrator-fatal" : "afk-supervisor",
    kind: event ?? "supervisor",
  }),
}, runStop) => {
  {
    const refusal = herdrRefusal({ runtime, config });
    if (refusal) {
      console.error(`AUTO: ${refusal}`);
      return 1;
    }
  }
  let pr;
  let PR_OFF, PR_EACH;
  try {
    const prMod = await import("./pr.mjs");
    PR_OFF = prMod.PR_OFF;
    PR_EACH = prMod.PR_EACH;
    pr = prMod.prMode(config);
  } catch (error) {
    console.error(`AUTO: ${error.message}`);
    return 1;
  }
  config = withRuntime(config, runtime);
  try {
    dag = normalizeDag(dag, config);
  } catch (error) {
    console.error(`AUTO: ${error.message}`);
    return 1;
  }
  explicitTaskId = normalizeId(explicitTaskId);

  const afkDir = resolve(root, ".afk");
  const statePath = resolve(afkDir, "state.json");
  const logPath = resolve(afkDir, "agent-auto.log");
  const dashboardLogPath = resolve(afkDir, "dashboard.log");
  const lockPath = resolve(afkDir, "orchestrator.lock");

  ensureDir(afkDir);
  const say = (message) => {
    const line = `[${new Date().toISOString()}] ${message}`;
    console.log(line);
    appendFileSync(logPath, `${line}\n`);
  };
  const admission = createLaneAdmission({ config, say });
  const sayModelSwitch = (label, check) => {
    const line = modelSwitchLine(label, check);
    if (line) say(`AUTO: ${line}`);
  };
  const sayHooks = (taskId, hooks) => {
    for (const line of hookFailureLines(taskId, hooks)) say(`AUTO: ${line}`);
  };
  const refuse = (message) => {
    console.error(message);
    appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`);
  };
  if (redoClose) {
    let current = null;
    try { current = JSON.parse(readFileSync(statePath, "utf8")); } catch {}
    const why = redoCloseRefusal({ root, state: current, ...(gateHolder !== undefined ? { gateHolder } : {}) });
    if (why) {
      refuse(`AUTO: cannot redo the closeout: ${why}`);
      return 1;
    }
  }
  let maxBuilderRetries;
  try {
    maxBuilderRetries = agentConfig(config).maxBuilderRetries;
  } catch (error) {
    refuse(`AUTO: ${error.message}`);
    return 1;
  }
  const pidAlive = (pid) =>
    Number.isInteger(Number(pid)) &&
    Number(pid) > 0 &&
    run(`kill -0 ${Number(pid)}`).status === 0;
  const runnerAgentAlive = (pid) =>
    pidAlive(pid) &&
    /(^|\s)agent-(merge-)?[^\s]+/.test(
      run(`ps -p ${Number(pid)} -o command=`, { cwd: root }).stdout,
    );
  const loadState = () => {
    try {
      return JSON.parse(readFileSync(statePath, "utf8"));
    } catch {
      return null;
    }
  };
  const saveState = (state) => {
    state.updatedAt = new Date().toISOString();
    atomicWrite(statePath, `${JSON.stringify(state, null, 2)}\n`);
  };
  const branchName = run("git branch --show-current", {
    cwd: root,
  }).stdout.trim();
  if (branchName !== baseBranch) {
    refuse(
      `AUTO: must run from the ${baseBranch} checkout; current branch is ${branchName || "(detached)"}.` +
        (branchName ? ` To integrate into this branch instead, pass --base=${branchName}.` : ""),
    );
    return 1;
  }
  if (run("git check-ignore -q .afk/state.json", { cwd: root }).status !== 0) {
    refuse(
      "AUTO: add `.afk/` to this project's .gitignore before running. Runtime state and worktrees must never enter task commits.",
    );
    return 1;
  }
  if (existsSync(lockPath)) {
    const lockedPid = Number(readFileSync(lockPath, "utf8").trim());
    if (lockedPid !== process.pid && pidAlive(lockedPid)) {
      refuse(`AUTO: orchestrator already running (pid ${lockedPid}).`);
      return 1;
    }
    rmSync(lockPath, { force: true });
  }

  {
    const previous = loadState();
    const previousEpic = normalizeId(previous?.epic?.id ?? previous?.epic ?? null);
    const startingEpic = normalizeId(epic?.id ?? dag.epic?.id ?? null);
    if (previous && previousEpic && startingEpic && previousEpic !== startingEpic) {
      const { archiveBlocker, archiveEpic } = await import("./archive.mjs");
      const blocker = archiveBlocker(previous);
      if (blocker) {
        refuse(
          `AUTO: epic #${previousEpic} is still open in this checkout; refusing to start #${startingEpic} over it.
` +
            `  ${blocker}
` +
            `  its state: ${statePath}
` +
            "Finish it, then it archives itself. To put it away unfinished, run `afk archive --force` — that moves it, it does not delete it.",
        );
        return 1;
      }
      const { target, moved } = archiveEpic({ root, epicId: previousEpic });
      say(
        `AUTO: epic #${previousEpic} is finished; moved ${moved.length} item(s) of its run state to ${target} and starting #${startingEpic} fresh.`,
      );
    }
  }

  const loaded = loadState();
  const previousLaunch = loaded && { launchedAt: loaded.launchedAt ?? null, orchestratorPid: loaded.orchestratorPid ?? null };
  let state = loaded ?? initialRunState(dag, takenOver);
  if (!loaded && takenOver) saveState(state);
  if (!loaded && !takenOver) {
    const { archivedLandings } = await import("./archive.mjs");
    const epicId = normalizeId(epic?.id ?? dag.epic?.id ?? null);
    for (const [id, landing] of Object.entries(epicId ? archivedLandings({ root, epicId, dag }) : {})) {
      Object.assign(state.tasks[id], landing);
      (state.pendingStatusUpdates ??= {})[id] = "passed";
      say(`AUTO: ${id} is already on the branch as ${landing.landedSha.slice(0, 12)} (landed by the closeout ${landing.landedBy} in the archived run); not rebuilding it. To rebuild it, \`afk reset ${id}\`.`);
    }
  }
  if (loaded) {
    const previousIntegrator = state.activeIntegrator
      ? { ...state.activeIntegrator }
      : null;
    const reconciled = reconcileStaleState(state, runnerAgentAlive);
    state = reconciled.state;
    for (const pid of reconciled.stalePids) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {}
    }
    if (previousIntegrator?.integrationBase) {
      const recoveryPatch = run("git diff --binary", { cwd: root }).stdout;
      if (recoveryPatch)
        atomicWrite(
          resolve(afkDir, "recovery", `main-${Date.now()}.patch`),
          recoveryPatch,
        );
      say(
        `AUTO: restoring interrupted integration of ${previousIntegrator.taskId} to ${previousIntegrator.integrationBase}.`,
      );
      restoreMain(root, previousIntegrator.integrationBase);
    }
    for (const [id, task] of Object.entries(state.tasks)) {
      if (
        task.recoveredFrom !== "running" ||
        !task.worktree ||
        !existsSync(task.worktree)
      )
        continue;
      const patch = run("git diff --binary", { cwd: task.worktree }).stdout;
      if (patch) atomicWrite(resolve(afkDir, "recovery", `${id}.patch`), patch);
    }
    const prunedRoleCwds = pruneRoleCwds(root);
    say(
      `AUTO: reconciled stale runtime state; retained task worktrees/branches${reconciled.stalePids.length ? ` and stopped ${reconciled.stalePids.length} orphan process(es)` : ""}${prunedRoleCwds.length ? `; removed ${prunedRoleCwds.length} leftover read-only role checkout(s)` : ""}.`,
    );
  }

  {
    const merged = reconcileWithDag(state, dag);
    state = merged.state;
    if (merged.seeded.length)
      say(`AUTO: seeded ${merged.seeded.length} task(s) missing from runtime state: ${merged.seeded.join(", ")}.`);
    if (merged.orphaned.length)
      say(`AUTO: runtime state holds ${merged.orphaned.length} task(s) no longer in the DAG: ${merged.orphaned.join(", ")}.`);
  }

  const shapeHash = graphShapeHash(dag);
  if (state.graphShapeHash && state.graphShapeHash !== shapeHash) {
    const added = addedTasksOnly({ recorded: state.dag, recordedHash: state.graphShapeHash, current: dag });
    if (!added) {
      const changes = graphShapeHash(state.dag) === state.graphShapeHash
        ? describeShapeChange(state.dag, dag)
        : ["the graph recorded in .afk/state.json is missing or does not match its own hash, so what changed cannot be told"];
      refuse(
        [
          "AUTO: the epic's graph has changed since this run started; refusing to continue.",
          ...changes.map((line) => `  - ${line}`),
          "Only added tasks are accepted mid-run. Undo every other change above, or finish or abandon this run (reset the tasks, or remove .afk/state.json) before running the new shape.",
        ].join("\n"),
      );
      return 1;
    }
    const closedAs = state.epicClose?.lifecycle;
    if (added.length && (closedAs === "closed" || closedAs === "awaiting_acceptance")) {
      refuse(
        [
          `AUTO: the epic's graph adds task(s) ${added.join(", ")}, but this run's epic is already ${closedAs === "closed" ? "closed" : "awaiting acceptance"}; refusing to continue.`,
          "Its closeout review describes the branch without the new work, and a relaunch would not redo it.",
          "Run the new tasks in their own epic, or remove .afk/state.json to start this one over.",
        ].join("\n"),
      );
      return 1;
    }
    say(`AUTO: accepting the epic's new graph: it only adds task(s) ${added.join(", ")}; every recorded task keeps its state.`);
  }
  let tiers;
  try {
    tiers = routingTiers(config);
  } catch (error) {
    refuse(`AUTO: ${error.message}`);
    return 1;
  }
  if (customInstructions && state.customInstructions && customInstructions !== state.customInstructions) {
    refuse(
      "AUTO: this run was started with different custom instructions; refusing to swap them mid-run.\n" +
        `  in state: ${state.customInstructions}\n` +
        `  supplied: ${customInstructions}\n` +
        "Omit the flag to continue with the persisted instructions, or reset the run.",
    );
    return 1;
  }
  state.customInstructions = state.customInstructions ?? customInstructions ?? null;
  customInstructions = state.customInstructions;
  {
    const merged = mergeDelegations({
      dag,
      supplied: delegations,
      existing: state.delegations,
      waiver: userFacingWaiver,
      existingWaiver: state.userFacingWaiver,
      inLane: process.env.RUNNER_TASK_ID ?? null,
    });
    if (!merged.ok) {
      refuse(`AUTO: ${merged.reason}.`);
      return 1;
    }
    if (Object.keys(merged.delegations).length) state.delegations = merged.delegations;
    if (merged.waiver) state.userFacingWaiver = merged.waiver;
    if (merged.added.length || (userFacingWaiver && merged.waiver)) {
      for (const line of renderDelegations(state.delegations, state.userFacingWaiver)) say(`AUTO: ${line}`);
    }
  }

  state.orchestratorPid = process.pid;
  state.epic = epic ?? dag.epic ?? state.epic ?? null;
  state.claimedPaths = claimedPaths.length ? claimedPaths : (state.claimedPaths ?? []);
  state.branch = dag.branch ?? state.branch ?? null;
  state.epicBase = epicBase ?? "main";
  state.graphShapeHash = shapeHash;
  state.dag = dagShape(dag);

  const close = ensureEpicClose(state);
  const reviewIsCurrent = () => reviewIsCurrentAt(root, close.verifier, headSha(root));
  const acceptanceReview = (id) => close.acceptances?.[id]?.review ?? null;
  const isSameReview = (seen, report) => Boolean(seen && report)
    && seen.head === (report.head ?? null) && seen.ranAt === (report.ranAt ?? null);
  const releaseDelegatedGate = (id) => {
    const delegation = state.delegations?.[id];
    if (!delegation) return false;
    const evaluate = mergeGuards ?? evaluateMergeGuards;
    let guards;
    try {
      guards = evaluate({
        root,
        epicId: normalizeId(dag.epic?.id ?? state.epic?.id ?? null),
        taskId: id,
        state,
        config,
        base: epicBase ?? "main",
        delegation,
      });
    } catch (error) {
      guards = [{ name: "guardrails", status: "fail", evidence: `could not evaluate: ${error.message}` }];
    }
    for (const guard of guards) say(`AUTO: gate ${id} guardrail ${renderGuard(guard)}`);
    const waiting = guardsNotPassed(guards);
    if (!guardsPassed(guards)) {
      (close.delegateWaits ??= {})[id] = {
        at: new Date().toISOString(),
        waitingOn: waiting.length ? waiting.map((guard) => guard.name) : ["guardrails that did not run"],
        guards,
      };
      return false;
    }
    const outcome = recordGateAcceptance(state, {
      dag,
      id,
      by: "delegate",
      detail: {
        condition: delegation.condition,
        guards,
        review: { head: close.verifier?.head ?? null, ranAt: close.verifier?.ranAt ?? null },
      },
    });
    if (!outcome.ok) {
      (close.delegateWaits ??= {})[id] = { at: new Date().toISOString(), waitingOn: [outcome.reason], guards };
      return false;
    }
    delete close.delegateWaits?.[id];
    (state.pendingStatusUpdates ??= {})[id] = "passed";
    say(outcome.already
      ? `AUTO: gate ${id} was already accepted; nothing to record.`
      : `AUTO: gate ${id} accepted by the delegate under "${delegation.condition}"; every guardrail passed.`);
    return true;
  };
  const delegateWaitLine = (id) => {
    const waits = close.delegateWaits?.[id];
    return `delegated, waiting on ${(waits?.waitingOn ?? ["an evaluation that has not run"]).join(", ")}`;
  };
  if (accept.length) {
    if (process.env.RUNNER_TASK_ID) {
      refuse(
        `AUTO: refusing --accept inside task ${process.env.RUNNER_TASK_ID}'s agent environment. A gate is released by a human, not by the lane it gates.`,
      );
      return 1;
    }
    if (acceptDelegated) {
      if (acceptForce) {
        refuse("AUTO: --delegated with --force is refused. No flag skips a guardrail on the delegated path; a human accepts with --accept --force.");
        return 1;
      }
      for (const id of accept.map(normalizeId)) {
        if (!state.delegations?.[id]) {
          refuse(`AUTO: #${id} was not delegated; a human must accept it.`);
          return 1;
        }
        if (close.acceptances?.[id] && ["human", "delegate"].includes(close.acceptances[id].by)) {
          say(`AUTO: gate ${id} was already accepted; nothing to record.`);
          continue;
        }
        if (!releaseDelegatedGate(id)) {
          saveState(state);
          refuse(`AUTO: cannot accept ${id} on the delegate's behalf — ${delegateWaitLine(id)}. The gate stays awaiting_acceptance.`);
          return 1;
        }
      }
      saveState(state);
    }
    const head = headSha(root);
    const reviewAtHead = reviewIsCurrent();
    for (const id of acceptDelegated ? [] : accept.map(normalizeId)) {
      const already = close.acceptances?.[id]?.by === "human";
      if (!already && !reviewAtHead && !acceptForce) {
        const newest = !close.verifier ? "no closeout review has run for this epic"
          : close.verifier.skipped ? `the last closeout review did not run (${close.verifier.skipped})`
          : `the newest closeout review (${close.verifier.ranAt ?? "time unknown"}) read ${close.verifier.head ? close.verifier.head.slice(0, 12) : "an unrecorded commit"}, and the branch head ${head ? head.slice(0, 12) : "(unknown)"} has more than the runner's status commits on top of it`;
        refuse(
          `AUTO: cannot accept ${id} — ${newest}. Run the epic again without --accept: it reviews the head and parks on the gate, and then you accept against that review. To accept without one, add --force.`,
        );
        return 1;
      }
      const outcome = recordGateAcceptance(state, { dag, id });
      if (!outcome.ok) {
        refuse(`AUTO: cannot accept ${id} — ${outcome.reason}.`);
        return 1;
      }
      if (!outcome.already) {
        close.acceptances[id].review = reviewAtHead
          ? { head: close.verifier.head, ranAt: close.verifier.ranAt ?? null,
              recommendation: close.verifier.recommendation ?? null,
              judgement: judgementOf(close.verifier) }
          : null;
        if (!reviewAtHead) close.acceptances[id].forced = true;
      }
      (state.pendingStatusUpdates ??= {})[id] = "passed";
      say(outcome.already
        ? `AUTO: gate ${id} was already accepted; nothing to record.`
        : `AUTO: gate ${id} accepted by a human; the epic may now close on it.`);
    }
    saveState(state);
  }

  const swept = new Set();
  const standingLanes = listAfkWorktrees(root).map((entry) => ({
    worktree: entry.worktree,
    branch: String(entry.branch).replace("refs/heads/", ""),
  }));
  const standingBranches = new Set(standingLanes.map((lane) => lane.branch));
  const branchesWithoutWorktree = dag.tasks
    .filter((task) => !standingBranches.has(taskBranch(task.id)) && !TASK_SUCCESS.has(lifecycleOf(task, state)) && branchExists(root, taskBranch(task.id)))
    .map((task) => ({ worktree: taskWorktree(root, task.id), branch: taskBranch(task.id), worktreeGone: true }));
  for (const { worktree, branch, worktreeGone } of [...standingLanes, ...branchesWithoutWorktree]) {
    const id = normalizeId(branch.match(/^afk\/task-(.+)$/)?.[1]);
    const task = dag.tasks.find((candidate) => candidate.id === id);
    if (!task) continue;
    if (lifecycleOf(task, state) === "passed") {
      swept.add(id);
      if (
        run(`git merge-base --is-ancestor ${shellQuote(branch)} ${shellQuote(baseBranch)}`, {
          cwd: root,
        }).status === 0
      ) {
        const cleanup = removeTaskWorktree({ root, id, branch, setup: config.worktreeSetup });
        sayHooks(id, cleanup.hooks);
        recordCleanup(state.tasks[id], cleanup);
        closeHerdrLane(root, id).catch(() => {});
        say(`AUTO: completed interrupted cleanup for passed task ${id}${cleanup.warning ? ` — ${cleanup.warning}` : ""}.`);
      }
      continue;
    }
    if (lifecycleOf(task, state) === "no-op") {
      say(`AUTO: task ${id} is recorded no-op; its lane ${branch} is left on disk, neither merged nor rebuilt.`);
      continue;
    }
    const tip = run(`git rev-parse ${shellQuote(branch)}`, {
      cwd: root,
    }).stdout.trim();
    const base = run(`git merge-base ${shellQuote(baseBranch)} ${shellQuote(branch)}`, {
      cwd: root,
    }).stdout.trim();
    if (tip && base && tip !== base) {
      const verification = readLaneVerification(root, id, branch);
      if (worktreeGone && (verification || tip === state.tasks[id].commitSha)) continue;
      if (!laneVerified(verification)) {
        if (tip === state.tasks[id].keptBranch?.sha && FAILED_WITH_KEPT_BRANCH.has(state.tasks[id].lifecycle)) continue;
        const recoveryPatch = run(
          `git diff --binary ${shellQuote(base)}..${shellQuote(branch)}`,
          { cwd: root },
        ).stdout;
        if (recoveryPatch)
          atomicWrite(
            resolve(afkDir, "recovery", `${id}-unverified-branch.patch`),
            recoveryPatch,
          );
        const tipIsNew = tip !== state.tasks[id].keptBranch?.sha;
        Object.assign(state.tasks[id], {
          lifecycle: "pending",
          branch,
          worktree,
          baseSha: base,
          recoveredFrom: "unverified_branch",
        });
        if (tipIsNew) state.tasks[id].retryAt = null;
        state.integrationQueue = (state.integrationQueue ?? []).filter((queued) => queued !== id);
        if (verification) {
          say(`AUTO: ${branch} did not pass its checks; saved its patch, and it will be rebuilt before integration.`);
          continue;
        }
        const commits = Number(run(`git rev-list --count ${shellQuote(`${base}..${tip}`)}`, { cwd: root }).stdout.trim());
        const keptBranch = { branch, commits, sha: tip, baseSha: base };
        const pendingSave = !tipIsNew && state.tasks[id].retryFrom && !state.tasks[id].retryFrom.branch ? state.tasks[id].retryFrom : null;
        Object.assign(state.tasks[id], { keptBranch, retryFrom: pendingSave ?? keptBranch });
        say(`AUTO: kept unverified branch ${branch} (${commits} commits past base); the builder will continue from it`);
        continue;
      }
      Object.assign(state.tasks[id], {
        lifecycle: "ready_to_integrate",
        branch,
        worktree,
        baseSha: base,
        commitSha: tip,
        taskVerification: compactVerification(verification),
        recoveredFrom: "committed_branch",
      });
      enqueueIntegration(state, id);
    }
  }

  {
    const { retried, refused } = retryPassedCleanup({
      state,
      root,
      baseBranch,
      setup: config.worktreeSetup,
      skip: swept,
    });
    for (const retry of retried) {
      sayHooks(retry.id, retry.hooks);
      say(
        `AUTO: retried cleanup for passed task ${retry.id}: worktree ${retry.removed ? "removed" : "still on disk"}${retry.branchDeleted ? ", branch gone" : ""}${retry.warning ? ` — ${retry.warning}` : ""}.`,
      );
    }
    for (const { id, branch, reason } of refused)
      say(`AUTO: passed task ${id}'s lane is left on disk for a human to look at: ${branch} — ${reason}.`);
  }

  {
    const queued = new Set([...(state.integrationQueue ?? []), state.activeIntegrator?.taskId].filter(Boolean));
    for (const task of dag.tasks) {
      const taskRuntime = state.tasks[task.id];
      if (taskRuntime?.lifecycle !== "ready_to_integrate" || queued.has(task.id)) continue;
      const branch = taskRuntime.branch ?? taskBranch(task.id);
      const known = branchState(root, branch);
      const tip = known === "present"
        ? (run(`git rev-parse ${shellQuote(branch)}`, { cwd: root }).stdout.trim() || null)
        : null;
      const verified = tip && (tip === taskRuntime.commitSha || laneVerified(readLaneVerification(root, task.id, branch)));
      if (verified) {
        enqueueIntegration(state, task.id);
        say(`AUTO: re-queued ${task.id} for integration from ${branch} (${tip.slice(0, 8)}).`);
        continue;
      }
      if (known === "unknown") {
        say(`AUTO: could not check ${branch} for ready_to_integrate task ${task.id}; left as it is for the next start.`);
        continue;
      }
      taskRuntime.lifecycle = "integration_failed";
      (state.pendingStatusUpdates ??= {})[task.id] = "integration_failed";
      say(
        `AUTO: ${task.id} was ready_to_integrate but ${tip ? `${branch} has moved off its verified commit` : `${branch} no longer exists`}; marked integration_failed. Rebuild it with \`afk reset ${task.id}\`.`,
      );
    }
  }

  if (explicitTaskId) {
    const explicit = dag.tasks.find((task) => task.id === explicitTaskId);
    if (!explicit) {
      refuse(`AUTO: unknown task ${explicitTaskId}.`);
      return 1;
    }
    const lifecycle = lifecycleOf(explicit, state);
    const queued =
      state.integrationQueue.includes(explicitTaskId) ||
      state.activeIntegrator?.taskId === explicitTaskId;
    if (
      !queued &&
      (lifecycle !== "pending" || !dependenciesPassed(explicit, dag, state))
    ) {
      refuse(
        `AUTO: task ${explicitTaskId} is not runnable (status=${lifecycle}; all dependencies must be passed).`,
      );
      return 1;
    }
  }

  const dirty = parseStatusPaths(run("git status --porcelain -z", { cwd: root }).stdout);
  if (dirty.length) {
    for (const line of dirtyTreeLines(dirty, "AUTO")) refuse(line);
    return 1;
  }

  atomicWrite(lockPath, `${process.pid}\n`);
  state.launchedAt = new Date().toISOString();
  runStop.launched({ at: state.launchedAt, previous: previousLaunch });
  saveState(state);
  const release = () => {
    try {
      if (Number(readFileSync(lockPath, "utf8").trim()) !== process.pid) return;
    } catch {
      return;
    }
    rmSync(lockPath, { force: true });
  };
  let onSignal = (signal) => {
    runStop.stopped(STOP_KINDS.signal, signal);
    state.orchestratorPid = null;
    try {
      saveState(state);
    } catch {}
    release();
    process.exit(130);
  };
  const signalHandlers = [];
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    const handler = () => onSignal(signal);
    signalHandlers.push([signal, handler]);
    process.on(signal, handler);
  }
  const letQueuedSignalRun = () => new Promise((done) => setImmediate(done));
  const dropSignalHandlers = () => {
    for (const [signal, handler] of signalHandlers.splice(0)) process.removeListener(signal, handler);
  };

  const auth = authCommands();
  const gatesUseInfisical = usesInfisicalRun(config, dag);
  const infisicalNow = () => infisicalBlocker({
    config, dag, cwd: root, ...(infisicalProbe ? { probe: infisicalProbe } : {}),
  });
  {
    const lanes = laneTasks(dag, state, explicitTaskId);
    const probeWarnings = [];
    const blockers = preflightBlockers({
      config,
      root,
      checkAuth: () => runAuthProbe({ root, afkDir, config }),
      tasks: lanes,
      checkTasks: checkTasks(dag, state, explicitTaskId),
      ...hostProbes({ root, herdrStatus }),
      ...preflightProbeOverrides,
      warnings: probeWarnings,
    });
    for (const warning of [...probeWarnings, ...preflightWarnings({ tasks: lanes, packageJson: readPackageJson(root) }), ...missingSkillWarnings({ config, projectRoot: mainCheckout(root) })]) say(`AUTO: preflight warning: ${warning}`);
    if (blockers.length) {
      for (const blocker of blockers)
        say(`AUTO: ${preflightLine(blocker)}`);
      say(
        "AUTO: preflight failed; no builders were spawned. Fix the above, then rerun.",
      );
      await letQueuedSignalRun();
      runStop.stopped(STOP_KINDS.refused, `preflight: ${blockers.map((blocker) => firstLineOf(preflightLine(blocker))).join("; ")}`);
      dropSignalHandlers();
      state.orchestratorPid = null;
      saveState(state);
      release();
      return 1;
    }
  }

  const shouldRefreshAuth = async () => {
    if (refreshAuth) return true;
    if (!interactive || explicitTaskId) return false;
    process.stdout.write(
      `AUTO: refresh the ${auth.cli} login before this run? Sessions expire ~24h after login. [y/N] (20s) `,
    );
    return new Promise((answer) => {
      const done = (value) => {
        clearTimeout(timer);
        process.stdin.off("data", onData);
        process.stdin.pause();
        answer(value);
      };
      const timer = setTimeout(() => { process.stdout.write("\n"); done(false); }, 20_000);
      const onData = (buf) => done(/^y/i.test(String(buf).trim()));
      process.stdin.resume();
      process.stdin.on("data", onData);
    });
  };
  if (await shouldRefreshAuth()) {
    say(`AUTO: refreshing ${auth.cli} login — complete the browser flow.`);
    spawnSync(auth.cli, auth.logout, { stdio: "inherit" });
    const login = spawnSync(auth.cli, auth.loginArgs, { stdio: "inherit" });
    if (login.status !== 0) {
      say("AUTO: login did not complete; aborting before any builder runs.");
      await letQueuedSignalRun();
      runStop.stopped(STOP_KINDS.refused, `the ${auth.cli} login did not complete`);
      dropSignalHandlers();
      state.orchestratorPid = null;
      saveState(state);
      release();
      return 1;
    }
  }

  {
    const verdict = diskVerdict({ root, config, freeDisk });
    if (verdict.level === "refuse") {
      refuse(`AUTO: ${verdict.line}`);
      runStop.stopped(STOP_KINDS.refused, verdict.line);
      dropSignalHandlers();
      state.orchestratorPid = null;
      try {
        saveState(state);
      } catch {}
      release();
      return 1;
    }
    if (verdict.line) say(`AUTO: ${verdict.line}`);
  }

  let exiting = false;
  const activeBuilders = new Map();
  let activeIntegrator = null;
  let dashboardProcess = null;
  const noDashboardRecord = (write) => {
    try {
      write(root);
    } catch (error) {
      say(`AUTO: warning: could not update the hub's no-dashboard record — ${error.message}`);
    }
  };
  try { recordStartedRoot(root); } catch (error) {
    say(`AUTO: warning: could not record this run's root for the hub — ${error.message}`);
  }
  const clearDashboardSkipped = () => {
    if (!state.dashboardSkipped) return;
    delete state.dashboardSkipped;
    noDashboardRecord(forgetNoDashboard);
  };
  const exitBeforeScheduler = () => {
    try {
      dashboardProcess?.stop();
    } catch {}
    state.orchestratorPid = null;
    state.dashboard = null;
    clearDashboardSkipped();
    try {
      saveState(state);
    } catch (error) {
      console.error(`AUTO: could not write final state — ${error.message}`);
    }
    release();
  };
  process.on("exit", release);
  const killLanes = () => {
    const fates = teardownRecordedLanes(state, {
      teardown: (lane) => teardownWorktree({ worktree: lane.worktree, setup: config.worktreeSetup }),
    });
    for (const fate of fates) {
      say(`AUTO: teardown pid ${fate.pid} (${fate.role} ${fate.taskId}): ${fate.fate}.`);
      sayHooks(fate.taskId, fate.teardown);
    }
    if (state.activeIntegrator) sayHooks(state.activeIntegrator.taskId, teardownWorktree({ worktree: root, setup: config.worktreeSetup }));
    return fates;
  };
  onSignal = (signal) => {
    if (exiting) return;
    exiting = true;
    runStop.stopped(STOP_KINDS.signal, signal);
    const building = [...activeBuilders.keys()];
    killLanes();
    for (const taskId of building) {
      try {
        const { keptBranch, worktree } = state.tasks[taskId] ?? {};
        const head = keptBranch && existsSync(worktree ?? "") ? run("git rev-parse HEAD", { cwd: worktree }).stdout.trim() : null;
        if (head && head === keptBranch.baseSha) returnBranchToKeptTip(taskId);
      } catch {}
    }
    if (state.activeIntegrator?.integrationBase)
      try {
        restoreMain(root, state.activeIntegrator.integrationBase);
      } catch {}
    dashboardProcess?.stop();
    state.dashboard = null;
    clearDashboardSkipped();
    saveState(state);
    release();
    process.exit(130);
  };
  try {
    dashboardProcess = await startDashboard({
      root,
      logPath: dashboardLogPath,
      previousPid: state.dashboard?.managed ? state.dashboard.pid : null,
    });
    state.dashboard = {
      pid: dashboardProcess.pid,
      port: dashboardProcess.port,
      managed: !dashboardProcess.reused || dashboardProcess.recovered,
      reused: dashboardProcess.reused,
      startedAt: new Date().toISOString(),
    };
    clearDashboardSkipped();
    saveState(state);
    say(
      `AUTO: dashboard ${dashboardProcess.reused ? "ready" : "started"} at ${dashboardProcess.url} (pid ${dashboardProcess.pid}).`,
    );
  } catch (error) {
    const log = error.logPath ? "" : ` Dashboard log: ${dashboardLogPath}.`;
    say(`AUTO: warning: the dashboard did not start; carrying on without it. ${error.message}${log}`);
    dashboardProcess = null;
    state.dashboard = null;
    state.dashboardSkipped = { at: new Date().toISOString(), reason: error.message };
    saveState(state);
    noDashboardRecord(recordNoDashboard);
  }

  {
    const routed = await routeTasks({
      tasks: laneTasks(dag, state, explicitTaskId),
      epic,
      state,
      key: jevKey,
      fetchImpl: jevFetch,
      timeoutMs: jevTimeoutMs,
    });
    if (routed.skipped) say(`AUTO: tier router skipped: ${routed.skipped}; every lane builds as it did before routing.`);
    for (const [id, decision] of Object.entries(routed.decisions ?? {}))
      say(`AUTO: tier router: ${id} is ${decision.tier} (${decision.reason}).`);
    if (routed.reused && !routed.asked && !routed.skipped)
      say(`AUTO: tier router: reusing the stored routing decision for ${routed.reused} task(s).`);
    saveState(state);
  }
  const quietHost = (options) => waitForQuietHost({
    ...options, ...(hostLoad ? { load: hostLoad } : {}), ...(quietPollMs ? { pollMs: quietPollMs } : {}),
  });
  const totalGateWait = (wait) => {
    recordGateWait(state, wait);
    saveState(state);
  };
  try {
    appendLaunchRow({ root, dag, config, release: { task: explicitTaskId, accept }, forecast, state, say });
    const baselineChecks = baselineCommands(config);
    const baselineTimeoutMs = config.baselineTimeoutMs ?? DEFAULT_BASELINE_TIMEOUT_MS;
    const toolchain = toolchainVersions({ cwd: root });
    const baselineKey = { headSha: headSha(root), commands: baselineChecks, toolchain };
    const fixGate = readCloseoutGate(root, normalizeId(dag.epic?.id ?? null));
    const greensForTheseChecks = [
      state.lastGreenBaseline && { ...state.lastGreenBaseline, source: "baseline" },
      fixGate?.status === "passed" && fixGate.fixSha
        && { headSha: fixGate.fixSha, commands: fixGate.checks, toolchain: fixGate.toolchain, at: fixGate.ranAt ?? null, source: "fix gate" },
    ].filter(Boolean)
      .filter((record) => JSON.stringify(record.commands ?? null) === JSON.stringify(baselineChecks))
      .sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
    const greens = greensForTheseChecks.filter((record) => sameToolchain(record.toolchain, toolchain));
    if (!greens.length && greensForTheseChecks.length) {
      const [stale] = greensForTheseChecks;
      say(`AUTO: not reusing the green baseline at ${String(stale.headSha).slice(0, 12)}: ${describeToolchainChange(stale.toolchain, toolchain)}.`);
    }
    const integratedMerges = new Map(Object.entries(state.tasks ?? {})
      .filter(([, task]) => task?.lifecycle === "passed" && task.integratedHead)
      .map(([id, task]) => [task.integratedHead, id]));
    let mergesSinceGreen = [];
    const greenRecord = greens.find((record) => sameGreenBaseline(record, baselineKey, (from, to) => {
      if (onlyStatusFlushSince(root, from, to, isBaselineInertPath)) return true;
      const merges = onlyIntegratedMergesSince(root, from, to, integratedMerges, isBaselineInertPath);
      if (merges) mergesSinceGreen = merges;
      return Boolean(merges);
    })) ?? null;
    const findSharedGreen = () => {
      const green = sharedGreenBaseline({
        root, sha: baselineKey.headSha, commands: baselineChecks, toolchain, say: (line) => say(`AUTO: ${line}`),
      });
      if (green) say(`AUTO: baseline check skipped — these ${baselineChecks.length} command(s) passed at ${baselineKey.headSha.slice(0, 12)} on ${green.at} on a ${green.machine} machine.`);
      return green;
    };
    const sharedGreen = greenRecord ? null : findSharedGreen();
    const baselineSkipped = Boolean(greenRecord || sharedGreen);
    if (greenRecord) {
      const green = greenRecord.headSha;
      const since = mergesSinceGreen.length
        ? `only integrated task merges (${mergesSinceGreen.join(", ")}) and the runner's status commits have landed since`
        : "only the runner's status commits have landed since";
      say(`AUTO: baseline check skipped — ${greenRecord.source === "fix gate" ? "the closeout fix gate" : "it"} went green at ${green.slice(0, 12)} with these ${baselineChecks.length} command(s) on ${greenRecord.at ?? "an earlier start"}, and neither has changed${green === baselineKey.headSha ? "" : ` (${since}, up to ${baselineKey.headSha.slice(0, 12)})`}.`);
    }
    const skipUnaffected = checkGroupSkip({
      root, config, gate: "baseline", base: baselineSkipped || redOutweighsBaseline(fixGate, greens[0]) ? null : greens[0]?.headSha, head: baselineKey.headSha, since: "the green baseline", say,
    });
    const quietBaselineHost = () => quietHost({ threshold: quietHostLoad(config), kind: "baseline", say });
    let baselineAttempts = 0;
    const runBaselineGate = baselineGate ?? ((redBefore = []) => withGateLock(
      { root, config, epic: normalizeId(dag.epic?.id ?? null), kind: "baseline", say },
      async ({ lockWaitS }) => {
        const greenWhileWaiting = lockWaitS ? findSharedGreen() : null;
        if (greenWhileWaiting) {
          totalGateWait({ lockWaitS });
          return { ok: true, greenWhileWaiting };
        }
        const quietWaitS = await quietBaselineHost();
        totalGateWait({ lockWaitS, quietWaitS });
        const gate = { root, kind: "baseline", commands: baselineChecks, toolchain, lockWaitS, quietWaitS, say };
        const recheckLoad = async (command) => {
          if (!redBefore.includes(command)) return;
          const waitedS = await quietBaselineHost();
          totalGateWait({ quietWaitS: waitedS, newGate: gate.lockWaitS + gate.quietWaitS === 0 });
          gate.quietWaitS += waitedS;
        };
        baselineAttempts += 1;
        say(`AUTO: baseline attempt ${baselineAttempts} at ${headSha(root)?.slice(0, 12) ?? "an unknown head"}: ${baselineChecks.length} check(s), each stopped after ${baselineTimeoutMs / 1000}s (baselineTimeoutMs).`);
        return recordGate(gate, () => runBaselineChecks({
          commands: baselineChecks,
          cwd: root,
          timeoutMs: baselineTimeoutMs,
          say,
          skip: skipUnaffected,
          runAll: true,
          beforeCheck: recheckLoad,
        }));
      }));
    if (!greenRecord && baselineChecks.length) {
      const infisical = infisicalNow();
      if (infisical) {
        say(`AUTO: ${infisical}`);
        say("AUTO: baseline gate not run; no builders were spawned.");
        runStop.stopped(STOP_KINDS.refused, infisical);
        exitBeforeScheduler();
        return 1;
      }
    }
    if (sharedGreen) {
      state.lastGreenBaseline = { ...baselineKey, at: sharedGreen.at };
      saveState(state);
    }
    let baselineFailure = baselineSkipped ? { ok: true } : await runBaselineGate();
    if (!baselineFailure.ok) {
      const changedFiles = epicChangedFiles(root, epicBase ?? "main");
      const reds = baselineFailures(baselineFailure).map(({ command, result }) => ({
        command,
        result,
        reading: classifyGateFailure({
          output: `${result.stdout ?? ""}${result.stderr ?? ""}`, timedOut: Boolean(result.timedOut), changedFiles,
        }),
      }));
      if (reds.every(({ reading }) => earnsGateRerun(reading))) {
        const reruns = reds.map(({ command, result, reading }) => recordGateRerun(state, {
          kind: "baseline", at: new Date().toISOString(), headSha: baselineKey.headSha, command,
          firstExitCode: result.status ?? null, ...reading, passed: null,
        }));
        saveState(state);
        say(`AUTO: baseline check failed on the environment, not the code — ${reds.flatMap(({ reading }) => reading.evidence).join("; ")}. Rerunning the baseline once on the same tree.`);
        baselineFailure = await runBaselineGate(reds.map(({ command }) => command));
        const headMoved = headSha(root) !== baselineKey.headSha;
        if (baselineFailure.ok && headMoved) {
          baselineFailure = {
            ok: false,
            command: "(baseline rerun)",
            result: { stdout: "", stderr: `the head moved from ${baselineKey.headSha} to ${headSha(root)} during the rerun; its green is not this tree's.` },
          };
        }
        const redAgain = baselineFailures(baselineFailure).map(({ command }) => command);
        for (const rerun of reruns) rerun.passed = !headMoved && !redAgain.includes(rerun.command);
        saveState(state);
        say(baselineFailure.ok
          ? "AUTO: baseline rerun passed on the same tree; scheduling."
          : "AUTO: baseline rerun failed again on the same tree; halting.");
      }
    }
    if (!baselineSkipped && !baselineFailure.greenWhileWaiting) {
      const { ok, skipped } = baselineFailure;
      recordBaseline({
        root, sha: baselineKey.headSha, commands: baselineChecks, toolchain, skipped,
        results: ok ? [{ ok }] : baselineFailures(baselineFailure).map(({ result }) => ({ ok, code: result?.status, timedOut: result?.timedOut })),
        say: (line) => say(`AUTO: ${line}`),
      });
    }
    if (baselineFailure.ok && !baselineSkipped && baselineKey.headSha) {
      state.lastGreenBaseline = {
        ...baselineKey,
        at: baselineFailure.greenWhileWaiting?.at ?? new Date().toISOString(),
        ...(baselineFailure.skipped?.length ? { skipped: baselineFailure.skipped } : {}),
      };
      saveState(state);
    }
    if (!baselineFailure.ok) {
      say(renderRedBaseline({ gate: baselineFailure, headSha: baselineKey.headSha, timeoutMs: baselineTimeoutMs }));
      runStop.stopped(STOP_KINDS.redGate, `baseline: ${baselineFailures(baselineFailure).map(({ command }) => command).join(", ")}`);
      exitBeforeScheduler();
      return 1;
    }
  } catch (error) {
    exitBeforeScheduler();
    throw error;
  }

  state.pendingStatusUpdates ??= {};
  const queueStatus = (task, status) => {
    state.pendingStatusUpdates[task.id] = status;
  };
  let ledgerCheckFailing = false;
  const ledgerDirty = () => {
    if (!existsSync(resolve(root, LEDGER_RELATIVE))) return false;
    const status = run(`git status --porcelain -z --ignored -- ${shellQuote(LEDGER_RELATIVE)}`, {
      cwd: root,
    });
    if (status.error) {
      if (!ledgerCheckFailing)
        say(`AUTO: could not check the epic ledger (${status.stderr.trim()}); retrying every turn until it clears.`);
      ledgerCheckFailing = true;
      return false;
    }
    ledgerCheckFailing = false;
    return status.stdout.trim() !== "";
  };
  const postUnrecordedVerdict = (verdict, refused) => {
    const issue = verdict.taskId ?? supervisorEpic()?.id;
    if (!supervisorEpic() || !/^\d+$/.test(String(issue ?? ""))) {
      say("AUTO: WARN the supervisor's answer has no issue to go on; it is only in this log.");
      return;
    }
    let problem;
    try {
      const path = resolve(afkDir, "supervisor", `issue-${issue}-comment.md`);
      atomicWrite(path, renderUnrecordedVerdict(verdict, refused));
      const posted = commentOnIssue({ number: String(issue), path, cwd: root });
      if (posted?.status === 0) {
        say(`AUTO: supervisor's answer posted on issue #${issue}.`);
        return;
      }
      problem = posted?.stderr;
    } catch (error) {
      problem = error.message;
    }
    say(`AUTO: WARN could not post the supervisor's answer on issue #${issue} — ${String(problem || "gh gave no reason").trim().slice(0, 400)}`);
  };
  const recordSupervisorFindings = () => {
    const pending = state.pendingLedgerEntries ?? [];
    if (!pending.length) return;
    state.pendingLedgerEntries = [];
    for (const { entry, verdict } of pending) {
      const { applies_to: appliesTo, ...fields } = entry;
      try {
        const { id } = addEntry(root, { ...fields, appliesTo, onlyIfNew: true });
        say(`AUTO: supervisor's finding is ledger entry #${id}.`);
      } catch (error) {
        const refusal = { command: "ledger", why: error.message, args: entry };
        say(`AUTO: WARN could not record the supervisor's ledger entry — ${refusal.why}; proposed arguments: ${proposedArgs(refusal)}`);
        postUnrecordedVerdict(verdict, [refusal]);
      }
    }
    saveState(state);
  };
  const flushStatuses = () => {
    const updates = Object.entries(state.pendingStatusUpdates ?? {});
    if (!activeIntegrator) recordSupervisorFindings();
    const ledgerPending = ledgerDirty();
    if (!updates.length && !ledgerPending) return;
    if (activeIntegrator)
      throw new Error("Refusing to mutate main while an integration is active.");
    const files = [];
    if (updates.length) files.push(writeProgress(root, dag, state));
    if (files.length) {
      const add = run(`git add -- ${files.map(shellQuote).join(" ")}`, {
        cwd: root,
      });
      if (add.status !== 0)
        throw new Error(`Cannot stage runner status: ${add.stderr}`);
    }
    if (ledgerPending) {
      const addLedger = run(`git add -f -- ${shellQuote(LEDGER_RELATIVE)}`, {
        cwd: root,
      });
      if (addLedger.status !== 0)
        throw new Error(`Cannot stage the epic ledger: ${addLedger.stderr}`);
    }
    if (run("git diff --cached --quiet", { cwd: root }).status !== 0) {
      const label = updates.length
        ? `update task status (${updates.map(([id, status]) => `${id} ${status === "passed" && state.tasks[id]?.landedBy ? LANDED_STATUS : status}`).join(", ")})`
        : "record ledger entries";
      const commit = run(
        `git commit --no-verify -m ${shellQuote(`afk: ${label}`)}`,
        { cwd: root },
      );
      if (commit.status !== 0)
        throw new Error(`Cannot commit runner status: ${commit.stderr}`);
    }
    state.pendingStatusUpdates = {};
    saveState(state);
  };
  const reconcileDerivedLifecycles = () => {
    for (const move of deriveBlocked(dag, state)) {
      const task = dag.tasks.find((candidate) => candidate.id === move.id);
      queueStatus(task, move.lifecycle);
      say(move.lifecycle === "blocked"
        ? `AUTO: ${move.id} blocked because dependency ${move.blocker} cannot pass.`
        : `AUTO: ${move.id} is no longer blocked — every dependency it was waiting on has passed.`);
    }
    for (const id of resolveGateAfterTasks(dag, state)) {
      const task = dag.tasks.find((candidate) => candidate.id === id);
      queueStatus(task, AWAITING_ACCEPTANCE);
      say(
        `AUTO: ${id} is a \`gate: after\` acceptance gate — no lane, no builder. It is now awaiting_acceptance; release it with --accept=${id}.`,
      );
    }
  };

  const recordUnpassedSecretScan = (dispatched, verification) => {
    const secretScan = unpassedSecretScan(verification?.checks, dispatched.unpassedSecretScan);
    if (secretScan) dispatched.unpassedSecretScan = secretScan;
    else delete dispatched.unpassedSecretScan;
    return secretScan;
  };
  const saveAttempt = (taskId, result) => {
    const taskRuntime = state.tasks[taskId];
    const dispatched = taskRuntime.builderRuns?.at(-1);
    if (!dispatched || !taskRuntime.baseSha || !existsSync(taskRuntime.worktree ?? "")) return null;
    const secretScan = recordUnpassedSecretScan(dispatched, result?.verification);
    dispatched.saved = saveUnverifiedAttempt({
      worktree: taskRuntime.worktree,
      baseSha: taskRuntime.baseSha,
      epicId: normalizeId(dag.epic?.id ?? null),
      id: taskId,
      attempt: dispatched.attempt,
      dispatch: dispatched.dispatch,
      startsRetry: isFinishedWorkWithAFailedCheck(result),
    });
    if (dispatched.saved) {
      say(`AUTO: saved builder ${taskId} attempt ${dispatched.attempt}'s work, unverified, as ${dispatched.saved.ref} (${dispatched.saved.sha.slice(0, 8)}).`);
      if (secretScan) dispatched.saved.unpassedSecretScan = secretScan;
      if (secretScan && pr === PR_EACH) say(`AUTO: did not push ${dispatched.saved.ref} to origin, so only this machine has it: the secret scan \`${secretScan}\` has not passed on this work, and a push would publish what it found.`);
      const pushProblem = pr === PR_EACH && !secretScan ? pushSavedAttempt({ root, saved: dispatched.saved }) : null;
      if (pushProblem) say(`AUTO: could not push ${dispatched.saved.ref} to origin, so only this machine has it: ${pushProblem}`);
    }
    return dispatched.saved;
  };
  const saveAttemptOrKeepLane = (taskId, result = null) => {
    try {
      saveAttempt(taskId, result);
      return true;
    } catch (error) {
      failLaneOnFullDisk(taskId, error, "saving its work, so its worktree was not reset");
      return false;
    }
  };
  const lastAttemptIsUnsaved = (taskRuntime) => {
    const dispatched = taskRuntime.builderRuns?.at(-1);
    return Boolean(dispatched) && dispatched.saved === undefined;
  };

  const rememberSession = (taskRuntime, resume = null) => {
    delete taskRuntime.resumeSessionId;
    delete taskRuntime.resumeLane;
    if (!resume) return;
    const { sessionId, ...lane } = resume;
    Object.assign(taskRuntime, { resumeSessionId: sessionId, resumeLane: lane });
  };
  const canResumeLane = (taskId) => {
    const taskRuntime = state.tasks[taskId];
    const worktree = taskWorktree(root, taskId);
    return Boolean(taskRuntime.baseSha) && taskRuntime.worktree === worktree && existsSync(worktree)
      && canResumeSession(config, taskRuntime.resumeLane?.agent?.backend)
      && run("git branch --show-current", { cwd: worktree }).stdout.trim() === taskBranch(taskId);
  };
  const LANE = { RESUME: "resume", FRESH: "fresh", STOPPED: "stopped" };
  const prepareResume = (task) => {
    const taskRuntime = state.tasks[task.id];
    if (!taskRuntime?.resumeSessionId) return LANE.FRESH;
    if (!canResumeLane(task.id)) {
      say(`AUTO: cannot resume builder ${task.id}'s session ${taskRuntime.resumeSessionId}: its worktree is gone or changed, or this run does not use Claude directly. Starting a fresh builder.`);
      rememberSession(taskRuntime);
      return LANE.FRESH;
    }
    try {
      createTaskWorktree({ root, id: task.id, baseSha: taskRuntime.baseSha, setup: config.worktreeSetup });
      return LANE.RESUME;
    } catch (error) {
      if (isDiskFull(error)) {
        failLaneOnFullDisk(task.id, error, "worktree bootstrap");
        return LANE.STOPPED;
      }
      say(`AUTO: worktree setup failed on builder ${task.id}'s kept worktree — ${error.message}. Starting a fresh builder.`);
      if (lastAttemptIsUnsaved(taskRuntime) && !saveAttemptOrKeepLane(task.id)) return LANE.STOPPED;
      rememberSession(taskRuntime);
      return resetForRetry(task.id, taskRuntime) ? LANE.FRESH : LANE.STOPPED;
    }
  };
  const resumedRoute = ({ agent, backendFallbackReason }) => ({
    backend: agent.backend,
    model: agent.model,
    reasoningEffort: agent.reasoningEffort,
    reason: backendFallbackReason ?? "resumes its session after the limit",
    fallback: Boolean(backendFallbackReason),
  });

  const launchBuilder = (task, startGate = null, dispatchFallback = null, resolved = null, resuming = false) => {
    const taskRuntime = (state.tasks[task.id] ??= {
      lifecycle: "pending",
      builderAttempt: 0,
      integrationAttempt: 0,
    });
    const resume = resuming ? { ...taskRuntime.resumeLane, sessionId: taskRuntime.resumeSessionId } : null;
    const savedAttempt = resume ? null : taskRuntime.retryFrom ?? null;
    const baseSha = (resume ? taskRuntime.baseSha : savedAttempt?.baseSha)
      ?? state.activeIntegrator?.integrationBase ?? currentBaseSha(root, baseBranch);
    const branch = taskBranch(task.id);
    const worktree = taskWorktree(root, task.id);
    const setup = config.worktreeSetup;
    if (!resume && lastAttemptIsUnsaved(taskRuntime) && !saveAttemptOrKeepLane(task.id)) return;
    try {
      if (!resume && (savedAttempt || existsSync(worktree) || branchExists(root, branch))) {
        createTaskWorktree({ root, id: task.id, baseSha, setup });
        resetTaskWorktree({ worktree, baseSha: savedAttempt?.sha ?? baseSha, root, setup });
      } else if (!resume) {
        const lane = createTaskWorktree({ root, id: task.id, baseSha, setup });
        const bootstrapped = [
          ...lane.setup.linked.map((entry) => `linked ${entry}`),
          ...lane.setup.copied.map((entry) => `copied ${entry}`),
          ...lane.setup.ran.map((command) => `ran ${command}`),
        ];
        if (bootstrapped.length)
          say(`AUTO: bootstrapped worktree ${task.id} — ${bootstrapped.join(", ")}.`);
      }
    } catch (error) {
      if (!isDiskFull(error)) throw error;
      failLaneOnFullDisk(task.id, error, "worktree bootstrap");
      return;
    }
    taskRuntime.builderAttempt = (taskRuntime.builderAttempt ?? 0) + 1;
    taskRuntime.builderDispatchAttempt = (taskRuntime.builderDispatchAttempt ?? 0) + 1;
    const dispatchAttempt = taskRuntime.builderDispatchAttempt;
    const route = resume ? resumedRoute(resume) : builderRoute(resolved ?? state.builderRouting?.assignments?.[task.id], {
      fallbackReason: dispatchFallback ?? taskRuntime.codexFallbackReason ?? null,
    });
    const asked = roleAgent(roleFor("implementer"), config, route?.backend);
    const interruptedTier = resume ? taskRuntime.builderRuns?.at(-1)?.tier : null;
    const heldScan = savedAttempt?.unpassedSecretScan
      ?? (resume || savedAttempt?.branch ? taskRuntime.builderRuns?.at(-1)?.unpassedSecretScan : null);
    (taskRuntime.builderRuns ??= []).push({
      attempt: taskRuntime.builderAttempt,
      dispatch: dispatchAttempt,
      backend: route?.backend ?? asked.backend ?? resolveBackend(),
      model: route?.model ?? asked.model ?? null,
      reason: route?.reason ?? null,
      ...(resolved?.tier ? { tier: route?.fallback ? "critical" : resolved.tier } : {}),
      ...(heldScan ? { unpassedSecretScan: heldScan } : {}),
      ...(interruptedTier ? { tier: interruptedTier } : {}),
      outcome: null,
    });
    Object.assign(taskRuntime, {
      lifecycle: "running",
      branch,
      worktree,
      baseSha,
      retryAt: null,
      pid: null,
      timedOut: false,
    });
    state.activeWorkers[task.id] = {
      taskId: task.id,
      pid: null,
      branch,
      worktree,
      baseSha,
      attempt: taskRuntime.builderAttempt,
      dispatchAttempt,
    };
    if (admission.enabled) state.activeWorkers[task.id].laneFile = registerLane({ project: basename(root), epic: dag.epic?.id ?? null, taskId: task.id });
    saveState(state);
    const current = taskRuntime.builderRuns.at(-1);
    say(
      `AUTO: builder ${task.id} attempt ${taskRuntime.builderAttempt} started${route ? ` on ${current.backend}/${current.model ?? "default"}${route.reason ? ` (${route.reason})` : ""}` : ""} at ${baseSha.slice(0, 8)} in ${worktree}${savedAttempt ? `, from ${savedAttempt.branch ? `the kept branch at ${savedAttempt.sha.slice(0, 8)}` : `attempt ${savedAttempt.attempt}'s saved work`}` : ""}${resume ? `, resuming session ${resume.sessionId} on its kept worktree` : ""}.`,
    );
    const promise = builder({
      root,
      config,
      task,
      worktree,
      branch,
      baseSha,
      attempt: taskRuntime.builderAttempt,
      ...(route ? {
        backend: route.backend,
        model: route.model,
        reasoningEffort: route.reasoningEffort,
        backendFallbackReason: route.fallback ? route.reason : null,
      } : {}),
      customInstructions,
      ledgerNotes: ledgerFor(task.id),
      startGate,
      ...(resume ? { resume } : {}),
      priorAttempts: resume ? null : priorAttemptsFor({
        root,
        taskId: task.id,
        attempt: taskRuntime.builderAttempt,
        savedAttempt,
      }),
      savedAttempt,
      say,
      onPid: (pid) => {
        recordWorkerPid(state, task.id, pid);
        saveState(state);
      },
    }).then(
      (result) => ({ type: "builder", taskId: task.id, result }),
      (error) => {
        if (!isDiskFull(error)) throw error;
        return { type: "builder", taskId: task.id, diskFullError: error };
      },
    );
    activeBuilders.set(task.id, promise);
  };

  const probingTasks = new Set();
  const withProbeReservations = (current) => probingTasks.size
    ? {
        ...current,
        activeWorkers: {
          ...current.activeWorkers,
          ...Object.fromEntries([...probingTasks].map((id) => [id, { taskId: id, pid: null, probing: true }])),
        },
        tasks: {
          ...current.tasks,
          ...Object.fromEntries([...probingTasks].map((id) => [id, { ...current.tasks[id], lifecycle: "running" }])),
        },
      }
    : current;

  const escalation = (taskRuntime) => (taskRuntime?.builderAttempt ?? 0) >= 1
    ? `routine task's retry runs on critical (attempt ${taskRuntime.builderAttempt + 1})`
    : null;

  const prepareRoutine = (task, startGate) => {
    probingTasks.add(task.id);
    const probe = (async () => {
      let quota;
      try {
        quota = await providerQuotaProbe();
      } catch (error) {
        const reason = `quota probe failed: ${error.message}`;
        quota = { claude: { allowed: false, reason }, codex: { allowed: false, reason } };
      }
      probingTasks.delete(task.id);
      activeBuilders.delete(task.id);
      if (halted) return { type: "dispatch" };
      const resolved = tierDispatch("routine", tiers, { quota });
      if (resolved.tier !== "routine") say(`AUTO: ${task.id}: ${resolved.reason}.`);
      launchBuilder(task, resolved.preferredBackend === "codex" ? null : startGate, null, resolved);
      return { type: "dispatch" };
    })();
    activeBuilders.set(task.id, probe);
  };

  const prepareBuilder = (task, startGate = null) => {
    const lane = prepareResume(task);
    if (lane === LANE.STOPPED) return;
    if (lane === LANE.RESUME) {
      launchBuilder(task, startGate, null, null, true);
      return;
    }
    const taskRuntime = state.tasks[task.id];
    const assignment = state.builderRouting?.assignments?.[task.id];
    let resolved = null;
    if (assignment?.tier) {
      const escalate = assignment.tier === "routine" ? escalation(taskRuntime) : null;
      if (assignment.tier === "routine" && !escalate) {
        prepareRoutine(task, startGate);
        return;
      }
      resolved = { ...tierDispatch(assignment.tier, tiers, { escalate }), ...(assignment.tier === "critical" ? { reason: assignment.reason } : {}) };
    }
    const route = builderRoute(resolved ?? assignment, {
      fallbackReason: taskRuntime?.codexFallbackReason ?? null,
    });
    if (route?.backend !== "codex") {
      launchBuilder(task, startGate, null, resolved);
      return;
    }
    probingTasks.add(task.id);
    const probe = (async () => {
      let quota;
      try {
        quota = await quotaProbe();
      } catch (error) {
        quota = { allowed: false, reason: `quota probe failed: ${error.message}` };
      }
      probingTasks.delete(task.id);
      activeBuilders.delete(task.id);
      if (halted) return { type: "dispatch" };
      const allowed = quota?.allowed === true;
      const reason = allowed ? null : `${quota?.reason ?? "quota read returned nothing"}; this dispatch only`;
      if (!allowed) say(`AUTO: ${reason}; dispatching ${task.id} on Claude.`);
      launchBuilder(task, startGate, reason, resolved);
      return { type: "dispatch" };
    })();
    activeBuilders.set(task.id, probe);
  };

  const launchBatch = (tasks) => {
    const [leader, ...followers] = tasks;
    if (!leader) return;
    const since = Date.now();
    prepareBuilder(leader);
    const leaderDone = activeBuilders.get(leader.id);
    const leaderOnClaude = !probingTasks.has(leader.id)
      && state.tasks[leader.id]?.builderRuns?.at(-1)?.backend === "claude";
    const gate = followers.length && leaderDone && leaderOnClaude
      ? staggerGate({
          responded: () => laneResponded({
            runDir: builderRunDir(root, leader.id, state.tasks[leader.id].builderAttempt),
            worktree: state.tasks[leader.id].worktree,
            since,
          }),
          leaderDone,
        })
      : null;
    if (gate) say(`AUTO: staggering ${followers.length} lane(s) behind ${leader.id} until its first response (at most ${STAGGER_MAX_WAIT_MS / 1000}s).`);
    for (const task of followers)
      prepareBuilder(task, builderRoute(state.builderRouting?.assignments?.[task.id])?.backend === "codex" ? null : gate);
  };

  const ledgerFor = (taskId) => {
    try {
      return renderLedgerForPrompt(readLedger(root).entries, taskId);
    } catch (error) {
      say(`AUTO: could not read the epic ledger; lane ${taskId} starts without it — ${error.message}`);
      return null;
    }
  };

  let consecutiveFailures = 0;
  let infraFailures = 0;
  const recentFailures = [];
  let halted = null;
  let gatedReady = [];
  let infisicalHalt = false;
  const recordOutcome = (taskId, terminal, durationMs, facts = {}) => {
    if (!terminal) {
      consecutiveFailures = 0;
      infraFailures = 0;
      recentFailures.length = 0;
      return null;
    }
    recentFailures.push({ taskId, durationMs, ...facts });
    if (facts.neverReachedApi) infraFailures += 1;
    else consecutiveFailures += 1;
    if (halted) return null;
    const call = breakerVerdict({ recentFailures, consecutiveFailures, infraFailures });
    if (!call) return null;
    if (call.kind === "cluster") {
      halted = `${recentFailures.length} tasks failed in under ${INFRA_FAILURE_MS / 1000}s each (latest ${taskId})`;
      say(
        `AUTO: looks like infra, not tickets — ${recentFailures.length} unrelated tasks failed near-instantly and uniformly. Check auth/env (\`${auth.login}\`, required secrets). The tickets are left unmarked; scheduling no further builders.`,
      );
      return "infra";
    }
    if (call.kind === "harness") {
      halted = `${infraFailures} lanes never reached the API (latest ${taskId})`;
      say(
        `AUTO: ${halted}. Nothing is reaching the model, so none of this is about the tickets. Check auth/env (\`${auth.login}\`, required secrets). The tickets are left unmarked; scheduling no further builders.`,
      );
      return "infra";
    }
    halted = `${consecutiveFailures} tasks failed in a row (latest ${taskId})`;
    say(
      `AUTO: ${halted}. Likely a shared cause, not the tasks. Scheduling no further builders; draining what is in flight.`,
    );
    return "tasks";
  };

  const SUPERVISOR_WALL_MS = 240_000 + SUPERVISOR_RETRY_TIMEOUT_MS;
  const supervisorMode =
    process.env.AFK_SUPERVISOR
    ?? (config.supervisor === false ? "off" : config.supervisor?.consult)
    ?? "auto";
  let supervisorModule;
  const loadSupervisor = () => {
    supervisorModule ??= (supervisor
      ? Promise.resolve(supervisor)
      : import("./supervisor.mjs")
    ).then((module) => module, () => null);
    return supervisorModule;
  };
  const runSnapshot = () => {
    try {
      return {
        tasks: Object.fromEntries(
          dag.tasks.map((task) => [task.id, lifecycleOf(task, state)]),
        ),
        inFlight: [...activeBuilders.keys()],
        integrating: state.activeIntegrator?.taskId ?? null,
        integrationQueue: [...(state.integrationQueue ?? [])],
      };
    } catch {
      return null;
    }
  };
  const supervisorEpic = () => {
    const value = state.epic ?? dag.epic ?? null;
    if (!value) return null;
    return typeof value === "object" ? value : { id: value, title: null };
  };
  const recordSalvage = (decision) => {
    const taskId = decision.evidence?.taskId ?? null;
    const taskRuntime = taskId ? state.tasks?.[taskId] : null;
    const worktree = taskRuntime?.worktree ?? null;
    if (!worktree || !existsSync(worktree)) return false;
    let paths = [];
    try {
      paths = changedPaths(worktree).filter((file) => !isBookkeeping(file, config));
    } catch (error) {
      say(`AUTO: could not read lane ${taskId}'s worktree status — ${error.message}`);
    }
    (state.salvage ??= {})[taskId] = {
      at: new Date().toISOString(),
      worktree,
      branch: taskRuntime.branch ?? null,
      paths,
      why: decision.answer ?? decision.reasoning ?? null,
    };
    say(
      `AUTO: supervisor recommends SALVAGING lane ${taskId}. Its work is uncommitted in ${worktree}`
      + `${paths.length ? ` — ${paths.join(", ")}` : " (nothing uncommitted there)"}.`
      + " The worktree is retained; nothing is committed, merged or PR'd for you.",
    );
    return true;
  };

  let supervisorChain = Promise.resolve();
  let blockedSupervisorPending = false;
  const observe = (event, context) => {
    if (event === "onLaneBlocked") blockedSupervisorPending = true;
    if (supervisorMode === "off") return supervisorChain;
    supervisorChain = supervisorChain.then(async () => {
      const s = await loadSupervisor();
      if (typeof s?.[event] !== "function") return;
      let timer;
      const decision = await Promise.race([
        s[event]({ root, config, consult: supervisorMode, ...context }),
        new Promise((resolveRace) => {
          timer = setTimeout(() => resolveRace(null), SUPERVISOR_WALL_MS);
          timer.unref?.();
        }),
      ]);
      clearTimeout(timer);
      if (!decision) {
        say(`AUTO: supervisor (${event}) did not answer within ${SUPERVISOR_WALL_MS / 1000}s; ignored.`);
        return;
      }
      if (!decision.reused) sayModelSwitch(`supervisor (${event})`, decision.modelCheck);
      const taskId = decision.evidence?.taskId ?? context.taskId ?? null;
      const taskRuntime = taskId ? state.tasks?.[taskId] : null;
      const interpretedLifecycle = typeof s.supervisorLifecycle === "function"
        ? s.supervisorLifecycle(decision, taskRuntime?.lifecycle)
        : decision.lifecycle;
      let lifecycleChanged = false;
      if (taskRuntime?.lifecycle === "blocked" && interpretedLifecycle === "no-op") {
        taskRuntime.lifecycle = "no-op";
        const task = dag.tasks.find((candidate) => candidate.id === taskId);
        if (task) queueStatus(task, "no-op");
        lifecycleChanged = true;
        say(`AUTO: supervisor confirmed ${taskId} is a no-op; recorded terminal no-op.`);
      }
      const note = s.supervisorNotification(decision);
      if (note) notify(note.title, note.message, decision.event, decision.evidence?.taskId ?? null);
      const { commands, refused } = s.supervisorCommands(decision, { dagPath });
      say(
        `AUTO: supervisor (${event}) — \`${decision.classification}\` (${decision.confidence}), recommends \`${decision.recommendation}\`.`,
      );
      if (decision.answer) say(`AUTO: supervisor says: ${decision.answer}`);
      if (decision.reprompted && !decision.reused) {
        say(`AUTO: supervisor was asked once to correct ${decision.reprompted.actions.map((name) => `\`${name}\``).join(", ")}${decision.reprompted.answered ? "" : "; it gave no usable answer"}.`);
      }
      const verdict = {
        taskId,
        event: decision.event ?? event,
        classification: decision.classification,
        confidence: decision.confidence,
        recommendation: decision.recommendation,
        answer: decision.answer,
        reasoning: decision.reasoning,
      };
      const findings = commands.filter((entry) => entry.ledgerEntry);
      const proposals = commands.filter((entry) => !entry.ledgerEntry);
      if (findings.length) {
        state.pendingLedgerEntries = [
          ...(state.pendingLedgerEntries ?? []),
          ...findings.map((entry) => ({ entry: entry.ledgerEntry, verdict })),
        ];
        say(`AUTO: supervisor adds ${findings.length} finding(s) to the epic ledger, written once no integration is running.`);
      }
      for (const entry of proposals) {
        say(`AUTO: supervisor proposes \`afk ${entry.argv.join(" ")}\`${entry.why ? ` — ${entry.why}` : ""} (advisory; not run).`);
      }
      const record = supervisorRecord(decision, proposals, {
        taskLifecycle: state.tasks?.[taskId]?.lifecycle ?? null,
        runLifecycles: taskId ? null : runSnapshot()?.tasks ?? null,
      });
      if (record) {
        state.supervisor = record;
        const appended = appendSupervisorObservation(state.supervisorLog, record);
        state.supervisorLog = appended.list;
        if (appended.dropped)
          say(
            `AUTO: supervisor log is at its ${SUPERVISOR_LOG_MAX}-record cap; dropped the ${appended.dropped} oldest observation(s). The full transcripts are under .afk/supervisor/.`,
          );
      }
      const salvaged = decision.recommendation === "salvage" && recordSalvage(decision);
      if (record || salvaged || lifecycleChanged || findings.length) saveState(state);
      for (const entry of refused) {
        say(`AUTO: WARN supervisor asked for \`${entry.command}\` — refused: ${entry.why}; proposed arguments: ${proposedArgs(entry)}`);
      }
      const unrecorded = refused.filter((entry) => entry.malformed);
      if (unrecorded.length && !decision.reused) postUnrecordedVerdict(verdict, unrecorded);
    }).catch((error) => {
      try {
        say(`AUTO: supervisor (${event}) failed; ignored — ${error?.message ?? error}`);
      } catch {}
    });
    return supervisorChain;
  };

  const retryDelay = (rateLimit, taskRuntime) => {
    const resetMs =
      typeof rateLimit?.resetsAt === "number"
        ? rateLimit.resetsAt * 1000 - Date.now() + LIMIT_RESET_MARGIN_MS
        : LIMIT_FALLBACK_MS;
    const delay = Math.max(1000, Math.min(LIMIT_MAX_SLEEP_MS, resetMs));
    taskRuntime.rateLimitWaitedMs = (taskRuntime.rateLimitWaitedMs ?? 0) + delay;
    return delay;
  };

  const stopRecordedAgent = (lanes, label) => {
    for (const fate of teardownRecordedLanes(lanes)) {
      if (ALREADY_EXITED.test(fate.fate)) {
        say(`AUTO: ${label} pid ${fate.pid} had already exited.`);
        continue;
      }
      say(`AUTO: stopped ${label} pid ${fate.pid} after a full disk: ${fate.fate}.`);
      if (fate.fate === "still running after SIGTERM" || (fate.fate.startsWith("signal failed") && processAlive(fate.pid)))
        throw new Error(`${label} pid ${fate.pid} is still running (${fate.fate}); refusing to reuse its worktree.`);
    }
  };
  const returnBranchToKeptTip = (taskId) => {
    const { keptBranch, worktree } = state.tasks[taskId];
    if (!keptBranch || !existsSync(worktree ?? "")) return;
    try {
      moveBranchKeepingFiles({ worktree, sha: keptBranch.sha });
    } catch (error) {
      say(`AUTO: could not put ${keptBranch.branch} back at its kept commit ${keptBranch.sha} — ${error.message}`);
    }
  };
  const failLaneOnFullDisk = (taskId, error, where) => {
    activeBuilders.delete(taskId);
    stopRecordedAgent({ activeWorkers: { [taskId]: state.activeWorkers[taskId] } }, `builder ${taskId}`);
    clearWorkerPid(state, taskId);
    const taskRuntime = state.tasks[taskId];
    taskRuntime.lifecycle = "infra_failed";
    if (isDiskFull(error)) {
      const line = diskFullLine(error);
      taskRuntime.diskFull = { at: new Date().toISOString(), where, message: line };
      say(
        `AUTO: builder ${taskId} hit a full disk during ${where} — ${line}. Left unmarked (infra_failed); free space, then \`afk reset ${taskId}\`.`,
      );
    } else {
      say(`AUTO: builder ${taskId} failed during ${where} — ${error.message}. Left unmarked (infra_failed); fix it, then \`afk reset ${taskId}\`.`);
    }
    recordOutcome(taskId, true, 0, { neverReachedApi: true });
    returnBranchToKeptTip(taskId);
    saveState(state);
  };
  const resetForRetry = (taskId, taskRuntime) => {
    try {
      resetTaskWorktree({
        worktree: taskRuntime.worktree,
        baseSha: taskRuntime.baseSha,
        root,
        setup: config.worktreeSetup,
      });
      return true;
    } catch (error) {
      failLaneOnFullDisk(taskId, error, "the retry's worktree reset");
      return false;
    }
  };

  const finishBuilder = ({ taskId, result, diskFullError }) => {
    if (diskFullError) {
      sayHooks(taskId, teardownWorktree({ worktree: state.tasks[taskId]?.worktree, setup: config.worktreeSetup }));
      failLaneOnFullDisk(taskId, diskFullError, "a record write");
      return;
    }
    activeBuilders.delete(taskId);
    const task = dag.tasks.find((candidate) => candidate.id === taskId);
    const taskRuntime = state.tasks[taskId];
    clearWorkerPid(state, taskId);
    const thisRun = taskRuntime.builderRuns?.at(-1) ?? null;
    if (thisRun) {
      const ran = result.verification?.agent;
      if (ran?.backend) thisRun.backend = ran.backend;
      if (ran?.model) thisRun.model = ran.model;
      thisRun.outcome = result.outcome;
    }
    rememberSession(taskRuntime, result.outcome === "rate_limited" ? result.resume : null);
    if (result.verification?.agentStillRunning) {
      taskRuntime.lifecycle = "infra_failed";
      halted = `builder ${taskId} agent is still running in its Herdr pane`;
      say(
        `AUTO: builder ${taskId} was not retried because its Herdr agent is still running. `
        + `Stop the recorded pane before resetting or reusing ${taskRuntime.worktree}.`,
      );
      saveState(state);
      return;
    }
    const losesItsWorktree = ["failed", "rate_limited"].includes(result.outcome) && !result.verification?.wroteOutsideLane;
    const kept = !losesItsWorktree || saveAttemptOrKeepLane(taskId, result);
    sayHooks(taskId, teardownWorktree({ worktree: taskRuntime.worktree, setup: config.worktreeSetup }));
    if (!kept) return;
    const codexLaneFallback = thisRun?.backend === "codex" && !result.verification?.wroteOutsideLane
      && (result.quotaRejected || result.verification?.quotaRejected || result.verification?.authFailure)
      ? (result.verification?.authFailure
        ? "Codex login failed (run `codex login`); retried on Claude Opus"
        : "Codex reported its usage limit exhausted; retried on Claude Opus")
      : null;
    if (codexLaneFallback) taskRuntime.codexFallbackReason = codexLaneFallback;
    const clock = timeoutOutcome(result.verification, agentConfig(config).timeoutMs);
    if (clock && result.outcome !== "ready_to_integrate" && result.outcome !== "rate_limited") {
      taskRuntime.timedOut = true;
      say(`AUTO: builder ${taskId} ${clock.note}`);
    }
    if (result.outcome === "ready_to_integrate") {
      delete taskRuntime.retryFrom;
      delete taskRuntime.keptBranch;
      Object.assign(taskRuntime, {
        lifecycle: "ready_to_integrate",
        commitSha: result.commitSha,
        taskVerification: compactVerification(result.verification),
      });
      enqueueIntegration(state, taskId);
      say(
        `AUTO: builder ${taskId} passed worktree checks and committed ${result.commitSha.slice(0, 8)}; queued for integration.`,
      );
      const laneDefect = recordLaneDefect(state, { taskId, taskRuntime, verification: result.verification, attempt: taskRuntime.builderAttempt });
      if (laneDefect)
        say(`AUTO: builder ${taskId}'s retry fixed its red lane check \`${laneDefect.command}\`; recorded as a mid-run defect (${laneDefect.lesson ? "lesson given" : "Lesson: missing"}).`);
    } else if (result.resumeFailed) {
      taskRuntime.lifecycle = "pending";
      taskRuntime.retryAt = Date.now();
      taskRuntime.builderAttempt--;
      if (resetForRetry(taskId, taskRuntime))
        say(`AUTO: builder ${taskId}'s resumed session never reached the API (exit ${result.verification?.agentExitCode ?? "unknown"}); reset its worktree and starting a fresh builder.`);
    } else if (codexLaneFallback && shouldRetryBuilder(taskRuntime.builderAttempt, maxBuilderRetries)) {
      taskRuntime.lifecycle = "pending";
      taskRuntime.retryAt = Date.now();
      saveState(state);
      if (resetForRetry(taskId, taskRuntime))
        say(`AUTO: builder ${taskId} on Codex failed: ${codexLaneFallback}.`);
    } else if (result.outcome === "rate_limited" && !codexLaneFallback && quotaExhaustedUntil(result.rateLimit, taskRuntime.rateLimitWaitedMs ?? 0, LIMIT_TOTAL_MAX_MS)) {
      taskRuntime.lifecycle = "infra_failed";
      if (taskRuntime.resumeSessionId) taskRuntime.retryAt = result.rateLimit.resetsAt * 1000 + LIMIT_RESET_MARGIN_MS;
      say(`AUTO: builder ${taskId}: quota exhausted until ${quotaResetLabel(result.rateLimit.resetsAt)}; not retrying. Left unmarked (infra_failed); \`afk reset ${taskId}\` after the reset${taskRuntime.resumeSessionId ? ` resumes session ${taskRuntime.resumeSessionId} on its kept worktree` : ""}.`);
    } else if (result.outcome === "rate_limited" && !codexLaneFallback) {
      const delay = retryDelay(result.rateLimit, taskRuntime);
      if (taskRuntime.rateLimitWaitedMs > LIMIT_TOTAL_MAX_MS) {
        taskRuntime.lifecycle = "failed";
        queueStatus(task, "failed");
        say(`AUTO: builder ${taskId} exceeded the 12h rate-limit wait cap.`);
      } else {
        taskRuntime.lifecycle = "pending";
        taskRuntime.retryAt = Date.now() + delay;
        taskRuntime.builderAttempt--;
        if (taskRuntime.resumeSessionId || resetForRetry(taskId, taskRuntime))
          say(
            `AUTO: builder ${taskId} rate-limited; retrying independently in ${Math.ceil(delay / 60000)}m${taskRuntime.resumeSessionId ? `, resuming session ${taskRuntime.resumeSessionId} on its kept worktree` : ""}.`,
          );
      }
    } else if (result.outcome === "blocked" && !codexLaneFallback && neverReachedApi(result.verification)) {
      taskRuntime.lifecycle = "infra_failed";
      say(
        `AUTO: builder ${taskId} exited ${result.verification?.agentExitCode ?? 0} after ${result.verification?.durationMs ?? "?"}ms having spent no tokens — it never reached the API, so this is infra, not the ticket. Left unmarked; \`afk reset ${taskId}\` to retry.`,
      );
      recordOutcome(taskId, true, result.verification?.durationMs, {
        neverReachedApi: true,
      });
    } else if (result.outcome === "blocked" && !codexLaneFallback) {
      taskRuntime.lifecycle = "blocked";
      queueStatus(task, "blocked");
      const invalidated = result.verification?.checksInvalidated ?? [];
      say(
        invalidated.length
          ? `AUTO: builder ${taskId} had ${invalidated.join(", ")} reverted, so its checks ran against a tree that file no longer describes; marked blocked rather than passed. Make the edit by hand or allow it in \`protectedEdits\`.`
          : `AUTO: builder ${taskId} produced no source change; marked blocked.`,
      );
      recordOutcome(taskId, true, result.verification?.durationMs);
      observe("onLaneBlocked", {
        taskId,
        task,
        verification: result.verification,
        epic: supervisorEpic(),
        branch: taskRuntime.branch ?? null,
      });
    } else if (result.verification?.authFailure && !codexLaneFallback) {
      taskRuntime.lifecycle = "infra_failed";
      taskRuntime.builderAttempt = 0;
      halted = `the ${auth.cli} login expired mid-run (run \`${auth.login}\`, then rerun)`;
      say(
        `AUTO: builder ${taskId} died on an expired ${auth.cli} login; scheduling no further builders.`,
      );
    } else if (gatesUseInfisical && gateLostInfisicalSession(result.verification)) {
      taskRuntime.lifecycle = "infra_failed";
      taskRuntime.builderAttempt = 0;
      halted = halted ?? "the Infisical login expired";
      say(`AUTO: builder ${taskId}'s gate failed on an expired Infisical session (infra, not the ticket); scheduling no further builders. Run \`infisical login\`, then rerun.`);
    } else if (result.verification?.wroteOutsideLane) {
      taskRuntime.lifecycle = "failed";
      queueStatus(task, "failed");
      const crossings = result.verification.wroteOutsideLane
        .map((entry) => `${entry.tool} -> ${entry.path}`);
      halted = `builder ${taskId} wrote outside its worktree (${crossings.join(", ")})`;
      say(
        `AUTO: builder ${taskId} WROTE OUTSIDE ITS LANE and was stopped. ` +
        `Nothing was committed and the lane is left as it is. Inspect and remove by hand:\n  ` +
        crossings.join("\n  "),
      );
    } else if (shouldRetryBuilder(taskRuntime.builderAttempt, maxBuilderRetries)) {
      noteLaneDefect(taskRuntime, { verification: result.verification, attempt: taskRuntime.builderAttempt });
      const reason = builderFailureReason(result.verification);
      taskRuntime.lifecycle = "pending";
      taskRuntime.retryAt = Date.now();
      if (thisRun?.saved && isFinishedWorkWithAFailedCheck(result)) taskRuntime.retryFrom = thisRun.saved;
      else if (taskRuntime.keptBranch) taskRuntime.retryFrom = taskRuntime.keptBranch;
      else delete taskRuntime.retryFrom;
      if (resetForRetry(taskId, taskRuntime))
        say(`AUTO: builder ${taskId} failed${reason ? ` — ${reason}` : ""}; retrying with a fresh agent process${taskRuntime.retryFrom ? ` from ${taskRuntime.retryFrom.branch ? "the kept branch" : "its saved work"}` : ""}.`);
    } else {
      const reason = builderFailureReason(result.verification);
      say(`AUTO: builder ${taskId} failed after ${maxBuilderRetries} ${maxBuilderRetries === 1 ? "retry" : "retries"}${reason ? ` — ${reason}` : ""}.`);
      if (recordOutcome(taskId, true, result.verification?.durationMs) === "infra") {
        taskRuntime.lifecycle = "infra_failed";
        taskRuntime.builderAttempt = 0;
      } else {
        taskRuntime.lifecycle = "failed";
        queueStatus(task, "failed");
      }
      observe("onLaneFailed", {
        taskId,
        task,
        attempt: taskRuntime.builderAttempt,
        verification: result.verification,
        recentFailures: [...recentFailures],
        epic: supervisorEpic(),
        branch: taskRuntime.branch ?? null,
      });
    }
    if ((FAILED_WITH_KEPT_BRANCH.has(taskRuntime.lifecycle) || taskRuntime.lifecycle === "pending") && !result.commitSha) returnBranchToKeptTip(taskId);
    saveState(state);
  };

  const startIntegrator = () => {
    const infisical = infisicalNow();
    if (infisical) {
      infisicalHalt = true;
      halted = halted ?? "the Infisical login expired";
      say(`AUTO: ${infisical}`);
      say("AUTO: no integration gate started; queued lanes stay ready_to_integrate for the rerun.");
      return;
    }
    const taskId = dequeueIntegration(state);
    const task = dag.tasks.find((candidate) => candidate.id === taskId);
    const taskRuntime = state.tasks[taskId];
    taskRuntime.integrationAttempt = (taskRuntime.integrationAttempt ?? 0) + 1;
    taskRuntime.lifecycle = "integrating";
    taskRuntime.integrationRetryAt = null;
    delete taskRuntime.mergerLaunchFailure;
    const integrationBase = currentBaseSha(root, baseBranch);
    state.activeIntegrator = {
      taskId,
      pid: null,
      branch: taskRuntime.branch,
      worktree: taskRuntime.worktree,
      baseSha: taskRuntime.baseSha,
      attempt: taskRuntime.integrationAttempt,
      integrationBase,
    };
    saveState(state);
    say(
      `AUTO: integrator ${taskId} attempt ${taskRuntime.integrationAttempt} started from ${integrationBase.slice(0, 8)}.`,
    );
    activeIntegrator = integrate({
      root,
      config,
      epic: normalizeId(dag.epic?.id ?? null),
      say,
      task,
      baseBranch,
      branch: taskRuntime.branch,
      baseSha: taskRuntime.baseSha,
      attempt: taskRuntime.integrationAttempt,
      taskVerification: taskRuntime.taskVerification,
      onPid: (pid, recordedBase) => {
        state.activeIntegrator.pid = pid;
        state.activeIntegrator.integrationBase = recordedBase;
        saveState(state);
      },
      onGateWait: totalGateWait,
      onCheckRerun: (command, reason) => say(
        `AUTO: integration ${taskId}: ${reason}; the merge was clean, so re-running the failed check once on the same merged tree.`,
      ),
    }).then(
      (result) => ({ type: "integration", taskId, result }),
      (error) => {
        if (!isDiskFull(error)) throw error;
        stopRecordedAgent({ activeIntegrator: state.activeIntegrator }, `integrator ${taskId}`);
        const base = state.activeIntegrator?.integrationBase ?? integrationBase;
        try {
          restoreMain(root, base);
        } catch (restoreError) {
          say(`AUTO: could not restore ${baseBranch} to ${base} after integrator ${taskId} hit a full disk — ${restoreError.message}`);
        }
        return {
          type: "integration",
          taskId,
          result: { outcome: "disk_full", error, integrationBase: base, verification: null },
        };
      },
    );
  };

  let prRefresh = Promise.resolve();

  const finishIntegration = ({ taskId, result }) => {
    activeIntegrator = null;
    state.activeIntegrator = null;
    const task = dag.tasks.find((candidate) => candidate.id === taskId);
    const taskRuntime = state.tasks[taskId];
    const integrated = taskRuntime.builderRuns?.at(-1);
    if (integrated) recordUnpassedSecretScan(integrated, result.verification);
    if (!result.verification?.agentStillRunning)
      sayHooks(taskId, teardownWorktree({ worktree: root, setup: config.worktreeSetup }));
    sayModelSwitch(`integrator for ${taskId}`, result.verification?.modelCheck);
    recordIntegratorModelCheck(taskRuntime, result.verification?.modelCheck);
    for (const rerun of result.verification?.checkReruns ?? []) {
      recordGateRerun(state, {
        kind: "integration", at: new Date().toISOString(), taskId, headSha: result.verification.resultingHead ?? null,
        command: rerun.command, firstExitCode: rerun.firstCode ?? null,
        classification: rerun.classification ?? null, confidence: rerun.confidence ?? null,
        evidence: rerun.evidence ?? [], passed: rerun.passed,
      });
    }
    if (result.verification?.agentStillRunning) {
      taskRuntime.lifecycle = "infra_failed";
      halted = `integrator ${taskId} agent is still running in its Herdr pane`;
      say(
        `AUTO: integration ${taskId} was not retried because its Herdr merger is still running. `
        + "Stop the recorded pane before restoring or reusing the checkout.",
      );
    } else if (result.outcome === "disk_full") {
      const line = diskFullLine(result.error);
      taskRuntime.lifecycle = "ready_to_integrate";
      taskRuntime.integrationAttempt = Math.max(0, (taskRuntime.integrationAttempt ?? 1) - 1);
      taskRuntime.diskFull = { at: new Date().toISOString(), where: "integration", message: line };
      say(
        `AUTO: integration ${taskId} hit a full disk — ${line}. ${baseBranch} restored; the lane is kept ready_to_integrate and not retried this run. Free space, then restart.`,
      );
      recordOutcome(taskId, true, 0, { neverReachedApi: true });
    } else if (result.outcome === "launch_failed") {
      taskRuntime.lifecycle = "ready_to_integrate";
      taskRuntime.integrationAttempt = Math.max(0, (taskRuntime.integrationAttempt ?? 1) - 1);
      taskRuntime.mergerLaunchFailure = { at: new Date().toISOString(), reason: result.failureReason };
      say(
        `AUTO: integration ${taskId}: ${result.failureReason}; gave up after ${result.verification?.launchFailures?.length ?? 1} launches. ${baseBranch} restored; the lane is kept ready_to_integrate, no integration attempt spent. Fix the launch, then restart.`,
      );
    } else if (result.outcome === "passed") {
      taskRuntime.lifecycle = "passed";
      taskRuntime.integrationBase = result.integrationBase;
      taskRuntime.integratedHead = result.head;
      state.lastGreenIntegration = greenIntegrationRecord({
        taskId, headSha: result.head,
        toolchain: toolchainVersions({ cwd: root, exec: (command, options) => run(command, { ...options, env: postMergeEnv() }) }),
        checks: result.verification?.checks ?? [], checkReruns: result.verification?.checkReruns ?? [],
      });
      queueStatus(task, "passed");
      flushStatuses();
      const cleanup = removeTaskWorktree({
        root,
        id: taskId,
        branch: taskRuntime.branch,
        setup: config.worktreeSetup,
      });
      sayHooks(taskId, cleanup.hooks);
      recordCleanup(taskRuntime, cleanup);
      closeHerdrLane(root, taskId).catch(() => {});
      say(
        `AUTO: ${taskId} integrated and passed post-merge verification; ${cleanup.removed ? "worktree removed" : "worktree NOT removed (retried on next start)"}${cleanup.branchDeleted ? " and branch deleted" : ""}${cleanup.warning ? ` — ${cleanup.warning}` : ""}.`,
      );
      if (pr === PR_EACH) {
        const passedCommit = headSha(root);
        prRefresh = prRefresh.then(() => refreshEpicPr(undefined, { passedCommit }));
      }
      recordOutcome(taskId, false);
    } else if (result.outcome === "rate_limited" && quotaExhaustedUntil(result.rateLimit, taskRuntime.integrationRateLimitWaitedMs ?? 0, LIMIT_TOTAL_MAX_MS)) {
      taskRuntime.lifecycle = "integration_failed";
      queueStatus(task, "integration_failed");
      flushStatuses();
      say(`AUTO: integration ${taskId}: quota exhausted until ${quotaResetLabel(result.rateLimit.resetsAt)}; not retrying; branch/worktree retained.`);
    } else if (result.outcome === "rate_limited") {
      const delay = retryDelay(result.rateLimit, taskRuntime);
      taskRuntime.integrationRateLimitWaitedMs =
        (taskRuntime.integrationRateLimitWaitedMs ?? 0) + delay;
      if (taskRuntime.integrationRateLimitWaitedMs > LIMIT_TOTAL_MAX_MS) {
        taskRuntime.lifecycle = "integration_failed";
        queueStatus(task, "integration_failed");
        flushStatuses();
        say(
          `AUTO: integration ${taskId} exceeded the 12h rate-limit wait cap; branch/worktree retained.`,
        );
      } else {
        taskRuntime.lifecycle = "ready_to_integrate";
        taskRuntime.integrationRetryAt = Date.now() + delay;
        taskRuntime.integrationAttempt--;
        enqueueIntegration(state, taskId);
        say(
          `AUTO: merger ${taskId} rate-limited; main restored and retry scheduled independently in ${Math.ceil(delay / 60000)}m.`,
        );
      }
    } else if (gatesUseInfisical && gateLostInfisicalSession(result.verification)) {
      taskRuntime.lifecycle = "ready_to_integrate";
      taskRuntime.integrationAttempt = Math.max(0, (taskRuntime.integrationAttempt ?? 1) - 1);
      enqueueIntegration(state, taskId);
      infisicalHalt = true;
      halted = halted ?? "the Infisical login expired";
      say(`AUTO: integration ${taskId} failed on an expired Infisical session (infra, not the merge); ${baseBranch} restored and the lane kept ready_to_integrate. Run \`infisical login\`, then rerun.`);
      recordOutcome(taskId, true, 0, { neverReachedApi: true });
    } else {
      const why = result.failureReason ? ` — ${result.failureReason}` : "";
      const swept = result.removed?.length
        ? ` Removed ${result.removed.length} file(s) the merger left behind: ${result.removed.join(", ")}.`
        : "";
      if (taskRuntime.integrationAttempt <= MAX_INTEGRATION_RETRIES && !result.checkRerun) {
        taskRuntime.lifecycle = "ready_to_integrate";
        enqueueIntegration(state, taskId);
        say(
          `AUTO: integration ${taskId} failed${why}; main restored, retrying with a fresh merger.${swept}`,
        );
      } else {
        taskRuntime.lifecycle = "integration_failed";
        taskRuntime.integrationBase = result.integrationBase;
        queueStatus(task, "integration_failed");
        flushStatuses();
        say(
          result.verification?.checks?.some((check) => check.timedOut)
            ? `AUTO: integration ${taskId} failed${why}; a timed-out check is not retried. Branch/worktree retained.${swept}`
            : result.checkRerun
            ? `AUTO: integration ${taskId} failed${why}, again after it re-ran the failed check on the same merged tree; branch/worktree retained.${swept}`
            : `AUTO: integration ${taskId} failed after ${MAX_INTEGRATION_RETRIES} retry${why}; branch/worktree retained.${swept}`,
        );
        const found = recordIntegrationDefect(state, {
          taskId, verification: result.verification, laneVerification: taskRuntime.taskVerification ?? null,
        });
        if (found) {
          say(`AUTO: integration ${taskId} found a defect on \`${found.defect.command}\`; recorded as a mid-run defect that needs a lesson (\`afk salvage ${taskId} --lesson=...\`).`);
          if (found.laneLacks) say(`AUTO: ${taskId}: lane checks lack \`${found.laneLacks}\` — the lane's own gate never ran the check that caught this at integration.`);
        }
        recordOutcome(taskId, true);
        observe("onIntegrationFailed", {
          taskId,
          task,
          attempt: taskRuntime.integrationAttempt,
          verification: result.verification,
          failureReason: result.failureReason,
          removed: result.removed,
          integrationBase: result.integrationBase,
          epic: supervisorEpic(),
          branch: taskRuntime.branch ?? null,
        });
      }
    }
    saveState(state);
  };

  const closeDir = resolve(afkDir, "epic-close", String(state.epic?.id ?? state.epic ?? "epic"));
  const postComment = commentOnEpic
    ?? (({ epicId, path, editUrl = null }) => {
      const commentId = editUrl?.match(/#issuecomment-(\d+)$/)?.[1];
      return commentId
        ? editIssueComment({ commentId, path, cwd: root })
        : postIssueComment({ number: epicId, path, cwd: root });
    });

  const reopenIfWorkResumed = () => {
    if (close.lifecycle === "open") return;
    if (epicOutcome(dag, state).status !== "in_progress") return;
    close.history ??= [];
    close.history.push({
      lifecycle: close.lifecycle,
      outcome: close.outcome,
      reason: close.reason,
      closedAt: close.closedAt,
      verifier: close.verifier ?? null,
      closeout: close.closeout ?? null,
      fixer: close.fixer ?? null,
      reflection: close.reflection ?? null,
      sweep: close.sweep ?? null,
      minorsComment: close.minorsComment ?? null,
      reopenedAt: new Date().toISOString(),
    });
    Object.assign(close, {
      lifecycle: "open",
      outcome: null,
      reason: null,
      closedAt: null,
      verifier: null,
      closeout: null,
      fixer: null,
      reflection: null,
      sweep: null,
      unpassedLanes: null,
      minorsComment: null,
      enteredAt: new Date().toISOString(),
    });
    say("AUTO: the epic has runnable work again; reopening the closed epic record.");
    saveState(state);
  };

  const runCloseoutVerifier = async (outstanding, gate = null) => {
    if (!state.epic?.id && !state.epic) {
      return { report: null, skipped: "this run has no epic id (the `--dag=` seam), so there is nothing to review against" };
    }
    try {
      const report = await verify({
        root,
        config,
        dag,
        branch: dag.branch ?? baseBranch,
        baseBranch: epicBase,
        outstanding,
        gate,
        reuse: true,
        taskRecords: state.tasks,
      });
      if (!report?.reused) sayModelSwitch("closeout verifier", report?.modelCheck);
      return { report, skipped: null };
    } catch (error) {
      return { report: null, skipped: `the verifier could not run: ${error.message}` };
    }
  };

  let reviewedThisRun = null;
  const reviewOnDisk = () => {
    const stored = readVerifierReport(root, normalizeId(dag.epic?.id ?? state.epic?.id ?? null));
    return stored && isSameReview({ head: close.verifier?.head ?? null, ranAt: close.verifier?.ranAt ?? null }, stored) ? stored : null;
  };
  const closeoutItems = () => {
    const report = reviewedThisRun ?? reviewOnDisk();
    const fixReport = readFixerReport(root, normalizeId(dag.epic?.id ?? null));
    const answersReview = report && (fixReport?.reviewHead ?? null) === (report.head ?? null);
    return reviewItemsForOwner(report, answersReview ? fixReport : null);
  };

  const outstandingWork = (outcome) => [
    ...(outcome.failed ?? []).map((id) => `${id} did not pass`),
    ...(outcome.pending ?? []).map((id) => `${id} never ran`),
    ...(outcome.awaiting ?? []).map((id) => `${id} awaits human acceptance`),
  ];

  const ensureCloseoutVerifier = async (outcome) => {
    const outstanding = outstandingWork(outcome);
    say(outstanding.length
      ? `AUTO: the epic stopped with ${outstanding.join("; ")}; reviewing what actually integrated.`
      : "AUTO: every task passed and every gate is accepted; the branch has not been reviewed yet — running the closeout verifier.");
    let report = null;
    let skipped = null;
    let decision = null;
    try {
      const gate = await gateCloseoutFix(headSha(root), { force: true });
      ({ report, skipped } = await runCloseoutVerifier(outstanding, gate));
      decision = report ? verifierDecision(report) : null;
    } catch (error) {
      report = null;
      skipped = `the verifier could not run: ${error.message}`;
    }
    reviewedThisRun = report;
    close.verifier = report
      ? {
          recommendation: decision.recommendation,
          judgement: decision.judgement,
          skippedGates: decision.skippedGates,
          blocking: decision.blocking,
          notes: decision.notes,
          ranAt: report.ranAt ?? null,
          head: report.head ?? null,
          reportPath: report.artifacts?.report ?? null,
          outstanding,
        }
      : { recommendation: null, skipped, outstanding };
    saveState(state);
    if (skipped) say(`AUTO: verifier did not run — ${skipped}.`);
    return report;
  };

  const runCloseoutFixer = async (report) => {
    const headBefore = headSha(root);
    let fixReport = null;
    if (report && (report.status === "ok" || report.status === "unparseable")) {
      try {
        const { runFixer, renderFixerOutcome, fixerStateRecord } = await import("./fixer.mjs");
        fixReport = await runFixer({
          root,
          config,
          dag,
          branch: state.branch ?? dag.branch ?? null,
          baseBranch: epicBase ?? "main",
          verifierReport: report,
          skipTasks: closeoutFixerSkips(dag, state),
          unlanded: renderUnlandedTasks(dag, state),
          reuse: true,
          ...(fixAgent ? { runAgent: fixAgent } : {}),
        });
        const line = fixReport ? renderFixerOutcome(fixReport) : null;
        if (line) say(`AUTO: ${line}`);
        sayModelSwitch("closeout fixer", fixReport?.modelCheck);
        close.fixer = fixerStateRecord(fixReport);
        saveState(state);
      } catch (error) {
        say(`AUTO: the closeout fix pass could not run (${error.message}); every finding is left for you.`);
        fixReport = null;
      }
    }
    return settleCloseoutFixPass(fixReport, fixReport?.head ?? headBefore);
  };

  const settleCloseoutFixPass = async (fixReport, base) => {
    const fixer = await import("./fixer.mjs");
    const epicId = normalizeId(dag.epic?.id ?? null);
    let setAside = null;
    let unproven = [];
    let failed = [];
    let ledger = null;
    let unchecked = null;
    const claimsEarlierLanding = headSha(root) === base && fixer.openLandingClaims({ dag, state, report: fixReport }).length > 0;
    try {
      if (fixReport && (headSha(root) !== base || claimsEarlierLanding)) {
        const settled = await fixer.settleCloseoutFix({ claimsEarlierLanding, root, config, dag, epicId, headBefore: base, items: fixReport.items, report: fixReport, say, onGateWait: totalGateWait, quietHost });
        unproven = settled.unproven;
        failed = settled.failed ?? [];
        ledger = settled.ledger;
        if (!settled.ok && claimsEarlierLanding) {
          unchecked = settled.problems.join("; ");
          say(`AUTO: the fix pass made no commit and its claims are not accepted — ${unchecked}.`);
        } else if (!settled.ok) setAside = fixer.setAsideFixCommits({ root, epicId, headBefore: base, why: settled.problems.join("; ") });
      }
    } catch (error) {
      unchecked = error.message;
      say(`AUTO: the closeout fix pass could not be checked or set aside (${error.message}); its commit is on the branch unproven and its findings are open again.`);
    }
    let gate = await gateCloseoutFix(base, { force: claimsEarlierLanding });
    if (!setAside && gate?.status === "failed" && gate.fixSha && gate.fixSha !== base) {
      try {
        setAside = fixer.setAsideFixCommits({
          root,
          epicId,
          headBefore: base,
          why: `the fix gate ${gate.timedOut ? "timed out on" : "failed at"} \`${gate.failingCommand ?? "?"}\`${gate.timedOut ? "" : ` (exit ${gate.failingCode ?? "non-zero"})`}`,
        });
        gate = await gateCloseoutFix(base, { force: true });
      } catch (error) {
        unchecked = error.message;
        say(`AUTO: the red fix commit could not be set aside (${error.message}); the branch tip is red. Do not push it.`);
      }
    }
    if (ledger && !setAside && !unchecked) fixer.writeProofLedger(root, epicId, ledger);
    if (setAside) {
      say(`AUTO: closeout fix ${setAside.sha.slice(0, 12)} set aside on ${setAside.ref} — ${setAside.why}. The branch stays at ${base.slice(0, 12)}; its findings are open again.`);
      gate = { ...gate, setAside };
      fixer.writeCloseoutGate(root, epicId, gate);
      close.fixGate = gate;
    }
    const reopened = fixer.reopenSetAsideReport(fixReport, setAside, { unproven, unchecked, failed });
    if (reopened !== fixReport) {
      fixer.writeFixerReport(root, epicId, reopened);
      close.fixer = fixer.fixerStateRecord(reopened);
      if (!setAside && !unchecked) {
        if (unproven.length) say(`AUTO: ${unproven.join(", ")} claimed fixed with no proof command; left open.`);
        for (const proof of failed) {
          say(proof.broken
            ? `AUTO: ${proof.id}'s proof \`${proof.command}\` exited ${proof.exit ?? "before it ran"} — the check may be broken; left for a person, and the rest of the fix pass is kept.`
            : `AUTO: ${proof.id}'s proof \`${proof.command}\` exited ${proof.exit ?? "non-zero"}; that finding is open again, and the rest of the fix pass is kept.`);
        }
      }
    }
    const { landed, refused } = fixer.fixerLandings({ root, config, dag, state, report: reopened, gate, passBase: base });
    for (const { taskId, problem } of refused)
      say(`AUTO: the fix pass says it landed ${taskId}, but ${problem}; it stays integration_failed.`);
    for (const { taskId, sha } of landed) {
      Object.assign(state.tasks[taskId], { lifecycle: "passed", landedBy: "fixer", landedSha: sha });
      state.pendingStatusUpdates[taskId] = "passed";
      say(`AUTO: ${taskId} passed — the closeout fixer landed its builder commit as ${sha.slice(0, 12)} and the fix gate passed over it. Its lane branch is kept.`);
    }
    saveState(state);
    if (landed.length) flushStatuses();
    return reopened;
  };

  const gateCloseoutFix = async (headBefore, { force = false } = {}) => {
    let gate = null;
    try {
      const { runCloseoutGate, renderCloseoutGateLine } = await import("./fixer.mjs");
      gate = await runCloseoutGate({
        root,
        config,
        epicId: normalizeId(dag.epic?.id ?? null),
        headBefore,
        force,
        say,
        state,
        saveState,
        changedFiles: () => epicChangedFiles(root, epicBase ?? "main"),
        quietHost,
        runChecks: ({ commands, cwd, skip }) => runBaselineChecks({
          commands,
          cwd,
          skip,
          timeoutMs: config.baselineTimeoutMs ?? DEFAULT_BASELINE_TIMEOUT_MS,
          say,
          label: "closeout fix gate check",
        }),
      });
      say(`AUTO: ${renderCloseoutGateLine(gate)}`);
    } catch (error) {
      gate = { status: "unavailable", problem: error.message, head: headSha(root), fixSha: null };
      await import("./fixer.mjs")
        .then(({ writeCloseoutGate }) => writeCloseoutGate(root, normalizeId(dag.epic?.id ?? null), gate))
        .catch(() => null);
      say(`AUTO: the closeout fix gate could not run (${error.message}); the branch tip is unverified.`);
    }
    close.fixGate = gate;
    saveState(state);
    return gate;
  };

  const runCloseoutReflection = async (outcome) => {
    try {
      const { runReflector, renderReflectionOutcome } = await import("./reflect.mjs");
      const result = await runReflector({
        root,
        config,
        dag,
        branch: state.branch ?? dag.branch ?? null,
        outcome: close.outcome ?? outcome?.status ?? "unknown",
        reason: close.reason ?? null,
      });
      say(`AUTO: ${renderReflectionOutcome(result)}`);
      sayModelSwitch("reflector", result?.modelCheck);
      close.reflection = result
        ? { ok: result.ok, path: result.path, bytes: result.bytes, reused: result.reused ?? false }
        : null;
      saveState(state);
      return result;
    } catch (error) {
      say(`AUTO: the reflection could not be written (${error.message}).`);
      return null;
    }
  };

  const commentOnPr = async ({ what, marker, body, file }) => {
    try {
      const { findEpicPr } = await import("./pr.mjs");
      const branch = state.branch ?? dag.branch ?? null;
      const repo = currentRepo(root);
      const pr = branch && repo ? findEpicPr({ repo, branch, cwd: root }) : null;
      const path = resolve(closeDir, file);
      atomicWrite(path, `${marker}\n\n${body.trim()}\n`);
      if (!pr) {
        say(`AUTO: no pull request for this branch, so the ${what} was not posted; it is at ${path}.`);
        return false;
      }
      const posted = postIssueComment({ repo, number: pr.number, path, cwd: root });
      if (posted.status === 0) {
        say(`AUTO: ${what} posted as a comment on PR #${pr.number}.`);
        return true;
      }
      say(`AUTO: could not comment on PR #${pr.number} (${(posted.stderr ?? "").trim().slice(0, 200)}); the ${what} is at ${path}.`);
      return false;
    } catch (error) {
      say(`AUTO: could not post the ${what} (${error.message}).`);
      return false;
    }
  };

  const postReviewMarker = async (complete) => {
    try {
      const { closeoutReviewMarker, findEpicPr } = await import("./pr.mjs");
      const branch = state.branch ?? dag.branch ?? null;
      const repo = currentRepo(root);
      const found = branch && repo ? findEpicPr({ repo, branch, cwd: root }) : null;
      if (!found) return false;
      let pr;
      try {
        pr = readPrComments({ repo, number: found.number, cwd: root });
      } catch (error) {
        say(`AUTO: ${error.message.slice(0, 200)}, so it got no review marker; afk merge will refuse it until /coduo-land-pr ${found.number} reviews it.`);
        return false;
      }
      const decided = closeoutReviewMarker({ root, complete, verifier: close.verifier, pr });
      if (decided.already) return true;
      if (decided.skip) {
        say(`AUTO: no review marker on PR #${pr.number}: ${decided.skip}. afk merge refuses it until /coduo-land-pr ${pr.number} reviews it.`);
        return false;
      }
      return commentOnPr({ what: "review marker", marker: decided.marker, body: decided.body, file: "pr-review-marker.md" });
    } catch (error) {
      say(`AUTO: could not post the review marker (${error.message}).`);
      return false;
    }
  };

  const postRunAccount = async ({ markdown, fixReport }) => {
    const { renderFixerMarkdown } = await import("./fixer.mjs");
    return commentOnPr({
      what: "run account",
      marker: `<!-- afk:run-account:${state.epic?.id ?? state.epic ?? "epic"} -->`,
      body: `${markdown.trim()}\n\n${renderFixerMarkdown(fixReport).trim()}`,
      file: "pr-comment.md",
    });
  };

  const postReflection = async (result) => {
    if (!result?.ok) return false;
    let body;
    try {
      body = readFileSync(result.path, "utf8");
    } catch {
      say(`AUTO: the reflection at ${result.path} could not be read back; it was not posted.`);
      return false;
    }
    const lines = body.trim().split("\n");
    const title = (lines.find((line) => line.startsWith("# ")) ?? "").replace(/^#\s*/, "").trim();
    const gist = lines.find((line) => line.trim() && !line.startsWith("#")) ?? "";
    return commentOnPr({
      what: "reflection",
      marker: `<!-- afk:reflection:${state.epic?.id ?? state.epic ?? "epic"} -->`,
      body: [
        `**${title || "Reflection"}** — _what this run taught the runner, not what the branch does._`,
        "",
        `> ${gist.trim().slice(0, 400)}${gist.trim().length > 400 ? "…" : ""}`,
        "",
        details({
          summary: `Full reflection — ${lines.length} lines`,
          body: body.trim(),
        }),
        "",
        "---",
        `_Written by the runner to \`${result.path}\`; commit it there if you want to keep it._`,
      ].join("\n"),
      file: "pr-reflection.md",
    });
  };

  const refreshEpicPr = async (verifierReport, { passedCommit = null } = {}) => {
    try {
      const { applyPrDelivery, ensureDraftPr, recordPrOpened, renderPrOutcome } = await import("./pr.mjs");
      const outcome = ensureDraftPr({
        root,
        repo: currentRepo(root),
        branch: state.branch ?? dag.branch ?? baseBranch,
        baseBranch: epicBase ?? "main",
        epic: state.epic ?? {},
        dag,
        state,
        verifierReport: verifierReport ?? undefined,
        passedCommit,
      });
      const line = renderPrOutcome(outcome);
      if (line) say(`AUTO: ${line}`);
      for (const warning of outcome.warnings ?? []) say(`AUTO: ${warning}`);
      const changed = [applyPrDelivery(state, outcome), recordPrOpened(state, outcome, pr)];
      if (changed.some(Boolean)) saveState(state);
    } catch (error) {
      say(`AUTO: could not refresh the epic's draft PR (${error.message}).`);
    }
  };

  const postCloseoutToIssue = (markdown) => {
    const epicId = state.epic?.id ?? state.epic ?? null;
    if (!epicId || !close.closeout || close.closeout.issueCommentedAt) return;
    const commentPath = resolve(closeDir, "issue-comment.md");
    atomicWrite(commentPath, `<!-- afk:closeout:${epicId} -->\n\n${markdown}`);
    const posted = postComment({ epicId: String(epicId), path: commentPath, body: markdown, root });
    if (posted?.status === 0) {
      close.closeout.issueCommentedAt = new Date().toISOString();
      delete close.closeout.issueCommentError;
      say(`AUTO: closeout posted to epic #${epicId}.`);
    } else {
      close.closeout.issueCommentError = (posted?.stderr ?? "posting the comment failed").trim().slice(0, 400);
      say(`AUTO: could not comment on epic #${epicId} (${close.closeout.issueCommentError}); the closeout is at ${close.closeout.path}.`);
    }
    saveState(state);
  };

  const stageMinors = (report) => {
    const epicId = state.epic?.id ?? state.epic ?? null;
    if (!epicId) return;
    const editUrl = [...(close.history ?? [])].reverse().find((entry) => entry.minorsComment?.url)?.minorsComment.url ?? null;
    const body = renderMinorsComment(report)
      ?? (editUrl ? "### No minor findings remain\n\nThe latest closeout review of this epic left none.\n" : null);
    if (!body) return;
    const path = resolve(closeDir, "issue-minors.md");
    const labelled = [provisionalNotice(dag, state), body].filter(Boolean).join("\n\n");
    atomicWrite(path, `<!-- afk:minors:${epicId} -->\n\n${labelled}`);
    close.minorsComment = { postedAt: null, path, ...(editUrl ? { editUrl } : {}) };
  };

  const sayMinorsStillOwed = () => {
    const owed = close.minorsComment;
    if (!owed || owed.postedAt || !existsSync(owed.path)) return;
    say(`AUTO: the minor findings checklist is still owed to the epic issue; it is at ${owed.path} and is not being posted, because the branch has moved since the review it lists.`);
  };

  const postMinorsToIssue = () => {
    const epicId = state.epic?.id ?? state.epic ?? null;
    const owed = close.minorsComment;
    if (!epicId || !owed || owed.postedAt || !existsSync(owed.path)) return;
    const body = readFileSync(owed.path, "utf8").replace(/^<!-- afk:minors:[^>]*-->\n\n/, "");
    let editUrl = owed.editUrl ?? null;
    let posted = postComment({ epicId: String(epicId), path: owed.path, body, root, editUrl });
    if (editUrl && posted?.status !== 0 && COMMENT_GONE.test(`${posted?.stderr ?? ""}${posted?.stdout ?? ""}`)) {
      say(`AUTO: the minor findings comment ${editUrl} is gone; posting a new one.`);
      editUrl = null;
      posted = postComment({ epicId: String(epicId), path: owed.path, body, root, editUrl: null });
    }
    if (posted?.status === 0) {
      const url = editUrl ?? String(posted.stdout ?? "").match(/https:\/\/\S+#issuecomment-\d+/)?.[0] ?? null;
      close.minorsComment = { ...owed, postedAt: new Date().toISOString(), url };
      delete close.minorsComment.error;
      if (!editUrl) delete close.minorsComment.editUrl;
      say(`AUTO: never-queued minor findings ${editUrl ? "updated on" : "posted to"} epic #${epicId} as a checklist.`);
    } else {
      const error = (posted?.stderr ?? "posting the comment failed").trim().slice(0, 400);
      close.minorsComment = { ...owed, error };
      say(`AUTO: could not post the minor findings to epic #${epicId} (${error}); they are at ${owed.path} and are retried on the next run.`);
    }
    saveState(state);
  };

  const postIssueSafely = (post, which) => {
    try {
      post();
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 400);
      if (which === "closeout" && close.closeout && !close.closeout.issueCommentedAt) {
        close.closeout.issueCommentError = message;
      }
      if (which === "minors" && close.minorsComment && !close.minorsComment.postedAt) {
        close.minorsComment = { ...close.minorsComment, error: message };
      }
      say(`AUTO: the ${which === "closeout" ? "closeout" : "minor findings"} post to the epic issue threw (${message}); ${which === "closeout" ? `the closeout is at ${close.closeout?.path ?? "its folder"}` : "it is retried on the next run"}.`);
    }
  };

  const sweepEpicArtefacts = async () => {
    let sweep = null;
    try {
      const { renderSweepLine, sweepRunArtefacts } = await import("./sweep.mjs");
      sweep = config.sweepRunArtefacts === false
        ? null
        : sweepRunArtefacts({
            root,
            epicId: normalizeId(dag.epic?.id ?? null),
            ids: dag.tasks.map((task) => normalizeId(task.id)),
            reviewHead: close.verifier?.head ?? null,
          });
      say(`AUTO: ${renderSweepLine(sweep)}`);
    } catch (error) {
      sweep = { removed: [], commit: null, problem: error.message };
      say(`AUTO: run artefacts could not be swept (${error.message}); they are still on the branch.`);
    }
    close.sweep = sweep;
    saveState(state);
    return sweep;
  };

  const reapIntegratorPane = async () => {
    const reaped = await closeHerdrEpic(root);
    if (reaped) say(`AUTO: herdr: closed ${reaped.panes} pane(s), ${reaped.workspaces} workspace(s).`);
  };

  const landedSince = (outcome) => (outcome.failed ?? []).filter((id) => lifecycleOf(id, state) === "passed");
  const closeOutcomeFor = (outcome, decision) => {
    if (outcome.status !== "complete") return "incomplete";
    return ["must-fix", "criteria-unmet"].includes(decision?.judgement) ? "completed_with_findings" : "completed";
  };

  const keepEarlierCloseout = async () => {
    const epicId = normalizeId(dag.epic?.id ?? state.epic?.id ?? null);
    const stamp = new Date().toISOString();
    const keptDir = resolve(closeDir, "redo", stamp.replace(/[:.]/g, "-"));
    const kept = [];
    try {
      const { verifierReportPath } = await import("./verifier.mjs");
      const { fixerReportPath, closeoutGatePath } = await import("./fixer.mjs");
      for (const [name, path] of [
        ["verifier-report.json", verifierReportPath(root, epicId)],
        ["fixer-report.json", fixerReportPath(root, epicId)],
        ["fix-gate.json", closeoutGatePath(root, epicId)],
      ]) {
        if (!existsSync(path)) continue;
        ensureDir(keptDir);
        atomicWrite(resolve(keptDir, name), readFileSync(path, "utf8"));
        kept.push(resolve(keptDir, name));
      }
    } catch (error) {
      say(`AUTO: the earlier closeout reports could not be copied (${error.message}); their state records are still kept.`);
    }
    close.redos ??= [];
    close.redos.push({
      verifier: close.verifier ?? null,
      fixer: close.fixer ?? null,
      fixGate: close.fixGate ?? null,
      reports: kept,
      supersededAt: stamp,
    });
    saveState(state);
  };

  const redoCloseout = async (outcome) => {
    const epicId = normalizeId(dag.epic?.id ?? state.epic?.id ?? null);
    await keepEarlierCloseout();
    say(`AUTO: redoing the closeout of epic ${epicId ?? "(no id)"} at ${String(headSha(root) ?? "unknown").slice(0, 12)}; the earlier review is kept in state.epicClose.redos.`);
    const report = await ensureCloseoutVerifier(outcome);
    await runCloseoutFixer(report);
    const settled = landedSince(outcome).length ? epicOutcome(dag, state) : outcome;
    if (settled !== outcome) {
      close.outcome = closeOutcomeFor(settled, report ? verifierDecision(report) : null);
      close.reason = settled.reason;
      saveState(state);
    }
    if (pr !== PR_OFF) await postReviewMarker(settled.status === "complete");
    say(`AUTO: closeout redone — review of ${String(close.verifier?.head ?? "unknown").slice(0, 12)}${close.verifier?.recommendation ? ` recommends ${recommendationWords(close.verifier)}` : ""}. \`afk merge\` now judges this head.`);
  };

  const closeEpic = async (outcome) => {
    if (close.lifecycle === "closed" && redoClose) {
      await redoCloseout(outcome);
      return;
    }
    if (close.lifecycle === "closed") {
      if (close.closeout && !close.closeout.issueCommentedAt && existsSync(close.closeout.path)) {
        const now = headSha(root);
        if ((close.closeout.head ?? null) !== (now ?? null)) {
          say(
            `AUTO: the epic is closed and its closeout never reached the issue, but the branch has moved since it was written (${close.closeout.head ?? "unknown"} → ${now ?? "unknown"}); it is at ${close.closeout.path} and is not being posted. \`afk verify\` to review the branch as it stands.`,
          );
          sayMinorsStillOwed();
          return;
        }
        say("AUTO: the epic is closed but its closeout never reached the issue; posting it now.");
        postIssueSafely(() => postCloseoutToIssue(readFileSync(close.closeout.path, "utf8")), "closeout");
        postIssueSafely(() => postMinorsToIssue(), "minors");
        return;
      }
      if (
        close.minorsComment && !close.minorsComment.postedAt && existsSync(close.minorsComment.path)
        && (close.closeout?.head ?? null) === (headSha(root) ?? null)
      ) {
        say("AUTO: the epic is closed but its minor findings never reached the issue; posting them now.");
        postIssueSafely(() => postMinorsToIssue(), "minors");
        return;
      }
      sayMinorsStillOwed();
      say(`AUTO: epic already closed (${close.outcome}); leaving the closeout untouched.`);
      return;
    }
    const storedReview = () => {
      if (!reviewIsCurrent()) return null;
      const stored = reviewOnDisk();
      if (!stored) return null;
      say(`AUTO: the closeout review of ${String(stored.head).slice(0, 12)} still describes the branch (only the runner's status commits since); using it rather than re-running it.`);
      return { ...stored, reused: true };
    };
    const report = storedReview() ?? await ensureCloseoutVerifier(outcome);
    const decision = report ? verifierDecision(report) : null;
    if (outcome.status === "complete" && decision?.judgement === "must-fix") {
      const reopened = gateAfterTasks(dag).map((task) => task.id)
        .filter((id) => ["human", "delegate"].includes(close.acceptances?.[id]?.by)
          && !isSameReview(acceptanceReview(id), report));
      if (reopened.length) {
        for (const id of reopened) {
          (close.voidedAcceptances ??= []).push({ id, ...close.acceptances[id] });
          delete close.acceptances[id];
          state.tasks[id].lifecycle = AWAITING_ACCEPTANCE;
          state.pendingStatusUpdates[id] = AWAITING_ACCEPTANCE;
        }
        close.lifecycle = "awaiting_acceptance";
        close.enteredAt = new Date().toISOString();
        close.reason = `the closeout review after acceptance recommends must-fix; ${reopened.join(", ")} await a human again`;
        saveState(state);
        if (pr !== PR_OFF) prRefresh = prRefresh.then(() => refreshEpicPr(report));
        await reapIntegratorPane();
        await prRefresh;
        say(
          `AUTO: the closeout review recommends \`must-fix\` (${decision.blocking.join("; ")}), and it is not the review gate(s) ${reopened.join(", ")} were accepted over. They are back to awaiting_acceptance. Read the review, then --accept=${reopened.join(",")} again.`,
        );
        observe("onGateReached", {
          taskIds: reopened,
          gate: "after",
          titles: reopened.map((id) => dag.tasks.find((task) => task.id === id)?.title ?? null),
          epic: supervisorEpic(),
          branch: dag.branch ?? baseBranch,
          run: runSnapshot(),
        });
        return;
      }
    }
    const fixReport = await runCloseoutFixer(report);
    const landed = landedSince(outcome);
    if (landed.length) {
      await keepEarlierCloseout();
      say(`AUTO: the epic is not closed yet: ${landed.join(", ")} landed after the review, so any task it was blocking runs now and the branch is reviewed again. The earlier review is kept in state.epicClose.redos.`);
      return REENTER_SCHEDULER;
    }
    close.outcome = closeOutcomeFor(outcome, decision);
    close.reason = outcome.reason;
    close.closedAt ??= new Date().toISOString();
    saveState(state);
    await prRefresh;
    await appendCloseRow({ root, once: true, say });
    await sweepEpicArtefacts();
    close.lifecycle = "closed";

    close.unpassedLanes = unpassedLanes({ root, dag, state });
    stageMinors(report);
    const closeoutPath = resolve(closeDir, "closeout.md");
    const markdown = renderCloseout(dag, state, report, fixReport);
    const keptCloseoutPath = resolve(closeDir, passFileName("closeout.md", startPass(closeDir, ["closeout.md"])));
    atomicWrite(keptCloseoutPath, markdown);
    atomicWrite(closeoutPath, markdown);
    close.closeout = {
      path: closeoutPath,
      keptPath: keptCloseoutPath,
      renderedAt: new Date().toISOString(),
      head: headSha(root),
      issueCommentedAt: null,
    };
    saveState(state);

    if (pr !== PR_OFF) {
      prRefresh = prRefresh.then(() => refreshEpicPr(report));
      await prRefresh;
      await postReviewMarker(outcome.status === "complete");
    }

    await postRunAccount({ markdown, fixReport });
    postIssueSafely(() => postCloseoutToIssue(markdown), "closeout");
    postIssueSafely(() => postMinorsToIssue(), "minors");
    try {
      saveState(state);
    } catch (error) {
      say(`AUTO: could not save state after the epic-issue posts (${String(error?.message ?? error)}); the reflection runs anyway.`);
    }
    await postReflection(await runCloseoutReflection(outcome));
    saveState(state);
    await reapIntegratorPane();
    say(`AUTO: epic closed — ${close.outcome}: ${close.reason}`);
    if (close.outcome === "completed_with_findings") {
      say(
        `AUTO: the closeout review recommends ${recommendationWords(close.verifier)} (${close.verifier.blocking.join("; ")}). These items are yours, on the branch and unmerged. See ${closeoutPath}.`,
      );
    }
  };

  try {
    reopenIfWorkResumed();

    say(
      `AUTO: continuous scheduler started (maxParallel=${Math.max(1, Number(config.maxParallel) || 1)}${baseBranch !== "main" ? `, base ${baseBranch}` : ""}${explicitTaskId ? `, explicit task ${explicitTaskId}` : ""}).`,
    );

    delete state.fatal;
    if (!autoRestarted) delete state.restart;
  } catch (error) {
    exitBeforeScheduler();
    throw error;
  }
  let exitCode = 0;
  let deferralMemo = new Map();
  try {
    for (;;) {
      reconcileDerivedLifecycles();
      if (!activeIntegrator) flushStatuses();
      if (!activeIntegrator && !infisicalHalt && canStartIntegration(state)) startIntegrator();
      if (!halted) {
        const planned = withProbeReservations(state);
        const machineSlots = explicitTaskId ? Infinity : admission.machineSlots(Object.keys(planned.activeWorkers ?? {}).length);
        const batch = planBuilderBatch(dag, config, planned, Date.now(), explicitTaskId, machineSlots);
        launchBatch(batch.picked.filter((task) => !activeBuilders.has(task.id)));
        const announcement = deferralAnnouncements(batch.deferred, deferralMemo);
        deferralMemo = announcement.announced;
        for (const line of announcement.lines) say(`AUTO: ${line}`);
      }

      if (
        halted &&
        !activeBuilders.size &&
        !activeIntegrator &&
        (!state.integrationQueue?.length || infisicalHalt)
      ) {
        flushStatuses();
        await supervisorChain;
        flushStatuses();
        close.lastHalt = { reason: halted, at: new Date().toISOString() };
        saveState(state);
        say(`AUTO: stopped after ${halted}. Fix the shared cause, then rerun.`);
        for (const line of salvageLines(state)) say(`AUTO: ${line}`);
        exitCode = 1;
        break;
      }

      if (schedulerDone(dag, state, Date.now(), explicitTaskId)) {
        if (blockedSupervisorPending) {
          await supervisorChain;
          blockedSupervisorPending = false;
          flushStatuses();
          continue;
        }
        flushStatuses();
        const gated = dag.tasks
          .filter(
            (task) =>
              task.humanGated &&
              lifecycleOf(task, state) === "pending" &&
              dependenciesPassed(task, dag, state),
          )
          .map((task) => task.id);
        gatedReady = gated;
        say(
          gated.length
            ? `AUTO: no automatic work remains; human-gated task(s) ready: ${gated.join(", ")}.`
            : "AUTO: no active, queued, or automatically runnable tasks remain.",
        );
        if (gated.length) {
          observe("onGateReached", {
            taskIds: gated,
            gate: "before",
            titles: gated.map(
              (id) => dag.tasks.find((task) => task.id === id)?.title ?? null,
            ),
            epic: supervisorEpic(),
            branch: dag.branch ?? baseBranch,
            run: runSnapshot(),
          });
        }
        if (!explicitTaskId) {
          let outcome = epicOutcome(dag, state);
          if (outcome.status === "awaiting_acceptance") {
            if (close.lifecycle !== "awaiting_acceptance") {
              close.lifecycle = "awaiting_acceptance";
              close.enteredAt = new Date().toISOString();
            }
            close.reason = outcome.reason;
            saveState(state);
            const closeoutReport = reviewIsCurrent() ? null : await ensureCloseoutVerifier(outcome);
            const delegated = outcome.awaiting.filter((id) => state.delegations?.[id]);
            if (delegated.length) {
              const epicId = normalizeId(dag.epic?.id ?? state.epic?.id ?? null);
              await runCloseoutFixer(closeoutReport ?? readVerifierReport(root, epicId));
              for (const id of delegated) {
                if (!releaseDelegatedGate(id)) say(`AUTO: gate ${id} stays parked — ${delegateWaitLine(id)}.`);
              }
              saveState(state);
              outcome = epicOutcome(dag, state);
              if (outcome.status !== "awaiting_acceptance") {
                if (await closeEpic(outcome) === REENTER_SCHEDULER) continue;
                break;
              }
              close.reason = outcome.reason;
              saveState(state);
            }
            if (pr !== PR_OFF) prRefresh = prRefresh.then(() => refreshEpicPr(closeoutReport));
            await reapIntegratorPane();
            await prRefresh;
            say(
              `AUTO: every task passed, but the epic cannot close: \`gate: after\` task(s) ${outcome.awaiting.join(", ")} await a human. Review them, then release with --accept=${outcome.awaiting.join(",")}.${close.verifier?.recommendation ? ` The closeout review recommends ${recommendationWords(close.verifier)} — read it before you accept.` : ""}`,
            );
            observe("onGateReached", {
              taskIds: outcome.awaiting,
              gate: "after",
              titles: outcome.awaiting.map(
                (id) => dag.tasks.find((task) => task.id === id)?.title ?? null,
              ),
              epic: supervisorEpic(),
              branch: dag.branch ?? baseBranch,
              run: runSnapshot(),
            });
          } else if (outcome.status === "complete" || outcome.status === "incomplete") {
            if (await closeEpic(outcome) === REENTER_SCHEDULER) continue;
          } else {
            say(`AUTO: the epic stays open — ${outcome.reason}.`);
          }
        }
        break;
      }

      const events = [...activeBuilders.values()];
      if (activeIntegrator) events.push(activeIntegrator);
      events.push(
        new Promise((resolveEvent) =>
          setTimeout(() => resolveEvent({ type: "timer" }), nextWakeDelay(state)),
        ),
      );
      const event = await Promise.race(events);
      if (event.type === "builder") finishBuilder(event);
      if (event.type === "integration") finishIntegration(event);
    }
    const parkedBy = (isCause) => dag.tasks
      .filter((task) => state.tasks[task.id]?.lifecycle === "ready_to_integrate" && isCause(state.tasks[task.id]) && !state.integrationQueue?.includes(task.id))
      .map((task) => task.id);
    const neverMerged = parkedBy((runtime) => runtime.mergerLaunchFailure);
    const parked = parkedBy((runtime) => runtime.diskFull?.where === "integration" && !runtime.mergerLaunchFailure);
    if (parked.length) {
      say(`AUTO: ${parked.join(", ")} parked after a full disk during integration; free space, then restart.`);
      exitCode = 1;
    }
    if (neverMerged.length) {
      say(`AUTO: ${neverMerged.join(", ")} parked because the merger never started; fix the launch, then restart.`);
      exitCode = 1;
    }
    const outcomeAtStop = explicitTaskId ? null : epicOutcome(dag, state);
    if (halted) runStop.stopped(STOP_KINDS.halt, halted);
    else if (parked.length) runStop.stopped(STOP_KINDS.halt, `full disk during the integration of ${parked.join(", ")}`);
    else if (neverMerged.length) runStop.stopped(STOP_KINDS.halt, `the merger never started for ${neverMerged.join(", ")}`);
    else if (outcomeAtStop?.status === "awaiting_acceptance" || (gatedReady.length && !["complete", "incomplete"].includes(outcomeAtStop?.status)))
      runStop.stopped(STOP_KINDS.humanGate, `waiting on ${[...gatedReady, ...(outcomeAtStop?.awaiting ?? [])].join(", ")}`);
    else runStop.stopped(STOP_KINDS.finished, outcomeAtStop?.reason ?? `task ${explicitTaskId}`);
  } catch (error) {
    const message = firstLineOf(error);
    runStop.stopped(STOP_KINDS.fatal, message);
    const at = new Date().toISOString();
    try {
      notify("orchestrator exited", `${at}: ${message}`, "orchestrator_fatal");
    } catch {}
    try {
      say(`AUTO: fatal — ${error?.stack ?? error?.message ?? error}`);
    } catch {}
    state.fatal = { at, message };
    try {
      error.fatal = state.fatal;
    } catch {}
    try {
      killLanes();
    } catch {}
    if (state.activeIntegrator?.integrationBase)
      try {
        restoreMain(root, state.activeIntegrator.integrationBase);
      } catch {}
    for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler);
    throw error;
  } finally {
    try {
      dashboardProcess?.stop();
    } catch {}
    state.orchestratorPid = null;
    state.dashboard = null;
    clearDashboardSkipped();
    try {
      saveState(state);
    } catch (error) {
      console.error(`AUTO: could not write final state — ${error.message}`);
    }
    release();
  }

  const finalOutcome = explicitTaskId ? null : epicOutcome(dag, state);
  const notYetRun = (finalOutcome?.pending ?? []).filter((id) => !gatedReady.includes(id));
  const finalReason = finalOutcome?.status === "in_progress" && gatedReady.length && !halted
    ? `waiting on human gate(s) ${gatedReady.join(", ")}${notYetRun.length ? `; task(s) ${notYetRun.join(", ")} have not run yet` : ""}`
    : finalOutcome?.reason ?? null;
  if (dag.tasks.length) await observe("onEpicEnded", {
    epic: supervisorEpic(),
    branch: dag.branch ?? baseBranch,
    halted,
    delivery: state.prDelivery ?? null,
    tally: {
      status: finalOutcome?.status ?? (explicitTaskId ? "single_task" : null),
      reason: finalReason,
      passed: finalOutcome ? dag.tasks.filter((task) => lifecycleOf(task, state) === "passed").map((task) => task.id) : [],
      failed: finalOutcome?.failed ?? [],
      pending: finalOutcome?.pending ?? [],
      awaiting: finalOutcome?.awaiting ?? [],
      gated: gatedReady,
      epicClose: close.lifecycle ?? null,
      outcome: close.outcome ?? null,
    },
    run: runSnapshot(),
    verifier: close.verifier
      ? {
          status: close.verifier.skipped ? "skipped" : "ran",
          recommendation: close.verifier.recommendation ?? null,
          judgement: judgementOf(close.verifier),
          skippedGates: close.verifier.skippedGates ?? [],
          blocking: close.verifier.blocking ?? [],
          ...closeoutItems(),
          reportPath: close.verifier.reportPath ?? null,
        }
      : null,
    closeoutPath: close.closeout?.path && existsSync(close.closeout.path) ? close.closeout.path : null,
  });
  await supervisorChain;
  try {
    if (state.pendingLedgerEntries?.length) flushStatuses();
  } catch (error) {
    say(`AUTO: WARN the supervisor's last ledger entry was not committed — ${error.message}`);
  }
  const leftover = stopProcessesUnder([worktreeRoot(root), isEpicCheckout(root) ? root : null]);
  if (leftover.length) say(`AUTO: stopped ${leftover.length} leftover lane process(es): ${leftover.join(", ")}.`);
  return exitCode;
};

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name) =>
    args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
  const dagPath = flag("dag");
  if (!dagPath) {
    console.error(
      "AUTO: no task DAG. Pass --dag=<path to a JSON file of { epic, branch, tasks: [...] }>.",
    );
    process.exit(1);
  }
  let dag;
  try {
    dag = JSON.parse(readFileSync(resolve(process.cwd(), dagPath), "utf8"));
  } catch (error) {
    console.error(`AUTO: cannot read DAG ${dagPath}: ${error.message}`);
    process.exit(1);
  }
  process.exitCode = await runAuto({
    config: loadConfig(process.cwd()),
    dag,
    baseBranch: flag("base") || "main",
    explicitTaskId: flag("task"),
    runtime: flag("runtime"),
    refreshAuth: args.includes("--refresh-auth"),
    customInstructions: flag("instructions"),
    accept: (flag("accept") ?? "").split(",").map((id) => id.trim()).filter(Boolean),
    acceptForce: args.includes("--force"),
    epicBase: flag("epic-base") || "main",
    dagPath,
  });
}
