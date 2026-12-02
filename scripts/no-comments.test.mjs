import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("no file has more comment lines than scripts/no-comments.baseline allows", () => {
  const run = spawnSync(fileURLToPath(new URL("./no-comments", import.meta.url)), { encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
