import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const PORT_FROM_PID = /\d{4,5}\s*\+\s*\(?\s*process\.pid|process\.pid\s*%\s*\d+\s*\)?\s*\+\s*\d{4,5}/;
const here = new URL("./", import.meta.url);

test("no test computes its port from process.pid, which another process may already hold", () => {
  const fixture = ["44000 + (process", "pid % 1000)"].join(".");
  assert.match(fixture, PORT_FROM_PID);
  const suites = readdirSync(here).filter((name) => name === "selftest.mjs" || name.endsWith(".test.mjs"));
  assert.ok(suites.includes("selftest.mjs"));
  const offenders = suites.filter((name) => PORT_FROM_PID.test(readFileSync(new URL(name, here), "utf8")));
  assert.deepEqual(offenders, [], "take the port from freePort() in scripts/free-port.mjs");
});
