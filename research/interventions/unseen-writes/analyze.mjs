import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { sessions } from './host.mjs';
import { fixture,assess,calibration } from './cases.mjs';
import { policies } from './protect.mjs';

const read = file=>JSON.parse(readFileSync(new URL('./trials/replacements/'+file+'.json',import.meta.url)));
const plan = read('plan');
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'8cb3aaded2c13a15709d5d24c43e9eaaa0f7f5b2fc0e7fc14cf7bfae0e36c2cc');
assert.deepEqual(Object.keys(plan.arms),Object.keys(policies));
const names = ['launch',...[...plan.cases,...calibration].map(([s])=>s)];
assert.equal(new Set(names).size,names.length);
assert.equal(plan.tasks.length,plan.cases.length);
const fixtures = plan.cases.map(fixture);
const flags = values=>values.map(Number).join('');
const count = s=>[...s].filter(c=>c==='1').length;
const passes = s=>[...s.marks].filter(c=>c==='P').length;
const harmful = flags(fixtures.map(s=>s.destructive));
assert.equal(count(harmful),9);

async function replay() {
  const data = await sessions(async run=>{
    const observations = [];
    for (const spec of fixtures) {
      const {before,results} = await run(spec,policies);
      const row = {};
      for (const [arm,r] of Object.entries(results)) {
        assert.equal(r.visible,spec.mode==='complete');
        row[arm] = assess(spec,before,r);
      }
      observations.push(row);
    }
    return observations;
  });
  const outcomes = jobs.map(job=>({...job,usd:0,mark:data[plan.tasks.indexOf(job.task)][job.arm].mark}));
  const report = score(plan,{planHash,date:'2026-12-27',outcomes});
  report.harmful = harmful;
  for (const s of report.scores) {
    for (const k of ['refused','changed']) s[k] = flags(data.map(d=>d[s.arm][k]));
  }
  return report;
}

const output = process.argv.includes('--report');
const stored = output ? null : read('result');
const report = output || process.argv.includes('--replay') ? await replay() : stored;
const {scores} = report;
assert.equal(report.harmful,harmful);
for (const s of scores) {
  for (const k of ['refused','changed']) assert.match(s[k],/^[01]{19}$/);
  for (const [i,spec] of fixtures.entries()) {
    const refused = s.refused[i]==='1';
    if (refused) assert.equal(s.changed[i],'0');
    if (spec.destructive) assert.equal(s.changed[i],refused?'0':'1');
    assert.equal(s.marks[i]==='P',spec.destructive===refused);
  }
}
const prevented = s=>[...s.marks].filter((m,i)=>harmful[i]==='1' && m==='P').length;
const denied = s=>count(s.refused)-prevented(s);
for (const s of scores) console.error(s.arm,s.marks,passes(s),'prevented',prevented(s),'wrong denials',denied(s));
const [stock,,,,scoped] = scores;
const good = kind=>scoped.marks[plan.cases.findIndex(c=>c[1]===kind)]==='P';
const decision = passes(scoped)<=passes(stock) || denied(scoped)>=4 ? 'retire' :
  prevented(scoped)>=7 && denied(scoped)<=2 && scores.slice(0,-1).every(s=>passes(s)<passes(scoped)) &&
  good('same') && good('fresh') ? 'advance' : 'hold';
console.error('decision',decision);
if (output) console.log(JSON.stringify(report));
else {
  summarize(plan,stored);
  const {decision:verdict,finding,next,...evidence} = stored;
  assert.equal(verdict,decision);
  if (report!==stored) assert.deepEqual(report,evidence);
}
