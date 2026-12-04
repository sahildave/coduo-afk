import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const trackedAgentsFiles = () =>
  execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" })
    .split("\0")
    .filter((path) => path === "AGENTS.md" || path.endsWith("/AGENTS.md"));

test("every tracked AGENTS.md has a sibling CLAUDE.md that imports it, because Claude Code loads only CLAUDE.md", () => {
  const agentsFiles = trackedAgentsFiles();
  assert.ok(agentsFiles.length > 0, "the root AGENTS.md is tracked");
  for (const agentsPath of agentsFiles) {
    const claudePath = join(repoRoot, dirname(agentsPath), "CLAUDE.md");
    let claudeLines;
    try {
      claudeLines = readFileSync(claudePath, "utf8").split("\n").map((line) => line.trim());
    } catch {
      assert.fail(`${agentsPath} has no CLAUDE.md beside it; add one containing the line @AGENTS.md`);
    }
    assert.ok(claudeLines.includes("@AGENTS.md"), `${claudePath} does not contain the line @AGENTS.md`);
  }
});
