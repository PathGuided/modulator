import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { extractInterfaceCone } from './renderer.mjs';
import { isTestFilePath } from '../../../src/habit-guards.mjs';
import { snapshot, callers } from './labels.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
export function history(callback) {
  const start = '2fba9b61118c85e176c123ed492110e79f7122e8';
  const revisions = git('rev-list', '--max-count=80', '--first-parent', start, '--', 'src').trim().split('\n');
  assert.equal(revisions.length, 80);
  const counts = { all: revisions.length, multiple: 0, full: 0, labelled: 0 };
  for (const rev of revisions) {
    const diff = git('diff', '--no-color', '--no-textconv', '--no-ext-diff', rev + '^1', rev);
    const paths = [...diff.matchAll(/^diff --git a\/(.+?) b\/(.+?)$/gm)].map(m => m[2])
      .filter(p => /\.(?:[cm]?[jt]sx?|exs?|py|go|rs)$/i.test(p) && !isTestFilePath(p));
    if (paths.length < 2 || diff.length > 600000) continue;
    counts.multiple++;
    snapshot('.', rev, (root, files) => {
      const stock = extractInterfaceCone(root, diff);
      if (stock.split('\n').length !== 55) return;
      counts.full++;
      const labels = callers(root, files.map(f => f.path), 'src')
        .filter(t => paths.includes(t.producer) && !paths.includes(t.path));
      if (!labels.length) return;
      counts.labelled++;
      callback({ rev, root, diff, labels, stock });
    });
  }
  return counts;
}
if (import.meta.main) {
  const ids = [];
  const counts = history(({ rev }) => ids.push(rev.slice(0, 8)));
  console.log(counts, JSON.stringify(ids));
}
