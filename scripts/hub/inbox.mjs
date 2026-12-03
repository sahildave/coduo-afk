import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { appendEvent, cosRoot, nowMs, readEvents } from "../cos/store.mjs";

export const relayTimeoutMs = (env = process.env) => Number(env.AFK_HUB_RELAY_TIMEOUT_MS) || 120_000;
const strandedAfterMs = (env) => relayTimeoutMs(env) + 60_000;
export const STRANDED_NOTE = "the hub stopped mid-relay; may already have arrived";

export const inboxDir = (env = process.env) => join(cosRoot(env), "inbox");

const dir = (env) => {
  const path = inboxDir(env);
  mkdirSync(path, { recursive: true });
  return path;
};

export const storeItem = (fields, env = process.env) =>
  appendEvent(dir(env), "comment", { id: randomUUID(), status: "stored", ...fields }, env);

export const markItem = (id, status, extra = {}, env = process.env) =>
  appendEvent(dir(env), "comment", { id, status, ...extra }, env);

export const queueComment = (fields, env = process.env) => {
  const item = storeItem(fields, env);
  markItem(item.id, "queued", {}, env);
  return item;
};

export const readItems = (env = process.env) => {
  const { events, flagged } = readEvents(inboxDir(env));
  const items = new Map();
  for (const event of events) {
    if (event.kind !== "comment" || typeof event.id !== "string") continue;
    if (event.status === "stored") items.set(event.id, { ...event, statusAt: event.ts });
    else if (items.has(event.id)) Object.assign(items.get(event.id), { status: event.status, statusAt: event.ts, reason: event.reason });
  }
  const now = nowMs(env);
  for (const item of items.values()) {
    if (item.status === "stored" && now - Date.parse(item.ts) > strandedAfterMs(env)) Object.assign(item, { status: "queued", reason: STRANDED_NOTE });
  }
  return { items: [...items.values()], flagged };
};

export const resolveStranded = (env = process.env) => {
  const stranded = readEvents(inboxDir(env)).events.filter((e) => e.kind === "comment");
  const last = new Map();
  for (const event of stranded) if (typeof event.id === "string") last.set(event.id, event.status);
  const ids = [...last].filter(([, status]) => status === "stored").map(([id]) => id);
  for (const id of ids) markItem(id, "queued", { reason: STRANDED_NOTE }, env);
  return ids;
};

export const queueFor = (target, env = process.env) =>
  readItems(env).items.filter((item) => item.target === target && item.status === "queued");

export const acknowledge = (target, ids, env = process.env) => {
  const queued = new Set(queueFor(target, env).map((item) => item.id));
  const read = [];
  const unknown = [];
  for (const id of ids) {
    if (!queued.has(id)) { unknown.push(id); continue; }
    markItem(id, "read", { by: target }, env);
    read.push(id);
  }
  return { read, unknown };
};

export const anchorLabel = (anchor) =>
  (anchor?.run ? `${anchor.run} · ${anchor.field}` : anchor?.field ?? "page");
