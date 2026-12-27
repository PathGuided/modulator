import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { exercise } from '../go-failure-history/fixture.mjs';
import { Recorder } from '../go-failure-history/recorder.mjs';
import { calibration, faults } from './faults.mjs';
import { editable, revision } from './workspace.mjs';

assert.ok(process.env.DEV_GO, 'Set DEV_GO to the pinned development checkout.');

// Feed compound edits as a single replacement to the existing native runner.
// Only these fixed source variants are eligible to run natively.
function variant(edits) {
  const file = edits[0][0];
  assert.ok(editable.includes(file));
  const base = execFileSync('git', ['show', revision + ':' + file],
    { cwd: process.env.DEV_GO, encoding: 'utf8' });
  let code = base;
  for (const [path, original, replacement] of edits) {
    assert.equal(path, file);
    assert.equal(code.split(original).length, 2, original);
    code = code.replace(original, () => replacement);
  }
  assert.notEqual(code, base);
  assert.equal(base.replace(base, code), code);
  return [file, base, code];
}

const histories = { ...calibration, ...faults };
const variants = {};
for (const [id, edits] of Object.entries(histories)) {
  variants[id] = variant(edits);
  if (edits.length > 1) {
    for (const [i, edit] of edits.entries()) variants[id + '/' + (i + 1)] = variant([edit]);
  }
}

// A diagnostic is usable here only if the same test's terminal failure
// also survived. Ignore partial JSON lines from either edge of the capture.
function locations(text) {
  const events = [];
  for (const line of text.split('\n')) {
    try { events.push(JSON.parse(line)); } catch { /* truncated line or marker */ }
  }
  const key = e => JSON.stringify([e.Package, e.Test]);
  const failed = new Set(events.filter(e => e.Test && e.Action === 'fail').map(key));
  const output = events.filter(e => e.Action === 'output' && failed.has(key(e)) &&
    /^\s*\w+_test\.go:\d+:\s*(.+)/.test(e.Output));
  return new Set(output.map(e => e.Test));
}

const observed = new Map();
await exercise(variants, (id, { stdout, failures }) => {
  assert.ok(stdout.length > 65536);
  const recorder = new Recorder('first');
  recorder.push(stdout);
  const capture = extra => stdout.slice(0, 32768) + '\n' + extra + stdout.slice(-32768);
  const names = new Set(failures.map(e => e.Test));
  const stock = locations(capture(''));
  const augmented = locations(capture(recorder.extra()));
  assert.deepEqual(augmented, names, id);
  observed.set(id, { stock, names });
  console.log(id, stock.size, 'stock,', augmented.size, 'supplemented,', [...names].join(', '));
});

for (const [id, edits] of Object.entries(histories)) {
  if (edits.length === 1) continue;
  const independent = edits.flatMap((_, i) => [...observed.get(id + '/' + (i + 1)).names]);
  assert.equal(independent.length, new Set(independent).size, id);
  assert.deepEqual(observed.get(id).names, new Set(independent), id);
}
const visible = id => observed.get(id).stock.size > 0;
assert.deepEqual(Object.keys(calibration).map(visible), [true, false]);
assert.ok(Object.keys(faults).some(visible));
assert.ok(Object.keys(faults).some(id => !visible(id)));
