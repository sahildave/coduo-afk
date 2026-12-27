import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const scratchDir = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};

export const fakeClaudeOnPath = () => {
  const bin = scratchDir("afk-test-claude-bin-");
  const callsPath = join(bin, "calls.log");
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh\necho "$PWD" >> ${JSON.stringify(callsPath)}\nexit 0\n`,
    { mode: 0o755 },
  );
  return {
    PATH: `${bin}:${process.env.PATH}`,
    callsFrom: (dirName) =>
      existsSync(callsPath)
        ? readFileSync(callsPath, "utf8").split("\n").filter((cwd) => cwd.endsWith(`/${dirName}`)).length
        : 0,
  };
};
