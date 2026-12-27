import { run } from "./lib.mjs";

const PROBES = { node: "node --version", swift: "swift --version", xcodebuild: "xcodebuild -version" };
const PROBE_TIMEOUT_MS = 30_000;
const NOT_INSTALLED = 127;

export const toolchainVersions = ({ cwd, exec = run }) => {
  const versions = {};
  for (const [tool, command] of Object.entries(PROBES)) {
    const probe = exec(command, { cwd, timeout: PROBE_TIMEOUT_MS });
    if (probe.error || probe.status === null) return null;
    if (probe.status === NOT_INSTALLED) continue;
    versions[tool] = probe.status === 0 ? probe.stdout.trim() : `exit ${probe.status}`;
  }
  return versions;
};

const oneLine = (version) => (version ? version.split("\n").map((line) => line.trim()).join(" ") : "not installed");

export const describeToolchainChange = (before, after) => {
  if (!before) return "it has no toolchain versions on record";
  if (!after) return "this host's toolchain versions could not be read";
  const changed = Object.keys(PROBES).filter((tool) => before[tool] !== after[tool]);
  return `the toolchain changed since (${changed.map((tool) => `${tool}: ${oneLine(before[tool])} → ${oneLine(after[tool])}`).join("; ")})`;
};
