import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { histories } from './data.mjs';
import { grade } from './grade.mjs';
import { attempt } from './native.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/history/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '2c147fc08304aaa4ba26960811b362f3558b297058e157f932c0bd97c7fce6cd');
const half = 16;
async function replay() {
  const date = new Date().toISOString().slice(0, 10);
  const pairs = histories();
  assert.equal(new Set(pairs.map(p => p.target.path)).size, half);
  assert.deepEqual(plan.tasks, ['literal', 'copied'].flatMap(kind =>
    pairs.map(p => kind + '-' + p.commit.slice(0, 8))));
  const outcomes = [];
  for (const job of jobs) {
    const { target, other } = pairs[plan.tasks.indexOf(job.task) % half];
    const key = job.task.split('-')[0];
    const actual = [await attempt(other, other.literal, job.arm), await attempt(target, target[key], job.arm)];
    const kind = grade([other.after, target.after], actual);
    outcomes.push({ ...job, mark: kind === 'pass' ? 'P' : 'F', kind, usd: 0 });
  }
  const result = score(plan, { date, outcomes, planHash });
  for (const row of result.scores) {
    const records = plan.tasks.map(id => outcomes.find(o => o.task === id && o.arm === row.arm));
    row.wrong = records.filter(o => o.kind === 'wrong').map(o => o.task);
    row.refused = records.filter(o => o.kind === 'refused').map(o => o.task);
  }
  return result;
}
const generate = process.argv.includes('--collect');
const report = generate ? await replay() : read('result');
if (generate) console.log(JSON.stringify(report));
else summarize(plan, report);
if (process.argv.includes('--verify')) assert.deepEqual((await replay()).scores, report.scores);
const pass = s => s.split('P').length - 1;
const candidate = report.scores.find(r => r.arm === 'context');
let lostLiteral = false, clears = true;
for (const row of report.scores) {
  const failed = [...row.wrong, ...row.refused];
  assert.deepEqual(failed.sort(), plan.tasks.filter((_, i) => row.marks[i] === 'F').sort());
  const losses = plan.tasks.filter((_, i) => row.marks[i] === 'P' && candidate.marks[i] !== 'P');
  if (losses.some(id => id.startsWith('literal-'))) lostLiteral = true;
  const gains = plan.tasks.filter((id, i) => id.startsWith('copied-') && row.marks[i] === 'F' && candidate.marks[i] === 'P');
  if (row !== candidate && (gains.length < 3 || losses.length)) clears = false;
  console.log(row.arm, row.marks, pass(row.marks.slice(0, half)), pass(row.marks.slice(half)), row.wrong.length, row.refused.length);
}
const decision = candidate.wrong.length || lostLiteral ? 'retire' : clears ? 'advance' : 'hold';
console.log(decision);
if (!generate) assert.equal(report.decision, decision);
