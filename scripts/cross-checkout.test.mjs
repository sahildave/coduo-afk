import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runnerRoot } from "./lib.mjs";
import { buildSkillManifest, loadSkillManifest } from "./stack.mjs";

const MARKETPLACE = join(runnerRoot, "..", "coduo-agents-marketplace");
const skill = (name) => join(MARKETPLACE, "plugins", "authored", "skills", name, "SKILL.md");

test("the committed skill manifest is not stale", (t) => {
  const { manifest, unverified } = buildSkillManifest();
  const derivable = Object.keys(manifest.plugins).filter((p) => !unverified.includes(p));
  if (!derivable.length) {
    t.diagnostic("SKIPPED: no catalogue plugin is installed or checked out here.");
    return;
  }
  const committed = loadSkillManifest();
  for (const plugin of derivable) {
    assert.deepEqual(manifest.plugins[plugin].skills, committed.plugins?.[plugin]?.skills,
      `${plugin} has drifted — run \`afk stack manifest --write\``);
  }
});

test("no skill still routes setup through coduo-afk's deleted Phase S", (t) => {
  if (!existsSync(MARKETPLACE)) {
    t.diagnostic(`SKIPPED: no marketplace checkout at ${MARKETPLACE}.`);
    return;
  }
  for (const name of ["coduo-afk", "setup-coduo-agents"]) {
    const path = skill(name);
    if (!existsSync(path)) { t.diagnostic(`SKIPPED ${name}: not in this checkout.`); continue; }
    const text = readFileSync(path, "utf8");
    assert.ok(!/Phase S\b/.test(text), `${name} still names Phase S`);
  }
});

test("setup-coduo-agents is model-invocable, or nothing can delegate to it", (t) => {
  const path = skill("setup-coduo-agents");
  if (!existsSync(path)) {
    t.diagnostic("SKIPPED: setup-coduo-agents is not in this checkout.");
    return;
  }
  const front = readFileSync(path, "utf8").split("\n").slice(0, 12).join("\n");
  assert.ok(!/^disable-model-invocation:\s*true\s*$/m.test(front),
    "setup-coduo-agents is slash-only again — nothing can delegate to it");
});
