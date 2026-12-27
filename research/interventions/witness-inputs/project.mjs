import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isNestedCheckout, runGit } from '../../../src/adapters/pi/observations.mjs';

// Project just the root, base commit and names to be mirrored.
// The caller falls back to the stock observer on any unsupported layout.
export function project(cwd, timeoutMs, git = runGit) {
  let lines;
  try {
    lines = git(cwd, ['rev-parse', '--is-inside-work-tree', '--show-toplevel', 'HEAD'], timeoutMs).split('\n');
  } catch { return; }
  const [inside, root, head, end] = lines;
  if (inside !== 'true' || lines.length !== 4 || end !== '' || !/^[0-9a-f]{40}$/.test(head) ||
      !isAbsolute(root) || root.includes('\uFFFD') || outside(relative(root, cwd))) return;
  const raw = git(root, ['status', '--porcelain=v1', '-z', '-uall'], timeoutMs);
  const fields = raw.split('\0');
  if (fields.pop() !== '') throw Error('Incomplete status');
  const untracked = [];
  function validate(name) {
    if (!name || name.includes('\uFFFD') || name.length > 4096 ||
        outside(relative(root, resolve(root, name)))) throw Error('Unsupported status path');
  }
  for (let i = 0; i < fields.length; i++) {
    const xy = fields[i].slice(0, 2);
    const name = fields[i].slice(3);
    if (fields[i][2] !== ' ') throw Error('Unrecognized status');
    validate(name);
    if (xy === '??' && !isNestedCheckout(root, name)) untracked.push(name);
    if (/[RC]/.test(xy)) validate(fields[++i]);
  }
  return { root, git: { head_sha: head, dirty: fields.length > 0, untracked_files: untracked.sort() } };
}
function outside(name) {
  return name === '..' || name.startsWith('..' + sep) || isAbsolute(name);
}
