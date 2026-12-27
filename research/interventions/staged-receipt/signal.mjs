import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureGitObservation } from '../../../src/adapters/pi/observations.mjs';

export const arms = ['stock', 'local', 'global', 'names', 'all'];
const identity = fields => createHash('sha256').update(JSON.stringify(fields)).digest('hex');

// Trusted flat text fixtures on a stable checkout. Read no untracked or ignored
// file for the additional check. The stock digest already sees untracked files.
export function tracker(cwd) {
  const cost = { status: 0, rereads: 0, bytes: 0, ms: 0 };
  const seen = { staged: null, unstaged: null };
  function snapshot() {
    const git = captureGitObservation(cwd).git; // existing host signal
    if (!git?.diff_sha256) return null;
    const start = performance.now();
    try {
      cost.status++;
      const rows = execFileSync('git', ['--no-optional-locks', 'status', '--porcelain=v2', '-z', '--untracked-files=no'],
        { cwd, encoding: 'utf8', maxBuffer: 65536, stdio: ['ignore', 'pipe', 'ignore'] });
      const staged = [], mixed = [], local = new Map();
      for (const row of rows.split('\0').filter(Boolean)) {
        const fields = row.split(' ');
        if (fields.length !== 9 || fields[0] !== '1') return null;
        const [, xy, sub, , mode, , , blob, path] = fields;
        if (sub !== 'N...' || !/^(?:MM|M\.|\.M|A\.|AM)$/.test(xy) || !/^[\w-]+\.[a-z]+$/.test(path)) return null;
        if (xy[0] === '.') continue;
        const key = [path, mode, blob];
        staged.push(key);
        if (xy[1] === '.') continue;
        mixed.push(key);
        const file = join(cwd, path);
        const stat = lstatSync(file);
        if (!stat.isFile() || stat.size > 65536 || local.size >= 16) return null;
        const data = readFileSync(file);
        cost.rereads++;
        cost.bytes += data.length;
        local.set(path, identity([...key, stat.mode, createHash('sha256').update(data).digest('hex')]));
      }
      const group = list => list.length ? identity([git.diff_sha256, list]) : null;
      return { local, names: group([...local.keys()]), global: group(mixed), all: group(staged) };
    } catch {
      return null;
    } finally { cost.ms += performance.now() - start; }
  }
  return {
    record(side, complete) { seen[side] = complete ? snapshot() : null; },
    assess(stock) {
      const now = stock ? snapshot() : null;
      const pair = test => [seen.staged, seen.unstaged].every(s => s && test(s));
      const accept = key => !!now && (!now[key] || pair(s => s[key] === now[key]));
      const local = !!now && [...now.local].every(([path, id]) => pair(s => s.local.get(path) === id));
      return { stock, local, global: accept('global'), names: accept('names'), all: accept('all'),
        ...cost, ms: Math.round(cost.ms) };
    },
  };
}
