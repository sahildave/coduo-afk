import { EVIDENCE_PREFIX, isStatusFlushPath, run, shellQuote } from "./lib.mjs";

export const ARTEFACT_PREFIXES = [".afk-runs/", EVIDENCE_PREFIX];

export const isBaselineInertPath = (file) =>
  isStatusFlushPath(file) || ARTEFACT_PREFIXES.some((prefix) => file.startsWith(prefix));

export const artefactDirsFor = (ids) =>
  ids.flatMap((id) => ARTEFACT_PREFIXES.map((prefix) => `${prefix}${id}/`));

const noSweep = (problem = null) => ({ removed: [], commit: null, problem });

const evidenceCommittedAfter = ({ root, reviewHead }) => {
  if (!reviewHead) return { files: new Set(), problem: null };
  const listed = run(
    `git diff --no-renames --name-only --diff-filter=d -z ${shellQuote(reviewHead)} HEAD -- ${shellQuote(EVIDENCE_PREFIX)}`,
    { cwd: root },
  );
  return listed.status === 0
    ? { files: new Set(listed.stdout.split("\0").filter(Boolean)), problem: null }
    : { files: new Set(), problem: `cannot tell which evidence is newer than the review: git diff failed: ${(listed.stderr ?? "").trim()}` };
};

export const sweepRunArtefacts = ({ root, epicId, ids, reviewHead = null }) => {
  const dirs = artefactDirsFor(ids.map(String));
  if (!dirs.length) return noSweep();
  const listed = run(`git ls-files -z -- ${dirs.map(shellQuote).join(" ")}`, { cwd: root });
  if (listed.status !== 0) return noSweep(`git ls-files failed: ${(listed.stderr ?? "").trim()}`);
  const tracked = listed.stdout.split("\0").filter(Boolean);
  if (!tracked.length) return noSweep();
  const newer = evidenceCommittedAfter({ root, reviewHead });
  if (newer.problem) return noSweep(newer.problem);
  const kept = tracked.filter((file) => newer.files.has(file));
  const keptField = kept.length ? { kept } : {};
  const removed = tracked.filter((file) => !newer.files.has(file));
  if (!removed.length) return { ...noSweep(), ...keptField };
  const pathspec = removed.map(shellQuote).join(" ");
  const rm = run(`git --literal-pathspecs rm -f -q --ignore-unmatch -- ${pathspec}`, { cwd: root });
  if (rm.status !== 0) return noSweep(`git rm failed: ${(rm.stderr ?? "").trim()}`);
  const commit = run(
    `git --literal-pathspecs commit --no-verify -q -m ${shellQuote(`afk: sweep run artefacts for epic ${epicId ?? "unknown"}`)} -- ${pathspec}`,
    { cwd: root },
  );
  if (commit.status !== 0) {
    run(`git --literal-pathspecs checkout -q HEAD -- ${pathspec}`, { cwd: root });
    return noSweep(`git commit failed: ${(commit.stderr ?? "").trim()}`);
  }
  const sha = run("git rev-parse HEAD", { cwd: root }).stdout.trim() || null;
  return { removed, commit: sha, problem: null, ...keptField };
};

export const renderSweepLine = (sweep) => {
  if (!sweep) return "run artefacts were kept (sweepRunArtefacts: false).";
  if (sweep.problem) return `run artefacts could not be swept (${sweep.problem}); they are still on the branch.`;
  const kept = sweep.kept?.length
    ? ` Kept ${sweep.kept.length} evidence file(s) committed after the closeout review: ${sweep.kept.join(", ")}.`
    : "";
  if (!sweep.removed.length) return `no run artefacts to sweep.${kept}`;
  return `swept ${sweep.removed.length} run artefact file(s) in ${sweep.commit?.slice(0, 7) ?? "?"}.${kept}`;
};
