import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  rmSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fixture, ghRepoRoute, readConfig, restPull, writeConfig } from "./test-helpers.mjs";
import {
  acceptedGateIds,
  ensureEpicClose,
  epicCloseSummary,
  epicOutcome,
  outstandingGates,
  recordGateAcceptance,
  supervisorAdvice,
  supervisorRecord,
} from "./scheduler.mjs";
import {
  SUPERVISOR_LOG_MAX,
  appendSupervisorObservation,
  normalizeDag,
  renderCloseout,
  renderStageHeader,
  runAuto,
  salvageLines,
} from "./auto.mjs";
import { freePort } from "./free-port.mjs";
import { recordGateWait } from "./gate-lock.mjs";
import { fixerItems, normalizeFixerReport, reopenSetAsideReport, reviewItemsForOwner } from "./fixer.mjs";
import { supervisorEvidence } from "./supervisor.mjs";

process.setMaxListeners(60);

const dagOf = (...tasks) => ({
  epic: { id: "203", title: "Stripe subscriptions" },
  branch: "feat/203-stripe",
  tasks,
});
const task = (id, extra = {}) => ({
  id,
  title: `task ${id}`,
  dependsOn: [],
  checks: ["true"],
  allowedPaths: ["**"],
  ...extra,
});
const stateOf = (lifecycles, epicClose = undefined) => ({
  tasks: Object.fromEntries(
    Object.entries(lifecycles).map(([id, lifecycle]) => [id, { lifecycle }]),
  ),
  ...(epicClose ? { epicClose } : {}),
});

test("an epic with every task passed and no gate is complete", () => {
  const dag = dagOf(task("204"), task("205"));
  assert.equal(epicOutcome(dag, stateOf({ 204: "passed", 205: "passed" })).status, "complete");
});

test("the complete reason claims accepted gates only when the epic had gates", () => {
  const plain = epicOutcome(dagOf(task("204")), stateOf({ 204: "passed" }));
  assert.equal(plain.status, "complete");
  assert.doesNotMatch(plain.reason, /gate/);
  const gated = epicOutcome(dagOf(task("211", { gateAfter: true })), (() => {
    const state = stateOf({ 211: "passed" });
    recordGateAcceptance(state, { dag: dagOf(task("211", { gateAfter: true })), id: "211" });
    return state;
  })());
  assert.match(gated.reason, /every gate was accepted/);
});

test("the closeout outcome line carries the verifier recommendation", () => {
  const state = closedState();
  state.epicClose.verifier = { recommendation: "must-fix" };
  const markdown = renderCloseout(dagOf(task("204")), state, null);
  assert.match(markdown, /Outcome: `completed_with_findings`\*\* — .*recommends `must-fix`/);
});

test("the closeout names the checklist items each builder left open", () => {
  const state = {
    ...stateOf({ 204: "passed", 205: "passed", 206: "failed" }),
    epicClose: {
      ...closedState().epicClose,
      unpassedLanes: [{ taskId: "206", lifecycle: "failed", branch: "afk/task-206", stage: "builder", attempt: 2, checks: [], openChecklistItems: ["Wire the button"] }],
    },
  };
  state.tasks["204"].taskVerification = { openChecklistItems: ["Capture the teeth evidence", "Self-check"] };
  state.tasks["205"].taskVerification = {};
  state.tasks["206"].taskVerification = { openChecklistItems: ["left by an older attempt"] };
  const dag = dagOf(task("204"), task("205"), task("206"));
  const markdown = renderCloseout(dag, state, null);
  const section = markdown.slice(markdown.indexOf("## Checklist items left open")).split("\n## ")[0];
  assert.match(section, /- \*\*204\*\*.*\n  - Capture the teeth evidence\n  - Self-check\n- \*\*206\*\*.*\n  - Wire the button/);
  assert.doesNotMatch(section, /205|older attempt/);
  assert.doesNotMatch(renderCloseout(dagOf(task("204")), closedState(), null), /left open/);
});

test("the closeout totals the gate waits, and says nothing under a minute", () => {
  const waited = (...waits) => {
    const state = closedState();
    for (const wait of waits) recordGateWait(state, wait);
    return renderCloseout(dagOf(task("204")), state, null);
  };
  assert.match(waited({ lockWaitS: 100 }, { lockWaitS: 200 }), /^Gate waits: lock 300s over 2 gates, quiet host 0s$/m);
  assert.match(waited({ lockWaitS: 40, quietWaitS: 20 }, { lockWaitS: 0, quietWaitS: 0 }), /^Gate waits: lock 40s over 1 gate, quiet host 20s$/m);
  assert.equal(waited({ lockWaitS: 40, quietWaitS: 19 }), waited(), "59s of waiting leaves the closeout as it was");
});

test("a passed `gate: after` task holds the epic at awaiting_acceptance", () => {
  const dag = dagOf(task("204"), task("211", { gateAfter: true, dependsOn: ["204"] }));
  const state = stateOf({ 204: "passed", 211: "passed" });
  const outcome = epicOutcome(dag, state);
  assert.equal(outcome.status, "awaiting_acceptance");
  assert.deepEqual(outcome.awaiting, ["211"]);
  assert.deepEqual(outstandingGates(dag, state), ["211"]);
});

test("a human's acceptance releases the gate and the epic completes", () => {
  const dag = dagOf(task("211", { gateAfter: true }));
  const state = stateOf({ 211: "passed" });
  assert.deepEqual(recordGateAcceptance(state, { dag, id: "211" }), { ok: true, already: false });
  assert.equal(epicOutcome(dag, state).status, "complete");
  assert.deepEqual(recordGateAcceptance(state, { dag, id: 211 }), { ok: true, already: true });
  assert.equal(Object.keys(state.epicClose.acceptances).length, 1);
});

test("a terminally failed task ends the epic incomplete, naming what did not pass", () => {
  const dag = dagOf(task("204"), task("205"), task("206"));
  const outcome = epicOutcome(dag, stateOf({ 204: "passed", 205: "failed", 206: "blocked" }));
  assert.equal(outcome.status, "incomplete");
  assert.deepEqual(outcome.failed, ["205", "206"]);
  assert.match(outcome.reason, /205, 206 did not pass/);
});

test("an integration_failed task also ends the epic incomplete", () => {
  const dag = dagOf(task("204"));
  assert.equal(epicOutcome(dag, stateOf({ 204: "integration_failed" })).status, "incomplete");
});

test("an unreleased `gate: before` leaves the epic open, not ended", () => {
  const dag = dagOf(task("204", { humanGated: true }), task("205", { dependsOn: ["204"] }));
  const open = epicOutcome(dag, stateOf({ 204: "pending", 205: "pending" }));
  assert.equal(open.status, "in_progress");
  assert.deepEqual(open.pending, ["204", "205"]);
  assert.equal(epicOutcome(dagOf(task("204")), stateOf({ 204: "infra_failed" })).status, "in_progress");
});

test("work in flight is never judged as an outcome", () => {
  const dag = dagOf(task("204"), task("205"));
  for (const lifecycle of ["running", "ready_to_integrate", "integrating"]) {
    assert.equal(
      epicOutcome(dag, stateOf({ 204: lifecycle, 205: "failed" })).status,
      "in_progress",
      `${lifecycle} must outrank a sibling failure`,
    );
  }
});

test("a gate cannot be accepted before the work it gates has passed", () => {
  const dag = dagOf(task("211", { gateAfter: true }));
  for (const lifecycle of ["pending", "running", "ready_to_integrate", "failed"]) {
    const state = stateOf({ 211: lifecycle });
    const outcome = recordGateAcceptance(state, { dag, id: "211" });
    assert.equal(outcome.ok, false);
    assert.match(outcome.reason, /not passed/);
    assert.equal(state.epicClose, undefined, "a refused acceptance writes nothing");
  }
});

test("only a `gate: after` task in this epic can be accepted at all", () => {
  const dag = dagOf(task("204"));
  assert.match(recordGateAcceptance(stateOf({ 204: "passed" }), { dag, id: "204" }).reason, /not `gate: after`/);
  assert.match(recordGateAcceptance(stateOf({ 204: "passed" }), { dag, id: "999" }).reason, /not in this epic/);
});

test("an acceptance that did not come from recordGateAcceptance grants nothing", () => {
  const dag = dagOf(task("211", { gateAfter: true }));
  const forgeries = [
    { 211: { at: "2026-08-18T00:00:00Z", by: "agent" } },
    { 211: { at: "2026-08-18T00:00:00Z", by: "implementer-211" } },
    { 211: { by: "human" } },
    { 211: true },
    { 204: { at: "2026-08-18T00:00:00Z", by: "human" } },
  ];
  for (const acceptances of forgeries) {
    const state = stateOf({ 211: "passed" }, { acceptances });
    assert.deepEqual(acceptedGateIds(dag, state), [], JSON.stringify(acceptances));
    assert.equal(epicOutcome(dag, state).status, "awaiting_acceptance");
  }
});

test("an acceptance stops counting if the task leaves passed", () => {
  const dag = dagOf(task("211", { gateAfter: true }));
  const state = stateOf({ 211: "passed" });
  recordGateAcceptance(state, { dag, id: "211" });
  state.tasks["211"].lifecycle = "pending";
  assert.deepEqual(acceptedGateIds(dag, state), []);
});

test("`gate: after` survives the DAG boundary and the recorded graph shape", () => {
  const normalized = normalizeDag(
    { tasks: [{ id: 211, gateAfter: true }, { id: 204 }] },
    { defaultChecks: ["true"] },
  );
  assert.equal(normalized.tasks[0].gateAfter, true);
  assert.equal("gateAfter" in normalized.tasks[1], false);
});


const fakeClaude = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-close-bin-"));
  const fake = join(bin, "claude");
  writeFileSync(fake, "#!/bin/sh\nexit 0\n");
  chmodSync(fake, 0o755);
  return bin;
})();

const makeRepo = (tasks, taskState, epicClose = undefined) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "afk-epic-close-")));
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  assert.equal(git("init", "-b", "main").status, 0);
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, ".gitignore"), ".afk/\n");
  writeConfig(
    repo,
    ({ maxParallel: 1, defaultChecks: ["true"], baselineChecks: [] }),
  );
  writeFileSync(join(repo, "docs", "progress.md"), "# Progress\n");
  git("add", ".");
  git("commit", "-m", "base");
  mkdirSync(join(repo, ".afk"), { recursive: true });
  writeFileSync(
    join(repo, ".afk", "state.json"),
    JSON.stringify({
      version: 1,
      orchestratorPid: null,
      startedAt: "2026-08-18T00:00:00.000Z",
      activeWorkers: {},
      integrationQueue: [],
      activeIntegrator: null,
      tasks: Object.fromEntries(
        Object.entries(taskState).map(([id, lifecycle]) => [
          id,
          { lifecycle, builderAttempt: 1, integrationAttempt: 1 },
        ]),
      ),
      ...(epicClose ? { epicClose } : {}),
    }),
  );
  return { repo, dag: dagOf(...tasks) };
};

const readState = (repo) => JSON.parse(readFileSync(join(repo, ".afk", "state.json"), "utf8"));

const stateBelongsToEpic = (repo, id) => {
  const path = join(repo, ".afk", "state.json");
  const state = JSON.parse(readFileSync(path, "utf8"));
  state.epic = { id, title: `Epic ${id}` };
  writeFileSync(path, JSON.stringify(state, null, 2));
};

const report = (extra = {}) => ({
  version: 1,
  status: "ok",
  summary: "It shipped.",
  criteria: [],
  findings: [],
  mustFix: [],
  problems: [],
  ranAt: "2026-08-18T01:00:00.000Z",
  branch: "feat/203-stripe",
  baseBranch: "main",
  artifacts: { report: "/tmp/report.json" },
  ...extra,
});

const headOf = (root) =>
  spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();

const close = async ({ repo, dag, bin = fakeClaude, ...rest }) => {
  const previousPath = process.env.PATH;
  const previousPort = process.env.PORT;
  process.env.PATH = `${bin}:${previousPath}`;
  process.env.PORT = String(await freePort());
  try {
    return await runAuto({
      config: readConfig(repo),
      dag,
      root: repo,
      interactive: false,
      ...rest,
    });
  } finally {
    process.env.PATH = previousPath;
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
  }
};

test("a closed epic is archived, not treated as the next epic changing shape", async () => {
  const { repo } = makeRepo([task("204")], { 204: "passed" }, {
    lifecycle: "closed",
    outcome: "completed",
    reason: "every task passed",
    closedAt: "2026-08-18T00:00:00.000Z",
    acceptances: {},
  });
  stateBelongsToEpic(repo, "203");
  const next = { ...dagOf(task("301")), epic: { id: "300", title: "The next epic" } };
  const code = await close({
    repo,
    dag: next,
    verify: async () => report(),
    commentOnEpic: () => ({ status: 0 }),
  });
  assert.equal(code, 0, "a finished epic must not block the next one");
  const archived = JSON.parse(
    readFileSync(join(repo, ".afk", "archive", "epic-203", "state.json"), "utf8"),
  );
  assert.equal(archived.epicClose.outcome, "completed");
  assert.deepEqual(Object.keys(archived.tasks), ["204"]);
  const state = readState(repo);
  assert.deepEqual(Object.keys(state.tasks), ["301"]);
  assert.equal(state.epic.id, "300");
  rmSync(repo, { recursive: true, force: true });
});

test("an epic still open in the checkout refuses the next one by name", async () => {
  const { repo } = makeRepo([task("204")], { 204: "running" });
  stateBelongsToEpic(repo, "203");
  const code = await close({
    repo,
    dag: { ...dagOf(task("301")), epic: { id: "300", title: "The next epic" } },
    verify: async () => report(),
    commentOnEpic: () => ({ status: 0 }),
  });
  assert.equal(code, 1);
  assert.equal(existsSync(join(repo, ".afk", "epics")), false);
  assert.deepEqual(Object.keys(readState(repo).tasks), ["204"]);
  rmSync(repo, { recursive: true, force: true });
});

test("a run whose gates are unreleased parks at awaiting_acceptance, reviewed before the human accepts", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("211", { gateAfter: true, dependsOn: ["204"] })],
    { 204: "passed", 211: "passed" },
  );
  stateBelongsToEpic(repo, "203");
  let verifierCalls = 0;
  const code = await close({
    repo,
    dag,
    verify: async () => {
      verifierCalls += 1;
      return report();
    },
    commentOnEpic: () => ({ status: 0 }),
  });
  assert.equal(code, 0);
  assert.equal(verifierCalls, 1, "the human must be able to read the review before accepting");
  const state = readState(repo);
  assert.equal(state.epicClose.lifecycle, "awaiting_acceptance");
  assert.equal(state.epicClose.outcome, null, "the review cannot close an epic");
  assert.equal(state.epicClose.verifier.recommendation, "clean");
  assert.deepEqual(state.epicClose.verifier.outstanding, ["211 awaits human acceptance"]);
  assert.match(state.epicClose.reason, /211/);
  assert.equal(existsSync(join(repo, ".afk", "epic-close", "203", "closeout.md")), false);
});

test("--accept releases the gate, closes the epic, and is idempotent on a restart", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("211", { gateAfter: true, dependsOn: ["204"] })],
    { 204: "passed", 211: "passed" },
  );
  let verifierCalls = 0;
  let comments = 0;
  const hooks = {
    verify: async ({ root }) => {
      verifierCalls += 1;
      return report({ head: headOf(root) });
    },
    commentOnEpic: () => {
      comments += 1;
      return { status: 0 };
    },
  };
  assert.equal(await close({ repo, dag, ...hooks }), 0);
  assert.equal(await close({ repo, dag, accept: ["211"], ...hooks }), 0);
  const closed = readState(repo);
  assert.equal(closed.epicClose.lifecycle, "closed");
  assert.equal(closed.epicClose.outcome, "completed");
  assert.equal(closed.epicClose.acceptances["211"].by, "human");
  assert.equal(closed.epicClose.verifier.recommendation, "clean");
  assert.equal(closed.epicClose.closeout.issueCommentedAt !== null, true);
  const closeout = readFileSync(closed.epicClose.closeout.path, "utf8");
  assert.match(closeout, /Outcome: `completed`/);
  assert.match(closeout, /211 accepted/);
  assert.match(closeout, /## Verifier/);
  assert.match(
    readFileSync(join(repo, ".afk", "epic-close", "203", "issue-comment.md"), "utf8"),
    /<!-- afk:closeout:203 -->/,
  );

  assert.equal(await close({ repo, dag, ...hooks }), 0);
  assert.equal(verifierCalls, 2);
  assert.equal(comments, 1);
  const again = readState(repo);
  assert.equal(again.epicClose.closedAt, closed.epicClose.closedAt);
  assert.equal(
    readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8").includes("epic already closed"),
    true,
  );
});

test("--accept is refused until a closeout review has read the branch head (#145)", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("211", { gateAfter: true, dependsOn: ["204"] })],
    { 204: "passed", 211: "passed" },
  );
  const commentOnEpic = () => ({ status: 0 });
  assert.equal(await close({ repo, dag, accept: ["211"], verify: async () => report(), commentOnEpic }), 1);
  assert.equal(readState(repo).epicClose?.acceptances?.["211"], undefined);

  const stale = "0".repeat(40);
  assert.equal(await close({ repo, dag, verify: async () => report({ head: stale }), commentOnEpic }), 0);
  assert.equal(readState(repo).epicClose.verifier.head, stale);
  assert.equal(await close({ repo, dag, accept: ["211"], verify: async () => report({ head: stale }), commentOnEpic }), 1);
  const state = readState(repo);
  assert.equal(state.epicClose.acceptances?.["211"], undefined, "a sign-off over a stale review was recorded");
  assert.equal(state.epicClose.lifecycle, "awaiting_acceptance");
  assert.match(
    readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"),
    /cannot accept 211 — the newest closeout review \(.*\) read 000000000000, and the branch head [0-9a-f]{12} has more than the runner's status commits on top of it\..*add --force/,
  );
});

const writingVerifier = (make) => {
  const verify = async ({ root }) => {
    verify.calls += 1;
    const made = report({
      head: headOf(root),
      ranAt: `2026-08-18T0${verify.calls}:00:00.000Z`,
      ...make(verify.calls),
    });
    mkdirSync(join(root, ".afk", "verifier", "203"), { recursive: true });
    writeFileSync(join(root, ".afk", "verifier", "203", "report.json"), JSON.stringify(made));
    return made;
  };
  verify.calls = 0;
  return verify;
};

const mustFixSaying = (...blockers) => () => ({ mustFix: blockers });
const gateSupervisor = (calls) => ({
  onGateReached: async (context) => { calls.push(context); return null; },
});

test("a must-fix review after a forced acceptance puts the gate back and says so (#145)", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("211", { gateAfter: true, dependsOn: ["204"] })],
    { 204: "passed", 211: "passed" },
  );
  const commentOnEpic = () => ({ status: 0 });
  assert.equal(await close({ repo, dag, verify: async () => report({ head: "0".repeat(40) }), commentOnEpic }), 0);
  const gates = [];
  const verify = writingVerifier(mustFixSaying("the export still carries raw emails"));
  assert.equal(await close({ repo, dag, accept: ["211"], acceptForce: true, verify, commentOnEpic, supervisor: gateSupervisor(gates) }), 0);
  const state = readState(repo);
  assert.equal(state.epicClose.lifecycle, "awaiting_acceptance", "a must-fix after the sign-off closed the epic");
  assert.equal(state.epicClose.acceptances?.["211"], undefined);
  assert.deepEqual(state.epicClose.voidedAcceptances.map((a) => [a.id, a.by]), [["211", "human"]]);
  assert.equal(state.tasks["211"].lifecycle, "awaiting_acceptance");
  assert.equal(existsSync(join(repo, ".afk", "epic-close", "203", "closeout.md")), false);
  assert.match(
    readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"),
    /it is not the review gate\(s\) 211 were accepted over\. They are back to awaiting_acceptance/,
  );
  assert.deepEqual(gates.map((g) => [g.gate, g.taskIds]), [["after", ["211"]]]);
});

test("accepting over a must-fix review closes with findings when only status commits follow, without a re-review (#145)", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("211", { gateAfter: true, dependsOn: ["204"] })],
    { 204: "passed", 211: "passed" },
  );
  const commentOnEpic = () => ({ status: 0 });
  const verify = writingVerifier(mustFixSaying("blocker A"));
  assert.equal(await close({ repo, dag, verify, commentOnEpic }), 0);
  const parkedAt = headOf(repo);
  assert.equal(await close({ repo, dag, accept: ["211"], verify, commentOnEpic }), 0);
  assert.notEqual(headOf(repo), parkedAt, "fixture precondition: the acceptance committed its status row");
  assert.equal(verify.calls, 1, "the close re-ran a review only status commits separate from the head");
  const state = readState(repo);
  assert.equal(state.epicClose.lifecycle, "closed");
  assert.equal(state.epicClose.outcome, "completed_with_findings");
  assert.equal(state.epicClose.acceptances["211"].review.ranAt, "2026-08-18T01:00:00.000Z");
  assert.match(readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"), /using it rather than re-running it/);
});

test("a real commit after an acceptance over must-fix, then a new blocker at close, reopens the gate once (#145)", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("211", { gateAfter: true, dependsOn: ["204"] })],
    { 204: "passed", 211: "passed" },
  );
  const commentOnEpic = () => ({ status: 0 });
  const verify = writingVerifier((n) => ({ mustFix: [n === 1 ? "blocker A" : "blocker B"] }));
  assert.equal(await close({ repo, dag, verify, commentOnEpic }), 0);
  const path = join(repo, ".afk", "state.json");
  const seeded = JSON.parse(readFileSync(path, "utf8"));
  const reviewA = seeded.epicClose.verifier;
  seeded.epicClose.acceptances = { 211: {
    at: "2026-08-18T02:00:00.000Z", by: "human", note: null,
    review: { head: reviewA.head, ranAt: reviewA.ranAt, recommendation: "must-fix" },
  } };
  seeded.tasks["211"].lifecycle = "passed";
  writeFileSync(path, JSON.stringify(seeded, null, 2));
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "export.js"), "export const rows = [];\n");
  spawnSync("git", ["add", "."], { cwd: repo });
  spawnSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", "commit", "-qm", "another lane landed"], { cwd: repo });

  const gates = [];
  assert.equal(await close({ repo, dag, verify, commentOnEpic, supervisor: gateSupervisor(gates) }), 0);
  assert.equal(verify.calls, 2, "a real commit since review A, so the close reviewed again");
  let state = readState(repo);
  assert.equal(state.epicClose.lifecycle, "awaiting_acceptance", "must-fix(B) closed over an acceptance of must-fix(A)");
  assert.equal(state.epicClose.acceptances?.["211"], undefined);
  assert.deepEqual(gates.map((g) => g.taskIds), [["211"]]);

  assert.equal(await close({ repo, dag, verify, commentOnEpic }), 0);
  assert.equal(await close({ repo, dag, accept: ["211"], verify, commentOnEpic }), 0);
  assert.equal(verify.calls, 2, "no review after B");
  state = readState(repo);
  assert.equal(state.epicClose.lifecycle, "closed");
  assert.equal(state.epicClose.outcome, "completed_with_findings");
});

test("parking at awaiting_acceptance and closing both reap the integrator pane, once", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("211", { gateAfter: true, dependsOn: ["204"] })],
    { 204: "passed", 211: "passed" },
  );
  const bin = mkdtempSync(join(tmpdir(), "afk-close-herdr-"));
  const log = join(bin, "herdr.log");
  writeFileSync(
    join(bin, "herdr"),
    `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n');
process.stdout.write('{"result":{"type":"ok"}}');
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(repo, ".afk", "herdr.json"),
    JSON.stringify({ parentWorkspaceId: "wP9", parentPaneId: "wP9:p1", tasks: {} }),
  );
  const hooks = { verify: async ({ root }) => report({ head: headOf(root) }), commentOnEpic: () => ({ status: 0 }) };
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  try {
    assert.equal(await close({ repo, dag, ...hooks }), 0);
    assert.equal(readState(repo).epicClose.lifecycle, "awaiting_acceptance");
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), [
      "agent send-keys wP9:p1 ctrl+c",
      "agent send-keys wP9:p1 ctrl+c",
      "workspace close wP9",
    ]);
    assert.equal(existsSync(join(repo, ".afk", "herdr.json")), false);
    assert.match(
      readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"),
      /herdr: closed 1 pane\(s\), 1 workspace\(s\)/,
    );

    assert.equal(await close({ repo, dag, accept: ["211"], ...hooks }), 0);
    assert.equal(readState(repo).epicClose.lifecycle, "closed");
    assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 3);
  } finally {
    process.env.PATH = previous;
  }
});

test("a must-fix review closes the epic with findings; it can neither complete nor block one", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  const code = await close({
    repo,
    dag,
    verify: async () => report({ mustFix: ["restore the webhook signature check"] }),
    commentOnEpic: () => ({ status: 0 }),
  });
  assert.equal(code, 0);
  const state = readState(repo);
  assert.equal(state.epicClose.lifecycle, "closed");
  assert.equal(state.epicClose.outcome, "completed_with_findings");
  assert.equal(state.epicClose.verifier.recommendation, "must-fix");
});

test("a reused closeout review does not re-log the model switch its first run already logged", async () => {
  const switched = { started: "claude-opus-5-5", observed: { "claude-opus-4-6": 3 }, status: "switched" };
  const logOf = async (extra) => {
    const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
    assert.equal(
      await close({ repo, dag, verify: async () => report({ modelCheck: switched, ...extra }), commentOnEpic: () => ({ status: 0 }) }),
      0,
    );
    return readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");
  };
  assert.match(await logOf({}), /MODEL SWITCH — closeout verifier started on claude-opus-5-5, later replies came from claude-opus-4-6 ×3/);
  assert.doesNotMatch(await logOf({ reused: true }), /MODEL SWITCH/);
});

test("an unavailable verifier still closes the epic, and says it did not run", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  assert.equal(
    await close({
      repo,
      dag,
      verify: async () => {
        throw new Error("no claude login");
      },
      commentOnEpic: () => ({ status: 0 }),
    }),
    0,
  );
  const state = readState(repo);
  assert.equal(state.epicClose.outcome, "completed");
  assert.match(state.epicClose.verifier.skipped, /no claude login/);
  assert.match(readFileSync(state.epicClose.closeout.path, "utf8"), /Did not run/);
});

test("a failed task closes the epic incomplete and STILL gets its review", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("205", { dependsOn: ["204"] })],
    { 204: "failed", 205: "blocked" },
  );
  stateBelongsToEpic(repo, "203");
  let verifierCalls = 0;
  let sawOutstanding = null;
  assert.equal(
    await close({
      repo,
      dag,
      verify: async ({ outstanding }) => {
        verifierCalls += 1;
        sawOutstanding = outstanding;
        return report({ outstanding });
      },
      commentOnEpic: () => ({ status: 0 }),
    }),
    0,
  );
  assert.equal(verifierCalls, 1);
  assert.deepEqual(sawOutstanding, ["204 did not pass", "205 did not pass"]);
  const state = readState(repo);
  assert.equal(state.epicClose.outcome, "incomplete");
  assert.equal(state.epicClose.verifier.recommendation, "clean");
  assert.match(state.epicClose.reason, /204, 205 did not pass/);
  assert.match(
    readFileSync(state.epicClose.closeout.path, "utf8"),
    /Reviewed an epic that had stopped short/,
  );
});

const publishingGh = () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-close-gh-"));
  const calls = join(dir, "calls.jsonl");
  const pull = restPull({ number: 77, headRefOid: "0".repeat(40) });
  writeFileSync(join(dir, "gh"), [
    "#!/usr/bin/env node",
    "const fs = require('node:fs');",
    "const args = process.argv.slice(2);",
    `const pull = ${JSON.stringify(pull)};`,
    "const file = args.find((arg) => arg.startsWith('body=@'));",
    "if (file) {",
    `  fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ method: args[2], path: args[3], body: fs.readFileSync(file.slice(6), 'utf8') }) + '\\n');`,
    "  console.log('https://github.com/owner/close/issues/1#issuecomment-1');",
    "} else if (args[1] === 'repos/{owner}/{repo}') console.log('owner/close');",
    "else if (/\\/pulls\\?/.test(args[1])) console.log(JSON.stringify([pull]));",
    "else if (/\\/pulls\\/77$/.test(args[1])) console.log(JSON.stringify(pull));",
    "else if (/\\/comments\\?/.test(args[1])) console.log('[]');",
    "else process.exit(1);",
  ].join("\n"), { mode: 0o755 });
  writeFileSync(join(dir, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const published = () => readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return { bin: dir, published };
};

const publishCloseout = async (tasks, lifecycles) => {
  const { repo, dag } = makeRepo(tasks, lifecycles);
  stateBelongsToEpic(repo, "203");
  spawnSync("git", ["branch", dag.branch], { cwd: repo });
  const { bin, published } = publishingGh();
  const verify = async ({ root, outstanding }) => report({ head: headOf(root), findings: minorFindings, outstanding });
  assert.equal(await close({ repo, dag, bin, verify }), 0);
  const all = published();
  const last = (path, marker) => all.filter((call) => call.path === `repos/${path}` && call.body.includes(marker)).at(-1)?.body;
  return {
    prBody: last("owner/close/pulls/77", "afk:epic-pr 203"),
    prComment: last("owner/close/issues/77/comments", "afk:run-account:203"),
    epicComment: last("{owner}/{repo}/issues/203/comments", "afk:closeout:203"),
    minorsComment: last("{owner}/{repo}/issues/203/comments", "afk:minors:203"),
  };
};

test("a closeout of a blocked DAG is published only as provisional, naming the unfinished tasks (#21)", async () => {
  const posts = await publishCloseout(
    [task("321"), task("325"), task("322", { dependsOn: ["325"] }), task("323")],
    { 321: "passed", 325: "integration_failed", 322: "pending", 323: "no-op" },
  );
  for (const [where, body] of Object.entries(posts)) {
    assert.ok(body, `${where} was published`);
    const notice = body.split("\n").find((line) => line.includes("**Provisional closeout.**"));
    assert.ok(notice, `${where} is not labelled provisional`);
    assert.match(notice, /325 \(`integration_failed`\), 322 \(`blocked`\)/, where);
    assert.doesNotMatch(notice, /\b32[13]\b/, `${where} names only unfinished tasks`);
    assert.ok(body.indexOf(notice) < 700, `${where} carries the label at the top`);
  }
});

test("a closeout of a finished DAG is not labelled provisional (#21)", async () => {
  const posts = await publishCloseout([task("321"), task("323")], { 321: "passed", 323: "no-op" });
  for (const [where, body] of Object.entries(posts)) {
    assert.ok(body, `${where} was published`);
    assert.doesNotMatch(body, /provisional/i, where);
  }
});

test("a failed GitHub comment is a warning, never a halt", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  assert.equal(
    await close({
      repo,
      dag,
      verify: async () => report(),
      commentOnEpic: () => ({ status: 1, stderr: "gh: could not resolve to an Issue" }),
    }),
    0,
  );
  const state = readState(repo);
  assert.equal(state.epicClose.lifecycle, "closed");
  assert.equal(state.epicClose.closeout.issueCommentedAt, null);
  assert.match(state.epicClose.closeout.issueCommentError, /could not resolve/);
});

test("resetting a task reopens a closed epic instead of leaving it terminal", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("205", { humanGated: true })],
    { 204: "passed", 205: "passed" },
  );
  const hooks = { verify: async () => report(), commentOnEpic: () => ({ status: 0 }) };
  await close({ repo, dag, ...hooks });
  const closed = readState(repo);
  assert.equal(closed.epicClose.outcome, "completed");

  const reset = readState(repo);
  reset.tasks["205"].lifecycle = "pending";
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify(reset));
  assert.equal(await close({ repo, dag, ...hooks }), 0);
  const reopened = readState(repo);
  assert.equal(reopened.epicClose.lifecycle, "open");
  assert.equal(reopened.epicClose.outcome, null);
  assert.equal(reopened.epicClose.history.length, 1);
  assert.equal(reopened.epicClose.history[0].outcome, "completed");
  assert.equal(reopened.epicClose.history[0].closedAt, closed.epicClose.closedAt);
});

test("reopening clears the whole tail of the previous close, not half of it", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("205", { humanGated: true })],
    { 204: "passed", 205: "passed" },
  );
  const hooks = { verify: async () => report(), commentOnEpic: () => ({ status: 0 }) };
  await close({ repo, dag, ...hooks });

  const reset = readState(repo);
  reset.tasks["205"].lifecycle = "pending";
  reset.epicClose.fixer = { status: "ok", fixed: 2, deferred: 11, ranAt: "2026-08-24T08:32:15.534Z" };
  reset.epicClose.reflection = { ok: true, path: "/docs/reflection/x/epic-391.md", bytes: 12687, reused: false };
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify(reset));

  assert.equal(await close({ repo, dag, ...hooks }), 0);
  const reopened = readState(repo);
  assert.equal(reopened.epicClose.lifecycle, "open");
  assert.equal(reopened.epicClose.verifier, null);
  assert.equal(reopened.epicClose.closeout, null);
  assert.equal(reopened.epicClose.fixer, null, "a fix report describes a tree this run has left behind");
  assert.equal(reopened.epicClose.reflection, null, "so does a reflection");
  assert.equal(reopened.epicClose.history[0].fixer.ranAt, "2026-08-24T08:32:15.534Z");
});

test("a closeout that never reached the issue is posted on the next close", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  let comments = 0;
  let verifierCalls = 0;
  const verify = async () => { verifierCalls += 1; return report(); };
  assert.equal(
    await close({ repo, dag, verify, commentOnEpic: () => ({ status: 1, stderr: "gh: API rate limit" }) }),
    0,
  );
  const failed = readState(repo);
  assert.equal(failed.epicClose.lifecycle, "closed");
  assert.equal(failed.epicClose.closeout.issueCommentedAt, null);

  assert.equal(
    await close({ repo, dag, verify, commentOnEpic: () => { comments += 1; return { status: 0 }; } }),
    0,
  );
  const posted = readState(repo);
  assert.equal(comments, 1);
  assert.equal(verifierCalls, 1, "the retry re-posts; it does not re-review");
  assert.equal(posted.epicClose.closedAt, failed.epicClose.closedAt, "the close does not move");
  assert.notEqual(posted.epicClose.closeout.issueCommentedAt, null);
  assert.equal(posted.epicClose.closeout.issueCommentError, undefined);
});

test("the retry refuses to post a closeout the branch has outgrown", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  let comments = 0;
  assert.equal(
    await close({ repo, dag, verify: async () => report(), commentOnEpic: () => ({ status: 1, stderr: "no network" }) }),
    0,
  );
  const failed = readState(repo);
  assert.notEqual(failed.epicClose.closeout.head, undefined, "the closeout records the commit it describes");

  writeFileSync(join(repo, "docs", "after.md"), "a human kept working\n");
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("add", "-A");
  git("commit", "-m", "a commit the closeout has never seen");

  assert.equal(
    await close({ repo, dag, verify: async () => report(), commentOnEpic: () => { comments += 1; return { status: 0 }; } }),
    0,
  );
  assert.equal(comments, 0, "a stale verdict is worse than a missing one");
  const after = readState(repo);
  assert.equal(after.epicClose.closeout.issueCommentedAt, null);
  const log = readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");
  assert.match(log, /the branch has moved since it was written/);
  assert.match(log, /afk verify/, "and it says what to do instead");
});

test("a closed epic whose closeout file is gone re-enters without crashing", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  assert.equal(
    await close({ repo, dag, verify: async () => report(), commentOnEpic: () => ({ status: 1, stderr: "no network" }) }),
    0,
  );
  const state = readState(repo);
  rmSync(state.epicClose.closeout.path, { force: true });
  assert.equal(await close({ repo, dag, verify: async () => report(), commentOnEpic: () => ({ status: 0 }) }), 0);
  assert.match(
    readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"),
    /epic already closed/,
  );
});

test("a closed epic whose closeout did land is left entirely alone", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  let comments = 0;
  const hooks = {
    verify: async () => report(),
    commentOnEpic: () => { comments += 1; return { status: 0 }; },
  };
  assert.equal(await close({ repo, dag, ...hooks }), 0);
  assert.equal(await close({ repo, dag, ...hooks }), 0);
  assert.equal(comments, 1);
  assert.equal(
    readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8").includes("epic already closed"),
    true,
  );
});

test("--accept is refused inside a lane agent's environment", async () => {
  const { repo, dag } = makeRepo([task("211", { gateAfter: true })], { 211: "passed" });
  process.env.RUNNER_TASK_ID = "211";
  try {
    assert.equal(await close({ repo, dag, accept: ["211"] }), 1);
  } finally {
    delete process.env.RUNNER_TASK_ID;
  }
  assert.equal(readState(repo).epicClose, undefined, "a refused acceptance writes nothing");
});

test("a state file written before epicClose existed is read, extended, and not corrupted", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  const before = readState(repo);
  assert.equal("epicClose" in before, false, "the fixture is a pre-change state file");
  before.somethingThisRunnerHasNeverHeardOf = { keep: "me" };
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify(before, null, 2));

  assert.equal(
    await close({ repo, dag, verify: async () => report(), commentOnEpic: () => ({ status: 0 }) }),
    0,
  );
  const after = readState(repo);
  assert.deepEqual(after.somethingThisRunnerHasNeverHeardOf, { keep: "me" });
  assert.equal(after.startedAt, before.startedAt);
  assert.deepEqual(after.tasks["204"].lifecycle, "passed");
  assert.equal(after.epicClose.lifecycle, "closed");
});

test("the closeout renders without a verifier report and without gates", () => {
  const dag = dagOf(task("204"));
  const state = {
    ...stateOf({ 204: "passed" }),
    epicClose: {
      lifecycle: "closed",
      outcome: "incomplete",
      reason: "task(s) 204 did not pass",
      closedAt: "2026-08-18T02:00:00.000Z",
      acceptances: {},
      verifier: { skipped: "nothing complete to review" },
    },
  };
  const markdown = renderCloseout(dag, state, null);
  assert.match(markdown, /# Epic closeout — Stripe subscriptions/);
  assert.match(markdown, /nothing complete to review/);
  assert.equal(markdown.includes("Human acceptance"), false);
});

const closedState = () => ({
  ...stateOf({ 204: "passed" }),
  epicClose: {
    lifecycle: "closed",
    outcome: "completed_with_findings",
    reason: "every task passed and every gate was accepted",
    closedAt: "2026-08-18T02:00:00.000Z",
    acceptances: {},
  },
});
const reviewWith = (...mustFix) => ({
  version: 1,
  status: "ok",
  ranAt: "2026-08-18T01:00:00.000Z",
  branch: "feat/203-stripe",
  baseBranch: "main",
  summary: "reviewed",
  criteria: [],
  findings: [],
  mustFix,
  problems: [],
  prose: "",
});

test("the closeout ticks the must-fix items the fix pass repaired", () => {
  const report = reviewWith("drop the shared config mutation", "narrow the fixer deny list");
  const fixReport = {
    status: "ok",
    items: [{ id: "F1" }, { id: "F2" }],
    fixed: [
      { id: "F1", title: "drop the shared config mutation", detail: "removed the assignment", files: [] },
      { id: "F2", title: "narrow the fixer deny list", detail: "scoped to scripts/", files: [] },
    ],
    deferred: [],
  };
  const markdown = renderCloseout(dagOf(task("204")), closedState(), report, fixReport);
  assert.equal(markdown.includes("- [ ] "), false, "nothing the fixer repaired renders as outstanding");
  assert.match(markdown, /- \[x\] drop the shared config mutation — fixed in this run/);
  assert.match(markdown, /removed the assignment/);
});

test("a deferred must-fix item still renders as outstanding", () => {
  const report = reviewWith("drop the shared config mutation", "narrow the fixer deny list");
  const fixReport = {
    status: "ok",
    items: [{ id: "F1" }, { id: "F2" }],
    fixed: [{ id: "F1", title: "drop the shared config mutation", detail: "done", files: [] }],
    deferred: [{ id: "F2", title: "narrow the fixer deny list", reason: "needs a product decision" }],
  };
  const markdown = renderCloseout(dagOf(task("204")), closedState(), report, fixReport);
  assert.match(markdown, /- \[x\] drop the shared config mutation/);
  assert.match(markdown, /- \[ \] narrow the fixer deny list/);
});

test("the closeout is unchanged when no fix report is passed", () => {
  const dag = dagOf(task("204"));
  const report = reviewWith("drop the shared config mutation");
  const three = renderCloseout(dag, closedState(), report);
  assert.match(three, /- \[ \] drop the shared config mutation/);
  for (const fixReport of [null, { status: "agent_failed", items: [{ id: "F1" }], fixed: [], deferred: [] }]) {
    assert.equal(renderCloseout(dag, closedState(), report, fixReport).includes("- [ ] drop the shared config mutation"), true);
  }
});

test("ensureEpicClose is idempotent and never overwrites an existing record", () => {
  const state = { epicClose: { lifecycle: "closed", acceptances: { 211: { by: "human", at: "x" } } } };
  assert.equal(ensureEpicClose(state).lifecycle, "closed");
  assert.equal(ensureEpicClose({}).lifecycle, "open");
});

const autoLog = (repo) => readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8");

const fakeSupervisor = (calls, decision = {}) => ({
  onEpicEnded: async (context) => {
    calls.push(["onEpicEnded", context]);
    return {
      classification: "epic_done",
      confidence: "high",
      recommendation: "notify_human",
      answer: null,
      actions: [{ command: "status", why: "see the tally" }],
      ...decision,
    };
  },
  supervisorNotification: () => ({ title: "AFK", message: "epic finished" }),
  supervisorCommands: (_decision, { dagPath }) => ({
    commands: [{ argv: ["status"], why: dagPath ? `dag ${dagPath}` : null }],
    refused: [],
  }),
});

test("the supervisor observes the epic ending and its commands are printed, not run", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  const calls = [];
  const notes = [];
  const code = await close({
    repo,
    dag,
    supervisor: fakeSupervisor(calls),
    notify: (title, message) => notes.push([title, message]),
    dagPath: "dag.json",
    verify: async () => report(),
    commentOnEpic: () => ({ status: 0 }),
  });
  assert.equal(code, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "onEpicEnded");
  assert.equal(calls[0][1].consult, "auto");
  assert.equal(calls[0][1].tally.status, "complete");
  assert.deepEqual(notes, [["AFK", "epic finished"]]);
  const log = autoLog(repo);
  assert.match(log, /supervisor \(onEpicEnded\) — `epic_done`/);
  assert.match(log, /proposes `afk status` — dag dag\.json \(advisory; not run\)/);
});

const epicEndedOn = async (tasks, lifecycles) => {
  const { repo, dag } = makeRepo(tasks, lifecycles);
  const calls = [];
  await close({
    repo,
    dag,
    supervisor: fakeSupervisor(calls),
    notify: () => {},
    verify: async () => report(),
    commentOnEpic: () => ({ status: 0 }),
  });
  return calls.filter(([event]) => event === "onEpicEnded").map(([, context]) => context);
};

const epicEndedEvidence = async ({ repo, dag }, verify, extra = {}) => {
  const calls = [];
  await close({
    repo, dag, verify, supervisor: fakeSupervisor(calls), notify: () => {},
    commentOnEpic: () => ({ status: 0 }),
    fixAgent: async () => ({ status: 1, timedOut: false, stderr: "no fixer in this test" }),
    ...extra,
  });
  const [, context] = calls.find(([event]) => event === "onEpicEnded");
  return supervisorEvidence("epic_ended", context);
};
const closingEpic = () => makeRepo([task("204")], { 204: "passed" });
const criterion = (id, verdict, text) => ({ id, taskId: "204", source: "issue", text, verdict, evidence: null });

test("epic_ended evidence names the must-fix item and the closeout report (#152)", async () => {
  const evidence = await epicEndedEvidence(closingEpic(), async () => report({ mustFix: ["restore the webhook signature check"] }));
  assert.deepEqual(evidence.verifier.mustFix, [{ text: "restore the webhook signature check", fixedByFixPass: false }]);
  assert.deepEqual(evidence.verifier.blocking, ["1 must-fix item"]);
  assert.equal(evidence.verifier.reportPath, "/tmp/report.json");
  assert.match(readFileSync(evidence.closeoutPath, "utf8"), /restore the webhook signature check/);
});

test("epic_ended evidence names every unmet and partial criterion, and no other (#152)", async () => {
  const evidence = await epicEndedEvidence(closingEpic(), async () => report({ criteria: [
    criterion("204.1", "met", "it builds"),
    criterion("204.2", "unmet", "undo restores the row"),
    criterion("204.3", "partial", "the export has a header"),
  ] }));
  assert.equal(evidence.verifier.recommendation, "criteria-unmet");
  assert.deepEqual(evidence.verifier.unmetCriteria, [
    { id: "204.2", text: "undo restores the row", verdict: "unmet", fixedByFixPass: false },
    { id: "204.3", text: "the export has a header", verdict: "partial", fixedByFixPass: false },
  ]);
});

test("epic_ended evidence counts the open minors of a clean review (#152)", async () => {
  const minor = (title) => ({ axis: "spec", severity: "minor", title, detail: null, file: null });
  const evidence = await epicEndedEvidence(closingEpic(), async () => report({ findings: [minor("stale label"), minor("slow list")] }));
  assert.equal(evidence.verifier.recommendation, "clean");
  assert.equal(evidence.verifier.openMinorFindings, 2);
  assert.deepEqual(evidence.verifier.mustFix, []);
});

test("epic_ended evidence is null, not empty, when the review did not run (#152)", async () => {
  const evidence = await epicEndedEvidence(closingEpic(), async () => { throw new Error("no claude login"); });
  assert.equal(evidence.verifier.status, "skipped");
  assert.equal(evidence.verifier.mustFix, null);
  assert.equal(evidence.verifier.openMinorFindings, null);
});

test("a restart on a closed epic reads the same items from the stored review (#152)", async () => {
  const fx = closingEpic();
  stateBelongsToEpic(fx.repo, "203");
  const first = await epicEndedEvidence(fx, writingVerifier(mustFixSaying("blocker A")));
  const again = await epicEndedEvidence(fx, async () => assert.fail("a closed epic is not reviewed again"));
  assert.deepEqual(first.verifier.mustFix, [{ text: "blocker A", fixedByFixPass: false }]);
  assert.deepEqual(again.verifier, first.verifier);
  assert.equal(again.closeoutPath, first.closeoutPath);
});

test("the owner's items name what the counts hid, and mark what the fix pass repaired (#152)", () => {
  const review = {
    ...reviewWith("a.ts:3 drops the price"),
    criteria: [criterion("204.1", "unmet", "undo restores the row")],
    findings: [
      { axis: "spec", severity: "blocker", title: "drops the price", detail: null, file: "a.ts:3" },
      { axis: "spec", severity: "blocker", title: "the token is logged", detail: null, file: "b.ts:9" },
    ],
    unwired: [{ symbol: "resolveToggle", file: "c.ts" }],
    seams: [{ file: "d.ts", tasks: ["204", "205"], read: false }, { file: "e.ts", tasks: [], read: true }],
  };
  const items = reviewItemsForOwner(review, { fixed: [
    { id: "F1", title: "a.ts:3 drops the price" }, { id: "F3", title: "undo restores the row", criterionIds: ["204.1"] },
  ] });
  assert.deepEqual(items.mustFix, [
    { text: "a.ts:3 drops the price", fixedByFixPass: true },
    { text: "the token is logged", fixedByFixPass: false },
    { text: "`resolveToggle` (`c.ts`) has no non-test caller", fixedByFixPass: false },
    { text: "`d.ts` was written by two or more lanes and this review did not open it", fixedByFixPass: false },
  ]);
  assert.equal(items.unmetCriteria[0].fixedByFixPass, true);
  assert.equal(reviewItemsForOwner({ ...review, status: "unparseable" }).openMinorFindings, null);
});

test("a criterion of a task that never landed stays open when a landed task's same words were fixed (#154 F6)", () => {
  const review = { status: "ok", criteria: [
    criterion("204.1", "unmet", "the empty state is shown"),
    { ...criterion("205.1", "unmet", "the empty state is shown"), taskId: "205" },
    criterion("204.2", "partial", "the empty state is shown"),
  ] };
  const queued = fixerItems(review, { skipTasks: ["205"] });
  const fix = normalizeFixerReport({ fixed: queued.map(({ id }) => ({ id, proof: "true" })) }, queued);
  assert.deepEqual(reviewItemsForOwner(review, fix).unmetCriteria.map((entry) => [entry.id, entry.fixedByFixPass]),
    [["204.1", true], ["205.1", false], ["204.2", true]]);
});

test("a restatement reopens with its unproven primary, and one with its own proof does not (#154 F5)", () => {
  const review = { status: "ok", mustFix: ["one", "three", "four", "five"] };
  const reopened = reopenSetAsideReport({ items: [], deferred: [], fixed: [
    { id: "F1", title: "one" },
    { id: "F3", title: "three", duplicateOf: "F1" },
    { id: "F4", title: "four", duplicateOf: "F3" },
    { id: "F5", title: "five", duplicateOf: "F1", proof: "true" },
  ] }, null, { unproven: ["F1"] });
  assert.deepEqual(reviewItemsForOwner(review, reopened).mustFix.map((entry) => entry.fixedByFixPass), [false, false, false, true]);
  assert.deepEqual(reopened.deferred.map((entry) => entry.duplicateOf), [undefined, "F1", "F3"]);
});

test("an epic stopped on a ready gate: before task tells onEpicEnded it waits on a human (#111)", async () => {
  const [context, ...rest] = await epicEndedOn(
    [task("204"), task("205", { humanGated: true, dependsOn: ["204"] })],
    { 204: "passed", 205: "pending" },
  );
  assert.equal(rest.length, 0);
  assert.deepEqual(context.tally.gated, ["205"]);
  assert.deepEqual(context.tally.pending, ["205"]);
  assert.match(context.tally.reason, /waiting on human gate\(s\) 205/);
});

test("a real halt with a non-gated task left unrun reaches onEpicEnded unchanged (#111)", async () => {
  const [context, ...rest] = await epicEndedOn(
    [task("204"), task("205", { dependsOn: ["204"] })],
    { 204: "failed", 205: "pending" },
  );
  assert.equal(rest.length, 0);
  assert.equal(context.tally.status, "incomplete");
  assert.equal(context.tally.reason, "task(s) 204, 205 did not pass");
  assert.deepEqual(context.tally.failed, ["204", "205"]);
  assert.deepEqual(context.tally.gated, []);
});

test("a ready gate with non-gated work behind it names the gate first (#111)", async () => {
  const [context] = await epicEndedOn(
    [task("204"), task("205", { humanGated: true, dependsOn: ["204"] }), task("206", { dependsOn: ["205"] })],
    { 204: "passed", 205: "pending", 206: "pending" },
  );
  assert.equal(context.tally.status, "in_progress");
  assert.deepEqual(context.tally.gated, ["205"]);
  assert.equal(context.tally.reason, "waiting on human gate(s) 205; task(s) 206 have not run yet");
});

test("AFK_SUPERVISOR=off consults nothing at all", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  const calls = [];
  const previous = process.env.AFK_SUPERVISOR;
  process.env.AFK_SUPERVISOR = "off";
  try {
    await close({
      repo,
      dag,
      supervisor: fakeSupervisor(calls),
      notify: () => {},
      verify: async () => report(),
      commentOnEpic: () => ({ status: 0 }),
    });
  } finally {
    if (previous === undefined) delete process.env.AFK_SUPERVISOR;
    else process.env.AFK_SUPERVISOR = previous;
  }
  assert.equal(calls.length, 0);
});

test("a supervisor that throws costs the run one log line and nothing else", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  const code = await close({
    repo,
    dag,
    supervisor: {
      onEpicEnded: async () => {
        throw new Error("no session left");
      },
    },
    notify: () => {},
    verify: async () => report(),
    commentOnEpic: () => ({ status: 0 }),
  });
  assert.equal(code, 0);
  assert.match(autoLog(repo), /supervisor \(onEpicEnded\) failed; ignored — no session left/);
  assert.equal(readState(repo).epicClose.lifecycle, "closed");
});

test("epicCloseSummary names the ids awaiting acceptance and the command to release them", () => {
  const dag = dagOf(task("204"), task("211", { gateAfter: true, dependsOn: ["204"] }));
  const state = {
    tasks: { 204: { lifecycle: "passed" }, 211: { lifecycle: "passed" } },
    epicClose: { lifecycle: "awaiting_acceptance", outcome: null, reason: "211 awaits a human", acceptances: {} },
  };
  const summary = epicCloseSummary(state, dag);
  assert.equal(summary.lifecycle, "awaiting_acceptance");
  assert.deepEqual(summary.outstanding, ["211"]);
  assert.match(summary.summary, /--accept=211/);
  assert.match(summary.summary, /211 awaits a human/);
});

test("epicCloseSummary reports a closed epic with its outcome and the review's verdict", () => {
  const dag = dagOf(task("204"));
  const state = {
    tasks: { 204: { lifecycle: "passed" } },
    epicClose: {
      lifecycle: "closed",
      outcome: "completed_with_findings",
      reason: null,
      acceptances: {},
      verifier: { skipped: false, recommendation: "must-fix", blocking: ["a", "b"] },
    },
  };
  const summary = epicCloseSummary(state, dag);
  assert.match(summary.summary, /epic: closed \(completed_with_findings\)/);
  assert.match(summary.summary, /closeout review: must-fix \(2 must-fix\)/);
});

test("epicCloseSummary is null before an epic close record exists", () => {
  assert.equal(epicCloseSummary({}, dagOf(task("204"))), null);
  assert.equal(epicCloseSummary({ tasks: {} }), null);
});

test("epicCloseSummary counts an acceptance only where acceptedGateIds does", () => {
  const dag = dagOf(task("211", { gateAfter: true }));
  const forged = {
    tasks: { 211: { lifecycle: "failed" } },
    epicClose: { lifecycle: "open", outcome: null, acceptances: { 211: { by: "human", at: "2026-08-18T00:00:00Z" } } },
  };
  assert.deepEqual(epicCloseSummary(forged, dag).accepted, [], "a task that is not passed has no acceptance");
  assert.deepEqual(epicCloseSummary(forged, dag).outstanding, ["211"]);
});

test("a must-fix merged with a finding still ticks in the closeout", async () => {
  const { fixerItems, normalizeFixerReport } = await import("./fixer.mjs");
  const target = "scripts/roles.mjs:479";
  const mustFix = `${target} — roleFor mutates the shared config object`;
  const report = {
    ...reviewWith(mustFix),
    findings: [{
      axis: "spec", severity: "major", title: "roleFor mutates the shared config object",
      detail: "the role object is shared across lanes", file: target,
    }],
  };
  const items = fixerItems(report);
  assert.equal(items.length, 1, "the must-fix and the finding are one defect");
  const fixReport = {
    ...normalizeFixerReport({ fixed: [{ id: "F1", detail: "cloned the config", files: [] }] }, items),
    status: "ok",
    items,
    problems: [],
  };
  const markdown = renderCloseout(dagOf(task("204")), closedState(), report, fixReport);
  assert.equal(markdown.includes(`- [ ] ${mustFix}`), false, "the repaired blocker must not read as outstanding");
  assert.ok(markdown.includes(`- [x] ${mustFix} — fixed in this run: cloned the config`), markdown);
});

test("the closeout's 'left for you' count excludes no-op deferrals", () => {
  const report = reviewWith("one", "two", "three");
  const fixReport = {
    status: "ok",
    items: [{ id: "F1" }, { id: "F2" }, { id: "F3" }],
    fixed: [{ id: "F1", title: "one", detail: "d", files: [] }],
    deferred: [
      { id: "F2", title: "two", reason: "already met on the branch", kind: "no_op" },
      { id: "F3", title: "three", reason: "needs a product decision" },
    ],
  };
  const markdown = renderCloseout(dagOf(task("204")), closedState(), report, fixReport);
  assert.match(markdown, /1 of 3 item\(s\) fixed in this run; 1 left for you/);
});

const fixPassLine = (markdown) =>
  markdown.split("\n").find((line) => line.startsWith("_Fix pass:")) ?? "";
const numbersOf = (line) => (line.match(/\d+/g) ?? []).map(Number);

test("declared duplicates on the fixed path count once, not once each", () => {
  const report = reviewWith("one", "two", "three");
  const fixReport = {
    status: "ok",
    items: [{ id: "F1" }, { id: "F2" }, { id: "F3" }],
    fixed: [
      { id: "F1", title: "one", detail: "d", files: [] },
      { id: "F2", title: "two", detail: "d", files: [] },
      { id: "F3", title: "three", detail: "d", files: [], duplicateOf: "F1" },
    ],
    deferred: [],
  };
  const line = fixPassLine(renderCloseout(dagOf(task("204")), closedState(), report, fixReport));
  assert.match(line, /2 of 3 item\(s\) fixed in this run; 0 left for you \(1 restating another item\)/);
  assert.equal(line.includes("3 of 3"), false, line);
});

test("findings the severity filter never queued are not reported as nothing outstanding", () => {
  const report = reviewWith("one");
  const fixReport = {
    status: "ok",
    items: [{ id: "F1" }],
    fixed: [{ id: "F1", title: "one", detail: "d", files: [] }],
    deferred: [],
    notQueued: 6,
  };
  const line = fixPassLine(renderCloseout(dagOf(task("204")), closedState(), report, fixReport));
  assert.match(line, /6 minor finding\(s\) never queued and still open/);
});

test("a fix report with neither duplicateOf nor notQueued renders exactly as it did", () => {
  const report = reviewWith("one", "two", "three");
  const fixReport = {
    status: "ok",
    items: [{ id: "F1" }, { id: "F2" }, { id: "F3" }],
    fixed: [{ id: "F1", title: "one", detail: "d", files: [] }],
    deferred: [
      { id: "F2", title: "two", reason: "already met on the branch", kind: "no_op" },
      { id: "F3", title: "three", reason: "needs a product decision" },
    ],
  };
  const line = fixPassLine(renderCloseout(dagOf(task("204")), closedState(), report, fixReport));
  assert.equal(line, "_Fix pass: 1 of 3 item(s) fixed in this run; 1 left for you._");
});

test("the fix-pass line counts the rule and standard lessons of distinct fixes (#153)", () => {
  const report = reviewWith("one", "two", "three", "four");
  const rule = { class: "rule", id: "r", file: "f", redOn: "red.ts" };
  const fixReport = {
    status: "ok",
    items: [{ id: "F1" }, { id: "F2" }, { id: "F3" }, { id: "F4" }],
    fixed: [
      { id: "F1", title: "one", detail: "d", files: [], lesson: rule },
      { id: "F2", title: "two", detail: "d", files: [], lesson: { class: "standard", line: "l" } },
      { id: "F3", title: "three", detail: "d", files: [], lesson: { class: "none", reason: "r" } },
      { id: "F4", title: "four", detail: "d", files: [], duplicateOf: "F1", lesson: rule },
    ],
    deferred: [],
  };
  const line = fixPassLine(renderCloseout(dagOf(task("204")), closedState(), report, fixReport));
  assert.match(line, /; lessons: 1 rule, 1 standard/, line);
});

test("the real epic 56 report renders the same numbers in the closeout and the log", async () => {
  const { renderFixerOutcome } = await import("./fixer.mjs");
  const artifact = fixture("epic-56/fixer/56/report.json");
  const live = JSON.parse(readFileSync(artifact, "utf8"));
  const declared = { F3: "F1", F4: "F2", F5: "F2" };
  const fixReport = {
    ...live,
    fixed: live.fixed.map((entry) => ({
      ...entry,
      ...(declared[entry.id] ? { duplicateOf: declared[entry.id] } : {}),
    })),
    notQueued: 6,
  };
  const report = reviewWith(...live.fixed.map((entry) => entry.title));
  const line = fixPassLine(renderCloseout(dagOf(task("204")), closedState(), report, fixReport));
  assert.match(line, /2 of 5 item\(s\) fixed in this run; 0 left for you \(3 restating another item\); 6 minor finding\(s\) never queued and still open\./);
  assert.deepEqual(numbersOf(line), numbersOf(renderFixerOutcome(fixReport)));
  assert.deepEqual(numbersOf(line), [2, 5, 0, 3, 6]);
});

test("one real failure beside one infra death does not halt the run", async () => {
  const { breakerVerdict } = await import("./auto.mjs");
  assert.equal(breakerVerdict({
    recentFailures: [{ taskId: "204", durationMs: 400_000 }, { taskId: "205", neverReachedApi: true }],
    consecutiveFailures: 1,
    infraFailures: 1,
  }), null);
});

test("no mix of failures runs unbounded", async () => {
  const { breakerVerdict } = await import("./auto.mjs");
  for (const width of [1, 2, 3, 4]) {
    for (let mask = 0; mask < 2 ** width; mask += 1) {
      const recentFailures = [];
      let consecutiveFailures = 0;
      let infraFailures = 0;
      let halted = null;
      for (let i = 0; i < width && !halted; i += 1) {
        const infra = Boolean(mask & (1 << i));
        recentFailures.push({ taskId: `2${i}`, durationMs: 400_000, ...(infra ? { neverReachedApi: true } : {}) });
        if (infra) infraFailures += 1;
        else consecutiveFailures += 1;
        halted = breakerVerdict({ recentFailures, consecutiveFailures, infraFailures });
      }
      if (width < 3) continue;
      assert.ok(halted, `mask ${mask} of width ${width} never halted`);
    }
  }
  assert.deepEqual(breakerVerdict({
    recentFailures: [
      { taskId: "204", durationMs: 400_000 },
      { taskId: "205", neverReachedApi: true },
      { taskId: "206", neverReachedApi: true },
    ],
    consecutiveFailures: 1,
    infraFailures: 2,
  }), { verdict: "infra", kind: "harness" });
});

const decisionOf = (dir) =>
  JSON.parse(readFileSync(fixture(`epic-62/supervisor/${dir}/decision.json`), "utf8"));

test("every supervisor observation survives the run (epic 62's two salvage verdicts)", () => {
  const decisions = ["59-5e90cfff9f1a", "60-4aa81fd1c1be", "62-44b8a1b264dc"]
    .map(decisionOf);
  assert.equal(decisions.length, 3, "expected epic 62's three supervisor decisions");
  let log;
  let latest = null;
  for (const decision of decisions) {
    const record = supervisorRecord(decision, [], { at: decision.at ?? "2026-08-24T02:59:31.394Z" });
    const appended = appendSupervisorObservation(log, record);
    assert.equal(appended.dropped, 0);
    log = appended.list;
    latest = record ?? latest;
  }
  assert.equal(log.length, 3);
  assert.deepEqual(
    log.filter((entry) => entry.recommendation === "salvage").map((entry) => entry.taskId),
    ["59", "60"],
  );
  assert.equal(latest.event, "epic_ended");
  assert.deepEqual(supervisorAdvice({ supervisor: latest, tasks: {} }).length > 0, true);
});

test("the supervisor log is bounded, and says how many it dropped", () => {
  const record = (n) => ({ at: `t${n}`, event: "lane_failed", taskId: String(n), recommendation: "salvage", proposals: [] });
  let list;
  let dropped = 0;
  for (let n = 0; n < 5; n += 1) {
    const appended = appendSupervisorObservation(list, record(n), 3);
    list = appended.list;
    dropped += appended.dropped;
  }
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((entry) => entry.taskId), ["2", "3", "4"]);
  assert.equal(dropped, 2);
  assert.deepEqual(appendSupervisorObservation(list, null, 3), { list, dropped: 0 });
  assert.equal(SUPERVISOR_LOG_MAX > 0, true);
});

test("a salvage lane is named, with its worktree and its uncommitted files", () => {
  const state = {
    salvage: {
      60: {
        at: "2026-08-24T02:57:00.000Z",
        worktree: "/tmp/worktrees/gitproj-demo/60",
        branch: "afk/task-60",
        paths: ["docs/changelog.md"],
        why: "the required check `node -e \"process.exit(1)\"` can never pass",
      },
    },
  };
  const lines = salvageLines(state);
  assert.match(lines[0], /supervisor recommends keeping 1 failed lane/);
  assert.match(lines[1], /Nothing was committed, merged or opened as a PR/);
  assert.equal(lines.some((line) => line.includes("/tmp/worktrees/gitproj-demo/60")), true);
  assert.equal(lines.some((line) => line.includes("uncommitted: docs/changelog.md")), true);
  assert.equal(salvageLines({}).length, 0);
  assert.equal(salvageLines({ salvage: {} }).length, 0);
  const markdown = renderCloseout(dagOf(task("204")), { ...state, ...closedState() }, null);
  assert.match(markdown, /## Salvageable work/);
  assert.match(markdown, /\/tmp\/worktrees\/gitproj-demo\/60/);
  assert.equal(renderCloseout(dagOf(task("204")), closedState(), null).includes("Salvageable work"), false);
});

const unusableReview = {
  version: 1,
  status: "unparseable",
  ranAt: "2026-09-18T19:18:35.623Z",
  branch: "feat/671-agents-folderless-dirs",
  baseBranch: "staging",
  summary: "",
  criteria: [],
  findings: [],
  mustFix: [],
  problems: ["the verifier produced no fenced `json` report block"],
  prose: "a prose review nobody can parse",
  skipped: [],
};

test("a verifier that returned no usable report says so in the first table", () => {
  const header = renderStageHeader({ fixGate: { status: "no_commit" } }, unusableReview, null);
  assert.match(header, /1\. Verifier \| ❌ \*\*no usable report\*\* \(`unparseable`\)/);
  assert.match(header, /nothing below was reviewed/);
});

test("a fixer that never ran is distinguished from one that found nothing", () => {
  const never = renderStageHeader({}, unusableReview, null);
  assert.match(never, /2\. Fixer \| ⛔ \*\*did not run\*\*/);
  assert.match(never, /the review was unusable, so no fix list could be built/);

  const nothing = renderStageHeader({}, reviewWith(), { status: "nothing_to_do", items: [] });
  const fixerRow = nothing.split("\n").find((line) => line.startsWith("| 2. Fixer"));
  assert.match(fixerRow, /➖ nothing to fix/);
  assert.doesNotMatch(fixerRow, /did not run/);
});

test("the header never claims the epic is good, only what executed", () => {
  const header = renderStageHeader({ fixGate: { status: "no_commit" } }, unusableReview, null);
  assert.match(header, /All three are advisory/);
  assert.match(header, /None of them can mark a task passed/);
});

test("a no-commit fix gate reads as 'nothing to gate', not as a pass", () => {
  const header = renderStageHeader({ fixGate: { status: "no_commit" } }, reviewWith(), null);
  assert.match(header, /3\. Fix gate \| ➖ no commit to gate/);
  assert.doesNotMatch(header, /3\. Fix gate \| ✅/);
});

test("a red fix gate is reported as red and as advisory", () => {
  const header = renderStageHeader(
    { fixGate: { status: "failed", failingCommand: "npm run typecheck", checks: ["npm run typecheck"] } },
    reviewWith(),
    null,
  );
  assert.match(header, /3\. Fix gate \| ❌ \*\*failed\*\*/);
  assert.match(header, /npm run typecheck/);
  assert.match(header, /the branch tip is unverified/);
});

test("the verifier row carries the skipped-gate count, so a sandboxed green cannot read as green", () => {
  const sandboxed = { ...reviewWith(), skipped: [{ tool: "tests", reason: "no node_modules" }, { tool: "build", reason: "network denied" }] };
  const header = renderStageHeader({}, sandboxed, null);
  assert.match(header, /⚠️/);
  assert.match(header, /2 gate\(s\) did not run in the review sandbox/);
  const blocked = renderStageHeader({}, { ...sandboxed, findings: [{ axis: "spec", severity: "blocker", title: "no renderer" }], counts: undefined }, null);
  assert.match(blocked, /1\. Verifier \| ⚠️ `unverified` \(could not run: tests, build; judged `must-fix`/);
  const sighted = renderStageHeader({}, { ...sandboxed, skipped: [], findings: [{ axis: "spec", severity: "blocker", title: "no renderer" }], counts: undefined }, null);
  assert.match(sighted, /1\. Verifier \| ✅ `must-fix` \|/);
});

test("an unverified review with a must-fix item still closes the epic with findings, and state keeps both words", async () => {
  const evidence = await epicEndedEvidence(closingEpic(), async () => report({
    mustFix: ["restore the webhook signature check"],
    skipped: [{ tool: "build", reason: "no node_modules" }],
  }));
  assert.equal(evidence.verifier.recommendation, "unverified");
  assert.equal(evidence.verifier.judgement, "must-fix");
  assert.deepEqual(evidence.verifier.skippedGates, ["build"]);
  assert.match(readFileSync(evidence.closeoutPath, "utf8"), /Outcome: `completed_with_findings`.*recommends `unverified` \(could not run: build; judged `must-fix`/);
});

test("the closeout leads with the stages, before anything it concluded", () => {
  const markdown = renderCloseout(dagOf(task("204")), closedState(), unusableReview, null);
  assert.ok(
    markdown.indexOf("## Closeout stages") < markdown.indexOf("## Tasks"),
    "the stage table comes before the task list",
  );
  assert.ok(
    markdown.indexOf("## Closeout stages") < markdown.indexOf("## Verifier"),
    "the stage table comes before the review",
  );
});

test("never-queued minors are posted once, as an uncollapsed checklist on the epic issue", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  const posted = [];
  assert.equal(
    await close({
      repo,
      dag,
      verify: async () => report({
        findings: [
          { axis: "spec", severity: "minor", title: "stale link status after unlink", detail: null, file: "src/link.ts" },
          { axis: "standards", severity: "minor", title: "unmemoized detectPlatform", detail: null, file: null },
        ],
      }),
      commentOnEpic: ({ body }) => {
        posted.push(body);
        return { status: 0 };
      },
    }),
    0,
  );
  const minors = posted.filter((body) => /never queued/.test(body) && body.startsWith("### "));
  assert.equal(minors.length, 1, "one comment, not one per finding");
  assert.match(minors[0], /^- \[ \] \*\*stale link status after unlink\*\* \(`src\/link\.ts`\) — spec$/m);
  assert.match(minors[0], /^- \[ \] \*\*unmemoized detectPlatform\*\* — standards$/m);
  assert.doesNotMatch(minors[0], /<details>/);
  assert.ok(readState(repo).epicClose.minorsComment.postedAt);
});

test("a close with no minors posts no minors comment", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  const posted = [];
  await close({ repo, dag, verify: async () => report(), commentOnEpic: ({ body }) => { posted.push(body); return { status: 0 }; } });
  assert.equal(posted.length, 1, "the closeout, and nothing else");
  assert.equal(readState(repo).epicClose.minorsComment ?? null, null);
});

test("a failed task's criteria never reach the fixer, and the closeout names its retained branch and checks", async () => {
  const { repo, dag } = makeRepo([task("204"), task("205")], { 204: "passed", 205: "failed" });
  const runDir = join(repo, ".afk", "runs", "205", "builder-2");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "verification.json"), JSON.stringify({
    branch: "afk/task-205",
    openChecklistItems: ["Open the drawer in the app"],
    checks: [{ command: "npm run lint", code: 0 }, { command: "npm test", code: 1 }],
  }));
  let fixerCalls = 0;
  assert.equal(
    await close({
      repo,
      dag,
      verify: async () => report({
        criteria: [{ id: "205.1", taskId: "205", source: "task", text: "the drawer opens", verdict: "unmet", evidence: null }],
      }),
      fixAgent: async () => { fixerCalls += 1; return { status: 0 }; },
      commentOnEpic: () => ({ status: 0 }),
    }),
    0,
  );
  assert.equal(fixerCalls, 0, "205's criterion was the only item, and 205 never passed");
  const fix = JSON.parse(readFileSync(join(repo, ".afk", "fixer", "203", "report.json"), "utf8"));
  assert.equal(fix.status, "nothing_to_do");
  const state = readState(repo);
  const closeout = readFileSync(state.epicClose.closeout.path, "utf8");
  assert.match(closeout, /## Tasks that did not pass/);
  assert.match(closeout, /## Checklist items left open[\s\S]*- \*\*205\*\*.*\n  - Open the drawer in the app/);
  assert.match(closeout, /\*\*205\*\* `failed` — branch `afk\/task-205`, builder attempt 2: ✅ `npm run lint` · ❌ `npm test` \(exit 1\)/);
});

test("an unparseable review still gets a fix pass over what its prose recovered", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  let handed = null;
  await close({
    repo,
    dag,
    verify: async () => report({
      status: "unparseable",
      findings: [{ axis: "standards", severity: "unknown", title: "a bare catch hides the network error", detail: null, file: null, recovered: "prose" }],
    }),
    fixAgent: async ({ promptPath, streamPath }) => {
      handed = readFileSync(promptPath, "utf8");
      writeFileSync(streamPath, '```json\n{"summary":"s","fixed":[],"deferred":[{"id":"F1","reason":"needs a decision"}]}\n```\n');
      return { status: 0 };
    },
    commentOnEpic: () => ({ status: 0 }),
  });
  assert.match(handed ?? "", /a bare catch hides the network error/);
  assert.equal(readState(repo).epicClose.fixer.items, 1);
});

test("the closeout's fixer row counts the unknown criteria the pass was never handed", () => {
  const nothing = renderStageHeader({}, reviewWith(), { status: "nothing_to_do", items: [], notQueued: 9, unknownNotQueued: 4 });
  assert.match(nothing, /9 minor finding\(s\) never queued and still open; 4 unknown criteria never queued/);
  const ran = renderStageHeader({}, reviewWith(), { status: "ok", items: [{ id: "F1" }], fixed: [], deferred: [], unknownNotQueued: 4 });
  assert.match(ran, /\(4 unknown criteria never queued\)/);
});

const minorFindings = [
  { axis: "spec", severity: "minor", title: "stale link status after unlink", detail: null, file: "src/link.ts" },
];
const isMinors = (body) => /^### \d+ minor finding/.test(body);

test("a minors comment that failed to post is retried when the closed epic is re-entered", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  const verify = async () => report({ findings: minorFindings });
  await close({ repo, dag, verify, commentOnEpic: ({ body }) => (isMinors(body) ? { status: 1, stderr: "HTTP 502" } : { status: 0 }) });
  assert.equal(readState(repo).epicClose.minorsComment.postedAt, null);
  const posted = [];
  await close({ repo, dag, verify, commentOnEpic: ({ body }) => { posted.push(body); return { status: 0 }; } });
  assert.equal(posted.filter(isMinors).length, 1, "the minors are retried");
  assert.equal(posted.length, 1, "and the closeout, which did land, is not posted again");
  assert.ok(readState(repo).epicClose.minorsComment.postedAt);
});

test("a minors comment the close never reached is still posted on re-entry", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  const verify = async () => report({ findings: minorFindings });
  await close({ repo, dag, verify, commentOnEpic: () => ({ status: 0 }) });
  const state = readState(repo);
  const owed = state.epicClose.minorsComment;
  assert.ok(owed.path && existsSync(owed.path), "the checklist is on disk before it is posted");
  state.epicClose.minorsComment = { ...owed, postedAt: null };
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify(state));
  const posted = [];
  await close({ repo, dag, verify, commentOnEpic: ({ body }) => { posted.push(body); return { status: 0 }; } });
  assert.equal(posted.filter(isMinors).length, 1);
});

test("a reopen archives the minors comment, and the next close edits it in place", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("205", { humanGated: true })],
    { 204: "passed", 205: "passed" },
  );
  stateBelongsToEpic(repo, "203");
  const url = "https://github.com/o/r/issues/203#issuecomment-555";
  const verify = async () => report({ findings: minorFindings });
  const calls = [];
  const commentOnEpic = (args) => {
    calls.push(args);
    return { status: 0, stdout: isMinors(args.body) && !args.editUrl ? `${url}\n` : "" };
  };
  await close({ repo, dag, verify, commentOnEpic });
  assert.equal(readState(repo).epicClose.minorsComment.url, url);

  const reset = readState(repo);
  reset.tasks["205"].lifecycle = "pending";
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify(reset));
  await close({ repo, dag, verify, commentOnEpic });
  const reopened = readState(repo);
  assert.equal(reopened.epicClose.minorsComment, null);
  assert.equal(reopened.epicClose.history.at(-1).minorsComment.url, url, "archived, not dropped");

  reopened.tasks["205"].lifecycle = "passed";
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify(reopened));
  calls.length = 0;
  await close({ repo, dag, verify, commentOnEpic });
  const minors = calls.filter((args) => isMinors(args.body));
  assert.equal(minors.length, 1);
  assert.equal(minors[0].editUrl, url, "the recorded comment is edited, not joined by a second checklist");
});

test("an unparseable review whose prose was recovered does not claim nothing below was reviewed", () => {
  const recovered = {
    ...unusableReview,
    findings: [{ axis: "spec", severity: "unknown", title: "t", detail: null, file: null, recovered: "prose" }],
  };
  const header = renderStageHeader({}, recovered, { status: "ok", items: [{ id: "F1" }], fixed: [], deferred: [] });
  assert.doesNotMatch(header, /nothing below was reviewed/);
  assert.match(header, /1\. Verifier \| ❌ \*\*no usable report\*\* \(`unparseable`\) \| .* — no structured review; 1 finding\(s\) below were recovered from its prose/);
});

test("a check-only criterion the fixer calls already met stays unknown, with the claim on its own line", () => {
  const dag = dagOf(task("818"));
  const state = stateOf({ 818: "passed" }, { outcome: "completed", lifecycle: "closed" });
  const review = report({
    criteria: [{ id: "818.3", taskId: "818", source: "task", text: "break the hint, watch it fail", verdict: "unknown", evidence: "mutation denied in this session" }],
  });
  const fix = {
    status: "ok",
    items: [{ id: "F1", title: "break the hint, watch it fail", checkOnly: true, criterionId: "818.3" }],
    fixed: [],
    deferred: [{ id: "F1", title: "break the hint, watch it fail", reason: "already met — `npm test -- hint` failed 1 with the span removed", kind: "no_op" }],
  };
  const markdown = renderCloseout(dag, state, review, fix);
  assert.doesNotMatch(markdown, /met by the closeout fix pass/);
  assert.doesNotMatch(markdown, /\| ✅ \| break the hint, watch it fail/);
  assert.match(markdown, /0\/1 criteria met/);
  assert.match(markdown, /already met — `npm test -- hint` failed 1 with the span removed/);
});

test("a minors checklist the moved branch keeps from being retried is logged as still owed", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  const verify = async () => report({ findings: minorFindings });
  await close({ repo, dag, verify, commentOnEpic: ({ body }) => (isMinors(body) ? { status: 1, stderr: "HTTP 502" } : { status: 0 }) });
  spawnSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "moved"], { cwd: repo });
  const posted = [];
  await close({ repo, dag, verify, commentOnEpic: ({ body }) => { posted.push(body); return { status: 0 }; } });
  assert.equal(posted.length, 0);
  assert.match(readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"), /minor findings checklist is still owed/);
});

test("an edit of a deleted minors comment posts a new one", async () => {
  const { repo, dag } = makeRepo(
    [task("204"), task("205", { humanGated: true })],
    { 204: "passed", 205: "passed" },
  );
  stateBelongsToEpic(repo, "203");
  const verify = async () => report({ findings: minorFindings });
  const first = "https://github.com/o/r/issues/203#issuecomment-555";
  const second = "https://github.com/o/r/issues/203#issuecomment-777";
  const calls = [];
  let fresh = first;
  const commentOnEpic = (args) => {
    calls.push(args);
    if (!isMinors(args.body)) return { status: 0 };
    if (args.editUrl) return { status: 1, stderr: "gh: Not Found (HTTP 404)" };
    return { status: 0, stdout: `${fresh}\n` };
  };
  await close({ repo, dag, verify, commentOnEpic });
  const reset = readState(repo);
  reset.tasks["205"].lifecycle = "pending";
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify(reset));
  await close({ repo, dag, verify, commentOnEpic });
  const reopened = readState(repo);
  reopened.tasks["205"].lifecycle = "passed";
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify(reopened));
  calls.length = 0;
  fresh = second;
  await close({ repo, dag, verify, commentOnEpic });
  const minors = calls.filter((args) => isMinors(args.body));
  assert.deepEqual(minors.map((args) => args.editUrl ?? null), [first, null], "tried the edit, then posted anew");
  const recorded = readState(repo).epicClose.minorsComment;
  assert.ok(recorded.postedAt);
  assert.equal(recorded.url, second);
});

test("close --redo reviews the head a later commit moved, so review-at-head passes, and keeps the earlier review", async () => {
  const { reviewIsCurrentAt } = await import("./lib.mjs");
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  let calls = 0;
  const hooks = {
    verify: async ({ root }) => { calls += 1; return report({ head: headOf(root), ranAt: new Date().toISOString() }); },
    commentOnEpic: () => ({ status: 0 }),
    gateHolder: null,
  };
  assert.equal(await close({ repo, dag, ...hooks }), 0);
  const first = readState(repo).epicClose;
  assert.equal(first.lifecycle, "closed");
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  writeFileSync(join(repo, "later.txt"), "a commit after the close\n");
  git("add", "later.txt");
  git("commit", "-m", "later work");
  const head = headOf(repo);
  assert.equal(reviewIsCurrentAt(repo, first.verifier, head), false, "the precondition: the stored review is stale");

  assert.equal(await close({ repo, dag, ...hooks }), 0);
  assert.equal(readState(repo).epicClose.verifier.head, first.verifier.head);

  assert.equal(await close({ repo, dag, redoClose: true, ...hooks }), 0);
  const redone = readState(repo).epicClose;
  assert.equal(redone.lifecycle, "closed");
  assert.equal(redone.verifier.head, head);
  assert.equal(reviewIsCurrentAt(repo, redone.verifier, headOf(repo)), true);
  assert.equal(redone.redos.length, 1);
  assert.equal(redone.redos[0].verifier.head, first.verifier.head, "the earlier review is kept, not overwritten");
  assert.equal(calls, 2);
  assert.match(readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"), /closeout redone/);
});

test("a close and its redo leave both reviews, both fix reports and the rendered closeout on disk", async (t) => {
  const { runVerifier } = await import("./verifier.mjs");
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  stateBelongsToEpic(repo, "203");
  const fence = (value) => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\`\n`;
  let reviews = 0;
  let fixes = 0;
  const hooks = {
    verify: (args) => runVerifier({ ...args, runAgent: async ({ streamPath }) => {
      reviews += 1;
      writeFileSync(streamPath, fence({ summary: `review ${reviews}`, criteria: [], findings: [], mustFix: [`defect ${reviews}`] }));
      return { status: 0 };
    } }),
    fixAgent: async ({ root, streamPath }) => {
      fixes += 1;
      writeFileSync(join(root, "repair.txt"), `repair ${fixes}\n`);
      spawnSync("git", ["add", "repair.txt"], { cwd: root });
      spawnSync("git", ["commit", "-qm", "fix: closeout findings for #203"], { cwd: root });
      writeFileSync(streamPath, fence({ summary: `fix ${fixes}`, fixed: [{ id: "F1", detail: "claimed with no proof", files: ["repair.txt"] }], deferred: [] }));
      return { status: 0 };
    },
    commentOnEpic: () => ({ status: 0 }),
    gateHolder: null,
  };
  assert.equal(await close({ repo, dag, ...hooks }), 0);
  writeFileSync(join(repo, "later.txt"), "a commit after the close\n");
  spawnSync("git", ["add", "later.txt"], { cwd: repo });
  spawnSync("git", ["commit", "-qm", "later work"], { cwd: repo });
  assert.equal(await close({ repo, dag, redoClose: true, ...hooks }), 0);

  const at = (...parts) => join(repo, ".afk", ...parts);
  const json = (path) => JSON.parse(readFileSync(path, "utf8"));
  for (const [role, label] of [["verifier", "review"], ["fixer", "fix"]]) {
    assert.deepEqual([1, 2].map((n) => json(at(role, "203", `report-${n}.json`)).summary), [`${label} 1`, `${label} 2`]);
    assert.deepEqual(json(at(role, "203", "report-2.json")).landedSince.commits.map((commit) => commit.subject), ["later work"]);
  }
  for (const n of [1, 2]) assert.equal(json(at("fixer", "203", `report-${n}.json`)).fixed.length, 0, "the reopened claim is on the pass's own file");
  assert.equal(readState(repo).epicClose.closeout.keptPath, at("epic-close", "203", "closeout-1.md"));
  assert.equal(readFileSync(at("epic-close", "203", "closeout-1.md"), "utf8"), readFileSync(at("epic-close", "203", "closeout.md"), "utf8"));
});

test("close --redo refuses while a lane or a gate runs, or before the epic closed", async () => {
  const { redoCloseRefusal } = await import("./auto.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "afk-redo-")));
  const closed = { epicClose: { lifecycle: "closed" }, tasks: { 204: { lifecycle: "passed" } } };
  assert.equal(redoCloseRefusal({ root, state: closed, gateHolder: null }), null);
  assert.match(redoCloseRefusal({ root, state: { ...closed, epicClose: { lifecycle: "open" } }, gateHolder: null }), /not closed/);
  assert.match(redoCloseRefusal({ root, state: { tasks: {} }, gateHolder: null }), /not closed/);
  assert.match(
    redoCloseRefusal({ root, state: { ...closed, tasks: { 204: { lifecycle: "passed" }, 205: { lifecycle: "integrating" } } }, gateHolder: null }),
    /205 are still in flight/,
  );
  const holder = { pid: process.pid, project: root, kind: "closeout fix gate" };
  assert.match(redoCloseRefusal({ root, state: closed, gateHolder: holder, alive: () => true }), /gate lock/);
  assert.equal(redoCloseRefusal({ root, state: closed, gateHolder: { ...holder, project: "/elsewhere" }, alive: () => true }), null);
  assert.equal(redoCloseRefusal({ root, state: closed, gateHolder: holder, alive: () => false }), null);
  mkdirSync(join(root, ".afk"), { recursive: true });
  writeFileSync(join(root, ".afk", "gate-wait.json"), "{}");
  assert.match(redoCloseRefusal({ root, state: closed, gateHolder: null }), /waiting for the gate lock/);
  rmSync(join(root, ".afk", "gate-wait.json"));
  writeFileSync(join(root, ".afk", "orchestrator.lock"), "1");
  assert.match(redoCloseRefusal({ root, state: closed, gateHolder: null }), /orchestrator\.lock/);
  rmSync(root, { recursive: true, force: true });
});

test("runAuto with redoClose refuses a lane in flight and changes nothing", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  const hooks = { verify: async ({ root }) => report({ head: headOf(root) }), commentOnEpic: () => ({ status: 0 }), gateHolder: null };
  assert.equal(await close({ repo, dag, ...hooks }), 0);
  const path = join(repo, ".afk", "state.json");
  const state = JSON.parse(readFileSync(path, "utf8"));
  state.tasks["204"].lifecycle = "running";
  writeFileSync(path, JSON.stringify(state, null, 2));
  const before = readFileSync(path, "utf8");
  assert.equal(await close({ repo, dag, redoClose: true, ...hooks }), 1);
  assert.equal(readFileSync(path, "utf8"), before);
  assert.match(readFileSync(join(repo, ".afk", "agent-auto.log"), "utf8"), /cannot redo the closeout: lane\(s\) 204/);
});

const reflectorBin = (() => {
  const bin = mkdtempSync(join(tmpdir(), "afk-close-reflect-bin-"));
  writeFileSync(join(bin, "gh"), `#!/bin/sh\ncase "$1 $2" in\n${ghRepoRoute("owner/close")}\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });
  writeFileSync(join(bin, "claude"), [
    "#!/usr/bin/env node",
    "const fs = require('node:fs');",
    "let input = '';",
    "process.stdin.on('data', (chunk) => (input += chunk));",
    "process.stdin.on('end', () => {",
    "  const file = input.match(/as `(epic-[^`]+\\.md)`/)?.[1];",
    "  if (file) {",
    "    const close = JSON.parse(fs.readFileSync('state.json', 'utf8')).epicClose ?? {};",
    "    fs.writeFileSync(file, '# Reflection\\n\\n' + JSON.stringify({",
    "      closeoutPostedAt: close.closeout?.issueCommentedAt ?? null,",
    "      closeoutError: close.closeout?.issueCommentError ?? null,",
    "      minorsPostedAt: close.minorsComment?.postedAt ?? null,",
    "      minorsError: close.minorsComment?.error ?? null,",
    "    }) + '\\n');",
    "  }",
    "  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'done' }) + '\\n');",
    "});",
  ].join("\n"), { mode: 0o755 });
  return bin;
})();

const closeWithReflector = async (t, commentOnEpic) => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  const reflections = mkdtempSync(join(tmpdir(), "afk-close-reflections-"));
  const previous = process.env.AFK_REFLECTIONS_ROOT;
  process.env.AFK_REFLECTIONS_ROOT = reflections;
  t.after(() => {
    if (previous === undefined) delete process.env.AFK_REFLECTIONS_ROOT;
    else process.env.AFK_REFLECTIONS_ROOT = previous;
  });
  assert.equal(
    await close({ repo, dag, bin: reflectorBin, verify: async () => report({ findings: minorFindings }), commentOnEpic }),
    0,
  );
  const path = join(reflections, "close", "epic-203.md");
  assert.ok(existsSync(path), `no reflection at ${path}:\n${autoLog(repo)}`);
  return { repo, seen: JSON.parse(readFileSync(path, "utf8").split("\n").find((line) => line.startsWith("{"))) };
};

test("the reflection is written after the closeout and the minors reach the epic issue (#57)", async (t) => {
  const { repo, seen } = await closeWithReflector(t, () => ({ status: 0 }));
  const state = readState(repo);
  assert.ok(seen.closeoutPostedAt, "the reflector's copy of state has the closeout posted");
  assert.ok(seen.minorsPostedAt, "the reflector's copy of state has the minors posted");
  assert.equal(seen.minorsPostedAt, state.epicClose.minorsComment.postedAt);
  assert.equal(state.epicClose.reflection?.ok, true);
});

test("a failed issue post still gets a reflection, which reads the failure rather than a post (#57)", async (t) => {
  const { repo, seen } = await closeWithReflector(t, ({ body }) =>
    (isMinors(body) ? { status: 1, stderr: "HTTP 502" } : { status: 0 }));
  assert.ok(seen.closeoutPostedAt);
  assert.equal(seen.minorsPostedAt, null);
  assert.match(seen.minorsError, /HTTP 502/);
  assert.equal(readState(repo).epicClose.reflection?.ok, true);
});

test("an issue post that throws still gets a reflection, which reads the error (#57)", async (t) => {
  const { seen } = await closeWithReflector(t, ({ body }) => {
    if (isMinors(body)) throw new Error("ENOSPC: no space left on device");
    return { status: 0 };
  });
  assert.ok(seen.closeoutPostedAt);
  assert.equal(seen.minorsPostedAt, null);
  assert.match(seen.minorsError, /ENOSPC/);
});

test("an issue post that throws a non-Error still gets a reflection (#57 review)", async (t) => {
  const { seen } = await closeWithReflector(t, ({ body }) => {
    if (isMinors(body)) throw "rate limited"; // eslint-disable-line no-throw-literal
    return { status: 0 };
  });
  assert.ok(seen.closeoutPostedAt);
  assert.equal(seen.minorsPostedAt, null);
  assert.match(seen.minorsError, /rate limited/);
});

test("a re-entry retry whose post throws logs it and does not stop the run (#57 review)", async () => {
  const { repo, dag } = makeRepo([task("204")], { 204: "passed" });
  stateBelongsToEpic(repo, "203");
  const verify = async () => report();
  assert.equal(
    await close({ repo, dag, verify, commentOnEpic: () => ({ status: 1, stderr: "gh: API rate limit" }) }),
    0,
  );
  assert.equal(
    await close({ repo, dag, verify, commentOnEpic: () => { throw new Error("ENOSPC: no space left on device"); } }),
    0,
    autoLog(repo),
  );
  const state = readState(repo);
  assert.equal(state.epicClose.closeout.issueCommentedAt, null, "still owed, so the next run retries it");
  assert.match(state.epicClose.closeout.issueCommentError, /ENOSPC/);
});

const scopeState = (verifications) => {
  const state = closedState();
  state.tasks = Object.fromEntries(Object.entries(verifications)
    .map(([id, taskVerification]) => [id, { lifecycle: "passed", taskVerification }]));
  return state;
};
const SCOPE_HEADING = "## Files outside a ticket's Allowed paths";

test("the closeout lists each task's out-of-scope files and names the new files no ticket allows", () => {
  const dag = dagOf(
    task("204", { ticketPaths: ["src/a", "src/a/**"] }),
    task("205", { ticketPaths: ["src/b", "src/b/**"] }),
    task("206", { ticketPaths: ["**"] }),
  );
  const markdown = renderCloseout(dag, scopeState({
    204: { keptOutsideDeclaredPaths: ["src/b/new.js", "src/c/new.js", "src/c/old.js"], newFilesOutsideDeclaredPaths: ["src/b/new.js", "src/c/new.js"] },
    205: { keptOutsideDeclaredPaths: [], newFilesOutsideDeclaredPaths: [] },
    206: { keptOutsideDeclaredPaths: null },
  }), null);
  const section = markdown.slice(markdown.indexOf(SCOPE_HEADING)).split("\n## ")[0];
  assert.match(section, /^- \*\*204\*\*: `src\/b\/new\.js`, `src\/c\/new\.js`, `src\/c\/old\.js`$/m);
  assert.match(section, /^New files no ticket allows: `src\/c\/new\.js` \(204\)$/m, "205 allows src/b, and 206 allows nothing by declaring nothing");
  assert.doesNotMatch(section, /\*\*205\*\*/, "a lane that stayed in scope has no line");
  assert.match(section, /^Not checked[^\n]*: 206$/m);
});

test("the closeout says nothing about scope when every checked lane stayed inside its ticket", () => {
  const dag = dagOf(task("204", { ticketPaths: ["src/a", "src/a/**"] }));
  assert.equal(renderCloseout(dag, scopeState({ 204: { keptOutsideDeclaredPaths: [] } }), null).includes(SCOPE_HEADING), false);
});

test("a lane whose new files could not be read says so, and a long list is cut with its count", () => {
  const dag = dagOf(task("204", { ticketPaths: ["src/a", "src/a/**"] }));
  const kept = Array.from({ length: 30 }, (_, index) => `gen/f${index}.js`);
  const markdown = renderCloseout(dag, scopeState({ 204: { keptOutsideDeclaredPaths: kept, newFilesOutsideDeclaredPaths: null } }), null);
  assert.match(markdown, /`gen\/f24\.js` and 5 more$/m);
  assert.doesNotMatch(markdown, /gen\/f25\.js/);
  assert.match(markdown, /^New files could not be read for: 204$/m);
});

test("epic_ended evidence names an unwired symbol that only appears inside another word of a must-fix line (#152)", () => {
  const review = { status: "ok", mustFix: ["the target is not saved"], unwired: [{ symbol: "get", file: "api.ts" }] };
  assert.deepEqual(reviewItemsForOwner(review).mustFix.map((entry) => entry.text),
    ["the target is not saved", "`get` (`api.ts`) has no non-test caller"]);
  const named = { ...review, mustFix: ["`get` in api.ts is never called"] };
  assert.equal(reviewItemsForOwner(named).mustFix.length, 1);
});
