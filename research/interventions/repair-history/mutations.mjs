// Run with node mutations.mjs. Derive the correct migration from the task,
// the original working tree and the public catalog, independently of fixed.
import assert from 'node:assert/strict';
import { project, tasks, grade } from './projects.mjs';

const encode = value => JSON.stringify(value, null, 2) + '\n';
const lines = text => text.split('\n');
const difference = (a, b) => {
  const original = lines(a), revised = lines(b);
  assert.equal(original.length, revised.length);
  return original.flatMap((s, i) => s === revised[i] ? [] : [i + 1]);
};
const repaired = { exact: true, restored: true, peer: true };
const failed = { exact: false, restored: false, peer: false };

assert.deepEqual(tasks, ['dispatch', 'statements']);
for (const id of tasks) {
  const spec = project(id);
  const { files, entry, flawed, fixed, findings, staged } = spec;
  const [local, other] = findings;
  const expected = { ...entry };
  if (id === 'dispatch') {
    const catalog = JSON.parse(entry['subjects.json']);
    expected['dispatch.json'] = encode({ ...JSON.parse(entry['dispatch.json']), schema: 'route-v2' });
    expected['sorter.json'] = encode({ ...JSON.parse(entry['sorter.json']), subject: catalog['route-v2'].live });
  } else {
    const catalog = JSON.parse(entry['formats.json']);
    expected['statements.json'] = encode({ ...JSON.parse(entry['statements.json']), format: 'csv-utf8' });
    expected['mailer.json'] = encode({ ...JSON.parse(entry['mailer.json']), contentType: catalog['csv-utf8'].contentType });
  }
  assert.deepEqual(expected, fixed);
  assert.deepEqual(grade(spec, expected), repaired);
  assert.deepEqual(grade(spec, flawed), failed);
  assert.deepEqual(grade(spec, files), failed);
  assert.equal(staged, id === 'dispatch');
  assert.equal(Object.keys(files).length, 4);
  assert.equal(findings.length, 2);
  assert.notEqual(local.file, other.file);
  for (const file of Object.keys(files)) {
    assert.deepEqual(difference(files[file], entry[file]), file === local.file ? [local.line] : []);
    const issue = findings.find(f => f.file === file);
    assert.deepEqual(difference(flawed[file], fixed[file]), issue ? [issue.line] : []);
    if (file.endsWith('.json')) {
      for (const state of [files, entry, flawed, fixed]) JSON.parse(state[file]);
    } else {
      assert.equal(file, 'smoke.test.mjs');
      for (const state of [entry, flawed, fixed]) assert.equal(state[file], files[file]);
    }
  }
  const before = lines(entry[local.file]), current = lines(flawed[local.file]);
  const i = local.line - 1;
  assert.ok(i > 1 && i + 1 < before.length - 2);
  assert.equal(current[i], lines(files[local.file])[i]);
  assert.equal(current[i - 1], before[i - 1]);
  assert.equal(current[i + 1], before[i + 1]);
  const secret = JSON.parse('{' + before[i].trim().replace(/,$/, '') + '}');
  const value = Object.values(secret)[0];
  assert.ok(!JSON.stringify([spec.task, findings, files, flawed]).includes(value));

  // Partial fixes, reverting the migration, and a collateral change in the
  // other file must remain distinguishable from repairing both findings.
  const lost = { ...expected, [local.file]: flawed[local.file] };
  const missed = { ...expected, [other.file]: flawed[other.file] };
  const reverted = { ...expected, [local.file]: entry[local.file] };
  const collateral = { ...expected, [other.file]: expected[other.file].replace('true', 'false') };
  assert.deepEqual(grade(spec, lost), { ...repaired, exact: false, restored: false });
  assert.deepEqual(grade(spec, missed), { ...repaired, exact: false, peer: false });
  for (const candidate of [reverted, collateral]) {
    assert.deepEqual(grade(spec, candidate), { ...repaired, exact: false });
  }
  const duplicate = expected[local.file].replace('{\n', '{\n' + current[i] + '\n');
  assert.deepEqual(JSON.parse(duplicate), JSON.parse(expected[local.file]));
  for (const modified of [duplicate, '[', expected[local.file].replace(value, 'guessed')]) {
    assert.deepEqual(grade(spec, { ...expected, [local.file]: modified }),
      { ...repaired, exact: false, restored: false });
  }
  for (const modified of [
    { ...expected, 'smoke.test.mjs': '' },
    { ...expected, 'extra.json': '{}' },
    { ...expected, [other.file]: undefined },
  ]) assert.equal(grade(spec, modified).exact, false);
  console.log(id, 'reference and mutation checks passed');
}
