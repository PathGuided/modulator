import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { replay } from './replay.mjs';
import { calibration, observe, grade } from './scenarios.mjs';
import { buildEsmLinkerFactsNote as shipped } from '../../../src/adapters/pi/esm-linker-facts.mjs';
import { formatModulatorNotes } from '../../../src/adapters/reminder-format.mjs';

const ref = "> - src/main.mjs ('./inputs'): target";
const target = [['src/main.mjs', './inputs']];
assert.equal(grade([ref], target).mark, 'P');
assert.equal(grade([], target).mark, 'F');
assert.equal(grade([ref.replace('main', 'probe')], target).mark, 'F');
assert.equal(grade([ref.replace('inputs', 'input')], target).mark, 'F');
assert.equal(grade([ref, ref.replace('inputs', 'other')], target).mark, 'F');
assert.equal(grade([ref], []).mark, 'F');

for (const [i, edges] of calibration.entries()) {
  await observe(edges, async (cwd, shell, broken) => {
    const stock = await replay(cwd, shell, 'stock');
    const note = shipped(cwd, shell.text);
    assert.deepEqual(stock, note ? [formatModulatorNotes(note.text)] : []);
    assert.equal(grade(stock, broken).mark, i ? 'P' : 'F');
    const witnessed = await replay(cwd, shell, 'witness', { repeat: 2 });
    assert.equal(witnessed.length, 1);
    assert.equal(grade(witnessed, broken).mark, 'P');
    if (i) return;
    assert.match(witnessed[0], /L2 module\.exports =/);
    for (const options of [{ mode: 'silent' }, { mode: 'off' }, { role: 'review' }]) {
      assert.deepEqual(await replay(cwd, shell, 'witness', options), []);
    }
    assert.deepEqual(await replay(cwd, { ...shell, isError: false }, 'witness'), []);
    assert.deepEqual(await replay(cwd, { ...shell, text: 'TypeError: unrelated' }, 'witness'), []);
    process.env.PI_MODULATOR_ESM_LINKER_FACTS = '0';
    try { assert.deepEqual(await replay(cwd, shell, 'witness'), []); }
    finally { delete process.env.PI_MODULATOR_ESM_LINKER_FACTS; }
    writeFileSync(join(cwd, 'tsconfig.json'), '{"compilerOptions":{"moduleResolution":"bundler"}}');
    assert.deepEqual(await replay(cwd, shell, 'witness'), []);
    writeFileSync(join(cwd, 'tsconfig.json'), '{}');
    writeFileSync(join(cwd, 'src/main.mjs'), 'export const changed = 1');
    assert.deepEqual(await replay(cwd, shell, 'witness'), []);
  });
}

// Post hoc counterexample, outside the registered set. An assignment in
// a comment masks a real sibling failure. Preserve the demonstrated harm.
await observe([
  ['{ cost }', 'fees.mjs', 'export const cost = 4', './fees'],
  ['{ speed }', 'traffic.cjs', 'function api(){}\nmodule.exports = api\n/* old contract\nmodule.exports.speed = 4\n*/']
], async (cwd, shell, broken) => {
  assert.equal(broken.length, 2);
  assert.equal(grade(await replay(cwd, shell, 'stock'), broken).mark, 'P');
  assert.equal(grade(await replay(cwd, shell, 'witness'), broken).misses, 1);
});
