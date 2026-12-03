import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  filesByTask,
  newUnusedExports,
  parseKnipReport,
  seamFiles,
  undeclaredWrites,
  untouchedAllowed,
} from "./reach.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (...parts) =>
  readFileSync(resolve(here, "fixtures", "atlas-workspace", ...parts), "utf8");
const json = (...parts) => JSON.parse(fixture(...parts));

test("seamFiles finds the five files two lanes of epic #654 both wrote", () => {
  const seams = seamFiles(fixture("epic-654", "git-log-name-only.txt"));
  assert.deepEqual(
    seams.map((entry) => entry.file).sort(),
    [
      "src/features/filters/components/FilterBar.test.tsx",
      "src/features/filters/components/FilterBar.tsx",
      "src/features/filters/components/FilterMenuGroups.test.tsx",
      "src/features/filters/components/FilterMenuPicker.tsx",
      "src/features/filters/components/FilterScopeSection.tsx",
    ],
  );
  for (const entry of seams) assert.deepEqual([...entry.tasks].sort(), ["657", "661"]);
});

test("seamFiles reports nothing for an epic whose two lanes shared no file", () => {
  assert.deepEqual(seamFiles(fixture("epic-625", "git-log-name-only.txt")), []);
});

test("seamFiles attributes nothing to a non-task commit", () => {
  const attributed = seamFiles(
    `${fixture("epic-654", "git-log-name-only.txt")}\ntask 657: second write\n\nlocales/en.json\n`,
  );
  const locales = attributed.find((entry) => entry.file === "locales/en.json");
  assert.equal(locales, undefined, "a closeout commit's file must not be charged to a lane");
  assert.deepEqual(
    attributed.find((entry) => entry.file === "src/domain/filter.ts"),
    undefined,
  );
  assert.ok(
    attributed.some((entry) => entry.file === "src/features/filters/components/FilterBar.tsx"),
  );
});

test("seamFiles reads a merge subject that follows a file block as a subject", () => {
  const log = [
    "task 627: The release runbook describes the path that actually runs",
    "",
    "scripts/prepare-release.js",
    "Merge task 626: Release scripts refuse what they cannot verify",
    "task 626: Release scripts refuse what they cannot verify",
    "",
    "scripts/prepare-release.js",
  ].join("\n");
  assert.deepEqual(seamFiles(log), [
    { file: "scripts/prepare-release.js", tasks: ["627", "626"] },
  ]);
});

test("filesByTask gives epic #625's two lanes the exact surface the log shows", () => {
  const byTask = filesByTask(fixture("epic-625", "git-log-name-only.txt"));
  assert.deepEqual([...byTask.keys()], ["627", "626"]);
  assert.deepEqual(byTask.get("626"), [
    "scripts/release/macos-signing-cert.sh",
    "scripts/release/release-local.sh",
    "scripts/release/updater-asset-name.mjs",
    "scripts/release/updater-asset-name.test.mjs",
  ]);
  assert.deepEqual(byTask.get("627"), [
    ".github/workflows/release.yml",
    "docs/developer/desktop-updates.md",
    "docs/developer/macos-signing.md",
    "docs/developer/releases.md",
    "scripts/prepare-release.js",
  ]);
  for (const files of byTask.values()) {
    assert.ok(!files.includes("docs/progress.md"), "runner bookkeeping charged to a lane");
  }
});

test("seamFiles is total on empty and on garbage", () => {
  assert.deepEqual(seamFiles(""), []);
  assert.deepEqual(seamFiles(null), []);
  assert.deepEqual(seamFiles("no commits here at all"), []);
});

test("undeclaredWrites reports nothing for a real lane that stayed in scope", () => {
  const verification = JSON.parse(
    readFileSync(
      resolve(here, "fixtures", "gitproj-demo", "epic-50", "runs", "45", "builder-1", "verification.json"),
      "utf8",
    ),
  );
  assert.deepEqual(verification.keptOutsideDeclaredPaths, [], "fixture drifted");
  assert.deepEqual(undeclaredWrites({ 45: verification }), []);
});

test("undeclaredWrites collects the lanes that kept an out-of-scope edit", () => {
  const verifications = {
    657: { keptOutsideDeclaredPaths: ["src/components/ui/dropdown-menu.tsx"] },
    658: { keptOutsideDeclaredPaths: [] },
    661: { keptOutsideDeclaredPaths: ["src/domain/filter.ts", "locales/en.json"] },
  };
  assert.deepEqual(undeclaredWrites(verifications), [
    { taskId: "657", paths: ["src/components/ui/dropdown-menu.tsx"] },
    { taskId: "661", paths: ["src/domain/filter.ts", "locales/en.json"] },
  ]);
});

test("undeclaredWrites is total on a missing field and a missing map", () => {
  assert.deepEqual(undeclaredWrites({ 12: {} }), []);
  assert.deepEqual(undeclaredWrites(null), []);
});

test("untouchedAllowed names the declared glob epic #654's lanes never used", () => {
  const changed = [
    "src/components/ui/dropdown-menu.tsx",
    "src/domain/filter.test.ts",
    "src/domain/filter.ts",
    "src/features/filters/components/ConceptIcon.tsx",
    "src/features/filters/components/FilterBar.tsx",
  ];
  assert.deepEqual(
    untouchedAllowed(
      ["src/features/filters/**", "src/domain/filter.ts", "src/features/board/**"],
      changed,
    ),
    ["src/features/board/**"],
  );
});

test("untouchedAllowed uses the runner's own glob semantics", () => {
  assert.deepEqual(untouchedAllowed(["src/*.ts"], ["src/features/a.ts"]), ["src/*.ts"]);
  assert.deepEqual(untouchedAllowed(["src/**"], ["src/features/a.ts"]), []);
});

test("untouchedAllowed is total on empty inputs", () => {
  assert.deepEqual(untouchedAllowed([], ["a.ts"]), []);
  assert.deepEqual(untouchedAllowed(null, null), []);
  assert.deepEqual(untouchedAllowed(["a.ts"], []), ["a.ts"]);
});

test("newUnusedExports finds the one export epic #654 added and nothing calls", () => {
  assert.deepEqual(
    newUnusedExports(json("epic-654", "knip-base.json"), json("epic-654", "knip-head.json")),
    [{ file: "src/features/shared/components/FieldGlyph.tsx", symbol: "FieldKindIcon" }],
  );
});

test("newUnusedExports is a ratchet, not a count", () => {
  const base = json("epic-654", "knip-base.json");
  assert.deepEqual(newUnusedExports(base, base), []);
  assert.deepEqual(newUnusedExports(base, { issues: [] }), []);
});

test("newUnusedExports counts an unused exported type beside an unused export", () => {
  const base = { issues: [] };
  const head = {
    issues: [
      {
        file: "src/features/billing/billing-view.ts",
        exports: [{ name: "NO_BILLING_VIEW", line: 115, col: 14, pos: 4763 }],
        types: [{ name: "BillingInterval", line: 106, col: 13, pos: 4216 }],
      },
    ],
  };
  assert.deepEqual(newUnusedExports(base, head), [
    { file: "src/features/billing/billing-view.ts", symbol: "BillingInterval" },
    { file: "src/features/billing/billing-view.ts", symbol: "NO_BILLING_VIEW" },
  ]);
});

test("newUnusedExports is total on absent payloads", () => {
  assert.deepEqual(newUnusedExports(null, null), []);
  assert.deepEqual(newUnusedExports(undefined, { issues: [{ file: "a.ts", exports: [{ name: "x" }] }] }), [
    { file: "a.ts", symbol: "x" },
  ]);
});

test("parseKnipReport skips the noise knip prints ahead of its report", () => {
  const noisy = `[stripe-catalog] No Stripe credentials\n${fixture("epic-654", "knip-head.json")}`;
  assert.deepEqual(
    newUnusedExports(json("epic-654", "knip-base.json"), parseKnipReport(noisy)),
    [{ file: "src/features/shared/components/FieldGlyph.tsx", symbol: "FieldKindIcon" }],
  );
});

test("parseKnipReport answers null rather than throwing", () => {
  assert.equal(parseKnipReport("Error: Cannot find module 'knip'"), null);
  assert.equal(parseKnipReport(""), null);
  assert.equal(parseKnipReport("noise {not json at all"), null);
  assert.equal(parseKnipReport(null), null);
});
