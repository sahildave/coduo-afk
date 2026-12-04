import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { orphanFromNameTaken, reapTarget, runHerdrRole } from "./runtime-herdr.mjs";
import { roleFor } from "./roles.mjs";

process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "afk-test-claude-"));

test("orphanFromNameTaken reads the workspace and pane the error names", () => {
  const message =
    'herdr agent start: {"error":{"code":"agent_name_taken","message":' +
    '"agent name afk-task-82-sidebar-list-and-row is already used; candidates: ' +
    'pane_id=w130:p1 workspace_id=w130 status=done"}}';
  assert.deepEqual(orphanFromNameTaken(message), { workspaceId: "w130", paneId: "w130:p1" });
});

test("orphanFromNameTaken ignores errors that are not a name collision", () => {
  assert.equal(orphanFromNameTaken('{"error":{"code":"agent_pane_busy"}}'), null);
  assert.equal(orphanFromNameTaken("herdr agent start not ready"), null);
  assert.equal(orphanFromNameTaken(undefined), null);
});

test("orphanFromNameTaken returns null when no workspace is named", () => {
  assert.equal(orphanFromNameTaken('{"error":{"code":"agent_name_taken","message":"in use"}}'), null);
});

const NAMED = (ws) =>
  '{"error":{"code":"agent_name_taken","message":"agent name afk-82-2 is already ' +
  `used; candidates: pane_id=${ws}:p1 workspace_id=${ws} status=done"}}`;

test("reapTarget names a foreign orphan's workspace to reap", () => {
  assert.deepEqual(reapTarget(NAMED("wSTALE"), "wLIVE"), { workspaceId: "wSTALE", paneId: "wSTALE:p1" });
});

test("reapTarget never targets our own workspace", () => {
  assert.equal(reapTarget(NAMED("wMINE"), "wMINE"), null);
});

test("reapTarget returns null when there is nothing to reap", () => {
  assert.equal(reapTarget('{"error":{"code":"agent_pane_busy"}}', "wMINE"), null);
  assert.equal(reapTarget('{"error":{"code":"agent_name_taken","message":"in use"}}', "wMINE"), null);
});

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-orphan-"));
  const worktree = join(dir, "lane");
  const bin = join(dir, "bin");
  const log = join(dir, "herdr.log");
  const reaped = join(dir, "reaped");
  const started = join(dir, "agent-started");
  const startedPane = join(dir, "agent-pane");
  const stopped = join(dir, "agent-stopped");
  const ctrlCs = join(dir, "ctrl-c-count");
  mkdirSync(worktree, { recursive: true });
  mkdirSync(join(dir, ".afk"), { recursive: true });
  mkdirSync(bin, { recursive: true });

  writeFileSync(
    join(bin, "herdr"),
    `#!/usr/bin/env node
const fs = require('node:fs');
const argv = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, argv.join(' ') + '\\n');
const pair = argv[0] + ' ' + argv[1];
const out = (o) => process.stdout.write(JSON.stringify(o));
const reaped = ${JSON.stringify(reaped)};
const started = ${JSON.stringify(started)};
const startedPane = ${JSON.stringify(startedPane)};
const stopped = ${JSON.stringify(stopped)};
const ctrlCs = ${JSON.stringify(ctrlCs)};

if (pair === 'workspace close') {
  if (argv[2] === 'wSTALE') fs.writeFileSync(reaped, '1');
  out({ result: { type: 'ok' } });
} else if (pair === 'pane rename') {
  // The liveness probe on the dead orphan pane must fail; every other rename
  // (label updates, the reused-pane clear) succeeds.
  if (argv[2] === 'wSTALE:p1') { process.stderr.write('{"error":{"code":"pane_not_found"}}'); process.exit(1); }
  out({ result: { type: 'ok' } });
} else if (pair === 'agent prompt') {
  fs.writeFileSync(${JSON.stringify(join(worktree, ".afk-report.json"))}, JSON.stringify({ status: 'done' }));
  out({ result: { type: 'ok' } });
} else if (pair === 'worktree open') {
  out({ result: { workspace: { workspace_id: 'wT1' }, root_pane: { pane_id: 'wT1:p1' } } });
} else if (pair === 'workspace create') {
  out({ result: { workspace: { workspace_id: 'wP1' }, root_pane: { pane_id: 'wP1:p1' } } });
} else if (pair === 'agent start') {
  if (!fs.existsSync(reaped)) {
    process.stderr.write(JSON.stringify({ error: { code: 'agent_name_taken', message: 'agent name ' + argv[2] + ' is already used; candidates: pane_id=wSTALE:p1 workspace_id=wSTALE status=done' } }));
    process.exit(1);
  }
  fs.writeFileSync(started, '1');
  fs.writeFileSync(startedPane, argv[argv.indexOf('--pane') + 1]);
  out({ result: { agent: { pid: 4242 } } });
} else if (pair === 'agent send-keys') {
  if (fs.existsSync(started) && argv[2] === fs.readFileSync(startedPane, 'utf8') && argv[3] === 'ctrl+c') {
    const count = (Number(fs.existsSync(ctrlCs) ? fs.readFileSync(ctrlCs, 'utf8') : 0) || 0) + 1;
    fs.writeFileSync(ctrlCs, String(count));
    if (count >= 2) fs.writeFileSync(stopped, '1');
  }
  out({ result: { type: 'ok' } });
} else if (pair === 'agent get') {
  if (fs.existsSync(stopped)) {
    process.stderr.write('{"error":{"code":"agent_not_found"}}');
    process.exit(1);
  }
  out({ result: { agent: { status: 'working' } } });
} else {
  out({ result: { type: 'ok' } });
}
process.exit(0);
`,
    { mode: 0o755 },
  );
  return { dir, worktree, bin, log };
};

const calls = (fx) => readFileSync(fx.log, "utf8").trim().split("\n").filter(Boolean);

const runLane = async (fx) => {
  const previous = process.env.PATH;
  process.env.PATH = `${fx.bin}:${previous}`;
  try {
    return await runHerdrRole({
      role: roleFor("implementer"),
      root: fx.dir,
      task: { id: "82", title: "Sidebar list and rows" },
      worktree: fx.worktree,
      agent: { model: "claude-opus-5", settings: null, timeoutMs: 30_000 },
      promptPath: join(fx.dir, ".afk", "runs", "82", "builder-2", "prompt.md"),
      attempt: 2,
      say: () => {},
    });
  } finally {
    process.env.PATH = previous;
  }
};

test("a retry reaps its own orphaned agent name before re-claiming it", { timeout: 90_000 }, async () => {
  const fx = fixture();
  try {
    const result = await runLane(fx);
    const list = calls(fx);

    assert.equal(result.status, 0, `the retry should recover, not die agent_name_taken:\n${list.join("\n")}`);
    assert.ok(
      list.some((call) => call === "workspace close wSTALE"),
      `the stale orphan workspace was never reaped:\n${list.join("\n")}`,
    );
    const starts = list.filter((call) => call.startsWith("agent start"));
    assert.equal(starts.length, 2, `expected one blocked start and one recovery:\n${list.join("\n")}`);
    const close = list.findIndex((c) => c === "workspace close wSTALE");
    const lastStart = list.lastIndexOf(starts[starts.length - 1]);
    assert.ok(close < lastStart, `the name was re-claimed before the orphan was reaped:\n${list.join("\n")}`);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});
