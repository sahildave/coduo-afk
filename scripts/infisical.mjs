import { spawnSync } from "node:child_process";

export const INFISICAL_NO_SESSION = /No valid login session found/i;

export const INFISICAL_PROBE_TIMEOUT_MS = 15_000;

const CALLS_INFISICAL_CLI = /\binfisical\s+run\b/;
const CALLS_PROJECT_WRAPPER = /\bnpm\s+run\s+infisical(?![\w:-])/;

export const needsInfisicalLogin = (command, env = {}) =>
  CALLS_INFISICAL_CLI.test(command) || (env.INFISICAL_WRAPPED !== "1" && CALLS_PROJECT_WRAPPER.test(command));

export const configuredChecks = (config = {}, dag = null) => [
  ...(config.defaultChecks ?? []),
  ...(config.baselineChecks ?? []),
  ...(config.integrationChecks ?? []),
  ...((dag?.tasks ?? []).flatMap((task) => task.checks ?? [])),
].filter((command) => typeof command === "string");

export const usesInfisicalRun = (config, dag = null, env = {}) =>
  configuredChecks(config, dag).some((command) => needsInfisicalLogin(command, env));

export const infisicalDomain = (config, dag = null, env = process.env) => {
  for (const command of configuredChecks(config, dag)) {
    const match = command.match(/--domain[=\s]+(['"]?)([^\s'"]+)\1/);
    if (match) return match[2];
  }
  const fromEnv = env?.INFISICAL_API_URL || env?.INFISICAL_DOMAIN;
  return fromEnv ? fromEnv.replace(/\/api\/?$/, "") : "<your-infisical-domain>";
};

export const infisicalLoginLine = (domain) =>
  `Infisical login expired: run \`infisical login --domain=${domain}\`, then rerun.`;

export const infisicalSessionMissing = (output) => INFISICAL_NO_SESSION.test(String(output ?? ""));

export const probeInfisicalSession = ({ env = process.env, cwd = process.cwd(), timeoutMs = INFISICAL_PROBE_TIMEOUT_MS } = {}) => {
  const result = spawnSync("infisical", ["user", "get", "token"], {
    cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs, killSignal: "SIGKILL",
  });
  return !result.error && result.status === 0 && !infisicalSessionMissing(`${result.stdout ?? ""}${result.stderr ?? ""}`);
};

export const infisicalBlocker = ({ config, dag = null, env = process.env, cwd = process.cwd(), probe = probeInfisicalSession } = {}) => {
  if (!usesInfisicalRun(config, dag, env)) return null;
  return probe({ env, cwd }) ? null : infisicalLoginLine(infisicalDomain(config, dag, env));
};
