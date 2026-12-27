import { declaredTicketPaths, globToRegExp, pathAllowed } from "./lib.mjs";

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

export const scopeUnchecked = (verifications) =>
  Object.entries(verifications ?? {})
    .filter(([, verification]) => !Array.isArray(verification?.keptOutsideDeclaredPaths))
    .map(([taskId]) => String(taskId));

const unclaimedNewFiles = (dag, verifications) => {
  const claimed = (dag?.tasks ?? []).flatMap((task) => declaredTicketPaths(task) ?? []);
  const lanes = new Map();
  for (const [taskId, verification] of Object.entries(verifications)) {
    for (const file of verification.newFilesOutsideDeclaredPaths ?? []) {
      if (!pathAllowed(file, claimed)) lanes.set(file, [...(lanes.get(file) ?? []), taskId]);
    }
  }
  return [...lanes].map(([file, taskIds]) => `\`${file}\` (${taskIds.join(", ")})`);
};

const LISTED_PATHS_MAX = 25;

export const listed = (entries) => entries.slice(0, LISTED_PATHS_MAX).join(", ")
  + (entries.length > LISTED_PATHS_MAX ? ` and ${entries.length - LISTED_PATHS_MAX} more` : "");

export const renderScopeSection = (dag, state) => {
  const verifications = Object.fromEntries((dag?.tasks ?? [])
    .map((task) => [task.id, state?.tasks?.[task.id]?.taskVerification])
    .filter(([, verification]) => verification));
  const outside = undeclaredWrites(verifications);
  const unchecked = scopeUnchecked(verifications);
  if (!outside.length && !unchecked.length) return "";
  const created = unclaimedNewFiles(dag, verifications);
  const unread = outside.map(({ taskId }) => taskId)
    .filter((taskId) => !Array.isArray(verifications[taskId].newFilesOutsideDeclaredPaths));
  return [
    "## Files outside a ticket's Allowed paths",
    "",
    ...(outside.length ? ["Advisory: these edits were kept, and nothing failed because of them.", ""] : []),
    ...outside.map(({ taskId, paths }) => `- **${taskId}**: ${listed(paths.map((path) => `\`${path}\``))}`),
    ...(created.length ? ["", `New files no ticket allows: ${listed(created)}`] : []),
    ...(unread.length ? ["", `New files could not be read for: ${unread.join(", ")}`] : []),
    ...(unchecked.length ? ["", `Not checked (no Allowed paths on the ticket, or a salvaged lane): ${unchecked.join(", ")}`] : []),
  ].join("\n");
};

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
