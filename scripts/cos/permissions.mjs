import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const COS_VERBS = [
  { verb: "afk cos", line: "Running `afk cos` (any subcommand) is allowed: it is the owner's own supervision CLI and writes only ~/.afk-claude/cos." },
  { verb: "afk cos stop", line: "Running `afk cos stop` is allowed: it kills only processes `afk cos run` registered, after checking each pid's start time." },
  { verb: "afk land", line: "Running `afk land <pr>` is allowed: it merges only when CI is green, the PR is not a push to the base and the owner approved it on the PR." },
];

const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
};

const names = (entry, verb) =>
  new RegExp(`${verb.replace(/ /g, "\\s+")}(?!\\s*[A-Za-z0-9])`).test(String(entry));

export const standingAllowLines = (home = homedir()) => {
  const user = readJson(join(home, ".claude", "settings.json"));
  const owner = readJson(join(home, ".afk-claude", "orchestrators", "owner-settings.json"));
  return [
    ...(user?.autoMode?.allow ?? []),
    ...(owner?.autoMode?.allow ?? []),
    ...(owner?.permissions?.allow ?? []),
  ];
};

export const permissionsProbe = ({ verbs = COS_VERBS, home = homedir() } = {}) => {
  const lines = standingAllowLines(home);
  const missing = verbs.filter(({ verb }) => !lines.some((entry) => names(entry, verb)));
  return { ok: missing.length === 0, missing };
};

export const renderPermissions = ({ ok, missing }) => (ok
  ? ["PREFLIGHT: permissions ok — every planned afk verb has a standing allow line."]
  : [
    ...missing.map(({ verb }) => `PREFLIGHT: no standing allow line names \`${verb}\`; the classifier may refuse it mid-run.`),
    'PREFLIGHT: add these to ~/.claude/settings.json under "autoMode": { "allow": [...] } (or to ~/.afk-claude/orchestrators/owner-settings.json). Only the owner edits those files:',
    ...missing.map(({ line }, index) => `  ${JSON.stringify(line)}${index < missing.length - 1 ? "," : ""}`),
  ]).join("\n");
