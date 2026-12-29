import { runAsync } from "./lib.mjs";
import { handAssignment, routerWritten, TIER_MODELS } from "./tiers.mjs";

export { handAssignment };

export const QUOTA_TIMEOUT_MS = 20_000;

export const CLAUDE_FALLBACK_MODEL = TIER_MODELS.critical.model;

export const criticalModel = () => TIER_MODELS.critical.model;

export const ROUTING_CONFIG_WARNING =
  "`routing:` in .afk-setup/config.yaml is no longer read; the tier models are fixed in coduo-afk (scripts/tiers.mjs). Delete the block.";

export const routingConfigWarning = (config) =>
  config && Object.hasOwn(config, "routing") ? ROUTING_CONFIG_WARNING : null;

export const STALE_ROUTER_WARNING = (count) =>
  `ignoring ${count} tier decision(s) the removed Jev router stored in .afk/state.json; the epic's \`tier:\` keys decide now.`;

export const staleRouterWarning = (state) => {
  const count = Object.values(state?.builderRouting?.assignments ?? {}).filter(routerWritten).length;
  return count ? STALE_ROUTER_WARNING(count) : null;
};

export const tierDispatch = (tier, { escalate = null } = {}) => {
  if (tier === "routine" && !escalate) return fromEntry("routine", TIER_MODELS.routine, "routine tier");
  return fromEntry("critical", TIER_MODELS.critical, escalate ?? "critical tier");
};

const fromEntry = (tier, entry, reason) => ({
  tier,
  preferredBackend: entry.backend,
  model: entry.model,
  reasoningEffort: entry.reasoningEffort ?? null,
  reason,
});

export const builderRoute = (assignment, { fallbackReason = null } = {}) => {
  if (!assignment) return null;
  if (assignment.preferredBackend === "codex" && fallbackReason)
    return { backend: "claude", model: CLAUDE_FALLBACK_MODEL, reasoningEffort: null, reason: fallbackReason, fallback: true };
  return {
    backend: assignment.preferredBackend === "codex" ? "codex" : "claude",
    model: assignment.model ?? null,
    reasoningEffort: assignment.reasoningEffort ?? null,
    reason: assignment.reason ?? null,
    fallback: false,
  };
};

export const builderRoutingRow = (id, assignment, runtime = {}) => {
  const last = (runtime.builderRuns ?? []).at(-1) ?? null;
  const preferred = !assignment ? "-"
    : assignment.preferredBackend ? `${assignment.preferredBackend}/${assignment.model ?? "default"}`
    : `${assignment.tier ?? "claude"} tier`;
  return {
    task: id,
    preferred,
    actual: last ? `${last.backend ?? "?"}/${last.model ?? "unknown"}` : "-",
    reason: last?.reason ?? assignment?.reason ?? "-",
    tier: last?.tier ?? assignment?.tier ?? null,
  };
};

export const builderRoutingRows = (state = {}) => {
  const ids = [...new Set([...Object.keys(state.tasks ?? {}), ...Object.keys(state.builderRouting?.assignments ?? {})])];
  return ids
    .filter((id) => handAssignment(state, id) || state.tasks?.[id]?.builderRuns?.length)
    .map((id) => builderRoutingRow(id, handAssignment(state, id), state.tasks?.[id] ?? {}));
};

const PROVIDER_LABEL = { claude: "Claude", codex: "Codex" };

export const providerQuotaDecision = (text, name) => {
  const label = PROVIDER_LABEL[name] ?? name;
  let payload;
  try { payload = JSON.parse(String(text ?? "")); }
  catch { return { allowed: false, reason: "quota-axi returned malformed JSON" }; }
  if (payload?.schemaVersion !== 5)
    return { allowed: false, reason: `quota-axi schema ${payload?.schemaVersion ?? "missing"} is unsupported` };
  const provider = payload.providers?.find?.((entry) => entry?.provider === name);
  if (!provider) return { allowed: false, reason: `quota-axi returned no ${label} provider` };
  if (provider.state?.status !== "fresh" || provider.state?.stale !== false)
    return { allowed: false, reason: `${label} quota state is stale or not fresh` };
  if (provider.quotaSemantics?.status !== "known")
    return { allowed: false, reason: `${label} quota semantics are unknown` };
  const availability = provider.quotaSemantics?.effectiveAvailability
    ?.find?.((entry) => entry?.scope === "all_models");
  if (!availability) return { allowed: false, reason: `${label} all_models quota scope is missing` };
  if (availability.status !== "known")
    return { allowed: false, reason: `${label} all_models availability is unknown` };
  if (!Number.isFinite(availability.effectivePercentRemaining))
    return { allowed: false, reason: `${label} effectivePercentRemaining is not numeric` };
  if (availability.effectivePercentRemaining <= 0)
    return { allowed: false, reason: `${label} quota is exhausted` };
  return {
    allowed: true,
    percent: availability.effectivePercentRemaining,
    reason: `${label} quota is fresh with ${availability.effectivePercentRemaining}% effective availability`,
  };
};

export const codexQuotaDecision = (text) => providerQuotaDecision(text, "codex");

export const checkCodexQuota = async ({ exec = runAsync } = {}) => {
  let result;
  try {
    result = await exec("quota-axi --provider codex --json --no-credential-refresh", {
      timeout: QUOTA_TIMEOUT_MS,
    });
  } catch (error) {
    return { allowed: false, reason: `quota-axi could not run: ${error.message}` };
  }
  if (result?.timedOut) return { allowed: false, reason: "quota-axi timed out after 20 seconds" };
  if (result?.status !== 0)
    return { allowed: false, reason: `quota-axi exited ${result?.status ?? "without a status"}` };
  return codexQuotaDecision(result.stdout);
};
