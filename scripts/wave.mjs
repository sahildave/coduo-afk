#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  atomicWrite,
  checkFailed,
  checkFailureReason,
  configPath,
  ensureDir,
  isMainModule,
  isStatusFlushPath,
  PROGRESS_DIR,
  PROGRESS_FILE,
  loadConfig,
  parseArgv,
  parseStatusPaths,
  run,
  shellQuote,
} from "./lib.mjs";
import { ARCHIVED } from "./archive.mjs";
import { builderRunDir } from "./worker.mjs";
import { verifierDecision, verifierReportPath } from "./verifier.mjs";
import { readCloseoutGate } from "./fixer.mjs";
import { appendCloseRow } from "./measure.mjs";
import { createEpicWorktree, hookFailureLines, teardownWorktree } from "./worktree.mjs";
import { removeWaveRefs, teardownRecordedLanes } from "./teardown.mjs";
import { readWaveDirectory, renderRefusals, renderWaveDag } from "./wave-loader.mjs";
import {
  ATTEMPT_BUDGET,
  WAVE_CAP,
  emptyWaveLog,
  fastForwardDecision,
  dirtyBlockers,
  planReviewDecision,
  doneFileMoves,
  followUpFiles,
  haltDecision,
  isTerminal,
  mergeWaveTasks,
  recordWave,
  renderDigest,
  resumePlan,
  taskLedger,
  verifierStatus,
  waveBranchDecision,
  waveFrontier,
  waveHasMergedWork,
  waveId,
} from "./wave-driver.mjs";

const usage = `Usage:
  node scripts/wave.mjs validate <dir> [--json]
  node scripts/wave.mjs run <dir> --base=<branch> [--cap=<n>]
  node scripts/wave.mjs accept <dir> <task-id>
  node scripts/wave.mjs stop`;

export const acceptWaveTask = ({ root, dir, taskId, say = console.log }) => {
  const waveDir = resolve(root, dir);
  const config = existsSync(configPath(root)) ? loadConfig(root) : {};
  let loaded;
  try { loaded = readWaveDirectory(waveDir, { defaultChecks: config.defaultChecks ?? [] }); }
  catch (error) { say(`WAVE: ${error.message}`); return 1; }
  const ids = new Set(loaded.ok ? loaded.dag.tasks.map((task) => task.id) : []);
  if (!ids.has(taskId)) {
    say(`WAVE: cannot accept unknown task id \`${taskId}\`.`);
    return 1;
  }
  let log;
  try { log = readWaveLog(waveDir, null); }
  catch (error) { say(`WAVE: ${error.message}`); return 1; }
  const wave = [...(log.waves ?? [])].reverse().find((entry) => entry.tasks?.[taskId]);
  if (!wave) {
    say(`WAVE: task \`${taskId}\` has no ledger record to accept.`);
    return 1;
  }
  wave.tasks[taskId] = { ...wave.tasks[taskId], outcome: "no-op", acceptedAt: new Date().toISOString() };
  atomicWrite(waveLogPath(waveDir), `${JSON.stringify(log, null, 2)}\n`);
  say(`WAVE: accepted ${taskId} as terminal no-op; it will not be scheduled on resume.`);
  return 0;
};

export const stopWaveRun = ({ root, say = console.log, teardown = teardownRecordedLanes }) => {
  const path = resolve(root, ".afk", "state.json");
  let state;
  try { state = JSON.parse(readFileSync(path, "utf8")); }
  catch { say(`WAVE: no run state at ${path}; nothing to stop.`); return 1; }
  let setup = null;
  try { setup = existsSync(configPath(root)) ? loadConfig(root).worktreeSetup ?? null : null; }
  catch (error) { say(`WAVE: .afk-setup/config.yaml did not load (${error.message}); worktreeSetup.teardown hooks will not run.`); }
  const fates = teardown(state, { teardown: (lane) => teardownWorktree({ worktree: lane.worktree, setup }) });
  if (!fates.length) { say("WAVE: run state contains no live lane pid to stop."); return 1; }
  for (const fate of fates) {
    say(`WAVE: pid ${fate.pid} (${fate.role} ${fate.taskId}): ${fate.fate}.`);
    for (const line of hookFailureLines(fate.taskId, fate.teardown)) say(`WAVE: ${line}`);
  }
  return 0;
};

export const cliWaveValidate = ({ root, dir, json }) => {
  const config = existsSync(configPath(root)) ? loadConfig(root) : null;
  if (!config && !json) {
    console.log(
      `WAVE: no .afk-setup/config.yaml at ${configPath(root)} — every task without its own \`checks:\` will be refused as ungateable.`,
    );
  }
  let result;
  try {
    result = readWaveDirectory(resolve(root, dir), {
      defaultChecks: config?.defaultChecks ?? [],
    });
  } catch (error) {
    console.log(`WAVE: ${error.message}`);
    return 1;
  }
  if (!result.ok) {
    console.log(json ? JSON.stringify({ ok: false, refusals: result.refusals }, null, 2) : renderRefusals(result.refusals));
    return 1;
  }
  console.log(json ? JSON.stringify(result.dag, null, 2) : renderWaveDag(result.dag, result.done));
  return 0;
};

export const listTaskFiles = (waveDir, side) => {
  const path = join(waveDir, side);
  if (!existsSync(path)) return [];
  return readdirSync(path).filter((name) => name.endsWith(".md"));
};

export const fileDoneTasks = ({ git, root, waveDir, names, say }) => {
  if (names.length === 0) return [];
  ensureDir(join(waveDir, "tasks-done"));
  const moved = [];
  for (const name of names) {
    const result = git(
      root,
      `mv ${shellQuote(join(waveDir, "tasks-todo", name))} ${shellQuote(join(waveDir, "tasks-done", name))}`,
    );
    if (result.status === 0) moved.push(name);
    else say(`WAVE: could not file ${name} under tasks-done/: ${(result.stderr || result.stdout || "").trim()}`);
  }
  return moved;
};

const gitIn = (cwd, command) => run(`git ${command}`, { cwd });

export const waveLogPath = (dir) => join(dir, ".wave-log.json");

export const readWaveLog = (dir, base) => {
  const path = waveLogPath(dir);
  if (!existsSync(path)) return emptyWaveLog(base);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path} is unreadable (${error.message}) — it is the driver's only memory across a wave boundary, and starting fresh would re-run merged work. Fix or delete it deliberately.`);
  }
};

export const waveTaskResults = (runRoot, taskIds) => {
  const path = resolve(runRoot, ".afk", "state.json");
  let state = null;
  try {
    state = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  return Object.fromEntries(
    taskIds.map((id) => {
      const task = state?.tasks?.[id];
      return [id, {
        outcome: task?.lifecycle ?? "pending",
        attempts: Number(task?.builderAttempt) || 0,
      }];
    }),
  );
};

export const collectFailureEvidence = (runRoot, results) => {
  const evidence = [];
  for (const [id, result] of Object.entries(results)) {
    if (result.outcome === "passed") continue;
    for (let attempt = 1; attempt <= Math.max(1, result.attempts); attempt += 1) {
      let verification;
      try {
        verification = JSON.parse(
          readFileSync(resolve(builderRunDir(runRoot, id, attempt), "verification.json"), "utf8"),
        );
      } catch { continue; }
      const failed = (verification.checks ?? []).find((check) => checkFailed(check));
      evidence.push({
        id,
        attempt,
        command: failed?.command ?? null,
        reason: failed?.timedOut ? checkFailureReason(failed) : null,
        output: failed ? String(failed.output ?? "").trim().slice(0, 4_000) : null,
        note: failed
          ? null
          : verification.timedOut
            ? `No check failed; the agent process timed out after ${verification.durationMs ?? "unknown"}ms.`
            : `No check failed; the agent process exited ${verification.agentExitCode ?? "non-zero"}.`,
      });
    }
  }
  return evidence;
};

export const collectBrokerDenials = (runRoot, results) => {
  const denials = {};
  for (const id of Object.keys(results)) {
    let denied = 0;
    const subjects = new Set();
    const taskDir = dirname(builderRunDir(runRoot, id, 1));
    let dirs = [];
    try { dirs = readdirSync(taskDir).filter((name) => /^builder-\d+$/.test(name)); } catch {}
    for (const dir of dirs) {
      let broker;
      try {
        broker = JSON.parse(readFileSync(resolve(taskDir, dir, "verification.json"), "utf8")).brokerDecisions;
      } catch {
        continue;
      }
      if (!broker?.denied) continue;
      denied += broker.denied;
      for (const entry of broker.entries ?? [])
        if (entry.behavior === "deny") for (const subject of entry.subjects ?? []) subjects.add(subject);
    }
    if (denied) denials[id] = { denied, subjects: [...subjects] };
  }
  return denials;
};

export const readVerifier = (runRoot, id) => {
  try {
    return verifierDecision(JSON.parse(readFileSync(verifierReportPath(runRoot, id), "utf8")));
  } catch {
    return null;
  }
};

export const archiveWaveRun = ({ runRoot, root, id }) => {
  const target = resolve(root, ".afk", "archive", id);
  ensureDir(target);
  const moved = [];
  for (const entry of ARCHIVED) {
    const source = resolve(runRoot, ".afk", entry);
    if (!existsSync(source)) continue;
    try {
      renameSync(source, resolve(target, entry));
    } catch {
      if (run(`cp -R ${shellQuote(source)} ${shellQuote(resolve(target, entry))}`).status !== 0) continue;
      rmSync(source, { recursive: true, force: true });
    }
    moved.push(entry);
  }
  return { target, moved };
};

const WAVE_EVIDENCE = [PROGRESS_FILE, PROGRESS_DIR, ".afk-runs"];
export const archiveWaveEvidence = ({ worktree, target }) => {
  ensureDir(target);
  const moved = [];
  for (const entry of WAVE_EVIDENCE) {
    const source = resolve(worktree, entry);
    if (!existsSync(source)) continue;
    const dest = resolve(target, entry);
    ensureDir(dirname(dest));
    const staging = `${dest}.incoming`;
    rmSync(staging, { recursive: true, force: true });
    if (run(`cp -R ${shellQuote(source)} ${shellQuote(staging)}`).status !== 0) {
      rmSync(staging, { recursive: true, force: true });
      continue;
    }
    rmSync(dest, { recursive: true, force: true });
    renameSync(staging, dest);
    moved.push(entry);
  }
  return { moved };
};

const afkEntry = () => resolve(dirname(fileURLToPath(import.meta.url)), "..", "afk.mjs");

const spawnWaveRun = ({ runRoot, dagPath, branch }) => {
  const result = spawnSync(
    process.execPath,
    [afkEntry(), "auto", `--dag=${dagPath}`, `--base=${branch}`],
    { cwd: runRoot, stdio: "inherit" },
  );
  return { status: result.status ?? 1 };
};

const spawnWavePlanReview = async ({ root, config, dag, runDir, say }) => {
  const { renderPlanReview, runPlanReview } = await import("./plan-review.mjs");
  const outcome = await runPlanReview({
    root,
    config: config ?? {},
    epic: dag.epic,
    dag,
    metrics: null,
    started: new Set(),
    runDir,
  });
  say(renderPlanReview(outcome));
  return outcome;
};

export const cliWaveRun = async ({
  root,
  dir,
  base,
  cap = WAVE_CAP,
  io = {},
  say = console.log,
}) => {
  const git = io.git ?? gitIn;
  const runWave = io.runWave ?? spawnWaveRun;
  const planReview = io.planReview ?? spawnWavePlanReview;
  const makeWorktree = io.makeWorktree ?? createEpicWorktree;
  const removeWorktree = io.removeWorktree ?? (({ worktree }) => git(root, `worktree remove --force ${shellQuote(worktree)}`));
  const now = io.now ?? (() => new Date().toISOString());

  const waveDir = resolve(root, dir);
  if (!base) {
    say("WAVE: `afk wave run` needs --base=<branch>. There is no default: the runner's hardcoded `main` is how a wave lands on a stale base without saying so.");
    return 1;
  }

  const config = existsSync(configPath(root)) ? loadConfig(root) : {};
  let loaded;
  try {
    loaded = readWaveDirectory(waveDir, { defaultChecks: config.defaultChecks ?? [] });
  } catch (error) {
    say(`WAVE: ${error.message}`);
    return 1;
  }
  if (!loaded.ok) {
    say(renderRefusals(loaded.refusals));
    return 1;
  }
  const dag = loaded.dag;
  const frozenFiles = listTaskFiles(waveDir, "tasks-todo");

  const head = git(root, "rev-parse --abbrev-ref HEAD").stdout.trim();
  if (head !== base) {
    say(`WAVE: this checkout is on \`${head}\`, not \`${base}\`. The driver owns the base checkout — check it out, or pass the branch you are on.`);
    return 1;
  }

  const driverOwned = [relative(root, waveLogPath(waveDir)), "docs/afk-runs/"];

  const trackedDirty = () =>
    dirtyBlockers(
      parseStatusPaths(git(root, "status --porcelain -z").stdout, { includeUntracked: false }),
      driverOwned,
    );

  const dirty = trackedDirty();
  if (dirty.length) {
    say(`WAVE: this checkout has uncommitted tracked changes and the driver moves its branch ref: ${dirty.join(", ")}. Commit or stash them.`);
    return 1;
  }

  let log;
  try {
    log = readWaveLog(waveDir, base);
  } catch (error) {
    say(`WAVE: ${error.message}`);
    return 1;
  }
  if (log.base && log.base !== base) {
    say(`WAVE: ${waveLogPath(waveDir)} records base \`${log.base}\`, and you passed \`${base}\`. Refusing: the recorded shas are against the other branch.`);
    return 1;
  }
  log.base = base;

  const plan = resumePlan(log);
  if (plan.mergedWaves.length) {
    say(`WAVE: resuming — ${plan.mergedWaves.map((wave) => wave.id).join(", ")} already merged and skipped.`);
  }
  if (plan.replay) {
    say(`WAVE: ${plan.replay.id} was recorded \`${plan.replay.outcome}\`; replaying it from ${plan.replay.baseSha}.`);
  }

  if (!log.planReview) {
    const review = planReviewDecision(
      await planReview({
        root,
        config,
        dag,
        runDir: resolve(root, ".afk", "plan-review", dag.epic.id),
        say,
      }),
    );
    if (!review.allowed) {
      say(`WAVE: plan review refused ${dir} (${review.status}) — ${review.reason}`);
      say(`WAVE: no branch, worktree or lane was created. Fix the tasks or GOAL.md in ${dir} and re-run.`);
      return 1;
    }
    log.planReview = { status: review.status, reviewedAt: now(), tasks: dag.tasks.length };
  } else {
    say(`WAVE: plan review already recorded (${log.planReview.status}, ${log.planReview.reviewedAt}) — the graph is frozen, so it is not re-run.`);
  }

  let index = plan.nextIndex;
  for (;;) {
    const ledger = taskLedger(log);
    const halt = haltDecision({ dag, ledger });
    if (halt.halt) {
      say(`WAVE: halting — ${halt.reason}`);
      return 1;
    }
    const taskIds = waveFrontier({ dag, ledger, cap });
    if (taskIds.length === 0) {
      say(`WAVE: no runnable tasks remain. ${Object.values(ledger).filter((entry) => entry.outcome === "passed").length} of ${dag.tasks.length} task(s) passed.`);
      return 0;
    }

    const id = waveId(index);
    const startedAt = now();
    const recorded = (log.waves ?? []).find((wave) => wave.id === id);
    const hasMergedWork = waveHasMergedWork(recorded);
    const baseSha = (hasMergedWork ? recorded?.baseSha : null)
      ?? git(root, `rev-parse ${shellQuote(base)}`).stdout.trim();
    if (!baseSha) {
      say(`WAVE: cannot resolve \`${base}\` to a sha.`);
      return 1;
    }
    if (recorded?.baseSha && recorded.baseSha !== baseSha)
      say(`WAVE: ${id} recorded no passed task, so its recorded base ${recorded.baseSha} is not replayed; it is re-cut from ${base} as it stands now (${baseSha}).`);

    const waveTaskSpecs = dag.tasks.filter((task) => taskIds.includes(task.id));

    const branchSha = git(root, `rev-parse --verify --quiet ${shellQuote(`refs/heads/${id}`)}`).stdout.trim();
    const branchAheadOf = (from, sha) => {
      const counted = git(root, `rev-list --count ${shellQuote(`${from}..${sha}`)}`);
      return counted.status !== 0 || Number(counted.stdout.trim()) !== 0;
    };
    const branchWorkAheadOf = (from, sha) => {
      const listed = git(root, `log --format= --name-only ${shellQuote(`${from}..${sha}`)}`);
      if (listed.status !== 0) return true;
      const files = listed.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
      return files.length === 0 || !files.every(isStatusFlushPath);
    };
    const branchPlan = waveBranchDecision({
      id,
      branchSha: branchSha || null,
      baseSha,
      hasRecord: Boolean(recorded),
      hasMergedWork,
      branchAheadOfBase: Boolean(branchSha) && branchAheadOf(base, branchSha),
      branchWorkAheadOfBase: Boolean(branchSha) && branchWorkAheadOf(base, branchSha),
      baseIsAncestor: Boolean(branchSha)
        && git(root, `merge-base --is-ancestor ${shellQuote(baseSha)} ${shellQuote(branchSha)}`).status === 0,
    });
    say(`WAVE: ${branchPlan.reason}`);
    if (branchPlan.action === "refuse") return 1;
    if (branchPlan.action === "recreate") {
      const cleared = removeWaveRefs({ git, root, branch: id, removeWorktree });
      if (!cleared.branchGone) {
        say(`WAVE: refusing — \`${id}\` could not be removed: ${cleared.notes.join("; ")}. Remove it by hand and re-run.`);
        return 1;
      }
      if (!cleared.worktreeGone)
        say(`WAVE: \`${id}\`'s branch was recreated but its worktree could not be removed: ${cleared.notes.join("; ")}.`);
    }
    if (branchPlan.action !== "reuse") {
      const cut = git(root, `branch ${shellQuote(id)} ${shellQuote(baseSha)}`);
      if (cut.status !== 0) {
        say(`WAVE: cannot cut ${id} from ${baseSha}: ${cut.stderr || cut.stdout}`);
        return 1;
      }
    }

    let worktree;
    try {
      ({ worktree } = makeWorktree({ root, branch: id, epicId: id, setup: config.worktreeSetup }));
    } catch (error) {
      say(`WAVE: ${error.message}`);
      return 1;
    }
    say(`WAVE: ${id} — ${taskIds.length} task(s) in ${worktree}: ${taskIds.join(", ")}`);

    const waveDag = {
      ...dag,
      epic: { ...dag.epic, id },
      branch: id,
      tasks: waveTaskSpecs.map((task) => ({
        ...task,
        dependsOn: [],
      })),
    };
    const dagPath = resolve(worktree, ".afk", `${id}.json`);
    atomicWrite(dagPath, `${JSON.stringify(waveDag, null, 2)}\n`);

    runWave({ runRoot: worktree, dagPath, branch: id, taskIds });

    const results = waveTaskResults(worktree, taskIds);
    const failures = collectFailureEvidence(worktree, results);
    const brokerDenials = collectBrokerDenials(worktree, results);
    const decision = readVerifier(worktree, id);
    const closeoutGate = readCloseoutGate(worktree, id);
    const isAncestor = git(root, `merge-base --is-ancestor ${shellQuote(base)} ${shellQuote(id)}`).status === 0;

    const waveTasks = mergeWaveTasks(recorded?.tasks, results);
    const merged = recordWave(log, { id, tasks: waveTasks });
    const decidedLedger = taskLedger(merged);
    const fastForward = fastForwardDecision({
      waveTasks: taskIds,
      ledger: decidedLedger,
      isAncestor,
      divergence: {
        base,
        id,
        baseSha,
        baseNow: git(root, `rev-parse ${shellQuote(base)}`).stdout.trim(),
        ahead: Number(git(root, `rev-list --count ${shellQuote(`${baseSha}..${base}`)}`).stdout.trim()) || 0,
      },
    });

    let headSha = null;
    if (fastForward.allowed) {
      const status = git(root, "status --porcelain -z").stdout;
      const carried = dirtyBlockers(parseStatusPaths(status, { includeUntracked: false }), driverOwned);
      const collided = dirtyBlockers(parseStatusPaths(status), driverOwned)
        .filter((path) => !carried.includes(path))
        .filter((path) => git(root, `cat-file -e ${shellQuote(`${id}:${path}`)}`).status === 0);
      const stashed = [...carried, ...collided];
      const stashLabel = `afk wave: ${id} boundary`;
      if (stashed.length) {
        const untrackedFlag = collided.length ? "-u " : "";
        const push = git(root, `stash push ${untrackedFlag}-m ${shellQuote(stashLabel)} -- ${stashed.map(shellQuote).join(" ")}`);
        if (push.status !== 0) {
          say(`WAVE: refusing to move ${base} — your uncommitted changes to ${stashed.join(", ")} could not be stashed first and the fast-forward would discard them: ${(push.stderr || push.stdout || "").trim()}`);
          return 1;
        }
      }
      const move = git(root, `update-ref ${shellQuote(`refs/heads/${base}`)} ${shellQuote(id)}`);
      if (move.status !== 0) {
        if (stashed.length) git(root, "stash pop");
        say(`WAVE: refusing — could not move ${base} to ${id}: ${move.stderr || move.stdout}`);
        return 1;
      }
      git(root, "reset --hard HEAD");
      if (stashed.length) {
        if (git(root, "stash pop").status === 0) {
          say(`WAVE: carried ${stashed.length} uncommitted change(s) across the ${id} boundary: ${stashed.join(", ")}.`);
        } else {
          git(root, "reset --hard HEAD");
          say(`WAVE: your uncommitted changes to ${stashed.join(", ")} conflict with ${id} and were NOT re-applied. They are kept as the stash \`${stashLabel}\` — \`git stash list\`, then \`git stash pop\` once the run is over.`);
        }
      }
      headSha = git(root, `rev-parse ${shellQuote(base)}`).stdout.trim();
      say(`WAVE: ${base} fast-forwarded to ${id} (${headSha}).`);
    } else {
      say(`WAVE: ${id} not moved onto ${base} — ${fastForward.reason}`);
    }

    const afterLedger = taskLedger(merged);
    const halted = haltDecision({ dag, ledger: afterLedger });
    await appendCloseRow({ root: worktree, epicId: id, once: true, say });
    const archive = archiveWaveRun({ runRoot: worktree, root, id });
    const digestPath = resolve(root, "docs", "afk-runs", `${id}.md`);
    atomicWrite(
      digestPath,
      renderDigest({
        id,
        base,
        baseSha,
        headSha,
        startedAt,
        finishedAt: now(),
        maxParallel: Math.max(1, Number(config.maxParallel) || 1),
        tasks: taskIds.map((taskId) => ({
          id: taskId,
          outcome: afterLedger[taskId]?.outcome ?? "pending",
          attempts: afterLedger[taskId]?.attempts ?? 0,
          dead: afterLedger[taskId]?.outcome !== "passed" && (afterLedger[taskId]?.attempts ?? 0) >= ATTEMPT_BUDGET,
          broker: brokerDenials[taskId] ?? null,
        })),
        failures,
        verifier: {
          status: verifierStatus(decision),
          disputed: [...(decision?.blocking ?? []), ...(decision?.notes ?? [])],
        },
        closeoutGate,
        followUps: followUpFiles(frozenFiles, listTaskFiles(waveDir, "tasks-todo")),
        fastForward,
        halt: halted,
        archive: archive.target,
      }),
    );

    const outcome = halted.halt && !fastForward.allowed ? "halted" : fastForward.verdict;
    log = recordWave(merged, {
      id,
      branch: id,
      baseSha,
      headSha,
      maxParallel: Math.max(1, Number(config.maxParallel) || 1),
      tasks: waveTasks,
      verifier: verifierStatus(decision),
      digest: `docs/afk-runs/${id}.md`,
      outcome,
    });
    atomicWrite(waveLogPath(waveDir), `${JSON.stringify(log, null, 2)}\n`);

    const survives = taskIds.some((taskId) => isTerminal(afterLedger, taskId));
    if (!survives) archiveWaveEvidence({ worktree, target: archive.target });
    const cleared = removeWaveRefs({ git, root, worktree, branch: survives ? null : id, removeWorktree });
    if (!survives) {
      say(cleared.branchGone && cleared.worktreeGone
        ? `WAVE: ${id} reached no terminal task outcome; its worktree and branch are removed, so the next cut is made from ${base} rather than from this wave's base.`
        : `WAVE: ${id} reached no terminal task outcome and could not be fully cleared: ${cleared.notes.join("; ")}. Remove it by hand, or the next cut will find it.`);
    } else if (!cleared.worktreeGone) {
      say(`WAVE: ${id}'s worktree could not be removed: ${cleared.notes.join("; ")}.`);
    }

    if (fastForward.allowed) {
      const filed = fileDoneTasks({
        git,
        root,
        waveDir,
        names: doneFileMoves({
          dag,
          ledger: afterLedger,
          todoFiles: listTaskFiles(waveDir, "tasks-todo"),
          doneFiles: listTaskFiles(waveDir, "tasks-done"),
        }),
        say,
      });
      if (filed.length) say(`WAVE: filed ${filed.length} task file(s) under ${dir}/tasks-done/: ${filed.join(", ")}`);
      const paths = [
        waveLogPath(waveDir),
        ...(log.waves ?? [])
          .map((wave) => resolve(root, wave.digest ?? join("docs", "afk-runs", `${wave.id}.md`)))
          .filter((path) => existsSync(path)),
        ...filed.flatMap((name) => [join(waveDir, "tasks-todo", name), join(waveDir, "tasks-done", name)]),
      ];
      const present = paths.filter((path) => existsSync(path));
      if (present.length) git(root, `add ${present.map(shellQuote).join(" ")}`);
      const commit = git(root, `commit -m ${shellQuote(`afk wave: ${id} ${outcome}`)} -- ${paths.map(shellQuote).join(" ")}`);
      if (commit.status !== 0)
        say(`WAVE: ${id} merged, but its bookkeeping commit failed: ${(commit.stderr || commit.stdout || "").trim()}. The log, the digest and the task-file moves are in the working tree; commit them by hand.`);
    }

    if (!fastForward.allowed) {
      say(`WAVE: stopping after ${id}. Digest: docs/afk-runs/${id}.md`);
      return 1;
    }
    if (halted.halt) {
      say(`WAVE: halting — ${halted.reason}. Digest: docs/afk-runs/${id}.md`);
      return 1;
    }
    index += 1;
  }
};

if (isMainModule(import.meta.url)) {
  const { flags, positional } = parseArgv(process.argv.slice(2), ["json", "base", "cap"], { command: "wave" });
  const [verb, dir, taskId] = positional;
  if (verb === "accept" && dir && taskId)
    process.exit(acceptWaveTask({ root: process.cwd(), dir, taskId }));
  if (verb === "stop" && !dir)
    process.exit(stopWaveRun({ root: process.cwd() }));
  if (verb === "run" && dir) {
    process.exit(await cliWaveRun({
      root: process.cwd(),
      dir,
      base: typeof flags.base === "string" ? flags.base : null,
      cap: Number(flags.cap) || WAVE_CAP,
    }));
  }
  if (verb !== "validate" || !dir) {
    console.log(usage);
    process.exit(1);
  }
  process.exit(cliWaveValidate({ root: process.cwd(), dir, json: Boolean(flags.json) }));
}
