# 0401 Agent roles: permission profiles

This records why each role's permission profile in `scripts/roles.mjs` is shaped the way it is: the deny lists, sandboxes, network grants, gate rules, skill denies and the Codex tiers. Each entry names the line of code it explains, followed by the words that sat above it.

### `scripts/roles.mjs`: `const SUBAGENT_DENY = ['Task'];`

Sub-agents, denied to every role that runs unattended against a deadline.

Measured on epic #23: a builder finished writing its file in the first few
minutes, delegated `node afk.mjs selftest` to a sub-agent via `Task`, and then
sat on "Waiting for task" for 14m53s until the agent deadline killed it —
twice, identically, losing the epic. The check itself takes 27 seconds in that
same worktree; the delegation was the whole cost.

It is also the same rule `denySkills: ['herdr']` already encodes for the same
reason: one ticket, one agent, one sealed worktree. A sub-agent is invisible
to every timeout, token counter and permission profile the runner maintains,
so a lane that spawns one is running work the runner cannot see, cannot cap,
and cannot kill.

### `scripts/roles.mjs`: `const CREDENTIAL_DENY = [`

Credential paths no agent has any business reading, whatever else it may do.

### `scripts/roles.mjs`: `const CREDENTIAL_DENY = [`

Not `~/.infisical`: Claude Code merges `Read(...)` denies into the sandbox's
`filesystem.denyRead`, and a sandboxed `infisical run` with no network serves
secrets from the backup there. Read-denied it fails "No valid login session
found", and every Infisical-wrapped check in a lane or verifier goes red.
`~/.npmrc` read-denied only makes pnpm warn; npm and pnpm still run.

### `scripts/roles.mjs`: `const HOME_EDIT_DENY = [`

Edit-tool denies for the two roles that run under `--dangerously-skip-permissions`.
Bypass removes the layer that refused an out-of-directory `Write`, and the
sandbox never covered `Write`/`Edit` (docs/permissions.md gotcha 6), so these
rules are the only thing between a lane and the operator's home config. Lanes
wrote `~/.claude/projects/*/memory/` in the 2026-08 transcript audit. An
`Edit(...)` deny also covers `Write`, shell `>`/`>>` redirects and `tee`
targets, and holds in bypass mode. Claude Code also merges these into a
rendered sandbox's `filesystem.denyWrite`; nothing sandboxed in a lane writes
there, and the sandbox's allowWrite already leaves all five out.

### `scripts/roles.mjs`: `export const PROJECT_ROOT_GUARD = fileURLToPath(new URL('./project-root-guard.mjs', import.meta.url));`

A builder in its own lane edited the MAIN checkout twice (atlas-workspace task
309, voice-studio task 115), so the implementer's file tools are refused the
whole project root (`permissions.guardProjectRoot`). Nothing a lane must write
lives there: its report is `.afk-report.json` in the lane, its checklist is
under `/tmp`, and `.afk/runs/<task>/` is only READ by it.

A PreToolUse hook, not an `Edit(<root>/**)` deny: Claude Code merges Edit
denies into the sandbox's `denyWrite`, which beats the sandbox's grant of the
shared `<root>/.git` and broke `git add`/`stash`/`checkout` in every linked
worktree lane (`index.lock: Operation not permitted`). Hook decisions do not
reach the sandbox. Sandboxed Bash (herdr lanes) is kept out of the root by
allowWrite; under `--runtime=direct` no sandbox is rendered.
The lanes directory and the lane's own worktree go to the hook too: the own
lane is allowed (even when AFK_WORKTREE_ROOT puts it inside the project), and
every other path under the lanes directory is a sibling and refused. The lane
is fixed here at render time rather than read from the agent's cwd, which
follows every `cd`. Rendered without a lane, the hook refuses every lane.

### `scripts/roles.mjs`: `const DESTRUCTIVE_DENY = [`

Commands that destroy a SHARED resource, denied to every role.

The verifier's cap is its working directory — a disposable checkout nothing
reads back. That holds for files and holds for nothing else. A local
Postgres, a Docker volume, a simulator's data, the developer's own Supabase
stack: none of them live in the cwd, so none of them are protected by it,
and a gate that resets one resets the real thing.

This nearly happened. Every atlas-central closeout reports `pnpm run test:db`
failing because `supabase db reset` could not start a local stack, and the
proposed fix for that class of failure is to give the reviewer network access
(see `sandbox.network` below). Network access does not make `db reset`
safe — it makes it SUCCEED. Whoever grants the network must not thereby also
grant the reset, so the two land together and this half is not optional.

Deny rules outrank allow rules in Claude Code, so a `roles.<name>.gates`
entry cannot re-enable any of these — which is the point: `test:db` may be a
declared gate and still must not be able to drop a database.

### `scripts/roles.mjs`: `denySkills: ['herdr'],`

The herdr skill lets an agent start sibling agents in other panes,
which would break "one ticket, one agent, one sealed worktree" —
and none of the runner's filesystem protections would notice.
docs/notifications-and-agent-scope.md §2, roles table.

### `scripts/roles.mjs`: `sandbox: { allowWrite: [CWD, '/tmp', '/private/tmp', '/var/tmp'] },`

bypassPermissions stays; the sandbox is what actually caps it.

### `scripts/roles.mjs`: `deny: [...CREDENTIAL_DENY, ...SUBAGENT_DENY, ...HOME_EDIT_DENY],`

Not the project root: merging there is its job.

### `scripts/roles.mjs`: `sandbox: null,`

The integrator runs at the project root, where `.claude/` belongs to
the project, not the runner. It gets no sandbox profile for the same
reason it gets no preflight file: the runner must not overwrite a
project's own settings. Its permission profile therefore travels with
the invocation (`settingsArg`), not with a file on disk.

### `scripts/roles.mjs`: `deny: [`

Read-only is enforced here, not promised in the prompt. Three layers,
because each one alone has a hole: the sandbox stops writes the tools
do not mediate, the tool denials stop the tools, and `bypassPermissions:
false` (applied in plan-review.mjs) means the role never gets
`--dangerously-skip-permissions` in the first place —
docs/epic-schema.md: "Only `implementer` and `integrator` need" it.
Bash is denied outright: this role is given the epic and the child
issues in its prompt and has no reason to run a command, and Bash is
the one read tool that can write.

### `scripts/roles.mjs`: `denySkills: ['herdr'],`

docs/notifications-and-agent-scope.md, roles table: no non-supervisor
role gets herdr. This one "runs before any pane exists".

### `scripts/roles.mjs`: `sandbox: { allowWrite: [] },`

An empty allowWrite is deliberate, and it is also NOT what makes this
role read-only. Measured live 2026-08-18 (docs/findings.md 3.2):
`allowWrite` is an allow-list that only WIDENS, so `[]` adds nothing
rather than forbidding everything, and Claude Code's default grant of
the session's working directory stands underneath it. With the deny
list removed, this role wrote straight into the repo root. What holds
here is `deny` — and specifically the `Bash` entry, without which the
Write denial is walked around by a shell redirect.

### `scripts/roles.mjs`: `bypassPermissions: false,`

Only implementer and integrator need to edit files, so only they get
bypass mode (docs/epic-schema.md). Declared on the record, not applied
in plan-review.mjs, so `roleAgent` is the single place that reads it.

### `scripts/roles.mjs`: `deny: [`

Read-only rests on three caps, and the first of them is the CWD, not
the sandbox payload (docs/findings.md 3.2):

  1. WHERE IT RUNS. `sandbox.allowWrite` only ever widens, so omitting
     CWD here does not deny CWD — Claude Code grants the agent's own
     working directory underneath any payload, and this role wrote the
     repository root live through a Bash redirect while every editing
     tool was denied. What closes that is `scripts/worktree.mjs`
     `roleCwd`: the verifier now runs in a disposable detached checkout
     of the branch it reviews, so the default grant lands on a copy
     nothing reads back and the project falls outside every allowWrite
     entry the sandbox does enforce.
  2. the deny rules refuse the editing tools and the Git/gh verbs that
     would move a ref or write to the issue. Real, but tool-shaped: a
     shell redirect is not a command name, so no allowlist of Bash
     verbs would have closed 1 — which is why 1 is solved by cwd.
  3. `bypassPermissions: false` keeps `--dangerously-skip-permissions`
     off the command line entirely (scripts/verifier.mjs reads it;
     `roleAgent` deliberately does not, so the two roles that existed
     before this one keep their byte-identical invocation).

Do not "fix" anything here by widening the sandbox; the cap is the
point, and the cwd is the lever.

docs/epic-schema.md, "Rejected: librarian": the verifier gates the epic
and a gate that can write to the thing it gates is honor-system. The
runner writes the report to the issue and PR; this role never does.

### `scripts/roles.mjs`: `...DESTRUCTIVE_DENY,`

Network access (below) turns several of these from "fails to run" into
"runs and destroys the developer's local stack". See DESTRUCTIVE_DENY.

### `scripts/roles.mjs`: `sandbox: { allowWrite: ['/tmp', '/private/tmp', '/var/tmp'] },`

No CWD entry, on purpose. The implicit grant of the agent's own cwd is
the whole write budget this role gets, and that cwd is a throwaway
checkout — see the note above. Naming CWD here would grant nothing new
and would read as if the project root were meant to be writable.

### `scripts/roles.mjs`: `network: [],`

No host by default. A project that wants its build gates to actually
run in the review sandbox names the hosts in
`roles.verifier.network`, and gets DESTRUCTIVE_DENY with them — see
`networkRules`. The empty default keeps every existing project's
invocation byte-identical.

### `scripts/roles.mjs`: `deny: [`

Unlike the verifier this role MUST write, so the cwd cannot be the cap
— its whole output is a commit on the branch the epic just merged. The
cap is therefore the deny list, and what it denies is everything that
would let this pass leave the local branch or speak for the runner:

  push/merge     it must not land its own fixes anywhere
  checkout/reset it must not move off the branch it was pointed at, or
                 rewrite the merges it is standing on
  gh pr/issue    the runner posts. A fixer that could comment could
                 report a fix it did not make, and the comment is the
                 only thing a human reads before merging.

`git commit` and `git add` are deliberately NOT denied: a fix that is
not committed is a dirty tree the next command refuses.

### `scripts/roles.mjs`: `...SUBAGENT_DENY,`

Same deadline, same trap — and this role runs the project's checks
too, which is exactly what the builder delegated away.

### `scripts/roles.mjs`: `deny: [`

The cwd IS the cap, exactly as it is for the verifier and for the same
reason (docs/findings.md 3.2): Claude Code grants the agent's own
working directory unconditionally and `allowWrite` only ever widens, so
the only reliable way to bound where a role writes is to stand it
somewhere harmless. Here that is the reflections folder itself — the one
directory this role is supposed to write — and the project it just read
is outside every entry below.

Reads are not capped, and must not be: the whole job is reading the
run's artifacts by absolute path.

### `scripts/roles.mjs`: `requiredSkills: ['herdr'],`

Reading panes is its job (see `denySkills: []` below), so the skill trim
must keep `herdr` on even when the project's `roles:` lists say nothing.

### `scripts/roles.mjs`: `deny: [`

Read-only, by the same caps as the verifier — including the cwd cap
that carries the weight: `Bash` is allowed here by necessity and a
shell redirect is not a command name, so the project root is kept out
of reach by running this role in a scratch directory instead
(scripts/worktree.mjs `roleCwd`, docs/findings.md 3.2). Plus two
denials specific to this role, which are the whole authority split
expressed as permissions:

  `Bash(afk:*)` / `Bash(node afk.mjs:*)` — docs/epic-schema.md says the
  supervisor "acts through the same `afk` commands a human would". It
  proposes them; scripts/supervisor.mjs renders the allowlisted ones to
  argv and the RUNNER spawns them. The LLM never executes an action, so
  a hallucinated `afk reset` cannot reach a shell.

  the mutating `herdr` verbs — see `denySkills` below.

### `scripts/roles.mjs`: `'Bash(herdr agent:*)', 'Bash(herdr worktree:*)',`

The read verbs stay: reading a pane is the point. These five are the
ones scripts/runtime-herdr.mjs itself uses to MUTATE the pane layout,
and a supervisor that closes a workspace or sends keys to a lane has
stopped supervising and started scheduling.

### `scripts/roles.mjs`: `denySkills: [],`

THE ONE ROLE THAT KEEPS THE HERDR SKILL.
docs/notifications-and-agent-scope.md, roles table: implementer no,
integrator no, plan-reviewer no, verifier no, `supervisor` **yes** —
"Reading panes is how it answers 'what is 207 doing'". An empty list is
therefore deliberate and is asserted by a test, so a later sweep that
adds 'herdr' to every role for symmetry fails loudly instead of quietly
blinding this one. The escape the deny list closes for lane roles —
starting a sibling agent — is closed here by `Bash(herdr agent:*)`
above instead, because this role has no lane to escape from.

### `scripts/roles.mjs`: `bypassPermissions: false,`

Bash is allowed, unlike plan-reviewer's. This role's whole input is
logs, run state and panes, all of which are read with a command.

### `scripts/roles.mjs`: `sandbox: { allowWrite: ['/tmp', '/private/tmp', '/var/tmp'] },`

No CWD entry: the implicit cwd grant is the whole write budget, and
that cwd is a scratch directory outside the project. `.afk/supervisor/`
is written by the RUNNER around the agent, never by the agent — same
split as the verifier's report, and now enforced by where it runs.

### `scripts/roles.mjs`: `export const skillDenyRules = (role) =>`

Skills go through the same permission system as any other tool. Both forms
are needed: `Skill(herdr)` matches a bare invocation, `Skill(herdr *)` one
carrying arguments. Verified 2026-08-18 (docs/notifications-and-agent-scope.md).

### `scripts/roles.mjs`: `export const gateRules = (config, roleName) => {`

The project's declared gate commands for a role, from `roles.<name>.gates`
in `.afk-setup/config.yaml`, rendered as the two settings that let them run
under `-p`.

A read-only role runs `--permission-mode default` with no one to answer a
prompt, so any command the sandbox cannot hold — `xcodebuild` writing
DerivedData, `xcrun simctl` talking to CoreSimulator — falls through to the
permission flow and is denied. That is how epic #391's verifier ran zero of
six gates. Each listed command becomes:

  - `sandbox.excludedCommands` entries, so it runs outside the sandbox at all;
  - a `Bash(<command>:*)` allow rule, so it is auto-approved once there.

Only the listed prefix is allowed. `xcrun simctl` leaves `xcrun git push`
unsandboxed AND unallowed, which under `-p` is a denial. Deny rules outrank
allow rules in Claude Code, so a gate cannot re-enable a denied verb either.

### `scripts/roles.mjs`: `export const networkRules = (config, roleName, role = null) => {`

The hosts a role may reach, from `roles.<name>.network` in
`.afk-setup/config.yaml`, unioned with the role's own default.

Opt-in by host, never a blanket grant. Measured across seven closeouts on
2026-09-18, network denial accounted for four of roughly fifteen skipped
gates — SPM resolution (`CONNECT 403` on github.com), `next/font` reaching
fonts.googleapis.com, and infisical's `eu.infisical.com`. The other eleven
were FILESYSTEM failures (a `node_modules` symlink outside the writable
roots, `../.atlas-target`, `~/.supabase`) and no amount of network fixes
them, so this is a partial remedy and is documented as one.

An allowlist rather than `network: true` for the obvious reason and one less
obvious one: the verifier reads a branch that agents wrote, so its prompt and
its diff are attacker-influenced in the ordinary prompt-injection sense. A
reviewer with unrestricted egress and the repository in its context is an
exfiltration path; a reviewer that may reach the package registries its build
needs is not.

`gh` stays denied and is deliberately NOT in any default list. The epic and
every child issue are reproduced verbatim in the verifier's own prompt
(prompts/verifier.md), so the Spec axis has the spec without a network call —
and a reviewer that can reach the GitHub API is one `gh pr review` away from
writing to the thing it gates, which is the property docs/epic-schema.md's
"Rejected: librarian" exists to protect.

### `scripts/roles.mjs`: `export const preflightSettings = (role, cwd, config = null) => {`

The settings file the runner owns inside a worktree it created. Highest
precedence scope, so it beats user-level skills and settings.

### `scripts/roles.mjs`: `...(network.length ? { network: { allowedDomains: network } } : {}),`

Absent when no host is allowed, so a role that was never granted
egress renders byte-identically to before this existed.
`network.allowedDomains` is the real key — verified against the
installed Claude Code 2.1.278 binary, which also carries
`deniedDomains`, `allowUnixSockets` and `allowLocalBinding`. An
earlier cut of this wrote `network.allow`, which is not a key the
runtime reads: the payload would have been accepted in silence
and every gate would have stayed exactly as denied as before,
with a config line claiming otherwise.

### `scripts/roles.mjs`: `let hostInventoryMemo = null;`

The part of the profile that must hold wherever the role runs, including in
a directory whose `.claude/` the runner does not own. `claude --settings`
takes a JSON string; deny rules union across scopes, so passing this
alongside a preflight file is safe and additive.

It also carries the context trim (scripts/lane-context.mjs): auto-memory off,
and every plugin and loose skill the role's `roles:` lists do not name
switched off. `inventory` is what this host would load; read once per process
unless a test hands one in.

`AFK_CONTEXT_HOME`, when set, is read as both the home directory and the
project root, so the self-test suite (afk.mjs points it at an empty
directory) never reads the operator's real ~/.claude.

### `scripts/roles.mjs`: `const sandbox = role.permissions.sandbox;`

A sandbox naming CWD can only be rendered where the cwd is known, which is
the preflight file inside a worktree the runner created. A cwd-free sandbox
— every read-only role — has no such worktree: it runs at the project root,
whose `.claude/` belongs to the project and which the runner must not
write. So its whole profile travels on the invocation instead, which is the
only way it reaches the role under `--runtime=direct`.

### `scripts/roles.mjs`: `const carried = role.pane === 'lane' || !sandbox ? (role.permissions.deny ?? []) : [];`

A lane role gets no preflight file under `--runtime=direct`, and a role with
no sandbox (the integrator) never gets one, so for both the invocation is
the only path their deny list has. Deny rules union across scopes, so a
herdr lane that has both carries the same rules twice, harmlessly.
`projectRoot` is the run's checkout, which the guard hook refuses the file
tools; the invocation is the one path that reaches the role on both runtimes.
`lane` is the role's own worktree, the one lane the guard lets it write.

### `scripts/roles.mjs`: `export const CODEX_ROLE_TIERS = {`

Codex has two tiers and every role sits in exactly one of them.

Sol at medium is the reviewing and merging half — plan-reviewer, integrator,
fixer, verifier, supervisor. Luna at max is the half that writes new prose or
new code from a ticket: implementer and reflector.

This table is the ONLY source of a Codex model. The `roles:` block in
.afk-setup/config.yaml carries Claude model names (`claude-fable-5` and
friends), because the same file serves both executables; under Codex those
values are ignored and a project that wants to move a role between tiers
writes `roles.<name>.codex.model` instead, which is validated.

A role missing from here refuses rather than inheriting a default: a new role
whose tier nobody chose is a model choice made by accident.

### `scripts/roles.mjs`: `export const codexSandbox = (role) => {`

The role's filesystem boundary as a Codex sandbox mode. The intent the Claude
permission profile carries maps cleanly: a role that names its own working
directory in `sandbox.allowWrite` is a writer and gets `workspace-write`; a
role whose sandbox never widens to CWD is a reviewer and is capped at
`read-only`. The integrator has no sandbox profile at all (it runs at the
project root, whose `.claude/` the runner must not write) and is a writer.
This mirrors `settingsArg`'s own CWD test, so the two renders of one profile
cannot drift.

### `scripts/roles.mjs`: `` ...codexOverrides(config?.roles?.[role.name]?.codex, `roles.${role.name}.codex`), ``

The project may move a role between tiers, but only through the
Codex-specific key, and only with a value that is a Codex model.

### `scripts/roles.mjs`: `...(role.permissions.bypassPermissions === false ? { bypassPermissions: false } : {}),`

Only the two roles that need to edit files get bypass mode. A role that
sets this explicitly to false never receives
`--dangerously-skip-permissions`; implementer and integrator set nothing
and so keep the invocation Lane F verified byte-identical.
