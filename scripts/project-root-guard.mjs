#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const canonical = (path) => {
  let dir = resolve(path);
  const rest = [];
  for (;;) {
    try { return resolve(realpathSync(dir), ...rest); } catch {}
    const parent = dirname(dir);
    if (parent === dir) return resolve(path);
    rest.unshift(dir.slice(parent.length).replace(/^\//, ''));
    dir = parent;
  }
};
const under = (path, dir) => path === dir || path.startsWith(dir.endsWith('/') ? dir : `${dir}/`);

const [root, lanes, lane] = process.argv.slice(2);
const deny = (reason) => process.stdout.write(`${JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
})}\n`);
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  let event = {};
  try { event = JSON.parse(input); } catch {}
  const tool = event.tool_input ?? {};
  const target = tool.file_path ?? tool.notebook_path;
  if (!root || typeof target !== 'string' || !target) return;
  const path = canonical(resolve(event.cwd ?? process.cwd(), target));
  const own = lane ? canonical(lane) : null;
  if (own && under(path, own)) return;
  const fix = `A lane writes only its own worktree${own ? ` ${own}` : ''}; make this change there.`;
  const others = lanes ? canonical(lanes) : null;
  if (others && under(path, others)) return deny(`${path} is in another lane under ${others}. ${fix}`);
  const checkout = canonical(root);
  if (under(path, checkout)) deny(`${path} is inside the project's checkout ${checkout}. ${fix}`);
});
