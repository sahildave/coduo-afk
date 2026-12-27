import assert from "node:assert/strict";
import test from "node:test";

import { isSecretScan, unpassedSecretScan } from "./secret-scan.mjs";

const red = (command, output = "") => ({ command, code: 1, output });
const green = (command, output = "") => ({ command, code: 0, output });

test("a check is a secret scan by its scanner or by its name", () => {
  for (const command of [
    "gitleaks detect --no-banner", "npx secretlint '**/*'", "trufflehog git file://.", "npm run secrets:scan", "pnpm scan:secrets",
    "scripts/secret-scan", "scripts/check-secrets.sh", "node scripts/scan-for-secrets.mjs", "npm run checkSecrets", "scripts/no-secrets",
    "git secrets --scan", "git-secrets --scan", "git secrets --scan-history",
  ]) assert.equal(isSecretScan(command), true, command);
});

test("a check that only mentions a secret is not a secret scan", () => {
  for (const command of [
    "node afk.mjs selftest", "npm test", "scripts/check", "npm run test:leaks", "npm run scan:licenses", "npm test -- secretary",
    "infisical run --domain=https://secrets.example.com -- npm test", "infisical run --domain=https://secrets.example.com -- npm run check",
  ]) assert.equal(isSecretScan(command), false, command);
});

test("a scanner's finding counts inside a wider check, and its all-clear does not", () => {
  for (const output of ["WRN leaks found: 2", "Found verified result", "ERROR: Potential secrets about to be committed to git repo!", "[ERROR] Matched one or more prohibited patterns"])
    assert.equal(unpassedSecretScan([red("npm run check", output)]), "npm run check", output);
  assert.equal(unpassedSecretScan([red("npm run check", "INF no leaks found\nnot ok 1 - adds")]), null);
  assert.equal(unpassedSecretScan([green("npm test", "ok 1 - prints leaks found: 2")]), null);
});

test("a scan that failed earlier holds until that same check passes", () => {
  assert.equal(unpassedSecretScan([red("npm test")], "gitleaks detect"), "gitleaks detect");
  assert.equal(unpassedSecretScan(undefined, "gitleaks detect"), "gitleaks detect");
  assert.equal(unpassedSecretScan([{ command: "gitleaks detect", skipped: true, code: null }], "gitleaks detect"), "gitleaks detect");
  assert.equal(unpassedSecretScan([green("gitleaks detect"), red("npm test")], "gitleaks detect"), null);
  assert.equal(unpassedSecretScan([red("npm test")]), null);
});
