import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  detect,
  detectStacks,
  enabledPlugins,
  loadPluginRoles,
  loadStackMarkers,
  buildSkillManifest,
  catalogueGaps,
  invocableNamesIn,
  loadSkillManifest,
  mergeRoles,
  packageManagerFor,
  renderDetect,
  unloadablePlugins,
  mergeOffers,
  loadSuggestIgnore,
  askJev,
  combineSuggestions,
  renderSuggest,
  suggestCandidates,
  suggestQuestions,
  suggestState,
  collapseDuplicates,
  SUGGEST_ROLES,
} from "./stack.mjs";
import { ROLES } from "./roles.mjs";
import { skillsFor } from "./roles.mjs";

const project = ({ plugins = {}, pkg = null, files = [] } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-stack-"));
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: plugins }));
  if (pkg) writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  for (const file of files) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), "");
  }
  return dir;
};

test("the plugin half of the settings key is what identifies a plugin", () => {
  const dir = project({
    plugins: { "supabase@coduo-agents": true, "supabase@supabase-community": true, "vercel@official": true },
  });
  assert.deepEqual(enabledPlugins(dir), ["supabase", "vercel"]);
  rmSync(dir, { recursive: true, force: true });
});

test("a plugin switched off is not enabled", () => {
  const dir = project({ plugins: { "vercel@official": true, "expo@coduo-agents": false } });
  assert.deepEqual(enabledPlugins(dir), ["vercel"]);
  rmSync(dir, { recursive: true, force: true });
});

test("a repo with no .claude/settings.json reports no plugins rather than throwing", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-stack-"));
  assert.deepEqual(enabledPlugins(dir), []);
  rmSync(dir, { recursive: true, force: true });
});

test("stacks are seen from dependencies and from marker files alike", () => {
  const dir = project({
    pkg: { dependencies: { next: "15" }, devDependencies: { vitest: "2" } },
    files: ["supabase/config.toml", "Package.swift"],
  });
  const stacks = detectStacks(dir);
  assert.ok(stacks.includes("nextjs"));
  assert.ok(stacks.includes("vitest"));
  assert.ok(stacks.includes("supabase"), "a marker file counts even with no dependency");
  assert.ok(stacks.includes("swift"));
  rmSync(dir, { recursive: true, force: true });
});

test("the baseline applies to a project with no plugins at all", () => {
  const roles = mergeRoles([]);
  assert.ok(roles.implementer.always.includes("coduo-implement"));
  assert.ok(roles.verifier.offer.includes("diagnosing-bugs"));
});

test("two plugins asking for the same skill produce one skill", () => {
  const pluginRoles = {
    _baseline: { implementer: { offer: ["shared"] } },
    a: { implementer: { offer: ["shared", "only-a"] } },
    b: { implementer: { offer: ["shared", "only-b"] } },
  };
  assert.deepEqual(mergeRoles(["a", "b"], pluginRoles).implementer.offer,
    ["shared", "only-a", "only-b"]);
});

test("notes from several plugins are kept, not overwritten by the last one", () => {
  const pluginRoles = {
    a: { implementer: { notes: ["note A"] } },
    b: { implementer: { notes: ["note B"] } },
  };
  const notes = mergeRoles(["a", "b"], pluginRoles).implementer.notes;
  assert.match(notes, /note A/);
  assert.match(notes, /note B/);
});

test("an enabled plugin with no bindings is reported, never passed over", () => {
  const dir = project({ plugins: { "paper-desktop@paper": true, "vercel@official": true } });
  const report = detect(dir);
  assert.deepEqual(report.unmapped, ["paper-desktop"]);
  assert.match(renderDetect(report), /No role bindings shipped for: paper-desktop/);
  rmSync(dir, { recursive: true, force: true });
});

test("a stack in the repo with no plugin enabled is reported as a gap", () => {
  const dir = project({ plugins: {}, pkg: { dependencies: { expo: "51", "posthog-js": "1" } } });
  const report = detect(dir);
  assert.deepEqual(report.missingPlugins, ["expo", "posthog"]);
  assert.match(renderDetect(report), /not enabled as a plugin: expo, posthog/);
  rmSync(dir, { recursive: true, force: true });
});

test("the proposed block is exactly what the runner would consume", () => {
  const dir = project({ plugins: { "supabase@coduo-agents": true } });
  const report = detect(dir);
  const text = skillsFor({ roles: report.roles }, "implementer");
  assert.match(text, /Apply these skills to every task/);
  assert.match(text, /supabase\/migrations/, "the notes reach the prompt");
  rmSync(dir, { recursive: true, force: true });
});

test("a node project is told to link node_modules, or the verifier runs blind", () => {
  const dir = project({ pkg: { dependencies: { zod: "^3" } } });
  const report = detect(dir);
  assert.equal(report.needsNodeModules, true);
  const text = renderDetect(report);
  assert.match(text, /network-denied/);
  assert.match(text, /worktreeSetup:\n {2}link: \[node_modules\]/);
  rmSync(dir, { recursive: true, force: true });
});

test("a project with no package.json is not nagged about node_modules", () => {
  const dir = project({ files: ["main.swift"] });
  const report = detect(dir);
  assert.equal(report.needsNodeModules, false);
  assert.doesNotMatch(renderDetect(report), /worktreeSetup/);
  rmSync(dir, { recursive: true, force: true });
});

test("every shipped binding names a role the runner has", () => {
  const pluginRoles = loadPluginRoles();
  for (const [plugin, entry] of Object.entries(pluginRoles)) {
    for (const roleName of Object.keys(entry)) {
      assert.doesNotThrow(() => skillsFor({ roles: { [roleName]: {} } }, roleName),
        `${plugin} names role "${roleName}"`);
    }
  }
});

test("every marker that names a plugin names one plugin-roles.yaml has", () => {
  const pluginRoles = loadPluginRoles();
  for (const [stack, marker] of Object.entries(loadStackMarkers())) {
    if (!marker.plugin) continue;
    assert.ok(pluginRoles[marker.plugin], `${stack} points at unknown plugin "${marker.plugin}"`);
  }
});

test("a stack no plugin covers is reported, not counted as covered", () => {
  const dir = project({ plugins: {}, files: ["pyproject.toml", "Package.swift"] });
  const report = detect(dir);
  assert.deepEqual(report.uncovered.sort(), ["python", "swift"]);
  assert.deepEqual(report.missingPlugins, [], "neither names a plugin at all");
  assert.match(renderDetect(report), /contributing nothing: python, swift/);
  rmSync(dir, { recursive: true, force: true });
});

test("a stack whose plugin is enabled and mapped is not called uncovered", () => {
  const dir = project({
    plugins: { "supabase@coduo-agents": true },
    files: ["supabase/config.toml"],
  });
  assert.ok(!detect(dir).uncovered.includes("supabase"));
  rmSync(dir, { recursive: true, force: true });
});

const gitProject = ({ pkg = null, files = [], ignore = null } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-stack-git-"));
  if (pkg) writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  if (ignore) writeFileSync(join(dir, ".gitignore"), ignore);
  for (const file of files) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), "");
  }
  const git = (args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  git(["init", "-q"]);
  git(["add", "-A"]);
  return dir;
};

test("a Lumina-shaped repo — Xcode project one level down — is swift, and is not a node project", () => {
  const dir = gitProject({
    files: ["prototype/project.yml", "prototype/Lumina.xcodeproj/project.pbxproj", "web/package.json"],
  });
  const report = detect(dir);
  assert.ok(report.stacks.includes("swift"));
  assert.equal(report.needsNodeModules, false, "a subdirectory manifest is not the root's");
  assert.deepEqual(report.alsoSeenUnder, ["web"]);
  assert.match(renderDetect(report), /Also carrying their own package.json: web\//);
  assert.doesNotMatch(renderDetect(report), /worktreeSetup:\n/);
  rmSync(dir, { recursive: true, force: true });
});

test("a vendored crate and an Expo Pods project do not match a one-level pattern", () => {
  const dir = gitProject({
    files: ["src-tauri/vendor/sacp-tokio/Cargo.toml", "ios/Pods/Pods.xcodeproj/project.pbxproj"],
  });
  const stacks = detectStacks(dir);
  assert.ok(!stacks.includes("rust"), "a vendored crate is not this repo's stack");
  assert.ok(!stacks.includes("swift"), "CocoaPods' generated project is not an Apple app");
  rmSync(dir, { recursive: true, force: true });
});

test("a Tauri repo is rust AND tauri, from src-tauri/ one level down", () => {
  const dir = gitProject({
    pkg: { dependencies: { react: "19" } },
    files: ["src-tauri/Cargo.toml", "src-tauri/tauri.conf.json"],
  });
  const stacks = detectStacks(dir);
  assert.ok(stacks.includes("rust"));
  assert.ok(stacks.includes("tauri"));
  rmSync(dir, { recursive: true, force: true });
});

test("a React Native app with an ios/ Xcode project is not tagged swift", () => {
  const dir = gitProject({
    pkg: { dependencies: { expo: "51", "react-native": "0.76" } },
    files: ["ios/TravelLedger.xcodeproj/project.pbxproj"],
  });
  const stacks = detectStacks(dir);
  assert.ok(stacks.includes("react-native"));
  assert.ok(!stacks.includes("swift"), "the root manifest settles it");
  rmSync(dir, { recursive: true, force: true });
});

test("a gitignored directory contributes no marker", () => {
  const dir = gitProject({
    pkg: { dependencies: { react: "19" } },
    files: ["vendored/Legacy.xcodeproj/project.pbxproj"],
    ignore: "vendored/\n",
  });
  assert.ok(!detectStacks(dir).includes("swift"));
  rmSync(dir, { recursive: true, force: true });
});

test("a directory that is not a git checkout still detects root markers", () => {
  const dir = project({ files: ["Package.swift"] });
  assert.ok(detectStacks(dir).includes("swift"));
  rmSync(dir, { recursive: true, force: true });
});

test("a repo nobody has committed yet still detects its stack", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-stack-fresh-"));
  writeFileSync(join(dir, "Package.swift"), "");
  spawnSync("git", ["init", "-q"], { cwd: dir });
  assert.ok(detectStacks(dir).includes("swift"), "nothing staged is still a Swift project");
  rmSync(dir, { recursive: true, force: true });
});

test("an unstaged file in a gitignored directory is still ignored", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-stack-fresh-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { react: "19" } }));
  writeFileSync(join(dir, ".gitignore"), "vendored/\n");
  mkdirSync(join(dir, "vendored", "Legacy.xcodeproj"), { recursive: true });
  writeFileSync(join(dir, "vendored", "Legacy.xcodeproj", "project.pbxproj"), "");
  spawnSync("git", ["init", "-q"], { cwd: dir });
  assert.ok(!detectStacks(dir).includes("swift"));
  rmSync(dir, { recursive: true, force: true });
});

test("a Next repo gets no symlink, and the install line in the same block", () => {
  const dir = project({ pkg: { packageManager: "pnpm@11.26.0", dependencies: { next: "16.3.3" } } });
  writeFileSync(join(dir, "pnpm-lock.yaml"), "");
  const report = detect(dir);
  assert.deepEqual(report.worktreeSetup.setup, { link: [], run: ["pnpm install --frozen-lockfile"] });
  const text = renderDetect(report);
  assert.match(text, /worktreeSetup:\n {2}link: \[\]\n {2}run:\n {2}- pnpm install --frozen-lockfile/);
  assert.doesNotMatch(text, /pnpm NOTE/, "there is no symlink left to warn about");
  rmSync(dir, { recursive: true, force: true });
});

test("a atlas-workspace-shaped repo keeps its link: next in a SUBDIRECTORY is not this repo's", () => {
  const dir = gitProject({
    pkg: { dependencies: { react: "19" } },
    files: ["landing/package.json", "src-tauri/Cargo.toml"],
  });
  writeFileSync(join(dir, "landing", "package.json"), JSON.stringify({ dependencies: { next: "^16.0.0" } }));
  const report = detect(dir);
  assert.deepEqual(report.worktreeSetup.setup, { link: ["node_modules"] });
  assert.deepEqual(report.alsoSeenUnder, ["landing"], "reported, never acted on");
  rmSync(dir, { recursive: true, force: true });
});

test("npm gets `npm ci`, because `npm install --frozen-lockfile` is not a thing", () => {
  const dir = project({ pkg: { dependencies: { next: "16" } } });
  writeFileSync(join(dir, "package-lock.json"), "{}");
  assert.deepEqual(detect(dir).worktreeSetup.setup.run, ["npm ci"]);
  rmSync(dir, { recursive: true, force: true });
});

test("next in devDependencies counts", () => {
  const dir = project({ pkg: { devDependencies: { next: "16" } } });
  assert.deepEqual(detect(dir).worktreeSetup.setup.link, []);
  rmSync(dir, { recursive: true, force: true });
});

test("the packageManager field beats the lockfile, and lockfiles resolve in a fixed order", () => {
  const declared = project({ pkg: { packageManager: "bun@1.3.14", dependencies: { next: "16" } } });
  writeFileSync(join(declared, "pnpm-lock.yaml"), "");
  assert.deepEqual(detect(declared).worktreeSetup.setup.run, ["bun install --frozen-lockfile"]);
  assert.equal(packageManagerFor(declared).from, "the packageManager field");

  const twoLocks = project({ pkg: { dependencies: { next: "16" } } });
  writeFileSync(join(twoLocks, "pnpm-lock.yaml"), "");
  writeFileSync(join(twoLocks, "package-lock.json"), "{}");
  assert.equal(packageManagerFor(twoLocks).name, "pnpm", "first in LOCKFILES order wins");
  rmSync(declared, { recursive: true, force: true });
  rmSync(twoLocks, { recursive: true, force: true });
});

test("a repo with no packageManager field falls back to the lockfile name", () => {
  const dir = project({ pkg: { dependencies: { next: "16.2.6" } } });
  writeFileSync(join(dir, "pnpm-lock.yaml"), "");
  const pm = packageManagerFor(dir);
  assert.equal(pm.name, "pnpm");
  assert.equal(pm.from, "pnpm-lock.yaml");
  assert.match(renderDetect(detect(dir)), /Package manager: pnpm, from pnpm-lock\.yaml/);
  rmSync(dir, { recursive: true, force: true });
});

test("the pnpm relink warning rides with the LINK, never with the install", () => {
  const linked = project({ pkg: { dependencies: { react: "19" } } });
  writeFileSync(join(linked, "pnpm-lock.yaml"), "");
  assert.match(renderDetect(detect(linked)), /pnpm NOTE/);
  rmSync(linked, { recursive: true, force: true });
});

test("every skill the catalogue names exists in the committed manifest", () => {
  const gaps = catalogueGaps();
  assert.deepEqual(gaps, [],
    gaps.map((g) => `${g.name}: ${g.reason}`).join("\n"));
});

test("a catalogue binding for a plugin with no manifest entry fails by name", () => {
  const gaps = catalogueGaps(
    { madeup: { implementer: { offer: ["madeup:whatever"] } } },
    loadSkillManifest(),
  );
  assert.equal(gaps.length, 1);
  assert.match(gaps[0].reason, /no manifest entry for plugin "madeup"/);
});

test("a plugin that ships no skills at all makes its bindings fail deterministically", () => {
  const gaps = catalogueGaps(
    { vitest: { verifier: { offer: ["vitest:vitest"] } } },
    { plugins: { vitest: { source: "marketplace checkout", skills: [] } } },
  );
  assert.equal(gaps.length, 1);
  assert.match(gaps[0].reason, /ships no invocable "vitest"/);
});

test("the manifest lists invocable names only, by the resolver's own rules", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-manifest-"));
  mkdirSync(join(dir, "skills", "live"), { recursive: true });
  writeFileSync(join(dir, "skills", "live", "SKILL.md"), "---\nname: live\n---\n");
  mkdirSync(join(dir, "skills", "hidden"), { recursive: true });
  writeFileSync(join(dir, "skills", "hidden", "SKILL.md"),
    "---\nname: hidden\ndisable-model-invocation: true\n---\n");
  mkdirSync(join(dir, "commands"), { recursive: true });
  writeFileSync(join(dir, "commands", "cmd.md"), "# cmd\n");
  writeFileSync(join(dir, "commands", "slash-only.md"),
    "---\nname: slash-only\ndisable-model-invocation: true\n---\n");
  writeFileSync(join(dir, "SKILL.md"), "---\nname: thing\n---\n");
  assert.deepEqual(invocableNamesIn(dir, "thing"), ["cmd", "live", "thing"]);
  rmSync(dir, { recursive: true, force: true });
});

test("regeneration carries over a plugin this machine cannot see, never drops it", () => {
  const previous = {
    plugins: { "react-doctor": { source: "external: verified by gh api", skills: ["react-doctor"] } },
  };
  const { manifest, unverified } = buildSkillManifest({
    marketplace: "/nonexistent",
    installs: {},
    previous,
    pluginRoles: { x: { implementer: { offer: ["react-doctor:react-doctor"] } } },
  });
  assert.deepEqual(manifest.plugins["react-doctor"], previous.plugins["react-doctor"]);
  assert.deepEqual(unverified, ["react-doctor"]);
});

test("the two config rules ride INSIDE the pasted block, not above it", () => {
  const dir = project({ files: ["main.swift"] });
  const text = renderDetect(detect(dir));
  const block = text.slice(text.indexOf("Proposed block for"));
  assert.match(block, /^# defaultChecks is the PER-LANE list/m);
  assert.match(block, /^# baselineChecks is read ALONE/m);
  assert.match(block, /singleton/, "the rule nothing in scripts/ states");
  assert.ok(block.indexOf("# defaultChecks") < block.indexOf("roles:"),
    "the comments must precede the YAML so a paste carries them");
  rmSync(dir, { recursive: true, force: true });
});

test("the rules are emitted for a repo with no worktreeSetup too", () => {
  const swift = project({ files: ["Package.swift"] });
  const node = project({ pkg: { dependencies: { zod: "^3" } } });
  for (const dir of [swift, node]) assert.match(renderDetect(detect(dir)), /^# defaultChecks/m);
  rmSync(swift, { recursive: true, force: true });
  rmSync(node, { recursive: true, force: true });
});

const suggestRepo = (skills, { config = "", ignore = null } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-suggest-"));
  mkdirSync(join(dir, ".claude", "skills"), { recursive: true });
  mkdirSync(join(dir, ".afk-setup"), { recursive: true });
  for (const [name, front] of Object.entries(skills)) {
    mkdirSync(join(dir, ".claude", "skills", name), { recursive: true });
    writeFileSync(join(dir, ".claude", "skills", name, "SKILL.md"), `---\nname: ${name}\n${front}\n---\n`);
  }
  writeFileSync(join(dir, ".afk-setup", "config.yaml"), config);
  if (ignore !== null) writeFileSync(join(dir, ".afk-setup", "suggest-ignore.txt"), ignore);
  return dir;
};

test("suggest: a human-only skill is dropped before it is ever scored", () => {
  const dir = suggestRepo({
    reachable: "description: A reachable one.",
    "human-only": "description: A human-only one.\ndisable-model-invocation: true",
  });
  try {
    const { candidates, dropped } = suggestCandidates(dir, {});
    assert.deepEqual(candidates.map((c) => c.name).filter((n) => n.startsWith("human") || n === "reachable"), ["reachable"]);
    const why = dropped.unreachable.find((d) => d.name === "human-only");
    assert.match(why.reason, /disable-model-invocation/);
    const ids = Object.keys(Object.assign({}, ...candidates.map(suggestQuestions)));
    assert.equal(ids.some((id) => id.startsWith("human_only__")), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("suggest: already-bound, denied and ignored names are excluded and counted", () => {
  const dir = suggestRepo(
    { alpha: "description: A.", herdr: "description: B.", beta: "description: C.", gamma: "description: D." },
    { config: "roles:\n  implementer:\n    offer: [alpha]\n", ignore: "beta # not for this repo\n# a whole-line comment\n" },
  );
  try {
    const { candidates, dropped } = suggestCandidates(dir);
    const names = candidates.map((c) => c.name);
    assert.equal(names.includes("gamma"), true);
    for (const name of ["alpha", "beta", "herdr"]) assert.equal(names.includes(name), false);
    assert.equal(dropped.bound.includes("alpha"), true);
    assert.equal(dropped.ignored.includes("beta"), true);
    assert.equal(dropped.denied.includes("herdr"), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("suggest: a failed gate suppresses a role score of 0.99", () => {
  const { roles, rejected } = combineSuggestions([
    { name: "offstack-skill", answers: { offstack: 0.9, needs_human: 0.1, marginal: 0.9, role__implementer: 0.99 } },
    { name: "good-skill", answers: { offstack: 0.1, needs_human: 0.1, marginal: 0.9, role__implementer: 0.99 } },
  ]);
  assert.deepEqual(roles.implementer.map((r) => r.name), ["good-skill"]);
  assert.deepEqual(rejected.map((r) => [r.name, r.failed]), [["offstack-skill", ["offstack"]]]);
});

test("suggest: nothing is ever proposed for `always` or `notes`", () => {
  const rendered = renderSuggest({
    candidates: [], dropped: { bound: [], unreachable: [], denied: [], ignored: [], duplicate: [] }, rejected: [],
    roles: { implementer: [{ name: "alpha", score: 0.9 }], verifier: [], integrator: [], fixer: [], reflector: [], "plan-reviewer": [] },
  });
  assert.match(rendered, /offer:/);
  assert.equal(/\balways:/.test(rendered), false);
  assert.equal(/^\s*notes:/m.test(rendered), false);
});

test("suggest: no key is a non-zero exit with the reason, never a detect proposal", async () => {
  await assert.rejects(
    () => askJev({}, {}, { key: "" }),
    (error) => /TYPESAFE_API_KEY is not set/.test(error.message) && /no offline mode/.test(error.message),
  );
  const dir = suggestRepo({ alpha: "description: A." });
  try {
    const result = spawnSync(process.execPath, [join(import.meta.dirname, "stack.mjs"), "suggest"],
      { cwd: dir, encoding: "utf8", env: { ...process.env, TYPESAFE_API_KEY: "", AFK_PROJECT_ROOT: dir } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /TYPESAFE_API_KEY is not set/);
    assert.equal(/Proposed block/.test(result.stdout), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("suggest: the absent-stack list is derived, not hand-written", () => {
  const dir = suggestRepo({ alpha: "description: A." });
  try {
    const state = suggestState(dir, {});
    assert.match(state.absent_from_this_repository, /swift/);
    assert.match(state.absent_from_this_repository, /rust/);
    assert.equal(Object.keys(state.roles).length, 6);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("suggest: a plugin-qualified binding excludes the bare name, and the reverse", () => {
  const dir = suggestRepo(
    { "blast-radius": "description: A.", "show-me": "description: B.", keep: "description: C." },
    { config: "roles:\n  implementer:\n    offer: [\"pstack:blast-radius\", show-me]\n" },
  );
  try {
    const { candidates } = suggestCandidates(dir);
    const names = candidates.map((c) => c.name);
    assert.equal(names.includes("keep"), true);
    assert.equal(names.includes("blast-radius"), false);
    assert.equal(names.includes("show-me"), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("suggest: one skill is one candidate, and the qualified name wins", () => {
  const { candidates, duplicate } = collapseDuplicates([
    { name: "typescript-best-practices", description: "A." },
    { name: "pstack:typescript-best-practices", description: "A." },
    { name: "alpha", description: "B." },
  ]);
  assert.deepEqual(candidates.map((c) => c.name), ["pstack:typescript-best-practices", "alpha"]);
  assert.deepEqual(duplicate, [
    { name: "typescript-best-practices", keptAs: "pstack:typescript-best-practices" },
  ]);
});

test("suggest: an unreachable qualified name never shadows a reachable bare one", () => {
  const dir = suggestRepo({});
  try {
    const { candidates } = suggestCandidates(dir, {}, {
      installed: new Set(["alpha", "nope:alpha"]),
      describe: () => "A description.",
      resolve: (name) => name.includes(":") ? { ok: false, reason: "plugin \"nope\" is not enabled for this repo" } : { ok: true },
    });
    assert.deepEqual(candidates.map((c) => c.name), ["alpha"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("suggest: suggestCandidates actually applies the collapse", () => {
  const dir = suggestRepo({});
  try {
    const { candidates, dropped } = suggestCandidates(dir, {}, {
      installed: new Set(["typescript-best-practices", "pstack:typescript-best-practices"]),
      describe: () => "A description.",
      resolve: () => ({ ok: true }),
    });
    assert.deepEqual(candidates.map((c) => c.name), ["pstack:typescript-best-practices"]);
    assert.deepEqual(dropped.duplicate, [
      { name: "typescript-best-practices", keptAs: "pstack:typescript-best-practices" },
    ]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("suggest: an ignored skill stays ignored under its other spelling", () => {
  const dir = suggestRepo({}, { ignore: "pstack:blast-radius # already covered by the bound copy\n" });
  try {
    const { candidates, dropped } = suggestCandidates(dir, {}, {
      installed: new Set(["blast-radius", "pstack:blast-radius", "keep"]),
      describe: () => "A description.",
      resolve: () => ({ ok: true }),
    });
    assert.deepEqual(candidates.map((c) => c.name), ["keep"]);
    assert.deepEqual(dropped.ignored.sort(), ["blast-radius", "pstack:blast-radius"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("suggest: two names differing only in separator get different question ids", () => {
  const ids = (candidate, index) => Object.keys(suggestQuestions(candidate, index));
  const a = ids({ name: "pstack:blast-radius", description: "A." }, 0);
  const b = ids({ name: "pstack-blast-radius", description: "B." }, 1);
  assert.equal(a.some((id) => b.includes(id)), false);
});

test("suggest: the deny gate fails CLOSED on a role name that drifted", () => {
  assert.deepEqual(SUGGEST_ROLES.includes("supervisor"), false);
  for (const role of SUGGEST_ROLES) {
    assert.ok(ROLES[role], `SUGGEST_ROLES names "${role}", which roles.mjs does not have`);
    assert.ok(ROLES[role].permissions, `role "${role}" has no permissions block`);
  }
  assert.deepEqual([...SUGGEST_ROLES].sort(), Object.keys(ROLES).filter((r) => r !== "supervisor").sort());
});

test("suggest: a 429 is retried, a 400 is not, and an exhausted retry still throws", async () => {
  const call = (statuses) => {
    const seen = [];
    const fetchImpl = async () => {
      const status = statuses[seen.length] ?? 200;
      seen.push(status);
      return status === 200
        ? { ok: true, json: async () => ({ answers: {} }) }
        : { ok: false, status, statusText: "x", text: async () => "", headers: { get: () => null } };
    };
    return { seen, run: () => askJev({}, {}, { key: "k", fetchImpl, sleep: async () => {} }) };
  };
  const transient = call([429, 200]);
  await transient.run();
  assert.deepEqual(transient.seen, [429, 200]);

  const refused = call([400]);
  await assert.rejects(refused.run, /Jev answered 400/);
  assert.deepEqual(refused.seen, [400], "a 400 is the answer, not a blip — it must not be retried");

  const exhausted = call([429, 429, 429, 200]);
  await assert.rejects(exhausted.run, /Jev answered 429/);
  assert.equal(exhausted.seen.length, 3, "retries are bounded; an exhausted retry still fails the run");
});

test("suggest: the state names the real allowlist, not the word allowlist", () => {
  const dir = suggestRepo({});
  try {
    const withHosts = suggestState(dir, { roles: {
      verifier: { network: ["eu.infisical.com"] },
      implementer: { network: ["api.github.com", "eu.infisical.com"] },
    } });
    assert.match(withHosts.lane_limits, /api\.github\.com, eu\.infisical\.com/);
    assert.equal(/only an allowlist/.test(withHosts.lane_limits), false);
    assert.match(suggestState(dir, { roles: { verifier: {} } }).lane_limits, /no network access at all/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("lint: an enabled plugin that loads nothing is reported and fails the command", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-lint-plugins-"));
  try {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    mkdirSync(join(dir, ".afk-setup"), { recursive: true });
    writeFileSync(join(dir, ".claude", "settings.json"), JSON.stringify({
      enabledPlugins: { "never-installed@somewhere": true },
    }));
    writeFileSync(join(dir, ".afk-setup", "config.yaml"), "roles:\n  implementer:\n    always: []\n");
    const found = unloadablePlugins(dir);
    const mine = found.find((p) => p.name === "never-installed");
    assert.ok(mine, `expected never-installed in ${found.map((p) => p.name).join(", ")}`);
    assert.match(mine.reason, /not installed on this host/);
    const result = spawnSync(process.execPath, [join(import.meta.dirname, "stack.mjs"), "lint"],
      { cwd: dir, encoding: "utf8", env: { ...process.env, AFK_PROJECT_ROOT: dir } });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /never-installed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const CONFIG_WITH_COMMENTS = `# Top comment that must survive.
defaultChecks:
  - npm test
roles:
  implementer:
    # Why futari-design and not the v1 skill — a comment worth keeping.
    always: [coduo-implement]
    offer: [apple-hig, "pstack:blast-radius"]
    notes: "A note that must not move."
  verifier:
    always: [show-me]
    offer:
    - diagnosing-bugs
    - "pstack:show-me-your-work"
  fixer:
    always: [show-me]
`;

test("write: merges into offer, and every comment and other key is byte-identical", () => {
  const { text, applied, refused } = mergeOffers(CONFIG_WITH_COMMENTS, {
    implementer: ["graphify", "apple-hig", "pstack:new-one"],
    verifier: ["code-review"],
  });
  assert.match(text, /offer: \[apple-hig, "pstack:blast-radius", graphify, "pstack:new-one"\]/);
  assert.match(text, /^ {4}- code-review$/m);
  assert.equal((text.match(/apple-hig/g) ?? []).length, 1);
  assert.deepEqual(applied.find((a) => a.role === "implementer").added, ["graphify", "pstack:new-one"]);
  assert.deepEqual(refused, []);
  const stripOffer = (s) => s.split("\n")
    .filter((line) => !/^ {4}offer:/.test(line) && !/^ {4}- /.test(line)).join("\n");
  assert.equal(stripOffer(text), stripOffer(CONFIG_WITH_COMMENTS));
  assert.match(text, /# Top comment that must survive\./);
  assert.match(text, /# Why futari-design and not the v1 skill/);
  assert.match(text, /notes: "A note that must not move\."/);
});

test("write: never creates a role, and never invents an offer key", () => {
  const { text, applied, refused } = mergeOffers(CONFIG_WITH_COMMENTS, {
    ghost: ["anything"],
    fixer: ["diagnosing-bugs"],
  });
  assert.equal(text, CONFIG_WITH_COMMENTS, "a refusal writes nothing at all");
  assert.deepEqual(applied, []);
  assert.deepEqual(refused.map((r) => r.role).sort(), ["fixer", "ghost"]);
  assert.match(refused.find((r) => r.role === "ghost").reason, /no such role/);
  assert.match(refused.find((r) => r.role === "fixer").reason, /declares no `offer:` key/);
});

test("write: `always` and `notes` are never touched, whatever is proposed", () => {
  const { text } = mergeOffers(CONFIG_WITH_COMMENTS, { implementer: ["show-me"] });
  assert.match(text, /always: \[coduo-implement\]/);
  assert.equal(/always: \[coduo-implement, show-me\]/.test(text), false);
});

test("write: an ignore entry with no reason is refused, with the line number", () => {
  const dir = suggestRepo({}, { ignore: "cleanup # writes task documents\nprototype\n" });
  try {
    assert.throws(() => loadSuggestIgnore(dir), (error) =>
      /line 2: prototype/.test(error.message) && /A bare name gets re-litigated/.test(error.message));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
