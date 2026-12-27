import { gateRan, gateSkipNote } from "./check-groups.mjs";

const allPassed = (gate) => (gate.rerun?.passed
  ? `all exited 0, \`${gate.rerun.command}\` on one rerun after a red read as the environment (${(gate.rerun.evidence ?? []).join("; ")})`
  : "all exited 0");

export const renderCloseoutGateLine = (gate) => {
  const line = closeoutGateLine(gate);
  return gate?.reusedAt && gate.reusedAt !== gate.fixSha && gate.status === "passed" && !gate.setAside
    ? `${line} Reused at \`${gate.reusedAt}\`: only runner status commits since, so the chain was not re-run.`
    : line;
};

const closeoutGateLine = (gate) => {
  if (!gate) {
    return "closeout fix gated: **n/a** — no fix pass ran, so nothing landed after the gates.";
  }
  const at = gate.fixSha ? `\`${gate.fixSha}\`` : gate.head ? `\`${gate.head}\`` : "(unknown commit)";
  if (gate.setAside) {
    return `closeout fix \`${gate.setAside.sha}\` set aside on \`${gate.setAside.ref}\` — ${gate.setAside.why}. The branch stays at \`${gate.setAside.tip}\` (gate ${gate.status}); the fix pass's findings are open again.`;
  }
  const count = gateRan(gate).length;
  const skipNote = gateSkipNote(gate);
  if (gate.status === "no_commit") {
    return `closeout fix gated: **n/a** — the fix pass committed nothing, so it added nothing after the gates; the tip is ${at}.`;
  }
  if (gate.source === "baseline" && gate.status === "passed") {
    return `closeout tip ${at} gated: **yes** — ${gate.head === gate.headBefore ? "no fix commit; " : ""}the baseline ran the same ${count} check(s) over it and ${allPassed(gate)}.`;
  }
  const tipOnly = Boolean(gate.fixSha && gate.fixSha === gate.headBefore);
  if (tipOnly && gate.status === "passed") {
    return `closeout tip ${at} gated: **yes** — no fix commit; ${skipNote ? "the chain" : "the full chain"} (${count} check(s)${skipNote}) ran over the tip before the closeout review; ${allPassed(gate)}.`;
  }
  if (tipOnly && gate.status === "failed") {
    return `closeout tip ${at} gated: **yes**, and it ${gate.timedOut ? "TIMED OUT" : "FAILED"} — \`${gate.failingCommand}\` ${gate.timedOut ? "was killed at the bound" : `exited ${gate.failingCode ?? "non-zero"}`}. The epic's outcome is unchanged.`;
  }
  if (gate.status === "passed") {
    return `closeout fix ${at} gated: **yes** — ${count} check(s) re-run${skipNote} over it after the gates had passed below it; ${allPassed(gate)}.`;
  }
  if (gate.status === "failed") {
    if (gate.timedOut) {
      return `closeout fix ${at} gated: **yes**, and it TIMED OUT — \`${gate.failingCommand}\` was killed at the bound, so the tip is unverified rather than known broken. The epic's outcome is unchanged because this pass never owns it.`;
    }
    return `closeout fix ${at} gated: **yes**, and it FAILED — \`${gate.failingCommand}\` exited ${gate.failingCode ?? "non-zero"}. The tip is broken; the epic's outcome is unchanged because this pass never owns it.`;
  }
  return `closeout fix ${at} gated: **no** — ${gate.problem ?? "the chain could not be run"}.`;
};

export const WAVE_CAP = 12;

export const ATTEMPT_BUDGET = 3;

export const ORPHAN_HALT_RATIO = 0.25;

export const waveId = (index) => `wave-${String(index).padStart(2, "0")}`;

export const emptyWaveLog = (base) => ({ version: 1, base, waves: [], planReview: null });

export const taskLedger = (log) => {
  const ledger = {};
  for (const wave of log?.waves ?? []) {
    for (const [id, record] of Object.entries(wave?.tasks ?? {})) {
      const previous = ledger[id] ?? { outcome: "pending", attempts: 0 };
      ledger[id] = {
        outcome: record?.outcome ?? previous.outcome,
        attempts: previous.attempts + (Number(record?.attempts) || 0),
      };
    }
  }
  return ledger;
};

export const hasPassed = (ledger, id) => ledger[id]?.outcome === "passed";

export const isTerminal = (ledger, id) =>
  ledger[id]?.outcome === "passed" || ledger[id]?.outcome === "no-op";

const filedDone = (dag, id) => {
  const done = dag?.done;
  return Array.isArray(done) ? done.includes(id) : done instanceof Set ? done.has(id) : false;
};

const taskDone = (dag, ledger, id) => filedDone(dag, id) || isTerminal(ledger, id);

export const isDead = (ledger, id, budget = ATTEMPT_BUDGET) => {
  const record = ledger[id];
  if (!record || isTerminal(ledger, id)) return false;
  return record.attempts >= budget;
};

export const deadTasks = (dag, ledger, budget = ATTEMPT_BUDGET) =>
  new Set((dag?.tasks ?? []).map((task) => task.id).filter((id) => !filedDone(dag, id) && isDead(ledger, id, budget)));

export const unreachableTasks = (dag, dead) => {
  const orphaned = new Set();
  for (let changed = true; changed; ) {
    changed = false;
    for (const task of dag?.tasks ?? []) {
      if (dead.has(task.id) || orphaned.has(task.id)) continue;
      if (!task.dependsOn?.some((id) => dead.has(id) || orphaned.has(id))) continue;
      orphaned.add(task.id);
      changed = true;
    }
  }
  return orphaned;
};

export const waveFrontier = ({ dag, ledger, budget = ATTEMPT_BUDGET, cap = WAVE_CAP }) => {
  const runnable = (dag?.tasks ?? []).filter((task) => {
    if (taskDone(dag, ledger, task.id)) return false;
    if (isDead(ledger, task.id, budget)) return false;
    return (task.dependsOn ?? []).every((id) => taskDone(dag, ledger, id));
  });
  return runnable.slice(0, Math.max(1, cap)).map((task) => task.id);
};

export const haltDecision = ({ dag, ledger, budget = ATTEMPT_BUDGET, ratio = ORPHAN_HALT_RATIO }) => {
  const outstanding = (dag?.tasks ?? []).filter((task) => !taskDone(dag, ledger, task.id));
  const dead = deadTasks(dag, ledger, budget);
  const orphaned = [...unreachableTasks(dag, dead)];
  const share = outstanding.length ? orphaned.length / outstanding.length : 0;
  const halt = outstanding.length > 0 && share > ratio;
  return {
    halt,
    dead: [...dead],
    orphaned,
    remaining: outstanding.length,
    share,
    reason: halt
      ? `${orphaned.length} of ${outstanding.length} remaining task(s) — ${Math.round(share * 100)}% — are unreachable behind dead task(s) ${[...dead].join(", ")}; over the ${Math.round(ratio * 100)}% halt threshold`
      : null,
  };
};

const short = (sha) => String(sha ?? "").slice(0, 7) || "unknown";

const describeDivergence = (divergence) => {
  if (!divergence) return null;
  const { base, id, baseSha, baseNow, ahead } = divergence;
  const distance = Number(ahead) > 0 ? ` (${ahead} commit${Number(ahead) === 1 ? "" : "s"} ahead)` : "";
  return `\`${base}\` is not an ancestor of \`${id}\`; \`${id}\` is based at \`${short(baseSha)}\`, \`${base}\` is at \`${short(baseNow)}\`${distance}.`;
};

export const waveHasMergedWork = (recorded) =>
  Object.values(recorded?.tasks ?? {}).some((task) => task?.outcome === "passed");

export const waveBranchDecision = ({ id, branchSha, baseSha, hasRecord, hasMergedWork, branchAheadOfBase, branchWorkAheadOfBase = true, baseIsAncestor }) => {
  if (!branchSha)
    return { action: "cut", reason: `cutting \`${id}\` from \`${short(baseSha)}\`.` };
  if (!hasRecord) {
    if (branchAheadOfBase && branchWorkAheadOfBase)
      return {
        action: "refuse",
        reason: `\`${id}\` already exists at \`${short(branchSha)}\`, the wave log holds no record of it, and it carries commits the base branch does not — so nothing here can say whose they are, and they are not the driver's to discard. Read it — \`git log ${id}\` — then either \`git branch -D ${id}\` or restore its record in the wave log.`,
      };
    if (branchAheadOfBase && baseIsAncestor)
      return {
        action: "reuse",
        reason: `\`${id}\` already exists at \`${short(branchSha)}\` with no record, and every commit it carries above \`${short(baseSha)}\` is the runner's own bookkeeping — the branch a driver killed mid-wave leaves behind. Resuming on it rather than discarding the run's evidence.`,
      };
    return {
      action: "recreate",
      reason: branchAheadOfBase
        ? `\`${id}\` already exists at \`${short(branchSha)}\` with no record, carrying nothing above the base but the runner's own bookkeeping, and \`${short(baseSha)}\` is not an ancestor of it — so there is no resuming on it and nothing on it to keep. Recreating it at \`${short(baseSha)}\`.`
        : `\`${id}\` already exists at \`${short(branchSha)}\` with no record and no commit the base branch does not already have — the branch a driver killed between the cut and the record leaves behind. Recreating it at \`${short(baseSha)}\`.`,
    };
  }
  if (!hasMergedWork)
    return {
      action: "recreate",
      reason: `\`${id}\` already exists at \`${short(branchSha)}\` and its record shows no task that passed — the branch an attempt that died before any lane ran leaves behind. Recreating it at \`${short(baseSha)}\` rather than adopting it and its stale base.`,
    };
  if (!baseIsAncestor)
    return {
      action: "refuse",
      reason: `\`${id}\` already exists at \`${short(branchSha)}\` and \`${short(baseSha)}\` is not an ancestor of it, so it is not the branch this replay resumes — and it records passed tasks, so its lane merges are not the driver's to discard. Read it, then either \`git branch -D ${id}\` or correct this wave's \`baseSha\` in the wave log.`,
    };
  return {
    action: "reuse",
    reason: `replaying \`${id}\` on the existing branch at \`${short(branchSha)}\`; \`${short(baseSha)}\` is an ancestor of it, so its earlier lane merges are kept.`,
  };
};

export const fastForwardDecision = ({ waveTasks, ledger, isAncestor, budget = ATTEMPT_BUDGET, divergence = null }) => {
  const unfinished = waveTasks.filter(
    (id) => !isTerminal(ledger, id)
      && (ledger[id]?.outcome === "blocked" || !isDead(ledger, id, budget)),
  );
  if (unfinished.length > 0) {
    return {
      allowed: false,
      verdict: "failed",
      reason: `${unfinished.join(", ")} did not reach a terminal outcome — the wave did not finish, so its branch is not moved onto the base. Re-run \`afk wave run\` to resume it.`,
    };
  }
  if (!isAncestor) {
    return {
      allowed: false,
      verdict: "halted",
      reason: [
        "the base branch is not an ancestor of the wave branch — something moved it during the wave.",
        describeDivergence(divergence),
        "Refusing to move the ref; never --force. The wave branch is left in place for a human.",
      ].filter(Boolean).join(" "),
    };
  }
  const passed = waveTasks.filter((id) => hasPassed(ledger, id));
  if (passed.length === 0) {
    return {
      allowed: false,
      verdict: "failed",
      reason: "every task in the wave is dead — there is nothing on the branch to move.",
    };
  }
  const noOp = waveTasks.filter((id) => isTerminal(ledger, id) && !hasPassed(ledger, id)).length;
  return {
    allowed: true,
    verdict: "merged",
    reason: `${passed.length} of ${waveTasks.length} task(s) passed${noOp ? `; ${noOp} no-op` : ""} and the base is an ancestor of the wave branch.`,
  };
};

export const planReviewDecision = (outcome) => {
  if (!outcome) {
    return {
      allowed: false,
      status: "unavailable",
      reason:
        "the plan review did not run, and a wave is not cut without one — GOAL.md is the only thing this wave is checked against (docs/wave-mode.md §2).",
    };
  }
  if (outcome.ok) {
    return {
      allowed: true,
      status: outcome.status ?? "clean",
      reason: outcome.message ?? "no contradiction between the wave and GOAL.md",
    };
  }
  return {
    allowed: false,
    status: outcome.status ?? "refused",
    reason: `${outcome.message ?? "the plan reviewer refused this wave"}`,
  };
};

export const resumePlan = (log) => {
  const waves = log?.waves ?? [];
  const merged = [];
  for (const wave of waves) {
    if (wave?.outcome !== "merged") {
      return { mergedWaves: merged, replay: wave, nextIndex: merged.length + 1 };
    }
    merged.push(wave);
  }
  return { mergedWaves: merged, replay: null, nextIndex: merged.length + 1 };
};

export const recordWave = (log, record) => {
  const waves = log?.waves ?? [];
  const at = waves.findIndex((wave) => wave?.id === record.id);
  return {
    ...log,
    waves: at === -1 ? [...waves, record] : [...waves.slice(0, at), record, ...waves.slice(at + 1)],
  };
};

export const dirtyBlockers = (paths, exempt = []) =>
  (paths ?? []).filter((path) => !exempt.some((prefix) => path === prefix || path.startsWith(prefix)));

export const mergeWaveTasks = (prior = {}, results = {}) => {
  const merged = { ...prior };
  for (const [id, result] of Object.entries(results)) {
    merged[id] = {
      outcome: result.outcome,
      attempts: (Number(prior[id]?.attempts) || 0) + (Number(result.attempts) || 0),
    };
  }
  return merged;
};

export const followUpFiles = (frozenFiles, presentFiles) => {
  const frozen = new Set(frozenFiles ?? []);
  return (presentFiles ?? []).filter((name) => !frozen.has(name)).sort();
};

export const doneFileMoves = ({ dag, ledger, todoFiles = [], doneFiles = [] }) => {
  const todo = new Set(todoFiles);
  const done = new Set(doneFiles);
  return (dag?.tasks ?? [])
    .filter((task) => hasPassed(ledger, task.id))
    .map((task) => `${task.id}.md`)
    .filter((name) => todo.has(name) && !done.has(name));
};

export const verifierStatus = (decision) => {
  if (!decision) return "unavailable";
  if (decision.recommendation === "inconclusive") return "unavailable";
  if (decision.recommendation === "unverified") return "unverified";
  return (decision.blocking?.length ?? 0) > 0 || (decision.notes?.length ?? 0) > 0
    ? "disputed"
    : "clean";
};

const bullet = (lines, empty) => (lines.length ? lines : [empty]);

export const renderDigest = ({
  id,
  base,
  baseSha,
  headSha = null,
  startedAt = null,
  finishedAt = null,
  maxParallel = null,
  tasks = [],
  failures = [],
  verifier = { status: "unavailable", disputed: [] },
  closeoutGate = null,
  followUps = [],
  fastForward,
  halt = null,
  archive = null,
}) => {
  const outcome = fastForward?.verdict ?? "failed";
  const reportedFailures = failures.filter(
    (failure) => !tasks.some((task) => task.id === failure.id && task.outcome === "no-op"),
  );
  return [
    `# ${id}`,
    "",
    `- base branch: \`${base}\` at \`${baseSha}\``,
    `- wave branch: \`${id}\`${headSha ? ` → base moved to \`${headSha}\`` : " (not moved onto the base)"}`,
    `- outcome: **${outcome}** — ${fastForward?.reason ?? "no fast-forward decision recorded"}`,
    startedAt ? `- started: ${startedAt}` : null,
    finishedAt ? `- finished: ${finishedAt}` : null,
    maxParallel ? `- maxParallel: ${maxParallel}` : null,
    archive ? `- full artifacts: \`${archive}\`` : null,
    "",
    "## Undo",
    "",
    "The base branch before this wave, and the exact command to put it back:",
    "",
    "```bash",
    `git update-ref refs/heads/${base} ${baseSha}`,
    "```",
    "",
    "## Tasks",
    "",
    ...bullet(
      tasks.map(
        (task) =>
          `- \`${task.id}\` — **${task.outcome}** after ${task.attempts} attempt${task.attempts === 1 ? "" : "s"}${task.dead ? " (dead: no attempts left)" : ""}`
          + (task.broker?.denied ? `; broker: ${task.broker.denied} denied${task.broker.subjects?.length ? ` (${task.broker.subjects.join(", ")})` : ""}` : ""),
      ),
      "- none scheduled",
    ),
    "",
    "## Failures",
    "",
    ...(reportedFailures.length
      ? reportedFailures.flatMap((failure) => [
          `### \`${failure.id}\` — attempt ${failure.attempt}`,
          "",
          failure.reason ?? (failure.command ? `First failing check: \`${failure.command}\`` : failure.note ?? "No check failed; the agent process itself did not finish."),
          "",
          ...(failure.output ? ["```", failure.output, "```", ""] : []),
        ])
      : ["Nothing failed.", ""]),
    "## Verifier",
    "",
    `Status: **${verifier.status}** — advisory. A verifier objection is recorded here and does not hold a wave off the base branch (docs/wave-mode.md §4).`,
    "",
    ...bullet(
      (verifier.disputed ?? []).map((item) => `- ${item}`),
      "- nothing disputed",
    ),
    "",
    "## Closeout fix gate",
    "",
    `The ${renderCloseoutGateLine(closeoutGate)}`,
    ...(closeoutGate?.output ? ["", "```", closeoutGate.output, "```"] : []),
    "",
    "## Follow-up task files written during this wave",
    "",
    ...bullet(
      followUps.map((name) => `- \`${name}\` — not scheduled tonight; the graph is frozen at t0`),
      "- none",
    ),
    ...(halt?.halt
      ? ["", "## Halted", "", halt.reason, "", `Orphaned: ${halt.orphaned.join(", ") || "none"}`]
      : []),
    "",
  ]
    .filter((line) => line !== null)
    .join("\n");
};
