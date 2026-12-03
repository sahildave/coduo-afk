import test from "node:test";
import assert from "node:assert/strict";
import { supervisorAdvice, supervisorRecord } from "./scheduler.mjs";

const AT = "2026-08-20T09:00:00Z";

const DECISION = {
  event: "integration_failed",
  classification: "conflict",
  confidence: "high",
  recommendation: "retry-clean",
  answer: "The tip has advanced past #23's base, so a fresh merge produces a real commit.",
  evidence: { taskId: "23" },
};

test("a decision worth acting on is recorded, and `leave` is not", () => {
  const record = supervisorRecord(DECISION, [{ argv: ["reset", "23"], why: "the base moved" }], { at: AT, taskLifecycle: "integration_failed" });
  assert.equal(record.taskId, "23");
  assert.equal(record.recommendation, "retry-clean");
  assert.deepEqual(record.proposals, [{ command: "afk reset 23", why: "the base moved" }]);
  assert.equal(supervisorRecord({ ...DECISION, recommendation: "leave" }, [], { at: AT }), null);
  assert.ok(supervisorRecord({ ...DECISION, recommendation: "leave", wake: true }, [], { at: AT }));
});

test("`afk status` shows the diagnosis and the command, marked advisory", () => {
  const state = {
    supervisor: supervisorRecord(DECISION, [{ argv: ["reset", "23"], why: "the base moved" }], { at: AT, taskLifecycle: "integration_failed" }),
    tasks: { 23: { lifecycle: "integration_failed" } },
  };
  const lines = supervisorAdvice(state);
  assert.match(lines[0], /integration_failed/);
  assert.match(lines[0], /retry-clean/);
  assert.match(lines[0], /tip has advanced/);
  assert.match(lines[1], /afk reset 23/);
  assert.match(lines[1], /advisory/);
});

test("advice the run has already answered is gone, not stale", () => {
  const state = {
    supervisor: supervisorRecord(DECISION, [], { at: AT, taskLifecycle: "integration_failed" }),
    tasks: { 23: { lifecycle: "passed" } },
  };
  assert.deepEqual(supervisorAdvice(state), []);
  assert.deepEqual(supervisorAdvice({ ...state, tasks: { 23: { lifecycle: "pending" } } }), []);
  assert.equal(supervisorAdvice({ ...state, tasks: { 23: { lifecycle: "integration_failed" } } }).length, 1);
  assert.deepEqual(supervisorAdvice({}), []);
});
