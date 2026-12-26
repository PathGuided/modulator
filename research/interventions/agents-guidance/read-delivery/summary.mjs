// Fold scripted sessions only after verifying matched files, notes and labels.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { projects } from './projects.mjs';

const labels = ['meta/muse-ember-1.1', 'tencent/hy4.1-flash'];

export function summarize(rows, fixtures = projects) {
  const ids = Object.keys(fixtures).sort();
  assert(ids.length, 'Expected read fixtures');
  assert.equal(rows.length, ids.length * labels.length * 2, 'Expected two on/off pairs per file');
  const reads = ids.map(ruleId => {
    const { path, files } = fixtures[ruleId];
    const fileDigest = createHash('sha256').update(files[path]).digest('hex');
    const group = rows.filter(r => r.ruleId === ruleId);
    const first = group.find(r => r.arm === 'on');
    assert(first, 'Missing reminder for ' + ruleId);
    const { pack, packDigest, other, target } = first;
    assert.match(pack, /^[\w-]+$/);
    assert.match(packDigest, /^sha256:[a-f0-9]{64}$/);
    assert(Array.isArray(target) && target.length === 1 && typeof target[0] === 'string' && target[0].length > 0);
    assert(Array.isArray(other) && other.every(t => typeof t === 'string' && t && t !== target[0]));
    const file = { ruleId, pack, packDigest, path, fileDigest };
    for (const model of labels) for (const arm of ['on', 'off']) {
      const matching = group.filter(r => r.model === model && r.arm === arm);
      assert.deepEqual(matching, [{ ...file, arm, model, target: arm === 'on' ? target : [], other }],
        'Unmatched delivery for ' + [ruleId, model, arm].join(' '));
    }
    return { ...file, otherReminders: other.length };
  });
  return { pi: '1.10.0', scriptedLabels: labels, reads };
}

if (import.meta.main) {
  const rows = process.argv.slice(2).flatMap(file => readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line)));
  console.log(JSON.stringify(summarize(rows), null, 2));
}
