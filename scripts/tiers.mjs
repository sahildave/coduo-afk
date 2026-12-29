export const TIER_MODELS = {
  critical: { backend: "claude", model: "claude-opus-5-6", reasoningEffort: null },
  routine: { backend: "claude", model: "claude-sonnet-5-6", reasoningEffort: null },
};

export const TIERS = Object.keys(TIER_MODELS);

export const routerWritten = (assignment) =>
  Boolean(assignment) && (Object.hasOwn(assignment, "jev") || Object.hasOwn(assignment, "routerSkipped"));

export const handAssignment = (state, id) => {
  const assignment = state?.builderRouting?.assignments?.[id] ?? null;
  return assignment && !routerWritten(assignment) ? assignment : null;
};
