import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { root, runnerRoot } from "./lib.mjs";

export const defaultPromptPath = (role) => join(runnerRoot, "prompts", `${role}.md`);
export const overridePromptPath = (role, projectRoot) =>
  join(projectRoot, ".afk-setup", "prompts", `${role}.md`);

const SECTION = /\{\{#([\w.]+)\}\}\n?([\s\S]*?)\{\{\/\1\}\}\n?/g;
const PLACEHOLDER = /\{\{([\w.]+)\}\}/g;

const lookup = (values, path) =>
  path.split(".").reduce((node, key) => (node == null ? node : node[key]), values);

const isBlank = (value) =>
  value === null || value === undefined || value === false || value === ""
  || (Array.isArray(value) && value.length === 0);

export const render = (template, values = {}) =>
  String(template)
    .replace(SECTION, (_, name, body) => (isBlank(lookup(values, name)) ? "" : body))
    .replace(PLACEHOLDER, (_, name) => {
      const value = lookup(values, name);
      return isBlank(value) ? "" : String(value);
    });

export const findsNestedSection = (template) => {
  const marks = [...String(template).matchAll(/\{\{([#/])([\w.]+)\}\}/g)];
  let open = null;
  for (const [, kind, name] of marks) {
    if (kind === "#") {
      if (open) return { outer: open, inner: name };
      open = name;
    } else if (open === name) {
      open = null;
    }
  }
  return null;
};

export const loadPrompt = (role, projectRoot = root, requires = []) => {
  const override = overridePromptPath(role, projectRoot || root);
  const path = existsSync(override) ? override : defaultPromptPath(role);
  const template = readFileSync(path, "utf8");
  const nested = findsNestedSection(template);
  if (nested) {
    throw new Error(
      `${path} nests {{#${nested.inner}}} inside {{#${nested.outer}}}, which this renderer does not support.\n`
      + "  The inner markup would reach the agent as literal text. Flatten them into two sections.",
    );
  }
  for (const { pattern, why } of requires) {
    if (!pattern.test(template)) {
      throw new Error(
        `${path} is missing something the runner depends on: ${why}\n`
        + `  expected to match: ${pattern}\n`
        + `  Copy ${defaultPromptPath(role)} and re-apply your edit.`,
      );
    }
  }
  return template;
};

export const promptFor = (role, projectRoot, values, requires) =>
  render(loadPrompt(role, projectRoot, requires), values);
