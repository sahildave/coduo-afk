import { EVIDENCE_PREFIX, isStatusFlushPath, run, shellQuote } from "./lib.mjs";

export const ARTEFACT_PREFIXES = [".afk-runs/", EVIDENCE_PREFIX];

export const isBaselineInertPath = (file) =>
  isStatusFlushPath(file) || ARTEFACT_PREFIXES.some((prefix) => file.startsWith(prefix));

export const artefactDirsFor = (ids) =>
  ids.flatMap((id) => ARTEFACT_PREFIXES.map((prefix) => `${prefix}${id}/`));

export const sweepRunArtefacts = ({ root, epicId, ids }) => {
  const dirs = artefactDirsFor(ids.map(String));
  if (!dirs.length) return { removed: [], commit: null, problem: null };
  const pathspec = dirs.map(shellQuote).join(" ");
  const listed = run(`git ls-files -z -- ${pathspec}`, { cwd: root });
  if (listed.status !== 0)
    return { removed: [], commit: null, problem: `git ls-files failed: ${(listed.stderr ?? "").trim()}` };
  const removed = listed.stdout.split("\0").filter(Boolean);
  if (!removed.length) return { removed, commit: null, problem: null };
  const rm = run(`git rm -r -f -q --ignore-unmatch -- ${pathspec}`, { cwd: root });
  if (rm.status !== 0)
    return { removed: [], commit: null, problem: `git rm failed: ${(rm.stderr ?? "").trim()}` };
  const commit = run(
    `git commit --no-verify -q -m ${shellQuote(`afk: sweep run artefacts for epic ${epicId ?? "unknown"}`)} -- ${removed.map(shellQuote).join(" ")}`,
    { cwd: root },
  );
  if (commit.status !== 0) {
    run(`git checkout -q HEAD -- ${pathspec}`, { cwd: root });
    return { removed: [], commit: null, problem: `git commit failed: ${(commit.stderr ?? "").trim()}` };
  }
  const sha = run("git rev-parse HEAD", { cwd: root }).stdout.trim() || null;
  return { removed, commit: sha, problem: null };
};

export const renderSweepLine = (sweep) => {
  if (!sweep) return "run artefacts were kept (sweepRunArtefacts: false).";
  if (sweep.problem) return `run artefacts could not be swept (${sweep.problem}); they are still on the branch.`;
  if (!sweep.removed.length) return "no run artefacts to sweep.";
  return `swept ${sweep.removed.length} run artefact file(s) in ${sweep.commit?.slice(0, 7) ?? "?"}.`;
};
