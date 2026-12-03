import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { COLD_AFTER_MIN, transcriptAgeMin } from "../orchestrator-herdr.mjs";

export const CREDITS_COLD_AFTER_MIN = 5;
export const COS_TARGET = "cos";

export const coldAfterMin = (env = process.env) =>
  (env.AFK_USAGE_CREDITS === "1" ? CREDITS_COLD_AFTER_MIN : COLD_AFTER_MIN);

const orchestratorNames = () => {
  const dir = join(homedir(), ".afk-claude", "orchestrators");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".settings.json") && file !== "owner-settings.json")
    .map((file) => file.replace(/\.settings\.json$/, ""))
    .sort();
};

const CACHE_MS = 3_000;
let cache = { at: 0, agents: null };
const herdrAgents = () => {
  if (cache.agents && Date.now() - cache.at < CACHE_MS) return cache.agents;
  const agents = new Promise((resolve) => {
    execFile("herdr", ["agent", "list"], { encoding: "utf8", timeout: 10_000 }, (error, stdout) => {
      if (error) { resolve([]); return; }
      try { resolve(JSON.parse(stdout).result?.agents ?? []); } catch { resolve([]); }
    });
  });
  cache = { at: Date.now(), agents };
  return agents;
};

export const listTargets = async (env = process.env, { now = Date.now() } = {}) => {
  const agents = await herdrAgents();
  const window = coldAfterMin(env);
  return [COS_TARGET, ...orchestratorNames().filter((name) => name !== COS_TARGET)].map((name) => {
    const agent = agents.find((candidate) => candidate.name === name);
    const ageMin = agent ? transcriptAgeMin(agent.agent_session?.value, now) : null;
    if (ageMin == null) return { name, state: "no session", ageMin: null, warm: false };
    const warm = ageMin < window;
    return { name, state: `${warm ? "warm" : "cold"} ${ageMin}m`, ageMin, warm };
  });
};

export const targetState = async (name, env = process.env) =>
  (await listTargets(env)).find((target) => target.name === name) ?? { name, state: "no session", ageMin: null, warm: false };
