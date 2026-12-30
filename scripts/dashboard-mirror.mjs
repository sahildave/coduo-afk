import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MIRROR_FOLDER = "afk-dashboard";
export const MIRROR_EVERY_MS = 15_000;
export const LOGS_EVERY_MS = 45_000;
const CLOUD_PROJECT_FILES = "/mnt/project-files";

export const mirrorDirFor = (env = process.env, exists = existsSync) => {
  if (env.AFK_DASHBOARD_MIRROR !== undefined) return env.AFK_DASHBOARD_MIRROR || null;
  return env.CLAUDE_CODE_REMOTE && exists(CLOUD_PROJECT_FILES) ? join(CLOUD_PROJECT_FILES, MIRROR_FOLDER) : null;
};

export const mirrorName = ({ project, epic }) =>
  [project, epic?.id].filter((part) => part != null).join("-").replace(/[^A-Za-z0-9_-]/g, "-");

export const startMirror = ({ dir, readRun, readLogs, now = Date.now, every = MIRROR_EVERY_MS, warn = console.error }) => {
  let logsAt = 0;
  let busy = false;
  let lastWarning = null;
  const write = async ({ final = false } = {}) => {
    try {
      const run = await readRun();
      if (!run) return;
      mkdirSync(dir, { recursive: true });
      const at = new Date(now()).toISOString();
      const base = join(dir, mirrorName(run.health));
      writeFileSync(`${base}.json`, JSON.stringify({ v: 1, at, final, ...run }));
      if (final || now() - logsAt >= LOGS_EVERY_MS) {
        logsAt = now();
        writeFileSync(`${base}.logs.json`, JSON.stringify({ v: 1, at, ...(await readLogs(run)) }));
      }
      lastWarning = null;
    } catch (error) {
      if (error.message !== lastWarning) warn(`Dashboard mirror: ${error.message}`);
      lastWarning = error.message;
    }
  };
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await write(); } finally { busy = false; }
  };
  const timer = setInterval(tick, every);
  tick();
  return {
    finish: async () => {
      clearInterval(timer);
      await write({ final: true });
    },
  };
};
