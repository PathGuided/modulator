import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../../../trials/paired.mjs';
import { candidate, incidents, valid } from './check.mjs';

const plan = JSON.parse(readFileSync(new URL('plan.json',import.meta.url)));
const {planHash,jobs} = assignments(plan);
assert.equal(planHash,'eca0630385a1123a70412aa2ad617f8b26efba0dd42252cbc09d7164770fff65');
const outcomes = jobs.map(job => {
  const row = incidents[job.task];
  const {cluster,rule} = candidate(row);
  const keep = {
    template:true,
    placeholder:/\{\w+\}/.test(rule.do.tell),
    response:!cluster.recommended_expect_detector || rule.expect.detector === cluster.recommended_expect_detector,
  }[job.arm];
  const pass = valid(row,keep ? rule : null);
  if (!pass) console.error(job.arm,job.task);
  return {...job,mark:pass?'P':'F',usd:0};
});
console.log(JSON.stringify(score(plan,{planHash,date:'2026-12-27',outcomes}),null,2));
