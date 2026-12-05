import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ensureDir, isMainModule, normalizeId, run, shellQuote } from "./lib.mjs";

export const FATES = ["accepted", "fixed", "dropped"];
export const DECIDERS = ["owner", "cos"];

const normalise = (text) => String(text ?? "").toLowerCase().replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");
export const findingId = (text) => `CF-${createHash("sha1").update(normalise(text)).digest("hex").slice(0, 8)}`;

export const fatesPath = (root, epicId) => resolve(root, ".afk", "fates", `${normalizeId(epicId)}.jsonl`);

export const readFates = (root, epicId) => {
  const path = fatesPath(root, epicId);
  const fates = new Map();
  const problems = [];
  if (!existsSync(path)) return { path, fates, problems };
  readFileSync(path, "utf8").split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    let entry = null;
    try { entry = JSON.parse(line); } catch {}
    if (!entry || typeof entry.finding !== "string" || !FATES.includes(entry.fate) || !DECIDERS.includes(entry.by) || !entry.ts) {
      problems.push(`the fates ledger at ${path} has an unreadable line ${index + 1}`);
      return;
    }
    fates.set(entry.finding, entry);
  });
  return { path, fates, problems };
};

export const ownerCleared = (entry) => Boolean(entry && entry.by === "owner" && (entry.fate === "accepted" || entry.fate === "dropped")
  && typeof entry.evidence?.url === "string" && entry.evidence.url);

export const describeWaiver = (entry) => `${entry.finding} ${entry.fate} by owner ${entry.evidence?.login ?? "?"} (${entry.evidence?.url ?? "no citation"})`;

const COMMENT_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:pull|issues)\/(\d+)#(issuecomment|pullrequestreview|discussion_r)-(\d+)/;

const WRITE_ROLES = new Set(["write", "maintain", "admin"]);

const writeAccess = (owner, repo, login, { gh, cwd }) => {
  if (!login) return { canWrite: false };
  const path = `repos/${owner}/${repo}/collaborators/${login}/permission`;
  const result = gh(`gh api ${shellQuote(path)}`, { cwd });
  let access = null;
  try { access = JSON.parse(String(result.stdout ?? "")); } catch {}
  if (result.status !== 0 || !access) return { error: `gh could not read ${login}'s permission on ${owner}/${repo}: ${String(result.stderr || result.stdout || "no output").trim().split("\n")[0]}` };
  return { canWrite: WRITE_ROLES.has(access.permission) || WRITE_ROLES.has(access.role_name) };
};

export const ownerEvidence = async (reason, { gh = run, cwd = process.cwd() } = {}) => {
  const match = String(reason).match(COMMENT_URL);
  if (!match) return { refusal: "--by=owner needs a link to the owner's comment saying so, in --reason (https://github.com/<owner>/<repo>/pull/<n>#issuecomment-<id>)." };
  const [url, owner, repo, number, kind, id] = match;
  const path = kind === "issuecomment" ? `repos/${owner}/${repo}/issues/comments/${id}`
    : kind === "pullrequestreview" ? `repos/${owner}/${repo}/pulls/${number}/reviews/${id}`
      : `repos/${owner}/${repo}/pulls/comments/${id}`;
  const result = gh(`gh api ${shellQuote(path)}`, { cwd });
  let comment = null;
  try { comment = JSON.parse(String(result.stdout ?? "")); } catch {}
  if (result.status !== 0 || !comment) return { refusal: `gh could not read ${url}: ${String(result.stderr || result.stdout || "no output").trim().split("\n")[0]}` };
  const login = String(comment.user?.login ?? "");
  if (comment.author_association !== "OWNER" && login.toLowerCase() !== owner.toLowerCase()) {
    const access = writeAccess(owner, repo, login, { gh, cwd });
    if (access.error) return { refusal: access.error };
    if (!access.canWrite) return { refusal: `${url} was written by ${login || "someone"}, who has no write access to ${owner}/${repo}.` };
  }
  const { AGENT_MARK } = await import("./land.mjs");
  if (AGENT_MARK.test(String(comment.body ?? ""))) return { refusal: `${url} carries an agent's mark, so it is not the owner's own word.` };
  return { evidence: { url, login } };
};

export const describeFate = (entry) => (entry ? `${entry.fate} by ${entry.by}` : "no fate");

const readJsonOr = (path, fallback) => {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
};

export const knownFindings = async (root, epicId) => {
  const { verifierReportPath } = await import("./verifier.mjs");
  const { fixerReportPath } = await import("./fixer.mjs");
  const review = readJsonOr(verifierReportPath(root, epicId), null);
  const fixer = readJsonOr(fixerReportPath(root, epicId), null);
  const byId = new Map();
  const add = (title, extra = {}) => {
    if (!title) return;
    const id = findingId(title);
    byId.set(id, { id, title: String(title), ...(byId.get(id) ?? {}), ...extra });
  };
  for (const line of review?.mustFix ?? []) add(line, { mustFix: true });
  for (const finding of review?.findings ?? []) add(finding?.title);
  const fixerIds = new Map();
  for (const item of fixer?.items ?? []) {
    add(item?.title);
    if (item?.id) fixerIds.set(String(item.id), findingId(item.title));
  }
  const ledger = readFates(root, epicId);
  for (const entry of ledger.fates.values()) if (!byId.has(entry.finding)) byId.set(entry.finding, { id: entry.finding, title: entry.title ?? "" });
  return { review, findings: [...byId.values()], fixerIds, ledger };
};

const VALUE_FLAGS = new Set(["epic", "finding", "reason", "by"]);
const readArgs = (args) => {
  const flags = {};
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("--")) { positional.push(arg); continue; }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (eq !== -1) flags[name] = arg.slice(eq + 1);
    else if (VALUE_FLAGS.has(name) && index + 1 < args.length && !args[index + 1].startsWith("--")) flags[name] = args[++index];
    else flags[name] = true;
  }
  return { flags, positional };
};

const USAGE = 'Usage: afk fate <epic> [<finding> --accepted|--fixed|--dropped --reason="<why>" [--by=owner|cos]]';

export const cli = async (args = process.argv.slice(2), root = process.cwd(), now = () => new Date()) => {
  const { flags, positional } = readArgs(args);
  const say = (line) => console.log(line);
  const epicId = normalizeId(String(flags.epic ?? positional[0] ?? "").replace(/^#/, "")) || null;
  const finding = String(flags.finding ?? positional[flags.epic ? 0 : 1] ?? "").trim() || null;
  if (!epicId || !/^\d+$/.test(epicId)) { say(USAGE); return 1; }

  const state = readJsonOr(resolve(root, ".afk", "state.json"), null);
  if (!state) { say(`FATE: no run state at ${resolve(root, ".afk", "state.json")}. Run this in the epic's checkout.`); return 1; }
  const stateEpic = normalizeId(state.epic?.id ?? state.dag?.epic?.id ?? null);
  if (stateEpic !== epicId) { say(`FATE: this checkout's run state belongs to epic ${stateEpic ?? "(none)"}, not ${epicId}.`); return 1; }

  const { review, findings, fixerIds, ledger } = await knownFindings(root, epicId);
  for (const problem of ledger.problems) say(`FATE: ${problem}`);

  if (!finding) {
    const head = String(review?.head ?? state.epicClose?.verifier?.head ?? "unknown").slice(0, 12);
    say(`FATE: epic ${epicId}, review ${head}: ${findings.length} finding(s)`);
    for (const entry of findings) {
      const fate = ledger.fates.get(entry.id);
      say(`  ${entry.id}  ${describeFate(fate).padEnd(20)} ${entry.title}${fate?.reason ? ` — ${fate.reason}` : ""}`);
    }
    return ledger.problems.length ? 1 : 0;
  }

  const chosen = FATES.filter((name) => flags[name] === true);
  if (chosen.length !== 1) { say("FATE: give exactly one of --accepted, --fixed, --dropped."); return 1; }
  const reason = typeof flags.reason === "string" ? flags.reason.trim() : "";
  if (!reason) { say('FATE: a fate needs --reason="<why>".'); return 1; }
  const by = flags.by === undefined ? "cos" : String(flags.by);
  if (!DECIDERS.includes(by)) { say(`FATE: --by is owner or cos, not ${JSON.stringify(by)}.`); return 1; }
  const id = fixerIds.get(finding) ?? finding;
  const known = findings.find((entry) => entry.id === id);
  if (!known) {
    say(`FATE: no finding ${finding} in the closeout of epic ${epicId}. Known: ${findings.map((entry) => entry.id).join(", ") || "none"}.`);
    return 1;
  }
  let evidence = null;
  if (by === "owner") {
    const checked = await ownerEvidence(reason, { cwd: root });
    if (checked.refusal) { say(`FATE: ${checked.refusal}`); return 1; }
    evidence = checked.evidence;
  }
  const entry = {
    ts: now().toISOString(),
    epic: epicId,
    finding: id,
    title: known.title,
    fate: chosen[0],
    reason,
    by,
    reviewHead: review?.head ?? state.epicClose?.verifier?.head ?? null,
    ...(evidence ? { evidence } : {}),
  };
  ensureDir(resolve(ledger.path, ".."));
  appendFileSync(ledger.path, `${JSON.stringify(entry)}\n`);
  say(`FATE: epic ${epicId} ${id} ${describeFate(entry)}: ${known.title} — ${reason}`);
  if (!ownerCleared(entry) && known.mustFix) say("FATE: only the owner's accept or drop lifts a must-fix item from `afk merge`; this one still blocks if raised again.");
  return 0;
};

if (isMainModule(import.meta.url)) {
  cli()
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      console.log(`FATE: ${error.message}`);
      process.exitCode = 1;
    });
}
