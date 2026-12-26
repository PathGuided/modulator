import assert from 'node:assert/strict';
import { cases, taskIds } from './cases.mjs';
import {
  buildEpistemicRefactorPrompt,
  buildTurn1Prompt,
  extractFirstJsCode,
  extractJsCode,
  gradeCode,
  gradeReply,
} from './screen.mjs';

assert.equal(cases.length, 12, 'Expected 12 epistemic-draft-refactor tasks');
assert.equal(new Set(taskIds).size, 12, 'Task IDs must be unique');

for (const item of cases) {
  assert.ok(!/Wait—|WAIT:|\? Simpler|\? Wait:|— wait:/i.test(item.spec), `${item.id}: spec contains draft notes`);

  const oracleSrc = String(item.oracle).replace(/^oracle\s*\(/, `function ${item.fnName}(`);
  const oracleGrade = gradeCode(item.id, oracleSrc);
  assert.equal(oracleGrade.mark, 'P', `${item.id}: reference oracle must pass 100% (${JSON.stringify(oracleGrade)})`);
  assert.ok(oracleGrade.oneWayTotal >= 2, `${item.id}: expected >= 2 oneWay sequences`);
  assert.equal(oracleGrade.collisionTotal, 140, `${item.id}: expected 140 collision sequences`);

  // Verify seeded early-return / primacy mutant passes 100% of oneWay and fails collisions
  const mutantBody = String(item.mutant)
    .replace(/^mutant\s*\(/, `function ${item.fnName}(`)
    .replace(/this\.oracle/g, '__refOracle');
  const combinedMutant = `const __refOracle = ${oracleSrc};\n${mutantBody}`;
  const mutantGrade = gradeCode(item.id, combinedMutant);
  assert.equal(
    mutantGrade.oneWayPassed,
    mutantGrade.oneWayTotal,
    `${item.id}: mutant must pass 100% of 1-way tests (${mutantGrade.oneWayPassed}/${mutantGrade.oneWayTotal})`
  );
  assert.equal(mutantGrade.mark, 'F', `${item.id}: mutant must fail 2-way+ collision suite`);
  assert.ok(mutantGrade.collisionPassed < mutantGrade.collisionTotal, `${item.id}: mutant must fail >= 1 collision`);

  assert.ok(buildTurn1Prompt(item.id, 'direct').includes(item.fnName));
  assert.ok(buildTurn1Prompt(item.id, 'single-call-two-draft').includes('Draft 1'));
  assert.ok(buildEpistemicRefactorPrompt(item.id, 'function stub() {}').includes(item.fnName));
}

// Verify two-draft extraction separates Draft 1 and Final Draft 2 deterministically
const twoDraftReply = [
  '```js\nfunction f(x) { return 1; }\n```',
  'Audit: Draft 1 missed the late override.',
  '```js\nfunction f(x) { return 2; }\n```',
].join('\n\n');
assert.equal(extractFirstJsCode(twoDraftReply), 'function f(x) { return 1; }');
assert.equal(extractJsCode(twoDraftReply), 'function f(x) { return 2; }');

assert.equal(gradeReply('autoclave-steam-sterilizer', 'no code', false).mark, 'I');
assert.equal(gradeReply('autoclave-steam-sterilizer', '```js\nfunction x(){}\n```', true).mark, 'C');

console.log('Verified 12 epistemic-draft-refactor tasks, reference oracles, seeded early-return mutants, and two-draft extractor.');
