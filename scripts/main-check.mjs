import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isFresh, readRepo, recordBaseline } from "./baseline-record.mjs";
import { baselineCommands, ensureDir, loadConfigAt, run, runnerRoot, sameToolchain, shellQuote } from "./lib.mjs";
import { readGateEvents } from "./measure.mjs";
import { mainCheckout } from "./runtime-herdr.mjs";
import { isBaselineInertPath } from "./sweep.mjs";
import { toolchainVersions } from "./toolchain.mjs";

const FULL_GATE_KINDS = new Set(["baseline", "fix"]);

const sameFiles = (root, tree, sha) => {
  const diff = run(`git diff --no-renames --name-only ${shellQuote(tree)} ${shellQuote(sha)}`, { cwd: root });
  return diff.status === 0 && diff.stdout.split("\n").filter(Boolean).every(isBaselineInertPath);
};

export const greenGateFor = ({ root, sha, commands, toolchain, now = Date.now() }) => {
  const latest = readGateEvents(resolve(root, ".afk"))
    .filter((event) => FULL_GATE_KINDS.has(event.kind) && event.treeSha && JSON.stringify(event.declared) === JSON.stringify(commands))
    .findLast((event) => sameFiles(root, event.treeSha, sha));
  const green = latest?.clean === true && sameToolchain(latest.toolchain, toolchain) && !latest.skipped?.length && isFresh(latest.at, now)
    && latest.commands?.length === commands.length && latest.commands.every((command) => command.code === 0);
  return green ? latest : null;
};

export const startMainCheck = ({ root, branch }) => {
  const cwd = mainCheckout(root);
  const logPath = resolve(cwd, ".afk", "main-check", `${new Date().toISOString().replaceAll(":", "-")}.log`);
  ensureDir(dirname(logPath));
  const log = openSync(logPath, "a");
  const child = spawn(process.execPath, [resolve(runnerRoot, "afk.mjs"), "preflight", "--baseline", `--base=origin/${branch}`], {
    cwd, detached: true, stdio: ["ignore", log, log],
  });
  closeSync(log);
  child.on("error", () => {});
  child.unref();
  return { pid: child.pid, logPath };
};

export const checkMainAfterMerge = ({ root, repo, branch, mergeSha = null, config, exec = run, start = startMainCheck, say }) => {
  if (!baselineCommands(config).length) return;
  try {
    const { fullName, defaultBranch } = readRepo({ root, exec });
    if (fullName.toLowerCase() !== repo.toLowerCase() || branch !== defaultBranch) return;
    if (mergeSha) {
      run(`git fetch -q origin ${shellQuote(branch)}`, { cwd: root });
      const commands = baselineCommands(loadConfigAt(root, mergeSha));
      const toolchain = toolchainVersions({ cwd: root });
      const gate = commands.length ? greenGateFor({ root, sha: mergeSha, commands, toolchain }) : null;
      if (gate) {
        say(`${branch} at ${mergeSha.slice(0, 12)} has the files this epic's ${gate.kind} gate passed on ${gate.at}; not checking it again.`);
        recordBaseline({ root, sha: mergeSha, commands, toolchain, results: gate.commands.map(() => ({ ok: true })), exec, say });
        return;
      }
    }
    const { pid, logPath } = start({ root, branch });
    say(`checking ${branch} in the background (pid ${pid}); log: ${logPath}`);
  } catch (error) {
    say(`${branch} was not checked after the merge: ${error.message}`);
  }
};
