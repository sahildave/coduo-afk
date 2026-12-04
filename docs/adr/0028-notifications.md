# 0028: Notifications

Each entry is headed by the file and the line of code the comment sat on, followed by the comment's own words, moved here when the code comments were removed.

### `scripts/lib.mjs`: `export const NOTIFY_LEVELS = {`

Notification severity. The sender controls three things on macOS — the sound,
whether it pierces Do Not Disturb, and whether it replaces an earlier
notification — and this is where all three are decided.

It does NOT control banner-versus-alert persistence. "Stays on screen until
dismissed" is a per-app choice in System Settings → Notifications → (the
sending app) → Alerts, not a flag any sender can pass; `terminal-notifier
-help` has no timeout or style option. `afk notify` says so, because it is
the difference between a blocked lane you notice and one you scroll past.

`ignoreDnD` is the loudest thing that IS in the sender's gift, so the two
events a human has to act on — a lane blocked on a question, and a lane or
login that died — take it, and nothing else does.

### `scripts/lib.mjs`: `success: { sound: "Glass", ignoreDnD: false },`

There is deliberately no `info`. It existed for "a lane started", which is
news no human has to act on, and macOS gives a sender no way to deliver a
notification quietly — `-group` replaces the Notification Centre entry but
still shows a banner and still plays a sound. So the only way to stop a
six-lane epic interrupting twelve times was to not send it.

A lane passed, an epic closed.

### `scripts/lib.mjs`: `warn: { sound: "Basso", ignoreDnD: true },`

Something needs a human but nothing is broken: a gate, a stall.

### `scripts/lib.mjs`: `error: { sound: "Sosumi", ignoreDnD: true },`

Blocked on a question, a dead agent, an expired login. The run is stopped.

### `scripts/lib.mjs`: `export const NOTIFY_ONLY = new Set(`

Which events are still allowed to interrupt.

Severity was never the problem. Every event below `success` is already
"something stopped", so levelling them differently only changed the sound —
a six-lane run still produced a banner per lane per phase. The knob that
actually turns the volume down is WHICH events send at all, so that is what
this is: an allow-list of event names, not of levels.

Default: a lane blocked on a question, the run stopping at a human gate, and
the orchestrator itself dying on a fatal error (`orchestrator_fatal`, #144 —
four epics sat dead for up to 2h13m because nothing said so). All three mean
the run cannot continue until this human does something. Everything
else — a lane that failed, an agent that died, an expired login, a stall, an
epic that finished — is still logged, still in `afk status`, and no longer
interrupts.

That trade is real and worth saying out loud: with the default set, an
unattended run whose login expires at 2am dies silently. `AFK_NOTIFY_ONLY`
takes a comma-separated list, so a run you actually need to hear about can
widen it for that run only:

    AFK_NOTIFY_ONLY=lane_blocked,gate_reached,orchestrator_fatal,auth_expired,runner_stalled afk auto

Only DECLARED events are filtered. `notify()` called without a `kind` still
delivers — it is the renderer, and `afk notify` has to be able to fire
one of every severity regardless of policy.

### `scripts/lib.mjs`: `const deliver = ({ title, subtitle, message, level, sound, execute, activate, group }) => {`

Deliver one notification, now. No policy, no coalescing — those live in
`notify()` above this. This is only the renderer.

@returns {'terminal-notifier'|'osascript'|'failed'}

### `scripts/lib.mjs`: `if (activate) args.push("-activate", String(activate));`

Raising the app and running the command are independent branches inside
terminal-notifier's click handler (`userActivatedNotification:` calls
`activateAppWithBundleID:` then falls through to `executeShellCommand:`),
so both flags on one notification do both things, in that order.

### `scripts/lib.mjs`: `}`

Fall through to osascript; an absent binary is the expected case.

### `scripts/lib.mjs`: `const quote = (value) => JSON.stringify(String(value ?? ""));`

osascript takes one AppleScript string, so every field is embedded in it
and every quote in a field would end the string early.

### `scripts/lib.mjs`: `const coalesceMs = () => Number(process.env.AFK_NOTIFY_COALESCE_MS ?? 5_000);`

How long a declared event waits for company before it is delivered.

The policy allow-list decides WHICH events send; it cannot help with the
shape that actually produced the complaint — five lanes reaching a phase
boundary together, each correctly sending its own banner, and the supervisor
sending a second one about the same lane a moment later. Nothing there is a
repeat, so nothing dedupes it, and no notifier package changes it: they all
deliver the five calls the runner made.

So the runner stops making five calls. Declared events buffer for this long
and leave as ONE notification. 5s is chosen to be longer than the scheduler's
fan-out (lanes are dispatched in a loop, microseconds apart) and short enough
that a lone blocked lane is not noticeably late.

`AFK_NOTIFY_COALESCE_MS=0` restores one-banner-per-call. Read per call rather
than at import so a test can change it.

### `scripts/lib.mjs`: `const repeatMs = () => Number(process.env.AFK_NOTIFY_REPEAT_MS ?? 600_000);`

How long the SAME group stays quiet after it has been delivered.

This is the de-dupe that survives the coalescing window: a lane blocks and
says so, and 40s later the supervisor finishes judging that same lane and
wants to say it too. Both are correct, both are about ticket #207, and the
second one interrupts a human who is already looking. Sharing a group (the
ticket) makes them one event, and this window drops the follow-up.

An escalation is never dropped — a group last heard as `warn` that comes back
as `error` is new information. `AFK_NOTIFY_REPEAT_MS=0` disables the window.

### `scripts/lib.mjs`: `const pending = new Map();`

Pending declared events, keyed by the thing that makes two of them "the same".

### `scripts/lib.mjs`: `const delivered = new Map();`

group → { at, level } for the repeat window.

### `scripts/lib.mjs`: `const mergePending = (entries) => {`

The one thing a burst becomes: worst level, every subject named once.

### `scripts/lib.mjs`: `message: entries.map((entry) => entry.subtitle ?? entry.message).join(" · "),`

The subtitle of each ("#207 blocked") is the line a human scans for; the
detail of five events does not fit in one banner and the log has it.

### `scripts/lib.mjs`: `execute: executes.size === 1 ? (entries[0].execute ?? null) : null,`

A click can only land in one place, so it is attached only when every
event in the burst wanted the same one. Otherwise the banner raises the
terminal (`activate`) and the operator picks the lane themselves.

### `scripts/lib.mjs`: `export const flushNotifications = () => {`

Deliver whatever is buffered, now. Exported because the process can end
inside the coalescing window — a run whose last act is "gate reached" would
otherwise exit with the notification still in the buffer.

@returns {string|null} the path that delivered, or null if nothing was pending

### `scripts/lib.mjs`: `for (const [key, entry] of entries) delivered.set(key, { at: now, level: entry.level });`

Every subject that went out is marked, not just the merged banner's group,
so the repeat window still covers each ticket that was folded into it.

### `scripts/lib.mjs`: `export const resetNotifyState = () => {`

Test seam: forget what was delivered, so a repeat window cannot leak between tests.

### `scripts/lib.mjs`: `export const notify = ({`

One notification, clickable when there is somewhere to click to.

`osascript display notification` works and is inert: clicking it goes
nowhere, which is the wrong outcome for the one event that most needs a human
— a blocked lane. `terminal-notifier` supports `-execute`, so the click can
land the operator in the pane that is asking them a question.

Four rules, all of them about not making things worse than the inert
notification they replace:

 1. **`terminal-notifier` is optional.** It is a brew binary, not something a
    runner may assume. Absent, this falls back to `osascript`, which ships
    with macOS. The runner stays dependency-free. The fallback loses the
    click, the DnD override and the grouping; it keeps the sound.
 2. **`-execute` is attached only when a caller supplies one.** A
    `--runtime=direct` run has no workspace to focus, and a click that runs a
    failing command is worse than a click that does nothing.
 3. **`group` replaces rather than stacks.** A lane that reports twice should
    leave one notification, not two. Passing the task id as the group is what
    stops a long run burying the Notification Centre.
 4. **It never throws and never blocks the caller's outcome.** A notification
    that fails must not fail the run that was trying to report.

Not verified here, and worth checking once on a new machine: macOS grants
notification permission per app, so if `terminal-notifier` was never granted
it, delivery fails silently. `afk notify` fires one.

@param {object} args
@param {string} args.title the app-level line ("AFK runner — <repo>")
@param {string|null} args.subtitle the event ("#207 blocked")
@param {string} args.message the detail
@param {'success'|'warn'|'error'} args.level severity; picks the sound
@param {string|null} args.execute shell command to run when clicked
@param {string|null} args.activate bundle id of the app to raise when clicked;
  defaults to the app the runner was launched from
@param {string|null} args.group notifications sharing one replace each other
@param {string|null} args.kind the event name, checked against `NOTIFY_ONLY`;
  omitted means "unfiltered", which is what `afk notify` relies on
@returns {'terminal-notifier'|'osascript'|'failed'|'suppressed'|'coalesced'|'deduped'}
  which path delivered it, or why it did not go out on its own: `suppressed`
  is the NOTIFY_ONLY allow-list, `coalesced` is buffered and will leave with
  whatever else the next few seconds bring, `deduped` is a group that was
  already reported inside the repeat window

### `scripts/lib.mjs`: `activate = process.env.__CFBundleIdentifier ?? null,`

Every notification this runner sends means "come and look", so every one of
them raises the window on click — not just the lane notifications that also
have a pane to focus. `__CFBundleIdentifier` is the app macOS launched the
runner from (Terminal, iTerm, Ghostty), so this follows the operator's
terminal without being told which one it is. Absent under cron and launchd,
where there is no window worth raising and the notification stays inert.

### `scripts/lib.mjs`: `if (!kind || !(window > 0)) return deliver(payload);`

An UNDECLARED notification is `afk notify` and nothing else: it
exists to put a banner on screen right now and report which path did it, so
it never waits and is never merged with a lane's.

### `scripts/lib.mjs`: `const key = group ?? '${kind}:${subtitle ?? message}';`

What makes two events "the same thing": the group when there is one (the
ticket, for a lane), the event otherwise.

### `scripts/lib.mjs`: `pending.set(key, payload);`

Latest wins within the window. Two reports about one ticket are one banner
saying the newer thing, not two banners.

### `scripts/lib.mjs`: `flushTimer.unref?.();`

Never hold the process open for a banner...

### `scripts/lib.mjs`: `if (!exitHookInstalled) {`

...but never drop one either. An `exit` listener runs synchronously, and
`deliver` is spawnSync, so this is the one place a buffered notification
can still be sent after the runner has decided to stop.

### `scripts/notify-test.mjs`: `import { isMainModule, notify, NOTIFY_LEVELS } from "./lib.mjs";`

scripts/notify-test.mjs — `afk notify` fires one notification per severity
level and says which path delivered them.

This exists because of the requirements in
docs/notifications-and-agent-scope.md §1 that no test can cover:

 1. macOS grants notification permission per app, so if `terminal-notifier`
    was never granted it, delivery fails **silently** — the binary exits 0 and
    nothing appears. Nothing in the runner can detect that. A human looking at
    their screen can.
 2. A click that runs nothing is indistinguishable from a click that was
    never wired up. `-execute` runs under launchd's PATH, so only a human
    clicking one of these can confirm the lane actually comes to the front.
 3. Whether a notification STAYS on screen ("static") or slides away after a
    few seconds is a per-app setting in System Settings → Notifications, not
    a flag any sender can pass. `terminal-notifier -help` has no such option.
    For an unattended run, "Alerts" is the setting worth having: a blocked
    lane that vanished after five seconds is a lane you find an hour later.

Run it once on a new machine before relying on unattended runs.

### `scripts/notify-test.mjs`: `import { laneClick } from "./runtime-herdr.mjs";`

The LANE click, not a hand-rolled one: it is the half that fails silently (a
dead `-execute` and an inert notification look identical), so the tool that
exists to be clicked must send exactly what a blocked lane sends.

### `scripts/notify-test.mjs`: `(after) execute,`

Deliberately NOT grouped: the point is to see them side by side.
