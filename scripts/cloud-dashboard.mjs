import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { MIRROR_FOLDER } from "./dashboard-mirror.mjs";
import { isMainModule } from "./lib.mjs";

const asset = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const HUB_ONLY_LINK = /\s*<a class="group-label" href="\/usage\.html">.*<\/a>/;
const DARK_TOKENS = /@media \(prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}\s*\}/;

const swap = (html, pattern, value) => {
  if (!html.match(pattern)) throw new Error(`dashboard.html no longer holds ${pattern}`);
  return html.replace(pattern, () => value);
};

export const cloudDashboard = () => {
  const [, dark] = asset("./dashboard.html").match(DARK_TOKENS) ?? [];
  let html = asset("./dashboard.html");
  html = swap(html, "<title>AFK Runner Dashboard</title>", `<title>AFK runs</title>\n    <meta name="claude:search" content="The live AFK dashboard for epics that run in the cloud. Shows each run's progress, its graph of tickets, the tickets being built, and their logs. It reads what the runner writes, so nothing has to update the page.">`);
  html = swap(html, DARK_TOKENS, `@media (prefers-color-scheme: dark) {\n        :root:not([data-theme="light"]) {${dark}}\n      }\n      :root[data-theme="dark"] {${dark}}\n      ${asset("./cloud-dashboard.css").trim()}`);
  html = swap(html, HUB_ONLY_LINK, "");
  html = swap(html, "<body>", '<body>\n    <p class="mirror" id="mirror" role="status">Connecting…</p>\n    <section id="summary" aria-live="polite"></section>');
  return swap(html, "<script>", `<script>\n${asset("./cloud-dashboard.page.js").replace("__FOLDER__", MIRROR_FOLDER)}</script>\n\n    <script type="text/plain" id="dashboard-script">`);
};

if (isMainModule(import.meta.url)) {
  const out = process.argv.find((arg) => arg.startsWith("--page="))?.slice("--page=".length);
  if (!out) throw new Error("usage: cloud-dashboard.mjs --page=<file.html>");
  writeFileSync(resolve(out), cloudDashboard());
  console.log(`CLOUD DASHBOARD: wrote ${resolve(out)}`);
}
