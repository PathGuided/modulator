import assert from 'node:assert/strict';
import {
  SERVICES,
  POLICIES,
  ARM_GUIDANCE,
  buildPrompt,
  extractJsCode,
  readTrialJson,
} from './services.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(SERVICES.map(s => s.id), plan.tasks, 'SERVICES order must match plan.tasks');
assert.deepEqual(Object.keys(ARM_GUIDANCE), Object.keys(plan.arms), 'ARM_GUIDANCE must match plan.arms');

// Run with node research/interventions/schmitt-hysteresis/check.mjs.
// A final invalid reply must remain I, even when all attempts failed.
const { results } = readTrialJson('observations');
const { scores, policyDetails } = readTrialJson('result');
for (const arm of Object.keys(plan.arms)) {
  const rows = results.filter(row => row.policy === arm);
  assert.deepEqual(rows.map(row => row.task), plan.tasks, arm);
  const marks = rows.map(row => row.history.at(-1).mark).join('');
  const score = scores.find(row => row.arm === arm);
  assert.equal(score.marks, marks, arm);
  const calls = rows.flatMap(row => row.history);
  const cost = calls.reduce((sum, call) => sum + call.usd, 0);
  const passes = marks.split('P').length - 1;
  assert.ok(Math.abs(score.usd - cost) < 1e-12, arm + ' total spend');
  assert.equal(policyDetails[arm].cost, score.usd, arm);
  assert.equal(policyDetails[arm].passed, passes, arm);
  assert.ok(Math.abs(policyDetails[arm].costPerPass - cost / passes) < 1e-12, arm + ' cost per pass');
}

// Verify escalation policies
{
  // fixed-cheap: always returns hy4.1
  const p = POLICIES['fixed-cheap'];
  assert.equal(p.selectModel(1, []), 'tencent/hy4.1-flash');
  assert.equal(p.selectModel(2, [{ model: 'tencent/hy4.1-flash', pass: false }]), 'tencent/hy4.1-flash');
  assert.equal(p.selectModel(3, [{ model: 'tencent/hy4.1-flash', pass: false }, { model: 'tencent/hy4.1-flash', pass: false }]), 'tencent/hy4.1-flash');
}

{
  // immediate-escalate: escalates on each failure
  const p = POLICIES['immediate-escalate'];
  assert.equal(p.selectModel(1, []), 'tencent/hy4.1-flash');
  assert.equal(p.selectModel(2, [{ model: 'tencent/hy4.1-flash', pass: false }]), 'deepseek/deepseek-v4.1-flash-1214');
  assert.equal(p.selectModel(3, [{ model: 'tencent/hy4.1-flash', pass: false }, { model: 'deepseek/deepseek-v4.1-flash-1214', pass: false }]), 'meta/muse-ember-1.1');
  // Success doesn't de-escalate in immediate mode (failures count determines tier)
  assert.equal(p.selectModel(2, [{ model: 'tencent/hy4.1-flash', pass: true }]), 'tencent/hy4.1-flash');
}

{
  // hysteresis: 2 consecutive failures to escalate, 1 success to de-escalate
  const p = POLICIES.hysteresis;
  // First attempt: cheap
  assert.equal(p.selectModel(1, []), 'tencent/hy4.1-flash');
  // One failure: stay at cheap (need 2 consecutive)
  assert.equal(p.selectModel(2, [{ model: 'tencent/hy4.1-flash', pass: false }]), 'tencent/hy4.1-flash');
  // Two consecutive failures: escalate
  assert.equal(p.selectModel(3, [
    { model: 'tencent/hy4.1-flash', pass: false },
    { model: 'tencent/hy4.1-flash', pass: false },
  ]), 'deepseek/deepseek-v4.1-flash-1214');
  // Success at deepseek: de-escalate to cheap
  assert.equal(p.selectModel(2, [
    { model: 'tencent/hy4.1-flash', pass: false },
    { model: 'tencent/hy4.1-flash', pass: false },
    { model: 'deepseek/deepseek-v4.1-flash-1214', pass: true },
  ]), 'tencent/hy4.1-flash');
  // One failure at deepseek: stay (need 2 consecutive)
  assert.equal(p.selectModel(3, [
    { model: 'tencent/hy4.1-flash', pass: false },
    { model: 'tencent/hy4.1-flash', pass: false },
    { model: 'deepseek/deepseek-v4.1-flash-1214', pass: false },
  ]), 'deepseek/deepseek-v4.1-flash-1214');
  // Two consecutive failures at deepseek: escalate to ember
  assert.equal(p.selectModel(4, [
    { model: 'tencent/hy4.1-flash', pass: false },
    { model: 'tencent/hy4.1-flash', pass: false },
    { model: 'deepseek/deepseek-v4.1-flash-1214', pass: false },
    { model: 'deepseek/deepseek-v4.1-flash-1214', pass: false },
  ]), 'meta/muse-ember-1.1');
}

// Verify services
for (const svc of SERVICES) {
  const oracleGrade = await svc.grade(svc.oracleCode);
  assert.equal(oracleGrade.ok, true, `${svc.id}: oracle failed: ${JSON.stringify(oracleGrade)}`);

  assert.ok(['easy', 'medium', 'hard'].includes(svc.difficulty), `${svc.id}: invalid difficulty`);
  assert.ok(svc.steps.length >= 4, `${svc.id}: expected >= 4 steps`);

  const prompt = buildPrompt(svc);
  assert.ok(prompt.includes(svc.spec), `${svc.id}: prompt missing spec`);

  const extracted = extractJsCode('```js\n' + svc.oracleCode + '\n```');
  assert.ok(extracted.includes('createModule'), `${svc.id}: extractJsCode failed`);
}

// Verify difficulty distribution
const easy = SERVICES.filter(s => s.difficulty === 'easy').length;
const medium = SERVICES.filter(s => s.difficulty === 'medium').length;
const hard = SERVICES.filter(s => s.difficulty === 'hard').length;
assert.equal(easy, 2, 'Expected 2 easy tasks');
assert.equal(medium, 2, 'Expected 2 medium tasks');
assert.equal(hard, 2, 'Expected 2 hard tasks');

console.log(`OK: ${SERVICES.length} services verified (2 easy, 2 medium, 2 hard).`);
console.log('Escalation policies verified: fixed-cheap, immediate-escalate, hysteresis.');
