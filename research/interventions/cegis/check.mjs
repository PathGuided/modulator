import assert from 'node:assert/strict';
import { digest, sumUsd, summarize } from '../../trials/registry.mjs';
import {
  SERVICES, SERVICE_BY_ID, ARM_GUIDANCE, ddminArray, buildTurn1Prompt,
  buildCEGISPrompt, buildGenericPrompt, extractJsCode, readTrialJson,
} from './services.mjs';

const plan = readTrialJson('plan');
const result = readTrialJson('result');
const observations = readTrialJson('observations');
assert.equal(digest(readTrialJson('original-plan')), plan.originalPlanHash);
assert.deepEqual(SERVICES.map(s => s.id), plan.tasks);
assert.deepEqual(Object.keys(ARM_GUIDANCE), Object.keys(plan.arms));
summarize(plan, result);
assert.equal(result.date, observations.date);
assert.equal(observations.results.length, result.scores.length * plan.tasks.length);
for (const score of result.scores) {
  const rows = plan.tasks.map(task => {
    const matches = observations.results.filter(r =>
      r.task === task && r.model === score.model && r.arm === score.arm);
    assert.equal(matches.length, 1, task);
    const [row] = matches;
    assert.equal(row.iterations.length, row.totalIterations);
    assert.equal(row.iterations.at(-1).mark, row.finalMark);
    assert.ok(Math.abs(sumUsd(row.iterations) - row.totalUsd) < 1e-12);
    return row;
  });
  assert.equal(score.marks, rows.map(r => r.finalMark).join(''));
  assert.ok(Math.abs(sumUsd(rows.flatMap(r => r.iterations)) - score.usd) < 1e-12);
}
assert.ok(Math.abs(sumUsd(result.scores) - observations.totalUsd) < 1e-12);

// The minimizer is a standalone utility. The trial used unminimized cases.
const fails = arr => arr.reduce((a, b) => a + b, 0) > 5;
const reduced = ddminArray(fails, [1, 2, 3, 4, 5]);
assert.ok(fails(reduced) && reduced.length < 5);
for (const svc of SERVICES) {
  const code = extractJsCode('```js\n' + svc.oracleCode + '\n```');
  assert.ok(buildTurn1Prompt(svc).includes(svc.spec));
  assert.equal((await svc.grade(code)).ok, true, svc.id);
  assert.equal((await svc.grade('function createModule() { throw Error("init"); }')).ok, false);
}

// A per-key counter that never refills used to pass when the timestamp was the key.
const bucket = SERVICE_BY_ID.get('token-bucket');
const noRefill = `function createModule() {
  const counts = new Map();
  return { allow(key) {
    counts.set(key, (counts.get(key) || 0) + 1);
    return counts.get(key) <= 5;
  } };
}`;
const { counterexamples } = await bucket.grade(noRefill);
assert.equal(counterexamples[0].step, 6);
assert.equal(counterexamples[0].expected, true);
assert.equal(counterexamples[0].actual, false);
const specific = buildCEGISPrompt(bucket, noRefill, counterexamples, 1);
assert.ok(specific.includes(JSON.stringify(counterexamples[0].history)));
const generic = buildGenericPrompt(bucket, noRefill, counterexamples.length, 1);
assert.ok(generic.includes(counterexamples.length + ' test(s) failed'));
assert.ok(!generic.includes('history='));

const dispatcher = SERVICE_BY_ID.get('event-dispatcher');
const thrown = await dispatcher.grade('function createModule() { return { on() {}, emit() { throw Error("emit"); } }; }');
assert.deepEqual([...thrown.counterexamples[2].expected], ['a', 'b', 'c']);
const lease = SERVICE_BY_ID.get('lease-manager');
const broken = 'function createModule() { return { acquire() { throw Error("acquire"); } }; }';
const failure = await lease.grade(broken);
assert.deepEqual(failure.counterexamples[0].expected, [true, true, true]);
assert.ok(buildCEGISPrompt(lease, broken, failure.counterexamples, 1).includes('["renew","a",500,1000]'));
console.log('Verified four offline graders, feedback and the recorded CEGIS scorecard.');
