import { checkFailed } from "./lib.mjs";

const SCANNER = /\b(gitleaks|betterleaks|trufflehog|detect-secrets|secretlint|ggshield|git[- ]secrets)\b/i;
const SCAN_THEN_SECRET = /(scan|check|lint|detect|find|audit|no)(ning)?([-_:./ ]?(for|the|leaked|staged))*[-_:./ ]?secrets?(?![a-z])/i;
const SECRET_THEN_SCAN = /secrets?[-_:./ ]?(scan|check|lint|detect|audit|leak)/i;
const NAMES_A_SCAN = [SCANNER, SCAN_THEN_SECRET, SECRET_THEN_SCAN];

const FINDING_IN_OUTPUT = [
  /\bleaks found: [1-9]/i,
  /\bfound (un)?verified result/i,
  /potential secrets? about to be committed/i,
  /@secretlint\/secretlint-rule/i,
  /matched one or more prohibited patterns/i,
  /\b[1-9]\d* incidents? (has|have) been found/i,
];

const matchesAny = (patterns, text) => patterns.some((pattern) => pattern.test(String(text ?? "")));

export const isSecretScan = (command) => matchesAny(NAMES_A_SCAN, command);

const failedOnASecret = (check) =>
  checkFailed(check) && (isSecretScan(check.command) || matchesAny(FINDING_IN_OUTPUT, check.output));

const passed = (checks, command) => checks.some((check) => check.command === command && !check.skipped && !checkFailed(check));

export const unpassedSecretScan = (checks, inherited = null) => {
  const ran = checks ?? [];
  const failed = ran.find(failedOnASecret);
  if (failed) return failed.command;
  return inherited && !passed(ran, inherited) ? inherited : null;
};
