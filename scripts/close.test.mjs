import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { runAuto } from "./auto.mjs";
import { startThenStopBeforeBuilding, writeConfig } from "./test-helpers.mjs";
import { cli, gateDefault } from "./close.mjs";
import { fixerReportPath } from "./fixer.mjs";
import { verifierReportPath } from "./verifier.mjs";

const afk = fileURLToPath(new URL("../afk.mjs", import.meta.url));

const closedCheckout = (t, epicClose) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "afk-close-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeConfig(root, { defaultChecks: ["true"] });
  mkdirSync(join(root, ".afk"), { recursive: true });
  writeFileSync(join(root, ".afk", "state.json"), JSON.stringify({ epic: { id: "545" }, tasks: {}, epicClose: { lifecycle: "closed", ...epicClose } }));
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "gh"), "#!/bin/sh\necho 'gh: offline in this test' >&2\nexit 1\n", { mode: 0o755 });
  return root;
};
const redo = (root) => spawnSync(process.execPath, [afk, "close", "--redo", "545", "--repo=acme/app"], {
  cwd: root,
  encoding: "utf8",
  env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` },
});

const pass = (extra = {}) => ({ status: "ok", items: 3, distinct: 1, restating: 0, open: 2, noOp: 0, notQueued: 0, unknownNotQueued: 0, ranAt: "2026-10-12T02:00:00.000Z", ...extra });

test("a second closeout fix pass is refused, pointing at afk fate", (t) => {
  const root = closedCheckout(t, { verifier: { head: "a".repeat(40) }, fixer: pass() });
  const result = redo(root);
  assert.match(result.stdout, /CLOSE: epic 545 already had its closeout fix pass/);
  assert.match(result.stdout, /no second fix pass/);
  assert.match(result.stdout, /afk fate 545 <finding> --accepted\|--fixed\|--dropped/);
});

test("a fix pass recorded on an earlier redo counts too", (t) => {
  const root = closedCheckout(t, { fixer: null, redos: [{ fixer: pass({ ranAt: "2026-10-11T02:00:00.000Z" }) }] });
  const result = redo(root);
  assert.match(result.stdout, /already had its closeout fix pass .*2026-10-11/);
});

test("a closeout whose fixer had nothing to do has not had its fix pass", (t) => {
  const root = closedCheckout(t, { fixer: { status: "nothing_to_do", items: 0 } });
  const result = redo(root);
  assert.doesNotMatch(result.stdout, /fix pass/);
  assert.match(result.stdout + result.stderr, /gh: offline in this test|CLOSE:/);
});

test("S7: a redo after the fix pass re-reviews the head and runs no fixer", async (t) => {
  const first = "a".repeat(40);
  const second = "b".repeat(40);
  const fixer = pass();
  const root = closedCheckout(t, { verifier: { head: first, ranAt: "2026-10-12T01:00:00.000Z" }, fixer });
  mkdirSync(join(root, ".afk", "verifier", "545"), { recursive: true });
  writeFileSync(verifierReportPath(root, "545"), JSON.stringify({ version: 1, status: "ok", head: first, mustFix: ["old"], findings: [], criteria: [] }));
  mkdirSync(join(root, ".afk", "fixer", "545"), { recursive: true });
  writeFileSync(fixerReportPath(root, "545"), JSON.stringify({ version: 1, status: "ok", reviewHead: first, items: [] }));
  const fixerBefore = readFileSync(fixerReportPath(root, "545"), "utf8");
  const reviews = [];
  const gates = [];
  const tipGate = { status: "passed", head: second, checks: ["true"] };
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  let code;
  try {
    code = await cli(["--redo", "545", "--repo=acme/app"], root, {
      gate: async (args) => { gates.push(args); return tipGate; },
      loadEpic: async () => ({ dag: { epic: { id: "545", title: "x" }, branch: "feat/545", tasks: [] }, epicBody: "body", epicBase: "main" }),
      verify: async (args) => {
        reviews.push(args);
        const report = { version: 1, status: "ok", head: second, ranAt: "2026-10-13T01:00:00.000Z", summary: "", mustFix: ["new"], findings: [], criteria: [], skipped: [], seams: [], unwired: [] };
        writeFileSync(verifierReportPath(root, "545"), JSON.stringify(report));
        return report;
      },
      runAuto: async () => { throw new Error("a redo after the fix pass must not run the close, whose fixer would run"); },
    });
  } finally {
    console.log = log;
  }
  assert.equal(code, 0, lines.join("\n"));
  assert.equal(reviews.length, 1, "one review ran");
  assert.equal(reviews[0].baseBranch, "main");
  assert.equal(gates.length, 1, "the tip is gated before the re-review");
  assert.equal(gates[0].epicBase, "main", "the redo's gate gets the epic base");
  assert.deepEqual(reviews[0].gate, tipGate, "the re-review cites the tip gate");
  const close = JSON.parse(readFileSync(join(root, ".afk", "state.json"), "utf8")).epicClose;
  assert.equal(close.verifier.head, second);
  assert.equal(close.verifier.afterFixPass, true);
  assert.equal(close.redos.length, 1);
  assert.equal(close.redos[0].verifier.head, first, "the earlier review is kept");
  assert.equal(close.redos[0].reviewOnly, true);
  assert.deepEqual(close.fixer, fixer, "the pass's record stays, so the next redo is review-only too");
  assert.equal(readFileSync(fixerReportPath(root, "545"), "utf8"), fixerBefore, "no fixer ran");
  assert.match(lines.join("\n"), /re-reviewed .* 1 must-fix/);
});

test("the redo's default gate reads the epic's diff: a timeout in a test the epic added is not rerun (#77 review)", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "afk-close-gate-")));
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "afk-close-gate-runs-")));
  t.after(() => { rmSync(root, { recursive: true, force: true }); rmSync(scratch, { recursive: true, force: true }); });
  const git = (...args) => spawnSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".gitignore"), ".afk/\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "feat/80");
  mkdirSync(join(root, "e2e"));
  writeFileSync(join(root, "e2e", "board.spec.ts"), "// the epic's own test\n");
  git("add", ".");
  git("commit", "-qm", "the epic adds a test");
  const ran = join(scratch, "ran");
  const check = join(scratch, "e2e.sh");
  writeFileSync(check, [
    "#!/bin/sh",
    `echo run >> ${ran}`,
    "echo '  1) [chromium] \u203a e2e/board.spec.ts:12:3 \u203a a Board loads'",
    "echo '    Test timeout of 30000ms exceeded.'",
    "exit 1",
    "",
  ].join("\n"), { mode: 0o755 });
  const previous = process.env.AFK_GATE_LOCK_DIR;
  process.env.AFK_GATE_LOCK_DIR = join(scratch, "lock");
  t.after(() => { if (previous === undefined) delete process.env.AFK_GATE_LOCK_DIR; else process.env.AFK_GATE_LOCK_DIR = previous; });
  const state = {};
  const record = await gateDefault({ root, config: { baselineChecks: [check] }, number: "80", state, epicBase: "main" });
  assert.equal(record.status, "failed", JSON.stringify(record));
  assert.equal(record.failureReading?.classification, "ticket", "the epic's own test timing out is the epic's red");
  assert.equal(readFileSync(ran, "utf8").trim().split("\n").length, 1, "no rerun");
  assert.equal(state.gateReruns, undefined);
});

test("`afk close --redo` reads back the base a real run recorded when it started", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "afk-close-base-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => spawnSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".gitignore"), ".afk/\n");
  writeConfig(root, { defaultChecks: ["true"] });
  git("add", ".");
  git("commit", "-qm", "base");
  const state = await startThenStopBeforeBuilding(runAuto, { root, epicId: "545", epicBase: "trunk" });
  for (const task of Object.values(state.tasks)) task.lifecycle = "passed";
  state.epicClose.lifecycle = "closed";
  writeFileSync(join(root, ".afk", "state.json"), JSON.stringify(state));
  const started = [];
  const code = await cli(["--redo", "545", "--repo=acme/app"], root, {
    loadEpic: async () => ({ dag: { epic: { id: "545", title: "x" }, branch: "feat/545", tasks: [] }, epicBody: "body", title: "x" }),
    runAuto: async (args) => { started.push(args); return 0; },
  });
  assert.equal(code, 0);
  assert.deepEqual(started.map((args) => args.epicBase), ["trunk"]);
});
