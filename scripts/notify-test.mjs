import { isMainModule, notify, NOTIFY_LEVELS } from "./lib.mjs";
import { laneClick } from "./runtime-herdr.mjs";

if (isMainModule(import.meta.url)) {
  const workspace = process.argv.find((arg) => arg.startsWith("--workspace="))?.split("=")[1];
  const repo = process.cwd().split("/").filter(Boolean).pop();
  const execute = laneClick(workspace);
  const results = [];
  for (const [level, profile] of Object.entries(NOTIFY_LEVELS)) {
    results.push([level, notify({
      title: `AFK runner — ${repo}`,
      subtitle: `${level} · sound ${profile.sound}${profile.ignoreDnD ? " · pierces Do Not Disturb" : ""}`,
      message: execute
        ? `Click me: I should raise this terminal AND focus herdr workspace ${workspace}.`
        : "Click me: I should raise this terminal. Pass --workspace=<id> to also test the lane focus.",
      level,
      execute,
    })]);
  }
  for (const [level, via] of results) console.log(`notify: ${level.padEnd(7)} delivered via ${via}.`);

  const via = results[0][1];
  if (via === "osascript") {
    console.log(
      "\nnotify: terminal-notifier is not installed or failed, so these notifications are inert —"
      + " clicking one goes nowhere and none of them can pierce Do Not Disturb."
      + " `brew install terminal-notifier` to make lane alerts clickable.",
    );
  } else if (via === "failed") {
    console.log("\nnotify: nothing delivered them. On macOS, check System Settings → Notifications.");
    process.exitCode = 1;
  }
  if (via !== "failed") {
    console.log(
      "\nnotify: if no banner appeared, the sending app was never granted notification permission —"
      + ` check System Settings → Notifications for ${via === "terminal-notifier" ? "terminal-notifier" : "your terminal"}.`
      + "\nnotify: while you are there, set its alert style to **Alerts**, not Banners."
      + " Banners disappear after a few seconds; no sender flag can override that, and a blocked"
      + " lane you did not see is a lane that waits until you check on it.",
    );
  }
}
