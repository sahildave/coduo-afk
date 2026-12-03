# `afk notify`: what only a human can check

Why `scripts/notify-test.mjs` exists and how it sends its notifications, moved out of its comments. Each entry names the code line the comment sat on, followed by the comment's own words.


### `scripts/notify-test.mjs` — `import { isMainModule, notify, NOTIFY_LEVELS } from "./lib.mjs";`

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

### `scripts/notify-test.mjs` — `import { laneClick } from "./runtime-herdr.mjs";`

The LANE click, not a hand-rolled one: it is the half that fails silently (a
dead `-execute` and an inert notification look identical), so the tool that
exists to be clicked must send exactly what a blocked lane sends.

### `scripts/notify-test.mjs` — `(after) execute,`

Deliberately NOT grouped: the point is to see them side by side.
