import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toYamlSubset, parseYamlSubset } from "./epic-spec.mjs";

export const fixture = (relative) =>
  join(fileURLToPath(new URL("./fixtures/gitproj-demo/", import.meta.url)), relative);

export const skipAsRoot = (reason) => (process.getuid?.() === 0 ? `running as root: ${reason}` : false);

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

export const holdGateLock = (path, { ms = null, holder = { project: "other-repo", epic: "928", kind: "baseline" }, budget } = {}) => {
  const moduleUrl = new URL("./gate-lock.mjs", import.meta.url).href;
  const code = `import(${JSON.stringify(moduleUrl)}).then(async ({ acquireGateLock }) => {
    const lock = await acquireGateLock({ path: ${JSON.stringify(path)}, holder: ${JSON.stringify(holder)}, budget: ${budget}, pollMs: 20 });
    process.stdout.write("held\\n");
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

export const restIssue = ({ number, title = "", state = "OPEN", body = "" }) => ({
  number, title, state: state.toLowerCase(), body: body || null, html_url: `https://github.com/o/r/issues/${number}`,
});

export const restPull = ({ number, state = "OPEN", isDraft = true, headRefOid = "" }) => ({
  number,
  state: state === "OPEN" ? "open" : "closed",
  merged_at: state === "MERGED" ? "2026-10-06T03:00:00Z" : null,
  draft: isDraft,
  head: { sha: headRefOid },
});

export const ghIssueRoutes = (dir, { children = [], ...issue }) => {
  const issuePath = join(dir, `issue-${issue.number}.json`);
  const childrenPath = join(dir, `issue-${issue.number}-sub-issues.json`);
  writeFileSync(issuePath, JSON.stringify(restIssue(issue)));
  writeFileSync(childrenPath, JSON.stringify(children.map(restIssue)));
  return [
    `  "api repos/"*"/issues/${issue.number}") cat ${JSON.stringify(issuePath)} ;;`,
    `  "api repos/"*"/issues/${issue.number}/sub_issues?"*) cat ${JSON.stringify(childrenPath)} ;;`,
  ];
};

export const ghRepoRoute = (name) => `  "api repos/{owner}/{repo}") echo "${name}" ;;`;
export const restRelease = (tag, publishedAt, extra = {}) => ({ tag_name: tag, published_at: `${publishedAt}T09:00:00Z`, prerelease: false, draft: false, ...extra });
export const ghReleasesRoute = (dir, releases) => {
  const path = join(dir, "releases.json");
  writeFileSync(path, JSON.stringify(releases));
  return `  "api repos/"*"/releases?"*) cat ${JSON.stringify(path)} ;;`;
};
export const GH_NO_PULLS_ROUTE = '  "api repos/"*"/pulls?"*) echo "[]" ;;';

export const isPrCreate = (call) => /^api -X POST repos\/[^/]+\/[^/]+\/pulls /.test(call);
export const isPrEdit = (call) => /^api -X PATCH repos\/[^/]+\/[^/]+\/pulls\/\d+ /.test(call);
export const commentedIssue = (call) => /^api -X POST repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments /.exec(call)?.[1] ?? null;

export const startThenStopBeforeBuilding = async (runAuto, { root, epicId, epicBase }) => {
  await runAuto({
    config: readConfig(root),
    dag: { epic: { id: epicId, title: "x" }, branch: "main", tasks: [{ id: "9001", title: "never built", dependsOn: [], checks: ["true"] }] },
    root,
    interactive: false,
    epicBase,
    preflightProbeOverrides: { checkAuth: () => true },
    freeDisk: () => 0,
    builder: () => { throw new Error("the run must stop at the disk floor, before any builder"); },
  });
  return JSON.parse(readFileSync(join(root, ".afk", "state.json"), "utf8"));
};
