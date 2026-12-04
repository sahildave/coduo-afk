import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { EpicSpecError, parseYamlSubset } from "./epic-spec.mjs";
import { ownsOverlap as scopesOverlap } from "./lib.mjs";

export const REQUIRED_KEYS = ["id", "blocked_by", "owns", "status"];
export const OPTIONAL_KEYS = ["checks", "gate"];
export const FRONTMATTER_KEYS = [...REQUIRED_KEYS, ...OPTIONAL_KEYS];

export const TASK_STATUS = "ready-for-agent";
export const GATES = ["before", "after"];

const HEADING = /^#[ \t]+(\S.*?)[ \t]*$/m;
const CRITERIA = /^##[ \t]+Acceptance criteria[ \t]*$/im;
const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export class WaveLoadError extends Error {
  constructor(refusals) {
    super(refusals.map((refusal) => refusal.message).join("\n"));
    this.name = "WaveLoadError";
    this.refusals = refusals;
  }
}

export const splitFrontmatter = (text) => {
  const match = FRONTMATTER.exec(String(text ?? "").replace(/^﻿/, ""));
  if (!match) return null;
  return { front: match[1], rest: String(text).slice(match[0].length) };
};

const ownKey = (path) => {
  const out = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && out.length > 0 && out.at(-1) !== "..") {
      out.pop();
      continue;
    }
    out.push(segment);
  }
  return out.join("/");
};

export const ownsOverlap = (left, right) => {
  const a = ownKey(left);
  const b = ownKey(right);
  if (a === "" || b === "") return a === b;
  return scopesOverlap(a, b);
};

const ownsEscapes = (path) => {
  if (path.startsWith("/") || path.startsWith("~") || /^[A-Za-z]:[\\/]/.test(path)) return true;
  let depth = 0;
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") {
      depth += 1;
      continue;
    }
    depth -= 1;
    if (depth < 0) return true;
  }
  return false;
};

const claimsRepoRoot = (path) => ownKey(path) === "";

const transitiveDeps = (tasks) => {
  const reach = new Map(tasks.map((task) => [task.id, new Set(task.dependsOn)]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const seen of reach.values()) {
      for (const dep of [...seen]) {
        for (const next of reach.get(dep) ?? []) {
          if (seen.has(next)) continue;
          seen.add(next);
          changed = true;
        }
      }
    }
  }
  return reach;
};

const findCycles = (tasks) => {
  const edges = new Map(tasks.map((task) => [task.id, task.dependsOn]));
  const state = new Map();
  const stack = [];
  const seen = new Set();
  const cycles = [];
  const visit = (id) => {
    state.set(id, "open");
    stack.push(id);
    for (const next of edges.get(id) ?? []) {
      if (!edges.has(next)) continue;
      if (state.get(next) === "open") {
        const path = stack.slice(stack.indexOf(next)).concat(next);
        const key = [...path.slice(0, -1)].sort().join(",");
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(path);
        }
        continue;
      }
      if (!state.has(next)) visit(next);
    }
    stack.pop();
    state.set(id, "done");
  };
  for (const id of edges.keys()) if (!state.has(id)) visit(id);
  return cycles;
};

const readTaskFile = ({ name, text, status }, fail) => {
  const stem = name.replace(/\.md$/, "");
  const at = (code, key, message) => fail({ code, file: name, key, message });

  const split = splitFrontmatter(text);
  if (!split) {
    at("bad_shape", null, `${name}: no \`---\` frontmatter fence — a task file opens with one, holding ${FRONTMATTER_KEYS.map((key) => `\`${key}\``).join(", ")}`);
    return null;
  }

  let front;
  try {
    front = parseYamlSubset(split.front);
  } catch (error) {
    const detail = error instanceof EpicSpecError ? error.message : String(error?.message ?? error);
    at("bad_shape", null, `${name}: the frontmatter is not the YAML subset this runner reads — ${detail}`);
    return null;
  }
  if (!front || typeof front !== "object" || Array.isArray(front)) {
    at("bad_shape", null, `${name}: the frontmatter must be a mapping of keys`);
    return null;
  }

  for (const key of Object.keys(front)) {
    if (FRONTMATTER_KEYS.includes(key)) continue;
    at("unknown_key", key, `${name}: unknown frontmatter key \`${key}\` — the set is closed: ${FRONTMATTER_KEYS.join(", ")}`);
  }
  for (const key of REQUIRED_KEYS) {
    if (key in front) continue;
    at("missing_key", key, `${name}: required frontmatter key \`${key}\` is absent`);
  }

  const id = typeof front.id === "string" ? front.id : null;
  if ("id" in front && id === null) {
    at("bad_shape", "id", `${name}: \`id\` must be a string, and is ${JSON.stringify(front.id)}`);
  }
  if (id !== null && id !== stem) {
    at("id_mismatch", "id", `${name}: \`id\` is \`${id}\` but the filename stem is \`${stem}\` — they name one task and must agree`);
  }

  let dependsOn = [];
  if ("blocked_by" in front) {
    if (Array.isArray(front.blocked_by) && front.blocked_by.every((edge) => typeof edge === "string")) {
      dependsOn = front.blocked_by;
    } else {
      at("bad_shape", "blocked_by", `${name}: \`blocked_by\` must be a list of task ids (\`[]\` when the task has none), and is ${JSON.stringify(front.blocked_by)}`);
    }
  }

  let owns = [];
  if (!("owns" in front)) {
    at("owns_empty", "owns", `${name}: \`owns\` is absent — a task with no owned paths claims nothing, and collision checking has nothing to check`);
  } else if (!Array.isArray(front.owns) || !front.owns.every((path) => typeof path === "string")) {
    at("bad_shape", "owns", `${name}: \`owns\` must be a list of repo-relative paths, and is ${JSON.stringify(front.owns)}`);
  } else if (front.owns.length === 0) {
    at("owns_empty", "owns", `${name}: \`owns\` is empty — a task must name at least one path it may create or edit`);
  } else {
    owns = front.owns;
    for (const path of owns) {
      if (/[*?[]/.test(path)) {
        at("owns_glob", "owns", `${name}: \`owns\` entry \`${path}\` contains a glob character (\`*\`, \`?\` or \`[\`) — name the files, or the directory prefix, so collision is decidable`);
      }
      if (ownsEscapes(path)) {
        at("owns_escape", "owns", `${name}: \`owns\` entry \`${path}\` is absolute or escapes the repo root`);
      } else if (claimsRepoRoot(path)) {
        at("owns_root", "owns", `${name}: \`owns\` entry \`${JSON.stringify(path)}\` claims the whole repository — it normalises to no path at all, so this task would race every sibling. Name the files, or the directory prefix, it may edit`);
      }
    }
  }

  if ("status" in front && front.status !== TASK_STATUS) {
    at("bad_shape", "status", `${name}: \`status\` is ${JSON.stringify(front.status)}; the only status the loader runs is \`${TASK_STATUS}\``);
  }

  let checks = null;
  if ("checks" in front) {
    if (Array.isArray(front.checks) && front.checks.every((check) => typeof check === "string")) {
      checks = front.checks;
    } else {
      at("bad_shape", "checks", `${name}: \`checks\` must be a list of shell commands, and is ${JSON.stringify(front.checks)}`);
    }
  }

  let gate = null;
  if ("gate" in front) {
    if (GATES.includes(front.gate)) {
      gate = front.gate;
    } else {
      at("bad_shape", "gate", `${name}: \`gate\` is ${JSON.stringify(front.gate)}; it is \`before\` or \`after\``);
    }
  }

  const heading = HEADING.exec(split.rest);
  if (!heading) {
    at("no_title", null, `${name}: no \`# \` heading — the title is the first one, and the body is the file from it down`);
  }
  const body = heading ? split.rest.slice(heading.index) : "";
  if (!CRITERIA.test(split.rest)) {
    at("no_criteria", null, `${name}: no \`## Acceptance criteria\` section — without one the closeout verifier reviews the diff against itself`);
  }

  return {
    id: id ?? stem,
    title: heading ? heading[1] : "",
    body,
    dependsOn,
    owns,
    checks,
    gate,
    file: name,
    status: status === "done" ? "done" : "todo",
  };
};

export const loadWaveDag = ({ goal, files, waveId = "wave", defaultChecks = [] }) => {
  const refusals = [];
  const fail = (refusal) => refusals.push(refusal);

  const goalHeading = goal === null || goal === undefined ? null : HEADING.exec(goal);
  if (goal === null || goal === undefined) {
    fail({
      code: "missing_goal",
      file: "GOAL.md",
      key: null,
      message: "GOAL.md is absent — it is the epic body the plan reviewer checks the wave against, and without it review compares the tasks to each other",
    });
  } else if (!goalHeading) {
    fail({
      code: "no_title",
      file: "GOAL.md",
      key: null,
      message: "GOAL.md: no `# ` heading — the wave's title is the first one",
    });
  }

  const parsed = [];
  for (const file of files ?? []) {
    const task = readTaskFile(file, fail);
    if (task) parsed.push(task);
  }

  const byId = new Map();
  for (const task of parsed) {
    const first = byId.get(task.id);
    if (first) {
      fail({
        code: "duplicate_id",
        file: task.file,
        key: "id",
        message: `tasks-${task.status}/${task.file} and tasks-${first.status}/${first.file} both claim id \`${task.id}\``,
      });
      continue;
    }
    byId.set(task.id, task);
  }
  const tasks = [...byId.values()];

  for (const task of tasks) {
    for (const edge of task.dependsOn) {
      if (byId.has(edge)) continue;
      fail({
        code: "dangling_edge",
        file: task.file,
        key: "blocked_by",
        message: `${task.file}: \`blocked_by\` names \`${edge}\`, which is not a task in this directory`,
      });
    }
  }
  for (const cycle of findCycles(tasks)) {
    const file = byId.get(cycle[0])?.file ?? null;
    fail({
      code: "cycle",
      file,
      key: "blocked_by",
      message: `${file}: dependency cycle: ${cycle.join(" → ")}`,
    });
  }

  const reach = transitiveDeps(tasks);
  for (let i = 0; i < tasks.length; i += 1) {
    for (let j = i + 1; j < tasks.length; j += 1) {
      const left = tasks[i];
      const right = tasks[j];
      if (reach.get(left.id)?.has(right.id) || reach.get(right.id)?.has(left.id)) continue;
      for (const a of left.owns) {
        for (const b of right.owns) {
          if (!ownsOverlap(a, b)) continue;
          fail({
            code: "owns_collision",
            file: left.file,
            key: "owns",
            message: `${left.file} owns \`${a}\` and ${right.file} owns \`${b}\`, which overlap, and neither task depends on the other — they would run in the same wave and race for the same file`,
          });
        }
      }
    }
  }

  const fallback = Array.isArray(defaultChecks) ? defaultChecks : [];
  for (const task of tasks) {
    const resolved = task.checks ?? fallback;
    if (resolved.length > 0) continue;
    fail({
      code: "ungateable",
      file: task.file,
      key: "checks",
      message: `${task.file}: no \`checks\` on the task and .afk-setup/config.yaml's \`defaultChecks\` supplies none — nothing would verify this lane`,
    });
  }

  if (refusals.length > 0) return { ok: false, refusals };

  const done = tasks.filter((task) => task.status === "done").map((task) => task.id);
  const dag = {
    epic: { id: waveId, title: goalHeading[1], body: goal.slice(goalHeading.index) },
    branch: waveId,
    tasks: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      body: task.body,
      dependsOn: task.dependsOn,
      checks: [...(task.checks ?? fallback)],
      allowedPaths: task.owns,
      ...(task.gate === "before" ? { humanGated: true } : {}),
      ...(task.gate === "after" ? { gateAfter: true } : {}),
    })),
  };
  Object.defineProperty(dag, "done", { value: done });
  return { ok: true, done, dag };
};

const readSide = (path, status) =>
  existsSync(path)
    ? readdirSync(path)
        .filter((name) => name.endsWith(".md"))
        .map((name) => ({ name, text: readFileSync(join(path, name), "utf8"), status }))
    : [];

export const readWaveDirectory = (dir, options = {}) => {
  const todo = join(dir, "tasks-todo");
  const done = join(dir, "tasks-done");
  if (!existsSync(todo) && !existsSync(done)) {
    throw new Error(`neither ${todo} nor ${done} exists — a wave directory holds GOAL.md and tasks-todo/*.md, with finished tasks filed under tasks-done/ (docs/wave-mode.md §1)`);
  }
  const goalPath = join(dir, "GOAL.md");
  return loadWaveDag({
    goal: existsSync(goalPath) ? readFileSync(goalPath, "utf8") : null,
    files: [...readSide(todo, "todo"), ...readSide(done, "done")].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    ),
    ...options,
  });
};

export const renderRefusals = (refusals) =>
  [
    `WAVE: refused — ${refusals.length} problem${refusals.length === 1 ? "" : "s"}. The directory loads or it does not; nothing here is a warning.`,
    ...refusals.map((refusal) => `  ${refusal.code.padEnd(15)} ${refusal.message}`),
  ].join("\n");

export const renderWaveDag = (dag, done = []) => {
  const filed = new Set(done);
  return [
    `WAVE: ${dag.tasks.length} task${dag.tasks.length === 1 ? "" : "s"} accepted — ${dag.epic.title}${filed.size ? ` (${filed.size} already in tasks-done/)` : ""}`,
    ...dag.tasks.map((task) => {
      const gate = task.humanGated ? " [gate: before]" : task.gateAfter ? " [gate: after]" : "";
      const deps = task.dependsOn.length ? ` ← ${task.dependsOn.join(", ")}` : "";
      const filedAway = filed.has(task.id) ? " [done]" : "";
      return `  ${task.id}${filedAway}${gate}${deps}\n      owns ${task.allowedPaths.join(", ")}\n      checks ${task.checks.join(" && ")}`;
    }),
  ].join("\n");
};
