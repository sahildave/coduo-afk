import { agentConfig, agentProcessName, codexOverrides, mergerProcessName, resolveBackend, root, shellQuote } from './lib.mjs';
import { gateRan } from './check-groups.mjs';
import { describeLaneInstructions, hostInventory, laneContextSettings, laneInstructionPlan, laneInstructions } from './lane-context.mjs';
import { criticalModel } from './builder-routing.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { worktreeRoot } from './worktree.mjs';
import { defaultPromptPath, promptFor } from './prompts.mjs';
import { planReviewPrompt } from './plan-review.mjs';
import { listed } from './reach.mjs';

export const CWD = '<cwd>';

const LANE_PHASES = ['Resolve', 'Context', 'Plan', 'Implement', 'Test', 'Self-check', 'Report'];

const phaseLine = (roleName) => roleFor(roleName).phases.join(' → ');

const SUBAGENT_DENY = ['Task'];

const CREDENTIAL_DENY = [
  'Read(~/.ssh/**)', 'Read(~/.aws/**)', 'Read(~/.gnupg/**)', 'Read(~/.config/gh/**)',
  'Read(~/.npmrc)',
];

const HOME_EDIT_DENY = [
  'Edit(~/.claude/**)', 'Edit(~/.ssh/**)', 'Edit(~/.aws/**)', 'Edit(~/.gnupg/**)', 'Edit(~/.config/gh/**)',
];

export const PROJECT_ROOT_GUARD = fileURLToPath(new URL('./project-root-guard.mjs', import.meta.url));
const projectRootGuard = (projectRoot, lane) => ({
  PreToolUse: [{
    matcher: 'Write|Edit|MultiEdit|NotebookEdit',
    hooks: [{
      type: 'command',
      command: ['node', PROJECT_ROOT_GUARD, resolve(projectRoot), worktreeRoot(projectRoot), ...(lane ? [resolve(lane)] : [])]
        .map(shellQuote).join(' '),
    }],
  }],
});

const DESTRUCTIVE_DENY = [
  'Bash(supabase db reset:*)', 'Bash(supabase db push:*)', 'Bash(supabase stop:*)',
  'Bash(prisma migrate reset:*)', 'Bash(npx prisma migrate reset:*)',
  'Bash(dropdb:*)', 'Bash(docker volume rm:*)', 'Bash(docker system prune:*)',
  'Bash(xcrun simctl erase:*)', 'Bash(xcrun simctl delete:*)',
  'Bash(rm -rf /:*)', 'Bash(git clean -xfd:*)',
];

const REQUIRES_LAST_JSON_BLOCK = [
  {
    pattern: /LAST thing in your final message/,
    why: 'the runner parses this role by taking the last fenced `json` block, so the agent must be told to put it last',
  },
];

const REQUIRES_PHASES = [
  {
    pattern: /\{\{phases\}\}/,
    why: 'the role\'s phase walk is rendered here, and under the direct runtime this file is the only place the agent is told it',
  },
];

const backendSections = (backend) => ({
  timeBudget: backend !== 'codex',
  codex: backend === 'codex',
});

export const implementerPrompt = ({
  task, taskText = '', customInstructions = null, ledgerNotes = null,
  priorAttempts = null, skills = null, projectRoot = null, backend = resolveBackend(),
}) => promptFor('implementer', projectRoot, {
  ...backendSections(backend),
  phases: phaseLine('implementer'),
  task: {
    id: task.id,
    title: task.title,
    allowedPaths: task.allowedPaths.join(', '),
    checks: task.checks.join(' ; '),
  },
  skills,
  customInstructions,
  ledgerNotes,
  priorAttempts,
  taskText,
}, REQUIRES_PHASES);

export const integratorPrompt = ({
  task, taskText = '', branch, baseSha, baseBranch, integrationBase, taskVerification, diff,
  skills = null, projectRoot = null,
}) => promptFor('integrator', projectRoot, {
  phases: phaseLine('integrator'),
  task: { id: task.id, title: task.title },
  branch, baseSha, baseBranch, integrationBase, diff, taskText, skills,
  taskVerification: JSON.stringify(taskVerification, null, 2),
}, REQUIRES_PHASES);

const renderReachBlock = (reach) => {
  if (!reach) {
    return 'Reach evidence: the runner computed none for this epic '
      + '(no branch, or the log could not be read). Derive Step 1c\'s lists yourself by grep, '
      + 'and say in `summary` that the lane-vs-lane list was unavailable.';
  }
  const seams = reach.seams ?? [];
  const undeclared = reach.undeclaredWrites ?? [];
  const unchecked = reach.scopeUnchecked ?? [];
  const unreadable = reach.unreadableNotes ?? [];
  const untouched = reach.untouchedAllowed ?? [];
  const unwired = reach.unwired;
  return [
    'Reach evidence, computed by the runner from this branch. These are facts, not opinions —'
    + ' do not re-derive them, read them.',
    '',
    seams.length
      ? `Shared files — written by two or more tasks (${seams.length}):\n${seams
        .map((entry) => `- \`${entry.file}\` — #${entry.tasks.join(', #')}`).join('\n')}`
      : 'Shared files: none. No file on this branch was written by two different tasks.',
    '',
    undeclared.length
      ? `Lanes that kept an edit outside their declared paths (${undeclared.length}):\n${undeclared
        .map((entry) => `- #${entry.taskId}: ${listed(entry.paths.map((p) => `\`${p}\``))}`).join('\n')}`
      : 'Out-of-scope writes: none recorded.',
    ...(unchecked.length
      ? [`Out-of-scope writes were not checked for #${unchecked.join(', #')}: no Allowed paths on the ticket, or a salvaged lane.`]
      : []),
    '',
    ...(unreadable.length
      ? [`Lanes whose verification note could not be read, so their out-of-scope writes are unknown (${unreadable.length}):\n${unreadable
        .map((entry) => `- #${entry.taskId}: ${entry.reason}`).join('\n')}`, '']
      : []),
    untouched.length
      ? `Declared scope nothing touched (${untouched.length}):\n${untouched
        .map((entry) => `- #${entry.taskId}: ${entry.paths.map((p) => `\`${p}\``).join(', ')}`).join('\n')}`
      : 'Declared scope nothing touched: none — every declared glob matched at least one changed file.',
    '',
    !Array.isArray(unwired)
      ? 'Unwired exports: not computed — this project declares no `reachReport` command, so the'
        + ' runner could not set-diff the two static-analysis payloads. Derive the `unwired` list'
        + ' yourself by grep, as Step 1c describes, and say in `summary` that you did.'
      : unwired.length
        ? `Unwired exports — added by this epic, reachable from no production entry point (${unwired.length}):\n${unwired
          .map((entry) => `- \`${entry.symbol}\`${entry.file ? ` — \`${entry.file}\`` : ''}`).join('\n')}`
        : 'Unwired exports: none. The runner set-diffed the project\'s static analysis at the'
          + ' merge-base and at this branch; every export this epic added is reachable.',
  ].join('\n');
};

export const verifierPrompt = ({
  epic = {}, epicBody = null, branch = null, baseBranch = 'main', criteria = [], tasks = [],
  gate = null, provenChecks = null, leftOpen = [], schema = '', skills = null, projectRoot = null, reach = null,
}) => promptFor('verifier', projectRoot, {
  phases: phaseLine('verifier'),
  epic: { id: epic.id ?? '?' },
  epicTitle: epic.title ? ` — ${epic.title}` : '',
  branch,
  baseBranch,
  schema,
  skills,
  taskList: tasks.map((task) => `#${task.id} ${task.title}`).join('; ') || 'none recorded',
  ticketBlock: [
    ...(epicBody ? [`### Epic #${epic.id ?? '?'}\n\n${String(epicBody).trim()}`] : []),
    ...tasks
      .filter((task) => task.body)
      .map((task) => `### Task #${task.id} ${task.title ?? ''}\n\n${String(task.body).trim()}`),
  ].join('\n\n') || '(no issue text was recorded for this epic)',
  reachBlock: renderReachBlock(reach),
  gateBlock: renderGateBlock(gate),
  laneChecksBlock: renderLaneChecksBlock(provenChecks),
  leftOpenBlock: renderLeftOpenBlock(leftOpen),
  criteriaBlock: criteria.length
    ? `Acceptance criteria (${criteria.length}):\n${criteria.map((c) => `- [${c.id}] (task #${c.taskId}) ${c.text}`).join('\n')}`
    : 'Acceptance criteria: none were extractable. No child issue body carries a `## Acceptance criteria` section. Review the diff on its own merits and return an empty `criteria` array; do not invent criteria.',
}, [...REQUIRES_LAST_JSON_BLOCK, ...REQUIRES_PHASES]);

const renderLaneChecksBlock = (proven) => {
  const lanes = proven?.lanes ?? [];
  if (!lanes.length) return 'Lane checks already proven at this head: none. No lane\'s record was written over the code you are reading, so a lane\'s green checks are not evidence for this branch.';
  return [
    `Lane checks already proven at this head (\`${proven.reviewedHead}\`). The runner ran these outside your sandbox, over the same code you are reading, and each exited 0. Do not run them again: cite the task and command as the evidence for a criterion they settle, and do not list them under \`skipped\`. A lane not named here was checked at other code, so its checks prove nothing about this head.`,
    '',
    ...lanes.flatMap((lane) => [
      `- #${lane.taskId}, recorded at \`${lane.commit}\`:`,
      ...lane.commands.map((command) => `  - \`${command}\``),
    ]),
  ].join('\n');
};

const renderLeftOpenBlock = (lanes) => (lanes.length ? [
  "Checklist items left open. These builders stopped with the items below unticked on their own checklists, and their lanes went on to the checks anyway. An open item is not a finding by itself: the work may be done and the box unticked. Where an item asks for something a criterion needs, look for it on the branch before you call that criterion `met`.",
  '',
  ...lanes.flatMap((lane) => [`- #${lane.taskId}:`, ...lane.items.map((item) => `  - ${item}`)]),
].join('\n') : '');

const renderGateBlock = (gate) => {
  if (!gate || !gate.status || gate.status === 'no_commit') return '';
  if (gate.status !== 'passed' && gate.status !== 'failed') {
    return `Step 1b — The runner could not run the project's checks over \`${gate.head ?? 'this tip'}\` (${gate.problem ?? gate.status}). Do not run them yourself: a criterion only a check settles is \`unknown\`, and say in \`summary\` that the checks did not run.`;
  }
  const intro = "Step 1b — The runner already ran the project's checks over this tip, outside your sandbox. Do not run them yourself: cite this record as the evidence for any criterion a check settles, and treat a failed command as a finding.\n\n";
  const commands = [
    ...gateRan(gate).map((command) => `- \`${command}\``),
    ...(gate.skipped ?? []).map((check) => `- NOT RUN: \`${check.command}\` — ${check.reason}`),
  ].join('\n');
  if (gate.status === 'passed') return `${intro}Gate over \`${gate.head}\`: **passed**, every command that ran exited 0.\n${commands}`;
  return `${intro}Gate over \`${gate.head}\`: **failed** — \`${gate.failingCommand}\` ${gate.timedOut ? 'timed out' : `exited ${gate.failingCode ?? 'non-zero'}`}.\n${commands}\n\n\`\`\`\n${gate.output ?? ''}\n\`\`\``;
};

export const fixerPrompt = ({
  epic = {}, branch = null, baseBranch = 'main', findingsBlock = '', scope = '(none)', checks = '', schema = '', unlanded = '',
  skills = null, projectRoot = null, backend = resolveBackend(),
}) => promptFor('fixer', projectRoot, {
  ...backendSections(backend),
  phases: phaseLine('fixer'),
  epic: { id: epic.id ?? '?' },
  epicTitle: epic.title ? ` — ${epic.title}` : '',
  branch,
  baseBranch,
  findingsBlock,
  scope,
  checks,
  schema,
  unlanded,
  skills,
}, [...REQUIRES_LAST_JSON_BLOCK, ...REQUIRES_PHASES]);

export const reflectorPrompt = ({
  epic = {}, project = null, branch = null, outcome = 'unknown', reason = null,
  fileName = '', evidenceBlock = '', skills = null, projectRoot = null,
}) => promptFor('reflector', projectRoot, {
  phases: phaseLine('reflector'),
  epic: { id: epic.id ?? '?' },
  epicTitle: epic.title ? ` — ${epic.title}` : '',
  project,
  branch,
  outcome,
  reason,
  fileName,
  evidenceBlock,
  skills,
}, REQUIRES_PHASES);

export const supervisorPrompt = ({
  event, root = null, question = null, evidence = {}, prior = {},
  classifications = [], recommendations = [], actions = [], schema = '',
  skills = null, projectRoot = null,
}) => promptFor('supervisor', projectRoot, {
  event, root, question, schema, skills,
  prior: JSON.stringify(prior, null, 2),
  evidence: JSON.stringify(evidence, null, 2),
  locked: Boolean(prior?.locked),
  unlocked: !prior?.locked,
  classifications: classifications.join(', '),
  recommendations: recommendations.join(', '),
  actions: actions.join(', ') || 'none',
}, REQUIRES_LAST_JSON_BLOCK);

const PLAN_REVIEW_TIMEOUT_MS = 300_000;

const SUPERVISOR_TIMEOUT_MS = 180_000;

export const ROLES = {
  implementer: {
    name: 'implementer',
    unattended: true,
    prompt: implementerPrompt,
    model: 'claude-opus-5-6',
    permissions: {
      deny: [...CREDENTIAL_DENY, ...SUBAGENT_DENY, ...HOME_EDIT_DENY],
      guardProjectRoot: true,
      denySkills: ['herdr'],
      sandbox: { allowWrite: [CWD, '/tmp', '/private/tmp', '/var/tmp'] },
    },
    phases: LANE_PHASES,
    pane: 'lane',
    timeoutMs: null,
    processName: agentProcessName,
    laneKey: (taskId) => `${taskId}`,
  },
  integrator: {
    name: 'integrator',
    unattended: true,
    prompt: integratorPrompt,
    model: null,
    permissions: {
      deny: [...CREDENTIAL_DENY, ...SUBAGENT_DENY, ...HOME_EDIT_DENY],
      denySkills: ['herdr'],
      sandbox: null,
    },
    phases: LANE_PHASES,
    pane: 'parent',
    timeoutMs: null,
    processName: mergerProcessName,
    laneKey: (taskId) => `merge-${taskId}`,
  },
  'plan-reviewer': {
    name: 'plan-reviewer',
    prompt: (input) => planReviewPrompt(input),
    model: null,
    permissions: {
      deny: [
        'Read(~/.ssh/**)', 'Read(~/.aws/**)', 'Read(~/.gnupg/**)', 'Read(~/.config/gh/**)',
        'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'WebFetch',
      ],
      denySkills: ['herdr'],
      sandbox: { allowWrite: [] },
      bypassPermissions: false,
    },
    phases: ['Read', 'Review', 'Report'],
    pane: 'parent',
    timeoutMs: PLAN_REVIEW_TIMEOUT_MS,
    processName: (epicId) => `agent-plan-review-${epicId}`,
    laneKey: (epicId) => `plan-review-${epicId}`,
  },
  verifier: {
    name: 'verifier',
    unattended: true,
    prompt: verifierPrompt,
    requiredSkills: ['code-review'],
    model: null,
    permissions: {
      deny: [
        ...CREDENTIAL_DENY,
        ...DESTRUCTIVE_DENY,
        'Edit', 'Write', 'NotebookEdit',
        'Bash(git commit:*)', 'Bash(git push:*)', 'Bash(git merge:*)',
        'Bash(git reset:*)', 'Bash(git checkout:*)', 'Bash(git branch:*)',
        'Bash(gh pr:*)', 'Bash(gh issue:*)', 'Bash(gh api:*)',
      ],
      denySkills: ['herdr'],
      bypassPermissions: false,
      sandbox: { allowWrite: ['/tmp', '/private/tmp', '/var/tmp'] },
      network: [],
    },
    phases: ['Resolve', 'Diff', 'Review', 'Criteria', 'Report'],
    pane: 'parent',
    timeoutMs: null,
    processName: (epicId) => `agent-verify-${epicId}`,
    laneKey: (epicId) => `verify-${epicId}`,
  },
  fixer: {
    name: 'fixer',
    unattended: true,
    prompt: fixerPrompt,
    model: null,
    permissions: {
      deny: [
        ...CREDENTIAL_DENY,
        ...SUBAGENT_DENY,
        'Bash(git push:*)', 'Bash(git merge:*)', 'Bash(git rebase:*)',
        'Bash(git reset:*)', 'Bash(git checkout:*)', 'Bash(git switch:*)',
        'Bash(git branch:*)', 'Bash(git worktree:*)',
        'Bash(gh pr:*)', 'Bash(gh issue:*)', 'Bash(gh api:*)',
      ],
      denySkills: ['herdr'],
      bypassPermissions: true,
      sandbox: { allowWrite: [CWD, '/tmp', '/private/tmp', '/var/tmp'] },
    },
    phases: ['Read', 'Fix', 'Check', 'Commit', 'Report'],
    pane: 'parent',
    timeoutMs: null,
    processName: (epicId) => `agent-fix-${epicId}`,
    laneKey: (epicId) => `fix-${epicId}`,
  },

  reflector: {
    name: 'reflector',
    prompt: reflectorPrompt,
    model: 'claude-sonnet-5-6',
    reasoningEffort: 'high',
    permissions: {
      deny: [
        ...CREDENTIAL_DENY,
        'Bash(git commit:*)', 'Bash(git push:*)', 'Bash(git merge:*)',
        'Bash(git reset:*)', 'Bash(git checkout:*)', 'Bash(git branch:*)',
        'Bash(gh pr:*)', 'Bash(gh issue:*)', 'Bash(gh api:*)',
      ],
      denySkills: ['herdr'],
      bypassPermissions: false,
      sandbox: { allowWrite: [CWD, '/tmp', '/private/tmp', '/var/tmp'] },
    },
    phases: ['Read', 'Reconstruct', 'Sort', 'Write', 'Report'],
    pane: 'parent',
    runsAwayFromRepoRoot: true,
    timeoutMs: null,
    processName: (epicId) => `agent-reflect-${epicId}`,
    laneKey: (epicId) => `reflect-${epicId}`,
  },

  supervisor: {
    name: 'supervisor',
    prompt: supervisorPrompt,
    requiredSkills: ['herdr'],
    model: null,
    permissions: {
      deny: [
        ...CREDENTIAL_DENY,
        'Edit', 'Write', 'NotebookEdit',
        'Bash(git commit:*)', 'Bash(git push:*)', 'Bash(git merge:*)',
        'Bash(git reset:*)', 'Bash(git checkout:*)', 'Bash(git branch:*)',
        'Bash(gh pr:*)', 'Bash(gh issue:*)', 'Bash(gh api:*)',
        'Bash(afk:*)', 'Bash(node afk.mjs:*)',
        'Bash(herdr agent:*)', 'Bash(herdr worktree:*)',
        'Bash(herdr workspace create:*)', 'Bash(herdr workspace close:*)',
        'Bash(herdr pane rename:*)',
      ],
      denySkills: [],
      bypassPermissions: false,
      sandbox: { allowWrite: ['/tmp', '/private/tmp', '/var/tmp'] },
    },
    phases: ['Read', 'Judge', 'Answer'],
    pane: 'parent',
    runsAwayFromRepoRoot: true,
    timeoutMs: SUPERVISOR_TIMEOUT_MS,
    processName: (key) => `agent-supervise-${key}`,
    laneKey: (key) => `supervise-${key}`,
  },
};

export const skillsFor = (config, roleName) => {
  const role = roleFor(roleName);
  const spec = config?.roles?.[roleName] ?? {};
  const denied = new Set(role.permissions.denySkills ?? []);
  const check = (list, field) => (list ?? []).map((skill) => {
    if (denied.has(skill)) {
      throw new Error(
        `.afk-setup/config.yaml: roles.${roleName}.${field} lists "${skill}", `
        + `which the ${roleName} role denies. Remove it, or the agent is told to use a skill it cannot load.`,
      );
    }
    return skill;
  });
  const always = check(spec.always, 'always');
  const offer = check(spec.offer, 'offer');
  const notes = typeof spec.notes === 'string' ? spec.notes.trim() : '';
  if (!always.length && !offer.length && !notes) return null;
  return [
    always.length
      ? `Apply these skills to every task, before you start: ${always.join(', ')}.`
      : '',
    offer.length
      ? `These skills are installed for this project. Read and apply one only when it is relevant to your task: ${offer.join(', ')}. Do not use a skill your task does not need.`
      : '',
    notes ? `What this project is built with:\n${notes}` : '',
  ].filter(Boolean).join('\n\n');
};

export const rolePrompt = (role, config, input) =>
  role.prompt({ ...input, skills: skillsFor(config, role.name), backend: input.backend ?? resolveBackend() });

export const roleFor = (name) => {
  const role = ROLES[name];
  if (!role) throw new Error(`Unknown role "${name}". Known roles: ${Object.keys(ROLES).join(', ')}.`);
  return role;
};

export const skillDenyRules = (role) =>
  (role.permissions.denySkills ?? []).flatMap((skill) => [`Skill(${skill})`, `Skill(${skill} *)`]);

export const networkRules = (config, roleName, role = null) => {
  const declared = config?.roles?.[roleName]?.network;
  if (declared != null && (!Array.isArray(declared) || !declared.every((h) => typeof h === 'string' && h.trim()))) {
    throw new Error(
      `.afk-setup/config.yaml: roles.${roleName}.network must be a list of hosts `
      + '(e.g. ["registry.npmjs.org", "fonts.googleapis.com"]). '
      + 'There is no "allow everything" value on purpose.',
    );
  }
  const hosts = [...new Set([
    ...(role?.permissions?.network ?? []),
    ...(declared ?? []).map((host) => host.trim()),
  ])].sort();
  return hosts;
};

export const gateRules = (config, roleName) => {
  const gates = config?.roles?.[roleName]?.gates;
  if (gates == null) return { allow: [], excludedCommands: [] };
  if (!Array.isArray(gates) || !gates.every((gate) => typeof gate === 'string' && gate.trim())) {
    throw new Error(
      `.afk-setup/config.yaml: roles.${roleName}.gates must be a list of command prefixes `
      + '(e.g. [xcodebuild, "xcrun simctl"]).',
    );
  }
  const commands = gates.map((gate) => gate.trim());
  return {
    allow: commands.map((command) => `Bash(${command}:*)`),
    excludedCommands: commands.flatMap((command) => [command, `${command} *`]),
  };
};

export const preflightSettings = (role, cwd, config = null) => {
  const gates = gateRules(config, role.name);
  const network = networkRules(config, role.name, role);
  return {
    permissions: {
      deny: [...(role.permissions.deny ?? []), ...skillDenyRules(role)],
      ...(gates.allow.length ? { allow: gates.allow } : {}),
    },
    ...(role.permissions.sandbox
      ? {
          sandbox: {
            enabled: true,
            filesystem: {
              allowWrite: role.permissions.sandbox.allowWrite.map((p) => (p === CWD ? cwd : p)),
            },
            ...(network.length ? { network: { allowedDomains: network } } : {}),
            ...(gates.excludedCommands.length ? { excludedCommands: gates.excludedCommands } : {}),
          },
        }
      : {}),
  };
};

let hostInventoryMemo = null;
const defaultInventory = () => (hostInventoryMemo ??= process.env.AFK_CONTEXT_HOME
  ? hostInventory(process.env.AFK_CONTEXT_HOME, process.env.AFK_CONTEXT_HOME)
  : hostInventory(root));

export const settingsArg = (role, config = null, inventory = defaultInventory(), projectRoot = root, lane = null) => {
  const trim = laneContextSettings(role, config, inventory);
  const sandbox = role.permissions.sandbox;
  if (sandbox && !sandbox.allowWrite.includes(CWD)) {
    return JSON.stringify({ ...preflightSettings(role, null, config), ...trim });
  }
  const carried = role.pane === 'lane' || !sandbox ? (role.permissions.deny ?? []) : [];
  const deny = [...carried, ...skillDenyRules(role)];
  return JSON.stringify({
    ...(deny.length ? { permissions: { deny } } : {}),
    ...(role.permissions.guardProjectRoot ? { hooks: projectRootGuard(projectRoot, lane) } : {}),
    ...trim,
  });
};

export const CODEX_ROLE_TIERS = {
  'plan-reviewer': { model: 'gpt-5.6-sol', reasoningEffort: 'medium' },
  integrator: { model: 'gpt-5.6-sol', reasoningEffort: 'medium' },
  fixer: { model: 'gpt-5.6-sol', reasoningEffort: 'medium' },
  verifier: { model: 'gpt-5.6-sol', reasoningEffort: 'medium' },
  supervisor: { model: 'gpt-5.6-sol', reasoningEffort: 'medium' },
  implementer: { model: 'gpt-5.6-luna', reasoningEffort: 'max' },
  reflector: { model: 'gpt-5.6-luna', reasoningEffort: 'max' },
};

export const codexSandbox = (role) => {
  const sandbox = role.permissions.sandbox;
  return sandbox && !sandbox.allowWrite.includes(CWD) ? 'read-only' : 'workspace-write';
};

const codexRoleAgent = (role, agent, config) => {
  const tier = CODEX_ROLE_TIERS[role.name];
  if (!tier)
    throw new Error(
      `Role "${role.name}" has no Codex tier. Add it to CODEX_ROLE_TIERS in scripts/roles.mjs — `
      + 'a role with no tier would run on whatever model happened to be lying around.',
    );
  return {
    ...agent,
    ...tier,
    ...codexOverrides(config?.roles?.[role.name]?.codex, `roles.${role.name}.codex`),
    sandbox: codexSandbox(role),
    criticalModel: criticalModel(config),
    ...(role.timeoutMs ? { timeoutMs: role.timeoutMs } : {}),
  };
};

let unattended = null;
const unattendedInstruction = () =>
  (unattended ??= readFileSync(defaultPromptPath('_unattended'), 'utf8').trim());

let host = null;
const hostInstruction = () =>
  (host ??= readFileSync(defaultPromptPath('_host'), 'utf8').trim());

const repoInstructionsMemo = new Map();
const repoInstructions = (scope, absolutePointers) => {
  const home = process.env.AFK_CONTEXT_HOME || root;
  const key = JSON.stringify([home, scope ?? null, absolutePointers]);
  if (!repoInstructionsMemo.has(key)) {
    const plan = laneInstructionPlan(home, scope);
    repoInstructionsMemo.set(key, { text: laneInstructions(home, scope, plan, { absolutePointers }), summary: describeLaneInstructions(home, plan) });
  }
  return repoInstructionsMemo.get(key);
};

const appendedSystemPrompt = (role, scope) => {
  const repo = repoInstructions(scope, Boolean(role.runsAwayFromRepoRoot));
  console.error(`ROLES: ${role.name} ${repo.summary}`);
  return [role.unattended ? unattendedInstruction() : '', hostInstruction(), repo.text].filter(Boolean).join('\n\n');
};

export const roleAgent = (role, config, backend = undefined, projectRoot = root, lane = null, scope = null) => {
  const agent = agentConfig(config, backend ?? resolveBackend());
  if (agent.backend === 'codex') return codexRoleAgent(role, agent, config);
  const override = config?.roles?.[role.name] ?? {};
  const model = override.model ?? role.model;
  const reasoningEffort = override.reasoningEffort ?? role.reasoningEffort;
  return {
    ...agent,
    ...(model ? { model } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(role.timeoutMs ? { timeoutMs: role.timeoutMs } : {}),
    settings: settingsArg(role, config, undefined, projectRoot, lane),
    appendSystemPrompt: appendedSystemPrompt(role, scope),
    ...(role.permissions.bypassPermissions === false ? { bypassPermissions: false } : {}),
  };
};
