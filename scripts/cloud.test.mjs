import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMMAND_FLAGS } from "../afk.mjs";
import { CLOUD_FLAGS, MARKETPLACE_REPO, cloudTaskFromArgv, slugFromRemote } from "./cloud.mjs";

const afk = fileURLToPath(new URL("../afk.mjs", import.meta.url));
const now = new Date("2026-12-24T00:00:00Z");
const ENV = "--environment=env_test";
const task = (...argv) => cloudTaskFromArgv(["167", ...argv], { now });
const sources = (body) => body.job_config.ccr.session_context.sources.map((source) => source.git_repository.url);
const brief = (body) => body.job_config.ccr.events[0].data.message.content;
const url = (slug) => `https://github.com/${slug}`;

const inCheckout = (remote, argv, config) => {
  const cwd = mkdtempSync(join(tmpdir(), "afk-cloud-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd });
    if (remote) spawnSync("git", ["remote", "add", "origin", remote], { cwd });
    if (config !== undefined) {
      mkdirSync(join(cwd, ".afk-setup"));
      writeFileSync(join(cwd, ".afk-setup/config.yaml"), config);
    }
    return spawnSync(process.execPath, [afk, "cloud", ...argv], { cwd, encoding: "utf8" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
};

test("`afk cloud` prints one JSON body and nothing else, with the project from the git remote and then the marketplace", () => {
  const result = inCheckout("git@github.com:acme/shop.git", ["167", ENV]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const body = JSON.parse(result.stdout);
  assert.deepEqual(sources(body), [url("acme/shop"), url(MARKETPLACE_REPO)]);
  assert.equal(body.job_config.ccr.environment_id, "env_test");
  assert.match(body.job_config.ccr.events[0].data.uuid, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
});

test("the marketplace is attached once when the project is the marketplace or --also names it", () => {
  assert.deepEqual(sources(task(ENV, `--repo=${MARKETPLACE_REPO}`)), [url(MARKETPLACE_REPO)]);
  assert.deepEqual(
    sources(task(ENV, "--repo=acme/shop", `--also=${MARKETPLACE_REPO.toUpperCase()},${MARKETPLACE_REPO}.git,acme/api,acme/shop`)),
    [url("acme/shop"), url(MARKETPLACE_REPO), url("acme/api")],
  );
});

test("only a project other than the marketplace is told to push nothing to it", () => {
  assert.match(brief(task(ENV, "--repo=acme/shop")), /push nothing to it/);
  assert.doesNotMatch(brief(task(ENV, `--repo=${MARKETPLACE_REPO}`)), /push nothing to it/);
});

test("a refusal says what is missing on stderr and leaves stdout empty", () => {
  const cases = [
    [["167"], /--environment=env_\.\.\. is required/],
    [["167", "--environment"], /--environment needs a value/],
    [[ENV], /name one epic/],
    [["167", ENV, "--repo=acme/shop", "--also=shop"], /--also needs owner\/name/],
    [["167", ENV], /no GitHub `origin` remote/],
  ];
  for (const [argv, reason] of cases) {
    const result = inCheckout(null, argv);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, reason);
  }
});

test("--at makes an enabled task that starts then; without it the task is off and weeks away", () => {
  const later = task(ENV, "--repo=acme/shop", "--at=2026-12-25T02:00Z");
  assert.equal(later.enabled, true);
  assert.equal(later.run_once_at, "2026-12-25T02:00:00Z");
  const byHand = task(ENV, "--repo=acme/shop");
  assert.equal(byHand.enabled, false);
  assert.equal(byHand.run_once_at, "2027-01-21T00:00:00Z");
  assert.throws(() => task(ENV, "--repo=acme/shop", "--at=2026-12-25T02:00"), /UTC time/);
  assert.throws(() => task(ENV, "--repo=acme/shop", "--at=2026-12-23T02:00Z"), /in the past/);
});

test("--instructions reaches the runner exactly as given when the brief's launch command runs in bash", () => {
  const instructions = `Don't touch "api"; keep $HOME and \`x\` as they are.\nSecond line.`;
  const text = brief(task(ENV, "--repo=acme/shop", "--base=staging", `--instructions=${instructions}`));
  assert.ok(text.includes(instructions));
  const command = /```bash\n([\s\S]*?)\n```/.exec(text)[1];
  const result = spawnSync("bash", ["-c", `node() { printf '%s\\0' "$@"; }\n${command}`], { encoding: "utf8" });
  assert.deepEqual(result.stdout.split("\0").slice(1, -1), ["epic", "167", "--base=staging", "--runtime=direct", `--instructions=${instructions}`]);
});

test("the brief adds the marketplace by its checkout's path and never by its GitHub name", () => {
  const text = brief(task(ENV, "--repo=acme/shop"));
  assert.match(text, /claude plugin marketplace add \/home\/user\/coduo-agents-marketplace/);
  assert.doesNotMatch(text, /marketplace add sahildave/);
  assert.match(text, /cd \/home\/user\/shop /);
  assert.match(text, /every path under `link` and `copy` must exist/);
  assert.doesNotMatch(text, /undefined/);
});

test("the brief loads the coduo-afk skill after the plugins and before the launch, and wins where they disagree", () => {
  const text = brief(task(ENV, "--repo=acme/shop"));
  const plugins = text.indexOf("claude plugin install");
  const skill = text.indexOf("Load the `coduo-afk` skill with the Skill tool");
  assert.ok(plugins > 0 && skill > plugins, "the skill is not loaded after the plugins are installed");
  assert.ok(skill < text.indexOf("## Launch"), "the skill is not loaded before the launch");
  assert.match(text, /If it is not available, say so in your first message and go on/);
  assert.match(text, /Where the skill and this message disagree, this message wins/);
});

test("the brief arms a check-in after the launch that fires inside the one-hour cache and outlives its own sleep", () => {
  const text = brief(task(ENV, "--repo=acme/shop"));
  const checkIn = text.slice(text.indexOf("epic 167 --base=main"));
  const [, seconds, timeout] = /`sleep (\d+)` with the Bash tool, with `run_in_background: true` and `timeout: (\d+)`/.exec(checkIn) ?? [];
  assert.equal(seconds, "3000");
  assert.ok(Number(timeout) > Number(seconds) * 1000, "the Bash timeout would stop the sleep before it fires");
  assert.match(checkIn, /afk\.mjs status` and `tail -n 40 \.afk\/agent-auto\.log`/);
  assert.match(checkIn, /at most five lines/);
  assert.match(checkIn, /Arm it again/);
  assert.match(checkIn, /Stop when the epic closes, when the run parks on a gate you have reported, when it stops on a refusal, or the run has ended and you are not relaunching it\./);
  assert.match(checkIn, /wakes at once when the command ends/);
});

test("the check-in in docs/cloud.md ends with a halted run and keeps one sleep, as the brief does", () => {
  const page = readFileSync(new URL("../docs/cloud.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  for (const text of [page, brief(task(ENV, "--repo=acme/shop"))]) {
    assert.match(text, /or the run has ended and you are not relaunching it/);
    assert.match(text, /only one sleep at a time/);
  }
});

test("--note reaches the run's brief and stays out of the builders' launch command", () => {
  const text = brief(task(ENV, "--repo=acme/shop", "--note=The owner released #12."));
  assert.ok(text.endsWith("## For this run\n\nThe owner released #12."));
  assert.doesNotMatch(/```bash\n([\s\S]*?)\n```/.exec(text)[1], /released/);
});

test("the project's `cloud.repositories` are attached after the marketplace, and --also adds to them", () => {
  const config = "cloud:\n  repositories:\n    - acme/api\n    - acme/kits\n";
  const result = inCheckout("git@github.com:acme/shop.git", ["167", ENV, "--also=acme/kits,acme/ci"], config);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(sources(body), [url("acme/shop"), url(MARKETPLACE_REPO), url("acme/api"), url("acme/kits"), url("acme/ci")]);
  assert.match(brief(body), /- acme\/api: \/home\/user\/api/);
});

test("a `.git` suffix in `cloud.repositories` attaches the repository once, under its plain name", () => {
  const result = inCheckout("git@github.com:acme/shop.git", ["167", ENV, "--also=acme/api"], "cloud:\n  repositories: [acme/api.git]\n");
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(sources(body), [url("acme/shop"), url(MARKETPLACE_REPO), url("acme/api")]);
  assert.doesNotMatch(brief(body), /api\.git/);
});

test("--repo naming another project does not take this checkout's `cloud.repositories`", () => {
  const config = "cloud:\n  repositories: [acme/api]\n";
  const result = inCheckout("git@github.com:acme/shop.git", ["167", ENV, "--repo=acme/other"], config);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sources(JSON.parse(result.stdout)), [url("acme/other"), url(MARKETPLACE_REPO)]);
  const same = inCheckout("git@github.com:acme/shop.git", ["167", ENV, "--repo=Acme/Shop"], config);
  assert.deepEqual(sources(JSON.parse(same.stdout)), [url("Acme/Shop"), url(MARKETPLACE_REPO), url("acme/api")]);
});

test("a `cloud:` block that is not a list of owner/name refuses and prints no task", () => {
  const cases = [
    ["cloud:\n  repositories: [api]\n", /`cloud.repositories` must be a list of owner\/name/],
    ["cloud:\n  repositories: acme/api\n", /`cloud.repositories` must be a list of owner\/name/],
    ["cloud:\n  repos: [acme/api]\n", /`cloud:` must be a mapping with one key, repositories/],
  ];
  for (const [config, reason] of cases) {
    const result = inCheckout("git@github.com:acme/shop.git", ["167", ENV], config);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, reason);
  }
});

test("a remote url yields owner/name without any credential in it", () => {
  assert.equal(slugFromRemote("https://user:token@github.com/acme/shop.git"), "acme/shop");
  assert.equal(slugFromRemote("https://github.com/acme/shop"), "acme/shop");
  assert.equal(slugFromRemote("https://gitlab.com/acme/shop.git"), null);
});

test("the dispatcher and the script accept the same flags", () => {
  assert.deepEqual([...COMMAND_FLAGS.cloud].sort(), [...CLOUD_FLAGS].sort());
});
