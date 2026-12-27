import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureGitObservation, resolveInsideCheckout } from '../../../src/adapters/pi/observations.mjs';
import { RE_SHELL_REWRITE } from '../../../src/detectors/helpers.mjs';

export const arms = ['native', 'shell', 'status', 'full', 'fingerprint'];
const query = (cwd, ...args) => execFileSync('git', ['--no-optional-locks', ...args], {
  cwd, maxBuffer: 1024 * 1024, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
});

// Scope: regular files in a controlled checkout rooted at cwd. An incomplete
// measurement is unknown. Do not conclude that a partial view is unchanged.
function visible(cwd, base) {
  const tracked = query(cwd, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', base, '--');
  const other = query(cwd, 'ls-files', '--others', '--exclude-standard', '-z');
  const paths = new Set((tracked + other).split('\0').filter(Boolean));
  if (paths.size > 256) return null;
  const hash = createHash('sha256');
  let remaining = 2 * 1024 * 1024;
  for (const name of [...paths].sort()) {
    if (name.includes('\uFFFD')) return null;
    const resolved = resolveInsideCheckout(cwd, name, { literal: true });
    if (!resolved.ok || resolved.relPath !== name) return null;
    const file = join(cwd, name);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) {
      hash.update(JSON.stringify([name, 'deleted']));
      continue;
    }
    if (!stat.isFile() || stat.size > remaining) return null;
    const data = readFileSync(file);
    if (data.length !== stat.size) return null;
    remaining -= data.length;
    hash.update(JSON.stringify([name, stat.mode & 0o100, data.length])).update(data);
  }
  return hash.digest('hex');
}

export function sample(arm, cwd, base, batch) {
  if (arm === 'native' || arm === 'shell') {
    return batch.some(({ tool, command, ok }) => ok && (tool === 'edit' || tool === 'write' ||
      (arm === 'shell' && tool === 'bash' && RE_SHELL_REWRITE.test(command))));
  }
  if (arm === 'full') {
    const { git, missing } = captureGitObservation(cwd);
    return missing ? null : git.diff_sha256 ?? git.head_sha ?? null;
  }
  if (arm === 'status') return query(cwd, 'status', '--porcelain=v1', '--no-renames', '-z', '-uall');
  if (arm !== 'fingerprint') throw new Error('Unknown policy');
  return visible(cwd, base);
}
