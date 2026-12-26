import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { cases, taskIds } from './cases.mjs';
import { buildPrompt, extractJsCode, gradeCode, gradeReply } from './screen.mjs';

assert.equal(cases.length, 12);
assert.equal(new Set(taskIds).size, 12);

const planUrl = new URL('./trials/reverse-scan-precedence/plan.json', import.meta.url);
if (existsSync(planUrl)) {
  const plan = JSON.parse(readFileSync(planUrl, 'utf8'));
  checkPlan(plan);
  assert.deepEqual(plan.tasks, taskIds);
  for (const arm of Object.keys(plan.arms)) {
    for (const id of taskIds) {
      const p = buildPrompt(id, plan.arms[arm]);
      assert.ok(p.includes(plan.arms[arm]));
    }
  }
}

for (const item of cases) {
  const { oneWay, collisions } = item.tests();
  assert.ok(oneWay.length >= 2, `${item.id}: expected >=2 one-way sequences`);
  assert.ok(collisions.length >= 140, `${item.id}: expected >=140 collision sequences`);

  const oracleSrc = item.oracle.toString().replace(/^oracle\s*\(/, `export function ${item.fnName}(`);
  const gOracle = gradeReply(item.id, 'Rank 1 > Rank 2...\n```js\n' + oracleSrc + '\n```', false);
  assert.equal(gOracle.mark, 'P', `${item.id}: oracle failed grading (${JSON.stringify(gOracle)})`);
  assert.equal(gOracle.oneWayPassed, oneWay.length);
  assert.equal(gOracle.collisionPassed, collisions.length);

  const helperOracle = item.oracle.toString().replace(/^oracle\s*\(/, 'function __refOracle(');
  const mutantBody = item.mutant
    .toString()
    .replace(/^mutant\s*\(/, `function ${item.fnName}(`)
    .replace(/cases\[\d+\]\.oracle\(/g, '__refOracle(');
  const gMutant = gradeCode(item.id, `${helperOracle}\n${mutantBody}`);
  assert.equal(gMutant.mark, 'F', `${item.id}: mutant unexpectedly passed all vectors`);
  assert.equal(
    gMutant.oneWayPassed,
    oneWay.length,
    `${item.id}: mutant failed 1-way baseline (${gMutant.oneWayPassed}/${oneWay.length})`
  );
  assert.ok(
    gMutant.collisionPassed < collisions.length,
    `${item.id}: mutant did not fail any collision vector`
  );

  assert.equal(gradeReply(item.id, '```js\n' + oracleSrc + '\n```', true).mark, 'C');
  assert.equal(gradeReply(item.id, 'No code block here', false).mark, 'I');
  assert.equal(gradeReply(item.id, '```js\nfunction wrongName() {}\n```', false).mark, 'I');
}

assert.equal(
  extractJsCode('Hoist:\n- Rank 1\n```js\nfunction f(x) { return x; }\n```'),
  'function f(x) { return x; }'
);

console.log(`Verified ${cases.length} dominator-guard-hoisting tasks, reference oracles, and seeded mutants.`);
