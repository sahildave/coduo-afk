import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { atomicWrite, isMainModule, loadConfig, root, run, runnerRoot } from "./lib.mjs";
import { ROLES } from "./roles.mjs";
import { enabledPluginKeys, pluginSkillCandidates, skillStores, syncedPluginRoots } from "./lane-context.mjs";
import { parseYamlSubset, toYamlSubset } from "./epic-spec.mjs";

const readYaml = (path) => parseYamlSubset(readFileSync(path, "utf8"));
const readJsonOr = (path, fallback) => {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
};

export const loadPluginRoles = () => readYaml(join(runnerRoot, "plugin-roles.yaml"));
export const loadStackMarkers = () => readYaml(join(runnerRoot, "stack-markers.yaml"));

export const enabledPlugins = (projectRoot) => {
  const settings = readJsonOr(join(projectRoot, ".claude", "settings.json"), {});
  return [
    ...new Set(
      Object.entries(settings.enabledPlugins ?? {})
        .filter(([, on]) => on)
        .map(([key]) => key.split("@")[0]),
    ),
  ].sort();
};

const trackedPaths = (projectRoot) => {
  const listed = run("git ls-files -z --cached --others --exclude-standard", { cwd: projectRoot });
  if (listed.status !== 0) return null;
  return listed.stdout.split("\0").filter(Boolean);
};

export const markerCandidates = (paths) => {
  const candidates = new Set();
  for (const path of paths) {
    const segments = path.split("/");
    candidates.add(segments[0]);
    if (segments.length > 1) candidates.add(`${segments[0]}/${segments[1]}`);
  }
  return candidates;
};

const markerMatches = (pattern, candidates) => {
  if (!pattern.includes("*")) return candidates.has(pattern);
  const source = `^${pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`;
  const re = new RegExp(source);
  return [...candidates].some((candidate) => re.test(candidate));
};

export const alsoSeenUnder = (paths) => [
  ...new Set(paths
    .filter((path) => path.split("/").length === 2 && path.endsWith("/package.json"))
    .map((path) => path.split("/")[0])),
].sort();

export const detectStacks = (projectRoot, markers = loadStackMarkers(), paths = trackedPaths(projectRoot)) => {
  const pkg = readJsonOr(join(projectRoot, "package.json"), {});
  const deps = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ]);
  const candidates = paths === null ? null : markerCandidates(paths);
  const fileSeen = (file) => (candidates
    ? markerMatches(file, candidates)
    : !file.includes("*") && existsSync(join(projectRoot, file)));
  const seen = Object.entries(markers)
    .filter(([, marker]) =>
      (marker.deps ?? []).some((dep) => deps.has(dep))
      || (marker.files ?? []).some(fileSeen))
    .map(([name]) => name);
  const reactNative = deps.has("react-native") || deps.has("expo");
  return seen.filter((name) => !(reactNative && name === "swift")).sort();
};

export const mergeRoles = (plugins, pluginRoles = loadPluginRoles()) => {
  const roles = {};
  const add = (entry) => {
    for (const [roleName, binding] of Object.entries(entry ?? {})) {
      const target = (roles[roleName] ??= {});
      for (const field of ["always", "offer"]) {
        if (!binding[field]?.length) continue;
        target[field] = [...new Set([...(target[field] ?? []), ...binding[field]])];
      }
      if (binding.notes?.length) {
        const text = [binding.notes].flat().join(" ");
        target.notes = target.notes ? `${target.notes}\n\n${text}` : text;
      }
    }
  };
  add(pluginRoles._baseline);
  for (const plugin of plugins) add(pluginRoles[plugin]);
  return roles;
};

const INSTALL_COMMAND = {
  yarn: "yarn install --frozen-lockfile",
  pnpm: "pnpm install --frozen-lockfile",
  bun: "bun install --frozen-lockfile",
  npm: "npm ci",
};

const LOCKFILES = [
  ["pnpm-lock.yaml", "pnpm"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

export const packageManagerFor = (projectRoot) => {
  const declared = readJsonOr(join(projectRoot, "package.json"), {}).packageManager;
  const named = typeof declared === "string" ? declared.split("@")[0] : null;
  if (named && INSTALL_COMMAND[named]) return { name: named, from: "the packageManager field" };
  const lockfile = LOCKFILES.find(([file]) => existsSync(join(projectRoot, file)));
  if (lockfile) return { name: lockfile[1], from: lockfile[0] };
  return { name: "npm", from: "nothing — no packageManager field and no lockfile" };
};

export const worktreeSetupFor = (projectRoot) => {
  const pkg = readJsonOr(join(projectRoot, "package.json"), null);
  if (!pkg) return null;
  const deps = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ]);
  if (!deps.has("next")) {
    return { setup: { link: ["node_modules"] }, pnpmRelinks: existsSync(join(projectRoot, "pnpm-lock.yaml")) };
  }
  const pm = packageManagerFor(projectRoot);
  return { setup: { link: [], run: [INSTALL_COMMAND[pm.name]] }, pm };
};

export const detect = (projectRoot = root) => {
  const pluginRoles = loadPluginRoles();
  const markers = loadStackMarkers();
  const loadable = new Set(enabledPluginKeys(projectRoot).map((key) => key.split("@")[0]));
  const plugins = enabledPlugins(projectRoot).filter((plugin) => loadable.has(plugin));
  const paths = trackedPaths(projectRoot);
  const stacks = detectStacks(projectRoot, markers, paths);
  const known = plugins.filter((plugin) => pluginRoles[plugin]);
  const report = {
    plugins,
    stacks,
    roles: mergeRoles(known, pluginRoles),
    unmapped: plugins.filter((plugin) => !pluginRoles[plugin]),
    missingPlugins: stacks
      .map((stack) => markers[stack]?.plugin)
      .filter((plugin) => plugin && !plugins.includes(plugin))
      .filter((plugin, index, all) => all.indexOf(plugin) === index)
      .sort(),
    uncovered: stacks.filter((stack) => {
      const plugin = markers[stack]?.plugin;
      return !plugin || !pluginRoles[plugin];
    }),
    needsNodeModules: existsSync(join(projectRoot, "package.json")),
    worktreeSetup: worktreeSetupFor(projectRoot),
    alsoSeenUnder: alsoSeenUnder(paths ?? []),
  };
  report.deadNames = deadNames(skillNamesIn(report.roles), projectRoot);
  return report;
};

const readInstalledPlugins = (home = homedir()) =>
  readJsonOr(join(home, ".claude", "plugins", "installed_plugins.json"), {}).plugins ?? {};

const samePath = (a, b) => {
  if (!a || !b) return false;
  const real = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  return real(a) === real(b);
};

export { enabledPluginKeys, skillStores };

export const pluginSkillDirs = (projectRoot, home = homedir()) => {
  const installs = readInstalledPlugins(home);
  const state = {};
  const enabled = new Set(enabledPluginKeys(projectRoot, home).map((key) => key.split("@")[0]));
  const byPlugin = {};
  for (const [key, entries] of Object.entries(installs)) {
    (byPlugin[key.split("@")[0]] ??= []).push(...entries);
  }
  for (const plugin of enabled) {
    const entries = byPlugin[plugin] ?? [];
    if (!entries.length) {
      state[plugin] = { reason: `plugin "${plugin}" is enabled here but not installed on this host` };
      continue;
    }
    const found = entries
      .filter((entry) => entry.scope === "user" || samePath(entry.projectPath, projectRoot))
      .map((entry) => entry.installPath)
      .find((dir) => dir && existsSync(dir));
    state[plugin] = found
      ? { root: found }
      : { reason: `plugin "${plugin}" is installed only for another project, so its skills do not load here` };
  }
  return state;
};

const HUMAN_ONLY =
  "exists, but is user-invocable only (disable-model-invocation) — no agent can reach it";

export const modelInvocable = (path) => {
  let text;
  try { text = readFileSync(path, "utf8"); } catch { return false; }
  const lines = text.split("\n");
  const front = lines[0]?.trim() === "---"
    ? lines.slice(1, lines.indexOf("---", 1) === -1 ? 15 : lines.indexOf("---", 1))
    : lines.slice(0, 15);
  return !front.some((line) => /^\s*disable-model-invocation:\s*true\s*$/.test(line));
};

export const resolveSkill = (name, { pluginDirs, stores }) => {
  if (name.includes(":")) {
    const [plugin, skill] = name.split(":");
    const state = pluginDirs[plugin];
    if (!state) return { ok: false, reason: `plugin "${plugin}" is not enabled for this repo` };
    if (!state.root) return { ok: false, reason: state.reason };
    const found = pluginSkillCandidates(state.root, plugin, skill).find((path) => existsSync(path));
    if (!found) {
      return { ok: false, reason: `plugin "${plugin}" is enabled and installed here, but has no skill or command "${skill}"` };
    }
    return modelInvocable(found) ? { ok: true } : { ok: false, reason: HUMAN_ONLY };
  }
  const loose = stores.map((dir) => join(dir, name, "SKILL.md")).find((path) => existsSync(path));
  const found = loose ? [loose] : Object.entries(pluginDirs)
    .flatMap(([plugin, { root }]) => (root ? pluginSkillCandidates(root, plugin, name) : []))
    .filter((path) => existsSync(path));
  if (!found.length) {
    return { ok: false, reason: "no skill of that name in .claude/skills, ~/.agents/skills or ~/.claude/skills, nor in an enabled plugin" };
  }
  return found.some(modelInvocable) ? { ok: true } : { ok: false, reason: HUMAN_ONLY };
};

export const skillNamesIn = (roles = {}) =>
  Object.entries(roles ?? {}).flatMap(([roleName, binding]) =>
    ["always", "offer"].flatMap((field) =>
      (binding?.[field] ?? []).map((name) => ({ name, where: `roles.${roleName}.${field}` }))));

export const deadNames = (named, projectRoot = root, home = homedir()) => {
  const context = {
    pluginDirs: { ...pluginSkillDirs(projectRoot, home), ...syncedPluginRoots(home) },
    stores: skillStores(projectRoot, home),
  };
  const dead = new Map();
  for (const { name, where } of named) {
    const seen = dead.get(name);
    if (seen) { seen.where.push(where); continue; }
    const result = resolveSkill(name, context);
    if (!result.ok) dead.set(name, { name, reason: result.reason, where: [where] });
  }
  return [...dead.values()].sort((a, b) => a.name.localeCompare(b.name));
};

export const missingSkillWarnings = ({ config, projectRoot = root, home = process.env.AFK_CONTEXT_HOME ?? homedir() }) => {
  const named = Object.values(ROLES).flatMap((role) =>
    [...new Set([...(config?.roles?.[role.name]?.always ?? []), ...(role.requiredSkills ?? [])])]
      .map((name) => ({ name, where: role.name })));
  const missing = deadNames(named, projectRoot, home);
  return missing.length
    ? [`no loose skill store or enabled plugin here gives an agent these skills: ${missing.map(({ name, where }) => `${name} (${where.join(", ")})`).join(", ")}.`]
    : [];
};

const MANIFEST_PATH = join(runnerRoot, "plugin-skills.json");

export const loadSkillManifest = () => readJsonOr(MANIFEST_PATH, { plugins: {} });

export const pluginsNamedByCatalogue = (pluginRoles = loadPluginRoles()) => [
  ...new Set(
    Object.values(pluginRoles).flatMap((entry) =>
      Object.values(entry ?? {}).flatMap((binding) =>
        ["always", "offer"].flatMap((field) => binding?.[field] ?? [])))
      .filter((name) => name.includes(":"))
      .map((name) => name.split(":")[0]),
  ),
].sort();

export const invocableNamesIn = (pluginRoot, plugin) => {
  const listed = (dir, strip) => {
    const path = join(pluginRoot, dir);
    if (!existsSync(path)) return [];
    return readdirSync(path)
      .filter((entry) => !strip || entry.endsWith(strip))
      .map((entry) => (strip ? entry.slice(0, -strip.length) : entry));
  };
  const candidates = [...listed("skills", null), ...listed("commands", ".md"), plugin];
  const names = [...new Set(candidates)].filter((name) =>
    pluginSkillCandidates(pluginRoot, plugin, name).some(
      (path) => existsSync(path) && modelInvocable(path)));
  return names.sort();
};

const pluginSourceDir = (plugin, { marketplace, installs }) => {
  for (const [key, entries] of Object.entries(installs)) {
    if (key.split("@")[0] !== plugin) continue;
    const found = entries.map((entry) => entry.installPath).find((dir) => dir && existsSync(dir));
    if (found) return { dir: found, source: `install cache (${found.split("/").pop()})` };
  }
  const local = join(marketplace, "plugins", plugin);
  return existsSync(local) ? { dir: local, source: "marketplace checkout" } : null;
};

export const buildSkillManifest = ({
  marketplace = join(runnerRoot, "..", "coduo-agents-marketplace"),
  installs = readInstalledPlugins(),
  previous = loadSkillManifest(),
  pluginRoles = loadPluginRoles(),
} = {}) => {
  const plugins = {};
  const unverified = [];
  for (const plugin of pluginsNamedByCatalogue(pluginRoles)) {
    const source = pluginSourceDir(plugin, { marketplace, installs });
    if (source) {
      plugins[plugin] = { source: source.source, skills: invocableNamesIn(source.dir, plugin) };
      continue;
    }
    const carried = previous.plugins?.[plugin];
    if (carried) { plugins[plugin] = carried; unverified.push(plugin); continue; }
    plugins[plugin] = { source: "NOT FOUND on this machine", skills: [] };
    unverified.push(plugin);
  }
  return { manifest: { _generated: "by `afk stack manifest --write` — do not hand-edit", plugins }, unverified };
};

export const catalogueGaps = (pluginRoles = loadPluginRoles(), manifest = loadSkillManifest()) => {
  const gaps = [];
  const named = Object.entries(pluginRoles).flatMap(([plugin, entry]) =>
    Object.entries(entry ?? {}).flatMap(([role, binding]) =>
      ["always", "offer"].flatMap((field) =>
        (binding?.[field] ?? []).map((name) => ({
          name,
          where: `plugin-roles.yaml: ${plugin}.${role}.${field}`,
        })))));
  for (const { name, where } of named) {
    if (!name.includes(":")) continue;
    const [plugin, skill] = name.split(":");
    const entry = manifest.plugins?.[plugin];
    if (!entry) { gaps.push({ name, where, reason: `no manifest entry for plugin "${plugin}" — regenerate with \`afk stack manifest --write\`` }); continue; }
    if (!entry.skills.includes(skill)) gaps.push({ name, where, reason: `"${plugin}" ships no invocable "${skill}" (source: ${entry.source})` });
  }
  return gaps;
};

export const unloadablePlugins = (projectRoot = root) =>
  Object.entries(pluginSkillDirs(projectRoot))
    .filter(([, state]) => !state.root)
    .map(([name, state]) => ({ name, reason: state.reason }))
    .sort((a, b) => a.name.localeCompare(b.name));

export const lint = (projectRoot = root) => {
  const config = loadConfig(projectRoot);
  const named = skillNamesIn(config?.roles);
  return {
    named: named.length,
    dead: deadNames(named, projectRoot),
    unloadable: unloadablePlugins(projectRoot),
  };
};

const renderUnloadable = (unloadable) => unloadable.length
  ? [
    `\n${unloadable.length} plugin(s) enabled for this repo load no skills here:\n`,
    ...unloadable.map(({ name, reason }) => `  ${name}\n    ${reason}`),
    "\n  An enabled plugin that cannot load is the same silent failure as a dead",
    "  skill name, one level up: every skill it would have shipped is absent and",
    "  no role binding has to mention it for that to bite. Install it, or drop it",
    "  from .claude/settings.json so the file says what is true.",
    "    A plugin enabled for its MCP SERVER rather than its skills is the one",
    "    honest exception — it ships no skills by design and this line is noise",
    "    for it. `atlas-mcp` is the case in this estate. Whether MCP-only",
    "    enablements belong in this report is the open `MCP scope` question in",
    "    docs/product/setup-skill-routing/discussion.md §32; until that is",
    "    settled, read this list as skills-only.",
  ].join("\n")
  : null;

export const renderLint = (report) => {
  const plugins = renderUnloadable(report.unloadable ?? []);
  if (!report.named) {
    return ["No `roles:` block in .afk-setup/config.yaml — no skill names to check.\n"
      + "  Run `afk stack detect` for a proposal.", plugins].filter((line) => line !== null).join("\n");
  }
  if (!report.dead.length) {
    return [`All ${report.named} skill names in .afk-setup/config.yaml resolve on this host.`, plugins]
      .filter((line) => line !== null).join("\n");
  }
  return [
    `${report.dead.length} of ${report.named} skill names are named, not installed on this host:\n`,
    ...report.dead.map(({ name, reason, where }) =>
      `  ${name}\n    ${reason}\n    named at: ${where.join(", ")}`),
    "\n  Each of these reaches an agent as a name that fails silently as \"no such",
    "  skill\". Remove it from the config, or make it resolve — the reason above",
    "  says which of the two fixes this one needs.",
    plugins,
  ].filter((line) => line !== null).join("\n");
};

export const SUGGEST_ROLES = Object.keys(ROLES).filter((name) => name !== "supervisor");

const ROLE_JOB = {
  implementer: "Writes and changes the application code, tests and configuration for one ticket.",
  integrator: "Merges one finished lane branch into the shared branch and resolves conflicts.",
  verifier: "Reviews finished work against the ticket's written acceptance criteria and decides whether it genuinely passed.",
  fixer: "Repairs a lane whose checks failed.",
  reflector: "Writes one retrospective document about how the run went.",
  "plan-reviewer": "Reads the tickets before any code exists and judges whether they are coherent and correctly ordered.",
};

for (const name of SUGGEST_ROLES) {
  if (!ROLE_JOB[name]) throw new Error(`No ROLE_JOB description for role "${name}" — Jev would be asked about an empty job.`);
}

const IGNORE_FILE = join(".afk-setup", "suggest-ignore.txt");

export const loadSuggestIgnore = (projectRoot = root) => {
  let text;
  try { text = readFileSync(join(projectRoot, IGNORE_FILE), "utf8"); } catch { return new Set(); }
  const lines = text.split("\n").map((line, at) => ({ at: at + 1, raw: line }))
    .filter(({ raw }) => raw.trim() && !raw.trim().startsWith("#"));
  const bare = lines.filter(({ raw }) => !raw.includes("#"));
  if (bare.length) {
    throw new Error(
      `${IGNORE_FILE} has ${bare.length} entr${bare.length === 1 ? "y" : "ies"} with no reason:\n`
      + bare.map(({ at, raw }) => `  line ${at}: ${raw.trim()}`).join("\n")
      + "\n  Write the reason after a # on the same line. A bare name gets re-litigated\n"
      + "  by whoever reads this next; a reason does not.",
    );
  }
  const named = lines.map(({ raw }) => raw.replace(/#.*/, "").trim()).filter(Boolean);
  return new Set(named.flatMap((name) => [name, name.split(":").pop()]));
};

export const installedSkillNames = (projectRoot = root) => {
  const names = new Set();
  const note = (name) => names.add(name);
  for (const [plugin, state] of Object.entries(pluginSkillDirs(projectRoot))) {
    if (!state.root) continue;
    for (const dir of ["skills", "commands"]) {
      let entries = [];
      try { entries = readdirSync(join(state.root, dir), { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        const skill = entry.isDirectory() ? entry.name : entry.name.replace(/\.md$/, "");
        if (entry.isFile() && !entry.name.endsWith(".md")) continue;
        note(`${plugin}:${skill}`);
      }
    }
  }
  for (const store of skillStores(projectRoot)) {
    let entries = [];
    try { entries = readdirSync(store, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (existsSync(join(store, entry.name, "SKILL.md"))) names.add(entry.name);
    }
  }
  return names;
};

export const suggestCandidates = (
  projectRoot = root,
  config = loadConfig(projectRoot),
  { installed = installedSkillNames(projectRoot), describe = skillDescription, resolve = resolveSkill } = {},
) => {
  const bound = new Set(skillNamesIn(config?.roles)
    .flatMap(({ name }) => [name, name.split(":").pop()]));
  const ignored = loadSuggestIgnore(projectRoot);
  const denied = new Set(SUGGEST_ROLES.flatMap((name) => {
    const permissions = ROLES[name]?.permissions;
    if (!permissions) throw new Error(`No role "${name}" in roles.mjs — the deny gate would pass everything.`);
    return permissions.denySkills ?? [];
  }));
  const context = { pluginDirs: pluginSkillDirs(projectRoot), stores: skillStores(projectRoot) };
  const dropped = { bound: [], ignored: [], denied: [], unreachable: [], duplicate: [] };
  const candidates = [];
  for (const name of [...installed].sort()) {
    if (bound.has(name) || bound.has(name.split(":").pop())) { dropped.bound.push(name); continue; }
    if (ignored.has(name) || ignored.has(name.split(":").pop())) { dropped.ignored.push(name); continue; }
    if (denied.has(name.split(":").pop())) { dropped.denied.push(name); continue; }
    const resolved = resolve(name, context);
    if (!resolved.ok) { dropped.unreachable.push({ name, reason: resolved.reason }); continue; }
    const description = describe(name, context);
    if (!description) { dropped.unreachable.push({ name, reason: "no description in its frontmatter" }); continue; }
    candidates.push({ name, description });
  }
  const collapsed = collapseDuplicates(candidates);
  return { candidates: collapsed.candidates, dropped: { ...dropped, duplicate: collapsed.duplicate } };
};

export const collapseDuplicates = (candidates) => {
  const kept = new Map();
  const duplicate = [];
  for (const candidate of candidates) {
    const key = candidate.name.split(":").pop();
    const rival = kept.get(key);
    if (!rival) { kept.set(key, candidate); continue; }
    const [winner, loser] = rival.name.includes(":") ? [rival, candidate] : [candidate, rival];
    kept.set(key, winner);
    duplicate.push({ name: loser.name, keptAs: winner.name });
  }
  return { candidates: [...kept.values()], duplicate };
};

export const skillDescription = (name, context) => {
  const paths = name.includes(":")
    ? (() => {
        const [plugin, skill] = name.split(":");
        const state = context.pluginDirs[plugin];
        return state?.root ? pluginSkillCandidates(state.root, plugin, skill) : [];
      })()
    : context.stores.map((dir) => join(dir, name, "SKILL.md"));
  for (const path of paths) {
    if (!existsSync(path)) continue;
    const match = /^description:\s*(.+?)\s*$/m.exec(readFileSync(path, "utf8").slice(0, 4000));
    if (match) return match[1].replace(/^["']|["']$/g, "");
  }
  return null;
};

export const suggestState = (projectRoot = root, config = loadConfig(projectRoot)) => {
  const alreadyBound = [...new Set(skillNamesIn(config?.roles).map(({ name }) => name))].sort();
  const report = detect(projectRoot);
  const seen = new Set([...report.stacks, ...report.plugins]);
  const absent = Object.keys(loadStackMarkers()).filter((name) => !seen.has(name));
  const checks = [config?.defaultChecks, config?.baselineChecks].flat().filter(Boolean);
  const hosts = [...new Set(Object.values(config?.roles ?? {}).flatMap((role) => role?.network ?? []))].sort();
  return {
    repo: `This repository is built with: ${report.stacks.join(", ") || "no stack this runner recognises"}.`,
    absent_from_this_repository: absent.length
      ? `None of these appear anywhere in this repository: ${absent.join(", ")}.`
      : "Every stack this runner recognises appears in this repository.",
    checks_a_lane_runs: checks.length ? checks.join(" ; ") : "no checks are configured",
    skills_the_agent_already_has: alreadyBound.join(", ") || "none",
    what_an_afk_lane_is:
      "An unattended agent handed one ticket. It edits files in a git worktree, runs the checks above, and writes a report. No human is present at any point.",
    lane_limits:
      "No human to answer a question or look at a screen. No physical device. No interactive terminal. No web browser driven by a person. It cannot install packages."
      + (hosts.length
        ? ` The ONLY hosts it can reach over the network are: ${hosts.join(", ")}. Every other host, including any documentation site, package registry or search engine, is refused.`
        : " It has no network access at all: every host is refused."),
    roles: Object.fromEntries(SUGGEST_ROLES.map((name) => [name, ROLE_JOB[name]])),
  };
};

const questionId = (name) => name.replace(/[^a-z0-9]/gi, "_").toLowerCase();

const roleKey = (role) => `role__${questionId(role)}`;

export const suggestQuestions = (candidate, index = 0) => {
  const base = { skill_name: candidate.name, what_the_skill_does: candidate.description.slice(0, 600) };
  const id = `q${index}_${questionId(candidate.name)}`;
  const questions = {
    [`${id}__offstack`]: { type: "noul", instructions: { ...base, question:
      "Is this skill SPECIFIC to one of the technologies listed in `absent_from_this_repository` — so specific that its guidance would have nothing to say about the technologies in `repo`? Answer true only for that case. Answer false for a skill about a process, a way of working, reviewing, testing, diagnosing or writing, whichever technology its examples happen to name." } },
    [`${id}__needs_human`]: { type: "noul", instructions: { ...base, question:
      "Does following this skill REQUIRE at least one of the things listed in `lane_limits` — a human answering a question, a human looking at a screen, a physical device, an interactive terminal, a web browser, or a network host outside the allowlist? Answer false when the skill can be carried out by reading files, editing files, and running the commands in `checks_a_lane_runs`, even if it mentions screens or users in passing." } },
    [`${id}__marginal`]: { type: "noul", instructions: { ...base, question:
      "An agent already has every skill listed in `skills_the_agent_already_has`. Would adding this skill change what that agent does, rather than repeating guidance it already has?" } },
  };
  for (const role of SUGGEST_ROLES) {
    questions[`${id}__${roleKey(role)}`] = { type: "noul", instructions: { ...base,
      role_name: role, role_job: ROLE_JOB[role], question:
      "Would this skill improve the work described in `role_job`, as that work happens in this repository? Answer only about that one role's job; ignore whether the skill would help some other role." } };
  }
  return questions;
};

export const SUGGEST_THRESHOLDS = { offstack: 0.5, needs_human: 0.5, marginal: 0.5, role: 0.6 };

export const combineSuggestions = (scored, thresholds = SUGGEST_THRESHOLDS) => {
  const roles = Object.fromEntries(SUGGEST_ROLES.map((role) => [role, []]));
  const rejected = [];
  for (const { name, answers } of scored) {
    const gates = {
      offstack: (answers.offstack ?? 1) < thresholds.offstack,
      needs_human: (answers.needs_human ?? 1) < thresholds.needs_human,
      marginal: (answers.marginal ?? 0) >= thresholds.marginal,
    };
    const failed = Object.entries(gates).filter(([, ok]) => !ok).map(([gate]) => gate);
    const best = Math.max(...SUGGEST_ROLES.map((role) => answers[roleKey(role)] ?? 0));
    if (failed.length) { if (best >= thresholds.role) rejected.push({ name, failed, best }); continue; }
    for (const role of SUGGEST_ROLES) {
      const score = answers[roleKey(role)] ?? 0;
      if (score >= thresholds.role) roles[role].push({ name, score });
    }
  }
  for (const role of SUGGEST_ROLES) roles[role].sort((a, b) => b.score - a.score);
  return { roles, rejected: rejected.sort((a, b) => b.best - a.best) };
};

const RETRYABLE = (status) => status === 429 || status >= 500;
const ATTEMPTS = 3;

export const askJev = async (state, questions, { key = process.env.TYPESAFE_API_KEY, model = "jev-1.13.0", fetchImpl = fetch, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) => {
  if (!key) {
    throw new Error(
      "TYPESAFE_API_KEY is not set. `afk stack suggest` needs Jev and has no offline mode:\n"
      + "  falling back to `afk stack detect` would silently swap a wide proposal for a\n"
      + "  narrow one, which is the failure this command exists to end.",
    );
  }
  const body = JSON.stringify({ state, model, questions });
  let last;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    let response;
    try {
      response = await fetchImpl("https://api.typesafe.ai/v1/systemone", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body,
      });
    } catch (error) {
      last = new Error(`Jev could not be reached: ${error.message}`);
      if (attempt === ATTEMPTS) break;
      await sleep(1000 * attempt);
      continue;
    }
    if (response.ok) return response.json();
    last = new Error(`Jev answered ${response.status} ${response.statusText}: ${(await response.text()).slice(0, 400)}`);
    if (!RETRYABLE(response.status) || attempt === ATTEMPTS) break;
    const after = Number(response.headers?.get?.("retry-after"));
    await sleep(Number.isFinite(after) && after > 0 ? after * 1000 : 1000 * attempt);
  }
  throw last;
};

const CHUNK = 12;

export const scoreCandidates = async (state, candidates, options = {}) => {
  const scored = [];
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const chunk = candidates.slice(i, i + CHUNK);
    const questions = Object.assign({}, ...chunk.map((candidate, at) => suggestQuestions(candidate, at)));
    const body = await askJev(state, questions, options);
    const answers = body.answers ?? body;
    for (const [at, candidate] of chunk.entries()) {
      const prefix = `q${at}_${questionId(candidate.name)}__`;
      scored.push({
        name: candidate.name,
        answers: Object.fromEntries(Object.keys(questions)
          .filter((key) => key.startsWith(prefix))
          .map((key) => [key.slice(prefix.length), answers[key]?.noul])),
      });
    }
    options.onChunk?.(Math.min(i + CHUNK, candidates.length), candidates.length);
  }
  return scored;
};

export const afkSetupIsDirty = (projectRoot) => {
  const status = run("git status --porcelain -- .afk-setup", { cwd: projectRoot });
  return String(status?.stdout ?? "").trim();
};

export const suggest = async (projectRoot = root, options = {}) => {
  const config = loadConfig(projectRoot);
  const { candidates, dropped } = suggestCandidates(projectRoot, config);
  const state = suggestState(projectRoot, config);
  if (options.dryRun) return { dryRun: true, candidates, dropped, state };
  const scored = await scoreCandidates(state, candidates, options);
  return { ...combineSuggestions(scored), candidates, dropped, state, scored };
};

const OFFER_INLINE = (role) => new RegExp(`(^ {2}${role}:\\n(?: {4}[^\\n]*\\n| *#[^\\n]*\\n)*? {4}offer: \\[)([^\\]]*)(\\])`, "m");
const OFFER_BLOCK = (role) => new RegExp(`(^ {2}${role}:\\n(?: {4}[^\\n]*\\n| *#[^\\n]*\\n)*? {4}offer:\\n(?: {4}- [^\\n]*\\n)*)`, "m");

export const mergeOffers = (text, additions) => {
  let merged = text;
  const applied = [];
  const refused = [];
  for (const [role, names] of Object.entries(additions)) {
    if (!names.length) continue;
    if (!new RegExp(`^ {2}${role}:$`, "m").test(merged)) {
      refused.push({ role, reason: "no such role in this config — `afk stack detect` creates roles, this does not" });
      continue;
    }
    const inline = OFFER_INLINE(role).exec(merged);
    if (inline) {
      const present = new Set(inline[2].split(",").map((n) => n.trim().replace(/^["']|["']$/g, "")).filter(Boolean));
      const fresh = names.filter((n) => !present.has(n));
      if (!fresh.length) { applied.push({ role, added: [] }); continue; }
      merged = merged.replace(OFFER_INLINE(role),
        (_, head, body, tail) => `${head}${body}${body.trim() ? ", " : ""}${fresh.map(quoteIfNeeded).join(", ")}${tail}`);
      applied.push({ role, added: fresh });
      continue;
    }
    const block = OFFER_BLOCK(role).exec(merged);
    if (block) {
      const present = new Set([...block[1].matchAll(/^ {4}- (.+)$/gm)].map((m) => m[1].trim().replace(/^["']|["']$/g, "")));
      const fresh = names.filter((n) => !present.has(n));
      if (!fresh.length) { applied.push({ role, added: [] }); continue; }
      merged = merged.replace(OFFER_BLOCK(role), (whole) => whole + fresh.map((n) => `    - ${quoteIfNeeded(n)}\n`).join(""));
      applied.push({ role, added: fresh });
      continue;
    }
    refused.push({ role, reason: "the role exists but declares no `offer:` key — add an empty one by hand, so the shape is yours" });
  }
  return { text: merged, applied, refused };
};

const quoteIfNeeded = (name) => (name.includes(":") ? `"${name}"` : name);

const CONFIG_PATH = join(".afk-setup", "config.yaml");

export const writeSuggest = (projectRoot, report) => {
  const dirty = afkSetupIsDirty(projectRoot);
  if (dirty) {
    throw new Error(
      `${CONFIG_PATH.split("/")[0]}/ already has uncommitted changes:\n${dirty.split("\n").map((l) => `  ${l}`).join("\n")}\n`
      + "  Refusing to write into it. Commit or stash those first — an edit that\n"
      + "  lands on top of somebody else's is how the last one was lost.",
    );
  }
  const additions = Object.fromEntries(Object.entries(report.roles)
    .map(([role, list]) => [role, list.map(({ name }) => name)]));
  const path = join(projectRoot, CONFIG_PATH);
  const before = readFileSync(path, "utf8");
  const { text, applied, refused } = mergeOffers(before, additions);
  if (text !== before) atomicWrite(path, text);
  return { applied, refused, changed: text !== before };
};

export const renderWrite = ({ applied, refused, changed }) => [
  changed
    ? `Merged into ${CONFIG_PATH}:\n`
      + applied.filter(({ added }) => added.length)
        .map(({ role, added }) => `  ${role}.offer += ${added.join(", ")}`).join("\n")
    : `Nothing to merge — every proposed name is already in ${CONFIG_PATH}.`,
  applied.some(({ added }) => !added.length)
    ? `\n  Already present, left alone: ${applied.filter(({ added }) => !added.length).map(({ role }) => role).join(", ")}`
    : null,
  refused.length
    ? "\nRefused:\n" + refused.map(({ role, reason }) => `  ${role} — ${reason}`).join("\n")
    : null,
  changed
    ? "\nOnly `offer` was touched; nothing was removed and no comment moved. Check it,"
      + "\nthen commit it NOW rather than later — an uncommitted config never reaches a"
      + "\nlane worktree, and in a shared checkout it is lost or attributed to someone"
      + "\nelse:\n\n"
      + `  git add ${CONFIG_PATH} && git commit -m "afk: widen role offers from afk stack suggest"\n`
      + "\nNames you did NOT want go in .afk-setup/suggest-ignore.txt with a # reason,"
      + "\nor the next run proposes them again."
    : null,
].filter((line) => line !== null).join("\n");

export const renderSuggest = (report) => {
  const counted = [
    `${report.candidates.length} candidates ${report.dryRun ? "would be scored" : "scored"}`,
    `${report.dropped.bound.length} already bound`,
    `${report.dropped.unreachable.length} unreachable`,
    `${report.dropped.denied.length} denied to a role`,
    `${report.dropped.ignored.length} on the ignore list`,
    `${report.dropped.duplicate.length} the same skill under a second name`,
  ].join(", ");
  if (report.dryRun) {
    return [
      `Dry run — Jev was not called. ${counted}.`,
      "",
      "Unreachable, and therefore never offered to the model:",
      ...report.dropped.unreachable.map(({ name, reason }) => `  ${name}\n    ${reason}`),
    ].join("\n");
  }
  const roles = Object.fromEntries(Object.entries(report.roles)
    .filter(([, list]) => list.length)
    .map(([role, list]) => [role, { offer: list.map(({ name }) => name) }]));
  return [
    counted + ".",
    report.rejected.length
      ? "\nScored well for a role but stopped by a gate — read before overriding:\n"
        + report.rejected.map(({ name, failed, best }) =>
          `  ${best.toFixed(2)}  ${name} — ${failed.join(", ")}`).join("\n")
      : null,
    "\nMERGE these `offer` lists into .afk-setup/config.yaml — do not replace the\n"
      + "block. `offer` only: nothing here is proposed for `always` or `notes`.\n"
      + `Then run \`afk stack lint\`. Names you reject belong in ${IGNORE_FILE},\n`
      + "one per line, or this command proposes them again next time.\n",
    Object.keys(roles).length ? toYamlSubset({ roles }).trimEnd() : "  (nothing cleared every gate)",
  ].filter((line) => line !== null).join("\n");
};

const CONFIG_RULES = [
  "# Two rules for the keys you write by hand, which nothing else will tell you:",
  "#",
  "# defaultChecks is the PER-LANE list. Lanes run in parallel, so name the host",
  "#   singleton each command touches — a database, a fixed port, a simulator, a",
  "#   derived-data path — and either key it off $PWD or hoist it into",
  "#   baselineChecks. Two lanes reaching one shared thing is the failure that",
  "#   looks like a flaky test.",
  "#",
  "# baselineChecks is read ALONE by the branch-cut baseline and by the fix gate,",
  "#   and unioned with defaultChecks at integration (unless integrationChecks",
  "#   is set, which replaces it there). So write it as the FULL",
  "#   list including the lane commands, not as the extras — it is not a",
  "#   supplement, and a partial list silently narrows two of the three gates.",
].join("\n");

export const renderDetect = (report) => [
  `Enabled plugins (${report.plugins.length}): ${report.plugins.join(", ") || "none"}`,
  `Stacks seen in the repo (${report.stacks.length}): ${report.stacks.join(", ") || "none"}`,
  report.unmapped.length
    ? `\nNo role bindings shipped for: ${report.unmapped.join(", ")}\n`
      + "  These contribute nothing until plugin-roles.yaml gains an entry."
    : null,
  report.missingPlugins.length
    ? `\nIn the repo but not enabled as a plugin: ${report.missingPlugins.join(", ")}\n`
      + "  Run setup-coduo-agents to enable them, then run this again."
    : null,
  report.uncovered.length
    ? `\nSeen in the repo but contributing nothing: ${report.uncovered.join(", ")}\n`
      + "  No plugin covers these, so the block below says nothing about them.\n"
      + "  Add a `notes:` line by hand if a builder needs to know."
    : null,
  report.worktreeSetup?.setup.link.length
    ? "\nThis is a node project. The verifier runs the stack's gates (tests,\n"
      + "  typecheck, build, lint) in a disposable checkout with the npm registry\n"
      + "  network-denied, so without `node_modules` linked in it can install\n"
      + "  nothing and every gate reports 'did not run'. `link:` symlinks the\n"
      + "  deps from the main checkout — no install, no extra storage, offline.\n"
      + "  The proposal below includes it; keep it or the closeout runs blind."
      + (report.worktreeSetup.pnpmRelinks
        ? "\n  pnpm NOTE: its pre-run check reinstalls over a symlinked node_modules.\n"
          + "  That is why coduo-billing-infra's gates call node_modules/.bin/tsc\n"
          + "  directly rather than going through a pnpm script."
        : "")
    : null,
  report.worktreeSetup?.pm
    ? `\nThis project depends on \`next\`, so the proposal does NOT link node_modules.\n`
      + "  Turbopack is the `next build` default from Next 16 and refuses a symlinked\n"
      + "  node_modules outright — harbour measured a fresh install at 4.1s per lane\n"
      + "  and switched. The install runs in the runner process, outside the agent's\n"
      + `  network sandbox. Package manager: ${report.worktreeSetup.pm.name}, from ${report.worktreeSetup.pm.from}.`
    : null,
  report.alsoSeenUnder.length
    ? `\nAlso carrying their own package.json: ${report.alsoSeenUnder.map((dir) => `${dir}/`).join(", ")}\n`
      + "  Not counted as a stack and not linked: the proposal below describes the\n"
      + "  ROOT of this repo. If a lane needs to build in one of these, say so in\n"
      + "  `notes:` or give it its own worktreeSetup entry by hand."
    : null,
  report.deadNames?.length
    ? `\nProposed but not installed on this host: ${report.deadNames.map((d) => d.name).join(", ")}\n`
      + "  Each fails silently in a lane as \"no such skill\". Drop them from the\n"
      + "  block below, or install the plugin at a scope this repo can see."
    : null,
  "\nProposed block for .afk-setup/config.yaml:\n",
  CONFIG_RULES,
  toYamlSubset(
    report.worktreeSetup
      ? { worktreeSetup: report.worktreeSetup.setup, roles: report.roles }
      : { roles: report.roles },
  ).trimEnd(),
].filter((line) => line !== null).join("\n");

if (isMainModule(import.meta.url)) {
  const projectRoot = root;
  const json = process.argv.includes("--json");
  const verb = process.argv.slice(2).find((arg) => !arg.startsWith("-")) ?? "detect";
  if (verb === "manifest") {
    const { manifest, unverified } = buildSkillManifest();
    if (process.argv.includes("--write")) {
      atomicWrite(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
      console.log(`Wrote ${MANIFEST_PATH}`);
    } else {
      console.log(JSON.stringify(manifest, null, 2));
    }
    if (unverified.length) {
      console.log(
        `\nCould not re-verify on this machine: ${unverified.join(", ")}.\n`
        + "  Their entries were carried over verbatim with their own provenance.\n"
        + "  That is the external-source case; do not delete them to make this quiet.",
      );
    }
    process.exit(0);
  }
  if (verb === "suggest") {
    try {
      const write = process.argv.includes("--write");
      if (write) {
        const dirty = afkSetupIsDirty(projectRoot);
        if (dirty) throw new Error(`.afk-setup/ already has uncommitted changes:\n${dirty.split("\n").map((l) => `  ${l}`).join("\n")}\n  Refusing to write into it. Commit or stash those first.`);
      }
      const report = await suggest(projectRoot, {
        dryRun: process.argv.includes("--dry-run"),
        onChunk: (done, total) => { if (!json) process.stderr.write(`\r  scored ${done}/${total}`); },
      });
      if (!json) process.stderr.write("\r\u001b[K");
      if (write && !report.dryRun) {
        const result = writeSuggest(projectRoot, report);
        console.log(renderWrite(result));
        process.exit(0);
      }
      console.log(json ? JSON.stringify(report, null, 2) : renderSuggest(report));
      process.exit(0);
    } catch (error) {
      if (!json) process.stderr.write("\r\u001b[K");
      console.error(`afk stack suggest: ${error.message}`);
      process.exit(1);
    }
  }
  if (verb === "lint") {
    const report = lint(projectRoot);
    console.log(json ? JSON.stringify(report, null, 2) : renderLint(report));
    process.exit(report.dead.length || report.unloadable.length ? 1 : 0);
  }
  const report = detect(projectRoot);
  console.log(json ? JSON.stringify(report, null, 2) : renderDetect(report));
}
