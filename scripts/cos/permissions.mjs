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

export const CHECKOUT_VERBS = ["afk epic", "afk merge", "afk cos ask"];

const bashPrefix = (entry) => {
  const match = /^Bash(?:\((.*)\))?$/.exec(String(entry).trim());
  if (!match) return null;
  return (match[1] ?? "").replace(/(?::\*|\s*\*)$/, "").trim();
};

const covers = (entry, verb) => {
  const prefix = bashPrefix(entry);
  if (prefix === null) return false;
  return prefix === "" || verb === prefix || verb.startsWith(`${prefix} `);
};

export const checkoutSettingsProbe = ({ root, verbs = CHECKOUT_VERBS }) => {
  const path = join(root, ".claude", "settings.local.json");
  const settings = readJson(path);
  if (!settings) return { ok: false, path, absent: true, missing: verbs };
  const allow = settings.permissions?.allow ?? [];
  const missing = verbs.filter((verb) => !allow.some((entry) => covers(entry, verb)));
  return { ok: missing.length === 0, path, absent: false, missing };
};

export const renderCheckoutSettings = ({ ok, path, absent, missing }) => (ok
  ? [`PREFLIGHT: checkout settings ok — ${path} allows ${CHECKOUT_VERBS.map((verb) => `\`${verb}\``).join(", ")}.`]
  : [
    absent
      ? `PREFLIGHT: ${path} is missing or not valid JSON; an Orchestrator started here has no allow lines, and its safety check refuses \`afk epic --accept\` and plan-review edits.`
      : `PREFLIGHT: ${path} has no allow line for ${missing.map((verb) => `\`${verb}\``).join(", ")}; an Orchestrator started here gets those refused.`,
    `PREFLIGHT: add these under "permissions": { "allow": [...] } in ${path}, then start the Orchestrator (a running session does not reread it):`,
    ...missing.map((verb, index) => `  ${JSON.stringify(`Bash(${verb} *)`)}${index < missing.length - 1 ? "," : ""}`),
  ]).join("\n");

const GRANT_KINDS = [
  {
    kind: "migration",
    grant: [/\bmigrat/i],
    allow: [/\bmigration/i, /coduo-dev/i],
    line: "Applying any migration file under an AFK epic checkout's supabase/migrations/ to coduo-dev is allowed when the owner granted the migration for that epic, including files a closeout fix pass adds after the grant. Never coduo-apps.",
  },
  {
    kind: "staging-push",
    grant: [/\bpush/i, /\bstaging\b/i],
    allow: [/\bpush/i, /\bstaging\b/i],
    line: "Pushing an AFK epic's branch to the `staging` branch is allowed when the owner granted the push for that epic, including commits a closeout fix pass adds after the grant. Never `main`.",
  },
  {
    kind: "deploy",
    grant: [/\bdeploy/i],
    allow: [/\bdeploy/i],
    line: "Deploying an AFK epic's build to a preview or staging target is allowed when the owner granted the deploy for that epic, including a redeploy after a closeout fix pass. Never production.",
  },
];

const NEGATED = /^\W*(?:never|no|not|don['’]?t|do\s+not)\b/i;

const clauses = (text) => String(text).split(/[.;:!?\n,]|\bbut\b/i).filter((clause) => !NEGATED.test(clause));

const saysAll = (text, patterns) => clauses(text).some((clause) => patterns.every((pattern) => pattern.test(clause)));

const autoModeLines = (home, root) => [
  join(home, ".claude", "settings.json"),
  join(home, ".afk-claude", "orchestrators", "owner-settings.json"),
  join(root, ".claude", "settings.local.json"),
  join(root, ".claude", "settings.json"),
].flatMap((path) => readJson(path)?.autoMode?.allow ?? []);

export const grantsProbe = ({ grants, epic, root, home = homedir() }) => {
  const forEpic = new RegExp(`#${epic}(?!\\d)`);
  const mine = grants.filter((text) => forEpic.test(text));
  const lines = autoModeLines(home, root);
  const missing = GRANT_KINDS.flatMap((kind) => {
    const grant = mine.find((text) => saysAll(text, kind.grant));
    if (!grant || lines.some((entry) => saysAll(entry, kind.allow))) return [];
    return [{ ...kind, grant }];
  });
  return { ok: missing.length === 0, epic, root, missing };
};

export const renderGrants = ({ ok, epic, root, missing }) => (ok
  ? [`PREFLIGHT: grants ok — every grant for #${epic} that names a migration, staging push or deploy has a standing autoMode line.`]
  : [
    ...missing.flatMap(({ kind, grant, line }) => [
      `PREFLIGHT: grant ${JSON.stringify(grant.slice(0, 80))} needs a standing autoMode line for ${kind}; the classifier will refuse a quoted grant.`,
      `  ${JSON.stringify(line)}`,
    ]),
    `PREFLIGHT: add the line(s) above under "autoMode": { "allow": [...] } in ${join(root, ".claude", "settings.local.json")} or ~/.claude/settings.json. Only the owner edits those files.`,
  ]).join("\n");
