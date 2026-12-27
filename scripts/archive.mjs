import { existsSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { die, ensureDir, isMainModule, normalizeId, run, shellQuote } from "./lib.mjs";
import { appendCloseRow } from "./measure.mjs";

export const ARCHIVED = [
  "state.json",
  "runs",
  "verifier",
  "fixer",
  "reflect",
  "recovery",
  "supervisor",
  "plan-review",
  "epic-close",
  "restart-*.log",
];

export const archiveDir = (root, epicId) =>
  resolve(root, ".afk", "archive", `epic-${epicId}`);

export const archiveBlocker = (state) => {
  const lifecycle = state?.epicClose?.lifecycle ?? "open";
  if (lifecycle === "closed" || lifecycle === "awaiting_acceptance") return null;
  const unfinished = Object.entries(state?.tasks ?? {})
    .filter(([, task]) => task?.lifecycle !== "passed")
    .map(([id, task]) => `${id} (${task?.lifecycle ?? "unknown"})`);
  return unfinished.length
    ? `the epic has not finished: ${unfinished.join(", ")}`
    : "the epic record is still open";
};

export const archiveEpic = ({ root, epicId, move = renameSync }) => {
  const afk = resolve(root, ".afk");
  const target = archiveDir(root, epicId);
  ensureDir(target);
  const moved = [];
  const absent = [];
  for (const entry of ARCHIVED) {
    const [prefix, suffix] = entry.split("*");
    const names = suffix === undefined
      ? (existsSync(resolve(afk, entry)) ? [entry] : [])
      : readdirSync(afk).filter((name) => name.startsWith(prefix) && name.endsWith(suffix)).sort();
    if (!names.length) absent.push(entry);
    for (const name of names) {
      move(resolve(afk, name), resolve(target, name));
      moved.push(name);
    }
  }
  return { target, moved, absent };
};

export const readEpicState = (root) => {
  const path = resolve(root, ".afk", "state.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

export const archivedLandings = ({ root, epicId, dag }) => {
  let archived = null;
  try {
    archived = JSON.parse(readFileSync(resolve(archiveDir(root, epicId), "state.json"), "utf8"));
  } catch {
    return {};
  }
  const onBranch = (sha) => typeof sha === "string"
    && run(`git merge-base --is-ancestor ${shellQuote(sha)} HEAD`, { cwd: root }).status === 0;
  return Object.fromEntries((dag.tasks ?? [])
    .map((task) => [task.id, archived?.tasks?.[task.id]])
    .filter(([, task]) => task?.lifecycle === "passed" && task.landedBy && onBranch(task.landedSha))
    .map(([id, task]) => [id, { lifecycle: "passed", landedBy: task.landedBy, landedSha: task.landedSha }]));
};

const cli = async () => {
  const root = process.cwd();
  const state = readEpicState(root);
  if (!state) {
    console.log("ARCHIVE: no .afk/state.json in this checkout — nothing to archive.");
    return 0;
  }
  const epicId = normalizeId(state.epic?.id ?? state.epic ?? null);
  if (!epicId) die("ARCHIVE: .afk/state.json names no epic; refusing to guess where to put it.");

  const blocker = archiveBlocker(state);
  if (blocker && !process.argv.includes("--force")) {
    console.error(`ARCHIVE: refusing to archive epic #${epicId} — ${blocker}.`);
    console.error("  Finish it, or archive it anyway with `afk archive --force`. Nothing is deleted either way.");
    return 1;
  }
  await appendCloseRow({ root, epicId, once: true });
  const { target, moved, absent } = archiveEpic({ root, epicId });
  console.log(`ARCHIVE: epic #${epicId} moved to ${target}`);
  console.log(`  moved: ${moved.join(", ") || "(nothing)"}`);
  if (absent.length) console.log(`  absent: ${absent.join(", ")}`);
  console.log("  `.afk/epic-ledger.yaml` is tracked and was left alone.");
  return 0;
};

if (isMainModule(import.meta.url)) process.exitCode = await cli();
