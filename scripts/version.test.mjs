import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";

import { RUNNER_VERSION } from "./lib.mjs";
import { SPEC_VERSION } from "./epic-spec.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const afk = resolve(here, "..", "afk.mjs");
const afkCodex = resolve(here, "..", "afk-codex.mjs");
const claudeEnv = (() => {
  const env = { ...process.env };
  delete env.AFK_BACKEND;
  return env;
})();
const cli = (arg) => execFileSync(process.execPath, [afk, arg], { encoding: "utf8", env: claudeEnv });

test("RUNNER_VERSION is 2.x and SPEC_VERSION is untouched by it", () => {
  assert.match(RUNNER_VERSION, /^2\.\d+\.\d+$/);
  assert.equal(SPEC_VERSION, 1);
});

test("`afk version`, `--version` and `-v` all print both versions", () => {
  for (const arg of ["version", "--version", "-v"]) {
    const out = cli(arg);
    assert.match(out, new RegExp(`afk-claude ${RUNNER_VERSION.replace(/\./g, "\\.")}`), arg);
    assert.match(out, new RegExp(`epic spec version: ${SPEC_VERSION}\\b`), arg);
  }
});

test("`afk help` points at the version command and says the two differ", () => {
  const out = cli("help");
  assert.match(out, /^\s+version\s+Print this runner's version/m);
  assert.match(out, /the runner is 2\.x, the spec is still 1/);
});

test("`afk-codex --version` exits 0 and names the Codex executable", () => {
  for (const arg of ["version", "--version", "-v"]) {
    const out = execFileSync(process.execPath, [afkCodex, arg], { encoding: "utf8" });
    assert.match(out, new RegExp(`afk-codex ${RUNNER_VERSION.replace(/\./g, "\\.")}`), arg);
    assert.match(out, new RegExp(`epic spec version: ${SPEC_VERSION}\\b`), arg);
    assert.doesNotMatch(out, /afk-claude/, arg);
  }
});

test("`afk` with AFK_BACKEND=codex inherited resolves the Codex backend", () => {
  const out = execFileSync(process.execPath, [afk, "version"], {
    encoding: "utf8",
    env: { ...process.env, AFK_BACKEND: "codex" },
  });
  assert.match(out, new RegExp(`afk-codex ${RUNNER_VERSION.replace(/\./g, "\\.")}`));
  assert.doesNotMatch(out, /afk-claude/);
});
