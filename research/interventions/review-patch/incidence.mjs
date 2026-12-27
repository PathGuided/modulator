// Descriptive size census, independent of the registered harness comparisons.
import { execFileSync } from 'node:child_process';
const git = (...args) => execFileSync('git', args, {
  cwd: new URL('../../../', import.meta.url), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
});
const refs = git('rev-list', '--first-parent', '-201', '504650f8').trim().split('\n');
if (refs.length !== 201) throw new Error('Full project history required');
for (const paths of [[], [':(exclude)research']]) {
  const sizes = [];
  for (const [i, head] of refs.slice(0, -1).entries()) {
    const text = git('diff', '--no-ext-diff', '--no-textconv', '--no-color', refs[i + 1], head, '--', ...paths);
    if (text.match(/^diff --git /gm)?.length >= 2) sizes.push(text.length);
  }
  const above = limit => sizes.filter(size => size > limit).length;
  console.log(paths.length ? 'Excluding research' : 'All paths', {
    multiFile: sizes.length, max: Math.max(...sizes), stock: above(65536), double: above(131072), quad: above(262144),
  });
}
