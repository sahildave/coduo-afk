import { progressPath, run, shellQuote } from "./lib.mjs";
import { TASK_SUCCESS } from "./scheduler.mjs";

const FETCH_TIMEOUT_MS = 300_000;
const MERGE_SUBJECT = /^Merge task (\S+?)(?::|$)/;
const LANE_SUBJECT = /^task (\S+): /;
const STATUS_SUBJECT = /^afk: update task status \((.+)\)$/;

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
      if (lifecycle !== "passed") recorded[id] = lifecycle;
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

export const takeOverEpic = ({ root, branch, dag, baseBranch, exec = run }) => {
  const refuse = (reason) => ({ ok: false, reason });
  const fetched = exec(`GIT_TERMINAL_PROMPT=0 git fetch origin ${shellQuote(`refs/heads/${branch}`)}`, { cwd: root, timeout: FETCH_TIMEOUT_MS });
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
  return { ok: true, head, age, tasks };
};

export const renderTakeOver = ({ dag, branch, head, age, tasks }) => {
  const list = (chosen) => chosen.map((task) => `#${task.id}`).join(", ") || "none";
  const rest = dag.tasks.filter((task) => !tasks[task.id]);
  const gates = rest.filter((task) => task.gateAfter);
  return [
    `EPIC: taking over \`${branch}\` from origin at ${head.slice(0, 8)} (last commit ${age}). If the other machine is still running, stop it: whichever pushes second is refused.`,
    `EPIC: kept, finished on the branch: ${list(dag.tasks.filter((task) => tasks[task.id]))}.`,
    `EPIC: will be built, or built again: ${list(rest.filter((task) => !task.gateAfter))}.`,
    ...(gates.length ? [`EPIC: needs your acceptance, even if you gave it before: ${list(gates)}.`] : []),
    "EPIC: lost with the old machine: gate delegations and the --waive-user-facing reason, --instructions, unpushed work, and each ticket's checks, logs and cost. Pass --delegate, --waive-user-facing and --instructions again if you used them.",
  ];
};
