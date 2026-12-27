import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { sessions } from './host.mjs';
import { verify,warm } from './refresh.mjs';
import { refresh } from './protect.mjs';

const read = file=>JSON.parse(readFileSync(new URL('./trials/refresh/'+file+'.json',import.meta.url)));
const plan = read('plan');
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'6b2ade0bd9e839ed6ae814164935d7d26529272cf678f614af2719d329b936b7');
assert.deepEqual(Object.keys(plan.arms),Object.keys(refresh));
const names = [...plan.cases,...warm].map(([s])=>s);
assert.equal(new Set(names).size,names.length);
assert.equal(plan.tasks.length,plan.cases.length);
async function replay() {
  const data = await sessions(async run=>{
    const records = [];
    for (const pair of plan.cases) records.push(await verify(run,pair));
    return records;
  });
  const outcomes = jobs.map(job=>({...job,usd:0,mark:data[plan.tasks.indexOf(job.task)][job.arm].mark}));
  const report = score(plan,{planHash,date:'2026-12-27',outcomes});
  for (const s of report.scores) {
    for (const k of ['refused','changed','blocks']) s[k] = data.map(d=>Number(d[s.arm][k])).join('');
  }
  return report;
}
const output = process.argv.includes('--report');
const stored = output ? null : read('result');
const report = output || process.argv.includes('--replay') ? await replay() : stored;
const {scores} = report;
const [stock,single,any,first] = scores;
const passes = r=>[...r.marks].filter(m=>m==='P').length;
for (const s of scores) {
  assert.equal(s.blocks,stock.blocks);
  assert.equal(s.blocks.slice(0,3),'122');
  for (const [i,mark] of [...s.marks].entries()) {
    assert.equal(Number(s.refused[i])+Number(s.changed[i]),1);
    assert.equal(mark==='P',(i<3)===(s.changed[i]==='1'));
  }
  console.error(s.arm,s.marks,passes(s),'blocks',s.blocks);
}
const decision = passes(first)<=passes(single)?'retire':
  first.marks.startsWith('PPPPPPPP') && passes(first)>Math.max(passes(stock),passes(any))?'advance':'hold';
console.error('decision',decision);
if (output) console.log(JSON.stringify(report));
else {
  summarize(plan,stored);
  const {decision:verdict,finding,next,...evidence} = stored;
  assert.equal(verdict,decision);
  if (report!==stored) assert.deepEqual(report,evidence);
}
