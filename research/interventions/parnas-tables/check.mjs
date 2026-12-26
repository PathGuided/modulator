import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { cases, taskIds } from './cases.mjs';
import { invertedCases, invertedTaskIds } from './cases-inverted.mjs';
import { buildPrompt, extractJsCode, gradeCode, gradeReply } from './screen.mjs';
import { buildInvertedPrompt, gradeInvertedCode, gradeInvertedReply } from './screen-inverted.mjs';

assert.equal(cases.length, 12);
assert.equal(new Set(taskIds).size, 12);
assert.equal(invertedCases.length, 10);
assert.equal(new Set(invertedTaskIds).size, 10);
for (const id of invertedTaskIds) {
  assert.ok(!taskIds.includes(id), `Duplicate task ID across trials: ${id}`);
}

function verifySuite(suiteCases, suiteIds, planRelPath, promptFn, gradeCodeFn, gradeReplyFn, caseArrayName) {
  const planUrl = new URL(planRelPath, import.meta.url);
  if (existsSync(planUrl)) {
    const plan = JSON.parse(readFileSync(planUrl, 'utf8'));
    checkPlan(plan);
    assert.deepEqual(plan.tasks, suiteIds);
    for (const arm of Object.keys(plan.arms)) {
      for (const id of suiteIds) {
        const p = promptFn(id, plan.arms[arm]);
        assert.ok(p.includes(plan.arms[arm]));
      }
    }
  }

  for (const item of suiteCases) {
    const { oneWay, collisions } = item.tests();
    assert.ok(oneWay.length >= 2, `${item.id}: expected >=2 one-way sequences`);
    assert.ok(collisions.length >= 140, `${item.id}: expected >=140 collision sequences`);

    const oracleSrc = item.oracle.toString().replace(/^oracle\s*\(/, `export function ${item.fnName}(`);
    const gOracle = gradeReplyFn(item.id, 'Pre-code table...\n```js\n' + oracleSrc + '\n```', false);
    assert.equal(gOracle.mark, 'P', `${item.id}: oracle failed grading (${JSON.stringify(gOracle)})`);
    assert.equal(gOracle.oneWayPassed, oneWay.length);
    assert.equal(gOracle.collisionPassed, collisions.length);

    const helperOracle = item.oracle.toString().replace(/^oracle\s*\(/, 'function __refOracle(');
    const mutantBody = item.mutant
      .toString()
      .replace(/^mutant\s*\(/, `function ${item.fnName}(`)
      .replace(new RegExp(`${caseArrayName}\\[\\d+\\]\\.oracle\\(`, 'g'), '__refOracle(');
    const gMutant = gradeCodeFn(item.id, `${helperOracle}\n${mutantBody}`);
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

    assert.equal(gradeReplyFn(item.id, '```js\n' + oracleSrc + '\n```', true).mark, 'C');
    assert.equal(gradeReplyFn(item.id, 'No code block here', false).mark, 'I');
    assert.equal(gradeReplyFn(item.id, '```js\nfunction wrongName() {}\n```', false).mark, 'I');
  }
}

verifySuite(cases, taskIds, './trials/scr-condition-tables/plan.json', buildPrompt, gradeCode, gradeReply, 'cases');
verifySuite(
  invertedCases,
  invertedTaskIds,
  './trials/inverted-clause-precedence/plan.json',
  buildInvertedPrompt,
  gradeInvertedCode,
  gradeInvertedReply,
  'invertedCases'
);

assert.equal(
  extractJsCode('Plan:\n1. foo\n```js\nfunction f(x) { return x; }\n```'),
  'function f(x) { return x; }'
);

console.log(`Verified ${cases.length + invertedCases.length} Parnas SCR tasks across both trials, reference oracles, and seeded collision mutants.`);
