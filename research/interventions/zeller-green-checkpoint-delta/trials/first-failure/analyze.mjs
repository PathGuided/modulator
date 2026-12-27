import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../../../trials/paired.mjs';
import { history } from './check.mjs';

const plan = JSON.parse(readFileSync(new URL('plan.json',import.meta.url)));
const { planHash,jobs } = assignments(plan);
assert.equal(planHash,'0f7d7df8de6a0431bdbcf534bec604a73c4bab665bdc5d470f1a15ed5fb4c1e1');
const histories = new Map();
const outcomes = jobs.map(job => {
  if (!histories.has(job.task)) {
    const [index,...kind] = job.task.split('-');
    histories.set(job.task,history(Number(index),kind.join('-')));
  }
  const {selected,expected} = histories.get(job.task);
  const actual = selected[job.arm];
  if (actual !== expected) console.error(job.task,job.arm,actual?'wrong checkpoint':'silent');
  return {...job,mark:actual===expected?'P':'F',usd:0};
});
console.log(JSON.stringify(score(plan,{planHash,date:'2026-12-27',outcomes}),null,2));
