import { globToRegExp } from "./lib.mjs";

const TASK_SUBJECT = /^(?:Merge )?task (\d+)(?::|$)/;

const endsFileBlock = (line, next) =>
  next === "" || /^Merge /.test(line) || TASK_SUBJECT.test(line);

const TRAILING_NEWLINES = /\n+$/;

export const filesByTask = (logText) => {
  const lines = String(logText ?? "").replace(TRAILING_NEWLINES, "").split("\n");
  const byTask = new Map();
  let i = 0;
  while (i < lines.length) {
    const subject = lines[i];
    i += 1;
    if (subject === "") continue;
    if (lines[i] !== "") continue;
    i += 1;
    const match = TASK_SUBJECT.exec(subject);
    const taskId = match ? match[1] : null;
    while (i < lines.length && lines[i] !== "" && !endsFileBlock(lines[i], lines[i + 1])) {
      if (taskId) {
        if (!byTask.has(taskId)) byTask.set(taskId, []);
        const files = byTask.get(taskId);
        if (!files.includes(lines[i])) files.push(lines[i]);
      }
      i += 1;
    }
  }
  return byTask;
};

export const seamFiles = (logText) => {
  const byFile = new Map();
  for (const [taskId, files] of filesByTask(logText)) {
    for (const file of files) {
      const tasks = byFile.get(file) ?? [];
      tasks.push(taskId);
      byFile.set(file, tasks);
    }
  }
  return [...byFile.entries()]
    .filter(([, tasks]) => tasks.length > 1)
    .map(([file, tasks]) => ({ file, tasks }));
};

export const undeclaredWrites = (verifications) =>
  Object.entries(verifications ?? {})
    .map(([taskId, verification]) => ({
      taskId: String(taskId),
      paths: (verification?.keptOutsideDeclaredPaths ?? []).filter(Boolean),
    }))
    .filter((entry) => entry.paths.length > 0);

export const untouchedAllowed = (allowedPaths, changedFiles) =>
  (allowedPaths ?? []).filter((pattern) => {
    const re = globToRegExp(pattern);
    return !(changedFiles ?? []).some((file) => re.test(file));
  });

const knipKeys = (report) => {
  const keys = new Map();
  for (const issue of report?.issues ?? []) {
    const file = issue?.file;
    if (!file) continue;
    for (const entry of [...(issue.exports ?? []), ...(issue.types ?? [])]) {
      if (!entry?.name) continue;
      keys.set(`${file}:${entry.name}`, { file, symbol: entry.name });
    }
  }
  return keys;
};

export const newUnusedExports = (baseReport, headReport) => {
  const base = knipKeys(baseReport);
  return [...knipKeys(headReport).entries()]
    .filter(([key]) => !base.has(key))
    .map(([, entry]) => entry)
    .sort((a, b) => a.file.localeCompare(b.file) || a.symbol.localeCompare(b.symbol));
};

export const parseKnipReport = (text) => {
  const start = String(text ?? "").indexOf("{");
  if (start === -1) return null;
  try {
    const value = JSON.parse(String(text).slice(start));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
};
