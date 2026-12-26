import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { instructions, projects } from './cases.mjs';
import { targets, verify } from './summary.mjs';

const go = targets().find(t => t.pack === 'go');
const digest = s => createHash('sha256').update(s).digest('hex');
const source = n => digest(projects.go.body.replace('@', n));
const stale = {
  key: 'go:stale:gate', ruleId: go.ruleId, packDigest: go.packDigest,
  instructionHash: digest(instructions), requests: 6, delivered: 1,
  checks: [['a', source(1)], ['a', source(2)]], final: source(2),
  finishes: [false, true], replies: 1, responses: [1], warnings: [],
};

// node --test --test-name-pattern='continued stop' research/interventions/agents-guidance/finish-checks/summary.test.mjs
test('a continued stop needs delivery on the next request and a pass on the final project inputs', () => {
  verify(stale, go);
  for (const change of [
    { instructionHash: digest(instructions.trim()) }, { replies: 0 }, { responses: [2] },
    { finishes: [true] }, { checks: [['a', source(1)], ['b', source(2)]] },
    { checks: [['a', source(1)], ['a', source(1)]] },
  ]) assert.throws(() => verify({ ...stale, ...change }, go));
});

// node --test --test-name-pattern='unresolved stop' research/interventions/agents-guidance/finish-checks/summary.test.mjs
test('an unresolved stop has the same finish decisions as recovery but requires an explicit gap', () => {
  const repeated = { ...stale, key: 'go:repeat:gate', requests: 5, checks: [stale.checks[0]],
    warnings: [[go.ruleId, 'retry_limit_exhausted']] };
  verify(repeated, go);
  assert.throws(() => verify({ ...repeated, warnings: [] }, go));
  assert.throws(() => verify({ ...stale, warnings: repeated.warnings }, go));
});
