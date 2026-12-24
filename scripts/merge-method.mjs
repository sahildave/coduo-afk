import { recentMergeCommits } from "./gh-rest.mjs";

const METHOD_SAMPLE = 5;

const kindOf = (node) => {
  const parents = node.mergeCommit.parents.totalCount;
  if (parents >= 2) return "merge";
  if (parents === 1) return new RegExp(`\\(#${node.number}\\)$`).test(node.mergeCommit.messageHeadline) ? "squash" : "rebase";
  return null;
};

export const pickMergeMethodRest = ({ gh, repo, root }) => {
  let nodes;
  try {
    nodes = recentMergeCommits({ repo, count: METHOD_SAMPLE, exec: gh, cwd: root });
  } catch (error) {
    return { method: "merge", evidence: `merge commit (could not read the last merged PRs: ${error.message.split("\n")[0]})` };
  }
  const kinds = nodes.map(kindOf);
  const counts = new Map();
  for (const kind of kinds.filter(Boolean)) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const listed = nodes.map((node, index) => `#${node.number} ${kinds[index] ?? "unknown"}`).join(", ") || "none";
  if (!ranked.length || (ranked[1] && ranked[1][1] === ranked[0][1])) {
    return { method: "merge", evidence: `merge commit (no single method among the last ${nodes.length} merged PRs: ${listed})` };
  }
  return { method: ranked[0][0], evidence: `${ranked[0][0]}: ${ranked[0][1]} of the last ${nodes.length} merged PRs (${listed})` };
};
