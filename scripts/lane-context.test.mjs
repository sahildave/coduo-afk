import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import * as auto from "./auto.mjs";
import { freePort } from "./free-port.mjs";
import { preflightBlockers } from "./scheduler.mjs";
import { hostInventory, laneContextSettings, laneInstructions, skillReferences, syncedPluginKeys } from "./lane-context.mjs";
import { agentConfig, buildAgentCommand } from "./lib.mjs";
import { roleAgent, roleFor, ROLES, settingsArg } from "./roles.mjs";
import { laneAgentStartArgs } from "./runtime-herdr.mjs";
import { permissionBrokerArgs } from "./permission-broker.mjs";
import { builderRunDir, staggerGate } from "./worker.mjs";
import { readConfig, writeConfig } from "./test-helpers.mjs";
import { CLAUDE_FALLBACK_MODEL } from "./builder-routing.mjs";

const PATHS = { nodeBin: "/runtime/bin", promptPath: "p.md", streamPath: join(mkdtempSync(join(tmpdir(), "afk-stream-")), "stream.jsonl") };

process.env.AFK_CONTEXT_HOME ??= mkdtempSync(join(tmpdir(), "afk-ctx-empty-home-"));

const INVENTORY = {
  plugins: ["coduo-radar@coduo-agents", "figma@synced", "posthog@claude-plugins-official", "pstack@coduo-agents", "stripe@claude-plugins-official"],
  looseSkills: ["code-review", "herdr", "karpathy-guidelines", "tdd", "unslop"],
};
const CONFIG = {
  roles: {
    implementer: { always: ["tdd", "karpathy-guidelines"], offer: ["pstack:blast-radius", "stripe:test-cards"] },
  },
};

test("every role's --settings payload switches the operator's auto-memory off", () => {
  for (const name of Object.keys(ROLES)) {
    const settings = JSON.parse(settingsArg(roleFor(name), CONFIG, INVENTORY));
    assert.equal(settings.autoMemoryEnabled, false, name);
  }
  assert.equal(JSON.parse(roleAgent(roleFor("implementer"), CONFIG, "claude").settings).autoMemoryEnabled, false);
});

test("plugins the role names no skill of are switched off; the ones it names stay", () => {
  const { enabledPlugins } = laneContextSettings(roleFor("implementer"), CONFIG, INVENTORY);
  assert.deepEqual(enabledPlugins, {
    "coduo-radar@coduo-agents": false,
    "figma@synced": false,
    "posthog@claude-plugins-official": false,
  });
});

test("loose skills the role does not list are overridden off, listed ones are not", () => {
  const { skillOverrides } = laneContextSettings(roleFor("implementer"), CONFIG, INVENTORY);
  assert.deepEqual(skillOverrides, { "code-review": "off", herdr: "off", unslop: "off" });
});

test("every skill a role is told to use stays reachable", () => {
  const config = {
    roles: {
      implementer: CONFIG.roles.implementer,
      integrator: { offer: ["unslop", "posthog:writing-simplified-technical-english"] },
      fixer: { always: ["code-review"], offer: ["figma:figma-use"] },
    },
  };
  for (const name of Object.keys(ROLES)) {
    const role = roleFor(name);
    const settings = laneContextSettings(role, config, INVENTORY);
    const listed = [...(config.roles[name]?.always ?? []), ...(config.roles[name]?.offer ?? []), ...(role.requiredSkills ?? [])];
    for (const skill of listed) {
      if (skill.includes(":")) {
        const plugin = skill.split(":")[0];
        const keys = Object.keys(settings.enabledPlugins ?? {}).filter((key) => key.split("@")[0] === plugin);
        assert.deepEqual(keys, [], `${name}: ${skill}'s plugin was switched off`);
      } else {
        assert.equal(settings.skillOverrides?.[skill], undefined, `${name}: ${skill} was overridden off`);
      }
    }
  }
});

test("a skill a kept skill tells the agent to load stays on, transitively, but never a denied one", () => {
  const texts = new Map([
    ["tdd", "Then follow `/implement` as usual."],
    ["implement", "Run /code-review when done. Never start herdr; see `herdr`."],
    ["code-review", "No references here, only the words unslop and check."],
    ["herdr", "pane control"],
    ["unslop", "prose"],
    ["check", "gate"],
  ]);
  const inventory = { plugins: [], looseSkills: [...texts.keys()].sort(), references: skillReferences(texts) };
  const { skillOverrides } = laneContextSettings(roleFor("implementer"), { roles: { implementer: { always: ["tdd"] } } }, inventory);
  assert.deepEqual(skillOverrides, { check: "off", herdr: "off", unslop: "off" });
});

test("a quoted Skill tool instruction is a reference", () => {
  const texts = new Map([["implement", 'Then call the Skill tool with "code-review".'], ["code-review", "prose"]]);
  assert.deepEqual(skillReferences(texts).implement, ["code-review"]);
});

test("the closure stops two references from a kept skill", () => {
  const texts = new Map([
    ["tdd", "Then follow `/implement`."],
    ["implement", "Run /code-review when done."],
    ["code-review", "If the repo has no gate, run `/setup-toolchain`."],
    ["setup-toolchain", "See `pricing`."],
    ["pricing", "prose"],
  ]);
  const inventory = { plugins: [], looseSkills: [...texts.keys()].sort(), references: skillReferences(texts) };
  const { skillOverrides } = laneContextSettings(roleFor("implementer"), { roles: { implementer: { always: ["tdd"] } } }, inventory);
  assert.deepEqual(skillOverrides, { pricing: "off", "setup-toolchain": "off" });
});

test("the verifier keeps /code-review even when its project lists nothing", () => {
  const settings = laneContextSettings(roleFor("verifier"), {}, INVENTORY);
  assert.equal(settings.skillOverrides["code-review"], undefined);
});

test("the supervisor keeps herdr even when its project lists nothing", () => {
  const settings = laneContextSettings(roleFor("supervisor"), {}, INVENTORY);
  assert.equal(settings.skillOverrides?.herdr, undefined, JSON.stringify(settings.skillOverrides));
  assert.equal(laneContextSettings(roleFor("implementer"), {}, INVENTORY).skillOverrides.herdr, "off");
});

const fixtureHost = (base) => {
  const home = join(base, "home");
  const project = join(home, "code", "repo");
  const file = (path, text) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); };
  for (const name of ["agent-device", "unslop", "diagnosing-bugs", "herdr", "graphify", "show-me-your-work", "tdd", "check", "research"])
    file(join(home, ".agents", "skills", name, "SKILL.md"), `---\nname: ${name}\n---\n`);
  file(join(home, ".claude", "CLAUDE.md"), "Apply the `unslop` skill to all prose.\n");
  file(join(home, "CLAUDE.md"), "Use `agent-device` to drive simulators.\nScreenshot: `agent-device screenshot --out <path>`\n");
  file(join(project, "CLAUDE.md"), "Read @AGENTS.md for all project instructions.\n");
  file(join(project, "AGENTS.md"), "Split a hard bug: `/diagnosing-bugs` first. Never `herdr`. Do some research and check it.\n");
  const pstack = join(home, ".claude", "plugins", "cache", "coduo-agents", "pstack", "0.1.2");
  file(join(pstack, "skills", "blast-radius", "SKILL.md"), "Write the report per the `unslop` rules.\n");
  file(join(pstack, "skills", "show-me-your-work", "SKILL.md"), "Load `show-me-your-work` and `graphify` first.\n");
  file(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({
    version: 2, plugins: { "pstack@coduo-agents": [{ scope: "user", installPath: pstack }] },
  }));
  file(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "pstack@coduo-agents": true } }));
  return { home, project };
};

const pluginOnlyHost = (base, { providers, loose = [], enabled = Object.keys(providers) }) => {
  const home = join(base, "home");
  const project = join(home, "repo");
  const file = (path, text) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); };
  const installed = {};
  for (const [key, skills] of Object.entries(providers)) {
    const installPath = join(home, ".claude", "plugins", "cache", key.replace("@", "-"));
    const nested = skills.filter((skill) => skill.includes("/"));
    if (nested.length) file(join(installPath, ".claude-plugin", "plugin.json"), JSON.stringify({ skills: nested.map((skill) => `./skills/${skill}`) }));
    for (const skill of skills) file(join(installPath, "skills", skill, "SKILL.md"), `---\nname: ${skill}\n---\n`);
    installed[key] = [{ scope: "user", installPath }];
  }
  for (const skill of loose) file(join(home, ".claude", "skills", skill, "SKILL.md"), `---\nname: ${skill}\n---\n`);
  file(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: installed }));
  file(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: Object.fromEntries(enabled.map((key) => [key, true])) }));
  mkdirSync(project, { recursive: true });
  return { home, project };
};

const settingsOn = (host, roleName, spec) => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-bare-"));
  try {
    const { home, project } = pluginOnlyHost(base, host);
    return laneContextSettings(roleFor(roleName), { roles: { [roleName]: spec } }, hostInventory(project, home));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
};

const CLOUD_PLUGINS = {
  "coduo@coduo-skills": ["coduo-implement"],
  "mattpocock-skills@coduo-skills": ["engineering/tdd", "engineering/code-review", "engineering/diagnosing-bugs"],
  "radar@coduo-skills": ["radar"],
};

test("a bare name only a plugin provides keeps that plugin, from always, offer and requiredSkills alike", () => {
  const off = (roleName, spec) => Object.keys(settingsOn({ providers: CLOUD_PLUGINS }, roleName, spec).enabledPlugins);
  assert.deepEqual(off("implementer", { always: ["coduo-implement", "tdd"] }), ["radar@coduo-skills"]);
  assert.deepEqual(off("implementer", { offer: ["diagnosing-bugs"] }), ["coduo@coduo-skills", "radar@coduo-skills"]);
  assert.deepEqual(off("verifier", {}), ["coduo@coduo-skills", "radar@coduo-skills"], "the verifier requires code-review");
});

test("a bare name a loose skill has keeps no plugin, so no skill loads twice", () => {
  const settings = settingsOn({ providers: CLOUD_PLUGINS, loose: ["coduo-implement", "tdd"] }, "implementer", { always: ["coduo-implement", "tdd"] });
  assert.deepEqual(settings.enabledPlugins, Object.fromEntries(Object.keys(CLOUD_PLUGINS).map((key) => [key, false])));
});

test("a bare name two plugins provide keeps both, as an ordinary session has them", () => {
  const providers = { "one@m": ["tdd"], "two@m": ["tdd"], "three@m": ["other"] };
  assert.deepEqual(settingsOn({ providers }, "implementer", { always: ["tdd"] }).enabledPlugins, { "three@m": false });
});

test("a denied bare name keeps no plugin", () => {
  assert.equal(settingsOn({ providers: { "panes@m": ["herdr"] } }, "implementer", { offer: ["herdr"] }).enabledPlugins["panes@m"], false);
});

const scopedHost = (base) => {
  const { home, project } = pluginOnlyHost(base, { providers: { "coduo@m": ["karpathy-guidelines"] }, loose: ["unslop"] });
  const installPath = join(home, ".claude", "plugins", "cache", "coduo-m");
  writeFileSync(join(installPath, "skills", "karpathy-guidelines", "SKILL.md"), "Apply the `unslop` skill.\n");
  const installFor = (projectPath) => writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"),
    JSON.stringify({ version: 2, plugins: { "coduo@m": [{ scope: "project", projectPath, installPath }] } }));
  return { home, project, installFor };
};

const KARPATHY = { roles: Object.fromEntries(["implementer", "fixer"].map((name) => [name, { always: ["karpathy-guidelines"] }])) };

const laneAndWarning = async (projectRoot, home) => {
  const { missingSkillWarnings } = await import("./stack.mjs");
  const inventory = hostInventory(projectRoot, home);
  return {
    lanes: ["implementer", "fixer"].map((name) => {
      const { enabledPlugins, skillOverrides } = laneContextSettings(roleFor(name), KARPATHY, inventory);
      return { plugin: enabledPlugins?.["coduo@m"] ?? "kept", unslop: skillOverrides?.unslop ?? "kept" };
    }),
    warned: missingSkillWarnings({ config: KARPATHY, projectRoot, home }).join().includes("karpathy-guidelines (implementer, fixer)"),
  };
};

const SWITCHED_OFF = { plugin: false, unslop: "off" };
const KEPT = { plugin: "kept", unslop: "kept" };

test("a plugin installed only for another project provides nothing, and the lane settings agree with the warning", async () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-scope-"));
  try {
    const { home, project, installFor } = scopedHost(base);
    installFor(join(base, "another-project"));
    assert.deepEqual(await laneAndWarning(project, home), { lanes: [SWITCHED_OFF, SWITCHED_OFF], warned: true });
    installFor(project);
    assert.deepEqual(await laneAndWarning(project, home), { lanes: [KEPT, KEPT], warned: false });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("an epic worktree has the plugins installed for its main checkout", async () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-epic-"));
  try {
    const { home, project, installFor } = scopedHost(base);
    installFor(project);
    const epic = join(base, "epic");
    for (const args of [
      ["init", "-q"],
      ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "start"],
      ["worktree", "add", "-q", epic],
    ]) assert.equal(spawnSync("git", args, { cwd: project }).status, 0, args.join(" "));
    assert.deepEqual(await laneAndWarning(epic, home), { lanes: [KEPT, KEPT], warned: false });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a synced plugin is found in its current generation's folder", async () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-generation-"));
  try {
    const { home, project } = pluginOnlyHost(base, { providers: {} });
    const account = join(home, ".claude", "plugins", "synced", "account");
    for (const [folder, skill] of [["figma", "figma-old"], ["figma~g2", "figma-use"]]) {
      mkdirSync(join(account, folder, "skills", skill), { recursive: true });
      writeFileSync(join(account, folder, "skills", skill, "SKILL.md"), "---\nname: x\n---\n");
    }
    writeFileSync(join(account, "manifest.json"), JSON.stringify({ plugins: [{ name: "figma", generation: 2 }] }));
    const { deadNames } = await import("./stack.mjs");
    const named = ["figma-use", "figma:figma-use", "figma-old"].map((name) => ({ name, where: "implementer" }));
    assert.deepEqual(deadNames(named, project, home).map(({ name }) => name), ["figma-old"]);
    const figmaFor = (skill) => laneContextSettings(roleFor("implementer"), { roles: { implementer: { always: [skill] } } }, hostInventory(project, home)).enabledPlugins?.["figma@synced"] ?? "kept";
    assert.deepEqual([figmaFor("figma-use"), figmaFor("figma-old")], ["kept", false]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a skill reference may carry arguments: `agent-device screenshot` names agent-device", () => {
  const refs = skillReferences(new Map([["a", "Run `agent-device screenshot --out x.png`."], ["agent-device", ""], ["check", "`check:all` is a script"], ["a2", ""]]));
  assert.deepEqual(refs.a, ["agent-device"]);
  assert.deepEqual(refs.check, [], "a colon is not an argument separator");
});

test("skills the repo's instruction files name stay on, except a denied one; the operator's files keep none", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-instr-"));
  try {
    const { home, project } = fixtureHost(base);
    const inventory = hostInventory(project, home);
    assert.deepEqual(inventory.instructionSkills, ["diagnosing-bugs", "herdr"]);
    const { skillOverrides } = laneContextSettings(roleFor("implementer"), { roles: { implementer: { always: ["tdd"] } } }, inventory);
    assert.equal(skillOverrides["diagnosing-bugs"], undefined, "diagnosing-bugs was switched off");
    for (const name of ["agent-device", "unslop"])
      assert.equal(skillOverrides[name], "off", `${name} kept on by an operator file no lane loads`);
    assert.equal(skillOverrides.herdr, "off", "a role-denied skill came back through an instruction file");
    assert.equal(skillOverrides.research, "off", "bare prose is not a reference");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("loose skills a kept plugin's skills point at stay on", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-plugin-"));
  try {
    const { home, project } = fixtureHost(base);
    const inventory = { ...hostInventory(project, home), instructionSkills: [] };
    assert.deepEqual(inventory.references["pstack:blast-radius"], ["unslop"]);
    const kept = laneContextSettings(roleFor("implementer"), { roles: { implementer: { offer: ["pstack:blast-radius"] } } }, inventory);
    for (const name of ["unslop", "show-me-your-work", "graphify"])
      assert.equal(kept.skillOverrides[name], undefined, `${name} was switched off`);
    const dropped = laneContextSettings(roleFor("implementer"), { roles: { implementer: { always: ["tdd"] } } }, inventory);
    assert.equal(dropped.enabledPlugins["pstack@coduo-agents"], false);
    assert.equal(dropped.skillOverrides.unslop, "off");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a kept plugin's root SKILL.md and commands/<name>.md count as its skills", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-layouts-"));
  try {
    const { home, project } = fixtureHost(base);
    const pstack = join(home, ".claude", "plugins", "cache", "coduo-agents", "pstack", "0.1.2");
    writeFileSync(join(pstack, "SKILL.md"), "Run `/research` before anything.\n");
    mkdirSync(join(pstack, "commands"), { recursive: true });
    writeFileSync(join(pstack, "commands", "audit.md"), "Finish with `/tdd`.\n");
    const inventory = { ...hostInventory(project, home), instructionSkills: [] };
    assert.deepEqual(inventory.references["pstack:pstack"], ["research"]);
    assert.deepEqual(inventory.references["pstack:audit"], ["tdd"]);
    const kept = laneContextSettings(roleFor("implementer"), { roles: { implementer: { offer: ["pstack:blast-radius"] } } }, inventory);
    for (const name of ["research", "tdd"])
      assert.equal(kept.skillOverrides[name], undefined, `${name} was switched off`);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("@-includes are followed to any depth", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-deep-"));
  try {
    const { home, project } = fixtureHost(base);
    writeFileSync(join(project, "AGENTS.md"), "Start at @docs/1.md\n");
    mkdirSync(join(project, "docs"), { recursive: true });
    for (let i = 1; i <= 7; i++)
      writeFileSync(join(project, "docs", `${i}.md`), i < 7 ? `next @${i + 1}.md\n` : "Use `/research` here.\n");
    assert.ok(hostInventory(project, home).instructionSkills.includes("research"));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a synced plugin is inventoried under the `@synced` key Claude Code honours", () => {
  const home = mkdtempSync(join(tmpdir(), "afk-ctx-home-"));
  try {
    const dir = join(home, ".claude", "plugins", "synced", "org_account");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      plugins: [{ name: "figma", marketplaceName: "knowledge-work-plugins" }],
    }));
    assert.deepEqual(syncedPluginKeys(home), ["figma@synced"]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the inventory reads all three settings scopes, synced plugins and every skill store", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-inv-"));
  try {
    const home = join(base, "home");
    const project = join(base, "project");
    const json = (path, value) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, JSON.stringify(value)); };
    const skill = (store, name) => { mkdirSync(join(store, name), { recursive: true }); writeFileSync(join(store, name, "SKILL.md"), "---\nname: x\n---\n"); };
    json(join(home, ".claude", "settings.json"), { enabledPlugins: { "a@m": true, "off@m": false, "b@m": true } });
    json(join(project, ".claude", "settings.json"), { enabledPlugins: { "c@m": true } });
    json(join(project, ".claude", "settings.local.json"), { enabledPlugins: { "b@m": false } });
    json(join(home, ".claude", "plugins", "synced", "x", "manifest.json"), { plugins: [{ name: "figma" }] });
    skill(join(home, ".claude", "skills"), "tdd");
    skill(join(home, ".agents", "skills"), "unslop");
    skill(join(project, ".claude", "skills"), "check");
    mkdirSync(join(project, ".claude", "skills", "no-skill-md"), { recursive: true });
    assert.deepEqual(hostInventory(project, home), {
      plugins: ["a@m", "c@m", "figma@synced"],
      looseSkills: ["check", "tdd", "unslop"],
      references: { check: [], tdd: [], unslop: [] },
      instructionSkills: [],
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("the fixer, reflector and supervisor payloads keep the skills their config lists", async () => {
  const { fixerAgent } = await import("./fixer.mjs");
  const { reflectorAgent } = await import("./reflect.mjs");
  const { supervisorAgent } = await import("./supervisor.mjs");
  const config = { roles: { fixer: { always: ["show-me"] }, reflector: { always: ["show-me"] }, supervisor: { always: ["show-me"] } } };
  for (const [name, build] of [["fixer", fixerAgent], ["reflector", reflectorAgent], ["supervisor", supervisorAgent]]) {
    const settings = JSON.parse(build(roleFor(name), config).settings);
    assert.equal(settings.skillOverrides?.["show-me"], undefined, `${name} switched off show-me`);
  }
});

test("every role's payload names the role in env, for hooks outside the repo to skip lanes", () => {
  for (const name of Object.keys(ROLES)) {
    assert.equal(JSON.parse(settingsArg(roleFor(name), CONFIG, INVENTORY)).env.AFK_AGENT_ROLE, name, name);
  }
});

test("a direct Claude agent does not inherit the launching Claude session's environment", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-hostenv-"));
  try {
    const fake = join(dir, "claude");
    writeFileSync(fake, "#!/bin/sh\nenv\n");
    chmodSync(fake, 0o755);
    writeFileSync(join(dir, "p.md"), "");
    const stream = join(dir, "s.jsonl");
    const command = buildAgentCommand(
      { command: fake, model: "sonnet" },
      { nodeBin: "", promptPath: join(dir, "p.md"), streamPath: stream, taskId: "t1", processName: "afk-t1" },
    );
    execFileSync("sh", ["-c", command], {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CLAUDECODE: "1",
        CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
        CLAUDE_CODE_SESSION_ID: "host",
        CLAUDE_AGENT_SDK_VERSION: "0.3",
        MCP_CONNECTION_NONBLOCKING: "true",
        CLAUDE_CODE_OAUTH_TOKEN: "keep",
        CLAUDE_CONFIG_DIR: "/keep",
        ANTHROPIC_BASE_URL: "https://keep",
      },
    });
    const env = readFileSync(stream, "utf8");
    for (const gone of ["CLAUDECODE=", "CLAUDE_CODE_ENTRYPOINT=", "CLAUDE_CODE_SESSION_ID=", "CLAUDE_AGENT_SDK_VERSION=", "MCP_CONNECTION_NONBLOCKING="])
      assert.doesNotMatch(env, new RegExp(`^${gone}`, "m"), gone);
    for (const kept of ["CLAUDE_CODE_OAUTH_TOKEN=keep", "CLAUDE_CONFIG_DIR=/keep", "ANTHROPIC_BASE_URL=https://keep", "RUNNER_TASK_ID=t1"])
      assert.match(env, new RegExp(`^${kept}$`, "m"), kept);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the direct runtime's agent loads no MCP server it did not name, and no Chrome", () => {
  const command = buildAgentCommand(roleAgent(roleFor("implementer"), CONFIG, "claude"), PATHS);
  assert.match(command, / --strict-mcp-config /);
  assert.match(command, / --no-chrome /);
});

test("a herdr lane keeps the broker's --mcp-config and loads nothing else", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-ctx-herdr-"));
  try {
    const argv = laneAgentStartArgs({
      name: "afk-1-1", pane: "p", launchDir: dir,
      agent: roleAgent(roleFor("implementer"), CONFIG, "claude"),
      broker: permissionBrokerArgs({ promptPath: join(dir, "prompt.md"), taskId: "1", runnerDir: "/r" }),
    });
    assert.ok(argv.includes("--strict-mcp-config"), argv.join(" "));
    assert.ok(argv.includes("--no-chrome"), argv.join(" "));
    const mcp = argv.indexOf("--mcp-config");
    assert.ok(mcp !== -1, "the broker's MCP config is gone");
    assert.match(readFileSync(argv[mcp + 1], "utf8"), /permission/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the auth probe runs on haiku with no skills and no MCP servers", () => {
  const command = buildAgentCommand(auto.authProbeAgent(agentConfig({})), PATHS);
  assert.match(command, /--model 'haiku'/);
  assert.match(command, / --disable-slash-commands/);
  assert.match(command, / --strict-mcp-config/);
  assert.doesNotMatch(command, /--effort/);
  assert.match(command, /--settings '\{"autoMemoryEnabled":false\}'/);
});

test("a failed haiku probe retries on the lane model and never blames the login for a model error", () => {
  const agents = auto.authProbeAgents({ ...agentConfig({}), model: "opus" });
  assert.deepEqual(agents.map((agent) => agent.model), ["haiku", "opus"]);
  assert.equal(agents[1].disableSlashCommands, true);
  assert.equal(auto.authProbeBlocker([{ ok: false, output: "model haiku is not available" }, { ok: true, output: "OK" }]), null);
  const notAuth = auto.authProbeBlocker([{ ok: false, output: "model not available for your organization" }, { ok: false, output: "model not available" }]);
  assert.doesNotMatch(notAuth, /not authenticated/);
  assert.equal(auto.authProbeBlocker([{ ok: false, output: "Invalid API key · Please run /login" }]), "not authenticated");
  assert.deepEqual(preflightBlockers({ config: {}, checkAuth: () => notAuth }), [notAuth]);
});

test("the auth probe leaves a Codex agent alone", () => {
  const codex = agentConfig({}, "codex");
  assert.deepEqual(auto.authProbeAgent(codex), codex);
});

test("the stagger gate opens on the leader's first response", async () => {
  let seen = false;
  setTimeout(() => { seen = true; }, 30);
  assert.equal(await staggerGate({ responded: () => seen, leaderDone: new Promise(() => {}), maxWaitMs: 5_000, pollMs: 5 }), "first-response");
});

test("the stagger gate never waits on a dead leader", async () => {
  const leaderDone = Promise.reject(new Error("lane crashed"));
  assert.equal(await staggerGate({ responded: () => false, leaderDone, maxWaitMs: 5_000, pollMs: 5 }), "leader-ended");
});

test("the stagger gate is bounded when the leader never answers", async () => {
  const started = Date.now();
  assert.equal(await staggerGate({ responded: () => false, leaderDone: new Promise(() => {}), maxWaitMs: 60, pollMs: 5 }), "timeout");
  assert.ok(Date.now() - started < 2_000);
});

test("lanes that start together launch after the first lane's first response (and the run's auth probe is the cheap one)", async (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "afk-ctx-stagger-")));
  const repo = join(base, "repo");
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t.t");
  git("config", "user.name", "t");
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeFileSync(join(repo, "a.txt"), "hi\n");
  writeConfig(repo, { maxParallel: 3, defaultChecks: ["true"], baselineChecks: [] });
  git("add", "-A");
  git("commit", "-qm", "base");
  const bin = join(base, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$*" >> ${JSON.stringify(join(base, "claude-argv.log"))}\nexit 0\n`);
  chmodSync(join(bin, "claude"), 0o755);
  const previous = { root: process.env.AFK_WORKTREE_ROOT, path: process.env.PATH, port: process.env.PORT };
  process.env.AFK_WORKTREE_ROOT = join(base, "lanes");
  process.env.PATH = `${bin}:${previous.path}`;
  process.env.PORT = String(await freePort());
  t.after(() => {
    for (const [key, value] of [["AFK_WORKTREE_ROOT", previous.root], ["PATH", previous.path], ["PORT", previous.port]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(base, { recursive: true, force: true });
  });

  const events = [];
  const tasks = ["501", "502", "503"].map((id) => ({ id, title: id, dependsOn: [], body: "" }));
  await auto.runAuto({
    config: readConfig(repo), root: repo, interactive: false,
    dag: { branch: "main", tasks },
    builder: async ({ root, task, worktree, attempt, startGate }) => {
      if (startGate) events.push(`${task.id} released: ${await startGate}`);
      else {
        events.push(`${task.id} launched`);
        const runDir = builderRunDir(root, task.id, attempt);
        mkdirSync(runDir, { recursive: true });
        await new Promise((done) => setTimeout(done, 300));
        events.push(`${task.id} responded`);
        writeFileSync(join(runDir, "stream.jsonl"), `${JSON.stringify({ type: "assistant", message: {} })}\n`);
        await new Promise((done) => setTimeout(done, 1_500));
      }
      writeFileSync(join(worktree, `${task.id}.txt`), "x\n");
      execFileSync("git", ["add", "-A"], { cwd: worktree });
      execFileSync("git", ["commit", "-qm", task.id], { cwd: worktree });
      return { outcome: "ready_to_integrate", commitSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: worktree, encoding: "utf8" }).trim(), verification: { checks: [] } };
    },
    integrate: async ({ root, branch, onPid }) => {
      const integrationBase = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
      onPid(null, integrationBase);
      execFileSync("git", ["merge", "--no-ff", "--no-edit", branch], { cwd: root });
      return { outcome: "passed", integrationBase, head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), verification: { checks: [] } };
    },
  });
  assert.match(readFileSync(join(base, "claude-argv.log"), "utf8"),
    /--model haiku --strict-mcp-config --no-chrome --disable-slash-commands/);
  assert.deepEqual(events.slice(0, 4), [
    "501 launched",
    "501 responded",
    "502 released: first-response",
    "503 released: first-response",
  ], events.join("\n"));
});

const E2E_RULE = "Never push a change that touches screen inputs unless `pnpm test:e2e` passed on that exact tree.";
const OPERATOR_NOTE = "OPERATOR-ONLY: leave no simulators behind.";

const instructedRepo = (base) => {
  const home = join(base, "home");
  const project = join(home, "code", "harbour");
  const file = (path, text) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); };
  file(join(home, ".claude", "CLAUDE.md"), `${OPERATOR_NOTE}\n`);
  file(join(home, "CLAUDE.md"), `${OPERATOR_NOTE} (home root)\n`);
  file(join(project, "AGENTS.md"), `# harbour\n\n## Pushing\n\n${E2E_RULE}\nSee @docs/testing.md\n`);
  file(join(project, "docs", "testing.md"), "E2E-INCLUDE: run the suite headless.\n");
  file(join(project, "CLAUDE.md"), "@AGENTS.md\n");
  file(join(project, "packages", "ui", "CLAUDE.md"), "NESTED-UI: every input needs a test id.\n");
  file(join(project, "CLAUDE.local.md"), `${OPERATOR_NOTE} (local)\n`);
  execFileSync("git", ["init", "-q"], { cwd: project });
  execFileSync("git", ["add", "AGENTS.md", "CLAUDE.md", "docs", "packages"], { cwd: project });
  return { home, project };
};

test("every role's payload switches Claude Code's CLAUDE.md loading off", () => {
  for (const name of Object.keys(ROLES)) {
    assert.equal(JSON.parse(settingsArg(roleFor(name), CONFIG, INVENTORY)).env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1", name);
  }
});

test("the repo's instruction files are carried, includes and nested ones too; the operator's are not", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-carry-"));
  try {
    const { project } = instructedRepo(base);
    const text = laneInstructions(project);
    assert.ok(text.includes(E2E_RULE), "the AGENTS.md rule was dropped");
    assert.ok(text.includes("E2E-INCLUDE"), "an @-included file was dropped");
    assert.ok(text.includes("NESTED-UI"), "a tracked nested CLAUDE.md was dropped");
    assert.match(text, /^## packages\/ui\/CLAUDE\.md$/m, "a nested file is not labelled with its directory");
    assert.ok(!text.includes(OPERATOR_NOTE), "an operator-scope file reached the lane");
    assert.equal(laneInstructions(join(base, "empty")), "", "a repo with no instruction files gets no block");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("an include or seed outside the repo, or not tracked by git, is not carried", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-contain-"));
  const savedHome = process.env.HOME;
  try {
    const home = join(base, "home");
    const project = join(base, "repo");
    const file = (path, text) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); };
    file(join(home, ".claude", "CLAUDE.md"), "LEAK-HOME-CLAUDE\n");
    file(join(base, "abs-outside.md"), "LEAK-ABSOLUTE\n");
    file(join(base, "outside.md"), "LEAK-PARENT\n");
    file(join(project, "AGENTS.md"), [
      "# repo", "@~/.claude/CLAUDE.md", `@${join(base, "abs-outside.md")}`, "@../outside.md",
      "@CLAUDE.local.md", "@notes/ignored.md", "@docs/tracked.md", "",
    ].join("\n"));
    file(join(project, "CLAUDE.local.md"), "LEAK-UNTRACKED-LOCAL\n");
    file(join(project, ".gitignore"), "notes/\n.claude/\n");
    file(join(project, "notes", "ignored.md"), "LEAK-GITIGNORED\n");
    file(join(project, ".claude", "CLAUDE.md"), "LEAK-IGNORED-SEED\n");
    file(join(project, "docs", "tracked.md"), "KEPT-TRACKED-INCLUDE\n");
    execFileSync("git", ["init", "-q"], { cwd: project });
    execFileSync("git", ["add", "AGENTS.md", ".gitignore", "docs"], { cwd: project });
    process.env.HOME = home;
    const text = laneInstructions(project);
    assert.ok(text.includes("KEPT-TRACKED-INCLUDE"), "a tracked in-repo include was dropped");
    const leaks = ["LEAK-HOME-CLAUDE", "LEAK-ABSOLUTE", "LEAK-PARENT", "LEAK-UNTRACKED-LOCAL", "LEAK-GITIGNORED", "LEAK-IGNORED-SEED"];
    assert.deepEqual(leaks.filter((leak) => text.includes(leak)), [], "out-of-repo or untracked content reached the lane");
  } finally {
    process.env.HOME = savedHome;
    rmSync(base, { recursive: true, force: true });
  }
});

test("a repo rule reaches an implementer lane on both runtimes, with CLAUDE.md off", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-lane-"));
  try {
    const { home, project } = instructedRepo(base);
    const fake = join(base, "claude");
    writeFileSync(fake, `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o755 });
    const promptPath = join(base, "prompt.md");
    writeFileSync(promptPath, "hi\n");
    const streamPath = join(base, "stream.jsonl");
    const launchDir = join(base, "launch");
    mkdirSync(launchDir);
    const scripts = new URL(".", import.meta.url).pathname;
    const probe = `
      const { roleAgent, roleFor } = await import(${JSON.stringify(join(scripts, "roles.mjs"))});
      const { buildAgentCommand } = await import(${JSON.stringify(join(scripts, "lib.mjs"))});
      const { laneAgentStartArgs } = await import(${JSON.stringify(join(scripts, "runtime-herdr.mjs"))});
      const agent = { ...roleAgent(roleFor("implementer"), {}, "claude"), command: ${JSON.stringify(fake)} };
      const direct = buildAgentCommand(agent, { nodeBin: "", promptPath: ${JSON.stringify(promptPath)}, streamPath: ${JSON.stringify(streamPath)}, taskId: "t", processName: "p" });
      const herdr = laneAgentStartArgs({ name: "afk-1-1", pane: "p", agent, launchDir: ${JSON.stringify(launchDir)} });
      process.stdout.write(JSON.stringify({ direct, herdr }));`;
    const env = { ...process.env, HOME: home };
    delete env.AFK_CONTEXT_HOME;
    const { direct, herdr } = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", probe], { cwd: project, env, encoding: "utf8" }));

    execFileSync("bash", ["-c", direct], { cwd: project });
    const argv = JSON.parse(readFileSync(streamPath, "utf8"));
    const system = readFileSync(argv[argv.indexOf("--append-system-prompt-file") + 1], "utf8");
    assert.ok(system.startsWith("A standing instruction from the runner"), "the standing instruction no longer leads");
    assert.ok(system.includes(E2E_RULE), "direct runtime: the repo rule did not reach claude");
    assert.ok(!system.includes(OPERATOR_NOTE), "direct runtime: an operator file reached claude");
    assert.equal(JSON.parse(argv[argv.indexOf("--settings") + 1]).env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1");

    const file = readFileSync(herdr[herdr.indexOf("--append-system-prompt-file") + 1], "utf8");
    assert.equal(file, system, "herdr and direct lanes carry different system prompts");
    const settings = JSON.parse(readFileSync(herdr[herdr.indexOf("--settings") + 1], "utf8"));
    assert.equal(settings.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1", "herdr runtime: CLAUDE.md loading is still on");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

const CRITICAL_MODEL_SET = /shell_environment_policy\.set\.AFK_CRITICAL_MODEL="([^"]+)"/;

const criticalModelsReached = (config, backend, launchDir) => Object.keys(ROLES).flatMap((name) => {
  const agent = roleAgent(roleFor(name), config, backend);
  const direct = buildAgentCommand(agent, PATHS);
  const herdr = laneAgentStartArgs({ name: `afk-${name}`, pane: "p", agent, launchDir, cwd: "." });
  if (backend === "codex") {
    return [CRITICAL_MODEL_SET.exec(direct)?.[1], herdr.map((arg) => CRITICAL_MODEL_SET.exec(String(arg))?.[1]).find(Boolean)];
  }
  const herdrSettings = JSON.parse(readFileSync(herdr[herdr.indexOf("--settings") + 1], "utf8"));
  return [JSON.parse(agent.settings).env?.AFK_CRITICAL_MODEL, herdrSettings.env?.AFK_CRITICAL_MODEL];
});

test("every role on both backends and both runtimes gets AFK_CRITICAL_MODEL from the default critical tier", () => {
  const launchDir = mkdtempSync(join(tmpdir(), "afk-critical-model-"));
  try {
    for (const backend of ["claude", "codex"]) {
      assert.deepEqual(new Set(criticalModelsReached({}, backend, launchDir)), new Set(["claude-opus-5-6"]), backend);
    }
  } finally {
    rmSync(launchDir, { recursive: true, force: true });
  }
});

test("AFK_CRITICAL_MODEL follows a repo's critical tier, and falls back when that tier has no claude entry", () => {
  const launchDir = mkdtempSync(join(tmpdir(), "afk-critical-model-"));
  const tiers = (critical) => ({ routing: { tiers: { critical } } });
  try {
    for (const backend of ["claude", "codex"]) {
      assert.deepEqual(
        new Set(criticalModelsReached(tiers(["codex/gpt-6.1-sol", "claude/claude-opus-5-1"]), backend, launchDir)),
        new Set(["claude-opus-5-1"]),
        backend,
      );
      assert.deepEqual(
        new Set(criticalModelsReached(tiers(["codex/gpt-6.1-sol@high"]), backend, launchDir)),
        new Set([CLAUDE_FALLBACK_MODEL]),
        backend,
      );
    }
  } finally {
    rmSync(launchDir, { recursive: true, force: true });
  }
});

const scopedRepo = (base) => {
  const project = join(base, "mono");
  const file = (rel, text) => { mkdirSync(join(project, rel, ".."), { recursive: true }); writeFileSync(join(project, rel), text); };
  const big = (tag) => `${tag}\n${"x".repeat(3000)}\n`;
  file("AGENTS.md", "ROOT-RULE: commit small.\n");
  file("apps/a/AGENTS.md", `${big("APP-A-RULE")}@docs/style.md\n`);
  file("apps/a/docs/style.md", "APP-A-INCLUDE\n");
  file("apps/b/AGENTS.md", `${big("APP-B-RULE")}@notes.md\n`);
  file("apps/b/notes.md", "APP-B-INCLUDE\n");
  file("apps/c/CLAUDE.md", big("APP-C-RULE"));
  execFileSync("git", ["init", "-q"], { cwd: project });
  execFileSync("git", ["add", "-A"], { cwd: project });
  return project;
};

const pointer = (dir, name) => new RegExp(`^- \`${dir}/${name}\` \\(\\d+ bytes\\): read it before reading or changing anything under \`${dir}/\`$`, "m");

test("over the budget, a scope inlines only its own folder's nested file and points to the rest", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-scope-"));
  try {
    const project = scopedRepo(base);
    const text = laneInstructions(project, ["apps/a", "apps/a/**"]);
    assert.ok(text.includes("ROOT-RULE"), "the root file was not inlined");
    assert.ok(text.includes("APP-A-RULE"), "the scoped folder's file was not inlined");
    assert.ok(text.includes("APP-A-INCLUDE"), "an include of an inlined file did not follow its parent");
    for (const tag of ["APP-B-RULE", "APP-B-INCLUDE", "APP-C-RULE"]) assert.ok(!text.includes(tag), `${tag} was inlined outside the scope`);
    assert.match(text, pointer("apps/b", "AGENTS.md"));
    assert.match(text, pointer("apps/c", "CLAUDE.md"));
    assert.doesNotMatch(text, pointer("apps/a", "AGENTS.md"));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a scope on a parent folder or a file below inlines every nested file it reaches", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-scope-"));
  try {
    const project = scopedRepo(base);
    const all = laneInstructions(project, ["apps/**"]);
    for (const tag of ["APP-A-RULE", "APP-B-RULE", "APP-C-RULE", "APP-B-INCLUDE"]) assert.ok(all.includes(tag), `${tag} missing under apps/**`);
    assert.doesNotMatch(all, /read it before reading or changing/);
    const file = laneInstructions(project, ["apps/b/Sources/View.swift"]);
    assert.ok(file.includes("APP-B-RULE"), "a changed file did not pull in its ancestor folder's file");
    assert.match(file, pointer("apps/a", "AGENTS.md"));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("over the budget, a null or ** scope points to every nested file and still inlines the root", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-scope-"));
  try {
    const project = scopedRepo(base);
    for (const scope of [null, ["**"]]) {
      const text = laneInstructions(project, scope);
      assert.ok(text.includes("ROOT-RULE"), `root dropped for ${JSON.stringify(scope)}`);
      for (const tag of ["APP-A-RULE", "APP-B-RULE", "APP-C-RULE"]) assert.ok(!text.includes(tag), `${tag} inlined for ${JSON.stringify(scope)}`);
      assert.match(text, pointer("apps/a", "AGENTS.md"));
      assert.match(text, pointer("apps/b", "AGENTS.md"));
      assert.match(text, pointer("apps/c", "CLAUDE.md"));
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("under the budget, every nested file is inlined whatever the scope", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-scope-"));
  try {
    const { project } = instructedRepo(base);
    for (const scope of [null, ["apps/other/**"]]) {
      const text = laneInstructions(project, scope);
      assert.ok(text.includes("NESTED-UI"), `a small nested file was pointed to for ${JSON.stringify(scope)}`);
      assert.doesNotMatch(text, /read it before reading or changing/);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("the supervisor and reflector, which run away from the repo root, get pointers they can open; a builder's stay relative", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-scope-"));
  const saved = process.env.AFK_CONTEXT_HOME;
  try {
    const project = process.env.AFK_CONTEXT_HOME = scopedRepo(base);
    for (const name of ["supervisor", "reflector"]) {
      const text = roleAgent(roleFor(name), {}, "claude").appendSystemPrompt;
      const paths = [...text.matchAll(/^- `([^`]+)` \(\d+ bytes\)/gm)].map((match) => match[1]);
      assert.deepEqual(paths, ["apps/a/AGENTS.md", "apps/b/AGENTS.md", "apps/c/CLAUDE.md"].map((rel) => join(project, rel)), name);
      for (const path of paths) assert.ok(readFileSync(path, "utf8").includes("RULE"));
    }
    const builder = roleAgent(roleFor("implementer"), {}, "claude").appendSystemPrompt;
    assert.match(builder, pointer("apps/a", "AGENTS.md"));
    assert.doesNotMatch(builder, /outside this task's paths/);
  } finally {
    process.env.AFK_CONTEXT_HOME = saved;
    rmSync(base, { recursive: true, force: true });
  }
});

test("two scopes in one process give two instruction blocks", () => {
  const base = mkdtempSync(join(tmpdir(), "afk-ctx-scope-"));
  const saved = process.env.AFK_CONTEXT_HOME;
  try {
    process.env.AFK_CONTEXT_HOME = scopedRepo(base);
    const a = roleAgent(roleFor("implementer"), {}, "claude", undefined, null, ["apps/a/**"]).appendSystemPrompt;
    const b = roleAgent(roleFor("implementer"), {}, "claude", undefined, null, ["apps/b/**"]).appendSystemPrompt;
    assert.ok(a.includes("APP-A-RULE") && !a.includes("APP-B-RULE"), "scope apps/a got the wrong block");
    assert.ok(b.includes("APP-B-RULE") && !b.includes("APP-A-RULE"), "scope apps/b reused apps/a's block");
  } finally {
    process.env.AFK_CONTEXT_HOME = saved;
    rmSync(base, { recursive: true, force: true });
  }
});
