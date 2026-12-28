import { baselineRustRelevant, isRustCheck, onlyStatusFlushSince, pathAllowed, run, sameGreenBaseline, shellQuote } from "./lib.mjs";
import { isBaselineInertPath } from "./sweep.mjs";

const REPO_WIDE_GATES = ["baseline", "integration", "fix"];
const GIT_MAX_BYTES = 64 * 1024 * 1024;

export const pathMatches = (file, patterns) => pathAllowed(file, patterns.flatMap((pattern) => {
  const path = pattern.replace(/\/+$/, "");
  return /[*?]/.test(path) ? [path] : [path, `${path}/**`];
}));

const changedBetween = (root, base, head) => {
  const diff = run(`git diff --no-renames --name-only -z ${shellQuote(base)} ${shellQuote(head)}`, { cwd: root, maxBuffer: GIT_MAX_BYTES });
  return diff.error || diff.status !== 0 ? null : diff.stdout.split("\0").filter(Boolean);
};

const packageScriptsAt = (root, sha) => {
  const shown = run(`git show ${shellQuote(`${sha}:package.json`)}`, { cwd: root, maxBuffer: GIT_MAX_BYTES });
  if (shown.error || shown.status !== 0) return null;
  try {
    return JSON.parse(shown.stdout).scripts ?? {};
  } catch {
    return null;
  }
};

const rustAffected = ({ root, base, head, changed }) => {
  const manifestChanged = changed.includes("package.json");
  const scriptsAfter = packageScriptsAt(root, head) ?? (manifestChanged ? null : {});
  const scriptsBefore = manifestChanged ? packageScriptsAt(root, base) : scriptsAfter;
  return baselineRustRelevant({ changed, scriptsBefore, scriptsAfter });
};

const RUST_GROUP = {
  name: "rust",
  gates: ["baseline"],
  hasCheck: isRustCheck,
  isAffected: rustAffected,
  unchanged: "no Rust-relevant change",
};

const declaredGroups = (config) => Object.entries(config?.checkGroups ?? {}).map(([name, { paths, match }]) => {
  const command = new RegExp(match);
  return {
    name,
    paths,
    gates: REPO_WIDE_GATES,
    hasCheck: (text) => command.test(text),
    isAffected: ({ changed }) => changed.some((file) => pathMatches(file, paths)),
    unchanged: "no change to its paths",
  };
});

const unclaimedFile = (changed, groups, inert) => changed.find((file) =>
  !groups.some((group) => pathMatches(file, group.paths)) && !isBaselineInertPath(file) && !pathMatches(file, inert));

const runEveryCheck = () => null;

export const checkGroupSkip = ({ root, config, gate, base, head, since, say = () => {} }) => {
  const declared = declaredGroups(config);
  const groups = [...declared, RUST_GROUP].filter((group) => group.gates.includes(gate));
  if (!base || !head || !groups.length) return runEveryCheck;
  const changed = changedBetween(root, base, head);
  if (!changed?.length) return runEveryCheck;
  const unclaimed = declared.length ? unclaimedFile(changed, declared, config.inert ?? []) : null;
  if (unclaimed) {
    say(`AUTO: running every check: \`${unclaimed}\` is in no check group and is not \`inert\`.`);
    return runEveryCheck;
  }
  const affected = new Set(groups.filter((group) => group.isAffected({ root, base, head, changed })));
  return (command) => {
    const owners = groups.filter((group) => group.hasCheck(command));
    if (!owners.length || owners.some((group) => affected.has(group))) return null;
    return `${owners[0].unchanged} since ${since} at ${base.slice(0, 12)} (check group ${[...new Set(owners.map((group) => group.name))].join(", ")})`;
  };
};

export const redOutweighsBaseline = (gate, baseline) =>
  gate?.status === "failed"
  && (!(Date.parse(baseline?.at) > Date.parse(gate.ranAt)) || Boolean(baseline?.skipped?.length));

export const closeoutDiffBase = ({ root, state, gate, headBefore, head, commands, toolchain }) => {
  const sameTree = (from, to) => onlyStatusFlushSince(root, from, to, isBaselineInertPath);
  const provenAt = (record, sha) => sameGreenBaseline(record, { headSha: sha, commands, toolchain }, sameTree);
  const lastGate = gate?.status === "passed" && { headSha: gate.fixSha, commands: gate.checks, toolchain: gate.toolchain };
  if (headBefore !== head && lastGate && provenAt(lastGate, headBefore)) {
    return { base: headBefore, since: "the closeout tip that passed" };
  }
  const baseline = state?.lastGreenBaseline;
  if (redOutweighsBaseline(gate, baseline)) return { base: null, since: null };
  return sameGreenBaseline(baseline, { headSha: head, commands, toolchain }, () => true)
    ? { base: baseline.headSha, since: "the green baseline" }
    : { base: null, since: null };
};

export const gateRan = (gate) => {
  const skipped = new Set((gate?.skipped ?? []).map((check) => check.command));
  return (gate?.checks ?? []).filter((command) => !skipped.has(command));
};

export const gateSkipNote = (gate) => {
  const count = gate?.skipped?.length ?? 0;
  return count ? `, ${count} skipped by their check group` : "";
};
