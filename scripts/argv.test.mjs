import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgv } from "./lib.mjs";
import { COMMAND_FLAGS, HELP_SECTIONS, commands, suiteConcurrency } from "../afk.mjs";
import { REPORT_LINE_BUDGET, truncateReport } from "./verifier.mjs";

const afk = fileURLToPath(new URL("../afk.mjs", import.meta.url));
const afkCodex = fileURLToPath(new URL("../afk-codex.mjs", import.meta.url));

test("selftest runs three files at once on four cores, and half the cores on a larger host (#154 F4)", () => {
  assert.deepEqual([1, 2, 3, 4, 6, 8, 16].map(suiteConcurrency), [2, 2, 2, 3, 3, 4, 8]);
});

const HELP_TEXT_FLAGS = {
  validate: ["repo", "base", "json", "epic-body", "plan-review", "unattended"],
  epic: ["repo", "base", "runtime", "worktree", "instructions", "task", "accept", "force", "delegate", "delegate-condition", "delegate-evidence", "delegated", "waive-user-facing", "epic-body", "unattended", "take-over"],
  verify: ["repo", "base", "reuse", "json", "markdown", "full"],
  merge: ["repo", "root", "dry-run", "wait"],
  review: ["repo", "base"],
};

const documentedFlags = (command) =>
  new Set(
    [...(HELP_SECTIONS[command] ?? "").matchAll(/--([a-z][a-z-]*)/g)].map((match) => match[1]),
  );

const synopsisFlags = (command) =>
  new Set(
    (HELP_SECTIONS[command] ?? "")
      .split("\n")
      .filter((line) => line.startsWith(`  ${command}`))
      .flatMap((line) => [...line.matchAll(/--([a-z][a-z-]*)/g)].map((match) => match[1])),
  );

const refusal = (argv, command) => {
  try {
    parseArgv(argv, COMMAND_FLAGS[command], { command });
  } catch (error) {
    return error.message;
  }
  return assert.fail(`afk ${command} ${argv.join(" ")} was accepted`);
};

test("an unknown flag is refused by name", () => {
  const message = refusal(["27", "--worktreee"], "epic");
  assert.match(message, /--worktreee/, "the offending flag must be named verbatim");
  assert.match(message, /--worktree\b/);
  assert.match(refusal(["--bas=main"], "epic"), /--bas\b/);
});

test("`afk epic --epic-body=` is accepted — cliEpic reads it, so the parser must not refuse it", () => {
  assert.doesNotThrow(
    () => parseArgv(["27", "--epic-body=/tmp/body.md"], COMMAND_FLAGS.epic, { command: "epic" }),
    "afk epic --epic-body= is wired into cliEpic and must parse",
  );
});

test("an accepted flag survives the parser", () => {
  for (const [command, flags] of Object.entries(HELP_TEXT_FLAGS)) {
    assert.deepEqual(
      [...COMMAND_FLAGS[command]].sort(),
      [...flags].sort(),
      `afk ${command}'s accepted flags and its help text have drifted`,
    );
    for (const flag of flags) {
      assert.doesNotThrow(
        () => parseArgv([`--${flag}=x`], COMMAND_FLAGS[command], { command }),
        `afk ${command} --${flag}= is documented and must parse`,
      );
      assert.doesNotThrow(
        () => parseArgv([`--${flag}`], COMMAND_FLAGS[command], { command }),
        `afk ${command} --${flag} is documented and must parse`,
      );
    }
  }
});

test("every accepted flag is discoverable in its subcommand's help text", () => {
  assert.deepEqual(
    [...COMMAND_FLAGS.start].sort(),
    [...COMMAND_FLAGS.epic].sort(),
    "`afk start` forwards its tail to `afk epic`; a flag epic accepts and start does not is refused after the detach",
  );
  for (const [command, flags] of Object.entries(COMMAND_FLAGS)) {
    if (flags === null || command === "start") continue;
    const documented = documentedFlags(command);
    for (const flag of flags) {
      assert.ok(
        documented.has(flag),
        `afk ${command} accepts --${flag} but its help text never names it`,
      );
      assert.doesNotThrow(
        () => parseArgv([`--${flag}=x`], flags, { command }),
        `afk ${command} --${flag}= is documented and must parse`,
      );
    }
  }
});

test("`--unattended` is accepted by validate, epic and start, and each help entry describes it", () => {
  for (const command of ["validate", "epic", "start"]) {
    assert.doesNotThrow(
      () => parseArgv(["203", "--unattended"], COMMAND_FLAGS[command], { command }),
      `afk ${command} --unattended must parse`,
    );
    assert.ok(documentedFlags(command).has("unattended"), `afk ${command}'s help never names --unattended`);
  }
});

test("positional arguments are not flags", () => {
  const epic = parseArgv(["27", "--base=main"], COMMAND_FLAGS.epic, { command: "epic" });
  assert.deepEqual(epic.positional, ["27"]);
  assert.equal(epic.flags.base, "main");
  const run = parseArgv(["--task=33", "33.1"], COMMAND_FLAGS.run, { command: "run" });
  assert.deepEqual(run.positional, ["33.1"]);
  assert.equal(run.flags.task, "33");
});

test("`afk` with a misspelled flag exits non-zero and names it", () => {
  const result = spawnSync(process.execPath, [afk, "validate", "27", "--jsonn"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(`${result.stdout}${result.stderr}`, /--jsonn/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /VALIDATE:/);
});

const runAfkAt = (cwd, ...argv) =>
  spawnSync(process.execPath, [afk, ...argv], {
    cwd,
    encoding: "utf8",
  });
const runnerRoot = fileURLToPath(new URL("..", import.meta.url));
const runAfk = (...argv) => runAfkAt(runnerRoot, ...argv);

test("bare afk prints status, not the manual", () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-argv-status-"));
  try {
    const noRun = runAfkAt(dir);
    assert.equal(noRun.status, 0, `${noRun.stdout}\n${noRun.stderr}`);
    assert.doesNotMatch(noRun.stdout, /^Usage:$/m);
    assert.match(noRun.stdout, /No run in this project yet/);

    mkdirSync(join(dir, ".afk"));
    writeFileSync(
      join(dir, ".afk", "state.json"),
      JSON.stringify({
        dag: {
          epic: { id: "45" },
          branch: "smoke/codex-45",
          tasks: [{ id: "47", title: "Smoke", dependsOn: [] }],
        },
        tasks: { 47: { lifecycle: "pending" } },
      }),
    );
    const active = runAfkAt(dir);
    assert.equal(active.status, 0, `${active.stdout}\n${active.stderr}`);
    assert.doesNotMatch(active.stdout, /^Usage:$/m);
    assert.match(active.stdout, /epic 45 · smoke\/codex-45/);
    assert.match(active.stdout, /pending: 1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("afk help still prints the manual", () => {
  for (const flag of ["help", "--help", "-h"]) {
    const result = runAfk(flag);
    assert.equal(result.status, 0, `afk ${flag}: ${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /^Usage:$/m, `afk ${flag} must print the manual`);
  }
});

test("a refused command explains itself on stdout", () => {
  const result = runAfk("nosuchcommand");
  assert.notEqual(result.status, 0, "an unknown command must still exit non-zero");
  assert.match(result.stdout, /Unknown command: nosuchcommand/);
  assert.equal(result.stderr, "", `the refusal must not go to stderr: ${result.stderr}`);
});

test("a subcommand help prints only that subcommand", () => {
  const result = runAfk("verify", "--help");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /closeout review/, "verify's own text must be there");
  assert.doesNotMatch(
    result.stdout,
    /epic-ledger\.yaml/,
    "a sibling subcommand's section must not be printed",
  );
  const manual = runAfk("help").stdout.split("\n").length;
  const section = result.stdout.split("\n").length;
  assert.ok(
    section < manual / 4,
    `verify --help is ${section} lines against the manual's ${manual}; the point is that it is much smaller`,
  );
});

test("every dispatched subcommand has a help section", () => {
  for (const command of Object.keys(commands)) {
    const result = runAfk(command, "--help");
    assert.equal(
      result.status,
      0,
      `afk ${command} --help must print usage: ${result.stdout}${result.stderr}`,
    );
    assert.ok(result.stdout.trim().length > 0, `afk ${command} --help printed nothing`);
    assert.ok(HELP_SECTIONS[command], `no HELP_SECTIONS entry for ${command}`);
  }
});

test("verify report output truncates by default", () => {
  const report = Array.from({ length: REPORT_LINE_BUDGET * 2 }, (_, i) => `line ${i}`).join("\n");
  const truncated = truncateReport(report);
  assert.notEqual(truncated, report, "the default must not print the whole report");
  assert.match(truncated, /--full/, "the truncation line must name the flag that undoes it");
  assert.match(truncated, /\b60 more lines withheld\b/);
  assert.equal(truncateReport(report, { full: true }), report, "--full prints every line");
  assert.equal(truncateReport("short\nreport"), "short\nreport");
});

const runCodex = (...argv) =>
  spawnSync(process.execPath, [afkCodex, ...argv], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
  });

test("afk-codex holds no dispatcher of its own — it imports afk.mjs's", () => {
  const source = readFileSync(afkCodex, "utf8");
  assert.match(source, /import \{ main \} from "\.\/afk\.mjs";/, "it must import the shared dispatcher");
  for (const copied of [/commands\s*=/, /COMMAND_FLAGS\s*=/, /HELP_SECTIONS\s*=/, /spawnSync/]) {
    assert.doesNotMatch(source, copied, `afk-codex re-implements ${copied}`);
  }
});

test("afk-codex dispatches the same commands, with the same help and the same refusals", () => {
  assert.equal(runCodex("help").stdout, runAfk("help").stdout);
  const selftest = runCodex("selftest", "--help");
  assert.equal(selftest.status, 0, `${selftest.stdout}${selftest.stderr}`);
  assert.equal(selftest.stdout, HELP_SECTIONS.selftest + "\n");
  for (const command of Object.keys(commands)) {
    assert.equal(runCodex(command, "--help").status, 0, `afk-codex ${command} --help`);
  }
  const refused = runCodex("validate", "27", "--jsonn");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stdout, /--jsonn/);
  assert.match(runCodex("nosuchcommand").stdout, /Unknown command: nosuchcommand/);
});

test("every flag a command's usage line offers is a flag it accepts", () => {
  for (const command of Object.keys(HELP_SECTIONS)) {
    const accepted = COMMAND_FLAGS[command];
    if (accepted === null || accepted === undefined) continue;
    for (const flag of synopsisFlags(command)) {
      assert.ok(accepted.includes(flag),
        `afk ${command} offers --${flag} in its usage line but the flag table refuses it`);
    }
  }
});
