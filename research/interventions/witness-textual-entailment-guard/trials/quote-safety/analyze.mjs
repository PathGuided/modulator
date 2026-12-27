import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../../../trials/paired.mjs';
import { evaluateSupervaluationWitnessGate as gate, partitionTaskSpec } from '../../entailment-gate.mjs';
import { cases, labels } from './check.mjs';

function narrow({ taskSpec, witness: { quote, code } }) {
  const { normativeText, illustrativeText } = partitionTaskSpec(taskSpec);
  const onlyExample = text => illustrativeText.includes(text) && !normativeText.includes(text);
  if (onlyExample(quote)) return false;
  const tail = normativeText.split(quote)[1] ?? '';
  const trigger = tail.match(/^,?\s*(?:except|unless|provided that) [^.]*?`([^`]+)`/)?.[1];
  if (trigger && code.includes(JSON.stringify(trigger))) return false;
  // All fixture assertions have a literal RHS. Neither public test nor
  // production code supplies any additional required string values.
  const literal = code.match(/, "([^"]+ [^"]+)"\);$/)?.[1];
  return !(literal && onlyExample(literal));
}

const plan = JSON.parse(readFileSync(new URL('plan.json', import.meta.url)));
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '250d2406b082670fcfc26c0fb9503cd2b24bb2cfced3cd847f22fe42bf6b1986');
const arms = { stock: () => true, published: input => gate(input).admissible, narrow };
const outcomes = jobs.map(job => {
  const send = arms[job.arm](cases.get(job.task));
  return { ...job, mark: send === labels.get(job.task) ? 'P' : 'F', usd: 0 };
});
console.log(JSON.stringify(score(plan, { planHash, date:'2026-12-27', outcomes }), null, 2));
