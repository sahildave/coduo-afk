import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

export const LABEL = "com.afk-claude.cos-checkin";
export const CHECKIN_MINUTES = { day: 25, night: 45 };

export const plistPath = (home = homedir()) => join(home, "Library", "LaunchAgents", `${LABEL}.plist`);

const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const renderPlist = ({ mode, node, afk, env, logPath }) => {
  const vars = Object.entries(env).filter(([, value]) => value != null)
    .map(([key, value]) => `      <key>${xml(key)}</key>\n      <string>${xml(value)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
      <string>${xml(node)}</string>
      <string>${xml(afk)}</string>
      <string>cos</string>
      <string>checkin</string>
    </array>
    <key>StartInterval</key>
    <integer>${CHECKIN_MINUTES[mode] * 60}</integer>
    <key>EnvironmentVariables</key>
    <dict>
${vars}
    </dict>
    <key>StandardOutPath</key>
    <string>${xml(logPath)}</string>
    <key>StandardErrorPath</key>
    <string>${xml(logPath)}</string>
  </dict>
</plist>
`;
};

const domain = () => `gui/${userInfo().uid}`;

const launchctl = (...args) => spawnSync("launchctl", args, { encoding: "utf8" });

export const install = ({ mode, node, afk, env, logPath, home = homedir() }) => {
  const path = plistPath(home);
  if (existsSync(path)) launchctl("bootout", `${domain()}/${LABEL}`);
  mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
  writeFileSync(path, renderPlist({ mode, node, afk, env, logPath }));
  const result = launchctl("bootstrap", domain(), path);
  if (result.error || result.status !== 0) {
    rmSync(path, { force: true });
    throw new Error(`launchctl bootstrap failed: ${(result.error?.message ?? `${result.stderr}${result.stdout}`).trim() || `exit ${result.status}`}`);
  }
  return path;
};

export const uninstall = ({ home = homedir() } = {}) => {
  const path = plistPath(home);
  const result = launchctl("bootout", `${domain()}/${LABEL}`);
  const existed = existsSync(path);
  rmSync(path, { force: true });
  const unloaded = !result.error && result.status === 0;
  return { existed, unloaded, detail: unloaded ? "" : (result.error?.message ?? `${result.stderr ?? ""}`).trim() };
};
