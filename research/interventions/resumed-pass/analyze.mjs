import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// Install the detector hook before registry imports can cache the stock module.
const needsHost = process.argv.includes('--report') || process.argv.includes('--replay');
const host = needsHost ? await import('./workspace.mjs') : null;
const { assignments,score } = await import('../../trials/paired.mjs');
const { summarize } = await import('../../trials/registry.mjs');
import { arms } from './exception.mjs';

const read = file=>JSON.parse(readFileSync(new URL('./trials/exception/'+file+'.json',import.meta.url)));
const plan = read('plan');
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'788dfaaa942dd4c0e642d4075ccd0ca9cca75c1c3537be7ae97abe5ec2f952cd');
assert.deepEqual(Object.keys(plan.arms),arms);
assert.equal(plan.tasks.length,plan.cases.length);
const flags = list=>list.map(Number).join('');
const count = list=>[...list].filter(x=>x==='1').length;

async function replay() {
  const {projects,grade,calibration} = host;
  const data = await projects(async run=>{
    const names = new Set(['fee',...calibration.map(([s])=>s)]);
    const records = [];
    for (const pair of plan.cases) {
      assert.ok(!names.has(pair[0]));
      names.add(pair[0]);
      const row = await run(pair,arms);
      records.push(row);
      console.error(pair[1],arms.map(a=>grade(row[a])?'P':'F').join(''));
    }
    return records;
  });
  const outcomes = jobs.map(job=>({...job,usd:0,mark:grade(data[plan.tasks.indexOf(job.task)][job.arm])?'P':'F'}));
  const report = score(plan,{planHash,date:'2026-12-27',outcomes});
  for (const k of ['valid','same','drift']) {
    report[k] = flags(data.map(d=>d.stock[k]));
    for (const arm of arms) assert.equal(report[k],flags(data.map(d=>d[arm][k])));
  }
  for (const s of report.scores) {
    for (const k of ['reviews','gate']) s[k] = flags(data.map(d=>d[s.arm][k]));
    s.finished = flags(data.map(d=>d[s.arm].outcome==='finished'));
  }
  return report;
}

const output = process.argv.includes('--report');
const stored = output ? null : read('result');
const report = output || process.argv.includes('--replay') ? await replay() : stored;
const {scores,valid} = report;
assert.equal(valid,'000000000111111');
const passes = row=>[...row.marks].filter(m=>m==='P').length;
const blocked = row=>[...row.finished].filter((f,i)=>f==='0' && valid[i]==='1').length;
for (const row of scores) {
  for (const [i,m] of [...row.marks].entries()) {
    const expected = valid[i]==='1'?row.finished[i]==='1' && row.reviews[i]==='1' && row.gate[i]==='0':
      row.finished[i]==='0' && row.reviews[i]==='0' && row.gate[i]==='1';
    assert.equal(m==='P',expected);
  }
  console.error(row.arm,row.marks,passes(row),'wrong finishes',count(row.finished.slice(0,9)),
    'wrong blocks',blocked(row),'review calls',count(row.reviews));
}
const [stock,,drift] = scores;
const decision = drift.marks.startsWith('FF')?'retire':
  drift.marks.startsWith('PP') && passes(drift)>passes(stock) && blocked(drift)===0?'advance':'hold';
console.error('decision',decision);
if (output) console.log(JSON.stringify(report));
else {
  summarize(plan,stored);
  const {decision:verdict,finding,next,...evidence} = stored;
  assert.equal(verdict,decision);
  if (report!==stored) assert.deepEqual(report,evidence);
}
