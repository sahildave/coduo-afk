# Lane context decisions

Decisions recorded from the comments in `scripts/lane-context.mjs`, which builds the context a lane agent starts with. Each entry names the source file and quotes the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were swept out.

### `scripts/lane-context.mjs`: `import { spawnSync } from "node:child_process";`

What a runner agent loads into its first API call that it never uses, and the
`--settings` keys that keep it out.

Measured on atlas-workspace (epic #1023's lane #1014): a builder's first call
held ~60k tokens, re-read on every turn. Three of the biggest pieces were the
operator's own and nothing to do with the ticket:

- the auto-memory index (MEMORY.md, ~16.9k tokens on that host), which is the
  operator's working notes, not the project's;
- the skill listing (441 skills, ~30k tokens), of which a lane's `roles:` block
  names about thirty;
- hooks from plugins the lane never uses (the coduo-radar vocabulary hook
  rewrote "Context"/"Plan" — the lane's own phase names — into billing terms).

The CLAUDE.md files were the largest piece left (~31k of ~43k after the
above), most of it the operator's own. They are now switched off wholesale,
and the repo's instruction files are handed back once, verbatim
(`laneInstructions`), so a rule the repo makes mandatory still reaches every
role.

Two mechanisms, because one does not reach the other's half:

- `enabledPlugins: { "<plugin>@<marketplace>": false }` for every plugin the
  role's lists name no skill of. This removes the plugin's skills AND its
  hooks. `skillOverrides` does not reach plugin skills (measured), so this is
  the only way to drop them.
- `skillOverrides: { <name>: "off" }` for every loose skill (the four stores
  `stack.mjs` resolves unqualified names from) the role does not list.

FAIL DIRECTION: every name the role's `always`/`offer` lists carry, plus the
role's own `requiredSkills` (a skill its prompt names outright), stays
reachable — a lane told to use a skill it cannot load fails in silence. A
plugin or store this reader does not know about is left alone, which costs
tokens and nothing else. Over-keeping is the safe error here.

### `scripts/lane-context.mjs`: `export const enabledPluginKeys = (projectRoot, home = homedir()) => {`

Enabled plugin KEYS (`<plugin>@<marketplace>`), three scopes deep: the user's
settings, then the repo's, then the repo's `settings.local.json` — later wins,
which is Claude Code's own precedence. The local file is real and in use:
coduo-swiftui-factory and quillnote each switch `pstack` off there and
nowhere else.

### `scripts/lane-context.mjs`: `export const syncedPluginKeys = (home = homedir()) => {`

Plugins synced from the operator's claude.ai account. They load in every
session and appear in no `enabledPlugins` map, so a reader of settings alone
never sees them. Claude Code reports them as `<name>@synced` (init event's
`plugins[].source`), and that is the key that switches one off — measured
with figma, whose `figma@knowledge-work-plugins` (its marketplace name in the
manifest) is accepted in silence and changes nothing.

### `scripts/lane-context.mjs`: `export const skillStores = (projectRoot, home = homedir()) => [`

Where an UNQUALIFIED name can live. `~/.agents/skills` is the editor's store
and `~/.claude/skills` is usually symlinks into it; a repo may carry its own.

### `scripts/lane-context.mjs`: `const looseSkillTexts = (projectRoot, home) => {`

Every loose skill's SKILL.md text, first store wins (the order above).

### `scripts/lane-context.mjs`: `export const skillReferences = (texts, names = [...texts.keys()]) =>`

Which loose skills each text points at: `/name`, `` `name` ``,
`` `name <args>` `` (a command line such as `agent-device screenshot`) or
`Skill tool with "name"`.
A listed skill that says "follow `/implement`" is useless if `implement` is
switched off, so the trim keeps what it points at (`laneContextSettings`). A bare
word is not a reference — "check" and "research" are ordinary prose.
`names` are the loose skills a reference can land on; `texts` may also hold
plugin skills (`plugin:skill`), whose references count the same way.

### `scripts/lane-context.mjs`: `const REFERENCE = /'\/?([^'\s]+)(?:\s[^'\n]*)?'|(?<![\w/.-])\/([\w.-]*[\w-])|Skill tool with "([^"\n]+)"/g;`

One pass over the text for every name it could reference, not one regex per
name per text: with some 260 names and 400 texts that took 86 s per command.

### `scripts/lane-context.mjs`: `export const pluginSkillCandidates = (pluginRoot, plugin, skill) => [`

The files a plugin could be keeping `<plugin>:<skill>` in, in the order worth
trying: `skills/<skill>/SKILL.md`, `commands/<skill>.md`, and the
single-skill plugin whose `SKILL.md` sits at its root under the plugin's own
name (`claude-reflect:claude-reflect`). ONE definition: stack.mjs's
`resolveSkill` and manifest builder import it, and `pluginSkillTexts` below
enumerates the same three layouts.

### `scripts/lane-context.mjs`: `const pluginSkillTexts = (pluginKeys, home) => {`

Every skill and command of every enabled plugin, as `plugin:skill` -> text,
across all three layouts of `pluginSkillCandidates`.
Installed plugins resolve through `installed_plugins.json` (every recorded
install path, so a stale version only over-reads); synced ones live under
`plugins/synced/<account>/<plugin>/skills`.

### `scripts/lane-context.mjs`: `const text = pluginSkillCandidates(dir, plugin, skill)`

Every layout that exists counts: a name with both a skill and a
command loads both texts, so a reference in either keeps its target.

### `scripts/lane-context.mjs`: `const INCLUDE = /(?:^|\s)@((?:~\/|\.{1,2}\/|\/)?[\w.-]+(?:\/[\w.-]+)*)/g;`

`@path`, Claude Code's import syntax in an instruction file.

### `scripts/lane-context.mjs`: `const withIncludes = (projectRoot, seeds) => {`

Read every file in `seeds` that exists, and every `@path` it includes,
followed transitively to any depth, resolved against the including file.
Only a file inside `projectRoot` (symlinks resolved) that Git tracks is
read, so an include cannot reach `~/.claude/CLAUDE.md`, `~/.ssh` or
`CLAUDE.local.md`. A `~/` include is never followed.

### `scripts/lane-context.mjs`: `const listed = spawnSync("git", ["ls-files", "-z"], { cwd: projectRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });`

One `git ls-files` for the whole tree. If it fails (not a git repo, no
git), the tracked check is skipped and containment alone applies: in-repo
files are still carried, per FAIL DIRECTION open below, and nothing
outside the repo is.

### `scripts/lane-context.mjs`: `export const repoInstructionFiles = (projectRoot) => {`

The repository's own instruction files, which a runner agent is handed
verbatim (`laneInstructions`) now that Claude Code's CLAUDE.md loading is off
for it (`CLAUDE_CODE_DISABLE_CLAUDE_MDS`, `laneContextSettings`): the root
`AGENTS.md`, `CLAUDE.md` and `.claude/CLAUDE.md`, every `AGENTS.md` /
`CLAUDE.md` Git tracks deeper in the tree, and whatever they `@`-include.
Seeds and includes alike are carried only if they sit inside `projectRoot`
and Git tracks them (`withIncludes`).

What is NOT carried is the operator's: `~/.claude/CLAUDE.md`, a `CLAUDE.md`
above the repo (`~/CLAUDE.md`), and `CLAUDE.local.md`. Those are one person's
working style on one host; a rule a lane must follow belongs in the repo, or
in `roles.<role>.notes` in `.afk-setup/config.yaml`.

FAIL DIRECTION: open. A repo rule a lane never sees is the failure this
exists to prevent (harbour's AGENTS.md refuses a push touching screen inputs
unless `pnpm test:e2e` passed on that exact tree), so every repo-scope file
is carried, including a CLAUDE.md whose rules were never moved to AGENTS.md.
Over-carrying costs tokens and nothing else.

### `scripts/lane-context.mjs`: `export const laneInstructions = (projectRoot) => {`

The repository's instruction files as one block for the system prompt
(`roleAgent` appends it after the standing instruction), or "" when the repo
has none. Each file under its repo-relative path, so a nested one reads as
scoped to its directory.

### `scripts/lane-context.mjs`: `const REFERENCE_HOPS = 2;`

How far the trim follows references from a kept skill. One reaches what
`coduo-implement` calls; two leaves a margin for a wrapper around it. An
unbounded closure walked mentions, not instructions: `setup-coduo-toolchain`
to `setup-coduo-agents` to every stack skill, which kept 47 skills for a role
that lists none.
FAIL DIRECTION: a skill three references away is off, and a lane that wants it
can fail in silence, as the header says of any unlisted name. Over-keeping is
still the safe error for what a role lists; this bounds it, and listing the
skill keeps it.

### `scripts/lane-context.mjs`: `export const laneContextSettings = (role, config, inventory) => {`

The `--settings` keys that trim one role's context. Pure: the host is read by
`hostInventory`, so a test hands in the inventory it wants.

### `scripts/lane-context.mjs`: `const denied = new Set(role.permissions?.denySkills ?? []);`

...and every loose skill a kept one tells the agent to load, REFERENCE_HOPS deep.
A skill the role denies (`herdr`) is never pulled back in this way.

### `scripts/lane-context.mjs`: `pull(inventory?.instructionSkills);`

Seeds beyond the role's lists: skills the repo's instruction files, which
every role is handed (`laneInstructions`), tell the agent to use
(`agent-device` for a UI lane's screenshot), and skills any kept plugin's
skills point at — the whole plugin stays loaded, so every one of its skills
is reachable. The operator's own CLAUDE.md files no longer reach a lane, so
a skill only they name is no longer kept.

### `scripts/lane-context.mjs`: `autoMemoryEnabled: false,`

The operator's auto-memory is their notes across every session on this
host; a lane reads its ticket, the repo and the epic ledger instead.

### `scripts/lane-context.mjs`: `env: { AFK_AGENT_ROLE: role.name, CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" },`

A hook outside this repo cannot be switched off from here (`--settings`
hooks add to the user's, and `disableAllHooks` would also kill the
runner's own time-budget hook). This gives such a hook something to test
on BOTH runtimes — `RUNNER_TASK_ID` is set only by the direct runtime's
shell prefix, never in a herdr pane: `[ -n "$AFK_AGENT_ROLE" ] && exit 0`.

`CLAUDE_CODE_DISABLE_CLAUDE_MDS` stops Claude Code loading any CLAUDE.md
(the operator's ~/.claude/CLAUDE.md and ~/CLAUDE.md, the repo's, nested
ones). Here rather than in the direct runtime's shell prefix because
`--settings` env is the one channel both runtimes share, and it is read
before the files are (measured on 2.1.289: a CLAUDE.md word stops
reaching the agent). The repo's own files come back through
`laneInstructions`, appended to the system prompt.
