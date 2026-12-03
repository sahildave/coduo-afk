# `afk stack`: detect, the worktreeSetup predicate, the catalogue guard and suggest

Decisions behind `afk stack detect`, `suggest` and `lint`, moved from the comments in `scripts/stack.test.mjs`. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/stack.test.mjs` — `import { test } from "node:test";`

scripts/stack.test.mjs — `afk stack detect`.

The property worth defending here is that nothing is dropped silently. A
plugin with no bindings and a stack with no plugin are both REPORTED; the
alternative reads as "covered" when it is "nobody wrote that entry yet".

### `scripts/stack.test.mjs` — `const dir = project({`

The same capability from two marketplaces is one capability.

### `scripts/stack.test.mjs` — `const dir = mkdtempSync(join(tmpdir(), "afk-stack-"));`

A project that has never run setup-coduo-agents is the normal first case.

### `scripts/stack.test.mjs` — `const roles = mergeRoles([]);`

A Python repo or a scripts-only repo still wants `coduo-implement`.

### `scripts/stack.test.mjs` — `const pluginRoles = {`

A repo can be Expo AND Supabase; losing one note loses half the context.

### `scripts/stack.test.mjs` — `const dir = project({ plugins: { "supabase@coduo-agents": true } });`

detect and skillsFor must agree, or the command proposes a shape the
prompt layer ignores — which is how `notes` was silently dropped once.

### `scripts/stack.test.mjs` — `const dir = project({ pkg: { dependencies: { zod: "^3" } } });`

Without the link the closeout verifier's checkout has no deps and the npm
registry is network-denied, so every JS gate reports "did not run" — the
exact failure that shipped on voice-studio PRs. The proposal must carry it.

### `scripts/stack.test.mjs` — `const pluginRoles = loadPluginRoles();`

A typo here would be a whole plugin contributing nothing, silently.

### `scripts/stack.test.mjs` — `const dir = project({ plugins: {}, files: ["pyproject.toml", "Package.swift"] });`

`missingPlugins` cannot catch these: it only reports a stack that HAS a
plugin to be missing. A Python or Swift repo would otherwise read a
baseline-only proposal as "nothing more to add".

### `scripts/stack.test.mjs` — `const gitProject = ({ pkg = null, files = [], ignore = null } = {}) => {`

--- Marker matching, one level deep -----------------------------------------

These fixtures are real git repos, because `detectStacks` reads `git ls-files`
— gitignore-aware, and the only way `ios/Pods` and a vendored crate stay out
without a prune list to maintain. The non-git fallback is tested too: every
fixture above is a bare temp directory and still works.

### `scripts/stack.test.mjs` — `const dir = gitProject({`

It reported `stacks: none` before this: its manifests are all under
`prototype/`, and the old matcher only looked at the root. `web/` carries
its own package.json, which must NOT flip needsNodeModules — the root has
no node_modules, and bootstrapWorktree throws by name on a missing link
source, which is every lane dead at bootstrap.

### `scripts/stack.test.mjs` — `assert.doesNotMatch(renderDetect(report), /worktreeSetup:\n/);`

The PROPOSAL must carry no link. Matching the bare word would hit the
advice line above it, which mentions worktreeSetup on purpose.

### `scripts/stack.test.mjs` — `const dir = gitProject({`

atlas-workspace has src-tauri/vendor/sacp-tokio/Cargo.toml, and every Expo
app has ios/Pods/Pods.xcodeproj. Both are two levels down.

What excludes them is the PATTERN — `*/Cargo.toml` is two segments and `*`
does not cross a `/` — not the depth cap in markerCandidates. Removing that
cap leaves this test green, which is honest: the cap is a bound on the size
of the candidate set, and nothing else. Do not read it as the exclusion.

### `scripts/stack.test.mjs` — `const dir = gitProject({`

Insurance, not a live fix: both RN repos in this estate gitignore ios/
entirely, so nothing triggers this today. The shapes are identical one
level down, and the root manifest is what tells them apart.

### `scripts/stack.test.mjs` — `const dir = gitProject({`

This is why it is `git ls-files` and not `find`. voice-studio's whole ios/
tree is ignored; a filesystem walk tags it swift.

No `expo` or `react-native` in this fixture on purpose. The first version
of this test had both, and the react-native precedence rule below stripped
`swift` before the gitignore ever mattered — a filesystem walk passed it.
An insurance rule masking the test for the mechanism it insures is the
exact shape that makes a suite read green while defending nothing.

### `scripts/stack.test.mjs` — `const dir = project({ files: ["Package.swift"] });`

`git ls-files` fails outside a repo. Falling back to the root-only test is
the old behaviour, which is right: detect writes nothing either way.

### `scripts/stack.test.mjs` — `const dir = mkdtempSync(join(tmpdir(), "afk-stack-fresh-"));`

The regression d8b8900 shipped: `git ls-files` on a fresh `git init` with
nothing staged returns an EMPTY list at status 0, so the null fallback
never fires and detect reported `stacks: none`. That is exactly the
setup-at-project-start moment this command exists to serve.

### `scripts/stack.test.mjs` — `const dir = mkdtempSync(join(tmpdir(), "afk-stack-fresh-"));`

`--others` without `--exclude-standard` would drag Pods and vendored trees
back in, which is the whole reason this is git and not `find`.

### `scripts/stack.test.mjs` — `test("a Next repo gets no symlink, and the install line in the same block", () => {`

--- The worktreeSetup predicate ---------------------------------------------

This is the first proposal in this command that is FATAL rather than advisory
when wrong: `bootstrapWorktree` throws by name on a missing `link:` source
(scripts/worktree.mjs:207), so a false `link: [node_modules]` kills every lane
in the repo at bootstrap — and a false `link: []` silently takes the deps away
from lanes that need them.

### `scripts/stack.test.mjs` — `const dir = project({ pkg: { packageManager: "pnpm@11.26.0", dependencies: { next: "16.3.3" } } });`

Turbopack is the `next build` default from Next 16 and refuses a symlinked
node_modules. `link: []` must be EXPLICIT: an absent worktreeSetup key makes
bootstrapWorktree return immediately (worktree.mjs:203) and the install
would never run. This reproduces harbour's committed block exactly.

### `scripts/stack.test.mjs` — `const dir = gitProject({`

The live shape, and the reason the predicate reads the root manifest and
nothing else: atlas-workspace has no `next` at the root, `next@^16` in
landing/package.json, and Tauri lanes that need the symlink. Step 2 put
trackedPaths within reach of this function, which is exactly the temptation.

### `scripts/stack.test.mjs` — `const dir = project({ pkg: { dependencies: { next: "16" } } });`

npm accepts unknown flags as config, so that line would run a plain
`npm install` — which can rewrite package-lock.json, a CHECK_INPUT_FILES
member. After Step 6 that is a bootstrap hook dirtying a protected file by
construction. atlas-workspace is npm and is one root `next` away from this.

### `scripts/stack.test.mjs` — `const dir = project({ pkg: { devDependencies: { next: "16" } } });`

Insurance: both estate repos keep it in dependencies, but a devDeps-next
repo breaks under Turbopack in exactly the same way.

### `scripts/stack.test.mjs` — `const declared = project({ pkg: { packageManager: "bun@1.3.14", dependencies: { next: "16" } } });`

A repo that has accidentally collected two lockfiles must resolve the same
way every run, not by directory order.

### `scripts/stack.test.mjs` — `const dir = project({ pkg: { dependencies: { next: "16.2.6" } } });`

voice-studio-website is exactly this, so the fallback is load-bearing.

### `scripts/stack.test.mjs` — `const linked = project({ pkg: { dependencies: { react: "19" } } });`

coduo-billing-infra's gates call node_modules/.bin/tsc directly because
pnpm's pre-run check reinstalls over a symlinked node_modules. A Next repo
has no symlink left, so the same warning there is noise.

### `scripts/stack.test.mjs` — `test("every skill the catalogue names exists in the committed manifest", () => {`

--- The catalogue guard ------------------------------------------------------

`plugin-roles.yaml` has shipped a name nothing could load. Checking it against
THIS host is wrong twice: a valid binding fails on a machine that has not
installed the plugin (react-doctor, right here), and a wrong one passes on a
machine holding a stale copy. So the assertion runs against the committed
manifest — deterministic on every machine — and the staleness check, which can
only be right where the source exists, is separated out below.

### `scripts/stack.test.mjs` — `const gaps = catalogueGaps();`

Pure fixture, no host reads. Runs identically on a partner's machine.

### `scripts/stack.test.mjs` — `const gaps = catalogueGaps(`

The drift guard: adding a binding for a new plugin must force a manifest
regeneration in the same commit rather than silently shipping a dead name.

### `scripts/stack.test.mjs` — `const gaps = catalogueGaps(`

vitest, expo and supabase are listed in marketplace.json and ship no
skills/ directory. Their manifest entry is an empty list, so a binding
naming one fails on EVERY machine — which is the react-doctor asymmetry
solved: valid-but-uninstalled passes, named-but-nonexistent fails.

### `scripts/stack.test.mjs` — `const dir = mkdtempSync(join(tmpdir(), "afk-manifest-"));`

The manifest and resolveSkill must not disagree about what counts, or the
guard passes a name lint then calls dead. Same three-layout walk, same
disable-model-invocation filter.

### `scripts/stack.test.mjs` — `const previous = {`

react-doctor is installed nowhere here. A partner regenerating must not
delete the entry and the provenance line that is the only evidence for it.

### `scripts/stack.test.mjs` — `const dir = project({ files: ["main.swift"] });`

A prose line above the block is not pasted; a `#` line inside it is. These
are the only part of coduo-afk Phase S.3 the runner does not already
document at the code that implements it — "singleton" appears nowhere in
scripts/, and the `baselineChecks ?? defaultChecks` reads carry no
explanation of the three-gate semantics.

### `scripts/stack.test.mjs` — `const swift = project({ files: ["Package.swift"] });`

They are about keys this proposal does not write, so they cannot be
attached to the node-project branch.

### `scripts/stack.test.mjs` — `const suggestRepo = (skills, { config = "", ignore = null } = {}) => {`

--- `afk stack suggest` ----------------------------------------------------

The property worth defending: a proposal never contains a name a lane cannot
load. Jev scores FIT and is silent about reachability, so the resolver runs
BEFORE any question is written — the ordering these tests pin. Everything
except `askJev` is exercised with no key and no socket.

### `scripts/stack.test.mjs` — `const ids = Object.keys(Object.assign({}, ...candidates.map(suggestQuestions)));`

The ordering itself: no question exists for a name the resolver refused.

### `scripts/stack.test.mjs` — `assert.equal(names.includes("blast-radius"), false);`

Both directions: the bare name behind a qualified binding, and vice versa.

### `scripts/stack.test.mjs` — `const { candidates, dropped } = suggestCandidates(dir, {}, {`

The bug this pins: the ignore matched one spelling, the collapse then
promoted the bare twin, and the skill a human had just rejected came
straight back in the next proposal.

### `scripts/stack.test.mjs` — `assert.equal(a.some((id) => b.includes(id)), false);`

questionId folds `:` and `-` to `_`, so without the index these two share
every id and trade answers inside a chunk.

### `scripts/stack.test.mjs` — `assert.deepEqual(SUGGEST_ROLES.includes("supervisor"), false);`

The fail direction AGENTS.md asks for. A hand-written role list that no
longer matches roles.mjs made `ROLES[name]?.permissions?.denySkills ?? []`
yield [], so `herdr` would have reached a proposal with nothing said.

### `scripts/stack.test.mjs` — `assert.match(withHosts.lane_limits, /api\.github\.com, eu\.infisical\.com/);`

Every role's hosts, de-duplicated — the same union the runner renders as
sandbox.network.allowedDomains.

### `scripts/stack.test.mjs` — `assert.match(suggestState(dir, { roles: { verifier: {} } }).lane_limits, /no network access at all/);`

A repo that declares none has NO network, which is the stronger statement.

### `scripts/stack.test.mjs` — `const found = unloadablePlugins(dir);`

Contains, not equals: enabledPluginKeys unions the repo's settings with
the USER's, so this machine's own enablements are legitimately in the
list and a deepEqual here would pass only on the author's laptop.

### `scripts/stack.test.mjs` — `const result = spawnSync(process.execPath, [join(import.meta.dirname, "stack.mjs"), "lint"],`

It fails the command: an enablement that does nothing is the silent half
of exactly what lint exists to end.

### `scripts/stack.test.mjs` — `const CONFIG_WITH_COMMENTS = '# Top comment that must survive.`

--- `afk stack suggest --write` --------------------------------------------

The property worth defending: the merge is a set union into `offer` and
nothing else in the file moves. These configs are two hundred lines of
comments recording why each check and host is there, and a YAML round-trip
would return a correct file with every one of them gone.

### `scripts/stack.test.mjs` — `assert.equal((text.match(/apple-hig/g) ?? []).length, 1);`

apple-hig was already there: a set union adds it once, not twice.

### `scripts/stack.test.mjs` — `const stripOffer = (s) => s.split("\n")`

Nothing but the two offer lines moved.
