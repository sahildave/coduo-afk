import { baselineExcerpt } from "./lib.mjs";

export const exitWords = (result, timeoutMs) =>
  result?.timedOut ? `timed out after ${timeoutMs / 1000}s`
    : result?.signal ? `killed by ${result.signal}`
    : Number.isInteger(result?.status) ? `exit ${result.status}`
    : null;

export const baselineFailures = (gate) =>
  gate.ok ? [] : gate.failures ?? [{ command: gate.command, result: gate.result }];

const headline = ({ command, result }, timeoutMs) => {
  if (result?.timedOut) return `AUTO: baseline check ${exitWords(result, timeoutMs)} (baselineTimeoutMs): ${command}`;
  const exit = exitWords(result, timeoutMs);
  return `AUTO: baseline check failed before scheduling: ${command}${exit ? ` — ${exit}` : ""}`;
};

const section = ({ command, result }) => {
  const { failures, tail } = baselineExcerpt(`${result?.stdout ?? ""}${result?.stderr ?? ""}`);
  return [
    `--- ${command}`,
    ...(failures.length ? ["failing tests and errors:", ...failures] : []),
    ...(tail.length ? ["last lines:", ...tail] : ["(no output)"]),
  ];
};

export const renderRedBaseline = ({ gate, headSha, timeoutMs }) => {
  const failures = baselineFailures(gate);
  const total = Math.max(gate.ran?.length ?? 0, failures.length);
  return [
    `AUTO: baseline red — ${failures.length} of ${total} check(s) failed at ${String(headSha).slice(0, 12)}; no builders were spawned.`,
    ...failures.map((failure) => headline(failure, timeoutMs)),
    ...failures.flatMap(section),
  ].join("\n");
};
