import test from "node:test";
import assert from "node:assert/strict";
import {
  builderRoute,
  builderRoutingRows,
  checkCodexQuota,
  CLAUDE_FALLBACK_MODEL,
  codexQuotaDecision,
  criticalModel,
  handAssignment,
  ROUTING_CONFIG_WARNING,
  staleRouterWarning,
  routingConfigWarning,
  tierDispatch,
} from "./builder-routing.mjs";
import { TIER_MODELS, TIERS } from "./tiers.mjs";
import { renderPrBody } from "./pr.mjs";
import { loadConfig } from "./lib.mjs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CODEX = { preferredBackend: "codex", model: "gpt-5.6-luna", reasoningEffort: "max", reason: "bounded edit" };
const CLAUDE = { preferredBackend: "claude", model: "claude-opus-5-6", reasoningEffort: null, reason: "default" };

test("no assignment means no route: the lane launches exactly as before routing", () => {
  assert.equal(builderRoute(null), null);
  assert.equal(builderRoute(undefined, { fallbackReason: "anything" }), null);
});

test("a Codex assignment routes to Codex with its model and effort, a Claude one to Claude", () => {
  assert.deepEqual(builderRoute(CODEX), { backend: "codex", model: "gpt-5.6-luna", reasoningEffort: "max", reason: "bounded edit", fallback: false });
  assert.deepEqual(builderRoute(CLAUDE), { backend: "claude", model: "claude-opus-5-6", reasoningEffort: null, reason: "default", fallback: false });
});

test("a fallback reason sends a Codex assignment to Claude Opus and says why; a Claude assignment ignores it", () => {
  const route = builderRoute(CODEX, { fallbackReason: "quota-axi timed out" });
  assert.equal(route.backend, "claude");
  assert.equal(route.model, CLAUDE_FALLBACK_MODEL);
  assert.equal(route.reason, "quota-axi timed out");
  assert.equal(route.fallback, true);
  assert.equal(builderRoute(CLAUDE, { fallbackReason: "x" }).fallback, false);
});

test("routing rows cover assigned tasks and tasks with attempts, and report the latest actual model", () => {
  const rows = builderRoutingRows({
    builderRouting: { assignments: { 1: CODEX } },
    tasks: {
      1: { builderRuns: [
        { attempt: 1, backend: "codex", model: "gpt-5.6-luna", reason: "bounded edit", outcome: "rate_limited" },
        { attempt: 2, backend: "claude", model: "claude-opus-5-6", reason: "Codex reported its usage limit exhausted; retried on Claude Opus", outcome: null },
      ] },
      2: { builderRuns: [{ attempt: 1, backend: "claude", model: "claude-opus-5-6", reason: null, outcome: "failed" }] },
      3: { lifecycle: "pending" },
    },
  });
  const untiered = { tier: null };
  assert.deepEqual(rows, [
    { task: "1", preferred: "codex/gpt-5.6-luna", actual: "claude/claude-opus-5-6", reason: "Codex reported its usage limit exhausted; retried on Claude Opus", ...untiered },
    { task: "2", preferred: "-", actual: "claude/claude-opus-5-6", reason: "-", ...untiered },
  ]);
});

const quota = (percent = 42) => JSON.stringify({
  schemaVersion: 5,
  providers: [{
    provider: "codex",
    state: { status: "fresh", stale: false },
    quotaSemantics: {
      status: "known",
      effectiveAvailability: [{ scope: "all_models", status: "known", effectivePercentRemaining: percent }],
    },
  }],
});

test("Codex quota accepts only fresh schema-5 all-model availability above zero", () => {
  assert.equal(codexQuotaDecision(quota(12)).allowed, true);
  assert.match(codexQuotaDecision(quota(0)).reason, /exhausted/);
  assert.match(codexQuotaDecision("not json").reason, /malformed JSON/);
  const stale = JSON.parse(quota()); stale.providers[0].state.stale = true;
  assert.match(codexQuotaDecision(JSON.stringify(stale)).reason, /stale/);
  const unknown = JSON.parse(quota()); unknown.providers[0].quotaSemantics.status = "unknown";
  assert.match(codexQuotaDecision(JSON.stringify(unknown)).reason, /semantics are unknown/);
  const noProvider = JSON.parse(quota()); noProvider.providers = [];
  assert.match(codexQuotaDecision(JSON.stringify(noProvider)).reason, /no Codex provider/);
  const noScope = JSON.parse(quota()); noScope.providers[0].quotaSemantics.effectiveAvailability = [];
  assert.match(codexQuotaDecision(JSON.stringify(noScope)).reason, /scope is missing/);
  const badSchema = JSON.parse(quota()); badSchema.schemaVersion = 4;
  assert.match(codexQuotaDecision(JSON.stringify(badSchema)).reason, /unsupported/);
  const nonNumeric = JSON.parse(quota()); nonNumeric.providers[0].quotaSemantics.effectiveAvailability[0].effectivePercentRemaining = "12";
  assert.match(codexQuotaDecision(JSON.stringify(nonNumeric)).reason, /not numeric/);
});

test("quota execution is asynchronous, bounded and fails toward Claude", async () => {
  let command;
  let options;
  const positive = await checkCodexQuota({ exec: async (cmd, opts) => {
    command = cmd; options = opts; return { status: 0, stdout: quota(8) };
  } });
  assert.equal(positive.allowed, true);
  assert.equal(command, "quota-axi --provider codex --json --no-credential-refresh");
  assert.equal(options.timeout, 20_000);
  assert.match((await checkCodexQuota({ exec: async () => ({ status: null, timedOut: true }) })).reason, /timed out/);
  assert.match((await checkCodexQuota({ exec: async () => ({ status: 127, stdout: "" }) })).reason, /exited 127/);
});

test("the tier table lives in the runner: critical is Claude Opus, routine is Claude Sonnet", () => {
  assert.deepEqual(TIERS, ["critical", "routine"]);
  assert.deepEqual(TIER_MODELS.critical, { backend: "claude", model: "claude-opus-5-6", reasoningEffort: null });
  assert.deepEqual(TIER_MODELS.routine, { backend: "claude", model: "claude-sonnet-5-6", reasoningEffort: null });
  assert.equal(criticalModel({ routing: { tiers: { critical: ["claude/claude-haiku-5-5"] } } }), "claude-opus-5-6");
  assert.equal(CLAUDE_FALLBACK_MODEL, TIER_MODELS.critical.model);
});

test("a routine dispatch runs on the routine model with no quota read; a retry or critical runs on Opus", () => {
  assert.deepEqual(tierDispatch("routine"), {
    tier: "routine", preferredBackend: "claude", model: "claude-sonnet-5-6", reasoningEffort: null, reason: "routine tier",
  });
  assert.deepEqual(tierDispatch("routine", { escalate: "routine task's retry runs on critical (attempt 2)" }), {
    tier: "critical", preferredBackend: "claude", model: "claude-opus-5-6", reasoningEffort: null, reason: "routine task's retry runs on critical (attempt 2)",
  });
  assert.equal(tierDispatch("critical").model, "claude-opus-5-6");
  assert.equal(tierDispatch("critical").reason, "critical tier");
});

test("only a hand-written assignment counts; one the removed Jev router stored is ignored and counted", () => {
  const state = { builderRouting: { assignments: {
    1: { preferredBackend: "claude", model: "claude-sonnet-5-5", reasoningEffort: null, reason: "by hand" },
    2: { tier: "routine", reason: "by hand" },
    3: { tier: "critical", reason: "router skipped: x", routerSkipped: "x", jev: null },
    4: { tier: "routine", reason: "routine: …", routerSkipped: null, jev: { model: "jev-1.14.2" } },
  } } };
  assert.equal(handAssignment(state, "1").model, "claude-sonnet-5-5");
  assert.equal(handAssignment(state, "2").tier, "routine");
  assert.equal(handAssignment(state, "3"), null);
  assert.equal(handAssignment(state, "4"), null);
  assert.equal(handAssignment({}, "1"), null);
  assert.match(staleRouterWarning(state), /^ignoring 2 tier decision\(s\)/);
  assert.equal(staleRouterWarning({}), null);
  assert.deepEqual(builderRoutingRows(state).map((row) => row.task), ["1", "2"]);
});

test("a repo's routing: block is warned about, never refused or read", () => {
  assert.equal(routingConfigWarning({}), null);
  assert.equal(routingConfigWarning(null), null);
  assert.equal(routingConfigWarning({ routing: { tiers: { routine: ["claude/claude-sonnet-5-5"] } } }), ROUTING_CONFIG_WARNING);
  assert.match(ROUTING_CONFIG_WARNING, /no longer read/);
});

test("routing rows report the tier the last run took", () => {
  const rows = builderRoutingRows({ tasks: { 7: { builderRuns: [
    { attempt: 1, backend: "claude", model: "claude-sonnet-5-6", reason: "routine tier", tier: "routine", outcome: "failed" },
    { attempt: 2, backend: "claude", model: "claude-opus-5-6", reason: "routine task's retry runs on critical (attempt 2)", tier: "critical", outcome: null },
  ] } } });
  assert.deepEqual(rows, [{ task: "7", preferred: "-", actual: "claude/claude-opus-5-6", reason: "routine task's retry runs on critical (attempt 2)", tier: "critical" }]);
});

test("the epic PR body's task table shows each task's tier and actual model", () => {
  const body = renderPrBody({
    epic: { id: "500", title: "Routing" },
    dag: { tasks: [
      { id: "501", title: "risky", dependsOn: [] },
      { id: "502", title: "easy", dependsOn: [], tier: "routine" },
      { id: "503", title: "waiting", dependsOn: [], tier: "routine" },
    ] },
    state: {
      tasks: {
        501: { lifecycle: "passed", builderRuns: [{ attempt: 1, backend: "claude", model: "claude-opus-5-6", outcome: "ready_to_integrate" }] },
        502: { lifecycle: "passed", builderRuns: [{ attempt: 1, backend: "claude", model: "claude-sonnet-5-6", tier: "routine", outcome: "ready_to_integrate" }] },
      },
    },
    renderedAt: "2026-12-29T00:00:00Z",
  });
  assert.match(body, /\| ID \| Task \| Status \| Dependencies \| Tier \| Model \|\n/);
  assert.match(body, /\| 501 \| risky \| passed \| - \| - \| claude\/claude-opus-5-6 \|/);
  assert.match(body, /\| 502 \| easy \| passed \| - \| routine \| claude\/claude-sonnet-5-6 \|/);
  assert.match(body, /\| 503 \| waiting \| pending \| - \| routine \| - \|/);
  assert.doesNotMatch(body, /Jev/);
});

test("a run with no tiers keeps the four-column table", () => {
  const body = renderPrBody({ dag: { tasks: [{ id: "1", title: "t", dependsOn: [] }] }, state: { tasks: {} }, renderedAt: "x" });
  assert.match(body, /\| ID \| Task \| Status \| Dependencies \|\n/);
});

test("the config loader still loads a config with a routing: block, so an old repo keeps running", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-routing-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".afk-setup"));
  writeFileSync(join(dir, ".afk-setup", "config.yaml"), [
    "defaultChecks:",
    "  - npm test",
    "routing:",
    "  tiers:",
    "    routine:",
    "      - claude/claude-sonnet-5-5",
    "",
  ].join("\n"));
  assert.equal(routingConfigWarning(loadConfig(dir)), ROUTING_CONFIG_WARNING);
});
