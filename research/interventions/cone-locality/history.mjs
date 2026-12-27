// Exploratory incidence only, separate from all scored probes.
import { execFileSync } from 'node:child_process';
import { isTestFilePath } from '../../../src/habit-guards.mjs';
import { extractInterfaceCone } from '../../../src/harness/second-look.mjs';
import { snapshot, trees } from './trees.mjs';
import { scan } from './scan.mjs';
import assert from 'node:assert/strict';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const revisions = git('rev-list', '--first-parent', '--max-count=40', trees.modulator[0], '--', 'src').trim().split('\n');
assert.equal(revisions.length, 40);
const tally = {};
for (const revision of revisions) {
  const diff = git('diff', '--no-textconv', '--no-ext-diff', '--no-color', revision + '^1', revision);
  const paths = [...diff.matchAll(/^diff --git a\/(.+?) b\/(.+?)$/gm)].map(m => m[2])
    .filter(p => /\.(?:[cm]?[jt]sx?|exs?|py|go|rs)$/i.test(p) && !isTestFilePath(p));
  let status = 'multiple';
  if (diff.length > 600000) status = 'oversized';
  else if (paths.length === 0) status = 'none';
  else if (paths.length === 1) {
    status = snapshot('.', revision, root => {
      const result = scan(root, paths[0]);
      assert.equal(result.stock, extractInterfaceCone(root, diff));
      if (result.included) return 'included';
      if (!result.extra) return 'no-retry';
      return result.rescue ? 'context' : 'empty';
    });
  }
  tally[status] = (tally[status] ?? 0) + 1;
  console.log(revision.slice(0, 8), paths.length, status);
}
console.log(tally);
