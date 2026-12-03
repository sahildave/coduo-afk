#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOTES_MAX, buildHandoff } from "./cos/handoff.mjs";
import { appendEvent, cosRoot, nowMs, openRun } from "./cos/store.mjs";
import { isMainModule } from "./lib.mjs";

export const AUTO_MIN_CONTEXT = 150_000;

const say = (...lines) => console.log(lines.join("\n"));

export const contextTokens = (transcriptPath) => {
  let lines;
  try { lines = readFileSync(transcriptPath, "utf8").trim().split("\n"); } catch { return null; }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let entry;
    try { entry = JSON.parse(lines[i]); } catch { continue; }
    const usage = entry?.message?.usage;
    if (entry?.type === "assistant" && usage) {
      return (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    }
  }
  return null;
};

const readStdin = () => {
  try { return readFileSync(0, "utf8"); } catch { return ""; }
};

const write = async ({ run, session, notes, env }) => {
  const { text, openWork } = await buildHandoff({ run, session, notes, env, now: new Date(nowMs(env)) });
  const dir = join(run.dir, "handoffs");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date(nowMs(env)).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const path = join(dir, `${session.replace(/[^\w.-]/g, "_")}-${stamp}.md`);
  writeFileSync(path, text);
  appendEvent(run.dir, "handoff", { session, path, chars: text.length }, env);
  return { text, path, openWork };
};

export const main = async (argv, env = process.env) => {
  const auto = argv.includes("--auto");
  const notesFlag = argv.find((arg) => arg.startsWith("--notes-file="));
  const session = argv.find((arg) => !arg.startsWith("--"));
  if (!session) { say("HANDOFF: usage: afk cos handoff <session> [--notes-file=<path>] | --auto <session>"); return 1; }
  const run = openRun({ root: cosRoot(env) });

  if (auto) {
    if (!run) { say("HANDOFF: skipped, no afk cos run is open."); return 0; }
    let hook = {};
    try { hook = JSON.parse(readStdin() || "{}"); } catch { /* no hook input */ }
    const tokens = hook.transcript_path ? contextTokens(hook.transcript_path) : null;
    if (tokens == null) { say("HANDOFF: skipped, no transcript usage to measure."); return 0; }
    if (tokens < AUTO_MIN_CONTEXT) { say(`HANDOFF: skipped, context ${tokens} tokens is under ${AUTO_MIN_CONTEXT}.`); return 0; }
    const { openWork } = await buildHandoff({ run, session, env });
    if (!openWork) { say("HANDOFF: skipped, no open work (every epic closed, nothing queued, no live registered process)."); return 0; }
    const { path } = await write({ run, session, notes: "", env });
    say(`HANDOFF: wrote ${path} (context ${tokens} tokens).`);
    return 0;
  }

  if (!run) { say("HANDOFF: no afk cos run is open. Open one with `afk cos start --mode=day|night <epic>...`."); return 1; }
  let notes = "";
  if (notesFlag) {
    try { notes = readFileSync(notesFlag.slice("--notes-file=".length), "utf8"); } catch (error) { say(`HANDOFF: could not read the notes file: ${error.message}`); return 1; }
    if (notes.length > NOTES_MAX) { say(`HANDOFF: notes are ${notes.length} characters; the cap is ${NOTES_MAX} (about 2k tokens). Cut them; the rest of the handoff is derived.`); return 1; }
  }
  const { text, path } = await write({ run, session, notes, env });
  process.stdout.write(text);
  say(`HANDOFF: wrote ${path}`);
  return 0;
};

if (isMainModule(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
