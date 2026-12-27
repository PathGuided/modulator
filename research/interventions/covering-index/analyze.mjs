import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { histories, report, covers } from './fixtures.mjs';
import { render } from './selection.mjs';
import './check.mjs';

const load = name => JSON.parse(readFileSync(new URL('./trials/contract-reports/' + name + '.json', import.meta.url)));
const plan = load('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'be88253b1c6c6db982babf71cf4f5c2f9364b0d8c3b828546dfafc8b517663f4');
assert.deepEqual(plan.tasks, Object.keys(histories));

const data = {};
const added = Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, {}]));
const outcomes = jobs.map(job => {
  const { task, arm } = job;
  const { text, evidence } = data[task] ??= report(histories[task]);
  const { preview, extra, stock } = render(text, arm);
  assert.equal(stock.storage_instruction.content, text);
  assert(preview.startsWith(stock.text) && Buffer.byteLength(preview) <= 4096);
  const bytes = Buffer.byteLength(extra);
  assert(bytes <= 1024);
  added[arm][task] = bytes;
  return { ...job, mark: covers(preview, evidence) ? 'P' : 'F', usd: 0 };
});
const result = score(plan, { date: '2026-12-27', outcomes, planHash });
const marks = arm => result.scores.find(row => row.arm === arm).marks;
const gains = (a, b) => plan.tasks.filter((_, i) => marks(a)[i] === 'P' && marks(b)[i] === 'F');
const against = {};
for (const { arm } of result.scores) {
  const bytes = plan.tasks.map(task => added[arm][task]);
  const total = bytes.reduce((s, b) => s + b);
  console.log(arm, marks(arm), total);
  if (arm !== 'shape') against[arm] = { gains: gains('shape', arm), losses: gains(arm, 'shape') };
  added[arm] = bytes;
}
const { stock, ...controls } = against;
const beatsAll = Object.values(controls).every(c => c.gains.length > c.losses.length);
const advance = beatsAll && stock.gains.length >= 3 && !stock.losses.length &&
  Object.values(controls).every(c => c.losses.length <= 1);
const decision = advance ? 'advance' : beatsAll ? 'hold' : 'retire';
const actual = { ...result, added, against, decision };
if (process.argv.includes('--show')) console.log(JSON.stringify(actual, null, 2));
else {
  const { finding, next, ...expected } = load('result');
  assert.deepEqual(actual, expected);
  console.log(decision, finding, next);
}
