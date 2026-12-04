import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { laneUntracked } from './finish.mjs';
import { orchestratorFatal, pidAlive } from './dashboard-data.mjs';
import { deliveryFailureWords } from './scheduler.mjs';
import { isMainModule, lifecycleOf, ready } from './lib.mjs';
import { restartLines } from './restart.mjs';
import { gateWaitLine } from './gate-lock.mjs';
import { AWAITING_ACCEPTANCE, epicCloseSummary, supervisorAdvice } from './scheduler.mjs';
import { builderRoutingRows } from './builder-routing.mjs';

const rowsOf = (state) =>
  (state?.dag?.tasks ?? []).map((task) => ({ ...task, status: lifecycleOf(task, state) }));

export const gatedReleaseLines = (state) => {
  const rows = rowsOf(state);
  const epic = state?.dag?.epic?.id ?? state?.dag?.epic;
  const gated = rows.filter((task) => task.humanGated && ready(task, rows));
  if (!gated.length || epic === undefined || epic === null) return [];
  return gated.flatMap((task) => [
    `#${task.id} is human-gated. Release with:`,
    `  afk epic ${epic} --task=${task.id}`,
  ]);
};

export const fatalLine = (state, alive = pidAlive) => {
  const fatal = orchestratorFatal(state, alive);
  return fatal ? `orchestrator exited at ${fatal.at}: ${fatal.message}` : null;
};

export const routingLines = (state) => {
  const rows = builderRoutingRows(state);
  const skipped = state.builderRouting?.skipped?.reason;
  const head = skipped ? [`tier router skipped: ${skipped}; every task ran as critical.`] : [];
  if (!rows.length) return head;
  const tierPart = (row) => [
    row.tier ? `tier ${row.tier}` : null,
    row.answers,
    row.jevModel ? `jev ${row.jevModel}` : null,
    row.routerSkipped && !skipped && !String(row.reason).includes('router skipped') ? `router skipped: ${row.routerSkipped}` : null,
  ].filter(Boolean).map((part) => ` · ${part}`).join('');
  const attemptsPart = (row) => {
    const runs = state.tasks?.[row.task]?.builderRuns ?? [];
    if (runs.length < 2) return '';
    return ` · attempts ${runs.map((run) => `${run.backend ?? '?'}/${run.model ?? 'unknown'}${run.outcome ? ` (${run.outcome})` : ''}`).join(', ')}`;
  };
  return [
    ...head,
    'builder routing (preferred → actual · reason):',
    ...rows.map((row) => `  #${row.task}: ${row.preferred} → ${row.actual} · ${row.reason}${tierPart(row)}${attemptsPart(row)}`),
  ];
};

export const gateRerunLines = (state, limit = 5) =>
  (state?.gateReruns ?? []).slice(-limit).map((rerun) => {
    const where = rerun.kind === 'baseline' ? 'baseline' : rerun.kind === 'fix' ? 'closeout' : `post-merge #${rerun.taskId}`;
    const outcome = rerun.passed === true ? 'passed on rerun' : rerun.passed === false ? 'red again' : 'rerunning';
    return `gate rerun · ${where} · \`${rerun.command}\` exited ${rerun.firstExitCode ?? '?'} · ${rerun.classification ?? 'unread'} (${rerun.confidence ?? '?'}) · ${outcome}${rerun.evidence?.length ? ` — ${rerun.evidence.join('; ')}` : ''}`;
  });

export const deliveryLine = (state) => {
  const delivery = state?.prDelivery;
  if (delivery?.status !== 'failed' || state?.epicClose?.lifecycle === 'closed') return null;
  return `PR not delivered · ${deliveryFailureWords(delivery)} at ${delivery.at}: ${delivery.message || 'no message'}`;
};

const shownStatus = (status, state) =>
  orchestratorFatal(state) && (status === 'running' || status === 'integrating') ? `${status} (orchestrator exited)` : status;

const main = () => {
  let state = null;
  try { state = JSON.parse(readFileSync('.afk/state.json', 'utf8')); } catch {}
  if (!state) {
    console.log('No run in this project yet (.afk/state.json is missing). Start one with `afk auto`.');
    return;
  }
  const tasks = rowsOf(state);
  if (state.dag?.epic) console.log(`epic ${state.dag.epic.id ?? state.dag.epic}${state.dag.branch ? ` · ${state.dag.branch}` : ''}`);
  const fatal = fatalLine(state);
  if (fatal) console.log(fatal);
  for (const line of restartLines(state)) console.log(line);
  console.table(tasks.map(({ id, title, status, dependsOn, humanGated }) => ({
    id,
    status: humanGated && ready({ status, dependsOn }, tasks) ? `${status} (gated)` : shownStatus(status, state),
    title,
    dependsOn: dependsOn.join(',') || '-',
  })));
  const counts = tasks.reduce((a, t) => ({ ...a, [t.status]: (a[t.status] || 0) + 1 }), {});
  console.log(Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join('  ·  '));
  console.log(`workers: ${Object.keys(state.activeWorkers ?? {}).join(', ') || '-'}  ·  integrating: ${state.activeIntegrator?.taskId ?? '-'}  ·  queue: ${state.integrationQueue?.join(', ') || '-'}`);
  const gateWait = gateWaitLine(process.cwd());
  if (gateWait) console.log(gateWait);
  const close = epicCloseSummary(state);
  if (close) console.log(close.summary);
  const delivery = deliveryLine(state);
  if (delivery) console.log(delivery);
  for (const line of gateRerunLines(state)) console.log(line);
  for (const line of routingLines(state)) console.log(line);
  for (const line of gatedReleaseLines(state)) console.log(line);
  const awaiting = tasks.filter((task) => task.status === AWAITING_ACCEPTANCE).map((task) => task.id);
  if (awaiting.length && !close?.outstanding?.length)
    console.log(`awaiting your acceptance: ${awaiting.join(', ')} — release with \`afk auto --accept=${awaiting.join(',')}\``);
  for (const line of supervisorAdvice(state)) console.log(line);
  for (const lane of laneUntracked(process.cwd())) {
    console.log(`lane ${lane.taskId} holds ${lane.files.length} untracked file(s) that \`afk finish\` would delete:`);
    for (const file of lane.files) console.log(`  ${resolve(lane.worktree, file)}`);
  }
};

if (isMainModule(import.meta.url)) main();
