import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { calibration, grade, observe, panel, workspace } from './fixture.mjs';
import { detector } from './host.mjs';

const quiet = { syntax: [], imports: [], tests: [] };
for (const [name, fixture] of Object.entries({ ...calibration, ...panel })) {
  const [, , expected] = fixture;
  // Cross-check the authored syntax keys against file mode. Never run edits.
  workspace(fixture, state => {
    for (const path of state.editedSinceCheck) {
      const checked = spawnSync(process.execPath, ['--check', path], { cwd: state.cwd, env: {}, encoding: 'utf8' });
      assert.equal(checked.status, expected.syntax?.includes(path) ? 1 : 0, name + ' ' + path);
      if (checked.status) assert.match(checked.stderr, /^SyntaxError:/m);
    }
  });
  const reference = { ...quiet, ...expected };
  const key = Object.hasOwn(calibration, name) ? calibration : panel;
  assert.equal(grade(name, reference, key), 'P');
  for (const kind of ['syntax','imports','tests']) {
    const wrong = reference[kind].length ? reference[kind].slice(1) : ['lib/format.mjs'];
    assert.equal(grade(name, { ...reference, [kind]: wrong }, key), 'F');
  }
}
assert.equal(grade('dangling', { ...quiet, syntax: ['lib/format.mjs'] }), 'F');
assert.equal(grade('reject', { ...quiet, tests: panel.reject[2].tests }), 'F');
assert.equal(grade('rename', { ...quiet, imports: ['bin/export.mjs encode lib/format.mjs'] }), 'F');
const bad = 'const x = ;';
for (const failure of [{error: new Error()}, {signal:'SIGTERM'}, {status:1, stderr:'no parser'}]) {
  const { diagnose } = detector('all', () => failure);
  assert.match(diagnose('a.mjs', bad), /SyntaxError/);
  assert.equal(diagnose('b.mjs', 'const x = 2;'), null);
}
const limited = detector('all', () => ({ status: 0 }));
for (const ext of ['cjs','js']) assert.match(limited.diagnose('a.' + ext, bad), /SyntaxError/);
for (const path of ['a.mjs','b.mjs']) assert.equal(limited.diagnose(path, bad), null);
assert.match(limited.diagnose('c.mjs', bad), /SyntaxError/);
assert.equal(limited.count(), 2);

for (const arm of ['stock','confirm','mute','all']) {
  const marks = Object.keys(calibration).map(task => grade(task, observe(task, arm, calibration), calibration)).join('');
  console.log(arm, marks);
  assert.equal(marks, arm === 'stock' ? 'PF' : 'PP');
}

if (process.argv.includes('--inventory')) {
  const git = args => execFileSync('git', args, { encoding:'utf8' });
  const rev = 'c6fb1bae4964b5ffddaf6f17ef9b70dbe7722b8e';
  const paths = git(['ls-tree','-r','--name-only',rev,'src']).trim().split('\n').filter(p => p.endsWith('.mjs'));
  const flags = paths.filter(path => {
    const text = git(['show', rev + ':' + path]);
    if (!detector('stock').diagnose(path, text)) return false;
    assert.equal(detector('confirm').diagnose(path, text), null, path);
    return true;
  });
  console.log(paths.length, flags.length, flags);
}
