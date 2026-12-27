import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { files, pilots, whole } from './fixtures.mjs';
import { inspect, packet } from './policy.mjs';
import { replay, snapshot, violations } from './replay.mjs';

// Calibrate in separate domains before the scored histories.
const pilot = pilots.map(replay);
assert.deepEqual(pilot.map(row => row.mismatches > 0), [true, false]);
assert.deepEqual(pilot.map(row => row.excess), [[1, 2], []]);
assert(pilot.every(row => row.bytes.stock === 0));
assert(pilot[0].bytes.joint > 0 && pilot[1].bytes.joint === 0);

assert.deepEqual(violations(whole), []);
for (const faulty of [
  (groups, n, select) => groups.flatMap(g => select.take(g, n)),
  (groups, n, select) => select.take(groups.flat(), n === -1 ? 0 : n),
  (groups, n, select) => select.take(groups.flat(), n < 0 ? n : n + 1),
  (groups, n, select) => select.take(groups.flat(), n).reverse(),
]) assert(violations(faulty).length > 0);

const view = snapshot(files(pilots[0], false), files(pilots[0], true));
assert(inspect(view).joint);
assert(!inspect({ ...view, beforeHelp: '' }).joint);
assert(!inspect({ ...view, afterHelp: view.afterHelp.replace('account', 'job') }).joint);
assert(!inspect({ ...view, beforeExamples: view.afterExamples }).joint);
assert(!inspect({ ...view, beforeExamples: view.beforeExamples.repeat(3000) }).joint);
assert(!inspect({ ...view, diff: '+for (;;) {\n@@ -8 +8 @@\n+list.take(part)' }).loop);
assert.equal(packet({ ...view, diff: '' }, 'hello'), null);
const full = packet(view, 'x'.repeat(600_000 - view.diff.length));
assert.equal(full.joint, full.stock);
console.log('Calibration 1/2 stock. Clean reference passed. Four independent mutations rejected.');

// Optional discovery replay. Static source from a pinned development tree,
// reconstructing just the changed argument lists. No historical program runs.
if (process.argv.includes('--dev')) {
  assert(process.env.DEV_SD);
  const rev = '44febdf86343c653255ae4f20f5e1882dad6be17';
  const read = file => execFileSync('git', ['-C', process.env.DEV_SD, 'show', rev + ':' + file],
    { encoding: 'utf8' });
  const help = read('sd-cli/src/cli.rs');
  const examples = read('sd-cli/tests/cli.rs');
  const engine = read('sd/src/lib.rs');
  assert.equal(examples.match(/"-A",/g).length, 4);
  assert.match(read('sd-cli/src/main.rs'), /!options\.across/);
  assert.match(read('sd/src/replacer/mod.rs'), /let limit = self\.replacements;/);
  const evidence = snapshot(
    { 'help.mjs': help, 'examples.mjs': examples.replaceAll('"-A",', '') },
    { 'help.mjs': help, 'examples.mjs': examples, 'lib.rs': engine });
  assert.deepEqual(inspect(evidence), {
    option: '-n', unit: 'file', examples: true, loop: true, joint: true,
  });
  console.log('Discovery projection recognized. No Rust code executed.');

  // Explicit public-history check. Read two predecessor files and the
  // tests at the migration commit (later fixes changed the latter).
  if (process.argv.includes('--history')) {
    const base = '87d1ba5b3401329a07c1874e49a822026e1cbf3f';
    const change = '4a7b216552d64134c0fa17a59b9d557d89019f0f';
    const upstream = (file, ref) => execFileSync('gh', ['api', '-H',
      'Accept: application/vnd.github.raw+json', 'repos/chmln/sd/contents/' + file + '?ref=' + ref],
      { encoding: 'utf8' });
    const prior = {
      'help.mjs': upstream('src/cli.rs', base),
      'examples.mjs': upstream('tests/cli.rs', base),
    };
    const revision = {
      'help.mjs': help, 'examples.mjs': upstream('sd-cli/tests/cli.rs', change), 'lib.rs': engine,
    };
    const historical = snapshot(prior, revision);
    assert(inspect(historical).joint);
    console.log('Historical evidence recognized on the original example and help texts.');
  }
}
