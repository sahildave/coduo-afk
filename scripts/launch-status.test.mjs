import test from "node:test";
import assert from "node:assert/strict";
import { deriveLaunchStatus } from "./launch-status.mjs";
import { readReleases } from "./gh-rest.mjs";
import { restRelease } from "./test-helpers.mjs";

const release = (tag, prerelease = false) => ({ tag, publishedAt: "2026-11-02T09:00:00Z", prerelease, draft: false });
const valueFor = (paths, ...releases) => deriveLaunchStatus({ releases: () => releases, paths }).value;

test("an app's folder matches its tag prefix at the root or under apps/, ignoring case and word separators", () => {
  const releases = [release("sticky-notes/v0.2.0", true), release("mico/v1.0.0")];
  for (const path of ["apps/StickyNotes/App.swift", "sticky-notes/App.swift", "apps/sticky_notes", "apps/StickyNotes/**"]) {
    assert.equal(valueFor([path], ...releases), "pre-launch", path);
  }
  for (const path of ["apps/StickyNotesWidget/App.swift", "tests/sticky-notes/a.swift", "apps/NewApp/App.swift", "**", "README.md"]) {
    assert.equal(valueFor([path], ...releases), "launched", path);
  }
});

test("no path known, or a path matching a launched app's nested prefix, takes the launched reading", () => {
  assert.equal(valueFor([], release("calendar/v0.1.0", true), release("mico/v1.0.0")), "launched");
  assert.equal(valueFor(["calendar/mac/a.swift"], release("calendar/v0.1.0", true), release("calendar/mac/v1.0.0")), "launched");
  assert.equal(valueFor(["docs/progress.md"], release("calendar/v0.1.0", true), release("mico/v1.0.0")), "launched");
});

test("a repository-wide release does not launch an app that has its own prefix", () => {
  const releases = [release("v3.0.0"), release("calendar/v0.1.0", true)];
  assert.equal(valueFor(["apps/calendar/a.swift"], ...releases), "pre-launch");
  assert.equal(valueFor(["src/a.js"], ...releases), "launched");
});

test("a full release behind a page of pre-releases is found, and an answer that is not a list of releases is an error", () => {
  const first = Array.from({ length: 100 }, (_, index) => restRelease(`v0.${index}.0`, "2026-11-01", { prerelease: true }));
  const paged = (command) => ({ status: 0, stderr: "", stdout: JSON.stringify(/[?&]page=1'/.test(command) ? first : [restRelease("v1.0.0", "2026-10-01")]) });
  assert.equal(deriveLaunchStatus({ releases: () => readReleases({ repo: "acme/app", exec: paged }) }).evidence, "release v1.0.0, 2026-10-01");
  for (const stdout of ['{"message":"nope"}', "[{}]", "<html>"]) {
    const exec = () => ({ status: 0, stderr: "", stdout });
    assert.equal(deriveLaunchStatus({ releases: () => readReleases({ repo: "acme/app", exec }) }).value, "launched", stdout);
  }
});
