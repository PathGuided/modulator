import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './encode.mjs';
import { compare } from './grade.mjs';
import { calibration,compile } from './project.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/runs/'+file+'.json',import.meta.url)));
const plan = read('plan');
const { jobs,planHash } = assignments(plan);
assert.equal(planHash,'9989abb0cc857221273ac5e8742bfa745affda4726b8d38ffd21d5fc44748b70');
assert.deepEqual(Object.keys(plan.arms),arms);
const names = [...plan.cases,...calibration].map(([id])=>id);
assert.equal(new Set(names).size,names.length);
assert.equal(plan.tasks.length,plan.cases.length);
const reports = [];
for (const spec of plan.cases) reports.push(await compile(spec));
const rows = await compare(reports);
const outcomes = jobs.map(job=>({...job,usd:0,mark:rows[plan.tasks.indexOf(job.task)].arms[job.arm].mark}));
const summary = score(plan,{planHash,date:'2026-12-27',outcomes});
summary.raw = rows.map(x=>x.size);
summary.route = rows.map(x=>x.route);
const sum = list => list.reduce((a,b)=>a+b,0);
const passes = row => [...row.marks].filter(x=>x==='P').length;
for (const row of summary.scores) {
  for (const key of ['pair','header','bytes']) row[key] = rows.map(x=>x.arms[row.arm][key]);
  console.error(row.arm,row.marks,passes(row),'pairs',sum(row.pair),'headers',sum(row.header),'non-stored bytes',sum(row.bytes));
}
// Post hoc check for a legibility cost even when all evidence survives.
const moves = rows.filter(x=>x.route==='compact' && x.arms.stock.header)
  .map(x=>x.arms.edges.beforeError-x.arms.stock.beforeError);
console.error('first error byte deltas',moves);
const [stock,whole,front,edges] = summary.scores;
const loss = rows.some(({arms:{stock:s,edges:e}})=>
  s.pair>e.pair || s.header>e.header || (s.mark==='P' && e.mark!=='P'));
const net = passes(edges)-passes(stock);
const gain = sum(edges.pair)-sum(stock.pair);
const better = [whole,front].every(row=>passes(edges)>passes(row));
const decision = loss || net<=0 ? 'retire' : net>=3 && gain>=2 && better ? 'advance' : 'hold';
console.error('verdict',decision);
if (process.argv.includes('--report')) console.log(JSON.stringify(summary));
else {
  const stored = read('result');
  summarize(plan,stored);
  const {decision:expected,finding,next,...evidence} = stored;
  assert.equal(expected,decision);
  assert.deepEqual(evidence,summary);
}
