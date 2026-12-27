import { isStatusFlushPath, progressPath, run, shellQuote } from "./lib.mjs";
import { TASK_SUCCESS } from "./scheduler.mjs";
import { fetchSavedAttempts, listRetryStarts } from "./worktree.mjs";

const FETCH_TIMEOUT_MS = 300_000;
const REF_NOT_FOUND = 2;
export const MERGE_SUBJECT = /^Merge task (\S+?)(?::|$)/;
export const LANE_SUBJECT = /^task (\S+): /;
export const LANDED_STATUS = "landed";
export const STATUS_SUBJECT = /^afk: update task status \((.+)\)$/;

const gitLines = (root, command, exec) => {
  const result = exec(`git ${command}`, { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0)
    throw new Error(`git ${command} failed: ${(result.stderr || result.error?.message || "").trim()}`);
  return result.stdout.split("\n").filter(Boolean);
};

export const lastRecordedLifecycles = ({ root, base, head, exec = run }) => {
  const recorded = {};
  const history = gitLines(root, `log --first-parent --reverse --format='%P%x09%s' ${shellQuote(`${base}..${head}`)}`, exec);
  for (const line of history) {
    const [parents, subject] = [line.slice(0, line.indexOf("\t")).split(" "), line.slice(line.indexOf("\t") + 1)];
    if (parents.length > 1) {
      const merged = gitLines(root, `log --format=%s ${parents[0]}..${parents[1]}`, exec).map((text) => text.match(LANE_SUBJECT)?.[1]);
      for (const id of [subject.match(MERGE_SUBJECT)?.[1], ...merged]) if (id) recorded[id] = "passed";
      continue;
    }
    for (const entry of subject.match(STATUS_SUBJECT)?.[1].split(", ") ?? []) {
      const [id, lifecycle] = entry.split(" ");
      if (lifecycle === LANDED_STATUS) recorded[id] = "passed";
      else if (lifecycle !== "passed") recorded[id] = lifecycle;
    }
  }
  return recorded;
};

export const keptTasks = ({ dag, progress, recorded }) => {
  const rows = progress.split("\n");
  return Object.fromEntries(dag.tasks
    .filter((task) => !task.gateAfter && TASK_SUCCESS.has(recorded[task.id]))
    .filter((task) => rows.find((row) => row.startsWith(`| ${task.id} |`))?.includes(` | ${recorded[task.id]} | `))
    .map((task) => [task.id, recorded[task.id]]));
};

const savedWork = ({ root, dag, head, tasks, exec }) => {
  const problem = fetchSavedAttempts({ root, epicId: dag.epic?.id, exec });
  const toBuild = new Set(dag.tasks.filter((task) => !task.gateAfter && !tasks[task.id]).map((task) => task.id));
  const saved = {};
  const unusable = {};
  for (const { id, ...attempt } of listRetryStarts({ root, epicId: dag.epic?.id, exec })) {
    if (!toBuild.has(id)) continue;
    const lostWithTheMachine = exec(`git diff --name-only ${head}...${attempt.baseSha}`, { cwd: root });
    const startsOnTheBranch = lostWithTheMachine.status === 0
      && lostWithTheMachine.stdout.split("\n").filter(Boolean).every(isStatusFlushPath);
    (startsOnTheBranch ? saved : unusable)[id] = attempt;
  }
  return { problem, saved, unusable };
};

const neverPushed = ({ root, branch, exec }) =>
  exec(`GIT_TERMINAL_PROMPT=0 git ls-remote --exit-code origin ${shellQuote(`refs/heads/${branch}`)}`, { cwd: root, timeout: FETCH_TIMEOUT_MS }).status === REF_NOT_FOUND
  && exec(`git rev-parse --verify --quiet ${shellQuote(`refs/heads/${branch}`)}`, { cwd: root }).status !== 0;

export const takeOverEpic = ({ root, branch, dag, baseBranch, exec = run }) => {
  const refuse = (reason) => ({ ok: false, reason });
  const fetched = exec(`GIT_TERMINAL_PROMPT=0 git fetch origin ${shellQuote(`refs/heads/${branch}`)}`, { cwd: root, timeout: FETCH_TIMEOUT_MS });
  if (fetched.status !== 0 && neverPushed({ root, branch, exec })) {
    const [head] = gitLines(root, `rev-parse ${shellQuote(baseBranch)}`, exec);
    const work = savedWork({ root, dag, head, tasks: {}, exec });
    if (Object.keys(work.saved).length) return { ok: true, head, age: null, tasks: {}, ...work };
  }
  if (fetched.status !== 0)
    return refuse(`--take-over could not fetch \`${branch}\` from origin: ${(fetched.stderr || fetched.error?.message || "").trim()}.`);
  const [head] = gitLines(root, "rev-parse FETCH_HEAD", exec);
  const local = exec(`git rev-parse --verify --quiet ${shellQuote(`refs/heads/${branch}`)}`, { cwd: root }).stdout.trim();
  if (local && local !== head)
    return refuse(`this clone has its own \`${branch}\` at ${local.slice(0, 8)} and origin's is at ${head.slice(0, 8)}. --take-over continues origin's: rename or delete the local branch, then rerun.`);
  const progress = exec(`git show ${shellQuote(`${head}:${progressPath(dag)}`)}`, { cwd: root });
  if (progress.status !== 0)
    return refuse(`origin's \`${branch}\` has no ${progressPath(dag)}, so no run recorded progress on it and there is nothing to take over.`);
  const [age] = gitLines(root, `log -1 --format=%cr ${head}`, exec);
  const tasks = keptTasks({ dag, progress: progress.stdout, recorded: lastRecordedLifecycles({ root, base: baseBranch, head, exec }) });
  return { ok: true, head, age, tasks, ...savedWork({ root, dag, head, tasks, exec }) };
};

export const renderTakeOver = ({ dag, branch, head, age, tasks, saved = {}, unusable = {}, problem = null }) => {
  const list = (chosen) => chosen.map((task) => `#${task.id}`).join(", ") || "none";
  const rest = dag.tasks.filter((task) => !tasks[task.id]);
  const gates = rest.filter((task) => task.gateAfter);
  return [
    `EPIC: taking over \`${branch}\` ${age ? `from origin at ${head.slice(0, 8)} (last commit ${age})` : `at ${head.slice(0, 8)}: no ticket was pushed, but saved work was`}. If the other machine is still running, stop it: whichever pushes second is refused.`,
    `EPIC: kept, finished on the branch: ${list(dag.tasks.filter((task) => tasks[task.id]))}.`,
    `EPIC: will be built, or built again: ${list(rest.filter((task) => !task.gateAfter))}.`,
    ...rest.filter((task) => saved[task.id]).map((task) => `EPIC: #${task.id} starts from the unverified work of attempt ${saved[task.id].attempt}, and must pass its checks: ${saved[task.id].ref}.`),
    ...rest.filter((task) => unusable[task.id] && !saved[task.id]).map((task) => `EPIC: #${task.id} starts from zero: its saved work is built on commits that never reached origin. Look at it in ${unusable[task.id].ref}.`),
    ...(problem ? [`EPIC: could not fetch the saved attempts from origin, so tickets that had one start from zero: ${problem}`] : []),
    ...(gates.length ? [`EPIC: needs your acceptance, even if you gave it before: ${list(gates)}.`] : []),
    "EPIC: lost with the old machine: gate delegations and the --waive-user-facing reason, --instructions, unpushed work, and each ticket's checks, logs and cost. Pass --delegate, --waive-user-facing and --instructions again if you used them.",
  ];
};
