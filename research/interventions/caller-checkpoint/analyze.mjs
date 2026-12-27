import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { replay } from './fixture.mjs';
import { decide } from './policies.mjs';
import { scenarios } from './scenarios.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const plan = JSON.parse(read('trials/green-check/plan.json'));
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '342cc246b5c84fea601ce9497b36b683f27fcdaba4c21cd4394b204dec7a66a6');
const digest = createHash('sha256');
for (const file of ['fixture.mjs', 'policies.mjs', 'scenarios.mjs', '../caller-impact-radar-transform/caller-radar.mjs']) {
  digest.update(read(file));
}
assert.ok(plan.source.endsWith(digest.digest('hex')));
assert.deepEqual(Object.keys(scenarios), plan.tasks);

const outcomes = [];
const evidence = {};
for (const model of plan.models) {
  const summary = Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, {
    missed: [], unnecessary: [], turns: [], extraSnapshots: 0, sourceChecks: 0, callerScans: 0,
    namedOnBroken: 0, accurateNames: 0,
  }]));
  const audits = [];
  for (const task of plan.tasks) {
    const { inputs, missed } = await replay({ steps: scenarios[task], model });
    audits.push(missed.join('+') || 'none');
    for (const job of jobs.filter(j => j.model === model && j.task === task)) {
      const row = summary[job.arm];
      const { turn, sites, scans } = decide(inputs, job.arm);
      row.turns.push(turn);
      for (const [name, count] of Object.entries(scans)) row[name] += count;
      const broken = missed.length > 0;
      const mark = (turn !== null) === broken ? 'P' : 'F';
      if (mark === 'F') row[broken ? 'missed' : 'unnecessary'].push(task);
      if (broken) {
        row.namedOnBroken += sites.length;
        row.accurateNames += sites.filter(site => missed.includes(site.replace(/\.mjs$/, ''))).length;
      }
      outcomes.push({ ...job, mark, usd: 0 });
    }
  }
  evidence[model] = { audits, summary };
}
const date = new Date().toISOString().slice(0, 10);
const result = { ...score(plan, { date, planHash, outcomes }), evidence };
if (process.argv.includes('--check')) {
  const saved = JSON.parse(read('trials/green-check/result.json'));
  for (const key of ['planHash', 'scores']) assert.deepEqual(saved[key], result[key]);
  for (const [model, row] of Object.entries(evidence)) assert.deepEqual(row, saved.sharedEvidence, model);
  console.log('Reproduced all', jobs.length, 'shadow decisions.');
} else {
  console.log(JSON.stringify(result, null, 2));
}
