import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toYamlSubset, parseYamlSubset } from "./epic-spec.mjs";

export const fixture = (relative) =>
  join(fileURLToPath(new URL("./fixtures/gitproj-demo/", import.meta.url)), relative);

export const configFile = (repo) => join(repo, ".afk-setup", "config.yaml");

export const writeConfig = (repo, config) => {
  const path = configFile(repo);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, toYamlSubset(config));
  return path;
};

export const readConfig = (repo) => parseYamlSubset(readFileSync(configFile(repo), "utf8"));

export const isolateEnv = (t, dir, overrides = {}) => {
  const values = { AFK_TRANSCRIPTS_ROOT: join(dir, "transcripts"), AFK_LANES_CACHE: join(dir, "lanes-cache.json"), ...overrides };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const set = (entries) => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  set(values);
  t.after(() => set(previous));
  return values;
};

export const holdGateLock = (path, { ms = null, holder = { project: "other-repo", epic: "928", kind: "baseline" } } = {}) => {
  const moduleUrl = new URL("./gate-lock.mjs", import.meta.url).href;
  const code = `import(${JSON.stringify(moduleUrl)}).then(async ({ acquireGateLock }) => {
    const lock = await acquireGateLock({ path: ${JSON.stringify(path)}, holder: ${JSON.stringify(holder)}, pollMs: 20 });
    process.stdout.write("held\\n");
    // SIGTERM is a clean release; SIGKILL is a crash that leaves the file.
    process.on("SIGTERM", () => { lock.release(); process.exit(0); });
    ${ms === null ? "setInterval(() => {}, 60_000);" : `setTimeout(() => { lock.release(); process.exit(0); }, ${ms});`}
  });`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  const held = new Promise((done, fail) => {
    child.stdout.on("data", (chunk) => { if (String(chunk).includes("held")) done(); });
    child.on("exit", (code) => fail(new Error(`the lock holder exited (${code}) before taking the lock`)));
  });
  const exited = new Promise((done) => child.on("exit", (code, signal) => done({ code, signal })));
  const stop = async () => { child.kill("SIGKILL"); await exited; };
  return { pid: child.pid, held, exited, kill: (signal = "SIGKILL") => child.kill(signal), stop };
};
