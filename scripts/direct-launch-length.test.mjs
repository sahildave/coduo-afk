import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildAgentCommand, runAsync } from "./lib.mjs";
import { roleAgent, roleFor } from "./roles.mjs";

const LINUX_MAX_ARG_BYTES = 131_072;
const LONG = `Don't stop. "Quoted", a $HOME, a \`tick\`, a \\ backslash,\n`.repeat(4_000).slice(0, 200_000);
const bytes = (text) => Buffer.byteLength(text, "utf8");

const withLane = async (body) => {
  const dir = mkdtempSync(join(tmpdir(), "afk-direct-launch-"));
  try {
    const claude = join(dir, "claude");
    writeFileSync(claude, "#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));\n", { mode: 0o755 });
    const promptPath = join(dir, "prompt.md");
    writeFileSync(promptPath, "task\n");
    const agent = { ...roleAgent(roleFor("implementer"), {}, "claude"), command: claude, appendSystemPrompt: LONG };
    const launch = (stream, extra = {}) => ({
      streamPath: join(dir, stream),
      command: buildAgentCommand({ ...agent, ...extra }, {
        nodeBin: "", promptPath, streamPath: join(dir, stream), taskId: "212", processName: "agent-212",
      }),
    });
    await body({ dir, launch });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const systemPromptFile = (command) => /--append-system-prompt-file '([^']+)'/.exec(command)?.[1];

test("a 200,000-byte system prompt leaves the direct command under Linux's per-argument limit", () => withLane(({ launch }) => {
  assert.equal(bytes(LONG), 200_000);
  const { command } = launch("stream.jsonl");
  for (const arg of ["sh", "-c", command]) {
    assert.ok(bytes(arg) < LINUX_MAX_ARG_BYTES, `one argument is ${bytes(arg)} bytes; Linux refuses ${LINUX_MAX_ARG_BYTES}`);
  }
  assert.equal(readFileSync(systemPromptFile(command), "utf8"), LONG);
}));

test("a stub agent starts through the direct runtime with a 200,000-byte system prompt", () => withLane(async ({ dir, launch }) => {
  const { command, streamPath } = launch("stream.jsonl");
  const ran = await runAsync(command, { cwd: dir, timeout: 30_000 });
  assert.equal(ran.status, 0, ran.stderr);
  const argv = JSON.parse(readFileSync(streamPath, "utf8"));
  const longest = Math.max(...argv.map(bytes));
  assert.ok(longest < LINUX_MAX_ARG_BYTES, `the agent got an argument of ${longest} bytes`);
  assert.equal(readFileSync(argv[argv.indexOf("--append-system-prompt-file") + 1], "utf8"), LONG);
}));

test("a resume and a second attempt each get their own system prompt file", () => withLane(({ launch }) => {
  const files = [launch("stream.jsonl"), launch("stream-continue-1.jsonl", { resume: "s-1" }), launch("stream-2.jsonl")]
    .map(({ command }) => systemPromptFile(command));
  assert.equal(new Set(files).size, 3, files.join(", "));
  for (const file of files) assert.equal(readFileSync(file, "utf8"), LONG);
}));
