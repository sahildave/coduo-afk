import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const MIRROR_FOLDER = "afk-dashboard";
export const MIRROR_EVERY_MS = 15_000;
export const LOGS_EVERY_MS = 45_000;
const CLOUD_PROJECT_FILES = "/mnt/project-files";

export const mirrorDirFor = (env = process.env, exists = existsSync) => {
  if (env.AFK_DASHBOARD_MIRROR !== undefined) return env.AFK_DASHBOARD_MIRROR || null;
  if (env.NODE_TEST_CONTEXT) return null;
  return env.CLAUDE_CODE_REMOTE && exists(CLOUD_PROJECT_FILES) ? join(CLOUD_PROJECT_FILES, MIRROR_FOLDER) : null;
};

export const mirrorName = ({ project, epic }) =>
  [project, epic?.id].filter((part) => part != null).join("-").replace(/[^A-Za-z0-9_-]/g, "-");

export const startMirror = ({ dir, readRun, readLogs, now = Date.now, every = MIRROR_EVERY_MS, warn = console.error }) => {
  let logsAt = 0;
  let writing = null;
  let lastWarning = null;
  const write = async ({ final = false } = {}) => {
    try {
      const run = await readRun();
      if (!run) return;
      await mkdir(dir, { recursive: true });
      const at = new Date(now()).toISOString();
      const base = join(dir, mirrorName(run.health));
      await writeFile(`${base}.json`, JSON.stringify({ v: 1, at, final, ...run }));
      if (final || now() - logsAt >= LOGS_EVERY_MS) {
        logsAt = now();
        await writeFile(`${base}.logs.json`, JSON.stringify({ v: 1, at, ...(await readLogs(run)) }));
      }
      lastWarning = null;
    } catch (error) {
      if (error.message !== lastWarning) warn(`Dashboard mirror: ${error.message}`);
      lastWarning = error.message;
    }
  };
  const tick = () => {
    writing ??= write().finally(() => { writing = null; });
  };
  const timer = setInterval(tick, every);
  tick();
  return {
    finish: async () => {
      clearInterval(timer);
      await writing;
      await write({ final: true });
    },
  };
};
