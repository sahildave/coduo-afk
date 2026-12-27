import { readFileSync } from 'node:fs';
import { atomicWrite, existsSync, die, normalizeId, parseArgv } from './lib.mjs';
import { AWAITING_ACCEPTANCE, TASK_SUCCESS, clearTaskRuntime, deriveBlocked } from './scheduler.mjs';

const USAGE = 'Usage: afk reset <task-id> [<task-id>...]  (or `all`)\n'
  + '       afk reset --no-op <task-id> --evidence=<url>';
const HOLDS_VERIFIED_WORK = new Set(['ready_to_integrate', 'integrating']);

const parseArguments = () => {
  try {
    return parseArgv(process.argv.slice(2), ['no-op', 'evidence'], { command: 'reset' });
  } catch (error) {
    return die(error.message);
  }
};
const { flags, positional } = parseArguments();
const ids = positional.map(normalizeId);
const markNoOp = flags['no-op'] !== undefined;

const webLink = (value) => {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
  return url && ['http:', 'https:'].includes(url.protocol) ? url.href : null;
};
const evidence = webLink(flags.evidence);

if (!ids.length || (markNoOp && flags['no-op'] !== true)) die(USAGE);
if (!markNoOp && flags.evidence !== undefined) die(`--evidence goes with --no-op.\n${USAGE}`);
if (markNoOp && ids.length > 1) die(`--no-op takes one task, because the evidence is about one task.\n${USAGE}`);
if (markNoOp && !evidence) die(`--no-op needs --evidence=<url>: a link to where the work already landed.\n${USAGE}`);
if (existsSync('.afk/orchestrator.lock')) die('Cannot reset tasks while `afk auto` owns runtime state. Stop it first.');

let state = null;
try { state = JSON.parse(readFileSync('.afk/state.json', 'utf8')); } catch {}
if (!state?.tasks) die('No runtime state to reset (.afk/state.json is missing).');

const saveState = () => atomicWrite('.afk/state.json', `${JSON.stringify(state, null, 2)}\n`);

const resetRuntime = (id) => {
  state.tasks[id].lifecycle = 'pending';
  clearTaskRuntime(state, id);
};

const noOpRefusal = (id) => {
  const lifecycle = state.tasks[id].lifecycle;
  if (state.dag?.tasks?.find((task) => task.id === id)?.gateAfter || lifecycle === AWAITING_ACCEPTANCE)
    return `Task ${id} is an acceptance gate. Accept it on the relaunch with --accept=${id}.`;
  if (TASK_SUCCESS.has(lifecycle)) return `Task ${id} is already ${lifecycle}.`;
  if (HOLDS_VERIFIED_WORK.has(lifecycle))
    return `Task ${id} has verified work waiting to be merged (${lifecycle}). Relaunch the run to merge it, or \`afk reset ${id}\` first to drop it.`;
  return null;
};

const recordNoOp = (id) => {
  const refusal = noOpRefusal(id);
  if (refusal) die(refusal);
  clearTaskRuntime(state, id);
  const runtime = state.tasks[id];
  delete runtime.blockedBy;
  runtime.lifecycle = 'no-op';
  runtime.noOp = { at: new Date().toISOString(), evidence };
  const released = deriveBlocked(state.dag ?? {}, state);
  state.pendingStatusUpdates = {
    ...state.pendingStatusUpdates,
    [id]: 'no-op',
    ...Object.fromEntries(released.map((move) => [move.id, move.lifecycle])),
  };
  saveState();
  console.log(`Marked ${id} no-op, evidence: ${evidence}`);
  const pending = released.filter((move) => move.lifecycle === 'pending').map((move) => move.id);
  if (pending.length) console.log(`No longer blocked: ${pending.join(', ')}.`);
  console.log('Relaunch the run to build what depended on it.');
};

const resetAll = !markNoOp && ids[0] === 'all';
const targets = resetAll ? Object.keys(state.tasks) : ids;
for (const id of targets) if (!state.tasks[id]) die(`Unknown task: ${id}`);

if (markNoOp) {
  recordNoOp(ids[0]);
} else {
  for (const id of targets) {
    resetRuntime(id);
    if (!resetAll) console.log(`Reset ${id} to pending.`);
  }
  saveState();
  if (resetAll) console.log(`Reset all ${targets.length} tasks to pending.`);
}
