import { execFileSync } from 'node:child_process';

export const arms = ['stock', 'both', 'net', 'success'];
const commands = ['git diff HEAD', 'git diff --cached', 'git diff'];

// Called on a missing inspection receipt only. No checkout edits or command replay.
export function compare(cwd, stock, delivered) {
  const answer = { stock, both: stock, net: stock, success: stock, queries: 0 };
  if (stock) return answer;
  const start = performance.now();
  const git = (...args) => {
    answer.queries++;
    return execFileSync('git', args, {
      cwd, encoding: 'utf8', maxBuffer: 65536, stdio: ['ignore', 'pipe', 'ignore'],
    });
  };
  const seen = commands.map(name => delivered.get(name));
  answer.success = seen.every(Boolean);
  try {
    if (!seen[0]) return answer;
    const rows = git('status', '--porcelain=v1', '--renames', '-z', '-uall').split('\0').filter(Boolean);
    if (!rows.some(r => r.startsWith('MM ')) || rows.some(r => !/^(?:MM|M | M) [a-z0-9._ /-]+$/i.test(r))) return answer;
    const same = (i, ...args) => {
      if (!seen[i]) return false;
      const patch = git('diff', '--no-ext-diff', '--no-textconv', '--no-color', ...args, '--');
      return patch === seen[i] && !patch.includes('\uFFFD') &&
        patch.startsWith('diff --git ') && patch.split(/^diff --git /m).slice(1).every(b =>
          /^index [a-f0-9]+\.\.[a-f0-9]+ 100(?:644|755)$/m.test(b) && /^@@ /m.test(b));
    };
    answer.net = same(0, 'HEAD');
    answer.both = answer.net && same(1, '--cached') && same(2);
    return answer;
  } catch {
    return answer;
  } finally {
    answer.ms = Math.round(performance.now() - start);
  }
}
