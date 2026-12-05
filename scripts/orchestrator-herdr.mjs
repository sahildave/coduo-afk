#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from './lib.mjs';

const exec = promisify(execFile);

const herdr = async (...args) => {
  try {
    const { stdout } = await exec('herdr', args.map(String));
    try { return JSON.parse(stdout); } catch { return stdout; }
  } catch (err) {
    throw new Error(`herdr ${args.slice(0, 2).join(' ')}: ${(err.stderr || err.stdout || err.message).trim().slice(0, 300)}`);
  }
};

const orchestratorsDir = () => join(homedir(), '.afk-claude', 'orchestrators');
const profilePath = (name) => join(orchestratorsDir(), `${name}.settings.json`);

export const RETIRED_START = [
  'refused: herdr no longer starts Orchestrators (retired 2026-12-05: a herdr Orchestrator could not take the chief of staff\'s relays, so plan-review questions sat unanswered).',
  'Start it from the chief of staff session with `start_session` (Code tab), as coduo-chief-of-staff orchestrators.md says, after `afk preflight --epic=<n> --cos` passes in its checkout.',
  'read, relay, prompt and stop still work for Orchestrators already running in herdr.',
].join('\n');

export const formatRelay = ({ said, decided, at, session }) => {
  if ((said == null) === (decided == null)) throw new Error('relay: give exactly one of --said <verbatim> or --decided <text>');
  if (decided != null) return `Chief of staff decision (rule 5, not a the owner quote): ${decided}`;
  if (!session) throw new Error('relay --said needs --session <chief of staff session title>');
  if (!at) throw new Error('relay --said needs --at <HH:MM TZ> (when the owner said it)');
  return `Relayed by the chief of staff. The owner said, in "${session}" at ${at}, verbatim: "${said}"`;
};

export const markSuggestion = (ansi) => ansi
  .replace(/(\u276F[ \u00A0]*)(?:\x1b\[0m)*\x1b\[2m[^\x1b\r\n]*/g, '$1[greyed suggestion, not typed]')
  .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  .replace(/\r/g, '');

export const transcriptAgeMin = (sessionId, now = Date.now()) => {
  const projects = join(homedir(), '.claude', 'projects');
  if (!sessionId || !existsSync(projects)) return null;
  for (const dir of readdirSync(projects)) {
    const file = join(projects, dir, `${sessionId}.jsonl`);
    if (existsSync(file)) return Math.round((now - statSync(file).mtimeMs) / 60_000);
  }
  return null;
};

export const COLD_AFTER_MIN = 55;

const coldRefusal = async (name) => {
  const agent = ((await herdr('agent', 'list')).result?.agents ?? []).find((a) => a.name === name);
  const age = transcriptAgeMin(agent?.agent_session?.value);
  if (age != null && age < COLD_AFTER_MIN) return null;
  const script = fileURLToPath(import.meta.url);
  return [
    age == null
      ? `refused: ${name}'s idle age unknown (${agent ? 'no transcript found for its session' : 'not in herdr agent list'}); the guard cannot rule out a cold re-send. Nothing was sent.`
      : `refused: ${name} has been idle ${age} min (cold at ${COLD_AFTER_MIN}); a message now re-sends its whole transcript uncached. Nothing was sent.`,
    `Stop it (node ${script} stop ${name}) and start a fresh Orchestrator from its handoff with \`start_session\`.`,
  ].join('\n');
};

const statusLine = async (name) => {
  const agent = ((await herdr('agent', 'list')).result?.agents ?? []).find((a) => a.name === name);
  if (!agent) return `${name}: not in herdr agent list`;
  const age = transcriptAgeMin(agent.agent_session?.value);
  const cache = age == null ? 'transcript not found' : `last transcript write ${age}m ago · ${age >= COLD_AFTER_MIN ? 'cache likely cold' : 'cache warm if on a subscription (5m on usage credits)'}`;
  return `${name}: ${agent.agent_status ?? 'unknown'} · ${cache}`;
};

const holderWorkspace = async (name) => {
  try { await herdr('agent', 'get', name); } catch (err) {
    if (/agent_not_found/.test(err.message)) return null;
    throw err;
  }
  const list = await herdr('agent', 'list');
  return (list.result?.agents ?? []).find((a) => a.name === name)?.workspace_id ?? null;
};

const stop = async (name) => {
  const ws = await holderWorkspace(name);
  if (ws) await herdr('workspace', 'close', ws);
  rmSync(profilePath(name), { force: true });
  return ws;
};

const main = async ([cmd, name, ...rest]) => {
  const opt = (flag) => { const i = rest.indexOf(flag); return i === -1 ? undefined : rest[i + 1]; };
  if (cmd === 'start' || cmd === 'restart') { console.log(RETIRED_START); process.exitCode = 1; return; }
  if (!name) throw new Error('usage: orchestrator-herdr.mjs read|prompt|relay|stop <name> ...');
  switch (cmd) {
    case 'read': {
      const out = await herdr('agent', 'read', name, '--source', 'recent-unwrapped', '--lines', opt('--lines') ?? 80, '--format', 'ansi');
      console.log(await statusLine(name));
      return console.log(typeof out === 'string' ? markSuggestion(out) : JSON.stringify(out));
    }
    case 'relay': {
      const text = formatRelay({ said: opt('--said'), decided: opt('--decided'), at: opt('--at'), session: opt('--session') });
      const cold = await coldRefusal(name);
      if (cold) { console.log(cold); process.exitCode = 1; return; }
      mkdirSync(orchestratorsDir(), { recursive: true });
      appendFileSync(join(orchestratorsDir(), 'relays.log'), `${JSON.stringify({ at: new Date().toISOString(), name, text })}\n`);
      return console.log(JSON.stringify(await herdr('agent', 'prompt', name, text)));
    }
    case 'prompt': {
      const cold = await coldRefusal(name);
      if (cold) { console.log(cold); process.exitCode = 1; return; }
      return console.log(JSON.stringify(await herdr('agent', 'prompt', name, rest.join(' '))));
    }
    case 'stop': { const ws = await stop(name); return console.log(ws ? `closed workspace ${ws}` : `no agent named ${name}`); }
    default: throw new Error(`unknown command ${cmd}`);
  }
};

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exit(1); });
}
