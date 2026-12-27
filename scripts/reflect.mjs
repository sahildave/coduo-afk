import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import {
  atomicWrite, buildAgentCommand, currentRepo, ensureDir, headSha, normalizeId, runAsync,
  runnerRoot,
} from "./lib.mjs";
import { roleAgent, roleFor, rolePrompt, settingsArg } from "./roles.mjs";
import { modelCheck } from "./model-check.mjs";
import { keptPasses, passFileName } from "./pass-reports.mjs";

export const projectName = (root) => {
  const repo = currentRepo(root);
  const name = repo ? String(repo).split("/").pop() : null;
  return name || null;
};

export const reflectionsRoot = () => (process.env.AFK_REFLECTIONS_ROOT
  ? resolve(process.env.AFK_REFLECTIONS_ROOT)
  : resolve(runnerRoot, "docs", "reflection"));

export const reflectionDir = (root, project = null) =>
  resolve(reflectionsRoot(), project ?? projectName(root));

export const reflectionPath = (root, epicId, project = null) =>
  resolve(reflectionDir(root, project), `epic-${epicId ?? "unknown"}.md`);

const RUN_REPORTS = ["verification.json", "integration-verification.json"];
const MAX_RUN_REPORTS = 24;

const listDirs = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
};

const reportIsNotable = (source) => {
  try {
    const report = JSON.parse(readFileSync(source, "utf8"));
    return report.passed === false || report.blocked === true || report.timedOut === true
      || report.agentDied === true || report.rateLimited === true || report.authFailure === true
      || (report.passed === undefined && !report.tokens)
      || (report.checks ?? []).some((check) => check.code !== 0);
  } catch {
    return true;
  }
};

const runEvidence = (afk) => {
  const runs = resolve(afk, "runs");
  const lanes = listDirs(runs);
  const found = [];
  for (const lane of lanes) {
    const laneDir = resolve(runs, lane);
    for (const dir of [laneDir, ...listDirs(laneDir).map((a) => resolve(laneDir, a))]) {
      for (const report of RUN_REPORTS) {
        const source = resolve(dir, report);
        if (existsSync(source)) found.push({ lane, source, name: `runs/${relative(runs, source)}` });
      }
    }
  }
  let kept = found;
  if (found.length > MAX_RUN_REPORTS) {
    const notable = new Set(found.filter((e) => reportIsNotable(e.source)).map((e) => e.lane));
    kept = [
      ...found.filter((e) => notable.has(e.lane)),
      ...found.filter((e) => !notable.has(e.lane)),
    ].slice(0, MAX_RUN_REPORTS);
  }
  const lanesKept = new Set(kept.map((entry) => entry.lane)).size;
  const note = kept.length < found.length
    ? `TRUNCATED — ${kept.length} of ${found.length} lane reports staged, covering ${lanesKept} of ${lanes.length} lanes, failing lanes first; the rest of the run is NOT in evidence. `
    : "";
  return kept.map(({ name, source }, index) => ({
    name,
    source,
    why: `${index === 0 ? note : ""}lane ${name.split("/")[1]} — tokens, producedFiles and check results (zero tokens and no files means the agent never reached the API, so it is infra, not the ticket)`,
  }));
};

const earlierPasses = (dir, name, why) => keptPasses(dir, "report.json").slice(0, -1)
  .map((pass) => [passFileName(name, pass), resolve(dir, passFileName("report.json", pass)), `${why}, pass ${pass}; a later pass followed`]);

export const reflectionEvidence = (root, epicId) => {
  const afk = resolve(root, ".afk");
  const candidates = [
    ["state.json", resolve(afk, "state.json"), "run state — every task's lifecycle, attempts and timings"],
    ["run.log", resolve(afk, "agent-auto.log"), "the orchestrator's log, start to finish"],
    ["closeout.md", resolve(afk, "epic-close", String(epicId), "closeout.md"), "the rendered closeout"],
    ["review.json", resolve(afk, "verifier", String(epicId), "report.json"), "the closeout review, structured"],
    ["review.md", resolve(afk, "verifier", String(epicId), "review.md"), "the closeout review, as prose"],
    ["fixes.json", resolve(afk, "fixer", String(epicId), "report.json"), "what the fix pass changed and left"],
    ...earlierPasses(resolve(afk, "verifier", String(epicId)), "review.json", "an earlier closeout review"),
    ...earlierPasses(resolve(afk, "fixer", String(epicId)), "fixes.json", "an earlier fix pass"),
    ["ledger.yaml", resolve(afk, "epic-ledger.yaml"), "cross-lane notes recorded during the run"],
  ];
  return [
    ...candidates
      .filter(([, source]) => existsSync(source))
      .map(([name, source, why]) => ({ name, source, why })),
    ...runEvidence(afk),
  ];
};

const LOG_TAIL_LINES = 4000;

export const stageEvidence = (evidence, workspace) => {
  ensureDir(workspace);
  const staged = [];
  for (const entry of evidence) {
    const target = resolve(workspace, entry.name);
    try {
      const text = readFileSync(entry.source, "utf8");
      const lines = text.split("\n");
      const body = !entry.name.endsWith(".json") && lines.length > LOG_TAIL_LINES
        ? `_[truncated — the last ${LOG_TAIL_LINES} of ${lines.length} lines of ${entry.source}]_\n${lines.slice(-LOG_TAIL_LINES).join("\n")}`
        : text;
      atomicWrite(target, body);
      staged.push(entry);
    } catch {}
  }
  return staged;
};

export const renderEvidence = (evidence) =>
  evidence.length
    ? evidence.map((entry) => `- \`${entry.name}\` — ${entry.why}`).join("\n")
    : "- (none — this run left no readable artifacts, which is itself the story)";

export const reflectionWorkspace = (root, epicId) =>
  resolve(root, ".afk", "reflect", String(epicId ?? "epic"), "workspace");

const UNTRACKED_PROPOSAL = /^\s*-\s+untracked\b/gim;

export const reflectionOutcome = ({ root, epicId, status = 0, timedOut = false }) => {
  const path = resolve(reflectionWorkspace(root, epicId), `epic-${epicId ?? "unknown"}.md`);
  let bytes = 0;
  let untrackedProposals = 0;
  try {
    const text = readFileSync(path, "utf8");
    bytes = text.trim().length;
    untrackedProposals = (text.match(UNTRACKED_PROPOSAL) ?? []).length;
  } catch {
    bytes = 0;
  }
  if (bytes > 0) return { ok: true, path, bytes, untrackedProposals };
  if (timedOut) return { ok: false, path, bytes, problem: "the reflector timed out before writing" };
  if (status !== 0) return { ok: false, path, bytes, problem: `the reflector exited ${status}` };
  return { ok: false, path, bytes, problem: "the reflector wrote no file" };
};

export const renderReflectionOutcome = (outcome) =>
  outcome?.ok
    ? `REFLECT: wrote ${outcome.path}.${
        outcome.untrackedProposals
          ? ` ${outcome.untrackedProposals} runner-change proposal${outcome.untrackedProposals === 1 ? "" : "s"} untracked — file them or they do not exist.`
          : ""
      }`
    : `REFLECT: no reflection written — ${outcome?.problem ?? "unknown"}.`;

export const reflectorAgent = (role, config) => ({
  ...roleAgent(role, config),
  bypassPermissions: role.permissions.bypassPermissions ?? true,
  permissionMode: "acceptEdits",
  settings: settingsArg(role, config),
});

export const spawnReflector = async ({ agent, promptPath, streamPath, cwd, epicId }) => {
  const role = roleFor("reflector");
  const command = buildAgentCommand(agent, {
    nodeBin: process.execPath.replace(/\/node$/, ""),
    promptPath,
    streamPath,
    taskId: `reflect-${epicId}`,
    processName: role.processName(epicId),
    cwd,
  });
  return runAsync(command, { cwd, timeout: agent.timeoutMs });
};

export const runReflector = async ({
  root,
  config,
  dag = { tasks: [] },
  branch = null,
  outcome = "unknown",
  reason = null,
  reuse = true,
  runAgent = spawnReflector,
}) => {
  const epicId = normalizeId(dag.epic?.id ?? null) ?? "unknown";
  const project = projectName(root);
  if (!project) {
    return {
      ok: false,
      path: null,
      bytes: 0,
      problem: `no GitHub remote in ${root}, so there is no project to file a reflection under`,
    };
  }
  const destination = reflectionPath(root, epicId, project);
  const head = headSha(root);
  const stampPath = resolve(root, ".afk", "reflect", String(epicId), "head");
  const stamped = existsSync(stampPath) ? readFileSync(stampPath, "utf8").trim() : null;
  if (
    reuse
    && existsSync(destination)
    && readFileSync(destination, "utf8").trim().length > 0
    && stamped === (head ?? null)
  ) {
    return {
      ok: true,
      path: destination,
      bytes: readFileSync(destination, "utf8").trim().length,
      reused: true,
    };
  }

  const runDir = resolve(root, ".afk", "reflect", String(epicId));
  const workspace = reflectionWorkspace(root, epicId);
  ensureDir(runDir);
  rmSync(workspace, { recursive: true, force: true });
  const staged = stageEvidence(reflectionEvidence(root, epicId), workspace);

  const role = roleFor("reflector");
  const promptPath = resolve(runDir, "prompt.md");
  const streamPath = resolve(runDir, "stream.jsonl");
  atomicWrite(
    promptPath,
    rolePrompt(role, config, {
      epic: { id: epicId, title: dag.epic?.title ?? null },
      project,
      branch: branch ?? dag.branch ?? null,
      outcome,
      reason,
      fileName: basename(destination),
      evidenceBlock: renderEvidence(staged),
    }),
  );

  const agent = reflectorAgent(role, config);
  let result;
  try {
    result = await runAgent({
      agent,
      promptPath,
      streamPath,
      cwd: workspace,
      epicId,
    });
  } catch (error) {
    result = { status: 1, timedOut: false, stderr: error.message };
  }
  let raw = "";
  try { raw = readFileSync(streamPath, "utf8"); } catch {}
  const written = {
    ...reflectionOutcome({
      root,
      epicId,
      status: result?.status ?? 1,
      timedOut: Boolean(result?.timedOut),
    }),
    modelCheck: modelCheck(raw),
  };
  if (!written.ok) return written;

  try {
    ensureDir(reflectionDir(root, project));
    atomicWrite(destination, readFileSync(written.path, "utf8"));
    if (head) atomicWrite(stampPath, `${head}\n`);
  } catch (error) {
    return { ...written, ok: false, problem: `could not place the reflection: ${error.message}` };
  }
  return { ...written, path: destination };
};
