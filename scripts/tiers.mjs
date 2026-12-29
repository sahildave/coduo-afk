export const TIER_MODELS = {
  critical: { backend: "claude", model: "claude-opus-5-6", reasoningEffort: null },
  routine: { backend: "claude", model: "claude-sonnet-5-6", reasoningEffort: null },
};

export const TIERS = Object.keys(TIER_MODELS);
