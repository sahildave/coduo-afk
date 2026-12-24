import { randomUUID } from "node:crypto";
import { REPO_SLUG, configPath, existsSync, isMainModule, loadConfig, parseArgv, run } from "./lib.mjs";

export const MARKETPLACE_REPO = "sahildave/coduo-agents-marketplace";
export const CLOUD_FLAGS = ["repo", "also", "environment", "base", "instructions", "note", "at"];

const MARKETPLACE = "coduo-agents";
const CLOUD_HOME = "/home/user";
const RUNNER_DIR = `${CLOUD_HOME}/afk-runner`;
const MODEL = "claude-opus-5-6";
const ALLOWED_TOOLS = ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "Skill", "Task", "Monitor"];
const NOT_SCHEDULED_WEEKS = 4;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const BACKGROUND_TIMEOUT_MS = 43_200_000;
const CHECK_IN_SECONDS = 3000;
const CHECK_IN_TIMEOUT_MS = 3_600_000;
const INSTRUCTIONS_END = "AFK_INSTRUCTIONS_END";

const sameRepo = (a, b) => a.toLowerCase() === b.toLowerCase();
const checkoutOf = (slug) => `${CLOUD_HOME}/${slug.split("/")[1]}`;
const utcSeconds = (date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");

export const slugFromRemote = (url) =>
  /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(String(url).trim())?.[1] ?? null;

export const cloudRepos = (project, also = []) =>
  [project, MARKETPLACE_REPO, ...also].filter((slug, index, all) => all.findIndex((other) => sameRepo(other, slug)) === index);

const requireSlug = (flag, value) => {
  const slug = value.replace(/\.git$/, "");
  if (!REPO_SLUG.test(slug)) throw new Error(`--${flag} needs owner/name, and got "${value}".`);
  return slug;
};

const requireValue = (flags, name) => {
  if (flags[name] === true || flags[name] === "") throw new Error(`--${name} needs a value: --${name}=...`);
  return flags[name];
};

const startTime = (value, now) => {
  const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(value) ? new Date(value) : new Date(NaN);
  if (Number.isNaN(at.getTime())) throw new Error(`--at needs a UTC time such as 2026-12-25T02:00:00Z, and got "${value}".`);
  if (at <= now) throw new Error(`--at=${value} is in the past.`);
  return at;
};

const launchCommand = ({ epic, base, instructions }) => {
  const command = `node ${RUNNER_DIR}/afk.mjs epic ${epic} --base=${base} --runtime=direct`;
  if (instructions === undefined) return command;
  return [
    `IFS= read -r -d '' INSTRUCTIONS <<'${INSTRUCTIONS_END}'`,
    instructions,
    INSTRUCTIONS_END,
    `${command} --instructions="\${INSTRUCTIONS%$'\\n'}"`,
  ].join("\n");
};

export const cloudBrief = ({ epic, project, repos, base, instructions, note }) => {
  const checkout = checkoutOf(project);
  const marketplaceCheckout = checkoutOf(MARKETPLACE_REPO);
  const projectIsMarketplace = sameRepo(project, MARKETPLACE_REPO);
  return `Run AFK epic #${epic} of ${project} to its end in this cloud session. Nobody is watching, and this message is all you get.

## Where you are

You start in the home folder, not in the project. These repositories are attached, side by side:
${repos.map((slug) => `- ${slug}: ${checkoutOf(slug)}`).join("\n")}

No repository's own hooks have run, so the project is not set up yet.
${projectIsMarketplace ? "" : `${MARKETPLACE_REPO} is there to be read: push nothing to it.\n`}GitHub answers only REST here. Use \`gh api\` with REST paths, and turn any \`gh pr\` or \`gh issue\` command in a skill into its REST form.

## Before the launch

1. Check that ${marketplaceCheckout} exists. If it is missing, say so first and stop.
2. Go into the project and check out the base: \`cd ${checkout} && git fetch origin ${base} && git checkout ${base} && git merge --ff-only origin/${base}\`. Run every later command from there.
3. Read the epic and its tickets: \`gh api repos/${project}/issues/${epic}\` and \`gh api --paginate repos/${project}/issues/${epic}/sub_issues\`. If they name work that must already be on ${base}, check that it is there. If it is not, report what is missing and stop.
4. Set the project up. First run its own cloud setup, if it has one: \`scripts/cloud-setup.sh\`, or what the \`SessionStart\` hook in \`.claude/settings.json\` runs. Then look at \`worktreeSetup\` in \`.afk-setup/config.yaml\`: every path under \`link\` and \`copy\` must exist in this checkout, or every builder fails. Create what is missing, for example \`node_modules\` with \`npm ci\` or the lockfile's own package manager. Then run each command under \`run\`, in order. Never invent a secrets file such as \`.env.local\`. Name in your first message anything you could not create.
5. Run \`claude plugin marketplace list\`. If \`${MARKETPLACE}\` is not in it, run \`claude plugin marketplace add ${marketplaceCheckout}\`. Add it by that path only: adding it by its GitHub name fails here with a settings conflict.
6. In the project's committed \`.claude/settings.json\`, find each plugin under \`enabledPlugins\` that is \`true\` and ends in \`@${MARKETPLACE}\`. Install each at user scope with \`claude plugin install <name>@${MARKETPLACE}\`.
7. If a plugin does not install, name it in your first message and go on. A missing skill is not a reason to stop.
8. Load the \`coduo-afk\` skill with the Skill tool. If it is not available, say so in your first message and go on with the steps here. Where the skill and this message disagree, this message wins: the skill's check-in, its \`afk start\` and its Mac steps are for a run on the Mac.
9. Clone the runner outside the project: \`git clone https://github.com/sahildave/coduo-afk.git ${RUNNER_DIR}\`. Read \`${RUNNER_DIR}/docs/cloud.md\`.

## Launch

Run this from ${checkout} with the Bash tool, with \`run_in_background: true\` and \`timeout: ${BACKGROUND_TIMEOUT_MS}\`:

\`\`\`bash
${launchCommand({ epic, base, instructions })}
\`\`\`

Never use \`afk start\` or \`nohup\`: a detached run dies when this machine pauses.
${instructions === undefined ? "" : "Once `.afk/state.json` exists, read the instructions back from it and check that they match.\n"}The run reviews the plan first. If it refuses, report the refusal word for word and stop.
The session wakes at once when the command ends. If the run stops early or the machine was reclaimed, follow "If something stops" in \`docs/cloud.md\`. To take a run over, add \`--take-over\` to the launch command above and keep its other flags.

## Check in every ${CHECK_IN_SECONDS / 60} minutes

Right after the launch, arm a check-in: run \`sleep ${CHECK_IN_SECONDS}\` with the Bash tool, with \`run_in_background: true\` and \`timeout: ${CHECK_IN_TIMEOUT_MS}\`. It wakes you before the one-hour prompt cache expires. Between check-ins, wait and do not poll.

When it fires:

1. From ${checkout}, run \`node ${RUNNER_DIR}/afk.mjs status\` and \`tail -n 40 .afk/agent-auto.log\`, and read nothing else.
2. Post at most five lines: the time and the tally, the builders in flight, and what changed since the last check-in.
3. Arm it again.

Stop when the epic closes, when the run parks on a gate you have reported, when it stops on a refusal, or the run has ended and you are not relaunching it. A sleep that fires after that needs no check-in. If you launch again, arm it again, with only one sleep at a time.

## Tickets that belong to the Mac

- A \`gate: before\` ticket that needs a Mac: the run parks there. Report and stop. The Mac builds it and closes out. At any other \`gate: before\` ticket, use the owner's answer if this message holds it under "For this run": add \`--task=<id>\` to the launch command, and when that ends, run the launch command again without it. If it does not, report and wait for the owner's word.
- The Mac check, a \`gate: after\` ticket: when only it is left, close out with Phase 5, steps 1 to 7, of the \`coduo-afk\` skill. The epic is not closed yet and \`afk close --redo\` refuses that, so step 6 is a rerun of the launch command without \`--accept\`.

If you do not have that skill, close out like this, where \`afk\` is \`node ${RUNNER_DIR}/afk.mjs\`:

1. Read \`.afk/verifier/${epic}/report.json\`, \`.afk/fixer/${epic}/report.json\` and \`.afk/fixer/${epic}/gate.json\`. Rerun any gate the review reports as skipped.
2. Review the pull request's whole diff for bugs. Fix the confirmed ones and the open findings worth fixing in one pass on the epic branch, test what changed, commit, and review that commit once.
3. Give every finding a fate. \`afk fate ${epic}\` lists them. Record each with \`afk fate ${epic} <finding-id> --fixed|--dropped|--accepted --reason="<sha, why, or ticket>"\`.
4. If you committed anything, rerun the launch command without \`--accept\`, so that the review reads the new head. Give a fate to anything new, and make no second fix pass.
5. Post one comment on the pull request with each finding, its fate, and its sha, reason or ticket. End it with \`<!-- coduo-land-pr:reviewed <head sha> -->\`, using the full sha that the last review read.

## Never

- Never merge or deploy.
- Never edit a ticket to get past a refusal.
- Never release or accept a gate without the owner's word.

## Report at the end

Give the pull request, each ticket's state, each finding's fate, the plugins that did not install, and every step you could not do here, so that it can be done from the Mac.${note === undefined ? "" : `\n\n## For this run\n\n${note}`}`;
};

export const cloudTask = ({ epic, project, also = [], environment, base = "main", instructions, note, at, now = new Date() }) => {
  const repos = cloudRepos(project, also);
  const name = `${project.split("/")[1]} AFK epic ${epic}`;
  return {
    name: at ? name : `${name} (fired by hand)`,
    enabled: Boolean(at),
    run_once_at: utcSeconds(at ?? new Date(now.getTime() + NOT_SCHEDULED_WEEKS * WEEK_MS)),
    job_config: {
      ccr: {
        environment_id: environment,
        session_context: {
          model: MODEL,
          sources: repos.map((slug) => ({ git_repository: { url: `https://github.com/${slug}` } })),
          allowed_tools: ALLOWED_TOOLS,
        },
        events: [{
          data: {
            uuid: randomUUID(),
            session_id: "",
            type: "user",
            parent_tool_use_id: null,
            message: { role: "user", content: cloudBrief({ epic, project, repos, base, instructions, note }) },
          },
        }],
      },
    },
  };
};

const originOf = (cwd) => slugFromRemote(run("git remote get-url origin", { cwd }).stdout);

const projectFromCheckout = (cwd) => {
  const slug = originOf(cwd);
  if (!slug) throw new Error("this folder has no GitHub `origin` remote. Run it from the project's checkout, or pass --repo=owner/name.");
  return slug;
};

export const configuredRepos = (cwd, project) => {
  const top = run("git rev-parse --show-toplevel", { cwd });
  if (top.status !== 0) return [];
  const checkout = top.stdout.trim();
  const origin = originOf(checkout);
  if (!origin || !sameRepo(origin, project) || !existsSync(configPath(checkout))) return [];
  return (loadConfig(checkout).cloud?.repositories ?? []).map((slug) => slug.replace(/\.git$/, ""));
};

export const cloudTaskFromArgv = (argv, { cwd = process.cwd(), now = new Date() } = {}) => {
  const { flags, positional } = parseArgv(argv, CLOUD_FLAGS, { command: "cloud" });
  const epic = String(positional[0] ?? "").replace(/^#/, "");
  if (positional.length !== 1 || !/^\d+$/.test(epic)) throw new Error("name one epic by its issue number: afk cloud <epic> --environment=env_...");
  for (const name of Object.keys(flags)) requireValue(flags, name);
  if (!flags.environment) throw new Error("--environment=env_... is required: it names the cloud environment the run starts in.");
  if (!/^env_\w+$/.test(flags.environment)) throw new Error(`--environment needs an id that starts with env_, and got "${flags.environment}".`);
  if (flags.base && !/^[\w./-]+$/.test(flags.base)) throw new Error(`--base needs a branch name, and got "${flags.base}".`);
  const project = flags.repo ? requireSlug("repo", flags.repo) : projectFromCheckout(cwd);
  const also = (flags.also ?? "").split(",").map((slug) => slug.trim()).filter(Boolean).map((slug) => requireSlug("also", slug));
  return cloudTask({
    epic,
    project,
    also: [...configuredRepos(cwd, project), ...also],
    environment: flags.environment,
    base: flags.base,
    instructions: flags.instructions,
    note: flags.note,
    at: flags.at && startTime(flags.at, now),
    now,
  });
};

if (isMainModule(import.meta.url)) {
  try {
    console.log(JSON.stringify(cloudTaskFromArgv(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(`CLOUD: ${error.message}`);
    process.exitCode = 1;
  }
}
