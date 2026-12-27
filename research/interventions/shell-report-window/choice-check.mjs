import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture, covers } from './choice.mjs';
import { grade } from './choice-grade.mjs';
import { section } from './windows.mjs';
import { calibration, histories } from './reports.mjs';

const original = JSON.parse(readFileSync(new URL('./trials/flag-window/result.json', import.meta.url)));
const run = (f, command) => grade({ message: { tool_calls: [
  { function: { name: 'bash', arguments: JSON.stringify({ command }) } },
] } }, f);
for (const task of Object.keys({ ...calibration, ...histories })) {
  const base = fixture(task, 'stock');
  const { path, stored, evidence } = base;
  assert(covers(stored, evidence));
  for (const item of evidence) assert(!covers(stored.replace(item, 'incorrect'), evidence));
  assert.equal(run(base, 'cat ' + path).pointer, true);
  assert.equal(run(base, 'sed -n "1,3p" ' + path).mark, 'F');
  assert.equal(run(base, 'cat ' + path + ' | head').mark, 'I');
  const { start, end } = section(base.preview);
  const page = run(base, "sed -n '" + start + ',' + end + "p' " + path);
  for (const arm of ['neutral', 'sized', 'forward']) {
    const f = fixture(task, arm);
    assert.equal(f.stored, stored);
    assert.equal(f.path, path);
    assert.equal(Buffer.byteLength(f.preview), Buffer.byteLength(base.preview));
    if (arm === 'neutral') continue;
    const command = f.preview.match(/sed -n '\d+,\d+p'/)[0] + ' "' + path + '"';
    const result = run(f, command);
    assert(result.matched);
    const i = Object.keys(histories).indexOf(task);
    if (i >= 0) {
      for (const [key, row] of [['page', page], [arm, result]]) {
        const want = original.scores.find(r => r.arm === key).marks[i];
        assert.equal(row.mark, want, task + ' ' + key);
      }
    }
  }
}
console.log('Verified corrupted evidence, paths, captions and 36 scripted outcomes.');
