import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { criticalModel } from "./builder-routing.mjs";
import { CRITICAL_MODEL_ENV, mainCheckout } from "./lib.mjs";

const readJsonOr = (path, fallback) => {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
};

export const enabledPluginKeys = (projectRoot, home = homedir()) => {
  const at = (dir, file) => readJsonOr(join(dir, ".claude", file), {}).enabledPlugins ?? {};
  const merged = {
    ...at(home, "settings.json"),
    ...at(projectRoot, "settings.json"),
    ...at(projectRoot, "settings.local.json"),
  };
  return Object.entries(merged).filter(([, on]) => on).map(([key]) => key);
};

const syncedRoot = (home) => join(home, ".claude", "plugins", "synced");

const syncedPlugins = (home) => {
  const root = syncedRoot(home);
  let dirs = [];
  try { dirs = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return []; }
  return dirs.flatMap((account) =>
    (readJsonOr(join(root, account.name, "manifest.json"), {}).plugins ?? [])
      .filter((plugin) => typeof plugin?.name === "string" && plugin.name)
      .map(({ name, generation }) => ({
        name,
        dir: [`${name}~g${generation}`, name].map((folder) => join(root, account.name, folder)).find((dir) => existsSync(dir)),
      })));
};

export const syncedPluginKeys = (home = homedir()) =>
  [...new Set(syncedPlugins(home).map(({ name }) => `${name}@synced`))];

export const skillStores = (projectRoot, home = homedir()) => [
  join(projectRoot, ".claude", "skills"),
  join(projectRoot, ".agents", "skills"),
  join(home, ".agents", "skills"),
  join(home, ".claude", "skills"),
];

const looseSkillTexts = (projectRoot, home) => {
  const texts = new Map();
  for (const store of skillStores(projectRoot, home)) {
    let entries = [];
    try { entries = readdirSync(store, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (texts.has(entry.name)) continue;
      try { texts.set(entry.name, readFileSync(join(store, entry.name, "SKILL.md"), "utf8")); } catch {}
    }
  }
  return texts;
};

export const skillReferences = (texts, names = [...texts.keys()]) =>
  Object.fromEntries([...texts.keys()].map((name) => {
    const found = referencedNames(texts.get(name));
    return [name, names.filter((other) => other !== name && found.has(other))];
  }));

const REFERENCE = /`\/?([^`\s]+)(?:\s[^`\n]*)?`|(?<![\w/.-])\/([\w.-]*[\w-])|Skill tool with "([^"\n]+)"/g;
const referencedNames = (text) => new Set(
  [...String(text).matchAll(REFERENCE)].map((match) => match[1] ?? match[2] ?? match[3]),
);

const listOr = (dir) => { try { return readdirSync(dir); } catch { return []; } };

const manifestSkills = (pluginRoot) =>
  [readJsonOr(join(pluginRoot, ".claude-plugin", "plugin.json"), {})?.skills ?? []].flat()
    .filter((path) => typeof path === "string")
    .map((path) => resolve(pluginRoot, path))
    .flatMap((dir) => (existsSync(join(dir, "SKILL.md")) ? [dir] : listOr(dir).map((entry) => join(dir, entry))))
    .map((dir) => ({ name: basename(dir), path: join(dir, "SKILL.md") }));

export const pluginSkillCandidates = (pluginRoot, plugin, skill) => [
  join(pluginRoot, "skills", skill, "SKILL.md"),
  join(pluginRoot, "commands", `${skill}.md`),
  ...(skill === plugin ? [join(pluginRoot, "SKILL.md")] : []),
  ...manifestSkills(pluginRoot).filter(({ name }) => name === skill).map(({ path }) => path),
];

const syncedPluginDirs = (plugin, home) =>
  syncedPlugins(home).filter(({ name, dir }) => name === plugin && dir).map(({ dir }) => dir);

export const syncedPluginRoots = (home = homedir()) => Object.fromEntries(syncedPluginKeys(home).flatMap((key) => {
  const plugin = key.split("@")[0];
  const [found] = syncedPluginDirs(plugin, home);
  return found ? [[plugin, { root: found }]] : [];
}));

const realPath = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };

export const installedPlugins = (projectRoot, home = homedir()) => {
  const installs = readJsonOr(join(home, ".claude", "plugins", "installed_plugins.json"), {}).plugins ?? {};
  const project = realPath(mainCheckout(projectRoot));
  const loadsHere = (entry) => entry?.scope === "user" || Boolean(entry?.projectPath && realPath(entry.projectPath) === project);
  return Object.fromEntries(Object.entries(installs).map(([key, entries]) =>
    [key, entries.map((entry) => ({ installPath: entry?.installPath, loadsHere: loadsHere(entry) }))]));
};

const pluginSkillTexts = (pluginKeys, projectRoot, home) => {
  const texts = new Map();
  const installed = installedPlugins(projectRoot, home);
  for (const key of pluginKeys) {
    const plugin = key.split("@")[0];
    const dirs = key.endsWith("@synced")
      ? syncedPluginDirs(plugin, home)
      : (installed[key] ?? []).filter((entry) => entry.loadsHere).map((entry) => entry.installPath).filter(Boolean);
    for (const dir of dirs) {
      const names = new Set([
        ...listOr(join(dir, "skills")),
        ...listOr(join(dir, "commands")).filter((file) => file.endsWith(".md")).map((file) => file.slice(0, -3)),
        ...manifestSkills(dir).map(({ name }) => name),
        plugin,
      ]);
      for (const skill of names) {
        const name = `${plugin}:${skill}`;
        const text = [...new Set(pluginSkillCandidates(dir, plugin, skill))]
          .map((path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } })
          .filter(Boolean).join("\n");
        if (text) texts.set(name, `${texts.get(name) ?? ""}\n${text}`);
      }
    }
  }
  return texts;
};

const INCLUDE = /(?:^|\s)@((?:~\/|\.{1,2}\/|\/)?[\w.-]+(?:\/[\w.-]+)*)/g;

const withIncludes = (projectRoot, seeds) => {
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: projectRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const tracked = listed.status === 0
    ? new Set(listed.stdout.split("\0").filter(Boolean).map((rel) => resolve(projectRoot, rel)))
    : null;
  const realRoot = (() => { try { return realpathSync(projectRoot); } catch { return projectRoot; } })();
  const inside = (root, path) => {
    const rel = relative(root, path);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  };
  const texts = new Map();
  const visit = (path) => {
    if (texts.has(path) || !inside(projectRoot, path) || (tracked && !tracked.has(path))) return;
    let text;
    try {
      if (!inside(realRoot, realpathSync(path))) return;
      text = readFileSync(path, "utf8");
    } catch { return; }
    texts.set(path, text);
    for (const [, ref] of text.matchAll(INCLUDE)) {
      if (!ref.startsWith("~/")) visit(resolve(dirname(path), ref));
    }
  };
  for (const path of seeds) visit(path);
  return texts;
};

const ROOT_INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md", join(".claude", "CLAUDE.md")];
export const NESTED_INLINE_BUDGET_BYTES = 8000;

const nestedInstructionFiles = (projectRoot) => {
  const listed = spawnSync("git", ["ls-files", "-z", "--", ":(glob)**/AGENTS.md", ":(glob)**/CLAUDE.md"], {
    cwd: projectRoot, encoding: "utf8",
  });
  const top = new Set(ROOT_INSTRUCTION_FILES);
  return listed.status === 0 ? listed.stdout.split("\0").filter((rel) => rel && !top.has(rel)).sort() : [];
};

export const repoInstructionFiles = (projectRoot) => withIncludes(
  projectRoot,
  [...ROOT_INSTRUCTION_FILES, ...nestedInstructionFiles(projectRoot)].map((rel) => resolve(projectRoot, rel)),
);

const GLOB_SEGMENT = /[*?[\]{}]/;
const literalPrefix = (path) => {
  const segments = String(path).replace(/^\.\//, "").split("/");
  const cut = segments.findIndex((segment) => GLOB_SEGMENT.test(segment));
  return segments.slice(0, cut === -1 ? segments.length : cut).filter(Boolean).join("/");
};

const inScope = (dir, prefixes) => prefixes.some((prefix) =>
  prefix === dir || prefix.startsWith(`${dir}/`) || dir.startsWith(`${prefix}/`));

const bytes = (text) => Buffer.byteLength(text, "utf8");

export const laneInstructionPlan = (projectRoot, scope = null) => {
  const rootTexts = withIncludes(projectRoot, ROOT_INSTRUCTION_FILES.map((rel) => resolve(projectRoot, rel)));
  const nested = nestedInstructionFiles(projectRoot).filter((rel) => !rootTexts.has(resolve(projectRoot, rel)));
  const nestedTexts = withIncludes(projectRoot, nested.map((rel) => resolve(projectRoot, rel)));
  const nestedOnly = [...nestedTexts].filter(([path]) => !rootTexts.has(path));
  const total = nestedOnly.reduce((sum, [, text]) => sum + bytes(text), 0);
  if (total <= NESTED_INLINE_BUDGET_BYTES) return { inlined: new Map([...rootTexts, ...nestedOnly]), pointers: [] };
  const prefixes = (scope ?? []).map(literalPrefix).filter(Boolean);
  const chosen = nested.filter((rel) => inScope(dirname(rel), prefixes));
  const scoped = withIncludes(projectRoot, chosen.map((rel) => resolve(projectRoot, rel)));
  const inlined = new Map([...rootTexts, ...[...scoped].filter(([path]) => !rootTexts.has(path))]);
  const pointers = nested
    .filter((rel) => !inlined.has(resolve(projectRoot, rel)))
    .map((rel) => ({ path: rel, dir: dirname(rel), bytes: bytes(nestedTexts.get(resolve(projectRoot, rel)) ?? "") }));
  return { inlined, pointers };
};

export const laneInstructions = (projectRoot, scope = null, plan = laneInstructionPlan(projectRoot, scope), { absolutePointers = false } = {}) => {
  const files = [...plan.inlined].filter(([, text]) => text.trim());
  if (!files.length && !plan.pointers.length) return "";
  const label = (path) => {
    const rel = relative(projectRoot, path);
    return rel.startsWith("..") ? path : rel;
  };
  const pointTo = (path) => (absolutePointers ? resolve(projectRoot, path) : path);
  return [
    "This repository's instruction files follow, verbatim. Claude Code's own CLAUDE.md loading is off for runner agents, "
      + "so this is the only copy you get: follow them as you would a CLAUDE.md or AGENTS.md. A file in a subdirectory "
      + "applies to work under that directory. An `@path` a file names is included below under its own heading when it resolves to a file "
      + "Git tracks inside this repository; any other `@path` was left out on purpose.",
    ...files.map(([path, text]) => `## ${label(path)}\n\n${text.trim()}`),
    ...(plan.pointers.length
      ? [[
        "## Instruction files not copied here",
        "",
        "Each applies to its folder. Read the file first if your work takes you into its folder.",
        "",
        ...plan.pointers.map(({ path, dir, bytes: size }) =>
          `- \`${pointTo(path)}\` (${size} bytes): read it before reading or changing anything under \`${pointTo(dir)}/\``),
      ].join("\n")]
      : []),
  ].join("\n\n");
};

export const changedPaths = (projectRoot, from, to) => {
  const diff = spawnSync("git", ["diff", "--no-renames", "--name-only", `${from}...${to}`], { cwd: projectRoot, encoding: "utf8" });
  return diff.status === 0 ? diff.stdout.split("\n").map((line) => line.trim()).filter(Boolean) : [];
};

export const describeLaneInstructions = (projectRoot, plan) => {
  const names = (paths) => paths.length ? paths.join(", ") : "none";
  const inlined = [...plan.inlined.keys()].map((path) => relative(projectRoot, path));
  return `instructions inlined: ${names(inlined)}; pointed to: ${names(plan.pointers.map(({ path }) => path))}`;
};

export const hostInventory = (projectRoot, home = homedir()) => {
  const loose = looseSkillTexts(projectRoot, home);
  const plugins = [...new Set([...enabledPluginKeys(projectRoot, home), ...syncedPluginKeys(home)])].sort();
  const looseSkills = [...loose.keys()].sort();
  const named = referencedNames([...repoInstructionFiles(projectRoot).values()].join("\n"));
  return {
    plugins,
    looseSkills,
    references: skillReferences(new Map([...loose, ...pluginSkillTexts(plugins, projectRoot, home)]), looseSkills),
    instructionSkills: looseSkills.filter((name) => named.has(name)),
  };
};

const REFERENCE_HOPS = 2;

const pluginsProviding = (bareName, inventory) => Object.keys(inventory?.references ?? {})
  .filter((name) => name.includes(":") && name.split(":")[1] === bareName)
  .map((name) => name.split(":")[0]);

export const laneContextSettings = (role, config, inventory) => {
  const spec = config?.roles?.[role.name] ?? {};
  const listed = [...(spec.always ?? []), ...(spec.offer ?? []), ...(role.requiredSkills ?? [])];
  const keepPlugins = new Set(listed.filter((name) => name.includes(":")).map((name) => name.split(":")[0]));
  const keepLoose = new Set(listed.filter((name) => !name.includes(":")));
  const denied = new Set(role.permissions?.denySkills ?? []);
  const loose = new Set(inventory?.looseSkills ?? []);
  for (const name of keepLoose) {
    if (loose.has(name) || denied.has(name)) continue;
    for (const plugin of pluginsProviding(name, inventory)) keepPlugins.add(plugin);
  }
  const pull = (names) => { for (const ref of names ?? []) if (!denied.has(ref)) keepLoose.add(ref); };
  pull(inventory?.instructionSkills);
  for (const [name, refs] of Object.entries(inventory?.references ?? {})) {
    if (name.includes(":") && keepPlugins.has(name.split(":")[0])) pull(refs);
  }
  for (let hop = 0, frontier = [...keepLoose]; hop < REFERENCE_HOPS; hop++) {
    const refs = frontier.flatMap((name) => inventory?.references?.[name] ?? []);
    frontier = refs.filter((ref) => !denied.has(ref) && !keepLoose.has(ref));
    pull(frontier);
  }
  const enabledPlugins = Object.fromEntries((inventory?.plugins ?? [])
    .filter((key) => !keepPlugins.has(key.split("@")[0]))
    .map((key) => [key, false]));
  const skillOverrides = Object.fromEntries((inventory?.looseSkills ?? [])
    .filter((name) => !keepLoose.has(name))
    .map((name) => [name, "off"]));
  return {
    autoMemoryEnabled: false,
    env: { AFK_AGENT_ROLE: role.name, CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", [CRITICAL_MODEL_ENV]: criticalModel(config) },
    ...(Object.keys(enabledPlugins).length ? { enabledPlugins } : {}),
    ...(Object.keys(skillOverrides).length ? { skillOverrides } : {}),
  };
};
