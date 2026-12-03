# Prompt templates, their guards and the skills join

Decisions behind the prompt template loader, the override guards and the `roles:` skills join, moved from the comments in `scripts/prompts.test.mjs`. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/prompts.test.mjs` — `import { test } from "node:test";`

scripts/prompts.test.mjs — the prompt template loader and its two guards.

The failures these prevent are both silent-at-write-time and expensive at
read-time: an override that a project never actually gets, and an override
that strips the one instruction the output parser depends on.

### `scripts/prompts.test.mjs` — `assert.equal(render("x{{missing}}y", {}), "xy");`

A prompt that says `{{ledgerNotes}}` to an agent is worse than one that
says nothing: the agent tries to interpret it.

### `scripts/prompts.test.mjs` — `const template = "head\n{{#extra}}\n\n{{extra}}\n{{/extra}}\n\ntail";`

The markers sit on their own lines and vanish with the section, so the
blank line that separates a block from its neighbour is written INSIDE the
body. That is the convention every shipped template follows.

### `scripts/prompts.test.mjs` — `assert.equal(render(template, { extra: [] }), "head\n\ntail");`

An empty list is absent, so a role with no skills gets no empty heading.

### `scripts/prompts.test.mjs` — `const out = render("{{note}}", { note: "{{#evil}}dropped{{/evil}}" });`

A ledger note or a human's custom instruction is free-form text from
outside the runner. If placeholders were filled first, a note containing
`{{#x}}` would be read as template markup on the second pass.

### `scripts/prompts.test.mjs` — `const dir = project({ "verifier.md": "Review the branch. Emit some JSON somewhere." });`

verifier.mjs and supervisor.mjs both parse the LAST fenced `json` block.
Without this, the override is accepted, the run proceeds, and the failure
arrives minutes later as an unparseable report with no cause attached.

### `scripts/prompts.test.mjs` — `const dir = project({ "implementer.md": "Build {{task.id}}. No phase walk here." });`

Not a re-declared pattern: this goes through implementerPrompt, so it fails
if the guard is ever detached from the role that needs it. Under the
`direct` runtime the prompt file is the only place a lane hears its phase
walk — herdr's pointer prompt does not exist there.

### `scripts/prompts.test.mjs` — `const dir = project({ "implementer.md": "Build {{task.id}}. Phases: {{phases}}." });`

The guard is on the mark, not on the sentence: a project may reword the
prose around it however it likes.

### `scripts/prompts.test.mjs` — `const requires = [{ pattern: /LAST thing in your final message/, why: "the parser needs it last" }];`

The guard is only worth having if the default it defends passes it.

### `scripts/prompts.test.mjs` — `test("a role with no configured skills gets no skills paragraph at all", () => {`

---------------------------------------------------------------------------
The skills join: .afk-setup/config.yaml `roles:` → the prompt's {{skills}}
---------------------------------------------------------------------------

### `scripts/prompts.test.mjs` — `assert.equal(skillsFor({}, "implementer"), null);`

Not an empty heading: a prompt that says "these skills are installed:"
and then nothing reads as a bug to the agent.

### `scripts/prompts.test.mjs` — `const text = skillsFor(`

The whole point of two lists: `implement` is not optional, a design skill
on a backend ticket is. One list would force one register for both.

### `scripts/prompts.test.mjs` — `assert.ok(prompt.indexOf("Builder rules:") < prompt.indexOf("shadcn"));`

Still after the builder rules, and still before the sentence that says
those rules win. That order is what keeps injected context inert.

### `scripts/prompts.test.mjs` — `assert.throws(`

`herdr` lets an agent start sibling agents in other panes, which breaks
one-ticket-one-agent. The deny rule is rendered into the agent's own
settings, so a grant here would only ever produce a skill that fails to
load — silently, mid-run.

### `scripts/prompts.test.mjs` — `assert.match(skillsFor({ roles: { supervisor: { offer: ["herdr"] } } }, "supervisor"), /herdr/);`

The supervisor is the one role that keeps it, so the same config is legal there.

### `scripts/prompts.test.mjs` — `assert.throws(() => skillsFor({ roles: { implementor: {} } }, "implementor"), /Unknown role/);`

A typo in a hand-edited config would otherwise mean "no skills", silently.

### `scripts/prompts.test.mjs` — `const dir = project({ "implementer.md": "{{#a}}A{{#b}}B{{/b}}{{/a}}" });`

The renderer is single-pass, so the inner markup would survive into the
text an agent reads. Silent, and it looks like a prompt-authoring bug.

### `scripts/prompts.test.mjs` — `assert.equal(render("{{#n}}n={{n}}{{/n}}", { n: 0 }), "n=0");`

`isBlank`, not truthiness. A role with no skills must get no heading; a
legitimate 0 must still print.

### `scripts/prompts.test.mjs` — `const rendered = (role, values = {}) => rolePrompt(roleFor(role), {}, values);`

---------------------------------------------------------------------------
Lessons: a repeat finding is a rule's gap, an edit to a rule is a loosening
---------------------------------------------------------------------------

### `scripts/prompts.test.mjs` — `const prompt = rendered("verifier");`

A lesson rule that a later diff quietly weakens stops catching the thing it
was written for, and every gate stays green. The verifier is the only
reader that sees the diff, so the rule has to be in its prompt.

### `scripts/prompts.test.mjs` — `const prompt = rendered("verifier");`

Two halves of one instruction: without the first the review re-litigates
what the linter already holds; without the second a repeat is dropped as
"the lint covers it" when the lint demonstrably did not.

### `scripts/prompts.test.mjs` — `const prompt = rendered("verifier");`

verifier.mjs validates `axis` against the three values the rules list; a
fourth would be discarded by the parser.
