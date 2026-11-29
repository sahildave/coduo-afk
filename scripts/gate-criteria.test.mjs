// A `gate: after` task's criteria describe what the human does at the gate, so
// the closeout review cannot judge them (#78). They stay out of its counts, its
// recommendation and the fixer's queue, and the closeout shows them under the
// gate as the human's checklist.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractAcceptanceCriteria,
  gateChecklist,
  parseVerifierOutput,
  verifierDecision,
  verifierReportCounts,
} from "./verifier.mjs";
import { fixerItems } from "./fixer.mjs";
import { closeoutFixerSkips, renderCloseout } from "./auto.mjs";

const BUILT = "## Objective\nBuild it.\n\n## Acceptance criteria\n- `npm test` passes\n- the CLI exits 0\n";
const GATE = "## Objective\nLook at it.\n\n## Acceptance criteria\n- `afk epic 1 --accept=3` has run\n- the running app shows the new panel\n";

const dag = (gate) => ({
  epic: { id: "1", title: "Panel" },
  branch: "feat/1-panel",
  tasks: [
    { id: "2", title: "Build", dependsOn: [], body: BUILT },
    { id: "3", title: "Human check", dependsOn: ["2"], body: GATE, ...gate },
  ],
});

const review = (criteria) =>
  parseVerifierOutput({
    text: `\`\`\`json\n${JSON.stringify({
      summary: "Built.",
      criteria: [
        ...criteria.map((entry) => ({ id: entry.id, verdict: "met", evidence: "ran it" })),
        { id: "3.1", verdict: "unmet", evidence: "no acceptance recorded" },
        { id: "3.2", verdict: "unknown", evidence: "needs a simulator" },
      ],
      findings: [],
      mustFix: [],
    })}\n\`\`\`\n`,
    criteria,
    agentStatus: 0,
  });

for (const [shape, gate] of [["a DAG task (gateAfter)", { gateAfter: true }], ["a spec task (gate: after)", { gate: "after" }]]) {
  test(`#78: ${shape}'s criteria stay out of the counts, the recommendation and the fixer's queue`, () => {
    const criteria = extractAcceptanceCriteria(dag(gate));
    assert.deepEqual(criteria.map((entry) => entry.id), ["2.1", "2.2"]);
    const report = review(criteria);
    const counts = verifierReportCounts(report);
    assert.equal(counts.criteriaTotal, 2);
    assert.equal(counts.criteria.met, 2);
    assert.equal(counts.criteria.unmet + counts.criteria.unknown, 0);
    assert.equal(verifierDecision(report).recommendation, "clean");
    assert.deepEqual(fixerItems(report), []);
    assert.deepEqual(
      gateChecklist(dag(gate)).map((entry) => [entry.id, entry.taskId, entry.text]),
      [
        ["3.1", "3", "`afk epic 1 --accept=3` has run"],
        ["3.2", "3", "the running app shows the new panel"],
      ],
    );
  });
}

test("#78: the closeout lists the gate's criteria under the gate with its acceptance state", () => {
  const closed = (acceptances) => ({
    tasks: { 2: { lifecycle: "passed" }, 3: { lifecycle: acceptances["3"] ? "passed" : "awaiting_acceptance" } },
    epicClose: { lifecycle: "closed", outcome: "complete", closedAt: "2026-11-29T10:00:00.000Z", acceptances, verifier: { skipped: "test" } },
  });
  const section = (markdown) => markdown.slice(markdown.indexOf("## Human acceptance"));

  const awaiting = section(renderCloseout(dag({ gateAfter: true }), closed({}), null));
  assert.match(awaiting, /⏳ 3 awaiting acceptance/);
  assert.match(awaiting, /\n {2}- \[ \] `afk epic 1 --accept=3` has run\n {2}- \[ \] the running app shows the new panel/);

  const accepted = section(renderCloseout(
    dag({ gateAfter: true }),
    closed({ 3: { at: "2026-11-29T09:30:00.000Z", by: "human", note: null } }),
    null,
  ));
  assert.match(accepted, /✅ 3 accepted 2026-11-29T09:30:00.000Z/);
  assert.match(accepted, /\n {2}- \[x\] `afk epic 1 --accept=3` has run\n {2}- \[x\] the running app shows the new panel/);

  // (#78 review) A delegate's acceptance is a condition met, not a person who did
  // each check, so its boxes stay unticked.
  const delegated = section(renderCloseout(
    dag({ gateAfter: true }),
    closed({ 3: { at: "2026-11-29T09:30:00.000Z", by: "delegate", condition: "CI green", note: null } }),
    null,
  ));
  assert.match(delegated, /✅ 3 accepted 2026-11-29T09:30:00.000Z by the delegate under "CI green"/);
  assert.match(delegated, /\n {2}- \[ \] `afk epic 1 --accept=3` has run\n {2}- \[ \] the running app shows the new panel/);
});

test("#78 review: the closeout fix pass skips a gate's criteria, even from a report saved before #78", () => {
  const gated = dag({ gateAfter: true });
  const skips = closeoutFixerSkips(gated, { tasks: { 2: { lifecycle: "passed" }, 3: { lifecycle: "passed" } } });
  assert.ok(skips.includes("3"), JSON.stringify(skips));
  assert.ok(!skips.includes("2"), "a built task that passed is still the fixer's");
  // A pre-#78 report that scored the gate's criteria queues none of them.
  const stale = { criteria: [{ id: "3.1", taskId: "3", verdict: "unknown", text: "`afk epic 1 --accept=3` has run", evidence: "a person does this" }], findings: [], mustFix: [] };
  assert.deepEqual(fixerItems(stale, { skipTasks: skips }), []);
});
