import { isStatusFlushPath } from "./lib.mjs";

const APPS_FOLDER = "apps";
const APP_TAG = /^(.+)\/v?\d[^/]*$/;
const ERROR_SHOWN = 160;

const nameKey = (segment) => segment.toLowerCase().replace(/[-_ ]/g, "");
const segmentsOf = (path) => path.split("/").filter(Boolean).map(nameKey);
const startsWith = (segments, prefix) => prefix.every((segment, index) => segments[index] === segment);

const appOfTag = (tag) => APP_TAG.exec(tag)?.[1] ?? null;
const isInApp = (path, app) => {
  const segments = segmentsOf(path);
  const prefix = segmentsOf(app);
  return startsWith(segments, prefix) || startsWith(segments, [APPS_FOLDER, ...prefix]);
};

const newest = (releases) => [...releases].sort((a, b) => String(b.publishedAt ?? "").localeCompare(String(a.publishedAt ?? "")))[0];
const nameAndDate = ({ tag, publishedAt }) => `${tag}, ${publishedAt ? String(publishedAt).slice(0, 10) : "date unknown"}`;

const decide = (releases, app = null) => {
  const full = releases.filter((release) => !release.prerelease);
  if (full.length) return { value: "launched", evidence: `release ${nameAndDate(newest(full))}` };
  if (!releases.length) return { value: "pre-launch", evidence: "no published release" };
  return { value: "pre-launch", evidence: `${app ? `${app} has ` : ""}only pre-releases, newest ${nameAndDate(newest(releases))}` };
};

const decideFor = (releases, paths) => {
  const published = releases.filter((release) => !release.draft);
  const apps = [...new Set(published.map(({ tag }) => appOfTag(tag)).filter(Boolean))];
  const changed = paths.filter((path) => !isStatusFlushPath(path));
  const touched = apps.filter((app) => changed.some((path) => isInApp(path, app)));
  const everyPathHasAnApp = changed.length > 0 && changed.every((path) => apps.some((app) => isInApp(path, app)));
  if (!everyPathHasAnApp) return decide(published);
  const decided = touched.map((app) => decide(published.filter(({ tag }) => appOfTag(tag) === app), app));
  const launched = decided.filter(({ value }) => value === "launched");
  return {
    value: launched.length ? "launched" : "pre-launch",
    evidence: (launched.length ? launched : decided).map(({ evidence }) => evidence).join("; "),
  };
};

export const deriveLaunchStatus = ({ releases, paths = [] }) => {
  try {
    return decideFor(releases(), paths);
  } catch (error) {
    const cause = String(error.message).split("\n")[0].slice(0, ERROR_SHOWN);
    return { value: "launched", evidence: `GitHub releases could not be read (${cause})` };
  }
};

export const renderLaunchStatus = ({ value, evidence }) => `${value}: ${evidence}`;

export const configuredLaunchStatus = (config, launch) => {
  const configured = config?.launchStatus ?? null;
  return configured === null || configured === launch.value ? null : String(configured);
};
