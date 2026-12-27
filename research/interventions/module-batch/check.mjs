import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { calibration, grade, panel, workspace } from './fixture.mjs';
import { run, stock } from './host.mjs';
import { maxBytes, prepare } from './parser.mjs';

for (const [name, fixture] of Object.entries({ ...calibration, ...panel })) {
  workspace(fixture, (state, expected, sources) => {
    for (const path of sources.keys()) {
      const result = spawnSync(process.execPath, ['--check', path], { cwd: state.cwd, encoding: 'utf8', env: {} });
      assert.equal(result.status, expected.syntax.includes(path) ? 1 : 0, name + ': ' + path);
      if (result.status) assert.match(result.stderr, /^SyntaxError:/m);
    }
    assert.equal(grade(expected, structuredClone(expected)), 'P');
    for (const k of ['syntax', 'imports', 'tests']) {
      const mutant = expected[k].length ? expected[k].slice(1) : ['unrelated.mjs'];
      assert.equal(grade(expected, { ...expected, [k]: mutant }), 'F');
    }
    if (expected.syntax.length) {
      assert.equal(grade(expected, { ...expected, syntax: ['wrong-module.mjs'] }), 'F');
    }
  });
}

// An incomplete, malformed or failed batch must not mask any stock result.
workspace(calibration.progress, state => {
  const other = 'src/other.cjs';
  writeFileSync(join(state.cwd, other), 'const truncated = ;');
  state.editedSinceCheck.add(other);
  const baseline = run(state, 'stock');
  assert.ok(baseline.syntax.includes(other));
  for (const failure of [
    { error: new Error('unavailable') }, { status: 1 }, { signal: 'SIGTERM' },
    { stdout: '0' }, { stdout: '000' }, { stdout: '0x' }, { stderr: 'warning' },
  ]) {
    const row = run(state, 'batch', false, () => ({ status: 0, stdout: '00', stderr: '', ...failure }));
    assert.deepEqual(row, { ...baseline, calls: 1, fallbacks: 1 });
  }
  assert.deepEqual(run(state, 'batch', false, () => { throw Error('offline'); }),
    { ...baseline, calls: 1, fallbacks: 1 });
  const changed = run(state, 'batch');
  assert.deepEqual(changed.syntax, [other]);
});

const stats = { calls: 0, fallbacks: 0 };
const skipped = prepare('batch', stock, ['x.js'], new Map([['x.js', 'return;']]), stats);
assert.equal(skipped('x.js', 'return;'), stock('x.js', 'return;'));
assert.deepEqual(stats, { calls: 0, fallbacks: 0 });
const tooBig = new Map(Array.from({ length: 10 }, (_, i) => [i + '.mjs', '#!' + 'x'.repeat(Math.ceil(maxBytes / 9))]));
const fallback = prepare('batch', stock, [...tooBig.keys()], tooBig, stats);
assert.deepEqual(stats, { calls: 0, fallbacks: 1 });
for (const [file, text] of tooBig) assert.equal(fallback(file, text), stock(file, text));

const probes = new Map([
  ['ignored.mjs', "import './does-not-exist.mjs'; throw new Error('must not run');"],
  ['valid.mjs', 'export const a = "🎁";'],
  ['invalid.mjs', 'return;'],
]);
const parsed = prepare('batch', stock, [...probes.keys()], probes, stats);
assert.deepEqual(stats, { calls: 1, fallbacks: 1 });
for (const [file, text] of probes) assert.equal(Boolean(parsed(file, text)), file === 'invalid.mjs');

for (const arm of ['stock', 'pair', 'all', 'batch']) {
  const marks = Object.values(calibration).map(fixture => workspace(fixture, (state, expected) => {
    const row = run(state, arm);
    assert.equal(row.fallbacks, 0);
    return grade(expected, row);
  })).join('');
  console.log(arm, marks);
  assert.equal(marks, arm === 'stock' ? 'PF' : 'PP');
}
