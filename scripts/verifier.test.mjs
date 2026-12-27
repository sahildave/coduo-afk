import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { networkRules, preflightSettings, roleFor, rolePrompt } from "./roles.mjs";
import { buildAgentCommand } from "./lib.mjs";
import { renderCloseoutReview } from "./finish.mjs";
import {
  VERIFIER_REPORT_VERSION,
  verifierScratchReportPath,
  collectReach,
  criteriaLinesIn,
  detectSkippedGates,
  extractAcceptanceCriteria,
  lastJsonBlock,
  markStaleEvidence,
  normalizeReport,
  parseVerifierOutput,
  readVerifierReport,
  renderVerifierMarkdown,
  renderVerifierOutcome,
  runVerifier,
  spawnVerifier,
  verifierAgent,
  verifierDecision,
  verifierReportCounts,
  verifierReportPath,
  verifierSettingsArg,
  verifierSpawnPlan,
} from "./verifier.mjs";

const STREAM_PATH = join(mkdtempSync(join(tmpdir(), "afk-stream-")), "stream.jsonl");

const CHILD_BODY = `## Objective
Parse the keymap file.

## Read first
- AGENTS.md

## Acceptance criteria
- \`parseKeymap("")\` returns \`[]\`
- [ ] a duplicate binding throws \`DuplicateBinding\`
1. the parser is pure

## Allowed paths
- src/keymap/**

## Prohibited
- no new dependencies
`;

const DAG = {
  epic: { id: "255", title: "Keymap" },
  branch: "feat/255-keymap",
  tasks: [
    { id: "256", title: "Parser", dependsOn: [], body: CHILD_BODY },
    { id: "257", title: "Renderer", dependsOn: ["256"], body: "## Objective\nDraw it.\n" },
  ],
};

const CRITERIA = extractAcceptanceCriteria(DAG);

test("criteria come from the child issues' `## Acceptance criteria` section", () => {
  assert.deepEqual(
    CRITERIA.map((entry) => entry.id),
    ["256.1", "256.2", "256.3"],
  );
  assert.equal(CRITERIA[0].taskId, "256");
  assert.equal(CRITERIA[0].text, '`parseKeymap("")` returns `[]`');
  assert.equal(CRITERIA[1].text, "a duplicate binding throws `DuplicateBinding`");
  assert.equal(CRITERIA[2].text, "the parser is pure");
});

test("the section ends at the next heading, so neighbouring sections stay out", () => {
  const texts = CRITERIA.map((entry) => entry.text);
  assert.ok(!texts.some((text) => text.includes("src/keymap")), "Allowed paths excluded");
  assert.ok(!texts.some((text) => text.includes("dependencies")), "Prohibited excluded");
  assert.ok(!texts.some((text) => text.includes("AGENTS.md")), "Read first excluded");
});

test("a task with no criteria section contributes none, and does not throw", () => {
  assert.equal(CRITERIA.filter((entry) => entry.taskId === "257").length, 0);
  assert.deepEqual(extractAcceptanceCriteria({ tasks: [{ id: "9", body: null }] }), []);
  assert.deepEqual(extractAcceptanceCriteria({}), []);
  assert.deepEqual(criteriaLinesIn(undefined), []);
});

test("a `/to-spec` epic body yields nothing — the criteria are not on the epic", () => {
  const epicBody = [
    "## Problem Statement",
    "Keymaps are hand-rolled.",
    "## Solution",
    "- parse them",
    "## Out of Scope",
    "- rebinding UI",
  ].join("\n");
  assert.deepEqual(extractAcceptanceCriteria({ tasks: [] }, epicBody), []);
  const withCriteria = extractAcceptanceCriteria(
    { epic: { id: "255" }, tasks: [] },
    "## Acceptance criteria\n- the CLI exits 0\n",
  );
  assert.deepEqual(withCriteria, [
    { id: "epic.1", taskId: "255", source: "epic", text: "the CLI exits 0" },
  ]);
});

test("a nested subheading inside the section keeps its bullets", () => {
  const lines = criteriaLinesIn(
    "## Acceptance criteria\n- one\n### Edge cases\n- two\n## Prohibited\n- three\n",
  );
  assert.deepEqual(lines, ["one", "two"]);
});

test("a soft-wrapped criterion folds into one line instead of being cut at the break", () => {
  const body = [
    "## Acceptance criteria",
    "",
    "- The permission payload carries an option id rather than an allow/deny",
    "  boolean, and the store's reducer maps it to the filled primary.",
    "- `npm run check:all` is green.",
  ].join("\n");
  assert.deepEqual(criteriaLinesIn(body), [
    "The permission payload carries an option id rather than an allow/deny boolean, and the store's reducer maps it to the filled primary.",
    "`npm run check:all` is green.",
  ]);
});

test("a blank line ends a continuation, so a following paragraph stays a preamble", () => {
  const body = [
    "## Acceptance criteria",
    "",
    "- one criterion that",
    "  wraps once",
    "",
    "  This paragraph is prose about the section, not part of the bullet.",
    "- two",
  ].join("\n");
  assert.deepEqual(criteriaLinesIn(body), ["one criterion that wraps once", "two"]);
});

test("a flush-left paragraph ends the fold, so nothing jumps over it", () => {
  const body = [
    "## Acceptance criteria",
    "- a criterion",
    "flush-left prose the section ignores",
    "  an indented line that belongs to that prose, not to the bullet",
  ].join("\n");
  assert.deepEqual(criteriaLinesIn(body), ["a criterion"]);
});

test("a nested bullet stays its own criterion, and a heading still closes the section", () => {
  const body = [
    "## Acceptance criteria",
    "- one",
    "  - one point five",
    "    still one point five",
    "## Allowed paths",
    "  src/a.ts continued",
  ].join("\n");
  assert.deepEqual(criteriaLinesIn(body), ["one", "one point five still one point five"]);
});

const GOOD_BLOCK = {
  summary: "Two lanes landed; the parser is solid, the renderer is not.",
  criteria: [
    { id: "256.1", verdict: "met", evidence: "src/keymap/parse.test.ts" },
    { id: "256.2", verdict: "unmet", evidence: "no DuplicateBinding anywhere" },
    { id: "256.3", verdict: "met", evidence: "parseKeymap is pure" },
  ],
  findings: [
    { axis: "standards", severity: "minor", title: "Mysterious Name `k`", file: "src/a.ts" },
    { axis: "spec", severity: "blocker", title: "Duplicate detection missing", detail: "Spec line 12." },
  ],
  mustFix: ["Implement DuplicateBinding before shipping."],
};

const agentText = (block = GOOD_BLOCK, prose = "## Standards\nAll fine.\n\n## Spec\nMostly.\n") =>
  `${prose}\n\`\`\`json\n${JSON.stringify(block, null, 2)}\n\`\`\`\n`;

const parsed = (overrides = {}) =>
  parseVerifierOutput({
    text: agentText(),
    raw: agentText(),
    criteria: CRITERIA,
    agentStatus: 0,
    ...overrides,
  });

test("the last fenced json block wins, so prose may quote json freely", () => {
  const text = [
    "The reviewer found this config wrong:",
    "```json",
    '{ "summary": "THIS IS QUOTED PROSE, NOT THE REPORT" }',
    "```",
    "Report:",
    "```json",
    '{ "summary": "the real one" }',
    "```",
  ].join("\n");
  assert.equal(lastJsonBlock(text).summary, "the real one");
});

test("a trailing block that is not json falls back to the one above it", () => {
  const text = "```json\n{ \"summary\": \"real\" }\n```\n\n```\nnot json at all\n```\n";
  assert.equal(lastJsonBlock(text).summary, "real");
  assert.equal(lastJsonBlock("no fences here"), null);
  assert.equal(lastJsonBlock("```json\n[1,2,3]\n```"), null, "an array is not a report");
});

test("a well-formed review parses into the schema", () => {
  const report = parsed();
  assert.equal(report.version, VERIFIER_REPORT_VERSION);
  assert.equal(report.status, "ok");
  assert.deepEqual(report.problems, []);
  assert.equal(report.criteria.length, 3);
  assert.equal(report.criteria[0].verdict, "met");
  assert.equal(report.criteria[1].verdict, "unmet");
  assert.equal(report.findings.length, 2);
  assert.equal(report.mustFix.length, 1);
  assert.match(report.prose, /## Standards/, "the prose review is kept, not discarded");
});

test("the schema has no field for a verdict, and a model-supplied one is dropped", () => {
  const report = parsed({
    text: agentText({ ...GOOD_BLOCK, passed: true, complete: true, approved: "yes" }),
  });
  assert.ok(!("passed" in report), "no `passed` survives normalisation");
  assert.ok(!("complete" in report), "no `complete` survives normalisation");
  assert.ok(!("approved" in report), "no `approved` survives normalisation");
});

test("a criterion the model did not answer is `unknown`, not dropped and not met", () => {
  const report = parsed({
    text: agentText({ ...GOOD_BLOCK, criteria: [{ id: "256.1", verdict: "met" }] }),
  });
  assert.equal(report.criteria.length, 3, "the runner's list, not the model's");
  assert.equal(report.criteria[1].verdict, "unknown");
  assert.equal(report.criteria[1].evidence, null);
});

test("a verdict for a criterion nobody asked about is discarded", () => {
  const report = parsed({
    text: agentText({
      ...GOOD_BLOCK,
      criteria: [...GOOD_BLOCK.criteria, { id: "999.1", verdict: "met", evidence: "invented" }],
    }),
  });
  assert.deepEqual(
    report.criteria.map((entry) => entry.id),
    ["256.1", "256.2", "256.3"],
  );
});

test("out-of-range enums degrade rather than crash", () => {
  const report = normalizeReport(
    {
      criteria: [{ id: "256.1", verdict: "PROBABLY" }],
      findings: [{ axis: "vibes", severity: "catastrophic", title: "" }],
      mustFix: [null, "  ", "real one"],
    },
    CRITERIA,
  );
  assert.equal(report.criteria[0].verdict, "unknown");
  assert.equal(report.findings[0].axis, "spec");
  assert.equal(report.findings[0].severity, "minor");
  assert.equal(report.findings[0].title, "(untitled finding)");
  assert.deepEqual(report.mustFix, ["real one"]);
});

test("no json block at all is `unparseable`, and the prose survives", () => {
  const report = parsed({ text: "## Standards\nI read the diff and here is prose.\n" });
  assert.equal(report.status, "unparseable");
  assert.match(report.problems[0], /no fenced `json` report block/);
  assert.match(report.prose, /here is prose/);
  assert.equal(report.criteria.length, 3, "every criterion still listed, all unknown");
  assert.ok(report.criteria.every((entry) => entry.verdict === "unknown"));
});

test("a non-zero exit is `agent_failed`, and a timeout says so specifically", () => {
  assert.equal(parsed({ agentStatus: 7 }).status, "agent_failed");
  assert.match(parsed({ agentStatus: 7 }).problems[0], /exited 7/);
  assert.match(parsed({ agentStatus: 1, timedOut: true }).problems[0], /timeout/);
});

test("an expired login is `auth_failed` and names the same fix auto.mjs names", () => {
  const report = parsed({
    agentStatus: 1,
    raw: '{"type":"result","error":"OAuth session expired"}',
  });
  assert.equal(report.status, "auth_failed");
  assert.match(report.problems[0], /claude auth login/);
  assert.equal(verifierDecision(report).recommendation, "inconclusive");
});

test("a review that read code quoting the expired-login text is not `auth_failed`", () => {
  const quoted = JSON.stringify({
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_x", content: 'const authDeath = "Failed to authenticate. API Error: 401 authentication_error OAuth session expired";' }] },
  });
  const report = parsed({ raw: `${quoted}\n`, text: agentText() });
  assert.equal(report.status, "ok");
  assert.notEqual(verifierDecision(report).recommendation, "inconclusive");
});

test("a review whose own prose quotes the expired-login text keeps its findings", () => {
  const report = parsed({ raw: "{}", text: `The pattern matches authentication_error.\n${agentText()}` });
  assert.equal(report.status, "ok");
  assert.ok(report.findings.length > 0);
});

test("an empty-but-valid block is called out rather than read as clean", () => {
  const report = parsed({ text: agentText({ criteria: [], findings: [], mustFix: [] }) });
  assert.equal(report.status, "ok");
  assert.match(report.problems[0], /treat it as no review, not as a clean one/);
});

test("a finding stated only in the prose is counted, named in problems and listed in the closeout", () => {
  const prose = [
    "## Standards findings",
    "- **Two unfinished retry loops in the sync worker** in `src/sync.ts:12`",
    "- **Keymap parser swallows errors** in `src/legacy/keymap.ts:4`",
    "",
  ].join("\n");
  const block = { ...GOOD_BLOCK, findings: [{ axis: "standards", severity: "minor", title: "Keymap parser swallows errors", detail: "a bare catch", file: "src/parser.ts:9" }] };
  const report = parsed({ text: agentText(block, prose) });
  assert.equal(report.status, "ok");
  assert.equal(report.unparsedFindings, 2, "the same title in another file is another finding");
  assert.deepEqual(report.proseFindings.map((entry) => entry.file), ["src/sync.ts:12", "src/legacy/keymap.ts:4"]);
  assert.equal(report.findings.length, 1, "a prose line never becomes a structured finding");
  assert.equal(report.problems.filter((line) => /2 possible finding\(s\) stated in the prose are not in the report/.test(line)).length, 1);
  const markdown = renderVerifierMarkdown(report);
  assert.match(markdown, /Stated in prose, not in the report — 2/);
  assert.match(markdown, /- Two unfinished retry loops in the sync worker \(`src\/sync\.ts:12`\)/);
});

test("prose that only restates the JSON findings drops nothing", () => {
  const prose = [
    "## Findings",
    "1. **Parser errors are swallowed** — the bare catch in `src/parser.ts:9` hides them.",
    "- Implement `DuplicateBinding` before this ships",
    "",
  ].join("\n");
  const block = { ...GOOD_BLOCK, findings: [{ axis: "standards", severity: "major", title: "A bare catch swallows parser errors", detail: null, file: "src/parser.ts:9" }] };
  const report = parsed({ text: agentText(block, prose) });
  assert.equal(report.unparsedFindings, 0);
  assert.deepEqual(report.problems, []);
  assert.doesNotMatch(renderVerifierMarkdown(report), /Stated in prose/);
});

test("a skipped gate the model declares is kept in the report", () => {
  const report = parsed({
    text: agentText({
      ...GOOD_BLOCK,
      skipped: [
        { tool: "gh", reason: "denied by the sandbox; issue bodies unread" },
        "lint",
      ],
    }),
  });
  assert.deepEqual(report.skipped, [
    { tool: "gh", reason: "denied by the sandbox; issue bodies unread" },
    { tool: "lint", reason: null },
  ]);
});

test("a `gates` list is honoured too, and gates that ran are not listed", () => {
  const report = parsed({
    text: agentText({
      ...GOOD_BLOCK,
      gates: [
        { tool: "build", ran: true },
        { tool: "tests", ran: false, reason: "node_modules is unwritable" },
      ],
    }),
  });
  assert.deepEqual(report.skipped, [
    { tool: "tests", reason: "node_modules is unwritable" },
  ]);
});

test("an undeclared skip is recovered from the prose, conservatively", () => {
  const report = parsed({
    text: agentText(
      { ...GOOD_BLOCK, criteria: [] },
      "`gh` is not available in this sandbox, so I could not read the issue bodies.\nI also could not run lint: bun install fails on a read-only tree.\n`npx ast-grep` returned 403.\n",
    ),
  });
  assert.deepEqual(
    report.skipped.map((entry) => entry.tool),
    ["gh", "lint", "ast-grep"],
  );
  assert.match(report.skipped[0].reason, /not available in this sandbox/);
});

test("prose that says the gates ran produces no skips", () => {
  const report = parsed({
    text: agentText(
      GOOD_BLOCK,
      "I ran lint, the test suite and the build; all three pass. `gh` read every child issue.\n",
    ),
  });
  assert.deepEqual(report.skipped, []);
  assert.deepEqual(parsed().skipped, []);
});

test("a declared list turns the prose detector off, rather than doubling it", () => {
  const report = parsed({
    text: agentText(
      { ...GOOD_BLOCK, skipped: [{ tool: "gh", reason: "denied" }] },
      "I could not run lint either.\n",
    ),
  });
  assert.deepEqual(report.skipped, [{ tool: "gh", reason: "denied" }]);
});

test("a declared EMPTY `skipped` turns the prose detector off too", () => {
  const report = parsed({
    text: agentText(
      { ...GOOD_BLOCK, skipped: [] },
      "I could not run lint: the temp directory is not writable.\n",
    ),
  });
  assert.deepEqual(report.skipped, []);
});

test("the prose detector does not fire on review prose about gates", () => {
  for (const line of [
    "The runner skipped the lint step when the tree was dirty.",
    "One test is skipped with it.skip and should be enabled.",
    "Task 3 cannot build the report without the ledger.",
  ]) {
    assert.deepEqual(detectSkippedGates(line), [], `false positive on: ${line}`);
  }
});

test("the prose detector still fires on the reviewer's own un-run gates", () => {
  for (const [line, tool] of [
    ["`gh` is not available in this sandbox, so I could not read the issue bodies", "gh"],
    ["I could not run lint: the temp directory is not writable", "lint"],
    ["`npx ast-grep` returned 403, so the structural check did not run", "ast-grep"],
    [
      "node_modules is not writable in the verifier checkout, so I could not run the test suite",
      "tests",
    ],
  ]) {
    assert.deepEqual(
      detectSkippedGates(line).map((entry) => entry.tool),
      [tool],
      `missed: ${line}`,
    );
  }
});

test("a skipped gate is visible in the verdict surface, not only in the prose", () => {
  const report = parsed({
    text: agentText(
      { summary: "All good.", criteria: [], findings: [], mustFix: [] },
      "`gh` is not available in this sandbox.\n",
    ),
    criteria: [],
  });
  const decision = verifierDecision(report);
  assert.ok(
    decision.notes.some((note) => /could not run/.test(note) && /gh/.test(note)),
    `expected a gate note, got ${JSON.stringify(decision.notes)}`,
  );
  const markdown = renderVerifierMarkdown(report);
  assert.match(markdown, /gh/);
  assert.match(markdown, /did not run/i);
  assert.match(renderVerifierOutcome(report), /gh/);
});

test("the decision is the runner's arithmetic over the model's observations", () => {
  const report = parsed();
  assert.deepEqual(report.counts.criteria, { met: 2, partial: 0, unmet: 1, unknown: 0 });
  assert.equal(report.counts.findings.blocker, 1);
  assert.equal(report.counts.mustFix, 1);
  const decision = verifierDecision(report);
  assert.equal(decision.recommendation, "must-fix");
  assert.ok(decision.blocking.some((item) => /1 blocker finding/.test(item)));
  assert.ok(decision.blocking.some((item) => /1 must-fix item/.test(item)));
});

test("a lying total cannot move the decision", () => {
  const report = parsed({
    text: agentText({ ...GOOD_BLOCK, counts: { findings: { blocker: 0 } }, mustFix: [] }),
  });
  assert.equal(report.counts.findings.blocker, 1, "recounted from findings[]");
  assert.equal(verifierDecision(report).recommendation, "must-fix");
});

test("`verifierDecision` returns a recommendation, never a lifecycle", () => {
  const decision = verifierDecision(parsed());
  assert.deepEqual(Object.keys(decision).sort(), ["blocking", "judgement", "notes", "recommendation", "skippedGates"]);
  for (const key of ["lifecycle", "passed", "complete", "status", "closed"]) {
    assert.ok(!(key in decision), `no \`${key}\` — this function closes nothing`);
  }
  const source = readFileSync(
    fileURLToPath(new URL("./verifier.mjs", import.meta.url)),
    "utf8",
  );
  assert.doesNotMatch(source, /saveState|lifecycle\s*=|queueStatus/);
});

test("a /code-review that did not run is never clean, even with every criterion met", () => {
  const report = parsed({
    text: agentText({
      summary: "Reviewed by hand.",
      criteria: CRITERIA.map((entry) => ({ id: entry.id, verdict: "met", evidence: "x" })),
      findings: [],
      mustFix: [],
      skipped: [{ tool: "/code-review", reason: "it found no base for cloud-mode" }],
    }),
  });
  const decision = verifierDecision(report);
  assert.equal(decision.recommendation, "unverified");
  assert.equal(decision.judgement, "inconclusive");
  assert.match(decision.blocking[0], /\/code-review did not run: it found no base/);
});

test("a skipped /code-review never outranks a must-fix item", () => {
  const report = parsed({
    text: agentText({
      ...CLEAN_BLOCK,
      mustFix: ["sub adds instead of subtracting"],
      skipped: [{ tool: "/code-review", reason: "no base" }],
    }),
  });
  const decision = verifierDecision(report);
  assert.equal(decision.recommendation, "unverified");
  assert.equal(decision.judgement, "must-fix");
  assert.deepEqual(decision.blocking, ["1 must-fix item"]);
});

test("a skipped /code-review never outranks an unmet criterion", () => {
  const report = parsed({
    text: agentText({
      ...CLEAN_BLOCK,
      criteria: CRITERIA.map((entry, index) => ({
        id: entry.id,
        verdict: index === 0 ? "unmet" : "met",
        evidence: "x",
      })),
      skipped: [{ tool: "/code-review", reason: "no base" }],
    }),
  });
  const decision = verifierDecision(report);
  assert.equal(decision.recommendation, "unverified");
  assert.equal(decision.judgement, "criteria-unmet");
  assert.deepEqual(decision.blocking, ["1 unmet"]);
});

const BLOCKER_BLOCK = {
  summary: "One blocker.",
  criteria: CRITERIA.map((entry) => ({ id: entry.id, verdict: "met", evidence: "x" })),
  findings: [{ axis: "spec", severity: "blocker", title: "Renderer missing", howToShowItFails: "node render.test.mjs" }],
  mustFix: [],
};

test("a blocker with skipped gates is `unverified` on the Recommendation line and keeps `must-fix` beside it", () => {
  const skipped = [{ tool: "build", reason: "no node_modules" }, { tool: "tests", reason: null }];
  const blind = parsed({ text: agentText({ ...BLOCKER_BLOCK, skipped }) });
  const decision = verifierDecision(blind);
  assert.equal(decision.recommendation, "unverified");
  assert.equal(decision.judgement, "must-fix");
  assert.deepEqual(decision.skippedGates, ["build", "tests"]);
  const line = renderVerifierMarkdown(blind).split("\n").find((text) => text.includes("Recommendation:"));
  assert.match(line, /Recommendation: `unverified` \(could not run: build, tests; judged `must-fix`/);

  const sighted = parsed({ text: agentText({ ...BLOCKER_BLOCK, skipped: [] }) });
  assert.equal(verifierDecision(sighted).recommendation, "must-fix");
  assert.equal(verifierDecision(sighted).judgement, "must-fix");
  assert.match(renderVerifierMarkdown(sighted), /\*\*Recommendation: `must-fix`\*\*/);
});

test("a report that could not be read stays `inconclusive` even when its prose names a skipped gate", () => {
  const unread = parsed({ text: "I could not run lint: the temp directory is not writable." });
  assert.ok(unread.skipped.length > 0);
  assert.equal(verifierDecision(unread).recommendation, "inconclusive");
});

test("clean, criteria-unmet and inconclusive are each reachable", () => {
  const clean = parsed({
    text: agentText({
      summary: "All good.",
      criteria: CRITERIA.map((entry) => ({ id: entry.id, verdict: "met", evidence: "x" })),
      findings: [{ axis: "standards", severity: "minor", title: "nit" }],
      mustFix: [],
    }),
  });
  assert.equal(verifierDecision(clean).recommendation, "clean");

  const unmet = parsed({
    text: agentText({
      summary: "Half done.",
      criteria: [
        { id: "256.1", verdict: "met", evidence: "x" },
        { id: "256.2", verdict: "partial", evidence: "y" },
        { id: "256.3", verdict: "met", evidence: "z" },
      ],
      findings: [],
      mustFix: [],
    }),
  });
  assert.equal(verifierDecision(unmet).recommendation, "criteria-unmet");

  assert.equal(verifierDecision(null).recommendation, "inconclusive");
  assert.equal(
    verifierDecision(parsed({ text: "no block" })).recommendation,
    "inconclusive",
  );
});

const CLEAN_BLOCK = {
  summary: "Everything landed.",
  criteria: CRITERIA.map((entry) => ({ id: entry.id, verdict: "met", evidence: "x" })),
  findings: [],
  mustFix: [],
};

test("an unwired symbol is a must-fix decided in code, not by the model", () => {
  const report = parsed({
    text: agentText({
      ...CLEAN_BLOCK,
      unwired: [{ symbol: "FieldKindIcon", file: "src/features/shared/components/FieldGlyph.tsx" }],
    }),
  });
  assert.equal(report.counts.mustFix, 0, "the model asked for nothing");
  assert.equal(report.counts.unwired, 1);
  const decision = verifierDecision(report);
  assert.equal(decision.recommendation, "must-fix");
  assert.ok(decision.blocking.some((item) => /no non-test caller/.test(item)));
});

test("a seam the review did not open is a must-fix; one it read is not", () => {
  const unread = parsed({
    text: agentText({
      ...CLEAN_BLOCK,
      seams: [
        { file: "src/features/filters/components/FilterBar.tsx", tasks: ["657", "661"], read: false },
      ],
    }),
  });
  assert.equal(unread.counts.seams, 1);
  assert.equal(unread.counts.seamsUnread, 1);
  assert.equal(verifierDecision(unread).recommendation, "must-fix");

  const read = parsed({
    text: agentText({
      ...CLEAN_BLOCK,
      seams: [
        {
          file: "src/features/filters/components/FilterBar.tsx",
          tasks: ["657", "661"],
          read: true,
          note: "661 re-skinned the chips 657 had just made; the merged render is coherent.",
        },
      ],
    }),
  });
  assert.equal(read.counts.seamsUnread, 0);
  assert.equal(verifierDecision(read).recommendation, "clean");
});

test("a seam that does not say it was read counts as unread", () => {
  for (const value of [undefined, null, "yes", 1]) {
    const report = parsed({
      text: agentText({ ...CLEAN_BLOCK, seams: [{ file: "a.ts", tasks: ["1", "2"], read: value }] }),
    });
    assert.equal(report.seams[0].read, false, `read: ${JSON.stringify(value)}`);
    assert.equal(verifierDecision(report).recommendation, "must-fix");
  }
});

test("a reach finding keeps its axis instead of being filed under spec", () => {
  const report = parsed({
    text: agentText({
      ...CLEAN_BLOCK,
      findings: [
        { axis: "reach", severity: "major", title: "The version guard covers 3 of 5 call sites" },
      ],
    }),
  });
  assert.equal(report.findings[0].axis, "reach");
  assert.match(renderVerifierMarkdown(report), /Reach — 1 finding\(s\)/);
});

test("the Reach lists render, and an epic with neither gets no empty section", () => {
  const report = parsed({
    text: agentText({
      ...CLEAN_BLOCK,
      seams: [{ file: "src/domain/filter.ts", tasks: ["657", "661"], read: false }],
      unwired: [{ symbol: "FieldKindIcon", file: "src/features/shared/components/FieldGlyph.tsx" }],
    }),
  });
  const markdown = renderVerifierMarkdown(report);
  assert.match(markdown, /Reach — 1 unwired, 1 lane seam\(s\)/);
  assert.match(markdown, /1 unread/);
  assert.match(markdown, /FieldKindIcon/);
  assert.match(markdown, /not opened by this review/);
  assert.doesNotMatch(renderVerifierMarkdown(parsed({ text: agentText(CLEAN_BLOCK) })), /lane seam/);
});

test("the runner's Reach evidence reaches the prompt the verifier reads", () => {
  const prompt = rolePrompt(roleFor("verifier"), null, {
    epic: { id: 654 },
    branch: "feat/654",
    schema: "{}",
    criteria: [],
    tasks: [],
    reach: {
      seams: [{ file: "src/features/filters/components/FilterBar.tsx", tasks: ["657", "661"] }],
      undeclaredWrites: [{ taskId: "657", paths: ["src/components/ui/dropdown-menu.tsx"] }],
      untouchedAllowed: [{ taskId: "658", paths: ["src/features/board/**"] }],
    },
  });
  assert.match(prompt, /Step 1c — The Reach axis/);
  assert.match(prompt, /src\/features\/filters\/components\/FilterBar\.tsx` — #657, #661/);
  assert.match(prompt, /#657: `src\/components\/ui\/dropdown-menu\.tsx`/);
  assert.match(prompt, /#658: `src\/features\/board\/\*\*`/);
});

test("the computed unwired list reaches the prompt as fact, and its absence as absence", () => {
  const withList = rolePrompt(roleFor("verifier"), null, {
    epic: { id: 654 }, branch: "feat/654", schema: "{}", criteria: [], tasks: [],
    reach: {
      seams: [], undeclaredWrites: [], untouchedAllowed: [],
      unwired: [{ file: "src/features/shared/components/FieldGlyph.tsx", symbol: "FieldKindIcon" }],
    },
  });
  assert.match(withList, /`FieldKindIcon` — `src\/features\/shared\/components\/FieldGlyph\.tsx`/);
  const empty = rolePrompt(roleFor("verifier"), null, {
    epic: { id: 654 }, branch: "feat/654", schema: "{}", criteria: [], tasks: [],
    reach: { seams: [], undeclaredWrites: [], untouchedAllowed: [], unwired: [] },
  });
  assert.match(empty, /Unwired exports: none/);
  const absent = rolePrompt(roleFor("verifier"), null, {
    epic: { id: 654 }, branch: "feat/654", schema: "{}", criteria: [], tasks: [],
    reach: { seams: [], undeclaredWrites: [], untouchedAllowed: [], unwired: null },
  });
  assert.match(absent, /Unwired exports: not computed/);
});

test("no Reach evidence says so rather than rendering an empty section", () => {
  const prompt = rolePrompt(roleFor("verifier"), null, {
    epic: { id: 654 },
    branch: "feat/654",
    schema: "{}",
    criteria: [],
    tasks: [],
  });
  assert.match(prompt, /the runner computed none for this epic/);
  assert.doesNotMatch(prompt, /\{\{reachBlock\}\}/);
});

test("`unknown` criteria surface as a note, not as a silent pass", () => {
  const report = parsed({
    text: agentText({
      summary: "Could not check much.",
      criteria: [{ id: "256.1", verdict: "met", evidence: "x" }],
      findings: [],
      mustFix: [],
    }),
  });
  const decision = verifierDecision(report);
  assert.equal(decision.recommendation, "clean");
  assert.ok(
    decision.notes.some((note) => /could not be checked — unknown is not met/.test(note)),
    "clean never means 'close the epic'; the unchecked count is stated",
  );
});

test("a diff-only review says so instead of reporting a full pass", () => {
  const report = parseVerifierOutput({
    text: agentText({ summary: "Diff looks fine.", criteria: [], findings: [], mustFix: [] }),
    criteria: [],
    agentStatus: 0,
  });
  assert.ok(
    verifierDecision(report).notes.some((note) => /no acceptance criteria were extractable/.test(note)),
  );
});

test("the rendering is deterministic and states that it is advisory", () => {
  const report = parsed({ meta: { ranAt: "2026-08-18T09:00:00.000Z" } });
  const markdown = renderVerifierMarkdown(report);
  assert.equal(markdown, renderVerifierMarkdown(report), "byte-identical on rerun");
  assert.match(markdown, /\*\*Recommendation: `must-fix`\*\* — advisory/);
  assert.match(markdown, /a human does\./);
  assert.match(markdown, /<b>Acceptance criteria — 2\/3 met<\/b>/);
  assert.match(markdown, /### Must fix before this ships/);
  assert.match(markdown, /- \[ \] Implement DuplicateBinding/);
  assert.match(markdown, /<b>Standards — 1 finding\(s\)<\/b>/);
  assert.match(markdown, /<b>Spec — 1 finding\(s\)<\/b>/);
  assert.match(markdown, /❌ \| a duplicate binding throws/);
});

test("a collapsed section still says what it contains", () => {
  const markdown = renderVerifierMarkdown(parsed());
  assert.match(markdown, /<summary><b>Acceptance criteria — 2\/3 met<\/b> &nbsp; ✅ 2 met · ❌ 1 unmet/);
  assert.match(markdown, /<summary><b>Standards — 1 finding\(s\)<\/b> &nbsp; ⚪ 1 minor<\/summary>/);
  for (const block of markdown.split("<details").slice(1))
    assert.match(block, /<\/summary>\n\n/, "every details block needs a blank line after its summary");
});

const blockFor = (markdown, needle) => {
  const at = markdown.indexOf(needle);
  assert.notEqual(at, -1, `no section named ${needle}`);
  return markdown.slice(markdown.lastIndexOf("<details", at), at);
};

test("every section folds, including the ones with unmet criteria", () => {
  const markdown = renderVerifierMarkdown(parsed());
  assert.match(blockFor(markdown, "Acceptance criteria — 2/3"), /^<details>/);
  assert.doesNotMatch(markdown, /<details open>/);
});

test("the collapsed summary names what to chase, so folding hides nothing actionable", () => {
  const markdown = renderVerifierMarkdown(parsed());
  const criteria = markdown.split("\n").find((line) => line.includes("Acceptance criteria — 2/3"));
  assert.match(criteria, /<b>chase:<\/b> 256\.2/, "the unmet criterion's id is on the summary line");
  const spec = markdown.split("\n").find((line) => line.includes("Spec — 1 finding"));
  assert.match(spec, /<b>blocker:<\/b> Duplicate detection missing/, "the blocker's title is on the summary line");
  const standards = markdown.split("\n").find((line) => line.includes("Standards — 1 finding"));
  assert.doesNotMatch(standards, /blocker:/, "an axis with no blocker names none");
});

test("a clean review names nothing to chase", () => {
  const clean = parseVerifierOutput({
    text: agentText({ criteria: [{ id: "1.1", verdict: "met", evidence: "ok" }], findings: [] }),
    criteria: [{ id: "1.1", taskId: "1", source: "task", text: "it works" }],
    agentStatus: 0,
  });
  const markdown = renderVerifierMarkdown(clean);
  assert.match(blockFor(markdown, "Acceptance criteria — 1/1"), /^<details>/);
  assert.doesNotMatch(markdown, /chase:/);
});

test("an unparseable review renders the raw prose rather than losing it", () => {
  const markdown = renderVerifierMarkdown(parsed({ text: "prose only, no block" }));
  assert.match(markdown, /Raw review output/);
  assert.match(markdown, /prose only, no block/);
  assert.match(markdown, /⚠️ the verifier produced no fenced/);
});

test("a pipe in a criterion cannot break the markdown table", () => {
  const report = parseVerifierOutput({
    text: agentText({ criteria: [{ id: "1.1", verdict: "met", evidence: "a|b" }] }),
    criteria: [{ id: "1.1", taskId: "1", source: "task", text: "x | y" }],
    agentStatus: 0,
  });
  assert.match(renderVerifierMarkdown(report), /\| x \\\| y \| #1 \| a\\\|b \|/);
});

test("the one-line outcome says plainly that it marks nothing complete", () => {
  const outcome = renderVerifierOutcome(parsed());
  assert.match(outcome, /VERIFY: ok — recommendation `must-fix`\./);
  assert.match(outcome, /2\/3 criteria met, 2 findings \(1 blocker\), 1 must-fix/);
  assert.match(outcome, /does not mark the epic complete/);
});

const reviewedAt = (head) =>
  parsed({ head, meta: { epic: { id: 391, title: "Closeout" }, ranAt: "2026-08-24T09:15:00.000Z" } });

test("a review recorded against an older head renders a staleness line", () => {
  const outcome = renderVerifierOutcome(reviewedAt("aaaaaaa1"), "bbbbbbb2");
  const line = outcome.split("\n").find((entry) => /stale/i.test(entry));
  assert.ok(line, `no staleness line in:\n${outcome}`);
  assert.match(line, /aaaaaaa1/);
  assert.match(line, /2026-08-24T09:15:00\.000Z/);
  assert.match(line, /bbbbbbb2/);
  assert.match(line, /afk verify 391/);
});

test("a review recorded against the current head renders no staleness line", () => {
  const outcome = renderVerifierOutcome(reviewedAt("aaaaaaa1"), "aaaaaaa1");
  assert.doesNotMatch(outcome, /stale/i);
});

test("the finish closeout print carries the staleness line for an older review", () => {
  const printed = renderCloseoutReview(reviewedAt("aaaaaaa1"), 391, "bbbbbbb2");
  assert.match(printed, /VERIFY: stale review/);
  assert.match(printed, /afk verify 391/);
  assert.doesNotMatch(
    renderCloseoutReview(reviewedAt("aaaaaaa1"), 391, "aaaaaaa1"),
    /stale/i,
  );
});

test("rendering survives a report with nothing in it", () => {
  assert.match(renderVerifierMarkdown(null), /No verifier report/);
  const empty = parseVerifierOutput({ text: "", criteria: [], agentStatus: 0 });
  assert.match(renderVerifierMarkdown(empty), /None extractable/);
});

test("the verifier's sandbox grants no write to the repository it judges", () => {
  const role = roleFor("verifier");
  const settings = preflightSettings(role, "/some/project");
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, [
    "/tmp",
    "/private/tmp",
    "/var/tmp",
  ]);
  assert.ok(
    !settings.sandbox.filesystem.allowWrite.includes("/some/project"),
    "the role carries no <cwd> token, so no cwd can be substituted in",
  );
  assert.equal(settings.sandbox.enabled, true);
});

test("the editing tools and the ref-moving verbs are denied", () => {
  const deny = preflightSettings(roleFor("verifier"), null).permissions.deny;
  for (const rule of ["Edit", "Write", "NotebookEdit"]) assert.ok(deny.includes(rule), rule);
  for (const rule of [
    "Bash(git commit:*)",
    "Bash(git push:*)",
    "Bash(git merge:*)",
    "Bash(gh issue:*)",
    "Bash(gh pr:*)",
  ]) {
    assert.ok(deny.includes(rule), rule);
  }
  assert.ok(deny.includes("Read(~/.ssh/**)"), "credential denies still apply");
});

test("Skill(herdr) is denied, as the non-supervisor roles table requires", () => {
  const deny = preflightSettings(roleFor("verifier"), null).permissions.deny;
  assert.ok(deny.includes("Skill(herdr)"), "bare invocation");
  assert.ok(deny.includes("Skill(herdr *)"), "invocation with arguments");
});

test("the profile travels with the invocation, not with a file on disk", () => {
  const role = roleFor("verifier");
  const settings = JSON.parse(verifierSettingsArg(role));
  assert.equal(settings.sandbox.enabled, true);
  assert.ok(settings.permissions.deny.includes("Write"));
  assert.ok(settings.permissions.deny.includes("Skill(herdr)"));
});

test("declared gates run outside the sandbox and are allowed, nothing else changes", () => {
  const role = roleFor("verifier");
  const config = { roles: { verifier: { gates: ["xcodebuild", "xcrun simctl "] } } };
  const settings = preflightSettings(role, null, config);
  assert.deepEqual(settings.permissions.allow, ["Bash(xcodebuild:*)", "Bash(xcrun simctl:*)"]);
  assert.deepEqual(settings.sandbox.excludedCommands, [
    "xcodebuild", "xcodebuild *", "xcrun simctl", "xcrun simctl *",
  ]);
  assert.deepEqual(settings.permissions.deny, preflightSettings(role, null).permissions.deny);
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, ["/tmp", "/private/tmp", "/var/tmp"]);
  const agent = verifierAgent(role, { ...config, agent: { model: "claude-opus-5" } });
  const carried = JSON.parse(agent.settings);
  assert.deepEqual(carried.permissions.allow, settings.permissions.allow);
  assert.deepEqual(carried.sandbox.excludedCommands, settings.sandbox.excludedCommands);
});

test("a project that declares no gates renders no allow rule and no excluded command", () => {
  const settings = preflightSettings(roleFor("verifier"), null, { defaultChecks: ["npm test"] });
  assert.equal("allow" in settings.permissions, false);
  assert.equal("excludedCommands" in settings.sandbox, false);
});

test("a malformed gates list is refused naming the field", () => {
  for (const gates of ["xcodebuild", [""], [{ cmd: "x" }], [1]]) {
    assert.throws(
      () => preflightSettings(roleFor("verifier"), null, { roles: { verifier: { gates } } }),
      /roles\.verifier\.gates must be a list of command prefixes/,
    );
  }
});

test("the command line carries the profile and never --dangerously-skip-permissions", () => {
  const role = roleFor("verifier");
  const agent = verifierAgent(role, { agent: { model: "claude-opus-5" } });
  assert.equal(agent.bypassPermissions, false);
  const command = buildAgentCommand(agent, {
    nodeBin: "/n",
    promptPath: "/p",
    streamPath: STREAM_PATH,
    taskId: "verify-255",
    processName: role.processName("255"),
  });
  assert.doesNotMatch(command, /--dangerously-skip-permissions/);
  assert.match(command, /--permission-mode 'default'/);
  assert.match(command, /--settings '/);
  assert.match(command, /agent-verify-255/);
});

test("adding this role did not disturb the two that existed before it", () => {
  for (const name of ["implementer", "integrator"]) {
    const role = roleFor(name);
    assert.equal(role.permissions.bypassPermissions, undefined, `${name} unchanged`);
    assert.deepEqual(role.permissions.denySkills, ["herdr"]);
  }
  assert.deepEqual(preflightSettings(roleFor("integrator"), "/x").sandbox, undefined);
  assert.deepEqual(
    preflightSettings(roleFor("implementer"), "/x").sandbox.filesystem.allowWrite,
    ["/x", "/tmp", "/private/tmp", "/var/tmp"],
  );
});

const workspace = () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-verify-"));
  return dir;
};

const fakeAgent = (write) => async ({ streamPath, ...rest }) => {
  writeFileSync(streamPath, write(rest));
  return { status: 0, timedOut: false };
};

const streamWith = (text) => `${JSON.stringify({ type: "result", result: text })}\n`;

test("runVerifier writes prompt, transcript, report and markdown under .afk", async () => {
  const root = workspace();
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    branch: "feat/255-keymap",
    baseBranch: "main",
    runAgent: fakeAgent(() => streamWith(agentText())),
  });
  assert.equal(report.status, "ok");
  const dir = resolve(root, ".afk", "verifier", "255");
  for (const name of ["prompt.md", "stream.jsonl", "review.md", "report.json", "report.md"]) {
    assert.ok(existsSync(join(dir, name)), `${name} written`);
  }
  const onDisk = JSON.parse(readFileSync(verifierReportPath(root, "255"), "utf8"));
  assert.equal(onDisk.counts.criteria.met, 2);
  assert.match(readFileSync(join(dir, "report.md"), "utf8"), /Recommendation/);
  rmSync(root, { recursive: true, force: true });
});

test("a review answered on another model records the switch on its report", async () => {
  const root = workspace();
  const turn = (model) => JSON.stringify({ type: "assistant", message: { model, content: [{ type: "text", text: "x" }] }, parent_tool_use_id: null });
  const report = await runVerifier({
    root,
    config: { roles: { verifier: { model: "claude-opus-5-5" } } },
    dag: DAG,
    runAgent: fakeAgent(() => [
      JSON.stringify({ type: "system", subtype: "init", model: "claude-opus-5-5" }),
      turn("claude-opus-5-5"),
      turn("claude-opus-4-6"),
      streamWith(agentText()).trim(),
    ].join("\n") + "\n"),
  });
  assert.equal(report.status, "ok");
  assert.deepEqual(report.modelCheck, {
    started: "claude-opus-5-5",
    observed: { "claude-opus-5-5": 1, "claude-opus-4-6": 1 },
    status: "switched",
  });
  assert.equal(readVerifierReport(root, "255").modelCheck.status, "switched", "and it is on the report on disk");
  rmSync(root, { recursive: true, force: true });
});

test("--reuse re-reviews a report that still scores a gate: after task's criteria (#78 review)", async () => {
  const root = workspace();
  let spawned = 0;
  const runAgent = fakeAgent(() => {
    spawned += 1;
    return streamWith(agentText());
  });
  await runVerifier({ root, config: {}, dag: DAG, runAgent });
  assert.ok(readVerifierReport(root, "255").criteria.some((entry) => entry.id === "256.1"));
  const gated = { ...DAG, tasks: DAG.tasks.map((task) => (task.id === "256" ? { ...task, gateAfter: true } : task)) };
  const report = await runVerifier({ root, config: {}, dag: gated, reuse: true, runAgent });
  assert.equal(spawned, 2, "the stale report was not reused");
  assert.notEqual(report.reused, true);
  assert.ok(!report.criteria.some((entry) => entry.taskId === "256"), "the gate's criteria are out of the new review");
  rmSync(root, { recursive: true, force: true });
});

test("the report survives a restart, and --reuse costs no second review", async () => {
  const root = workspace();
  let spawned = 0;
  const runAgent = fakeAgent(() => {
    spawned += 1;
    return streamWith(agentText());
  });
  await runVerifier({ root, config: {}, dag: DAG, runAgent });
  assert.equal(spawned, 1);
  assert.equal(readVerifierReport(root, "255").status, "ok");
  const reused = await runVerifier({ root, config: {}, dag: DAG, reuse: true, runAgent });
  assert.equal(spawned, 1, "no agent was started the second time");
  assert.equal(reused.status, "ok");
  assert.equal(reused.reused, true);
  assert.equal(readVerifierReport(root, "255").reused, undefined, "the flag is never written to disk");
  await runVerifier({ root, config: {}, dag: DAG, runAgent });
  assert.equal(spawned, 2);
  rmSync(root, { recursive: true, force: true });
});

test("the prompt carries the extracted criteria and the read-only rules", async () => {
  const root = workspace();
  await runVerifier({
    root,
    config: {},
    dag: DAG,
    branch: "feat/255-keymap",
    baseBranch: "main",
    runAgent: fakeAgent(() => streamWith(agentText())),
  });
  const prompt = readFileSync(resolve(root, ".afk", "verifier", "255", "prompt.md"), "utf8");
  assert.match(prompt, /You are read-only/i);
  assert.match(prompt, /\[256\.1\] \(task #256\)/);
  assert.match(prompt, /\/code-review/);
  assert.match(prompt, /`\/code-review main\.\.\.HEAD`/);
  assert.match(prompt, /fixed point is `main` and the diff command is exactly `git diff main\.\.\.HEAD`, with nothing appended/);
  assert.match(prompt, /Retry once with shas: `\/code-review <merge-base sha>\.\.\.<HEAD sha>`/);
  assert.match(prompt, /exactly `git diff <merge-base sha>\.\.\.<HEAD sha>`, with nothing appended/);
  assert.match(prompt, /while `git diff main\.\.\.HEAD` is non-empty, the review did not run/);
  assert.match(prompt, /review both axes yourself and list `\/code-review` in `skipped`/);
  assert.match(prompt, /LAST thing in your final message/);
  assert.match(prompt, /you do not decide whether this epic is done/);
  rmSync(root, { recursive: true, force: true });
});

test("the prompt carries the issue text itself, so gh is not a gate", async () => {
  const root = workspace();
  await runVerifier({
    root,
    config: {},
    dag: DAG,
    epicBody: "## Goal\nOne keymap parser.\n",
    branch: "feat/255-keymap",
    baseBranch: "main",
    runAgent: fakeAgent(() => streamWith(agentText())),
  });
  const prompt = readFileSync(resolve(root, ".afk", "verifier", "255", "prompt.md"), "utf8");
  assert.match(prompt, /### Epic #255\n\n## Goal\nOne keymap parser\./);
  assert.match(prompt, /### Task #256 Parser\n\n## Objective\nParse the keymap file\./);
  assert.match(prompt, /### Task #257 Renderer\n\n## Objective\nDraw it\./);
  assert.match(prompt, /`gh` is denied to you and is not a gate/);
  assert.doesNotMatch(prompt, /"tool": "gh\|/, "the skipped schema no longer offers gh as a gate name");
  rmSync(root, { recursive: true, force: true });
});

test("an epic with no extractable criteria tells the agent so, not nothing", async () => {
  const root = workspace();
  await runVerifier({
    root,
    config: {},
    dag: { epic: { id: "300" }, tasks: [{ id: "301", title: "x", body: "## Objective\ny" }] },
    runAgent: fakeAgent(() => streamWith(agentText())),
  });
  const prompt = readFileSync(resolve(root, ".afk", "verifier", "300", "prompt.md"), "utf8");
  assert.match(prompt, /none were extractable/);
  assert.match(prompt, /do not invent criteria/);
  rmSync(root, { recursive: true, force: true });
});

test("a throwing spawn is contained: a report, never an exception", async () => {
  const root = workspace();
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    runAgent: async () => {
      throw new Error("spawnSync claude ENOENT");
    },
  });
  assert.equal(report.status, "agent_failed");
  assert.equal(verifierDecision(report).recommendation, "inconclusive");
  assert.ok(existsSync(verifierReportPath(root, "255")), "the failure is still recorded");
  rmSync(root, { recursive: true, force: true });
});

test("a stale transcript from a previous run cannot be read as this run's", async () => {
  const root = workspace();
  await runVerifier({
    root,
    config: {},
    dag: DAG,
    runAgent: fakeAgent(() => streamWith(agentText())),
  });
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    runAgent: async () => ({ status: 1, timedOut: false, stderr: "died" }),
  });
  assert.equal(report.status, "agent_failed");
  assert.equal(report.counts.criteria.met, 0);
  rmSync(root, { recursive: true, force: true });
});

test("runVerifier writes nowhere but .afk/verifier/<epic>/", async () => {
  const root = workspace();
  writeFileSync(join(root, "sentinel.txt"), "untouched\n");
  await runVerifier({
    root,
    config: {},
    dag: DAG,
    runAgent: fakeAgent(() => streamWith(agentText())),
  });
  assert.equal(readFileSync(join(root, "sentinel.txt"), "utf8"), "untouched\n");
  const entries = spawnSync("ls", ["-A", root], { encoding: "utf8" }).stdout.trim().split("\n");
  assert.deepEqual(entries.sort(), [".afk", "sentinel.txt"]);
  rmSync(root, { recursive: true, force: true });
});

test("`afk verify` runs a whole review with a fake claude and reaches no network", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-verify-e2e-"));
  const bin = join(dir, "bin");
  const repo = join(dir, "work");
  const seen = join(dir, "claude-argv.txt");
  const seenCwd = join(dir, "claude-cwd.txt");
  spawnSync("mkdir", ["-p", bin, repo]);

  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(repo, "src.txt"), "code\n");
  git("add", "src.txt");
  git("commit", "-m", "base");
  git("branch", "feat/255-keymap");

  const review = agentText({
    summary: "Reviewed offline.",
    criteria: [{ id: "256.1", verdict: "met", evidence: "src/keymap/parse.ts" }],
    findings: [{ axis: "spec", severity: "blocker", title: "Renderer missing" }],
    mustFix: ["Write the renderer."],
  });
  const canned = join(dir, "review.jsonl");
  writeFileSync(canned, streamWith(review));
  writeFileSync(
    join(bin, "claude"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" > ${JSON.stringify(seen)}`,
      `pwd > ${JSON.stringify(seenCwd)}`,
      "cat > /dev/null",
      `cat ${JSON.stringify(canned)}`,
    ].join("\n"),
    { mode: 0o755 },
  );
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 97\n", { mode: 0o755 });

  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      [
        `const { runVerifier, renderVerifierOutcome, verifierDecision } = await import(${JSON.stringify(fileURLToPath(new URL("./verifier.mjs", import.meta.url)))});`,
        `const dag = ${JSON.stringify(DAG)};`,
        `const report = await runVerifier({ root: ${JSON.stringify(repo)}, config: {}, dag, branch: "feat/255-keymap", baseBranch: "main" });`,
        "console.log(renderVerifierOutcome(report));",
        "console.log('RECOMMENDATION=' + verifierDecision(report).recommendation);",
      ].join("\n"),
    ],
    {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        AFK_WORKTREE_ROOT: join(dir, "worktrees"),
      },
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /VERIFY: ok — recommendation `must-fix`\./);
  assert.match(result.stdout, /RECOMMENDATION=must-fix/);
  assert.match(result.stdout, /does not mark the epic complete/);

  const argv = readFileSync(seen, "utf8").trim();
  assert.doesNotMatch(argv, /--dangerously-skip-permissions/);
  assert.match(argv, /--permission-mode default/);
  const settings = JSON.parse(/--settings (\{.*\}) --append-system-prompt-file \S+\.system-prompt\.md/.exec(argv)?.[1] ?? "{}");
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, ["/tmp", "/private/tmp", "/var/tmp"]);
  assert.ok(settings.permissions.deny.includes("Skill(herdr)"));
  assert.ok(settings.permissions.deny.includes("Write"));

  const agentCwd = readFileSync(seenCwd, "utf8").trim();
  assert.notEqual(agentCwd, realpathSync(repo));
  assert.match(agentCwd, /role-cwd-verify-255$/);
  assert.equal(existsSync(agentCwd), false, "the review copy does not outlive the review");

  assert.deepEqual(
    spawnSync("ls", ["-A", repo], { encoding: "utf8" }).stdout.trim().split("\n").sort(),
    [".afk", ".git", "src.txt"],
  );
  rmSync(dir, { recursive: true, force: true });
});

test("a report followed by post-answer chatter is still the report", async () => {
  const root = workspace();
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    runAgent: fakeAgent(() => [
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: agentText() }] },
      }),
      JSON.stringify({
        type: "assistant",
        message: {
          content: [{
            type: "text",
            text: "Same again — a stale wait timer draining. Review is complete; no change to the findings.",
          }],
        },
      }),
      JSON.stringify({ type: "result", subtype: "success", result: "done" }),
    ].join("\n") + "\n"),
  });
  assert.equal(report.status, "ok", JSON.stringify(report.problems));
  assert.equal(report.counts.criteria.met, 2);
  assert.match(
    readFileSync(resolve(root, ".afk", "verifier", "255", "review.md"), "utf8"),
    /stale wait timer/,
  );
  rmSync(root, { recursive: true, force: true });
});

test("a review is reused only for the commit it reviewed", () => {
  const reviewed = parseVerifierOutput({ head: "aaaa1111", text: "```json\n{}\n```" });
  assert.equal(reviewed.head, "aaaa1111");
  const legacy = parseVerifierOutput({ text: "```json\n{}\n```" });
  assert.equal(legacy.head, null);
});

test("a code block earlier in the prose does not swallow the report", () => {
  const review = [
    "Here is the offending code:",
    "```js",
    "const x = 1;",
    "```",
    "and here is a shell transcript:",
    "```bash",
    "$ npm test",
    "```",
    "My report:",
    "```json",
    '{"summary":"the real one","findings":[]}',
    "```",
  ].join("\n");
  const block = lastJsonBlock(review);
  assert.ok(block, "the report block must survive any number of other fences");
  assert.equal(block.summary, "the real one");
});

test("the LAST parseable object wins, and unparseable blocks are skipped", () => {
  const text = [
    "```json", '{"summary":"a draft"}', "```",
    "```yaml", "not: json", "```",
    "```json", '{"summary":"final"}', "```",
  ].join("\n");
  assert.equal(lastJsonBlock(text).summary, "final");
  assert.equal(lastJsonBlock("```js\nconst x = 1;\n```"), null);
  assert.equal(lastJsonBlock(""), null);
});

const staleCriteria = (evidence) => [
  { id: "169.3", taskId: "169", source: "issue", text: "check:all passes", verdict: "met", evidence },
];

test("a met resting on a runner artifact from an older commit renders unverified", () => {
  const marked = markStaleEvidence(
    staleCriteria("runs/169/integration-verification.json — all nine checks at code 0"),
    { head: "0517da3d", artifactCommit: () => "2fdd0795" },
  );
  assert.equal(marked[0].verdict, "met", "the reviewer's judgement is not overwritten");
  assert.match(marked[0].unverified, /2fdd0795/);
  assert.match(marked[0].unverified, /0517da3d/);
});

test("a met resting on a current artifact is left alone", () => {
  const marked = markStaleEvidence(
    staleCriteria("runs/169/integration-verification.json"),
    { head: "0517da3d", artifactCommit: () => "0517da3d" },
  );
  assert.equal(marked[0].unverified, undefined);
});

test("evidence that is not a runner artifact is never called stale", () => {
  for (const evidence of ["src/services/query-keys.ts:42", "the scope test in issue-reference-cache.test.ts", null]) {
    const marked = markStaleEvidence(staleCriteria(evidence), {
      head: "0517da3d",
      artifactCommit: () => { throw new Error("must not be consulted for non-artifact evidence"); },
    });
    assert.equal(marked[0].unverified, undefined, `${evidence} is not a runner artifact`);
  }
});

test("an unreadable artifact makes no claim either way", () => {
  const marked = markStaleEvidence(staleCriteria("runs/169/verification.json"), {
    head: "0517da3d",
    artifactCommit: () => null,
  });
  assert.equal(marked[0].unverified, undefined);
});

test("the runner's own bookkeeping commit does not make evidence stale", () => {
  const marked = markStaleEvidence(staleCriteria("runs/19/integration-verification.json"), {
    head: "cf5b4208",
    artifactCommit: () => "38109186",
    changedPaths: () => ["docs/progress.md", "runs/19/integration-verification.json", ".afk/epic-ledger.yaml"],
  });
  assert.equal(marked[0].unverified, undefined, "no source file changed between the two commits");
});

test("a real source change between the artifact and the head is still stale", () => {
  const marked = markStaleEvidence(staleCriteria("runs/19/integration-verification.json"), {
    head: "cf5b4208",
    artifactCommit: () => "38109186",
    changedPaths: () => ["docs/progress.md", "src/services/query-keys.ts"],
  });
  assert.match(marked[0].unverified, /38109186/);
  assert.match(marked[0].unverified, /cf5b4208/);
});

test("git that cannot answer falls back to comparing the SHAs", () => {
  for (const changedPaths of [() => null, undefined]) {
    const marked = markStaleEvidence(staleCriteria("runs/19/integration-verification.json"), {
      head: "cf5b4208",
      artifactCommit: () => "38109186",
      changedPaths,
    });
    assert.match(marked[0].unverified, /38109186/, "an unanswerable diff keeps the caveat");
  }
});

test("only a met is worth caveating; an unmet already says the worst", () => {
  const criteria = [{ id: "169.4", taskId: "169", text: "t", verdict: "unmet", evidence: "runs/169/verification.json" }];
  const marked = markStaleEvidence(criteria, { head: "aaa", artifactCommit: () => "bbb" });
  assert.equal(marked[0].unverified, undefined);
});

test("the criteria heading and the decision both count the unverified ticks", () => {
  const report = {
    status: "ok",
    summary: "s",
    criteria: [
      { id: "1.1", taskId: "1", text: "a", verdict: "met", evidence: "runs/1/verification.json", unverified: "written at aaa, this review read bbb" },
      { id: "1.2", taskId: "1", text: "b", verdict: "met", evidence: "src/x.ts" },
    ],
    findings: [], mustFix: [], problems: [], skipped: [],
  };
  const markdown = renderVerifierMarkdown(report);
  assert.match(markdown, /2\/2 met, 1 unverified/);
  assert.match(markdown, /⚠️/, "the unverified tick does not render as a plain ✅");
  assert.doesNotMatch(markdown.split("| 1.2")[0] ?? markdown, /^\| ✅.*runs\/1/m);
  const decision = verifierDecision(report);
  assert.ok(
    decision.notes.some((note) => /1 .*met.*unverified|unverified/.test(note)),
    `the decision says so too: ${JSON.stringify(decision.notes)}`,
  );
});

const scratchPath = (root) => join(root, "scratch-report.md");

test("a report that arrives only in the messages is the normal path, not a problem", async () => {
  const root = workspace();
  const scratch = scratchPath(root);
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratch,
    runAgent: fakeAgent(() => streamWith(agentText())),
  });
  assert.ok(!existsSync(scratch), "the fake agent wrote no file");
  assert.equal(report.status, "ok", JSON.stringify(report.problems));
  assert.equal(report.counts.criteria.met, 2);
  assert.equal(report.reportChannel, "transcript");
  assert.deepEqual(report.problems, []);
  rmSync(root, { recursive: true, force: true });
});

test("a later message with an unrelated JSON block does not displace the report", async () => {
  const root = workspace();
  let spawns = 0;
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent(() => {
      spawns += 1;
      return [agentText(), "Cleaned up:\n```json\n{}\n```\n"].map(streamWith).join("\n");
    }),
  });
  assert.deepEqual(report.findings.map((finding) => finding.title), GOOD_BLOCK.findings.map((finding) => finding.title));
  assert.equal(report.summary, GOOD_BLOCK.summary);
  assert.deepEqual(report.problems, []);
  assert.equal(spawns, 1, "a report already in hand is not nudged");
  rmSync(root, { recursive: true, force: true });
});

test("a written report file beats the harvested text", async () => {
  const root = workspace();
  const scratch = scratchPath(root);
  const fileBlock = {
    ...GOOD_BLOCK,
    summary: "from the file",
    findings: [{ axis: "spec", severity: "blocker", title: "only the file knows this" }],
  };
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratch,
    runAgent: fakeAgent(({ }) => {
      writeFileSync(scratch, agentText(fileBlock, "written by the agent\n"));
      return streamWith(agentText({ ...GOOD_BLOCK, summary: "from the chatter", findings: [] }));
    }),
  });
  assert.equal(report.status, "ok", JSON.stringify(report.problems));
  assert.equal(report.summary, "from the file");
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].title, "only the file knows this");
  assert.match(report.prose, /from the chatter/);
  rmSync(root, { recursive: true, force: true });
});

test("a whole-file JSON report uses the file channel without requiring fences", async () => {
  const root = workspace();
  const scratch = scratchPath(root);
  const fileBlock = { ...GOOD_BLOCK, summary: "raw JSON from the file" };
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratch,
    runAgent: fakeAgent(() => {
      writeFileSync(scratch, `${JSON.stringify(fileBlock)}\n`);
      return streamWith(agentText({ ...GOOD_BLOCK, summary: "from the transcript" }));
    }),
  });
  assert.equal(report.status, "ok", JSON.stringify(report.problems));
  assert.equal(report.reportChannel, "file");
  assert.equal(report.summary, "raw JSON from the file");
  assert.deepEqual(report.problems, []);
  rmSync(root, { recursive: true, force: true });
});

test("only the dedicated file accepts unfenced JSON", () => {
  const raw = JSON.stringify(GOOD_BLOCK);
  const report = parseVerifierOutput({
    file: "not JSON",
    text: raw,
    raw,
    criteria: CRITERIA,
    meta: { reportPath: "/tmp/report.md" },
  });
  assert.equal(report.status, "unparseable");
  assert.equal(report.summary, "");
  assert.ok(report.problems.some((problem) => /no fenced `json` report block/.test(problem)));
});

test("invalid or empty report files fall back to the fenced transcript", async () => {
  for (const [label, contents] of [["invalid", "not JSON"], ["empty", ""]]) {
    const root = workspace();
    const scratch = scratchPath(root);
    const report = await runVerifier({
      root,
      config: {},
      dag: DAG,
      scratchReportPath: scratch,
      runAgent: fakeAgent(() => {
        writeFileSync(scratch, contents);
        return streamWith(agentText({ ...GOOD_BLOCK, summary: `${label} file fallback` }));
      }),
    });
    assert.equal(report.status, "ok", `${label}: ${JSON.stringify(report.problems)}`);
    assert.equal(report.reportChannel, "transcript", label);
    assert.equal(report.summary, `${label} file fallback`, label);
    assert.ok(report.problems.some((problem) => /harvested/.test(problem) && problem.includes(scratch)), label);
    rmSync(root, { recursive: true, force: true });
  }
});

test("the report names the channel it came from", async () => {
  const root = workspace();
  const scratch = scratchPath(root);
  const fromMessages = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratch,
    runAgent: fakeAgent(() => streamWith(agentText())),
  });
  const fromFile = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratch,
    runAgent: fakeAgent(() => {
      writeFileSync(scratch, agentText());
      return streamWith("nothing useful here");
    }),
  });
  assert.equal(fromMessages.reportChannel, "transcript");
  assert.equal(fromFile.reportChannel, "file");
  assert.deepEqual(fromMessages.problems, [], "a healthy review has nothing to warn about");
  assert.deepEqual(fromFile.problems, [], "a healthy review has nothing to warn about");
  rmSync(root, { recursive: true, force: true });
});

test("the derived scratch report path is unique per run", () => {
  const first = verifierScratchReportPath("255");
  const second = verifierScratchReportPath("255");
  assert.notEqual(first, second, "two runs of one epic id must not share a path");
  assert.ok(first.startsWith("/tmp/"), "the verifier sandbox only grants /tmp");
  assert.match(first, /report\.md$/);
  assert.match(
    first,
    new RegExp(`/afk-verifier-${process.getuid?.() ?? "user"}/`),
    "the root is per-user",
  );
});

test("a Codex verifier can write the report path its prompt names", () => {
  const reportPath = verifierScratchReportPath("255");
  const plan = verifierSpawnPlan({
    agent: { backend: "codex", command: "codex", model: "gpt-5.6-sol", reasoningEffort: "medium", sandbox: "read-only" },
    cwd: "/tmp/afk-verify-255",
    reportPath,
    backend: "codex",
  });
  assert.equal(plan.agent.sandbox, "workspace-write");
  assert.deepEqual(plan.addDirs, [dirname(reportPath)]);
  const command = buildAgentCommand(plan.agent, {
    nodeBin: "/n",
    promptPath: "/p",
    streamPath: STREAM_PATH,
    taskId: "verify-255",
    processName: "agent-verify-255",
    cwd: "/tmp/afk-verify-255",
    addDirs: plan.addDirs,
  });
  assert.match(command, /--sandbox 'workspace-write'/);
  assert.ok(command.includes(`--add-dir '${dirname(reportPath)}'`), command);
});

test("without a disposable checkout the Codex verifier stays read-only", () => {
  const plan = verifierSpawnPlan({
    agent: { backend: "codex", command: "codex", sandbox: "read-only" },
    cwd: null,
    reportPath: verifierScratchReportPath("255"),
    backend: "codex",
  });
  assert.equal(plan.agent.sandbox, "read-only");
});

test("the Claude verifier invocation is unchanged by the Codex grant", () => {
  const agent = verifierAgent(roleFor("verifier"), { agent: { model: "claude-opus-5" } });
  const plan = verifierSpawnPlan({ agent, cwd: "/tmp/afk-verify-255", reportPath: "/tmp/s/report.md", backend: "claude" });
  assert.equal(plan.agent, agent, "no sandbox key is added to a Claude agent record");
  const command = buildAgentCommand(plan.agent, {
    nodeBin: "/n",
    promptPath: "/p",
    streamPath: STREAM_PATH,
    taskId: "verify-255",
    processName: "agent-verify-255",
    addDirs: plan.addDirs,
  });
  assert.doesNotMatch(command, /--add-dir/);
});

test("the transport adds no status value", () => {
  const allowed = new Set(["ok", "unparseable", "agent_failed", "auth_failed"]);
  const source = readFileSync(new URL("./verifier.mjs", import.meta.url), "utf8");
  const assigned = [...source.matchAll(/\bstatus = "([a-z_]+)"/g)].map((match) => match[1]);
  assert.ok(assigned.length >= 4, "the parser still decides status by assignment");
  for (const value of assigned) assert.ok(allowed.has(value), `unexpected status ${value}`);
});

const promptHandedTo = async (root, scratch, extra = {}) => {
  let handed = null;
  await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratch,
    ...extra,
    runAgent: async (args) => {
      handed = args;
      return fakeAgent(() => streamWith(agentText()))(args);
    },
  });
  assert.equal(
    handed?.promptPath,
    resolve(root, ".afk", "verifier", "255", "prompt.md"),
    "the agent is launched with the prompt this run wrote",
  );
  const prompt = readFileSync(handed.promptPath, "utf8");
  assert.ok(!/@@[A-Z_]+@@/.test(prompt), "no substitution mark survives into the prompt");
  return prompt;
};

test("the prompt asks for the report in the final message and for no file", async () => {
  const root = workspace();
  const scratch = scratchPath(root);
  const prompt = await promptHandedTo(root, scratch);
  assert.match(prompt, /LAST thing in your final message/);
  assert.ok(!prompt.includes(scratch), "no report path is named");
  assert.doesNotMatch(prompt, /heredoc|<<'/);
  assert.match(prompt, /Run one plain command per call, with literal paths/);
  rmSync(root, { recursive: true, force: true });
});

test("the report path mark is still filled, for a project prompt that asks for the file", async () => {
  const root = workspace();
  const scratch = scratchPath(root);
  const prompt = await promptHandedTo(root, scratch, { epicBody: "Write it to @@AFK_REPORT_PATH@@ too." });
  assert.ok(prompt.includes(`Write it to ${scratch} too.`));
  rmSync(root, { recursive: true, force: true });
});

test("a project that names no host gets no network key at all", () => {
  const sandbox = preflightSettings(roleFor("verifier"), "/tmp/wt", {}).sandbox;
  assert.equal(sandbox.network, undefined, "byte-identical to before this existed");
});

test("named hosts render as sandbox.network.allowedDomains", () => {
  const config = { roles: { verifier: { network: ["eu.infisical.com", "fonts.googleapis.com"] } } };
  const sandbox = preflightSettings(roleFor("verifier"), "/tmp/wt", config).sandbox;
  assert.deepEqual(sandbox.network, { allowedDomains: ["eu.infisical.com", "fonts.googleapis.com"] });
});

test("there is no allow-everything value", () => {
  for (const bad of [true, "*", "all", 1]) {
    assert.throws(
      () => networkRules({ roles: { verifier: { network: bad } } }, "verifier", roleFor("verifier")),
      /must be a list of hosts/,
      `network: ${JSON.stringify(bad)} must be refused`,
    );
  }
});

test("the destructive commands are denied whatever the project configures", () => {
  const config = { roles: { verifier: { network: ["registry.npmjs.org"], gates: ["pnpm"] } } };
  const deny = preflightSettings(roleFor("verifier"), "/tmp/wt", config).permissions.deny;
  for (const command of ["supabase db reset", "prisma migrate reset", "docker volume rm", "xcrun simctl erase"])
    assert.ok(deny.some((rule) => rule.includes(command)), `${command} must stay denied`);
});

test("a declared gate cannot re-enable a destructive command", () => {
  const config = { roles: { verifier: { gates: ["supabase"] } } };
  const settings = preflightSettings(roleFor("verifier"), "/tmp/wt", config).permissions;
  assert.ok(settings.allow.includes("Bash(supabase:*)"), "the gate is allowed");
  assert.ok(settings.deny.includes("Bash(supabase db reset:*)"), "and the reset is still denied");
});

test("gh reaches no default allowlist, so the reviewer cannot write to what it gates", () => {
  const hosts = networkRules({}, "verifier", roleFor("verifier"));
  assert.deepEqual(hosts, [], "the role default is empty");
  for (const host of ["api.github.com", "github.com"])
    assert.equal(hosts.includes(host), false, `${host} must not be granted by default`);
});

test("collectReach computes unwired from the project's reachReport at both commits", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-reach-"));
  const repo = join(dir, "work");
  spawnSync("mkdir", ["-p", repo]);
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  const base = { issues: [{ file: "src/old.ts", exports: [{ name: "alreadyDead" }] }] };
  writeFileSync(join(repo, "knip-out.json"), `${JSON.stringify(base)}\n`);
  git("add", "knip-out.json");
  git("commit", "-m", "base");
  git("checkout", "-b", "feat/654-filters");
  const head = {
    issues: [
      { file: "src/old.ts", exports: [{ name: "alreadyDead" }] },
      { file: "src/features/shared/components/FieldGlyph.tsx", exports: [{ name: "FieldKindIcon" }] },
    ],
  };
  writeFileSync(join(repo, "knip-out.json"), `${JSON.stringify(head)}\n`);
  git("commit", "-am", "task 654: add the glyph");

  const reach = collectReach({
    root: repo,
    branch: "feat/654-filters",
    baseBranch: "main",
    dag: { epic: { id: "654" }, tasks: [{ id: "654", allowedPaths: ["knip-out.json"] }] },
    config: { reachReport: "cat knip-out.json" },
  });
  assert.deepEqual(reach.unwired, [
    { file: "src/features/shared/components/FieldGlyph.tsx", symbol: "FieldKindIcon" },
  ]);
  rmSync(dir, { recursive: true, force: true });
});

test("collectReach leaves unwired null when the project declares no reachReport", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-reach-off-"));
  const repo = join(dir, "work");
  spawnSync("mkdir", ["-p", repo]);
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  writeFileSync(join(repo, "src.txt"), "code\n");
  git("add", "src.txt");
  git("commit", "-m", "base");
  git("checkout", "-b", "feat/1-x");
  writeFileSync(join(repo, "src.txt"), "more\n");
  git("commit", "-am", "task 1: edit");

  const reach = collectReach({ root: repo, branch: "feat/1-x", baseBranch: "main", dag: { tasks: [] }, config: {} });
  assert.equal(reach.unwired, null);
  const broken = collectReach({
    root: repo, branch: "feat/1-x", baseBranch: "main", dag: { tasks: [] },
    config: { reachReport: "echo 'Error: Cannot find module' >&2; exit 1" },
  });
  assert.equal(broken.unwired, null);
  rmSync(dir, { recursive: true, force: true });
});

test("collectReach reads an over-1 MiB note, and names a lane whose note cannot be read", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-reach-notes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  git("commit", "-q", "--allow-empty", "-m", "base");
  for (const id of ["1", "2", "3"]) git("branch", `afk/task-${id}`);
  const attach = (id, text) => {
    writeFileSync(join(dir, "note.json"), text);
    git("notes", `--ref=refs/notes/afk-verification/${id}`, "add", "-F", "note.json", "main");
  };
  attach("1", JSON.stringify({ keptOutsideDeclaredPaths: ["extra.txt"], checks: [{ output: "x".repeat(1_200_000) }] }));
  attach("2", "{ not json");

  const reach = collectReach({ root: dir, branch: "main", baseBranch: "main", dag: { tasks: [{ id: "1" }, { id: "2" }, { id: "3" }] } });
  assert.deepEqual(reach.undeclaredWrites, [{ taskId: "1", paths: ["extra.txt"] }]);
  assert.deepEqual(reach.unreadableNotes, [{ taskId: "2", reason: "does not parse" }]);
  const prompt = rolePrompt(roleFor("verifier"), null, {
    epic: { id: 1 }, branch: "main", schema: "{}", criteria: [], tasks: [], reach,
  });
  assert.match(prompt, /could not be read[^\n]*\n- #2: does not parse/);
});

test("a computed unwired list replaces the model's, and the runner blocks on it", () => {
  const report = parseVerifierOutput({
    text: agentText({ summary: "Nothing unwired here.", unwired: [] }),
    criteria: [],
    meta: { unwired: [{ symbol: "FieldKindIcon", file: "src/features/shared/components/FieldGlyph.tsx" }] },
  });
  assert.deepEqual(report.unwired, [
    { symbol: "FieldKindIcon", file: "src/features/shared/components/FieldGlyph.tsx" },
  ]);
  assert.equal(report.counts.unwired, 1);
  assert.match(
    verifierDecision(report).blocking.join(" "),
    /1 symbol this epic added with no non-test caller/,
  );
});

const PROSE_ONLY = [
  "## Criteria walk",
  "1. **MET** — `src/keymap/parse.ts:12` returns [] for empty input.",
  "2. **PARTIAL** — duplicates are only caught on the second pass.",
  "",
  "## Standards review",
  "1. **Hardcoded strings** — `src/ui/Settings.tsx:40` bypasses i18n.",
  "2. A bare `catch` turns a network failure into \"no such repo\".",
  "",
  "## Spec deviations",
  "1. **Overdue is off by one** — a task due today reads as overdue.",
  "",
  "```ts",
  "1. this numbered line is quoted code, not a finding",
  "```",
  "",
  "`StoredMarker` (`src/markers.ts`) has no non-test caller.",
].join("\n");

test("a review with no block recovers its numbered findings from prose, each marked recovered", () => {
  const report = parsed({ text: PROSE_ONLY, raw: PROSE_ONLY });
  assert.equal(report.status, "unparseable");
  assert.ok(report.findings.length > 0, "the prose findings reached the record");
  assert.deepEqual(
    report.findings.map((entry) => [entry.axis, entry.title]),
    [
      ["standards", "Hardcoded strings"],
      ["standards", "A bare `catch` turns a network failure into \"no such repo\"."],
      ["spec", "Overdue is off by one"],
    ],
    "the criteria walk and the fenced line are not findings; the axis is the nearest heading's",
  );
  for (const entry of report.findings) {
    assert.equal(entry.recovered, "prose");
    assert.equal(entry.severity, "unknown", "the prose never said how bad; the runner does not guess");
  }
  assert.equal(report.findings[0].file, "src/ui/Settings.tsx:40");
  assert.equal(report.counts.findingsTotal, 3);
});

test("a review with no block keeps the unwired export its prose names", () => {
  const report = parsed({ text: PROSE_ONLY, raw: PROSE_ONLY });
  assert.deepEqual(report.unwired, [{ symbol: "StoredMarker", file: "src/markers.ts", recovered: "prose" }]);
  const computed = parsed({ text: PROSE_ONLY, raw: PROSE_ONLY, meta: { unwired: [{ symbol: "Real", file: "a.ts" }] } });
  assert.deepEqual(computed.unwired, [{ symbol: "Real", file: "a.ts" }]);
});

test("an ok review is never second-guessed from its prose", () => {
  const report = parsed({ text: agentText(GOOD_BLOCK, PROSE_ONLY) });
  assert.equal(report.status, "ok");
  assert.ok(report.findings.every((entry) => !entry.recovered));
  assert.equal(report.findings.length, GOOD_BLOCK.findings.length);
});

test("an unparseable review renders its finding counts as unknown, never as zero", () => {
  const markdown = renderVerifierMarkdown(parsed({ text: "I read the diff; no numbered list here." }));
  assert.doesNotMatch(markdown, /^### \w+ \(0\)$/m);
  assert.doesNotMatch(markdown, /_No findings\._/);
  for (const axis of ["Standards", "Spec", "Reach"]) {
    assert.match(markdown, new RegExp(`### ${axis} — unknown \\(review unparseable\\)`));
  }
  const recovered = renderVerifierMarkdown(parsed({ text: PROSE_ONLY, raw: PROSE_ONLY }));
  assert.doesNotMatch(recovered, /_No findings\._/);
  assert.match(recovered, /Standards — unknown \(review unparseable\); 2 recovered from prose/);
  assert.match(recovered, /Hardcoded strings \(`src\/ui\/Settings\.tsx:40`\) _\(recovered from prose\)_/);
  assert.match(recovered, /`StoredMarker` \(`src\/markers\.ts`\) — added by this epic, no non-test caller _\(recovered from prose\)_/);
});

const initLine = (session) => `${JSON.stringify({ type: "system", subtype: "init", session_id: session, model: "claude-opus-5" })}\n`;
const waiting = (session) => `${initLine(session)}${streamWith("Still running. I'll check again when it finishes.")}`;

test("a transcript ending in a wait gets exactly one nudge, resuming its session, before harvest", async () => {
  const root = workspace();
  const calls = [];
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent((args) => {
      calls.push(args);
      return calls.length === 1 ? waiting("sess-878") : streamWith(agentText());
    }),
  });
  assert.equal(calls.length, 2, "one nudge");
  assert.equal(calls[0].resume, undefined);
  assert.equal(calls[1].resume, "sess-878", "the nudge resumes the session that was waiting");
  const prompt = readFileSync(calls[1].promptPath, "utf8");
  assert.match(prompt, /foreground of THIS turn/);
  assert.ok(!prompt.includes(scratchPath(root)), "the nudge asks for no file");
  assert.equal(report.status, "ok", JSON.stringify(report.problems));
  assert.equal(report.counts.criteria.met, 2);
  assert.deepEqual(report.nudge, { sent: true, status: 0 });
  rmSync(root, { recursive: true, force: true });
});

test("a session that answers the nudge with another wait is harvested, not nudged twice", async () => {
  const root = workspace();
  let calls = 0;
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent(() => {
      calls += 1;
      return waiting("sess-896");
    }),
  });
  assert.equal(calls, 2);
  assert.equal(report.status, "unparseable");
  rmSync(root, { recursive: true, force: true });
});

test("a session that finishes with prose and no report is nudged once for the block", async () => {
  const root = workspace();
  const calls = [];
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent((args) => {
      calls.push(args);
      return calls.length === 1 ? `${initLine("sess-74")}${streamWith(PROSE_ONLY)}` : streamWith(agentText());
    }),
  });
  assert.equal(calls.length, 2, "one nudge");
  assert.equal(calls[1].resume, "sess-74", "the nudge resumes the session that ended without a report");
  const prompt = readFileSync(calls[1].promptPath, "utf8");
  assert.match(prompt, /no report/i, "the nudge names the cause");
  assert.doesNotMatch(prompt, /waiting on a background command/, "the waiting wording is not used for a finished session");
  assert.ok(!prompt.includes(scratchPath(root)), "the nudge asks for no file");
  assert.equal(report.status, "ok", JSON.stringify(report.problems));
  assert.equal(report.counts.criteria.met, 2, "the nudge's block is the report");
  assert.deepEqual(report.nudge, { sent: true, status: 0 });
  rmSync(root, { recursive: true, force: true });
});

test("a session with no report that answers the nudge with prose again is harvested, not nudged twice", async () => {
  const root = workspace();
  let calls = 0;
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent(() => {
      calls += 1;
      return `${initLine("sess-74b")}${streamWith(PROSE_ONLY)}`;
    }),
  });
  assert.equal(calls, 2);
  assert.equal(report.status, "unparseable");
  rmSync(root, { recursive: true, force: true });
});

test("a session with no report and no session to resume records no nudge: it never could be (#74 review)", async () => {
  const root = workspace();
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent(() => streamWith(PROSE_ONLY)),
  });
  assert.equal(report.status, "unparseable");
  assert.ok(report.problems.some((problem) => /no fenced `json` report block/.test(problem)), JSON.stringify(report.problems));
  assert.equal(report.problems.some((problem) => /could not be nudged/.test(problem)), false, JSON.stringify(report.problems));
  assert.equal(report.nudge ?? null, null);
  rmSync(root, { recursive: true, force: true });
});

test("an empty but well-formed report in the scratch file is never nudged (#74 review)", async () => {
  const root = workspace();
  let calls = 0;
  await runVerifier({
    root,
    config: {},
    dag: { ...DAG, tasks: [] },
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent(() => {
      calls += 1;
      writeFileSync(scratchPath(root), "```json\n" + JSON.stringify({ summary: "", findings: [], criteria: [] }) + "\n```\n");
      return `${initLine("sess-74e")}${streamWith(PROSE_ONLY)}`;
    }),
  });
  assert.equal(calls, 1, "no nudge over a report already written");
  rmSync(root, { recursive: true, force: true });
});

test("a transcript that ends in its report is never nudged", async () => {
  const root = workspace();
  let calls = 0;
  await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent(() => {
      calls += 1;
      return `${initLine("sess-1")}${streamWith(agentText())}`;
    }),
  });
  assert.equal(calls, 1);
  rmSync(root, { recursive: true, force: true });
});

test("a wait with no session to resume is harvested and says so", async () => {
  const root = workspace();
  let calls = 0;
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent(() => {
      calls += 1;
      return streamWith("The waiter is armed. I'll pick up the test summary when it fires.");
    }),
  });
  assert.equal(calls, 1);
  assert.ok(report.problems.some((problem) => /could not be nudged/.test(problem)), JSON.stringify(report.problems));
  rmSync(root, { recursive: true, force: true });
});

test("the nudge's command line resumes the session; no other command line changes", () => {
  const agent = verifierAgent(roleFor("verifier"), { agent: { model: "claude-opus-5" } });
  const paths = { nodeBin: "/n", promptPath: "/p", streamPath: STREAM_PATH, taskId: "verify-255", processName: "agent-verify-255" };
  assert.match(buildAgentCommand({ ...agent, resume: "sess-878" }, paths), / --resume 'sess-878' /);
  assert.doesNotMatch(buildAgentCommand(agent, paths), /--resume/);
});

const assistantLine = (text) => `${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } })}\n`;
const transcriptOf = (...messages) =>
  `${initLine("sess-r")}${messages.map(assistantLine).join("")}${streamWith(messages.at(-1))}`;
const recoveredFrom = (raw, meta = {}) => {
  const text = messages(raw);
  return parseVerifierOutput({ text, raw, criteria: CRITERIA, meta });
};
const messages = (raw) =>
  raw.split("\n").filter(Boolean).map((line) => JSON.parse(line))
    .filter((e) => e.type === "assistant").map((e) => e.message.content[0].text).join("\n\n");

test("recovery reads the final message only, so a numbered plan earlier in the session is not a finding", () => {
  const raw = transcriptOf(
    "Plan:\n1. Read the diff\n2. Run the tests\n3. Walk the criteria\n4. Write the report",
    "## Spec\n1. **Overdue is off by one** — a task due today reads as overdue.",
  );
  const report = recoveredFrom(raw);
  assert.deepEqual(report.findings.map((entry) => entry.title), ["Overdue is off by one"]);
});

test("recovered findings are deduplicated on their words", () => {
  const raw = transcriptOf("## Standards\n1. Bare `catch` hides the error.\n\n## Summary\n1. Bare `catch` hides the error!");
  assert.equal(recoveredFrom(raw).findings.length, 1);
});

test("recovery is capped, and the overflow is counted where a reader sees it", () => {
  const list = Array.from({ length: 400 }, (_, i) => `${i + 1}. distinct problem number ${i + 1}`).join("\n");
  const report = recoveredFrom(transcriptOf(`## Spec\n${list}`));
  assert.equal(report.findings.length, 25);
  assert.equal(report.recoveredOverflow, 375);
  assert.ok(report.problems.some((problem) => /375 more numbered line\(s\)/.test(problem)), JSON.stringify(report.problems));
  assert.match(renderVerifierMarkdown(report), /⚠️ .*375 more numbered line\(s\)/);
});

test("a request to the human is not a finding", () => {
  const raw = transcriptOf([
    "I could not finish. To continue:",
    "1. Grant Bash permission for `npm test`.",
    "2. Point me at the staging URL.",
    "3. Please confirm the criteria list is current.",
    "4. Should I re-run with network access?",
    "5. **Duplicate detection is missing** — `src/keymap/parse.ts:40`.",
  ].join("\n"));
  assert.deepEqual(recoveredFrom(raw).findings.map((entry) => entry.title), ["Duplicate detection is missing"]);
});

const S865 = `## Standards
### Hard violations
1. Hardcoded English strings bypass the i18n rule at \`ItemCard.tsx:126\`.
2. Bare \`catch { repositoryId = null }\` in \`create-item.ts:75-79\`.
### Real bugs
3. \`.expect()\` in \`server.rs\` panics the sidecar.

**Spec**

| # | Deviation | Where |
|---|---|---|
| 1 | Stale instructions text | \`instructions.ts\` |
| 2 | \`list_items\` field gaps | \`tools.rs\` |
- A non-end-to-end refusal test in \`refusal.test.ts\`
`;

test("sub-headings inherit their parent's axis, bold pseudo-headings count, and tables and bullets are read", () => {
  const report = recoveredFrom(transcriptOf(S865));
  assert.deepEqual(report.findings.map((entry) => [entry.axis, entry.title]), [
    ["standards", "Hardcoded English strings bypass the i18n rule at `ItemCard.tsx:126`."],
    ["standards", "Bare `catch { repositoryId = null }` in `create-item.ts:75-79`."],
    ["standards", "`.expect()` in `server.rs` panics the sidecar."],
    ["spec", "Stale instructions text"],
    ["spec", "`list_items` field gaps"],
    ["spec", "A non-end-to-end refusal test in `refusal.test.ts`"],
  ]);
  assert.equal(report.findings[3].file, "instructions.ts");
});

test("a severity the prose states is kept; one it does not state stays unknown", () => {
  const raw = transcriptOf([
    "## Spec findings",
    "1. **blocker** — the webhook signature is never checked.",
    "2. The unsaved name edit is dropped on close — major.",
    "3. Copy says Save where the design says Done (minor)",
    "4. A minor-looking rename that is really a behaviour change.",
  ].join("\n"));
  assert.deepEqual(recoveredFrom(raw).findings.map((entry) => entry.severity), ["blocker", "major", "minor", "unknown"]);
});

test("on an unparseable review the runner's own seams reach the record, unread", () => {
  const report = recoveredFrom(transcriptOf("No block, sorry."), { seams: [{ file: "src/shared.ts", tasks: ["657", "661"] }] });
  assert.deepEqual(report.seams, [{ file: "src/shared.ts", tasks: ["657", "661"], read: false, note: null }]);
  assert.match(renderVerifierMarkdown(report), /`src\/shared\.ts` — written by #657, #661 — \*\*not opened by this review\*\*/);
  const ok = parsed({ meta: { seams: [{ file: "src/shared.ts", tasks: ["657", "661"] }] } });
  assert.deepEqual(ok.seams, []);
});

test("a criteria walk is not a list of findings, with or without verdict words", () => {
  const raw = transcriptOf([
    "## Acceptance criteria",
    "1. 818.3 — fail-first proof shown in runs/818",
    "2. 819.11 — the resolver test covers Cmd+2",
    "",
    "## Spec",
    "1. 820.4 — the drawer never closes on Escape",
    "2. **The drawer never closes on Escape** — `Drawer.tsx:88`.",
  ].join("\n"));
  assert.deepEqual(recoveredFrom(raw).findings.map((entry) => entry.title), ["The drawer never closes on Escape"]);
});

const lastSays = (text) => `${initLine("sess-w")}${assistantLine(text)}${streamWith(text)}`;

test("the nudge fires on waiting-on-a-background-command phrasing, and on nothing else", async () => {
  const { endsWaiting } = await import("./verifier.mjs");
  const table = [
    ["The waiter is armed. I'll pick up the test summary when it fires.", true],
    ["Still running. I'll check again when it finishes.", true],
    ["Tests are running now; I'll report back once they complete.", true],
    ["Let me wait for the build to finish before writing the report.", true],
    ["The suite is still executing (bash id 3). Will write the report after.", true],
    ["Report written to /tmp/x/report.json. Every gate ran in the foreground; nothing is still running.", false],
    ["Review complete. Criterion 4.2 stays unknown: it is waiting on a human sign-off.", false],
    ["Done. The e2e suite runs in the background of CI, not here; the report is in the file.", false],
    ["Review complete; the report is at the path you gave me.", false],
  ];
  for (const [text, want] of table) assert.equal(endsWaiting(lastSays(text)), want, text);
});

test("a review that already reported, by file or by transcript, is never nudged", async () => {
  for (const channel of ["file", "transcript"]) {
    const root = workspace();
    const scratch = scratchPath(root);
    let calls = 0;
    const report = await runVerifier({
      root,
      config: {},
      dag: DAG,
      scratchReportPath: scratch,
      runAgent: fakeAgent(() => {
        calls += 1;
        if (channel === "file") writeFileSync(scratch, agentText());
        return `${initLine("sess-f")}${channel === "transcript" ? assistantLine(agentText()) : ""}${streamWith("Still running. I'll check again when it finishes.")}`;
      }),
    });
    assert.equal(calls, 1, `${channel}: a parsed report needs no nudge`);
    assert.equal(report.status, "ok", channel);
    rmSync(root, { recursive: true, force: true });
  }
});

test("the nudge is bounded: a shorter timeout, and the first session's checkout is kept for it", async () => {
  const { VERIFIER_NUDGE_TIMEOUT_MS } = await import("./verifier.mjs");
  const root = workspace();
  const calls = [];
  await runVerifier({
    root,
    config: { agent: { timeoutMs: 3_600_000 } },
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent((args) => {
      calls.push(args);
      return calls.length === 1 ? waiting("sess-b") : streamWith(agentText());
    }),
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].keepCwd, true, "the first session's checkout survives for the nudge");
  assert.ok(!calls[1].keepCwd, "the nudge removes it");
  assert.equal(calls[1].agent.timeoutMs, VERIFIER_NUDGE_TIMEOUT_MS);
  assert.ok(VERIFIER_NUDGE_TIMEOUT_MS < calls[0].agent.timeoutMs);
  rmSync(root, { recursive: true, force: true });
});

test("the nudge resumes in the checkout the first session left, without recreating it", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-nudge-cwd-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  git("-c", "user.email=t@t.t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base");
  git("branch", "feat/x");
  const bin = join(dir, "bin");
  spawnSync("mkdir", ["-p", bin]);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nls -a\n");
  spawnSync("chmod", ["+x", join(bin, "claude")]);
  const previous = { PATH: process.env.PATH, AFK_WORKTREE_ROOT: process.env.AFK_WORKTREE_ROOT };
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.AFK_WORKTREE_ROOT = join(dir, "worktrees");
  t.after(() => {
    process.env.PATH = previous.PATH;
    if (previous.AFK_WORKTREE_ROOT === undefined) delete process.env.AFK_WORKTREE_ROOT;
    else process.env.AFK_WORKTREE_ROOT = previous.AFK_WORKTREE_ROOT;
  });
  const { roleCwd } = await import("./worktree.mjs");
  const agent = { command: "claude", model: "x", timeoutMs: 10_000 };
  const args = { root: repo, agent, promptPath: join(dir, "p.md"), streamPath: join(dir, "s.jsonl"), epicId: "7", branch: "feat/x" };
  writeFileSync(args.promptPath, "p");
  await spawnVerifier({ ...args, keepCwd: true });
  const cwd = roleCwd(repo, "verify-7");
  assert.ok(existsSync(cwd), "kept for the nudge");
  writeFileSync(join(cwd, "left-by-session-one"), "x");
  await spawnVerifier({ ...args, resume: "sess-7" });
  assert.match(readFileSync(args.streamPath, "utf8"), /left-by-session-one/, "the nudge ran in the same checkout");
  assert.ok(!existsSync(cwd), "the nudge cleans up after itself");
});

const gitRepo = (t, prefix) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const commit = (path, text) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
    git("add", "-A");
    git("commit", "-q", "-m", path);
  };
  git("init", "-q", "-b", "main");
  commit("base.txt", "base\n");
  return { dir, repo, git, commit };
};

test("the reviewer's environment names an empty git template directory beside its report path", async (t) => {
  const { dir, repo, git } = gitRepo(t, "afk-git-template-");
  git("branch", "feat/x");
  const command = join(dir, "claude");
  writeFileSync(command, [
    "#!/bin/sh",
    'echo "template=$GIT_TEMPLATE_DIR"',
    'test -d "$GIT_TEMPLATE_DIR" && echo "exists entries=$(ls -A "$GIT_TEMPLATE_DIR" | wc -l | tr -d " ")"',
    'git clone -q . "$CLONE_TO" && echo "hooks=$(ls "$CLONE_TO/.git/hooks" 2>/dev/null | wc -l | tr -d " ")"',
  ].join("\n"), { mode: 0o755 });
  const previous = { root: process.env.AFK_WORKTREE_ROOT, clone: process.env.CLONE_TO };
  process.env.AFK_WORKTREE_ROOT = join(dir, "worktrees");
  process.env.CLONE_TO = join(dir, "clone");
  t.after(() => {
    delete process.env.CLONE_TO;
    if (previous.root === undefined) delete process.env.AFK_WORKTREE_ROOT;
    else process.env.AFK_WORKTREE_ROOT = previous.root;
  });
  const reportPath = join(dir, "scratch", "report.md");
  mkdirSync(join(dir, "scratch", "git-template", "hooks"), { recursive: true });
  const promptPath = join(dir, "p.md");
  const streamPath = join(dir, "s.jsonl");
  writeFileSync(promptPath, "p");
  await spawnVerifier({ root: repo, agent: { command, model: "x", timeoutMs: 20_000 }, promptPath, streamPath, epicId: "8", branch: "feat/x", reportPath });
  const seen = readFileSync(streamPath, "utf8");
  assert.ok(seen.includes(`template=${join(dir, "scratch", "git-template")}\n`), seen);
  assert.match(seen, /^exists entries=0$/m);
  assert.match(seen, /^hooks=0$/m, "a clone inside the review copies no hook template");
  assert.ok(!existsSync(join(dir, "scratch", "git-template")), "removed when the review ends");
});

const LANE_CHECKS = [
  { command: "npm run typecheck", code: 0 },
  { command: "npm test -- parser", code: 0 },
  { command: "cargo test", skipped: true, code: null },
];

const noteLane = ({ repo, git, id, checks = LANE_CHECKS, ...record }) => {
  const file = join(repo, "..", `note-${id}.json`);
  writeFileSync(file, JSON.stringify({ taskId: id, agentExitCode: 0, blocked: false, producedFiles: ["src/x.js"], checks, ...record }));
  git("notes", `--ref=refs/notes/afk-verification/${id}`, "add", "-f", "-F", file, `afk/task-${id}`);
};

const promptOf = async ({ repo }) => {
  await runVerifier({ root: repo, config: {}, dag: DAG, branch: "feat/255-keymap", baseBranch: "main", runAgent: fakeAgent(() => streamWith(agentText())) });
  const prompt = readFileSync(resolve(repo, ".afk", "verifier", "255", "prompt.md"), "utf8");
  return prompt.slice(prompt.indexOf("Lane checks already proven at this head"), prompt.indexOf("Step 1d"));
};

test("the prompt names the checklist items a builder left open, and says nothing when there are none", async (t) => {
  const fx = gitRepo(t, "afk-left-open-");
  const id = DAG.tasks[0].id;
  fx.git("branch", `afk/task-${id}`);
  noteLane({ ...fx, id });
  assert.doesNotMatch(await promptOf(fx), /left open|leftOpenBlock/);
  noteLane({ ...fx, id, openChecklistItems: ["Capture the teeth evidence"] });
  assert.match(await promptOf(fx), new RegExp(`Checklist items left open\\.[\\s\\S]*- #${id}:\\n  - Capture the teeth evidence`));
});

test("the prompt names the lane checks that passed at the reviewed head, and leaves out a record written at another commit", async (t) => {
  const fx = gitRepo(t, "afk-proven-");
  const { git, commit } = fx;
  git("checkout", "-q", "-b", "afk/task-256");
  commit("src/parser.js", "1\n");
  noteLane({ ...fx, id: "256", checks: [{ command: "npm run old-parser-check", code: 0 }] });
  git("checkout", "-q", "-b", "afk/task-257");
  commit("src/renderer.js", "1\n");
  noteLane({ ...fx, id: "257" });
  git("branch", "feat/255-keymap");
  git("checkout", "-q", "main");

  const block = await promptOf(fx);
  assert.ok(block.includes(git("rev-parse", "feat/255-keymap")), "the reviewed head is the branch's, not the checkout's");
  assert.match(block, /#257/);
  assert.match(block, /npm run typecheck/);
  assert.match(block, /npm test -- parser/);
  assert.doesNotMatch(block, /cargo test/, "a skipped command passed nothing");
  assert.doesNotMatch(block, /#256|old-parser-check/, "that record is from an earlier commit");
});

test("after integration deletes the lane branch and its note, the run-state record still feeds both prompt blocks", async (t) => {
  const fx = gitRepo(t, "afk-proven-integrated-");
  const { git, commit, repo } = fx;
  const id = DAG.tasks[0].id;
  git("branch", "feat/255-keymap");
  git("checkout", "-q", "-b", `afk/task-${id}`);
  commit("src/parser.js", "1\n");
  const builderCommit = git("rev-parse", "HEAD");
  git("checkout", "-q", "feat/255-keymap");
  git("merge", "-q", "--no-ff", "--no-edit", `afk/task-${id}`);
  git("branch", "-D", `afk/task-${id}`);
  git("checkout", "-q", "main");
  const taskVerification = { taskId: id, agentExitCode: 0, blocked: false, producedFiles: ["src/parser.js"], checks: LANE_CHECKS, openChecklistItems: ["Capture the teeth evidence"] };
  const taskRecords = { [id]: { lifecycle: "passed", commitSha: builderCommit, taskVerification } };

  const promptWith = async (records) => {
    await runVerifier({ root: repo, config: {}, dag: DAG, branch: "feat/255-keymap", baseBranch: "main", taskRecords: records, runAgent: fakeAgent(() => streamWith(agentText())) });
    const prompt = readFileSync(resolve(repo, ".afk", "verifier", "255", "prompt.md"), "utf8");
    return prompt.slice(prompt.indexOf("Lane checks already proven at this head"), prompt.indexOf("Step 1d"));
  };
  const without = await promptWith({});
  assert.match(without, /at this head: none/, "with neither a note nor a run-state record there is nothing to cite");
  const block = await promptWith(taskRecords);
  assert.match(block, new RegExp(`#${id}[^]*npm run typecheck`));
  assert.match(block, new RegExp(`Checklist items left open\\.[\\s\\S]*- #${id}:\\n  - Capture the teeth evidence`));
});

test("a --no-ff merge and the runner's status commit keep a lane's record; one more code change drops it", async (t) => {
  const fx = gitRepo(t, "afk-proven-merge-");
  const { git, commit } = fx;
  git("branch", "feat/255-keymap");
  git("checkout", "-q", "-b", "afk/task-256");
  commit("src/parser.js", "1\n");
  noteLane({ ...fx, id: "256" });
  git("checkout", "-q", "feat/255-keymap");
  git("merge", "-q", "--no-ff", "--no-edit", "afk/task-256");
  commit("docs/progress/255.md", "passed\n");
  assert.match(await promptOf(fx), /#256[^]*npm run typecheck/);

  commit("src/late.js", "1\n");
  const after = await promptOf(fx);
  assert.match(after, /at this head: none/);
  assert.doesNotMatch(after, /npm run typecheck/);
});

test("a lane whose record is not a verified one proves nothing, even at the reviewed head", async (t) => {
  const fx = gitRepo(t, "afk-proven-red-");
  const { git, commit } = fx;
  git("checkout", "-q", "-b", "afk/task-256");
  commit("src/parser.js", "1\n");
  noteLane({ ...fx, id: "256", checksInvalidated: ["package.json"] });
  git("branch", "feat/255-keymap");
  assert.match(await promptOf(fx), /at this head: none/);
});

test("a nudge that dies keeps the first session's review, and says why", async () => {
  const firstSession = `${initLine("sess-d")}${assistantLine("## Spec\n1. **Overdue is off by one** — due today reads as overdue.")}${streamWith("Still running. I'll check again when it finishes.")}`;
  const authDeath = `${JSON.stringify({ type: "result", subtype: "error", is_error: true, result: "Failed to authenticate. API Error: 401 authentication_error OAuth session expired" })}\n`;
  for (const [second, outcome, problem] of [
    [authDeath, { status: 1, timedOut: false }, /nudge .*exited 1/],
    ["", { status: 124, timedOut: true }, /nudge timed out/],
  ]) {
    const root = workspace();
    let calls = 0;
    const report = await runVerifier({
      root,
      config: {},
      dag: DAG,
      scratchReportPath: scratchPath(root),
      runAgent: async ({ streamPath }) => {
        calls += 1;
        writeFileSync(streamPath, calls === 1 ? firstSession : second);
        return calls === 1 ? { status: 0, timedOut: false } : outcome;
      },
    });
    assert.equal(calls, 2);
    assert.equal(report.status, "unparseable", "the first session's result stands, not the nudge's");
    assert.ok(report.problems.some((line) => problem.test(line)), JSON.stringify(report.problems));
    rmSync(root, { recursive: true, force: true });
  }
});

test("recovery walks back from a final message with no findings to the last one that has them", () => {
  const raw = transcriptOf(
    "## Findings\n1. **Webhook double-charges on 502** — `src/pay.ts:40`\n2. **No idempotency key stored**",
    "Report above.",
  );
  assert.deepEqual(recoveredFrom(raw).findings.map((entry) => entry.title), ["Webhook double-charges on 502", "No idempotency key stored"]);
});

test("a closing synthesis of bold-lead paragraphs is read as findings", () => {
  const raw = transcriptOf(
    "## Standards\n1. Earlier numbered finding",
    [
      "Review complete. What matters:",
      "",
      "**→ The webhook double-charges on 502.** `src/pay.ts:40` retries without an idempotency key.",
      "",
      "**Stale link status after unlink.** The badge keeps the old state.",
      "",
      "**Summary.** Two real problems; everything else is clean.",
    ].join("\n"),
  );
  assert.deepEqual(recoveredFrom(raw).findings.map((entry) => entry.title), [
    "The webhook double-charges on 502.",
    "Stale link status after unlink.",
  ]);
});

test("bullets and table rows count only under a findings heading, and never a verdict row or a clean result", async () => {
  const { recoverFindingsFromProse } = await import("./verifier.mjs");
  const titles = (text) => recoverFindingsFromProse(text).map((entry) => entry.title);
  assert.deepEqual(titles("## Spec\n\n| # | Criterion | Verdict |\n|---|---|---|\n| 1 | Webhook retries on 5xx | MET |\n| 2 | Idempotency key stored | UNMET |\n"), []);
  assert.deepEqual(titles("## Standards\n\n| File | Change |\n|---|---|\n| `src/a.ts` | +40 new handler |\n"), []);
  assert.deepEqual(titles("## Spec\n\n- Webhook retries on 5xx — met, see test\n- All tests pass\n- I read AGENTS.md in full\n"), []);
  assert.deepEqual(titles("## Standards review\n\nSources read:\n- AGENTS.md\n- docs/README.md\n"), []);
  assert.deepEqual(titles("## Spec\n\nChecks I ran:\n1. npm test — 120 pass\n2. npm run lint — clean\n"), []);
  assert.deepEqual(titles("## Findings\n1. blocker — nothing\n2. **Blocker**: none found\n3. No findings on the Reach axis.\n"), []);
  assert.deepEqual(
    titles("## Findings\n\n| # | Criterion | Verdict |\n|---|---|---|\n| 1 | retries | MET |\n\n- A bullet under a findings heading\n"),
    ["A bullet under a findings heading"],
  );
});

test("a severity is taken only in lead or trailing position, never from a mid-sentence word", async () => {
  const { recoverFindingsFromProse } = await import("./verifier.mjs");
  const found = recoverFindingsFromProse([
    "## Findings",
    "1. Delete endpoint (minor refactor in #12 broke it) lets any user delete accounts",
    "2. Retry loop — major rewrite not needed, but it double-charges on 502",
    "3. **Major**: the session token sits in localStorage",
    "4. Blocker — the webhook signature is never checked",
    "5. The unsaved name edit is dropped on close — major.",
  ].join("\n"));
  assert.deepEqual(found.map((entry) => entry.severity), ["unknown", "unknown", "major", "blocker", "major"]);
});

test("a quoted JSON file is not a report, so it does not stop the nudge", async () => {
  const root = workspace();
  let calls = 0;
  const quoted = "The lane record:\n```json\n{ \"taskId\": \"204\", \"checks\": [{ \"command\": \"npm test\", \"code\": 0 }] }\n```";
  const report = await runVerifier({
    root,
    config: {},
    dag: DAG,
    scratchReportPath: scratchPath(root),
    runAgent: fakeAgent(() => {
      calls += 1;
      return calls === 1
        ? `${initLine("sess-q")}${assistantLine(quoted)}${streamWith("Still running. I'll check again when it finishes.")}`
        : streamWith(agentText());
    }),
  });
  assert.equal(calls, 2, "the quoted block did not count as a report");
  assert.equal(report.counts.findings.blocker, 1, "the nudge's review, with its blocker, is the one kept");
  rmSync(root, { recursive: true, force: true });
});

test("the verifier prompt cites the tip gate record and never tells the review to run the checks", () => {
  const gate = { status: "failed", head: "abc1234", checks: ["npm test"], failingCommand: "npm test", failingCode: 1, output: "not ok 3 - parses" };
  const prompt = rolePrompt(roleFor("verifier"), null, { epic: { id: "9" }, criteria: [], tasks: [], gate });
  assert.match(prompt, /Gate over `abc1234`: \*\*failed\*\* — `npm test` exited 1/);
  assert.match(prompt, /not ok 3 - parses/);
  assert.doesNotMatch(prompt, /each one in your own shell/);
  const none = rolePrompt(roleFor("verifier"), null, { epic: { id: "9" }, criteria: [], tasks: [] });
  assert.doesNotMatch(none, /Step 1b/);
});

test("a gate that could not run is not described to the verifier as checks the runner ran", () => {
  const gate = { status: "unavailable", head: "abc1234", problem: "gate lock timed out" };
  const prompt = rolePrompt(roleFor("verifier"), null, { epic: { id: "9" }, criteria: [], tasks: [], gate });
  assert.doesNotMatch(prompt, /already ran the project's checks/);
  assert.match(prompt, /could not run the project's checks over `abc1234` \(gate lock timed out\)/);
  assert.match(prompt, /`unknown`/);
  assert.doesNotMatch(prompt, /\{\{|\}\}/, "no section marker leaks");
});

test("collectReach finds an integrated lane's out-of-scope files after its branch and note are gone", () => {
  const repo = mkdtempSync(join(tmpdir(), "afk-reach-scope-"));
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "runner@example.test");
  git("config", "user.name", "Runner Test");
  git("commit", "--allow-empty", "-m", "base");
  mkdirSync(join(repo, ".afk"));
  writeFileSync(join(repo, ".afk", "state.json"), JSON.stringify({ tasks: {
    1: { taskVerification: { keptOutsideDeclaredPaths: ["src/b/x.js"] } },
    2: { taskVerification: { keptOutsideDeclaredPaths: null } },
  } }));
  const reach = collectReach({ root: repo, branch: "main", baseBranch: "main", dag: { tasks: [{ id: "1" }, { id: "2" }] }, config: {} });
  assert.deepEqual(reach.undeclaredWrites, [{ taskId: "1", paths: ["src/b/x.js"] }]);
  assert.deepEqual(reach.scopeUnchecked, ["2"]);
  const prompt = rolePrompt(roleFor("verifier"), null, {
    epic: { id: 9 }, branch: "main", schema: "{}", criteria: [], tasks: [], reach: { ...reach, undeclaredWrites: [] },
  });
  assert.match(prompt, /not checked for #2/);
  rmSync(repo, { recursive: true, force: true });
});

test("the verifier prompt caps a lane's out-of-scope paths and counts the rest", () => {
  const paths = Array.from({ length: 10000 }, (_, i) => `gen/file-${i}.js`);
  const prompt = rolePrompt(roleFor("verifier"), null, {
    epic: { id: 9 }, branch: "main", schema: "{}", criteria: [], tasks: [], reach: { undeclaredWrites: [{ taskId: "1", paths }] },
  });
  assert.match(prompt, /- #1: `gen\/file-0\.js`, .*`gen\/file-24\.js` and 9975 more$/m);
  assert.ok(!prompt.includes("gen/file-25.js"));
});
