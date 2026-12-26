import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { summarize } from './summary.mjs';

const files = { 'page.tsx': 'import "server-only";\n' };
const fixtures = { boundary: { path: 'page.tsx', files } };
function sessions() {
  const fileDigest = createHash('sha256').update(files['page.tsx']).digest('hex');
  return ['meta/muse-ember-1.1', 'tencent/hy4.1-flash'].flatMap(model => ['on', 'off'].map(arm => ({
    ruleId: 'boundary', pack: 'nextjs', packDigest: 'sha256:' + 'a'.repeat(64), path: 'page.tsx',
    fileDigest, model, arm, target: arm === 'on' ? ['Keep server code separate'] : [], other: ['Read the local docs'],
  })));
}

// node --test --test-name-pattern='companion' research/interventions/agents-guidance/read-delivery/summary.test.mjs
test('a companion note must survive unchanged when the target is disabled', () => {
  const rows = sessions().reverse();
  const [record] = summarize(rows, fixtures).reads;
  assert.equal(record.otherReminders, 1);
  rows[0].other = ['A different reminder'];
  assert.throws(() => summarize(rows, fixtures), /Unmatched/);
});

// node --test --test-name-pattern='missing control' research/interventions/agents-guidance/read-delivery/summary.test.mjs
test('a missing control, duplicate label or different source cannot produce a paired record', () => {
  const rows = sessions();
  assert.throws(() => summarize(rows.slice(1), fixtures), /pairs/);
  rows[3].model = rows[1].model;
  assert.throws(() => summarize(rows, fixtures), /Unmatched/);
  assert.throws(() => summarize(sessions(), { boundary: { path: 'page.tsx', files: { 'page.tsx': 'other' } } }), /Unmatched/);
});
