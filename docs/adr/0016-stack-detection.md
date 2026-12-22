# 0016: Stack detection

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/stack.mjs`: `import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";`

`afk stack detect` — what this project is built with, and the `roles:` block that follows from it.

This command is DETERMINISTIC and READ-ONLY. It runs no agent, needs no login, and costs nothing, which is the same discipline `afk validate` keeps. It writes nothing: it prints a proposal, and a human (or step 7 of `setup-coduo-agents`) decides whether it lands in `.afk-setup/config.yaml`.

**Why it reads `.claude/settings.json` rather than detecting from scratch**

`setup-coduo-agents` already classifies a repo and records the answer as the plugins it enables. That file is a FACT on disk. A second detector would be a second opinion, and the two would drift — so the enabled plugins are the input here, and `stack-markers.yaml` exists only to catch the gap in the other direction: a stack that is plainly in `package.json` with no plugin enabled for it.

**Nothing is dropped silently**

An enabled plugin with no entry in `plugin-roles.yaml` is REPORTED, in `unmapped`. The alternative — passing over it — reads as "this plugin contributes nothing", which is indistinguishable from "nobody has written its entry yet". Most plugins are currently the second.

### `scripts/stack.mjs`: `export const enabledPlugins = (projectRoot) => {`

The plugin names a repo has enabled. Keys are `"<plugin>@<marketplace>"`, and only the plugin half is meaningful here: the same plugin from two marketplaces is the same capability.

### `scripts/stack.mjs`: `const trackedPaths = (projectRoot) => {`

**Why marker files are matched against `git ls-files`, one level deep**

The first version asked `existsSync(root/<file>)`, which sees a marker only at the repo root. That misses the common layout: Lumina's Xcode project is `prototype/`, atlas-workspace' and brightpath's crates are `src-tauri/`, an Expo app's Xcode project is `ios/`. All three reported `stacks: none` or close to it, for repos that plainly are what they are.

A recursive scan fixes that and buys a worse problem. Measured on atlas-workspace: an unpruned `find` at depth 3 returns **669** `package.json`. Even the tracked set lies — coduo-swiftui-factory carries five `Package.swift` of which four are recipe templates, and Lumina's `web/package.json` would flip `needsNodeModules` true for a repo whose root has no `node_modules` at all. That last one is not cosmetic: `bootstrapWorktree` THROWS by name when a `link:` source is missing (`scripts/worktree.mjs:207`), so the false positive fails every lane in the repo at bootstrap.

So: `git ls-files`, which is gitignore-aware and ~14ms, and **one extra level, no more**. One level reaches every real case above and excludes the false ones by construction — `src-tauri/vendor/sacp-tokio/Cargo.toml` and `ios/Pods/Pods.xcodeproj` are both deeper. `needsNodeModules` stays keyed on the ROOT manifest alone, and a manifest found in a subdirectory gets a report line rather than a stack tag.

### `scripts/stack.mjs`: `const listed = run("git ls-files -z --cached --others --exclude-standard", { cwd: projectRoot });`

`--others --exclude-standard` as well as `--cached`, because the moment this command is most useful is a repo nobody has committed yet: `git init` plus a Package.swift and nothing staged reported `stacks: none`, which is precisely the setup-at-project-start case. Still gitignore-aware — that is what `--exclude-standard` preserves, and it is what keeps `ios/Pods` out.

### `scripts/stack.mjs`: `export const markerCandidates = (paths) => {`

The paths a marker may name: every tracked file at the root, and every depth-2 prefix. The prefix is what makes `*.xcodeproj` work at all — it is a DIRECTORY, so what git lists is `prototype/Lumina.xcodeproj/project.pbxproj` and the marker has to match the bundle, not a file inside it.

The depth cap bounds the SIZE of this set on a large repo. It is not what excludes a crate vendored under `src-tauri/vendor/` — the pattern does that, because `*` does not cross a `/` — and removing the cap changes no result against any marker shipped today. Demonstrated: the suite stays green.

### `scripts/stack.mjs`: `const markerMatches = (pattern, candidates) => {`

A marker pattern, where `*` matches within one path segment and nothing else.

### `scripts/stack.mjs`: `export const alsoSeenUnder = (paths) => [`

Subdirectory `package.json` — reported, never a stack tag. See the note above.

### `scripts/stack.mjs`: `export const detectStacks = (projectRoot, markers = loadStackMarkers(), paths = trackedPaths(projectRoot)) => {`

Stacks visible in the repo itself, whatever the plugins say.

### `scripts/stack.mjs`: `const candidates = paths === null ? null : markerCandidates(paths);`

A repo git cannot list — no checkout, a fresh `git init` — falls back to the root-only test rather than reporting nothing. Advisory either way.

### `scripts/stack.mjs`: `const reactNative = deps.has("react-native") || deps.has("expo");`

An Expo or React Native app ships an Xcode project under `ios/`, which is the same shape as a native Swift app one level down. The root manifest settles it. No repo in this estate triggers the rule today — both RN repos gitignore `ios/` entirely — so it is insurance against the next one, not a fix for a case anybody has.

### `scripts/stack.mjs`: `export const mergeRoles = (plugins, pluginRoles = loadPluginRoles()) => {`

Merge the baseline and every enabled plugin's bindings into one `roles:` block. Lists union and de-duplicate; `notes` concatenate in plugin order. Nothing here resolves a conflict, because there is none to resolve: two plugins asking for the same skill is one skill.

### `scripts/stack.mjs`: `const text = [binding.notes].flat().join(" ");`

A list of lines only because the parser has no block scalar.

### `scripts/stack.mjs`: `const INSTALL_COMMAND = {`

**The `worktreeSetup` proposal, and why `link: [node_modules]` is not universal**

Symlinking the main checkout's `node_modules` into each lane is right for most node repos: `git worktree add` copies tracked files only, the verifier runs with the npm registry network-denied, and without deps every JS gate reports "did not run".

Next 16 makes Turbopack the `next build` default, and Turbopack refuses a symlinked `node_modules` outright. harbour hit this and its committed config records the answer — `link: []` plus `pnpm install --frozen-lockfile`, a measured 4.1s per lane. voice-studio-website still carries the link and passes only because its checks never run `next build`: a masked case, not a counterexample.

The predicate reads the ROOT manifest and nothing else. atlas-workspace is the shape that makes this matter: no `next` at the root, `next@^16` in `landing/package.json`, and a Tauri lane that needs the symlink. Reading any deeper flips it to `link: []` and takes the deps away from lanes that depend on them.

The install command is NOT uniform across package managers. `npm install --frozen-lockfile` is not a thing — npm accepts unknown flags as config and a plain `npm install` can rewrite `package-lock.json`, which is on `CHECK_INPUT_FILES`. After Step 6 that is a bootstrap hook dirtying a protected file by construction. npm gets `npm ci`.

### `scripts/stack.mjs`: `yarn: "yarn install --frozen-lockfile",`

yarn 1's flag. Berry wants `--immutable`; no repo in this estate is on yarn at all, so this stays one line until one is.

### `scripts/stack.mjs`: `const LOCKFILES = [`

Checked in this order, so a repo that has accidentally collected two lockfiles resolves the same way every time rather than by directory order.

### `scripts/stack.mjs`: `export const packageManagerFor = (projectRoot) => {`

Which package manager this repo uses, and what said so.

### `scripts/stack.mjs`: `if (lockfile) return { name: lockfile[1], from: lockfile[0] };`

voice-studio-website has no `packageManager` field, so this fallback is load-bearing rather than a nicety.

### `scripts/stack.mjs`: `export const worktreeSetupFor = (projectRoot) => {`

The `worktreeSetup` block to propose, or null for a repo with no root manifest. `link: []` is emitted EXPLICITLY alongside the run line: an absent `worktreeSetup` key makes `bootstrapWorktree` return immediately (`scripts/worktree.mjs:203`), so the install would never run.

### `scripts/stack.mjs`: `if (!deps.has("next")) {`

pnpm's pre-run check reinstalls over a symlinked node_modules, so the warning belongs with the LINK, never with the install branch — harbour has no symlink left to warn about.

### `scripts/stack.mjs`: `export const detect = (projectRoot = root) => {`

The whole report. `unmapped` and `missingPlugins` are the two honest halves: a plugin this runner has no bindings for, and a stack in the repo with no plugin enabled to cover it.

### `scripts/stack.mjs`: `const loadable = new Set(enabledPluginKeys(projectRoot).map((key) => key.split("@")[0]));`

The repo's declared plugins, MINUS anything a later scope switches off.

Two readings of "enabled" used to meet in this one report and disagree. `enabledPlugins` reads the committed `.claude/settings.json` alone, which is right for a PROPOSAL — a user-scope plugin is not this repo's declaration and dragging every one of them in would make the block noise. But `settings.local.json` is machine-private and it DISABLES: coduo-swiftui-factory and quillnote each switch `pstack` off there and nowhere else, and detect proposed six `pstack:*` skills and then flagged all six of them dead, in the same report, four lines apart.

So: declared here, and not refused anywhere. Intersecting is what keeps the proposal the repo's own without proposing names that cannot load.

### `scripts/stack.mjs`: `uncovered: stacks.filter((stack) => {`

A stack that reaches the roles block through nothing at all: it names no plugin, or it names one that ships no bindings. `missingPlugins` misses these by construction — it can only report a stack that HAS a plugin to be missing — and they are most of the list: react, react-native, vitest, jest, swift, python. Left unreported, a Python repo would read the baseline-only proposal as "correctly, nothing to add".

### `scripts/stack.mjs`: `needsNodeModules: existsSync(join(projectRoot, "package.json")),`

A node project runs its gates against installed dependencies, and the verifier runs those gates in a disposable checkout with the npm registry network-denied — so unless `node_modules` is linked in, every JS gate reports "did not run" and the closeout rests on structural guesswork. `git worktree add` copies tracked files only, and `node_modules` is gitignored, so the link is the one thing that carries deps into both the lanes and the verifier. Presence of package.json is the signal.

### `scripts/stack.mjs`: `alsoSeenUnder: alsoSeenUnder(paths ?? []),`

Subdirectories with their own manifest. REPORTED, never a stack tag and never an input to `needsNodeModules`: Lumina's `web/package.json` would otherwise propose `link: [node_modules]` for a repo whose root has none, and `bootstrapWorktree` throws by name on a missing link source (`scripts/worktree.mjs:207`) — every lane dead at bootstrap.

### `scripts/stack.mjs`: `report.deadNames = deadNames(skillNamesIn(report.roles), projectRoot);`

The proposal is a list of names about to be pasted into a committed file, so it is checked against this host before it is printed. A name that does not resolve fails silently in a lane as "no such skill", and the catalogue this proposal comes from has been wrong before — `nextjs` mapped to a plugin nobody enables, `vitest` listed in a marketplace that ships no skills/ directory at all. The COMMITTED block is `afk stack lint`'s job.

### `scripts/stack.mjs`: `const readInstalledPlugins = () =>`

**Name resolution — `afk stack lint`**

A `roles:` block is a list of skill NAMES handed to an agent, and a name that does not resolve fails silently as "no such skill". Four repos in this estate name ten skills that cannot load on this host, and nothing said so: the config is committed, hand-edited, and never checked against a disk.

The two mistakes a hand-rolled resolver makes, both made here before this was written:

- **Installed is not enabled.** `vercel@claude-plugins-official` sits in the plugin cache, so "is it installed" says yes everywhere. It is installed `scope: project` against ONE repo, and three others switch it off in their own settings. Enablement comes from settings; visibility comes from the install scope; a name needs both. - **The cache path carries a version segment.** `.../coduo-agents/superwall/0.1.0/skills`. Reading the plugin name off the path gets `0.1.0`. `installed_plugins.json` already records `installPath` exactly, so nothing has to be parsed out of it. - **A plugin skill is not always `skills/<name>/SKILL.md`.** `claude-reflect` ships a ROOT `SKILL.md` and no `skills/` directory at all; `codex` ships both `skills/` and `commands/`, and `codex:rescue` is a command. All three are invocable in a real session, so a resolver that knows only the one layout calls working names dead — and a false dead is the damaging direction, because it makes a human delete an entry that worked.

Accepting a `commands/<name>.md` widens what a `roles:` block means: the prompt paragraph says "apply these skills" and a slash command is not quite that. Taken deliberately, on the same reasoning — if the Skill tool can invoke the name, this must not call it dead.

### `scripts/stack.mjs`: `export { enabledPluginKeys, skillStores };`

`enabledPluginKeys` and `skillStores` live in lane-context.mjs, which the runner reads at launch to trim a lane's skills; re-exported here unchanged.

### `scripts/stack.mjs`: `export const pluginSkillDirs = (projectRoot, installs = readInstalledPlugins()) => {`

What this repo can do with each plugin: `{ root }` — the install directory — when it is reachable, `{ reason }` when it is not. The reasons are different FIXES — switch it on, install it, or install it at a scope this repo can see — and collapsing them into "not available" sends the reader back to the plugin cache to work out which.

This keeps the INSTALL root rather than its `skills/` subdirectory, because `skills/` is only one of the three places a plugin puts an invocable name and a plugin with no `skills/` at all (claude-reflect) is perfectly healthy.

Keyed by the plugin half of the settings key, because that is how a skill name qualifies itself: the same plugin from two marketplaces is one plugin.

### `scripts/stack.mjs`: `const HUMAN_ONLY =`

Whether a skill file is one an AGENT can reach. `disable-model-invocation: true` in the frontmatter means a human types it and no model can call it, so naming it in a `roles:` block hands a builder a name that fails exactly the way an unresolvable one does.

This matters most for `commands/`, which the resolver started accepting in 3b88a86: `codex` ships eight, of which six carry the flag. Existence was the wrong test — `codex:cancel` and `codex:transfer` exist, resolve, and cannot be invoked. It applies to `skills/` and the local store too; `setup-coduo-agents` carries the flag today, which is the whole subject of §16 Step 5.

Reads the leading `---` block when there is one, so a body that merely mentions the flag is not mistaken for a file that sets it.

### `scripts/stack.mjs`: `export const resolveSkill = (name, { pluginDirs, stores }) => {`

Resolve one name. `<plugin>:<skill>` goes to the plugin's skills dir; anything else to the local stores, then, when no store has it, to every enabled plugin, as a session does. Returns `{ ok }` or `{ ok: false, reason }` — the reason names WHICH half failed, because "not installed" and "installed but not enabled here" need different fixes.

### `scripts/stack.mjs`: `export const skillNamesIn = (roles = {}) =>`

Every skill name a `roles:` block hands to an agent, with where it came from.

### `scripts/stack.mjs`: `export const deadNames = (named, projectRoot = root) => {`

The names that do not resolve, de-duplicated by name, each with every site.

### `scripts/stack.mjs`: `export const missingSkillWarnings = ({ config, projectRoot = root, home = process.env.AFK_CONTEXT_HOME ?? homedir() }) => {`

Preflight's one line about `always` and required skills nothing on this host provides. FAIL DIRECTION: open. A missing skill weakens a lane, while a blocker would stop projects that still list a retired skill. `offer` is left out because an agent reads those only when relevant. Callers pass the main checkout, because a project-scoped plugin install records that path and not an epic worktree's.

### `scripts/stack.mjs`: `const MANIFEST_PATH = join(runnerRoot, "plugin-skills.json");`

**The skill manifest — `afk stack manifest`**

`plugin-roles.yaml` names skills the runner ships to every project, and it has shipped a name nothing could load. Checking it against THIS host is the wrong test twice over: a valid binding fails on a machine that has not installed the plugin, and a wrong one passes on a machine holding a stale copy.

So the check runs against `plugin-skills.json`, a committed record of the invocable names each referenced plugin ships. Three rules keep it from becoming a second catalogue to maintain:

- **It is GENERATED, never hand-edited.** `afk stack manifest --write` reads this host's install cache, falling back to the marketplace checkout. Drift is then a one-command fix rather than an editing chore. - **It covers only plugins the catalogue names a SKILL from** — three today, because most entries are `notes:` only. Adding a binding for a new plugin fails the unit test by name until the manifest is regenerated in the same commit. - **One flat list of invocable names per plugin**, produced by the same three-layout walk and `disable-model-invocation` filter `resolveSkill` uses, so the manifest and the resolver cannot disagree about what counts.

A plugin that is neither installed here nor in the marketplace checkout — `react-doctor` — keeps a hand-written entry carrying its own provenance, and the generator preserves it verbatim while saying it could not re-verify. That is the whole hand-maintained residue: one entry, with an evidence trail.

### `scripts/stack.mjs`: `export const pluginsNamedByCatalogue = (pluginRoles = loadPluginRoles()) => [`

The plugins whose SKILLS the catalogue names. `notes:`-only entries have none.

### `scripts/stack.mjs`: `export const invocableNamesIn = (pluginRoot, plugin) => {`

Every invocable name a plugin directory ships, by the resolver's own rules.

### `scripts/stack.mjs`: `const candidates = [...listed("skills", null), ...listed("commands", ".md"), plugin];`

Enumerate the NAMES a plugin could offer, then ask `resolveSkill`'s own candidate list where each one would live. That is what makes the sentence above true rather than aspirational: one encoding of the three layouts, used by the generator and the resolver alike.

### `scripts/stack.mjs`: `const pluginSourceDir = (plugin, { marketplace, installs }) => {`

Where a plugin's source lives on this machine: the install cache first, because it reaches seven of the nine catalogue plugins and the marketplace checkout reaches one.

### `scripts/stack.mjs`: `export const buildSkillManifest = ({`

Regenerate the manifest. Entries for plugins with no source here are carried over verbatim — that is the external-source case, and dropping them would make a partner's regeneration delete evidence they cannot reproduce.

### `scripts/stack.mjs`: `export const catalogueGaps = (pluginRoles = loadPluginRoles(), manifest = loadSkillManifest()) => {`

Catalogue names the manifest says cannot exist. Deterministic on every host.

### `scripts/stack.mjs`: `const named = Object.entries(pluginRoles).flatMap(([plugin, entry]) =>`

Walked directly rather than through `skillNamesIn`: that helper labels a site `roles.<role>.<field>`, which would name a file these entries are not in. This one is `plugin-roles.yaml: <plugin>.<role>.<field>`.

### `scripts/stack.mjs`: `export const unloadablePlugins = (projectRoot = root) =>`

`afk stack lint` — the committed config, checked against this host. This is the verb that finds the rot nobody sees, and it is the whole hand-off to a second machine: a partner runs it and gets "named, not installed on this host" for exactly the names only the owner has.

Enabled in `.claude/settings.json` and unable to load a single skill here. `pluginSkillDirs` already computes this — an entry with a `reason` and no `root` is one — and until now only a name that happened to reference such a plugin surfaced it. harbour enables `vercel-react` and `vitest`, neither installed on this host, so both contributed nothing and nothing said so.

FAIL DIRECTION: reported and non-zero, like a dead name. Both are the same failure — a declaration that looks live and does nothing — and the whole command exists to end the silent half of it. The cost of being wrong is a red lint on a machine that has not installed a plugin yet, which is a true statement about that machine; `lint` is host-dependent by design and the help already says never to put it in `defaultChecks`.

### `scripts/stack.mjs`: `return ["No 'roles:' block in .afk-setup/config.yaml — no skill names to check.\n"`

The plugin half still reports. A repo with no `roles:` block can still enable a plugin that loads nothing, and exiting non-zero while printing "nothing to check" is the command contradicting itself.

### `scripts/stack.mjs`: `export const SUGGEST_ROLES = Object.keys(ROLES).filter((name) => name !== "supervisor");`

**`afk stack suggest` — the wide proposal, and why it needs a model**

`detect` proposes from ENABLED PLUGINS. `suggest` proposes from INSTALLED SKILLS. Different sources, so both survive: `plugin-roles.yaml` maps a handful of plugins, and the ~150 `SKILL.md` files a lane can actually reach stay invisible to `detect` forever.

It exists because re-seeding is forbidden — `roles:` merges field-level or refuses — so on a repo with a hand-written block this is the only sanctioned way to widen an `offer` list. Without it the path to a new skill is somebody remembering it exists.

**Resolve first, score second**

The hard-won ordering. Jev scores a skill's FIT and says nothing whatever about whether an agent can reach it. Run by hand on 2026-09-21 against Lumina, harbour and atlas-workspace, the design proposed eight `disable-model-invocation: true` names — `fixing-accessibility`, `userinterface-wiki`, `frontend-design`, `stripe-best-practices`, `stripe-recurring-subscriptions`, `review-animations` among them. Every one scored well on fit and reaches a lane as "no such skill". `afk stack lint` caught them afterwards, which is the gate working and the wrong place to catch them: a proposal a human pastes should never contain a name that cannot load. So `suggestCandidates` runs the SAME `resolveSkill` the lint runs, before a single question is written, and only survivors are scored.

**What it will not do**

- `offer` only. Never `always` — 5 of 116 skills crossed the bucket boundary when the Choice options were reversed, so the bucket is not stable enough to put a skill in a lane's context unasked. - Never `notes`. Jev returns probabilities, never text. - Writes nothing. It prints a block; a human pastes it. - No fallback to `detect` when Jev is unreachable. A network blip must not silently swap a wide proposal for a narrow one — it exits non-zero.

### `scripts/stack.mjs`: `export const SUGGEST_ROLES = Object.keys(ROLES).filter((name) => name !== "supervisor");`

The roles a proposal may name: every role the runner has except `supervisor`, which is the one role that keeps `herdr` (`denySkills: []`) and is not a builder anyone widens an `offer` list for.

Derived from `ROLES` rather than written out, and the derivation is the guard. FAIL DIRECTION: a hand-written list drifts silently against `roles.mjs`, and a name that no longer matches makes `ROLES[name]?.permissions?.denySkills ?? []` yield `[]` — the deny gate failing OPEN, which is how `herdr` would reach a proposal. So this fails CLOSED instead: an unknown role name throws at load rather than quietly denying nothing.

### `scripts/stack.mjs`: `for (const name of SUGGEST_ROLES) {`

Names already decided against, one per line, `#` for a comment.

Everything mechanical is filtered before this: bound, unreachable, denied, duplicate, and the three gates. What reaches here resolves, is on-stack and is not redundant — and is still not wanted. That is a JUDGEMENT, and this file is the only place one can be recorded, so without it the same reject is proposed every run and the command trains its reader to skim.

Written by whoever trims the proposal, which in this estate is usually an agent rather than a person: the same five names were rejected across three repos in one session and none was recorded. Append the name AND the reason — a bare name is re-litigated, a reason is not. Nothing here writes this file; `suggest` only reads it.

### `scripts/stack.mjs`: `const bare = lines.filter(({ raw }) => !raw.includes("#"));`

A bare name gets re-litigated — the doc says so, and then the next agent re-derives the reasoning or pastes the skill back. The reason is the entry.

### `scripts/stack.mjs`: `return new Set(named.flatMap((name) => [name, name.split(":").pop()]));`

Normalised BOTH ways, like `bound`. Writing `pstack:blast-radius` in the file used to suppress only that spelling — and because the collapse runs afterwards, the bare `blast-radius` twin was promoted into its place, so the skill a human had just rejected came back in the very next proposal. An ignore entry names a SKILL, not one of its two spellings.

### `scripts/stack.mjs`: `export const installedSkillNames = (projectRoot = root) => {`

Every `<name>` with a `SKILL.md`, across the plugin dirs and the four stores.

### `scripts/stack.mjs`: `export const suggestCandidates = (`

The roster Jev is allowed to see: installed, resolvable, model-invocable, not already bound anywhere in this repo's `roles:`, denied to NO role (the union of every role's `denySkills`, so one role's deny is enough), not on the ignore list. Each exclusion is COUNTED and returned, because a candidate silently missing from a proposal is indistinguishable from one the model rejected.

### `scripts/stack.mjs`: `{ installed = installedSkillNames(projectRoot), describe = skillDescription, resolve = resolveSkill } = {},`

Injectable so a test can hand in a store/plugin name pair without building a plugin install cache in a tmpdir. Nothing else passes it.

### `scripts/stack.mjs`: `const bound = new Set(skillNamesIn(config?.roles)`

Normalised on BOTH sides. A repo binding `pstack:blast-radius` already has that skill, so the bare `blast-radius` in the store is not a candidate — stripping the prefix off the candidate alone let it through to be scored and caught by the `marginal` gate, which is a model call standing in for a string comparison. Measured on Lumina: four names reached Jev this way.

### `scripts/stack.mjs`: `export const collapseDuplicates = (candidates) => {`

One skill, one candidate. The store and an enabled plugin routinely carry the same skill under `x` and `<plugin>:x` — the store is where the editor edits it and the plugin is how it ships — and scoring both proposes a block that loads it twice, the exact clash `setup-coduo-agents` warns about. Measured on atlas-workspace: `typescript-best-practices` and `principle-separate-before-serializing-shared-state` each came back under two names in one proposal.

The qualified name wins. A bare name resolves only through this machine's store, so it is the one that vanishes on a partner's checkout; the plugin form says where the skill comes from and travels.

This runs AFTER resolution, never before. An unqualified name backed by the store must not be shadowed by a `<plugin>:<name>` whose plugin this repo does not enable — that would collapse a reachable candidate into an unreachable one and propose nothing where something was available.

### `scripts/stack.mjs`: `export const skillDescription = (name, context) => {`

A skill's own one-line `description:`, which is all Jev is shown of it.

### `scripts/stack.mjs`: `export const suggestState = (projectRoot = root, config = loadConfig(projectRoot)) => {`

The `state` Jev is asked about, derived — never hand-written per repo. The absent list is the marker vocabulary minus what this repo actually has, and it is the field that does the most work: without it every iOS skill scores well on a Next.js repo, because the question "would this help an implementer" is true in the abstract for almost anything.

### `scripts/stack.mjs`: `const hosts = [...new Set(Object.values(config?.roles ?? {}).flatMap((role) => role?.network ?? []))].sort();`

The REAL allowlist, not the phrase "an allowlist". Every role that declares hosts declares them here, and a skill whose whole job is reading the open web — `research` is the recurring one — scores differently against three named hosts than against an abstraction. Derived, so no repo maintains it twice: this is the same list the runner renders as `sandbox.network.allowedDomains`.

### `scripts/stack.mjs`: `skills_the_agent_already_has: alreadyBound.join(", ") || "none",`

The `marginal` question quotes this key by name, so it is assembled HERE with the rest of the state. Appended by the caller it went missing for anyone calling `suggestState` directly, and Jev was asked to compare a skill against a field the state did not carry.

### `scripts/stack.mjs`: `const roleKey = (role) => 'role__${questionId(role)}';`

The one place an answer key for a role's score is spelled.

### `scripts/stack.mjs`: `export const suggestQuestions = (candidate, index = 0) => {`

Eight questions per candidate, every one answerable by someone shown only the state and that question. The wide question — "which role should get this?" — is the one Jev is worst at, so it is never asked: code combines the observations below into the verdict.

### `scripts/stack.mjs`: `const id = 'q${index}_${questionId(candidate.name)}';`

The index, not the name alone, is what makes this injective. `questionId` folds `:` and `-` to `_`, so `pstack:blast-radius` and a hypothetical `pstack-blast-radius` produced ONE id and silently traded answers inside a chunk. Ids never reach the model, so the prefix costs nothing.

### `scripts/stack.mjs`: `export const SUGGEST_THRESHOLDS = { offstack: 0.5, needs_human: 0.5, marginal: 0.5, role: 0.6 };`

Every gate a candidate must clear before any role score is read.

### `scripts/stack.mjs`: `export const combineSuggestions = (scored, thresholds = SUGGEST_THRESHOLDS) => {`

Observations in, `offer` lists out. Deliberately a plain AND over three gates and one per-role score: the thresholds are the policy, they live here in code where they can be read and changed, and no part of the verdict is the model's.

### `scripts/stack.mjs`: `const RETRYABLE = (status) => status === 429 || status >= 500;`

The one network call. Isolated so every other export above is testable with no key and no socket, and so the failure below has exactly one place to live.

Retried only where retrying is honest. A 429 or a 5xx is the service asking for a moment — the docs say rate limits move without notice and tell callers to honour `retry-after` — and a 24-request run that throws away twenty good answers over one blip helps nobody. Observed live on Lumina: one run exited non-zero mid-sweep and the identical run straight after it succeeded.

Everything else still fails on the first answer, and an exhausted retry still exits non-zero. This narrows WHICH failures are transient; it does not soften §18's rule that no Jev means no proposal.

### `scripts/stack.mjs`: `const CHUNK = 12;`

Chunked by QUESTIONS, not by state: one request carries the state plus every question inside one budget, and repeating the state across requests re-ingests and re-charges it. 12 candidates is 108 questions, comfortably inside the 64k budget for the descriptions this estate has.

### `scripts/stack.mjs`: `export const afkSetupIsDirty = (projectRoot) => {`

Refuse to write into a working tree that already has changes under `.afk-setup/`. Not a lock and not a substitute for one: it is the cheapest check that makes the write attributable, which is the thing that failed when two sessions shared a checkout and one session's config edits ended up inside the other's commit.

### `scripts/stack.mjs`: `const OFFER_INLINE = (role) => new RegExp('(^ {2}${role}:\\n(?: {4}[^\\n]*\\n| *#[^\\n]*\\n)*? {4}offer: \\[)([^\\]]*)(\\])', "m");`

**`--write`, and why the merge is TEXTUAL**

§18 said "writes nothing. Prints candidates for a human to paste." That constraint was never principled here and it cost real work: §16's "neither machine's config is ever written by an agent" was broken the same day by Step 5, which made `setup-coduo-agents` model-invocable with a merge-or-refuse step 8 — so agents already write `roles:`. `suggest` only made them do it by hand, unaudited, and on 2026-09-21 a hand-pasted block in atlas-workspace was lost to another session's branch switch because it sat uncommitted.

Parsing and re-emitting the file is not an option. `.afk-setup/config.yaml` in this estate is two hundred lines of comments recording WHY each check and host is there — measurements, incident numbers, rulings — and `parseYamlSubset` → `toYamlSubset` would return a correct file with every one of them gone. So the merge edits the `offer:` line in place and every other byte is untouched.

What it will not do, each one a refusal rather than a best effort: - Touch `always`, `notes`, or any key but `offer`. - Remove a name. It is a set union; a name already there is left alone. - Create a role. An absent role is `detect`'s job, not this one. - Write into a dirty `.afk-setup/`. Two agents in one checkout is how the last edits were lost, and a clean tree is the cheapest thing that makes the write attributable.

### `scripts/stack.mjs`: `const quoteIfNeeded = (name) => (name.includes(":") ? '"${name}"' : name);`

A plugin-qualified name carries a colon, which bare YAML reads as a mapping.

### `scripts/stack.mjs`: `export const writeSuggest = (projectRoot, report) => {`

Merge the proposal into the repo's config and say what to do next. Returns the report; the caller prints it. Refuses loudly rather than half-writing.

### `scripts/stack.mjs`: `const CONFIG_RULES = [`

The two rules a `.afk-setup/config.yaml` needs that nothing else states, as comments that survive the paste. Both are about keys this proposal does NOT write — which is the point: this is the moment a human has the file open.

### `scripts/stack.mjs`: `CONFIG_RULES,`

These two rules ride INSIDE the block, because the block is pasted and a prose line above it is not. They are the only part of `coduo-afk` Phase S.3 that the runner does not already document at the code that implements it: `teardown`/`finish` and the 21-devices incident are in worktree.mjs's own comments, and the rest of S.3 is setup procedure rather than runner mechanics. "singleton" appears nowhere in scripts/, and the `baselineChecks ?? defaultChecks` reads (fixer.mjs:738, auto.mjs:1296) carry no explanation of the three-gate semantics — so these two rules are learnable today only by having been told.

### `scripts/stack.mjs`: `const verb = process.argv.slice(2).find((arg) => !arg.startsWith("-")) ?? "detect";`

`stack` is a verb group: the sub-verb rides in as the first positional, the same shape `wave` uses. `detect` stays the default so the existing command is unchanged.

### `scripts/stack.mjs`: `try {`

Top-level await: this file is ESM and this branch only runs as a CLI. Any failure — no key, a 429, a socket — exits non-zero with the reason and prints NOTHING else. There is deliberately no `detect` fallback.

### `scripts/stack.mjs`: `if (write) {`

Checked BEFORE the money is spent. Discovering a dirty tree after twenty-four requests is a bill for nothing.

### `scripts/stack.mjs`: `process.exit(report.dead.length || report.unloadable.length ? 1 : 0);`

Non-zero on a dead name OR an unloadable plugin: this is a lint, and a silent pass is what the command exists to end.

### `scripts/stack.test.mjs`: `import { test } from "node:test";`

scripts/stack.test.mjs — `afk stack detect`.

The property worth defending here is that nothing is dropped silently. A
plugin with no bindings and a stack with no plugin are both REPORTED; the
alternative reads as "covered" when it is "nobody wrote that entry yet".

### `scripts/stack.test.mjs`: `const dir = project({`

The same capability from two marketplaces is one capability.

### `scripts/stack.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-stack-"));`

A project that has never run setup-coduo-agents is the normal first case.

### `scripts/stack.test.mjs`: `const roles = mergeRoles([]);`

A Python repo or a scripts-only repo still wants `coduo-implement`.

### `scripts/stack.test.mjs`: `const pluginRoles = {`

A repo can be Expo AND Supabase; losing one note loses half the context.

### `scripts/stack.test.mjs`: `const dir = project({ plugins: { "supabase@coduo-agents": true } });`

detect and skillsFor must agree, or the command proposes a shape the
prompt layer ignores — which is how `notes` was silently dropped once.

### `scripts/stack.test.mjs`: `const dir = project({ pkg: { dependencies: { zod: "^3" } } });`

Without the link the closeout verifier's checkout has no deps and the npm
registry is network-denied, so every JS gate reports "did not run" — the
exact failure that shipped on voice-studio PRs. The proposal must carry it.

### `scripts/stack.test.mjs`: `const pluginRoles = loadPluginRoles();`

A typo here would be a whole plugin contributing nothing, silently.

### `scripts/stack.test.mjs`: `const dir = project({ plugins: {}, files: ["pyproject.toml", "Package.swift"] });`

`missingPlugins` cannot catch these: it only reports a stack that HAS a
plugin to be missing. A Python or Swift repo would otherwise read a
baseline-only proposal as "nothing more to add".

### `scripts/stack.test.mjs`: `const gitProject = ({ pkg = null, files = [], ignore = null } = {}) => {`

--- Marker matching, one level deep -----------------------------------------

These fixtures are real git repos, because `detectStacks` reads `git ls-files`
— gitignore-aware, and the only way `ios/Pods` and a vendored crate stay out
without a prune list to maintain. The non-git fallback is tested too: every
fixture above is a bare temp directory and still works.

### `scripts/stack.test.mjs`: `const dir = gitProject({`

It reported `stacks: none` before this: its manifests are all under
`prototype/`, and the old matcher only looked at the root. `web/` carries
its own package.json, which must NOT flip needsNodeModules — the root has
no node_modules, and bootstrapWorktree throws by name on a missing link
source, which is every lane dead at bootstrap.

### `scripts/stack.test.mjs`: `assert.doesNotMatch(renderDetect(report), /worktreeSetup:\n/);`

The PROPOSAL must carry no link. Matching the bare word would hit the
advice line above it, which mentions worktreeSetup on purpose.

### `scripts/stack.test.mjs`: `const dir = gitProject({`

atlas-workspace has src-tauri/vendor/sacp-tokio/Cargo.toml, and every Expo
app has ios/Pods/Pods.xcodeproj. Both are two levels down.

What excludes them is the PATTERN — `*/Cargo.toml` is two segments and `*`
does not cross a `/` — not the depth cap in markerCandidates. Removing that
cap leaves this test green, which is honest: the cap is a bound on the size
of the candidate set, and nothing else. Do not read it as the exclusion.

### `scripts/stack.test.mjs`: `const dir = gitProject({`

Insurance, not a live fix: both RN repos in this estate gitignore ios/
entirely, so nothing triggers this today. The shapes are identical one
level down, and the root manifest is what tells them apart.

### `scripts/stack.test.mjs`: `const dir = gitProject({`

This is why it is `git ls-files` and not `find`. voice-studio's whole ios/
tree is ignored; a filesystem walk tags it swift.

No `expo` or `react-native` in this fixture on purpose. The first version
of this test had both, and the react-native precedence rule below stripped
`swift` before the gitignore ever mattered — a filesystem walk passed it.
An insurance rule masking the test for the mechanism it insures is the
exact shape that makes a suite read green while defending nothing.

### `scripts/stack.test.mjs`: `const dir = project({ files: ["Package.swift"] });`

`git ls-files` fails outside a repo. Falling back to the root-only test is
the old behaviour, which is right: detect writes nothing either way.

### `scripts/stack.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-stack-fresh-"));`

The regression d8b8900 shipped: `git ls-files` on a fresh `git init` with
nothing staged returns an EMPTY list at status 0, so the null fallback
never fires and detect reported `stacks: none`. That is exactly the
setup-at-project-start moment this command exists to serve.

### `scripts/stack.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-stack-fresh-"));`

`--others` without `--exclude-standard` would drag Pods and vendored trees
back in, which is the whole reason this is git and not `find`.

### `scripts/stack.test.mjs`: `test("a Next repo gets no symlink, and the install line in the same block", () => {`

--- The worktreeSetup predicate ---------------------------------------------

This is the first proposal in this command that is FATAL rather than advisory
when wrong: `bootstrapWorktree` throws by name on a missing `link:` source
(scripts/worktree.mjs:207), so a false `link: [node_modules]` kills every lane
in the repo at bootstrap — and a false `link: []` silently takes the deps away
from lanes that need them.

### `scripts/stack.test.mjs`: `const dir = project({ pkg: { packageManager: "pnpm@11.26.0", dependencies: { next: "16.3.3" } } });`

Turbopack is the `next build` default from Next 16 and refuses a symlinked
node_modules. `link: []` must be EXPLICIT: an absent worktreeSetup key makes
bootstrapWorktree return immediately (worktree.mjs:203) and the install
would never run. This reproduces harbour's committed block exactly.

### `scripts/stack.test.mjs`: `const dir = gitProject({`

The live shape, and the reason the predicate reads the root manifest and
nothing else: atlas-workspace has no `next` at the root, `next@^16` in
landing/package.json, and Tauri lanes that need the symlink. Step 2 put
trackedPaths within reach of this function, which is exactly the temptation.

### `scripts/stack.test.mjs`: `const dir = project({ pkg: { dependencies: { next: "16" } } });`

npm accepts unknown flags as config, so that line would run a plain
`npm install` — which can rewrite package-lock.json, a CHECK_INPUT_FILES
member. After Step 6 that is a bootstrap hook dirtying a protected file by
construction. atlas-workspace is npm and is one root `next` away from this.

### `scripts/stack.test.mjs`: `const dir = project({ pkg: { devDependencies: { next: "16" } } });`

Insurance: both estate repos keep it in dependencies, but a devDeps-next
repo breaks under Turbopack in exactly the same way.

### `scripts/stack.test.mjs`: `const declared = project({ pkg: { packageManager: "bun@1.3.14", dependencies: { next: "16" } } });`

A repo that has accidentally collected two lockfiles must resolve the same
way every run, not by directory order.

### `scripts/stack.test.mjs`: `const dir = project({ pkg: { dependencies: { next: "16.2.6" } } });`

voice-studio-website is exactly this, so the fallback is load-bearing.

### `scripts/stack.test.mjs`: `const linked = project({ pkg: { dependencies: { react: "19" } } });`

coduo-billing-infra's gates call node_modules/.bin/tsc directly because
pnpm's pre-run check reinstalls over a symlinked node_modules. A Next repo
has no symlink left, so the same warning there is noise.

### `scripts/stack.test.mjs`: `test("every skill the catalogue names exists in the committed manifest", () => {`

--- The catalogue guard ------------------------------------------------------

`plugin-roles.yaml` has shipped a name nothing could load. Checking it against
THIS host is wrong twice: a valid binding fails on a machine that has not
installed the plugin (react-doctor, right here), and a wrong one passes on a
machine holding a stale copy. So the assertion runs against the committed
manifest — deterministic on every machine — and the staleness check, which can
only be right where the source exists, is separated out below.

### `scripts/stack.test.mjs`: `const gaps = catalogueGaps();`

Pure fixture, no host reads. Runs identically on a partner's machine.

### `scripts/stack.test.mjs`: `const gaps = catalogueGaps(`

The drift guard: adding a binding for a new plugin must force a manifest
regeneration in the same commit rather than silently shipping a dead name.

### `scripts/stack.test.mjs`: `const gaps = catalogueGaps(`

vitest, expo and supabase are listed in marketplace.json and ship no
skills/ directory. Their manifest entry is an empty list, so a binding
naming one fails on EVERY machine — which is the react-doctor asymmetry
solved: valid-but-uninstalled passes, named-but-nonexistent fails.

### `scripts/stack.test.mjs`: `const dir = mkdtempSync(join(tmpdir(), "afk-manifest-"));`

The manifest and resolveSkill must not disagree about what counts, or the
guard passes a name lint then calls dead. Same three-layout walk, same
disable-model-invocation filter.

### `scripts/stack.test.mjs`: `const previous = {`

react-doctor is installed nowhere here. A partner regenerating must not
delete the entry and the provenance line that is the only evidence for it.

### `scripts/stack.test.mjs`: `const dir = project({ files: ["main.swift"] });`

A prose line above the block is not pasted; a `#` line inside it is. These
are the only part of coduo-afk Phase S.3 the runner does not already
document at the code that implements it — "singleton" appears nowhere in
scripts/, and the `baselineChecks ?? defaultChecks` reads carry no
explanation of the three-gate semantics.

### `scripts/stack.test.mjs`: `const swift = project({ files: ["Package.swift"] });`

They are about keys this proposal does not write, so they cannot be
attached to the node-project branch.

### `scripts/stack.test.mjs`: `const suggestRepo = (skills, { config = "", ignore = null } = {}) => {`

--- `afk stack suggest` ----------------------------------------------------

The property worth defending: a proposal never contains a name a lane cannot
load. Jev scores FIT and is silent about reachability, so the resolver runs
BEFORE any question is written — the ordering these tests pin. Everything
except `askJev` is exercised with no key and no socket.

### `scripts/stack.test.mjs`: `const ids = Object.keys(Object.assign({}, ...candidates.map(suggestQuestions)));`

The ordering itself: no question exists for a name the resolver refused.

### `scripts/stack.test.mjs`: `assert.equal(names.includes("blast-radius"), false);`

Both directions: the bare name behind a qualified binding, and vice versa.

### `scripts/stack.test.mjs`: `const { candidates, dropped } = suggestCandidates(dir, {}, {`

The bug this pins: the ignore matched one spelling, the collapse then
promoted the bare twin, and the skill a human had just rejected came
straight back in the next proposal.

### `scripts/stack.test.mjs`: `assert.equal(a.some((id) => b.includes(id)), false);`

questionId folds `:` and `-` to `_`, so without the index these two share
every id and trade answers inside a chunk.

### `scripts/stack.test.mjs`: `assert.deepEqual(SUGGEST_ROLES.includes("supervisor"), false);`

The fail direction AGENTS.md asks for. A hand-written role list that no
longer matches roles.mjs made `ROLES[name]?.permissions?.denySkills ?? []`
yield [], so `herdr` would have reached a proposal with nothing said.

### `scripts/stack.test.mjs`: `assert.match(withHosts.lane_limits, /api\.github\.com, eu\.infisical\.com/);`

Every role's hosts, de-duplicated — the same union the runner renders as
sandbox.network.allowedDomains.

### `scripts/stack.test.mjs`: `assert.match(suggestState(dir, { roles: { verifier: {} } }).lane_limits, /no network access at all/);`

A repo that declares none has NO network, which is the stronger statement.

### `scripts/stack.test.mjs`: `const found = unloadablePlugins(dir);`

Contains, not equals: enabledPluginKeys unions the repo's settings with
the USER's, so this machine's own enablements are legitimately in the
list and a deepEqual here would pass only on the author's laptop.

### `scripts/stack.test.mjs`: `const result = spawnSync(process.execPath, [join(import.meta.dirname, "stack.mjs"), "lint"],`

It fails the command: an enablement that does nothing is the silent half
of exactly what lint exists to end.

### `scripts/stack.test.mjs`: `const CONFIG_WITH_COMMENTS = '# Top comment that must survive.`

--- `afk stack suggest --write` --------------------------------------------

The property worth defending: the merge is a set union into `offer` and
nothing else in the file moves. These configs are two hundred lines of
comments recording why each check and host is there, and a YAML round-trip
would return a correct file with every one of them gone.

### `scripts/stack.test.mjs`: `assert.equal((text.match(/apple-hig/g) ?? []).length, 1);`

apple-hig was already there: a set union adds it once, not twice.

### `scripts/stack.test.mjs`: `const stripOffer = (s) => s.split("\n")`

Nothing but the two offer lines moved.
