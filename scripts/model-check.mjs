const SYNTHETIC = /^<.*>$/;

export const observedModels = (raw) => {
  const counts = {};
  let started = null;
  for (const line of String(raw ?? '').split('\n')) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type === 'system' && event.subtype === 'init' && typeof event.model === 'string') {
      started ??= event.model;
      continue;
    }
    if (event?.type !== 'assistant' || event.parent_tool_use_id) continue;
    const model = event.message?.model;
    if (typeof model !== 'string' || !model || SYNTHETIC.test(model)) continue;
    counts[model] = (counts[model] ?? 0) + 1;
  }
  return { started, counts };
};

export const modelCheck = (raw) => {
  const { started, counts } = observedModels(raw);
  const models = Object.keys(counts);
  let status = 'unknown';
  if (started && models.length) status = models.every((model) => model === started) ? 'match' : 'switched';
  return { started, observed: counts, status };
};

export const modelSwitchLine = (label, check) => {
  if (check?.status !== 'switched') return null;
  const later = Object.entries(check.observed)
    .filter(([model]) => model !== check.started)
    .map(([model, n]) => `${model} ×${n}`)
    .join(', ');
  return `MODEL SWITCH — ${label} started on ${check.started}, later replies came from ${later}. `
    + 'The work continued on that model and the lane was not failed; read its output with that in mind.';
};
