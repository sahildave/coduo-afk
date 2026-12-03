import { coerceLesson, parseLessonFlag, renderLesson } from "./fixer.mjs";
import { infisicalSessionMissing } from "./infisical.mjs";
import { checkFailed } from "./lib.mjs";
import { classifyGateFailure, earnsGateRerun } from "./supervisor.mjs";

const commandsOf = (verification) =>
  (verification?.checks ?? []).map((check) => check?.command).filter(Boolean);

export const integrationDefectCheck = (verification) =>
  (verification?.checkReruns ?? []).find((rerun) => rerun && !rerun.passed && !earnsGateRerun(rerun)) ?? null;

export const laneLacksCheck = (command, laneVerification) => {
  const ran = commandsOf(laneVerification);
  return ran.length && !ran.includes(command) ? command : null;
};

export const recordIntegrationDefect = (state, { taskId, verification, laneVerification = null, at = new Date().toISOString() }) => {
  const rerun = integrationDefectCheck(verification);
  if (!rerun) return null;
  state.midRunDefects ??= [];
  const laneLacks = laneLacksCheck(rerun.command, laneVerification);
  let defect = state.midRunDefects.find((entry) => entry.taskId === taskId && entry.source === "integration" && entry.command === rerun.command);
  if (!defect) {
    defect = {
      taskId, source: "integration", command: rerun.command, at,
      headSha: verification?.resultingHead ?? null,
      laneRan: laneLacks ? false : commandsOf(laneVerification).length ? true : null,
      lesson: null,
    };
    state.midRunDefects.push(defect);
  }
  return { defect, laneLacks };
};

export const laneDefectCheck = (verification) => {
  if (verification?.authFailure) return null;
  const failed = (verification?.checks ?? []).find((check) => check && checkFailed(check));
  if (!failed || infisicalSessionMissing(failed.output)) return null;
  if (earnsGateRerun(classifyGateFailure({ output: String(failed.output ?? ""), timedOut: Boolean(failed.timedOut) }))) return null;
  return failed;
};

export const noteLaneDefect = (taskRuntime, { verification, attempt }) => {
  const failed = laneDefectCheck(verification);
  if (failed && !(taskRuntime.laneDefect?.failedAttempt < attempt)) taskRuntime.laneDefect = { command: failed.command, failedAttempt: attempt };
  return failed;
};

export const recordLaneDefect = (state, { taskId, taskRuntime, verification, attempt, at = new Date().toISOString() }) => {
  const held = taskRuntime.laneDefect;
  if (!held) return null;
  delete taskRuntime.laneDefect;
  if (!(attempt > held.failedAttempt)) return null;
  state.midRunDefects ??= [];
  const lesson = coerceLesson(verification?.lesson);
  let defect = state.midRunDefects.find((entry) => entry.taskId === taskId && entry.source === "lane" && entry.command === held.command);
  if (!defect) {
    defect = { taskId, source: "lane", command: held.command, failedAttempt: held.failedAttempt, fixedAttempt: attempt, at, lesson };
    state.midRunDefects.push(defect);
  } else if (lesson && !defect.lesson) defect.lesson = lesson;
  return defect;
};

export const lessonFromReport = (text) => {
  const lines = String(text ?? "").match(/^\s*LESSON:\s*(.+)$/gm);
  return lines ? parseLessonFlag(lines.at(-1).replace(/^\s*LESSON:\s*/, "").trim()) : null;
};

export const recordSalvageLesson = (state, { taskId, commit, lesson, at = new Date().toISOString() }) => {
  const valid = coerceLesson(lesson);
  if (!valid) throw new Error("recordSalvageLesson needs a lesson of the LESSON_FIELDS shape");
  state.midRunDefects ??= [];
  const open = state.midRunDefects.filter((entry) => entry.taskId === taskId && !entry.lesson);
  for (const entry of open) Object.assign(entry, { lesson: valid, fixedBy: { via: "salvage", commit, at } });
  if (!open.length) state.midRunDefects.push({ taskId, source: "salvage", commit, at, lesson: valid });
  return open.length ? open : [state.midRunDefects.at(-1)];
};

const describe = (defect) => {
  if (defect.source === "integration")
    return `post-merge check \`${defect.command}\` failed twice on the same merged tree`
      + (defect.laneRan === false ? " (the lane's own checks did not run it)" : "")
      + (defect.fixedBy ? `; fixed by ${defect.fixedBy.via} at ${String(defect.fixedBy.commit ?? "?").slice(0, 8)}` : "");
  if (defect.source === "lane")
    return `lane check \`${defect.command}\` failed on attempt ${defect.failedAttempt ?? "?"}; fixed by the builder's retry (attempt ${defect.fixedAttempt ?? "?"})`;
  if (defect.source === "salvage") return `fixed by hand and brought back with \`afk salvage\` at ${String(defect.commit ?? "?").slice(0, 8)}`;
  return defect.source ?? "defect";
};

export const renderMidRunDefects = (state, { heading = "## Defects found mid-run" } = {}) => {
  const defects = Array.isArray(state?.midRunDefects) ? state.midRunDefects : [];
  if (!defects.length) return "";
  const missing = defects.filter((defect) => !coerceLesson(defect.lesson)).length;
  return [
    heading,
    "",
    `**${defects.length} defect(s) caught before the closeout${missing ? `; ${missing} without a lesson` : ""}.**`,
    "",
    ...defects.map((defect) => `- ${coerceLesson(defect.lesson) ? "✅" : "⚠️"} **${defect.taskId}** — ${describe(defect)}\n  ${renderLesson(coerceLesson(defect.lesson))}`),
  ].join("\n");
};
