import { createHash } from "node:crypto";
import { closeSync, openSync, realpathSync } from "node:fs";
import { get } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const dashboardScript = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "dashboard-server.mjs",
);

const samePath = (a, b) => {
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  return real(a) === real(b);
};

export const DASHBOARD_HOST = "127.0.0.1";
export const dashboardUrl = (port) => `http://${DASHBOARD_HOST}:${port}`;

const health = (port) =>
  new Promise((resolveHealth) => {
    const request = get(
      { hostname: DASHBOARD_HOST, port, path: "/health", timeout: 250, agent: false },
      (response) => {
        let body = "";
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => {
          try {
            resolveHealth(
              response.statusCode === 200 ? JSON.parse(body) : null,
            );
          } catch {
            resolveHealth(null);
          }
        });
      },
    );
    request.on("timeout", () => {
      request.destroy();
      resolveHealth(null);
    });
    request.on("error", () => resolveHealth(null));
  });

const HEALTH_TIMEOUT_MS = 3000;

export const EXIT_PORT_IN_USE = 98;

const waitForHealth = async (port, child, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await health(port);
    if (result) return result;
    if (child.exitCode !== null) return null;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  return null;
};

const PORT_RANGE_START = 4100;
const PORT_RANGE_SPAN = 400;

export const HUB_PORT = 4099;

const SCAN_ATTEMPTS = 20;

export const discoverDashboards = async ({
  probe = health,
  start = PORT_RANGE_START,
  span = PORT_RANGE_SPAN,
  chunk = 64,
} = {}) => {
  const found = [];
  for (let base = start; base < start + span; base += chunk) {
    const ports = [];
    for (let port = base; port < Math.min(base + chunk, start + span); port += 1) {
      ports.push(port);
    }
    const answers = await Promise.all(
      ports.map(async (port) => [port, await probe(port)]),
    );
    for (const [port, answer] of answers) {
      if (answer?.ok) found.push({ ...answer, port });
    }
  }
  return found.sort(
    (a, b) =>
      String(a.project ?? "").localeCompare(String(b.project ?? "")) || a.port - b.port,
  );
};

export const derivedDashboardPort = (root) =>
  PORT_RANGE_START +
  (createHash("sha256").update(resolve(root)).digest().readUInt16BE(0) %
    PORT_RANGE_SPAN);

export const resolveDashboardPort = ({ root, port = null, env = process.env }) => {
  if (env.PORT) return { port: Number(env.PORT), explicit: true };
  if (port) return { port, explicit: true };
  return { port: derivedDashboardPort(root), explicit: false };
};

const conflictMessage = (root, conflicts) =>
  conflicts.length === 1
    ? `Dashboard port ${conflicts[0].port} is already serving a different project: ${conflicts[0].root}. Free it, or pick a port with PORT=<n>.`
    : rangeMessage(root, conflicts[0].port, conflicts[conflicts.length - 1].port);

const rangeMessage = (root, from, to) =>
  `Dashboard could not bind a port for ${resolve(root)}: ${from}-${to} are all taken by other projects or refused to bind. Free one, or run with PORT=<n>. See docs/runbook.md section 5.`;

export const probeDashboardPort = async ({
  root,
  port,
  attempts = SCAN_ATTEMPTS,
  probe = health,
}) => {
  const conflicts = [];
  for (let candidate = port; candidate < port + attempts; candidate += 1) {
    const existing = await probe(candidate);
    if (!existing) return { port: candidate, existing: null };
    if (samePath(existing.root, root))
      return { port: candidate, existing };
    conflicts.push({ port: candidate, root: existing.root });
  }
  throw new Error(conflictMessage(root, conflicts));
};

export const startDashboard = async ({
  root,
  logPath,
  port = null,
  previousPid = null,
  healthTimeoutMs = HEALTH_TIMEOUT_MS,
}) => {
  const logged = (message) => Object.assign(new Error(message), { logPath });
  const { port: first, explicit } = resolveDashboardPort({ root, port });
  const attempts = explicit ? 1 : SCAN_ATTEMPTS;
  const conflicts = [];
  let next = first;

  while (next < first + attempts) {
    let found;
    try {
      found = await probeDashboardPort({
        root,
        port: next,
        attempts: first + attempts - next,
      });
    } catch (error) {
      if (!conflicts.length) throw error;
      throw new Error(rangeMessage(root, first, first + attempts - 1));
    }
    const bindPort = found.port;

    if (found.existing) {
      const recovered = Number(found.existing.pid) === Number(previousPid);
      return {
        pid: found.existing.pid,
        port: bindPort,
        url: dashboardUrl(bindPort),
        reused: true,
        recovered,
        stop: () => {
          if (recovered)
            try {
              process.kill(found.existing.pid, "SIGTERM");
            } catch {}
        },
      };
    }

    const log = openSync(logPath, "a");
    const child = spawn(process.execPath, [dashboardScript], {
      cwd: root,
      env: { ...process.env, PORT: String(bindPort) },
      stdio: ["ignore", log, log],
    });
    closeSync(log);
    const started = await waitForHealth(bindPort, child, healthTimeoutMs);
    if (started && samePath(started.root, root))
      return {
        pid: child.pid,
        port: bindPort,
        url: dashboardUrl(bindPort),
        reused: false,
        recovered: false,
        stop: () => {
          child.unref();
          if (child.exitCode === null) child.kill("SIGTERM");
        },
      };

    const exitCode = child.exitCode;
    child.unref();
    try {
      child.kill("SIGTERM");
    } catch {}
    if (!started) {
      if (exitCode === null)
        throw logged(
          `Dashboard on ${dashboardUrl(bindPort)} started but did not answer /health in ${healthTimeoutMs / 1000}s; see ${logPath}`,
        );
      if (exitCode !== EXIT_PORT_IN_USE)
        throw logged(
          `Dashboard exited with code ${exitCode} before answering /health on ${dashboardUrl(bindPort)}; see ${logPath}`,
        );
    }
    if (explicit)
      throw logged(
        `Dashboard failed to start on ${dashboardUrl(bindPort)}; see ${logPath}`,
      );
    conflicts.push({ port: bindPort });
    next = bindPort + 1;
  }
  throw new Error(rangeMessage(root, first, first + attempts - 1));
};

export { health as dashboardHealth };
