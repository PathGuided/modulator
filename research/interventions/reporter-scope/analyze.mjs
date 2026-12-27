import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './options.mjs';
import { grade, replay } from './replay.mjs';
import cases from './cases.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/flags/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '692cc6c94671dc7b5c7f6fcd5119d267e693b234cd3d9755927eaf49c4fcde4a');
assert.deepEqual(plan.tasks, cases.map(spec => spec.id));
assert.deepEqual(arms, Object.keys(plan.arms));
const results = new Map(), outcomes = [];
for (const job of jobs) {
  const spec = cases.find(c => c.id === job.task);
  if (!results.has(spec)) {
    try { results.set(spec, await replay(spec)); }
    catch (err) { console.error(spec.id); throw err; }
  }
  const { requests, missing } = results.get(spec);
  outcomes.push({ ...job, mark: grade(requests[arms.indexOf(job.arm)], missing), usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
const rows = cases.map(spec => results.get(spec));
const encode = files => (files.includes('checks/mobile.test.mjs') ? 1 : 0) +
  (files.includes('checks/print.test.mjs') ? 2 : 0);
result.missing = rows.map(r => encode(r.missing)).join('');
result.failed = rows.map(r => encode(r.failed)).join('');
const request = (row, arm) => row.requests[arms.indexOf(arm)];
const extra = (row, arm) => request(row, arm).filter(file => !row.missing.includes(file));
for (const record of result.scores) {
  const arm = record.arm;
  record.requests = rows.map(r => encode(request(r, arm))).join('');
  record.missedFailures = rows.flatMap(r => r.failed.filter(file => !request(r, arm).includes(file))).length;
  record.excessPaths = rows.flatMap(r => extra(r, arm)).length;
  record.excessMessages = rows.filter(r => extra(r, arm).length).length;
  record.prompts = rows.filter(r => request(r, arm).length).length;
}
const byArm = arm => result.scores.find(record => record.arm === arm);
const passes = arm => [...byArm(arm).marks].filter(mark => mark === 'P').length;
const gain = passes('typed') - passes('abstain');
const harms = rows.some(r => extra(r, 'typed').some(file => !extra(r, 'abstain').includes(file)));
const decision = gain <= 0 || byArm('typed').missedFailures ? 'retire' :
  gain >= 2 && passes('typed') >= passes('simple') + 2 && !harms ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.log(JSON.stringify({ ...result, decision }, null, 2));
} else {
  const { finding, next, decision: saved, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.equal(saved, decision);
  assert.deepEqual(result, expected);
  console.log(decision, arms.map(passes));
}
